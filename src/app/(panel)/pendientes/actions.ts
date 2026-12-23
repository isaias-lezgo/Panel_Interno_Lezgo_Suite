"use server"

import { refresh } from "next/cache"
import { and, eq, isNotNull, sql } from "drizzle-orm"

import { db, schema } from "@/db"
import type { PendingBucket } from "@/lib/pendings/buckets"
import * as write from "@/lib/pendings/write"

type Done = { ok: true } | { ok: false; error: string }

const NO_DB = write.NO_DB

/**
 * Las escrituras viven en `lib/pendings/write.ts`, que también usa el MCP.
 * Aquí solo se vuelve a pintar la vista: `refresh()` no existe fuera de una
 * Server Action.
 */
const painted = (r: Done): Done => {
  if (r.ok) refresh()
  return r.ok ? { ok: true } : r
}

export async function createPending(input: write.NewPending): Promise<Done> {
  return painted(await write.createPending(input))
}

/** Marcar hecho no borra: el renglón se tacha y baja al pie de su columna. */
export async function togglePending(id: string, done: boolean): Promise<Done> {
  return painted(await write.updatePending(id, { done: done === true }))
}

/** Pasa un pendiente a otra columna: para hoy, esta semana o esperando respuesta. */
export async function movePending(
  id: string,
  bucket: PendingBucket,
): Promise<Done> {
  return painted(await write.updatePending(id, { bucket }))
}

/** Los pendientes no se editan: se borran y se vuelven a escribir. */
export async function deletePending(id: string): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const table = schema.pendings
  // Uno del tablero de Claude no se borra de verdad: volvería a crearse.
  const [kept] = await db
    .update(table)
    .set({
      done: true,
      doneAt: new Date().toISOString(),
      board: sql`${table.board} || '{"deleted": true}'::jsonb`,
    })
    .where(and(eq(table.id, id), isNotNull(table.board)))
    .returning({ id: table.id })
  const [row] = kept
    ? [kept]
    : await db.delete(table).where(eq(table.id, id)).returning({ id: table.id })
  if (!row) return { ok: false, error: "Ese pendiente ya no existe." }
  refresh()
  return { ok: true }
}
