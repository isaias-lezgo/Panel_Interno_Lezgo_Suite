import { describe, expect, it } from "vitest"

import { parseUserEvent } from "./user-event"

describe("parseUserEvent", () => {
  it("saca la persona y su subcuenta de un alta", () => {
    expect(parseUserEvent({ type: "UserCreate", id: "u1", locationId: "l1", role: "user" })).toEqual({
      userId: "u1",
      locationIds: ["l1"],
    })
  })

  it("junta las subcuentas de un usuario de agencia sin repetir", () => {
    const body = { type: "UserUpdate", id: "u1", locationId: "l1", locations: ["l1", "l2", 3] }
    expect(parseUserEvent(body)?.locationIds).toEqual(["l1", "l2"])
  })

  it("ignora otros avisos y los que no traen un id válido", () => {
    expect(parseUserEvent({ type: "InboundMessage", id: "u1" })).toBeNull()
    expect(parseUserEvent({ type: "UserCreate" })).toBeNull()
    expect(parseUserEvent({ type: "UserCreate", id: "../x" })).toBeNull()
    expect(parseUserEvent(null)).toBeNull()
  })
})
