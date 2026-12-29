import { describe, expect, it } from "vitest"

import type { GhlMessage } from "@/lib/ghl/client"

import { isBusinessTime, isClosing, isOptOut, senderOf, summarizeMessages } from "./messages"

const tz = "America/Mexico_City"
/** Lunes 21 de diciembre, 10:00 en México. */
const T0 = Date.parse("2026-12-21T16:00:00Z")
const now = T0 + 3 * 86_400_000

let n = 0
const msg = (
  direction: "inbound" | "outbound",
  minute: number,
  extra: Partial<GhlMessage> = {},
): GhlMessage => ({
  id: `m${n++}`,
  direction,
  conversationId: "c1",
  contactId: "k1",
  messageType: "TYPE_WHATSAPP",
  body: "¿Cuánto cuesta?",
  status: "delivered",
  dateAdded: new Date(T0 + minute * 60_000).toISOString(),
  ...extra,
})
const out = (extra: Partial<GhlMessage> = {}, minute = 0) => msg("outbound", minute, extra)
const stats = (messages: GhlMessage[], at = now) => summarizeMessages(messages, tz, at)

describe("senderOf", () => {
  it("separa persona, automático y lo que no se sabe", () => {
    expect(senderOf(msg("inbound", 0))).toBe("lead")
    expect(senderOf(out({ source: "workflow", userId: "u1" }))).toBe("automatic")
    expect(senderOf(out({ source: "ai" }))).toBe("automatic")
    expect(senderOf(out({ source: "api", userId: "u1" }))).toBe("person")
    expect(senderOf(out({ source: "app", userId: "u1" }))).toBe("person")
    expect(senderOf(out({ source: "app" }))).toBe("unknown")
    expect(senderOf(out({ source: "api" }))).toBe("unknown")
  })
})

describe("texto", () => {
  it.each(["gracias", "Ok, muchas gracias!", "👍", "va"])("%s cierra", (t) =>
    expect(isClosing(t)).toBe(true),
  )
  it.each(["ok, ¿cuánto cuesta?", "precio", undefined])("%s no cierra", (t) =>
    expect(isClosing(t)).toBe(false),
  )
  it("reconoce a quien pide que no le escriban", () => {
    expect(isOptOut("Por favor ya no me escriban")).toBe(true)
    expect(isOptOut("Quiero darme de baja")).toBe(true)
    expect(isOptOut("¿Me escriben mañana?")).toBe(false)
  })
})

it("el horario hábil es el de la subcuenta", () => {
  expect(isBusinessTime("2026-12-19T21:00:00Z", tz)).toBe(false) // sábado 15 h
  expect(isBusinessTime("2026-12-19T16:00:00Z", tz)).toBe(true) // sábado 10 h
  expect(isBusinessTime("2026-12-20T18:00:00Z", tz)).toBe(false) // domingo
  expect(isBusinessTime("2026-12-21T16:00:00Z", tz)).toBe(true)
  expect(isBusinessTime("2026-12-21T16:00:00Z", "America/Los_Angeles")).toBe(false) // 8 h
})

describe("summarizeMessages", () => {
  it("un saliente sin entrante antes no es una respuesta", () => {
    expect(stats([out()])).toMatchObject({ medianReplyMin: null, waiting: 0 })
  })

  it("lo que entró hace menos de 24 h todavía no está sin respuesta", () => {
    const s = stats([msg("inbound", 0)], T0 + 2 * 3_600_000)
    expect(s).toMatchObject({ waiting: 0, unanswered24h: 0 })
  })

  it("sin nada en 24 h está sin respuesta, aunque contesten después", () => {
    expect(stats([msg("inbound", 0)])).toMatchObject({ waiting: 1, unanswered24h: 1 })
    expect(stats([msg("inbound", 0), out({}, 25 * 60)])).toMatchObject({
      waiting: 1,
      unanswered24h: 1,
    })
  })

  it("la espera cuenta desde el primero de varios entrantes, en cualquier orden", () => {
    const s = stats([out({}, 30), msg("inbound", 10), msg("inbound", 0)])
    expect(s).toMatchObject({ medianReplyMin: 30, waiting: 1, unanswered24h: 0 })
  })

  it("un cierre no espera respuesta y un envío fallido no contesta", () => {
    expect(stats([msg("inbound", 0, { body: "gracias" })]).waiting).toBe(0)
    expect(stats([msg("inbound", 0), out({ status: "failed" }, 5)]).unanswered24h).toBe(1)
  })

  it("separa la respuesta de fuera de horario", () => {
    const night = 12 * 60 // 22:00
    const s = stats([msg("inbound", night), out({}, night + 600)])
    expect(s).toMatchObject({ inboundOffHours: 1, medianReplyMin: null, medianOffHoursMin: 600 })
  })

  it("la persona se mide desde el lead aunque un bot conteste antes", () => {
    const s = stats([
      msg("inbound", 0),
      out({ source: "ai" }, 1),
      out({ source: "mobile", userId: "u1" }, 90),
    ])
    expect(s.medianReplyMin).toBe(1)
    expect(s.byUser.u1).toEqual({ sent: 1, replies: 1, medianMin: 90 })
    expect(s.outbound).toEqual({ person: 1, automatic: 1, unknown: 0 })
  })

  it("clasifica por qué falló", () => {
    const failed = (error: unknown) => out({ status: "failed", error })
    expect(
      stats([
        failed("In order to maintain a healthy ecosystem engagement, the message failed"),
        failed("Receiver does not have a active WhatsApp account"),
        failed("Contact has no phone number or WhatsApp ID to send to"),
        failed("<p>Message Undeliverable - Unable to deliver message."),
        failed('Error 104: WhatsApp number 52 is not connected.'),
        failed("Error 101: No connected instances found!"),
        failed("Error 106: Could not select a WhatsApp number to send the message!"),
        failed("Location has insufficient funds"),
        failed("You provided application/pdf. Please share a link containing image/png"),
        failed({ message: "token expired" }),
      ]).failed,
    ).toEqual({ meta: 1, invalid: 3, disconnected: 2, recovered: 0, unrouted: 1, funds: 1, setup: 1, other: 1 })
  })

  it("si algo pasó después por WhatsApp, ya no está desconectado", () => {
    const failed = (error: string, minute = 0, extra = {}) =>
      out({ status: "failed", error, messageType: "TYPE_CUSTOM_SMS", ...extra }, minute)
    const down = failed("Error 101: No connected instances found!")
    const ok = (minute: number) => out({ messageType: "TYPE_CUSTOM_SMS" }, minute)
    expect(stats([down, ok(5)]).failed).toMatchObject({ disconnected: 0, recovered: 1 })
    expect(stats([ok(-5), down]).failed).toMatchObject({ disconnected: 1, recovered: 0 })
    // Que salga por otro número no conecta el que falló.
    expect(stats([failed("Error 104: WhatsApp number 52 is not connected."), ok(5)]).failed.disconnected).toBe(1)
  })

  it("un WhatsApp automático a quien escribió por Instagram no es una desconexión", () => {
    const lost = (contactId: string) => out({
      status: "failed", error: "Error 106: Could not select a WhatsApp number to send the message!",
      messageType: "TYPE_CUSTOM_SMS", source: "workflow", contactId, conversationId: contactId,
    }, 1)
    const wrote = (contactId: string, messageType: string) => msg("inbound", 0, { contactId, conversationId: contactId, messageType })
    const s = stats([wrote("ig", "TYPE_INSTAGRAM"), lost("ig"), wrote("wa", "TYPE_WHATSAPP"), lost("wa")])
    expect(s.failed).toMatchObject({ disconnected: 0, unrouted: 2 })
    expect(s.unroutedSocial).toBe(1)
  })

  it("si lo dieron por perdido después de escribir, no quedó sin atender", () => {
    const day = (n: number) => new Date(T0 + n * 86_400_000).toISOString()
    const missed = (closedAt?: string) =>
      summarizeMessages([msg("inbound", 0)], tz, now, undefined, new Map(closedAt ? [["k1", closedAt]] : [])).unanswered24h
    expect(missed()).toBe(1)
    expect(missed(day(1))).toBe(0)
    // Volvió a escribir después de perderse: ese sí espera respuesta.
    expect(missed(day(-1))).toBe(1)
  })

  it("cuenta contactos, canales y a quien pide que no le escriban", () => {
    const s = stats([
      msg("inbound", 0, { body: "ya no me escriban" }),
      msg("inbound", 1, { contactId: "k2", conversationId: "c2" }),
      out({ messageType: "TYPE_INSTAGRAM" }, 2),
      out({}, 3),
    ])
    expect(s).toMatchObject({ writers: 2, optOutContacts: 1, whatsappApi: 1, otherChannels: 1 })
  })
})

it("una llamada entrante no es un mensaje sin contestar", () => {
  const call = msg("inbound", 0, { messageType: "TYPE_IVR_CALL", body: undefined })
  expect(stats([call])).toMatchObject({ inbound: 0, waiting: 0, unanswered24h: 0, writers: 0 })
  expect(stats([msg("inbound", 0), out({ messageType: "TYPE_CALL" }, 30)])).toMatchObject({ waiting: 1, unanswered24h: 0 })
})
