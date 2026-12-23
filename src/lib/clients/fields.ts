/**
 * Qué datos se ven en la cartera. El nombre del cliente no se apaga: sin él
 * la fila no dice de quién habla.
 */
export type FieldKey =
  | "subcuenta"
  | "etapa"
  | "uso"
  | "plan"
  | "vencimiento"
  | "mrr"
  | "stripe"
  | "cerrado"

export const fieldLabel: Record<FieldKey, string> = {
  subcuenta: "Subcuentas",
  etapa: "Etapa",
  uso: "Salud",
  plan: "Plan",
  vencimiento: "Vencimiento",
  mrr: "MRR",
  stripe: "Suscripciones",
  cerrado: "Fecha de cierre",
}

export const fieldOrder = Object.keys(fieldLabel) as FieldKey[]

/** Lo que se ve al llegar: todo menos Suscripciones y Fecha de cierre. */
export const defaultFields: FieldKey[] = fieldOrder.filter(
  (f) => f !== "stripe" && f !== "cerrado",
)

function list(raw: string | null): unknown[] | null {
  if (!raw) return null
  try {
    const saved: unknown = JSON.parse(raw)
    return Array.isArray(saved) ? saved : null
  } catch {
    return null
  }
}

/** Las tres columnas de la tabla anterior que ahora son una sola: Plan. */
const PLAN_VIEJO = ["membresia", "soporte", "periodicidad"]

/**
 * Los campos guardados en el navegador. `legacy` es la elección de columnas
 * de la tabla anterior: se respeta mientras no haya una nueva. La salud de
 * uso no existía ahí, así que entra encendida.
 */
export function readFields(raw: string | null, legacy: string | null): FieldKey[] {
  const saved = list(raw)
  if (saved) return fieldOrder.filter((f) => saved.includes(f))
  const old = list(legacy)
  if (!old) return defaultFields
  return fieldOrder.filter((f) =>
    f === "uso"
      ? true
      : f === "plan"
        ? PLAN_VIEJO.some((c) => old.includes(c))
        : old.includes(f),
  )
}
