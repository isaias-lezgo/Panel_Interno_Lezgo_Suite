"use client"

import { useMemo, useState } from "react"
import { SearchIcon } from "lucide-react"

import { EmptyState, Instrument } from "@/components/panel/page-header"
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
import { iaRoleLabel, type LezgoIaData } from "@/data/lezgo-ia"
import { buildRoster, rosterIssueLabel, type RosterPerson } from "@/lib/lezgo-ia/roster"
import { cn } from "@/lib/utils"

type Filter = "todos" | "listos" | "pendientes" | "varias" | "gerentes"

const filters: { value: Filter; label: string; match: (p: RosterPerson) => boolean }[] = [
  { value: "todos", label: "Todos", match: () => true },
  { value: "listos", label: "Listos", match: (p) => p.issues.length === 0 },
  { value: "pendientes", label: "Con pendientes", match: (p) => p.issues.length > 0 },
  { value: "varias", label: "En varias subcuentas", match: (p) => p.memberships.length > 1 },
  {
    value: "gerentes",
    label: "Gerentes",
    match: (p) => p.memberships.some((m) => m.role === "manager"),
  },
]

/**
 * El padrón: a quién le escribiría Lezgo IA, una fila por persona aunque
 * esté en varias subcuentas. Es de solo lectura: el teléfono se corrige en
 * el usuario de GoHighLevel y el rol en la configuración de cada subcuenta.
 */
export function RosterTab({ data }: { data: LezgoIaData }) {
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("todos")
  const roster = useMemo(() => buildRoster(data.subaccounts), [data.subaccounts])

  const counts = useMemo(
    () =>
      Object.fromEntries(
        filters.map((f) => [f.value, roster.people.filter(f.match).length]),
      ) as Record<Filter, number>,
    [roster],
  )

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const match = filters.find((f) => f.value === filter)!.match
    return roster.people.filter(match).filter(
      (p) =>
        !q ||
        [p.name, p.email ?? "", p.phone ?? "", p.phoneRaw ?? "", ...p.memberships.map((m) => m.subaccountName)].some(
          (v) => v.toLowerCase().includes(q),
        ),
    )
  }, [roster, query, filter])

  if (roster.people.length === 0) {
    return (
      <Instrument label="Padrón">
        <EmptyState title="Sin personas">
          Aparecen aquí los usuarios de cada subcuenta enlazada a un cliente.
        </EmptyState>
      </Instrument>
    )
  }

  return (
    <Instrument
      label="Padrón"
      hint="A quién le escribe Lezgo IA: una fila por persona, con sus subcuentas y su rol en cada una"
      action={
        <span className="num text-xs text-muted-foreground">
          {rows.length} de {roster.totals.people}
        </span>
      }
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar persona, teléfono o subcuenta…"
            aria-label="Buscar en el padrón"
            className="pl-8"
          />
        </div>
        <div role="group" aria-label="Filtrar el padrón" className="flex flex-wrap items-center gap-1">
          {filters.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              aria-pressed={filter === f.value}
              disabled={f.value !== "todos" && counts[f.value] === 0}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:opacity-40",
                filter === f.value
                  ? "border-primary/50 bg-primary/10 text-foreground"
                  : "border-border bg-card text-muted-foreground hover:border-input hover:text-foreground",
              )}
            >
              {f.label}
              <span className="num text-[10px] text-muted-foreground">{counts[f.value]}</span>
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState title="Nadie coincide">Quita el filtro o cambia la búsqueda.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Persona</TableHead>
                <TableHead>WhatsApp</TableHead>
                <TableHead>Subcuentas y rol</TableHead>
                <TableHead className="pr-4">Estado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id} className="align-top">
                  <TableCell className="pl-4">
                    <span className="block max-w-60 truncate font-medium">{p.name}</span>
                    {p.email && (
                      <span className="block max-w-60 truncate text-[11px] text-muted-foreground">
                        {p.email}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="num whitespace-nowrap">
                    {p.phone ? (
                      displayPhone(p.phone)
                    ) : (
                      <span className="text-muted-foreground">{p.phoneRaw ?? "—"}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <ul className="space-y-0.5">
                      {p.memberships.map((m) => (
                        <li key={m.subaccountId} className="text-sm">
                          <a
                            href={`?tab=configuracion&cuenta=${encodeURIComponent(m.subaccountId)}`}
                            className="rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                          >
                            {m.subaccountName}
                          </a>
                          <span className="text-muted-foreground">
                            {" "}
                            · {iaRoleLabel[m.role]}
                            {m.role === "advisor" && !m.alerts && ", sin avisos"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell className="pr-4">
                    {p.issues.length === 0 ? (
                      <StatusChip tone="live">Listo</StatusChip>
                    ) : (
                      <StatusChip tone={p.issues.includes("telefono-repetido") ? "risk" : "warn"}>
                        {p.issues.map((i) => rosterIssueLabel[i]).join(", ")}
                      </StatusChip>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
        <span className="num">{roster.totals.ready}</span> de{" "}
        <span className="num">{roster.totals.people}</span> con WhatsApp utilizable. El teléfono es
        el del usuario en GoHighLevel y se corrige allá; el rol se elige en la configuración de
        cada subcuenta. Un teléfono repetido son dos usuarios con el mismo número: Lezgo IA no
        sabría a cuál de los dos le contesta.
      </p>
    </Instrument>
  )
}

/** "+524423838926" → "+52 442 383 8926". Otros países se dejan como están. */
function displayPhone(phone: string) {
  const mx = /^\+52(\d{3})(\d{3})(\d{4})$/.exec(phone)
  return mx ? `+52 ${mx[1]} ${mx[2]} ${mx[3]}` : phone
}
