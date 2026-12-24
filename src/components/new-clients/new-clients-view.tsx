"use client"

import { useState, useTransition } from "react"
import { RotateCwIcon, XIcon } from "lucide-react"

import { refreshNewClients } from "@/app/(panel)/clientes-nuevos/actions"
import { EmptyState, Instrument, PageHeader } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import { Button } from "@/components/ui/button"
import { stampDate, stampDateTime } from "@/lib/format"
import { GOAL_DAYS, isDone, STEPS, type StepId } from "@/lib/new-clients/steps"
import type { NewClientsSync } from "@/lib/new-clients/sync"
import type { NewClient, NewClientsBoard } from "@/lib/new-clients/view"
import type { ImplementationContact } from "@/lib/types"
import { cn } from "@/lib/utils"

import { AddLocationDialog } from "./add-location-dialog"
import { ClientDialog } from "./client-dialog"
import { SettingsDialog } from "./settings-dialog"
import { StepTrack } from "./step-track"

export function NewClientsView({
  board,
  contacts,
  today,
}: {
  board: NewClientsBoard
  contacts: ImplementationContact[]
  today: string
}) {
  const [step, setStep] = useState<StepId | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const { active, finished, others } = board

  const shown = step ? active.filter((c) => c.stuck?.id === step) : active
  const open = [...active, ...finished, ...others].find((c) => c.locationId === openId)
  const late = active.filter((c) => c.late).length
  const flagged = active.filter((c) => c.flagged).length

  return (
    <>
      <PageHeader
        eyebrow={`Primeros ${GOAL_DAYS} días`}
        title="Clientes nuevos"
        description="Quién ya puede trabajar en la plataforma, quién está atorado y en qué paso."
        actions={
          <HeaderActions scannedAt={board.scannedAt}>
            <AddLocationDialog options={board.available} today={today} />
            <SettingsDialog settings={board.settings} />
          </HeaderActions>
        }
      />

      <div className="space-y-6 px-4 pb-10 md:px-6">
        {board.error && (
          <p role="alert" className="text-sm text-destructive">{board.error}</p>
        )}

        <Funnel board={board} step={step} onStep={setStep} />

        <Instrument
          label={
            step
              ? `Atorados en ${STEPS.find((s) => s.id === step)!.short}`
              : "En sus primeros días"
          }
          hint={[
            `${active.length} ${active.length === 1 ? "cliente" : "clientes"}`,
            late > 0 && `${late} ${late === 1 ? "atrasado" : "atrasados"}`,
            flagged > 0 && `${flagged} con alerta`,
          ].filter(Boolean).join(" · ")}
          action={
            step && (
              <Button size="sm" variant="ghost" onClick={() => setStep(null)}>
                <XIcon aria-hidden /> Ver todos
              </Button>
            )
          }
        >
          {shown.length > 0 ? (
            <ul className="divide-y divide-border">
              {shown.map((c) => (
                <Row key={c.locationId} client={c} onOpen={() => setOpenId(c.locationId)} />
              ))}
            </ul>
          ) : (
            <EmptyState title={step ? "Nadie está atorado aquí" : "No hay clientes nuevos"}>
              {step
                ? "Elige otro paso o mira a todos."
                : "Una subcuenta entra sola en cuanto aparece en la agencia, aunque todavía no pague."}
            </EmptyState>
          )}
        </Instrument>

        <Instrument
          label="Ya terminaron"
          hint={`${finished.length} ${finished.length === 1 ? "cliente completó" : "clientes completaron"} todos los pasos obligatorios`}
        >
          {finished.length > 0 ? (
            <PastList clients={finished} onOpen={setOpenId} />
          ) : (
            <EmptyState title="Todavía nadie termina">
              Quien complete lo obligatorio pasa aquí con las fechas de cada paso.
            </EmptyState>
          )}
        </Instrument>

        {others.length > 0 && (
          <details className="group">
            <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
              Fuera del seguimiento (<span className="num">{others.length}</span>)
            </summary>
            <div className="mt-3 rounded-lg border border-border bg-card">
              <PastList clients={others} onOpen={setOpenId} />
            </div>
          </details>
        )}
      </div>

      <ClientDialog
        client={open}
        settings={board.settings}
        contactOptions={contacts}
        onOpenChange={(next) => !next && setOpenId(null)}
      />
    </>
  )
}

/** Cuántos están detenidos en cada paso. Apretar uno deja solo a esos en la lista. */
function Funnel({
  board: { active, settings },
  step,
  onStep,
}: {
  board: NewClientsBoard
  step: StepId | null
  onStep: (next: StepId | null) => void
}) {
  return (
    <div className="@container">
      <div
        role="group"
        aria-label="Clientes atorados en cada paso"
        className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border @3xl:grid-cols-5"
      >
        {STEPS.map((s, i) => {
          const on = step === s.id
          const optional = settings.required[s.id] === false
          const stuck = active.filter((c) => c.stuck?.id === s.id).length
          const done = active.filter((c) => c.steps.some((x) => x.id === s.id && isDone(x))).length
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={on}
              disabled={optional}
              onClick={() => onStep(on ? null : s.id)}
              className={cn(
                "relative flex min-w-0 flex-col bg-card px-4 py-3.5 text-left transition-colors outline-none enabled:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                i === STEPS.length - 1 && "@max-3xl:col-span-2",
                on && "bg-secondary after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-foreground",
              )}
            >
              <span className="eyebrow num">{i + 1}. {s.short}</span>
              <span className="mt-1.5 flex items-baseline gap-1.5">
                <span className={cn("num text-xl font-medium @3xl:text-2xl", stuck === 0 && "text-muted-foreground")}>
                  {optional ? "—" : stuck}
                </span>
                <span className="text-xs text-muted-foreground">
                  {optional ? "opcional" : stuck === 1 ? "atorado" : "atorados"}
                </span>
              </span>
              <span className="num mt-0.5 text-xs text-muted-foreground">
                {done} de {active.length} ya lo {active.length === 1 ? "tiene" : "tienen"}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

const nameOf = (id: StepId) => STEPS.find((s) => s.id === id)!.short

function Row({ client: c, onOpen }: { client: NewClient; onOpen: () => void }) {
  const done = c.steps.filter(isDone).length
  const missing = c.steps.filter((s) => s.required && !isDone(s))
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="grid w-full gap-x-6 gap-y-3 px-4 py-4 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.7fr)] md:items-start"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{c.name}</span>
          {c.locationName !== c.name && (
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{c.locationName}</span>
          )}
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {c.seller.confirmed ? `Vendió ${c.seller.name}` : "Vendedor por confirmar"}
          </span>
        </span>

        <span className="flex flex-wrap items-center gap-2">
          {c.late ? (
            <StatusChip tone="risk" className="num">Atrasado · día {c.day}</StatusChip>
          ) : (
            <StatusChip tone="build" className="num">Día {c.day} de {GOAL_DAYS}</StatusChip>
          )}
          <AlertChip client={c} />
        </span>

        <span className="min-w-0">
          <span className="flex items-center gap-3">
            <StepTrack steps={c.steps} />
            <span className="num shrink-0 text-xs text-muted-foreground">
              {done} de {c.steps.length}
            </span>
          </span>
          {c.stuck && (
            <span className="mt-1.5 block text-xs">
              Atorado en <span className="font-medium">{nameOf(c.stuck.id)}</span>
              {missing.length > 1 && (
                <span className="text-muted-foreground">
                  {" "}· también falta {missing.slice(1).map((s) => nameOf(s.id).toLowerCase().replace("whatsapp", "WhatsApp")).join(", ")}
                </span>
              )}
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

/** En qué va la alerta de 48 horas, si le toca. */
export function AlertChip({ client: c }: { client: NewClient }) {
  if (c.alert?.status === "sent") return <StatusChip tone="live">Vendedor avisado</StatusChip>
  if (c.alert?.status === "failed" || c.alert?.status === "sending") {
    return <StatusChip tone="risk">Aviso sin confirmar</StatusChip>
  }
  if (c.unknown) return <StatusChip tone="warn">Onboarding sin verificar</StatusChip>
  if (!c.flagged) return null
  return <StatusChip tone="warn">48 h sin onboarding</StatusChip>
}

const PAST = { finished: "Terminó", dismissed: "Quitado", gone: "Se fue de la agencia", active: "" }

function PastList({ clients, onOpen }: { clients: NewClient[]; onOpen: (id: string) => void }) {
  return (
    <ul className="divide-y divide-border">
      {clients.map((c) => (
        <li key={c.locationId}>
          <button
            type="button"
            onClick={() => onOpen(c.locationId)}
            className="flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <span className="min-w-0 truncate text-sm font-medium">{c.name}</span>
            <span className="num text-xs text-muted-foreground">
              Entró el {stampDate(c.startedAt)} · {PAST[c.status]}
              {c.finishedAt && ` el ${stampDate(c.finishedAt)}`}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function summary(r: NewClientsSync) {
  if (!r.ok) return r.error
  return [
    r.entered > 0 ? `${r.entered} ${r.entered === 1 ? "entró" : "entraron"}` : "Nadie nuevo",
    r.finished > 0 && `${r.finished} ${r.finished === 1 ? "terminó" : "terminaron"}`,
    r.failed > 0 && `${r.failed} no se pudieron leer y siguen como estaban`,
    r.pending > 0 && `${r.pending} no alcanzaron: vuelve a revisar`,
  ].filter(Boolean).join(" · ")
}

function HeaderActions({ scannedAt, children }: { scannedAt: string | null; children: React.ReactNode }) {
  const [pending, start] = useTransition()
  const [note, setNote] = useState<string | null>(null)
  return (
    <div className="flex flex-col gap-2 sm:items-end">
      <div className="flex flex-wrap gap-2">
      {children}
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          start(async () => {
            // La acción puede morir por tiempo o red: sin esto tumbaría la vista.
            try {
              setNote(summary(await refreshNewClients()))
            } catch {
              setNote("No se pudo terminar la revisión. Inténtalo de nuevo.")
            }
          })
        }
      >
        <RotateCwIcon className={pending ? "animate-spin" : undefined} aria-hidden />
        {pending ? "Revisando…" : "Revisar ahora"}
      </Button>
      </div>
      <span role="status" className="num text-xs text-muted-foreground">
        {pending
          ? "Tarda menos de un minuto."
          : (note ?? (scannedAt ? `Última revisión: ${stampDateTime(scannedAt)}` : "Todavía no se revisa"))}
      </span>
    </div>
  )
}
