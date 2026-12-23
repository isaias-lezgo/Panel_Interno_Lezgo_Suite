"use client"

import { useMemo } from "react"
import { ArrowRightIcon } from "lucide-react"

import { EmptyState, Instrument } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import { Button } from "@/components/ui/button"
import { relativeTime, type LezgoIaData } from "@/data/lezgo-ia"
import { moneyExact } from "@/lib/format"
import {
  answeredThreads,
  attentionOf,
  fatesOf,
  funnelOf,
  lastAt,
  measuredSince,
  nameOf,
  personKey,
  resultOf,
  verdictOf,
  type DeliveryMode,
  type FateGroup,
  type Target,
  type Tone,
} from "@/lib/lezgo-ia/health"
import { cn } from "@/lib/utils"

/** Renglones de "Qué hizo la IA"; lo demás está en Conversaciones. */
const FEED = 10

/**
 * Lo primero que se ve: si Lezgo IA funciona, qué hay que arreglar y qué
 * hizo. Sigue cada aviso hasta el final —detectó, avisó, contestaron, el lead
 * se atendió— en vez de listar asesores.
 */
export function TodayTab({
  data,
  mode,
  onGo,
}: {
  data: LezgoIaData
  mode: DeliveryMode
  onGo: (target: Target) => void
}) {
  const verdict = useMemo(() => verdictOf(data), [data])
  const funnel = useMemo(() => funnelOf(data), [data])
  const fates = useMemo(() => fatesOf(data), [data])
  const attention = useMemo(() => attentionOf(data), [data])

  const ok24h = data.runs.reduce((sum, r) => sum + r.ok24h, 0)
  const failed24h = data.runs.reduce((sum, r) => sum + r.failed24h, 0)
  const lastRun = data.runs
    .flatMap((r) => r.lastOkAt ?? [])
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0]

  return (
    <div className="space-y-4">
      <section
        aria-label="Estado de Lezgo IA"
        className="rounded-lg border border-border bg-card"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-4 py-5 md:px-6">
          <div className="min-w-0">
            <StatusChip tone={verdict.tone}>{verdict.label}</StatusChip>
            <h2 className="display mt-2.5 text-xl text-balance">{verdict.title}</h2>
            <p className="mt-1 max-w-prose text-sm break-words text-muted-foreground">
              {verdict.detail}
            </p>
          </div>
          <dl className="grid shrink-0 grid-cols-[auto_auto] gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Última revisión</dt>
            <dd className="num text-right">{lastRun ? relativeTime(lastRun, data.now) : "—"}</dd>
            <dt className="text-muted-foreground">Revisiones en 24 h</dt>
            <dd className="num text-right">{ok24h}</dd>
            <dt className="text-muted-foreground">Fallas en 24 h</dt>
            <dd className={cn("num text-right", failed24h > 0 && "font-medium text-status-risk")}>
              {failed24h}
            </dd>
            {data.aiSpend && (
              <>
                <dt className="text-muted-foreground">Gasto del asistente</dt>
                {/* Micro-USD a centavos. Lleva "USD": el panel suma en MXN y ambos usan "$". */}
                <dd className="num text-right">
                  {moneyExact(Math.round(data.aiSpend.microUsd / 10_000), "usd")} USD
                </dd>
              </>
            )}
          </dl>
        </div>

        <div className="grid border-t border-border lg:grid-cols-[2fr_3fr] lg:divide-x lg:divide-border">
          <StepGroup
            label="Ahora mismo"
            hint={
              funnel.now.at
                ? `Última revisión completa, ${relativeTime(funnel.now.at, data.now)}`
                : "Todavía no hay una revisión completa"
            }
          >
            <Step
              value={funnel.now.at ? funnel.now.watched : null}
              label="leads vigilados"
              note={
                funnel.now.total > funnel.now.watched
                  ? `de ${funnel.now.total} abiertos`
                  : undefined
              }
            />
            <Step
              value={funnel.now.at ? (funnel.now.leads ?? funnel.now.alerts) : null}
              label={funnel.now.leads === null ? "avisos detectados" : "piden atención"}
            />
          </StepGroup>
          <StepGroup label="Últimos 7 días" hint="Lo que salió y en qué acabó">
            <Step value={funnel.week.messages} label="mensajes enviados" />
            <Step
              value={funnel.week.answered}
              label="contestados"
              note={share(funnel.week.answered, funnel.week.messages)}
            />
            <Step
              value={funnel.week.attended}
              label="leads atendidos"
              note={
                funnel.week.attended === null
                  ? "aún no se mide"
                  : `de ${funnel.week.leads} avisados`
              }
            />
          </StepGroup>
        </div>

        {fates && fates.length > 0 && (
          <div className="border-t border-border px-4 py-4 md:px-6">
            <h3 className="eyebrow">
              Qué pasó con {funnel.now.alerts === 1 ? "el aviso" : `los ${funnel.now.alerts} avisos`} de
              esa revisión
            </h3>
            <ul className="mt-3 grid gap-x-8 gap-y-2 md:grid-cols-2">
              {fates.map((f) => (
                <li key={f.fate} className="flex items-baseline gap-3 text-sm">
                  <span className="num w-7 shrink-0 text-right font-semibold">{f.count}</span>
                  <span className="min-w-0 flex-1">{f.label}</span>
                  <StatusChip tone={groupInfo[f.group].tone}>{groupInfo[f.group].label}</StatusChip>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {mode === "prueba" && (
        <p className="text-xs text-muted-foreground">
          Modo prueba: todos los mensajes llegan al contacto de pruebas, no a los asesores. Que un
          lead salga atendido no quiere decir que el aviso lo provocó.
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Instrument
          label="Necesita atención"
          hint={attention.length > 0 ? "Lo más grave primero" : undefined}
        >
          {attention.length === 0 ? (
            <EmptyState title="Nada que arreglar">
              Aquí sale lo que impide que un aviso llegue o que alguien lo atienda.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {attention.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3.5"
                >
                  <div className="min-w-0 flex-1 basis-60">
                    <StatusChip tone={item.tone}>
                      {item.tone === "risk" ? "Urgente" : "Revisar"}
                    </StatusChip>
                    <p className="mt-1.5 text-sm font-medium">{item.title}</p>
                    <p className="mt-0.5 text-sm break-words text-muted-foreground">
                      {item.detail}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => onGo(item.action.target)}>
                    {item.action.label}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Instrument>

        <Feed data={data} onGo={onGo} />
      </div>
    </div>
  )
}

const groupInfo: Record<FateGroup, { label: string; tone: Tone }> = {
  ok: { label: "Avisado", tone: "live" },
  wait: { label: "En espera", tone: "build" },
  lost: { label: "Se pierde", tone: "warn" },
}

const share = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)} %` : undefined

function StepGroup({
  label,
  hint,
  children,
}: {
  label: string
  hint: string
  children: React.ReactNode
}) {
  return (
    <div className="border-border px-4 py-4 not-first:border-t md:px-6 lg:not-first:border-t-0">
      <h3 className="eyebrow">{label}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      <ol className="mt-3 flex flex-wrap gap-x-8 gap-y-3">{children}</ol>
    </div>
  )
}

function Step({ value, label, note }: { value: number | null; label: string; note?: string }) {
  return (
    <li className="min-w-24">
      <p className="num text-2xl leading-none font-semibold">{value ?? "—"}</p>
      <p className="mt-1.5 text-sm">{label}</p>
      {note && <p className="num text-xs text-muted-foreground">{note}</p>}
    </li>
  )
}

type FeedItem = {
  id: string
  at: number
  who: string
  where: string
  text: string
  result: { tone: Tone; label: string }
  person: string
  /** Cuántas veces seguidas pasó lo mismo; se enseña una sola. */
  times: number
}

/** Avisos, preguntas y acciones en una sola lista, cada una con su resultado. */
function Feed({ data, onGo }: { data: LezgoIaData; onGo: (target: Target) => void }) {
  const items = useMemo(() => {
    const accounts = new Map(data.subaccounts.map((s) => [s.id, s]))
    const answered = answeredThreads(data.threads)
    const since = measuredSince(data)
    const all: FeedItem[] = [
      ...data.threads.map((t) => ({
        id: t.id,
        at: lastAt(t),
        who: nameOf(t, accounts),
        where: accounts.get(t.subaccountId)?.name ?? "",
        text: t.kind === "question" ? `Preguntó: ${t.subject}` : t.subject,
        result: resultOf(t, answered, since),
        person: personKey(t),
        times: 1,
      })),
      ...data.actions.map((a) => ({
        id: a.id,
        at: Date.parse(a.at),
        who: a.contact,
        where: accounts.get(a.subaccountId)?.name ?? "",
        text: a.text,
        result: a.undone
          ? { tone: "idle" as const, label: "Deshecho" }
          : { tone: "live" as const, label: "Hecho en el CRM" },
        person: personKey(a),
        times: 1,
      })),
    ]
    const feed: FeedItem[] = []
    for (const item of all.sort((a, b) => b.at - a.at)) {
      const last = feed.at(-1)
      const same =
        last?.person === item.person &&
        last.text === item.text &&
        last.result.label === item.result.label
      if (same) last.times++
      else if (feed.length === FEED) break
      else feed.push(item)
    }
    return feed
  }, [data])

  return (
    <Instrument
      label="Qué hizo la IA"
      hint="Lo más reciente, con su resultado"
      action={
        items.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onGo({ tab: "conversaciones", person: "" })}
          >
            Ver todo <ArrowRightIcon aria-hidden />
          </Button>
        )
      }
    >
      {items.length === 0 ? (
        <EmptyState title="Todavía nada">
          Aquí sale cada aviso que manda, cada pregunta que contesta y cada cambio que hace en el CRM.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onGo({ tab: "conversaciones", person: item.person })}
                className="flex w-full items-start gap-3 px-4 py-3 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.who}</span>
                  <span className="line-clamp-2 text-sm text-muted-foreground">{item.text}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    <span className="num">
                      {relativeTime(new Date(item.at).toISOString(), data.now)}
                    </span>
                    {item.where && ` · ${item.where}`}
                    {item.times > 1 && ` · ${item.times} veces seguidas`}
                  </span>
                </span>
                <StatusChip tone={item.result.tone}>{item.result.label}</StatusChip>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Instrument>
  )
}
