import { expect, it } from "vitest"

import { pickQueue, type QueueAccount } from "./queue"

const today = "2026-12-22"
const a = (locationId: string, over: Partial<QueueAccount> = {}): QueueAccount => ({
  locationId, reviewedDay: null, newCritical: false, zombie: false, ramp: false, automatic: 0, writers: 30, ...over,
})

it("máximo 8, primero lo grave nuevo y luego lo más viejo", () => {
  expect(pickQueue(Array.from({ length: 12 }, (_, i) => a(`x${i}`)), today)).toHaveLength(8)
  expect(
    pickQueue([
      a("vieja", { reviewedDay: "2026-12-01" }),
      a("nunca"),
      a("grave", { reviewedDay: "2026-12-20", newCritical: true }),
      a("ayer", { reviewedDay: "2026-12-21" }),
      a("siete", { reviewedDay: "2026-12-15" }),
    ], today),
  ).toEqual(["grave", "nunca", "vieja", "siete"])
})
it("ni zombis, ni arranque sin automáticos, ni sin pláticas, ni la ya revisada hoy", () => {
  expect(
    pickQueue([
      a("zombi", { zombie: true, newCritical: true }),
      a("arranque", { ramp: true, automatic: 9 }),
      a("arranque-bot", { ramp: true, automatic: 10 }),
      a("callada", { writers: 4 }),
      a("hoy", { reviewedDay: today, newCritical: true }),
    ], today),
  ).toEqual(["arranque-bot"])
})
