import type Stripe from "stripe"

import type { PlanLine } from "@/lib/clients/account"
import { isLive } from "@/lib/clients/subscriptions"
import { dayFromEpoch } from "@/lib/time"
import type { Currency, PortfolioSubscription, SubscriptionStatus } from "@/lib/types"

import { toCurrency } from "./map"

/**
 * De una suscripción de Stripe a una de la cartera del panel, sin red:
 * `client.ts` la trae y esto la lee, para poder probarlo con casos reales.
 *
 * Desde la reorganización de noviembre y diciembre de 2026 la cuenta trae
 * en la metadata lo que antes había que adivinar: qué subcuenta de GHL paga
 * cada `cus_` (`subcuenta_id`) y qué suscripción sustituye a cuál
 * (`reemplaza`). Aquí se leen; quién se queda con qué lo decide
 * `clients/subscriptions.ts`.
 */

const idOf = (x: string | { id: string } | null | undefined) =>
  typeof x === "string" ? x : (x?.id ?? null)

/** Meses que cubre un cobro, o `null` para semana y día, que no se venden. */
function monthsPer(rec: Stripe.Price.Recurring) {
  if (rec.interval === "month") return rec.interval_count
  if (rec.interval === "year") return 12 * rec.interval_count
  return null
}

/**
 * El cobro en pausa con `void` o `mark_uncollectible` no genera dinero:
 * Stripe sigue llamando `active` a la suscripción, pero no se cobra hasta
 * `resumes_at` (o nunca, si no trae fecha). `keep_as_draft` sí emite la
 * factura —en borrador, para mandarla a mano—, así que no cuenta como pausa.
 */
export function collectionPaused(sub: Pick<Stripe.Subscription, "pause_collection">) {
  const b = sub.pause_collection?.behavior
  return b === "void" || b === "mark_uncollectible"
}

/** El estado que muestra el panel: `paused` si el cobro está en pausa. */
export function panelStatus(sub: Stripe.Subscription): SubscriptionStatus {
  if (sub.status === "active" && collectionPaused(sub)) return "paused"
  return sub.status as SubscriptionStatus
}

/**
 * Los cupones que siguen descontando hoy. Uno de una sola vez (`once`) no
 * cambia lo que se cobra cada mes, y uno con `end` pasado ya se acabó. Solo
 * cuentan los que vienen expandidos: un id suelto no dice cuánto descuenta.
 */
function activeCoupons(
  discounts: (string | Stripe.Discount)[] | null | undefined,
  now: Date,
): Stripe.Coupon[] {
  const out: Stripe.Coupon[] = []
  for (const d of discounts ?? []) {
    if (typeof d === "string") continue
    const c = d.source?.coupon
    if (!c || typeof c === "string") continue
    if (c.duration === "once") continue
    if (d.end !== null && d.end * 1000 <= now.getTime()) continue
    out.push(c)
  }
  return out
}

function appliesTo(coupon: Stripe.Coupon, product: string | null) {
  const only = coupon.applies_to?.products
  return !only?.length || (product !== null && only.includes(product))
}

/**
 * Lo que una suscripción cobra al mes, por moneda, ya con sus cupones. Una
 * trimestral cuenta por su tercera parte y una anual por su doceava. Un
 * descuento fijo (`amount_off`) es por factura: se reparte entre los meses
 * que cubre. El IVA no entra: es el precio sin impuestos, como en Stripe.
 */
export function monthlyAmounts(sub: Stripe.Subscription, now = new Date()) {
  const subCoupons = activeCoupons(sub.discounts, now)
  const totals = new Map<Currency, number>()
  let billingMonths: number | null = null

  for (const item of sub.items.data) {
    const price = item.price
    const rec = price.recurring
    const currency = toCurrency(price.currency)
    if (!rec || !currency || !price.unit_amount) continue
    const per = monthsPer(rec)
    if (!per) continue
    billingMonths ??= per

    const product = idOf(price.product)
    let monthly = (price.unit_amount * (item.quantity ?? 1)) / per
    for (const c of [...activeCoupons(item.discounts, now), ...subCoupons]) {
      if (!appliesTo(c, product)) continue
      if (c.percent_off) monthly *= 1 - c.percent_off / 100
    }
    // El fijo de la línea es suyo; el de la suscripción va una vez, abajo.
    for (const c of activeCoupons(item.discounts, now)) {
      if (c.amount_off && c.currency?.toLowerCase() === currency) {
        monthly = Math.max(0, monthly - c.amount_off / per)
      }
    }
    totals.set(currency, (totals.get(currency) ?? 0) + monthly)
  }

  for (const c of subCoupons) {
    if (!c.amount_off || !billingMonths) continue
    const currency = toCurrency(c.currency ?? "")
    if (!currency || !totals.has(currency)) continue
    totals.set(currency, Math.max(0, totals.get(currency)! - c.amount_off / billingMonths))
  }

  const out: { amount: number; currency: Currency }[] = []
  for (const [currency, amount] of totals) {
    if (amount > 0) out.push({ amount: Math.round(amount), currency })
  }
  return out
}

/** `"id1, id2"` → `["id1", "id2"]`: un `cus_` puede pagar varias subcuentas. */
export function splitIds(raw: string | null | undefined) {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * Las subcuentas que paga una suscripción. La metadata de la suscripción
 * manda —un `cus_` que paga dos subcuentas dice en cada una cuál es—; si no
 * trae, la del `cus_`.
 */
export function locationsOf(
  subMeta: Stripe.Metadata | null | undefined,
  customerMeta: Stripe.Metadata | null | undefined,
) {
  const own = splitIds(subMeta?.subcuenta_id)
  if (own.length) {
    return { ids: own, name: subMeta?.subcuenta_nombre?.trim() || null }
  }
  return {
    ids: splitIds(customerMeta?.subcuenta_id),
    name: customerMeta?.subcuenta_nombre?.trim() || null,
  }
}

/** Los nombres que el equipo le puso en la metadata, sin repetir. */
export function aliasesOf(
  subMeta: Stripe.Metadata | null | undefined,
  customerMeta: Stripe.Metadata | null | undefined,
) {
  const out = new Set<string>()
  for (const v of [
    subMeta?.cliente,
    customerMeta?.cliente,
    customerMeta?.contacto_negocio,
    subMeta?.subcuenta_nombre,
    customerMeta?.subcuenta_nombre,
  ]) {
    const t = v?.trim()
    if (t) out.add(t)
  }
  return [...out]
}

const SUB_ID = /sub_[A-Za-z0-9]{6,}/g
const TRAS_REEMPLAZA = /reemplaza(?:\s+a)?\s+(sub_[A-Za-z0-9]{6,})/gi

/**
 * Las suscripciones que esta sustituye, según su metadata. `reemplaza` y
 * `migrada_de` las nombran tal cual ("sub_X (cus_Y)", a veces dos); en
 * cualquier otra llave cuenta solo la que sigue a "reemplaza", porque una
 * nota también puede decir "SUSTITUIDA por sub_…", que es al revés.
 */
export function replacedIn(meta: Stripe.Metadata | null | undefined) {
  const out = new Set<string>()
  for (const [key, value] of Object.entries(meta ?? {})) {
    if (typeof value !== "string") continue
    if (key === "reemplaza" || key === "migrada_de") {
      for (const m of value.matchAll(SUB_ID)) out.add(m[0])
      continue
    }
    for (const m of value.matchAll(TRAS_REEMPLAZA)) out.add(m[1])
  }
  return [...out]
}

/** El corte sale de los items: la suscripción ya no trae `current_period_end`. */
function endsOn(s: Stripe.Subscription, status: SubscriptionStatus) {
  if (!isLive(status)) return null
  if (s.cancel_at) return dayFromEpoch(s.cancel_at)
  if (!s.cancel_at_period_end) return null
  const ends = s.items.data.map((i) => i.current_period_end).filter(Boolean)
  return ends.length > 0 ? dayFromEpoch(Math.max(...ends)) : null
}

/**
 * Una suscripción de la cartera. `names` trae el nombre de cada producto:
 * los items solo traen su id.
 */
export function toPortfolio(
  s: Stripe.Subscription,
  names: Map<string, string>,
  now = new Date(),
): PortfolioSubscription {
  const cus = s.customer
  const customerId = typeof cus === "string" ? cus : cus.id
  const customer =
    typeof cus === "object" && !("deleted" in cus && cus.deleted)
      ? (cus as Stripe.Customer)
      : null
  const email = customer?.email?.trim() || null

  const lines: PlanLine[] = []
  for (const item of s.items.data) {
    const price = item.price
    const rec = price.recurring
    if (!rec) continue
    const producto =
      typeof price.product === "string"
        ? names.get(price.product)
        : "name" in price.product
          ? price.product.name
          : null
    lines.push({
      label: producto || price.nickname || s.description || "",
      nickname: price.nickname,
      amount: (price.unit_amount ?? 0) * (item.quantity ?? 1),
      currency: price.currency as Currency,
      interval: rec.interval,
      intervalCount: rec.interval_count,
      renewsAt: item.current_period_end ? dayFromEpoch(item.current_period_end) : null,
    })
  }
  const label =
    [...new Set([...lines].sort((a, b) => b.amount - a.amount).map((l) => l.label))]
      .filter(Boolean)
      .join(" + ") ||
    s.description ||
    "Suscripción"

  const status = panelStatus(s)
  const location = locationsOf(s.metadata, customer?.metadata)
  return {
    id: s.id,
    customerId,
    customerName: customer?.name?.trim() || email || customerId,
    email,
    phone: customer?.phone?.trim() || null,
    status,
    label,
    locationIds: location.ids,
    locationName: location.name,
    aliases: aliasesOf(s.metadata, customer?.metadata),
    replaces: replacedIn(s.metadata),
    // El MRR es lo que se cobra hoy: solo las activas, y no las que tienen
    // el cobro en pausa (esas ya salen como `paused`).
    amounts: status === "active" ? monthlyAmounts(s, now) : [],
    // La cuenta del cliente sale de lo que sigue vivo, aunque esté en
    // prueba, con un cobro fallido o en pausa.
    plan: isLive(status) ? lines : [],
    createdAt: dayFromEpoch(s.created),
    canceledAt: s.canceled_at ? dayFromEpoch(s.canceled_at) : null,
    cancelsAt: endsOn(s, status),
  }
}
