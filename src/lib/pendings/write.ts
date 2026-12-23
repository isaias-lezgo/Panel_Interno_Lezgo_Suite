import "server-only"

import { eq } from "drizzle-orm"

import { db, schema } from "@/db"
import { isPendingOwner, type PendingOwner } from "@/lib/pendings/owners"
import { listLocationOptions } from "@/lib/repository"

/**
 * Escribir un pendiente, desde la vista o desde el MCP. Solo a Neon: un
 * pendiente no existe en GoHighLevel. Quien llama vuelve a pintar si le toca.
 */

export const NO_DB = "Sin base de datos: los pendientes no se guardan en modo demo."

export const PENDING_MAX = 280

export type NewPending = {
  body: string
  owner: PendingOwner
  locationId: string | null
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
    ghlLocationId,
    ghlLocationName,
  })
  return { ok: true, id }
}

/** Marca hecho o reabre, y pone o quita "no urgente". Lo que no llega no cambia. */
export async function updatePending(
  id: string,
  change: { done?: boolean; notUrgent?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!db) return { ok: false, error: NO_DB }
  const { done, notUrgent } = change
  if (done === undefined && notUrgent === undefined) {
    return { ok: false, error: "No hay nada que cambiar." }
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
      ...(notUrgent === undefined ? {} : { notUrgent }),
    })
    .where(eq(table.id, id))
  return { ok: true }
}
