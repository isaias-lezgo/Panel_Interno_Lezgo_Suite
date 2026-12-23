import Link from "next/link"

import { StatusChip } from "@/components/signal/status-chip"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { membershipLabel, periodLabel } from "@/lib/clients/account"
import type { ClientHealth } from "@/lib/clients/portfolio"
import { usageLabel } from "@/lib/clients/usage"
import { stampDate } from "@/lib/format"
import { dueStatus } from "@/lib/implementations/due"
import type { AccountSource, ClientAccount, Derived } from "@/lib/types"
import { cn } from "@/lib/utils"

/**
 * Las celdas de la cartera. Lo de cuenta es de solo lectura: sale de Stripe
 * y, cuando Stripe no alcanza, de la etapa de GoHighLevel. Para cambiar un
 * valor se cambia la suscripción en Stripe. Lo que casi todos comparten va
 * atenuado; la ficha con borde se guarda para lo que sale de lo normal.
 */

const origen: Record<AccountSource, string> = {
  stripe: "sale de su suscripción en Stripe",
  ghl: "sale de su etapa en GoHighLevel",
}

const from = (field: Derived<unknown>, vacio: string) =>
  field.source ? origen[field.source] : vacio

/**
 * Una celda con explicación al pasar el puntero. Queda por encima del enlace
 * que cubre la fila, así que ella misma lleva a la ficha; con teclado basta el
 * enlace del nombre.
 */
export function CellLink({
  href,
  tip,
  children,
  className,
}: {
  href: string
  tip: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Link href={href} prefetch={false} tabIndex={-1} />}
        className={cn("relative z-10 block w-fit max-w-full", className)}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent className="block space-y-0.5 py-2">{tip}</TooltipContent>
    </Tooltip>
  )
}

const Vacio = ({ children }: { children: string }) => (
  <span className="text-muted-foreground">
    <span aria-hidden>—</span>
    <span className="sr-only">{children}</span>
  </span>
)

/** La etapa de casi todos. Cualquier otra se lee con todo el contraste. */
const esRutina = (stage: string) => /^cliente activo$/i.test(stage.trim())

export function StateCell({
  href,
  stage,
  health,
  showStage,
  showHealth,
}: {
  href: string
  stage: string
  health: ClientHealth | null
  showStage: boolean
  showHealth: boolean
}) {
  const uso = showHealth ? health : null
  if (!showStage && !uso) return <Vacio>Sin lectura de salud</Vacio>

  const body = (
    <>
      {showStage && (
        <span
          className={cn(
            "block break-words",
            esRutina(stage) && "text-muted-foreground",
          )}
        >
          {stage}
        </span>
      )}
      {uso && <Health health={uso} />}
    </>
  )
  if (!uso) return <div>{body}</div>

  return (
    <CellLink
      href={href}
      tip={
        <>
          {uso.reasons.length ? (
            uso.reasons.map((r) => <p key={r}>{r}</p>)
          ) : (
            <p>Se lee en la siguiente madrugada</p>
          )}
          {uso.locations > 1 && (
            <p className="opacity-80">
              Cuenta por su subcuenta más sana de {uso.locations}: {uso.locationName}
            </p>
          )}
        </>
      }
    >
      {body}
    </CellLink>
  )
}

function Health({ health }: { health: ClientHealth }) {
  if (!health.status) {
    return <span className="block text-xs text-muted-foreground">Salud sin leer</span>
  }
  const { label, tone } = usageLabel[health.status]
  if (health.group === "healthy") {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden className="size-1.5 rounded-full bg-status-live" />
        {label}
      </span>
    )
  }
  return (
    <StatusChip tone={tone} className="mt-1">
      {label}
    </StatusChip>
  )
}

/** Membresía arriba; debajo, cada cuánto paga y si lleva servicio técnico. */
export function PlanCell({
  href,
  account: { membership, period, support },
}: {
  href: string
  account: ClientAccount
}) {
  return (
    <CellLink
      href={href}
      tip={
        <>
          <p>Membresía: {from(membership, "ningún producto vivo de Stripe la nombra")}</p>
          <p>Periodicidad: {from(period, "sin suscripción viva que la diga")}</p>
          <p>
            Servicio técnico: {from(support, "sin suscripción ni etapa que lo diga")}
          </p>
        </>
      }
    >
      <span className="block">
        {membership.value ? (
          membershipLabel[membership.value]
        ) : (
          <Vacio>Sin membresía definida</Vacio>
        )}
      </span>
      <span className="block text-xs text-muted-foreground">
        {period.value && (
          <span className={cn("num", period.value !== "1m" && "text-foreground")}>
            {periodLabel[period.value]}
          </span>
        )}
        {period.value && support.value !== null && " · "}
        {support.value !== null &&
          (support.value ? (
            <span className="text-foreground">Con servicio técnico</span>
          ) : (
            "Sin servicio técnico"
          ))}
      </span>
    </CellLink>
  )
}

/** El fin del periodo en curso en Stripe: se mueve solo en cada renovación. */
export function DueCell({
  href,
  field,
  now,
}: {
  href: string
  field: Derived<string>
  now: Date
}) {
  if (!field.value) {
    return (
      <CellLink href={href} tip="Sin suscripción viva en Stripe">
        <Vacio>Sin vencimiento</Vacio>
      </CellLink>
    )
  }
  const { tone, label } = dueStatus(field.value, now)
  return (
    <CellLink
      href={href}
      tip={`Fin del periodo en curso: ${from(field, "")}. Se mueve solo en cada renovación.`}
    >
      <span className="num block whitespace-nowrap">{stampDate(field.value)}</span>
      {tone === "live" ? (
        <span className="num block text-xs text-muted-foreground">{label}</span>
      ) : (
        <StatusChip tone={tone} className="num mt-1">
          {label}
        </StatusChip>
      )}
    </CellLink>
  )
}
