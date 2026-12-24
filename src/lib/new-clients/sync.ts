import "server-only"

import { and, eq, inArray, ne } from "drizzle-orm"

import { db, schema } from "@/db"
import { syncClientsIfStale } from "@/lib/clients/sync"
import { isMissingTable } from "@/lib/clients/usage-sync"
import {
  ghl,
  GhlClient,
  GhlError,
  isTransientGhlError,
  type GhlContact,
  type GhlLocation,
  type GhlMessage,
  type GhlUser,
} from "@/lib/ghl/client"
import { LEZGO_SUITE_LOCATION_ID, lezgoSuite, lezgoSuiteEnabled, VENTAS_PIPELINE_ID } from "@/lib/ghl/lezgo-suite"
import { LEZGO_COMPANY_ID, locationToken, oauthConfigured } from "@/lib/ghl/oauth"
import { createPacedReader } from "@/lib/ghl/pace"
import { isLezgoStaff } from "@/lib/ghl/staff"
import { mapLimit } from "@/lib/map-limit"
import { listPortfolioSubscriptions, savedPaymentMethod, stripeEnabled } from "@/lib/stripe/client"
import type { PortfolioSubscription } from "@/lib/types"

import { sendDueAlerts } from "./alerts"
import {
  arrivedAlone,
  checkAssignment,
  checkOnboarding,
  checkPayment,
  checkTraining,
  checkWhatsApp,
  looseBookings,
  provesWhatsApp,
  type Booking,
} from "./checks"
import type { NewClientReading } from "./reading"
import { dealOf, type Person } from "./seller"
import { classifyLocation, STEP_IDS, type Check } from "./steps"
import { settle } from "./write"

const DAY = 86_400_000
const LOCATIONS_AT_ONCE = 6
/** Pasado esto no se empieza otra: la función de Vercel muere a los 300 s. */
const BUDGET_MS = 200_000
const MESSAGE_PAGES = 4
const LEADS = 20
/** De una sola lectura pueden faltar unas cuantas; más es una falla de GHL. */
const MAX_GONE = 5

/** Los calendarios de Lezgo Suite donde se atiende a un cliente recién llegado. */
const ONBOARDING_CALENDAR = "AN1LKwpuOmHNHso08b8C"
const SESSION_CALENDARS = [
  ONBOARDING_CALENDAR,
  "WKp3n6e3KYFwGC7i8x8u", // Implementación
  "uYEGFMl1qCaLgTGOLKUr", // Acompañamiento Soporte
]

export type NewClientsSync =
  | { ok: true; entered: number; read: number; failed: number; pending: number; finished: number; alerts: number; sent: number }
  | { ok: false; error: string }

type Row = typeof schema.newClients.$inferSelect
type Read = ReturnType<typeof createPacedReader>

/** Una llamada que puede fallar sin tirar la corrida de los demás. */
const denied = (error: unknown) => error instanceof GhlError && !isTransientGhlError(error)

/**
 * Compara las subcuentas de la agencia con las que ya se conocían. La que no
 * estaba entra sola, tenga o no pagos o cliente enlazado.
 */
async function scan(locations: GhlLocation[], now: Date) {
  const table = schema.newClients
  const [rows, [settings]] = await Promise.all([
    db!.select({ id: table.ghlLocationId, status: table.status }).from(table),
    db!.select().from(schema.newClientSettings),
  ])
  const known = new Set(rows.map((r) => r.id))
  const fresh = locations.filter((l) => l.id !== LEZGO_SUITE_LOCATION_ID && !known.has(l.id))
  let entered = 0
  for (const l of fresh) {
    const entry = classifyLocation(
      { name: l.name, dateAdded: l.dateAdded ?? null },
      settings?.scannedAt ?? null,
      now,
    )
    const added = await db!
      .insert(table)
      .values({
        ghlLocationId: l.id,
        name: l.name.trim(),
        firstSeenAt: now.toISOString(),
        ...entry,
      })
      .onConflictDoNothing()
      .returning({ id: table.ghlLocationId })
    if (entry.status === "active") entered += added.length
  }

  const present = new Set(locations.map((l) => l.id))
  const missing = rows.filter((r) => r.status === "active" && !present.has(r.id)).map((r) => r.id)
  if (missing.length > 0 && missing.length <= MAX_GONE) {
    await db!.update(table).set({ status: "gone" }).where(inArray(table.ghlLocationId, missing))
  }
  // Una que se había ido y volvió sigue donde iba.
  const back = rows.filter((r) => r.status === "gone" && present.has(r.id)).map((r) => r.id)
  if (back.length > 0) {
    await db!.update(table).set({ status: "active" }).where(inArray(table.ghlLocationId, back))
  }
  return entered
}

/** Lo que se lee una vez y sirve para todos. */
async function readShared(active: Row[], tracked: Row[], read: Read) {
  const starts = active.map((r) => Date.parse(r.startedAt!))
  const from = Math.min(...starts) - 30 * DAY
  const [links, clients, implementations, implementationContacts, { users }, ...calendars] =
    await Promise.all([
      db!.select().from(schema.clientGhlLocations).where(ne(schema.clientGhlLocations.linkedBy, "excluded")),
      db!.select().from(schema.clients),
      db!.select().from(schema.implementations),
      db!.select().from(schema.implementationContacts),
      read(() =>
        ghl.searchUsers({ companyId: LEZGO_COMPANY_ID, locationId: LEZGO_SUITE_LOCATION_ID }),
      ),
      ...SESSION_CALENDARS.map((calendarId) =>
        read(() =>
          lezgoSuite.listCalendarEvents({ calendarId, startTime: from, endTime: Date.now() + 90 * DAY }),
        ),
      ),
    ])
  const clientById = new Map(clients.map((c) => [c.id, c]))
  /** Contactos que el panel ya sabe de quién son, por subcuenta. */
  const contactsOf = (id: string): Person[] => [
    ...links
      .filter((l) => l.ghlLocationId === id)
      .flatMap((l) => {
        const c = clientById.get(l.clientId)
        return c ? [{ id: c.ghlContactId, name: c.contactName }] : []
      }),
    ...implementations
      .filter((i) => i.ghlLocationId === id)
      .flatMap((i) => implementationContacts.filter((c) => c.implementationId === i.id))
      .map((c) => ({ id: c.ghlContactId, name: c.name })),
  ]
  const [onboarding] = calendars
  const staff = users.filter((u) => !u.deleted)
  return {
    staff,
    // Solo el nombre: lo demás del usuario no hace falta guardarlo.
    people: staff.map((u): Person => ({ id: u.id, name: u.name, firstName: u.firstName?.trim() })),
    contactsOf,
    clientContacts: new Set([
      ...clients.map((c) => c.ghlContactId),
      ...tracked.flatMap((r) => r.contacts.map((c) => c.id)),
    ]),
    onboarding: onboarding.events as Booking[],
    sessions: calendars.flatMap((c) => c.events) as Booking[],
  }
}

type Shared = Awaited<ReturnType<typeof readShared>>

const displayName = (c: GhlContact) =>
  [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || c.companyName?.trim() || "Sin nombre"

const lastTen = (phone: string | undefined) => (phone ?? "").replace(/\D/g, "").slice(-10)

/** Contactos de Lezgo Suite con el mismo correo o teléfono que la subcuenta. */
async function matchContacts(location: GhlLocation, staff: GhlUser[], read: Read): Promise<Person[]> {
  // Al abrir la cuenta a veces se captura el correo o el teléfono de uno de nosotros.
  const isOurs = (email?: string, phone?: string) =>
    /lezgosuite/i.test(email ?? "") ||
    staff.some(
      (u) =>
        (email && u.email?.toLowerCase() === email.toLowerCase()) ||
        (lastTen(phone).length === 10 && lastTen(u.phone) === lastTen(phone)),
    )
  const by = async (field: "email" | "phone", value: string | undefined) =>
    value
      ? (await read(() => lezgoSuite.searchContacts({ pageLimit: 5, filters: [{ field, operator: "eq", value }] })))
          .contacts
      : []
  const found = (
    await Promise.all([
      isOurs(location.email) ? [] : by("email", location.email),
      isOurs(undefined, location.phone) ? [] : by("phone", location.phone),
    ])
  ).flat()
  return found
    .filter((c) => !isOurs(c.email, c.phone))
    .map((c) => ({ id: c.id, name: displayName(c) }))
}

const uniquePeople = (list: Person[]) => [...new Map(list.map((p) => [p.id, p])).values()]

/** Mensajes desde la apertura, del más viejo al más nuevo, hasta dar con uno que lo pruebe. */
async function readFirstMessages(client: GhlClient, read: Read, startedAt: string) {
  const messages: GhlMessage[] = []
  let cursor: string | undefined
  for (let page = 0; page < MESSAGE_PAGES; page++) {
    const r = await read(() =>
      client.exportMessages({ startDate: startedAt, limit: 500, sortOrder: "asc", cursor }),
    )
    messages.push(...r.messages)
    cursor = r.nextCursor
    if (!cursor || r.messages.length === 0 || r.messages.some(provesWhatsApp)) return messages
  }
  // Muchos mensajes y ninguno al principio: se mira también lo último.
  const last = await read(() => client.exportMessages({ startDate: startedAt, limit: 500 }))
  return [...messages, ...last.messages]
}

/** WhatsApp y asignación, que se leen dentro de la subcuenta. */
async function readInside(id: string, startedAt: string, now: Date): Promise<{ whatsapp: Check; assignment: Check }> {
  try {
    const client = new GhlClient(await locationToken(id), id)
    const read = createPacedReader()
    const [messages, { contacts }, { users }] = await Promise.all([
      readFirstMessages(client, read, startedAt),
      read(() =>
        client.searchContacts({
          pageLimit: 100,
          filters: [{ field: "dateAdded", operator: "range", value: { gte: startedAt } }],
        }),
      ),
      read(() => ghl.searchUsers({ companyId: LEZGO_COMPANY_ID, locationId: id })),
    ])
    const team = new Set(users.filter((u) => !u.deleted && !isLezgoStaff(u)).map((u) => u.id))
    return {
      whatsapp: checkWhatsApp(messages),
      assignment: checkAssignment(contacts.filter(arrivedAlone).slice(0, LEADS), team, now),
    }
  } catch (error) {
    if (!denied(error)) throw error
    const check: Check = { state: "unverified", detail: "GoHighLevel no dejó leer la subcuenta." }
    return { whatsapp: check, assignment: check }
  }
}

async function readClient(
  row: Row,
  location: GhlLocation,
  shared: Shared,
  portfolio: () => Promise<PortfolioSubscription[]>,
  now: Date,
): Promise<NewClientReading> {
  const id = row.ghlLocationId
  // Neon entrega el instante con espacio y `+00`; GHL lo pide en ISO.
  const startedAt = new Date(row.startedAt!).toISOString()
  const read = createPacedReader()
  const [detail, inside, matched] = await Promise.all([
    read(() => ghl.getLocation(id)),
    readInside(id, startedAt, now),
    matchContacts(location, shared.staff, read),
  ])

  const sure = uniquePeople([...row.contacts, ...shared.contactsOf(id)])
  const contacts = uniquePeople([...sure, ...matched])
  const ids = new Set(contacts.map((c) => c.id))
  const opportunitiesOf = async (people: Person[]) =>
    (
      await Promise.all(
        people.map((p) =>
          read(() =>
            lezgoSuite.searchOpportunities({ pipelineId: VENTAS_PIPELINE_ID, contactId: p.id, limit: 100 }),
          ),
        ),
      )
    ).flatMap((r, i) => r.opportunities.filter((o) => o.contactId === people[i].id))
  // Primero quien ya se sabe que es; por correo o teléfono solo si con ellos no hay venta.
  const deal =
    dealOf(await opportunitiesOf(sure), shared.people) ??
    dealOf(await opportunitiesOf(matched), shared.people)

  const readPayment = async () => {
    if (!stripeEnabled()) return undefined
    const customer =
      detail.location.settings?.saasSettings?.customerId ??
      (await portfolio()).find((s) => s.locationIds.includes(id))?.customerId
    return customer ? savedPaymentMethod(customer) : undefined
  }
  const payment = await readPayment().catch((error): Check => {
    console.error(`Stripe no dijo el método de pago de ${id}`, error)
    return { state: "unverified", detail: "Stripe no respondió." }
  })

  const onboarding = checkOnboarding(shared.onboarding, ids, startedAt)
  return {
    checks: {
      onboarding,
      whatsapp: inside.whatsapp,
      assignment: inside.assignment,
      payment: payment && "state" in payment ? payment : checkPayment(payment),
      training: checkTraining(shared.sessions, ids, startedAt, now),
    },
    deal,
    contacts,
    loose:
      onboarding.state === "done"
        ? []
        : looseBookings(shared.onboarding, new Set([...shared.clientContacts, ...ids]), startedAt),
  }
}

/** Guarda la lectura y los pasos que comprobó, con la fecha de la primera vez. */
async function save(id: string, reading: NewClientReading, now: Date) {
  const steps = schema.newClientSteps
  await db!
    .update(schema.newClients)
    .set({ reading, readAt: now.toISOString() })
    .where(eq(schema.newClients.ghlLocationId, id))
  for (const step of STEP_IDS) {
    const check = reading.checks[step]
    if (check.state === "done") {
      await db!
        .insert(steps)
        .values({ ghlLocationId: id, step, source: "detected", completedAt: check.at, detail: check.detail })
        .onConflictDoNothing()
    }
  }
  // Lo hecho no se deshace, salvo el onboarding: su cita se puede cancelar.
  if (reading.checks.onboarding.state === "pending") {
    await db!
      .delete(steps)
      .where(
        and(eq(steps.ghlLocationId, id), eq(steps.step, "onboarding"), eq(steps.source, "detected")),
      )
  }
}

/**
 * Busca subcuentas nuevas, vuelve a leer a los clientes que siguen en el
 * panel, saca a los que ya terminaron y genera la alerta de 48 horas. Solo
 * escribe en Neon; mandar la alerta depende de `CLIENTES_NUEVOS_ALERTAS`.
 * Con `only` relee a uno solo.
 */
export async function syncNewClients({ only }: { only?: string } = {}): Promise<NewClientsSync> {
  if (!db) return { ok: false, error: "Sin base de datos no hay dónde guardar el seguimiento." }
  if (!ghl.isConfigured || !lezgoSuiteEnabled() || !oauthConfigured()) {
    return { ok: false, error: "Falta conectar GoHighLevel." }
  }
  const started = Date.now()
  const now = new Date()
  const table = schema.newClients
  try {
    // Los enlaces entre cliente y subcuenta dicen qué contacto es cada quien.
    if (!only) await syncClientsIfStale()
    const locations = await ghl.listAllLocations()
    if (locations.length === 0) return { ok: false, error: "GoHighLevel no devolvió subcuentas." }
    const entered = only ? 0 : await scan(locations, now)

    const rows = await db.select().from(table).where(eq(table.status, "active"))
    const active = rows
      .filter((r) => r.startedAt && (!only || r.ghlLocationId === only))
      .sort((a, b) => (a.readAt ?? "").localeCompare(b.readAt ?? ""))
    const byId = new Map(locations.map((l) => [l.id, l]))

    let read = 0
    let failed = 0
    let pending = 0
    const shared = await readShared(
      active.length > 0 ? active : [{ startedAt: now.toISOString() } as Row],
      rows,
      createPacedReader(),
    )
    const users = shared.people
    // `scannedAt` dice hasta cuándo se conocen las subcuentas: solo lo mueve una revisión completa.
    const stamp = only ? { users } : { users, scannedAt: now.toISOString() }
    await db
      .insert(schema.newClientSettings)
      .values({ id: "default", ...stamp })
      .onConflictDoUpdate({ target: schema.newClientSettings.id, set: stamp })

    let loaded: Promise<PortfolioSubscription[]> | undefined
    const portfolio = () => (loaded ??= listPortfolioSubscriptions())
    await mapLimit(active, LOCATIONS_AT_ONCE, async (row) => {
      const location = byId.get(row.ghlLocationId)
      if (!location || Date.now() - started > BUDGET_MS) {
        pending++
        return
      }
      try {
        await save(row.ghlLocationId, await readClient(row, location, shared, portfolio, now), now)
        read++
      } catch (error) {
        // Se queda con la lectura anterior; la siguiente corrida lo reintenta.
        console.error(`No se pudo leer al cliente nuevo ${row.ghlLocationId}`, error)
        failed++
      }
    })

    const { finished, alerts } = await settle(now)
    const sent = await sendDueAlerts(now)
    return { ok: true, entered, read, failed, pending, finished, alerts, sent }
  } catch (error) {
    console.error("Falló la revisión de clientes nuevos", error)
    return {
      ok: false,
      error: isMissingTable(error)
        ? "Faltan las tablas de Clientes nuevos en Neon: corre pnpm db:push."
        : "No se pudo revisar. Inténtalo de nuevo.",
    }
  }
}
