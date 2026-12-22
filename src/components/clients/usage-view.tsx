"use client"

import { useState } from "react"
import { LayoutGridIcon, Table2Icon } from "lucide-react"

import { Instrument } from "@/components/panel/page-header"
import { Button } from "@/components/ui/button"
import type { Currency, UsageRow } from "@/lib/types"
import { cn } from "@/lib/utils"

import { groupFill, groupLabel, groupOrder, groupRows, UsageBoardView } from "./usage-board"
import { UsageTable } from "./usage-table"

type View = "tablero" | "tabla"

const views: { key: View; label: string; icon: typeof LayoutGridIcon }[] = [
  { key: "tablero", label: "Tablero", icon: LayoutGridIcon },
  { key: "tabla", label: "Tabla", icon: Table2Icon },
]

/** La pestaña Uso: cómo se reparte la cartera y, debajo, el tablero o la tabla. */
export function UsageView({
  rows,
  currency,
  hint,
  initialView,
}: {
  rows: UsageRow[]
  currency: Currency
  hint: string
  initialView: View
}) {
  const [view, setView] = useState<View>(initialView)
  const groups = groupRows(rows)
  const present = groupOrder.filter((g) => groups[g].length > 0)

  const choose = (next: View) => {
    setView(next)
    const url = new URL(window.location.href)
    if (next === "tabla") url.searchParams.set("vista", next)
    else url.searchParams.delete("vista")
    window.history.replaceState(null, "", url)
  }

  return (
    <div className="space-y-6">
      <Instrument
        label="Salud de la cartera"
        hint={hint}
        action={
          <div role="group" aria-label="Forma de ver el uso" className="flex shrink-0 gap-1">
            {views.map(({ key, label, icon: Icon }) => (
              <Button
                key={key}
                size="sm"
                variant={view === key ? "secondary" : "ghost"}
                aria-pressed={view === key}
                onClick={() => choose(key)}
              >
                <Icon aria-hidden />
                {label}
              </Button>
            ))}
          </div>
        }
      >
        {present.length > 0 && (
          <div className="space-y-3 px-4 py-4">
            <div aria-hidden className="flex h-2.5 gap-0.5">
              {present.map((g) => (
                <span
                  key={g}
                  className={cn("min-w-1 rounded-sm", groupFill(g))}
                  style={{ flexGrow: groups[g].length, flexBasis: 0 }}
                />
              ))}
            </div>
            <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
              {present.map((g) => (
                <li key={g} className="flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={cn("size-2 rounded-full", groupFill(g))}
                  />
                  {groupLabel[g].label}
                  <span className="num text-muted-foreground">{groups[g].length}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Instrument>

      {view === "tabla" || rows.length === 0 ? (
        <Instrument label="Uso por subcuenta">
          <UsageTable rows={rows} currency={currency} />
        </Instrument>
      ) : (
        <UsageBoardView rows={rows} currency={currency} />
      )}
    </div>
  )
}
