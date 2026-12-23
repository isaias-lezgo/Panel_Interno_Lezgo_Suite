import type { PortfolioSubscription } from "@/lib/types"

import { isLive, resolveReplacements } from "./subscriptions"
import type { UsagePayment } from "./usage"

type SubLink = { stripeSubscriptionId: string; clientId: string; linkedBy: string }
type LocLink = { ghlLocationId: string; clientId: string; linkedBy: string }
type Sub = Pick<
  PortfolioSubscription,
  "id" | "status" | "locationIds" | "replaces" | "cancelsAt"
>

/**
 * Cómo va el pago de cada subcuenta, según las suscripciones de su cliente.
 * Una suscripción que nombra subcuentas del cliente solo habla de esas; si no
 * nombra ninguna suya, habla de todas. Una ya sustituida por otra no cuenta.
 * Sin suscripciones conocidas no hay renglón: no saber no es una alerta.
 */
export function paymentByLocation(
  subLinks: SubLink[],
  locationLinks: LocLink[],
  portfolio: Sub[],
): Map<string, UsagePayment> {
  const replaced = new Set([...resolveReplacements(portfolio).values()].flat())
  const byId = new Map(portfolio.map((s) => [s.id, s]))
  const subsOf = new Map<string, Sub[]>()
  for (const l of subLinks) {
    const sub = byId.get(l.stripeSubscriptionId)
    if (l.linkedBy === "excluded" || !sub || replaced.has(sub.id)) continue
    subsOf.set(l.clientId, [...(subsOf.get(l.clientId) ?? []), sub])
  }
  const mine = locationLinks.filter((l) => l.linkedBy !== "excluded")
  const locationsOf = new Map<string, Set<string>>()
  for (const l of mine) {
    locationsOf.set(
      l.clientId,
      (locationsOf.get(l.clientId) ?? new Set()).add(l.ghlLocationId),
    )
  }

  const out = new Map<string, UsagePayment>()
  for (const { ghlLocationId, clientId } of mine) {
    const own = locationsOf.get(clientId)!
    const subs = (subsOf.get(clientId) ?? []).filter((s) => {
      const named = s.locationIds.filter((id) => own.has(id))
      return named.length === 0 || named.includes(ghlLocationId)
    })
    if (subs.length > 0) out.set(ghlLocationId, paymentOf(subs))
  }
  return out
}

/** Lo peor manda, salvo la pausa: con otra suscripción cobrándose no dice nada. */
function paymentOf(subs: Sub[]): UsagePayment {
  const live = subs.filter((s) => isLive(s.status))
  if (live.length === 0) return { state: "none" }
  if (live.some((s) => s.status === "past_due" || s.status === "unpaid")) {
    return { state: "overdue" }
  }
  const running = live.filter((s) => s.status !== "paused")
  if (running.length === 0) return { state: "paused" }
  // Se va solo si todo lo que se cobra tiene fecha de fin.
  const ends = running.map((s) => s.cancelsAt)
  if (ends.every((d) => d !== null)) {
    return { state: "ending", day: ends.sort().at(-1)! }
  }
  return { state: "ok" }
}
