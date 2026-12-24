import Link from "next/link"

import { EmptyState, Instrument } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import { kindName, type TeamActivity } from "@/lib/team/activities"
import { byPerson, type meetingSummary, type OpenItem } from "@/lib/team/meeting"
import { TEAM } from "@/lib/team/people"
import { clientLabel, countByKind, groupByClient, repeatedWork, type SessionCount } from "@/lib/team/summary"
import { dayLabel } from "@/lib/team/week"

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const personName = (a: TeamActivity) => TEAM.find((p) => p.id === a.person)?.name ?? "por confirmar"

/** Aviso, nunca un bloqueo: el panel no toca los calendarios. */
export function SessionsNotice({ sessions, monthName }: { sessions: SessionCount[]; monthName: string }) {
  const repeated = sessions.filter((s) => s.total > 1).sort((a, b) => b.total - a.total)
  if (repeated.length === 0) return null
  return (
    <Instrument
      label={`Clientes con más de una sesión en ${monthName}`}
      hint="Solo es un aviso: se puede seguir agendando."
    >
      <ul className="flex flex-wrap gap-x-8 gap-y-2 px-4 py-3.5 text-sm">
        {repeated.map((s) => (
          <li key={s.items[0].id} className="min-w-0">
            <span className="mr-2">{clientLabel(s.items[0])}</span>
            <span className="num text-muted-foreground">
              {[
                plural(s.total, "sesión", "sesiones"),
                s.upcoming > 0 && `${s.upcoming} por venir`,
                s.unverified > 0 && `${s.unverified} sin confirmar`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </li>
        ))}
      </ul>
    </Instrument>
  )
}

const openFor = (days: number) =>
  days < 0
    ? `para dentro de ${plural(-days, "día", "días")}`
    : days === 0
      ? "de hoy"
      : `abierto hace ${plural(days, "día", "días")}`

export function MeetingView({ summary }: { summary: ReturnType<typeof meetingSummary> }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
      <Instrument label="Qué se hizo" hint={plural(summary.done.length, "actividad", "actividades")}>
        {summary.done.length === 0 ? (
          <EmptyState title="Nada registrado en este periodo" />
        ) : (
          byPerson(summary.done).map((g) => (
            <Group key={g.name} name={g.name} count={g.items.length}>
              {g.items.map((a) => (
                <li key={a.id} className="py-1.5">
                  <Link href={`/equipo?semana=${a.day}`} className="block rounded-sm hover:underline">
                    <span className="block text-xs text-muted-foreground">
                      {clientLabel(a)} · {dayLabel(a.day)}
                      {a.unverified && " · sin confirmar"}
                    </span>
                    {a.body}
                  </Link>
                </li>
              ))}
            </Group>
          ))
        )}
      </Instrument>
      <Open label="Qué falta" items={summary.missing} empty="Nada abierto" />
      <Open label="Qué está atorado" items={summary.stuck} empty="Nada atorado" />
    </div>
  )
}

function Open({ label, items, empty }: { label: string; items: OpenItem[]; empty: string }) {
  return (
    <Instrument label={label} hint={plural(items.length, "punto, lo más viejo primero", "puntos, lo más viejo primero")}>
      {items.length === 0 ? (
        <EmptyState title={empty} />
      ) : (
        byPerson(items).map((g) => (
          <Group key={g.name} name={g.name} count={g.items.length}>
            {g.items.map((i) => (
              <li key={i.id} className="py-1.5">
                <Link href={i.href} className="block rounded-sm hover:underline">
                  <span className="num block text-xs text-muted-foreground">
                    {i.client ?? "Sin cliente"} · {i.why ?? openFor(i.days)}
                  </span>
                  {i.text}
                </Link>
              </li>
            ))}
          </Group>
        ))
      )}
    </Instrument>
  )
}

const Group = ({ name, count, children }: { name: string; count: number; children: React.ReactNode }) => (
  <div className="border-b border-border px-4 py-3 last:border-b-0">
    <h3 className="text-sm font-semibold">
      {name} <span className="num font-normal text-muted-foreground">{count}</span>
    </h3>
    <ul className="mt-1 text-sm">{children}</ul>
  </div>
)

export function AnalysisView({ activities }: { activities: TeamActivity[] }) {
  const worked = activities.filter((a) => !a.discardedAt && a.status !== "pendiente")
  if (worked.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card">
        <EmptyState title="Todavía no hay actividades en este periodo">
          El análisis se llena solo conforme se registran.
        </EmptyState>
      </div>
    )
  }
  const kinds = countByKind(worked)
  const clients = groupByClient(worked).filter((g) => g.key !== "?" && g.key !== "interno")
  const repeated = repeatedWork(worked)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Instrument label="Tipos de trabajo más frecuentes" hint={plural(worked.length, "actividad", "actividades")}>
          <Bars rows={kinds.map((k) => ({ id: k.kind, name: kindName(k.kind), count: k.count }))} />
        </Instrument>
        <Instrument label="Clientes que más trabajo piden" hint="Por número de actividades, no por horas">
          {clients.length === 0 ? (
            <EmptyState title="Ninguna actividad tiene cliente todavía" />
          ) : (
            <Bars rows={clients.slice(0, 10).map((g) => ({ id: g.key, name: g.name, count: g.activities.length }))} />
          )}
        </Instrument>
      </div>
      <Instrument
        label="Se repite y podría automatizarse"
        hint="El mismo trabajo tres veces o más. Las sesiones no cuentan."
      >
        {repeated.length === 0 ? (
          <EmptyState title="Nada se ha repetido tres veces">
            Con más semanas registradas se ve mejor.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {repeated.map((r) => (
              <li key={r.activities[0].id} className="px-4 py-3.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="min-w-0 font-semibold first-letter:uppercase">{r.label}</h3>
                  <StatusChip tone="build">
                    <span className="num">{r.activities.length} veces</span>
                  </StatusChip>
                  {r.clients > 0 && (
                    <span className="num text-xs text-muted-foreground">en {plural(r.clients, "cliente", "clientes")}</span>
                  )}
                </div>
                <ul className="mt-2 space-y-1.5">
                  {r.activities.slice(-3).reverse().map((a) => (
                    <li key={a.id}>
                      <Link href={`/equipo?semana=${a.day}`} className="hover:underline">
                        {a.body}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {clientLabel(a)} · {personName(a)} · {dayLabel(a.day)}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Instrument>
    </div>
  )
}

function Bars({ rows }: { rows: { id: string; name: string; count: number }[] }) {
  const max = Math.max(...rows.map((r) => r.count))
  return (
    <ul className="space-y-2.5 px-4 py-3.5">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-3 text-sm">
          <span className="w-32 shrink-0 truncate sm:w-44" title={r.name}>
            {r.name}
          </span>
          <span aria-hidden className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
            <span className="block h-full rounded-full bg-chart-1" style={{ width: `${(r.count / max) * 100}%` }} />
          </span>
          <span className="num w-8 shrink-0 text-right font-medium">{r.count}</span>
        </li>
      ))}
    </ul>
  )
}
