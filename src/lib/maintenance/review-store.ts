import "server-only"

import { and, desc, eq, gte } from "drizzle-orm"

import { db, schema } from "@/db"
import { shiftDay } from "@/lib/clients/usage"
import { ghl, GhlClient } from "@/lib/ghl/client"
import { LEZGO_COMPANY_ID, locationToken } from "@/lib/ghl/oauth"
import { createPacedReader } from "@/lib/ghl/pace"
import { getMaintenanceBoard, listClientRows } from "@/lib/repository"
import { mexicoDay } from "@/lib/time"

import { senderOf, type Sender } from "./messages"
import { nameOfContact } from "./examples"
import { validateReview, type ReviewInput } from "./review"
import { isActivity, pickSample, redact } from "./sample"
import { dropDeleted, readContactsById, readMessages } from "./sync"

/**
 * La ida y vuelta con Claude. Las conversaciones salen de GHL hacia Claude sin
 * datos personales y sin guardarse: en Neon solo quedan sus ids.
 */

const DAY = 86_400_000
/** La ruta del MCP muere a los 60 s; con esto alcanza para lo demás. */
const READ_BUDGET_MS = 25_000
const MESSAGES_PER_THREAD = 15
const TEXT_MAX = 500

const table = schema.maintenanceReviews

export type SampleThread = {
  id: string
  messages: { from: Sender; at: string; text: string }[]
}

export async function maintenanceRowOf(locationId: string) {
  const board = await getMaintenanceBoard(await listClientRows())
  return board.rows.find((r) => r.locations.some((l) => l.id === locationId))
}

/**
 * Pide la muestra a GHL y anota sus ids: solo esos se podrán citar. `null` si
 * GHL falló a media lectura, que no es lo mismo que una cuenta sin pláticas.
 */
export async function buildSample(locationId: string): Promise<SampleThread[] | null> {
  if (!db) return null
  const client = new GhlClient(await locationToken(locationId), locationId)
  const read = createPacedReader()
  const [{ messages, contacts: writers }, { users }] = await Promise.all([
    readMessages(client, read, new Date(Date.now() - 7 * DAY).toISOString(), READ_BUDGET_MS).then(
      (r) => dropDeleted(client, read, r.messages),
    ),
    read(() => ghl.searchUsers({ companyId: LEZGO_COMPANY_ID, locationId, limit: 100 })),
  ])
  // Con la revisión de hoy ya guardada se entrega la misma muestra: una nueva
  // la borraría, y la cuenta no vuelve a la cola en una semana.
  const today = mexicoDay()
  const [saved] = await db
    .select()
    .from(table)
    .where(and(eq(table.ghlLocationId, locationId), eq(table.day, today)))
  const reviewed = saved?.reviewedAt ? saved : null
  const sample = reviewed?.sample ?? pickSample(messages, Date.now())
  // Si es la muestra guardada, puede traer a alguien que no escribió esta semana.
  const missing = sample.flatMap((s) => (s.contactId && !writers.has(s.contactId) ? s.contactId : []))
  const contacts = new Map([...writers, ...(await readContactsById(client, read, missing))])
  const team = users.map((u) => `${u.name ?? ""} ${u.firstName ?? ""} ${u.lastName ?? ""}`)
  const threads = sample.flatMap((s) => {
    // Sin el nombre del contacto no se puede quitar: esa conversación no sale.
    const contact = s.contactId ? contacts.get(s.contactId) : undefined
    if (!contact) return []
    const names = [
      ...team,
      contact.contactName ?? "",
      contact.firstName ?? "",
      contact.lastName ?? "",
    ]
    return {
      ref: { ...s, name: nameOfContact(contact) },
      id: s.conversationId,
      messages: messages
        .filter((m) => m.conversationId === s.conversationId && !isActivity(m))
        .sort((a, b) => a.dateAdded.localeCompare(b.dateAdded))
        .slice(-MESSAGES_PER_THREAD)
        .map((m) => ({
          from: senderOf(m),
          at: m.dateAdded,
          text: redact(m.body ?? "", names).slice(0, TEXT_MAX) || "[archivo o sin texto]",
        })),
    }
  })

  if (threads.length < sample.length / 2) return null

  const handed = threads.map(({ id, messages }) => ({ id, messages }))
  if (reviewed) return handed
  const row = {
    sample: threads.map((t) => t.ref),
    summary: null,
    signals: [],
    paragraphs: {},
    sampledAt: new Date().toISOString(),
    reviewedAt: null,
  }
  await db
    .insert(table)
    .values({ ghlLocationId: locationId, day: today, ...row })
    .onConflictDoUpdate({ target: [table.ghlLocationId, table.day], set: row })
  return handed
}

export async function saveReview(
  locationId: string,
  input: ReviewInput,
): Promise<{ ok: true; signals: string[]; paragraphs: number } | { ok: false; error: string }> {
  if (!db) return { ok: false, error: "Sin base de datos no hay dónde guardarla." }
  const [pending] = await db
    .select()
    .from(table)
    // Desde ayer, por si la muestra se pidió antes de medianoche.
    .where(and(eq(table.ghlLocationId, locationId), gte(table.day, shiftDay(mexicoDay(), -1))))
    .orderBy(desc(table.day))
    .limit(1)
  if (!pending) {
    return { ok: false, error: "Pide primero maintenance_account: no hay muestra de esta subcuenta." }
  }
  const row = await maintenanceRowOf(locationId)
  if (!row) return { ok: false, error: "Esa subcuenta no está en Mantenimiento." }

  const active = row.all.filter((f) => f.locationId === locationId && !f.signal.startsWith("X"))
  const checked = validateReview(input, pending.sample.map((s) => s.conversationId), active)
  if (!checked.ok) return checked
  const { summary, signals, paragraphs } = checked.review
  await db
    .update(table)
    .set({
      summary: redact(summary, []),
      signals: signals.map((s) => ({ ...s, note: redact(s.note, []) })),
      paragraphs,
      reviewedAt: new Date().toISOString(),
    })
    .where(and(eq(table.ghlLocationId, locationId), eq(table.day, pending.day)))
  return { ok: true, signals: signals.map((s) => s.id).filter((id) => id !== "nota"), paragraphs: Object.keys(paragraphs).length }
}
