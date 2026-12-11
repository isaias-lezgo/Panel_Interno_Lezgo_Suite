import { membershipLabel, periodLabel } from "@/lib/clients/account"
import { stampDate } from "@/lib/format"
import { dueStatus } from "@/lib/implementations/due"
import type { AccountSource, ClientAccount, Derived } from "@/lib/types"
import { cn } from "@/lib/utils"

/**
 * Las cuatro columnas de cuenta de la tabla de clientes. Son de solo
 * lectura: todo sale de Stripe y, cuando Stripe no alcanza, de la etapa de
 * GoHighLevel. Para cambiar un valor se cambia la suscripción en Stripe; la
 * tabla lo refleja en la siguiente lectura. Al pasar el puntero se ve de
 * dónde salió.
 */

const origen: Record<AccountSource, string> = {
  stripe: "Sale de su suscripción en Stripe.",
  ghl: "Sale de su etapa en GoHighLevel.",
}

const title = (field: Derived<unknown>, vacio: string) =>
  field.source ? origen[field.source] : vacio

const Vacio = () => <span className="text-muted-foreground">—</span>

export function MembershipCell({ field }: { field: ClientAccount["membership"] }) {
  return (
    <span
      className="block truncate px-1.5 text-sm"
      title={title(field, "Ningún producto vivo de Stripe nombra el nivel.")}
    >
      {field.value ? membershipLabel[field.value] : <Vacio />}
    </span>
  )
}

export function PeriodCell({ field }: { field: ClientAccount["period"] }) {
  return (
    <span
      className="block truncate px-1.5 text-sm"
      title={title(field, "Sin suscripción viva en Stripe.")}
    >
      {field.value ? periodLabel[field.value] : <Vacio />}
    </span>
  )
}

export function SupportCell({ field }: { field: ClientAccount["support"] }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 px-1.5 text-sm"
      title={title(field, "Sin suscripción ni etapa que lo diga.")}
    >
      {field.value === null ? (
        <Vacio />
      ) : (
        <>
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full",
              field.value ? "bg-status-live" : "bg-status-idle",
            )}
          />
          {field.value ? "Activo" : "Sin servicio"}
        </>
      )}
    </span>
  )
}

/** El fin del periodo en curso en Stripe: se mueve solo en cada renovación. */
export function DueCell({ field }: { field: Derived<string> }) {
  if (!field.value) {
    return (
      <span className="px-1.5 text-sm" title="Sin suscripción viva en Stripe.">
        <Vacio />
      </span>
    )
  }
  const estado = dueStatus(field.value)
  return (
    <span
      className="inline-flex items-center gap-1.5 px-1.5 text-sm whitespace-nowrap"
      title={`${estado.label}. ${title(field, "")}`}
    >
      <span
        aria-hidden
        className={cn("size-1.5 shrink-0 rounded-full", {
          "bg-status-risk": estado.tone === "risk",
          "bg-status-warn": estado.tone === "warn",
          "bg-status-live": estado.tone === "live",
          "bg-status-build": estado.tone === "build",
        })}
      />
      <span className="num">{stampDate(field.value)}</span>
    </span>
  )
}
