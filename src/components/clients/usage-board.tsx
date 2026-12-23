"use client"

import { useState } from "react"
import Link from "next/link"
import { CheckIcon, ChevronDownIcon, CircleAlertIcon, MinusIcon, TriangleAlertIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  usageGroup,
  usageHeadline,
  usageLabel,
  type SignalKey,
  type Usage,
  type UsageGroup,
} from "@/lib/clients/usage"
import { money, relativeDays, shortDate } from "@/lib/format"
import type { Currency, UsageRow } from "@/lib/types"
import { cn } from "@/lib/utils"

type Tone = "live" | "build" | "warn" | "risk" | "idle"

export const groupLabel: Record<UsageGroup, { label: string; tone: Tone }> = {
  act: { label: "Actúa ya", tone: "risk" },
  watch: { label: "Vigila", tone: "warn" },
  healthy: { label: "Sanas", tone: "live" },
  starting: { label: "En arranque", tone: "build" },
  no_access: { label: "Sin acceso", tone: "idle" },
  unread: { label: "Sin leer", tone: "idle" },
  former: { label: "Ya no son clientes", tone: "idle" },
}

export const groupOrder = Object.keys(groupLabel) as UsageGroup[]

const toneFill: Record<Tone, string> = {
  live: "bg-status-live",
  build: "bg-status-build",
  warn: "bg-status-warn",
  risk: "bg-status-risk",
  idle: "bg-status-idle",
}

const toneInk: Record<Tone, string> = {
  live: "text-status-live",
  build: "text-status-build",
  warn: "text-status-warn",
  risk: "text-status-risk",
  idle: "text-status-idle",
}

/** Lo mismo que `toneFill`, pero quien ya se fue pesa menos que lo que hoy no se lee. */
export const groupFill = (g: UsageGroup) =>
  cn(toneFill[groupLabel[g].tone], g === "former" && "opacity-40")

/** Las sanas que se ven de entrada: son contexto, no trabajo por hacer. */
const HEALTHY_SHOWN = 10

export function groupRows(rows: UsageRow[]) {
  const groups = Object.fromEntries(
    groupOrder.map((g) => [g, [] as UsageRow[]]),
  ) as Record<UsageGroup, UsageRow[]>
  for (const row of rows) groups[usageGroup(row)].push(row)
  const byMrr = (a: UsageRow, b: UsageRow) =>
    (b.mrr ?? -1) - (a.mrr ?? -1) || a.locationName.localeCompare(b.locationName, "es")
  // Un pago vencido no suma MRR: por importe quedaría hasta abajo.
  const unpaid = (r: UsageRow) =>
    Number(r.usage?.signals?.some((x) => x.key === "payment" && x.level === "critical") ?? false)
  groups.act.sort((a, b) => unpaid(b) - unpaid(a) || byMrr(a, b))
  groups.watch.sort(byMrr)
  groups.healthy.sort((a, b) => (b.usage?.leads30 ?? 0) - (a.usage?.leads30 ?? 0))
  // Las que traen una señal rara, arriba.
  groups.starting.sort(
    (a, b) => alerts(b).length - alerts(a).length || byMrr(a, b),
  )
  return groups
}

/** En arranque, el primer motivo es la antigüedad; los demás son señales. */
const alerts = (row: UsageRow) => row.usage?.reasons.slice(1) ?? []

const perDay = (usage: Usage) => {
  const n = usage.leads30 / 30
  return n >= 1 ? `${Math.round(n)} leads al día` : `${usage.leads30} leads en 30 días`
}

export function UsageBoardView({ rows, currency }: { rows: UsageRow[]; currency: Currency }) {
  const [allHealthy, setAllHealthy] = useState(false)
  const groups = groupRows(rows)
  const healthy = allHealthy ? groups.healthy : groups.healthy.slice(0, HEALTHY_SHOWN)
  const hidden = groups.healthy.length - healthy.length

  return (
    <div className="space-y-6">
      <div className="grid items-start gap-x-5 gap-y-8 md:grid-cols-2 xl:grid-cols-3">
        <Column group="act" total={groups.act.length} empty="Nadie en riesgo hoy.">
          {groups.act.map((r) => (
            <AlertCard key={r.locationId} row={r} currency={currency} />
          ))}
        </Column>

        <Column group="watch" total={groups.watch.length} empty="Nadie con alertas.">
          {groups.watch.map((r) => (
            <AlertCard key={r.locationId} row={r} currency={currency} />
          ))}
        </Column>

        <Column
          group="healthy"
          total={groups.healthy.length}
          empty="Ninguna subcuenta sin alertas."
          className="md:col-span-2 xl:col-span-1"
        >
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {healthy.map((r) => (
              <li key={r.locationId}>
                <HealthyRow row={r} />
              </li>
            ))}
          </ul>
          {(hidden > 0 || allHealthy) && groups.healthy.length > HEALTHY_SHOWN && (
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              aria-expanded={allHealthy}
              onClick={() => setAllHealthy((v) => !v)}
            >
              {allHealthy ? "Ver menos" : `Ver ${hidden} más`}
            </Button>
          )}
        </Column>
      </div>

      <div className="divide-y divide-border rounded-lg border border-border bg-card">
        <Fold
          group="starting"
          rows={groups.starting}
          note={countNote(
            groups.starting.filter((r) => alerts(r).length > 0).length,
            "con una señal que revisar",
          )}
        />
        <Fold group="no_access" rows={groups.no_access} note="GoHighLevel no deja leerlas" />
        <Fold group="unread" rows={groups.unread} note="Aparecen en la siguiente lectura" />
        <Fold group="former" rows={groups.former} note="Sin oportunidad ganada en Lezgo Suite" />
      </div>
    </div>
  )
}

const countNote = (n: number, what: string) => (n === 0 ? null : `${n} ${what}`)

function Column({
  group,
  total,
  empty,
  className,
  children,
}: {
  group: UsageGroup
  total: number
  empty: string
  className?: string
  children: React.ReactNode
}) {
  const { label, tone } = groupLabel[group]
  return (
    <section aria-label={label} className={cn("min-w-0 space-y-2.5", className)}>
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <span aria-hidden className={cn("size-2 rounded-full", toneFill[tone])} />
        {label}
        <span className="num text-muted-foreground">{total}</span>
      </h3>
      {total === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          {empty}
        </p>
      ) : (
        children
      )}
    </section>
  )
}

function AlertCard({ row, currency }: { row: UsageRow; currency: Currency }) {
  const usage = row.usage!
  const { value, detail, extra } = usageHeadline(usage)
  const { label, tone } = usageLabel[usage.status]

  return (
    <Link
      href={`/clientes/${row.clientSlug}`}
      className="group block rounded-lg border border-border bg-card p-4 outline-none transition-colors hover:border-foreground/25 focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium group-hover:text-primary">
            {row.locationName}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {label}
            {row.since && ` desde el ${shortDate(row.since)}`} · {row.clientName}
          </span>
        </span>
        <span className="shrink-0 text-right text-sm">
          <span className="num block">
            {row.mrr === null ? (
              <span className="text-xs text-muted-foreground">
                {/* El MRR es lo que se cobra hoy: vencido o en pausa no es "no paga nada". */}
                {usage.signals?.some((s) => s.key === "payment") ? "Sin cobro activo" : "Sin MRR"}
              </span>
            ) : (
              money(row.mrr, currency)
            )}
          </span>
          {row.mrr !== null && row.clientLocations > 1 && (
            <span className="block text-xs text-muted-foreground">
              entre {row.clientLocations} subcuentas
            </span>
          )}
        </span>
      </span>

      <span className="num mt-3 block text-2xl font-medium">{value}</span>
      <span className="block text-xs text-muted-foreground">{detail}</span>
      {extra.map((e) => (
        <span key={e} className="mt-1 block text-xs">
          {e}
        </span>
      ))}
      <Trend points={usage.trend} tone={tone} className="mt-3 h-12 w-full" />
      <Signals usage={usage} />
    </Link>
  )
}

const signalLabel: [SignalKey, string][] = [
  ["payment", "Pagos"],
  ["leads", "Leads"],
  ["messages", "Mensajes"],
]

/** Las tres señales y cuál falla. Desactivada en GHL solo se conoce el pago. */
function Signals({ usage }: { usage: Usage }) {
  const readable = usage.trend.length > 0
  return (
    <span className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2.5 text-xs">
      {signalLabel
        .filter(([key]) => readable || key === "payment")
        .map(([key, label]) => {
          const level =
            // En un zombi fallan las dos, aunque nunca haya mandado un mensaje.
            usage.status === "zombie" && key !== "payment"
              ? "critical"
              : usage.signals?.find((s) => s.key === key)?.level
          const unknown = key === "payment" && !usage.paymentKnown
          const Icon = unknown
            ? MinusIcon
            : level === "critical"
              ? CircleAlertIcon
              : level === "warn"
                ? TriangleAlertIcon
                : CheckIcon
          return (
            <span
              key={key}
              className={cn("flex items-center gap-1", !level && "text-muted-foreground")}
            >
              <Icon
                aria-hidden
                className={cn(
                  "size-3.5",
                  level === "critical" && "text-status-risk",
                  level === "warn" && "text-status-warn",
                )}
              />
              {label}
              {unknown && " sin dato"}
              <span className="sr-only">
                {unknown ? "" : level === "critical" ? ": grave" : level === "warn" ? ": con alerta" : ": sin alerta"}
              </span>
            </span>
          )
        })}
    </span>
  )
}

function HealthyRow({ row }: { row: UsageRow }) {
  const usage = row.usage!
  // "Estable" también cubre casos con una observación; esos la dicen.
  const note =
    usage.status === "stable" && usage.reasons[0] !== "Sin alertas"
      ? usage.reasons[0]
      : perDay(usage)
  return (
    <Link
      href={`/clientes/${row.clientSlug}`}
      className="group flex items-center justify-between gap-3 px-3 py-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <span className="min-w-0">
        <span className="block truncate text-sm group-hover:text-primary">
          {row.locationName}
        </span>
        <span className="num block text-xs text-muted-foreground">{note}</span>
      </span>
      <Trend points={usage.trend} tone="live" className="h-7 w-20 shrink-0" />
    </Link>
  )
}

function Fold({
  group,
  rows,
  note,
}: {
  group: UsageGroup
  rows: UsageRow[]
  note: string | null
}) {
  if (rows.length === 0) return null
  const { label, tone } = groupLabel[group]
  return (
    <details className="group/fold">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", groupFill(group))} />
        <span className="font-medium">{label}</span>
        <span className="num text-muted-foreground">{rows.length}</span>
        {note && (
          <span className="ml-auto text-right text-xs text-muted-foreground">{note}</span>
        )}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform group-open/fold:rotate-180",
            !note && "ml-auto",
          )}
        />
      </summary>
      <ul className="grid gap-x-6 px-4 pb-3 md:grid-cols-2">
        {rows.map((r) => (
          <li key={r.locationId} className="border-t border-border">
            <Link
              href={`/clientes/${r.clientSlug}`}
              className="group flex items-center justify-between gap-3 py-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm group-hover:text-primary">
                  {r.locationName}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {r.usage?.reasons.join(" · ") ?? r.clientName}
                  {group === "former" && r.lastLeadAt &&
                    ` · último lead ${relativeDays(r.lastLeadAt)}`}
                </span>
              </span>
              {group === "starting" && r.usage && (
                <Trend points={r.usage.trend} tone={tone} className="h-7 w-20 shrink-0" />
              )}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * La curva de leads de 60 días. Cada una lleva su propia escala: se lee la
 * forma —cae, sube, se sostiene—, no se compara la altura entre cuentas. Las
 * cifras van en texto a un lado, así que para un lector de pantalla sobra.
 */
function Trend({
  points,
  tone,
  className,
}: {
  points: number[]
  tone: Tone
  className?: string
}) {
  if (points.length < 2) return null
  // Con uno o dos leads sueltos, la escala propia pintaría una montaña.
  const top = Math.max(...points, 5)
  const at = points.map((n, i) => ({
    x: (i / (points.length - 1)) * 100,
    y: 100 - (n / top) * 100,
  }))
  const line = at.map((p) => `${p.x},${p.y}`).join(" ")
  return (
    <span aria-hidden className={cn("relative block p-1", toneInk[tone], className)}>
      <span className="relative block size-full">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
        >
          <polygon points={`0,100 ${line} 100,100`} fill="currentColor" opacity={0.12} />
          <polyline
            points={line}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current"
          style={{ left: "100%", top: `${at[at.length - 1].y}%` }}
        />
      </span>
    </span>
  )
}
