"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { ExternalLinkIcon, SearchIcon } from "lucide-react"

import { saveDecision } from "@/app/(panel)/limpieza/actions"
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  billingLabel,
  contradicts,
  matchesQuery,
  type CleanupRow,
  type Decision,
} from "@/lib/cleanup/rules"
import { relativeDays, stampDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"

type View = "delete" | "review" | "keep" | "marked"

const VIEWS: { key: View; label: string; detail: string; empty: string }[] = [
  {
    key: "delete",
    label: "Se puede borrar",
    detail: "Nadie la paga ni la usa",
    empty: "Ninguna subcuenta se puede borrar hoy",
  },
  {
    key: "review",
    label: "Revisar antes",
    detail: "Algo pide una segunda mirada",
    empty: "Nada por revisar",
  },
  {
    key: "keep",
    label: "Conservar",
    detail: "La pagan, se usa o es nuestra",
    empty: "Ninguna subcuenta en este grupo",
  },
  {
    key: "marked",
    label: "Marcadas para borrar",
    detail: "Falta borrarlas en GHL",
    empty: "Todavía no marcas ninguna para borrar",
  },
]

const inView = (r: CleanupRow, view: View) =>
  view === "marked" ? r.decision === "delete" : r.bucket === view

const choices = { pending: "Pendiente", delete: "Borrar", keep: "Conservar" } as const
type Choice = keyof typeof choices

export function CleanupView({ rows, hint }: { rows: CleanupRow[]; hint: string }) {
  const [view, setView] = useState<View>("delete")
  const [query, setQuery] = useState("")
  const current = VIEWS.find((v) => v.key === view)!
  const group = rows.filter((r) => inView(r, view))
  const shown = group.filter((r) => matchesQuery(r, query))

  return (
    <div className="space-y-4">
      <div className="@container">
        <div
          role="group"
          aria-label="Grupos de subcuentas"
          className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border @3xl:grid-cols-4"
        >
          {VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              aria-pressed={view === v.key}
              onClick={() => setView(v.key)}
              className={cn(
                "relative flex min-w-0 flex-col bg-card px-4 py-3.5 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                view === v.key &&
                  "bg-secondary after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-foreground",
              )}
            >
              <span className="eyebrow">{v.label}</span>
              <span className="num mt-1.5 text-xl font-medium @3xl:text-2xl">
                {rows.filter((r) => inView(r, v.key)).length}
              </span>
              <span className="mt-0.5 text-xs text-muted-foreground">{v.detail}</span>
            </button>
          ))}
        </div>
      </div>

      <Instrument label={current.label} hint={hint}>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <div className="relative min-w-56 flex-1 sm:max-w-72">
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar subcuenta, cliente o ID"
              aria-label="Buscar subcuenta, cliente o ID"
              className="h-8 pl-8 text-sm"
            />
          </div>
          <span className="num ml-auto text-xs text-muted-foreground">
            {shown.length} de {group.length}
          </span>
        </div>

        {shown.length === 0 ? (
          <EmptyState title={group.length === 0 ? current.empty : "Ninguna coincide con la búsqueda"}>
            {rows.length === 0 ? "Aprieta «Actualizar» para leer las subcuentas." : undefined}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Subcuenta</TableHead>
                  <TableHead>Por qué</TableHead>
                  <TableHead>Suscripción</TableHead>
                  <TableHead className="text-right">Contactos</TableHead>
                  <TableHead>Última actividad</TableHead>
                  <TableHead>Tu decisión</TableHead>
                  <TableHead>
                    <span className="sr-only">Abrir en GHL</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => (
                  <CleanupLine key={r.id} row={r} />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Instrument>
    </div>
  )
}

function CleanupLine({ row }: { row: CleanupRow }) {
  const billing = billingLabel[row.billing]
  const unknown = (
    <span className="text-muted-foreground">{row.inactive ? "No se ve" : "—"}</span>
  )

  return (
    <TableRow className="align-top">
      <TableCell className="whitespace-normal">
        <span className="block min-w-44 font-medium">{row.name}</span>
        {row.client &&
          (row.client.slug ? (
            <Link
              href={`/clientes/${row.client.slug}`}
              className="block text-xs text-muted-foreground underline-offset-2 hover:text-primary hover:underline"
            >
              {row.client.name}
            </Link>
          ) : (
            <span className="block text-xs text-muted-foreground">{row.client.name}</span>
          ))}
        <span className="mono block text-xs text-muted-foreground select-all">{row.id}</span>
      </TableCell>
      <TableCell className="min-w-72 text-sm whitespace-normal">
        {contradicts(row) && (
          <StatusChip tone="risk" className="mb-1">
            La marcaste para borrar, pero hoy toca conservarla
          </StatusChip>
        )}
        {row.reasons.map((reason) => (
          <span key={reason} className="block">
            {reason}
          </span>
        ))}
        {row.notes.map((note) => (
          <span key={note} className="mt-0.5 block text-xs text-muted-foreground">
            {note}
          </span>
        ))}
      </TableCell>
      <TableCell>
        <StatusChip tone={billing.tone}>{billing.label}</StatusChip>
      </TableCell>
      <TableCell data-num className="num text-right">
        {row.contacts === null ? unknown : row.contacts.toLocaleString("es-MX")}
      </TableCell>
      <TableCell className="text-sm whitespace-nowrap">
        {row.lastActivityAt ? (
          <span title={stampDateTime(row.lastActivityAt)}>{relativeDays(row.lastActivityAt)}</span>
        ) : row.contacts === null ? (
          unknown
        ) : (
          "Nunca"
        )}
      </TableCell>
      <TableCell>
        <DecisionCell row={row} />
      </TableCell>
      <TableCell>
        <Button
          size="icon-sm"
          variant="ghost"
          nativeButton={false}
          aria-label={`Abrir ${row.name} en GHL`}
          title="Abrir en GHL"
          render={
            <a
              href={`https://login.lezgosuite.com/location/${row.id}`}
              target="_blank"
              rel="noreferrer"
            />
          }
        >
          <ExternalLinkIcon />
        </Button>
      </TableCell>
    </TableRow>
  )
}

function DecisionCell({ row }: { row: CleanupRow }) {
  const [, start] = useTransition()
  const [choice, setChoice] = useState<Choice>(row.decision ?? "pending")
  const [note, setNote] = useState(row.note ?? "")
  const [saved, setSaved] = useState({ choice, note })
  const [error, setError] = useState<string | null>(null)

  const save = (next: { choice: Choice; note: string }) => {
    if (next.choice === saved.choice && next.note.trim() === saved.note.trim()) return
    start(async () => {
      const decision: Decision | null = next.choice === "pending" ? null : next.choice
      const r = await saveDecision(row.id, decision, next.note).catch(() => ({
        ok: false as const,
        error: "No se guardó. Inténtalo de nuevo.",
      }))
      setError(r.ok ? null : r.error)
      if (r.ok) setSaved(next)
      else setChoice(saved.choice)
    })
  }

  return (
    <div className="w-44 space-y-1.5">
      <Select
        value={choice}
        onValueChange={(v) => {
          const next = v as Choice
          setChoice(next)
          save({ choice: next, note })
        }}
      >
        <SelectTrigger size="sm" className="w-full" aria-label={`Decisión para ${row.name}`}>
          <SelectValue>{(v: Choice) => choices[v]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(choices) as Choice[]).map((c) => (
            <SelectItem key={c} value={c}>
              {choices[c]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input
        value={note}
        maxLength={500}
        onChange={(event) => setNote(event.target.value)}
        onBlur={() => save({ choice, note })}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        placeholder="Nota"
        aria-label={`Nota para ${row.name}`}
        className="h-7 text-xs"
      />
      {error && (
        <p role="alert" className="text-xs whitespace-normal text-status-risk">
          {error}
        </p>
      )}
    </div>
  )
}
