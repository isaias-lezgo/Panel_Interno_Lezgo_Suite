import { describe, expect, it } from "vitest"

import { parseView, serializeView } from "./view"

describe("parseView", () => {
  it("sin cookie abre en Todo", () => {
    expect(parseView(undefined)).toEqual({ all: true, owner: "isaias" })
  })
  it("un valor viejo sigue abriendo la pestaña de esa persona", () => {
    expect(parseView("ivan")).toEqual({ all: false, owner: "ivan" })
  })
  it("Todo recuerda a la última persona abierta", () => {
    expect(parseView("todo:juan-carlos")).toEqual({
      all: true,
      owner: "juan-carlos",
    })
  })
  it("lo que no se reconoce abre en Todo", () => {
    for (const value of ["", "todo", "todo:nadie", "nadie:ivan"]) {
      expect(parseView(value)).toEqual({ all: true, owner: "isaias" })
    }
  })
  it("lee lo que escribe", () => {
    for (const all of [true, false]) {
      const view = { all, owner: "ivan" as const }
      expect(parseView(serializeView(view))).toEqual(view)
    }
  })
})
