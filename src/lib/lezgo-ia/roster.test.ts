import { describe, expect, it } from "vitest"

import { baseSettings, type Advisor, type Subaccount } from "@/data/lezgo-ia"

import { buildRoster, whatsappNumber } from "./roster"

const advisor = (id: string, extra: Partial<Advisor> = {}): Advisor => ({
  id,
  name: id,
  role: "user",
  activeLeads: null,
  responseMinutes: null,
  lastActiveAt: null,
  alerts: false,
  metrics: null,
  ...extra,
})

const subaccount = (id: string, advisors: Advisor[]): Subaccount => ({
  id,
  name: id,
  ghlLocationId: id,
  city: "",
  clientName: "",
  timezone: "America/Mexico_City",
  status: "unset",
  activity: 0,
  weeklyMessages: 0,
  advisors,
  settings: { ...baseSettings },
  voice: { agentName: "IA", formality: "tu" },
  pipelines: [],
})

describe("whatsappNumber", () => {
  it("toma diez dígitos como México", () => {
    expect(whatsappNumber("442 383 8926")).toBe("+524423838926")
    expect(whatsappNumber("(442) 383-8926")).toBe("+524423838926")
  })

  it("conserva la lada 52 y quita el 1 viejo de los celulares", () => {
    expect(whatsappNumber("+52 442 383 8926")).toBe("+524423838926")
    expect(whatsappNumber("524423838926")).toBe("+524423838926")
    expect(whatsappNumber("+5214423838926")).toBe("+524423838926")
  })

  it("acepta otros países si traen su lada", () => {
    expect(whatsappNumber("+1 (305) 555-0100")).toBe("+13055550100")
    expect(whatsappNumber("13055550100")).toBe("+13055550100")
    expect(whatsappNumber("+34 612 345 678")).toBe("+34612345678")
  })

  it("no adivina lo que no se entiende", () => {
    expect(whatsappNumber(null)).toBeNull()
    expect(whatsappNumber("")).toBeNull()
    expect(whatsappNumber("383 8926")).toBeNull()
    expect(whatsappNumber("ext. 12")).toBeNull()
  })
})

describe("buildRoster", () => {
  it("junta a quien está en varias subcuentas en una sola persona", () => {
    const roster = buildRoster([
      subaccount("Alfa", [advisor("ana", { phone: "4421112233", role: "admin" })]),
      subaccount("Beta", [advisor("ana", { phone: "4421112233" }), advisor("luis", { phone: "4429998877" })]),
    ])
    expect(roster.totals).toMatchObject({ people: 2, multi: 1, ready: 2, managers: 1 })
    const ana = roster.people.find((p) => p.id === "ana")!
    expect(ana.memberships.map((m) => [m.subaccountName, m.role])).toEqual([
      ["Alfa", "manager"],
      ["Beta", "advisor"],
    ])
  })

  it("el rol elegido manda sobre el de GHL, por subcuenta", () => {
    const roster = buildRoster([
      subaccount("Alfa", [advisor("dueno", { role: "admin", iaRole: "advisor", phone: "4421112233" })]),
      subaccount("Beta", [advisor("lider", { role: "user", iaRole: "manager", phone: "4421112244" })]),
    ])
    const [dueno, lider] = roster.people
    expect(dueno.memberships[0]).toMatchObject({ role: "advisor", roleChosen: true, ghlRole: "admin" })
    expect(lider.memberships[0]).toMatchObject({ role: "manager", roleChosen: true })
    expect(roster.totals.managers).toBe(1)
  })

  it("declara a quien no se le puede escribir", () => {
    const roster = buildRoster([
      subaccount("Alfa", [
        advisor("sin"),
        advisor("mal", { phone: "12345" }),
        advisor("uno", { phone: "442 111 2233" }),
        advisor("dos", { phone: "+52 1 442 111 2233" }),
        advisor("bien", { phone: "4425556677" }),
      ]),
    ])
    const issues = Object.fromEntries(roster.people.map((p) => [p.id, p.issues]))
    expect(issues).toEqual({
      sin: ["sin-telefono"],
      mal: ["telefono-invalido"],
      uno: ["telefono-repetido"],
      dos: ["telefono-repetido"],
      bien: [],
    })
    expect(roster.totals.ready).toBe(1)
    expect(roster.totals.issues).toEqual({
      "sin-telefono": 1,
      "telefono-invalido": 1,
      "telefono-repetido": 2,
    })
  })

  it("toma el teléfono de la subcuenta que sí lo trae", () => {
    const roster = buildRoster([
      subaccount("Alfa", [advisor("ana")]),
      subaccount("Beta", [advisor("ana", { phone: "4421112233" })]),
    ])
    expect(roster.people[0]).toMatchObject({ phone: "+524421112233", issues: [] })
  })
})
