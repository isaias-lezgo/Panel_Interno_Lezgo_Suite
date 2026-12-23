import "server-only"

import { eq } from "drizzle-orm"

import { db, schema } from "@/db"
import {
  DEFAULT_BUCKET,
  isPendingBucket,
  type PendingBucket,
} from "@/lib/pendings/buckets"
import { isPendingOwner, type PendingOwner } from "@/lib/pendings/owners"
import { listLocationOptions } from "@/lib/repository"

/**
 * Escribir un pendiente, desde la vista o desde el MCP. Solo a Neon: un
 * pendiente no existe en GoHighLevel. Quien llama vuelve a pintar si le toca.
 */

export const NO_DB = "Sin base de datos: los pendientes no se guardan en modo demo."

const NO_BUCKET = "Un pendiente es para hoy, esta semana o esperando respuesta."

export const PENDING_MAX = 280

export type NewPending = {
  body: string
  owner: PendingOwner
  locationId: string | null
  /** Cuándo toca; sin él, esta semana. */
  bucket?: PendingBucket
  /** Lo que se le pediría a Claude. */
  prompt?: string
}

/**
 * De fuera solo llega el id de la subcuenta; el nombre se lee de GHL aquí,
 * igual que en las implementaciones, para que la lista no muestre lo que
 * alguien mandó en el formulario.
 */
export async function createPending(
  input: NewPending,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!db) return { ok: false, error: NO_DB }
  if (!isPendingOwner(input.owner)) {
    return { ok: false, error: "Esa persona no está en el equipo." }
  }

  const bucket = input.bucket ?? DEFAULT_BUCKET
  if (!isPendingBucket(bucket)) return { ok: false, error: NO_BUCKET }

  const body = input.body.trim().replace(/\s+/g, " ")
  if (!body) return { ok: false, error: "Escribe el pendiente." }
  if (body.length > PENDING_MAX) {
    return { ok: false, error: `El pendiente pasa de ${PENDING_MAX} caracteres.` }
  }

  let ghlLocationId: string | null = null
  let ghlLocationName: string | null = null
  if (input.locationId) {
    const { options, error } = await listLocationOptions()
    if (error) return { ok: false, error }
    const location = options.find((l) => l.id === input.locationId)
    if (!location) return { ok: false, error: "Esa subcuenta no existe en GHL." }
    ghlLocationId = location.id
    ghlLocationName = location.name
  }

  const id = `pd_${crypto.randomUUID()}`
  await db.insert(schema.pendings).values({
    id,
    body,
    owner: input.owner,
    bucket,
    prompt: input.prompt?.trim() || null,
    ghlLocationId,
    ghlLocationName,
  })
  return { ok: true, id }
}

/** Marca hecho o reabre, cambia cuándo toca y guarda el prompt para Claude. Lo que no llega no cambia. */
export async function updatePending(
  id: string,
  change: { done?: boolean; bucket?: PendingBucket; prompt?: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!db) return { ok: false, error: NO_DB }
  const { done, bucket, prompt } = change
  if (done === undefined && bucket === undefined && prompt === undefined) {
    return { ok: false, error: "No hay nada que cambiar." }
  }
  if (bucket !== undefined && !isPendingBucket(bucket)) {
    return { ok: false, error: NO_BUCKET }
  }
  const table = schema.pendings
  const [current] = await db.select().from(table).where(eq(table.id, id))
  // Uno borrado del tablero sigue en la tabla, escondido: no se revive aquí.
  if (!current || current.board?.deleted) {
    return { ok: false, error: "Ese pendiente ya no existe." }
  }
  await db
    .update(table)
    .set({
      ...(done === undefined
        ? {}
        : { done, doneAt: done ? (current.doneAt ?? new Date().toISOString()) : null }),
      ...(bucket === undefined ? {} : { bucket }),
      ...(prompt === undefined ? {} : { prompt: prompt.trim() || null }),
    })
    .where(eq(table.id, id))
  return { ok: true }
}
