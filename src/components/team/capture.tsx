"use client"

import { useRef, useState, useTransition } from "react"
import { PlusIcon } from "lucide-react"
import { toast } from "sonner"

import { createActivity } from "@/app/(panel)/equipo/actions"
import { LinkPicker, type PickerOption } from "@/components/clients/link-picker"
import { DatePicker } from "@/components/panel/date-picker"
import { FIXED_OPTIONS, NONE, toChoice } from "@/components/team/client-choice"
import { FieldSelect } from "@/components/team/field-select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  BODY_MAX,
  guessKind,
  KINDS,
  STATUSES,
  type ActivityKind,
  type ActivityStatus,
} from "@/lib/team/activities"
import { PERSON_COOKIE, TEAM, type TeamPerson } from "@/lib/team/people"

/**
 * La captura rápida: escribir, Enter. La persona se recuerda en este navegador
 * y el cliente se queda puesto, porque casi siempre se anotan varias seguidas.
 * El tipo se propone solo mientras se escribe.
 */
export function Capture({
  initialPerson,
  today,
  clients,
  clientsError,
}: {
  initialPerson: TeamPerson
  today: string
  clients: PickerOption[]
  clientsError: string | null
}) {
  const input = useRef<HTMLInputElement>(null)
  const [body, setBody] = useState("")
  const [person, setPerson] = useState(initialPerson)
  const [client, setClient] = useState(NONE)
  const [day, setDay] = useState(today)
  const [kind, setKind] = useState<ActivityKind | null>(null)
  const [status, setStatus] = useState<ActivityStatus>("hecho")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const options = [...FIXED_OPTIONS, ...clients]
  const future = day > today

  const submit = () => {
    if (!body.trim() || pending) return
    start(async () => {
      try {
        const r = await createActivity({
          body,
          person,
          client: toChoice(client),
          day,
          status: future ? "pendiente" : status,
          kind: kind ?? guessKind(body),
        })
        if (!r.ok) return setError(r.error)
        setError(null)
        setBody("")
        setKind(null)
        toast.success(r.merged ? "Ya estaba registrada: se juntó con esa." : "Actividad registrada.")
        input.current?.focus()
      } catch {
        setError("No se guardó. Revisa tu conexión e inténtalo de nuevo.")
      }
    })
  }

  return (
    <form
      className="space-y-2 rounded-lg border border-border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={input}
          aria-label="Qué se hizo"
          placeholder="Qué se hizo, en una frase…"
          className="h-12 basis-full px-3.5 text-base sm:min-w-64 sm:flex-1 sm:basis-0 md:text-base"
          maxLength={BODY_MAX}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <Button type="submit" className="h-12 px-4 max-sm:flex-1" disabled={!body.trim() || pending}>
          <PlusIcon aria-hidden />
          {pending ? "Guardando…" : "Registrar"}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <FieldSelect
          label="Quién lo hizo"
          value={person}
          options={TEAM}
          onChange={(next) => {
            setPerson(next)
            document.cookie = `${PERSON_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`
          }}
        />
        <LinkPicker
          options={options}
          placeholder="Buscar cliente o subcuenta…"
          empty={clientsError ?? "Ningún cliente coincide."}
          buttonLabel={
            <span className="min-w-0 truncate">
              {client === NONE ? "Elegir cliente" : options.find((o) => o.value === client)?.label}
            </span>
          }
          className="h-8 max-w-56"
          onPick={setClient}
        />
        <div className="flex">
          <DatePicker label="Qué día" value={day} onChange={(next) => setDay(next ?? today)} />
        </div>
        <FieldSelect
          label="Tipo de trabajo"
          value={kind ?? guessKind(body)}
          options={KINDS}
          onChange={setKind}
        />
        <FieldSelect
          label="Estado"
          value={future ? "pendiente" : status}
          options={future ? STATUSES.filter((s) => s.id === "pendiente") : STATUSES}
          onChange={setStatus}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-status-risk">
          {error}
        </p>
      )}
    </form>
  )
}
