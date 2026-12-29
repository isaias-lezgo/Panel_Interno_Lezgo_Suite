import { describe, expect, it } from "vitest"

import { shiftDay } from "@/lib/clients/usage"

import { signalDay } from "./board"
import type { MaintenanceStats } from "./reading"
import { evaluate, formatValue, SIGNALS, type SignalContext, type SignalId } from "./signals"

const today = "2026-12-22"
const ctx: SignalContext = { usOnly: false, dnd30DaysAgo: 0, implementations: [], today }

/** `n` contactos por día en los 30 días previos, todos con origen y oportunidad. */
const days = (n: number, over: (i: number) => object = () => ({})) =>
  Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => [
      shiftDay(today, -(i + 1)),
      { total: n, withoutOpportunity: 0, sources: { Facebook: n / 2, Google: n / 2 }, ...over(i) },
    ]),
  )

/** Una cuenta sana y con base de sobra. */
const healthy = (): MaintenanceStats => ({
  partial: [],
  timezone: "America/Mexico_City",
  messages: {
    outbound: { person: 100, automatic: 100, unknown: 0 },
    whatsappApi: 200, otherChannels: 0,
    failed: { meta: 0, invalid: 0, disconnected: 0, recovered: 0, unrouted: 0, funds: 0, setup: 0, other: 0 },
    inbound: 100, inboundOffHours: 40,
    waiting: 100, unanswered24h: 0, medianReplyMin: 5, medianOffHoursMin: 10,
    byUser: {
      u1: { sent: 50, replies: 20, medianMin: 10 },
      u2: { sent: 50, replies: 20, medianMin: 10 },
    },
    optOutContacts: 0, writers: 100,
  },
  funnel: {
    open: 100, abandoned: 0, owned: 100, ownedStale: 0, ownedFirst: 0, firstStageName: "Lead recibido",
    topOwnerShare: 0.5, ownerIds: ["u1", "u2", "u3"],
    worstStage: { name: "Visita", count: 10, medianDays: 5 },
    maxStages: 7, totalStages: 7,
  },
  closed: { won: 20, lost: 20, wonNoValue: 0, lostOwned: 20, lostOwnedNoReason: 0, truncated: false },
  contacts: { recent: 300, withoutOpportunity: 0, byDay: days(10) },
  appointments: { past: 20, showed: 20, noshow: 0, unmarked: 0 },
  follow: { sampled: 20, singleAttempt: 0 },
  aftercare: { sampled: 20, silent: 0 },
  userIds: ["u1", "u2", "u3"],
  advisorIds: ["u1", "u2", "u3"],
  dormant: 0,
  dnd: 0,
})

type Patch = (r: MaintenanceStats) => void
const run = (patch: Patch, extra: Partial<SignalContext> = {}) => {
  const r = healthy()
  patch(r)
  return evaluate(r, { ...ctx, ...extra })
}
const found = (e: ReturnType<typeof evaluate>, id: SignalId) => e.findings.find((f) => f.signal === id)

it("una cuenta sana no tiene hallazgos y el catálogo tiene las 29", () => {
  expect(evaluate(healthy(), ctx).findings).toEqual([])
  expect(Object.keys(SIGNALS)).toHaveLength(29)
})

const bot = (doneItems: string[] = []) => ({ name: "Bot de ventas", stage: "live", updatedAt: "2026-11-01", doneItems })

/** Señal, justo por debajo, en el umbral, sin base (o `null` si no la pide). */
const cases: [SignalId, Patch, Patch, Patch | null, Partial<SignalContext>?][] = [
  ["E1", (r) => { r.funnel.ownedFirst = 59 }, (r) => { r.funnel.ownedFirst = 60 }, (r) => { r.funnel.owned = 19 }],
  ["E2", (r) => { r.funnel.ownedStale = 49 }, (r) => { r.funnel.ownedStale = 50 }, (r) => { r.funnel.owned = 19 }],
  ["E3", (r) => { r.closed.wonNoValue = 15 }, (r) => { r.closed.wonNoValue = 16 }, (r) => { r.closed = { ...r.closed, won: 0, lost: 0, truncated: true } }],
  ["E4", (r) => { r.contacts.byDay = days(10, () => ({ withoutOpportunity: 3 })) }, (r) => { r.contacts.byDay = days(10, () => ({ withoutOpportunity: 4 })) }, (r) => { r.contacts.byDay = {} }],
  ["E5", (r) => { r.funnel.worstStage = { name: "Visita", count: 40, medianDays: 14 } }, (r) => { r.funnel.worstStage = { name: "Visita", count: 40, medianDays: 15 } }, (r) => { r.funnel.owned = 19 }],
  ["E6", (r) => { r.closed.lostOwnedNoReason = 7 }, (r) => { r.closed.lostOwnedNoReason = 8 }, (r) => { r.closed.lostOwned = 9 }],
  ["E7", (r) => { r.funnel.maxStages = 16 }, (r) => { r.funnel.maxStages = 17 }, (r) => { r.funnel.open = 19 }],
  ["R1", (r) => { r.messages.unanswered24h = 24 }, (r) => { r.messages.unanswered24h = 25 }, (r) => { r.messages.waiting = 14 }],
  ["R2", (r) => { r.messages.medianOffHoursMin = 180 }, (r) => { r.messages.medianOffHoursMin = 181 }, (r) => { r.messages.inbound = 29 }],
  ["R3", (r) => { r.messages.outbound = { person: 11, automatic: 89, unknown: 0 } }, (r) => { r.messages.outbound = { person: 10, automatic: 90, unknown: 0 } }, (r) => { r.messages.outbound = { person: 0, automatic: 60, unknown: 40 } }],
  ["R4", (r) => { r.follow.singleAttempt = 11 }, (r) => { r.follow.singleAttempt = 12 }, (r) => { r.follow.sampled = 4 }],
  ["T1", (r) => { r.funnel.abandoned = 19 }, (r) => { r.funnel.abandoned = 20 }, (r) => { r.funnel.open = 19 }],
  ["T2", (r) => { r.advisorIds = ["u1", "u2", "z"] }, (r) => { r.advisorIds = ["u1", "u2", "y", "z"] }, (r) => { r.advisorIds = ["y", "z"] }],
  ["T3", (r) => { r.messages.byUser.u1.medianMin = 60 }, (r) => { r.messages.byUser.u1.medianMin = 61 }, (r) => { r.messages.byUser.u1.replies = 9 }],
  ["C1", (r) => { r.appointments.past = 1 }, (r) => { r.appointments.past = 0 }, null],
  ["C2", (r) => { r.appointments.showed = 15; r.appointments.noshow = 5 }, (r) => { r.appointments.showed = 14; r.appointments.noshow = 6 }, (r) => { r.appointments.showed = 9 }],
  ["C3", (r) => { r.appointments.unmarked = 9 }, (r) => { r.appointments.unmarked = 10 }, (r) => { r.appointments.past = 4 }],
  ["L1", (r) => { r.contacts.byDay = days(10, () => ({ sources: { sin_origen: 3, Facebook: 7 } })) }, (r) => { r.contacts.byDay = days(10, () => ({ sources: { sin_origen: 4, Facebook: 6 } })) }, (r) => { r.contacts.byDay = {} }],
  ["L2", (r) => { r.contacts.byDay = days(10, (i) => ({ sources: { Google: 5, ...(i === 0 || i > 6 ? { Facebook: 5 } : {}) } })) }, (r) => { r.contacts.byDay = days(10, (i) => ({ sources: { Google: 5, ...(i > 6 ? { Facebook: 5 } : {}) } })) }, (r) => { r.contacts.byDay = {} }],
  ["B1", (r) => { r.dormant = 499 }, (r) => { r.dormant = 500 }, null],
  ["B2", (r) => { r.dnd = 9 }, (r) => { r.dnd = 10 }, (r) => { r.messages.writers = 29 }],
  ["B3", (r) => { r.aftercare.silent = 11 }, (r) => { r.aftercare.silent = 12 }, (r) => { r.aftercare.sampled = 4 }],
  ["S1", (r) => { r.messages.failed.meta = 9 }, (r) => { r.messages.failed.meta = 10 }, null],
  ["S2", () => {}, (r) => { r.messages.outbound.automatic = 0 }, null, { implementations: [bot()] }],
]

describe.each(cases)("%s", (id, under, at, none, extra) => {
  it("no sale por debajo del umbral", () => expect(found(run(under, extra), id)).toBeUndefined())
  it("sale en el umbral, con su cifra puesta", () => {
    const f = found(run(at, extra), id)
    expect(f).toBeDefined()
    expect(f!.text).not.toContain("{cifra}")
    expect(f!.condition.startsWith(id)).toBe(true)
  })
  it.runIf(none)("sin base dice que no se puede juzgar", () => {
    const e = run(none!, { ...extra, dnd30DaysAgo: id === "B2" ? null : 0 })
    expect(found(e, id)).toBeUndefined()
    expect(e.insufficient).toContain(id)
  })
})

it("cubre las 24 de reglas", () => expect(cases).toHaveLength(24))

describe("relaciones entre señales", () => {
  it("si los leads no entran al embudo, el embudo no se juzga", () => {
    const e = run((r) => {
      r.contacts.byDay = days(10, () => ({ withoutOpportunity: 9 }))
      r.funnel.ownedFirst = 90
      r.funnel.ownedStale = 90
    })
    expect(found(e, "E4")?.severity).toBe("critical")
    expect(found(e, "E1")).toBeUndefined()
    expect(e.insufficient).toEqual(expect.arrayContaining(["E1", "E2", "E5", "E7"]))
  })

  it("con dos condiciones sale una sola, la más grave", () => {
    const e = run((r) => { r.messages.unanswered24h = 25; r.messages.medianReplyMin = 300 })
    const r1 = e.findings.filter((f) => f.signal === "R1")
    expect(r1).toHaveLength(1)
    expect(r1[0]).toMatchObject({ condition: "R1.mediana", severity: "critical" })
  })

  it("sin ningún cierre, E3 lo dice y B3 no se juzga", () => {
    const e = run((r) => { r.funnel.ownedStale = 20; r.closed = { won: 0, lost: 0, wonNoValue: 0, lostOwned: 0, lostOwnedNoReason: 0, truncated: false } })
    expect(found(e, "E3")).toMatchObject({ condition: "E3.sin_decidir", better: "zero" })
    expect(e.insufficient).toContain("B3")
  })

  it("una importación no cuenta como leads sin oportunidad", () => {
    const e = run((r) => {
      r.contacts.byDay = { ...days(10), "2026-12-10": { total: 1600, withoutOpportunity: 1600, sources: { sin_origen: 1600 } } }
    })
    expect(found(e, "E4")).toBeUndefined()
    expect(found(e, "L1")).toBeUndefined()
  })

  it("si todos los orígenes cayeron, no se apagó uno", () => {
    const e = run((r) => { r.contacts.byDay = days(10, (i) => (i > 6 ? {} : { total: 0, sources: {} })) })
    expect(found(e, "L2")).toBeUndefined()
  })

  it("a una zombi o en arranque solo se le ve lo que nos toca", () => {
    const e = run(
      (r) => { r.funnel.ownedFirst = 90; r.messages.outbound.automatic = 0 },
      { usOnly: true, implementations: [bot()] },
    )
    expect(e.findings.map((f) => f.signal)).toEqual(["S2"])
  })

  it("un WhatsApp desconectado o sin saldo es grave aunque sean pocos mensajes", () => {
    expect(found(run((r) => { r.messages.failed.disconnected = 2 }), "S1")).toBeUndefined()
    expect(found(run((r) => { r.messages.failed.disconnected = 3 }), "S1")).toMatchObject({
      condition: "S1.desconectado", severity: "critical", audience: "us",
    })
    expect(found(run((r) => { r.messages.failed.funds = 3 }), "S1")).toMatchObject({
      condition: "S1.saldo", severity: "critical", audience: "us",
    })
    expect(found(run((r) => { r.messages.failed.setup = 5 }), "S1")).toMatchObject({
      condition: "S1.configuracion", severity: "warn", audience: "us",
    })
  })

  it("el motivo que se dice es el más común, y si es nuestro no va al cliente", () => {
    const e = run((r) => {
      r.messages.outbound = { person: 60, automatic: 0, unknown: 0 }
      r.messages.failed = { ...r.messages.failed, disconnected: 2, setup: 4 }
    })
    expect(found(e, "S1")).toMatchObject({ condition: "S1.sin_entregar", audience: "us" })
    expect(found(e, "S1")!.text).toContain("automatización")
  })

  it("no se afirma lo que no consta: envíos sin saber de quién, citas por venir, dos respuestas", () => {
    expect(run((r) => { r.messages.outbound = { person: 90, automatic: 0, unknown: 10 } }).firing.map((f) => f.condition)).not.toContain("C1.automatizaciones")
    expect(found(run((r) => { r.appointments = { past: 0, showed: 0, noshow: 0, unmarked: 0, upcoming: 2 } }), "C1")).toBeUndefined()
    expect(found(run((r) => { r.messages.medianReplyMin = 300; r.messages.repliesInHours = 2 }), "R1")).toBeUndefined()
    expect(found(run((r) => { r.messages.medianOffHoursMin = 900; r.messages.repliesOffHours = 2 }), "R2")).toBeUndefined()
  })

  it("a quien ya tiene nuestro bot no se le vende otro", () => {
    const slow: Patch = (r) => { r.messages.unanswered24h = 30 }
    const text = (extra: Partial<SignalContext>, patch = slow) => found(run(patch, extra), "R1")!.paragraph
    expect(text({})).toContain("Un asistente con IA")
    expect(text({ implementations: [bot()] })).toContain("ajustar el asistente que ya tienes")
    expect(text({ implementations: [{ ...bot(), stage: "build" }] })).toContain("que te estamos preparando")
    expect(text({}, (r) => { slow(r); r.messages.outbound = { person: 10, automatic: 0, unknown: 90 } })).toContain("Si nadie los está atendiendo")
  })

  it("lo que dice el mensaje es lo que se midió", () => {
    const text = (id: SignalId, patch: Patch) => found(run(patch), id)!.paragraph
    // Solo se leen las oportunidades creadas en 90 días: el cliente ve más en su cuenta.
    expect(text("E1", (r) => { r.funnel.ownedFirst = 60 })).toMatch(/leads (abiertos|recientes)/)
    expect(text("E2", (r) => { r.funnel.ownedStale = 50 })).toMatch(/leads (abiertos|recientes)/)
    expect(text("T1", (r) => { r.funnel.abandoned = 30 })).toMatch(/leads (abiertos|recientes)/)
    // Y las inasistencias, sobre las citas que alguien marcó.
    expect(text("C2", (r) => { r.appointments.showed = 14; r.appointments.noshow = 6 })).toContain("citas con resultado marcado")
  })

  it("quien tiene contactos o ventas cerradas no está sin actividad", () => {
    const idle: Patch = (r) => { r.advisorIds = ["u1", "u2", "y", "z"] }
    expect(found(run(idle), "T2")).toBeDefined()
    expect(found(run((r) => { idle(r); r.activeUserIds = ["z"] }), "T2")).toBeUndefined()
  })

  it("una cita cancelada también se agendó", () => {
    expect(found(run((r) => { r.appointments = { past: 0, showed: 0, noshow: 0, unmarked: 0, cancelled: 1 } }), "C1")).toBeUndefined()
  })

  it("muchos mensajes parados por una automatización son graves", () => {
    expect(found(run((r) => { r.messages.failed.setup = 49 }), "S1")?.severity).toBe("warn")
    expect(found(run((r) => { r.messages.failed.setup = 50 }), "S1")?.severity).toBe("critical")
  })

  it("si no se sabe quién manda los mensajes, nadie está inactivo", () => {
    const e = run((r) => { r.userIds = ["x", "y", "z"]; r.messages.outbound.unknown = 200 })
    expect(e.insufficient).toContain("T2")
  })

  it("lo entregado hace menos de 30 días todavía no se juzga", () => {
    const e = run((r) => { r.messages.outbound.automatic = 0 }, {
      implementations: [{ ...bot(), updatedAt: "2026-12-10" }],
    })
    expect(e.insufficient).toContain("S2")
  })

  it("un fallo sin motivo conocido nos toca a nosotros", () => {
    expect(found(run((r) => { r.messages.failed.other = 50 }), "S1")).toMatchObject({ audience: "us", severity: "critical" })
    expect(found(run((r) => { r.messages.failed.meta = 50 }), "S1")?.audience).toBe("client")
  })
})

it.each([
  [82.4, "percent", "82%"], [45, "minutes", "45 min"], [200, "minutes", "3 h"],
  [4320, "minutes", "3 días"], [99.6, "percent", "99%"], [100, "percent", "100%"], [119, "minutes", "2 h"], [1857, "count", "1,857"],
] as const)("formatValue %s %s", (value, format, text) =>
  expect(formatValue({ value, format })).toBe(text),
)

describe("signalDay", () => {
  const at = (condition: string, patch: Patch) => {
    const r = healthy()
    patch(r)
    const action = { signal: condition.split(".")[0] as SignalId, condition, value: 30 }
    const { finding, judged } = signalDay(action, r, ctx)
    return !judged ? "no se sabe" : finding ? "sigue" : "limpio"
  }

  it("una condición sigue activa aunque otra de su señal sea más grave", () => {
    expect(at("R1.mediana", (r) => { r.messages.unanswered24h = 60; r.messages.medianReplyMin = 90 })).toBe("sigue")
  })
  it("un origen apagado se resuelve solo si vuelve a traer leads", () => {
    const only = (from: number, to: number): Patch => (r) => {
      r.contacts.byDay = days(10, (i) => ({ sources: i >= from && i < to ? { Facebook: 5 } : { Google: 5 } }))
    }
    expect(at("L2.Facebook", only(29, 30))).toBe("sigue")
    expect(at("L2.Facebook", only(30, 30))).toBe("sigue")
    expect(at("L2.Facebook", only(0, 2))).toBe("limpio")
  })
  it("perder la base de una condición no la resuelve", () => {
    expect(at("E3.sin_monto", (r) => { r.closed = { ...r.closed, won: 4, wonNoValue: 4 } })).toBe("no se sabe")
    expect(at("E3.sin_monto", (r) => { r.closed = { ...r.closed, won: 0, lost: 0 } })).toBe("no se sabe")
    expect(at("E3.sin_monto", () => {})).toBe("limpio")
    expect(at("B2.piden", (r) => { r.messages.writers = 20; r.messages.optOutContacts = 5 })).toBe("no se sabe")
    expect(at("T1.concentrado", (r) => { r.advisorIds = ["u1", "u2"]; r.funnel.topOwnerShare = 1 })).toBe("no se sabe")
    expect(at("S1.sin_entregar", (r) => { r.messages.failed.disconnected = 30 })).toBe("no se sabe")
    expect(at("S1.sin_entregar", () => {})).toBe("limpio")
    // Una regla retirada no se da por resuelta.
    expect(at("T1.sin_asesor", () => {})).toBe("no se sabe")
    expect(at("R1.mediana", (r) => { r.messages.repliesInHours = 2; r.messages.medianReplyMin = 200 })).toBe("no se sabe")
  })
  it("con envíos ambiguos no se afirma que ya automatizaron", () => {
    expect(at("C1.automatizaciones", (r) => { r.messages.outbound = { person: 5, automatic: 0, unknown: 90 } })).toBe("no se sabe")
    expect(at("C1.automatizaciones", () => {})).toBe("limpio")
  })
})

it("un WhatsApp que no supo de qué número salir no se llama desconectado", () => {
  const at = (failed: object, unroutedSocial = 0) =>
    found(run((r) => { Object.assign(r.messages.failed, failed); r.messages.unroutedSocial = unroutedSocial }), "S1")
  expect(at({ unrouted: 5 }, 5)).toMatchObject({ condition: "S1.sin_numero", severity: "warn", audience: "us" })
  expect(at({ unrouted: 5 }, 5)?.text).toContain("Messenger o Instagram")
  expect(at({ unrouted: 5 }, 1)?.text).not.toContain("Instagram")
  expect(at({ recovered: 4 })).toMatchObject({ condition: "S1.caida", severity: "warn" })
  expect(at({ unrouted: 5, disconnected: 3 })?.condition).toBe("S1.desconectado")
  // Las fotos viejas no traen estos dos conteos.
  const old = run((r) => {
    const { meta, invalid, disconnected, funds, setup, other } = r.messages.failed
    r.messages.failed = { meta, invalid, disconnected, funds, setup, other } as typeof r.messages.failed
  })
  expect(found(old, "S1")).toBeUndefined()
})

describe("lo que no es un problema", () => {
  const conditions = (patch: Patch) => run(patch).firing.map((f) => f.condition)

  it("sin asesor pero descartados, con el bot o recién llegados: no se dice nada", () => {
    // Muchos abiertos sin asignar, ninguno olvidado.
    expect(conditions((r) => { r.funnel.owned = 0; r.closed.lost = 500; r.closed.lostOwned = 0 })).toEqual([])
  })

  it("sin asesor y sin descartar después de 2 semanas: sí, y grave si son muchos", () => {
    expect(found(run((r) => { r.funnel.abandoned = 40 }), "T1")).toMatchObject({ condition: "T1.abandonados", severity: "warn" })
    const many = found(run((r) => { r.funnel.abandoned = 120; r.partial = ["oportunidades"] }), "T1")!
    expect(many.severity).toBe("critical")
    expect(many.text).toContain("Más de 120")
    // 30 olvidados entre mil abiertos no es lo que hay que decirle.
    expect(conditions((r) => { r.funnel.open = 1000; r.funnel.abandoned = 30 })).toEqual([])
  })

  it("si no cierran nada, solo importa cuando hay leads viejos por decidir", () => {
    const few = (pending: number): Patch => (r) => {
      r.closed = { ...r.closed, won: 0, lost: 1, lostOwned: 1 }
      r.funnel.ownedStale = pending
    }
    expect(conditions(few(19))).not.toContain("E3.sin_decidir")
    expect(conditions(few(20))).toContain("E3.sin_decidir")
  })

  it("sin leads nuevos no se le pide usar el calendario ni activar asesores", () => {
    const quiet: Patch = (r) => { r.contacts.byDay = {}; r.appointments.past = 0; r.advisorIds = ["x", "y", "z"] }
    expect(conditions(quiet)).toEqual([])
  })

  it("un solo asesor con todo solo importa si no avanzan", () => {
    expect(conditions((r) => { r.funnel.topOwnerShare = 1 })).toEqual([])
    expect(conditions((r) => { r.funnel.topOwnerShare = 1; r.funnel.ownedStale = 50 })).toContain("T1.concentrado")
  })

  it("una foto de antes del cambio no se juzga con las reglas nuevas", () => {
    const e = run((r) => {
      Object.assign(r.funnel, { abandoned: undefined, owned: undefined, ownedStale: undefined, ownedFirst: undefined })
      r.advisorIds = undefined
      r.closed = { won: 0, lost: 0, wonNoValue: 0, truncated: false }
    })
    expect(e.findings).toEqual([])
    expect(e.insufficient).toEqual(expect.arrayContaining(["T1", "T2", "E1", "E2", "E3", "E5", "E6"]))
  })
})
