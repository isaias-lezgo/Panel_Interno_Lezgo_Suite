import { expect, it } from "vitest"

import { shiftDay } from "@/lib/clients/usage"

import { outcomeOf, type Action, type SignalDay } from "./followup"
import type { Finding } from "./signals"

const sentDay = "2026-11-01"
const action: Action = {
  id: "a", batchId: "b", kind: "sent", locationId: "A", signal: "E1", condition: "E1", value: 82,
  format: "percent", better: "down", createdAt: `${sentDay}T18:00:00Z`, undoneAt: null,
}
const fires = (after: number, value: number): SignalDay => ({
  day: shiftDay(sentDay, after), judged: true, finding: { condition: "E1", value } as Finding,
})
const clear = (after: number, judged = true): SignalDay => ({
  day: shiftDay(sentDay, after), judged, finding: null,
})
const at = (after: number) => shiftDay(sentDay, after)
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const result = (history: SignalDay[], after: number, a = action) => outcomeOf(a, history, at(after)).outcome

it("a los 28 días compara contra la cifra de ese día", () => {
  expect(result([fires(28, 60)], 28)).toBe("improved")
  expect(result([fires(28, 75)], 28)).toBe("same")
  expect(result([fires(28, 99)], 28)).toBe("worse")
  expect(result([fires(28, 60)], 27)).toBe("waiting")
})
it("7 días seguidos sin dispararse es resuelto antes de tiempo", () => {
  expect(outcomeOf(action, range(1, 7).map((d) => clear(d)), at(8))).toEqual({ outcome: "resolved", at: at(7) })
  expect(result(range(1, 6).map((d) => clear(d)), 8)).toBe("waiting")
  expect(result([...range(1, 3).map((d) => clear(d)), fires(4, 80), ...range(5, 8).map((d) => clear(d))], 9)).toBe("waiting")
})
it("no poder juzgarla no es haberla resuelto", () => {
  expect(result(range(1, 8).map((d) => clear(d, false)), 9)).toBe("waiting")
  expect(result(range(1, 28).map((d) => clear(d, false)), 28)).toBe("no_data")
  expect(result([fires(5, 60)], 40)).toBe("no_data")
})
it("las de cero solo se resuelven o siguen igual", () => {
  expect(result([fires(28, 0)], 28, { ...action, value: 0, better: "zero" })).toBe("same")
  expect(result([clear(28)], 28, { ...action, value: 0, better: "zero" })).toBe("resolved")
})
it("el resultado no cambia con lo que pase después", () => {
  expect(result([fires(28, 60), fires(40, 99)], 45)).toBe("improved")
})
