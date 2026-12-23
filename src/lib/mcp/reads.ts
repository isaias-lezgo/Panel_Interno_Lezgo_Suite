import "server-only"

import type { McpServer } from "@modelcontextprotocol/server"
import { z } from "zod"

import { daysUntil, dueStatus } from "@/lib/implementations/due"
import { STAGES } from "@/lib/implementations/write"
import { answer, byCurrency, match, plain, units, unitsOrNull } from "@/lib/mcp/answer"
import { bucketName } from "@/lib/pendings/buckets"
import { ownerName } from "@/lib/pendings/owners"
import {
  getBillingFeed,
  getClientDetail,
  getCobranza,
  getPortfolioSummary,
  getRevenueSeries,
  lastSyncAt,
  listClientRows,
  listImplementations,
  listLocationOptions,
  listPendings,
} from "@/lib/repository"
import { summarizeCobranza } from "@/lib/stripe/cobranza"
import { mexicoMonth } from "@/lib/time"
import type { ClientRow, Implementation, Invoice } from "@/lib/types"

const READ = { readOnlyHint: true, openWorldHint: false } as const

const clientOut = (c: ClientRow) => ({
  contactId: c.id,
  name: c.name,
  contactName: c.contactName,
  email: c.email,
  phone: c.phone,
  stage: c.stage,
  wonAt: c.wonAt,
  former: c.orphaned,
  subaccounts: c.locationNames,
  stripeSubscriptions: c.subscriptionCount,
  mrr: unitsOrNull(c.mrr),
  unconvertedSubscriptions: c.unconvertedSubs,
  membership: c.account.membership.value,
  billingPeriod: c.account.period.value,
  licenseDueAt: c.account.licenseDueAt.value,
  daysToDue: c.account.licenseDueAt.value ? daysUntil(c.account.licenseDueAt.value) : null,
  technicalSupport: c.account.support.value,
})

const invoiceOut = (i: Invoice) => ({
  number: i.number,
  customer: i.customerName,
  amount: units(i.amount),
  currency: i.currency.toUpperCase(),
  status: i.status,
  issuedAt: i.issuedAt,
  dueAt: i.dueAt,
  paidAt: i.paidAt ?? null,
  memo: i.memo,
})

const implementationOut = (i: Implementation) => ({
  id: i.id,
  name: i.name,
  subaccount: i.ghlLocationName ?? null,
  subaccountId: i.ghlLocationId ?? null,
  contacts: i.contacts.map((c) => c.name),
  kind: i.kind,
  stage: i.stage,
  progress: i.progress,
  owner: i.owner,
  dueAt: i.dueAt,
  due: dueStatus(i.dueAt).label,
  blocked: i.blocked,
  blockedReason: i.blockedReason ?? null,
  updatedAt: i.updatedAt,
})

export function registerReads(server: McpServer) {
  server.registerTool(
    "portfolio_summary",
    {
      title: "Resumen de la agencia",
      description:
        "Cómo está la agencia hoy: MRR, clientes activos, por cobrar, facturas vencidas, implementaciones en curso y bloqueadas, pendientes abiertos y clientes sin enlazar a Stripe o a una subcuenta.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    () =>
      answer(async () => {
        const [s, pendings, syncedAt] = await Promise.all([
          getPortfolioSummary(),
          listPendings(),
          lastSyncAt(),
        ])
        return {
          currency: s.baseCurrency.toUpperCase(),
          stripeConnected: s.stripeConnected,
          mrr: units(s.mrr),
          activeClients: s.activeCount,
          clientsWithUnconvertedSubscriptions: s.unconvertedClients,
          outstanding: units(s.outstanding),
          overdueInvoices: s.overdueCount,
          implementationsInFlight: s.inFlightCount,
          implementationsBlocked: s.blockedCount,
          openPendings: pendings.filter((p) => !p.done).length,
          lastGhlSync: syncedAt,
          unlinkedClients: s.unlinked.map((c) => ({
            contactId: c.id,
            name: c.name,
            missingStripe: c.subscriptionCount === 0,
            missingSubaccount: c.locationNames.length === 0,
          })),
        }
      }),
  )

  server.registerTool(
    "list_clients",
    {
      title: "Cartera de clientes",
      description:
        "Los clientes con su etapa, subcuentas, MRR, membresía, periodicidad, vencimiento de licencia y servicio técnico. Un `null` es que no se sabe, no que sea cero. Membresía 'medida' = Lezgo Suite a la medida. Para la salud de uso está client_usage.",
      inputSchema: z.object({
        search: z.string().optional().describe("Parte del nombre, contacto, correo o subcuenta."),
        missingLink: z.enum(["stripe", "subaccount", "any"]).optional(),
        dueWithinDays: z
          .number()
          .int()
          .optional()
          .describe("Licencia que vence dentro de N días, incluidas las ya vencidas."),
        includeFormer: z.boolean().optional().describe("Suma los que ya no son clientes."),
      }),
      annotations: READ,
    },
    ({ search, missingLink, dueWithinDays, includeFormer }) =>
      answer(async () => {
        const q = search ? plain(search) : null
        const rows = (await listClientRows()).filter((c) => {
          const due = c.account.licenseDueAt.value
          const noStripe = c.subscriptionCount === 0
          const noSubaccount = c.locationNames.length === 0
          return (
            (includeFormer || !c.orphaned) &&
            (!q ||
              [c.name, c.contactName, c.email ?? "", ...c.locationNames].some((n) =>
                plain(n).includes(q),
              )) &&
            (!missingLink ||
              (missingLink !== "subaccount" && noStripe) ||
              (missingLink !== "stripe" && noSubaccount)) &&
            (dueWithinDays === undefined || (due !== null && daysUntil(due) <= dueWithinDays))
          )
        })
        const { baseCurrency } = await getBillingFeed()
        return {
          currency: baseCurrency.toUpperCase(),
          count: rows.length,
          mrr: units(rows.reduce((t, c) => t + (c.mrr ?? 0), 0)),
          clients: rows.map(clientOut),
        }
      }),
  )

  server.registerTool(
    "get_client",
    {
      title: "Ficha de un cliente",
      description:
        "Todo lo de un cliente: cuenta, suscripciones de Stripe, subcuentas, implementaciones, pendientes abiertos y sus últimas 24 facturas. Si varios coinciden devuelve los candidatos.",
      inputSchema: z.object({
        client: z.string().min(1).describe("contactId o parte del nombre."),
      }),
      annotations: READ,
    },
    ({ client }) =>
      answer(async () => {
        const found = match(
          await listClientRows(),
          client,
          (c) => [c.id, c.slug],
          (c) => [c.name, c.contactName, c.email, ...c.locationNames],
        )
        if (found.length === 0) {
          return { ok: false, error: `Ningún cliente coincide con "${client}".` }
        }
        if (found.length > 1) {
          return {
            ok: false,
            error: "Varios clientes coinciden. Pide que elija uno.",
            candidates: found.slice(0, 10).map((c) => ({ contactId: c.id, name: c.name })),
          }
        }
        const [row] = found
        const [detail, implementations, pendings, billing] = await Promise.all([
          getClientDetail(row.slug),
          listImplementations(),
          listPendings(),
          getBillingFeed(),
        ])
        if (!detail) return { ok: false, error: "Ese cliente ya no existe." }
        const locations = new Set(detail.locations.map((l) => l.ghlLocationId))
        const invoices = billing.invoices
          .filter((i) => i.clientId === row.id)
          .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
        return {
          currency: billing.baseCurrency.toUpperCase(),
          client: clientOut(row),
          opportunities: detail.opportunities.map((o) => ({
            name: o.name,
            stage: o.stageName,
            // GHL ya entrega pesos enteros, no centavos.
            valueMxn: o.monetaryValue,
            wonAt: o.wonAt,
          })),
          subscriptions: detail.subscriptions.map((s) => ({
            product: s.label,
            status: s.status,
            mrr: unitsOrNull(s.mrr),
            paidBy: s.customerName,
          })),
          chargeAccounts: detail.chargeAccounts.map((a) => ({
            name: a.name,
            chargesLast12Months: a.charges,
            recharges: a.recharges,
            totals: byCurrency(a.totals),
            lastChargeAt: a.lastAt,
          })),
          subaccounts: detail.locations.map((l) => ({ id: l.ghlLocationId, name: l.name })),
          implementations: implementations
            .filter(
              (i) => i.clientId === row.id || (i.ghlLocationId && locations.has(i.ghlLocationId)),
            )
            .map(implementationOut),
          openPendings: pendings
            .filter((p) => !p.done && p.ghlLocationId && locations.has(p.ghlLocationId))
            .map((p) => ({ id: p.id, text: p.body, owner: ownerName(p.owner), when: bucketName(p.bucket) })),
          invoiceCount: invoices.length,
          invoices: invoices.slice(0, 24).map(invoiceOut),
        }
      }),
  )

  server.registerTool(
    "list_implementations",
    {
      title: "Implementaciones",
      description:
        "Lo que se está construyendo para cada cliente: etapa, avance, responsable, fecha máxima y puntos que faltan. Etapas: scoping = Alcance, building = Construcción, review = Revisión, launch = Lanzamiento, live = En producción. Sin `stage` no trae las que ya están en producción.",
      inputSchema: z.object({
        search: z.string().optional().describe("Parte del nombre, subcuenta o contacto."),
        stage: z.enum(STAGES).optional(),
        dueWithinDays: z
          .number()
          .int()
          .optional()
          .describe("Fecha máxima dentro de N días, incluidas las vencidas."),
      }),
      annotations: READ,
    },
    ({ search, stage, dueWithinDays }) =>
      answer(async () => {
        const q = search ? plain(search) : null
        return (await listImplementations())
          .filter(
            (i) =>
              (stage ? i.stage === stage : i.stage !== "live") &&
              (!q ||
                [i.name, i.ghlLocationName ?? "", ...i.contacts.map((c) => c.name)].some((n) =>
                  plain(n).includes(q),
                )) &&
              (dueWithinDays === undefined ||
                (i.dueAt !== null && daysUntil(i.dueAt) <= dueWithinDays)),
          )
          .map((i) => {
            const open = i.checklist.filter((p) => !p.done)
            return {
              ...implementationOut(i),
              checklist: { done: i.checklist.length - open.length, total: i.checklist.length },
              next: open.slice(0, 5).map((p) => p.label),
              lastNote: i.notes[0] ? { at: i.notes[0].createdAt, text: i.notes[0].body } : null,
            }
          })
      }),
  )

  server.registerTool(
    "get_implementation",
    {
      title: "Ficha de una implementación",
      description:
        "Una implementación con su checklist completo (con el id de cada punto, para check_items) y todas sus notas.",
      inputSchema: z.object({
        implementation: z.string().min(1).describe("Id, o parte del nombre o de la subcuenta."),
      }),
      annotations: READ,
    },
    ({ implementation }) =>
      answer(async () => {
        const found = match(
          await listImplementations(),
          implementation,
          (i) => [i.id],
          (i) => [i.name, i.ghlLocationName],
        )
        if (found.length === 0) {
          return { ok: false, error: `Ninguna implementación coincide con "${implementation}".` }
        }
        if (found.length > 1) {
          return {
            ok: false,
            error: "Varias implementaciones coinciden. Pide que elija una.",
            candidates: found
              .slice(0, 10)
              .map((i) => ({ id: i.id, name: i.name, subaccount: i.ghlLocationName ?? null })),
          }
        }
        const [i] = found
        return {
          ...implementationOut(i),
          checklist: i.checklist.map((p) => ({
            id: p.id,
            label: p.label,
            done: p.done,
            parentId: p.parentId,
          })),
          notes: i.notes.map((n) => ({ at: n.createdAt, text: n.body, images: n.images.length })),
        }
      }),
  )

  server.registerTool(
    "billing_month",
    {
      title: "Cobranza de un mes",
      description:
        "Lo cobrado, lo que falta por cobrar y lo que requiere atención en un mes, igual que la vista de Facturación. MXN y USD van por separado: no los sumes. Las facturas abiertas salen siempre, sean del mes que sean. `upcoming` son cobros programados a precio de lista y pueden moverse.",
      inputSchema: z.object({
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional()
          .describe("YYYY-MM. Sin él, el mes en curso en México."),
        detail: z
          .enum(["attention", "unpaid", "collected", "upcoming"])
          .optional()
          .describe("Qué renglones listar. Por defecto, attention."),
      }),
      annotations: READ,
    },
    ({ month, detail = "attention" }) =>
      answer(async () => {
        const feed = await getCobranza(month ?? mexicoMonth())
        if (feed.status !== "ok") {
          return {
            ok: false,
            error:
              feed.status === "off"
                ? "Stripe no está conectado al panel."
                : "Stripe no respondió. Intenta de nuevo.",
          }
        }
        const sections = {
          unpaid: ["open", "failed"],
          collected: ["paid", "loose", "recharges"],
          upcoming: ["renewals", "scheduled", "paused"],
        }
        const rows = feed.rows.filter((r) =>
          detail === "attention" ? r.overdue : sections[detail].includes(r.section),
        )
        const s = summarizeCobranza(feed.rows)
        const total = (t: { total: Parameters<typeof byCurrency>[0]; count: number }) => ({
          ...byCurrency(t.total),
          count: t.count,
        })
        return {
          month: feed.month,
          fetchedAt: feed.fetchedAt,
          collected: total(s.collected),
          upcoming: total(s.upcoming),
          monthTotal: byCurrency(s.month),
          unpaid: total(s.unpaid),
          recharges: total(s.recharges),
          attention: total(s.attention),
          refunds: total(s.refunds),
          detail,
          rowCount: rows.length,
          rows: rows.slice(0, 100).map((r) => ({
            client: r.client?.name ?? null,
            payer: r.customerName,
            concept: r.concept,
            amount: unitsOrNull(r.amount),
            currency: r.currency.toUpperCase(),
            day: r.day,
            dateMayMove: r.approx,
            status: r.label,
            overdue: r.overdue,
          })),
        }
      }),
  )

  server.registerTool(
    "revenue_series",
    {
      title: "Ingresos de 12 meses",
      description:
        "Cobrado por mes, y altas y cancelaciones de suscripciones por mes. `omitted` cuenta lo que no se pudo convertir a la moneda base y no está sumado.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    () =>
      answer(async () => {
        const s = await getRevenueSeries()
        if (s.source === "none") {
          return { ok: false, error: "Stripe no está conectado o no respondió." }
        }
        return {
          currency: s.currency.toUpperCase(),
          collected: s.collected.map((p) => ({
            month: p.key,
            collected: units(p.collected),
            omitted: p.omitted,
          })),
          subscriptions: s.movement.map((p) => ({
            month: p.key,
            new: units(p.new),
            canceled: units(p.churn),
            omitted: p.omitted,
          })),
        }
      }),
  )

  server.registerTool(
    "find_subaccounts",
    {
      title: "Buscar subcuentas",
      description: "Subcuentas de GoHighLevel por nombre, con su id. Para create_pending.",
      inputSchema: z.object({ search: z.string().min(1) }),
      annotations: READ,
    },
    ({ search }) =>
      answer(async () => {
        const { options, error } = await listLocationOptions()
        if (error) return { ok: false, error }
        return match(options, search, (l) => [l.id], (l) => [l.name])
          .slice(0, 20)
          .map((l) => ({ id: l.id, name: l.name }))
      }),
  )
}
