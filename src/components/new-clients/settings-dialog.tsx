"use client"

import { useState, useTransition } from "react"
import { SlidersHorizontalIcon } from "lucide-react"

import { saveSettings } from "@/app/(panel)/clientes-nuevos/actions"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { STEPS } from "@/lib/new-clients/steps"
import type { NewClientsBoard } from "@/lib/new-clients/view"

/** Qué pasos son obligatorios y quién es de operaciones. Aplica a todos. */
export function SettingsDialog({ settings }: { settings: NewClientsBoard["settings"] }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <SlidersHorizontalIcon aria-hidden /> Configurar
      </DialogTrigger>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Configurar el seguimiento</DialogTitle>
          <DialogDescription>
            Un cliente sale del panel cuando completa todo lo obligatorio.
          </DialogDescription>
        </DialogHeader>
        {/* Se monta al abrir: siempre parte de lo guardado. */}
        {open && <Form settings={settings} onSaved={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function Form({
  settings,
  onSaved,
}: {
  settings: NewClientsBoard["settings"]
  onSaved: () => void
}) {
  const [required, setRequired] = useState(settings.required)
  const [operations, setOperations] = useState(new Set(settings.operations))
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="eyebrow mb-1">Pasos obligatorios</legend>
        <ul className="divide-y divide-border">
          {STEPS.map((s) => {
            const on = required[s.id] !== false
            return (
              <li key={s.id}>
                <label className="flex cursor-pointer items-center justify-between gap-4 py-3">
                  <span>
                    <span className="block text-sm font-medium">{s.label}</span>
                    <span className="block text-xs text-muted-foreground">{s.how}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                    {on ? "Obligatorio" : "Opcional"}
                    <Switch
                      aria-label={`${s.label}: obligatorio`}
                      checked={on}
                      onCheckedChange={(next) => setRequired({ ...required, [s.id]: next })}
                    />
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      </fieldset>

      <fieldset>
        <legend className="eyebrow">Quién es de operaciones</legend>
        <p className="mt-1 text-xs text-muted-foreground">
          Si uno de ellos es dueño de la oportunidad, el vendedor queda por confirmar.
        </p>
        <ul className="mt-2 grid gap-x-4 sm:grid-cols-2">
          {settings.users.map((u) => (
            <li key={u.id}>
              <label className="flex cursor-pointer items-center gap-2 py-1.5 text-sm">
                <Checkbox
                  checked={operations.has(u.id)}
                  onCheckedChange={(next) => {
                    const copy = new Set(operations)
                    if (next) copy.add(u.id)
                    else copy.delete(u.id)
                    setOperations(copy)
                  }}
                />
                <span className="min-w-0 truncate">{u.name}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              try {
                const r = await saveSettings(required, [...operations])
                if (r.ok) onSaved()
                else setError(r.error)
              } catch {
                setError("No se pudo guardar. Inténtalo de nuevo.")
              }
            })
          }
        >
          {pending ? "Guardando…" : "Guardar"}
        </Button>
      </div>
    </div>
  )
}
