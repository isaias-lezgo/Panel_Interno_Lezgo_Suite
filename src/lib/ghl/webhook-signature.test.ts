import { generateKeyPairSync, sign } from "node:crypto"

import { describe, expect, it, vi } from "vitest"

import { verifyGhlSignature } from "./webhook-signature"

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  return {
    pem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    sign: (body: string) => sign(null, Buffer.from(body), privateKey).toString("base64"),
  }
}
const current = pair()
const rotated = pair()
const body = JSON.stringify({ type: "InboundMessage", contactId: "c1" })
const down = vi.fn(async () => new Response("", { status: 404 })) as unknown as typeof fetch
const serves = (publicKey: string) =>
  vi.fn(async () => Response.json({ algorithm: "Ed25519", publicKey }))

describe("verifyGhlSignature", () => {
  it("usa la llave que GHL dice haber usado, y la pide una sola vez", async () => {
    const fetcher = serves(rotated.pem)
    const options = { fetcher: fetcher as unknown as typeof fetch, fallbackKey: current.pem }
    const signature = rotated.sign(body)
    expect(await verifyGhlSignature(body, signature, "kid_rotada_00001", options)).toBe(true)
    expect(await verifyGhlSignature(body, signature, "kid_rotada_00001", options)).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("sin id, o si GHL no contesta, prueba con la llave de respaldo", async () => {
    const options = { fetcher: down, fallbackKey: current.pem }
    expect(await verifyGhlSignature(body, current.sign(body), null, options)).toBe(true)
    expect(await verifyGhlSignature(body, current.sign(body), "kid_caida_000001", options)).toBe(true)
    expect(await verifyGhlSignature(body, rotated.sign(body), "kid_caida_000001", options)).toBe(false)
  })

  it("no consulta un id con otra forma", async () => {
    const fetcher = serves(rotated.pem)
    const options = { fetcher: fetcher as unknown as typeof fetch, fallbackKey: current.pem }
    expect(await verifyGhlSignature(body, rotated.sign(body), "../otra/ruta", options)).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("rechaza un cuerpo alterado, una firma ajena o ninguna", async () => {
    const options = { fetcher: down, fallbackKey: current.pem }
    const signature = current.sign(body)
    expect(await verifyGhlSignature(body.replace("c1", "c2"), signature, null, options)).toBe(false)
    expect(await verifyGhlSignature(body, signature, null, { fetcher: down })).toBe(false)
    expect(await verifyGhlSignature(body, null, null, options)).toBe(false)
    expect(await verifyGhlSignature(body, "no-es-base64-válido", null, options)).toBe(false)
  })
})
