import Link from "next/link"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { cookies } from "next/headers"

import type { PickerOption } from "@/components/clients/link-picker"
import { PageHeader } from "@/components/panel/page-header"
import { Capture } from "@/components/team/capture"
import { RefreshAppointments } from "@/components/team/refresh-button"
import { AnalysisView, MeetingView, SessionsNotice } from "@/components/team/reports"
import { WeekView } from "@/components/team/week-view"
import { lezgoSuiteEnabled } from "@/lib/ghl/lezgo-suite"
import { DEFAULT_OWNER } from "@/lib/pendings/owners"
import {
  listClients,
  listImplementations,
  listLocationLinks,
  listLocationOptions,
  listPendings,
  listTeamActivities,
} from "@/lib/repository"
import { implementationTrouble, meetingSummary } from "@/lib/team/meeting"
import { syncPendings } from "@/lib/team/panel-sources"
import { isTeamPerson, PERSON_COOKIE } from "@/lib/team/people"
import { sessionsByClient } from "@/lib/team/summary"
import { addDays, dayLabel, meetingPeriod, mondayOf, nextMeetingWeek, parseWeek, rangeLabel, weekDays } from "@/lib/team/week"
import { formatInMexico, mexicoDay } from "@/lib/time"
import { cn } from "@/lib/utils"

export const metadata = { title: "Equipo" }

/** "Actualizar citas" lee todos los calendarios de Lezgo Suite. */
export const maxDuration = 120

const VIEWS = [
  { id: "semana", name: "Semana" },
  { id: "clientes", name: "Por cliente" },
  { id: "jueves", name: "Resumen del jueves" },
  { id: "analisis", name: "Análisis" },
] as const
const PERIODS = [4, 8, 12]
const KEEP = ["persona", "cliente", "tipo"]

type Params = Record<string, string | string[] | undefined>

/** Los enlaces conservan los filtros puestos. */
function href(params: Params, change: Record<string, string | null>) {
  const next = new URLSearchParams()
  for (const key of ["vista", "semana", "semanas", ...KEEP]) {
    const value = key in change ? change[key] : params[key]
    if (typeof value === "string" && value) next.set(key, value)
  }
  const query = next.toString()
  return query ? `/equipo?${query}` : "/equipo"
}

export default async function EquipoPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams
  const today = mexicoDay()
  const view = VIEWS.find((v) => v.id === params.vista)?.id ?? "semana"
  const monday =
    view === "jueves" && !params.semana ? nextMeetingWeek(today) : parseWeek(params.semana, today)
  const days = weekDays(monday)
  const weeks = PERIODS.find((n) => String(n) === params.semanas) ?? 4

  // Una semana entre dos meses cuenta el de hoy si es la actual.
  const month = (days.includes(today) ? today : days[3]).slice(0, 7)
  const monthName = formatInMexico(`${month}-01`, "es-MX", { month: "long" })
  const period = meetingPeriod(monday)

  // Un fallo al pasar los pendientes no debe tumbar la vista.
  await syncPendings().catch((error) => console.error("Pendientes del equipo", error))

  const [from, to] =
    view === "analisis"
      ? [addDays(mondayOf(today), -7 * (weeks - 1)), today]
      : view === "jueves"
        ? [addDays(monday, -60), addDays(monday, 40)]
        : [[`${month}-01`, days[0]].sort()[0], [addDays(`${month}-01`, 31), days[6]].sort()[1]]

  const [{ activities, ready }, clients, links, locations, store] = await Promise.all([
    listTeamActivities(from, to),
    listClients(),
    listLocationLinks(),
    listLocationOptions(),
    cookies(),
  ])

  const linked = new Set(links.map((l) => l.clientId))
  const options: PickerOption[] = [
    ...locations.options.map((l) => ({ value: `loc:${l.id}`, label: l.name })),
    ...clients
      .filter((c) => !linked.has(c.id) || locations.options.length === 0)
      .map((c) => ({ value: `cl:${c.id}`, label: c.name, detail: "Sin subcuenta" })),
  ]
  const saved = store.get(PERSON_COOKIE)?.value
  const sessions = sessionsByClient(activities, month, today)
  const step = (n: number) => href(params, { semana: addDays(monday, n) })

  return (
    <div className="blueprint">
      <PageHeader
        eyebrow="Cartera"
        title="Equipo"
        description="Lo que trabajó cada quien, por día y por cliente. Es interno: nada de aquí le llega a un cliente."
        actions={<RefreshAppointments disabled={!lezgoSuiteEnabled() || !ready} />}
      />

      <div className="space-y-4 px-4 pb-12 md:px-6">
        {!ready && (
          <p className="rounded-lg border border-status-warn/40 bg-card px-4 py-3 text-sm">
            Faltan las tablas de Equipo en Neon. Se crean con <code>drizzle/equipo.sql</code>.
          </p>
        )}

        {(view === "semana" || view === "clientes") && (
          <Capture
            initialPerson={isTeamPerson(saved) ? saved : DEFAULT_OWNER}
            today={today}
            clients={options}
            clientsError={locations.error}
          />
        )}

        <nav aria-label="Vistas de equipo" className="flex gap-1 overflow-x-auto border-b border-border">
          {VIEWS.map((v) => (
            <Link
              key={v.id}
              href={href(params, { vista: v.id === "semana" ? null : v.id })}
              aria-current={v.id === view ? "page" : undefined}
              className={cn(
                "-mb-px shrink-0 rounded-t-md border-b-2 px-3 py-2 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                v.id === view
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {v.name}
            </Link>
          ))}
        </nav>

        {view === "analisis" ? (
          <div role="group" aria-label="Periodo" className="flex flex-wrap items-center gap-1">
            {PERIODS.map((n) => (
              <Link
                key={n}
                href={href(params, { semanas: String(n) })}
                aria-current={n === weeks ? "true" : undefined}
                className={cn(
                  "num rounded-full border border-border px-3 py-1 text-sm",
                  n === weeks ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {n} semanas
              </Link>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <StepLink href={step(-7)} label="Semana anterior">
              <ChevronLeftIcon aria-hidden className="size-4" />
            </StepLink>
            <StepLink href={step(7)} label="Semana siguiente">
              <ChevronRightIcon aria-hidden className="size-4" />
            </StepLink>
            <p className="num text-sm font-medium">
              {view === "jueves"
                ? `Junta del ${dayLabel(period.meeting)}: del ${rangeLabel(period.from, period.to)}`
                : rangeLabel(days[0], days[6])}
            </p>
            {params.semana && (
              <Link href={href(params, { semana: null })} className="text-sm underline underline-offset-4">
                Ir a la actual
              </Link>
            )}
          </div>
        )}

        {view === "analisis" ? (
          <AnalysisView activities={activities} />
        ) : view === "jueves" ? (
          <>
            <MeetingSection activities={activities} period={period} today={today} />
            <SessionsNotice sessions={[...sessions.values()]} monthName={monthName} />
          </>
        ) : (
          <>
            {view === "clientes" && <SessionsNotice sessions={[...sessions.values()]} monthName={monthName} />}
            <WeekView
              mode={view}
              activities={activities.filter((a) => days.includes(a.day))}
              days={days}
              today={today}
              clients={options}
              monthName={monthName}
              sessions={Object.fromEntries(
                [...sessions].map(([k, { total, upcoming, unverified }]) => [k, { total, upcoming, unverified }]),
              )}
            />
          </>
        )}
      </div>
    </div>
  )
}

async function MeetingSection({
  activities,
  period,
  today,
}: {
  activities: Awaited<ReturnType<typeof listTeamActivities>>["activities"]
  period: ReturnType<typeof meetingPeriod>
  today: string
}) {
  const [pendings, implementations] = await Promise.all([listPendings(), listImplementations()])
  return (
    <MeetingView
      summary={meetingSummary(activities, pendings, implementationTrouble(implementations, today), period, today)}
    />
  )
}

const StepLink = ({ href, label, children }: { href: string; label: string; children: React.ReactNode }) => (
  <Link
    href={href}
    aria-label={label}
    className="flex size-8 items-center justify-center rounded-md border border-border bg-card outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
  >
    {children}
  </Link>
)
