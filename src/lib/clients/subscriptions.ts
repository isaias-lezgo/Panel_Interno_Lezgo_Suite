import type { LinkedBy, SubscriptionStatus } from "@/lib/types"

/**
 * El cliente del panel se representa en Stripe por sus suscripciones. Este
 * módulo decide, sin red, a quién pertenece cada cobro y qué suscripción
 * nueva sigue sola a su dueño. Puro para poder probarlo.
 */

type Link = {
  stripeSubscriptionId: string
  stripeCustomerId: string
  clientId: string
  linkedBy: LinkedBy
}

export const statusLabel: Record<SubscriptionStatus, string> = {
  active: "Activa",
  trialing: "En prueba",
  past_due: "Cobro fallido",
  unpaid: "Sin pagar",
  paused: "En pausa",
  canceled: "Cancelada",
  incomplete: "Incompleta",
  incomplete_expired: "Expirada",
}

export const statusTone: Record<
  SubscriptionStatus,
  "live" | "build" | "warn" | "risk" | "idle"
> = {
  active: "live",
  trialing: "build",
  past_due: "risk",
  unpaid: "risk",
  paused: "warn",
  canceled: "idle",
  incomplete: "warn",
  incomplete_expired: "idle",
}

/** Las que siguen siendo cartera: se cobran o se van a cobrar. */
export function isLive(status: SubscriptionStatus) {
  return (
    status === "active" ||
    status === "trialing" ||
    status === "past_due" ||
    status === "unpaid" ||
    status === "paused"
  )
}

/**
 * A quién pertenece un cobro, en este orden:
 *
 * 1. Su suscripción, si trae.
 * 2. Su `cus_`, si alguien lo enlazó a mano como cuenta de cobro sin
 *    suscripción: recargas de wallet y SPEI suelen salir de un `cus_`
 *    distinto al que paga la suscripción.
 * 3. Su `cus_`, cuando todas las suscripciones enlazadas de ese `cus_` son
 *    del mismo cliente. Un `cus_` que paga las de dos clientes no se adivina.
 */
export function attribution(
  links: Link[],
  customerLinks: { stripeCustomerId: string; clientId: string; linkedBy: LinkedBy }[] = [],
) {
  const bySubscription = new Map<string, string>()
  const owners = new Map<string, Set<string>>()
  for (const l of links) {
    if (l.linkedBy === "excluded") continue
    bySubscription.set(l.stripeSubscriptionId, l.clientId)
    const set = owners.get(l.stripeCustomerId) ?? new Set()
    set.add(l.clientId)
    owners.set(l.stripeCustomerId, set)
  }
  const byCustomer = new Map<string, string>()
  for (const [cus, set] of owners) {
    if (set.size === 1) byCustomer.set(cus, [...set][0])
  }
  const explicit = new Map<string, string>()
  for (const l of customerLinks) {
    if (l.linkedBy !== "excluded") explicit.set(l.stripeCustomerId, l.clientId)
  }

  return {
    bySubscription,
    byCustomer,
    clientFor(subscriptionId: string | null, customerId: string | null) {
      if (subscriptionId) {
        const owner = bySubscription.get(subscriptionId)
        if (owner) return owner
      }
      if (!customerId) return null
      return explicit.get(customerId) ?? byCustomer.get(customerId) ?? null
    },
  }
}

/**
 * Suscripciones sin fila cuyo `cus_` ya es de un solo cliente: una
 * renovación con plan nuevo o un extra contratado después siguen a su dueño
 * sin esperar a que coincida el nombre. Devuelve `subscriptionId → clientId`.
 */
export function followCustomer(
  links: Link[],
  subscriptions: { id: string; customerId: string }[],
) {
  const conFila = new Set(links.map((l) => l.stripeSubscriptionId))
  const { byCustomer } = attribution(links)
  const out = new Map<string, string>()
  for (const s of subscriptions) {
    if (conFila.has(s.id)) continue
    const owner = byCustomer.get(s.customerId)
    if (owner) out.set(s.id, owner)
  }
  return out
}

/** Un id de suscripción completo: `sub_` y 24 caracteres. */
const COMPLETO = /^sub_[A-Za-z0-9]{24}$/

/**
 * Completa las citas de `replaces`: la metadata a veces recorta el id
 * ("sub_1UfCmQ"). Un recorte vale si solo una suscripción conocida empieza
 * así; un id completo vale aunque no esté en la lista. Devuelve
 * `nueva → [sustituidas]`, sin las que no se encontraron.
 */
export function resolveReplacements(subs: { id: string; replaces: string[] }[]) {
  const ids = subs.map((s) => s.id)
  const known = new Set(ids)
  const resolve = (ref: string) => {
    if (known.has(ref) || COMPLETO.test(ref)) return ref
    const hits = ids.filter((id) => id.startsWith(ref))
    return hits.length === 1 ? hits[0] : null
  }
  const out = new Map<string, string[]>()
  for (const s of subs) {
    const old = s.replaces
      .map(resolve)
      .filter((id): id is string => id !== null && id !== s.id)
    if (old.length) out.set(s.id, [...new Set(old)])
  }
  return out
}

/**
 * Suscripciones sin fila cuyo dueño ya dice Stripe, en este orden:
 *
 * 1. La que sustituye a otra (`reemplaza`): hereda el dueño de la anterior.
 *    La consolidación de noviembre de 2026 movió suscripciones a `cus_`
 *    nuevos; sin esto, el cliente perdía su MRR hasta enlazarla a mano.
 * 2. La que nombra subcuentas (`subcuenta_id`) de un solo cliente del panel.
 *
 * Un empate entre dos clientes no se adivina. Devuelve `subscriptionId →
 * clientId`.
 */
export function inheritOwners(
  links: Link[],
  subscriptions: { id: string; replaces: string[]; locationIds: string[] }[],
  locationOwners: Map<string, string>,
) {
  const conFila = new Set(links.map((l) => l.stripeSubscriptionId))
  const { bySubscription } = attribution(links)
  const replaced = resolveReplacements(subscriptions)
  const unico = (owners: (string | undefined)[]) => {
    const set = new Set(owners.filter((o): o is string => Boolean(o)))
    return set.size === 1 ? [...set][0] : null
  }

  const out = new Map<string, string>()
  for (const s of subscriptions) {
    if (conFila.has(s.id)) continue
    const owner =
      unico((replaced.get(s.id) ?? []).map((id) => bySubscription.get(id))) ??
      unico(s.locationIds.map((id) => locationOwners.get(id)))
    if (owner) out.set(s.id, owner)
  }
  return out
}

/**
 * Subcuentas sin fila que una suscripción viva ya enlazada dice pagar
 * (`subcuenta_id`): pasan a su cliente. Solo las que existen en GHL
 * (`known`), y nunca una que dos clientes reclaman. Una subcuenta con fila
 * —enlazada o quitada a mano— no se vuelve a tocar. Devuelve
 * `locationId → clientId`.
 */
export function adoptLocations(
  links: Link[],
  subscriptions: { id: string; status: SubscriptionStatus; locationIds: string[] }[],
  locationRows: { ghlLocationId: string }[],
  known: Set<string>,
) {
  const { bySubscription } = attribution(links)
  const conFila = new Set(locationRows.map((r) => r.ghlLocationId))
  const claims = new Map<string, Set<string>>()
  for (const s of subscriptions) {
    const owner = bySubscription.get(s.id)
    if (!owner || !isLive(s.status)) continue
    for (const loc of s.locationIds) {
      if (conFila.has(loc) || !known.has(loc)) continue
      const set = claims.get(loc) ?? new Set()
      set.add(owner)
      claims.set(loc, set)
    }
  }
  const out = new Map<string, string>()
  for (const [loc, owners] of claims) {
    if (owners.size === 1) out.set(loc, [...owners][0])
  }
  return out
}
