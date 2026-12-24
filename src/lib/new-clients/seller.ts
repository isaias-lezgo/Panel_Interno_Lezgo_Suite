import type { GhlOpportunity } from "@/lib/ghl/client"
import { formatInMexico } from "@/lib/time"

import { GOAL_DAYS } from "./steps"

/** Quién vendió y qué se le manda. Puro: el envío vive en `alerts.ts`. */

/** `firstName` solo en usuarios de GHL: es como se les saluda. */
export type Person = { id: string; name: string; firstName?: string }

/** Lo que dice el CRM de la venta, sin juzgar todavía quién es de operaciones. */
export type Deal = {
  /** Dueños distintos de sus oportunidades vigentes. */
  owners: Person[]
  /** Hay alguna oportunidad vigente sin dueño. */
  unowned: boolean
  followers: Person[]
}

export type Seller =
  | (Person & { confirmed: true; source: "crm" | "manual" })
  | { confirmed: false; reason: string; hint: Person | null }

/**
 * Isaías, Iván, Juan Carlos y el usuario del round robin. Es el punto de
 * partida: se cambia en la configuración de la vista.
 */
export const DEFAULT_OPERATIONS = [
  "kzHFmolI07wJYXPPTBNj",
  "g4lTMmyu0FJpAqbnN4K3",
  "rSab1jOnUBnTA6iyfIiM",
  "tcLDAhHBnZ6Sxyqmyo6Z",
]

/** Las ganadas; si todavía no hay, las abiertas. Una perdida no dice quién vendió. */
export function dealOf(
  opportunities: (Pick<GhlOpportunity, "status" | "assignedTo"> & { followers?: string[] })[],
  users: Person[],
): Deal | null {
  const won = opportunities.filter((o) => o.status === "won")
  const live = won.length > 0 ? won : opportunities.filter((o) => o.status === "open")
  if (live.length === 0) return null
  const byId = new Map(users.map((u) => [u.id, u]))
  const people = (ids: (string | undefined)[]) =>
    [...new Set(ids)].flatMap((id) => (id && byId.get(id)) || [])
  return {
    owners: people(live.map((o) => o.assignedTo)),
    // Un dueño que ya no es usuario tampoco sirve: no hay a quién avisarle.
    unowned: live.some((o) => !o.assignedTo || !byId.has(o.assignedTo)),
    followers: people(live.flatMap((o) => o.followers ?? [])),
  }
}

export function resolveSeller(
  deal: Deal | null,
  operations: string[],
  manual: Person | null = null,
): Seller {
  if (manual) return { confirmed: true, ...manual, source: "manual" }
  if (!deal) {
    return { confirmed: false, reason: "No se encontró su oportunidad en el pipeline Ventas.", hint: null }
  }
  const sellers = deal.followers.filter((f) => !operations.includes(f.id))
  // Se sugiere, no se asume: seguir una oportunidad no es haberla vendido.
  const hint = sellers.length === 1 ? sellers[0] : null
  if (deal.owners.length > 1) {
    return {
      confirmed: false,
      reason: `Sus oportunidades tienen dueños distintos: ${deal.owners.map((o) => o.name).join(" y ")}.`,
      hint,
    }
  }
  const [owner] = deal.owners
  if (!owner || deal.unowned) {
    return { confirmed: false, reason: "Su oportunidad no tiene dueño.", hint }
  }
  if (operations.includes(owner.id)) {
    return { confirmed: false, reason: `La oportunidad está a nombre de ${owner.name}, de operaciones.`, hint }
  }
  return { confirmed: true, ...owner, source: "crm" }
}

/* ------------------------------------------------------------------- alerta */

export type AlertStatus = "held" | "sending" | "sent" | "failed"

export function alertMessage(seller: Seller, clientName: string, startedAt: string) {
  const name = seller.confirmed ? seller.firstName || seller.name : "[vendedor por confirmar]"
  const day = formatInMexico(startedAt, "es-MX", { day: "numeric", month: "long" })
  return [
    `Hola, ${name}. La cuenta de ${clientName} está abierta desde el ${day} y todavía no agenda su onboarding.`,
    "¿Le puedes escribir para que elija fecha? Tú le vendiste, así que a ti te va a contestar más fácil.",
    "Sin ese paso no podemos arrancar con su configuración.",
  ].join("\n\n")
}

/** Por qué una alerta ya generada no debe salir; `null` si puede. */
export function holdReason(a: {
  enabled: boolean
  seller: Seller
  onboardingPending: boolean
  loose: number
  day: number
}): string | null {
  if (!a.onboardingPending) return "Ya no hace falta: el onboarding está hecho o no se puede comprobar."
  if (!a.seller.confirmed) return "Falta confirmar al vendedor."
  if (a.loose > 0) return "Hay citas de onboarding sin cliente: revisa primero si una es suya."
  if (a.day > GOAL_DAYS) return `Ya pasaron los ${GOAL_DAYS} días: no se manda sola.`
  if (!a.enabled) return "El envío está apagado."
  return null
}
