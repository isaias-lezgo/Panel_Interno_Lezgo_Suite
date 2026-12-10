import { resolveReplacements } from "@/lib/clients/subscriptions"
import { mexicoMonth } from "@/lib/time"

/**
 * Las dos series del tablero, derivadas de lo que Stripe sí sabe: facturas
 * pagadas y fechas de alta y cancelación de cada suscripción. Nada se
 * extrapola — un mes sin datos vale cero, y lo que no se puede convertir a la
 * moneda base se cuenta aparte en `omitted` para poder declararlo.
 */

const LOCALE = "es-MX"

export type CollectedPoint = {
  /** "2026-09", para ordenar. */
  key: string
  /** Etiqueta del eje: "sep". */
  month: string
  /** Centavos de la moneda base. */
  collected: number
  omitted: number
}

export type MovementPoint = {
  key: string
  month: string
  /** Centavos de la moneda base. Ambos en positivo; la gráfica invierte churn. */
  new: number
  churn: number
  omitted: number
}

export type SubscriptionSpan = {
  createdAt: string
  canceledAt: string | null
  /** Importe mensualizado en centavos de la moneda base, o `null` si no convierte. */
  amountBase: number | null
  /** Sustituye a otra suscripción: su alta no es un cliente nuevo. */
  continues?: boolean
}

/**
 * Una suscripción que sustituye a otra (`reemplaza` en su metadata) no es un
 * alta, y la que sustituyó no es una baja: es el mismo cliente cambiado de
 * `cus_` o de precio. La consolidación del 17 de noviembre de 2026 movió
 * así media docena de clientes en un día; contadas como altas y bajas,
 * noviembre parecía el mes de más movimiento del año.
 */
export function mergeReplacements(
  spans: (SubscriptionSpan & { id: string; replaces: string[] })[],
): SubscriptionSpan[] {
  const replaced = resolveReplacements(spans)
  const sustituidas = new Set([...replaced.values()].flat())
  return spans.map((s) => ({
    createdAt: s.createdAt,
    canceledAt: sustituidas.has(s.id) ? null : s.canceledAt,
    amountBase: s.amountBase,
    continues: replaced.has(s.id),
  }))
}

function label(key: string) {
  const [y, m] = key.split("-").map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(LOCALE, { month: "short" })
}

/** Las `months` claves "YYYY-MM" que terminan en el mes de `now` en GMT-6. */
export function monthKeys(now: Date, months: number) {
  const [y, m] = mexicoMonth(now).split("-").map(Number)
  const out: string[] = []
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1))
    out.push(d.toISOString().slice(0, 7))
  }
  return out
}

const monthOf = (iso: string) => iso.slice(0, 7)

/** Un cobro suelto: día en GMT-6 y centavos de la moneda base (`null` si no convierte). */
export type CollectedEntry = { day: string; amountBase: number | null }

/**
 * Lo cobrado por mes. Las entradas vienen de `collectedEntries` en
 * `cobranza.ts`: facturas pagadas más cargos sin factura, con la misma
 * regla que la vista de facturación, para que un mes diga lo mismo en las
 * dos pantallas.
 */
export function monthlyCollectedEntries(
  entries: CollectedEntry[],
  months: number,
  now = new Date(),
): CollectedPoint[] {
  const buckets = new Map(
    monthKeys(now, months).map((key) => [key, { collected: 0, omitted: 0 }]),
  )

  for (const entry of entries) {
    const bucket = buckets.get(monthOf(entry.day))
    if (!bucket) continue
    if (entry.amountBase === null) bucket.omitted += 1
    else bucket.collected += entry.amountBase
  }

  return [...buckets].map(([key, b]) => ({ key, month: label(key), ...b }))
}

export function monthlyMovement(
  spans: SubscriptionSpan[],
  months: number,
  now = new Date(),
): MovementPoint[] {
  const buckets = new Map(
    monthKeys(now, months).map((key) => [
      key,
      { new: 0, churn: 0, omitted: 0 },
    ]),
  )

  for (const span of spans) {
    const alta = span.continues ? undefined : buckets.get(monthOf(span.createdAt))
    const baja = span.canceledAt ? buckets.get(monthOf(span.canceledAt)) : undefined
    if (!alta && !baja) continue
    if (span.amountBase === null) {
      // Se cuenta una vez por suscripción, en el primer mes donde aparece.
      ;(alta ?? baja)!.omitted += 1
      continue
    }
    if (alta) alta.new += span.amountBase
    if (baja) baja.churn += span.amountBase
  }

  return [...buckets].map(([key, b]) => ({ key, month: label(key), ...b }))
}
