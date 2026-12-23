import Link from "next/link"

import { ClientsTable } from "@/components/clients/clients-table"
import { MaintenanceView } from "@/components/clients/maintenance-view"
import { SyncButton } from "@/components/clients/sync-button"
import { UsageRefreshButton } from "@/components/clients/usage-refresh-button"
import { UsageView } from "@/components/clients/usage-view"
import { PageHeader } from "@/components/panel/page-header"
import { healthByClient } from "@/lib/clients/portfolio"
import { syncClientsIfStale } from "@/lib/clients/sync"
import { mrrAtRisk } from "@/lib/clients/usage"
import { money } from "@/lib/format"
import { oauthConfigured } from "@/lib/ghl/oauth"
import { lezgoSuiteEnabled } from "@/lib/ghl/lezgo-suite"
import {
  baseCurrency,
  getMaintenanceBoard,
  getUsageBoard,
  lastSyncAt,
  listClientRows,
} from "@/lib/repository"
import { formatInMexico, mexicoDay } from "@/lib/time"
import type { ClientRow, Currency } from "@/lib/types"
import { cn } from "@/lib/utils"

import { refreshMaintenance, refreshUsage, syncClients } from "./actions"

export const metadata = { title: "Clientes" }

/** "Actualizar uso" y "Actualizar mantenimiento" corren aquí y leen toda la cartera de GHL. */
export const maxDuration = 300

const stamp = (at: string) =>
  formatInMexico(at, "es-MX", { dateStyle: "short", timeStyle: "short" })

export default async function ClientesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; vista?: string; cliente?: string }>
}) {
  const { tab: asked, vista, cliente } = await searchParams
  const tab = asked === "uso" || asked === "mantenimiento" ? asked : "cartera"

  // Sync silenciosa si la última tiene más de una hora. Si falla, la lista
  // sigue saliendo de Neon y el botón muestra el error al apretarlo.
  await syncClientsIfStale()

  const [rows, syncedAt] = await Promise.all([listClientRows(), lastSyncAt()])
  const currency = baseCurrency()

  return (
    <div className="blueprint">
      <PageHeader
        eyebrow="Cartera"
        title="Clientes"
        description="Cada oportunidad ganada en Lezgo Suite, agrupada por contacto, con su subcuenta y sus suscripciones de Stripe."
        actions={
          tab === "uso" ? (
            <UsageRefreshButton action={refreshUsage} disabled={!oauthConfigured()} />
          ) : tab === "mantenimiento" ? (
            <UsageRefreshButton
              action={refreshMaintenance}
              disabled={!oauthConfigured()}
              label="Actualizar mantenimiento"
              wait="Tarda unos tres minutos."
            />
          ) : (
            <SyncButton action={syncClients} disabled={!lezgoSuiteEnabled()} />
          )
        }
      />

      <div className="space-y-4 px-4 pb-12 md:px-6">
        <nav aria-label="Vistas de clientes" className="flex gap-1 border-b border-border">
          <TabLink href="/clientes" active={tab === "cartera"}>
            Cartera
          </TabLink>
          <TabLink href="/clientes?tab=uso" active={tab === "uso"}>
            Uso
          </TabLink>
          <TabLink href="/clientes?tab=mantenimiento" active={tab === "mantenimiento"}>
            Mantenimiento
          </TabLink>
        </nav>

        {!lezgoSuiteEnabled() && (
          <p className="rounded-lg border border-status-warn/40 bg-card px-4 py-3 text-sm">
            Falta <code>GHL_LEZGO_SUITE_TOKEN</code>. La lista muestra lo que hay
            en la base; no se puede sincronizar con GoHighLevel.
          </p>
        )}

        {tab === "uso" ? (
          <UsageSection
            rows={rows}
            currency={currency}
            view={vista === "tabla" ? "tabla" : "tablero"}
          />
        ) : tab === "mantenimiento" ? (
          <MaintenanceSection rows={rows} currency={currency} client={cliente ?? null} />
        ) : (
          <PortfolioSection rows={rows} currency={currency} syncedAt={syncedAt} />
        )}
      </div>
    </div>
  )
}

function TabLink({
  href,
  active,
  children,
}: {
  href: string
  active: boolean
  children: React.ReactNode
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "-mb-px rounded-t-md border-b-2 px-3 py-2 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        active
          ? "border-foreground text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  )
}

/**
 * La cartera con su salud de uso. El uso es un extra: si no se puede leer o
 * todavía no hay ninguna lectura, la lista sale igual, sin él.
 */
async function PortfolioSection({
  rows,
  currency,
  syncedAt,
}: {
  rows: ClientRow[]
  currency: Currency
  syncedAt: string | null
}) {
  const board = await getUsageBoard(rows).catch((error) => {
    console.error("Cartera sin salud de uso:", error)
    return null
  })
  const health = board?.readAt ? healthByClient(board.rows) : null

  return (
    <ClientsTable
      clients={rows.map((r) => ({ ...r, health: health?.get(r.id) ?? null }))}
      currency={currency}
      now={new Date().toISOString()}
      hint={
        syncedAt
          ? `Última sincronización con GHL: ${stamp(syncedAt)}`
          : "Todavía no se sincroniza con GHL"
      }
      withUsage={health !== null}
    />
  )
}

async function UsageSection({
  rows,
  currency,
  view,
}: {
  rows: ClientRow[]
  currency: Currency
  view: "tablero" | "tabla"
}) {
  const board = await getUsageBoard(rows)
  const risk = mrrAtRisk(
    board.rows.map((r) => ({ ...r, status: r.usage?.status ?? null })),
  )
  const hint = board.readAt
    ? [
        `${money(risk.mrr, currency)} MRR en riesgo`,
        `${risk.clients} ${risk.clients === 1 ? "cliente" : "clientes"} con todas sus subcuentas en riesgo`,
        `lectura ${stamp(board.readAt)}`,
      ].join(" · ")
    : "Todavía no hay ninguna lectura"

  return (
    <>
      {board.error && (
        <p className="rounded-lg border border-status-warn/40 bg-card px-4 py-3 text-sm">
          {board.error}
        </p>
      )}
      <UsageView
        rows={board.rows}
        currency={currency}
        hint={hint}
        initialView={view}
      />
      <p className="text-xs text-muted-foreground">
        Leads y mensajes se leen de GoHighLevel cada madrugada; los pagos, de Stripe.
        Un vencido no suma al MRR en riesgo, porque hoy no se cobra. Un lead es un contacto nuevo; cuentan
        solo días completos y se descartan los días que parecen una importación.
        Si un WhatsApp está desconectado solo se sabe cuando algo no sale: eso lo
        dice Mantenimiento; aquí la señal es el silencio. Cada curva son los leads de 60 días en su propia escala: compara
        formas, no alturas.
      </p>
    </>
  )
}

async function MaintenanceSection({
  rows,
  currency,
  client,
}: {
  rows: ClientRow[]
  currency: Currency
  client: string | null
}) {
  const board = await getMaintenanceBoard(rows)
  if (board.error) {
    return (
      <p className="rounded-lg border border-status-warn/40 bg-card px-4 py-3 text-sm">
        {board.error}
      </p>
    )
  }
  const hint = board.readAt
    ? [
        `lectura ${stamp(board.readAt)}`,
        board.unread.length > 0 &&
          `${board.unread.length} ${board.unread.length === 1 ? "subcuenta" : "subcuentas"} sin lectura`,
      ]
        .filter(Boolean)
        .join(" · ")
    : "todavía no hay ninguna lectura"

  return (
    <>
      <MaintenanceView
        rows={board.rows}
        currency={currency}
        today={mexicoDay()}
        hint={hint}
        initialClient={client}
      />
      <p className="text-xs text-muted-foreground">
        Se lee de GoHighLevel cada madrugada. Salen hasta 3 recomendaciones por cliente, de lo
        más urgente a lo menos, y la siguiente tanda a los 7 días. El panel no manda nada:
        copia el mensaje, envíalo tú y aprieta “Ya lo mandé” para medir si mejoró. “Leads
        recientes” son los creados en los últimos 90 días.
      </p>
      {board.unread.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Sin lectura: {board.unread.join(", ")}. El motivo está en la pestaña Uso.
        </p>
      )}
    </>
  )
}
