/**
 * Cuándo toca cada pendiente. Son los mismos tres grupos del tablero
 * "Pendientes de Operaciones" de Claude, en el orden de las columnas.
 */
export const PENDING_BUCKETS = [
  {
    id: "hoy",
    name: "Para hoy",
    hint: "Alguien espera respuesta o tiene fecha de hoy.",
  },
  {
    id: "semana",
    name: "Esta semana",
    hint: "Compromisos abiertos, sin urgencia de hoy.",
  },
  {
    id: "espera",
    name: "Esperando respuesta",
    hint: "No avanza hasta que el cliente entregue algo.",
  },
] as const

export type PendingBucket = (typeof PENDING_BUCKETS)[number]["id"]

/** Donde cae lo que nadie clasificó. */
export const DEFAULT_BUCKET: PendingBucket = "semana"

export const BUCKET_IDS = PENDING_BUCKETS.map((b) => b.id) as [
  PendingBucket,
  ...PendingBucket[],
]

export function isPendingBucket(value: unknown): value is PendingBucket {
  return PENDING_BUCKETS.some((b) => b.id === value)
}

export const bucketName = (id: PendingBucket) =>
  PENDING_BUCKETS.find((b) => b.id === id)!.name

/** Para ordenar: lo de hoy primero, lo que espera al final. */
export const bucketRank = (id: PendingBucket) => BUCKET_IDS.indexOf(id)
