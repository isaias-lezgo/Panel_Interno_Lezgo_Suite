import { describe, expect, it } from "vitest"

import type { GhlCalendarEvent, GhlContact, GhlOpportunity, GhlPipeline } from "@/lib/ghl/client"

import {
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
  it("cuenta la primera etapa de cada embudo, con más de 3 días ahí", () => {
    const f = summarizeFunnel(
      [opp("a1", 2), opp("a1", 4), opp("a1", 5), opp("b1", 4), opp("a2", 30)],
      [pipe("a"), pipe("b")],
      now,
    )
    expect(f).toMatchObject({
      open: 5,
      firstStageOld: 3,
      firstStageName: null,
      stale21d: 1,
      usedStages: 3,
      totalStages: 6,
      maxStages: 3,
      worstStage: { name: "Visita", count: 1, medianDays: 30 },
    })
  })

  it("mide el reparto entre los asignados", () => {
    const f = summarizeFunnel(
      [opp("a1", 1), opp("a1", 1), opp("a1", 1, { assignedTo: "u2" }), opp("a1", 1, { assignedTo: undefined })],
      [pipe("a")],
      now,
    )
    expect(f.unassigned).toBe(1)
    expect(f.topOwnerShare).toBeCloseTo(2 / 3)
    expect(f.ownerIds.sort()).toEqual(["u1", "u2"])
  })

  it("sin oportunidades no inventa nada, y un embudo sin uso no infla etapas", () => {
    expect(summarizeFunnel([], [pipe("a")], now)).toEqual({
      open: 0, unassigned: 0, stale21d: 0, firstStageOld: 0, topOwnerShare: null, ownerIds: [],
      worstStage: null, firstStageName: null, unusedStages: [], maxStages: 0, usedStages: 0, totalStages: 0,
    })
  })
})

it("los cierres cuentan por fecha de cierre, no de creación", () => {
  const closed = (created: number, at: number, extra: Partial<GhlOpportunity> = {}) =>
    opp("a3", created, { lastStatusChangeAt: ago(at), monetaryValue: 100, ...extra })
  const s = summarizeClosed(
    [closed(200, 10), closed(200, 120), closed(20, 5, { monetaryValue: 0 })],
    [closed(30, 5), closed(30, 5, { lostReasonId: "r1" })],
    false,
    now,
  )
  expect(s).toEqual({ won: 2, lost: 2, wonNoValue: 1, lostNoReason: 1, truncated: false })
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
