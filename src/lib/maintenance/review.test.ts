import { expect, it } from "vitest"

import { reviewDay, reviewFindings, validateReview, type ReviewInput } from "./review"
import type { Finding } from "./signals"

const sample = Array.from({ length: 20 }, (_, i) => `c${i}`)
const active = [
  { condition: "E1", audience: "client", paragraph: "El {cifra}." },
  { condition: "C1.citas", audience: "client", paragraph: "Ninguna." },
  { condition: "S1.saldo", audience: "us", paragraph: "" },
] as Finding[]
const run = (over: Partial<ReviewInput>) =>
  validateReview({ summary: "Va bien.", signals: [], paragraphs: [], ...over }, sample, active)
const sig = (id: "X1" | "X2" | "X3", ids: string[]) => ({ signals: [{ id, conversationIds: ids, note: "" }] })
const par = (condition: string, text: string) => ({ paragraphs: [{ condition, text }] })

it("solo acepta conversaciones de la muestra y con el mínimo de cada señal", () => {
  expect(run(sig("X2", ["c1", "c2"])).ok).toBe(true)
  expect(run(sig("X2", ["c1", "ajeno"])).ok).toBe(false)
  expect(run(sig("X2", ["c1", "c1"])).ok).toBe(false)
  expect(run(sig("X1", ["c1", "c2"])).ok).toBe(false)
  expect(run(sig("X3", ["c1", "c2", "c3"])).ok).toBe(false)
})
it("los párrafos no traen dígitos, enlaces ni hallazgos inactivos", () => {
  expect(run(par("E1", "El {cifra} sigue ahí.")).ok).toBe(true)
  for (const bad of ["Entra a promo-x.com/oferta", "Casi la mitad sigue ahí.", "{cifra} y {cifra}", "El 82% sigue ahí.", "Mira www.x.com", "Usa {nombre}", ""]) {
    expect(run(par("E1", bad)).ok, bad).toBe(false)
  }
  expect(run(par("E2", "Hola")).ok).toBe(false)
  expect(run(par("S1.saldo", "Hola")).ok).toBe(false)
  expect(run(par("C1.citas", "Son {cifra}")).ok).toBe(false)
  expect(run({ ...sig("X2", ["c1", "c2"]), ...par("X2", "Se quedan sin respuesta.") }).ok).toBe(true)
})
it("el conteo lo hace el código, con la fecha de la revisión", () => {
  const [f] = reviewFindings([{ id: "X2", conversationIds: ["c1", "c2"], note: "" }], 20, "2026-12-22")
  expect(f).toMatchObject({ severity: "critical", value: 2, base: 20, audience: "client" })
  expect(f.better).toBe("zero")
  expect(f.text).toContain("En 2 de 20 conversaciones revisadas")
})
it("una muestra chica no resuelve nada", () => {
  const review = (n: number) => ({ signals: [], sample: sample.slice(0, n), day: "2026-12-22" })
  expect(reviewDay("X2", review(0)).judged).toBe(false)
  expect(reviewDay("X2", review(9)).judged).toBe(false)
  expect(reviewDay("X2", review(10))).toMatchObject({ judged: true, finding: null })
})
it("una observación cita conversaciones de la muestra y no es un hallazgo", () => {
  const note = (ids: string[], text = "Hay pláticas personales.") => run({ observations: [{ text, conversationIds: ids }] })
  const ok = note(["c1", "c1", "c2"])
  expect(ok).toMatchObject({ ok: true, review: { signals: [{ id: "nota", conversationIds: ["c1", "c2"] }] } })
  if (ok.ok) expect(reviewFindings(ok.review.signals, 20, "2026-12-22")).toEqual([])
  expect(note([]).ok).toBe(false)
  expect(note(["ajeno"]).ok).toBe(false)
  expect(note(["c1"], " ").ok).toBe(false)
})
