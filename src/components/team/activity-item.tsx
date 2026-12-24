"use client"

import { useState, useTransition } from "react"
import { ExternalLinkIcon } from "lucide-react"
import { toast } from "sonner"

import { discardActivity, editActivity } from "@/app/(panel)/equipo/actions"
import { LinkPicker, type PickerOption } from "@/components/clients/link-picker"
import { DatePicker } from "@/components/panel/date-picker"
import { StatusChip } from "@/components/signal/status-chip"
import { choiceOf, FIXED_OPTIONS, NONE, toChoice } from "@/components/team/client-choice"
import { FieldSelect } from "@/components/team/field-select"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  BODY_MAX,
  doubts,
  kindName,
  KINDS,
  sourceName,
  STATUSES,
  statusName,
  type Evidence,
  type TeamActivity,
} from "@/lib/team/activities"
import { TEAM, type TeamPerson } from "@/lib/team/people"
import { clientLabel } from "@/lib/team/summary"
import { formatInMexico } from "@/lib/time"
import { cn } from "@/lib/utils"

const PEOPLE = [...TEAM.map(({ id, name }) => ({ id: id as TeamPerson | "?", name: name as string })), { id: "?" as const, name: "Por confirmar" }]

/** Una por fuente: diez mensajes de la misma plática son una sola fuente. */
const uniqueSources = (sources: Evidence[]) =>
  [...new Map(sources.map((s) => [`${s.source}${s.url ?? ""}`, s])).values()]

export function ActivityItem({
  activity: a,
  clients,
  show = "client",
}: {
  activity: TeamActivity
  clients: PickerOption[]
  /** Qué encabeza el renglón: en la vista por cliente importa quién y cuándo. */
  show?: "client" | "person"
}) {
  const [open, setOpen] = useState(false)
  const missing = doubts(a)
  const time = a.startsAt && formatInMexico(a.startsAt, "es-MX", { hour: "2-digit", minute: "2-digit", hour12: false })
  const who = TEAM.find((p) => p.id === a.person)?.name ?? "Persona por confirmar"

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "w-full rounded-md px-2 py-2 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50",
          a.discardedAt && "opacity-60",
        )}
      >
        <span className="block text-xs text-muted-foreground">
          {show === "client" ? clientLabel(a) : who}
          {time && <span className="num"> · {time}</span>}
        </span>
        <span className={cn("mt-0.5 block text-sm break-words", a.discardedAt && "line-through")}>{a.body}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{kindName(a.kind)}</span>
          <span aria-hidden>·</span>
          <span>{uniqueSources(a.sources).map((s) => sourceName(s.source)).filter((n, i, all) => all.indexOf(n) === i).join(" + ")}</span>
          {a.status !== "hecho" && (
            <StatusChip tone={a.status === "curso" ? "build" : "idle"}>{statusName(a.status)}</StatusChip>
          )}
          {missing.length > 0 && <StatusChip tone="warn">Por confirmar: {missing.join(", ")}</StatusChip>}
        </span>
      </button>
      {open && <EditDialog activity={a} clients={clients} onClose={() => setOpen(false)} />}
    </li>
  )
}

function EditDialog({
  activity: a,
  clients,
  onClose,
}: {
  activity: TeamActivity
  clients: PickerOption[]
  onClose: () => void
}) {
  const [body, setBody] = useState(a.body)
  const [person, setPerson] = useState<TeamPerson | "?">(a.person ?? "?")
  const [client, setClient] = useState(choiceOf(a))
  const [day, setDay] = useState(a.day)
  const [kind, setKind] = useState(a.kind)
  const [status, setStatus] = useState(a.status)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const options = [...FIXED_OPTIONS, ...clients]
  const label =
    client === choiceOf(a) ? clientLabel(a) : (options.find((o) => o.value === client)?.label ?? "Elegir cliente")

  const run = (action: () => Promise<{ ok: true } | { ok: false; error: string }>, after?: () => void) =>
    start(async () => {
      try {
        const r = await action()
        if (!r.ok) return setError(r.error)
        after?.()
        onClose()
      } catch {
        setError("No se guardó. Revisa tu conexión e inténtalo de nuevo.")
      }
    })

  const save = () =>
    run(() =>
      editActivity(
        a.id,
        {
          ...(body !== a.body ? { body } : {}),
          ...(person !== (a.person ?? "?") ? { person: person === "?" ? null : person } : {}),
          ...(client !== choiceOf(a) ? { client: toChoice(client) } : {}),
          ...(day !== a.day ? { day } : {}),
          ...(kind !== a.kind ? { kind } : {}),
          ...(status !== a.status ? { status } : {}),
        },
        reason,
      ),
    )

  const discard = (discarded: boolean) =>
    run(
      () => discardActivity(a.id, discarded, reason),
      () =>
        toast(discarded ? "Descartada. No va a regresar." : "Recuperada.", {
          action: {
            label: "Deshacer",
            onClick: () => void discardActivity(a.id, !discarded).catch(() => toast.error("No se pudo deshacer.")),
          },
        }),
    )

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Corregir actividad</DialogTitle>
          <DialogDescription>
            Lo que cambies aquí ya no lo toca ninguna fuente automática.
          </DialogDescription>
        </DialogHeader>

        {a.unverified && !a.discardedAt && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2">
            <p className="min-w-0 flex-1">La cita ya pasó y nadie marcó si se dio.</p>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => editActivity(a.id, { unverified: false }))}>
              Sí se dio
            </Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => discard(true)}>
              No se dio
            </Button>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="act-body">Qué se hizo</Label>
          <Textarea id="act-body" rows={3} maxLength={BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Quién">
            <FieldSelect label="Quién lo hizo" value={person} options={PEOPLE} onChange={setPerson} className="w-full" />
          </Field>
          <Field label="Cliente">
            <LinkPicker
              options={options}
              placeholder="Buscar cliente o subcuenta…"
              empty="Ningún cliente coincide."
              buttonLabel={<span className="min-w-0 flex-1 truncate text-left">{label}</span>}
              className="h-8 w-full"
              onPick={(v) => setClient(v ?? NONE)}
            />
          </Field>
          <Field label="Día">
            <div className="flex">
              <DatePicker label="Qué día" value={day} onChange={(next) => setDay(next ?? a.day)} />
            </div>
          </Field>
          <Field label="Tipo">
            <FieldSelect label="Tipo de trabajo" value={kind} options={KINDS} onChange={setKind} className="w-full" />
          </Field>
          <Field label="Estado">
            <FieldSelect label="Estado" value={status} options={STATUSES} onChange={setStatus} className="w-full" />
          </Field>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="act-reason">Qué estaba mal (opcional)</Label>
          <Input id="act-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>

        <div>
          <p className="eyebrow">De dónde salió</p>
          <ul className="mt-1.5 space-y-1">
            {uniqueSources(a.sources).map((s) => (
              <li key={s.ref}>
                {s.url ? (
                  <a
                    href={s.url}
                    target={s.url.startsWith("/") ? undefined : "_blank"}
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 underline underline-offset-4"
                  >
                    {sourceName(s.source)}
                    {s.title && s.source !== "implementacion" && `: ${s.title}`}
                    {!s.url.startsWith("/") && <ExternalLinkIcon aria-hidden className="size-3.5" />}
                  </a>
                ) : (
                  sourceName(s.source)
                )}
              </li>
            ))}
          </ul>
        </div>

        {error && (
          <p role="alert" className="text-status-risk">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => discard(!a.discardedAt)}>
            {a.discardedAt ? "Recuperar" : "Descartar"}
          </Button>
          <Button disabled={pending || !body.trim()} onClick={save}>
            {pending ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="space-y-1.5">
    <p className="text-sm font-medium">{label}</p>
    {children}
  </div>
)
