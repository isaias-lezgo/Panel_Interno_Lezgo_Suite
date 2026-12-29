"use server"

import { eq } from "drizzle-orm"
import { refresh } from "next/cache"

import { db, schema } from "@/db"
import type { Decision } from "@/lib/cleanup/rules"
import { syncCleanup } from "@/lib/cleanup/sync"

const NOTE_MAX = 500

export async function refreshCleanup() {
  const result = await syncCleanup()
  refresh()
  return result
}

/** Anota la decisión del equipo. No toca GoHighLevel. */
export async function saveDecision(
  locationId: string,
  decision: Decision | null,
  note: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!db) return { ok: false, error: "Sin base de datos no se puede guardar." }
  if (decision !== null && decision !== "delete" && decision !== "keep") {
    return { ok: false, error: "Esa decisión no existe." }
  }
  try {
    const saved = await db
      .update(schema.locationCleanup)
      .set({
        decision,
        note: String(note).trim().slice(0, NOTE_MAX) || null,
        decidedAt: new Date().toISOString(),
      })
      .where(eq(schema.locationCleanup.ghlLocationId, String(locationId)))
      .returning({ id: schema.locationCleanup.ghlLocationId })
    if (saved.length === 0) return { ok: false, error: "Esa subcuenta ya no está en la lista." }
  } catch (error) {
    console.error("No se guardó la decisión de limpieza", error)
    return { ok: false, error: "No se guardó. Inténtalo de nuevo." }
  }
  refresh()
  return { ok: true }
}
