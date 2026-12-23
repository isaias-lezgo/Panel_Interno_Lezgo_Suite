import type { GhlCalendarEvent, GhlContact, GhlMessage, GhlOpportunity, GhlPipeline } from "@/lib/ghl/client"
import { mexicoDay } from "@/lib/time"

import { noCollect, type Collect } from "./examples"
import { median } from "./messages"

/** El CRM de una subcuenta en números: embudo, cierres, contactos y citas. */

const DAY = 86_400_000
/** Un lead recién llegado todavía no debería haberse movido. */
const FRESH_DAYS = 3
const STALE_DAYS = 21
const CLOSED_DAYS = 90

/** Lo que no dice de dónde vino: ausente, `Other` o capturado a mano. */
export const NO_SOURCE = "sin_origen"

export type FunnelStats = {
  open: number
  unassigned: number
  stale21d: number
  /** En la primera etapa de su embudo y con más de 3 días ahí. */
  firstStageOld: number
  /** La primera etapa, si todos esos están en la misma. */
  firstStageName: string | null
  /** 0 a 1, entre las asignadas. */
  topOwnerShare: number | null
  ownerIds: string[]
  /** La etapa intermedia con más leads. */
  worstStage: { name: string; count: number; medianDays: number } | null
  /** Solo de embudos con oportunidades. */
  maxStages: number
  usedStages: number
  totalStages: number
  /** Las vacías, por nombre; falta en las primeras fotos. */
  unusedStages?: string[]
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
): FunnelStats {
  const used = new Set(open.map((o) => o.pipelineId))
  const live = pipelines
    .filter((p) => used.has(p.id))
    .map((p) => ({ ...p, stages: [...p.stages].sort((a, b) => a.position - b.position) }))
  const names = new Map(live.flatMap((p) => p.stages.map((s) => [s.id, s.name] as const)))
  const first = new Set(live.flatMap((p) => p.stages.slice(0, 1).map((s) => s.id)))
  const middle = new Set(live.flatMap((p) => p.stages.slice(1, -1).map((s) => s.id)))
  const inStage = (o: GhlOpportunity) => daysSince(o.lastStageChangeAt ?? o.createdAt, now)

  const stuckFirst = open.filter((o) => first.has(o.pipelineStageId) && inStage(o) > FRESH_DAYS)
  const [topFirst] = tally(stuckFirst, (o) => o.pipelineStageId)
  const [topMiddle] = tally(
    open.filter((o) => middle.has(o.pipelineStageId)),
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
  const stale = open.filter((o) => inStage(o) > STALE_DAYS)
  const unassigned = open.filter((o) => !o.assignedTo)
  const inUse = new Set(open.map((o) => o.pipelineStageId))
  note("E1", stuckFirst)
  note("E2", stale)
  note("T1.sin_asesor", unassigned)
  if (topMiddle) note("E5", open.filter((o) => o.pipelineStageId === topMiddle[0]))

  return {
    open: open.length,
    unassigned: unassigned.length,
    stale21d: stale.length,
    firstStageOld: stuckFirst.length,
    firstStageName:
      topFirst?.[1] === stuckFirst.length ? (names.get(topFirst[0]) ?? null) : null,
    topOwnerShare: owners[0] ? owners[0][1] / assigned.length : null,
    ownerIds: owners.map(([id]) => id),
    worstStage: topMiddle
      ? {
          name: names.get(topMiddle[0]) ?? "",
          count: topMiddle[1],
          medianDays: Math.round(
            median(open.filter((o) => o.pipelineStageId === topMiddle[0]).map(inStage)) ?? 0,
          ),
        }
      : null,
    maxStages: Math.max(0, ...live.map((p) => p.stages.length)),
    usedStages: [...inUse].filter((id) => names.has(id)).length,
    totalStages: names.size,
    unusedStages: [...names].flatMap(([id, name]) => (inUse.has(id) ? [] : [name])).slice(0, 3),
  }
}

export type ClosedStats = {
  won: number
  lost: number
  wonNoValue: number
  lostNoReason: number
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
  const noReason = recentLost.filter((o) => !o.lostReasonId)
  for (const o of noValue) collect("E3.sin_monto", o.contactId, Date.parse(o.lastStatusChangeAt!))
  for (const o of noReason) collect("E6", o.contactId, Date.parse(o.lastStatusChangeAt!))
  return {
    won: recentWon.length,
    lost: recentLost.length,
    wonNoValue: noValue.length,
    lostNoReason: noReason.length,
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
