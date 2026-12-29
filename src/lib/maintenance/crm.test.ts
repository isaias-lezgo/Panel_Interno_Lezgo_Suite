import { describe, expect, it } from "vitest"

import type { GhlCalendarEvent, GhlContact, GhlOpportunity, GhlPipeline } from "@/lib/ghl/client"

import {
  discardedContacts,
  isSilentAfter,
  isSingleAttempt,
  sourceOf,
  summarizeAppointments,
  summarizeClosed,
  summarizeContacts,
  summarizeFunnel,
} from "./crm"

const now = Date.parse("2026-12-22T12:00:00Z")
const ago = (days: number) => new Date(now - days * 86_400_000).toISOString()

const pipe = (id: string): GhlPipeline => ({
  id,
  name: id,
  // Fuera de orden a propósito: manda `position`.
  stages: [
    { id: `${id}2`, name: "Visita", position: 1 },
    { id: `${id}1`, name: `Lead recibido ${id}`, position: 0 },
    { id: `${id}3`, name: "Cierre", position: 2 },
  ],
})
let n = 0
const opp = (stage: string, days: number, extra: Partial<GhlOpportunity> = {}): GhlOpportunity => ({
  id: `o${n++}`,
  name: "x",
  pipelineId: stage.slice(0, 1),
  pipelineStageId: stage,
  status: "open",
  assignedTo: "u1",
  createdAt: ago(days),
  lastStageChangeAt: ago(days),
  ...extra,
})

describe("summarizeFunnel", () => {
  const free = { assignedTo: undefined }
  it("al equipo se le cuenta solo lo que tiene asignado", () => {
    const f = summarizeFunnel(
      [opp("a1", 6), opp("a1", 8), opp("a1", 9), opp("b1", 8), opp("a2", 31), opp("a1", 40, free)],
      [pipe("a"), pipe("b")],
      now,
    )
    expect(f).toMatchObject({
      open: 6, owned: 5, ownedFirst: 3, ownedStale: 1, abandoned: 1,
      firstStageName: null, totalStages: 6, maxStages: 3,
      worstStage: { name: "Visita", count: 1, medianDays: 31 },
    })
  })

  it("olvidado: sin asesor, 2 semanas quieto y sin plática; los descartados no cuentan", () => {
    const discarded = pipe("d")
    discarded.stages[0].name = "Leads descartados"
    const open = [
      opp("a1", 13, free), opp("a1", 15, free), opp("a1", 60, { ...free, contactId: "habla" }),
      opp("a1", 60, { ...free, lastStageChangeAt: ago(2) }), opp("d2", 60, free), opp("d2", 60),
    ]
    const f = summarizeFunnel(open, [pipe("a"), discarded], now, undefined, [open[1], opp("a1", 80, free)], new Set(["habla"]))
    expect(f).toMatchObject({ open: 6, abandoned: 2, owned: 0 })
  })

  it("mide el reparto entre los asignados", () => {
    const f = summarizeFunnel(
      [opp("a1", 1), opp("a1", 1), opp("a1", 1, { assignedTo: "u2" }), opp("a1", 1, free)],
      [pipe("a")],
      now,
    )
    expect(f.owned).toBe(3)
    expect(f.topOwnerShare).toBeCloseTo(2 / 3)
    expect(f.ownerIds.sort()).toEqual(["u1", "u2"])
  })

  it("sin oportunidades no inventa nada, y un embudo sin uso no infla etapas", () => {
    expect(summarizeFunnel([], [pipe("a")], now)).toEqual({
      open: 0, abandoned: 0, owned: 0, ownedStale: 0, ownedFirst: 0, topOwnerShare: null, ownerIds: [],
      worstStage: null, firstStageName: null, maxStages: 0, totalStages: 0,
    })
  })
})

it("dado por perdido, salvo que tenga otra oportunidad abierta", () => {
  const lost = (contactId: string, days: number) => opp("a3", 30, { contactId, lastStatusChangeAt: ago(days) })
  const out = discardedContacts([lost("a", 9), lost("a", 2), lost("b", 2)], [opp("a1", 1, { contactId: "b" })])
  expect([...out]).toEqual([["a", ago(2)]])
})

it("los cierres cuentan por fecha de cierre, no de creación", () => {
  const closed = (created: number, at: number, extra: Partial<GhlOpportunity> = {}) =>
    opp("a3", created, { lastStatusChangeAt: ago(at), monetaryValue: 100, ...extra })
  const s = summarizeClosed(
    [closed(200, 10), closed(200, 120), closed(20, 5, { monetaryValue: 0 })],
    [closed(30, 5), closed(30, 5, { lostReasonId: "r1" }), closed(30, 5, { assignedTo: undefined })],
    false,
    now,
  )
  expect(s).toEqual({ won: 2, lost: 3, wonNoValue: 1, lostOwned: 2, lostOwnedNoReason: 1, truncated: false })
})

const contact = (day: string, source: string | null, opps = 1): GhlContact => ({
  id: `k${n++}`,
  dateAdded: `${day}T18:00:00Z`,
  attributionSource: source ? { sessionSource: source } : null,
  opportunities: Array.from({ length: opps }, (_, i) => ({ id: `${i}` })),
})

it("contactos por día y origen; la captura a mano no es un origen", () => {
  expect(sourceOf(contact("2026-12-20", "CRM UI"))).toBe("sin_origen")
  expect(sourceOf(contact("2026-12-20", "Other"))).toBe("sin_origen")
  expect(sourceOf(contact("2026-12-20", null))).toBe("sin_origen")
  expect(sourceOf(contact("2026-12-20", "Paid Social"))).toBe("Paid Social")
  const s = summarizeContacts([
    contact("2026-12-20", "Paid Social"),
    contact("2026-12-20", "Paid Social", 0),
    contact("2026-12-21", null, 0),
  ])
  expect(s).toEqual({
    recent: 3,
    withoutOpportunity: 2,
    byDay: {
      "2026-12-20": { total: 2, withoutOpportunity: 1, sources: { "Paid Social": 2 } },
      "2026-12-21": { total: 1, withoutOpportunity: 1, sources: { sin_origen: 1 } },
    },
  })
})

it("solo cuentan las citas que ya pasaron", () => {
  const event = (days: number, appointmentStatus: string, extra = {}): GhlCalendarEvent => ({
    id: `e${n++}`, calendarId: "c", startTime: ago(days), appointmentStatus, ...extra,
  })
  expect(
    summarizeAppointments(
      [event(1, "confirmed"), event(2, "showed"), event(3, "noshow"), event(-2, "confirmed"),
       event(1, "cancelled"), event(1, "new", { deleted: true })],
      now,
    ),
  ).toEqual({ past: 3, showed: 1, noshow: 1, unmarked: 1, upcoming: 1, cancelled: 1 })
})

describe("muestras", () => {
  const m = (direction: "inbound" | "outbound", days: number) => ({ id: "m", direction, dateAdded: ago(days) })
  it("un solo intento: un día de mensajes o ninguno, sin respuesta del lead", () => {
    expect(isSingleAttempt([])).toBe(true)
    expect(isSingleAttempt([m("outbound", 9), m("outbound", 9)])).toBe(true)
    expect(isSingleAttempt([m("outbound", 9), m("outbound", 7)])).toBe(false)
    expect(isSingleAttempt([m("outbound", 9), m("inbound", 9)])).toBeNull()
  })
  it("sin postventa: nada salió después de ganar", () => {
    expect(isSilentAfter([m("outbound", 12)], ago(10))).toBe(true)
    expect(isSilentAfter([m("inbound", 5)], ago(10))).toBe(true)
    expect(isSilentAfter([m("outbound", 5)], ago(10))).toBe(false)
  })
})
