import { describe, expect, it } from "vitest"

import type { GhlMessage, GhlOpportunity, GhlPipeline } from "@/lib/ghl/client"

import { buildMessage, type LocatedFinding } from "./batch"
import { collectContacts, summarizeAppointments, summarizeFunnel } from "./crm"
import { cleanName, createCollector, exampleSentence, examplesOf, nameExamples, withExamples } from "./examples"
import { summarizeMessages } from "./messages"
import type { MaintenanceStats } from "./reading"

const now = Date.parse("2026-12-24T16:00:00Z")
const ago = (h: number) => new Date(now - h * 3_600_000).toISOString()
let n = 0
const msg = (contactId: string, hours: number, extra: Partial<GhlMessage> = {}): GhlMessage => ({
  id: `m${n++}`, direction: "inbound", conversationId: `c-${contactId}`, contactId,
  messageType: "TYPE_WHATSAPP", body: "¿Cuánto cuesta?", status: "delivered",
  dateAdded: ago(hours), ...extra,
})
const ids = (c: ReturnType<typeof createCollector>, key: string) =>
  (c.candidates()[key] ?? []).map((x) => x.contactId)

describe("quién sale de ejemplo es a quien contó la regla", () => {
  it("mensajes: sin respuesta, fallidos y bajas", () => {
    const c = createCollector()
    const stats = summarizeMessages(
      [
        msg("viejo", 90), msg("nuevo", 30), msg("reciente", 2),
        msg("atendido", 60), msg("atendido", 59, { direction: "outbound" }),
        msg("caido", 50, { direction: "outbound", status: "failed", error: "Error: is not connected" }),
        msg("caido", 49, { direction: "outbound", status: "failed", error: "Error: is not connected" }),
        msg("baja", 1, { body: "ya no me escriban" }),
      ],
      "America/Mexico_City", now, c.collect,
    )
    expect(stats.unanswered24h).toBe(2)
    expect(ids(c, "R1.sin_respuesta")).toEqual(["nuevo", "viejo"])
    expect(stats.failed.disconnected).toBe(2)
    expect(ids(c, "S1.disconnected")).toEqual(["caido"])
    expect(ids(c, "B2.piden")).toEqual(["baja"])
  })

  it("embudo, contactos y citas", () => {
    const c = createCollector()
    const pipeline: GhlPipeline = {
      id: "p", name: "p",
      stages: [{ id: "1", name: "Nuevo", position: 0 }, { id: "2", name: "Cita", position: 1 }],
    }
    const opp = (contactId: string, days: number, assignedTo?: string): GhlOpportunity => ({
      id: contactId, name: "x", pipelineId: "p", pipelineStageId: "1", status: "open",
      contactId, assignedTo, lastStageChangeAt: ago(days * 24),
    })
    const funnel = summarizeFunnel([opp("a", 1), opp("b", 10, "u"), opp("d", 30, "u")], [pipeline], now, c.collect)
    expect(ids(c, "E1")).toEqual(["b", "d"])
    expect(ids(c, "E2")).toEqual(["d"])
    expect(ids(c, "T1.sin_asesor")).toEqual(["a"])
    expect(funnel.unusedStages).toEqual(["Cita"])

    const contact = (id: string, day: string, opportunities: { id: string }[] = []) => ({
      id, dateAdded: `${day}T18:00:00Z`, opportunities, attributionSource: { sessionSource: "Paid Social" },
    })
    collectContacts(
      [contact("suelto", "2026-12-20"), contact("importado", "2026-12-19"), contact("con", "2026-12-21", [{ id: "o" }])],
      new Set(["2026-12-19"]), c.collect,
    )
    expect(ids(c, "E4")).toEqual(["suelto"])
    expect(ids(c, "L1")).toEqual([])

    const event = (contactId: string, appointmentStatus: string, hours = 48) =>
      ({ id: contactId, calendarId: "k", contactId, appointmentStatus, startTime: ago(hours) })
    summarizeAppointments([event("falto", "noshow"), event("nadie", "confirmed"), event("futura", "new", -48)], now, c.collect)
    expect(ids(c, "C2")).toEqual(["falto"])
    expect(ids(c, "C3")).toEqual(["nadie"])
  })
})

it("van hasta tres, primero con nombre y sin los que ya se borraron", () => {
  const list = ["a", "b", "c", "d", "e"].map((contactId, i) => ({ contactId, order: 9 - i }))
  const names = new Map([["a", null], ["c", "Carla"], ["d", "Darío"], ["e", "Eva"]])
  expect(nameExamples({ E1: list, E2: [list[1]] }, names)).toEqual({
    E1: [{ name: "Carla", contactId: "c" }, { name: "Darío", contactId: "d" }, { name: "Eva", contactId: "e" }],
  })
})

it("un enlace o un teléfono en el nombre no sale en un mensaje", () => {
  expect(cleanName("  maría   lópez ")).toBe("María López")
  expect(cleanName("JOSÉ ÁNGEL")).toBe("José Ángel")
  expect(cleanName("juan de la Cruz")).toBe("Juan de la Cruz")
  expect(cleanName("Conex !!!")).toBe("Conex")
  expect(cleanName("𝗔𝗻𝗮 𝗥𝘂𝗶𝘇")).toBe("Ana Ruiz")
  // Una letra de dos unidades justo en el corte no se parte.
  expect(encodeURIComponent(cleanName(`${"a".repeat(38)}${"𠀀".repeat(5)}`)!)).toContain("%E2%80%A6")
  expect(cleanName("Ana 🌸 *Ruiz*")).toBe("Ana Ruiz")
  for (const bad of ["", " ", "🌸", "+52 442 123 4567", "gana en promo-x.com", "a@b.mx", "Guest Visitor 12", null]) {
    expect(cleanName(bad), String(bad)).toBeNull()
  }
  const best = nameExamples(
    { E1: ["a", "b", "c", "d"].map((contactId) => ({ contactId, order: 1 })) },
    new Map([["a", "Db"], ["b", "Morgan"], ["c", "Ana Ruiz"], ["d", "Luis Mora"]]),
  )
  expect(best.E1.map((e) => e.name)).toEqual(["Ana Ruiz", "Luis Mora", "Morgan"])
  expect(cleanName("x".repeat(80))!.length).toBe(40)
})

it("asesores, etapas y motivo principal salen de la lectura", () => {
  const user = (medianMin: number, replies = 20) => ({ sent: replies, replies, medianMin })
  const r = {
    userIds: ["u1", "u2", "u3"], userNames: { u1: "Ana", u2: "Beto", u3: "Caro" },
    funnel: { ownerIds: ["u2"], unusedStages: ["Visita"] },
    messages: {
      byUser: { u1: user(300), u2: user(10), u9: user(900, 2) },
      failed: { meta: 1, invalid: 5, disconnected: 0, recovered: 0, unrouted: 0, funds: 0, setup: 0, other: 0 },
    },
    examples: { "S1.invalid": [{ name: "Eva", contactId: "e" }] },
  } as unknown as MaintenanceStats
  const names = (condition: string) => examplesOf(condition, r, 10).map((e) => e.name)
  expect(names("T1.concentrado")).toEqual(["Beto"])
  expect(names("T2")).toEqual(["Caro"])
  expect(names("T3")).toEqual(["Ana"])
  expect(names("E7.sin_uso")).toEqual(['"Visita"'])
  expect(names("S1.sin_entregar")).toEqual(["Eva"])
  expect(names("C1.citas")).toEqual([])
  expect(examplesOf("E1", { ...r, examples: undefined }, 10)).toEqual([])
})

it("el mensaje dice a quién le pasó, y nada si no hay nombres", () => {
  const f = {
    signal: "E1", condition: "E1", severity: "warn", value: 82, format: "percent", better: "down", base: 50,
    text: "", paragraph: "El {cifra} sigue ahí.", audience: "client", locationId: "A", locationName: "Norte",
  } as LocatedFinding
  const ex = (...names: (string | null)[]) => names.map((name, i) => ({ name, contactId: `${i}` }))
  expect(buildMessage([{ ...f, examples: ex("Ana", "Luis", "Eva", "Otro") }], {}, false)).toContain(
    "El 82% sigue ahí. Por ejemplo: Ana, Luis y Eva.",
  )
  expect(buildMessage([{ ...f, examples: ex(null) }], {}, false)).not.toContain("ejemplo")
  expect(withExamples('El 9% sigue en "1. Nuevo". Si lo mueven, mejora.', "E1", ex("Ana"))).toBe(
    'El 9% sigue en "1. Nuevo". Por ejemplo: Ana. Si lo mueven, mejora.',
  )
  expect(exampleSentence("T3", ex("Ana"))).toBe("Es Ana.")
})
