import { shiftDay } from "@/lib/clients/usage"
import { daysBetween, mexicoDay } from "@/lib/time"

import type { Finding, SignalId } from "./signals"

/** Qué pasó con cada punto que se le mandó a un cliente. */

/** El resultado sale a los 28 días, o antes si lleva 7 sin dispararse. */
export const RESULT_DAYS = 28
const CLEAR_DAYS = 7
/** Menos que esto es ruido, no un cambio. */
const CHANGE = 0.2

export type Action = {
  id: string
  batchId: string
  kind: "sent" | "dismissed"
  locationId: string
  signal: SignalId
  condition: string
  value: number
  format: Finding["format"]
  better: Finding["better"]
  createdAt: string
  undoneAt: string | null
}

export type Outcome = "waiting" | "resolved" | "improved" | "same" | "worse" | "no_data"

export const outcomeLabel: Record<Outcome, string> = {
  waiting: "En espera",
  resolved: "Resuelto",
  improved: "Mejoró",
  same: "Sigue igual",
  worse: "Empeoró",
  no_data: "Sin datos",
}

/** Un día leído. `judged: false` es "no se pudo saber", no "ya va bien". */
export type SignalDay = { day: string; finding: Finding | null; judged: boolean }

/** El resultado y el día en que se supo. */
export function outcomeOf(
  action: Action,
  history: SignalDay[],
  today: string,
): { outcome: Outcome; at: string | null } {
  const sent = mexicoDay(action.createdAt)
  const due = shiftDay(sent, RESULT_DAYS)
  const after = history
    .filter((d) => d.day > sent && d.day <= due)
    .sort((a, b) => a.day.localeCompare(b.day))
  const fires = (d: SignalDay) => d.finding?.condition === action.condition

  let clearSince: string | null = null
  for (const d of after) {
    if (!d.judged || fires(d)) clearSince = null
    else {
      clearSince ??= d.day
      if (daysBetween(clearSince, d.day) >= CLEAR_DAYS - 1) return { outcome: "resolved", at: d.day }
    }
  }
  if (today < due) return { outcome: "waiting", at: null }

  // Una lectura de hace semanas no dice cómo va hoy.
  const last = after.filter((d) => d.judged && d.day >= shiftDay(due, -CLEAR_DAYS)).at(-1)
  if (!last) return { outcome: "no_data", at: due }
  if (!fires(last)) return { outcome: "resolved", at: due }
  if (action.better === "zero" || action.value === 0) return { outcome: "same", at: due }
  const change = (last.finding!.value - action.value) / action.value
  if (change <= -CHANGE) return { outcome: "improved", at: due }
  return { outcome: change >= CHANGE ? "worse" : "same", at: due }
}
