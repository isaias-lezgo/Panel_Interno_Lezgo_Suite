"use client"

import { ConfigTab } from "@/components/lezgo-ia/config-tab"
import type { Delivery } from "@/components/lezgo-ia/lines-card"
import { RosterTab } from "@/components/lezgo-ia/roster-tab"
import type { LezgoIaData } from "@/data/lezgo-ia"
import { cn } from "@/lib/utils"

export type SettingsView = "subcuentas" | "personas"

const views: { value: SettingsView; label: string }[] = [
  { value: "subcuentas", label: "Subcuentas" },
  { value: "personas", label: "Personas y líneas" },
]

/** Qué hace la IA en cada subcuenta, y a quién y por qué número le escribe. */
export function SettingsTab({
  data,
  delivery,
  account,
  view,
  onViewChange,
}: {
  data: LezgoIaData
  delivery: Delivery | null
  account?: string
  view: SettingsView
  onViewChange: (view: SettingsView) => void
}) {
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Qué configurar" className="flex gap-1">
        {views.map((v) => (
          <button
            key={v.value}
            type="button"
            aria-pressed={view === v.value}
            onClick={() => onViewChange(v.value)}
            className={cn(
              "inline-flex h-8 items-center rounded-full border px-3 text-sm font-medium transition-colors",
              view === v.value
                ? "border-primary/50 bg-primary/10 text-foreground"
                : "border-border bg-card text-muted-foreground hover:border-input hover:text-foreground",
            )}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === "subcuentas" ? (
        <ConfigTab data={data} initialAccount={account} />
      ) : (
        <RosterTab data={data} delivery={delivery} />
      )}
    </div>
  )
}
