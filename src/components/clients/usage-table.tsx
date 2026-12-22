"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { SearchIcon } from "lucide-react"

import { EmptyState } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { usageLabel, usageOrder, type UsageStatus } from "@/lib/clients/usage"
import { money, relativeDays, shortDate, stampDateTime } from "@/lib/format"
import type { Currency, UsageRow } from "@/lib/types"
import { cn } from "@/lib/utils"

const count = (n: number) => n.toLocaleString("es-MX")

/** Lo más grave arriba; entre iguales, lo que más factura. Sin leer, al final. */
function bySeverity(a: UsageRow, b: UsageRow) {
  const rank = (r: UsageRow) =>
    r.usage ? usageOrder.indexOf(r.usage.status) : usageOrder.length
  return (
    rank(a) - rank(b) ||
    (b.mrr ?? -1) - (a.mrr ?? -1) ||
    a.locationName.localeCompare(b.locationName, "es")
  )
}

export function UsageTable({ rows, currency }: { rows: UsageRow[]; currency: Currency }) {
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState<UsageStatus | null>(null)

  const found = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows
      .filter((r) => !q || `${r.clientName} ${r.locationName}`.toLowerCase().includes(q))
      .sort(bySeverity)
  }, [rows, query])
  const shown = status ? found.filter((r) => r.usage?.status === status) : found

  if (rows.length === 0) {
    return (
      <EmptyState title="Ningún cliente tiene subcuenta enlazada">
        Enlázala desde la ficha del cliente para ver su uso aquí.
      </EmptyState>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div role="group" aria-label="Filtrar por estado" className="flex flex-wrap gap-1.5">
          {usageOrder.map((s) => {
            const total = found.filter((r) => r.usage?.status === s).length
            const active = status === s
            return (
              <button
                key={s}
                type="button"
                aria-pressed={active}
                title={usageLabel[s].rule}
                onClick={() => setStatus(active ? null : s)}
                className={cn(
                  "rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  total === 0 && !active && "opacity-50",
                )}
              >
                <StatusChip
                  tone={usageLabel[s].tone}
                  className={cn(
                    "h-7 px-2.5 hover:bg-muted",
                    active && "border-foreground/40 bg-muted",
                  )}
                >
                  {usageLabel[s].label}
                  <span className="num text-muted-foreground">{total}</span>
                </StatusChip>
              </button>
            )
          })}
        </div>
        <div className="relative ml-auto min-w-56 flex-1 sm:max-w-72">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar cliente o subcuenta"
            aria-label="Buscar cliente o subcuenta"
            className="h-8 pl-8 text-sm"
          />
        </div>
        <span className="num text-xs text-muted-foreground">
          {shown.length} de {rows.length}
        </span>
      </div>

      {status && (
        <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
          {usageLabel[status].label}: {usageLabel[status].rule}.
        </p>
      )}

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Subcuenta</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Por qué</TableHead>
              <TableHead className="text-right">Leads 30 d</TableHead>
              <TableHead className="text-right">30 d previos</TableHead>
              <TableHead>Último lead</TableHead>
              <TableHead>Último mensaje</TableHead>
              <TableHead className="text-right">MRR del cliente</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  Ninguna subcuenta coincide con esos filtros.
                </TableCell>
              </TableRow>
            )}
            {shown.map((r) => (
              <UsageLine key={r.locationId} row={r} currency={currency} />
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

const dash = <span className="text-muted-foreground">—</span>

function UsageLine({ row, currency }: { row: UsageRow; currency: Currency }) {
  const { usage } = row
  const legible = usage !== null && usage.status !== "no_access"
  const when = (at: string | null) =>
    at ? <span title={stampDateTime(at)}>{relativeDays(at)}</span> : "Nunca"

  return (
    <TableRow className="group">
      <TableCell>
        <Link href={`/clientes/${row.clientSlug}`} className="block min-w-40">
          <span className="block max-w-56 truncate font-medium group-hover:text-primary">
            {row.locationName}
          </span>
          <span className="block max-w-56 truncate text-xs text-muted-foreground">
            {row.clientName}
            {row.orphaned && " · sin oportunidad"}
          </span>
        </Link>
      </TableCell>
      <TableCell>
        {usage ? (
          <>
            <StatusChip tone={usageLabel[usage.status].tone}>
              {usageLabel[usage.status].label}
            </StatusChip>
            {row.since && (
              <span className="mt-1 block text-xs text-muted-foreground">
                desde el {shortDate(row.since)}
              </span>
            )}
          </>
        ) : (
          <StatusChip tone="idle">Sin leer</StatusChip>
        )}
      </TableCell>
      <TableCell className="min-w-64 text-sm whitespace-normal">
        {usage ? (
          <>
            {usage.reasons.map((reason) => (
              <span key={reason} className="block">
                {reason}
              </span>
            ))}
            {usage.imports.map((i) => (
              <span key={i.day} className="block text-xs text-muted-foreground">
                Sin contar {count(i.count)} contactos del {shortDate(i.day)}: parecen
                importados
              </span>
            ))}
          </>
        ) : (
          <span className="text-muted-foreground">
            Aparece en la siguiente lectura
          </span>
        )}
      </TableCell>
      <TableCell data-num className="text-right">
        {legible ? count(usage.leads30) : dash}
      </TableCell>
      <TableCell data-num className="text-right text-muted-foreground">
        {legible ? count(usage.leadsPrev30) : dash}
      </TableCell>
      <TableCell className="text-sm whitespace-nowrap">
        {legible ? when(row.lastLeadAt) : dash}
      </TableCell>
      <TableCell className="text-sm whitespace-nowrap">
        {!legible ? (
          dash
        ) : row.lastMessageAt ? (
          when(row.lastMessageAt)
        ) : (
          <span className="text-muted-foreground">Ninguno en 60 días</span>
        )}
      </TableCell>
      <TableCell data-num className="text-right">
        {row.mrr === null ? dash : money(row.mrr, currency)}
        {row.clientLocations > 1 && (
          <span className="block text-xs text-muted-foreground">
            entre {row.clientLocations} subcuentas
          </span>
        )}
      </TableCell>
    </TableRow>
  )
}
