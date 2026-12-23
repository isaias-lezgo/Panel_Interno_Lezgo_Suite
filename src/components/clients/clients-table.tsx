"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronsUpDownIcon,
  SearchIcon,
} from "lucide-react"

import { EmptyState, Instrument } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { FieldKey } from "@/lib/clients/fields"
import {
  applyFilters,
  filterOrder,
  isActive,
  noFilters,
  type ColumnFilters,
} from "@/lib/clients/filters"
import {
  firstDir,
  inView,
  matchesQuery,
  missingLocation,
  missingStripe,
  nextSort,
  plain,
  sameName,
  sortRows,
  sumMrr,
  viewTotal,
  type PortfolioRow,
  type Sort,
  type SortKey,
  type ViewKey,
} from "@/lib/clients/portfolio"
import { money, stampDate } from "@/lib/format"
import type { Currency } from "@/lib/types"
import { cn } from "@/lib/utils"

import { CellLink, DueCell, PlanCell, StateCell } from "./client-cells"
import { FieldPicker, useFields } from "./columns"
import { FilterChips, FilterPanel } from "./filter-panel"
import { PortfolioSummary } from "./portfolio-summary"

/** Las vistas que no están ya en el resumen de arriba. */
const pills: { view: ViewKey; label: string }[] = [
  { view: "vencen30", label: "Vencen en 30 días" },
  { view: "implementacion", label: "En implementación" },
  { view: "soporte", label: "Con servicio técnico" },
  { view: "sin_mrr", label: "Sin MRR" },
]

const sortLabel: Record<SortKey, string> = {
  mrr: "Mayor MRR",
  vencimiento: "Vencimiento más próximo",
  estado: "Salud más grave",
  cliente: "Nombre A–Z",
  plan: "Plan más alto",
  cerrado: "Cierre más reciente",
}

/** El dato por el que ordena cada columna; el nombre siempre está a la vista. */
const sortField: Record<SortKey, FieldKey | null> = {
  cliente: null,
  estado: "uso",
  plan: "plan",
  vencimiento: "vencimiento",
  mrr: "mrr",
  cerrado: "cerrado",
}

/** Las columnas de la tabla ancha, los datos que las encienden y su proporción. */
const columns: {
  key: SortKey
  fields: FieldKey[]
  width: string
  right?: boolean
}[] = [
  { key: "cliente", fields: [], width: "minmax(0,2.5fr)" },
  { key: "estado", fields: ["etapa", "uso"], width: "minmax(0,2fr)" },
  { key: "plan", fields: ["plan"], width: "minmax(0,1.6fr)" },
  { key: "vencimiento", fields: ["vencimiento"], width: "minmax(0,1.4fr)" },
  { key: "mrr", fields: ["mrr"], width: "minmax(0,1.1fr)", right: true },
  { key: "cerrado", fields: ["cerrado"], width: "minmax(0,1fr)" },
]

/**
 * La cartera: resumen, vistas y lista. La lista es una sola tabla con filas
 * en `grid`: ancha se alinea en columnas y angosta se apila. `display: grid`
 * le quita a la tabla su semántica en algunos navegadores; por eso los `role`
 * van escritos.
 */
export function ClientsTable({
  clients,
  currency,
  now: nowIso,
  hint,
  withUsage,
}: {
  clients: PortfolioRow[]
  currency: Currency
  /** La hora del servidor, para que los días cuenten igual en los dos lados. */
  now: string
  hint: string
  withUsage: boolean
}) {
  const [query, setQuery] = useState("")
  const [view, setView] = useState<ViewKey>("activos")
  const [sort, setSort] = useState<Sort>({ key: "mrr", dir: "desc" })
  const [filters, setFilters] = useState<ColumnFilters>(noFilters)
  const picker = useFields()

  const now = useMemo(() => new Date(nowIso), [nowIso])
  const has = (f: FieldKey) =>
    picker.fields.includes(f) && (f !== "uso" || withUsage)
  const shown = columns.filter(
    (c) => c.key === "cliente" || c.fields.some((f) => has(f)),
  )

  const inScope = useMemo(
    () => clients.filter((c) => inView(view, c, now)),
    [clients, view, now],
  )
  const base = useMemo(
    () => inScope.filter((c) => matchesQuery(c, query)),
    [inScope, query],
  )
  const rows = useMemo(
    () => sortRows(applyFilters(base, filters, now), sort),
    [base, filters, now, sort],
  )

  const former = viewTotal("huerfanos", clients, now)
  // Quien busca a un cliente que ya se fue tiene que saber dónde está.
  const formerMatches =
    query.trim() && view !== "huerfanos"
      ? clients.filter((c) => c.orphaned && matchesQuery(c, query)).length
      : 0

  const filtering = filterOrder.some((c) => isActive(c, filters))
  const dirty = filtering || query.trim() !== "" || view !== "activos"
  const clear = () => {
    setFilters(noFilters)
    setQuery("")
    setView("activos")
  }

  /** Esconder la columna que ordena dejaría un orden que nadie puede ver. */
  const toggleField = (key: FieldKey, on: boolean) => {
    picker.toggle(key, on)
    if (!on && sortField[sort.key] === key) setSort({ key: "cliente", dir: "asc" })
  }

  const pill = (key: ViewKey, label: string, count: number) => (
    <Button
      key={key}
      variant={view === key ? "secondary" : "ghost"}
      size="sm"
      aria-pressed={view === key}
      className={cn(
        "rounded-full border-border",
        view === key && "border-foreground",
      )}
      onClick={() => setView(view === key ? "activos" : key)}
    >
      {label}
      <span className="num text-muted-foreground">{count}</span>
    </Button>
  )

  return (
    <div className="space-y-4">
      <PortfolioSummary
        clients={clients}
        currency={currency}
        now={now}
        view={view}
        onView={setView}
        withUsage={withUsage}
      />

      <Instrument
        label={view === "huerfanos" ? "Ya no están en GoHighLevel" : "Cartera activa"}
        hint={hint}
      >
        <div className="@container">
          <div className="space-y-3 border-b border-border px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-56 flex-1">
                <SearchIcon
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Buscar por empresa, contacto, correo o subcuenta"
                  aria-label="Buscar clientes"
                  className="h-8 pl-8 text-sm"
                />
              </div>
              {/* Con la lista apilada no hay encabezados donde ordenar. */}
              <div className="@4xl:hidden">
                <Select
                  value={sort.key}
                  onValueChange={(v) => {
                    const key = v as SortKey
                    setSort({ key, dir: firstDir[key] })
                  }}
                >
                  <SelectTrigger size="sm" aria-label="Ordenar clientes">
                    <SelectValue>{(v: string) => sortLabel[v as SortKey]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(sortLabel) as SortKey[])
                      .filter((k) => k !== "estado" || withUsage)
                      .map((k) => (
                        <SelectItem key={k} value={k}>
                          {sortLabel[k]}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <FilterPanel
                rows={base}
                filters={filters}
                onChange={setFilters}
                currency={currency}
                now={now}
                withUsage={withUsage}
              />
              <FieldPicker {...picker} toggle={toggleField} />
            </div>

            <div role="group" aria-label="Vistas rápidas" className="flex flex-wrap items-center gap-1.5">
              {pills.map((p) =>
                pill(p.view, p.label, viewTotal(p.view, clients, now).count),
              )}
              {former.count > 0 && (
                <div className="flex items-center gap-1.5 @4xl:ml-auto">
                  {pill("huerfanos", "Ya no están en GHL", former.count)}
                </div>
              )}
            </div>

            <div className="flex min-h-6 flex-wrap items-center gap-1.5">
              <p aria-live="polite" className="num mr-1 text-xs text-muted-foreground">
                {rows.length === inScope.length
                  ? `${rows.length} ${rows.length === 1 ? "cliente" : "clientes"}`
                  : `${rows.length} de ${inScope.length} clientes`}
                {` · ${money(sumMrr(rows), currency)} ${currency.toUpperCase()} de MRR`}
              </p>
              <FilterChips filters={filters} onChange={setFilters} currency={currency} />
              {dirty && (
                <Button variant="ghost" size="xs" onClick={clear}>
                  Limpiar
                </Button>
              )}
            </div>
          </div>

          {rows.length === 0 ? (
            clients.length === 0 ? (
              <EmptyState title="Todavía no hay clientes">
                Aparecen al sincronizar las oportunidades ganadas de GoHighLevel.
              </EmptyState>
            ) : (
              <div className="pb-8 text-center">
                <EmptyState title="Ningún cliente coincide">
                  Prueba con otra búsqueda o quita algún filtro.
                </EmptyState>
                {dirty && (
                  <Button variant="outline" size="sm" onClick={clear}>
                    Ver la cartera completa
                  </Button>
                )}
              </div>
            )
          ) : (
            <table
              role="table"
              aria-label="Clientes"
              className="block text-sm"
              style={
                {
                  "--cols": shown.map((c) => c.width).join(" "),
                } as React.CSSProperties
              }
            >
              <thead role="rowgroup" className="hidden border-b border-border @4xl:block">
                <tr role="row" className="grid grid-cols-(--cols) gap-x-4 px-4">
                  {shown.map((c) => (
                    <SortHead
                      key={c.key}
                      column={c.key}
                      right={c.right}
                      sort={sort}
                      onSort={(key) => setSort(nextSort(sort, key))}
                      sortable={c.key !== "estado" || has("uso")}
                    >
                      {headLabel(c.key, currency)}
                    </SortHead>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup" className="block divide-y divide-border">
                {rows.map((c) => (
                  <ClientLine
                    key={c.id}
                    client={c}
                    has={has}
                    columns={new Set(shown.map((s) => s.key))}
                    query={query}
                    currency={currency}
                    now={now}
                  />
                ))}
              </tbody>
            </table>
          )}

          {formerMatches > 0 && (
            <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
              {formerMatches === 1
                ? "Otro cliente coincide, pero ya no está en GoHighLevel."
                : `Otros ${formerMatches} clientes coinciden, pero ya no están en GoHighLevel.`}{" "}
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={() => {
                  setFilters(noFilters)
                  setView("huerfanos")
                }}
              >
                {formerMatches === 1 ? "Verlo" : "Verlos"}
              </Button>
            </p>
          )}
        </div>
      </Instrument>
    </div>
  )
}

const headLabel = (key: SortKey, currency: Currency) =>
  ({
    cliente: "Cliente",
    estado: "Estado",
    plan: "Plan",
    vencimiento: "Vencimiento",
    mrr: `MRR, ${currency.toUpperCase()}`,
    cerrado: "Cierre",
  })[key]

function SortHead({
  column,
  right,
  sort,
  onSort,
  sortable,
  children,
}: {
  column: SortKey
  right?: boolean
  sort: Sort
  onSort: (key: SortKey) => void
  sortable: boolean
  children: React.ReactNode
}) {
  const on = sort.key === column
  const Icon = !on ? ChevronsUpDownIcon : sort.dir === "asc" ? ArrowUpIcon : ArrowDownIcon
  return (
    <th
      role="columnheader"
      scope="col"
      aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
      className={cn(
        "flex min-w-0 items-center py-1.5 text-xs font-medium text-muted-foreground",
        right && "justify-end",
      )}
    >
      {sortable ? (
        <Button
          variant="ghost"
          size="xs"
          className={cn(right ? "-mr-2" : "-ml-2", on && "text-foreground")}
          onClick={() => onSort(column)}
        >
          {children}
          <Icon aria-hidden className={cn(!on && "opacity-50")} />
        </Button>
      ) : (
        children
      )}
    </th>
  )
}

/** Cuántas subcuentas se nombran antes de contar las demás. */
const SUBCUENTAS = 2

function ClientLine({
  client: c,
  has,
  columns: shown,
  query,
  currency,
  now,
}: {
  client: PortfolioRow
  has: (f: FieldKey) => boolean
  columns: ReadonlySet<SortKey>
  query: string
  currency: Currency
  now: Date
}) {
  const href = `/clientes/${c.slug}`
  const q = plain(query)
  // El correo solo sale cuando es lo que se buscó: si no, no se entiende por
  // qué está la fila.
  const byEmail = q !== "" && c.email !== null && plain(c.email).includes(q)
  // Una sola subcuenta con el nombre del cliente no agrega nada.
  const ownName = c.locationNames.length === 1 && sameName(c.locationNames[0], c.name)
  const more = c.locationNames.length - SUBCUENTAS
  const missing = [
    missingStripe(c) && "Stripe",
    missingLocation(c) && "subcuenta",
  ].filter(Boolean)

  return (
    <tr
      role="row"
      // `relative` hace que el enlace del nombre cubra la fila entera.
      className="group relative isolate grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2.5 px-4 py-3 transition-colors hover:bg-muted/50 @4xl:grid-cols-(--cols)"
    >
      <td role="cell" className="order-1 min-w-0 @4xl:order-none">
        <Link
          href={href}
          className="font-medium break-words outline-none group-hover:text-primary after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
        >
          {c.name}
        </Link>
        {!sameName(c.contactName, c.name) && (
          <span className="block text-xs break-words text-muted-foreground">
            {c.contactName}
          </span>
        )}
        {byEmail && (
          <span className="block text-xs break-all text-muted-foreground">{c.email}</span>
        )}
        {has("subcuenta") && c.locationNames.length > 0 && !ownName && (
          <span className="block text-xs break-words text-muted-foreground">
            {c.locationNames.length === 1 ? "Subcuenta: " : "Subcuentas: "}
            {c.locationNames.slice(0, SUBCUENTAS).join(", ")}
            {more > 0 && (
              <CellLink
                href={href}
                className="inline"
                tip={c.locationNames.slice(SUBCUENTAS).map((n, i) => (
                  <p key={i}>{n}</p>
                ))}
              >
                {" "}
                <span className="num text-foreground">y {more} más</span>
              </CellLink>
            )}
          </span>
        )}
        {has("stripe") && c.subscriptionCount > 0 && (
          <span className="num block text-xs text-muted-foreground">
            {c.subscriptionCount}{" "}
            {c.subscriptionCount === 1 ? "suscripción" : "suscripciones"} de Stripe
          </span>
        )}
        {missing.length > 0 && !c.orphaned && (
          <StatusChip tone="warn" className="mt-1 whitespace-normal">
            Falta enlazar {missing.join(" y ")}
          </StatusChip>
        )}
      </td>

      {shown.has("estado") && (
        <td role="cell" className="order-3 col-span-2 min-w-0 @4xl:order-none @4xl:col-span-1">
          <StateCell
            href={href}
            stage={c.stage}
            health={c.health}
            showStage={has("etapa")}
            showHealth={has("uso")}
          />
        </td>
      )}

      {shown.has("plan") && (
        <td role="cell" className="order-4 min-w-0 @4xl:order-none">
          <PlanCell href={href} account={c.account} />
        </td>
      )}

      {shown.has("vencimiento") && (
        <td role="cell" className="order-5 min-w-0 @4xl:order-none">
          <DueCell href={href} field={c.account.licenseDueAt} now={now} />
        </td>
      )}

      {shown.has("mrr") && (
        <td
          role="cell"
          data-num
          className="order-2 min-w-0 text-right @4xl:order-none"
        >
          {c.mrr === null ? (
            <span className="text-muted-foreground">
              <span aria-hidden>—</span>
              <span className="sr-only">Sin MRR</span>
            </span>
          ) : (
            <span className={cn("font-medium", c.mrr === 0 && "text-muted-foreground")}>
              {money(c.mrr, currency)}
              <span className="text-xs font-normal text-muted-foreground @4xl:hidden">
                {" "}
                {currency.toUpperCase()} al mes
              </span>
            </span>
          )}
          {c.unconvertedSubs > 0 && (
            <span className="block text-xs text-muted-foreground">
              {c.unconvertedSubs} sin convertir
            </span>
          )}
        </td>
      )}

      {shown.has("cerrado") && (
        <td
          role="cell"
          className="num order-6 col-span-2 min-w-0 text-muted-foreground @4xl:order-none @4xl:col-span-1"
        >
          <span className="text-xs @4xl:hidden">Cierre: </span>
          {stampDate(c.wonAt)}
        </td>
      )}
    </tr>
  )
}
