import { describe, expect, it } from "vitest"

import { leadOfKey, outcomeOf, type LeadState } from "./outcome"

const SENT = "2026-12-20 16:00:00.5+00"
const lead = (over: Partial<LeadState> = {}): LeadState => ({
  status: "open",
  lastStageChangeAt: "2026-12-01T10:00:00.000Z",
  lastMessage: { at: "2026-12-18T10:00:00.000Z", direction: "outbound" },
  ...over,
})

describe("outcomeOf", () => {
  it("sin nada nuevo, no está atendido", () => {
    expect(outcomeOf(SENT, lead())).toBeNull()
  })

  it("cuenta un mensaje de salida posterior, no uno del lead", () => {
    const at = "2026-12-20T17:00:00.000Z"
    expect(outcomeOf(SENT, lead({ lastMessage: { at, direction: "outbound" } }))).toBe("mensaje")
    expect(outcomeOf(SENT, lead({ lastMessage: { at, direction: "inbound" } }))).toBeNull()
  })

  it("cuenta el cambio de etapa y el cierre", () => {
    expect(outcomeOf(SENT, lead({ lastStageChangeAt: "2026-12-21T10:00:00.000Z" }))).toBe("etapa")
    expect(outcomeOf(SENT, lead({ status: "lost" }))).toBe("perdida")
    expect(outcomeOf(SENT, lead({ status: "won" }))).toBe("ganada")
  })
})

describe("leadOfKey", () => {
  it("saca la oportunidad de los avisos de leads, y solo de esos", () => {
    expect(leadOfKey("abandoned:opp1:2026-12-18T10:00:00.000Z")).toBe("opp1")
    expect(leadOfKey("new:opp2")).toBe("opp2")
    expect(leadOfKey("visit:cita1:2026-12-18")).toBeNull()
    expect(leadOfKey("summary:2026-12-18")).toBeNull()
    expect(leadOfKey("team:2026-12-18")).toBeNull()
  })
})
