import { expect, it } from "vitest"

import { sentRows } from "./actions"
import type { LocatedFinding } from "./batch"

const f = (condition: string, value = 82) =>
  ({ condition, signal: condition, value, locationId: "A", format: "percent", better: "down" }) as LocatedFinding
const batch = [f("E1"), f("R1"), f("B1")]
const pick = (...c: string[]) => c.map((condition) => ({ locationId: "A", condition }))
const id = "lote-12345"

it("guarda la cifra del servidor, una fila por punto", () => {
  const r = sentRows(batch, pick("E1", "R1"), id, " Hola ")
  expect(r.ok && r.rows).toMatchObject([
    { id: `${id}:A:E1`, value: 82, message: "Hola", kind: "sent" },
    { condition: "R1" },
  ])
})
it("rechaza lo que ya no está, más de 3, nada marcado y textos malos", () => {
  expect(sentRows(batch, pick("E2"), id, "Hola").ok).toBe(false)
  expect(sentRows([...batch, f("C1")], pick("E1", "R1", "B1", "C1"), id, "Hola").ok).toBe(false)
  expect(sentRows(batch, [], id, "Hola").ok).toBe(false)
  expect(sentRows(batch, pick("E1"), id, "  ").ok).toBe(false)
  expect(sentRows(batch, pick("E1"), id, "a".repeat(2001)).ok).toBe(false)
  expect(sentRows(batch, pick("E1"), "x", "Hola").ok).toBe(false)
})
