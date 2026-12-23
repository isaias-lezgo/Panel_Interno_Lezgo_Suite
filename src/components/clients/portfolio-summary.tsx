"use client"

import { XIcon } from "lucide-react"

import {
  inView,
  missingLocation,
  missingStripe,
  viewTotal,
  type PortfolioRow,
  type ViewKey,
} from "@/lib/clients/portfolio"
import { money } from "@/lib/format"
import type { Currency } from "@/lib/types"
import { cn } from "@/lib/utils"

type Tile = {
  view: ViewKey
  label: string
  value: string
  detail: string
}

/**
 * Las cifras que piden algo. Cuentan siempre toda la cartera activa, sin
 * importar la búsqueda ni los filtros, y cada una deja en la lista a los
 * clientes que cuenta. Apretar la activa regresa a la cartera completa.
 */
export function PortfolioSummary({
  clients,
  currency,
  now,
  view,
  onView,
  withUsage,
}: {
  clients: PortfolioRow[]
  currency: Currency
  now: Date
  view: ViewKey
  onView: (next: ViewKey) => void
  withUsage: boolean
}) {
  const code = currency.toUpperCase()
  const active = clients.filter((c) => inView("activos", c, now))
  const all = viewTotal("activos", clients, now)
  const due = viewTotal("vencen7", clients, now)
  const unlinked = viewTotal("sin_enlazar", clients, now)
  const risk = viewTotal("riesgo", clients, now)
  const unconverted = active.reduce((s, c) => s + c.unconvertedSubs, 0)
  const ofMrr = (mrr: number) => `${money(mrr, currency)} ${code} de MRR`

  const tiles: Tile[] = [
    {
      view: "activos",
      label: `MRR de la cartera, ${code}`,
      value: money(all.mrr, currency),
      detail: [
        `${all.count} ${all.count === 1 ? "cliente activo" : "clientes activos"}`,
        unconverted > 0 &&
          `${unconverted} ${unconverted === 1 ? "suscripción" : "suscripciones"} sin convertir`,
      ]
        .filter(Boolean)
        .join(" · "),
    },
    {
      view: "vencen7",
      label: "Vencen en 7 días",
      value: String(due.count),
      detail: ofMrr(due.mrr),
    },
    {
      view: "riesgo",
      label: "En riesgo",
      value: withUsage ? String(risk.count) : "—",
      detail: withUsage ? ofMrr(risk.mrr) : "Sin lectura de salud",
    },
    {
      view: "sin_enlazar",
      label: "Sin enlazar",
      value: String(unlinked.count),
      detail: `${active.filter(missingStripe).length} sin Stripe · ${active.filter(missingLocation).length} sin subcuenta`,
    },
  ]

  return (
    <div className="@container">
      <div
        role="group"
        aria-label="Resumen de la cartera"
        className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border @3xl:grid-cols-4"
      >
        {tiles.map((t) => {
          const on = view === t.view
          return (
            <button
              key={t.view}
              type="button"
              aria-pressed={on}
              disabled={t.view === "riesgo" && !withUsage}
              onClick={() => onView(on ? "activos" : t.view)}
              className={cn(
                "relative flex min-w-0 flex-col bg-card px-4 py-3.5 text-left transition-colors outline-none enabled:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                on &&
                  "bg-secondary after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-foreground",
              )}
            >
              <span className="flex items-start justify-between gap-2">
                <span className="eyebrow">{t.label}</span>
                {on && t.view !== "activos" && (
                  <XIcon aria-hidden className="size-3.5 shrink-0" />
                )}
              </span>
              <span className="num mt-1.5 text-xl font-medium @3xl:text-2xl">
                {t.value}
              </span>
              <span className="num mt-0.5 text-xs text-muted-foreground">
                {t.detail}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
