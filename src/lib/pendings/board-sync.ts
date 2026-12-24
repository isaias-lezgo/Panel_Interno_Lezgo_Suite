import "server-only"

import { inArray, sql } from "drizzle-orm"

import { db, schema } from "@/db"
import {
  boardPlace,
  boardRowId,
  matchLocation,
  mergeBoard,
  type BoardItem,
} from "@/lib/pendings/board"
import { DEFAULT_BUCKET } from "@/lib/pendings/buckets"
import { listClients, listLocationLinks, listLocationOptions } from "@/lib/repository"

/** Subcuentas con los nombres por los que el tablero las puede llamar. */
export async function namedLocations() {
  const [{ options, error }, links, clients] = await Promise.all([
    listLocationOptions(),
    listLocationLinks(),
    listClients(),
  ])
  const clientName = new Map(clients.map((c) => [c.id, c.name]))
  const aliases = new Map<string, string[]>()
  for (const l of links) {
    const name = clientName.get(l.clientId)
    if (name) aliases.set(l.ghlLocationId, [...(aliases.get(l.ghlLocationId) ?? []), name])
  }
  return {
    error,
    locations: options.map((l) => ({
      id: l.id,
      name: l.name,
      aliases: aliases.get(l.id) ?? [],
    })),
  }
}

/**
 * Pasa al panel lo que dice el tablero y devuelve, por id, cómo quedó cada
 * pendiente. Quien llama escribe en el tablero lo de `updateBoard`: es lo que
 * se cerró o reabrió en el panel. Escribe solo a Neon.
 */
export async function syncBoardPendings(items: BoardItem[]) {
  if (!db) return { ok: false as const, error: "Sin base de datos." }
  const table = schema.pendings
  // Un id repetido haría fallar todo el `insert … on conflict`.
  const unique = [...new Map(items.map((i) => [i.id, i])).values()]
  const ids = unique.map((i) => boardRowId(i.id))
  const [existing, { locations, error }] = await Promise.all([
    ids.length ? db.select().from(table).where(inArray(table.id, ids)) : [],
    namedLocations(),
  ])
  const byId = new Map(existing.map((r) => [r.id, r]))
  const now = new Date().toISOString()

  const rows: (typeof table.$inferInsert)[] = []
  const updateBoard: { id: string; done: boolean }[] = []
  const withoutSubaccount: string[] = []
  let created = 0
  let skipped = 0

  for (const item of unique) {
    const place = boardPlace(item.group)
    const row = byId.get(boardRowId(item.id))
    // Lo que ya llegó hecho y nunca estuvo aquí no hace falta traerlo.
    if (!place || (!row && item.done)) {
      skipped += 1
      continue
    }
    const said = { done: item.done, bucket: place.bucket }
    const result = row?.board
      ? mergeBoard(said, { ...row, board: row.board })
      : { done: said.done, bucket: said.bucket ?? DEFAULT_BUCKET }
    if (result.done !== item.done) updateBoard.push({ id: item.id, done: result.done })

    const found = matchLocation(item.client, locations)
    // Si GHL no contestó, se conserva la subcuenta que ya tenía.
    const location =
      found ??
      (error && row?.ghlLocationId
        ? { id: row.ghlLocationId, name: row.ghlLocationName ?? row.ghlLocationId }
        : null)
    if (!location) withoutSubaccount.push(item.client)
    if (!row) created += 1

    const client = item.client.trim()
    const text = item.text.trim().replace(/\s+/g, " ")
    const named = location?.name.trim().toLowerCase() === client.toLowerCase()
    rows.push({
      id: boardRowId(item.id),
      // El nombre va en la frase cuando el grupo no lo dice ya.
      body: client && !named ? `${client}: ${text}` : text,
      owner: place.owner,
      ghlLocationId: location?.id ?? null,
      ghlLocationName: location?.name ?? null,
      done: result.done,
      doneAt: result.done ? (row?.doneAt ?? now) : null,
      bucket: result.bucket,
      prompt:
        item.prompt === undefined ? (row?.prompt ?? null) : item.prompt.trim() || null,
      createdAt: row?.createdAt ?? item.createdAt ?? now,
      board: { ...said, ...(row?.board?.deleted ? { deleted: true } : {}) },
    })
  }

  if (rows.length) {
    await db
      .insert(table)
      .values(rows)
      .onConflictDoUpdate({
        target: table.id,
        set: {
          body: sql`excluded.body`,
          owner: sql`excluded.owner`,
          ghlLocationId: sql`excluded.ghl_location_id`,
          ghlLocationName: sql`excluded.ghl_location_name`,
          done: sql`excluded.done`,
          doneAt: sql`excluded.done_at`,
          bucket: sql`excluded.bucket`,
          prompt: sql`excluded.prompt`,
          board: sql`excluded.board`,
        },
      })
  }

  return {
    ok: true as const,
    created,
    updated: rows.length - created,
    skipped,
    updateBoard,
    withoutSubaccount: [...new Set(withoutSubaccount)],
    warning: error,
  }
}
