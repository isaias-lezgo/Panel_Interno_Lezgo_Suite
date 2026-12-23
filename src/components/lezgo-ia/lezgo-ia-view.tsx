"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"

import { ConversationsTab } from "@/components/lezgo-ia/conversations-tab"
import type { Delivery } from "@/components/lezgo-ia/lines-card"
import { SettingsTab, type SettingsView } from "@/components/lezgo-ia/settings-tab"
import { lezgoIaTabs, type LezgoIaTab } from "@/components/lezgo-ia/tabs"
import { TeamsTab } from "@/components/lezgo-ia/teams-tab"
import { TodayTab } from "@/components/lezgo-ia/today-tab"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { LezgoIaData } from "@/data/lezgo-ia"
import { attentionOf, type DeliveryMode, type Target } from "@/lib/lezgo-ia/health"

/** Cada cuánto se relee la vista mientras está abierta y a la vista. */
const REFRESH_MS = 20_000

/**
 * Lo que llega por WhatsApp —la pregunta de un asesor, la respuesta de la
 * IA, una acción— no pasa por el navegador, así que la vista se relee sola.
 * Solo con la pestaña a la vista: en segundo plano no gasta, y al volver se
 * pone al día de inmediato. Es barato: GHL ya está en caché y cada vuelta
 * lee nada más la bitácora en Neon. La configuración a medio editar no se
 * toca: vive en el estado de su pestaña, no en lo que llega del servidor.
 */
function useLiveRefresh(enabled: boolean) {
  const router = useRouter()
  useEffect(() => {
    if (!enabled) return
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh()
    }
    const timer = window.setInterval(refresh, REFRESH_MS)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [enabled, router])
}

/** Dónde está la vista. Se refleja en la URL para poder enlazarla. */
type Place = { tab: LezgoIaTab; account?: string; view: SettingsView; person?: string }

/**
 * Las pestañas de Lezgo IA. El lugar se refleja en la URL sin pasar por el
 * router: la vista es puro cliente y no necesita re-renderizar el servidor.
 */
export function LezgoIaView({
  initial,
  data,
  delivery,
  mode,
}: {
  initial: Place
  data: LezgoIaData
  /** Líneas y contactos de la subcuenta Lezgo IA; `null` con datos de ejemplo. */
  delivery: Delivery | null
  mode: DeliveryMode
}) {
  const [place, setPlace] = useState<Place>(initial)
  const attention = useMemo(() => attentionOf(data).length, [data])
  // El demo no cambia solo: no hay nada que releer.
  useLiveRefresh(data.source === "ghl")

  const go = (next: Place) => {
    setPlace(next)
    const url = new URL(window.location.href)
    const set = (key: string, value: string | undefined) =>
      value ? url.searchParams.set(key, value) : url.searchParams.delete(key)
    set("tab", next.tab)
    set("cuenta", next.tab === "configuracion" ? next.account : undefined)
    set("vista", next.tab === "configuracion" && next.view === "personas" ? "personas" : undefined)
    set("persona", next.tab === "conversaciones" ? next.person : undefined)
    window.history.replaceState(null, "", url)
  }

  const goTo = (target: Target) => {
    go({
      tab: target.tab,
      view: "people" in target ? "personas" : "subcuentas",
      account: "account" in target ? target.account : undefined,
      person: "person" in target ? target.person : undefined,
    })
    window.scrollTo({ top: 0 })
  }

  return (
    <Tabs
      value={place.tab}
      onValueChange={(value) => go({ tab: value as LezgoIaTab, view: "subcuentas" })}
    >
      <TabsList
        variant="line"
        className="w-full justify-start overflow-x-auto border-b border-border pb-1"
      >
        {lezgoIaTabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value} className="flex-none px-2">
            {t.label}
            {t.value === "hoy" && attention > 0 && (
              <span
                aria-label={`${attention} por atender`}
                className="num rounded-full bg-status-warn/15 px-1.5 text-[11px] text-status-warn"
              >
                {attention}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="hoy" className="pt-3">
        <TodayTab data={data} mode={mode} onGo={goTo} />
      </TabsContent>
      <TabsContent value="equipos" className="pt-3">
        <TeamsTab data={data} mode={mode} onGo={goTo} />
      </TabsContent>
      <TabsContent value="conversaciones" className="pt-3">
        <ConversationsTab data={data} initialPerson={place.person} />
      </TabsContent>
      <TabsContent value="configuracion" className="pt-3">
        <SettingsTab
          data={data}
          delivery={delivery}
          account={place.account}
          view={place.view}
          onViewChange={(view) => go({ tab: "configuracion", view })}
        />
      </TabsContent>
    </Tabs>
  )
}
