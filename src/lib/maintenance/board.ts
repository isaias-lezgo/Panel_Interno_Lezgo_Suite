import { shiftDay } from "@/lib/clients/usage"
import { mexicoDay } from "@/lib/time"

import type { FollowUp, LocatedFinding } from "./batch"
import type { Example } from "./examples"
import type { Action, SignalDay } from "./followup"
import type { PartialRead, MaintenanceStats } from "./reading"
import { canJudge, evaluate, type SignalContext, type SignalId } from "./signals"

export type MaintenanceLocation = {
  id: string
  name: string
  /** Solo manda por WhatsApp API: no es un error, da contexto. */
  onlyWhatsappApi: boolean
  partial: PartialRead[]
  /** Día de la lectura si ya no es de hoy ni de ayer; con ella no se recomienda. */
  staleDay: string | null
  insufficient: SignalId[]
  /** El diagnóstico de Claude y su día; `null` sin revisión vigente. */
  summary: string | null
  reviewedDay: string | null
  /** Lo que Claude notó aparte de las señales, con sus conversaciones. */
  observations: { text: string; examples: Example[] }[]
}

export type MaintenanceRow = {
  clientId: string
  clientName: string
  clientSlug: string
  mrr: number | null
  locations: MaintenanceLocation[]
  /** Tiene varias subcuentas, aunque alguna no se haya podido leer. */
  many: boolean
  /** Su contacto en Lezgo Suite, de donde el equipo le escribe. */
  chatUrl: string
  batch: LocatedFinding[]
  /** Hasta cuándo no sale otra tanda. */
  nextAt: string | null
  /** Lo que redactó Claude, por `findingKey`. */
  paragraphs: Record<string, string>
  ours: LocatedFinding[]
  /** Todos los hallazgos, de lo más importante a lo menos. */
  all: LocatedFinding[]
  /** Por `findingKey`: lo que Claude anotó de las conversaciones citadas. */
  notes: Record<string, string>
  followUps: FollowUp[]
}

export type MaintenanceBoard = {
  rows: MaintenanceRow[]
  readAt: string | null
  /** Nombres de las subcuentas de clientes vigentes que no se pudieron leer. */
  unread: string[]
  error: string | null
}

/** Cómo iba en un día lo que se mandó, contra su propia condición. */
export function signalDay(
  action: Pick<Action, "signal" | "condition" | "value">,
  stats: MaintenanceStats,
  ctx: SignalContext,
): SignalDay {
  const day = ctx.today
  if (action.signal === "L2") return sourceDay(action, stats, day)
  const { firing, insufficient } = evaluate(stats, { ...ctx, usOnly: false })
  const finding = firing.find((f) => f.condition === action.condition)
  if (finding) return { day, finding, judged: true }
  // Si ahora falla otra cosa de la misma entrega, esta quedó tapada, no resuelta.
  const hidden = action.signal === "S1" && firing.some((f) => f.signal === "S1")
  const judged =
    !insufficient.includes(action.signal) && !hidden && canJudge(action.condition, stats, ctx)
  return { day, finding: null, judged }
}

/**
 * Un origen apagado deja de dispararse solo porque su mes bueno sale de la
 * ventana. Se resolvió si volvió a traer leads, no por eso.
 */
function sourceDay(
  action: Pick<Action, "condition" | "value" | "signal">,
  stats: MaintenanceStats,
  day: string,
): SignalDay {
  const source = action.condition.slice("L2.".length)
  const since = shiftDay(day, -7)
  const back = Object.entries(stats.contacts.byDay).some(
    ([d, c]) => d >= since && d < day && (c.sources[source] ?? 0) > 0,
  )
  return {
    day,
    judged: true,
    finding: back
      ? null
      : {
          signal: "L2", condition: action.condition, value: action.value, severity: "warn",
          format: "count", better: "zero", base: 0, text: "", paragraph: "", audience: "client",
        },
  }
}

/** Descartado por el equipo hace menos de 60 días. */
export const isDismissed = (
  f: { locationId: string; signal: SignalId },
  actions: Action[],
  today: string,
) =>
  actions.some(
    (a) =>
      a.kind === "dismissed" && !a.undoneAt && a.locationId === f.locationId &&
      a.signal === f.signal && today < shiftDay(mexicoDay(a.createdAt), 60),
  )

export const boardFilters = ["recomendar", "nuestro", "seguimiento", "mejoraron"] as const
export type BoardFilter = (typeof boardFilters)[number]

export function inFilter(row: MaintenanceRow, filter: BoardFilter, today: string): boolean {
  if (filter === "recomendar") return row.batch.length > 0
  if (filter === "nuestro") return row.ours.length > 0
  const sent = row.followUps.filter((f) => f.action.kind === "sent" && !f.action.undoneAt)
  if (filter === "seguimiento") return sent.some((f) => f.outcome === "waiting")
  return sent.some(
    (f) =>
      (f.outcome === "resolved" || f.outcome === "improved") &&
      f.at !== null && f.at >= shiftDay(today, -30),
  )
}
