"use client"

import { useId, useState, useTransition } from "react"
import { PlusIcon } from "lucide-react"

import { trackLocation } from "@/app/(panel)/clientes-nuevos/actions"
import { LinkPicker } from "@/components/clients/link-picker"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

/** Para quien ya estaba en la agencia cuando empezó el seguimiento. */
export function AddLocationDialog({
  options,
  today,
}: {
  options: { id: string; name: string }[]
  today: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <PlusIcon aria-hidden /> Agregar subcuenta
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Agregar una subcuenta</DialogTitle>
          <DialogDescription>
            Las nuevas entran solas. Esto es para una que ya estaba con nosotros.
          </DialogDescription>
        </DialogHeader>
        {open && <Form options={options} today={today} onSaved={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function Form({
  options,
  today,
  onSaved,
}: {
  options: { id: string; name: string }[]
  today: string
  onSaved: () => void
}) {
  const dateId = useId()
  const [id, setId] = useState<string | null>(null)
  const [day, setDay] = useState(today)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const chosen = options.find((o) => o.id === id)

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Subcuenta</p>
        <LinkPicker
          options={options.map((o) => ({ value: o.id, label: o.name }))}
          placeholder="Buscar subcuenta"
          empty="Ninguna con ese nombre."
          buttonLabel={<span className="min-w-0 truncate">{chosen?.name ?? "Elegir subcuenta"}</span>}
          className="w-full justify-between"
          disabled={pending}
          onPick={setId}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={dateId} className="text-sm font-medium">Su día 1 con nosotros</label>
        <Input
          id={dateId}
          type="date"
          max={today}
          value={day}
          disabled={pending}
          onChange={(e) => setDay(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button
          disabled={pending || !id || !day}
          onClick={() =>
            start(async () => {
              try {
                const r = await trackLocation(id!, day)
                if (r.ok) onSaved()
                else setError(r.error)
              } catch {
                setError("No se pudo agregar. Inténtalo de nuevo.")
              }
            })
          }
        >
          {pending ? "Leyendo GHL…" : "Agregar"}
        </Button>
      </div>
    </div>
  )
}
