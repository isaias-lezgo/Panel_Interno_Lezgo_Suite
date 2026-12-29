import type { UsageAccess } from "@/lib/clients/usage"

import type { AppointmentStats, ClosedStats, ContactStats, FunnelStats } from "./crm"
import type { Example } from "./examples"
import type { MessageStats } from "./messages"

/** Una lectura que se cortó por tope o por tiempo. */
export type PartialRead = "mensajes" | "oportunidades" | "contactos"

/**
 * La foto diaria de una subcuenta: números, y hasta tres contactos de ejemplo
 * por regla, con nombre e id. Nunca textos, teléfonos ni correos. Los hallazgos se deducen al mostrarla, en `signals.ts`.
 */
export type MaintenanceStats = {
  partial: PartialRead[]
  timezone: string
  messages: MessageStats
  funnel: FunnelStats
  closed: ClosedStats
  contacts: ContactStats
  appointments: AppointmentStats
  /** R4: de los que no contestaron, a cuántos se les escribió un solo día. */
  follow: { sampled: number; singleAttempt: number }
  /** B3: de una muestra de ganados, a cuántos nadie les volvió a escribir. */
  aftercare: { sampled: number; silent: number }
  /** Usuarios de la subcuenta, sin el equipo Lezgo. */
  userIds: string[]
  /** De esos, los que no son administradores; falta antes del 30 de diciembre de 2026. */
  advisorIds?: string[]
  /** Con contactos asignados o ventas cerradas recientes; falta en las primeras fotos. */
  activeUserIds?: string[]
  /** Por id, sin el equipo Lezgo; falta en las primeras fotos. */
  userNames?: Record<string, string>
  /** A quién le pasó, por condición; falta en las primeras fotos. */
  examples?: Record<string, Example[]>
  /** Contactos sin actividad en 90 días. */
  dormant: number
  dnd: number
}

export type MaintenanceReading =
  | ({ access: "ok" } & MaintenanceStats)
  | { access: Exclude<UsageAccess, "ok"> }
