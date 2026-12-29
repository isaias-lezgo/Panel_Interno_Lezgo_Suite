import type { GhlCalendarEvent, GhlContact, GhlMessage, GhlOpportunity, GhlPipeline } from "@/lib/ghl/client"
import { plain } from "@/lib/mcp/answer"
import { mexicoDay } from "@/lib/time"

import { noCollect, type Collect } from "./examples"
import { median } from "./messages"

/** El CRM de una subcuenta en números: embudo, cierres, contactos y citas. */

const DAY = 86_400_000
/** Lo que un asesor tiene para mover a un lead de la primera etapa. */
const FRESH_DAYS = 7
const STALE_DAYS = 30
/** Sin asesor no es problema mientras el bot lo atiende; pasado esto, ya nadie lo ve. */
const ABANDONED_DAYS = 14
/** Etapas donde un lead se deja a propósito: ahí no está atorado. */
const PARKED =
  /descart|perdid|no interesad|no calific|no contest|nutricion|nurtur|reactivacion|largo plazo|futuro|en pausa|spam|basura/
const CLOSED_DAYS = 90

/** Lo que no dice de dónde vino: ausente, `Other` o capturado a mano. */
export const NO_SOURCE = "sin_origen"

export type FunnelStats = {
  open: number
  /**
   * Sin asesor, sin plática y con más de 14 días en su etapa: ni se atiende ni se
   * da por perdido. Este y los tres de abajo faltan en las fotos anteriores al 30
   * de diciembre de 2026.
   */
  abandoned?: number
  /** Con asesor y fuera de una etapa de espera. Sobre estos se juzga al equipo. */
  owned?: number
  /** De esos, sin plática y con más de 30 días en su etapa. */
  ownedStale?: number
  /** De esos, con más de 7 días en la primera etapa de su embudo. */
  ownedFirst?: number
  /** La primera etapa, si todos esos están en la misma. */
  firstStageName: string | null
  /** 0 a 1, entre las asignadas. */
  topOwnerShare: number | null
  ownerIds: string[]
  /** La etapa intermedia con más leads con asesor. */
  worstStage: { name: string; count: number; medianDays: number } | null
  /** Solo de embudos con oportunidades. */
  maxStages: number
  totalStages: number
}

const daysSince = (at: string | null | undefined, now: number) =>
  at ? (now - Date.parse(at)) / DAY : 0

function tally<T>(items: T[], key: (item: T) => string) {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

export function summarizeFunnel(
  open: GhlOpportunity[],
  pipelines: GhlPipeline[],
  now: number,
  collect: Collect = noCollect,
  /** Los más viejos, si `open` se cortó: solo cuentan para los abandonados. */
  older: GhlOpportunity[] = [],
  /** Contactos con plática esta semana. */
  talking: ReadonlySet<string> = new Set(),
): FunnelStats {
  const used = new Set(open.map((o) => o.pipelineId))
  const live = pipelines
    .filter((p) => used.has(p.id))
    .map((p) => ({ ...p, stages: [...p.stages].sort((a, b) => a.position - b.position) }))
  const names = new Map(live.flatMap((p) => p.stages.map((s) => [s.id, s.name] as const)))
  const first = new Set(live.flatMap((p) => p.stages.slice(0, 1).map((s) => s.id)))
  const middle = new Set(live.flatMap((p) => p.stages.slice(1, -1).map((s) => s.id)))
  const inStage = (o: GhlOpportunity) => daysSince(o.lastStageChangeAt ?? o.createdAt, now)

  const active = (o: GhlOpportunity) => !PARKED.test(plain(names.get(o.pipelineStageId) ?? ""))
  const quiet = (o: GhlOpportunity, days: number) =>
    inStage(o) > days && !talking.has(o.contactId ?? "")

  const owned = open.filter((o) => o.assignedTo && active(o))
  const stuckFirst = owned.filter((o) => first.has(o.pipelineStageId) && inStage(o) > FRESH_DAYS)
  const [topFirst] = tally(stuckFirst, (o) => o.pipelineStageId)
  const [topMiddle] = tally(
    owned.filter((o) => middle.has(o.pipelineStageId)),
    (o) => o.pipelineStageId,
  )
  const assigned = open.filter((o) => o.assignedTo)
  const owners = tally(assigned, (o) => o.assignedTo!)

  // Primero los de cambio más reciente: son los que todavía se pueden rescatar.
  const note = (key: string, list: GhlOpportunity[]) => {
    for (const o of list) {
      collect(key, o.contactId, Date.parse(o.lastStageChangeAt ?? o.createdAt ?? "") || 0)
    }
  }
  const stale = owned.filter((o) => quiet(o, STALE_DAYS))
  const abandoned = [...new Map([...open, ...older].map((o) => [o.id, o])).values()].filter(
    (o) => !o.assignedTo && active(o) && quiet(o, ABANDONED_DAYS),
  )
  const worst = topMiddle ? owned.filter((o) => o.pipelineStageId === topMiddle[0]) : []
  note("E1.con_asesor", stuckFirst)
  note("E2.con_asesor", stale)
  note("T1.abandonados", abandoned)
  note("E5.con_asesor", worst)

  return {
    open: open.length,
    abandoned: abandoned.length,
    owned: owned.length,
    ownedStale: stale.length,
    ownedFirst: stuckFirst.length,
    firstStageName:
      topFirst?.[1] === stuckFirst.length ? (names.get(topFirst[0]) ?? null) : null,
    topOwnerShare: owners[0] ? owners[0][1] / assigned.length : null,
    ownerIds: owners.map(([id]) => id),
    worstStage: topMiddle
      ? {
          name: names.get(topMiddle[0]) ?? "",
          count: topMiddle[1],
          medianDays: Math.round(median(worst.map(inStage)) ?? 0),
        }
      : null,
    maxStages: Math.max(0, ...live.map((p) => p.stages.length)),
    totalStages: names.size,
  }
}

export type ClosedStats = {
  won: number
  lost: number
  wonNoValue: number
  /** Las que un asesor dio por perdidas: a las que descartó el bot no les falta nada. */
  lostOwned?: number
  lostOwnedNoReason?: number
  /** La lectura se cortó: que no haya cierres no prueba nada. */
  truncated: boolean
}

export const closedWithin = (o: GhlOpportunity, days: number, now: number) =>
  Boolean(o.lastStatusChangeAt) && daysSince(o.lastStatusChangeAt, now) <= days

export function summarizeClosed(
  won: GhlOpportunity[],
  lost: GhlOpportunity[],
  truncated: boolean,
  now: number,
  collect: Collect = noCollect,
): ClosedStats {
  const recentWon = won.filter((o) => closedWithin(o, CLOSED_DAYS, now))
  const recentLost = lost.filter((o) => closedWithin(o, CLOSED_DAYS, now))
  const noValue = recentWon.filter((o) => !o.monetaryValue)
  const lostOwned = recentLost.filter((o) => o.assignedTo)
  const noReason = lostOwned.filter((o) => !o.lostReasonId)
  for (const o of noValue) collect("E3.sin_monto", o.contactId, Date.parse(o.lastStatusChangeAt!))
  for (const o of noReason) collect("E6.con_asesor", o.contactId, Date.parse(o.lastStatusChangeAt!))
  return {
    won: recentWon.length,
    lost: recentLost.length,
    wonNoValue: noValue.length,
    lostOwned: lostOwned.length,
    lostOwnedNoReason: noReason.length,
    truncated,
  }
}

export type ContactDay = {
  total: number
  withoutOpportunity: number
  sources: Record<string, number>
}
export type ContactStats = {
  recent: number
  withoutOpportunity: number
  /** Por día en GMT-6. */
  byDay: Record<string, ContactDay>
}

export function sourceOf(c: GhlContact): string {
  const source = c.attributionSource?.sessionSource
  return !source || source === "Other" || source === "CRM UI" ? NO_SOURCE : source
}

export function summarizeContacts(contacts: GhlContact[]): ContactStats {
  const byDay: ContactStats["byDay"] = {}
  for (const c of contacts) {
    if (!c.dateAdded) continue
    const day = (byDay[mexicoDay(c.dateAdded)] ??= { total: 0, withoutOpportunity: 0, sources: {} })
    day.total++
    if (!c.opportunities?.length) day.withoutOpportunity++
    const source = sourceOf(c)
    day.sources[source] = (day.sources[source] ?? 0) + 1
  }
  const days = Object.values(byDay)
  return {
    recent: days.reduce((s, d) => s + d.total, 0),
    withoutOpportunity: days.reduce((s, d) => s + d.withoutOpportunity, 0),
    byDay,
  }
}

export type AppointmentStats = {
  past: number
  showed: number
  noshow: number
  unmarked: number
  /** Agendadas en los próximos 30 días; falta en las primeras fotos. */
  upcoming?: number
  /** Canceladas en los mismos 60 días: el calendario se usa. */
  cancelled?: number
}

/** E4 y L1. `imported` son los días de importación, que esas reglas no cuentan. */
export function collectContacts(contacts: GhlContact[], imported: Set<string>, collect: Collect) {
  for (const c of contacts) {
    if (!c.dateAdded || imported.has(mexicoDay(c.dateAdded))) continue
    if (!c.opportunities?.length) collect("E4", c.id, Date.parse(c.dateAdded))
    if (sourceOf(c) === NO_SOURCE) collect("L1", c.id, Date.parse(c.dateAdded))
  }
}

export function summarizeAppointments(
  events: GhlCalendarEvent[],
  now: number,
  collect: Collect = noCollect,
): AppointmentStats {
  const kept = events.filter((e) => !e.deleted && e.appointmentStatus !== "invalid")
  const live = kept.filter((e) => e.appointmentStatus !== "cancelled")
  const past = live.filter((e) => Date.parse(e.startTime) < now)
  const count = (...statuses: string[]) =>
    past.filter((e) => statuses.includes(e.appointmentStatus ?? "")).length
  for (const e of past) {
    const key = { noshow: "C2", confirmed: "C3", new: "C3" }[e.appointmentStatus ?? ""]
    if (key) collect(key, e.contactId, Date.parse(e.startTime), new Date(e.startTime).toISOString())
  }
  return {
    past: past.length,
    showed: count("showed"),
    noshow: count("noshow"),
    unmarked: count("confirmed", "new"),
    upcoming: live.length - past.length,
    cancelled: kept.length - live.length,
  }
}

/**
 * Contactos que ya se dieron por perdidos, con la fecha, y sin otra oportunidad
 * abierta: el bot o el equipo ya decidieron, no están desatendidos.
 */
export function discardedContacts(lost: GhlOpportunity[], open: GhlOpportunity[]) {
  const live = new Set(open.map((o) => o.contactId))
  const out = new Map<string, string>()
  for (const { contactId: id, lastStatusChangeAt: at } of lost) {
    if (id && at && !live.has(id) && at > (out.get(id) ?? "")) out.set(id, at)
  }
  return out
}

/** R4. `null` si el lead contestó: ahí no hay intento que juzgar. */
export function isSingleAttempt(messages: GhlMessage[]): boolean | null {
  if (messages.some((m) => m.direction === "inbound")) return null
  return new Set(messages.map((m) => mexicoDay(m.dateAdded))).size <= 1
}

/** B3. Nada salió hacia el contacto después de ganar la venta. */
export const isSilentAfter = (messages: GhlMessage[], wonAt: string) =>
  !messages.some(
    (m) => m.direction === "outbound" && Date.parse(m.dateAdded) > Date.parse(wonAt),
  )
