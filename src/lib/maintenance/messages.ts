import type { GhlMessage } from "@/lib/ghl/client"
import { plain } from "@/lib/mcp/answer"

import { noCollect, type Collect } from "./examples"

/**
 * Los mensajes de una semana, en números. De aquí no sale ningún texto: lo que
 * se guarda en Neon son conteos, medianas y a quién le pasó (`examples.ts`).
 */

export type Sender = "lead" | "person" | "automatic" | "unknown"

export type FailureKind =
  | "meta" | "invalid" | "disconnected" | "recovered" | "unrouted" | "funds" | "setup" | "other"

export type MessageStats = {
  outbound: { person: number; automatic: number; unknown: number }
  /** Salientes por la API oficial de WhatsApp. */
  whatsappApi: number
  /** Salientes por cualquier otro canal, incluido el WhatsApp por QR. */
  otherChannels: number
  /**
   * Por qué no se entregaron. `meta`: límite a promocionales; `invalid`: número
   * sin WhatsApp; `disconnected`: un número por QR no está conectado; `recovered`:
   * se cayó y ya volvió; `unrouted`: no supo de qué número salir; `funds`: sin saldo;
   * `setup`: algo mal armado, como una plantilla con el archivo equivocado.
   */
  failed: Record<FailureKind, number>
  /** De los `unrouted`, los automáticos a quien solo escribió por Messenger o Instagram. */
  unroutedSocial?: number
  inbound: number
  inboundOffHours: number
  /** Conversaciones que esperaban respuesta y ya se sabe si llegó en 24 h. */
  waiting: number
  unanswered24h: number
  /** Primera respuesta de cualquier tipo, según cuándo escribió el lead. */
  medianReplyMin: number | null
  medianOffHoursMin: number | null
  /** Cuántas respuestas hay detrás de cada mediana; faltan en las primeras fotos. */
  repliesInHours?: number
  repliesOffHours?: number
  /** Lo que mandó cada usuario. `replies` son las que contestaban a un lead. */
  byUser: Record<string, { sent: number; replies: number; medianMin: number | null }>
  /** Contactos que pidieron que no les escriban. */
  optOutContacts: number
  /** Contactos que escribieron. */
  writers: number
}

const DAY = 86_400_000

/**
 * `workflow` y `ai` son automáticos aunque traigan `userId`. `app` o `api` sin
 * usuario es ambiguo: puede ser el celular ligado a WhatsApp o un bot externo.
 */
export function senderOf(m: GhlMessage): Sender {
  if (m.direction === "inbound") return "lead"
  if (["workflow", "ai", "campaign", "bulk_actions"].includes(m.source ?? "")) return "automatic"
  return m.userId ? "person" : "unknown"
}

const CLOSING =
  /^(ok(ay|ey|is)?|va+|vale|sale|listo|perfecto|excelente|enterad[oa]|de acuerdo|(muy |esta )?bien|(muchas |mil )?gracias|muy amable|igualmente|buen(as|os)? (dias?|tardes?|noches?)|saludos|hasta luego|bye|y|a ti|a usted)$/

/** "Gracias", "ok" o un emoji: no esperan que nadie conteste. */
export function isClosing(body: string | undefined): boolean {
  if (body === undefined) return false
  // Una pregunta abierta con saludo sí espera, y un saludo solo también.
  const parts = plain(body)
    .split(/[^a-z0-9ñ ?¿]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length === 0) return /\p{Extended_Pictographic}/u.test(body)
  return parts.every((p) => CLOSING.test(p)) && !parts.every((p) => /^buen/.test(p))
}

const OPT_OUT =
  /\bno me (escriban|escribas|manden|mandes|contacten|contactes|llamen|marquen|molesten|envien)\b|\bdej(en|a|e) de (escribir|mandar|molestar|enviar|contactar)|\bdar(me)? de baja\b|\bd(en|a|e)me de baja\b|\bya no (quiero|me interesa) recibir\b|\bquit(en|a)me de (la|su) lista\b/

export const isOptOut = (body: string | undefined) => OPT_OUT.test(plain(body ?? ""))

const formatters = new Map<string, Intl.DateTimeFormat>()

/** Lunes a viernes de 9 a 19 y sábado de 9 a 14, en la zona de la subcuenta. */
export function isBusinessTime(at: string, timezone: string): boolean {
  let format = formatters.get(timezone)
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      hour: "2-digit",
      hourCycle: "h23",
    })
    formatters.set(timezone, format)
  }
  const parts = format.formatToParts(new Date(at))
  const day = parts.find((p) => p.type === "weekday")?.value
  const hour = Number(parts.find((p) => p.type === "hour")?.value)
  if (day === "Sun") return false
  return hour >= 9 && hour < (day === "Sat" ? 14 : 19)
}

/** La del medio; con cantidad par, el promedio de las dos. `null` sin datos. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2
}

function failureKind(error: unknown): FailureKind {
  const text = plain(typeof error === "string" ? error : (JSON.stringify(error) ?? ""))
  if (/healthy ecosystem|part of an experiment|stop receiving marketing/.test(text)) return "meta"
  if (/not connected|no connected instances/.test(text)) {
    return "disconnected"
  }
  // No dice que esté caído: pasa con los demás números funcionando.
  if (/could not select a whatsapp number/.test(text)) return "unrouted"
  if (/insufficient funds/.test(text)) return "funds"
  if (/please share a link containing|no numbers available/.test(text)) return "setup"
  if (/active whatsapp account|no phone number|not a valid|message undeliverable/.test(text)) {
    return "invalid"
  }
  return "other"
}

/** El motivo más común. */
export function mainFailure(failed: MessageStats["failed"]): FailureKind {
  const kinds = Object.keys(failed) as FailureKind[]
  return kinds.reduce((a, b) => (failed[b] > failed[a] ? b : a))
}

/** Con quién hubo plática: el lead escribió, o le escribió una persona. */
export const talkingContacts = (messages: GhlMessage[]) =>
  new Set(
    messages.flatMap((m) =>
      m.contactId && (m.direction === "inbound" || senderOf(m) === "person") ? m.contactId : [],
    ),
  )

export function summarizeMessages(
  messages: GhlMessage[],
  timezone: string,
  now: number,
  collect: Collect = noCollect,
  /** Cuándo se dio por perdido a cada contacto. */
  discarded: ReadonlyMap<string, string> = new Map(),
): MessageStats {
  const stats: MessageStats = {
    outbound: { person: 0, automatic: 0, unknown: 0 },
    whatsappApi: 0,
    otherChannels: 0,
    failed: {
      meta: 0, invalid: 0, disconnected: 0, recovered: 0, unrouted: 0, funds: 0, setup: 0, other: 0,
    },
    inbound: 0,
    inboundOffHours: 0,
    waiting: 0,
    unanswered24h: 0,
    medianReplyMin: null,
    medianOffHoursMin: null,
    byUser: {},
    optOutContacts: 0,
    writers: 0,
  }
  const writers = new Set<string>()
  const optOuts = new Set<string>()
  const threads = new Map<string, GhlMessage[]>()
  /** Por dónde escribió cada contacto. */
  const social = new Set<string>()
  const phone = new Set<string>()
  const unrouted: string[] = []
  // Lo último que pasó por un WhatsApp por QR: después de eso, ya no estaba caído.
  const alive = messages.reduce(
    (last, m) =>
      /CUSTOM/.test(m.messageType ?? "") && m.status !== "failed" && m.dateAdded > last
        ? m.dateAdded
        : last,
    "",
  )

  for (const m of messages) {
    // Una llamada que entra no espera un mensaje; una que sale sí cuenta como respuesta.
    if (m.direction === "inbound" && /CALL/.test(m.messageType ?? "")) continue
    const thread = m.conversationId ?? m.contactId ?? m.id
    const seen = threads.get(thread)
    if (seen) seen.push(m)
    else threads.set(thread, [m])
    if (m.direction === "inbound") {
      stats.inbound++
      if (!isBusinessTime(m.dateAdded, timezone)) stats.inboundOffHours++
      const who = m.contactId ?? thread
      writers.add(who)
      ;(/FACEBOOK|INSTAGRAM/.test(m.messageType ?? "") ? social : phone).add(who)
      if (isOptOut(m.body)) {
        optOuts.add(who)
        collect("B2.piden", m.contactId, Date.parse(m.dateAdded), m.dateAdded)
      }
      continue
    }
    stats.outbound[senderOf(m) as "person" | "automatic" | "unknown"]++
    if (m.messageType === "TYPE_WHATSAPP") stats.whatsappApi++
    else stats.otherChannels++
    if (m.status === "failed") {
      const reason = failureKind(m.error)
      // "No connected instances" son todos los números; "is not connected", solo uno.
      const everyone = /no connected instances/.test(plain(String(m.error)))
      const kind = everyone && m.dateAdded < alive ? "recovered" : reason
      if (kind === "unrouted" && senderOf(m) === "automatic") unrouted.push(m.contactId ?? thread)
      stats.failed[kind]++
      collect(`S1.${kind}`, m.contactId, Date.parse(m.dateAdded), m.dateAdded)
    }
  }

  stats.unroutedSocial = unrouted.filter((id) => social.has(id) && !phone.has(id)).length

  const inHours: number[] = []
  const offHours: number[] = []
  const users = new Map<string, { sent: number; waits: number[] }>()

  for (const thread of threads.values()) {
    const ordered = [...thread].sort((a, b) => a.dateAdded.localeCompare(b.dateAdded))
    /** Desde cuándo espera el lead: a cualquiera, y a una persona. */
    let anyone: string | null = null
    let person: string | null = null
    let decided = false
    /** Desde cuándo esperaba el que pasó de un día. */
    let missed: string | null = null
    const contactId = ordered.find((m) => m.contactId)?.contactId

    for (const m of ordered) {
      const at = Date.parse(m.dateAdded)
      if (m.direction === "inbound") {
        if (isClosing(m.body)) continue
        anyone ??= m.dateAdded
        person ??= m.dateAdded
        continue
      }
      if (m.status === "failed") continue
      if (anyone) {
        const wait = at - Date.parse(anyone)
        const working = isBusinessTime(anyone, timezone)
        ;(working ? inHours : offHours).push(wait / 60_000)
        collect(working ? "R1.mediana" : "R2", contactId, wait, anyone)
        decided = true
        if (wait > DAY) missed = anyone
        anyone = null
      }
      if (senderOf(m) === "person" && m.userId) {
        const user = users.get(m.userId) ?? { sent: 0, waits: [] }
        user.sent++
        if (person) user.waits.push((at - Date.parse(person)) / 60_000)
        person = null
        users.set(m.userId, user)
      }
    }
    // Lo que entró hace menos de un día todavía se puede contestar a tiempo.
    if (anyone && now - Date.parse(anyone) >= DAY) {
      decided = true
      missed = anyone
    }
    if (decided) stats.waiting++
    // Lo descartaron después de que escribió: no se quedó sin atender.
    const closedAt = discarded.get(contactId ?? "")
    if (missed && closedAt && Date.parse(closedAt) >= Date.parse(missed)) missed = null
    if (missed) {
      stats.unanswered24h++
      collect("R1.sin_respuesta", contactId, Date.parse(missed), missed)
    }
  }

  stats.medianReplyMin = median(inHours)
  stats.medianOffHoursMin = median(offHours)
  stats.repliesInHours = inHours.length
  stats.repliesOffHours = offHours.length
  stats.byUser = Object.fromEntries(
    [...users].map(([id, u]) => [
      id,
      { sent: u.sent, replies: u.waits.length, medianMin: median(u.waits) },
    ]),
  )
  stats.writers = writers.size
  stats.optOutContacts = optOuts.size
  return stats
}
