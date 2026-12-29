import "server-only"

import { and, desc, eq, ne } from "drizzle-orm"

import { db, schema } from "@/db"
import { findImports, shiftDay, type UsageAccess } from "@/lib/clients/usage"
import { isMissingTable, type UsageSyncResult } from "@/lib/clients/usage-sync"
import {
  ghl,
  GhlClient,
  GhlError,
  isTransientGhlError,
  type GhlContact,
  type GhlMessage,
  type GhlOpportunity,
} from "@/lib/ghl/client"
import { agencyToken, LEZGO_COMPANY_ID, locationToken, oauthConfigured } from "@/lib/ghl/oauth"
import { createPacedReader } from "@/lib/ghl/pace"
import { isLezgoStaff } from "@/lib/ghl/staff"
import { mapLimit } from "@/lib/map-limit"
import { mexicoDay, TIME_ZONE } from "@/lib/time"

import {
  closedWithin,
  collectContacts,
  discardedContacts,
  isSilentAfter,
  isSingleAttempt,
  summarizeAppointments,
  summarizeClosed,
  summarizeContacts,
  summarizeFunnel,
  type ContactStats,
} from "./crm"
import { cleanName, createCollector, nameExamples, nameOfContact } from "./examples"
import { summarizeMessages, talkingContacts } from "./messages"
import type { MaintenanceReading, PartialRead } from "./reading"

const DAY = 86_400_000

const LOCATIONS_AT_ONCE = 8
/** Una cuenta grande tarda hasta 90 s: pasado esto no se empieza otra. */
const BUDGET_MS = 170_000
const MESSAGE_BUDGET_MS = 90_000

const MESSAGE_PAGE = 500
/** Con cuántos se queda una cuenta que no terminó de leerse a tiempo. */
const MESSAGES_IF_LATE = 2_500
const OPEN_MAX = 1_000
const CLOSED_MAX = 500
const CONTACTS_MAX = 3_000
/** Los últimos días se releen: un contacto puede ganar su oportunidad después. */
const REREAD_DAYS = 3
const FOLLOW_SAMPLE = 30
const AFTERCARE_SAMPLE = 20

type Read = ReturnType<typeof createPacedReader>

/** Medianoche en GMT-6 son las 06:00 UTC. */
const startOf = (day: string) => `${day}T06:00:00.000Z`

/** MM-DD-YYYY, como pide el filtro `date` de oportunidades. */
const usDate = (day: string) => `${day.slice(5, 7)}-${day.slice(8, 10)}-${day.slice(0, 4)}`

/** Todos los mensajes desde `since`, del más nuevo al más viejo, hasta donde dé el tiempo. */
export async function readMessages(
  client: GhlClient,
  read: Read,
  since: string,
  budgetMs = MESSAGE_BUDGET_MS,
) {
  const started = Date.now()
  const messages: GhlMessage[] = []
  let cursor: string | undefined
  do {
    const page = await read(() =>
      client.exportMessages({ startDate: since, limit: MESSAGE_PAGE, cursor }),
    )
    messages.push(...page.messages)
    cursor = page.messages.length > 0 ? page.nextCursor : undefined
    if (cursor && Date.now() - started > budgetMs) {
      return { messages: messages.slice(0, MESSAGES_IF_LATE), complete: false }
    }
  } while (cursor)
  return { messages, complete: true }
}

async function readOpportunities(
  client: GhlClient,
  read: Read,
  status: GhlOpportunity["status"],
  since: string,
  max: number,
  order?: "added_asc",
) {
  const list: GhlOpportunity[] = []
  let after: { startAfter?: number; startAfterId?: string } = {}
  while (list.length < max) {
    const { opportunities, meta } = await read(() =>
      client.searchOpportunities({ status, date: usDate(since), limit: 100, order, ...after }),
    )
    list.push(...opportunities)
    if (opportunities.length < 100 || !meta.startAfterId) return { list, complete: true }
    after = { startAfter: meta.startAfter, startAfterId: meta.startAfterId }
  }
  return { list, complete: false }
}

/** Contactos creados entre dos días, del más nuevo al más viejo. */
async function readContacts(client: GhlClient, read: Read, from: string, to: string, max: number) {
  const list: GhlContact[] = []
  let searchAfter: unknown[] | undefined
  while (list.length < max) {
    const { contacts } = await read(() =>
      client.searchContacts({
        pageLimit: 100,
        searchAfter,
        filters: [
          {
            field: "dateAdded",
            operator: "range",
            value: { gte: startOf(from), lt: startOf(to) },
          },
        ],
      }),
    )
    list.push(...contacts)
    searchAfter = contacts.at(-1)?.searchAfter
    if (contacts.length < 100 || !searchAfter) return { list, complete: true }
  }
  return { list, complete: false }
}

/** Cuántos hay, y unos cuantos. */
async function countContacts(
  client: GhlClient,
  read: Read,
  filter: NonNullable<Parameters<GhlClient["searchContacts"]>[0]["filters"]>[number],
) {
  const { total, contacts } = await read(() =>
    client.searchContacts({ pageLimit: 6, filters: [filter] }),
  )
  // Sin conteo no hay lectura: un cero inventado diría que va bien.
  if (total === undefined) throw new Error("GHL no devolvió el total de contactos")
  return { total, contacts }
}

/** Esos contactos, en una llamada por cada cien. Los borrados no vienen. */
export async function readContactsById(client: GhlClient, read: Read, ids: string[]) {
  const found = new Map<string, GhlContact>()
  for (let i = 0; i < ids.length; i += 100) {
    const value = ids.slice(i, i + 100)
    const { contacts } = await read(() =>
      client.searchContacts({ pageLimit: 100, filters: [{ field: "id", operator: "eq", value }] }),
    )
    for (const c of contacts) found.set(c.id, c)
  }
  return found
}

/**
 * GHL sigue entregando los mensajes de un contacto borrado o fusionado. Ese ya
 * no espera respuesta: contarlo inflaba "sin respuesta".
 */
export async function dropDeleted(client: GhlClient, read: Read, messages: GhlMessage[]) {
  const writers = [
    ...new Set(messages.flatMap((m) => (m.direction === "inbound" && m.contactId) || [])),
  ]
  const contacts = await readContactsById(client, read, writers)
  const deleted = new Set(writers.filter((id) => !contacts.has(id)))
  return { messages: messages.filter((m) => !deleted.has(m.contactId ?? "")), contacts }
}

/** Los mensajes con un contacto, sin las actividades que GHL mezcla en el hilo. */
async function threadOf(client: GhlClient, read: Read, contactId: string) {
  const { conversations } = await read(() =>
    client.searchConversations({ contactId, limit: 1 }),
  )
  if (!conversations[0]) return []
  const { messages } = await read(() => client.listMessages(conversations[0].id, 50))
  return messages.messages.filter((m) => !m.messageType?.startsWith("TYPE_ACTIVITY"))
}

function mergeContacts(
  fresh: ContactStats["byDay"],
  known: ContactStats["byDay"],
  days: string[],
  since: string,
): ContactStats {
  const byDay = Object.fromEntries(
    days.flatMap((day) => {
      const stats = day >= since ? fresh[day] : known[day]
      return stats ? [[day, stats] as const] : []
    }),
  )
  const all = Object.values(byDay)
  return {
    recent: all.reduce((s, d) => s + d.total, 0),
    withoutOpportunity: all.reduce((s, d) => s + d.withoutOpportunity, 0),
    byDay,
  }
}

function accessFrom(error: GhlError): Exclude<UsageAccess, "ok"> {
  if (/not active/i.test(error.message)) return "inactive"
  if (/location not found/i.test(error.message)) return "missing"
  return "denied"
}

/** Una zona mal capturada haría fallar esta cuenta todas las noches. */
function validZone(zone: string | undefined): zone is string {
  try {
    return Boolean(zone && new Intl.DateTimeFormat("en-US", { timeZone: zone }))
  } catch {
    return false
  }
}

type Known = { day: string; reading: MaintenanceReading }

/**
 * Lee una subcuenta, solo con lecturas. Con la foto anterior pide contactos
 * desde esa fecha y no de los 30 días. Lanza en un fallo pasajero; lo
 * definitivo sale en `access`.
 */
export async function readMaintenance(
  locationId: string,
  today: string,
  known?: Known,
): Promise<MaintenanceReading> {
  try {
    const client = new GhlClient(await locationToken(locationId), locationId)
    const read = createPacedReader()
    const now = Date.now()
    const days = Array.from({ length: 30 }, (_, i) => shiftDay(today, -(i + 1)))
    const oldest = days[days.length - 1]
    // Una foto a la que le faltaron contactos no sirve de base.
    const base =
      known?.reading.access === "ok" && !known.reading.partial.includes("contactos")
        ? { day: known.day, byDay: known.reading.contacts.byDay }
        : null
    const reread = base ? shiftDay(base.day, -REREAD_DAYS) : oldest
    const contactsSince = reread > oldest ? reread : oldest

    const { location } = await read(() => client.getLocation(locationId))
    const timezone = validZone(location.timezone) ? location.timezone : TIME_ZONE

    const [
      messages,
      pipelines,
      open,
      won,
      lost,
      contacts,
      events,
      users,
      dormant,
      dnd,
      followUps,
    ] = await Promise.all([
      readMessages(client, read, new Date(now - 7 * DAY).toISOString()).then(async (r) => ({
        ...(await dropDeleted(client, read, r.messages)),
        complete: r.complete,
      })),
      read(() => client.listPipelines(locationId)),
      readOpportunities(client, read, "open", shiftDay(today, -90), OPEN_MAX).then(async (r) => ({
        ...r,
        // Vienen los más nuevos primero: si no cupieron todos, faltan justo los olvidados.
        older: r.complete
          ? []
          : (await readOpportunities(client, read, "open", shiftDay(today, -90), 300, "added_asc")).list,
      })),
      readOpportunities(client, read, "won", shiftDay(today, -365), CLOSED_MAX),
      readOpportunities(client, read, "lost", shiftDay(today, -365), CLOSED_MAX),
      readContacts(client, read, contactsSince, today, CONTACTS_MAX),
      read(() => client.listCalendars(locationId)).then(async ({ calendars }) => {
        const pages = await Promise.all(
          calendars.map((c) =>
            read(() =>
              client.listCalendarEvents({
                calendarId: c.id,
                startTime: now - 30 * DAY,
                // Las que ya agendaron cuentan: el calendario sí se usa.
                endTime: now + 30 * DAY,
              }),
            ),
          ),
        )
        return pages.flatMap((p) => p.events)
      }),
      // Los usuarios solo los da el token de agencia.
      read(() => ghl.searchUsers({ companyId: LEZGO_COMPANY_ID, locationId, limit: 100 })).catch(
        (cause) => {
          // Es otro token: si falla, la subcuenta no está "sin acceso".
          throw new Error("No se pudieron leer los usuarios", { cause })
        },
      ),
      countContacts(client, read, {
        field: "lastActivity",
        operator: "range",
        value: { lt: startOf(shiftDay(today, -90)) },
      }),
      countContacts(client, read, { field: "dnd", operator: "eq", value: true }),
      readContacts(client, read, shiftDay(today, -21), shiftDay(today, -8), 100),
    ])

    const recentWon = won.list.filter(
      (o) => o.contactId && closedWithin(o, 90, now) && !closedWithin(o, 7, now),
    )
    const contactStats = mergeContacts(
      summarizeContacts(contacts.list).byDay,
      base?.byDay ?? {},
      days,
      contactsSince,
    )
    // A una base importada nadie le ha escrito todavía: no son leads sin seguimiento.
    const imported = new Set(
      findImports(
        Object.fromEntries(Object.entries(contactStats.byDay).map(([d, c]) => [d, c.total])),
      ).map((i) => i.day),
    )
    const { collect, candidates } = createCollector()
    const discarded = discardedContacts(lost.list, [...open.list, ...open.older])
    const [attempts, silences, older] = await Promise.all([
      Promise.all(
        followUps.list
          .filter(
            (c) => c.dateAdded && !imported.has(mexicoDay(c.dateAdded)) && !discarded.has(c.id),
          )
          .slice(0, FOLLOW_SAMPLE)
          .map(async (c) => {
            const single = isSingleAttempt(await threadOf(client, read, c.id))
            if (single) collect("R4", c.id, Date.parse(c.dateAdded!))
            return single
          }),
      ),
      Promise.all(
        recentWon
          .slice(0, AFTERCARE_SAMPLE)
          .map(async (o) => {
            const thread = await threadOf(client, read, o.contactId!)
            const silent = isSilentAfter(thread, o.lastStatusChangeAt!)
            if (silent) collect("B3", o.contactId, Date.parse(o.lastStatusChangeAt!))
            return silent
          }),
      ),
      // Con foto anterior solo se leen unos días: faltarían ejemplos de los demás.
      contactsSince > oldest && contacts.list.length < 100
        ? readContacts(client, read, oldest, contactsSince, 100)
        : null,
    ])
    const judged = attempts.filter((a) => a !== null)

    const partial: PartialRead[] = []
    if (!messages.complete) partial.push("mensajes")
    if (!open.complete) partial.push("oportunidades")
    if (!contacts.complete) partial.push("contactos")

    collectContacts([...contacts.list, ...(older?.list ?? [])], imported, collect)
    for (const c of dormant.contacts) collect("B1", c.id, 0)
    const messageStats = summarizeMessages(messages.messages, timezone, now, collect, discarded)
    const funnel = summarizeFunnel(
      open.list, pipelines.pipelines, now, collect, open.older, talkingContacts(messages.messages),
    )
    const closed = summarizeClosed(
      won.list, lost.list, !won.complete || !lost.complete, now, collect,
    )
    const appointments = summarizeAppointments(events, now, collect)
    const found = candidates()
    const ids = new Set(Object.values(found).flatMap((list) => list.map((c) => c.contactId)))
    const writers = messages.contacts
    // Los ejemplos no valen perder la lectura: si esto falla, salen los que ya se tenían.
    const others = await readContactsById(
      client, read, [...ids].filter((id) => !writers.has(id)),
    ).catch((error: Error) => {
      console.error("Lectura con menos ejemplos: no llegaron los nombres", error.name)
      return new Map<string, GhlContact>()
    })
    const names = new Map([...writers, ...others].map(([id, c]) => [id, nameOfContact(c)]))
    const team = users.users.filter((u) => !u.deleted && !isLezgoStaff(u))

    return {
      access: "ok",
      partial,
      timezone,
      messages: messageStats,
      funnel,
      closed,
      contacts: contactStats,
      appointments,
      follow: { sampled: judged.length, singleAttempt: judged.filter(Boolean).length },
      aftercare: { sampled: silences.length, silent: silences.filter(Boolean).length },
      userIds: team.map((u) => u.id),
      advisorIds: team.filter((u) => u.roles?.role === "user").map((u) => u.id),
      userNames: Object.fromEntries(
        team.flatMap((u) => {
          const name = cleanName(`${u.firstName ?? ""} ${u.lastName ?? ""}`) ?? cleanName(u.name)
          return name ? [[u.id, name]] : []
        }),
      ),
      examples: nameExamples(found, names),
      activeUserIds: [
        ...new Set(
          [
            ...contacts.list,
            ...followUps.list,
            ...[...won.list, ...lost.list].filter((o) => closedWithin(o, 90, now)),
          ].flatMap((x) => x.assignedTo ?? []),
        ),
      ],
      dormant: dormant.total,
      dnd: dnd.total,
    }
  } catch (error) {
    if (error instanceof GhlError && !isTransientGhlError(error)) {
      return { access: accessFrom(error) }
    }
    throw error
  }
}

/** La foto más reciente de cada subcuenta. */
export async function latestMaintenance() {
  const table = schema.locationMaintenanceSnapshots
  const rows = await db!
    .selectDistinctOn([table.ghlLocationId])
    .from(table)
    .orderBy(table.ghlLocationId, desc(table.day))
  return new Map(rows.map((r) => [r.ghlLocationId, r]))
}

/**
 * La foto de hoy de cada subcuenta enlazada a un cliente vigente. Sin `force`
 * se salta las que ya la tienen, así tres llamadas seguidas terminan lo que
 * una no alcanza. Un fallo pasajero no guarda nada.
 */
export async function syncMaintenance({ force = false } = {}): Promise<UsageSyncResult> {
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
    const [links, last] = await Promise.all([
      database
        .select({ id: schema.clientGhlLocations.ghlLocationId })
        .from(schema.clientGhlLocations)
        .innerJoin(schema.clients, eq(schema.clients.id, schema.clientGhlLocations.clientId))
        .where(
          and(ne(schema.clientGhlLocations.linkedBy, "excluded"), eq(schema.clients.orphaned, false)),
        ),
      latestMaintenance(),
    ])
    const queue = links
      .map(({ id }) => ({ id, last: last.get(id) }))
      .filter((l) => force || l.last?.day !== today)
      .sort((a, b) => (a.last?.readAt ?? "").localeCompare(b.last?.readAt ?? ""))

    let read = 0
    let failed = 0
    let pending = 0
    await mapLimit(queue, LOCATIONS_AT_ONCE, async ({ id, last: known }) => {
      if (Date.now() - started > BUDGET_MS) {
        pending++
        return
      }
      try {
        const row = {
          reading: await readMaintenance(id, today, known),
          readAt: new Date().toISOString(),
        }
        const table = schema.locationMaintenanceSnapshots
        await database
          .insert(table)
          .values({ ghlLocationId: id, day: today, ...row })
          .onConflictDoUpdate({ target: [table.ghlLocationId, table.day], set: row })
        read++
      } catch (error) {
        console.error(`No se pudo leer el mantenimiento de ${id}`, error)
        failed++
      }
    })
    return { ok: true, read, failed, pending }
  } catch (error) {
    console.error("Falló la lectura de mantenimiento", error)
    return {
      ok: false,
      error: isMissingTable(error)
        ? "Faltan las tablas de Mantenimiento en Neon: corre pnpm db:push."
        : "No se pudo leer. Inténtalo de nuevo.",
    }
  }
}
