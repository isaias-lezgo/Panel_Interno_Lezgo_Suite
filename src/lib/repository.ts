import "server-only"

import { unstable_cache, updateTag } from "next/cache"
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, max, min, ne, notInArray, sql } from "drizzle-orm"

import * as demo from "@/data/demo"
import { db, schema } from "@/db"
import type { Line, PersonLink } from "@/lib/lezgo-ia/lines"
import { standInFor, standIns } from "@/lib/lezgo-ia/stand-in"
import * as lezgoIaDemo from "@/data/lezgo-ia"
import { actions as lezgoIaDemoActions } from "@/data/lezgo-ia-ops"
import {
  GhlClient,
  GhlError,
  ghl,
  isTransientGhlError,
  type GhlContact,
} from "@/lib/ghl/client"
import { locationToken, oauthConfigured } from "@/lib/ghl/oauth"
import { LEZGO_IA_LOCATION_ID } from "@/lib/ghl/lezgo-ia"
import {
  LEZGO_SUITE_LOCATION_ID,
  OPERACIONES_LOCATION_ID,
  lezgoSuite,
  lezgoSuiteEnabled,
} from "@/lib/ghl/lezgo-suite"
import { ghlContactUrl } from "@/lib/ghl/urls"
import { isLezgoStaff } from "@/lib/ghl/staff"
import {
  byImportance,
  findingKey,
  pickBatch,
  points,
  type FollowUp,
  type LocatedFinding,
} from "@/lib/maintenance/batch"
import {
  isDismissed,
  signalDay,
  type MaintenanceBoard,
  type MaintenanceRow,
} from "@/lib/maintenance/board"
import { outcomeOf, type Action, type SignalDay } from "@/lib/maintenance/followup"
import { byQuality, examplesOf, type Example } from "@/lib/maintenance/examples"
import type { ReviewSignal, SampleRef } from "@/lib/maintenance/review-types"
import { isFresh, reviewDay, reviewFindings } from "@/lib/maintenance/review"
import { criticalConditions, pickQueue } from "@/lib/maintenance/queue"
import { evaluate, LIMITS, type SignalContext } from "@/lib/maintenance/signals"
import { latestMaintenance } from "@/lib/maintenance/sync"
import {
  applyConfig,
  defaultAccountConfig,
  type AccountConfig,
  type StoredStageRules,
} from "@/lib/lezgo-ia/config"
import { advisorUsers, toSubaccount } from "@/lib/lezgo-ia/from-ghl"
import { sumSpend } from "@/lib/ai/pricing"
import { actionsFromRows } from "@/lib/lezgo-ia/actions"
import { OUTCOME_DAYS, OUTCOME_KINDS, outcomeId } from "@/lib/lezgo-ia/outcome"
import { parseRunStats, type AccountRuns } from "@/lib/lezgo-ia/run-log"
import { threadsFromNotifications, weeklySentBySubaccount } from "@/lib/lezgo-ia/log"
import type { IaStatus, SettingValues, Voice } from "@/data/lezgo-ia"
import {
  fetchCobranzaInput,
  listAllSubscriptions,
  listChargesSince,
  listChargingCustomers,
  listInvoiceIntents,
  listPortfolioSubscriptions,
  listRecentInvoices,
  monthlyAmounts,
  stripeEnabled,
} from "@/lib/stripe/client"
import { replacedIn } from "@/lib/stripe/portfolio"
import {
  buildCobranza,
  collectedEntries,
  type CobranzaItem,
} from "@/lib/stripe/cobranza"
import { daysBetween, mexicoDay, mexicoMonth, mexicoMonthRange } from "@/lib/time"
import {
  mergeReplacements,
  monthlyCollectedEntries,
  monthlyMovement,
  type CollectedPoint,
  type MovementPoint,
} from "@/lib/stripe/series"
import { resolveAccount } from "@/lib/clients/account"
import { demoTeamActivities } from "@/data/team"
import type { TeamActivity } from "@/lib/team/activities"
import { isLeftOut } from "@/lib/team/people"
import { demoCleanup } from "@/data/cleanup"
import { usageReadings } from "@/data/usage"
import {
  classifyCleanup,
  lastActivity,
  type CleanupBoard,
  type CleanupInput,
  type CleanupRow,
} from "@/lib/cleanup/rules"
import {
  classifyUsage,
  shiftDay,
  statusSince,
  type UsageReading,
  type UsageStatus,
} from "@/lib/clients/usage"
import { paymentByLocation } from "@/lib/clients/payment"
import { isMissingTable, latestSnapshots } from "@/lib/clients/usage-sync"
import { attribution, isLive } from "@/lib/clients/subscriptions"
import { noteImageSrc } from "@/lib/implementations/note-images"
import { createLimiter, mapLimit } from "@/lib/map-limit"
import { demoNewClients } from "@/data/new-clients"
import { alertsEnabled } from "@/lib/new-clients/alerts"
import { holdReason, resolveSeller } from "@/lib/new-clients/seller"
import {
  alertDue,
  buildSteps,
  byUrgency,
  dayNumber,
  isLate,
  onboardingUnknown,
  stuckAt,
} from "@/lib/new-clients/steps"
import type { NewClient, NewClientsBoard } from "@/lib/new-clients/view"
import { clientNames, readSettings } from "@/lib/new-clients/write"
import { mapInvoice, toMxn } from "@/lib/stripe/map"
import type {
  ActivityEvent,
  ChecklistItem,
  Client,
  ClientDetail,
  ClientOpportunity,
  ClientRow,
  Currency,
  Implementation,
  ImplementationContact,
  ImplementationNote,
  ImplementationRow,
  Invoice,
  InvoiceRow,
  LocationLink,
  LocationOption,
  NoteImage,
  Pending,
  ChargeAccount,
  CustomerLink,
  PortfolioSubscription,
  SubscriptionLink,
  SubscriptionOption,
  UsageBoard,
} from "@/lib/types"

export type {
  ClientDetail,
  ClientRow,
  LocationOption,
  SubscriptionOption,
} from "@/lib/types"
import { dayFromEpoch } from "@/lib/time"

/**
 * One read surface for the whole panel. Every page goes through here, so
 * swapping seed data for Neon is a single decision made in one place.
 */

export async function listClients(): Promise<Client[]> {
  if (!db) return demo.clients
  return (await db
    .select()
    .from(schema.clients)
    .orderBy(schema.clients.name)) as Client[]
}

export async function getClient(slug: string): Promise<Client | undefined> {
  if (!db) return demo.clients.find((c) => c.slug === slug)
  const [row] = await db
    .select()
    .from(schema.clients)
    .where(eq(schema.clients.slug, slug))
    .limit(1)
  return row as Client | undefined
}

/** Solo los enlaces vivos: los que se quitaron a mano quedan archivados. */
export async function listSubscriptionLinks(): Promise<SubscriptionLink[]> {
  if (!db) return demo.subscriptionLinks
  return (await db
    .select()
    .from(schema.clientStripeSubscriptions)
    .where(
      ne(schema.clientStripeSubscriptions.linkedBy, "excluded"),
    )) as SubscriptionLink[]
}

/** Cuentas de cobro sin suscripción vivas: `cus_` enlazados a mano. */
export async function listCustomerLinks(): Promise<CustomerLink[]> {
  if (!db) return []
  return (await db
    .select()
    .from(schema.clientStripeCustomers)
    .where(ne(schema.clientStripeCustomers.linkedBy, "excluded"))) as CustomerLink[]
}

/** Igual que con Stripe: solo los vivos, los quitados quedan archivados. */
export async function listLocationLinks(): Promise<LocationLink[]> {
  if (!db) return demo.locationLinks
  return (await db
    .select()
    .from(schema.clientGhlLocations)
    .where(ne(schema.clientGhlLocations.linkedBy, "excluded"))) as LocationLink[]
}

export async function lastSyncAt(): Promise<string | null> {
  if (!db) return demo.clients[0]?.syncedAt ?? null
  const [row] = await db
    .select({ at: max(schema.clients.syncedAt) })
    .from(schema.clients)
  return row?.at ?? null
}

export async function listImplementations(): Promise<Implementation[]> {
  if (!db) {
    return demo.implementations.map((i) => ({
      ...i,
      contacts: [],
      checklist: [],
      notes: [],
    }))
  }
  const [rows, contacts, items, notes, images] = await Promise.all([
    db
      .select()
      .from(schema.implementations)
      .orderBy(desc(schema.implementations.updatedAt)),
    db.select().from(schema.implementationContacts),
    db
      .select()
      .from(schema.implementationChecklistItems)
      .orderBy(schema.implementationChecklistItems.position),
    db
      .select()
      .from(schema.implementationNotes)
      .orderBy(desc(schema.implementationNotes.createdAt)),
    db
      .select({
        id: schema.implementationNoteImages.id,
        noteId: schema.implementationNoteImages.noteId,
      })
      .from(schema.implementationNoteImages)
      .orderBy(schema.implementationNoteImages.position),
  ])
  const contactsOf = new Map<string, ImplementationContact[]>()
  for (const c of contacts) {
    const list = contactsOf.get(c.implementationId) ?? []
    list.push({ id: c.ghlContactId, name: c.name, email: c.email, phone: c.phone })
    contactsOf.set(c.implementationId, list)
  }
  const itemsOf = new Map<string, ChecklistItem[]>()
  for (const { implementationId, ...item } of items) {
    itemsOf.set(implementationId, [...(itemsOf.get(implementationId) ?? []), item])
  }
  const imagesOf = new Map<string, NoteImage[]>()
  for (const { id, noteId } of images) {
    imagesOf.set(noteId, [...(imagesOf.get(noteId) ?? []), { id, src: noteImageSrc(id) }])
  }
  const notesOf = new Map<string, ImplementationNote[]>()
  for (const { implementationId, ...note } of notes) {
    notesOf.set(implementationId, [
      ...(notesOf.get(implementationId) ?? []),
      { ...note, images: imagesOf.get(note.id) ?? [] },
    ])
  }
  return rows.map((r) => ({
    ...(r as ImplementationRow),
    contacts: contactsOf.get(r.id) ?? [],
    checklist: orderChecklist(itemsOf.get(r.id) ?? []),
    notes: notesOf.get(r.id) ?? [],
  }))
}

/** Dónde está en Blob la imagen de una nota; `null` si no existe. */
export async function getNoteImage(
  id: string,
): Promise<{ pathname: string; contentType: string } | null> {
  if (!db) return null
  const [row] = await db
    .select({
      pathname: schema.implementationNoteImages.pathname,
      contentType: schema.implementationNoteImages.contentType,
    })
    .from(schema.implementationNoteImages)
    .where(eq(schema.implementationNoteImages.id, id))
  return row ?? null
}

/** Cada punto principal seguido de sus sub-puntos, ambos por `position`. */
function orderChecklist(items: ChecklistItem[]) {
  const children = new Map<string, ChecklistItem[]>()
  for (const i of items) {
    if (i.parentId) children.set(i.parentId, [...(children.get(i.parentId) ?? []), i])
  }
  return items
    .filter((i) => !i.parentId)
    .flatMap((i) => [i, ...(children.get(i.id) ?? [])])
}

/* -------------------------------------------------- clientes nuevos */

/** Neon entrega los instantes con espacio y `+00`, que Safari no entiende. */
const isoOf = (at: string) => new Date(at).toISOString()
const isoOrNull = (at: string | null) => (at ? isoOf(at) : null)

/**
 * Los clientes en sus primeros días, con lo que dejó la última revisión
 * (`src/lib/new-clients/sync.ts`): aquí no se llama a GHL ni a Stripe.
 */
export async function getNewClients(now = new Date()): Promise<NewClientsBoard> {
  const empty = {
    active: [], finished: [], others: [], available: [],
    settings: { required: {}, operations: [], users: [] },
    scannedAt: null, alertsEnabled: false,
  }
  if (!db) return demoNewClients(now)
  try {
    const [settings, rows, stepRows, alerts, names] = await Promise.all([
      readSettings(),
      db.select().from(schema.newClients),
      db.select().from(schema.newClientSteps),
      db.select().from(schema.newClientAlerts),
      clientNames(),
    ])
    const alertOf = new Map(alerts.map((a) => [a.ghlLocationId, a]))
    const enabled = alertsEnabled()

    const list = rows.flatMap((row): NewClient[] => {
      if (row.status === "known" || !row.startedAt) return []
      const id = row.ghlLocationId
      const startedAt = isoOf(row.startedAt)
      const steps = buildSteps(
        stepRows
          .filter((s) => s.ghlLocationId === id)
          .map((s) => ({ ...s, completedAt: isoOf(s.completedAt) })),
        row.reading?.checks ?? null,
        settings.required,
      )
      const seller = resolveSeller(row.reading?.deal ?? null, settings.operations, row.seller)
      const loose = row.reading?.loose ?? []
      const active = row.status === "active"
      const day = dayNumber(startedAt, now)
      const unknown = active && onboardingUnknown(startedAt, steps, now)
      const alert = alertOf.get(id)
      const byHand = new Set(row.contacts.map((c) => c.id))
      return [{
        locationId: id,
        name: names.get(id)?.name ?? row.name,
        locationName: row.name,
        slug: names.get(id)?.slug ?? null,
        status: row.status,
        origin: row.origin,
        startedAt,
        finishedAt: isoOrNull(row.finishedAt),
        day,
        late: active && isLate(startedAt, now),
        steps,
        stuck: active ? stuckAt(steps) : null,
        seller,
        alert: alert
          ? {
              status: alert.status,
              sellerName: alert.sellerName,
              message: alert.message,
              createdAt: isoOf(alert.createdAt),
              sentAt: isoOrNull(alert.sentAt),
              error: alert.error,
              hold:
                alert.status !== "held"
                  ? null
                  : holdReason({
                      enabled,
                      seller,
                      onboardingPending: steps.some(
                        (s) => s.id === "onboarding" && s.state === "pending",
                      ),
                      loose: loose.length,
                      day,
                    }),
            }
          : null,
        unknown,
        flagged: unknown || (active && alertDue(startedAt, steps, now)),
        contacts: [
          ...row.contacts.map((c) => ({ ...c, manual: true })),
          ...(row.reading?.contacts ?? [])
            .filter((c) => !byHand.has(c.id))
            .map((c) => ({ ...c, manual: false })),
        ],
        loose,
        readAt: isoOrNull(row.readAt),
      }]
    })
    const lastFirst = (a: NewClient, b: NewClient) =>
      (b.finishedAt ?? b.startedAt).localeCompare(a.finishedAt ?? a.startedAt)
    return {
      active: list.filter((c) => c.status === "active").sort(byUrgency),
      finished: list.filter((c) => c.status === "finished").sort(lastFirst),
      others: list.filter((c) => c.status === "dismissed" || c.status === "gone").sort(lastFirst),
      available: rows
        .filter((r) => r.status === "known" || r.status === "dismissed")
        .map((r) => ({ id: r.ghlLocationId, name: r.name }))
        .sort((a, b) => a.name.localeCompare(b.name, "es")),
      settings,
      scannedAt: isoOrNull(settings.scannedAt),
      alertsEnabled: enabled,
      error: null,
    }
  } catch (error) {
    if (!isMissingTable(error)) throw error
    return { ...empty, error: "Faltan las tablas en Neon: corre pnpm db:push." }
  }
}

/* ------------------------------------------------------- pendientes */

/**
 * Los pendientes en crudo. Repartirlos en columnas es cosa de `boardColumns`,
 * que corre en el navegador para que marcar y agregar los mueva al instante.
 */
export async function listPendings(): Promise<Pending[]> {
  if (!db) return demo.pendings
  const rows = await db.select().from(schema.pendings)
  // Uno del tablero que se borró en el panel deja su fila para que la
  // siguiente sincronización no lo vuelva a crear.
  return rows.filter((r) => !r.board?.deleted) as Pending[]
}

/* ------------------------------------------- contactos de Lezgo Suite */

/** GHL entrega `contactName` en minúsculas; el nombre se arma de sus partes. */
export function contactDisplayName(c: GhlContact) {
  const name = [c.firstName, c.lastName].filter(Boolean).join(" ").trim()
  return name || c.companyName?.trim() || c.email || c.phone || c.id
}

function toContactOption(c: GhlContact): ImplementationContact {
  return {
    id: c.id,
    name: contactDisplayName(c),
    email: c.email ?? null,
    phone: c.phone ?? null,
  }
}

/**
 * Contactos de la subcuenta Lezgo Suite. Sin texto se ofrecen los clientes
 * del panel —ya son contactos de Lezgo Suite y son los probables—; con texto
 * se busca en GHL, que tiene miles.
 */
export async function searchLezgoContacts(query: string): Promise<{
  options: ImplementationContact[]
  error: string | null
}> {
  const q = query.trim()
  if (!q) {
    const clients = await listClients()
    return {
      options: clients
        .filter((c) => !c.orphaned)
        .map((c) => ({
          id: c.ghlContactId,
          name: c.contactName,
          email: c.email,
          phone: c.phone,
        })),
      error: null,
    }
  }
  if (!lezgoSuiteEnabled()) {
    return { options: [], error: "Falta GHL_LEZGO_SUITE_TOKEN" }
  }
  try {
    const { contacts } = await lezgoSuite.searchContacts({
      query: q,
      pageLimit: 20,
    })
    return { options: contacts.map(toContactOption), error: null }
  } catch (error) {
    console.error("GHL no respondió", error)
    return { options: [], error: "GoHighLevel no respondió" }
  }
}

/** Lee un contacto de Lezgo Suite; `null` si no existe o GHL no responde. */
export async function getLezgoContact(
  id: string,
): Promise<ImplementationContact | null> {
  if (!lezgoSuiteEnabled()) return null
  try {
    const { contact } = await lezgoSuite.getContact(id)
    return contact ? toContactOption(contact) : null
  } catch (error) {
    console.error("GHL no respondió", error)
    return null
  }
}

/**
 * El tipo de cambio es un supuesto, no un dato medido. Sin él, las facturas
 * en USD se muestran en su moneda y quedan fuera de los totales.
 */
export function usdToMxnRate(): number | null {
  const raw = process.env.STRIPE_FX_USD_MXN
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/**
 * La moneda en la que el panel suma. Stripe factura sobre todo en MXN; los
 * datos de Neon y del demo son enteramente USD, y sumarlos en su propia
 * moneda no mezcla nada. La base sigue a la fuente para que ningún KPI
 * dependa de un tipo de cambio que nadie configuró.
 */
export function baseCurrency(): Currency {
  return process.env.STRIPE_SECRET_KEY ? "mxn" : "usd"
}

/* ------------------------------------------------------ Stripe (cacheado) */

/**
 * La cartera de suscripciones. Cambia cuando alguien contrata o cancela:
 * una hora de caché, y el botón "Actualizar" la tira antes si urge.
 */
const cachedPortfolio = unstable_cache(
  () => listPortfolioSubscriptions(),
  ["stripe-portfolio-v3"],
  { revalidate: 3600, tags: ["stripe"] },
)

/**
 * Centavos en moneda base, o `null` si no hay ninguna suscripción activa o
 * si ninguna se puede convertir. `unconverted` separa ambos casos: sin él,
 * un cliente con todo cancelado se confunde con uno que cobra en una moneda
 * que no sabemos convertir.
 */
function mrrOf(
  subs: { amount: number; currency: Currency }[],
  base: Currency,
  fx: number | null,
) {
  let total: number | null = null
  let unconverted = 0
  for (const s of subs) {
    const v =
      base === "mxn"
        ? toMxn(s.amount, s.currency, fx)
        : s.currency === "usd"
          ? s.amount
          : null
    if (v === null) {
      unconverted += 1
      continue
    }
    total = (total ?? 0) + v
  }
  return { total, unconverted }
}

async function portfolioOrNull(): Promise<{
  list: PortfolioSubscription[]
  error: string | null
}> {
  if (!stripeEnabled()) return { list: [], error: "Falta STRIPE_SECRET_KEY" }
  try {
    return { list: await cachedPortfolio(), error: null }
  } catch (error) {
    console.error("Stripe no respondió", error)
    return { list: [], error: "Stripe no respondió" }
  }
}

/**
 * Suscripciones que nadie tiene todavía. El desplegable recibe una primera
 * página —las vivas arriba— y lo demás se busca contra el servidor conforme
 * se escribe: por cliente de Stripe, correo, producto, subcuenta o id.
 */
export async function listSubscriptionOptions(query = "", limit = 25) {
  const [{ list, error }, links] = await Promise.all([
    portfolioOrNull(),
    listSubscriptionLinks(),
  ])
  const linked = new Set(links.map((l) => l.stripeSubscriptionId))
  const base = baseCurrency()
  const fx = usdToMxnRate()
  // Sin acentos en ambos lados: quien busca "duran" espera ver "Durán".
  const plano = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
  const q = plano(query.trim())

  const libres = list.filter(
    (s) =>
      !linked.has(s.id) &&
      (!q ||
        plano(s.customerName).includes(q) ||
        plano(s.email ?? "").includes(q) ||
        plano(s.label).includes(q) ||
        plano(s.locationName ?? "").includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.customerId.toLowerCase().includes(q)),
  )
  const options: SubscriptionOption[] = libres
    .sort(
      (a, b) =>
        Number(isLive(b.status)) - Number(isLive(a.status)) ||
        a.customerName.localeCompare(b.customerName, "es") ||
        b.createdAt.localeCompare(a.createdAt),
    )
    .map((s) => ({
      id: s.id,
      customerId: s.customerId,
      customerName: s.customerName,
      email: s.email,
      label: s.label,
      locationName: s.locationName,
      status: s.status,
      mrr: mrrOf(s.amounts, base, fx).total,
    }))
  return { options: options.slice(0, limit), total: libres.length, error }
}

/** Quién cobró en 12 meses, por `cus_`. Una hora, como la cartera. */
const cachedChargeAccounts = unstable_cache(
  () => listChargingCustomers(),
  ["stripe-charge-accounts-v1"],
  { revalidate: 3600, tags: ["stripe"] },
)

async function chargeAccountsOrNull(): Promise<{
  list: ChargeAccount[]
  error: string | null
}> {
  if (!stripeEnabled()) return { list: [], error: "Falta STRIPE_SECRET_KEY" }
  try {
    return { list: await cachedChargeAccounts(), error: null }
  } catch (error) {
    console.error("Stripe no respondió", error)
    return { list: [], error: "Stripe no respondió" }
  }
}

/**
 * Cuentas de cobro que nadie tiene, las que más cobraron arriba. No se
 * ofrecen las que ya se atribuyen solas por sus suscripciones: enlazarlas
 * no cambiaría nada.
 */
export async function listChargeAccountOptions(query = "", limit = 25) {
  const [{ list, error }, customerLinks, subscriptionLinks] = await Promise.all([
    chargeAccountsOrNull(),
    listCustomerLinks(),
    listSubscriptionLinks(),
  ])
  const tomados = new Set(customerLinks.map((l) => l.stripeCustomerId))
  const { byCustomer } = attribution(subscriptionLinks)
  const plano = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
  const q = plano(query.trim())
  const libres = list.filter(
    (a) =>
      !tomados.has(a.id) &&
      !byCustomer.has(a.id) &&
      (!q ||
        plano(a.name).includes(q) ||
        plano(a.email ?? "").includes(q) ||
        a.id.toLowerCase().includes(q)),
  )
  const options = libres.sort(
    (a, b) =>
      (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || b.charges - a.charges,
  )
  return { options: options.slice(0, limit), total: libres.length, error }
}

/* ---------------------------------------------------------- GHL locations */

const cachedLocations = unstable_cache(
  async () => {
    const all = await ghl.listAllLocations()
    return all.map((l) => ({
      id: l.id,
      name: l.name.trim(),
      email: l.email ?? null,
    }))
  },
  ["ghl-locations"],
  { revalidate: 3600, tags: ["ghl-locations"] },
)

export async function listLocationOptions(): Promise<{
  options: LocationOption[]
  error: string | null
}> {
  if (!ghl.isConfigured) return { options: [], error: "Falta GHL_API_KEY" }
  try {
    const options = await cachedLocations()
    return {
      options: options.sort((a, b) => a.name.localeCompare(b.name, "es")),
      error: null,
    }
  } catch (error) {
    console.error("GHL no respondió", error)
    return { options: [], error: "GoHighLevel no respondió" }
  }
}

/**
 * Subcuentas que nadie tiene. El desplegable no ofrece lo que ya es de otro
 * ni lo que el cliente ya tiene: el error "esa subcuenta ya es de X" solo
 * debería aparecer en una carrera entre dos pestañas.
 */
export async function listFreeLocationOptions() {
  const [{ options, error }, links] = await Promise.all([
    listLocationOptions(),
    listLocationLinks(),
  ])
  const tomadas = new Set(links.map((l) => l.ghlLocationId))
  return { options: options.filter((l) => !tomadas.has(l.id)), error }
}

/* ----------------------------------------------------------------- vistas */

export async function listClientRows(): Promise<ClientRow[]> {
  const [clients, links, locationLinks, { list: portfolio }, { options: locations }] =
    await Promise.all([
      listClients(),
      listSubscriptionLinks(),
      listLocationLinks(),
      portfolioOrNull(),
      listLocationOptions(),
    ])
  const base = baseCurrency()
  const fx = usdToMxnRate()
  const subById = new Map(portfolio.map((s) => [s.id, s]))
  const locationById = new Map(locations.map((l) => [l.id, l.name]))
  const linksByClient = new Map<string, SubscriptionLink[]>()
  for (const l of links) {
    linksByClient.set(l.clientId, [...(linksByClient.get(l.clientId) ?? []), l])
  }
  const locationsByClient = new Map<string, string[]>()
  for (const l of locationLinks) {
    const name = locationById.get(l.ghlLocationId) ?? l.ghlLocationId
    locationsByClient.set(l.clientId, [
      ...(locationsByClient.get(l.clientId) ?? []),
      name,
    ])
  }

  return clients.map((c) => {
    const mine = linksByClient.get(c.id) ?? []
    const subs = mine.flatMap(
      (l) => subById.get(l.stripeSubscriptionId)?.amounts ?? [],
    )
    const { total, unconverted } = mrrOf(subs, base, fx)
    const lines = mine.flatMap(
      (l) => subById.get(l.stripeSubscriptionId)?.plan ?? [],
    )
    return {
      ...c,
      locationNames: (locationsByClient.get(c.id) ?? []).sort((a, b) =>
        a.localeCompare(b, "es"),
      ),
      subscriptionCount: mine.length,
      mrr: total,
      unconvertedSubs: unconverted,
      account: resolveAccount(c, lines),
    }
  })
}

/** Cuánto historial se mira para decir desde cuándo está así una subcuenta. */
const USAGE_HISTORY_DAYS = 120

/**
 * El uso de cada subcuenta enlazada, con su cliente. Sale de la foto diaria
 * de Neon (`src/lib/clients/usage-sync.ts`), nunca de GHL en vivo: leer la
 * cartera tarda cerca de un minuto. `rows` es lo que da `listClientRows()`.
 */
export async function getUsageBoard(rows: ClientRow[]): Promise<UsageBoard> {
  const [links, { options: locations }, subLinks, { list: portfolio }] = await Promise.all([
    listLocationLinks(),
    listLocationOptions(),
    listSubscriptionLinks(),
    portfolioOrNull(),
  ])
  const payments = paymentByLocation(subLinks, links, portfolio)

  type Snapshot = { ghlLocationId: string; day: string; readAt: string; reading: UsageReading }
  let latest = new Map<string, Snapshot>()
  const history = new Map<string, { day: string; status: UsageStatus }[]>()
  let error: string | null = null
  if (db) {
    const table = schema.locationUsageSnapshots
    try {
      const since = mexicoDay(Date.now() - USAGE_HISTORY_DAYS * 86_400_000)
      const [last, past] = await Promise.all([
        latestSnapshots(),
        db
          .select({ id: table.ghlLocationId, day: table.day, status: table.status })
          .from(table)
          .where(gte(table.day, since))
          .orderBy(desc(table.day)),
      ])
      latest = last
      for (const { id, day, status } of past) {
        history.set(id, [...(history.get(id) ?? []), { day, status }])
      }
    } catch (e) {
      if (!isMissingTable(e)) throw e
      error =
        "Falta la tabla de uso en Neon. Corre pnpm db:push en una terminal y después Actualizar uso."
    }
  } else {
    const readAt = new Date().toISOString()
    for (const [id, reading] of Object.entries(usageReadings())) {
      latest.set(id, { ghlLocationId: id, day: mexicoDay(), readAt, reading })
    }
  }

  const clientById = new Map(rows.map((c) => [c.id, c]))
  const nameById = new Map(locations.map((l) => [l.id, l.name]))
  return {
    error,
    readAt: [...latest.values()].map((s) => s.readAt).sort().at(-1) ?? null,
    rows: links.flatMap((l) => {
      const client = clientById.get(l.clientId)
      if (!client) return []
      const snapshot = latest.get(l.ghlLocationId)
      const usage = snapshot
        ? classifyUsage(
            snapshot.reading,
            { ...client, payment: payments.get(l.ghlLocationId) },
            snapshot.day,
          )
        : null
      const past = history.get(l.ghlLocationId) ?? []
      return [
        {
          locationId: l.ghlLocationId,
          locationName: nameById.get(l.ghlLocationId) ?? l.ghlLocationId,
          clientId: client.id,
          clientName: client.name,
          clientSlug: client.slug,
          clientLocations: client.locationNames.length,
          orphaned: client.orphaned,
          mrr: client.mrr,
          usage,
          // Si la regla cambió desde esa foto, su historial ya no explica el estado.
          since: usage && past[0]?.status === usage.status ? statusSince(past) : null,
          lastLeadAt: snapshot?.reading.lastLeadAt ?? null,
          lastMessageAt: snapshot?.reading.lastMessageAt ?? null,
          messages30: snapshot?.reading.messages30 ?? 0,
          readAt: snapshot?.readAt ?? null,
        },
      ]
    }),
  }
}

/**
 * Todas las subcuentas de la agencia, con lo que dice si se pueden borrar. La
 * lectura de GHL sale de Neon (`src/lib/cleanup/sync.ts`); las suscripciones,
 * los clientes y los pendientes son los de hoy.
 */
export async function getCleanupBoard(now = new Date()): Promise<CleanupBoard> {
  const internalIds = new Set([
    LEZGO_SUITE_LOCATION_ID,
    OPERACIONES_LOCATION_ID,
    LEZGO_IA_LOCATION_ID,
  ])
  const toRow = (
    input: CleanupInput,
    portfolio: PortfolioSubscription[] | null,
    extra: Pick<CleanupRow, "client" | "decision" | "note">,
  ): CleanupRow => ({
    ...classifyCleanup(input, { portfolio, internalIds, now }),
    id: input.id,
    name: input.name,
    contacts: input.reading?.contacts ?? null,
    inactive: input.reading?.access === "inactive",
    lastActivityAt: lastActivity(input.reading),
    ...extra,
  })

  if (!db) {
    return {
      readAt: now.toISOString(),
      warnings: [],
      rows: demoCleanup(now).map((i) =>
        toRow(i, [], { client: i.client && { ...i.client, slug: "" }, decision: null, note: null }),
      ),
    }
  }

  const table = schema.locationCleanup
  let saved: (typeof table.$inferSelect)[]
  try {
    saved = await db.select().from(table).where(eq(table.gone, false))
  } catch (error) {
    if (!isMissingTable(error)) throw error
    return {
      rows: [],
      readAt: null,
      warnings: ["Falta la tabla de limpieza en Neon: aplica drizzle/limpieza.sql."],
    }
  }
  const [clients, links, subLinks, { list, error: stripeError }, pendings, implementations, fresh] =
    await Promise.all([
      listClients(),
      listLocationLinks(),
      listSubscriptionLinks(),
      portfolioOrNull(),
      listPendings(),
      db
        .select({ id: schema.implementations.ghlLocationId, stage: schema.implementations.stage })
        .from(schema.implementations),
      db
        .select({ id: schema.newClients.ghlLocationId })
        .from(schema.newClients)
        .where(eq(schema.newClients.status, "active")),
    ])
  // Sin Stripe no se puede decir que nadie la paga: nada sale como borrable.
  const portfolio = stripeError || !stripeEnabled() ? null : list
  const payments = paymentByLocation(subLinks, links, list)
  const clientById = new Map(clients.map((c) => [c.id, c]))
  const ownerOf = new Map(links.map((l) => [l.ghlLocationId, clientById.get(l.clientId)]))
  const onboarding = new Set(fresh.map((f) => f.id))

  return {
    readAt: saved.flatMap((r) => (r.readAt ? [isoOf(r.readAt)] : [])).sort().at(-1) ?? null,
    warnings: portfolio
      ? []
      : ["No se pudo leer Stripe. Hasta que responda, ninguna subcuenta sale como borrable."],
    rows: saved
      .map((r) => {
        const id = r.ghlLocationId
        const c = ownerOf.get(id)
        const client = c ? { name: c.name, slug: c.slug, orphaned: c.orphaned } : null
        return toRow(
          {
            id,
            name: r.name,
            dateAdded: r.dateAdded && isoOf(r.dateAdded),
            reading: r.reading,
            readAt: r.readAt && isoOf(r.readAt),
            client,
            payment: payments.get(id) ?? null,
            onboarding: onboarding.has(id),
            openPendings: pendings.filter((p) => p.ghlLocationId === id && !p.done).length,
            openImplementations: implementations.filter((i) => i.id === id && i.stage !== "live")
              .length,
          },
          portfolio,
          { client, decision: r.decision, note: r.note },
        )
      })
      .sort((a, b) => a.name.localeCompare(b.name, "es")),
  }
}

/**
 * Cuánto dura vivo un envío: 28 días para su resultado y 30 de descanso. Un
 * descarte dura 60, así que con esto alcanza para los dos.
 */
const ACTION_DAYS = 62
/** Los primeros días de un cliente no se le pide ordenar nada. */
const RAMP_DAYS = 45

/**
 * Qué recomendarle a cada cliente. Sale de la foto diaria de Neon y de la
 * última revisión de Claude; los hallazgos, las tandas y los resultados se
 * deducen aquí en cada lectura. `rows` es lo que da `listClientRows()`.
 */
/** De quién son las conversaciones que citó Claude, primero las que tienen nombre. */
function citedBy(review: { sample: SampleRef[] }, signal: ReviewSignal): Example[] {
  const cited = new Map<string, Example>()
  for (const { conversationId, contactId, name } of review.sample) {
    if (!contactId || !signal.conversationIds.includes(conversationId)) continue
    cited.set(contactId, { contactId, name: name ?? null })
  }
  return [...cited.values()].sort(byQuality)
}

export async function getMaintenanceBoard(rows: ClientRow[]): Promise<MaintenanceBoard> {
  const empty = { rows: [], readAt: null, unread: [] }
  if (!db) return { ...empty, error: "Mantenimiento necesita la base de datos y GoHighLevel." }
  const database = db
  const today = mexicoDay()
  const snapshots = schema.locationMaintenanceSnapshots
  const reviews = schema.maintenanceReviews
  const actionsTable = schema.maintenanceActions

  const load = () =>
    Promise.all([
      getUsageBoard(rows),
      listImplementations(),
      latestMaintenance(),
      database
        .select({
          id: snapshots.ghlLocationId,
          day: snapshots.day,
          dnd: sql<number | null>`(${snapshots.reading}->>'dnd')::int`,
        })
        .from(snapshots)
        .where(gte(snapshots.day, shiftDay(today, -(ACTION_DAYS + 37)))),
      database.select().from(reviews).where(gte(reviews.day, shiftDay(today, -ACTION_DAYS))),
      database
        .select()
        .from(actionsTable)
        .where(
          and(
            gte(actionsTable.createdAt, `${shiftDay(today, -ACTION_DAYS)}T00:00:00Z`),
            isNull(actionsTable.undoneAt),
          ),
        ),
    ])
  let data: Awaited<ReturnType<typeof load>>
  try {
    data = await load()
  } catch (e) {
    if (!isMissingTable(e)) throw e
    return { ...empty, error: "Faltan las tablas de Mantenimiento en Neon." }
  }
  const [usage, implementations, latest, dnds, allReviews, allActions] = data

  const followed = [
    ...new Set(allActions.filter((a) => a.kind === "sent").map((a) => a.ghlLocationId)),
  ]
  const history = followed.length
    ? await database
        .select()
        .from(snapshots)
        .where(
          and(
            inArray(snapshots.ghlLocationId, followed),
            gte(snapshots.day, shiftDay(today, -ACTION_DAYS)),
          ),
        )
    : []

  /** `dnd` de hace unos 30 días: la foto más cercana de esa semana. */
  const dndBefore = (id: string, day: string) =>
    dnds
      .filter((d) => d.id === id && d.day <= shiftDay(day, -30) && d.day >= shiftDay(day, -37))
      .sort((a, b) => b.day.localeCompare(a.day))
      .find((d) => d.dnd !== null)?.dnd ?? null
  const contextOf = (id: string, day: string, usOnly: boolean): SignalContext => ({
    usOnly,
    dnd30DaysAgo: dndBefore(id, day),
    today: day,
    implementations: implementations
      .filter((i) => i.ghlLocationId === id)
      .map((i) => ({
        name: i.name,
        stage: i.stage,
        updatedAt: i.updatedAt,
        doneItems: i.checklist.filter((p) => p.done).map((p) => p.label),
      })),
  })
  const done = allReviews
    .filter((r) => r.reviewedAt !== null)
    .sort((a, b) => b.day.localeCompare(a.day))
  const actions = allActions.map(({ ghlLocationId, clientId, ...a }) => ({
    clientId,
    action: { ...a, locationId: ghlLocationId } satisfies Action,
  }))

  const followUpOf = (action: Action): FollowUp => {
    if (action.kind === "dismissed") return { action, outcome: "waiting", at: null }
    const days: SignalDay[] = action.signal.startsWith("X")
      ? done
          .filter((r) => r.ghlLocationId === action.locationId)
          .map((r) => reviewDay(action.condition, r))
      : history.flatMap((h) =>
          h.ghlLocationId === action.locationId && h.reading.access === "ok"
            ? [signalDay(action, h.reading, contextOf(h.ghlLocationId, h.day, false))]
            : [],
        )
    const last = days.filter((d) => d.judged).sort((a, b) => a.day.localeCompare(b.day)).at(-1)
    const now = last && last.day > mexicoDay(action.createdAt) ? (last.finding?.value ?? null) : null
    return { action, ...outcomeOf(action, days, today), now }
  }

  const unread: string[] = []
  const board = rows.flatMap((client): MaintenanceRow[] => {
    if (client.orphaned) return []
    const row: MaintenanceRow = {
      clientId: client.id,
      clientName: client.name,
      clientSlug: client.slug,
      mrr: client.mrr,
      locations: [],
      many: usage.rows.filter((u) => u.clientId === client.id).length > 1,
      chatUrl: ghlContactUrl(LEZGO_SUITE_LOCATION_ID, client.id),
      batch: [],
      nextAt: null,
      paragraphs: {},
      ours: [],
      all: [],
      notes: {},
      followUps: actions.filter((a) => a.clientId === client.id).map((a) => followUpOf(a.action)),
    }
    const ramp = daysBetween(client.wonAt, today) < RAMP_DAYS
    /** Lo que se puede decir hoy: una lectura vieja no va en un mensaje. */
    const current = new Set<string>()
    for (const location of usage.rows.filter((u) => u.clientId === client.id)) {
      const snapshot = latest.get(location.locationId)
      if (!snapshot || snapshot.reading.access !== "ok") {
        unread.push(location.locationName)
        continue
      }
      const { reading } = snapshot
      const usOnly = ramp || location.usage?.status === "zombie"
      const { findings, insufficient } = evaluate(
        reading,
        contextOf(location.locationId, snapshot.day, usOnly),
      )
      const review = done.find(
        (r) => r.ghlLocationId === location.locationId && isFresh(r.day, today),
      )
      const seen = review ? reviewFindings(review.signals, review.sample.length, review.day) : []
      const located = [...findings, ...seen.filter((f) => !usOnly || f.audience === "us")].map(
        (f): LocatedFinding => ({
          ...f,
          locationId: location.locationId,
          locationName: location.locationName,
          examples: f.signal.startsWith("X")
            ? citedBy(review!, review!.signals.find((s) => s.id === f.signal)!)
            : examplesOf(f.condition, reading, LIMITS.T3.replies),
        }),
      )
      row.all.push(...located)
      for (const f of located) {
        const key = findingKey(f)
        const text = review?.paragraphs[f.condition]
        if (text) row.paragraphs[key] = text
        const signal = review?.signals.find((s) => s.id === f.signal)
        if (signal?.note) row.notes[key] = signal.note
      }
      const stale = daysBetween(snapshot.day, today) > 1
      if (!stale) current.add(location.locationId)
      row.locations.push({
        staleDay: stale ? snapshot.day : null,
        id: location.locationId,
        name: location.locationName,
        onlyWhatsappApi: reading.messages.whatsappApi > 0 && reading.messages.otherChannels === 0,
        partial: reading.partial,
        insufficient,
        summary: review?.summary ?? null,
        reviewedDay: review?.day ?? null,
        observations: (review?.signals ?? []).flatMap((s) =>
          s.id === "nota" ? [{ text: s.note, examples: citedBy(review!, s) }] : [],
        ),
      })
    }
    row.all.sort(byImportance)
    Object.assign(row, pickBatch(row.all.filter((f) => current.has(f.locationId)), row.followUps, today))
    const mine = row.followUps.map((f) => f.action)
    row.ours = row.all.filter((f) => f.audience === "us" && !isDismissed(f, mine, today))
    return row.locations.length > 0 || row.followUps.length > 0 ? [row] : []
  })

  const top = (r: MaintenanceRow) => Math.max(0, ...[...r.batch, ...r.ours].map(points))
  return {
    rows: board.sort(
      (a, b) =>
        top(b) - top(a) ||
        (b.mrr ?? 0) - (a.mrr ?? 0) ||
        a.clientName.localeCompare(b.clientName, "es"),
    ),
    readAt: [...latest.values()].map((s) => s.readAt).sort().at(-1) ?? null,
    unread,
    error: null,
  }
}

/** Las subcuentas que hoy le tocan a la revisión de Claude, en orden. */
export async function listReviewQueue() {
  if (!db) return { queue: [] }
  const today = mexicoDay()
  const rows = await listClientRows()
  const reviews = schema.maintenanceReviews
  const snapshots = schema.locationMaintenanceSnapshots
  const [usage, latest, reviewed] = await Promise.all([
    getUsageBoard(rows),
    latestMaintenance(),
    // La última revisión terminada y la lectura de ese mismo día.
    db
      .selectDistinctOn([reviews.ghlLocationId], {
        id: reviews.ghlLocationId,
        day: reviews.day,
        reading: snapshots.reading,
      })
      .from(reviews)
      .leftJoin(
        snapshots,
        and(eq(snapshots.ghlLocationId, reviews.ghlLocationId), eq(snapshots.day, reviews.day)),
      )
      .where(isNotNull(reviews.reviewedAt))
      .orderBy(reviews.ghlLocationId, desc(reviews.day)),
  ])
  const wonAt = new Map(rows.map((r) => [r.id, r.wonAt]))
  const live = usage.rows.flatMap((u) => {
    const reading = latest.get(u.locationId)?.reading
    if (u.orphaned || reading?.access !== "ok") return []
    const last = reviewed.find((r) => r.id === u.locationId)
    const ramp = daysBetween(wonAt.get(u.clientId)!, today) < RAMP_DAYS
    // Sin la lectura de aquel día no se sabe qué es nuevo: espera su turno.
    const before =
      last?.reading?.access === "ok" ? criticalConditions(last.reading, last.day) : null
    return {
      name: u.locationName,
      client: u.clientName,
      locationId: u.locationId,
      reviewedDay: last?.day ?? null,
      // En arranque no se le recomienda nada, así que no se adelanta.
      newCritical:
        !ramp &&
        (!last || before !== null) &&
        criticalConditions(reading, today).some((c) => !before?.includes(c)),
      zombie: u.usage?.status === "zombie",
      ramp,
      automatic: reading.messages.outbound.automatic,
      writers: reading.messages.writers,
    }
  })
  return {
    queue: pickQueue(live, today).map((id) => {
      const a = live.find((l) => l.locationId === id)!
      return {
        subaccountId: id,
        subaccount: a.name,
        client: a.client,
        lastReview: a.reviewedDay,
        newCritical: a.newCritical,
      }
    }),
  }
}

export async function getClientDetail(
  slug: string,
): Promise<ClientDetail | undefined> {
  const client = await getClient(slug)
  if (!client) return undefined

  const [
    opportunities,
    links,
    locationLinks,
    { list: portfolio },
    { options: locations },
    customerLinks,
    { list: chargeAccounts },
  ] =
    await Promise.all([
      db
        ? (db
            .select()
            .from(schema.clientOpportunities)
            .where(eq(schema.clientOpportunities.clientId, client.id))
            .orderBy(desc(schema.clientOpportunities.wonAt)) as Promise<
            ClientOpportunity[]
          >)
        : Promise.resolve(
            demo.clientOpportunities.filter((o) => o.clientId === client.id),
          ),
      listSubscriptionLinks(),
      listLocationLinks(),
      portfolioOrNull(),
      listLocationOptions(),
      listCustomerLinks(),
      chargeAccountsOrNull(),
    ])
  const base = baseCurrency()
  const fx = usdToMxnRate()
  const subById = new Map(portfolio.map((s) => [s.id, s]))
  const accountById = new Map(chargeAccounts.map((a) => [a.id, a]))
  const locationById = new Map(locations.map((l) => [l.id, l]))
  const mine = links.filter((l) => l.clientId === client.id)
  const subscriptionRows = mine
    .map((l) => {
      const s = subById.get(l.stripeSubscriptionId)
      return {
        ...l,
        customerName: s?.customerName ?? l.stripeCustomerId,
        email: s?.email ?? null,
        label: s?.label ?? "Suscripción",
        locationName: s?.locationName ?? null,
        status: s?.status ?? null,
        mrr: s ? mrrOf(s.amounts, base, fx).total : null,
        plan: s?.plan ?? [],
      }
    })
    // Las vivas arriba; entre ellas, la que más pesa.
    .sort(
      (a, b) =>
        Number(b.status !== null && isLive(b.status)) -
          Number(a.status !== null && isLive(a.status)) ||
        (b.mrr ?? 0) - (a.mrr ?? 0),
    )
  return {
    client,
    opportunities,
    subscriptions: subscriptionRows,
    chargeAccounts: customerLinks
      .filter((l) => l.clientId === client.id)
      .map((l) => {
        const a = accountById.get(l.stripeCustomerId)
        return {
          ...l,
          name: a?.name ?? l.stripeCustomerId,
          email: a?.email ?? null,
          charges: a?.charges ?? 0,
          recharges: a?.recharges ?? 0,
          totals: a?.totals ?? {},
          lastAt: a?.lastAt ?? null,
        }
      })
      .sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "")),
    locations: locationLinks
      .filter((l) => l.clientId === client.id)
      .map((l) => {
        const loc = locationById.get(l.ghlLocationId)
        return {
          ...l,
          name: loc?.name ?? l.ghlLocationId,
          email: loc?.email ?? null,
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name, "es")),
    mrr: mrrOf(
      mine.flatMap((l) => subById.get(l.stripeSubscriptionId)?.amounts ?? []),
      base,
      fx,
    ).total,
  }
}

/* ------------------------------------------------------------ facturación */

/** Las filas de Neon y del demo son dólares enteros ligados a un cliente. */
export function rowToInvoice(
  row: InvoiceRow,
  customerName: string,
  base: Currency,
  usdToMxn: number | null,
): Invoice {
  const amount = row.amount * 100
  return {
    ...row,
    amount,
    currency: "usd",
    amountBase:
      base === "usd"
        ? amount
        : usdToMxn === null
          ? null
          : Math.round(amount * usdToMxn),
    customerName,
  }
}

async function neonInvoices(): Promise<{
  invoices: Invoice[]
  source: "neon" | "demo"
}> {
  const [rows, clients] = await Promise.all([
    db
      ? (db.select().from(schema.invoices) as Promise<InvoiceRow[]>)
      : Promise.resolve(demo.invoices),
    listClients(),
  ])
  const nameById = new Map(clients.map((c) => [c.id, c.name]))
  const base = baseCurrency()
  const fx = usdToMxnRate()
  return {
    invoices: rows.map((row) =>
      rowToInvoice(
        row,
        nameById.get(row.clientId) ?? "Cliente desconocido",
        base,
        fx,
      ),
    ),
    source: db ? "neon" : "demo",
  }
}

/**
 * Cinco minutos es el trato: suficiente para que el equipo refresque la vista
 * sin gastar cuota, poco para que nadie tome una decisión de cobranza con
 * datos de ayer. El botón "Actualizar" invalida el tag cuando urge.
 *
 * Los pares llegan como argumento —y no se leen adentro— porque
 * `unstable_cache` construye la llave con los argumentos: si cambia el mapeo
 * de clientes, la entrada vieja deja de usarse sola.
 */
const cachedStripeInvoices = unstable_cache(
  async (
    usdToMxn: number | null,
    links: SubscriptionLink[],
    customerLinks: CustomerLink[],
  ) => {
    const { clientFor } = attribution(links, customerLinks)
    const raw = await listRecentInvoices(12)
    return raw
      .map((invoice) => mapInvoice(invoice, usdToMxn, clientFor))
      .filter((i): i is Invoice => i !== null)
  },
  ["stripe-invoices-v3"],
  { revalidate: 300, tags: ["stripe"] },
)

/**
 * Un panel de operaciones que se cae entero porque un proveedor tuvo un mal
 * minuto no sirve. Si Stripe falla, se sirve lo que haya en Neon y la vista
 * avisa que las cifras no están frescas.
 */
export async function getBillingFeed() {
  const usdToMxn = usdToMxnRate()
  const base = baseCurrency()

  if (!stripeEnabled()) {
    const { invoices, source } = await neonInvoices()
    return { invoices, source, stale: false, usdToMxn, baseCurrency: base }
  }

  // Cada factura va con el dueño de su suscripción; la que no trae, con el
  // de su `cus_` (ver `attribution`).
  // Sin `linkedAt` y ordenados: la llave de la caché solo cambia cuando
  // cambia a quién pertenece algo.
  const [subscriptionLinks, customerLinks] = await Promise.all([
    listSubscriptionLinks(),
    listCustomerLinks(),
  ])
  const links = subscriptionLinks
    .map((l) => ({ ...l, linkedAt: "" }))
    .sort((a, b) => a.stripeSubscriptionId.localeCompare(b.stripeSubscriptionId))
  const cuentas = customerLinks
    .map((l) => ({ ...l, linkedAt: "" }))
    .sort((a, b) => a.stripeCustomerId.localeCompare(b.stripeCustomerId))

  try {
    const invoices = await cachedStripeInvoices(usdToMxn, links, cuentas)
    return {
      invoices,
      source: "stripe" as const,
      stale: false,
      usdToMxn,
      baseCurrency: base,
    }
  } catch (error) {
    console.error("Stripe no respondió; se sirve Neon", error)
    const { invoices, source } = await neonInvoices()
    return { invoices, source, stale: true, usdToMxn, baseCurrency: base }
  }
}

export async function listInvoices(): Promise<Invoice[]> {
  return (await getBillingFeed()).invoices
}

/**
 * `updateTag` y no `revalidateTag`: dentro de una Server Action es el que da
 * semántica de leer-lo-que-acabas-de-escribir, así que quien aprieta
 * "Actualizar" ve datos frescos en esa misma respuesta.
 */
export async function refreshBilling() {
  "use server"
  updateTag("stripe")
}

/* ------------------------------------------------------------- Cobranza */

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/** El mes pedido en la URL, o el actual en GMT-6 si no es válido. */
export function cobranzaMonth(value: string | string[] | undefined) {
  return typeof value === "string" && MONTH.test(value) ? value : mexicoMonth()
}

/**
 * Cinco minutos por mes, igual que las facturas. El mes va en la llave: cada
 * mes que alguien abre se cachea por separado, y "Actualizar" los tira todos.
 */
const cachedCobranza = unstable_cache(
  async (month: string) => {
    const range = mexicoMonthRange(month)
    const input = await fetchCobranzaInput(range)
    return {
      items: buildCobranza({ ...input, range, now: new Date() }),
      fetchedAt: new Date().toISOString(),
    }
  },
  ["stripe-cobranza-v2"],
  { revalidate: 300, tags: ["stripe"] },
)

export type CobranzaRow = CobranzaItem & {
  /** El cliente del panel, cuando su suscripción está enlazada. */
  client: { name: string; slug: string } | null
}

export type CobranzaFeed =
  | { status: "ok"; month: string; rows: CobranzaRow[]; fetchedAt: string }
  | { status: "off" | "error"; month: string; rows: []; fetchedAt: null }

/**
 * La cobranza de un mes, con cada renglón ligado a su cliente del panel
 * cuando hay enlace. Sin Stripe no hay de dónde leerla: la vista lo dice en
 * vez de inventar renglones.
 */
export async function getCobranza(month: string): Promise<CobranzaFeed> {
  if (!stripeEnabled()) return { status: "off", month, rows: [], fetchedAt: null }
  try {
    const [{ items, fetchedAt }, links, customerLinks, clients] = await Promise.all([
      cachedCobranza(month),
      listSubscriptionLinks(),
      listCustomerLinks(),
      listClients(),
    ])
    const { clientFor } = attribution(links, customerLinks)
    const byId = new Map(clients.map((c) => [c.id, c]))
    const rows = items.map((item) => {
      const clientId = clientFor(item.subscriptionId, item.customerId)
      const c = clientId ? byId.get(clientId) : undefined
      return { ...item, client: c ? { name: c.name, slug: c.slug } : null }
    })
    return { status: "ok", month, rows, fetchedAt }
  } catch (error) {
    console.error("Stripe no respondió; sin cobranza", error)
    return { status: "error", month, rows: [], fetchedAt: null }
  }
}

export async function listActivity(limit = 10): Promise<ActivityEvent[]> {
  if (!db) return demo.activity.slice(0, limit)
  return (await db
    .select()
    .from(schema.activity)
    .orderBy(desc(schema.activity.at))
    .limit(limit)) as ActivityEvent[]
}

/**
 * Las dos series del tablero. Con Stripe salen de las facturas pagadas y de
 * las fechas de alta y cancelación de cada suscripción; sin Stripe no hay
 * historia que contar y se dice así, en vez de dibujar la serie de ejemplo
 * junto a cifras reales.
 */
const cachedSeries = unstable_cache(
  async (fx: number | null, base: Currency) => {
    const since = Math.floor(Date.now() / 1000) - 13 * 31 * 24 * 60 * 60
    const [invoicesRaw, subs, charges, intents] = await Promise.all([
      listRecentInvoices(13),
      listAllSubscriptions(),
      listChargesSince(since),
      listInvoiceIntents(since),
    ])
    // Misma regla que la vista de facturación: facturas pagadas más cargos
    // que no pagaron una factura (recargas, SPEI, links de pago).
    const entries = collectedEntries(invoicesRaw, charges, intents).map((e) => ({
      day: e.day,
      amountBase:
        base === "mxn"
          ? toMxn(e.amount, e.currency, fx)
          : e.currency === "usd"
            ? e.amount
            : null,
    }))

    const spans = subs
      // Una suscripción que nunca llegó a cobrarse no es un alta.
      .filter((s) => s.status !== "incomplete_expired")
      .map((s) => {
        const amounts = monthlyAmounts(s)
        const total = amounts.reduce<number | null>((acc, a) => {
          const v =
            base === "mxn"
              ? toMxn(a.amount, a.currency, fx)
              : a.currency === "usd"
                ? a.amount
                : null
          return v === null ? acc : (acc ?? 0) + v
        }, null)
        return {
          id: s.id,
          replaces: replacedIn(s.metadata),
          createdAt: dayFromEpoch(s.created),
          canceledAt: s.canceled_at ? dayFromEpoch(s.canceled_at) : null,
          amountBase: amounts.length === 0 ? 0 : total,
        }
      })

    return {
      collected: monthlyCollectedEntries(entries, 12),
      movement: monthlyMovement(mergeReplacements(spans), 12),
    }
  },
  ["stripe-series-v3"],
  { revalidate: 300, tags: ["stripe"] },
)

export type RevenueSeries = {
  collected: CollectedPoint[]
  movement: MovementPoint[]
  source: "stripe" | "none"
  currency: Currency
}

export async function getRevenueSeries(): Promise<RevenueSeries> {
  const base = baseCurrency()
  if (!stripeEnabled()) {
    return { collected: [], movement: [], source: "none", currency: base }
  }
  try {
    const { collected, movement } = await cachedSeries(usdToMxnRate(), base)
    return { collected, movement, source: "stripe", currency: base }
  } catch (error) {
    console.error("Stripe no respondió; sin series", error)
    return { collected: [], movement: [], source: "none", currency: base }
  }
}

/** Everything the dashboard's telemetry band reports, computed once. */
export async function getPortfolioSummary() {
  const [rows, implementations, invoices, series] = await Promise.all([
    listClientRows(),
    listImplementations(),
    listInvoices(),
    getRevenueSeries(),
  ])

  const clients: Client[] = rows
  const active = rows.filter((c) => !c.orphaned)
  // El MRR son las suscripciones activas enlazadas a algún cliente.
  // Sin Stripe no hay fuente: cero y sin variación, en vez de una cifra de
  // ejemplo con aire de real.
  const mrr = active.reduce((sum, c) => sum + (c.mrr ?? 0), 0)

  const fxDefined = usdToMxnRate() !== null
  const outstanding = invoices
    .filter((i) => i.status === "overdue" || i.status === "due")
    .reduce((sum, i) => sum + (i.amountBase ?? 0), 0)

  const overdueCount = invoices.filter((i) => i.status === "overdue").length

  const inFlight = implementations.filter((i) => i.stage !== "live")
  const blocked = implementations.filter((i) => i.blocked)
  const unlinked = active.filter(
    (c) => c.subscriptionCount === 0 || c.locationNames.length === 0,
  )

  return {
    baseCurrency: baseCurrency(),
    clients,
    rows,
    implementations,
    invoices,
    series,
    mrr,
    activeCount: active.length,
    outstanding,
    overdueCount,
    /** Para explicar de dónde sale cada cifra del tablero. */
    subscriptionLinkCount: rows.reduce((sum, c) => sum + c.subscriptionCount, 0),
    orphanedCount: rows.filter((c) => c.orphaned).length,
    unconvertedClients: rows.filter((c) => c.unconvertedSubs > 0).length,
    voidedInvoices: invoices.filter(
      (i) => i.status === "void" || i.status === "uncollectible",
    ).length,
    fxDefined,
    stripeConnected: stripeEnabled(),
    inFlightCount: inFlight.length,
    blockedCount: blocked.length,
    unlinked,
  }
}

/* -------------------------------------------------------------- Lezgo IA */

/**
 * Topes de la carga de Lezgo IA, que hace una llamada por asesor: unas 360
 * con la cartera actual. Dan como máximo 6 × (4 + 1) = 30 a la vez, y
 * `mapLimit` explica por qué sin tope se caen. El de subcuentas va dentro de
 * la función cacheada: `unstable_cache` revalida en segundo plano las entradas
 * viejas, y ahí un tope por fuera no alcanza.
 */
const subaccountSlot = createLimiter(6)
const ADVISORS_AT_ONCE = 4

/** Etiquetas de la caché de Lezgo IA: toda, o la de una sola subcuenta. */
export const LEZGO_IA_TAG = "lezgo-ia"
export const lezgoIaLocationTag = (locationId: string) => `lezgo-ia-${locationId}`

/**
 * Solo lo que usa la subcuenta: esto viaja en los argumentos de la caché, y
 * `unstable_cache` los escribe en el log cuando una revalidación falla.
 */
const cachedLezgoIaLocations = unstable_cache(
  async () =>
    (await ghl.listAllLocations()).flatMap(({ id, companyId, name, city, timezone }) =>
      companyId ? [{ id, companyId, name, city, timezone }] : [],
    ),
  ["lezgo-ia-locations"],
  { revalidate: 3600, tags: ["ghl-locations", LEZGO_IA_TAG] },
)

type LezgoIaLink = {
  location: Awaited<ReturnType<typeof cachedLezgoIaLocations>>[number]
  clientName: string
}

/**
 * Una entrada de caché por subcuenta. Lo que se lanza no se guarda: la que
 * falla se reintenta en la siguiente carga sin releer las demás y, si ya tenía
 * una entrada, la conserva. La llave no ve `readLezgoIaSubaccount`: si cambia
 * lo que devuelve, sube el `-v1`.
 */
const cachedLezgoIaSubaccount = (link: LezgoIaLink) =>
  unstable_cache(
    (l: LezgoIaLink) => subaccountSlot(() => readLezgoIaSubaccount(l)),
    ["lezgo-ia-subaccount-v2"],
    {
      revalidate: 3600,
      tags: ["ghl-locations", LEZGO_IA_TAG, lezgoIaLocationTag(link.location.id)],
    },
  )(link)

async function readLezgoIaSubaccount({ location, clientName }: LezgoIaLink) {
  // En la subcuenta propia el equipo Lezgo no es "staff de paso": son sus asesores.
  const isStaff = location.id === LEZGO_SUITE_LOCATION_ID ? () => false : isLezgoStaff
  try {
    const { users } = await ghl.searchUsers({
      companyId: location.companyId,
      locationId: location.id,
    })
    const live = await readLocationPipeline(
      location.id,
      advisorUsers(users, isStaff).map((u) => u.id),
    )
    const subaccount = toSubaccount({
      location,
      users,
      clientName,
      isStaff,
      ...live,
    })
    return { kind: "live" as const, subaccount }
  } catch (error) {
    // Una subcuenta suspendida o cancelada en GHL no es una falla: se
    // declara por nombre y no ensucia la consola.
    if (isInactiveLocation(error)) return { kind: "inactive" as const, name: location.name }
    throw error
  }
}

/** GHL responde "The location is not active" a una subcuenta desactivada. */
function isInactiveLocation(error: unknown) {
  return error instanceof GhlError && /location is not active/i.test(error.message)
}

/**
 * Lo que solo la app OAuth puede leer de una subcuenta: sus pipelines y
 * cuántas oportunidades abiertas tiene cada asesor (`meta.total` con
 * `limit=1`, una llamada por asesor). Si la app no está o no llega a la
 * subcuenta, `null`: la vista lo declara en vez de mostrar ceros. Un fallo
 * pasajero se lanza: como `null` se quedaría una hora en la caché, sin aviso.
 */
async function readLocationPipeline(locationId: string, advisorIds: string[]) {
  if (!oauthConfigured()) return { pipelines: null, openLeads: null }
  try {
    const client = new GhlClient(await locationToken(locationId), locationId)
    const [{ pipelines }, counts] = await Promise.all([
      client.listPipelines(locationId),
      mapLimit(advisorIds, ADVISORS_AT_ONCE, async (id) => {
        const r = await client.request<{ meta?: { total?: number } }>(
          "/opportunities/search",
          {
            query: {
              location_id: locationId,
              assigned_to: id,
              status: "open",
              limit: 1,
            },
          },
        )
        return [id, r.meta?.total ?? 0] as const
      }),
    ])
    return { pipelines, openLeads: Object.fromEntries(counts) }
  } catch (error) {
    if (isTransientGhlError(error)) throw error
    console.error(`La app OAuth no leyó ${locationId}`, error)
    return { pipelines: null, openLeads: null }
  }
}

/**
 * Subcuentas de Lezgo IA: las de GHL enlazadas a un cliente, con sus
 * usuarios reales como asesores, y lo que el motor y el asistente dejaron en
 * la bitácora. Sin GHL o sin Neon, el demo completo.
 */
export async function getLezgoIaData(): Promise<lezgoIaDemo.LezgoIaData> {
  const demoData: lezgoIaDemo.LezgoIaData = {
    source: "demo",
    now: lezgoIaDemo.DEMO_NOW,
    subaccounts: lezgoIaDemo.subaccounts,
    threads: lezgoIaDemo.threads,
    actions: lezgoIaDemoActions,
    runs: lezgoIaDemo.demoRuns,
    logUnread: false,
    aiSpend: null,
    failed: 0,
    unread: [],
    inactive: [],
  }
  if (!ghl.isConfigured || !db) return demoData

  const [linked, clients] = await Promise.all([
    listLocationLinks(),
    db
      .select({ id: schema.clients.id, name: schema.clients.name })
      .from(schema.clients),
  ])
  const clientById = new Map(clients.map((c) => [c.id, c.name]))
  // La subcuenta propia entra aunque no sea de ningún cliente: es donde el
  // equipo prueba Lezgo IA sobre su propio CRM.
  // También las que se prueban con un suplente, aunque nadie las haya enlazado.
  const extra = [
    ...(lezgoSuiteEnabled() ? [LEZGO_SUITE_LOCATION_ID] : []),
    ...standIns().map((s) => s.locationId),
  ].filter((id) => !linked.some((l) => l.ghlLocationId === id))
  const links = [...linked, ...extra.map((id) => ({ ghlLocationId: id, clientId: "" }))]

  try {
    const locations = await cachedLezgoIaLocations()
    const byId = new Map(locations.map((l) => [l.id, l]))
    const reads = await Promise.all(
      links.map(async (link) => {
        const location = byId.get(link.ghlLocationId)
        if (!location) return null
        try {
          return await cachedLezgoIaSubaccount({
            location,
            clientName:
              clientById.get(link.clientId) ??
              (link.ghlLocationId === LEZGO_SUITE_LOCATION_ID ? "Equipo Lezgo (interna)" : "Sin cliente enlazado"),
          })
        } catch (error) {
          console.error(`GHL no devolvió ${link.ghlLocationId}`, error)
          return { kind: "unread" as const, name: location.name.trim() }
        }
      }),
    )
    const failed = reads.filter((r) => r === null || r.kind === "unread").length
    const unread = reads.flatMap((r) => (r?.kind === "unread" ? [r.name] : []))
    const inactive = reads
      .flatMap((r) => (r?.kind === "inactive" ? [r.name] : []))
      .sort((a, b) => a.localeCompare(b, "es"))
    const subaccounts = reads
      .flatMap((r) => (r?.kind === "live" ? [r.subaccount] : []))
      .sort((a, b) => a.name.localeCompare(b.name, "es"))
    // La configuración no pasa por la caché de GHL: lo guardado se ve al instante.
    const configs = await getLezgoIaConfigs(
      subaccounts.map((s) => ({ locationId: s.id, timezone: s.timezone })),
    )
    const now = new Date()
    const ids = subaccounts.map((s) => s.id)
    const [threads, actions, runs, aiSpend] = await Promise.all([
      getLezgoIaThreads(ids),
      getLezgoIaActions(ids),
      getLezgoIaRuns(ids, now),
      getLezgoIaSpend(),
    ])
    const weekly = weeklySentBySubaccount(threads ?? [], now)
    return {
      source: "ghl",
      now: now.toISOString(),
      subaccounts: subaccounts.map((s) => ({
        ...applyConfig(s, configs.get(s.id)),
        weeklyMessages: weekly.get(s.id) ?? 0,
      })),
      threads: threads ?? [],
      actions,
      runs: runs ?? [],
      logUnread: threads === null || runs === null,
      aiSpend,
      failed,
      unread,
      inactive,
    }
  } catch (error) {
    console.error("GHL no respondió para Lezgo IA", error)
    return demoData
  }
}

/**
 * Configuración guardada de Lezgo IA, una por subcuenta. Solo trae las que
 * tienen fila; a las demás les toca `defaultAccountConfig`. Es la lectura
 * que usa el motor de la IA: con esto y `shouldNotify` decide sin modelo.
 */
export async function getLezgoIaConfigs(
  locations: { locationId: string; timezone?: string }[],
): Promise<Map<string, AccountConfig>> {
  const result = new Map<string, AccountConfig>()
  if (!db || locations.length === 0) return result
  const ids = locations.map((l) => l.locationId)
  const [accounts, advisors] = await Promise.all([
    db
      .select()
      .from(schema.lezgoIaAccounts)
      .where(inArray(schema.lezgoIaAccounts.ghlLocationId, ids)),
    db
      .select()
      .from(schema.lezgoIaAdvisors)
      .where(inArray(schema.lezgoIaAdvisors.ghlLocationId, ids)),
  ])
  const timezoneOf = new Map(locations.map((l) => [l.locationId, l.timezone]))
  for (const row of accounts) {
    result.set(row.ghlLocationId, {
      ...defaultAccountConfig(row.ghlLocationId, timezoneOf.get(row.ghlLocationId)),
      status: row.status as IaStatus,
      settings: row.settings as SettingValues,
      voice: (row.voice as Voice | null) ?? null,
      stageRules: row.stageRules as StoredStageRules,
    })
  }
  for (const row of advisors) {
    const config =
      result.get(row.ghlLocationId) ??
      defaultAccountConfig(row.ghlLocationId, timezoneOf.get(row.ghlLocationId))
    config.advisors[row.ghlUserId] = {
      userId: row.ghlUserId,
      role: row.role === "manager" || row.role === "advisor" ? row.role : null,
      alerts: row.alerts,
      settings: row.settings as SettingValues,
      away:
        row.awayFrom && row.awayTo && row.awayCoverage
          ? { from: row.awayFrom, to: row.awayTo, coverage: row.awayCoverage }
          : null,
    }
    result.set(row.ghlLocationId, config)
  }
  return result
}

/** Una sola subcuenta; sin fila guardada, la configuración por defecto. */
export async function getLezgoIaConfig(
  locationId: string,
  timezone?: string,
): Promise<AccountConfig> {
  const configs = await getLezgoIaConfigs([{ locationId, timezone }])
  return configs.get(locationId) ?? defaultAccountConfig(locationId, timezone)
}

/** Renglones de la bitácora que se leen para la pestaña Conversaciones. */
const MAX_NOTIFICATION_ROWS = 1500

/**
 * Lo que el motor de Lezgo IA mandó (o habría mandado) en estas subcuentas,
 * un hilo por WhatsApp, lo más reciente primero. Si la bitácora no se puede
 * leer, `null`: la vista sigue en pie y lo dice, en vez de parecer vacía.
 *
 * Las corridas se dejan fuera en la consulta: son 168 al día por subcuenta y
 * en una semana sacarían del tope a los mensajes.
 */
export async function getLezgoIaThreads(locationIds: string[]) {
  if (!db || locationIds.length === 0) return []
  try {
    const rows = await db
      .select({
        id: schema.lezgoIaNotifications.id,
        ghlLocationId: schema.lezgoIaNotifications.ghlLocationId,
        runId: schema.lezgoIaNotifications.runId,
        key: schema.lezgoIaNotifications.key,
        kind: schema.lezgoIaNotifications.kind,
        testContactId: schema.lezgoIaNotifications.testContactId,
        recipient: schema.lezgoIaNotifications.recipient,
        recipientName: schema.lezgoIaNotifications.recipientName,
        status: schema.lezgoIaNotifications.status,
        body: schema.lezgoIaNotifications.body,
        error: schema.lezgoIaNotifications.error,
        createdAt: schema.lezgoIaNotifications.createdAt,
      })
      .from(schema.lezgoIaNotifications)
      .where(
        and(
          inArray(schema.lezgoIaNotifications.ghlLocationId, locationIds),
          notInArray(schema.lezgoIaNotifications.kind, ["run", "usage", "webhook", "proposal", "action"]),
        ),
      )
      .orderBy(desc(schema.lezgoIaNotifications.createdAt))
      .limit(MAX_NOTIFICATION_ROWS)
    return threadsFromNotifications(rows)
  } catch (error) {
    console.error("No se leyó la bitácora de Lezgo IA", error)
    return null
  }
}

/**
 * Cómo le va al motor en cada subcuenta: cuántas corridas lleva en 24 h, si
 * falló y qué encontró la última revisión completa. `null` si no se pudo leer.
 */
export async function getLezgoIaRuns(
  locationIds: string[],
  now: Date,
): Promise<AccountRuns[] | null> {
  if (!db || locationIds.length === 0) return []
  const n = schema.lezgoIaNotifications
  const since = new Date(now.getTime() - 86_400_000).toISOString()
  const ofKind = and(inArray(n.ghlLocationId, locationIds), eq(n.kind, "run"))
  try {
    const [totals, fulls, failures] = await Promise.all([
      db
        .select({
          id: n.ghlLocationId,
          ok: sql<number>`count(*) filter (where ${n.status} = 'done' and ${n.createdAt} >= ${since})::int`,
          failed: sql<number>`count(*) filter (where ${n.status} = 'failed' and ${n.createdAt} >= ${since})::int`,
          lastOkAt: sql<string | null>`max(${n.createdAt}) filter (where ${n.status} = 'done')`,
        })
        .from(n)
        .where(ofKind)
        .groupBy(n.ghlLocationId),
      db
        .selectDistinctOn([n.ghlLocationId], {
          id: n.ghlLocationId,
          at: n.createdAt,
          body: n.body,
        })
        .from(n)
        .where(and(ofKind, eq(n.key, "run:full")))
        .orderBy(n.ghlLocationId, desc(n.createdAt)),
      db
        .selectDistinctOn([n.ghlLocationId], {
          id: n.ghlLocationId,
          at: n.createdAt,
          key: n.key,
          error: n.error,
        })
        .from(n)
        .where(and(ofKind, eq(n.status, "failed")))
        .orderBy(n.ghlLocationId, desc(n.createdAt)),
    ])
    const iso = (at: string) => new Date(at).toISOString()
    return totals.map((t) => {
      const full = fulls.find((f) => f.id === t.id)
      const stats = full && parseRunStats(full.body)
      const failure = failures.find((f) => f.id === t.id)
      return {
        subaccountId: t.id,
        ok24h: t.ok,
        failed24h: t.failed,
        lastOkAt: t.lastOkAt && iso(t.lastOkAt),
        lastFailure: failure
          ? {
              at: iso(failure.at),
              pass: failure.key === "fail:quick" ? "quick" : "full",
              error: failure.error ?? "Sin detalle.",
            }
          : null,
        full: full && stats ? { at: iso(full.at), stats } : null,
      }
    })
  } catch (error) {
    console.error("No se leyeron las corridas de Lezgo IA", error)
    return null
  }
}

/**
 * Lo que el asistente de Lezgo IA lleva gastado en Anthropic: la suma de sus
 * renglones `usage`, de todas las subcuentas. Estimación a precio de lista.
 */
export async function getLezgoIaSpend() {
  const empty = { microUsd: 0, calls: 0, unpriced: 0 }
  if (!db) return empty
  try {
    const rows = await db
      .select({ body: schema.lezgoIaNotifications.body })
      .from(schema.lezgoIaNotifications)
      .where(eq(schema.lezgoIaNotifications.kind, "usage"))
    return sumSpend(rows)
  } catch (error) {
    console.error("No se leyó el gasto de Lezgo IA", error)
    return empty
  }
}

/**
 * Cuándo tuvo cada subcuenta su última pasada del motor de ese tipo
 * ("quick" o "full"). El cron reparte con esto: primero la más atrasada.
 */
export async function getLezgoIaLastRuns(pass: "quick" | "full") {
  if (!db) return new Map<string, string>()
  const rows = await db
    .select({
      ghlLocationId: schema.lezgoIaNotifications.ghlLocationId,
      at: max(schema.lezgoIaNotifications.createdAt),
    })
    .from(schema.lezgoIaNotifications)
    .where(
      and(
        eq(schema.lezgoIaNotifications.kind, "run"),
        eq(schema.lezgoIaNotifications.key, `run:${pass}`),
      ),
    )
    .groupBy(schema.lezgoIaNotifications.ghlLocationId)
  return new Map(rows.flatMap((r) => (r.at ? [[r.ghlLocationId, r.at] as const] : [])))
}

/** Las líneas de WhatsApp de Lezgo IA y quién sale por cada una. `null` sin base de datos. */
export async function getLezgoIaDelivery(): Promise<{ lines: Line[]; links: PersonLink[] } | null> {
  if (!db) return null
  const { lezgoIaLines: lines, lezgoIaPeople: people } = schema
  const [lineRows, links] = await Promise.all([
    db
      .select({
        instance: lines.instance,
        phone: lines.phone,
        capacity: lines.capacity,
        active: lines.active,
      })
      .from(lines)
      .orderBy(lines.instance),
    db
      .select({ ghlUserId: people.ghlUserId, contactId: people.contactId, line: people.line })
      .from(people),
  ])
  return { lines: lineRows, links }
}

/**
 * ¿Lezgo IA puede configurarse y correr en esta subcuenta? Las enlazadas a
 * un cliente y la propia de Lezgo Suite. Lo usan las acciones del servidor:
 * el navegador no elige a cuál escribir.
 */
export async function isLezgoIaLocation(locationId: string) {
  if (lezgoSuiteEnabled() && locationId === LEZGO_SUITE_LOCATION_ID) return true
  if (standInFor(locationId)) return true
  const links = await listLocationLinks()
  return links.some((l) => l.ghlLocationId === locationId)
}

/** ¿Este usuario de GHL ya tiene contacto en la subcuenta Lezgo IA? */
export async function isLezgoIaPerson(userId: string) {
  if (!db) return false
  const people = schema.lezgoIaPeople
  const rows = await db
    .select({ id: people.ghlUserId })
    .from(people)
    .where(eq(people.ghlUserId, userId))
  return rows.length > 0
}

/**
 * Lo que el asistente de Lezgo IA hizo en GoHighLevel a petición de un
 * asesor (renglones `action`), lo más reciente primero: la pestaña Bitácora.
 */
export async function getLezgoIaActions(locationIds: string[]) {
  if (!db || locationIds.length === 0) return []
  try {
    const rows = await db
      .select({
        id: schema.lezgoIaNotifications.id,
        ghlLocationId: schema.lezgoIaNotifications.ghlLocationId,
        recipient: schema.lezgoIaNotifications.recipient,
        recipientName: schema.lezgoIaNotifications.recipientName,
        body: schema.lezgoIaNotifications.body,
        createdAt: schema.lezgoIaNotifications.createdAt,
      })
      .from(schema.lezgoIaNotifications)
      .where(
        and(
          inArray(schema.lezgoIaNotifications.ghlLocationId, locationIds),
          eq(schema.lezgoIaNotifications.kind, "action"),
        ),
      )
      .orderBy(desc(schema.lezgoIaNotifications.createdAt))
      .limit(500)
    return actionsFromRows(rows)
  } catch (error) {
    console.error("No se leyó la bitácora de acciones de Lezgo IA", error)
    return []
  }
}

/**
 * El último aviso que el motor le mandó a este contacto de pruebas: dice a
 * quién representa ese número cuando contesta (subcuenta y destinatario).
 */
export async function getLastNotificationTo(testContactId: string) {
  if (!db) return null
  const [row] = await db
    .select({
      ghlLocationId: schema.lezgoIaNotifications.ghlLocationId,
      recipient: schema.lezgoIaNotifications.recipient,
      recipientName: schema.lezgoIaNotifications.recipientName,
    })
    .from(schema.lezgoIaNotifications)
    .where(
      and(
        eq(schema.lezgoIaNotifications.testContactId, testContactId),
        eq(schema.lezgoIaNotifications.status, "sent"),
      ),
    )
    .orderBy(desc(schema.lezgoIaNotifications.createdAt))
    .limit(1)
  return row ?? null
}

/**
 * Cuáles de estos avisos ya salieron en una corrida anterior del motor de
 * Lezgo IA, y cuándo fue la primera vez: `sent`, o `logged` si el canal de
 * esa persona es "Sin mensaje: solo bitácora". Lo fallido o simulado no
 * cuenta: se vuelve a intentar.
 */
export async function getSentNotifications(
  locationId: string,
  keys: string[],
): Promise<Map<string, string>> {
  if (!db || keys.length === 0) return new Map()
  const n = schema.lezgoIaNotifications
  const rows = await db
    .select({ key: n.key, at: min(n.createdAt) })
    .from(n)
    .where(
      and(
        eq(n.ghlLocationId, locationId),
        inArray(n.status, ["sent", "logged"]),
        inArray(n.key, keys),
      ),
    )
    .groupBy(n.key)
  return new Map(rows.flatMap((r) => (r.at ? [[r.key, r.at] as const] : [])))
}

/**
 * Los avisos de leads que se mandaron en los últimos `OUTCOME_DAYS` días y
 * todavía no tienen resultado: el motor revisa si ya se atendieron.
 */
export async function getOpenOutcomes(locationId: string, now: Date) {
  if (!db) return []
  const n = schema.lezgoIaNotifications
  const since = new Date(now.getTime() - OUTCOME_DAYS * 86_400_000).toISOString()
  const [sent, done] = await Promise.all([
    db
      .select({
        id: n.id,
        runId: n.runId,
        key: n.key,
        recipient: n.recipient,
        recipientName: n.recipientName,
        testContactId: n.testContactId,
        createdAt: n.createdAt,
      })
      .from(n)
      .where(
        and(
          eq(n.ghlLocationId, locationId),
          eq(n.status, "sent"),
          inArray(n.kind, OUTCOME_KINDS),
          gte(n.createdAt, since),
        ),
      ),
    db
      .select({ id: n.id })
      .from(n)
      .where(and(eq(n.ghlLocationId, locationId), eq(n.kind, "outcome"), gte(n.createdAt, since))),
  ])
  const known = new Set(done.map((r) => r.id))
  return sent.filter((r) => !known.has(outcomeId(r.id)))
}

/* ----------------------------------------------------------------- equipo */

/**
 * Lo que trabajó el equipo entre dos días. Con `ready: false` faltan las tablas
 * en Neon. Una subcuenta que se enlazó después ya sale con su cliente. Lo de
 * quien Equipo no sigue (`isLeftOut`) queda guardado, pero no sale.
 */
export async function listTeamActivities(
  from: string,
  to: string,
): Promise<{ activities: TeamActivity[]; ready: boolean }> {
  if (!db) {
    return {
      activities: demoTeamActivities().filter((a) => a.day >= from && a.day <= to),
      ready: true,
    }
  }
  const table = schema.teamActivities
  try {
    const [rows, sources, links] = await Promise.all([
      db.select().from(table).where(and(gte(table.day, from), lte(table.day, to))),
      db
        .select({ source: schema.teamActivitySources })
        .from(schema.teamActivitySources)
        .innerJoin(table, eq(table.id, schema.teamActivitySources.activityId))
        .where(and(gte(table.day, from), lte(table.day, to))),
      listLocationLinks(),
    ])
    const ownerOf = new Map(links.map((l) => [l.ghlLocationId, l.clientId]))
    const byActivity = new Map<string, TeamActivity["sources"]>()
    for (const { source } of sources) {
      const { activityId, ...s } = source
      byActivity.set(activityId, [...(byActivity.get(activityId) ?? []), s])
    }
    return {
      ready: true,
      activities: rows
        .filter((r) => !isLeftOut(r.person))
        .map((r) => ({
          ...r,
          clientId: r.clientId ?? ownerOf.get(r.ghlLocationId ?? "") ?? null,
          startsAt: r.startsAt && new Date(r.startsAt).toISOString(),
          sources: byActivity.get(r.id) ?? [],
        }))
        .sort(
          (a, b) =>
            a.day.localeCompare(b.day) ||
            (a.startsAt ?? "~").localeCompare(b.startsAt ?? "~") ||
            a.createdAt.localeCompare(b.createdAt),
        ),
    }
  } catch (error) {
    if (isMissingTable(error)) return { activities: [], ready: false }
    throw error
  }
}

/** Correcciones y descartes desde un día, con la actividad como quedó. */
export async function listTeamCorrections(from: string) {
  if (!db) return []
  const rows = await db
    .select()
    .from(schema.teamActivityChanges)
    .innerJoin(schema.teamActivities, eq(schema.teamActivities.id, schema.teamActivityChanges.activityId))
    .where(gte(schema.teamActivityChanges.createdAt, `${from}T06:00:00Z`))
    .orderBy(desc(schema.teamActivityChanges.createdAt))
    .limit(300)
  const ids = [...new Set(rows.map((r) => r.team_activities.id))]
  const sources = ids.length
    ? await db
        .select()
        .from(schema.teamActivitySources)
        .where(inArray(schema.teamActivitySources.activityId, ids))
    : []
  const shown = rows.filter((r) => !isLeftOut(r.team_activities.person))
  return shown.map(({ team_activity_changes: change, team_activities: activity }) => ({
    change,
    activity,
    sources: [...new Set(sources.filter((s) => s.activityId === activity.id).map((s) => s.source))],
  }))
}
