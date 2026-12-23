import "server-only"

import { and, eq, isNull } from "drizzle-orm"

import { db, schema } from "@/db"
import { getMaintenanceBoard, listClientRows } from "@/lib/repository"

import { actionRow, sentRows, type Picked } from "./actions"
import { findingKey } from "./batch"

/**
 * Lo que el equipo anota en Mantenimiento. Solo a Neon: "Ya lo mandé" guarda
 * que alguien lo copió y lo envió por su cuenta, el panel no manda nada.
 */

type Done = { ok: true } | { ok: false; error: string }

const NO_DB = "Sin base de datos no hay dónde guardarlo."

const table = schema.maintenanceActions

async function rowOf(clientId: string) {
  const clients = await listClientRows()
  const { rows } = await getMaintenanceBoard(clients.filter((c) => c.id === clientId))
  return rows[0]
}

const exists = async (batchId: string, clientId: string) =>
  (
    await db!
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.batchId, batchId), eq(table.clientId, clientId), isNull(table.undoneAt)))
      .limit(1)
  ).length > 0

export async function saveSent(
  clientId: string,
  batchId: string,
  picked: Picked[],
  message: string,
): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  // Apretar dos veces es el mismo envío.
  if (await exists(batchId, clientId)) return { ok: true }
  const row = await rowOf(clientId)
  if (!row) return { ok: false, error: "Ese cliente ya no está en Mantenimiento." }
  if (row.nextAt) {
    return { ok: false, error: "Alguien ya mandó una recomendación a este cliente." }
  }
  const sent = sentRows(row.batch, picked, batchId, message)
  if (!sent.ok) return sent
  const createdAt = new Date().toISOString()
  await db
    .insert(table)
    .values(sent.rows.map((r) => ({ ...r, clientId, createdAt })))
    .onConflictDoNothing()
  return { ok: true }
}

export async function saveDismissed(
  clientId: string,
  batchId: string,
  { locationId, condition }: Picked,
): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const row = await rowOf(clientId)
  const finding = row?.all.find((f) => findingKey(f) === findingKey({ locationId, condition }))
  if (!finding) return { ok: false, error: "Ese hallazgo ya no está. Recarga la pestaña." }
  await db
    .insert(table)
    .values({
      ...actionRow(finding, batchId),
      clientId,
      kind: "dismissed",
      message: null,
      createdAt: new Date().toISOString(),
    })
    .onConflictDoNothing()
  return { ok: true }
}

/** Deshacer no borra: deja la fila marcada y deja de contar. */
export async function undo(clientId: string, batchId: string): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const undone = await db
    .update(table)
    .set({ undoneAt: new Date().toISOString() })
    .where(and(eq(table.batchId, batchId), eq(table.clientId, clientId), isNull(table.undoneAt)))
    .returning({ id: table.id })
  return undone.length > 0 ? { ok: true } : { ok: false, error: "Eso ya estaba deshecho." }
}
