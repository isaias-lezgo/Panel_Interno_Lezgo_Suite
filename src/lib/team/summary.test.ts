import { describe, expect, it } from "vitest"

import type { Pending } from "@/lib/types"

import type { TeamActivity } from "./activities"
import { fromEvent } from "./appointments-map"
import { author, workedThreads } from "./conversations-map"
import { implementationTrouble, meetingSummary } from "./meeting"
import { personByName } from "./people"
import { repeatedWork, sessionsByClient } from "./summary"
import { meetingPeriod, mondayOf, nextMeetingWeek, parseWeek } from "./week"

let n = 0
const act = (over: Partial<TeamActivity>): TeamActivity => ({
  id: `a${++n}`, day: "2026-12-22", person: "ivan", clientId: "c1", ghlLocationId: null,
  clientName: "Condesa", internal: false, body: "Algo", kind: "soporte", status: "hecho",
  topic: null, unverified: false, startsAt: null, edited: [], discardedAt: null, sources: [], ...over,
})
const at = (day: string) => `${day}T16:00:00.000Z`

describe("semana", () => {
  it("va de lunes a domingo", () => {
    expect(mondayOf("2026-12-21")).toBe("2026-12-21")
    expect(mondayOf("2026-12-27")).toBe("2026-12-21")
    expect(parseWeek("no", "2026-12-23")).toBe("2026-12-21")
    expect(parseWeek("2026-02-31", "2026-12-23")).toBe("2026-12-21")
  })
  it("la junta cubre de jueves a miércoles, sin huecos entre semanas", () => {
    expect(meetingPeriod("2026-12-21")).toEqual({ from: "2026-12-17", to: "2026-12-23", meeting: "2026-12-24" })
    expect(meetingPeriod("2026-12-28").from).toBe("2026-12-24")
    expect(nextMeetingWeek("2026-12-24")).toBe("2026-12-21")
    expect(nextMeetingWeek("2026-12-25")).toBe("2026-12-28")
  })
})

it("cuenta las sesiones del mes, con las agendadas y sin lo descartado", () => {
  const s = sessionsByClient(
    [
      act({ startsAt: at("2026-12-02"), day: "2026-12-02" }),
      act({ startsAt: at("2026-12-30"), day: "2026-12-30", status: "pendiente" }),
      act({ kind: "capacitacion", discardedAt: "x" }),
      act({ kind: "junta", day: "2026-11-30" }),
      act({ kind: "junta", status: "pendiente" }),
      act({ kind: "soporte" }),
      act({ kind: "junta", clientId: null, clientName: "Prospecto" }),
      act({ kind: "junta", internal: true }),
    ],
    "2026-12",
    "2026-12-23",
  )
  expect([...s.keys()]).toEqual(["cl:c1"])
  expect(s.get("cl:c1")).toMatchObject({ total: 2, upcoming: 1 })
})

describe("repeatedWork", () => {
  it("junta por tema desde tres veces y no cuenta sesiones ni compromisos", () => {
    const topic = "Reconectar WhatsApp"
    const r = repeatedWork([
      act({ topic }),
      act({ topic: "reconectar whatsapp", clientId: "c2" }),
      act({ topic }),
      act({ topic, status: "pendiente" }),
      ...[1, 2, 3].map(() => act({ body: "Sesión de seguimiento", startsAt: at("2026-12-22") })),
      act({ topic: "otra cosa" }),
    ])
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ label: topic, clients: 2 })
    expect(r[0].activities).toHaveLength(3)
  })
  it("sin tema, por parecido", () => {
    const work = ["Gina", "Silvia", "Jovana"].map((who) =>
      act({ body: `Reasignó los leads de pauta entre asesores para ${who}` }),
    )
    expect(repeatedWork(work)).toHaveLength(1)
  })
})

it("separa lo que falta de lo atorado", () => {
  const pending = (id: string, bucket: Pending["bucket"], done = false): Pending => ({
    id, body: id, owner: "ivan", ghlLocationId: null, ghlLocationName: null, done, bucket,
    prompt: null, doneAt: null, createdAt: "2026-12-20T18:00:00Z",
  })
  const impl = {
    id: "i1", clientId: null, name: "Brocksa", kind: null, stage: "review" as const, progress: 75,
    owner: "Isaias Rios", dueAt: "2026-12-20", updatedAt: "2026-12-01", blocked: false,
    contacts: [], checklist: [], notes: [],
  }
  const today = "2026-12-23"
  const s = meetingSummary(
    [
      act({ id: "ok", day: "2026-12-17" }),
      act({ id: "antes", day: "2026-12-16" }),
      act({ id: "reciente", status: "curso", day: "2026-12-21" }),
      act({ id: "vieja", status: "curso", day: "2026-12-10" }),
      act({ id: "cita", status: "pendiente", day: "2026-12-29", startsAt: at("2026-12-29") }),
    ],
    [pending("p1", "semana"), pending("p2", "espera"), pending("p3", "hoy", true)],
    implementationTrouble([impl, { ...impl, id: "i2", stage: "live" }], today),
    meetingPeriod("2026-12-21"),
    today,
  )
  expect(s.done.map((a) => a.id)).toEqual(["ok"])
  expect(s.missing.map((i) => i.id).sort()).toEqual(["p1", "reciente"])
  expect(s.stuck.map((i) => i.id).sort()).toEqual(["i1", "p2", "vieja"])
  expect(s.stuck.find((i) => i.id === "i1")).toMatchObject({ person: "isaias", why: "Vencida hace 3 días" })
})

it("reconoce a la persona por su nombre, sin adivinar", () => {
  expect(personByName("Iván Salazar Ledezma")).toBe("ivan")
  expect(personByName("JC")).toBe("juan-carlos")
  expect(personByName("Juana")).toBeNull()
  expect(personByName(null)).toBeNull()
})

describe("citas", () => {
  const client = { clientId: "c1", ghlLocationId: null, clientName: "Condesa", internal: false }
  const event = {
    id: "e1", calendarId: "k", startTime: "2026-12-22T10:00:00-06:00", endTime: "2026-12-22T11:00:00-06:00",
    assignedUserId: "rSab1jOnUBnTA6iyfIiM", appointmentStatus: "confirmed", contactId: "x",
  }
  const now = Date.parse("2026-12-23T12:00:00-06:00")
  it("una pasada sin marcar queda por confirmar", () => {
    expect(fromEvent(event, "Onboarding", client, now)).toMatchObject({
      day: "2026-12-22", person: "juan-carlos", kind: "capacitacion", status: "hecho", unverified: true,
    })
    expect(fromEvent({ ...event, appointmentStatus: "showed" }, "Soporte", client, now)?.unverified).toBe(false)
  })
  it("una futura es pendiente", () => {
    const next = { ...event, startTime: "2026-12-28T10:00:00-06:00", endTime: "2026-12-28T11:00:00-06:00" }
    expect(fromEvent(next, "Soporte", client, now)).toMatchObject({ status: "pendiente", unverified: false })
  })
  it("no entran las canceladas, a las que no llegaron ni las de otras personas", () => {
    for (const over of [{ appointmentStatus: "cancelled" }, { appointmentStatus: "noshow" }, { assignedUserId: "z" }]) {
      expect(fromEvent({ ...event, ...over }, "Soporte", client, now)).toBeNull()
    }
  })
})

describe("conversaciones", () => {
  const m = (over: object) => ({
    id: "m", direction: "outbound" as const, body: "Listo", dateAdded: "2026-12-23T03:00:00Z", contactId: "c", source: "api", ...over,
  })
  it("solo donde el equipo contestó ese día en México", () => {
    const t = workedThreads(
      [
        m({ id: "1" }),
        m({ id: "2", contactId: "solo-cliente", direction: "inbound" }),
        m({ id: "3", contactId: "automatico", source: "workflow" }),
        m({ id: "4", contactId: "otro-dia", dateAdded: "2026-12-23T07:00:00Z" }),
        m({ id: "5", contactId: "pruebas" }),
      ],
      "2026-12-22",
      (id) => id === "pruebas",
    )
    expect(t.map((x) => x.contactId)).toEqual(["c"])
  })
  it("sin usuario no dice quién fue", () => {
    expect(author(m({}))).toBe("equipo, sin saber quién")
    expect(author(m({ userId: "kzHFmolI07wJYXPPTBNj" }))).toBe("isaias")
    expect(author(m({ userId: "z" }))).toBe("otra persona de Lezgo")
  })
})
