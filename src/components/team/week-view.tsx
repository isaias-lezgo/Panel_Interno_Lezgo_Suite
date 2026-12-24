"use client"

import { useSearchParams } from "next/navigation"

import type { PickerOption } from "@/components/clients/link-picker"
import { EmptyState, Instrument } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import { ActivityItem } from "@/components/team/activity-item"
import { FieldSelect } from "@/components/team/field-select"
import { Button } from "@/components/ui/button"
import { clientKey, KINDS, kindName, type TeamActivity } from "@/lib/team/activities"
import { TEAM } from "@/lib/team/people"
import { groupByClient, type SessionCount } from "@/lib/team/summary"
import { dayLabel } from "@/lib/team/week"
import { cn } from "@/lib/utils"

const ALL = "todos"
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * La semana, por día o por cliente. Los filtros viven en la URL sin volver al
 * servidor: se pueden compartir y sobreviven al cambiar de semana.
 */
export function WeekView({
  mode,
  activities,
  days,
  today,
  clients,
  sessions,
  monthName,
}: {
  mode: "semana" | "clientes"
  activities: TeamActivity[]
  days: string[]
  today: string
  clients: PickerOption[]
  sessions: Record<string, Pick<SessionCount, "total" | "upcoming" | "unverified">>
  monthName: string
}) {
  const params = useSearchParams()
  const person = params.get("persona") ?? ALL
  const client = params.get("cliente") ?? ALL
  const kind = params.get("tipo") ?? ALL
  const discarded = params.get("descartadas") === "1"

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value === ALL || value === "0") next.delete(key)
    else next.set(key, value)
    window.history.replaceState(null, "", `?${next}`)
  }

  const visible = activities.filter((a) => discarded || !a.discardedAt)
  const list = visible.filter(
    (a) =>
      (person === ALL || (a.person ?? "?") === person) &&
      (client === ALL || (clientKey(a) ?? "?") === client) &&
      (kind === ALL || a.kind === kind),
  )
  const filtered = person !== ALL || client !== ALL || kind !== ALL
  const hidden = activities.filter((a) => a.discardedAt).length

  const people = [
    ...TEAM.map((p) => ({ id: p.id as string, name: p.name as string })),
    { id: "?", name: "Por confirmar" },
  ]
  // La columna "Por confirmar" solo existe si hay algo que confirmar.
  const columns = people.filter((p) =>
    person === ALL ? p.id !== "?" || list.some((a) => !a.person) : p.id === person,
  )
  const groups = groupByClient(visible)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <FieldSelect
          label="Filtrar por persona"
          value={person}
          options={[{ id: ALL, name: "Todas las personas" }, ...people]}
          onChange={(v) => set("persona", v)}
        />
        <FieldSelect
          label="Filtrar por cliente"
          value={client}
          options={[{ id: ALL, name: "Todos los clientes" }, ...groups.map((g) => ({ id: g.key, name: g.name }))]}
          onChange={(v) => set("cliente", v)}
        />
        <FieldSelect
          label="Filtrar por tipo"
          value={kind}
          options={[{ id: ALL, name: "Todos los tipos" }, ...KINDS]}
          onChange={(v) => set("tipo", v)}
        />
        {filtered && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const next = new URLSearchParams(params)
              for (const k of ["persona", "cliente", "tipo"]) next.delete(k)
              window.history.replaceState(null, "", `?${next}`)
            }}
          >
            Quitar filtros
          </Button>
        )}
        <span role="status" className="num ml-auto text-sm text-muted-foreground">
          {plural(list.length, "actividad", "actividades")}
        </span>
        {(hidden > 0 || discarded) && (
          <Button size="sm" variant="ghost" onClick={() => set("descartadas", discarded ? "0" : "1")}>
            {discarded ? "Ocultar descartadas" : `Ver descartadas (${hidden})`}
          </Button>
        )}
      </div>

      {list.length === 0 ? (
        <div className="rounded-lg border border-border bg-card">
          <EmptyState title={filtered ? "Nada coincide con esos filtros" : "Sin actividades esta semana"}>
            {filtered ? "Quita alguno para ver más." : "Registra la primera arriba."}
          </EmptyState>
        </div>
      ) : mode === "semana" ? (
        <div className="space-y-3">
          {days.map((day) => {
            const ofDay = list.filter((a) => a.day === day)
            // Un fin de semana vacío no necesita renglón.
            if (ofDay.length === 0 && days.indexOf(day) > 4) return null
            return (
              <section
                key={day}
                aria-label={dayLabel(day)}
                className="rounded-lg border border-border bg-card"
              >
                <header className="flex items-center gap-2 border-b border-border px-4 py-2.5">
                  <h2 className="text-sm font-semibold first-letter:uppercase">{dayLabel(day)}</h2>
                  {day === today && <StatusChip tone="live">Hoy</StatusChip>}
                  <span className="num ml-auto text-xs text-muted-foreground">
                    {ofDay.length > 0 && plural(ofDay.length, "actividad", "actividades")}
                  </span>
                </header>
                {ofDay.length === 0 ? (
                  <p className="px-4 py-3 text-sm text-muted-foreground">
                    {day > today ? "Nada agendado." : "Nada registrado."}
                  </p>
                ) : (
                  <div
                    className={cn(
                      "grid divide-y divide-border lg:divide-x lg:divide-y-0",
                      { 1: "", 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4" }[columns.length],
                    )}
                  >
                    {columns.map((p) => {
                      const own = ofDay.filter((a) => (a.person ?? "?") === p.id)
                      return (
                        <div key={p.id} className={cn("min-w-0 p-2", own.length === 0 && "max-lg:hidden")}>
                          <h3 className="eyebrow px-2 pt-1">{p.name}</h3>
                          {own.length === 0 ? (
                            <p className="px-2 py-2 text-sm text-muted-foreground">Nada registrado</p>
                          ) : (
                            <ul>
                              {own.map((a) => (
                                <ActivityItem key={a.id} activity={a} clients={clients} />
                              ))}
                            </ul>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          {groupByClient(list).map((g) => {
            const s = sessions[g.key]
            const kinds = [...new Set(g.activities.map((a) => kindName(a.kind)))]
            return (
              <Instrument
                key={g.key}
                label={g.name}
                hint={`${plural(g.activities.length, "actividad", "actividades")}: ${kinds.join(", ")}`}
                action={
                  s && (
                    <StatusChip tone={s.total > 1 ? "warn" : "idle"}>
                      <span className="num">{plural(s.total, "sesión", "sesiones")} en {monthName}</span>
                    </StatusChip>
                  )
                }
              >
                <div className="p-2">
                  {days
                    .filter((d) => g.activities.some((a) => a.day === d))
                    .map((d) => (
                      <div key={d}>
                        <h3 className="eyebrow px-2 pt-2 first-letter:uppercase">{dayLabel(d)}</h3>
                        <ul>
                          {g.activities
                            .filter((a) => a.day === d)
                            .map((a) => (
                              <ActivityItem key={a.id} activity={a} clients={clients} show="person" />
                            ))}
                        </ul>
                      </div>
                    ))}
                </div>
              </Instrument>
            )
          })}
        </div>
      )}
    </div>
  )
}
