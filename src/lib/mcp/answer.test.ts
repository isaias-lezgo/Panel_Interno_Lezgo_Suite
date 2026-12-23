import { describe, expect, it, vi } from "vitest"

import { answer, byCurrency, match, unitsOrNull } from "./answer"

describe("importes hacia afuera", () => {
  it("pasa centavos a unidades y no mezcla monedas", () => {
    expect(byCurrency({ mxn: 539700, usd: 9900 })).toEqual({ MXN: 5397, USD: 99 })
    expect(unitsOrNull(null)).toBeNull()
    expect(unitsOrNull(0)).toBe(0)
  })
})

describe("match", () => {
  const rows = [
    { id: "a", name: "Durán" },
    { id: "b", name: "Durango Motors" },
  ]
  const find = (ref: string) => match(rows, ref, (r) => [r.id], (r) => [r.name])

  it("prefiere el id exacto y si no busca sin acentos", () => {
    expect(find("a")).toEqual([rows[0]])
    expect(find("duran")).toHaveLength(2)
  })
  it("una búsqueda vacía no devuelve todo", () => {
    expect(find("  ")).toEqual([])
  })
})

describe("answer", () => {
  it("marca como error lo que llega con ok: false", async () => {
    expect((await answer(async () => ({ ok: false, error: "x" }))).isError).toBe(true)
    expect((await answer(async () => [])).isError).toBe(false)
  })
  it("no deja salir el detalle de una excepción", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await answer(async () => {
      throw new Error("postgres://secreto")
    })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).not.toContain("secreto")
    log.mockRestore()
  })
})
