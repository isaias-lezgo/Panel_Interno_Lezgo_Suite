import { BATCH_SIZE, findingKey, type LocatedFinding } from "./batch"

export const MESSAGE_MAX = 2_000

export type Picked = { locationId: string; condition: string }

/**
 * Una fila por punto enviado. La cifra sale de los hallazgos del servidor: del
 * navegador solo llega cuáles se marcaron y el texto que se copió.
 */
export function sentRows(
  batch: LocatedFinding[],
  picked: Picked[],
  batchId: string,
  message: string,
) {
  const fail = (error: string) => ({ ok: false as const, error })
  const text = message.trim()
  if (!text) return fail("El mensaje está vacío.")
  if (text.length > MESSAGE_MAX) return fail(`El mensaje pasa de ${MESSAGE_MAX} caracteres.`)
  if (!/^[\w-]{8,64}$/.test(batchId)) return fail("Vuelve a abrir la pestaña e inténtalo de nuevo.")
  const keys = new Set(picked.map(findingKey))
  if (keys.size === 0) return fail("Marca al menos un punto.")
  if (keys.size > BATCH_SIZE) return fail(`Son máximo ${BATCH_SIZE} puntos por mensaje.`)
  const chosen = batch.filter((f) => keys.has(findingKey(f)))
  if (chosen.length !== keys.size) {
    return fail("Las recomendaciones cambiaron desde que abriste la pestaña. Recárgala.")
  }
  return {
    ok: true as const,
    rows: chosen.map((f) => ({ ...actionRow(f, batchId), kind: "sent" as const, message: text })),
  }
}

export const actionRow = (f: LocatedFinding, batchId: string) => ({
  id: `${batchId}:${findingKey(f)}`,
  batchId,
  ghlLocationId: f.locationId,
  signal: f.signal,
  condition: f.condition,
  value: f.value,
  format: f.format,
  better: f.better,
})
