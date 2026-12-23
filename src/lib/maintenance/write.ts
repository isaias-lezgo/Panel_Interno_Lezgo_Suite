import "server-only"

import { and, eq, exists, gte, isNull, ne, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"

import { db, schema } from "@/db"
import { shiftDay } from "@/lib/clients/usage"
import { mexicoDay } from "@/lib/time"
import { getMaintenanceBoard, listClientRows } from "@/lib/repository"

import { actionRow, sentRows, type Picked } from "./actions"
import { BATCH_DAYS, findingKey } from "./batch"

/**
 * Lo que el equipo anota en Mantenimiento. Solo a Neon: "Ya lo mandé" guarda
 * que alguien lo copió y lo envió por su cuenta, el panel no manda nada.
 */

type Done = { ok: true } | { ok: false; error: string }

const TAKEN = "Alguien ya mandó una recomendación a este cliente."
const NO_DB = "Sin base de datos no hay dónde guardarlo."

const table = schema.maintenanceActions

async function rowOf(clientId: string) {
  const clients = await listClientRows()
  const { rows } = await getMaintenanceBoard(clients.filter((c) => c.id === clientId))
  return rows[0]
}

const isSaved = async (batchId: string, clientId: string) =>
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
  if (await isSaved(batchId, clientId)) return { ok: true }
  const row = await rowOf(clientId)
  if (!row) return { ok: false, error: "Ese cliente ya no está en Mantenimiento." }
  if (row.nextAt) {
    return { ok: false, error: TAKEN }
  }
  const sent = sentRows(row.batch, picked, batchId, message)
  if (!sent.ok) return sent
  const createdAt = new Date().toISOString()
  // Entre leer el tablero y guardar pasan unos segundos: otra persona pudo
  // mandarlo. El candado pone las dos en fila y la segunda se deshace sola.
  const other = alias(table, "other")
  const since = `${shiftDay(mexicoDay(), 1 - BATCH_DAYS)}T00:00:00-06:00`
  await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(hashtext(${`mantenimiento:${clientId}`}))`),
    db
      .insert(table)
      .values(sent.rows.map((r) => ({ ...r, clientId, createdAt })))
      .onConflictDoNothing(),
    db
      .update(table)
      .set({ undoneAt: createdAt })
      .where(
        and(
          eq(table.batchId, batchId),
          eq(table.clientId, clientId),
          isNull(table.undoneAt),
          exists(
            db
              .select({ id: other.id })
              .from(other)
              .where(
                and(
                  eq(other.clientId, clientId),
                  eq(other.kind, "sent"),
                  ne(other.batchId, batchId),
                  isNull(other.undoneAt),
                  gte(other.createdAt, since),
                ),
              ),
          ),
        ),
      ),
  ])
  return (await isSaved(batchId, clientId)) ? { ok: true } : { ok: false, error: TAKEN }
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
