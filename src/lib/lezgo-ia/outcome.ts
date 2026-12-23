import type { AlertKind } from "./engine"

/**
 * ¿Sirvió el aviso? Sin red: `run.ts` lee y guarda.
 *
 * Un aviso está **atendido** si, después de mandarlo, alguien del equipo hizo
 * algo con ese lead: salió un mensaje, la oportunidad cambió de etapa o se
 * cerró. Un mensaje automático también cuenta —GHL no distingue al bot de una
 * persona—, y la vista lo dice.
 *
 * El resultado es un renglón `outcome` en `lezgo_ia_notifications` que
 * comparte `run_id`, destinatario y `key` con el aviso. Su id sale del id del
 * aviso: revisarlo dos veces no lo duplica.
 */

export type OutcomeVia = "mensaje" | "etapa" | "ganada" | "perdida" | "cerrada"

export const outcomeLabel: Record<OutcomeVia, string> = {
  mensaje: "Se le escribió al lead",
  etapa: "Cambió de etapa",
  ganada: "Se ganó",
  perdida: "Se marcó perdida",
  cerrada: "Se cerró",
}

/** Cuánto se espera a que el equipo atienda un aviso. Después ya no se revisa. */
export const OUTCOME_DAYS = 14

/** Los avisos que hablan de un lead. Visitas y resúmenes no se "atienden". */
export const OUTCOME_KINDS: AlertKind[] = [
  "newLeadUntouched",
  "hotLead",
  "abandonedLead",
  "suggestLost",
  "stageIdle",
]

const LEAD_KEY = /^(?:new|lost|abandoned|hot|stage):([^:]+)/

/** La oportunidad de la que habla un aviso, sacada de su `key`; `null` si no es de un lead. */
export const leadOfKey = (key: string) => LEAD_KEY.exec(key)?.[1] ?? null

/** Lo que se necesita saber de la oportunidad para decidir. */
export type LeadState = {
  status: "open" | "won" | "lost" | "abandoned"
  lastStageChangeAt: string | null
  /** Último mensaje de la conversación, si se leyó. */
  lastMessage: { at: string; direction: "inbound" | "outbound" } | null
}

/** Qué hizo el equipo con el lead después del aviso, o `null` si nada todavía. */
export function outcomeOf(sentAt: string, lead: LeadState): OutcomeVia | null {
  const sent = Date.parse(sentAt)
  const after = (at: string | null | undefined) => Boolean(at) && Date.parse(at!) > sent
  if (lead.status === "won") return "ganada"
  if (lead.status === "lost") return "perdida"
  if (lead.status === "abandoned") return "cerrada"
  if (after(lead.lastStageChangeAt)) return "etapa"
  if (lead.lastMessage?.direction === "outbound" && after(lead.lastMessage.at)) return "mensaje"
  return null
}

/** El id del renglón `outcome` de un aviso: uno por aviso. */
export const outcomeId = (notificationId: string) => `out_${notificationId}`
