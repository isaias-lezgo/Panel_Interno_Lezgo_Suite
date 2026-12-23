"use client"

import { useMemo, useState } from "react"
import { CheckIcon, SearchIcon } from "lucide-react"

import { EmptyState, Instrument } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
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
import { iaRoleLabel, iaStatusLabel, relativeTime, type LezgoIaData } from "@/data/lezgo-ia"
import {
  isMeasured,
  personStateInfo,
  readinessOf,
  teamsOf,
  type DeliveryMode,
  type PersonRow,
  type Target,
  type TeamView,
} from "@/lib/lezgo-ia/health"

/** Subcuentas por activar que se listan antes de "Ver todas". */
const SHOWN = 10

/**
 * Cada equipo con la IA activa: qué le ha llegado a cada persona y qué hizo
 * con eso. Abajo, las demás subcuentas y lo que les falta para prenderla.
 */
export function TeamsTab({
  data,
  mode,
  onGo,
}: {
  data: LezgoIaData
  mode: DeliveryMode
  onGo: (target: Target) => void
}) {
  const teams = useMemo(() => teamsOf(data), [data])
  return (
    <div className="space-y-4">
      {mode === "prueba" && teams.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Modo prueba: los avisos le llegan al contacto de pruebas, así que aquí todavía no se
          juzga a nadie por no atenderlos.
        </p>
      )}
      {teams.map((team) => (
        <Team
          key={team.account.id}
          team={team}
          now={data.now}
          measured={isMeasured(data)}
          onGo={onGo}
        />
      ))}
      <Pending data={data} onGo={onGo} />
      {data.inactive.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Desactivadas en GoHighLevel, no se listan: {data.inactive.map((n) => n.trim()).join(", ")}.
        </p>
      )}
    </div>
  )
}

function Team({
  team,
  now,
  measured,
  onGo,
}: {
  team: TeamView
  now: string
  measured: boolean
  onGo: (target: Target) => void
}) {
  const { account, people } = team
  const off = people.filter((p) => p.state === "apagado").length
  const missing = readinessOf(account).filter((r) => !r.ok)
  return (
    <Instrument
      label={account.name}
      hint={
        missing.length > 0
          ? `Por resolver: ${missing.map((m) => lowerFirst(m.missing)).join("; ")}`
          : `${people.length} personas${off > 0 ? `, ${off} con los avisos apagados` : ""}`
      }
      action={
        <Button
          variant="outline"
          size="sm"
          onClick={() => onGo({ tab: "configuracion", account: account.id })}
        >
          Configurar
        </Button>
      }
    >
      {people.length === 0 ? (
        <EmptyState title="Sin usuarios en GoHighLevel" />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Persona</TableHead>
                <TableHead>Qué hace con los avisos</TableHead>
                <TableHead className="text-right">Mensajes, 7 días</TableHead>
                <TableHead className="text-right">Contestó</TableHead>
                <TableHead className="text-right">Leads atendidos</TableHead>
                <TableHead className="pr-4 text-right">Último mensaje</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map((p) => (
                <Person key={p.id} person={p} now={now} measured={measured} onGo={onGo} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Instrument>
  )
}

function Person({
  person: p,
  now,
  measured,
  onGo,
}: {
  person: PersonRow
  now: string
  measured: boolean
  onGo: (target: Target) => void
}) {
  const state = personStateInfo[p.state]
  return (
    <TableRow>
      <TableCell className="pl-4">
        {p.hasThread ? (
          <button
            type="button"
            onClick={() => onGo({ tab: "conversaciones", person: p.key })}
            className="rounded-sm text-left font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {p.name}
          </button>
        ) : (
          <span className="font-medium">{p.name}</span>
        )}
        <span className="block text-xs text-muted-foreground">{iaRoleLabel[p.role]}</span>
      </TableCell>
      <TableCell>
        <StatusChip tone={state.tone}>{state.label}</StatusChip>
        {p.lost > 0 && (
          <span className="num mt-1 block text-xs text-status-warn">
            {p.lost} {p.lost === 1 ? "aviso perdido" : "avisos perdidos"}
          </span>
        )}
        {p.state === "sin-whatsapp" && (
          <span className="mt-1 block text-xs text-muted-foreground">
            Sin teléfono en GoHighLevel
          </span>
        )}
      </TableCell>
      <Num value={p.messages} />
      <Num value={p.answered} show={p.messages > 0} />
      <TableCell className="num text-right">
        {p.leads === 0 || !measured ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          `${p.attended} de ${p.leads}`
        )}
      </TableCell>
      <TableCell className="num pr-4 text-right text-muted-foreground">
        {p.lastAt === null ? "—" : relativeTime(new Date(p.lastAt).toISOString(), now)}
      </TableCell>
    </TableRow>
  )
}

const lowerFirst = (text: string) => text[0].toLowerCase() + text.slice(1)

function Num({ value, show = value > 0 }: { value: number; show?: boolean }) {
  return (
    <TableCell className="num text-right">
      {show ? value : <span className="text-muted-foreground">—</span>}
    </TableCell>
  )
}

/** Las que no corren, de la más lista a la menos: activar la primera es lo más barato. */
function Pending({ data, onGo }: { data: LezgoIaData; onGo: (target: Target) => void }) {
  const [query, setQuery] = useState("")
  const [all, setAll] = useState(false)
  const rows = useMemo(
    () =>
      data.subaccounts
        .filter((s) => s.status !== "active")
        .map((account) => {
          const needs = readinessOf(account)
          return { account, needs, ready: needs.filter((n) => n.ok).length }
        })
        .sort((a, b) => b.ready - a.ready || a.account.name.localeCompare(b.account.name, "es")),
    [data.subaccounts],
  )
  const q = query.trim().toLowerCase()
  const found = rows.filter((r) =>
    [r.account.name, r.account.clientName ?? ""].some((v) => v.toLowerCase().includes(q)),
  )
  const shown = all || q ? found : found.slice(0, SHOWN)
  if (rows.length === 0) return null

  return (
    <Instrument
      label="Por activar"
      hint="Qué le falta a cada subcuenta para que prenderla sirva de algo; las más listas primero"
      action={<span className="num text-xs text-muted-foreground">{rows.length}</span>}
    >
      <div className="border-b border-border px-4 py-3">
        <div className="relative sm:max-w-xs">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar subcuenta o cliente…"
            aria-label="Buscar subcuenta por activar"
            className="pl-8"
          />
        </div>
      </div>
      {shown.length === 0 ? (
        <EmptyState title="Ninguna subcuenta coincide">Cambia la búsqueda.</EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map(({ account, needs, ready }) => (
            <li
              key={account.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
            >
              <div className="min-w-0 flex-1 basis-72">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {account.name}
                  {account.status === "paused" && (
                    <StatusChip tone="warn">{iaStatusLabel.paused.label}</StatusChip>
                  )}
                </p>
                {ready === needs.length ? (
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm text-status-live">
                    <CheckIcon className="size-3.5" aria-hidden /> Lista para activarse
                  </p>
                ) : (
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {needs
                      .filter((n) => !n.ok)
                      .map((n) => n.missing)
                      .join(" · ")}
                  </p>
                )}
              </div>
              <span className="num text-xs text-muted-foreground">
                {ready} de {needs.length}
              </span>
              <Button
                variant="outline"
                size="sm"
                aria-label={`Configurar ${account.name}`}
                onClick={() => onGo({ tab: "configuracion", account: account.id })}
              >
                Configurar
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!all && !q && found.length > SHOWN && (
        <div className="border-t border-border px-4 py-2.5">
          <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
            Ver las {found.length}
          </Button>
        </div>
      )}
    </Instrument>
  )
}
