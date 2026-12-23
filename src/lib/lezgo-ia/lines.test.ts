import { describe, expect, it } from "vitest"

import { assignLines, routeFor, type Line, type PersonLink } from "./lines"

const line = (instance: number, extra: Partial<Line> = {}): Line => ({
  instance,
  phone: null,
  capacity: 2,
  active: true,
  ...extra,
})
const link = (ghlUserId: string, l: number | null = null): PersonLink => ({
  ghlUserId,
  contactId: `c-${ghlUserId}`,
  line: l,
})

describe("assignLines", () => {
  it("respeta el cupo de la única línea y deja fuera a los demás", () => {
    const r = assignLines(["a", "b", "c"], [link("a"), link("b"), link("c")], [line(1)])
    expect(r.assigned.map((x) => x.ghlUserId)).toEqual(["a", "b"])
    expect(r.left).toEqual(["c"])
  })

  it("no mueve a quien ya tiene línea aunque haya otra vacía", () => {
    const r = assignLines(["a", "b"], [link("a", 1), link("b")], [line(1), line(2)])
    expect(r.assigned).toEqual([{ ghlUserId: "b", line: 2 }])
  })

  it("no usa líneas en pausa ni da línea a quien no tiene contacto", () => {
    const r = assignLines(["a", "x"], [link("a")], [line(1, { active: false }), line(2)])
    expect(r).toEqual({ assigned: [{ ghlUserId: "a", line: 2 }], left: ["x"] })
  })
})

describe("routeFor", () => {
  it("sale por la línea de la persona", () => {
    expect(routeFor(link("a", 2), [line(1), line(2)])).toEqual({
      ok: true,
      contactId: "c-a",
      instance: 2,
    })
  })

  it("con su línea en pausa espera: no sale por otra", () => {
    expect(routeFor(link("a", 2), [line(1), line(2, { active: false })])).toEqual({
      ok: false,
      reason: "linea-en-pausa",
    })
  })

  it("sin línea o sin contacto no se escribe", () => {
    expect(routeFor(link("a"), [line(1)])).toEqual({ ok: false, reason: "sin-linea" })
    expect(routeFor(undefined, [line(1)])).toEqual({ ok: false, reason: "sin-contacto" })
  })
})
