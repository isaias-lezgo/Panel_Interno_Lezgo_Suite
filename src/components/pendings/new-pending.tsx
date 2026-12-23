"use client"

import { useState } from "react"
import { PlusIcon } from "lucide-react"

import { LinkPicker } from "@/components/clients/link-picker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  bucketName,
  DEFAULT_BUCKET,
  isPendingBucket,
  PENDING_BUCKETS,
  type PendingBucket,
} from "@/lib/pendings/buckets"
import { SIN_SUBCUENTA } from "@/lib/pendings/group"
import {
  isPendingOwner,
  ownerName,
  PENDING_OWNERS,
  type PendingOwner,
} from "@/lib/pendings/owners"
import type { LocationOption } from "@/lib/types"

/**
 * La caja de arriba: sirve para cualquier subcuenta, incluso una que todavía
 * no tiene ningún pendiente. La subcuenta y el "cuándo" se quedan puestos entre un
 * pendiente y el siguiente: casi siempre se escriben de a varios del mismo.
 * En "Todo" también se elige de quién es; en la vista de una persona es suyo.
 */
export function NewPending({
  owner,
  onOwner,
  locations,
  locationsError,
  onAdd,
}: {
  owner: PendingOwner
  /** `null` cuando la vista ya es de una persona y no hay qué elegir. */
  onOwner: ((owner: PendingOwner) => void) | null
  locations: LocationOption[]
  locationsError: string | null
  onAdd: (
    body: string,
    bucket: PendingBucket,
    location: LocationOption | null,
  ) => void
}) {
  const [value, setValue] = useState("")
  const [bucket, setBucket] = useState<PendingBucket>(DEFAULT_BUCKET)
  const [location, setLocation] = useState<LocationOption | null>(null)

  const submit = () => {
    const body = value.trim()
    if (!body) return
    setValue("")
    onAdd(body, bucket, location)
  }

  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <Input
        aria-label={
          onOwner ? "Pendiente nuevo" : `Pendiente nuevo para ${ownerName(owner)}`
        }
        placeholder="Escribe un pendiente…"
        // Alta de verdad: es el control que más se usa de la pantalla y hay
        // que poder acertarle sin apuntar.
        className="h-12 basis-full px-3.5 text-base sm:min-w-64 sm:flex-1 sm:basis-0 md:text-base"
        maxLength={280}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {onOwner && (
        <Select
          value={owner}
          onValueChange={(next) => {
            if (isPendingOwner(next)) onOwner(next)
          }}
        >
          <SelectTrigger
            aria-label="De quién es"
            className="px-3.5 data-[size=default]:h-12"
          >
            <SelectValue>{(id: PendingOwner) => ownerName(id)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PENDING_OWNERS.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Select
        value={bucket}
        onValueChange={(next) => {
          if (isPendingBucket(next)) setBucket(next)
        }}
      >
        <SelectTrigger
          aria-label="Cuándo toca"
          className="px-3.5 data-[size=default]:h-12"
        >
          <SelectValue>{(id: PendingBucket) => bucketName(id)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {PENDING_BUCKETS.map((b) => (
            <SelectItem key={b.id} value={b.id}>
              {b.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <LinkPicker
        options={[
          { value: "", label: SIN_SUBCUENTA },
          ...locations.map((l) => ({
            value: l.id,
            label: l.name,
            detail: l.email ?? undefined,
          })),
        ]}
        placeholder="Buscar subcuenta…"
        empty={locationsError ?? "Ninguna subcuenta coincide."}
        buttonLabel={
          <span className="min-w-0 truncate">
            {location ? location.name : SIN_SUBCUENTA}
          </span>
        }
        className="h-12 max-w-56 px-3.5 text-sm"
        onPick={(id) =>
          setLocation(locations.find((l) => l.id === id) ?? null)
        }
      />
      <Button
        type="submit"
        className="h-12 px-4 max-sm:flex-1"
        disabled={!value.trim()}
      >
        <PlusIcon aria-hidden />
        Agregar
      </Button>
    </form>
  )
}
