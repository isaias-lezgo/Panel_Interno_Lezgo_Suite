import { describe, expect, it } from "vitest"

import { paymentByLocation } from "./payment"

type Subs = Parameters<typeof paymentByLocation>[2]
const sub = (id: string, status: Subs[number]["status"], extra: Partial<Subs[number]> = {}) => ({
  id,
  status,
  locationIds: [],
  replaces: [],
  cancelsAt: null,
  ...extra,
})
const locations = ["l1", "l2"].map((id) => ({ ghlLocationId: id, clientId: "a", linkedBy: "auto" }))
const run = (subs: Subs) =>
  paymentByLocation(
    subs.map((s) => ({ stripeSubscriptionId: s.id, clientId: "a", linkedBy: "auto" })),
    locations,
    subs,
  )

describe("paymentByLocation", () => {
  it("una suscripción que nombra su subcuenta no culpa a la otra", () => {
    const p = run([
      sub("s1", "past_due", { locationIds: ["l1"] }),
      sub("s2", "active", { locationIds: ["l2"] }),
    ])
    expect(p.get("l1")).toEqual({ state: "overdue" })
    expect(p.get("l2")).toEqual({ state: "ok" })
  })

  it("sin nombrar subcuentas habla de todas", () => {
    expect(run([sub("s1", "past_due")]).get("l2")).toEqual({ state: "overdue" })
  })

  it("la pausa solo cuenta si no hay otra cobrándose", () => {
    expect(run([sub("s1", "paused"), sub("s2", "active")]).get("l1")).toEqual({ state: "ok" })
    expect(run([sub("s1", "paused"), sub("s2", "canceled")]).get("l1")).toEqual({ state: "paused" })
  })

  it("una vencida que ya se sustituyó no alarma", () => {
    const p = run([sub("sub_vieja1", "past_due"), sub("s2", "active", { replaces: ["sub_vieja1"] })])
    expect(p.get("l1")).toEqual({ state: "ok" })
  })

  it("con fin programado en todo lo que se cobra, se va", () => {
    const ending = sub("s1", "active", { cancelsAt: "2027-01-12" })
    expect(run([ending]).get("l1")).toEqual({ state: "ending", day: "2027-01-12" })
    expect(run([ending, sub("s2", "active")]).get("l1")).toEqual({ state: "ok" })
  })

  it("todas canceladas no es lo mismo que no saber", () => {
    expect(run([sub("s1", "canceled")]).get("l1")).toEqual({ state: "none" })
    expect(run([]).get("l1")).toBeUndefined()
  })
})
