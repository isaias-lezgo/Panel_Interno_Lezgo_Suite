"use client"

import { useMemo, useState } from "react"
import { CheckIcon, ExternalLinkIcon, SearchIcon } from "lucide-react"

import { SubaccountSwitcher } from "@/components/lezgo-ia/subaccount-switcher"
import { WhatsAppText } from "@/components/lezgo-ia/whatsapp-text"
import { EmptyState, Instrument } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import { Input } from "@/components/ui/input"
import {
  clockTime,
  relativeTime,
  type LezgoIaData,
  type Thread,
  type ThreadMessage,
} from "@/data/lezgo-ia"
import { actionKindLabel, type GhlAction } from "@/data/lezgo-ia-ops"
import { fullDate } from "@/lib/format"
import {
  answeredThreads,
  isMeasured,
  lastAt,
  nameOf,
  personKey,
  resultOf,
} from "@/lib/lezgo-ia/health"
import { mexicoDay } from "@/lib/time"
import { cn } from "@/lib/utils"

type Filter = "todas" | "sin-atender" | "preguntas" | "acciones" | "fallas"

const filters: { value: Filter; label: string }[] = [
  { value: "todas", label: "Todas" },
  { value: "sin-atender", label: "Sin atender" },
  { value: "preguntas", label: "Con preguntas" },
  { value: "acciones", label: "Con cambios al CRM" },
  { value: "fallas", label: "No salieron" },
]

type Conversation = {
  key: string
  subaccountId: string
  name: string
  accountName: string
  threads: Thread[]
  actions: GhlAction[]
  at: number
  preview: string
}

const matches = (c: Conversation, filter: Filter, measured: boolean) => {
  switch (filter) {
    case "sin-atender":
      return (
        measured &&
        c.threads.some(
          (t) =>
            t.delivery?.status === "sent" &&
            (t.leads?.length ?? 0) > (t.attended?.length ?? 0),
        )
      )
    case "preguntas":
      return c.threads.some((t) => t.kind === "question")
    case "acciones":
      return c.actions.length > 0
    case "fallas":
      return c.threads.some((t) => t.delivery?.status === "failed")
    default:
      return true
  }
}

/**
 * Un chat por persona, como se ve en su WhatsApp, con lo que la IA hizo en el
 * CRM en medio y en qué acabó cada aviso. Es de solo lectura: desde aquí no se
 * le escribe a nadie.
 */
export function ConversationsTab({
  data,
  initialPerson,
}: {
  data: LezgoIaData
  initialPerson?: string
}) {
  const [account, setAccount] = useState("todas")
  const [filter, setFilter] = useState<Filter>("todas")
  const [query, setQuery] = useState("")
  const [openKey, setOpenKey] = useState(initialPerson ?? "")
  const measured = isMeasured(data)
  const answered = useMemo(() => answeredThreads(data.threads), [data.threads])

  const people = useMemo(() => {
    const accounts = new Map(data.subaccounts.map((s) => [s.id, s]))
    const byKey = new Map<string, Conversation>()
    const of = (item: { subaccountId: string; advisorId: string }, name: string) => {
      const key = personKey(item)
      const found = byKey.get(key)
      if (found) return found
      const created: Conversation = {
        key,
        subaccountId: item.subaccountId,
        name,
        accountName: accounts.get(item.subaccountId)?.name ?? "",
        threads: [],
        actions: [],
        at: 0,
        preview: "",
      }
      byKey.set(key, created)
      return created
    }
    for (const t of data.threads) {
      const c = of(t, nameOf(t, accounts))
      c.threads.push(t)
      if (lastAt(t) > c.at) {
        c.at = lastAt(t)
        c.preview = t.subject
      }
    }
    for (const a of data.actions) {
      const advisor = accounts.get(a.subaccountId)?.advisors.find((x) => x.id === a.advisorId)
      const c = of(a, a.advisorId === "manager" ? "Gerencia" : (advisor?.name ?? "Asesor"))
      c.actions.push(a)
      if (Date.parse(a.at) > c.at) {
        c.at = Date.parse(a.at)
        c.preview = a.text
      }
    }
    return [...byKey.values()].sort((a, b) => b.at - a.at)
  }, [data.subaccounts, data.threads, data.actions])

  const q = query.trim().toLowerCase()
  const scoped = people
    .filter((c) => account === "todas" || c.subaccountId === account)
    .filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.accountName.toLowerCase().includes(q) ||
        c.actions.some((a) => a.contact.toLowerCase().includes(q)) ||
        c.threads.some((t) => t.messages.some((m) => m.text.toLowerCase().includes(q))),
    )
  const rows = scoped.filter((c) => matches(c, filter, measured))
  const open = rows.find((c) => c.key === openKey) ?? rows[0]

  if (people.length === 0) {
    return (
      <Instrument label="Conversaciones">
        <EmptyState title="Sin mensajes todavía">
          Cuando el motor mande un aviso, aquí se ve lo que dijo y lo que le contestaron.
        </EmptyState>
      </Instrument>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SubaccountSwitcher
          subaccounts={data.subaccounts.filter((s) => people.some((c) => c.subaccountId === s.id))}
          value={account}
          onChange={setAccount}
          allLabel="Todas las subcuentas"
        />
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar persona, lead o texto…"
            aria-label="Buscar en las conversaciones"
            className="pl-8"
          />
        </div>
        <div role="group" aria-label="Filtrar conversaciones" className="flex flex-wrap gap-1">
          {filters.map((f) => {
            const count = scoped.filter((c) => matches(c, f.value, measured)).length
            return (
              <button
                key={f.value}
                type="button"
                onClick={() => setFilter(f.value)}
                aria-pressed={filter === f.value}
                disabled={count === 0 && filter !== f.value && f.value !== "todas"}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:opacity-40",
                  filter === f.value
                    ? "border-primary/50 bg-primary/10 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:border-input hover:text-foreground",
                )}
              >
                {f.label}
                <span className="num text-[10px] text-muted-foreground">{count}</span>
              </button>
            )
          })}
        </div>
      </div>

      {!open ? (
        <Instrument label="Conversaciones">
          <EmptyState title="Ninguna conversación coincide">
            Quita un filtro o cambia la búsqueda.
          </EmptyState>
        </Instrument>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
          <Instrument label="Personas" hint="Lo más reciente primero">
            <ul className="max-h-64 divide-y divide-border overflow-y-auto lg:max-h-[calc(100dvh-12rem)]">
              {rows.map((c) => (
                <li key={c.key}>
                  <button
                    type="button"
                    onClick={() => setOpenKey(c.key)}
                    aria-current={c.key === open.key ? "true" : undefined}
                    className={cn(
                      "w-full px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
                      c.key === open.key ? "bg-accent" : "hover:bg-accent/50",
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-medium">{c.name}</span>
                      <span className="num shrink-0 text-[11px] text-muted-foreground">
                        {relativeTime(new Date(c.at).toISOString(), data.now)}
                      </span>
                    </span>
                    <span className="block truncate text-xs text-foreground/80">{c.preview}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {c.accountName}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Instrument>
          <Chat key={open.key} conversation={open} answered={answered} measured={measured} />
        </div>
      )}
    </div>
  )
}

type Entry =
  | { type: "message"; at: number; message: ThreadMessage; thread: Thread; last: boolean }
  | { type: "action"; at: number; action: GhlAction }

/** Hilos que se pintan al abrir; los anteriores se piden. */
const PAGE = 20

function Chat({
  conversation: c,
  answered,
  measured,
}: {
  conversation: Conversation
  answered: Set<string>
  measured: boolean
}) {
  const [pages, setPages] = useState(1)
  const threads = [...c.threads].sort((a, b) => lastAt(b) - lastAt(a))
  const visible = threads.slice(0, pages * PAGE)
  const hidden = threads.length - visible.length
  const since = hidden > 0 ? Math.min(...visible.map(lastAt)) : 0
  const entries: Entry[] = [
    ...visible.flatMap((thread) =>
      thread.messages.map((message, i) => ({
        type: "message" as const,
        at: Date.parse(message.at),
        message,
        thread,
        last: i === thread.messages.length - 1,
      })),
    ),
    ...c.actions
      .filter((a) => Date.parse(a.at) >= since)
      .map((action) => ({ type: "action" as const, at: Date.parse(action.at), action })),
  ].sort((a, b) => a.at - b.at)
  const days: { day: string; entries: Entry[] }[] = []
  for (const entry of entries) {
    const day = mexicoDay(new Date(entry.at))
    const current = days.at(-1)
    if (current?.day === day) current.entries.push(entry)
    else days.push({ day, entries: [entry] })
  }
  // El día más reciente arriba, que es lo que se viene a ver; dentro del día
  // se lee como cualquier chat, con la respuesta debajo de su pregunta.
  days.reverse()
  const test = c.threads.some((t) => t.test)

  return (
    <Instrument
      label={c.name}
      hint={`${c.accountName} · el día más reciente arriba${test ? " · en prueba: le llegó al contacto de pruebas" : ""}`}
    >
      {days.map(({ day, entries: list }) => (
        <section key={day} aria-label={fullDate(day)}>
          <h3 className="border-b border-border bg-muted/40 px-4 py-1.5 text-xs font-medium text-muted-foreground">
            {fullDate(day)}
          </h3>
          <ul className="space-y-4 px-4 py-4">
            {list.map((entry) =>
              entry.type === "action" ? (
                <ActionLine key={entry.action.id} action={entry.action} />
              ) : (
                <Bubble
                  key={entry.message.id}
                  message={entry.message}
                  thread={entry.thread}
                  name={c.name}
                  result={entry.last ? resultOf(entry.thread, answered, measured) : null}
                />
              ),
            )}
          </ul>
        </section>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setPages((n) => n + 1)}
          className="w-full border-t border-border px-4 py-3 text-sm font-medium text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          Ver {hidden} {hidden === 1 ? "anterior" : "anteriores"}
        </button>
      )}
    </Instrument>
  )
}

/** La IA a la izquierda, la persona a la derecha: el lado y el nombre dicen quién habló. */
function Bubble({
  message,
  thread,
  name,
  result,
}: {
  message: ThreadMessage
  thread: Thread
  name: string
  result: ReturnType<typeof resultOf> | null
}) {
  const fromIa = message.from === "ia"
  const chosen = message.actions?.find((a) => a.chosen)
  return (
    <li className={cn("flex flex-col gap-1", fromIa ? "items-start" : "items-end")}>
      <p className="flex items-center gap-2 text-xs">
        <span className="font-medium">{fromIa ? "Lezgo IA" : name}</span>
        <time dateTime={message.at} className="num text-muted-foreground">
          {clockTime(message.at)}
        </time>
      </p>
      <div
        className={cn(
          "max-w-[min(38rem,92%)] min-w-0 rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap",
          fromIa ? "border-primary/25 bg-primary/10" : "border-border bg-secondary",
        )}
      >
        <WhatsAppText text={message.text} />
        {chosen && (
          <span className="mt-2 flex items-center gap-1.5 text-xs text-status-live">
            <CheckIcon className="size-3" aria-hidden /> Eligió «{chosen.label}»
          </span>
        )}
      </div>
      {result && (
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <StatusChip tone={result.tone}>{result.label}</StatusChip>
          {thread.delivery?.status === "failed" && thread.delivery.error && (
            <span className="text-xs break-words text-status-risk">{thread.delivery.error}</span>
          )}
        </div>
      )}
    </li>
  )
}

function ActionLine({ action }: { action: GhlAction }) {
  const kind = actionKindLabel[action.kind]
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed border-border px-3.5 py-2.5 text-sm">
      <StatusChip tone={action.undone ? "idle" : kind.tone}>
        {action.undone ? "Deshecho" : kind.label}
      </StatusChip>
      <span className="min-w-0 flex-1 basis-60">
        <span className="font-medium">{action.contact}</span> · {action.text}
      </span>
      <time dateTime={action.at} className="num text-xs text-muted-foreground">
        {clockTime(action.at)}
      </time>
      <a
        href={action.ghlUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        Ver en GHL <ExternalLinkIcon className="size-3" aria-hidden />
      </a>
    </li>
  )
}
