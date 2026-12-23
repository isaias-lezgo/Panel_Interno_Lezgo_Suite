import { LezgoIaView } from "@/components/lezgo-ia/lezgo-ia-view"
import { parseLezgoIaTab } from "@/components/lezgo-ia/tabs"
import { PageHeader } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import { deliversByLine } from "@/lib/ghl/lezgo-ia"
import type { DeliveryMode, Tone } from "@/lib/lezgo-ia/health"
import { getLezgoIaData, getLezgoIaDelivery } from "@/lib/repository"

export const metadata = { title: "Lezgo IA" }

const modeInfo: Record<DeliveryMode, { label: string; tone: Tone }> = {
  real: { label: "Envío real: cada quien por su línea", tone: "live" },
  prueba: { label: "Modo prueba: todo llega a un contacto", tone: "build" },
  simulado: { label: "Simulado: no se manda nada", tone: "idle" },
  demo: { label: "Datos de ejemplo", tone: "idle" },
}

/** Pasar el padrón completo a GHL son cientos de llamadas, con ritmo. */
export const maxDuration = 300

export default async function LezgoIaPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; cuenta?: string; vista?: string; persona?: string }>
}) {
  const [{ tab, cuenta, vista, persona }, data, delivery] = await Promise.all([
    searchParams,
    getLezgoIaData(),
    getLezgoIaDelivery(),
  ])

  const mode: DeliveryMode =
    data.source === "demo"
      ? "demo"
      : deliversByLine()
        ? "real"
        : process.env.LEZGO_IA_TEST_CONTACT_ID
          ? "prueba"
          : "simulado"

  return (
    <div className="blueprint">
      <PageHeader
        eyebrow="Automatización"
        title="Lezgo IA"
        description="Cuida los leads de cada equipo y le habla a sus asesores y gerentes por WhatsApp. Aquí se ve si funciona, a quién le sirve y qué arreglar."
        actions={
          <StatusChip tone={modeInfo[mode].tone}>{modeInfo[mode].label}</StatusChip>
        }
      />

      <div className="px-4 pb-12 md:px-6">
        {data.failed > 0 && (
          <p className="mb-3 text-xs text-status-warn">
            GoHighLevel no devolvió {data.failed}{" "}
            {data.failed === 1 ? "subcuenta enlazada; no aparece" : "subcuentas enlazadas; no aparecen"}{" "}
            abajo. Recarga la página para reintentar.
          </p>
        )}
        <LezgoIaView
          initial={{
            tab: parseLezgoIaTab(tab),
            account: cuenta,
            view: vista === "personas" || tab === "padron" ? "personas" : "subcuentas",
            person: persona,
          }}
          mode={mode}
          data={data}
          delivery={
            data.source === "ghl" && delivery ? { ...delivery, live: deliversByLine() } : null
          }
        />
      </div>
    </div>
  )
}
