import "server-only"

import { eq, inArray, notInArray, sql } from "drizzle-orm"

import { db, schema } from "@/db"
import { accessFrom, isMissingTable, type UsageSyncResult } from "@/lib/clients/usage-sync"
import { ghl, GhlClient, GhlError, isTransientGhlError } from "@/lib/ghl/client"
import { agencyToken, locationToken, oauthConfigured } from "@/lib/ghl/oauth"
import { createPacedReader } from "@/lib/ghl/pace"
import { mapLimit } from "@/lib/map-limit"

import type { CleanupReading } from "./rules"

const LOCATIONS_AT_ONCE = 6
/** Pasado esto no se empieza otra: la función de Vercel muere a los 300 s. */
const BUDGET_MS = 230_000

/** Lanza en un fallo pasajero; lo definitivo sale en `access`. */
async function readLocation(id: string): Promise<CleanupReading> {
  try {
    const client = new GhlClient(await locationToken(id), id)
    const read = createPacedReader()
    const [contacts, conversations] = await Promise.all([
      read(() => client.searchContacts({ pageLimit: 1 })),
      read(() => client.searchConversations({ limit: 1, sortBy: "last_message_date" })),
    ])
    // Sin conteo no hay lectura: un cero inventado la haría parecer vacía.
    if (contacts.total === undefined) throw new Error("GHL no devolvió el total de contactos")
    const message = conversations.conversations[0]?.lastMessageDate
    const contact = contacts.contacts[0]?.dateAdded
    return {
      access: "ok",
      contacts: contacts.total,
      lastContactAt: contact ? new Date(contact).toISOString() : null,
      lastMessageAt: message ? new Date(message).toISOString() : null,
    }
  } catch (error) {
    if (error instanceof GhlError && !isTransientGhlError(error)) {
      return {
        access: accessFrom(error),
        contacts: null,
        lastContactAt: null,
        lastMessageAt: null,
      }
    }
    throw error
  }
}

/**
 * Lee todas las subcuentas de la agencia, tengan o no cliente. Solo lecturas
 * en GHL. Un fallo pasajero deja la lectura anterior. La que ya no existe en
 * la agencia se marca `gone` y sale de la vista; si vuelve, regresa con su
 * decisión.
 */
export async function syncCleanup(): Promise<UsageSyncResult> {
  if (!db) return { ok: false, error: "Sin base de datos no hay dónde guardar la lectura." }
  if (!oauthConfigured() || !ghl.isConfigured) {
    return { ok: false, error: "La conexión con GoHighLevel no está configurada." }
  }
  const database = db
  const table = schema.locationCleanup
  const started = Date.now()

  try {
    // Si lo que falla es la app entera, cada subcuenta parecería ilegible.
    await agencyToken()
    const locations = await ghl.listAllLocations()
    if (locations.length === 0) {
      return { ok: false, error: "GoHighLevel no devolvió ninguna subcuenta." }
    }

    await database
      .insert(table)
      .values(
        locations.map((l) => ({
          ghlLocationId: l.id,
          name: l.name.trim(),
          dateAdded: l.dateAdded ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: table.ghlLocationId,
        set: { name: sql`excluded.name`, dateAdded: sql`excluded.date_added`, gone: false },
      })
    const ids = locations.map((l) => l.id)
    await database.update(table).set({ gone: true }).where(notInArray(table.ghlLocationId, ids))

    // Primero las que llevan más sin leerse.
    const rows = await database
      .select({ id: table.ghlLocationId, readAt: table.readAt })
      .from(table)
      .where(inArray(table.ghlLocationId, ids))
    rows.sort((a, b) => (a.readAt ?? "").localeCompare(b.readAt ?? ""))

    let read = 0
    let failed = 0
    let pending = 0
    await mapLimit(rows, LOCATIONS_AT_ONCE, async ({ id }) => {
      if (Date.now() - started > BUDGET_MS) {
        pending++
        return
      }
      try {
        const reading = await readLocation(id)
        await database
          .update(table)
          .set({ reading, readAt: new Date().toISOString() })
          .where(eq(table.ghlLocationId, id))
        read++
      } catch (error) {
        console.error(`No se pudo leer la subcuenta ${id} para la limpieza`, error)
        failed++
      }
    })
    return { ok: true, read, failed, pending }
  } catch (error) {
    console.error("Falló la lectura de limpieza", error)
    return {
      ok: false,
      error: isMissingTable(error)
        ? "Falta la tabla de limpieza en Neon: aplica drizzle/limpieza.sql."
        : "No se pudieron leer las subcuentas. Inténtalo de nuevo.",
    }
  }
}
