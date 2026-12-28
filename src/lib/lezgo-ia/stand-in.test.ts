import { describe, expect, it } from "vitest"

import { parseStandIns, pickLocation, reachesPersona } from "./stand-in"

describe("parseStandIns", () => {
  it("sin variable no hay suplentes", () => {
    expect(parseStandIns(undefined)).toEqual([])
    expect(parseStandIns("")).toEqual([])
  })

  it("lee varias subcuentas", () => {
    expect(parseStandIns("loc1:cesar>ivan, loc2:cesar>ivan")).toEqual([
      { locationId: "loc1", personaId: "cesar", receiverId: "ivan" },
      { locationId: "loc2", personaId: "cesar", receiverId: "ivan" },
    ])
  })

  it("truena si está mal escrita o repite subcuenta", () => {
    expect(() => parseStandIns("loc1:cesar")).toThrow()
    expect(() => parseStandIns("loc1:a>b,loc1:c>d")).toThrow()
  })
})

describe("pickLocation", () => {
  const accounts = [
    { locationId: "c", name: "Condesa Cimatario" },
    { locationId: "y", name: "Yconia Querétaro" },
  ]
  const pick = (text: string, quoted = "") => pickLocation({ accounts, text, quoted, last: "c" })

  it("la que nombra gana, aunque la escriba con i", () => {
    expect(pick("¿cómo va Iconia?")).toBe("y")
    expect(pick("los de condesa", "[Simulación → César · Yconia Querétaro]")).toBe("c")
  })

  it("si no nombra ninguna, la del aviso citado; si no, la última", () => {
    expect(pick("¿quién urge?", "[Simulación → César · Yconia Querétaro]")).toBe("y")
    expect(pick("¿quién urge?")).toBe("c")
  })

  it("si nombra las dos no decide", () => {
    expect(pick("compara Condesa y Yconia")).toBe("c")
  })

  it("una palabra que comparten no distingue", () => {
    const both = [
      { locationId: "a", name: "Plaza Norte" },
      { locationId: "b", name: "Plaza Bosques" },
    ]
    expect(pickLocation({ accounts: both, text: "la plaza", quoted: "", last: "b" })).toBe("b")
  })
})

describe("reachesPersona", () => {
  const standIn = { locationId: "loc1", personaId: "cesar", receiverId: "ivan" }

  it("deja pasar lo suyo y lo de gerente si lo es", () => {
    expect(reachesPersona(standIn, "cesar", [])).toBe(true)
    expect(reachesPersona(standIn, "manager", ["ana", "cesar"])).toBe(true)
  })

  it("no deja pasar lo de nadie más", () => {
    expect(reachesPersona(standIn, "ana", ["ana", "cesar"])).toBe(false)
    expect(reachesPersona(standIn, "ivan", ["cesar"])).toBe(false)
    expect(reachesPersona(standIn, "manager", ["ana"])).toBe(false)
  })
})
