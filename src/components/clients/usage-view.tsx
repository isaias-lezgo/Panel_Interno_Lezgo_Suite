"use client"

import { useState } from "react"
import { LayoutGridIcon, Table2Icon } from "lucide-react"

import { Instrument } from "@/components/panel/page-header"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { mrrByGroup, type GroupMoney, type UsageGroup } from "@/lib/clients/usage"
import { money } from "@/lib/format"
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
  const byGroup = mrrByGroup(rows)
  const total = [...byGroup.values()].reduce((sum, g) => sum + g.mrr, 0)
  const tip = (g: UsageGroup) => (
    <GroupTip label={groupLabel[g].label} sum={byGroup.get(g)!} total={total} currency={currency} />
  )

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
          <div className="space-y-1 px-4 pt-2 pb-4">
            {/* La barra es para el puntero; con teclado, la leyenda dice lo mismo. */}
            <div aria-hidden className="flex gap-0.5">
              {present.map((g) => (
                <Tooltip key={g}>
                  <TooltipTrigger
                    tabIndex={-1}
                    className="group/seg min-w-1 cursor-default py-2"
                    style={{ flexGrow: groups[g].length, flexBasis: 0 }}
                  >
                    <span
                      className={cn(
                        "block h-2.5 rounded-sm transition-transform group-hover/seg:scale-y-150",
                        groupFill(g),
                      )}
                    />
                  </TooltipTrigger>
                  {tip(g)}
                </Tooltip>
              ))}
            </div>
            <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
              {present.map((g) => (
                <li key={g}>
                  <Tooltip>
                    <TooltipTrigger
                      aria-label={`${groupLabel[g].label}: ${groups[g].length} subcuentas, ${money(byGroup.get(g)!.mrr, currency)} de MRR`}
                      className="flex cursor-default items-center gap-1.5 rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <span
                        aria-hidden
                        className={cn("size-2 rounded-full", groupFill(g))}
                      />
                      {groupLabel[g].label}
                      <span className="num text-muted-foreground">{groups[g].length}</span>
                    </TooltipTrigger>
                    {tip(g)}
                  </Tooltip>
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

const clientCount = (n: number) => `${n} ${n === 1 ? "cliente" : "clientes"}`

/** Lo que vale un grupo. El MRR es del cliente: quien tiene varias subcuentas cuenta una vez. */
function GroupTip({
  label,
  sum,
  total,
  currency,
}: {
  label: string
  sum: GroupMoney
  total: number
  currency: Currency
}) {
  return (
    <TooltipContent className="block space-y-0.5 py-2">
      <p>{label}</p>
      <p className="num text-base font-medium">{money(sum.mrr, currency)} al mes</p>
      <p className="num opacity-80">
        {total > 0 && `${Math.round((sum.mrr / total) * 100)}% del MRR · `}
        {clientCount(sum.clients)}
        {sum.withoutMrr > 0 && ` (${sum.withoutMrr} sin MRR)`}
      </p>
      {sum.elsewhere > 0 && (
        <p className="num opacity-80">
          {sum.elsewhere === 1
            ? "Otro cliente cuenta en un grupo más sano por otra subcuenta"
            : `Otros ${sum.elsewhere} clientes cuentan en un grupo más sano por otra subcuenta`}
        </p>
      )}
    </TooltipContent>
  )
}
