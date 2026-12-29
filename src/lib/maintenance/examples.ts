import type { GhlContact } from "@/lib/ghl/client"
import { mexicoDay } from "@/lib/time"

import { mainFailure, type FailureKind } from "./messages"
import type { MaintenanceStats } from "./reading"

/**
 * A quién le pasó lo que dice cada hallazgo. Las mismas reglas que cuentan
 * anotan aquí a quién contaron, para que un ejemplo no contradiga su cifra.
 * Se guardan nombre e id del contacto: ni teléfono, ni correo, ni mensajes.
 */

export const EXAMPLES = 3
/** De más, por si alguno ya se borró o no tiene nombre. */
const CANDIDATES = 20
const NAME_MAX = 40

export type Example = {
  /** `null` si el contacto no tiene nombre capturado. */
  name: string | null
  /** `null` si es un usuario o una etapa: no hay contacto que abrir. */
  contactId: string | null
  /** Día del mensaje o de la cita, en GMT-6. */
  day?: string
}

type Candidate = { contactId: string; order: number; day?: string }

/** Anota a quien cuenta una regla. Van primero los de `order` más alto. */
export type Collect = (
  key: string,
  contactId: string | undefined,
  order: number,
  /** Cuándo pasó, si esa fecha ayuda a encontrarlo. */
  at?: string,
) => void

export const noCollect: Collect = () => {}

export function createCollector() {
  const found = new Map<string, Map<string, Candidate>>()
  const collect: Collect = (key, contactId, order, at) => {
    if (!contactId) return
    const list = found.get(key) ?? new Map<string, Candidate>()
    found.set(key, list)
    if ((list.get(contactId)?.order ?? -Infinity) >= order) return
    list.set(contactId, { contactId, order, ...(at && { day: mexicoDay(at) }) })
  }
  const candidates = () =>
    Object.fromEntries(
      [...found].map(([key, list]) => [
        key,
        [...list.values()].sort((a, b) => b.order - a.order).slice(0, CANDIDATES),
      ]),
    )
  return { collect, candidates }
}

/**
 * El nombre como se puede escribir en un mensaje. Lo captura un desconocido: un
 * enlace, un correo o un teléfono en ese campo no es un nombre.
 */
export function cleanName(name: string | null | undefined): string | null {
  // NFKC pasa las letras decorativas ("𝗔𝗻𝗮") a letras normales.
  const text = (name ?? "")
    .normalize("NFKC")
    .replace(/[\p{C}\p{Extended_Pictographic}*_~`"“”{}<>[\]]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\d(]+|[^\p{L}\d).]+$/gu, "")
  if (!/\p{L}{2}/u.test(text)) return null
  if (/https?:|www\.|@|\w\.(com|mx|net|org|io|app|link|ly|me)\b|(\d[\s-]*){7}/i.test(text)) return null
  if (/^(guest visitor|unknown|undefined|null|sin nombre|test|prueba)\b/i.test(text)) return null
  const shouting = text === text.toUpperCase() && text.length > 3
  const cased = (shouting ? text.toLowerCase() : text)
    .split(" ")
    .map((w, i) => (i > 0 && PARTICLES.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ")
  // Por letras y no por unidades: media letra rompe el JSON y Neon rechaza la foto.
  const letters = [...cased]
  return letters.length > NAME_MAX ? `${letters.slice(0, NAME_MAX - 1).join("").trimEnd()}…` : cased
}

const PARTICLES = /^(de|del|la|las|los|y|e)$/

/** "Ana López" ayuda a encontrarla más que "Ana", y "Ana" más que "Db". */
const quality = ({ name }: Example) =>
  !name ? 0 : /^\p{L}{3,}( \p{L}+)* \p{L}{3,}/u.test(name) ? 3 : /^\p{L}{3,}/u.test(name) ? 2 : 1

export const byQuality = (a: Example, b: Example) => quality(b) - quality(a)

export const nameOfContact = (c: Pick<GhlContact, "firstName" | "lastName" | "contactName">) =>
  cleanName(`${c.firstName ?? ""} ${c.lastName ?? ""}`) ?? cleanName(c.contactName)

/** Hasta tres por regla, primero los que tienen mejor nombre. `names` solo trae a los que existen. */
export function nameExamples(
  candidates: Record<string, Candidate[]>,
  names: Map<string, string | null>,
): Record<string, Example[]> {
  return Object.fromEntries(
    Object.entries(candidates).flatMap(([key, list]) => {
      const known = list.flatMap(({ contactId, day }): Example[] => {
        const name = names.get(contactId)
        return name === undefined ? [] : [{ name, contactId, ...(day && { day }) }]
      })
      known.sort(byQuality)
      return known.length > 0 ? [[key, known.slice(0, EXAMPLES)] as const] : []
    }),
  )
}

const failureOf: Record<string, FailureKind> = {
  "S1.desconectado": "disconnected",
  "S1.caida": "recovered",
  "S1.sin_numero": "unrouted",
  "S1.saldo": "funds",
  "S1.configuracion": "setup",
}

/** Usuarios sin leads ni mensajes. */
export const idleUsers = (r: MaintenanceStats) => {
  const active = new Set([
    ...r.funnel.ownerIds,
    ...Object.keys(r.messages.byUser),
    ...(r.activeUserIds ?? []),
  ])
  return r.userIds.filter((id) => !active.has(id))
}

/** Los ejemplos de un hallazgo; vacío si no hay a quién señalar. */
export function examplesOf(condition: string, r: MaintenanceStats, minReplies: number): Example[] {
  const users = (ids: string[]) =>
    ids
      .flatMap((id) => {
        const name = r.userNames?.[id]
        return name ? [{ name, contactId: null }] : []
      })
      .slice(0, EXAMPLES)
  switch (condition) {
    case "T1.concentrado":
      return users(r.funnel.ownerIds.slice(0, 1))
    case "T2":
      return users(idleUsers(r))
    case "T3": {
      const slowest = Object.entries(r.messages.byUser)
        .filter(([, u]) => u.replies >= minReplies && u.medianMin !== null)
        .sort((a, b) => b[1].medianMin! - a[1].medianMin!)[0]
      return slowest ? users([slowest[0]]) : []
    }
    case "E7.sin_uso":
      return (r.funnel.unusedStages ?? [])
        .slice(0, EXAMPLES)
        .map((name) => ({ name: `"${name}"`, contactId: null }))
    case "S1.sin_entregar":
      return r.examples?.[`S1.${mainFailure(r.messages.failed)}`] ?? []
    default:
      return r.examples?.[failureOf[condition] ? `S1.${failureOf[condition]}` : condition] ?? []
  }
}

/** Un solo culpable no es "por ejemplo". */
const SINGLE = new Set(["T1.concentrado", "T3"])

/** El ejemplo va pegado al problema, antes de la solución. Un punto entre comillas es de una etapa. */
export function withExamples(text: string, condition: string, examples: Example[] | undefined): string {
  const who = exampleSentence(condition, examples)
  if (!who) return text
  const fact = text.match(/^(?:"[^"]*"|[^"])*?[.!?](?=\s+[\p{Lu}¿¡])/u)?.[0] ?? text
  return `${fact} ${who}${text.slice(fact.length)}`
}

/** "Por ejemplo: Ana López, Luis Mora y Rosa Díaz." Sin nombres, nada. */
export function exampleSentence(condition: string, examples: Example[] | undefined): string {
  const names = [...new Set((examples ?? []).flatMap((e) => e.name ?? []))].slice(0, EXAMPLES)
  if (names.length === 0) return ""
  const list = new Intl.ListFormat("es", { type: "conjunction" }).format(names)
  return `${SINGLE.has(condition) ? "Es" : "Por ejemplo:"} ${list}.`
}
