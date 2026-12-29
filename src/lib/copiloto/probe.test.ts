import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { OPERACIONES_LOCATION_ID } from "@/lib/ghl/lezgo-suite"
import { PROBE_CONTACT_ID, probeShape } from "@/lib/copiloto/probe"

const event = {
  type: "InboundMessage",
  locationId: OPERACIONES_LOCATION_ID,
  contactId: PROBE_CONTACT_ID,
  messageType: "SMS",
  from: "+5215500000000",
  attachments: ["https://ejemplo.com/foto.jpg"],
  body: "👤 Ana Prueba (+5215500000000)\n\nmi clave es Secreta123",
}

describe("probeShape", () => {
  it("dice quién habló sin guardar texto, nombre, teléfono ni adjunto", () => {
    const shape = probeShape(event)
    expect(shape?.text).toMatchObject({ hasSpeaker: true, hasSpeakerPhone: true, fromDevice: false })
    expect(shape?.fields).toMatchObject({ type: "InboundMessage", from: "string", body: "string", attachments: "array(1)" })
    expect(JSON.stringify(shape)).not.toMatch(/Secreta|Ana|5500000000|foto/)
  })

  it("ignora cualquier otro chat u otra subcuenta", () => {
    expect(probeShape({ ...event, contactId: "otro" })).toBeNull()
    expect(probeShape({ ...event, locationId: "otra" })).toBeNull()
    expect(probeShape(null)).toBeNull()
  })
})
