"use client"

import { useState } from "react"
import { ChevronDownIcon, ListFilterIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  applyFilters,
  filterLabel,
  filterOrder,
  isActive,
  noFilters,
  optionsFor,
  valueLabel,
  without,
  type ColumnFilters,
  type FilterOption,
  type Range,
  type SetColumn,
} from "@/lib/clients/filters"
import type { PortfolioRow } from "@/lib/clients/portfolio"
import { money } from "@/lib/format"
import type { Currency } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Muchas opciones —etapas, subcuentas— piden una caja para acotarlas. */
const BUSCAR_DESDE = 8

type Props = {
  /** Lo que dejan la vista y la búsqueda: sobre esto cuentan las opciones. */
  rows: PortfolioRow[]
  filters: ColumnFilters
  onChange: (next: ColumnFilters) => void
  currency: Currency
  now: Date
}

const setValues = (
  filters: ColumnFilters,
  column: SetColumn,
  next: string[],
): ColumnFilters => ({ ...filters, sets: { ...filters.sets, [column]: next } })

/** Todos los filtros en un solo panel, un dato por renglón que se despliega. */
export function FilterPanel({
  rows,
  filters,
  onChange,
  currency,
  now,
  withUsage,
}: Props & { withUsage: boolean }) {
  const columns = filterOrder.filter((c) => c !== "uso" || withUsage)
  const active = columns.filter((c) => isActive(c, filters)).length

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={active ? `Filtros, ${active} en uso` : "Filtros"}
          />
        }
      >
        <ListFilterIcon aria-hidden />
        Filtros
        {active > 0 && <span className="num text-primary">{active}</span>}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Filtros de la cartera"
        className="max-h-[min(32rem,var(--available-height))] w-[min(21rem,calc(100vw-2rem))] gap-0 overflow-y-auto p-1.5"
      >
        {columns.map((column) => (
          <details key={column} name="filtros-cartera" className="group/filtro">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-2 text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
              <span className="shrink-0">{filterLabel[column]}</span>
              <span className="num ml-auto min-w-0 truncate text-xs text-primary">
                {column === "mrr"
                  ? rangeLabel(filters.mrr, currency)
                  : filters.sets[column]
                      ?.map((v) => valueLabel(column, v))
                      .join(", ")}
              </span>
              <ChevronDownIcon
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/filtro:rotate-180"
              />
            </summary>
            <div className="pb-2">
              {column === "mrr" ? (
                <RangeFields
                  currency={currency}
                  value={filters.mrr}
                  onChange={(mrr) => onChange({ ...filters, mrr })}
                />
              ) : (
                <SetFields
                  label={filterLabel[column]}
                  // El conteo dice cuántas filas quedarían al marcar la opción.
                  options={withSelected(
                    column,
                    optionsFor(
                      column,
                      applyFilters(rows, without(filters, column), now),
                      now,
                    ),
                    filters.sets[column] ?? [],
                  )}
                  selected={filters.sets[column] ?? []}
                  onChange={(next) => onChange(setValues(filters, column, next))}
                />
              )}
            </div>
          </details>
        ))}
        {active > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 justify-start"
            onClick={() => onChange(noFilters)}
          >
            Quitar todos los filtros
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** Lo ya elegido no desaparece de la lista aunque hoy no le toque ninguna fila. */
const withSelected = (
  column: SetColumn,
  options: FilterOption[],
  selected: string[],
) =>
  options.concat(
    selected
      .filter((v) => !options.some((o) => o.value === v))
      .map((value) => ({ value, label: valueLabel(column, value), count: 0 })),
  )

function SetFields({
  label,
  options,
  selected,
  onChange,
}: {
  label: string
  options: FilterOption[]
  selected: string[]
  onChange: (next: string[]) => void
}) {
  const [query, setQuery] = useState("")
  const q = query.trim().toLowerCase()
  const shown = q
    ? options.filter((o) => o.label.toLowerCase().includes(q))
    : options

  return (
    <div role="group" aria-label={label}>
      {options.length > BUSCAR_DESDE && (
        <div className="px-2 pb-1">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Buscar en ${label.toLowerCase()}`}
            aria-label={`Buscar en ${label}`}
            className="h-7 text-sm"
          />
        </div>
      )}
      <div className="max-h-64 overflow-y-auto">
        {shown.length === 0 && (
          <p className="px-2 py-3 text-center text-xs text-muted-foreground">
            Nada coincide.
          </p>
        )}
        {shown.map((o) => {
          const on = selected.includes(o.value)
          return (
            <label
              key={o.value}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60",
                o.count === 0 && !on && "text-muted-foreground",
              )}
            >
              <Checkbox
                checked={on}
                onCheckedChange={(next) =>
                  onChange(
                    next
                      ? [...selected, o.value]
                      : selected.filter((v) => v !== o.value),
                  )
                }
              />
              <span className="min-w-0 flex-1 break-words">{o.label}</span>
              <span className="num text-xs text-muted-foreground">{o.count}</span>
            </label>
          )
        })}
      </div>
    </div>
  )
}

const parse = (raw: string) => {
  const n = Number(raw.replace(/[^\d.]/g, ""))
  return raw.trim() === "" || Number.isNaN(n) ? null : n
}

function RangeFields({
  currency,
  value,
  onChange,
}: {
  currency: Currency
  value: Range
  onChange: (next: Range) => void
}) {
  return (
    <div className="space-y-2 px-2">
      <p className="text-xs text-muted-foreground">
        Al mes, en {currency.toUpperCase()}. Quien no tiene MRR queda fuera.
      </p>
      <div className="grid grid-cols-2 gap-2">
        {(["min", "max"] as const).map((k) => (
          <label key={k} className="grid gap-1 text-xs">
            {k === "min" ? "Desde" : "Hasta"}
            <Input
              inputMode="numeric"
              value={value[k] ?? ""}
              onChange={(e) => onChange({ ...value, [k]: parse(e.target.value) })}
              placeholder={k === "min" ? "0" : "Sin tope"}
              className="num h-7 text-sm"
            />
          </label>
        ))}
      </div>
    </div>
  )
}

function rangeLabel({ min, max }: Range, currency: Currency) {
  const amount = (units: number) => money(units * 100, currency)
  const code = currency.toUpperCase()
  if (min !== null && max !== null) return `${amount(min)} a ${amount(max)} ${code}`
  if (min !== null) return `desde ${amount(min)} ${code}`
  if (max !== null) return `hasta ${amount(max)} ${code}`
  return ""
}

/** Los filtros puestos, uno por ficha. Apretar una la quita. */
export function FilterChips({
  filters,
  onChange,
  currency,
}: Pick<Props, "filters" | "onChange" | "currency">) {
  const chips = filterOrder.flatMap((column) => {
    if (column === "mrr") {
      return isActive("mrr", filters)
        ? [
            {
              key: "mrr",
              label: filterLabel.mrr,
              value: rangeLabel(filters.mrr, currency),
              next: without(filters, "mrr"),
            },
          ]
        : []
    }
    const chosen = filters.sets[column] ?? []
    return chosen.map((v) => ({
      key: `${column}:${v}`,
      label: filterLabel[column],
      value: valueLabel(column, v),
      next: setValues(filters, column, chosen.filter((x) => x !== v)),
    }))
  })

  return chips.map((c) => (
    <Button
      key={c.key}
      variant="secondary"
      size="xs"
      className="max-w-full"
      aria-label={`Quitar filtro ${c.label}: ${c.value}`}
      onClick={() => onChange(c.next)}
    >
      <span className="text-muted-foreground">{c.label}</span>
      <span className="num min-w-0 truncate">{c.value}</span>
      <XIcon aria-hidden />
    </Button>
  ))
}
