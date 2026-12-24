"use client"

import { useTransition } from "react"
import { RotateCw } from "lucide-react"
import { toast } from "sonner"

import { refreshAppointments } from "@/app/(panel)/equipo/actions"
import { Button } from "@/components/ui/button"

/** Lee las citas de Lezgo Suite. Conversaciones y videollamadas las trae Claude. */
export function RefreshAppointments({ disabled }: { disabled: boolean }) {
  const [pending, start] = useTransition()
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending || disabled}
      onClick={() =>
        start(async () => {
          try {
            const r = await refreshAppointments()
            if (r.ok) toast.success(r.created ? `Citas nuevas: ${r.created}` : "Las citas ya estaban al día.")
            else toast.error(r.error)
          } catch {
            toast.error("No se pudo terminar la lectura. Inténtalo de nuevo.")
          }
        })
      }
    >
      <RotateCw className={pending ? "animate-spin" : undefined} aria-hidden />
      {pending ? "Leyendo citas…" : "Actualizar citas"}
    </Button>
  )
}
