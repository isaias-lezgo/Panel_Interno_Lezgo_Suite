/** El panel guarda centavos; hacia afuera va en pesos o dólares. */
export const units = (cents: number) => Math.round(cents) / 100

export const unitsOrNull = (cents: number | null) =>
  cents === null ? null : units(cents)

/** `{ mxn: 539700 }` → `{ MXN: 5397 }`: cada moneda por separado, sin convertir. */
export const byCurrency = (totals: Partial<Record<string, number>>) =>
  Object.fromEntries(
    Object.entries(totals).map(([c, v]) => [c.toUpperCase(), units(v ?? 0)]),
  )

/** Sin acentos ni mayúsculas: quien escribe "duran" espera ver "Durán". */
export const plain = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

/**
 * Lo que coincide con `ref`: el id exacto o, si no hay, el texto contenido en
 * alguno de sus nombres.
 */
export function match<T>(
  rows: T[],
  ref: string,
  ids: (row: T) => (string | null | undefined)[],
  names: (row: T) => (string | null | undefined)[],
): T[] {
  const exact = rows.filter((r) => ids(r).includes(ref))
  if (exact.length > 0) return exact
  const q = plain(ref.trim())
  if (!q) return []
  return rows.filter((r) => names(r).some((n) => n && plain(n).includes(q)))
}

/** El error se devuelve como dato para que el modelo pueda explicarlo. */
export async function answer(run: () => Promise<unknown>) {
  try {
    const value = await run()
    const isError = (value as { ok?: boolean } | null)?.ok === false
    return { content: [{ type: "text" as const, text: JSON.stringify(value) }], isError }
  } catch (e) {
    console.error("MCP", e)
    return {
      content: [
        { type: "text" as const, text: JSON.stringify({ ok: false, error: "El panel no pudo responder. Intenta de nuevo." }) },
      ],
      isError: true,
    }
  }
}
