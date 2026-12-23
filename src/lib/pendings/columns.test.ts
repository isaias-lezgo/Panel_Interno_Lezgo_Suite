import { describe, expect, it } from "vitest"

import type { Pending } from "@/lib/types"

import { accountLoad, boardColumns, daysAgo } from "./columns"

const pending = (p: Partial<Pending> & { id: string }): Pending => ({
  body: p.id,
  owner: "isaias",
  ghlLocationId: null,
  ghlLocationName: null,
  done: false,
  bucket: "semana",
  prompt: null,
  doneAt: null,
  createdAt: "2026-12-20T18:00:00.000Z",
  ...p,
})

const ids = (rows: Pending[]) => rows.map((p) => p.id)

describe("boardColumns", () => {
  it("Todo tiene la forma del tablero de Claude, aunque esté vacío", () => {
    expect(boardColumns([], null).map((c) => c.id)).toEqual([
      "hoy",
      "semana",
      "espera",
      "juan-carlos",
      "ivan",
    ])
  })

  it("en Todo, cuándo toca es lo de Isaías; lo demás va con su persona", () => {
    const [hoy, semana, espera, jc] = boardColumns(
      [
        pending({ id: "a", bucket: "hoy" }),
        pending({ id: "b", bucket: "espera" }),
        pending({ id: "c", owner: "juan-carlos" }),
        pending({ id: "d", owner: "juan-carlos", bucket: "hoy", createdAt: "2026-12-01T18:00:00.000Z" }),
      ],
      null,
    )
    expect(ids(hoy.open)).toEqual(["a"])
    expect(semana.open).toEqual([])
    expect(ids(espera.open)).toEqual(["b"])
    // Lo de hoy va primero aunque sea más viejo.
    expect(ids(jc.open)).toEqual(["d", "c"])
  })

  it("una persona ve solo lo suyo, en tres columnas", () => {
    const columns = boardColumns(
      [pending({ id: "a", bucket: "hoy" }), pending({ id: "b", owner: "ivan", bucket: "hoy" })],
      "ivan",
    )
    expect(columns.map((c) => ids(c.open))).toEqual([["b"], [], []])
  })

  it("lo más nuevo y lo último hecho van arriba, cada uno en su columna", () => {
    const [, semana] = boardColumns(
      [
        pending({ id: "viejo", createdAt: "2026-12-01T18:00:00.000Z" }),
        pending({ id: "nuevo", createdAt: "2026-12-21T18:00:00.000Z" }),
        pending({ id: "antes", done: true, doneAt: "2026-12-10T18:00:00.000Z" }),
        pending({ id: "después", done: true, doneAt: "2026-12-11T18:00:00.000Z" }),
      ],
      "isaias",
    )
    expect(ids(semana.open)).toEqual(["nuevo", "viejo"])
    expect(ids(semana.done)).toEqual(["después", "antes"])
  })
})

describe("accountLoad", () => {
  const names = new Map([["b", "Brocksa"]])
  const rows = [
    pending({ id: "1", ghlLocationId: "a", ghlLocationName: "Acme" }),
    pending({ id: "2", ghlLocationId: "b", ghlLocationName: "Nombre viejo" }),
    pending({ id: "3", ghlLocationId: "b", bucket: "espera" }),
    pending({ id: "4", ghlLocationId: "a", done: true }),
    pending({ id: "5", ghlLocationId: "c", ghlLocationName: "Casa" }),
    pending({ id: "6" }),
  ]

  it("cuenta solo lo abierto, de mayor a menor y con el nombre en vivo", () => {
    expect(accountLoad(rows, names).top).toEqual([
      { id: "b", name: "Brocksa", open: 2 },
      { id: "a", name: "Acme", open: 1 },
      { id: "c", name: "Casa", open: 1 },
    ])
  })

  it("dice qué se quedó fuera y qué no es de ninguna cuenta", () => {
    const load = accountLoad(rows, names, 1)
    expect(load.top).toHaveLength(1)
    expect(load.rest).toEqual({ accounts: 2, open: 2 })
    expect(load.loose).toBe(1)
  })
})

describe("daysAgo", () => {
  it("cuenta días de México, no de UTC", () => {
    // Las 8 pm del 21 en México ya son el 22 en UTC.
    expect(daysAgo("2026-12-22T02:00:00.000Z", "2026-12-22")).toBe("ayer")
    expect(daysAgo("2026-12-22T15:00:00.000Z", "2026-12-22")).toBe("hoy")
    expect(daysAgo("2026-12-19T15:00:00.000Z", "2026-12-22")).toBe("hace 3 días")
  })
  it("con la página abierta desde ayer, lo recién escrito es de hoy", () => {
    expect(daysAgo("2026-12-23T15:00:00.000Z", "2026-12-22")).toBe("hoy")
  })
})
