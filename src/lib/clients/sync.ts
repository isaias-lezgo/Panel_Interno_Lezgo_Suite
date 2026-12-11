import "server-only"

import { inArray, max } from "drizzle-orm"

import { db, schema } from "@/db"
import { ghl, GhlError } from "@/lib/ghl/client"
import {
  lezgoSuite,
  lezgoSuiteEnabled,
  VENTAS_PIPELINE_ID,
} from "@/lib/ghl/lezgo-suite"
import { listPortfolioSubscriptions, stripeEnabled } from "@/lib/stripe/client"

import {
  groupWonOpportunities,
  type ClientDraft,
  type WonOpportunity,
} from "./group"
import { autoLink, type LinkSubject, type LinkTarget } from "./match"
import type { LinkedBy, PortfolioSubscription } from "@/lib/types"
import { planUpserts } from "./plan"
import { adoptLocations, followCustomer, inheritOwners } from "./subscriptions"

const UNA_HORA = 60 * 60 * 1000

/**
 * La sync que corre sola al abrir la lista. Vive aquí y no en la página
 * porque leer el reloj durante el render es impuro: el componente no puede
 * decidir si los datos están frescos.
 */
export async function syncClientsIfStale(): Promise<SyncResult | null> {
  if (!db || !lezgoSuiteEnabled()) return null
  const [row] = await db
    .select({ at: max(schema.clients.syncedAt) })
    .from(schema.clients)
  if (row?.at && Date.now() - new Date(row.at).getTime() < UNA_HORA) return null
  return syncClientsFromGhl()
}

export type SyncResult =
  | {
      ok: true
      clients: number
      orphaned: number
      subscriptionsLinked: number
      locationsLinked: number
    }
  | { ok: false; error: string }

async function fetchWon(): Promise<WonOpportunity[]> {
  const out: WonOpportunity[] = []
  let startAfter: number | undefined
  let startAfterId: string | undefined
  for (;;) {
    const page = await lezgoSuite.searchOpportunities({
      pipelineId: VENTAS_PIPELINE_ID,
      status: "won",
      limit: 100,
      startAfter,
      startAfterId,
    })
    for (const o of page.opportunities) {
      const now = new Date().toISOString()
      out.push({
        id: o.id,
        name: o.name,
        monetaryValue: o.monetaryValue ?? null,
        pipelineStageId: o.pipelineStageId,
        createdAt: o.createdAt ?? now,
        updatedAt: o.updatedAt ?? o.createdAt ?? now,
        lastStatusChangeAt: o.lastStatusChangeAt ?? null,
        contact: o.contact
          ? {
              id: o.contact.id,
              name: o.contact.name ?? null,
              companyName: o.contact.companyName ?? null,
              email: o.contact.email ?? null,
              phone: o.contact.phone ?? null,
            }
          : null,
      })
    }
    if (page.opportunities.length < 100 || !page.meta?.startAfterId) return out
    startAfter = page.meta.startAfter
    startAfterId = page.meta.startAfterId
  }
}

function toSubject(d: ClientDraft): LinkSubject {
  return {
    id: d.id,
    names: [d.name, d.contactName, ...d.opportunities.map((o) => o.name)],
    email: d.email,
    phone: d.phone,
  }
}

/**
 * Lee las ganadas del pipeline Ventas, las agrupa por contacto, hace upsert
 * en Neon y enlaza en automático lo que coincide exacto. Nunca lanza.
 */
export async function syncClientsFromGhl(): Promise<SyncResult> {
  if (!db) return { ok: false, error: "Falta DATABASE_URL" }
  if (!lezgoSuiteEnabled()) {
    return { ok: false, error: "Falta GHL_LEZGO_SUITE_TOKEN" }
  }

  try {
    const [won, { pipelines }] = await Promise.all([
      fetchWon(),
      lezgoSuite.listPipelines(),
    ])
    const ventas = pipelines.find((p) => p.id === VENTAS_PIPELINE_ID)
    const stageNames = new Map(
      (ventas?.stages ?? []).map((s) => [s.id, s.name]),
    )
    const drafts = groupWonOpportunities(won, stageNames)

    const existing = await db
      .select({ id: schema.clients.id, slug: schema.clients.slug })
      .from(schema.clients)
    const { upserts, orphanIds } = planUpserts(drafts, existing)
    const now = new Date().toISOString()

    for (const d of upserts) {
      const row = {
        name: d.name,
        contactName: d.contactName,
        email: d.email,
        phone: d.phone,
        ghlContactId: d.ghlContactId,
        stage: d.stage,
        wonAt: d.wonAt,
        syncedAt: now,
        orphaned: false,
      }
      await db
        .insert(schema.clients)
        .values({ id: d.id, slug: d.slug, ...row })
        .onConflictDoUpdate({ target: schema.clients.id, set: row })
      for (const o of d.opportunities) {
        await db
          .insert(schema.clientOpportunities)
          .values({ ...o, clientId: d.id })
          .onConflictDoUpdate({
            target: schema.clientOpportunities.id,
            set: { ...o, clientId: d.id },
          })
      }
    }
    if (orphanIds.length) {
      await db
        .update(schema.clients)
        .set({ orphaned: true })
        .where(inArray(schema.clients.id, orphanIds))
    }

    // La cartera se lee una vez: la usan los dos enlaces.
    const portfolio = stripeEnabled() ? await listPortfolioSubscriptions() : null
    const subscriptionsLinked = await autoLinkStripe(upserts, portfolio)
    const locationsLinked = await autoLinkLocations(upserts, portfolio)

    return {
      ok: true,
      clients: upserts.length,
      orphaned: orphanIds.length,
      subscriptionsLinked,
      locationsLinked,
    }
  } catch (error) {
    const message =
      error instanceof GhlError
        ? `GoHighLevel: ${error.message}`
        : String(error)
    console.error("Sync de clientes falló", error)
    return { ok: false, error: message }
  }
}

/**
 * Enlaza las suscripciones que nadie tiene. Primero lo que Stripe ya dice
 * en su metadata: la que sustituye a otra hereda su dueño, y la que nombra
 * subcuentas de un solo cliente va con él. Después, la de un `cus_` cuyas
 * suscripciones ya son todas de un solo cliente. Al final, la que coincide
 * por correo, teléfono o nombre exacto del `cus_` que la paga. Una
 * suscripción con fila —enlazada o quitada a mano— no se vuelve a tocar.
 */
async function autoLinkStripe(
  drafts: ClientDraft[],
  subs: PortfolioSubscription[] | null,
) {
  if (!db || !subs) return 0
  const [rows, locationRows] = await Promise.all([
    db.select().from(schema.clientStripeSubscriptions),
    db.select().from(schema.clientGhlLocations),
  ])
  const links = rows.map((l) => ({ ...l, linkedBy: l.linkedBy as LinkedBy }))
  const conHistoria = new Set(links.map((l) => l.stripeSubscriptionId))
  const customerOf = new Map(subs.map((s) => [s.id, s.customerId]))
  const locationOwners = new Map(
    locationRows
      .filter((r) => r.linkedBy !== "excluded")
      .map((r) => [r.ghlLocationId, r.clientId]),
  )

  const found = inheritOwners(links, subs, locationOwners)
  const heredados = [...found].map(([sub, clientId]) => ({
    stripeSubscriptionId: sub,
    stripeCustomerId: customerOf.get(sub)!,
    clientId,
    linkedBy: "auto" as const,
  }))
  for (const [sub, clientId] of followCustomer([...links, ...heredados], subs)) {
    if (!found.has(sub)) found.set(sub, clientId)
  }

  const subjects = drafts.map(toSubject)
  if (subjects.length) {
    const targets: LinkTarget[] = subs
      .filter((s) => !conHistoria.has(s.id) && !found.has(s.id))
      .map((s) => ({
        id: s.id,
        name: s.customerName,
        email: s.email,
        phone: s.phone,
        aliases: s.aliases,
      }))
    for (const [sub, clientId] of autoLink(subjects, targets, "many")) {
      found.set(sub, clientId)
    }
  }

  const now = new Date().toISOString()
  for (const [sub, clientId] of found) {
    await db
      .insert(schema.clientStripeSubscriptions)
      .values({
        stripeSubscriptionId: sub,
        stripeCustomerId: customerOf.get(sub)!,
        clientId,
        linkedBy: "auto",
        linkedAt: now,
      })
      .onConflictDoNothing()
  }
  return found.size
}

/**
 * Primero, las subcuentas que Stripe dice que paga cada cliente
 * (`subcuenta_id` de sus suscripciones vivas): esas se enlazan aunque el
 * cliente ya tenga otras. Después, por nombre, correo o teléfono, solo a
 * quien sigue sin ninguna: las siguientes se eligen a mano. Una subcuenta
 * con fila —enlazada o quitada— no se vuelve a tocar.
 */
async function autoLinkLocations(
  drafts: ClientDraft[],
  subs: PortfolioSubscription[] | null,
) {
  if (!db || !ghl.isConfigured) return 0
  const [rows, subRows, locations] = await Promise.all([
    db.select().from(schema.clientGhlLocations),
    db.select().from(schema.clientStripeSubscriptions),
    ghl.listAllLocations(),
  ])

  const found = subs
    ? adoptLocations(
        subRows.map((l) => ({ ...l, linkedBy: l.linkedBy as LinkedBy })),
        subs,
        rows,
        new Set(locations.map((l) => l.id)),
      )
    : new Map<string, string>()

  const withLocation = new Set([
    ...rows.filter((r) => r.linkedBy !== "excluded").map((r) => r.clientId),
    ...found.values(),
  ])
  const usedLocations = new Set([...rows.map((r) => r.ghlLocationId), ...found.keys()])

  const subjects = drafts
    .filter((d) => !withLocation.has(d.id))
    .map(toSubject)
  if (subjects.length) {
    const targets: LinkTarget[] = locations
      .filter((l) => !usedLocations.has(l.id))
      .map((l) => ({
        id: l.id,
        name: l.name,
        email: l.email ?? null,
        phone: l.phone ?? null,
      }))
    for (const [locationId, clientId] of autoLink(subjects, targets, "one")) {
      found.set(locationId, clientId)
    }
  }

  const now = new Date().toISOString()
  for (const [locationId, clientId] of found) {
    await db
      .insert(schema.clientGhlLocations)
      .values({ ghlLocationId: locationId, clientId, linkedBy: "auto", linkedAt: now })
      .onConflictDoNothing()
  }
  return found.size
}
