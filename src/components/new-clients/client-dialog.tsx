"use client"

import { useRef, useState, useTransition } from "react"
import Link from "next/link"
import { XIcon } from "lucide-react"

import {
  addContact,
  dismissNewClient,
  markStep,
  removeContact,
  setSeller,
} from "@/app/(panel)/clientes-nuevos/actions"
import { searchContacts } from "@/app/(panel)/implementaciones/actions"
import { LinkPicker, type PickerOption } from "@/components/clients/link-picker"
import { StatusChip } from "@/components/signal/status-chip"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { stampDate, stampDateTime } from "@/lib/format"
import { GOAL_DAYS, stateLabel, STEPS, type Step } from "@/lib/new-clients/steps"
import type { NewClient, NewClientsBoard } from "@/lib/new-clients/view"
import type { ImplementationContact } from "@/lib/types"

import { AlertChip } from "./new-clients-view"

type Done = { ok: true } | { ok: false; error: string }
type Run = (fn: () => Promise<Done>, after?: () => void) => void

const contactOption = (c: ImplementationContact): PickerOption => ({
  value: c.id,
  label: c.name,
  detail: [c.email, c.phone].filter(Boolean).join(" · ") || undefined,
})
const search = async (q: string) => (await searchContacts(q)).map(contactOption)

const ORIGIN = {
  created: "Subcuenta creada",
  moved: "Llegó de otra agencia",
  manual: "Agregada a mano, día 1",
}

/** Ficha de un cliente nuevo: sus pasos, quién le vendió y su alerta. */
export function ClientDialog({
  client,
  settings,
  contactOptions,
  onOpenChange,
}: {
  client: NewClient | undefined
  settings: NewClientsBoard["settings"]
  contactOptions: ImplementationContact[]
  onOpenChange: (open: boolean) => void
}) {
  const popup = useRef<HTMLDivElement>(null)
  return (
    <Dialog open={Boolean(client)} onOpenChange={onOpenChange}>
      <DialogContent
        ref={popup}
        initialFocus={popup}
        className="flex max-h-[min(88vh,52rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl md:max-w-4xl"
      >
        {client && (
          <Body
            key={client.locationId}
            client={client}
            settings={settings}
            contactOptions={contactOptions}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Body({
  client: c,
  settings,
  contactOptions,
  onClose,
}: {
  client: NewClient
  settings: NewClientsBoard["settings"]
  contactOptions: ImplementationContact[]
  onClose: () => void
}) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const run: Run = (fn, after) =>
    start(async () => {
      try {
        const r = await fn()
        setError(r.ok ? null : r.error)
        if (r.ok) after?.()
      } catch {
        setError("No se pudo guardar. Inténtalo de nuevo.")
      }
    })
  const editable = c.status === "active" || c.status === "finished"

  return (
    <>
      <DialogHeader className="gap-1.5 border-b border-border p-4 pr-12">
        {c.locationName !== c.name && <p className="eyebrow truncate">{c.locationName}</p>}
        <DialogTitle className="text-lg">{c.name}</DialogTitle>
        <DialogDescription render={<div />} className="flex flex-wrap items-center gap-2">
          {c.status === "active" ? (
            <StatusChip tone={c.late ? "risk" : "build"} className="num">
              {c.late ? `Atrasado · día ${c.day}` : `Día ${c.day} de ${GOAL_DAYS}`}
            </StatusChip>
          ) : (
            <StatusChip tone={c.status === "finished" ? "live" : "idle"} className="num">
              {c.status === "finished"
                ? `Terminó${c.finishedAt ? ` el ${stampDate(c.finishedAt)}` : ""}`
                : "Fuera del seguimiento"}
            </StatusChip>
          )}
          {c.status === "active" && <AlertChip client={c} />}
          <span className="num text-xs">
            {c.origin ? ORIGIN[c.origin] : "Entró"} el {stampDate(c.startedAt)}
          </span>
          {c.slug && (
            <Link href={`/clientes/${c.slug}`} className="text-xs underline underline-offset-4">
              Ver su ficha
            </Link>
          )}
        </DialogDescription>
      </DialogHeader>

      <p role={error ? "alert" : "status"} className={error || pending ? "border-b border-border px-4 py-2 text-sm" : "sr-only"}>
        {error ? <span className="text-destructive">{error}</span> : pending && "Guardando…"}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto md:grid md:grid-cols-[minmax(0,1fr)_21rem] md:overflow-hidden">
        <section aria-label="Pasos" className="md:min-h-0 md:overflow-y-auto">
          <ol className="divide-y divide-border">
            {c.steps.map((s) => (
              <StepItem
                key={s.id}
                step={s}
                disabled={pending || !editable}
                onMark={(done) => run(() => markStep(c.locationId, s.id, done))}
              />
            ))}
          </ol>
          <p className="num border-t border-border px-4 py-3 text-xs text-muted-foreground">
            {c.readAt ? `Última lectura: ${stampDateTime(c.readAt)}` : "Todavía no se lee en GoHighLevel."}
          </p>
        </section>

        <div className="divide-y divide-border border-t border-border md:min-h-0 md:overflow-y-auto md:border-t-0 md:border-l">
          <SellerSection client={c} settings={settings} pending={pending} run={run} />
          {c.alert && <AlertSection client={c} />}
          <ContactsSection client={c} options={contactOptions} pending={pending} run={run} />
          {c.status === "active" && (
            <section className="p-4">
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => run(() => dismissNewClient(c.locationId), onClose)}
              >
                No es cliente nuevo: quitar
              </Button>
              <p className="mt-1 text-xs text-muted-foreground">
                Sale del seguimiento sin contar como terminado. Lo puedes volver a agregar.
              </p>
            </section>
          )}
        </div>
      </div>
    </>
  )
}

function StepItem({
  step: s,
  disabled,
  onMark,
}: {
  step: Step
  disabled: boolean
  onMark: (done: boolean) => void
}) {
  const { label, tone } = stateLabel[s.state]
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5">
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-sm font-medium">
          {s.label}
          {!s.required && <span className="font-normal text-muted-foreground"> · opcional</span>}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <StatusChip tone={tone}>{label}</StatusChip>
          {s.at && <span className="num text-xs text-muted-foreground">{stampDate(s.at)}</span>}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {s.detail || STEPS.find((x) => x.id === s.id)!.how}
        </p>
      </div>
      {s.state !== "detected" && (
        <Button
          size="sm"
          variant={s.state === "manual" ? "ghost" : "outline"}
          disabled={disabled}
          aria-label={`${s.state === "manual" ? "Quitar marca de" : "Marcar hecho"}: ${s.label}`}
          onClick={() => onMark(s.state !== "manual")}
        >
          {s.state === "manual" ? "Quitar marca" : "Marcar hecho"}
        </Button>
      )}
    </li>
  )
}

function SellerSection({
  client: c,
  settings,
  pending,
  run,
}: {
  client: NewClient
  settings: NewClientsBoard["settings"]
  pending: boolean
  run: Run
}) {
  const { seller } = c
  const hint = seller.confirmed ? null : seller.hint
  const options = settings.users
    .filter((u) => !settings.operations.includes(u.id))
    .map((u) => ({ value: u.id, label: u.name }))
  return (
    <section className="space-y-2 p-4">
      <h3 className="eyebrow">Vendedor original</h3>
      {seller.confirmed ? (
        <p className="text-sm">
          <span className="font-medium">{seller.name}</span>{" "}
          <span className="text-xs text-muted-foreground">
            {seller.source === "manual" ? "elegido a mano" : "dueño de la oportunidad"}
          </span>
        </p>
      ) : (
        <>
          <StatusChip tone="warn">Vendedor por confirmar</StatusChip>
          <p className="text-xs text-muted-foreground">
            {seller.reason}
            {hint && ` ${hint.name} la sigue: puede ser quien vendió.`}
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {hint && (
          <Button size="sm" disabled={pending} onClick={() => run(() => setSeller(c.locationId, hint.id))}>
            Confirmar a {hint.firstName ?? hint.name}
          </Button>
        )}
        <LinkPicker
          options={options}
          placeholder="Buscar vendedor"
          empty="Nadie con ese nombre."
          buttonLabel={seller.confirmed ? "Cambiar" : "Elegir"}
          disabled={pending}
          onPick={(id) => run(() => setSeller(c.locationId, id))}
        />
        {seller.confirmed && seller.source === "manual" && (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => setSeller(c.locationId, null))}>
            Usar el del CRM
          </Button>
        )}
      </div>
    </section>
  )
}

function AlertSection({ client: c }: { client: NewClient }) {
  const a = c.alert!
  const chip = {
    held: { tone: "warn" as const, label: "Sin enviar" },
    sending: { tone: "build" as const, label: "Enviando" },
    sent: { tone: "live" as const, label: "Enviada" },
    failed: { tone: "risk" as const, label: "Sin confirmar" },
  }[a.status]
  return (
    <section className="space-y-2 p-4">
      <h3 className="eyebrow">Alerta de 48 horas</h3>
      <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
      <p className="num text-xs text-muted-foreground">
        Se generó el {stampDateTime(a.createdAt)} para {a.sellerName ?? "un vendedor por confirmar"}.
        {a.sentAt && ` Salió el ${stampDateTime(a.sentAt)}.`}
      </p>
      {a.hold && c.status === "active" && <p className="text-xs">{a.hold}</p>}
      {a.error && <p className="text-xs text-destructive">{a.error}</p>}
      <blockquote className="rounded-md bg-muted p-3 text-xs whitespace-pre-line">{a.message}</blockquote>
      <p className="text-xs text-muted-foreground">
        {a.status === "held" ? "Vista previa. Por WhatsApp, una sola vez por cliente." : "Se manda una sola vez por cliente."}
      </p>
    </section>
  )
}

function ContactsSection({
  client: c,
  options,
  pending,
  run,
}: {
  client: NewClient
  options: ImplementationContact[]
  pending: boolean
  run: Run
}) {
  const active = c.status === "active"
  const add = (id: string) => run(() => addContact(c.locationId, id))
  return (
    <section className="space-y-2 p-4">
      <h3 className="eyebrow">Sus contactos en Lezgo Suite</h3>
      <p className="text-xs text-muted-foreground">
        Con ellos se buscan sus citas y su oportunidad. Si alguien más agendó por el cliente, agrégalo.
      </p>
      {c.contacts.length === 0 && <p className="text-sm">Ninguno todavía.</p>}
      <ul className="space-y-1">
        {c.contacts.map((p) => (
          <li key={p.id} className="flex min-h-7 items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">{p.name}</span>
            {p.manual && active && (
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={pending}
                aria-label={`Quitar a ${p.name}`}
                onClick={() => run(() => removeContact(c.locationId, p.id))}
              >
                <XIcon aria-hidden />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {active && (
        <LinkPicker
          options={options.map(contactOption)}
          onSearch={search}
          exclude={new Set(c.contacts.map((p) => p.id))}
          placeholder="Nombre, correo o teléfono"
          empty="Sin contactos con esos datos."
          buttonLabel="Agregar contacto"
          disabled={pending}
          onPick={add}
        />
      )}
      {active && c.loose.length > 0 && c.steps.some((s) => s.id === "onboarding" && !s.at) && (
        <div className="space-y-1 pt-2">
          <p className="text-xs font-medium">Citas de onboarding sin cliente</p>
          <ul className="space-y-1">
            {c.loose.map((b) => (
              <li key={b.contactId} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm">{b.name}</span>
                  <span className="num block text-xs text-muted-foreground">{stampDateTime(b.startTime)}</span>
                </span>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => add(b.contactId)}>
                  Es de este cliente
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
