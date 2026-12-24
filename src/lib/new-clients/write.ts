import "server-only"

import { and, eq, inArray } from "drizzle-orm"

import { db, schema } from "@/db"

import { alertMessage, DEFAULT_OPERATIONS, resolveSeller, type Person } from "./seller"
import {
  alertDue,
  buildSteps,
  isFinished,
  STEP_IDS,
  type Required,
  type StepId,
} from "./steps"

/** Escrituras de Clientes nuevos. Solo a Neon. */

type Done = { ok: true } | { ok: false; error: string }

const NO_DB = "Sin base de datos: el seguimiento no se guarda en modo demo."
const GONE = "Ese cliente ya no está en el panel."

const table = schema.newClients
const steps = schema.newClientSteps
const alerts = schema.newClientAlerts

export async function readSettings() {
  const [row] = await db!.select().from(schema.newClientSettings)
  return {
    required: row?.required ?? {},
    operations: row?.operations ?? DEFAULT_OPERATIONS,
    users: row?.users ?? [],
    scannedAt: row?.scannedAt ?? null,
  }
}

/** El nombre con el que se le conoce: el del cliente enlazado o el de la subcuenta. */
export async function clientNames() {
  const rows = await db!
    .select({
      id: schema.clientGhlLocations.ghlLocationId,
      linkedBy: schema.clientGhlLocations.linkedBy,
      name: schema.clients.name,
      slug: schema.clients.slug,
    })
    .from(schema.clientGhlLocations)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.clientGhlLocations.clientId))
  return new Map(rows.filter((r) => r.linkedBy !== "excluded").map((r) => [r.id, r]))
}

/**
 * Con lo guardado: saca a quien ya tiene todo lo obligatorio y genera la
 * alerta de quien pasó 48 horas sin onboarding. Mientras no se haya mandado,
 * la alerta sigue al vendedor que diga el CRM.
 */
export async function settle(now = new Date()) {
  const [settings, rows, done, names, existing] = await Promise.all([
    readSettings(),
    db!.select().from(table).where(eq(table.status, "active")),
    db!.select().from(steps),
    clientNames(),
    db!.select().from(alerts),
  ])
  const alertOf = new Map(existing.map((a) => [a.ghlLocationId, a]))
  let finished = 0
  let created = 0
  for (const row of rows) {
    const id = row.ghlLocationId
    const list = buildSteps(
      done.filter((s) => s.ghlLocationId === id),
      row.reading?.checks ?? null,
      settings.required,
    )
    if (isFinished(list)) {
      await db!
        .update(table)
        .set({ status: "finished", finishedAt: now.toISOString() })
        .where(and(eq(table.ghlLocationId, id), eq(table.status, "active")))
      finished++
      continue
    }
    if (!alertDue(row.startedAt!, list, now)) continue
    const seller = resolveSeller(row.reading?.deal ?? null, settings.operations, row.seller)
    const to = {
      sellerId: seller.confirmed ? seller.id : null,
      sellerName: seller.confirmed ? seller.name : null,
      message: alertMessage(
        seller,
        names.get(id)?.name ?? row.name,
        row.startedAt!,
      ),
    }
    const before = alertOf.get(id)
    if (!before) {
      const added = await db!
        .insert(alerts)
        .values({ ghlLocationId: id, status: "held", createdAt: now.toISOString(), ...to })
        .onConflictDoNothing()
        .returning({ id: alerts.ghlLocationId })
      created += added.length
    } else if (before.status === "held") {
      await db!
        .update(alerts)
        .set(to)
        .where(and(eq(alerts.ghlLocationId, id), eq(alerts.status, "held")))
    }
  }
  return { finished, alerts: created }
}

/** Marca un paso a mano, o quita la marca. Lo detectado no se toca. */
export async function markStep(id: string, step: StepId, done: boolean): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const [row] = await db.select({ status: table.status }).from(table).where(eq(table.ghlLocationId, id))
  if (!row || (row.status !== "active" && row.status !== "finished")) return { ok: false, error: GONE }
  if (done) {
    await db
      .insert(steps)
      .values({ ghlLocationId: id, step, source: "manual", completedAt: new Date().toISOString() })
      .onConflictDoNothing()
  } else {
    await db
      .delete(steps)
      .where(and(eq(steps.ghlLocationId, id), eq(steps.step, step), eq(steps.source, "manual")))
    // Quien había terminado con esa marca regresa; si no la necesitaba, `settle` lo vuelve a sacar.
    if (row.status === "finished") await reopenIfMissing(id)
  }
  await settle()
  return { ok: true }
}

async function reopenIfMissing(id: string) {
  const [settings, rows] = await Promise.all([
    readSettings(),
    db!.select().from(steps).where(eq(steps.ghlLocationId, id)),
  ])
  if (isFinished(buildSteps(rows, null, settings.required))) return
  await db!
    .update(table)
    .set({ status: "active", finishedAt: null })
    .where(eq(table.ghlLocationId, id))
}

export async function setSeller(id: string, sellerId: string | null): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const { users } = await readSettings()
  const seller = sellerId === null ? null : users.find((u) => u.id === sellerId)
  if (seller === undefined) return { ok: false, error: "Esa persona no es usuaria de Lezgo Suite." }
  await db.update(table).set({ seller }).where(eq(table.ghlLocationId, id))
  await settle()
  return { ok: true }
}

export async function addContact(id: string, contact: Person): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const [row] = await db.select({ contacts: table.contacts }).from(table).where(eq(table.ghlLocationId, id))
  if (!row) return { ok: false, error: GONE }
  if (row.contacts.some((c) => c.id === contact.id)) return { ok: true }
  await db.update(table).set({ contacts: [...row.contacts, contact] }).where(eq(table.ghlLocationId, id))
  return { ok: true }
}

/** Solo los que agregó el equipo; los demás se deducen de sus enlaces. */
export async function removeContact(id: string, contactId: string): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const [row] = await db.select({ contacts: table.contacts }).from(table).where(eq(table.ghlLocationId, id))
  if (!row) return { ok: false, error: GONE }
  await db
    .update(table)
    .set({ contacts: row.contacts.filter((c) => c.id !== contactId) })
    .where(eq(table.ghlLocationId, id))
  return { ok: true }
}

/** No es un cliente nuevo: sale sin contar como terminado. */
export async function dismiss(id: string): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const rows = await db
    .update(table)
    .set({ status: "dismissed" })
    .where(and(eq(table.ghlLocationId, id), eq(table.status, "active")))
    .returning({ id: table.ghlLocationId })
  return rows.length > 0 ? { ok: true } : { ok: false, error: GONE }
}

/** Mete a una subcuenta que ya se conocía. `startedAt` es su día 1. */
export async function track(id: string, startedAt: string): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const rows = await db
    .update(table)
    .set({ status: "active", origin: "manual", startedAt })
    .where(and(eq(table.ghlLocationId, id), inArray(table.status, ["known", "dismissed"])))
    .returning({ id: table.ghlLocationId })
  return rows.length > 0 ? { ok: true } : { ok: false, error: "Esa subcuenta ya está en el panel." }
}

export async function saveSettings(required: Required, operations: string[]): Promise<Done> {
  if (!db) return { ok: false, error: NO_DB }
  const clean = Object.fromEntries(STEP_IDS.map((s) => [s, required[s] !== false])) as Required
  // Sin nada obligatorio todos saldrían del panel al entrar.
  if (!Object.values(clean).includes(true)) {
    return { ok: false, error: "Deja al menos un paso obligatorio." }
  }
  const set = { required: clean, operations }
  await db
    .insert(schema.newClientSettings)
    .values({ id: "default", ...set })
    .onConflictDoUpdate({ target: schema.newClientSettings.id, set })
  await settle()
  return { ok: true }
}
