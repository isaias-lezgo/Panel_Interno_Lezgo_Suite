import { CleanupView } from "@/components/cleanup/cleanup-view"
import { UsageRefreshButton } from "@/components/clients/usage-refresh-button"
import { PageHeader } from "@/components/panel/page-header"
import { FEW_CONTACTS, QUIET_DAYS } from "@/lib/cleanup/rules"
import { stampDateTime } from "@/lib/format"
import { oauthConfigured } from "@/lib/ghl/oauth"
import { getCleanupBoard } from "@/lib/repository"

import { refreshCleanup } from "./actions"

export const metadata = { title: "Limpieza" }

/** "Actualizar" corre aquí y lee todas las subcuentas de GHL. */
export const maxDuration = 300

export default async function LimpiezaPage() {
  const board = await getCleanupBoard()
  return (
    <div className="blueprint">
      <PageHeader
        eyebrow="Cartera"
        title="Limpieza de subcuentas"
        description="Qué subcuentas de GoHighLevel ya nadie paga ni usa. El panel no borra nada: aquí decides y la borras en GHL."
        actions={
          <UsageRefreshButton
            action={refreshCleanup}
            disabled={!oauthConfigured()}
            label="Actualizar"
            wait="Tarda alrededor de un minuto."
          />
        }
      />
      <div className="space-y-4 px-4 pb-12 md:px-6">
        {board.warnings.map((w) => (
          <p key={w} className="rounded-lg border border-status-warn/40 bg-card px-4 py-3 text-sm">
            {w}
          </p>
        ))}
        <CleanupView
          rows={board.rows}
          hint={
            board.readAt
              ? `Última lectura de GHL: ${stampDateTime(board.readAt)}`
              : "Todavía no hay ninguna lectura"
          }
        />
        <p className="max-w-prose text-xs text-muted-foreground">
          «Se puede borrar» son las que no tienen suscripción viva ni cliente activo y además están
          desactivadas, o tienen {FEW_CONTACTS} contactos o menos y más de {QUIET_DAYS} días sin
          contactos nuevos ni mensajes. Todo lo dudoso va en «Revisar antes». GHL se lee cada
          madrugada; las suscripciones se leen de Stripe.
        </p>
      </div>
    </div>
  )
}
