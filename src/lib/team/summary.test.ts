import { describe, expect, it } from "vitest"

import type { Pending } from "@/lib/types"

import type { TeamActivity } from "./activities"
import { fromEvent } from "./appointments-map"
import { author, splitBody, workedThreads, type TeamMessage } from "./conversations-map"
import { implementationTrouble, meetingSummary } from "./meeting"
import { personByName, TEAM_IDS } from "./people"
import { repeatedWork, sessionsByClient } from "./summary"
import { meetingPeriod, mondayOf, nextMeetingWeek, parseWeek } from "./week"

let n = 0
const act = (over: Partial<TeamActivity>): TeamActivity => ({
  id: `a${++n}`, day: "2026-12-22", person: "isaias", clientId: "c1", ghlLocationId: null,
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
    id, body: id, owner: "juan-carlos", ghlLocationId: null, ghlLocationName: null, done, bucket,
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
    [
      pending("p1", "semana"), pending("p2", "espera"), pending("p3", "hoy", true),
      { ...pending("p4", "semana"), owner: "ivan" }, { ...pending("p5", "espera"), owner: "ivan" },
    ],
    implementationTrouble(
      [impl, { ...impl, id: "i2", stage: "live" }, { ...impl, id: "i3", owner: "Iván Salazar" }],
      today,
    ),
    meetingPeriod("2026-12-21"),
    today,
  )
  expect(s.done.map((a) => a.id)).toEqual(["ok"])
  expect(s.missing.map((i) => i.id).sort()).toEqual(["p1", "reciente"])
  expect(s.stuck.map((i) => i.id).sort()).toEqual(["i1", "p2", "vieja"])
  expect(s.stuck.find((i) => i.id === "i1")).toMatchObject({ person: "isaias", why: "Vencida hace 3 días" })
})

it("no sigue a quien quedó fuera, pero lo reconoce", () => {
  expect(TEAM_IDS).toEqual(["juan-carlos", "isaias"])
  expect(personByName("Iván Salazar Ledezma")).toBe("ivan")
})

it("reconoce a la persona por su nombre, sin adivinar", () => {
  expect(personByName("JC")).toBe("juan-carlos")
  expect(personByName("Juana")).toBeNull()
  expect(personByName(null)).toBeNull()
})

const IVAN = "g4lTMmyu0FJpAqbnN4K3"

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
    for (const over of [{ appointmentStatus: "cancelled" }, { appointmentStatus: "noshow" }, { assignedUserId: "z" }, { assignedUserId: IVAN }]) {
      expect(fromEvent({ ...event, ...over }, "Soporte", client, now)).toBeNull()
    }
  })
})

describe("conversaciones", () => {
  const m = (over: object) => ({
    id: "m", direction: "outbound" as const, body: "Listo", dateAdded: "2026-12-23T03:00:00Z", contactId: "c", source: "api", locationId: "L", ...over,
  }) as TeamMessage
  const own = (x: TeamMessage) => ({ key: x.contactId!, name: null })
  it("solo donde el equipo contestó ese día en México", () => {
    const t = workedThreads(
      [
        m({ id: "1" }),
        m({ id: "2", contactId: "solo-cliente", direction: "inbound" }),
        m({ id: "3", contactId: "automatico", source: "workflow" }),
        m({ id: "4", contactId: "otro-dia", dateAdded: "2026-12-23T07:00:00Z" }),
        m({ id: "5", contactId: "pruebas" }),
        m({ id: "6", contactId: "de-ivan", userId: IVAN }),
      ],
      "2026-12-22",
      own,
      (id) => id === "pruebas",
    )
    expect(t.map((x) => x.key)).toEqual(["c"])
  })
  const ISA = "kzHFmolI07wJYXPPTBNj"
  const group = () => ({ key: "grupo:condesa", name: "Condesa" })
  const at = (s: number) => new Date(Date.parse("2026-12-23T03:00:00Z") + s * 1000).toISOString()
  it("junta las copias de un grupo y se queda con la que dice quién fue", () => {
    const ask = { direction: "inbound", body: "👤 Ana ([teléfono])\n\n¿Ya quedó?" }
    const [t] = workedThreads(
      [
        m({ id: "1", ...ask }),
        m({ id: "2", ...ask, contactId: "d", dateAdded: at(20) }),
        m({ id: "3", dateAdded: at(60) }),
        m({ id: "4", contactId: "d", locationId: "O", userId: ISA, dateAdded: at(61), body: "Listo\n\n🔁 Sent from another device (1) 🔁" }),
      ],
      "2026-12-22", group, () => false,
    )
    expect(t.messages.map((x) => [x.id, x.from, x.text])).toEqual([
      ["1", "cliente: Ana", "¿Ya quedó?"],
      ["4", "isaias", "Listo"],
    ])
    expect(t.contacts).toHaveLength(3)
  })
  it("lo que un número del equipo manda al grupo no sale otra vez como del cliente", () => {
    const run = (text: string) =>
      workedThreads(
        [
          m({ id: "1", userId: ISA, body: text }),
          m({ id: "2", contactId: "d", direction: "inbound", dateAdded: at(1), body: `👤 Isa R (1)\n\n${text}` }),
        ],
        "2026-12-22", group, () => false,
      )[0].messages.map((x) => x.from)
    expect(run("Ya quedó conectado el número")).toEqual(["isaias"])
    expect(run("Ok")).toEqual(["isaias", "cliente: Isa R"])
  })
  it("no junta dos mensajes iguales que sí se mandaron dos veces", () => {
    const ids = (list: TeamMessage[]) =>
      workedThreads(list, "2026-12-22", group, () => false)[0].messages.map((x) => x.id)
    expect(ids([m({ id: "1" }), m({ id: "2", dateAdded: at(5) })])).toEqual(["1", "2"])
    expect(ids([m({ id: "1" }), m({ id: "2", contactId: "d", dateAdded: at(900) })])).toEqual(["1", "2"])
    // Dos veces, con su copia cada una.
    expect(
      ids([
        m({ id: "1" }), m({ id: "2", dateAdded: at(5) }),
        m({ id: "3", contactId: "d", dateAdded: at(1) }), m({ id: "4", contactId: "d", dateAdded: at(6) }),
      ]),
    ).toEqual(["1", "2"])
  })
  it("no cuenta una automatización aunque su copia parezca escrita a mano", () => {
    const t = workedThreads(
      [m({ id: "1", source: "workflow" }), m({ id: "2", locationId: "O", userId: ISA, dateAdded: at(2) })],
      "2026-12-22", group, () => false,
    )
    expect(t).toEqual([])
  })
  it("separa a quien habla en un grupo de lo que dijo", () => {
    expect(splitBody("👤 Niki\n\nHola")).toEqual({ speaker: "Niki", text: "Hola" })
    expect(splitBody("{WA#2} Hola\n\n📱 [Received on JC (1)]")).toEqual({ speaker: null, text: "Hola" })
    expect(author(m({ direction: "inbound", body: "👤 Ivan Salazar (1)\n\nHola" }))).toBe("otra persona de Lezgo")
    expect(author(m({ direction: "inbound", body: "👤 Iván Pérez (1)\n\nHola" }))).toBe("cliente: Iván Pérez")
    expect(author(m({ direction: "inbound" }), "Isaías Ríos")).toBe("isaias")
    expect(author(m({ direction: "inbound" }), "Juan Carlos Pérez")).toBe("cliente")
  })
  it("sin usuario no dice quién fue", () => {
    expect(author(m({}))).toBe("equipo, sin saber quién")
    expect(author(m({ userId: "kzHFmolI07wJYXPPTBNj" }))).toBe("isaias")
    expect(author(m({ userId: "z" }))).toBe("otra persona de Lezgo")
    expect(author(m({ userId: IVAN }))).toBe("otra persona de Lezgo")
  })
})
