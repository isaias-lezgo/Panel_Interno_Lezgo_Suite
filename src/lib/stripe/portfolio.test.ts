import type Stripe from "stripe"
import { describe, expect, it } from "vitest"

import {
  locationsOf,
  monthlyAmounts,
  panelStatus,
  replacedIn,
  toPortfolio,
} from "./portfolio"

const now = new Date("2026-12-10T18:00:00Z")
const at = (iso: string) => Date.parse(iso) / 1000

const item = (
  unit: number,
  o: { qty?: number; interval?: "month" | "year"; count?: number; currency?: string; product?: string } = {},
) => ({
  id: `si_${unit}`,
  quantity: o.qty ?? 1,
  discounts: [],
  current_period_end: at("2027-01-10T06:00:00Z"),
  price: {
    id: `price_${unit}`,
    unit_amount: unit,
    currency: o.currency ?? "mxn",
    product: o.product ?? "prod_growth",
    nickname: null,
    recurring: { interval: o.interval ?? "month", interval_count: o.count ?? 1 },
  },
})

const coupon = (o: Partial<Stripe.Coupon>) =>
  ({
    id: "co",
    percent_off: null,
    amount_off: null,
    currency: null,
    duration: "forever",
    applies_to: undefined,
    ...o,
  }) as Stripe.Coupon

const discount = (c: Stripe.Coupon, end: string | null = null) =>
  ({ id: "di", end: end ? at(end) : null, source: { type: "coupon", coupon: c } }) as unknown as Stripe.Discount

const sub = (o: Record<string, unknown> = {}) =>
  ({
    id: "sub_1",
    status: "active",
    created: at("2026-11-17T18:00:00Z"),
    canceled_at: null,
    description: null,
    metadata: {},
    discounts: [],
    pause_collection: null,
    customer: {
      id: "cus_1",
      name: "Herrera Real Estate",
      email: null,
      phone: null,
      metadata: {},
    },
    items: { data: [item(352700)] },
    ...o,
  }) as unknown as Stripe.Subscription

describe("monthlyAmounts", () => {
  it("una trimestral cuenta por su tercera parte y una anual por su doceava", () => {
    expect(monthlyAmounts(sub({ items: { data: [item(1005195, { count: 3 })] } }), now)).toEqual([
      { amount: 335065, currency: "mxn" },
    ])
    expect(monthlyAmounts(sub({ items: { data: [item(5181120, { interval: "year" })] } }), now)).toEqual([
      { amount: 431760, currency: "mxn" },
    ])
  })

  it("suma por moneda y multiplica por la cantidad", () => {
    const s = sub({ items: { data: [item(539700), item(45000, { qty: 8 })] } })
    expect(monthlyAmounts(s, now)).toEqual([{ amount: 899700, currency: "mxn" }])
  })

  it("descuenta un cupón de porcentaje para siempre (AMII 20%)", () => {
    const s = sub({ discounts: [discount(coupon({ percent_off: 20 }))] })
    expect(monthlyAmounts(s, now)).toEqual([{ amount: 282160, currency: "mxn" }])
  })

  it("reparte un descuento fijo entre los meses que cubre la factura", () => {
    const fijo = coupon({ amount_off: 18000, currency: "mxn", duration: "repeating" })
    const s = sub({ discounts: [discount(fijo, "2027-01-27T00:00:00Z")] })
    expect(monthlyAmounts(s, now)).toEqual([{ amount: 334700, currency: "mxn" }])

    const trimestral = sub({
      items: { data: [item(300000, { count: 3 })] },
      discounts: [discount(fijo, "2027-06-01T00:00:00Z")],
    })
    expect(monthlyAmounts(trimestral, now)).toEqual([{ amount: 94000, currency: "mxn" }])
  })

  it("ignora un cupón que ya terminó, uno de una sola vez y uno sin expandir", () => {
    const pasado = discount(coupon({ percent_off: 10, duration: "repeating" }), "2026-11-01T00:00:00Z")
    const unaVez = discount(coupon({ percent_off: 50, duration: "once" }))
    const s = sub({ discounts: [pasado, unaVez, "di_sin_expandir"] })
    expect(monthlyAmounts(s, now)).toEqual([{ amount: 352700, currency: "mxn" }])
  })

  it("un cupón limitado a un producto no toca las demás líneas", () => {
    const soloExtra = coupon({ percent_off: 50, applies_to: { products: ["prod_extra"] } })
    const s = sub({
      items: { data: [item(352700), item(45000, { product: "prod_extra" })] },
      discounts: [discount(soloExtra)],
    })
    expect(monthlyAmounts(s, now)).toEqual([{ amount: 375200, currency: "mxn" }])
  })
})

describe("panelStatus", () => {
  it("una activa con el cobro anulado está en pausa", () => {
    const s = sub({ pause_collection: { behavior: "void", resumes_at: at("2027-03-12T06:00:00Z") } })
    expect(panelStatus(s)).toBe("paused")
  })

  it("keep_as_draft sigue emitiendo: no es pausa", () => {
    const s = sub({ status: "trialing", pause_collection: { behavior: "keep_as_draft", resumes_at: null } })
    expect(panelStatus(s)).toBe("trialing")
  })
})

describe("toPortfolio", () => {
  it("una en pausa no suma MRR pero su plan sigue definiendo la cuenta", () => {
    const s = sub({ pause_collection: { behavior: "void", resumes_at: null } })
    const p = toPortfolio(s, new Map([["prod_growth", "Lezgo Growth MXN"]]), now)
    expect(p.status).toBe("paused")
    expect(p.amounts).toEqual([])
    expect(p.plan.map((l) => l.label)).toEqual(["Lezgo Growth MXN"])
  })

  it("lleva la subcuenta y lo que sustituye", () => {
    const s = sub({
      metadata: { reemplaza: "sub_1T0UUGLSMWyOIdkAKmqc2YFc (cus_ScRcgpxrmo7Dgu)" },
      customer: {
        id: "cus_1",
        name: "Herrera Real Estate",
        email: null,
        phone: null,
        metadata: { subcuenta_id: "Wqpx0RJnAon2TJ6HGKTA", subcuenta_nombre: "Herrera Real Estate" },
      },
    })
    const p = toPortfolio(s, new Map(), now)
    expect(p.locationIds).toEqual(["Wqpx0RJnAon2TJ6HGKTA"])
    expect(p.locationName).toBe("Herrera Real Estate")
    expect(p.replaces).toEqual(["sub_1T0UUGLSMWyOIdkAKmqc2YFc"])
  })
})

describe("locationsOf", () => {
  it("la metadata de la suscripción manda sobre la del cus_", () => {
    expect(
      locationsOf(
        { subcuenta_id: "bEf1Raoc8Pw02LuLYHav", subcuenta_nombre: "Hotel 802 MM" },
        { subcuenta_id: "AVSGbAUsGvmzp3sOVg07,bEf1Raoc8Pw02LuLYHav" },
      ),
    ).toEqual({ ids: ["bEf1Raoc8Pw02LuLYHav"], name: "Hotel 802 MM" })
  })

  it("un cus_ puede nombrar varias, separadas por coma", () => {
    expect(
      locationsOf({}, { subcuenta_id: "oNchL7O1Wf301Ckja1xq, 1OKEzazrVic5mCWGtGns", subcuenta_nombre: "Sahai" }),
    ).toEqual({ ids: ["oNchL7O1Wf301Ckja1xq", "1OKEzazrVic5mCWGtGns"], name: "Sahai" })
  })

  it("sin metadata no hay subcuenta", () => {
    expect(locationsOf({}, null)).toEqual({ ids: [], name: null })
  })
})

describe("replacedIn", () => {
  it("lee `reemplaza` y `migrada_de` completas, aunque traigan dos", () => {
    expect(replacedIn({ reemplaza: "sub_1UfCmQ (cancelada por error 25-nov) y sub_1UXNWz (5,700, cancelada)" })).toEqual([
      "sub_1UfCmQ",
      "sub_1UXNWz",
    ])
    expect(replacedIn({ migrada_de: "sub_1UDtrULSMWyOIdkA0r37fHNx" })).toEqual(["sub_1UDtrULSMWyOIdkA0r37fHNx"])
  })

  it("en una nota solo cuenta lo que sigue a 'reemplaza'", () => {
    expect(
      replacedIn({
        nota: "17-nov a 16-dic pagado. Reemplaza a sub_1TdwpyLSMWyOIdkAX1oDF0Mv (LeadConnector, pausada)",
        restaurada: "26-nov-2026: reemplaza sub_1Tu4p6LSMWyOIdkAa7FsxTqj, cancelada por error",
      }),
    ).toEqual(["sub_1TdwpyLSMWyOIdkAX1oDF0Mv", "sub_1Tu4p6LSMWyOIdkAa7FsxTqj"])
  })

  it("'SUSTITUIDA por' va en el otro sentido y no cuenta", () => {
    expect(
      replacedIn({ pausa_motivo: "SUSTITUIDA por sub_1UctQhLSMWyOIdkAw3rQdbMf; no reanudar" }),
    ).toEqual([])
  })
})
