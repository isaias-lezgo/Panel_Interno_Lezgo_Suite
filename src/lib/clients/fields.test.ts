import { describe, expect, it } from "vitest"

import { defaultFields, readFields } from "./fields"

describe("readFields", () => {
  it("sin nada guardado o con basura, los de siempre", () => {
    expect(readFields(null, null)).toEqual(defaultFields)
    expect(readFields("{no es json", '{"a":1}')).toEqual(defaultFields)
  })

  it("respeta lo guardado, en su orden, e ignora lo que no conoce", () => {
    expect(readFields('["mrr","etapa","otra"]', null)).toEqual(["etapa", "mrr"])
    expect(readFields("[]", '["mrr"]')).toEqual([])
  })

  it("traduce las columnas de la tabla anterior", () => {
    expect(readFields(null, '["periodicidad","mrr","cerrado"]')).toEqual([
      "uso",
      "plan",
      "mrr",
      "cerrado",
    ])
  })
})
