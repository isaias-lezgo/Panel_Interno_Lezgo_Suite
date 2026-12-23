import { describe, expect, it } from "vitest"

import { promptFor } from "./prompt"
import type { Pending } from "@/lib/types"

const pending: Pending = {
  id: "tb_e1",
  body: "Activar los one pagers",
  owner: "isaias",
  ghlLocationId: null,
  ghlLocationName: null,
  done: false,
  bucket: "hoy",
  prompt: null,
  doneAt: null,
  createdAt: "2026-12-22T10:00:00.000Z",
}

describe("promptFor", () => {
  it("lleva lo guardado, la cuenta, el id y las reglas", () => {
    const text = promptFor({ ...pending, prompt: " Revisa el chat con Jorge. " }, "VAEO & MESH")
    expect(text).toContain("pendiente de VAEO & MESH.")
    expect(text).toContain("Pendiente: Activar los one pagers")
    expect(text).toContain("Qué necesito: Revisa el chat con Jorge.\n")
    expect(text).toContain("sin mi visto bueno")
    expect(text).toContain("id tb_e1")
  })

  it("sin nada guardado pide revisar primero, y no inventa una cuenta", () => {
    const text = promptFor({ ...pending, prompt: "  " }, null)
    expect(text).toMatch(/^Ayúdame con este pendiente\.\n/)
    expect(text).toContain("Qué necesito: Primero revisa")
  })
})
