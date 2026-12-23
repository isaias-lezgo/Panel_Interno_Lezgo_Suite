import { describe, expect, it } from "vitest"

import { buildMessage, pickBatch, points, type FollowUp, type LocatedFinding } from "./batch"
import type { SignalId } from "./signals"

const day = "2026-12-22"
const f = (
  signal: SignalId,
  severity: "critical" | "warn" = "warn",
  extra: Partial<LocatedFinding> = {},
): LocatedFinding => ({
  signal, condition: signal, severity, value: 82, format: "percent", better: "down", base: 50,
  text: "", paragraph: `El {cifra} de ${signal}.`, audience: "client",
  locationId: "A", locationName: "Norte", ...extra,
})
const act = (
  daysAgo: number,
  signal: SignalId = "E6",
  extra: Partial<FollowUp["action"]> = {},
  at: string | null = null,
): FollowUp => ({
  action: {
    id: "a", batchId: "b", kind: "sent", locationId: "A", signal, condition: signal, value: 82,
    format: "percent", better: "down", undoneAt: null,
    createdAt: new Date(Date.parse(`${day}T18:00:00Z`) - daysAgo * 86_400_000).toISOString(),
    ...extra,
  },
  outcome: at ? "same" : "waiting",
  at,
})
const sig = (r: ReturnType<typeof pickBatch>) => r.batch.map((x) => x.signal)

describe("pickBatch", () => {
  it("suma nivel y gravedad", () => {
    expect(points(f("X2", "critical"))).toBe(4)
    expect(points(f("E6"))).toBe(1)
  })
  it("propone tres, y en empate gana el nivel más alto", () => {
    expect(sig(pickBatch([f("E6"), f("E1", "critical"), f("R1"), f("B1")], [], day))).toEqual(["R1", "E1", "B1"])
  })
  it("no repite solución: el lugar pasa al siguiente", () => {
    expect(sig(pickBatch([f("R1"), f("R2"), f("X3"), f("E1")], [], day))).toEqual(["R1", "E1"])
  })
  it("lo que nos toca no va al cliente", () => {
    expect(sig(pickBatch([f("S2", "warn", { audience: "us" })], [], day))).toEqual([])
  })
  it("la misma señal en dos subcuentas ocupa un lugar", () => {
    expect(pickBatch([f("E1"), f("E1", "critical", { locationId: "B" })], [], day).batch).toMatchObject([
      { locationId: "B" },
    ])
  })
  it("espera 7 días entre tandas y no repite lo enviado", () => {
    const all = [f("R1"), f("E1"), f("B1")]
    expect(pickBatch(all, [act(6)], day)).toEqual({ batch: [], nextAt: "2026-12-23" })
    expect(sig(pickBatch(all, [act(7, "R1")], day))).toEqual(["E1", "B1"])
  })
  it("no pide lo mismo con otras palabras mientras espera resultado", () => {
    // E1 y E2 se arreglan igual: ordenando el embudo.
    expect(sig(pickBatch([f("E2"), f("B1")], [act(8, "E1")], day))).toEqual(["B1"])
    expect(sig(pickBatch([f("E2", "warn", { locationId: "B" })], [act(8, "E1")], day))).toEqual(["E2"])
    expect(sig(pickBatch([f("E2")], [act(29, "E1", {}, day)], day))).toEqual(["E2"])
    expect(sig(pickBatch([f("E2")], [act(8, "E1", { kind: "dismissed" })], day))).toEqual(["E2"])
  })
  it("con resultado, la señal descansa 30 días", () => {
    expect(sig(pickBatch([f("R1")], [act(58, "R1", {}, "2026-11-23")], day))).toEqual([])
    expect(sig(pickBatch([f("R1")], [act(59, "R1", {}, "2026-11-22")], day))).toEqual(["R1"])
  })
  it("lo descartado vuelve a los 60 días, y deshacer lo regresa ya", () => {
    const d = { kind: "dismissed" as const }
    expect(sig(pickBatch([f("R1")], [act(59, "R1", d)], day))).toEqual([])
    expect(sig(pickBatch([f("R1")], [act(60, "R1", d)], day))).toEqual(["R1"])
    expect(sig(pickBatch([f("R1")], [act(1, "R1", { ...d, undoneAt: day })], day))).toEqual(["R1"])
    expect(sig(pickBatch([f("R1")], [act(1, "R1", { undoneAt: day })], day))).toEqual(["R1"])
  })
})

describe("buildMessage", () => {
  it("numera los puntos y pone la cifra de hoy", () => {
    const text = buildMessage([f("R1"), f("E1")], { "A:E1": "Ya son {cifra} en espera." }, false)
    expect(text).toContain("1. El 82% de R1.")
    expect(text).toContain("2. Ya son 82% en espera.")
    expect(text).toContain("2 cosas")
    expect(text).not.toContain("{cifra}")
    expect(text).not.toContain("Norte")
  })
  it("con 100% dice todos, salvo que Claude haya escrito el suyo", () => {
    const all = f("R1", "warn", { value: 100, whole: "Todos en espera." })
    expect(buildMessage([all], {}, false)).toContain("Todos en espera.")
    expect(buildMessage([{ ...all, value: 82 }], {}, false)).toContain("El 82%")
    expect(buildMessage([all], { "A:R1": "Son {cifra}." }, false)).toContain("Son 100%.")
  })
  it("la segunda tanda no se presenta como la primera", () => {
    expect(buildMessage([f("R1"), f("E1")], {}, false, true)).toContain("Hola, seguimos revisando tu cuenta y vimos otras 2 cosas que te pueden")
    expect(buildMessage([f("R1")], {}, false, true)).toContain("vimos otra cosa que te puede")
  })
  it("con un punto no numera, y con varias subcuentas la nombra", () => {
    const text = buildMessage([f("R1")], {}, true)
    expect(text).toContain("Norte: El 82%")
    expect(text).not.toContain("1. ")
    expect(buildMessage([], {}, false)).toBe("")
  })
})
