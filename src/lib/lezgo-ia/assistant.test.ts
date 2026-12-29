import { describe, expect, it } from "vitest"

import {
  leadThread,
  leadVisits,
  cleanBody,
  leadScope,
  matchAdvisor,
  parseInbound,
  pendingQuestion,
  transcript,
  type ChatMessage,
} from "./assistant"

let n = 0
const msg = (direction: ChatMessage["direction"], body: string, patch: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${++n}`,
  direction,
  messageType: "TYPE_CUSTOM_PROVIDER_SMS",
  body,
  dateAdded: "2026-11-10T05:20:00.000Z",
  ...patch,
})

describe("cleanBody", () => {
  it("quita la etiqueta de instancia de GoGHL", () => {
    expect(cleanBody("{WA#2} Hola Ana")).toBe("Hola Ana")
    expect(cleanBody(undefined)).toBe("")
  })
})

describe("parseInbound", () => {
  const wrapped =
    "↩️ Replied to: [Prueba → Angel Chavez · admin]\n\nHola Angel.\n• Silvia: 12 días sin contestar \n\n↪️ Message: Cual es prioridad?\n\n📱 [Received on Isaías Ríos (+5214429315445)]"

  it("separa lo escrito de lo citado y quita el pie de GoGHL", () => {
    expect(parseInbound(wrapped)).toEqual({
      text: "Cual es prioridad?",
      quoted: "[Prueba → Angel Chavez · admin]\n\nHola Angel.\n• Silvia: 12 días sin contestar",
    })
  })

  it("un mensaje normal queda igual, sin el pie", () => {
    expect(parseInbound("hola\n\n📱 [Received on Isaías Ríos (+5214429315445)]")).toEqual({
      text: "hola",
      quoted: null,
    })
  })

  it("la pregunta guarda lo escrito y el modelo ve también lo citado", () => {
    const q = pendingQuestion([{ id: "m", direction: "inbound", body: wrapped, dateAdded: "2026-11-10T05:54:35.024Z" }])
    expect(q?.text).toBe("Cual es prioridad?")
    expect(q?.prompt).toContain("«[Prueba → Angel Chavez · admin]")
    expect(q?.prompt.endsWith("Cual es prioridad?")).toBe(true)
  })
})

describe("pendingQuestion", () => {
  it("junta los mensajes seguidos del asesor, en el orden en que los escribió", () => {
    // GHL los entrega del más reciente al más viejo.
    const q = pendingQuestion([
      msg("inbound", "y el de Silvia?", { id: "nuevo" }),
      msg("inbound", "cuál es el más urgente"),
      msg("outbound", "{WA#2} Hola Ana. Te dejo lo pendiente:"),
    ])
    expect(q).toMatchObject({ id: "nuevo", count: 2, text: "cuál es el más urgente\ny el de Silvia?" })
  })

  it("no hay pregunta si lo último es nuestro", () => {
    expect(pendingQuestion([msg("outbound", "{WA#2} Listo"), msg("inbound", "hola")])).toBeNull()
  })

  it("ignora actividad, llamadas y mensajes sin texto", () => {
    const q = pendingQuestion([
      msg("outbound", "Oportunidad creada", { messageType: "TYPE_ACTIVITY_OPPORTUNITY" }),
      msg("inbound", "", { messageType: "TYPE_CALL" }),
      msg("inbound", "sigues ahí?"),
      msg("outbound", "{WA#2} Hola"),
    ])
    expect(q?.text).toBe("sigues ahí?")
  })
})

describe("transcript", () => {
  it("deja fuera la pregunta pendiente y va del más viejo al más reciente", () => {
    const text = transcript(
      [
        msg("inbound", "cuál es el más urgente"),
        msg("outbound", "{WA#2} Te dejo lo pendiente"),
        msg("inbound", "gracias"),
      ],
      1,
    )
    expect(text).toBe("ASESOR: gracias\n\nTÚ: Te dejo lo pendiente")
  })
})

describe("leadScope", () => {
  it("gerente y admin ven todo; un usuario, según el ajuste", () => {
    expect(leadScope({ recipient: "manager", role: null, crmScope: "own" })).toEqual({ assignedTo: null })
    expect(leadScope({ recipient: "u1", role: "admin", crmScope: "own" })).toEqual({ assignedTo: null })
    expect(leadScope({ recipient: "u1", role: "user", crmScope: "own" })).toEqual({ assignedTo: "u1" })
    expect(leadScope({ recipient: "u1", role: "user", crmScope: "team" })).toEqual({ assignedTo: null })
    // Alguien que ya no está en GHL no hereda más alcance que el suyo.
    expect(leadScope({ recipient: "u1", role: null, crmScope: undefined })).toEqual({ assignedTo: "u1" })
  })
})

describe("matchAdvisor", () => {
  const team = new Map([
    ["1", "Ana López"],
    ["2", "Ana María Peña"],
    ["3", "José Núñez"],
  ])
  it("encuentra sin acentos y no adivina entre dos parecidos", () => {
    expect(matchAdvisor("jose nunez", team).map((a) => a.id)).toEqual(["3"])
    expect(matchAdvisor("ana", team).map((a) => a.id)).toEqual(["1", "2"])
    expect(matchAdvisor("Ana Lo", team).map((a) => a.id)).toEqual(["1"])
    expect(matchAdvisor("Pedro", team)).toEqual([])
  })
})

describe("lo que el asistente ve de un lead", () => {
  const timezone = "America/Mexico_City"

  it("separa lo que dijo el lead, en hora local y sin el pie del celular", () => {
    const thread = leadThread(
      [
        { id: "3", direction: "outbound", messageType: "TYPE_ACTIVITY_APPOINTMENT", body: "Cita", dateAdded: "2026-12-29T14:24:45Z" },
        { id: "2", direction: "outbound", body: "¿Lo contacto a su regreso?\n\n🔁 Sent from another device (+521) 🔁", dateAdded: "2026-12-27T02:00:00Z" },
        { id: "1", direction: "inbound", body: "estoy fuera de mexico\n\n📱 [Received on Begoña (+521)]", dateAdded: "2026-12-27T01:00:00Z" },
      ],
      timezone,
    )
    expect(thread.mensajes.map((m) => m.texto)).toEqual([
      "¿Lo contacto a su regreso?",
      "estoy fuera de mexico",
    ])
    expect(thread.loQueDijoElLead).toHaveLength(1)
    // En UTC ya es domingo 27; para el equipo fue sábado 26.
    expect(thread.loQueDijoElLead[0].cuando).toContain("26")
  })

  it("dice qué citas ya pasaron y en qué quedaron", () => {
    const visits = leadVisits(
      [
        { startTime: "2026-12-17 15:30:00", appointmentStatus: "showed", assignedUserId: "b" },
        { startTime: "2027-01-08 11:30:00", appointmentStatus: "confirmed" },
        { startTime: "2027-01-09 11:30:00", deleted: true },
      ],
      { now: new Date("2026-12-29T18:00:00Z"), timezone, advisorName: new Map([["b", "Begoña"]]) },
    )
    expect(visits).toMatchObject([
      { yaPaso: false, estado: "confirmada" },
      { yaPaso: true, estado: "sí asistió", asesor: "Begoña" },
    ])
    expect(visits[1].cuando).toContain("15:30")
  })
})
