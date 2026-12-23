import { shiftDay } from "@/lib/clients/usage"

import type { MaintenanceStats } from "./reading"
import { evaluate } from "./signals"

/** Qué cuentas le tocan hoy a Claude. */

export const QUEUE_SIZE = 8
const REVIEW_EVERY_DAYS = 7
/** Con menos contactos que escribieron no hay de dónde leer. */
const MIN_WRITERS = 5
/** Con esto ya hay un bot o una automatización que revisar. */
const MIN_AUTOMATIC = 10

export type QueueAccount = {
  locationId: string
  reviewedDay: string | null
  /** Tiene un hallazgo grave que no estaba en su última revisión. */
  newCritical: boolean
  zombie: boolean
  /** Primeros 45 días: solo si ya manda mensajes automáticos. */
  ramp: boolean
  automatic: number
  writers: number
}

export function pickQueue(accounts: QueueAccount[], today: string, size = QUEUE_SIZE): string[] {
  const due = (a: QueueAccount) =>
    a.reviewedDay === null || a.reviewedDay <= shiftDay(today, -REVIEW_EVERY_DAYS)
  return accounts
    .filter(
      (a) =>
        a.reviewedDay !== today && !a.zombie && (!a.ramp || a.automatic >= MIN_AUTOMATIC) &&
        a.writers >= MIN_WRITERS && (a.newCritical || due(a)),
    )
    .sort(
      (a, b) =>
        Number(b.newCritical) - Number(a.newCritical) ||
        (a.reviewedDay ?? "").localeCompare(b.reviewedDay ?? "") ||
        b.writers - a.writers,
    )
    .slice(0, size)
    .map((a) => a.locationId)
}

/** Lo grave no depende de implementaciones ni del historial de bajas. */
export const criticalConditions = (stats: MaintenanceStats, today: string) =>
  evaluate(stats, { usOnly: false, dnd30DaysAgo: null, implementations: [], today }).findings
    .filter((f) => f.severity === "critical")
    .map((f) => f.condition)
