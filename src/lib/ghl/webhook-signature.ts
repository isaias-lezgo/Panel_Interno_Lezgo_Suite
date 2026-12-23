import { createPublicKey, verify } from "node:crypto"

/**
 * Firma de los webhooks de una app del Marketplace de GHL: `X-GHL-Signature`,
 * Ed25519 sobre el cuerpo, en base64. GHL **rota la llave** (la última vez, el
 * 21 de diciembre de 2026) y dice cuál usó en `X-GHL-Signature-Kid`; con ese
 * id se le pide la llave pública, que nunca cambia una vez emitida. Es la
 * misma para todas las apps.
 *
 * La firma prueba que el aviso viene de GHL, no de qué app ni de qué
 * subcuenta: eso se filtra después, por `locationId` y contacto.
 */
const KEY_URL = "https://services.leadconnectorhq.com/marketplace/webhook/verification-key/"

/** La vigente desde el 21 de diciembre de 2026, por si GHL no contesta cuál es. */
const FALLBACK_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=
-----END PUBLIC KEY-----`

const keys = new Map<string, string>()

/** La llave de ese id, en memoria tras la primera vez. `null` si no se pudo saber. */
async function keyFor(kid: string, fetcher: typeof fetch) {
  const known = keys.get(kid)
  if (known) return known
  try {
    const response = await fetcher(KEY_URL + kid, {
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    })
    if (!response.ok) return null
    const { algorithm, publicKey } = (await response.json()) as {
      algorithm?: string
      publicKey?: string
    }
    if (algorithm !== "Ed25519" || !publicKey) return null
    keys.set(kid, publicKey)
    return publicKey
  } catch {
    return null
  }
}

export async function verifyGhlSignature(
  rawBody: string,
  signature: string | null,
  kid: string | null,
  options: { fetcher?: typeof fetch; fallbackKey?: string } = {},
) {
  if (!signature) return false
  // El id viene de quien llama: solo se consulta si tiene la forma de los de GHL.
  const key =
    kid && /^[A-Za-z0-9_-]{16}$/.test(kid) ? await keyFor(kid, options.fetcher ?? fetch) : null
  try {
    return verify(
      null,
      Buffer.from(rawBody, "utf8"),
      createPublicKey(key ?? options.fallbackKey ?? FALLBACK_KEY),
      Buffer.from(signature, "base64"),
    )
  } catch {
    return false
  }
}
