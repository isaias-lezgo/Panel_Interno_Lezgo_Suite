"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { toast } from "sonner"

import { dismissFinding, undoAction } from "@/app/(panel)/clientes/actions"
import { createPending } from "@/app/(panel)/pendientes/actions"
import { StatusChip } from "@/components/signal/status-chip"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { shiftDay } from "@/lib/clients/usage"
import { money, shortDate } from "@/lib/format"
import { BATCH_DAYS, findingKey, type FollowUp, type LocatedFinding } from "@/lib/maintenance/batch"
import type { MaintenanceRow } from "@/lib/maintenance/board"
import { outcomeLabel, type Outcome } from "@/lib/maintenance/followup"
import { exampleSentence } from "@/lib/maintenance/examples"
import { formatValue, SIGNALS } from "@/lib/maintenance/signals"
import { PENDING_OWNERS } from "@/lib/pendings/owners"
import { mexicoDay } from "@/lib/time"
import type { Currency } from "@/lib/types"

import { Examples } from "./maintenance-examples"
import { MaintenanceMessage } from "./maintenance-message"

const outcomeTone: Record<Outcome, "live" | "build" | "warn" | "risk" | "idle"> = {
  waiting: "build",
  resolved: "live",
  improved: "live",
  same: "warn",
  worse: "risk",
  no_data: "idle",
}

type Result = { ok: true } | { ok: false; error: string }

/** Corre una acción y dice qué falló, también si se cayó la red. */
export async function attempt(action: () => Promise<Result>, done?: string) {
  try {
    const result = await action()
    if (!result.ok) toast.error(result.error)
    else if (done) toast.success(done)
    return result.ok
  } catch {
    toast.error("No se pudo guardar. Inténtalo de nuevo.")
    return false
  }
}

export const Severity = ({ finding }: { finding: LocatedFinding }) => (
  <StatusChip tone={finding.severity === "critical" ? "risk" : "warn"}>
    {finding.severity === "critical" ? "Grave" : "Alerta"}
  </StatusChip>
)

export function MaintenanceClient({
  row,
  currency,
  today,
}: {
  row: MaintenanceRow
  currency: Currency
  today: string
}) {
  const [busy, start] = useTransition()
  const { many } = row
  const urgent = row.ours.filter((f) => f.severity === "critical")
  const sent = row.followUps.filter((f) => f.action.kind === "sent")
  const dismissed = row.followUps.filter((f) => f.action.kind === "dismissed")

  const dismiss = (f: LocatedFinding) =>
    start(async () => {
      await attempt(
        () =>
          dismissFinding(row.clientId, crypto.randomUUID(), {
            locationId: f.locationId,
            condition: f.condition,
          }),
        "Descartado por 60 días. Lo puedes regresar en “Ver todo”.",
      )
    })
  const undo = (batchId: string) =>
    start(async () => {
      await attempt(() => undoAction(row.clientId, batchId), "Deshecho.")
    })

  const reading = row.locations.flatMap((l) => [
    ...(l.staleDay
      ? [`${l.name}: lectura del ${shortDate(l.staleDay)}, no se recomienda con ella.`]
      : []),
    ...(l.partial.length > 0
      ? [`${many ? `${l.name}: ` : ""}Las cifras de ${l.partial.join(" y ")} salen de lo más reciente; no cupo todo.`]
      : []),
  ])
  const ours = (items: LocatedFinding[], note: string | false = false) =>
    items.length > 0 && (
      <div className="space-y-2">
        <h3 className="eyebrow">Nos toca a nosotros</h3>
        <ul className="divide-y divide-border">
          {items.map((f) => (
            <OursItem key={findingKey(f)} finding={f} many={many} onDismiss={() => dismiss(f)} />
          ))}
        </ul>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </div>
    )

  return (
    <section
      aria-label={row.clientName}
      aria-busy={busy}
      className="rounded-lg border border-border bg-card"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
        <h2 className="min-w-0 text-sm font-medium">
          <Link
            href={`/clientes/${row.clientSlug}`}
            className="rounded-sm outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {row.clientName}
          </Link>
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {many
              ? row.locations.map((l) => l.name).join(", ")
              : row.locations[0]?.name !== row.clientName && row.locations[0]?.name}
          </span>
        </h2>
        <p className="num text-sm">
          {row.mrr === null ? (
            <span className="text-xs text-muted-foreground">Sin MRR</span>
          ) : (
            <>
              {money(row.mrr, currency)} {currency.toUpperCase()}
              <span className="text-xs text-muted-foreground"> de MRR</span>
            </>
          )}
        </p>
      </header>

      <div className="space-y-4 px-4 py-4">
        {ours(urgent, row.batch.length > 0 && "Arréglalo antes de escribirle: puede explicar parte de lo demás.")}
        {reading.length > 0 && (
          <p className="text-xs text-muted-foreground">{reading.join(" ")}</p>
        )}
        {row.batch.length > 0 && (
          <MaintenanceMessage
            // Con otra tanda se arma otro mensaje.
            key={row.batch.map(findingKey).join()}
            row={row}
            many={many}
            onDismiss={dismiss}
          />
        )}

        {ours(row.ours.filter((f) => !urgent.includes(f)))}

        {row.locations.some((l) => l.observations.length > 0) && (
          <div className="space-y-2">
            <h3 className="eyebrow">Claude también notó</h3>
            <ul className="divide-y divide-border">
              {row.locations.flatMap((l) =>
                l.observations.map((o) => (
                  <li key={l.id + o.text} className="space-y-1.5 py-3 text-sm first:pt-0 last:pb-0">
                    <p>
                      {many && <span className="text-muted-foreground">{l.name}: </span>}
                      {o.text}
                    </p>
                    <Examples examples={o.examples} locationId={l.id} />
                  </li>
                )),
              )}
            </ul>
          </div>
        )}

        {sent.length > 0 && <Sent followUps={sent} row={row} today={today} busy={busy} onUndo={undo} />}

        {row.batch.length === 0 && row.ours.length === 0 && sent.length === 0 && (
          <p className="text-sm text-muted-foreground">Nada que recomendar hoy.</p>
        )}

        <Everything row={row} many={many} dismissed={dismissed} busy={busy} onUndo={undo} />
      </div>
    </section>
  )
}

function OursItem({
  finding,
  many,
  onDismiss,
}: {
  finding: LocatedFinding
  many: boolean
  onDismiss: () => void
}) {
  const [pending, start] = useTransition()
  const [owner, setOwner] = useState<string | null>(null)
  return (
    <li className="space-y-1.5 py-3 text-sm first:pt-0 last:pb-0">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Severity finding={finding} />
        <span className="min-w-0 flex-1 basis-48">
          {many && <span className="text-muted-foreground">{finding.locationName}: </span>}
          {finding.text}
        </span>
      </p>
      <Examples examples={finding.examples} locationId={finding.locationId} />
      <div className="flex flex-wrap items-center gap-1">
        {owner ? (
          <span role="status" className="px-2 text-xs text-muted-foreground">
            Pendiente de {owner}
          </span>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="sm" variant="outline" disabled={pending} />}>
              Crear pendiente
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              {PENDING_OWNERS.map((o) => (
                <DropdownMenuItem
                  key={o.id}
                  onClick={() =>
                    start(async () => {
                      const ok = await attempt(
                        () =>
                          createPending({
                            body: `Mantenimiento: ${finding.text}. ${exampleSentence(finding.condition, finding.examples)}`
                              .trim()
                              .slice(0, 280),
                            owner: o.id,
                            locationId: finding.locationId,
                            bucket: finding.severity === "critical" ? "hoy" : "semana",
                          }),
                        `Pendiente creado para ${o.name}.`,
                      )
                      if (ok) setOwner(o.name)
                    })
                  }
                >
                  {o.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={onDismiss}>
          Descartar
        </Button>
      </div>
    </li>
  )
}

function Sent({
  followUps,
  row,
  today,
  busy,
  onUndo,
}: {
  followUps: FollowUp[]
  row: MaintenanceRow
  today: string
  busy: boolean
  onUndo: (batchId: string) => void
}) {
  const batches = [...new Set(followUps.map((f) => f.action.batchId))].map((id) => {
    const items = followUps.filter((f) => f.action.batchId === id)
    return { id, items, day: mexicoDay(items[0].action.createdAt) }
  })
  return (
    <div className="space-y-3">
      <h3 className="eyebrow">
        Recomendado
        {row.nextAt && ` · siguiente tanda el ${shortDate(row.nextAt)}`}
      </h3>
      {batches
        .sort((a, b) => b.day.localeCompare(a.day))
        .map((b) => (
          <div key={b.id} className="space-y-1.5">
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              Enviado el {shortDate(b.day)}
              {today < shiftDay(b.day, BATCH_DAYS) && (
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => onUndo(b.id)}>
                  Deshacer
                </Button>
              )}
            </p>
            <ul className="space-y-1.5">
              {b.items.map(({ action, outcome, now }) => (
                <li key={action.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <StatusChip tone={outcomeTone[outcome]}>{outcomeLabel[outcome]}</StatusChip>
                  <span>
                    {SIGNALS[action.signal].title}
                    {action.better !== "zero" && (
                      <span className="num text-muted-foreground">
                        {" "}
                        · era {formatValue(action)}
                        {typeof now === "number" &&
                          `, va en ${formatValue({ value: now, format: action.format })}`}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </div>
  )
}

/** Lo que explica cada hallazgo: regla, base, diagnóstico y qué no se pudo medir. */
function Everything({
  row,
  many,
  dismissed,
  busy,
  onUndo,
}: {
  row: MaintenanceRow
  many: boolean
  dismissed: FollowUp[]
  busy: boolean
  onUndo: (batchId: string) => void
}) {
  return (
    <details className="group/all text-sm">
      <summary className="w-fit cursor-pointer rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
        Ver todo ({row.all.length} {row.all.length === 1 ? "hallazgo" : "hallazgos"})
      </summary>
      <div className="mt-3 space-y-5">
        {row.all.length > 0 && (
          <ul className="space-y-3">
            {row.all.map((f) => {
              const note = row.notes[findingKey(f)]
              return (
                <li key={findingKey(f)} className="space-y-0.5">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Severity finding={f} />
                    <span className="min-w-0 flex-1 basis-48">
                      {many && <span className="text-muted-foreground">{f.locationName}: </span>}
                      {f.text}
                    </span>
                  </p>
                  <p className="num text-xs text-muted-foreground">
                    {SIGNALS[f.signal].title}. Sale con: {SIGNALS[f.signal].rule}.
                    {f.base > 0 && ` Medido sobre ${f.base.toLocaleString("es-MX")}.`}
                  </p>
                  {note && <p className="text-xs">{note}</p>}
                  <Examples examples={f.examples} locationId={f.locationId} max={Infinity} />
                </li>
              )
            })}
          </ul>
        )}

        {row.locations.map((l) => (
          <div key={l.id} className="space-y-1 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">{l.name}</p>
            {l.summary && l.reviewedDay && (
              <p className="text-foreground">
                {l.summary}{" "}
                <span className="text-muted-foreground">
                  (diagnóstico de Claude, {shortDate(l.reviewedDay)})
                </span>
              </p>
            )}
            {l.onlyWhatsappApi && <p>Solo escribe por WhatsApp API.</p>}
            {l.insufficient.length > 0 && (
              <p>
                Sin datos suficientes para juzgar:{" "}
                {l.insufficient.map((s) => SIGNALS[s].title.toLowerCase()).join(", ")}.
              </p>
            )}
          </div>
        ))}

        {dismissed.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="eyebrow">Descartados</h3>
            {dismissed.map(({ action }) => (
              <p key={action.id} className="flex flex-wrap items-center gap-2 text-xs">
                {SIGNALS[action.signal].title}, el {shortDate(mexicoDay(action.createdAt))}
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onUndo(action.batchId)}
                >
                  Regresar
                </Button>
              </p>
            ))}
          </div>
        )}
      </div>
    </details>
  )
}
