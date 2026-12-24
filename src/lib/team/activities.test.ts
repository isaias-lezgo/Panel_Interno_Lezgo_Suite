import { describe, expect, it } from "vitest"

import {
  decide,
  doubts,
  guessKind,
  honestStatus,
  pastVersions,
  patchFrom,
  similarity,
  type Incoming,
  type TeamActivity,
} from "./activities"

const base = {
  day: "2026-12-22",
  person: "juan-carlos" as const,
  clientId: "c1",
  ghlLocationId: "l1",
  clientName: "Condesa",
  internal: false,
  body: "Reconectó el WhatsApp de recepción que dejó de mandar",
  kind: "soporte" as const,
  status: "hecho" as const,
  topic: null,
  unverified: false,
  startsAt: null,
}
const input = (ref: string, over: Partial<Incoming> = {}): Incoming => ({
  ...base,
  sources: [{ ref, source: "conversacion", url: null, title: null }],
  ...over,
})
const stored = (ref: string, over: Partial<TeamActivity> = {}): TeamActivity => ({
  ...input(ref),
  id: "a1",
  edited: [],
  discardedAt: null,
  ...over,
})

describe("decide", () => {
  it("la misma evidencia actualiza, no duplica", () => {
    expect(decide(input("msg:1", { body: "Otra redacción" }), [stored("msg:1")])).toEqual({ type: "update", id: "a1" })
  })
  it("el mismo trabajo desde otra fuente se junta", () => {
    const same = input("pendiente:9", { body: "Reconectar el WhatsApp de recepción que dejó de mandar", person: null })
    expect(decide(same, [stored("msg:1")])).toEqual({ type: "merge", id: "a1" })
  })
  it("no junta otro cliente, otra persona, otro día ni otro trabajo", () => {
    const old = [stored("msg:1")]
    for (const over of [
      { clientId: "c2" },
      { person: "ivan" as const },
      { day: "2026-12-21" },
      { body: "Cargó la lista de propiedades nuevas al bot" },
      { clientId: null, ghlLocationId: null, clientName: null },
    ]) {
      expect(decide(input("msg:2", over), old)).toEqual({ type: "create" })
    }
  })
  it("una cita y su videollamada son la misma sesión", () => {
    const cita = stored("cita:1", { startsAt: "2026-12-22T16:00:00.000Z", body: "Soporte" })
    const meet = input("meet:1", { startsAt: "2026-12-22T16:05:00.000Z", body: "Capacitó a los asesores", person: null })
    expect(decide(meet, [cita]).type).toBe("merge")
    expect(decide({ ...meet, startsAt: "2026-12-22T18:00:00.000Z" }, [cita]).type).toBe("create")
  })
  it("lo descartado no regresa, ni con otra evidencia", () => {
    const gone = [stored("msg:1", { discardedAt: "2026-12-22T20:00:00Z" })]
    expect(decide(input("msg:1"), gone).type).toBe("ignore")
    expect(decide(input("msg:2"), gone).type).toBe("ignore")
    expect(decide(input("msg:3", { body: "x", mergeInto: "a1" }), gone).type).toBe("ignore")
  })
})

it("lo corregido y descartado tampoco regresa con la redacción de antes", () => {
  const now = stored("msg:1", { person: "ivan", body: "Arregló los envíos", day: "2026-12-21", discardedAt: "x" })
  const past = pastVersions([now], [
    { activityId: "a1", before: { day: "2026-12-22" } },
    { activityId: "a1", before: { person: "juan-carlos", body: base.body } },
    { activityId: "otra", before: { body: "x" } },
  ])
  expect(past).toHaveLength(2)
  expect(decide(input("msg:2"), [now]).type).toBe("create")
  expect(decide(input("msg:2"), [now, ...past])).toEqual({ type: "ignore", id: "a1" })
})

describe("patchFrom", () => {
  it("no toca lo que corrigió una persona", () => {
    const current = stored("msg:1", { edited: ["person", "body"] })
    const patch = patchFrom(current, input("msg:1", { person: "ivan", body: "Nuevo", kind: "bot" }), "update")
    expect(patch).toEqual({ kind: "bot" })
  })
  it("al unir solo llena lo que faltaba", () => {
    const current = stored("msg:1", { person: null, topic: null })
    expect(patchFrom(current, input("x", { body: "Otra", topic: "reconectar WhatsApp" }), "merge")).toEqual({
      person: "juan-carlos",
      topic: "reconectar WhatsApp",
    })
  })
  it("un pendiente cumplido pasa a hecho en su día y nunca al revés", () => {
    const open = stored("msg:1", { status: "pendiente", day: "2026-12-20" })
    expect(patchFrom(open, input("msg:1"), "update")).toMatchObject({ status: "hecho", day: "2026-12-22" })
    expect(
      patchFrom(stored("msg:1"), input("msg:1", { status: "pendiente", day: "2026-12-20", body: "Prometió" }), "update"),
    ).toEqual({})
  })
  it("una fuente nunca borra a la persona", () => {
    expect(patchFrom(stored("msg:1"), input("msg:1", { person: null }), "update")).toEqual({})
  })
  it("la videollamada confirma que la cita se dio, y releer la cita no lo deshace", () => {
    const cita = stored("cita:1", { unverified: true })
    expect(patchFrom(cita, input("meet:1"), "merge")).toEqual({ unverified: false })
    expect(patchFrom({ ...cita, unverified: false }, input("cita:1", { unverified: true }), "update")).toEqual({})
  })
})

it("dice qué falta confirmar", () => {
  const nobody = { ...base, clientId: null, ghlLocationId: null, clientName: null }
  expect(doubts({ ...nobody, person: null, unverified: true })).toEqual(["quién", "qué cliente", "si se dio"])
  expect(doubts({ ...nobody, internal: true })).toEqual([])
})

it("dos frases cortas solo se parecen si son iguales", () => {
  expect(similarity("Junta semanal", "Junta mensual")).toBe(0)
  expect(similarity("Junta semanal", "junta semanal")).toBe(1)
})

it("lo futuro nunca es hecho", () => {
  expect(honestStatus("hecho", "2026-12-24", "2026-12-23")).toBe("pendiente")
  expect(honestStatus("hecho", "2026-12-23", "2026-12-23")).toBe("hecho")
})

it("propone el tipo por sus palabras", () => {
  expect(guessKind("Capacitación a asesores")).toBe("capacitacion")
  expect(guessKind("Terminar la revisión del bot")).toBe("bot")
  expect(guessKind("Publicó la automatización de citas")).toBe("automatizacion")
  expect(guessKind("Conectar número de WhatsApp")).toBe("configuracion")
  expect(guessKind("Cargó la base de contactos")).toBe("configuracion")
  expect(guessKind("Aclaró un cargo de la tarjeta")).toBe("otro")
  expect(guessKind("Comió")).toBe("otro")
})
