import { describe, expect, it } from "vitest"

import {
  classifyUsage,
  findImports,
  mrrAtRisk,
  statusSince,
  usageDays,
  type UsageReading,
} from "./usage"

const today = "2026-12-21"
const client = { stage: "Cliente Activo", wonAt: "2025-01-10" }

/** `perDay(i)`: leads de hace `i + 1` días. */
function reading(perDay: (i: number) => number, extra: Partial<UsageReading> = {}): UsageReading {
  return {
    access: "ok",
    leadsByDay: Object.fromEntries(usageDays(today).map((d, i) => [d, perDay(i)])),
    lastLeadAt: null,
    messages30: 500,
    messagesPrev30: 500,
    lastMessageAt: "2026-12-21T16:00:00Z",
    lastTeamMessageAt: "2026-12-21T16:00:00Z",
    ...extra,
  }
}
const silent = { messages30: 0, messagesPrev30: 0, lastMessageAt: null, lastTeamMessageAt: null }
const status = (r: UsageReading, c = client) => classifyUsage(r, c, today).status

describe("classifyUsage", () => {
  it("15 o más leads al día y el equipo contesta: muy activa", () => {
    expect(status(reading(() => 15))).toBe("busy")
    expect(status(reading(() => 14))).toBe("stable")
  })

  it("con muchos leads pero sin nadie que conteste no es muy activa", () => {
    const u = classifyUsage(reading(() => 40, { lastTeamMessageAt: null }), client, today)
    expect(u.status).toBe("stable")
    expect(u.reasons[0]).toContain("nadie del equipo ha escrito")
  })

  it("30% menos que los 30 días previos: en declive", () => {
    expect(status(reading((i) => (i < 30 ? 7 : 10)))).toBe("declining")
    expect(status(reading((i) => (i < 30 ? 8 : 10)))).toBe("stable")
  })

  it("la semana que se desploma avisa antes que el mes", () => {
    const u = classifyUsage(reading((i) => (i < 7 ? 2 : 10)), client, today)
    expect(u.status).toBe("declining")
    expect(u.reasons).toEqual(["14 leads en 7 días; lo normal eran 70"])
  })

  it("con poca base, una caída es ruido", () => {
    // 10 leads contra 19.
    expect(status(reading((i) => (i < 10 ? 1 : i >= 30 && i < 49 ? 1 : 0)))).toBe("stable")
  })

  it("menos de 10 leads en 30 días: en riesgo", () => {
    expect(status(reading((i) => (i < 9 ? 1 : 0)))).toBe("risk")
  })

  it("7 días sin mensajes en una cuenta que hablaba: en riesgo", () => {
    const quiet = (at: string) => reading(() => 5, { lastMessageAt: at })
    expect(status(quiet("2026-12-14T18:00:00Z"))).toBe("risk")
    expect(status(quiet("2026-12-15T18:00:00Z"))).toBe("stable")
  })

  it("con leads y sin haber usado nunca mensajes no se alarma por silencio", () => {
    const u = classifyUsage(reading(() => 5, silent), client, today)
    expect(u.status).toBe("stable")
    expect(u.reasons[0]).toContain("ningún mensaje en 30 días")
  })

  it("sin leads ni mensajes: zombi", () => {
    expect(status(reading(() => 0, silent))).toBe("zombie")
  })

  it("una cuenta que solo usa correo no es zombi", () => {
    const email = { ...silent, lastMessageAt: "2026-12-18T20:00:00Z" }
    expect(status(reading(() => 0, email))).toBe("risk")
  })

  it("en implementación o recién ganada no se juzga", () => {
    const empty = reading(() => 0, silent)
    expect(status(empty, { ...client, stage: "Proceso de Implementación" })).toBe("starting")
    const recent = classifyUsage(empty, { ...client, wonAt: "2026-11-01" }, today)
    expect(recent.status).toBe("starting")
    // No se juzga, pero la señal no se esconde.
    expect(recent.reasons).toEqual(["Cliente desde hace 50 días", "Sin leads en 30 días"])
  })

  it("sin acceso manda sobre todo lo demás", () => {
    expect(status(reading(() => 50, { access: "inactive" }))).toBe("no_access")
  })
})

describe("importaciones", () => {
  it("una importación no fabrica una caída al mes siguiente", () => {
    const u = classifyUsage(reading((i) => (i === 41 ? 1634 : 2)), client, today)
    expect(u.status).toBe("stable")
    expect(u.imports).toEqual([{ day: "2026-11-09", count: 1634 }])
    expect(u.leadsPrev30).toBe(58)
  })

  it("una importación en una cuenta muerta no la revive", () => {
    expect(status(reading((i) => (i === 3 ? 800 : 0), silent))).toBe("zombie")
  })

  it("una campaña que arranca fuerte y sigue no es importación", () => {
    expect(findImports({ "2026-12-18": 90, "2026-12-19": 70, "2026-12-20": 110 })).toEqual([])
  })

  it("un día bueno en una cuenta sana no es importación", () => {
    const days = Object.fromEntries(usageDays(today).map((d, i) => [d, i === 5 ? 61 : 7]))
    expect(findImports(days)).toEqual([])
  })
})

describe("statusSince", () => {
  it("da el primer día del tramo actual, o nada si no se vio el cambio", () => {
    const at = (day: string, s: "risk" | "stable") => ({ day, status: s })
    expect(
      statusSince([at("2026-12-21", "risk"), at("2026-12-20", "risk"), at("2026-12-19", "stable")]),
    ).toBe("2026-12-20")
    expect(statusSince([at("2026-12-21", "risk")])).toBeNull()
    expect(statusSince([])).toBeNull()
  })
})

describe("mrrAtRisk", () => {
  const row = (clientId: string, status: "risk" | "zombie" | "stable" | "no_access" | null, orphaned = false) => ({
    clientId,
    status,
    orphaned,
    mrr: 100,
  })
  it("suma una vez a cada cliente con todas sus subcuentas legibles mal", () => {
    expect(
      mrrAtRisk([
        row("a", "risk"),
        row("a", "zombie"),
        row("b", "risk"),
        row("b", "stable"),
        row("c", "risk"),
        row("c", "no_access"),
        row("d", "zombie", true),
        row("e", null),
      ]),
    ).toEqual({ clients: 2, mrr: 200 })
  })
})
