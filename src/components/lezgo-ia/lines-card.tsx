"use client"

import { useState, useTransition } from "react"
import { PlusIcon } from "lucide-react"
import { toast } from "sonner"

import { assignLine, saveLine } from "@/app/(panel)/lezgo-ia/actions"
import { EmptyState, Instrument } from "@/components/panel/page-header"
import { StatusChip } from "@/components/signal/status-chip"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { lineLoad, type Line, type PersonLink } from "@/lib/lezgo-ia/lines"
import type { RosterPerson } from "@/lib/lezgo-ia/roster"

export type Delivery = {
  lines: Line[]
  links: PersonLink[]
  /** Los avisos salen de verdad por línea; si no, todo va al contacto de pruebas. */
  live: boolean
}

/** Las líneas de WhatsApp: su número, cuánta gente les cabe y si están activas. */
export function LinesCard({ delivery }: { delivery: Delivery }) {
  const [editing, setEditing] = useState<Line | "new" | null>(null)
  const load = lineLoad(delivery.links)

  return (
    <Instrument
      label="Líneas de WhatsApp"
      hint="Cada persona recibe siempre desde la misma línea. En pausa, sus mensajes esperan: no salen por otra"
      action={
        <div className="flex items-center gap-3">
          <StatusChip tone={delivery.live ? "live" : "idle"}>
            {delivery.live ? "Envío real" : "Envío por líneas apagado"}
          </StatusChip>
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <PlusIcon aria-hidden /> Agregar línea
          </Button>
        </div>
      }
    >
      {delivery.lines.length === 0 && editing === null && (
        <EmptyState title="Sin líneas">
          Agrega la primera cuando el número esté conectado en Message Hub.
        </EmptyState>
      )}
      <ul className="divide-y divide-border">
        {delivery.lines.map((line) => (
          <li key={line.instance} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
            <span className="font-medium">Línea {line.instance}</span>
            <span className="num text-muted-foreground">{line.phone ?? "Sin teléfono anotado"}</span>
            <span className="num text-muted-foreground">
              {load.get(line.instance) ?? 0} de {line.capacity} personas
            </span>
            <StatusChip tone={line.active ? "live" : "warn"}>
              {line.active ? "Activa" : "En pausa"}
            </StatusChip>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEditing(line)}>
              Editar
            </Button>
          </li>
        ))}
      </ul>
      {editing !== null && (
        <LineForm
          key={editing === "new" ? "new" : editing.instance}
          line={editing === "new" ? null : editing}
          taken={delivery.lines.map((l) => l.instance)}
          onClose={() => setEditing(null)}
        />
      )}
    </Instrument>
  )
}

function LineForm({
  line,
  taken,
  onClose,
}: {
  line: Line | null
  taken: number[]
  onClose: () => void
}) {
  const [instance, setInstance] = useState(String(line?.instance ?? Math.max(0, ...taken) + 1))
  const [phone, setPhone] = useState(line?.phone ?? "")
  const [capacity, setCapacity] = useState(String(line?.capacity ?? 50))
  const [active, setActive] = useState(line?.active ?? true)
  const [saving, start] = useTransition()

  const save = () =>
    start(async () => {
      if (!line && taken.includes(Number(instance))) {
        toast.error(`La línea ${instance} ya existe`)
        return
      }
      const r = await saveLine({
        instance: Number(instance),
        phone,
        capacity: Number(capacity),
        active,
      })
      if (!r.ok) {
        toast.error("No se guardó la línea", { description: r.error })
        return
      }
      toast.success(`Línea ${instance} guardada`)
      onClose()
    })

  return (
    <form
      className="flex flex-wrap items-end gap-3 border-t border-border px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="linea-numero">Orden en Message Hub</Label>
        <Input
          id="linea-numero"
          type="number"
          min={1}
          max={50}
          required
          disabled={line !== null}
          value={instance}
          onChange={(e) => setInstance(e.target.value)}
          className="num w-36"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="linea-telefono">Teléfono</Label>
        <Input
          id="linea-telefono"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="442 000 0000"
          className="num w-44"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="linea-cupo">Cupo de personas</Label>
        <Input
          id="linea-cupo"
          type="number"
          min={1}
          max={500}
          required
          value={capacity}
          onChange={(e) => setCapacity(e.target.value)}
          className="num w-32"
        />
      </div>
      <label className="flex h-8 items-center gap-2 text-sm">
        <Switch checked={active} onCheckedChange={setActive} aria-label="Línea activa" />
        Activa
      </label>
      <div className="ml-auto flex gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? "Guardando…" : "Guardar línea"}
        </Button>
      </div>
    </form>
  )
}

const NONE = "ninguna"

/** La línea de una persona. Dar la primera es directo; cambiarla pide confirmar. */
export function LineSelect({
  person,
  link,
  lines,
}: {
  person: RosterPerson
  link: PersonLink | undefined
  lines: Line[]
}) {
  const [saving, start] = useTransition()
  const [pending, setPending] = useState<number | null | undefined>(undefined)

  if (!link) return <span className="text-xs text-muted-foreground">Sin contacto</span>
  if (link.line === null && (lines.length === 0 || person.issues.length > 0)) {
    return <span className="text-xs text-muted-foreground">—</span>
  }

  const apply = (line: number | null) =>
    start(async () => {
      const r = await assignLine({ userIds: [person.id], line })
      if (!r.ok) toast.error("No se cambió la línea", { description: r.error })
      else toast.success(line === null ? `${person.name} sin línea` : `${person.name}: línea ${line}`)
    })

  const label = (v: string) => (v === NONE ? "Sin línea" : `Línea ${v}`)
  return (
    <>
      <Select
        value={link.line === null ? NONE : String(link.line)}
        disabled={saving}
        onValueChange={(v) => {
          const next = v === NONE ? null : Number(v)
          if (next === link.line) return
          if (link.line === null) apply(next)
          else setPending(next)
        }}
      >
        <SelectTrigger size="sm" className="w-28" aria-label={`Línea de ${person.name}`}>
          <SelectValue>{(v: string) => label(v)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Sin línea</SelectItem>
          {lines
            .filter((l) => l.active || l.instance === link.line)
            .map((l) => (
              <SelectItem key={l.instance} value={String(l.instance)}>
                Línea {l.instance}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      <AlertDialog
        open={pending !== undefined}
        onOpenChange={(open) => !open && setPending(undefined)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending === null ? "¿Quitarle la línea" : `¿Pasar a la línea ${pending}`} a{" "}
              {person.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pending === null
                ? "Lezgo IA deja de escribirle hasta que tenga una."
                : "Los avisos le van a llegar desde un número que no conoce."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pending !== undefined) apply(pending)
                setPending(undefined)
              }}
            >
              {pending === null ? "Quitar línea" : "Cambiar línea"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
