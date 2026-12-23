import { describe, expect, it } from "vitest"

import {
  classifyUsage,
  findImports,
  mrrAtRisk,
  mrrByGroup,
  statusSince,
  usageDays,
  usageGroup,
  usageHeadline,
  type UsagePayment,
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

  it("seguir en implementación no alarga los 45 días", () => {
    const empty = reading(() => 0, silent)
    const implementing = { stage: "Proceso de Implementación", wonAt: "2026-11-06" }
    expect(status(empty, implementing)).toBe("zombie")
    expect(status(empty, { ...client, wonAt: "2026-11-06" })).toBe("zombie")
    expect(classifyUsage(empty, { ...implementing, wonAt: "2026-12-10" }, today)).toMatchObject({
      status: "starting",
      reasons: ["En implementación, cliente desde hace 11 días"],
    })
  })

  it("sin acceso manda sobre todo lo demás", () => {
    expect(status(reading(() => 50, { access: "inactive" }))).toBe("no_access")
  })
})

describe("metas de arranque", () => {
  const at = (r: UsageReading, wonAt: string) => classifyUsage(r, { ...client, wonAt }, today)

  it("a los 14 días ya debe conversar", () => {
    expect(at(reading(() => 1, silent), "2026-12-08").status).toBe("starting")
    expect(at(reading(() => 1, silent), "2026-12-07")).toMatchObject({
      status: "stalled",
      reasons: ["Todavía no conversa con sus leads", "Cliente desde hace 14 días"],
    })
  })

  it("a los 30 días ya le deben llegar leads, y seguirle llegando", () => {
    const few = reading((i) => (i < 5 ? 1 : 0))
    expect(at(few, "2026-11-22").status).toBe("starting")
    expect(at(few, "2026-11-21").status).toBe("stalled")
    expect(at(reading((i) => (i < 7 ? 0 : 3)), "2026-11-21").status).toBe("stalled")
    expect(at(reading(() => 1), "2026-11-21").status).toBe("starting")
  })

  it("se vigila, no se confunde con una cuenta sana", () => {
    const usage = at(reading(() => 0, silent), "2026-11-15")
    expect(usageGroup({ orphaned: false, usage })).toBe("watch")
  })
})

describe("señales combinadas", () => {
  const paid = (r: UsageReading, payment: UsagePayment) =>
    classifyUsage(r, { ...client, payment }, today)
  const quieter = { messages30: 580, messagesPrev30: 1000 }

  it("40% menos mensajes avisa aunque los leads aguanten", () => {
    expect(status(reading(() => 5, quieter))).toBe("declining")
    expect(status(reading(() => 5, { ...quieter, messages30: 620 }))).toBe("stable")
    // Con poca base, es ruido.
    expect(status(reading(() => 5, { messages30: 20, messagesPrev30: 190 }))).toBe("stable")
  })

  it("dos alertas a la vez piden actuar", () => {
    const u = classifyUsage(reading((i) => (i < 30 ? 6 : 10), quieter), client, today)
    expect(u.status).toBe("risk")
    expect(u.signals?.map((s) => s.key)).toEqual(["leads", "messages"])
  })

  it("un pago vencido basta, aunque la cuenta esté muy viva", () => {
    const u = paid(reading(() => 20), { state: "overdue" })
    expect(u.status).toBe("risk")
    expect(usageHeadline(u)).toEqual({
      value: "Pago vencido",
      detail: "Stripe no ha podido cobrarle",
      extra: ["600 leads en 30 días"],
    })
  })

  it("una cancelación programada basta; un cobro en pausa solo se vigila", () => {
    expect(paid(reading(() => 20), { state: "ending", day: "2027-01-12" }).status).toBe("risk")
    expect(paid(reading(() => 20), { state: "paused" }).status).toBe("declining")
    expect(paid(reading(() => 20), { state: "ok" }).status).toBe("busy")
  })

  it("no saber del pago no se confunde con ir al corriente", () => {
    expect(classifyUsage(reading(() => 5), client, today).paymentKnown).toBe(false)
    expect(paid(reading(() => 5), { state: "ok" }).paymentKnown).toBe(true)
  })

  it("desactivada por falta de pago no se esconde en Sin acceso", () => {
    const closed = reading(() => 0, { access: "inactive" })
    expect(paid(closed, { state: "overdue" })).toMatchObject({
      status: "risk",
      reasons: ["Pago vencido en Stripe", "Desactivada en GoHighLevel"],
    })
    expect(paid(closed, { state: "none" }).status).toBe("no_access")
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

describe("usageHeadline", () => {
  const headline = (r: UsageReading) => usageHeadline(classifyUsage(r, client, today))

  it("en declive manda la caída más fuerte", () => {
    expect(headline(reading((i) => (i < 7 ? 1 : 10)))).toMatchObject({
      value: "−90%",
      detail: "7 leads en 7 días; lo normal eran 70",
    })
    expect(headline(reading((i) => (i < 30 ? 4 : 10)))).toMatchObject({
      value: "−60%",
      detail: "120 leads en 30 días; eran 300",
    })
  })

  it("en riesgo por leads dice cuántos y no pierde el silencio", () => {
    expect(
      headline(reading((i) => (i < 2 ? 1 : 0), { lastMessageAt: "2026-12-09T18:00:00Z" })),
    ).toEqual({
      value: "2 leads",
      detail: "en 30 días; eran 0",
      extra: ["12 días sin mensajes: revisa si su WhatsApp sigue conectado"],
    })
  })

  it("en riesgo solo por silencio no culpa a los leads", () => {
    const h = headline(reading(() => 5, { lastMessageAt: "2026-12-09T18:00:00Z" }))
    expect(h.value).toBe("Sin mensajes")
    expect(h.extra).toEqual(["150 leads en 30 días"])
  })
})

describe("tablero", () => {
  it("la curva va del más viejo al más nuevo, sin importaciones", () => {
    const u = classifyUsage(reading((i) => (i === 41 ? 1634 : i < 5 ? 3 : 1)), client, today)
    expect(u.trend).toHaveLength(12)
    expect(u.trend.at(-1)).toBe(15)
    expect(u.trend[0]).toBe(5)
    expect(Math.max(...u.trend)).toBe(15)
  })

  it("quien ya no es cliente no ocupa lugar entre lo urgente", () => {
    const usage = classifyUsage(reading(() => 0, silent), client, today)
    expect(usageGroup({ orphaned: false, usage })).toBe("act")
    expect(usageGroup({ orphaned: true, usage })).toBe("former")
    expect(usageGroup({ orphaned: false, usage: null })).toBe("unread")
  })
})

describe("mrrByGroup", () => {
  const healthy = classifyUsage(reading(() => 10), client, today)
  const dead = classifyUsage(reading(() => 0, silent), client, today)
  const closed = classifyUsage(reading(() => 0, { access: "inactive" }), client, today)
  const row = (clientId: string, usage: typeof healthy, mrr: number | null = 100, orphaned = false) => ({
    clientId,
    usage,
    mrr,
    orphaned,
  })
  const rows = [
    row("a", dead),
    row("a", dead),
    row("b", dead),
    row("b", healthy),
    row("c", dead),
    row("c", closed),
    row("d", dead, null),
    row("e", dead, 100, true),
  ]
  const money = mrrByGroup(rows)

  it("cada cliente suma una vez, donde está su subcuenta más sana", () => {
    expect(money.get("act")).toEqual({ mrr: 200, clients: 3, withoutMrr: 1, elsewhere: 1 })
    expect(money.get("healthy")).toEqual({ mrr: 100, clients: 1, withoutMrr: 0, elsewhere: 0 })
    expect(money.get("no_access")).toEqual({ mrr: 0, clients: 0, withoutMrr: 0, elsewhere: 1 })
    expect(money.get("former")?.mrr).toBe(100)
  })

  it("lo de Actúa ya es el mismo MRR en riesgo del encabezado", () => {
    const risk = mrrAtRisk(rows.map((r) => ({ ...r, status: r.usage.status })))
    expect(money.get("act")).toMatchObject(risk)
  })
})
