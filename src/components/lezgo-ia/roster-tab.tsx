"use client"

import { useMemo, useState, useTransition } from "react"
import { RefreshCwIcon, SearchIcon } from "lucide-react"
import { toast } from "sonner"

import { assignLine, syncRosterNow } from "@/app/(panel)/lezgo-ia/actions"
import { LineSelect, LinesCard, type Delivery } from "@/components/lezgo-ia/lines-card"

import { EmptyState, Instrument } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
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
 * esté en varias subcuentas. El teléfono se corrige en el usuario de
 * GoHighLevel y el rol en la configuración de cada subcuenta; aquí se elige
 * la línea por la que le llegan sus avisos y se pasan los contactos a la
 * subcuenta Lezgo IA. `delivery` es `null` con datos de ejemplo.
 */
export function RosterTab({ data, delivery }: { data: LezgoIaData; delivery: Delivery | null }) {
  const [busy, start] = useTransition()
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

  const linkOf = useMemo(
    () => new Map((delivery?.links ?? []).map((l) => [l.ghlUserId, l])),
    [delivery],
  )
  const withoutLine = rows.filter(
    (p) => p.issues.length === 0 && linkOf.has(p.id) && linkOf.get(p.id)!.line === null,
  )

  const sync = () =>
    start(async () => {
      const r = await syncRosterNow()
      if (!r.ok) {
        toast.error("No se pasó el padrón", { description: r.error })
        return
      }
      const summary = `${r.created} creados, ${r.updated} actualizados, ${r.unchanged} sin cambios${r.left > 0 ? `, ${r.left} dados de baja` : ""}`
      if (r.failed.length > 0) {
        toast.error(`${r.failed.length} contactos fallaron`, {
          description: `${summary}. ${r.failed.slice(0, 3).map((f) => `${f.name}: ${f.error}`).join("; ")}`,
        })
      } else if (r.held > 0) {
        toast.warning(`${r.held} bajas sin aplicar`, {
          description: `${summary}. Son demasiadas de golpe: puede ser una falla de GoHighLevel. Revisa que esos usuarios de verdad ya no existan.`,
        })
      } else toast.success("Contactos al día en Lezgo IA", { description: summary })
    })

  const distribute = () =>
    start(async () => {
      const r = await assignLine({ userIds: withoutLine.map((p) => p.id), line: "auto" })
      if (!r.ok) toast.error("No se repartieron", { description: r.error })
      else
        toast.success(`${r.assigned} con línea`, {
          description: r.left > 0 ? `${r.left} no cupieron: agrega una línea o sube el cupo.` : undefined,
        })
    })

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
    <div className="space-y-4">
    {delivery && <LinesCard delivery={delivery} />}
    <Instrument
      label="Padrón"
      hint="A quién le escribe Lezgo IA: una fila por persona, con sus subcuentas y su rol en cada una"
      action={
        <div className="flex items-center gap-3">
          <span className="num text-xs text-muted-foreground">
            {rows.length} de {roster.totals.people}
          </span>
          {delivery && (
            <Button size="sm" variant="outline" onClick={sync} disabled={busy}>
              <RefreshCwIcon aria-hidden /> {busy ? "Trabajando…" : "Actualizar contactos"}
            </Button>
          )}
        </div>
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
        {delivery && delivery.lines.some((l) => l.active) && withoutLine.length > 0 && (
          <AlertDialog>
            <AlertDialogTrigger
              render={<Button size="sm" variant="ghost" disabled={busy} className="ml-auto" />}
            >
              Repartir {withoutLine.length} sin línea
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>¿Repartir a {withoutLine.length} personas?</AlertDialogTitle>
                <AlertDialogDescription>
                  Son las de la lista que ves ahora. Cada una recibe la línea activa más vacía, en
                  orden alfabético y hasta llenar los cupos. Quien ya tiene línea la conserva.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction onClick={distribute}>Repartir</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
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
                {delivery && <TableHead>Línea</TableHead>}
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
                  {delivery && (
                    <TableCell>
                      <LineSelect
                        person={p}
                        link={linkOf.get(p.id)}
                        lines={delivery.lines}
                      />
                    </TableCell>
                  )}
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
        {delivery &&
          " “Actualizar contactos” crea en la subcuenta Lezgo IA a quien falte, con sus subcuentas en Empresa y su rol; no manda mensajes."}
      </p>
    </Instrument>
    </div>
  )
}

/** "+524423838926" → "+52 442 383 8926". Otros países se dejan como están. */
export function displayPhone(phone: string) {
  const mx = /^\+52(\d{3})(\d{3})(\d{4})$/.exec(phone)
  return mx ? `+52 ${mx[1]} ${mx[2]} ${mx[3]}` : phone
}
