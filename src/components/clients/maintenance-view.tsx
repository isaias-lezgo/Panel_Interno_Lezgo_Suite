"use client"

import { useState } from "react"
import { XIcon } from "lucide-react"

import { EmptyState, Instrument } from "@/components/panel/page-header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { boardFilters, inFilter, type BoardFilter, type MaintenanceRow } from "@/lib/maintenance/board"
import { plain } from "@/lib/mcp/answer"
import type { Currency } from "@/lib/types"
import { cn } from "@/lib/utils"

import { MaintenanceClient } from "./maintenance-client"

const tile: Record<BoardFilter, { label: string; detail: string; empty: string }> = {
  recomendar: {
    label: "Por recomendar",
    detail: "clientes con mensaje listo",
    empty: "Nada que recomendar hoy",
  },
  nuestro: {
    label: "Nos toca a nosotros",
    detail: "clientes con algo que arreglar",
    empty: "No hay nada que arreglar de nuestro lado",
  },
  seguimiento: {
    label: "En seguimiento",
    detail: "esperando a ver si mejora",
    empty: "Todavía no hay recomendaciones enviadas",
  },
  mejoraron: {
    label: "Mejoraron",
    detail: "en los últimos 30 días",
    empty: "Todavía no hay resultados: salen a los 28 días de enviar",
  },
}

/** La pestaña Mantenimiento: cuatro cifras que filtran y un bloque por cliente. */
export function MaintenanceView({
  rows,
  currency,
  today,
  hint,
  initialClient,
}: {
  rows: MaintenanceRow[]
  currency: Currency
  today: string
  hint: string
  /** Slug del cliente con el que se abre desde su ficha. */
  initialClient: string | null
}) {
  const opened = rows.find((r) => r.clientSlug === initialClient)
  const [filter, setFilter] = useState<BoardFilter | null>(opened ? null : "recomendar")
  const [query, setQuery] = useState(opened?.clientName ?? "")

  const needle = plain(query.trim())
  const shown = rows.filter(
    (r) =>
      (!filter || inFilter(r, filter, today)) &&
      (!needle || plain([r.clientName, ...r.locations.map((l) => l.name)].join(" ")).includes(needle)),
  )

  return (
    <div className="space-y-4">
      <div className="@container">
        <div
          role="group"
          aria-label="Resumen de mantenimiento"
          className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border @3xl:grid-cols-4"
        >
          {boardFilters.map((key) => {
            const on = filter === key
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(on ? null : key)}
                className={cn(
                  "relative flex min-w-0 flex-col bg-card px-4 py-3.5 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  on &&
                    "bg-secondary after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-foreground",
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="eyebrow">{tile[key].label}</span>
                  {on && <XIcon aria-hidden className="size-3.5 shrink-0" />}
                </span>
                <span className="num mt-1.5 text-xl font-medium @3xl:text-2xl">
                  {rows.filter((r) => inFilter(r, key, today)).length}
                </span>
                <span className="mt-0.5 text-xs text-muted-foreground">{tile[key].detail}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar cliente o subcuenta"
          aria-label="Buscar cliente o subcuenta"
          className="w-full sm:w-72"
        />
        <p role="status" className="num text-xs text-muted-foreground">
          {shown.length} de {rows.length} clientes · {hint}
        </p>
        {filter && (
          <Button size="sm" variant="ghost" className="sm:ml-auto" onClick={() => setFilter(null)}>
            Ver todos los clientes
          </Button>
        )}
      </div>

      {shown.length === 0 ? (
        <Instrument label={filter ? tile[filter].label : "Clientes"}>
          <EmptyState
            title={needle ? "Ningún cliente coincide" : filter ? tile[filter].empty : "Todavía no hay lecturas"}
          >
            {needle ? "Revisa el nombre o quita el filtro." : undefined}
          </EmptyState>
        </Instrument>
      ) : (
        shown.map((row) => (
          <MaintenanceClient key={row.clientId} row={row} currency={currency} today={today} />
        ))
      )}
    </div>
  )
}
