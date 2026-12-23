"use client"

import { useState, useTransition } from "react"
import { RotateCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { UsageSyncResult } from "@/lib/clients/usage-sync"

function summary(r: UsageSyncResult) {
  if (!r.ok) return r.error
  return [
    `${r.read} leídas`,
    r.failed > 0 && `${r.failed} fallaron y siguen con su lectura anterior`,
    r.pending > 0 && `${r.pending} no alcanzaron: vuelve a actualizar`,
  ]
    .filter(Boolean)
    .join(" · ")
}

export function UsageRefreshButton({
  action,
  disabled,
  label = "Actualizar uso",
  wait = "Tarda alrededor de un minuto.",
}: {
  action: () => Promise<UsageSyncResult>
  disabled?: boolean
  label?: string
  wait?: string
}) {
  const [pending, start] = useTransition()
  const [note, setNote] = useState<string | null>(null)

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span role="status" className="max-w-96 text-xs text-muted-foreground">
        {pending ? wait : note}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={pending || disabled}
        onClick={() =>
          start(async () => {
            // La acción puede morir por tiempo o red: sin esto tumbaría la vista.
            try {
              setNote(summary(await action()))
            } catch {
              setNote("No se pudo terminar la lectura. Inténtalo de nuevo.")
            }
          })
        }
      >
        <RotateCw className={pending ? "animate-spin" : undefined} aria-hidden />
        {pending ? "Leyendo GHL…" : label}
      </Button>
    </div>
  )
}
