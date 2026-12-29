import "server-only"

import { iaRoleOf } from "@/data/lezgo-ia"
import { db, schema } from "@/db"
import {
  GhlError,
  type GhlClient,
  type GhlMessage,
  type GhlOpportunity,
} from "@/lib/ghl/client"
import { ghlFor } from "@/lib/ghl/for-location"
import { deliversByLine, sendFromLine, sendLezgoIaEmail } from "@/lib/ghl/lezgo-ia"
import { createPacedReader } from "@/lib/ghl/pace"
import { LEZGO_SUITE_LOCATION_ID, lezgoSuiteEnabled, sendEmail, sendWhatsApp } from "@/lib/ghl/lezgo-suite"
import { mapLimit } from "@/lib/map-limit"
import {
  getLezgoIaConfig,
  getLezgoIaData,
  getLezgoIaDelivery,
  getOpenOutcomes,
  getSentNotifications,
} from "@/lib/repository"

import { writeMode } from "./actions"
import { channelFor, enabledForAnyone, rehearsalConfig, type SkipReason } from "./config"
import type { Pass } from "./schedule"
import {
  composeMessage,
  detectAlerts,
  emailHtml,
  leadReply,
  mergeDeliveries,
  MAX_READ,
  planDeliveries,
  splitMessage,
  teamFollowUp,
  type AlertKind,
  type Delivery,
  type EngineAppointment,
  type EngineOpportunity,
} from "./engine"
import { routeFor, routeReasonLabel } from "./lines"
import { leadOfKey, outcomeId, outcomeOf, type LeadState, type OutcomeVia } from "./outcome"
import type { AlertFate, RunStats } from "./run-log"
import { reachesPersona, standInFor } from "./stand-in"
import { ghlDate, watchDays, windowStart } from "./window"

/**
 * Una corrida del motor sobre una subcuenta: lee sus oportunidades abiertas
 * del periodo vigilado ("Antigüedad que vigila"), sus conversaciones y las
 * citas por venir en GHL, decide con `engine.ts` y manda un aviso por
 * destinatario desde la subcuenta Lezgo Suite, por el canal de cada quien:
 * WhatsApp, correo o solo bitácora.
 *
 * **Todavía no le escribe a nadie real**, salvo con `LEZGO_IA_DELIVERY=lineas`:
 * ahí cada aviso sale desde la subcuenta Lezgo IA, por la línea fija de su
 * destinatario (`lines.ts`), y quien no tiene línea no recibe nada. Sin eso,
 * con `LEZGO_IA_TEST_CONTACT_ID`,
 * cada mensaje llega a ese contacto con el destinatario de verdad en el
 * encabezado; sin ella, la corrida es simulada: decide y anota en la
 * bitácora, pero no manda nada.
 *
 * Una subcuenta con suplente (`stand-in.ts`) solo manda los avisos de una
 * persona, y le llegan a otra.
 *
 * Lee de GHL y escribe solo dos cosas: los mensajes (WhatsApp o correo) y
 * sus renglones en `lezgo_ia_notifications`: los avisos, la marca de la
 * corrida con lo que pasó con cada uno, y qué avisos anteriores ya se
 * atendieron. Una corrida que falla también deja su marca.
 *
 * Con `rehearse` es un ensayo: decide igual, pero no manda ni anota nada y
 * devuelve el texto de cada mensaje.
 */

/** Oportunidades abiertas que se leen por corrida (páginas de 100). */
const MAX_OPPORTUNITIES = MAX_READ
/** Hasta dónde se leen citas: el recordatorio más largo es de un día. */
const VISIT_HORIZON_MS = 25 * 3_600_000
/** Lo que la pasada rápida puede decir con lo poco que lee. */
const QUICK_KINDS: AlertKind[] = ["newLeadUntouched", "hotLead", "visitReminder"]
/** Mensajes por corrida: en pruebas todos caen en el mismo teléfono. */
const MAX_MESSAGES = 10
/**
 * Llamadas simultáneas a GHL al leer conversaciones. El ritmo lo pone
 * `createPacedReader` (80 cada 10 s, bajo el límite de 100 de GHL); esto
 * solo acota los sockets abiertos.
 */
const CONCURRENCY = 4

export type RunSummary = {
  ok: true
  location: string
  /** Rápida: solo leads del último día. Completa: todo lo que el motor lee. */
  pass: Pass
  /** `real`: a cada destinatario por su línea. */
  mode: "real" | "prueba" | "simulado" | "ensayo"
  /** La IA de la subcuenta no está activa: no se revisó nada. */
  inactive: boolean
  opportunities: number
  /** Hay más oportunidades en el periodo de las que se leyeron. */
  truncated: boolean
  /** Días del periodo vigilado; `null` = todas. En la rápida, 1. */
  watchDays: number | null
  /** Abiertas en la subcuenta, tengan la edad que tengan. */
  totalOpen: number
  /** Citas por venir en 25 h. `null` = no se leyó: nadie tiene recordatorios o GHL falló. */
  visits: number | null
  alerts: number
  messages: {
    recipient: string
    alerts: number
    channel: "whatsapp" | "email" | "log"
    /** `logged`: su canal es "Sin mensaje", quedó solo en la bitácora. */
    status: "sent" | "failed" | "simulated" | "logged"
    error?: string
    /** Solo en un ensayo: lo que diría. */
    body?: string
  }[]
  /** Destinatarios que quedan para la siguiente corrida por el tope de mensajes. */
  postponed: number
  /** A quién no se le pudo escribir por su línea. No se anota: sale cuando la tenga. */
  unrouted: { recipient: string; reason: string }[]
  deferred: number
  /** Oportunidades que quedan para la siguiente corrida por el tope de 50. */
  held: number
  alreadySent: number
  skipped: Partial<Record<SkipReason, number>>
}

export type RunResult = RunSummary | { ok: false; error: string }

export type RunOptions = {
  repeat?: boolean
  pass?: Pass
  /**
   * Ensayo: no manda ni anota nada, como si la IA estuviera activa y fuera
   * hora de avisar. `everyone` supone que todos tienen los avisos prendidos.
   */
  rehearse?: { everyone: boolean }
}

/**
 * Corre el motor y, si falla, lo deja anotado: sin ese renglón una subcuenta
 * que GHL no deja leer se ve igual que una en la que no pasa nada.
 */
export async function runLezgoIa(
  locationId: string,
  options: RunOptions = {},
): Promise<RunResult> {
  try {
    const result = await runOnce(locationId, options)
    if (!result.ok && !options.rehearse) await recordFailure(locationId, options.pass, result.error)
    return result
  } catch (error) {
    if (!options.rehearse) {
      await recordFailure(locationId, options.pass, "El motor falló a la mitad.")
    }
    throw error
  }
}

/**
 * La llave es `fail:` y no `run:` a propósito: `run:` dice cuándo le tocó por
 * última vez a la subcuenta, y una falla no debe retrasar el reintento.
 */
async function recordFailure(locationId: string, pass: Pass = "full", error: string) {
  try {
    await db?.insert(schema.lezgoIaNotifications).values({
      id: `ln_run_${crypto.randomUUID()}`,
      ghlLocationId: locationId,
      runId: `run_${crypto.randomUUID()}`,
      key: `fail:${pass}`,
      kind: "run",
      recipient: "system",
      recipientName: "Motor",
      status: "failed",
      body: "",
      error: error.slice(0, 500),
    })
  } catch (e) {
    console.error("No se anotó la falla del motor de Lezgo IA", e)
  }
}

async function runOnce(locationId: string, options: RunOptions): Promise<RunResult> {
  const pass = options.pass ?? "full"
  const { rehearse } = options
  if (!db) return { ok: false, error: "Sin base de datos: el motor no corre en modo demo." }
  if (!lezgoSuiteEnabled()) {
    return { ok: false, error: "Falta GHL_LEZGO_SUITE_TOKEN: los avisos salen de esa subcuenta." }
  }

  const data = await getLezgoIaData()
  const account = data.subaccounts.find((s) => s.ghlLocationId === locationId)
  if (data.source !== "ghl" || !account) {
    return { ok: false, error: "Esa subcuenta no se pudo leer de GHL." }
  }

  const standIn = standInFor(locationId)
  const byLine = standIn !== null || deliversByLine()
  const testContactId = byLine ? null : process.env.LEZGO_IA_TEST_CONTACT_ID || null
  const saved = await getLezgoIaConfig(locationId, account.timezone)
  const config = rehearse
    ? rehearsalConfig(saved, {
        userIds: account.advisors.map((a) => a.id),
        everyone: rehearse.everyone,
      })
    : saved
  const days = pass === "quick" ? 1 : watchDays(config.settings)
  const summary: RunSummary = {
    ok: true,
    location: account.name,
    pass,
    mode: rehearse ? "ensayo" : standIn ? "prueba" : byLine ? "real" : testContactId ? "prueba" : "simulado",
    inactive: config.status !== "active",
    opportunities: 0,
    truncated: false,
    watchDays: days,
    totalOpen: 0,
    visits: null,
    alerts: 0,
    messages: [],
    postponed: 0,
    unrouted: [],
    deferred: 0,
    held: 0,
    alreadySent: 0,
    skipped: {},
  }
  // Pausada o sin configurar: ni se lee GHL.
  if (summary.inactive) return summary

  let opportunities: EngineOpportunity[]
  let appointments: EngineAppointment[] | undefined
  let totalOpen = 0
  // Un solo ritmo para toda la corrida: páginas, conversaciones y mensajes.
  const paced = createPacedReader()
  let client: GhlClient
  try {
    client = await ghlFor(locationId)
    const since = windowStart(new Date(), days)
    const read = await readOpportunities(client, locationId, paced, since)
    summary.truncated = read.truncated
    // Con periodo, el total de GHL es el de su filtro: el de la subcuenta se pregunta aparte.
    totalOpen =
      since && pass === "full"
        ? (await paced(() => client.searchOpportunities({ locationId, status: "open", limit: 1 })))
            .meta.total
        : read.total
    opportunities = await withConversations(client, locationId, read.opportunities, paced, {
      hot: enabledForAnyone(config, "hotLeads"),
    })
    if (enabledForAnyone(config, "appointmentReminder")) {
      // Sin citas el resto de la corrida sigue: es una lectura más, no la base.
      try {
        appointments = await readAppointments(client, locationId, paced, opportunities)
        summary.visits = appointments.length
      } catch (error) {
        console.error(`El motor de Lezgo IA no leyó las citas de ${locationId}`, error)
      }
    }
  } catch (error) {
    console.error(`El motor de Lezgo IA no leyó ${locationId}`, error)
    const detail = error instanceof GhlError ? ` (${error.status}: ${error.message})` : ""
    return { ok: false, error: `GHL no devolvió las oportunidades de la subcuenta${detail}.` }
  }
  summary.opportunities = opportunities.length
  summary.totalOpen = Math.max(totalOpen, opportunities.length)

  const now = new Date()
  const detected = detectAlerts({
    now,
    account: config,
    pipelines: account.pipelines,
    advisors: account.advisors,
    opportunities,
    appointments,
  })
  // La pasada rápida solo vio leads de un día: puede decir quién sigue sin
  // primer contacto, quién escribió con prisa y qué visita viene. El resto
  // —silencios, etapas, resumen— es de la completa.
  const alerts =
    pass === "quick" ? detected.filter((a) => QUICK_KINDS.includes(a.kind)) : detected
  const sentAt = await getSentNotifications(locationId, alerts.map((a) => a.key))
  if (pass === "full") {
    const team = teamFollowUp({ now, account: config, advisors: account.advisors, alerts, sentAt })
    if (team) {
      alerts.push(team)
      for (const [key, at] of await getSentNotifications(locationId, [team.key])) sentAt.set(key, at)
    }
  }
  summary.alerts = alerts.length

  // Un ensayo contesta "qué diría", también de lo que ya se avisó.
  const sentKeys = options.repeat || rehearse ? new Set<string>() : new Set(sentAt.keys())
  const plan = planDeliveries({
    alerts,
    account: config,
    advisors: account.advisors,
    at: now,
    sentKeys,
  })
  summary.deferred = plan.deferred.length
  summary.held = plan.held
  summary.alreadySent = plan.alreadySent
  for (const { reason } of plan.skipped) {
    summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1
  }

  const runId = `run_${crypto.randomUUID()}`
  // Un renglón por mensaje que sale. Por líneas, "Gerente" son varias personas,
  // cada una con la suya; en pruebas todo es un solo contacto.
  // Una persona recibe un solo mensaje aunque le toque como gerente y como asesor.
  const outbox: {
    deliveries: Delivery[]
    name: string
    channel: ReturnType<typeof channelFor>
    contactId: string | null
    instance: number | null
  }[] = []
  const lineup = byLine ? await getLezgoIaDelivery() : null
  // Sin líneas que leer, la rama de abajo mandaría al contacto de pruebas.
  if (standIn && !lineup) return { ok: false, error: "No se leyeron las líneas de Lezgo IA." }
  const managers = account.advisors.filter((a) => iaRoleOf(a) === "manager")
  const persona = standIn && account.advisors.find((a) => a.id === standIn.personaId)
  if (standIn && !persona) {
    return { ok: false, error: "La persona de la simulación ya no está en esta subcuenta." }
  }
  for (const delivery of plan.deliveries) {
    const { recipient } = delivery
    if (standIn && !reachesPersona(standIn, recipient.id, managers.map((a) => a.id))) {
      summary.unrouted.push({ recipient: recipient.name, reason: "fuera de la simulación" })
      continue
    }
    // "Canal de aviso" de quien lo recibe. Sin mensaje: se anota y cuenta
    // como entregado, para no volver a anotarlo en cada corrida.
    const channel = channelFor(config, recipient.id)
    if (!lineup || channel === "log") {
      outbox.push({ deliveries: [delivery], name: recipient.name, channel, contactId: testContactId, instance: null })
      continue
    }
    const people = persona
      ? [persona]
      : recipient.id === "manager"
        ? managers
        : [{ id: recipient.id, name: recipient.name }]
    for (const person of people) {
      const route = routeFor(
        lineup.links.find((l) => l.ghlUserId === (standIn?.receiverId ?? person.id)),
        lineup.lines,
      )
      if (route.ok) {
        const mine = outbox.find((m) => m.contactId === route.contactId && m.channel === channel)
        if (mine) {
          mine.deliveries.push(delivery)
          continue
        }
        outbox.push({
          deliveries: [delivery],
          name: person.name,
          channel,
          contactId: route.contactId,
          instance: route.instance,
        })
      } else {
        summary.unrouted.push({ recipient: person.name, reason: routeReasonLabel[route.reason] })
      }
    }
  }
  const outgoing = outbox.slice(0, MAX_MESSAGES)
  const canWrite =
    writeMode({
      flag: process.env.LEZGO_IA_WRITE_ACTIONS,
      internal: locationId === LEZGO_SUITE_LOCATION_ID,
      crmWrite: config.settings.crmWrite?.option,
    }) !== "off"
  // Qué pasó con cada mensaje. "Gerente" pueden ser varias personas: basta con
  // que a una le haya llegado.
  const fateOf = new Map<Delivery, AlertFate>()
  const settle = (delivery: Delivery, fate: AlertFate) => {
    if (fateOf.get(delivery) !== "enviado") fateOf.set(delivery, fate)
  }
  for (const { deliveries } of outbox.slice(MAX_MESSAGES)) {
    for (const delivery of deliveries) settle(delivery, "tope")
  }
  summary.postponed = outbox.length - outgoing.length

  for (const { deliveries, name, channel, contactId, instance } of outgoing) {
    const delivery = mergeDeliveries(deliveries)
    const body = composeMessage({
      delivery,
      voice: config.voice,
      test: Boolean(testContactId) && !rehearse,
      simulating: persona ? `${persona.name} · ${account.name}` : undefined,
      // Por las líneas el asistente solo le contesta a un suplente, y sin escribir en el CRM.
      offer: {
        replies: (standIn !== null || !byLine) && channel === "whatsapp" && config.settings.crmQuestions?.enabled !== false,
        writes: canWrite && !standIn,
      },
    })
    let status: RunSummary["messages"][number]["status"] =
      channel === "log" ? "logged" : "simulated"
    let ghlMessageId: string | null = null
    let error: string | null = null
    if (contactId && channel !== "log" && !rehearse) {
      try {
        if (channel === "email") {
          const n = delivery.alerts.length
          const { messageId } = await (instance === null ? sendEmail : sendLezgoIaEmail)(
            contactId,
            `Lezgo IA · ${account.name}: ${n} ${n === 1 ? "aviso" : "avisos"}`,
            emailHtml(body),
          )
          ghlMessageId = messageId
        } else {
          // Un mensaje largo sale en partes: GoGHL rompe los que pasan de ~940
          // caracteres. Si una parte falla, el aviso queda `failed` y se
          // reintenta entero en la siguiente corrida.
          for (const part of splitMessage(body)) {
            const { messageId } = await (instance === null
              ? sendWhatsApp(contactId, part)
              : sendFromLine(instance, contactId, part))
            ghlMessageId ??= messageId
          }
        }
        status = "sent"
      } catch (e) {
        status = "failed"
        error = e instanceof Error ? e.message : String(e)
        console.error("Lezgo IA no mandó un aviso", e)
      }
    }

    summary.messages.push({
      recipient: name,
      alerts: delivery.alerts.length,
      channel,
      status,
      ...(error ? { error } : {}),
      ...(rehearse ? { body } : {}),
    })
    for (const d of deliveries) settle(d, fateOfStatus[status])
    if (rehearse) continue
    await db.insert(schema.lezgoIaNotifications).values(
      deliveries.flatMap(({ recipient, alerts }) => alerts.map((alert) => ({
        id: `ln_${crypto.randomUUID()}`,
        ghlLocationId: locationId,
        runId,
        key: alert.key,
        kind: alert.kind,
        recipient: recipient.id,
        recipientName: name,
        status,
        body,
        // Con suplente, a quién le llegó: no cuenta como que la persona lo recibió.
        testContactId: standIn ? contactId : testContactId,
        ghlMessageId,
        error,
      }))),
    )
  }

  if (rehearse) return summary

  // Solo en la completa: es la que lee todos los leads vigilados.
  let attended: number | null = null
  if (pass === "full") {
    try {
      attended = await recordOutcomes({ client, locationId, paced, opportunities, now })
    } catch (error) {
      console.error(`El motor de Lezgo IA no midió los avisos de ${locationId}`, error)
    }
  }

  // Marca de que esta subcuenta ya tuvo su pasada: el reparto del cron la usa
  // para saber a quién le toca. Si no se puede anotar, la corrida ya salió.
  try {
    await db.insert(schema.lezgoIaNotifications).values({
      id: `ln_run_${crypto.randomUUID()}`,
      ghlLocationId: locationId,
      runId,
      key: `run:${pass}`,
      kind: "run",
      recipient: "system",
      recipientName: "Motor",
      status: "done",
      body: JSON.stringify({
        opportunities: summary.opportunities,
        totalOpen: summary.totalOpen,
        watchDays: summary.watchDays,
        visits: summary.visits,
        alerts: summary.alerts,
        leads: new Set(alerts.flatMap((a) => a.opportunityId ?? [])).size,
        fates: countFates(plan, fateOf, summary.alerts),
        muted: countBy(
          plan.skipped.filter((s) => s.reason === "avisos-apagados").map((s) => s.alert.userId),
        ),
        attended,
      } satisfies RunStats),
    })
  } catch (error) {
    console.error("No se anotó la corrida del motor de Lezgo IA", error)
  }

  return summary
}

/* --------------------------------------------------------------- bitácora */

const fateOfStatus = {
  sent: "enviado",
  failed: "fallo",
  simulated: "simulado",
  logged: "bitacora",
} as const satisfies Record<RunSummary["messages"][number]["status"], AlertFate>

const countBy = (values: string[]) => {
  const counts: Record<string, number> = {}
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1
  return counts
}

/** Cuántos avisos acabaron en qué. Lo que no cayó en ningún lado se quedó por el tope de leads. */
function countFates(
  plan: ReturnType<typeof planDeliveries>,
  fateOf: Map<Delivery, AlertFate>,
  total: number,
) {
  const fates: Partial<Record<AlertFate, number>> = {}
  const add = (fate: AlertFate, n: number) => {
    if (n > 0) fates[fate] = (fates[fate] ?? 0) + n
  }
  add("ya-avisado", plan.alreadySent)
  for (const { reason } of [...plan.skipped, ...plan.deferred]) add(reason, 1)
  for (const d of plan.deliveries) add(fateOf.get(d) ?? "sin-linea", d.alerts.length)
  add("tope", total - Object.values(fates).reduce((sum, n) => sum + n, 0))
  return fates
}

/** Leads que se leen uno por uno por corrida, porque ya no salen entre los vigilados. */
const MAX_LOOKUPS = 20

/**
 * Busca, entre los avisos mandados que siguen sin resultado, los que el equipo
 * ya atendió, y deja un renglón `outcome` por cada uno. Casi todo sale de lo
 * que la corrida ya leyó; solo los que dejaron de estar abiertos se preguntan
 * a GHL. Devuelve cuántos encontró.
 */
async function recordOutcomes(input: {
  client: GhlClient
  locationId: string
  paced: PacedReader
  opportunities: EngineOpportunity[]
  now: Date
}) {
  const { client, locationId, paced } = input
  const open = await getOpenOutcomes(locationId, input.now)
  const states = new Map<string, LeadState>(
    input.opportunities.map((o) => [
      o.id,
      {
        status: "open",
        lastStageChangeAt: o.lastStageChangeAt,
        lastMessage: o.conversation && {
          at: o.conversation.lastMessageAt,
          direction: o.conversation.lastDirection,
        },
      },
    ]),
  )
  const missing = [...new Set(open.flatMap((r) => leadOfKey(r.key) ?? []))].filter(
    (id) => !states.has(id),
  )
  await mapLimit(missing.slice(0, MAX_LOOKUPS), CONCURRENCY, async (id) => {
    try {
      const { opportunity } = await paced(() => client.getOpportunity(id))
      states.set(id, {
        status: opportunity.status,
        lastStageChangeAt: opportunity.lastStageChangeAt ?? null,
        lastMessage: null,
      })
    } catch (error) {
      // Una oportunidad borrada responde 404: se queda sin resultado.
      if (!(error instanceof GhlError)) throw error
    }
  })

  const found = open.flatMap((row) => {
    const state = states.get(leadOfKey(row.key) ?? "")
    const via = state && outcomeOf(row.createdAt, state)
    return via ? [{ row, via }] : []
  })
  if (found.length === 0) return 0
  await db!
    .insert(schema.lezgoIaNotifications)
    .values(
      found.map(({ row, via }: { row: (typeof open)[number]; via: OutcomeVia }) => ({
        id: outcomeId(row.id),
        ghlLocationId: locationId,
        runId: row.runId,
        key: row.key,
        kind: "outcome",
        recipient: row.recipient,
        recipientName: row.recipientName,
        status: "done",
        body: via,
        testContactId: row.testContactId,
      })),
    )
    .onConflictDoNothing()
  return found.length
}

/* ----------------------------------------------------------------- lectura */

type PacedReader = ReturnType<typeof createPacedReader>

const DAY_MS = 24 * 3_600_000

/** Un nombre con al menos una letra o un número: en GHL hay contactos que se llaman "...". */
const readableName = (name: string | null | undefined) =>
  name && /[\p{L}\p{N}]/u.test(name) ? name.trim() : null

/**
 * Las oportunidades abiertas, de la más nueva a la más vieja (el orden por
 * defecto de GHL). Con `since`, solo las creadas desde entonces: se le pide
 * a GHL desde un día antes —su filtro es por día, sin hora ni zona— y aquí
 * se recorta al instante exacto.
 */
async function readOpportunities(
  client: GhlClient,
  locationId: string,
  paced: PacedReader,
  since: Date | null = null,
) {
  const date = since ? ghlDate(new Date(since.getTime() - DAY_MS)) : undefined
  const all: GhlOpportunity[] = []
  let cursor: { startAfter?: number; startAfterId?: string } = {}
  let total = 0
  while (all.length < MAX_OPPORTUNITIES) {
    const page = await paced(() =>
      client.searchOpportunities({
        locationId,
        status: "open",
        limit: 100,
        date,
        ...cursor,
      }),
    )
    all.push(...page.opportunities)
    total = page.meta.total
    if (!page.meta.startAfterId || page.opportunities.length === 0 || all.length >= total) break
    cursor = { startAfter: page.meta.startAfter, startAfterId: page.meta.startAfterId }
  }
  if (since) {
    const fresh = all.filter((o) => o.createdAt && Date.parse(o.createdAt) >= since.getTime())
    // Con `since` el total de GHL es el de su filtro por día, no el de la subcuenta.
    return { opportunities: fresh, total: fresh.length, truncated: total > all.length }
  }
  return { opportunities: all, total, truncated: total > all.length }
}

/**
 * Le pega a cada oportunidad la conversación de su contacto y, a los leads
 * de menos de un día, si alguien ya les escribió. Un mensaje de salida
 * cuenta como contacto venga de quien venga —asesor, bot o workflow—: GHL
 * no distingue al bot de una persona en el mensaje.
 *
 * Con `hot`, cuando lo último del hilo es del lead y tiene menos de un día,
 * lee sus mensajes para saber qué escribió y cuánto tardó en contestar. Es
 * una llamada más solo para esos: los que están esperando respuesta hoy.
 */
async function withConversations(
  client: GhlClient,
  locationId: string,
  opportunities: GhlOpportunity[],
  paced: PacedReader,
  options: { hot: boolean },
): Promise<EngineOpportunity[]> {
  const now = Date.now()
  return mapLimit(opportunities, CONCURRENCY, async (opp) => {
    const base: EngineOpportunity = {
      id: opp.id,
      name: opp.name,
      contactName: readableName(opp.contact?.name) ?? readableName(opp.name) ?? "Lead sin nombre",
      contactId: opp.contactId ?? null,
      pipelineId: opp.pipelineId,
      stageId: opp.pipelineStageId,
      assignedTo: opp.assignedTo || null,
      createdAt: opp.createdAt ?? new Date(now).toISOString(),
      lastStageChangeAt: opp.lastStageChangeAt ?? null,
      conversation: null,
    }
    if (!opp.contactId) return base

    const contactId = opp.contactId
    const { conversations } = await paced(() =>
      client.searchConversations({ locationId, contactId, limit: 1 }),
    )
    const conv = conversations[0]
    if (conv?.lastMessageDate && conv.lastMessageDirection) {
      base.conversation = {
        lastMessageAt: new Date(conv.lastMessageDate).toISOString(),
        lastDirection: conv.lastMessageDirection,
      }
    }

    // Los mensajes se leen una sola vez aunque los pidan las dos reglas.
    let loaded: GhlMessage[] | null = null
    const messagesOf = async (conversationId: string) =>
      (loaded ??= (await paced(() => client.listMessages(conversationId, 50))).messages.messages)

    if (
      options.hot &&
      conv &&
      base.conversation?.lastDirection === "inbound" &&
      now - Date.parse(base.conversation.lastMessageAt) < DAY_MS
    ) {
      base.conversation.reply = leadReply(await messagesOf(conv.id))
    }

    const created = Date.parse(base.createdAt)
    if (now - created >= DAY_MS) return base
    if (!conv) {
      base.firstContactAt = null
    } else if (
      base.conversation?.lastDirection === "outbound" &&
      Date.parse(base.conversation.lastMessageAt) >= created
    ) {
      base.firstContactAt = base.conversation.lastMessageAt
    } else {
      const first = (await messagesOf(conv.id))
        .filter(
          (m) =>
            m.direction === "outbound" &&
            !m.messageType?.startsWith("TYPE_ACTIVITY") &&
            Date.parse(m.dateAdded) >= created,
        )
        .at(-1)
      base.firstContactAt = first?.dateAdded ?? null
    }
    return base
  })
}

/** Estados de una cita que ya no van a ocurrir. */
const DEAD_VISIT = new Set(["cancelled", "noshow", "invalid"])

/**
 * Las citas que empiezan en las próximas 25 h, de todos los calendarios
 * activos de la subcuenta (GHL las da por calendario, no por subcuenta). El
 * nombre del lead sale de las oportunidades ya leídas: la cita solo trae el
 * id del contacto, y casi siempre su título ya lo nombra.
 */
async function readAppointments(
  client: GhlClient,
  locationId: string,
  paced: PacedReader,
  opportunities: EngineOpportunity[],
): Promise<EngineAppointment[]> {
  const now = Date.now()
  const { calendars } = await paced(() => client.listCalendars(locationId))
  const pages = await mapLimit(
    calendars.filter((c) => c.isActive !== false),
    CONCURRENCY,
    (calendar) =>
      paced(() =>
        client.listCalendarEvents({
          locationId,
          calendarId: calendar.id,
          startTime: now,
          endTime: now + VISIT_HORIZON_MS,
        }),
      ),
  )
  const leadName = new Map(
    opportunities.flatMap((o) => (o.contactId ? [[o.contactId, o.contactName] as const] : [])),
  )
  const seen = new Set<string>()
  return pages
    .flatMap((page) => page.events ?? [])
    .filter((event) => {
      if (event.deleted || DEAD_VISIT.has(event.appointmentStatus ?? "")) return false
      if (seen.has(event.id)) return false
      seen.add(event.id)
      return true
    })
    .map((event) => ({
      id: event.id,
      title: event.title ?? "",
      startTime: event.startTime,
      assignedTo: event.assignedUserId || null,
      leadName: (event.contactId && leadName.get(event.contactId)) || null,
      address: event.address || null,
    }))
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))
}
