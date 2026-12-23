import type { SkipReason } from "./config"
import type { Pass } from "./schedule"

/**
 * Lo que una corrida del motor deja anotado para la vista (`body` del renglón
 * `run`). Todo cuenta **avisos** salvo donde dice leads.
 *
 * Las corridas anteriores al 23 de diciembre de 2026 solo guardaron las cinco
 * primeras cifras: `fates` llega `null` y la vista dice que no se guardaba el
 * motivo, en vez de adivinarlo.
 */

/** Qué pasó con cada aviso detectado. Suman `alerts`. */
export type AlertFate =
  /** Salió en esta corrida. */
  | "enviado"
  | "simulado"
  | "bitacora"
  | "fallo"
  /** Ya se le había dicho y el lead sigue igual. */
  | "ya-avisado"
  /** Quedan para la siguiente corrida por el tope de leads o de mensajes. */
  | "tope"
  /** Su destinatario no tiene línea o contacto. */
  | "sin-linea"
  | SkipReason

export type RunStats = {
  opportunities: number
  totalOpen: number
  watchDays: number | null
  visits: number | null
  alerts: number
  /** Leads distintos que piden atención. `null` = no se guardaba. */
  leads: number | null
  fates: Partial<Record<AlertFate, number>> | null
  /** Asesores con los avisos apagados y cuántos avisos se perdieron de cada uno. */
  muted: Record<string, number>
  /** Avisos enviados cuyo lead ya se atendió, encontrados en esta corrida. `null` = no se midió. */
  attended: number | null
}

const number = (value: unknown) => (typeof value === "number" ? value : null)

/** Lee el `body` de un renglón `run`; `null` si no se entiende. */
export function parseRunStats(body: string): RunStats | null {
  try {
    const raw = JSON.parse(body) as Record<string, unknown>
    if (!raw || typeof raw !== "object") return null
    const opportunities = number(raw.opportunities) ?? 0
    return {
      opportunities,
      totalOpen: number(raw.totalOpen) ?? opportunities,
      watchDays: number(raw.watchDays),
      visits: number(raw.visits),
      alerts: number(raw.alerts) ?? 0,
      leads: number(raw.leads),
      fates: (raw.fates as RunStats["fates"]) ?? null,
      muted: (raw.muted as RunStats["muted"]) ?? {},
      attended: number(raw.attended),
    }
  } catch {
    return null
  }
}

/** Cómo le fue al motor en una subcuenta. */
export type AccountRuns = {
  subaccountId: string
  /** Corridas buenas y malas de las últimas 24 h, de las dos pasadas. */
  ok24h: number
  failed24h: number
  lastOkAt: string | null
  lastFailure: { at: string; pass: Pass; error: string } | null
  /** La última revisión completa: de aquí sale el "ahora mismo". */
  full: { at: string; stats: RunStats } | null
}
