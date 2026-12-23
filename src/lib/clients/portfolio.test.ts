import { describe, expect, it } from "vitest"

import type { UsageRow } from "@/lib/types"

import {
  healthByClient,
  inView,
  matchesQuery,
  nextSort,
  sameName,
  sortRows,
  viewTotal,
  type ClientHealth,
  type PortfolioRow,
} from "./portfolio"
import type { UsageStatus } from "./usage"

const now = new Date("2026-09-23T18:00:00Z")

const fila = (
  id: string,
  { due = null, ...extra }: Partial<PortfolioRow> & { due?: string | null } = {},
): PortfolioRow => ({
  id,
  slug: id,
  name: id,
  contactName: "Contacto",
  email: null,
  phone: null,
  ghlContactId: id,
  stage: "Cliente Activo",
  wonAt: "2026-01-01T00:00:00Z",
  syncedAt: "2026-09-23T00:00:00Z",
  orphaned: false,
  notes: null,
  locationNames: ["Una"],
  subscriptionCount: 1,
  mrr: 100_00,
  unconvertedSubs: 0,
  account: {
    support: { value: null, source: null },
    licenseDueAt: { value: due, source: due ? "stripe" : null },
    period: { value: null, source: null },
    membership: { value: null, source: null },
  },
  health: null,
  ...extra,
})

const uso = (
  clientId: string,
  locationName: string,
  status: UsageStatus | null,
  orphaned = false,
): UsageRow => ({
  locationId: locationName,
  locationName,
  clientId,
  clientName: clientId,
  clientSlug: clientId,
  clientLocations: 1,
  orphaned,
  mrr: 100_00,
  usage: status && {
    status,
    reasons: [`por ${status}`],
    leads30: 0,
    leadsPrev30: 0,
    week: 0,
    usualWeek: 0,
    trend: [],
    imports: [],
  },
  since: null,
  lastLeadAt: null,
  lastMessageAt: null,
  messages30: 0,
  readAt: null,
})

describe("healthByClient", () => {
  it("cuenta al cliente por su subcuenta más sana", () => {
    const h = healthByClient([
      uso("a", "Muerta", "zombie"),
      uso("a", "Viva", "stable"),
      uso("b", "Muerta", "zombie"),
      uso("b", "Floja", "risk"),
      uso("c", "Cerrada", "no_access"),
      uso("c", "Floja", "risk"),
    ])
    expect(h.get("a")).toMatchObject({
      group: "healthy",
      status: "stable",
      locationName: "Viva",
      locations: 2,
    })
    expect(h.get("b")).toMatchObject({ group: "act", status: "risk" })
    expect(h.get("c")).toMatchObject({ group: "act", status: "risk" })
  })

  it("sin lectura no inventa estado y a quien ya no es cliente no lo juzga", () => {
    const h = healthByClient([uso("a", "Nueva", null), uso("b", "Vieja", "zombie", true)])
    expect(h.get("a")).toMatchObject({ group: "unread", status: null })
    expect(h.has("b")).toBe(false)
  })
})

describe("inView", () => {
  it("cuenta los días al vencimiento en México e incluye lo vencido", () => {
    const en = (due: string | null) => [
      inView("vencen7", fila("x", { due }), now),
      inView("vencen30", fila("x", { due }), now),
    ]
    expect(en("2026-09-20")).toEqual([true, true])
    expect(en("2026-09-30")).toEqual([true, true])
    expect(en("2026-10-01")).toEqual([false, true])
    expect(en("2026-10-24")).toEqual([false, false])
    expect(en(null)).toEqual([false, false])
    // Las 8 pm del 23 en México ya son el 24 en UTC.
    const noche = new Date("2026-09-24T02:00:00Z")
    expect(inView("vencen7", fila("x", { due: "2026-10-01" }), noche)).toBe(false)
  })

  it("sin enlazar es que falte Stripe o la subcuenta", () => {
    expect(inView("sin_enlazar", fila("x"), now)).toBe(false)
    expect(inView("sin_enlazar", fila("x", { subscriptionCount: 0 }), now)).toBe(true)
    expect(inView("sin_enlazar", fila("x", { locationNames: [] }), now)).toBe(true)
  })

  it("no llama sin MRR a quien paga en una moneda sin convertir", () => {
    expect(inView("sin_mrr", fila("x", { mrr: null }), now)).toBe(true)
    expect(inView("sin_mrr", fila("x", { mrr: null, unconvertedSubs: 1 }), now)).toBe(false)
  })

  it("quien ya no está en GHL solo sale en su vista y no suma", () => {
    const ido = fila("ido", { orphaned: true, due: "2026-09-24", subscriptionCount: 0 })
    expect(inView("huerfanos", ido, now)).toBe(true)
    for (const v of ["activos", "vencen7", "sin_enlazar"] as const) {
      expect(inView(v, ido, now)).toBe(false)
    }
    expect(viewTotal("activos", [fila("a"), ido], now)).toEqual({ count: 1, mrr: 100_00 })
  })
})

describe("sortRows", () => {
  const ids = (rows: PortfolioRow[]) => rows.map((r) => r.id)
  const salud = (status: UsageStatus): ClientHealth => ({
    group: "act",
    status,
    reasons: [],
    locationName: "",
    locations: 1,
  })

  it("deja lo que no tiene dato al final en los dos sentidos", () => {
    const rows = [
      fila("nada", { mrr: null }),
      fila("poco", { mrr: 1 }),
      fila("mucho", { mrr: 9 }),
    ]
    expect(ids(sortRows(rows, { key: "mrr", dir: "desc" }))).toEqual(["mucho", "poco", "nada"])
    expect(ids(sortRows(rows, { key: "mrr", dir: "asc" }))).toEqual(["poco", "mucho", "nada"])
  })

  it("ordena el estado de lo más grave a lo menos y desempata por nombre", () => {
    const rows = [
      fila("c", { health: salud("stable") }),
      fila("b", { health: salud("zombie") }),
      fila("a", { health: salud("stable") }),
    ]
    expect(ids(sortRows(rows, { key: "estado", dir: "asc" }))).toEqual(["b", "a", "c"])
  })

  it("nextSort arranca con el sentido de la columna y luego lo voltea", () => {
    const mrr = nextSort({ key: "cliente", dir: "asc" }, "mrr")
    expect(mrr).toEqual({ key: "mrr", dir: "desc" })
    expect(nextSort(mrr, "mrr")).toEqual({ key: "mrr", dir: "asc" })
  })
})

describe("nombres", () => {
  it("compara y busca sin acentos ni mayúsculas", () => {
    expect(sameName("Josué  Vázquez", "josue vazquez ")).toBe(true)
    expect(matchesQuery(fila("x", { contactName: "Josué" }), "josue")).toBe(true)
    expect(matchesQuery(fila("x"), "nadie")).toBe(false)
  })
})
