import { describe, expect, it } from "vitest"

import { boardPlace, matchLocation, mergeBoard } from "./board"

const open = { done: false, notUrgent: false }
const closed = { done: true, notUrgent: false }

describe("mergeBoard", () => {
  it("cerrar en el tablero cierra en el panel", () => {
    expect(mergeBoard(closed, { ...open, board: open }).done).toBe(true)
  })
  it("cerrar en el panel no se reabre porque el tablero siga abierto", () => {
    expect(mergeBoard(open, { ...closed, board: open }).done).toBe(true)
  })
  it("reabrir en el panel aguanta aunque el tablero siga cerrado", () => {
    expect(mergeBoard(closed, { ...open, board: closed }).done).toBe(false)
  })
  it("reabrir en el tablero reabre en el panel", () => {
    expect(mergeBoard(open, { ...closed, board: closed }).done).toBe(false)
  })
  it("el no urgente que se quitó en el panel se respeta", () => {
    const wait = { done: false, notUrgent: true }
    expect(mergeBoard(wait, { ...open, board: wait }).notUrgent).toBe(false)
  })
  it("lo borrado en el panel cuenta como hecho", () => {
    expect(mergeBoard(open, { ...open, board: { ...open, deleted: true } }).done).toBe(true)
  })
})

describe("boardPlace", () => {
  it("lo que espera respuesta es de Isaías y no urgente", () => {
    expect(boardPlace("espera")).toEqual({ owner: "isaias", notUrgent: true })
  })
  it("los chats con Claude no se pasan", () => {
    expect(boardPlace("claude")).toBeNull()
  })
})

describe("matchLocation", () => {
  const locations = [
    { id: "drt", name: "Grupo DRT", aliases: [] },
    { id: "hy1", name: "Hyundai Penta", aliases: ["Hyundai"] },
    { id: "hy2", name: "Hyundai Triunfo", aliases: ["Hyundai"] },
    { id: "bro", name: "Brocksa", aliases: ["Lucho"] },
  ]
  it("encuentra por nombre y por la parte entre paréntesis", () => {
    expect(matchLocation("Grupo Brocksa", locations)?.id).toBe("bro")
    expect(matchLocation("Zanda (Grupo DRT)", locations)?.id).toBe("drt")
  })
  it("encuentra por el inicio del nombre, si es una sola", () => {
    const more = [
      { id: "vaeo", name: "VAEO & MESH", aliases: [] },
      { id: "s1", name: "Stanza Magnolia", aliases: [] },
      { id: "s2", name: "Stanza Navarra", aliases: [] },
    ]
    expect(matchLocation("VAEO", more)?.id).toBe("vaeo")
    expect(matchLocation("Stanza", more)).toBeNull()
    expect(matchLocation("VAE", more)).toBeNull()
  })
  it("no elige entre dos subcuentas", () => {
    expect(matchLocation("Hyundai", locations)).toBeNull()
  })
  it("sin coincidencia no inventa", () => {
    expect(matchLocation("Panel de Stripe", locations)).toBeNull()
    expect(matchLocation("", locations)).toBeNull()
  })
})
