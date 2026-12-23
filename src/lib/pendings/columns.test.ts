import { describe, expect, it } from "vitest"

import type { Pending } from "@/lib/types"

import { accountLoad, boardColumns, daysAgo } from "./columns"

const pending = (p: Partial<Pending> & { id: string }): Pending => ({
  body: p.id,
  owner: "isaias",
  ghlLocationId: null,
  ghlLocationName: null,
  done: false,
  notUrgent: false,
  doneAt: null,
  createdAt: "2026-12-20T18:00:00.000Z",
  ...p,
})

const ids = (rows: Pending[]) => rows.map((p) => p.id)

describe("boardColumns", () => {
  it("una columna por persona, aunque esté vacía, y No urgente al final", () => {
    expect(boardColumns([]).map((c) => c.id)).toEqual([
      "juan-carlos",
      "isaias",
      "ivan",
      "no-urgente",
    ])
  })

  it("lo no urgente de todos sale de la columna de cada quien", () => {
    const [jc, isaias, , waiting] = boardColumns([
      pending({ id: "a" }),
      pending({ id: "b", notUrgent: true }),
      pending({ id: "c", owner: "juan-carlos", notUrgent: true }),
    ])
    expect(ids(isaias.open)).toEqual(["a"])
    expect(jc.open).toEqual([])
    expect(ids(waiting.open).sort()).toEqual(["b", "c"])
  })

  it("lo hecho vuelve a su persona aunque fuera no urgente", () => {
    const columns = boardColumns([
      pending({ id: "a", owner: "ivan", done: true, notUrgent: true }),
    ])
    expect(ids(columns[2].done)).toEqual(["a"])
    expect(columns[3]).toMatchObject({ open: [], done: [] })
  })

  it("lo más nuevo y lo último hecho van arriba", () => {
    const [, isaias] = boardColumns([
      pending({ id: "viejo", createdAt: "2026-12-01T18:00:00.000Z" }),
      pending({ id: "nuevo", createdAt: "2026-12-21T18:00:00.000Z" }),
      pending({ id: "antes", done: true, doneAt: "2026-12-10T18:00:00.000Z" }),
      pending({ id: "después", done: true, doneAt: "2026-12-11T18:00:00.000Z" }),
    ])
    expect(ids(isaias.open)).toEqual(["nuevo", "viejo"])
    expect(ids(isaias.done)).toEqual(["después", "antes"])
  })
})

describe("accountLoad", () => {
  const names = new Map([["b", "Brocksa"]])
  const rows = [
    pending({ id: "1", ghlLocationId: "a", ghlLocationName: "Acme" }),
    pending({ id: "2", ghlLocationId: "b", ghlLocationName: "Nombre viejo" }),
    pending({ id: "3", ghlLocationId: "b", notUrgent: true }),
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
