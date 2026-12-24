import "server-only"

import { and, eq, inArray, isNull, max } from "drizzle-orm"

import { db, schema } from "@/db"
import { checklistProgress } from "@/lib/implementations/checklist"
import { recordAdvance } from "@/lib/team/panel-sources"
import { mexicoDay } from "@/lib/time"
import type { ImplementationStage } from "@/lib/types"

/**
 * Escrituras de una implementación que hacen la vista y el MCP. Solo a Neon,
 * nunca a GoHighLevel. Quien llama vuelve a pintar si le toca.
 */

type Failed = { ok: false; error: string }
type Done = { ok: true } | Failed

const NO_DB =
  "Sin base de datos: las implementaciones no se guardan en modo demo."
const GONE = "Esa implementación ya no existe."

export const STAGES = [
  "scoping",
  "building",
  "review",
  "launch",
  "live",
] as const satisfies readonly ImplementationStage[]

const table = schema.implementations
const items = schema.implementationChecklistItems

const isDay = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day))

/** Etapa y fecha máxima (`YYYY-MM-DD`, `null` la quita). Lo que no llega no cambia. */
export async function updateImplementation(
  id: string,
  change: { stage?: ImplementationStage; dueAt?: string | null },
): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const { stage, dueAt } = change
  if (stage === undefined && dueAt === undefined) {
    return { ok: false, error: "No hay nada que cambiar." }
  }
  if (stage !== undefined && !STAGES.includes(stage)) {
    return { ok: false, error: "Etapa inválida." }
  }
  if (dueAt != null && !isDay(dueAt)) return { ok: false, error: "Fecha inválida." }
  const [before] =
    stage === undefined
      ? []
      : await db.select({ stage: table.stage }).from(table).where(eq(table.id, id))
  const [row] = await db
    .update(table)
    .set({
      ...(stage === undefined ? {} : { stage }),
      ...(dueAt === undefined ? {} : { dueAt }),
      updatedAt: mexicoDay(),
    })
    .where(eq(table.id, id))
    .returning({ id: table.id })
  if (!row) return { ok: false, error: GONE }
  if (stage !== undefined && stage !== before?.stage) await recordAdvance(id, { stage })
  return { ok: true }
}

/**
 * El avance de la tarjeta es el del checklist. Se guarda en `progress` y no
 * se calcula al leer para que el tablero, la ficha y el copiloto lean la
 * misma cifra sin cargar los puntos.
 */
export async function syncProgress(implementationId: string) {
  if (!db) return
  const rows = await db
    .select({ done: items.done })
    .from(items)
    .where(eq(items.implementationId, implementationId))
  await db
    .update(schema.implementations)
    .set({
      progress: checklistProgress(rows),
      updatedAt: mexicoDay(),
    })
    .where(eq(schema.implementations.id, implementationId))
}

/** Marca o desmarca varios puntos de una sola implementación, o ninguno. */
export async function markChecklistItems(
  implementationId: string,
  ids: string[],
  done: boolean,
): Promise<{ ok: true; progress: number } | Failed> {
  if (!db) return { ok: false, error: NO_DB }
  const wanted = [...new Set(ids)]
  const rows = await db
    .select({ id: items.id, label: items.label, done: items.done })
    .from(items)
    .where(and(eq(items.implementationId, implementationId), inArray(items.id, wanted)))
  if (wanted.length === 0 || rows.length !== wanted.length) {
    return { ok: false, error: "Alguno de esos puntos no es de esta implementación. No se marcó nada." }
  }
  await db.update(items).set({ done }).where(inArray(items.id, wanted))
  await syncProgress(implementationId)
  const moved = rows.filter((r) => r.done !== done)
  if (moved.length > 0) await recordAdvance(implementationId, { items: moved, done })
  const [row] = await db
    .select({ progress: table.progress })
    .from(table)
    .where(eq(table.id, implementationId))
  return { ok: true, progress: row?.progress ?? 0 }
}

/** Sin `parentId` agrega un punto principal; con él, un sub-punto al final. */
export async function addChecklistItem(
  implementationId: string,
  label: string,
  parentId: string | null = null,
): Promise<{ ok: true; id: string } | Failed> {
  if (!db) return { ok: false, error: NO_DB }
  const clean = label.trim().replace(/\s+/g, " ")
  if (!clean) return { ok: false, error: "Escribe el punto." }
  if (clean.length > 300) {
    return { ok: false, error: "El punto pasa de 300 caracteres." }
  }
  const [exists] = await db
    .select({ id: table.id })
    .from(table)
    .where(eq(table.id, implementationId))
  if (!exists) return { ok: false, error: GONE }
  if (parentId) {
    const [parent] = await db
      .select({ implementationId: items.implementationId, parentId: items.parentId })
      .from(items)
      .where(eq(items.id, parentId))
    if (!parent || parent.implementationId !== implementationId) {
      return { ok: false, error: "Ese punto ya no existe." }
    }
    if (parent.parentId) {
      return { ok: false, error: "Los sub-puntos no llevan sub-puntos." }
    }
  }
  const [last] = await db
    .select({ position: max(items.position) })
    .from(items)
    .where(
      and(
        eq(items.implementationId, implementationId),
        parentId ? eq(items.parentId, parentId) : isNull(items.parentId),
      ),
    )
  const id = `ck_${crypto.randomUUID()}`
  await db.insert(items).values({
    id,
    implementationId,
    parentId,
    label: clean,
    done: false,
    position: (last?.position ?? -1) + 1,
  })
  await syncProgress(implementationId)
  return { ok: true, id }
}

/** Una nota de solo texto. Con imágenes se agrega desde la ficha. */
export async function addTextNote(
  implementationId: string,
  body: string,
): Promise<{ ok: true; id: string } | Failed> {
  if (!db) return { ok: false, error: NO_DB }
  const clean = body.trim()
  if (!clean) return { ok: false, error: "Escribe la nota." }
  if (clean.length > 2000) return { ok: false, error: "La nota pasa de 2000 caracteres." }
  const [exists] = await db
    .select({ id: table.id })
    .from(table)
    .where(eq(table.id, implementationId))
  if (!exists) return { ok: false, error: GONE }
  const id = `nt_${crypto.randomUUID()}`
  await db
    .insert(schema.implementationNotes)
    .values({ id, implementationId, body: clean })
  return { ok: true, id }
}
