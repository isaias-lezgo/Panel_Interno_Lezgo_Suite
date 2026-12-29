import "server-only"

import { desc, eq, ne } from "drizzle-orm"

import { db, schema } from "@/db"
import { listPortfolioSubscriptions, stripeEnabled } from "@/lib/stripe/client"
import { GhlClient, GhlError, isTransientGhlError } from "@/lib/ghl/client"
import { agencyToken, locationToken, oauthConfigured } from "@/lib/ghl/oauth"
import { createPacedReader } from "@/lib/ghl/pace"
import { mapLimit } from "@/lib/map-limit"
import { mexicoDay } from "@/lib/time"

import { paymentByLocation } from "./payment"
import {
  classifyUsage,
  shiftDay,
  usageDays,
  type UsageAccess,
  type UsageReading,
} from "./usage"

/** Subcuentas a la vez. Cada una lleva además su propio ritmo de llamadas. */
const LOCATIONS_AT_ONCE = 8
/** Pasado esto no se empieza otra: la función de Vercel muere a los 300 s. */
const BUDGET_MS = 230_000
/** Los últimos días se releen por si algo llegó tarde; los demás ya no cambian. */
const REREAD_DAYS = 3

export type UsageSyncResult =
  | { ok: true; read: number; failed: number; pending: number }
  | { ok: false; error: string }

const NOTHING = {
  leadsByDay: {},
  lastLeadAt: null,
  messages30: 0,
  messagesPrev30: 0,
  lastMessageAt: null,
  lastTeamMessageAt: null,
}

export function accessFrom(error: GhlError): UsageAccess {
  if (/not active/i.test(error.message)) return "inactive"
  if (/location not found/i.test(error.message)) return "missing"
  return "denied"
}

const iso = (at: number | string | undefined) =>
  at === undefined ? null : new Date(at).toISOString()

/** El más reciente de dos instantes ISO. */
const latest = (a: string | null, b: string | null) =>
  a === null ? b : b === null ? a : a > b ? a : b

/** Medianoche en GMT-6 son las 06:00 UTC. */
const startOf = (day: string) => `${day}T06:00:00.000Z`

/**
 * Lee el uso de una subcuenta, solo con lecturas. `known` son los conteos por
 * día de la foto anterior: con ellos, una lectura diaria pide unos pocos días
 * en vez de 60. Lanza en un fallo pasajero; lo definitivo sale en `access`.
 */
export async function readUsage(
  locationId: string,
  today: string,
  known: Record<string, number> = {},
): Promise<UsageReading> {
  try {
    const client = new GhlClient(await locationToken(locationId), locationId)
    const read = createPacedReader()
    const monthAgo = startOf(shiftDay(today, -30))

    const [counts, newest, recent, previous, manual] = await Promise.all([
      Promise.all(
        usageDays(today).map(async (day, i) => {
          if (i >= REREAD_DAYS && known[day] !== undefined) return [day, known[day]] as const
          const { total } = await read(() =>
            client.searchContacts({
              pageLimit: 1,
              filters: [
                {
                  field: "dateAdded",
                  operator: "range",
                  value: { gte: startOf(day), lt: startOf(shiftDay(day, 1)) },
                },
              ],
            }),
          )
          // Sin conteo no hay lectura: un cero inventado se vería como una caída.
          if (total === undefined) throw new Error("GHL no devolvió el total de contactos")
          return [day, total] as const
        }),
      ),
      read(() => client.searchContacts({ pageLimit: 1 })),
      read(() => client.exportMessages({ startDate: monthAgo })),
      read(() =>
        client.exportMessages({
          startDate: startOf(shiftDay(today, -60)),
          endDate: monthAgo,
        }),
      ),
      read(() =>
        client.searchConversations({ limit: 1, sortBy: "last_manual_message_date" }),
      ),
    ])

    const team = iso(manual.conversations[0]?.lastManualMessageDate)
    const last = iso(recent.messages[0]?.dateAdded ?? previous.messages[0]?.dateAdded)
    return {
      access: "ok",
      leadsByDay: Object.fromEntries(counts),
      lastLeadAt: iso(newest.contacts[0]?.dateAdded),
      messages30: recent.total,
      messagesPrev30: previous.total,
      lastMessageAt: latest(last, team),
      lastTeamMessageAt: team,
    }
  } catch (error) {
    if (error instanceof GhlError && !isTransientGhlError(error)) {
      return { access: accessFrom(error), ...NOTHING }
    }
    throw error
  }
}

/**
 * La foto de hoy de cada subcuenta enlazada a un cliente. Empieza por las que
 * llevan más sin leerse. Un fallo pasajero no guarda nada: la vista sigue con
 * la foto anterior y la siguiente corrida lo reintenta.
 */
export async function syncUsage(): Promise<UsageSyncResult> {
  if (!db) return { ok: false, error: "Sin base de datos no hay dónde guardar la lectura." }
  if (!oauthConfigured()) {
    return { ok: false, error: "La app OAuth de GoHighLevel no está configurada." }
  }
  const database = db
  const started = Date.now()
  const today = mexicoDay()

  // Si lo que falla es la app entera, cada subcuenta parecería "sin acceso".
  try {
    await agencyToken()
  } catch (error) {
    console.error("La app OAuth no dio token de agencia", error)
    return { ok: false, error: "GoHighLevel no aceptó la conexión de la app Lezgo AI." }
  }

  try {
    const [links, lastDays, payments] = await Promise.all([
      database
        .select({
          id: schema.clientGhlLocations.ghlLocationId,
          stage: schema.clients.stage,
          wonAt: schema.clients.wonAt,
        })
        .from(schema.clientGhlLocations)
        .innerJoin(
          schema.clients,
          eq(schema.clients.id, schema.clientGhlLocations.clientId),
        )
        .where(ne(schema.clientGhlLocations.linkedBy, "excluded")),
      latestSnapshots(),
      readPayments(),
    ])
    const queue = links
      .map((l) => ({ ...l, last: lastDays.get(l.id) }))
      .sort((a, b) => (a.last?.readAt ?? "").localeCompare(b.last?.readAt ?? ""))

    let read = 0
    let failed = 0
    let pending = 0
    await mapLimit(queue, LOCATIONS_AT_ONCE, async ({ id, last, stage, wonAt }) => {
      if (Date.now() - started > BUDGET_MS) {
        pending++
        return
      }
      try {
        // Un día que ya estaba completo al leerse no vuelve a cambiar.
        const reading = await readUsage(id, today, last?.reading.leadsByDay)
        const row = {
          reading,
          status: classifyUsage(
            reading,
            { stage, wonAt, payment: payments.get(id) },
            today,
          ).status,
          readAt: new Date().toISOString(),
        }
        await database
          .insert(schema.locationUsageSnapshots)
          .values({ ghlLocationId: id, day: today, ...row })
          .onConflictDoUpdate({
            target: [
              schema.locationUsageSnapshots.ghlLocationId,
              schema.locationUsageSnapshots.day,
            ],
            set: row,
          })
        read++
      } catch (error) {
        console.error(`No se pudo leer el uso de ${id}`, error)
        failed++
      }
    })
    return { ok: true, read, failed, pending }
  } catch (error) {
    console.error("Falló la lectura de uso", error)
    return {
      ok: false,
      error: isMissingTable(error)
        ? "Falta la tabla de uso en Neon: corre pnpm db:push."
        : "No se pudo leer el uso. Inténtalo de nuevo.",
    }
  }
}

/** Sin Stripe la foto se toma igual; el pago se vuelve a mirar al mostrarla. */
async function readPayments() {
  if (!stripeEnabled()) return new Map<string, never>()
  try {
    const [subs, locations, portfolio] = await Promise.all([
      db!.select().from(schema.clientStripeSubscriptions),
      db!.select().from(schema.clientGhlLocations),
      listPortfolioSubscriptions(),
    ])
    return paymentByLocation(subs, locations, portfolio)
  } catch (error) {
    console.error("No se pudieron leer los pagos para el uso", error)
    return new Map<string, never>()
  }
}

/** La foto más reciente de cada subcuenta. */
export async function latestSnapshots() {
  const table = schema.locationUsageSnapshots
  const rows = await db!
    .selectDistinctOn([table.ghlLocationId])
    .from(table)
    .orderBy(table.ghlLocationId, desc(table.day))
  return new Map(rows.map((r) => [r.ghlLocationId, r]))
}

/** Postgres 42P01: la tabla está en el esquema pero nadie corrió `db:push`. */
export function isMissingTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const { code, cause } = error as { code?: unknown; cause?: unknown }
  return code === "42P01" || isMissingTable(cause)
}
