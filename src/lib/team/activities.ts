import { normalizeName } from "@/lib/clients/match"
import type { TeamPerson } from "@/lib/team/people"

/**
 * Una actividad del equipo y las reglas que la cuidan: cuándo dos son la misma,
 * qué puede cambiar una fuente automática y qué falta confirmar. Puro: la base
 * se toca en `write.ts`.
 */

export const KINDS = [
  { id: "soporte", name: "Soporte" },
  { id: "configuracion", name: "Configuración" },
  { id: "automatizacion", name: "Automatización" },
  { id: "bot", name: "Bot" },
  { id: "capacitacion", name: "Capacitación" },
  { id: "junta", name: "Junta" },
  { id: "seguimiento", name: "Seguimiento" },
  { id: "otro", name: "Otro" },
] as const
export type ActivityKind = (typeof KINDS)[number]["id"]
export const KIND_IDS = KINDS.map((k) => k.id) as [ActivityKind, ...ActivityKind[]]
export const kindName = (id: ActivityKind) => KINDS.find((k) => k.id === id)?.name ?? "Otro"

export const STATUSES = [
  { id: "hecho", name: "Hecho" },
  { id: "curso", name: "En curso" },
  { id: "pendiente", name: "Pendiente" },
] as const
export type ActivityStatus = (typeof STATUSES)[number]["id"]
export const STATUS_IDS = STATUSES.map((s) => s.id) as [ActivityStatus, ...ActivityStatus[]]
export const statusName = (id: ActivityStatus) => STATUSES.find((s) => s.id === id)!.name

export const SOURCES = [
  { id: "manual", name: "Captura manual" },
  { id: "pendiente", name: "Pendiente cerrado" },
  { id: "implementacion", name: "Implementación" },
  { id: "cita", name: "Cita de Lezgo Suite" },
  { id: "conversacion", name: "Conversación" },
  { id: "videollamada", name: "Videollamada" },
  { id: "calendario", name: "Google Calendar" },
] as const
export type ActivitySource = (typeof SOURCES)[number]["id"]
export const sourceName = (id: ActivitySource) => SOURCES.find((s) => s.id === id)?.name ?? id

export const BODY_MAX = 280

export const clip = (s: string) =>
  s.length > BODY_MAX ? `${s.slice(0, BODY_MAX - 1).trimEnd()}…` : s

/** De dónde salió. `ref` es única: solo puede ser de una actividad. */
export type Evidence = {
  ref: string
  source: ActivitySource
  url: string | null
  title: string | null
}

/** Lo que una persona puede corregir. */
export type ActivityFields = {
  day: string
  person: TeamPerson | null
  clientId: string | null
  ghlLocationId: string | null
  /** Nombre al anotarla. Puede ser un prospecto que no está en el panel. */
  clientName: string | null
  /** Trabajo propio de Lezgo, sin cliente a propósito. */
  internal: boolean
  body: string
  kind: ActivityKind
  status: ActivityStatus
  /** De qué se trata en 2 a 4 palabras: con esto se detecta lo repetido. */
  topic: string | null
  /** Una cita que ya pasó y nadie marcó si se dio. */
  unverified: boolean
}

export type TeamActivity = ActivityFields & {
  id: string
  /** Solo en sesiones: cuándo empezó, ISO. */
  startsAt: string | null
  /** Campos que corrigió una persona. */
  edited: (keyof ActivityFields)[]
  discardedAt: string | null
  sources: Evidence[]
}

export type Incoming = ActivityFields & {
  startsAt: string | null
  sources: Evidence[]
  /** Quien la manda ya vio que es la misma que otra. */
  mergeInto?: string
}

export const hasClient = (a: ActivityFields) =>
  a.internal || Boolean(a.clientId || a.ghlLocationId || a.clientName)

/** Lo que falta confirmar, en palabras. */
export function doubts(a: ActivityFields): string[] {
  return [
    !a.person && "quién",
    !hasClient(a) && "qué cliente",
    a.unverified && "si se dio",
  ].filter((d): d is string => Boolean(d))
}

/** El cliente del panel manda; luego la subcuenta y al final el nombre suelto. */
export function clientKey(a: ActivityFields): string | null {
  if (a.internal) return "interno"
  if (a.clientId) return `cl:${a.clientId}`
  if (a.ghlLocationId) return `loc:${a.ghlLocationId}`
  const name = normalizeName(a.clientName ?? "")
  return name ? `n:${name}` : null
}

const STOP = new Set(
  "para por con sin que los las del una uno unos sus este esta esto cliente cuenta sobre desde hasta donde como cuando tambien lunes martes miercoles jueves viernes sabado domingo ene feb mar abr may jun jul ago sep oct nov dic".split(" "),
)

/** Las palabras que dicen algo, recortadas para que "revisé" y "revisar" cuenten igual. */
export function tokens(text: string): Set<string> {
  const words = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
  return new Set(words.map((w) => (/^\d+$/.test(w) ? w : w.slice(0, 5))))
}

/** 0 = nada en común, 1 = las mismas palabras. */
export function similarity(a: string, b: string) {
  const x = tokens(a)
  const y = tokens(b)
  // Con dos palabras cualquiera se parece a cualquiera: solo cuenta si es idéntico.
  if (Math.min(x.size, y.size) < 3) {
    return x.size > 0 && x.size === y.size && [...x].every((t) => y.has(t)) ? 1 : 0
  }
  const shared = [...x].filter((t) => y.has(t)).length
  return shared / (x.size + y.size - shared)
}

const SAME = 0.6
const SESSION_GAP = 45 * 60_000

function sameWork(a: Incoming, b: TeamActivity) {
  const key = clientKey(a)
  if (!key || key !== clientKey(b)) return false
  if (a.person && b.person && a.person !== b.person) return false
  if (
    a.startsAt &&
    b.startsAt &&
    Math.abs(Date.parse(a.startsAt) - Date.parse(b.startsAt)) < SESSION_GAP
  ) {
    return true
  }
  return a.day === b.day && similarity(a.body, b.body) >= SAME
}

export type Decision =
  | { type: "create" }
  | { type: "update" | "merge" | "ignore"; id: string }

/**
 * Qué hacer con lo que llega: primero por referencia, luego lo que diga quien la
 * manda y al final por parecido. Si coincide con una descartada, se ignora.
 */
/**
 * Cómo se leía cada actividad antes de corregirla, con su mismo id. Se comparan
 * junto con la actual: si no, otra evidencia con la redacción de antes volvería
 * a crear lo que alguien ya corrigió o descartó. `history` va de lo más nuevo a
 * lo más viejo.
 */
export function pastVersions(
  existing: TeamActivity[],
  history: { activityId: string; before: Partial<ActivityFields> }[],
): TeamActivity[] {
  const latest = new Map(existing.map((a) => [a.id, a]))
  const out: TeamActivity[] = []
  for (const { activityId, before } of history) {
    const next = latest.get(activityId)
    if (!next) continue
    const past = { ...next, ...before }
    latest.set(activityId, past)
    out.push(past)
  }
  return out
}

export function decide(input: Incoming, existing: TeamActivity[]): Decision {
  const refs = new Set(input.sources.map((s) => s.ref))
  const known = existing.find((a) => a.sources.some((s) => refs.has(s.ref)))
  if (known) return { type: known.discardedAt ? "ignore" : "update", id: known.id }

  const target = existing.find((a) => a.id === input.mergeInto)
  if (target) return { type: target.discardedAt ? "ignore" : "merge", id: target.id }

  const same = existing.filter((a) => sameWork(input, a))
  const live = same.find((a) => !a.discardedAt)
  if (live) return { type: "merge", id: live.id }
  if (same[0]) return { type: "ignore", id: same[0].id }
  return { type: "create" }
}

const RANK: Record<ActivityStatus, number> = { pendiente: 0, curso: 1, hecho: 2 }
const FIELDS: (keyof ActivityFields)[] = [
  "day", "person", "clientId", "ghlLocationId", "clientName",
  "internal", "body", "kind", "status", "topic", "unverified",
]
const CLIENT_FIELDS = ["clientId", "ghlLocationId", "clientName", "internal"] as const

/**
 * Lo que una fuente automática le cambia a una actividad que ya existe. Nunca lo
 * que corrigió una persona, nunca vacía un dato y nunca regresa un hecho a
 * pendiente. Al unir dos fuentes solo se llena lo que faltaba.
 */
export function patchFrom(
  current: TeamActivity,
  input: Incoming,
  mode: "update" | "merge",
): Partial<ActivityFields> & { startsAt?: string } {
  const next: Partial<ActivityFields> & { startsAt?: string } = {}
  const free = (f: keyof ActivityFields) => !current.edited.includes(f)
  const replace = mode === "update"

  if (free("person") && input.person && (replace || !current.person)) next.person = input.person
  if (
    CLIENT_FIELDS.every(free) &&
    hasClient(input) &&
    (!hasClient(current) || (replace && clientKey(input) !== clientKey(current)))
  ) {
    for (const f of CLIENT_FIELDS) Object.assign(next, { [f]: input[f] })
  }
  if (free("topic") && input.topic && (replace || !current.topic)) next.topic = input.topic

  const advances = RANK[input.status] > RANK[current.status]
  const regresses = RANK[input.status] < RANK[current.status]
  if (free("status") && advances) next.status = input.status
  if (replace && !regresses) {
    if (free("body")) next.body = input.body
    if (free("kind")) next.kind = input.kind
  }
  // Un pendiente que se cumple cuenta el día en que se hizo.
  if (free("day") && (replace ? !regresses : advances)) next.day = input.day
  // Basta con que una fuente demuestre que se dio.
  if (free("unverified") && current.unverified && !input.unverified && input.status === "hecho") {
    next.unverified = false
  }
  if (free("unverified") && replace && advances && input.unverified) next.unverified = true
  if (input.startsAt && (replace || !current.startsAt)) next.startsAt = input.startsAt

  return Object.fromEntries(
    Object.entries(next).filter(([k, v]) => current[k as keyof TeamActivity] !== v),
  )
}

/** Los campos que de verdad cambian, para guardar el antes y el después. */
export function changedFields(current: ActivityFields, next: Partial<ActivityFields>) {
  return FIELDS.filter((f) => next[f] !== undefined && next[f] !== current[f])
}

/** Un compromiso no es trabajo hecho: lo que tiene fecha futura es pendiente. */
export const honestStatus = (status: ActivityStatus, day: string, today: string) =>
  day > today ? ("pendiente" as const) : status

/** Un tipo probable por sus palabras; lo que no se reconoce es "Otro". */
export function guessKind(text: string): ActivityKind {
  const t = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  // "Cargó" es trabajo; sin acento sería el cargo de una tarjeta.
  if (/\bcargó/i.test(text.normalize("NFC")) && !/\bbots?\b/.test(t)) return "configuracion"
  if (/\bcapacit|\bonboarding|\bentren/.test(t)) return "capacitacion"
  if (/\bbots?\b|\bagente de ia|\basistente de ia|\bprompt/.test(t)) return "bot"
  if (/\bautomatiz|\bworkflow|\bflujo|\bdisparador|\bwebhook/.test(t)) return "automatizacion"
  if (/\bjunta|\breunion|\bvideollamada|\bdemo\b/.test(t)) return "junta"
  if (/\bseguimiento|\brecord(ar|e|atorio)|\bmonitore/.test(t)) return "seguimiento"
  if (/\bconfigur|\bconect|\bintegr|\bcarg(ar|ue)|\bplantilla|\busuarios?\b|\bpipeline|\bcampos?\b|\bimport/.test(t)) return "configuracion"
  if (/\berror|\bfalla|\bno (sale|llega|funciona|manda)|\barregl|\bcorreg|\bcorrig|\bsoporte|\bduda|\breconect|\bresolv/.test(t)) return "soporte"
  return "otro"
}
