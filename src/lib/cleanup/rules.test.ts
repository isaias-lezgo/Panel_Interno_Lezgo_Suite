import { describe, expect, it } from "vitest"

import {
  classifyCleanup,
  contradicts,
  type CleanupContext,
  type CleanupInput,
  type CleanupReading,
} from "./rules"

const now = new Date("2026-12-29T18:00:00Z")
const read = (over: Partial<CleanupReading> = {}): CleanupReading => ({
  access: "ok",
  contacts: 5,
  lastContactAt: "2026-09-30T12:00:00Z",
  lastMessageAt: null,
  ...over,
})
const off = read({ access: "inactive", contacts: null, lastContactAt: null })
const input = (over: Partial<CleanupInput> = {}): CleanupInput => ({
  id: "loc_1",
  name: "Raíces Rosas",
  dateAdded: "2026-04-21T00:00:00Z",
  reading: read(),
  readAt: "2026-12-29T11:00:00Z",
  client: null,
  payment: null,
  onboarding: false,
  openPendings: 0,
  openImplementations: 0,
  ...over,
})
type Sub = NonNullable<CleanupContext["portfolio"]>[number]
const sub = (over: Partial<Sub> = {}): Sub => ({
  status: "active",
  customerName: "Alguien Más",
  aliases: [],
  locationIds: ["loc_1"],
  locationName: null,
  ...over,
})
const judge = (over: Partial<CleanupInput> = {}, portfolio: Sub[] | null = []) =>
  classifyCleanup(input(over), { portfolio, internalIds: new Set(["loc_suite"]), now })

describe("se puede borrar", () => {
  it("la desactivada sin cliente ni suscripción, avisando de sus contactos", () => {
    const v = judge({ reading: off })
    expect(v.bucket).toBe("delete")
    expect(v.notes[0]).toMatch(/reactivarla/)
  })
  it("la vacía y la que solo trae los contactos de ejemplo", () => {
    expect(judge({ reading: read({ contacts: 0, lastContactAt: null }) }).bucket).toBe("delete")
    expect(judge().bucket).toBe("delete")
  })
  it("la de un ex cliente con la suscripción cancelada", () => {
    const v = judge(
      { reading: off, client: { name: "QB7", orphaned: true }, payment: { state: "none" } },
      [sub({ status: "canceled" })],
    )
    expect(v).toMatchObject({ bucket: "delete", billing: "canceled" })
  })
  it("el nombre de quien paga otra subcuenta solo se anota", () => {
    const v = judge({ name: "JORGE FLORES C" }, [
      sub({ customerName: "Jorge Flores C", locationIds: ["loc_2"], locationName: "Grupo Brocksa" }),
    ])
    expect(v.bucket).toBe("delete")
    expect(v.notes).toEqual(["Jorge Flores C paga otra subcuenta: Grupo Brocksa."])
  })
})

describe("la duda nunca sale como borrable", () => {
  it.each<[string, Partial<CleanupInput>, Sub[] | null]>([
    ["no se leyó Stripe", { reading: off }, null],
    ["no se ha leído GHL", { reading: null, readAt: null }, []],
    ["GHL negó el acceso", { reading: read({ access: "denied", contacts: null, lastContactAt: null }) }, []],
    ["la lectura es vieja", { readAt: "2026-12-20T11:00:00Z" }, []],
    ["tiene muchos contactos", { reading: read({ contacts: 11_536 }) }, []],
    ["tiene pendientes", { openPendings: 5 }, []],
    ["tiene una implementación", { openImplementations: 1 }, []],
    ["parece interna", { name: "Grupo Lezgo" }, []],
    ["pago vencido y desactivada", { reading: off }, [sub({ status: "past_due" })]],
    ["la pagan y está desactivada", { reading: off }, [sub()]],
    ["cliente activo y desactivada", { reading: off, client: { name: "X", orphaned: false } }, []],
    ["una suscripción a su nombre no dice qué paga", {}, [sub({ customerName: "Raíces Rosas", locationIds: [] })]],
  ])("%s", (_, over, portfolio) => {
    expect(judge(over, portfolio).bucket).toBe("review")
  })
  it("Lezgo al final del nombre no la hace interna", () => {
    expect(judge({ name: "Sandra - Lezgo Suite" }).bucket).toBe("delete")
  })
})

describe("conservar", () => {
  it.each<[string, Partial<CleanupInput>, Sub[]]>([
    ["alguien la paga aunque no tenga cliente ni uso", {}, [sub({ locationIds: ["loc_1", "loc_2"] })]],
    ["la paga su cliente", { payment: { state: "ok" } }, []],
    ["es de un cliente activo", { client: { name: "X", orphaned: false } }, []],
    ["tiene mensajes recientes", { reading: read({ lastMessageAt: "2026-12-10T00:00:00Z" }) }, []],
    ["es nueva", { dateAdded: "2026-12-10T00:00:00Z" }, []],
    ["está en Clientes nuevos", { onboarding: true }, []],
    ["es plantilla", { name: "Snapshot De Un Asesor" }, []],
    ["es del equipo", { id: "loc_suite" }, []],
  ])("%s", (_, over, portfolio) => {
    expect(judge(over, portfolio).bucket).toBe("keep")
  })
  it("60 días exactos todavía cuentan como actividad", () => {
    expect(judge({ reading: read({ lastContactAt: "2026-10-30T18:00:00Z" }) }).bucket).toBe("keep")
    expect(judge({ reading: read({ lastContactAt: "2026-10-30T17:59:00Z" }) }).bucket).toBe("delete")
  })
})

it("avisa si se decidió borrar una que hoy se conserva", () => {
  expect(contradicts({ decision: "delete", bucket: "keep" })).toBe(true)
  expect(contradicts({ decision: "delete", bucket: "review" })).toBe(false)
})
