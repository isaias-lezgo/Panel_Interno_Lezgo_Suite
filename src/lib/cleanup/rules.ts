import { normalizeName, nameVariants } from "@/lib/clients/match"
import { isLive } from "@/lib/clients/subscriptions"
import type { UsageAccess, UsagePayment } from "@/lib/clients/usage"
import type { PortfolioSubscription } from "@/lib/types"

/**
 * Qué subcuentas de la agencia se pueden borrar. En Neon vive la lectura
 * cruda de GHL; el grupo se deduce aquí cada vez que se muestra, con las
 * suscripciones y los clientes de hoy.
 *
 * Borrar una subcuenta no se deshace, así que toda duda cae en "Revisar":
 * solo sale en "Se puede borrar" la que se leyó bien, nadie paga y nadie usa.
 */

export const QUIET_DAYS = 60
export const NEW_DAYS = 30
/** Una subcuenta nueva nace con 5 o 6 contactos de ejemplo. */
export const FEW_CONTACTS = 20
/** Se lee a diario: más de dos días es que algo está fallando. */
const STALE_DAYS = 2

const DAY = 86_400_000

export type CleanupReading = {
  access: UsageAccess
  /** `null` si GHL no deja contarlos: pasa con las desactivadas. */
  contacts: number | null
  lastContactAt: string | null
  lastMessageAt: string | null
}

export type Bucket = "delete" | "review" | "keep"
export type Decision = "delete" | "keep"

export type CleanupInput = {
  id: string
  name: string
  dateAdded: string | null
  reading: CleanupReading | null
  readAt: string | null
  client: { name: string; orphaned: boolean } | null
  /** El pago de su cliente, como en la pestaña Uso. */
  payment: UsagePayment | null
  /** Está entre los clientes nuevos que se siguen los primeros días. */
  onboarding: boolean
  openPendings: number
  openImplementations: number
}

type Sub = Pick<
  PortfolioSubscription,
  "status" | "customerName" | "aliases" | "locationIds" | "locationName"
>

export type CleanupContext = {
  /** `null` = no se pudo leer Stripe. */
  portfolio: Sub[] | null
  /** Las subcuentas con las que trabaja el equipo. */
  internalIds: Set<string>
  now: Date
}

export type Billing = "paid" | "overdue" | "paused" | "canceled" | "none" | "unknown"

export const billingLabel: Record<
  Billing,
  { label: string; tone: "live" | "warn" | "risk" | "idle" }
> = {
  paid: { label: "Activa", tone: "live" },
  overdue: { label: "Pago vencido", tone: "risk" },
  paused: { label: "En pausa", tone: "warn" },
  canceled: { label: "Cancelada", tone: "idle" },
  none: { label: "Sin suscripción", tone: "idle" },
  unknown: { label: "No se pudo leer", tone: "warn" },
}

export type Verdict = {
  bucket: Bucket
  billing: Billing
  reasons: string[]
  /** Lo que conviene saber antes de borrarla. */
  notes: string[]
}

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString("es-MX")} ${n === 1 ? one : many}`

export const lastActivity = (r: CleanupReading | null) =>
  [r?.lastContactAt, r?.lastMessageAt].filter((d): d is string => Boolean(d)).sort().at(-1) ?? null

function billingOf(input: CleanupInput, portfolio: Sub[] | null): Billing {
  if (portfolio === null) return "unknown"
  const named = portfolio.filter((s) => s.locationIds.includes(input.id))
  const live = named.filter((s) => isLive(s.status))
  const states = new Set<Billing>(
    live.map((s) =>
      s.status === "past_due" || s.status === "unpaid"
        ? "overdue"
        : s.status === "paused"
          ? "paused"
          : "paid",
    ),
  )
  const own = input.payment?.state
  if (own === "ok" || own === "ending") states.add("paid")
  if (own === "overdue" || own === "paused") states.add(own)
  // Un vencido pide cobrar aunque otra suscripción esté al corriente.
  if (states.has("overdue")) return "overdue"
  if (states.has("paid")) return "paid"
  if (states.has("paused")) return "paused"
  return named.length > 0 || own === "none" ? "canceled" : "none"
}

/** Suscripciones vivas a nombre de la subcuenta que no la nombran por id. */
function sameName(input: CleanupInput, portfolio: Sub[]) {
  const mine = nameVariants(input.name)
  return portfolio.filter(
    (s) =>
      isLive(s.status) &&
      !s.locationIds.includes(input.id) &&
      [s.customerName, ...s.aliases].some((n) =>
        [...nameVariants(n)].some((v) => [...mine].includes(v)),
      ),
  )
}

export function classifyCleanup(input: CleanupInput, ctx: CleanupContext): Verdict {
  const { reading, client } = input
  const now = ctx.now.getTime()
  const billing = billingOf(input, ctx.portfolio)
  const inactive = reading?.access === "inactive"
  const notes: string[] = []
  const say = (bucket: Bucket, ...reasons: string[]): Verdict => ({
    bucket,
    billing,
    reasons,
    notes,
  })

  if (ctx.internalIds.has(input.id)) return say("keep", "Interna: la usa el equipo")
  if (/snapshot|plantilla/i.test(input.name)) return say("keep", "Plantilla")

  if (inactive) {
    notes.push("Para ver o exportar sus contactos hay que reactivarla")
  }

  const last = lastActivity(reading)
  const quiet = last === null || now - Date.parse(last) > QUIET_DAYS * DAY

  if (billing === "overdue") {
    return inactive
      ? say("review", "Pago vencido y desactivada: la cobranza sigue abierta")
      : say("keep", "Pago vencido: cobrar antes de decidir")
  }
  if (billing === "paid" || billing === "paused") {
    const paid = billing === "paid" ? "Tiene suscripción activa" : "Suscripción en pausa"
    if (inactive) return say("review", `${paid}, pero está desactivada en GHL`)
    if (reading?.access === "ok" && quiet) {
      return say("keep", `${paid}, pero lleva más de ${QUIET_DAYS} días sin actividad`)
    }
    return say("keep", paid)
  }
  if (client && !client.orphaned) {
    return inactive
      ? say("review", "Figura como cliente activo, pero está desactivada y sin suscripción viva")
      : say("keep", "Cliente activo, sin suscripción enlazada")
  }
  if (input.onboarding) return say("keep", "En seguimiento en Clientes nuevos")
  if (input.dateAdded && now - Date.parse(input.dateAdded) < NEW_DAYS * DAY) {
    return say("keep", `Se creó hace menos de ${NEW_DAYS} días`)
  }
  if (!reading) return say("review", "Todavía no se ha podido leer")
  if (reading.access === "ok" && !quiet) {
    return say("keep", client ? "Ya no es cliente, pero tiene actividad" : "Sin cliente enlazado, pero tiene actividad")
  }

  // Nadie la paga ni la usa. Lo que siga dando motivo para dudar, a revisar.
  const doubts: string[] = []
  if (ctx.portfolio === null) doubts.push("No se pudo leer Stripe: falta saber si alguien la paga")
  if (reading.access === "denied" || reading.access === "missing") {
    doubts.push("GoHighLevel no dejó leerla")
  }
  if (!input.readAt || now - Date.parse(input.readAt) > STALE_DAYS * DAY) {
    doubts.push("Su última lectura es vieja: actualiza antes de decidir")
  }
  if (input.openPendings > 0) {
    doubts.push(`Tiene ${plural(input.openPendings, "pendiente abierto", "pendientes abiertos")} en el panel`)
  }
  if (input.openImplementations > 0) doubts.push("Tiene una implementación sin terminar")
  for (const s of ctx.portfolio ? sameName(input, ctx.portfolio) : []) {
    if (s.locationIds.length === 0) {
      doubts.push(`Hay una suscripción viva a nombre de ${s.customerName} que no dice qué subcuenta paga`)
    } else {
      notes.push(
        `${s.customerName} paga otra subcuenta${s.locationName ? `: ${s.locationName}` : ""}.`,
      )
    }
  }
  if (/^(grupo\s+)?lezgo\b/i.test(input.name.trim())) doubts.push("Parece interna, por su nombre")
  if (reading.contacts !== null && reading.contacts > FEW_CONTACTS) {
    doubts.push(`Tiene ${plural(reading.contacts, "contacto", "contactos")}: expórtalos antes de borrarla`)
  }

  const facts = [
    client ? "Ya no es cliente" : "Sin cliente enlazado",
    inactive
      ? "desactivada en GHL"
      : last === null
        ? "sin contactos ni mensajes"
        : `más de ${QUIET_DAYS} días sin actividad`,
  ].join(", ")
  return doubts.length > 0 ? say("review", facts, ...doubts) : say("delete", facts)
}

export type CleanupRow = Verdict & {
  id: string
  name: string
  client: { name: string; slug: string; orphaned: boolean } | null
  contacts: number | null
  inactive: boolean
  lastActivityAt: string | null
  decision: Decision | null
  note: string | null
}

export type CleanupBoard = {
  rows: CleanupRow[]
  readAt: string | null
  /** Lo que impide confiar en la lista completa. */
  warnings: string[]
}

/** Lo decidido a mano que hoy contradice a los datos. */
export const contradicts = (r: Pick<CleanupRow, "decision" | "bucket">) =>
  r.decision === "delete" && r.bucket === "keep"

export const matchesQuery = (r: CleanupRow, query: string) => {
  const q = normalizeName(query)
  return (
    !q ||
    normalizeName(`${r.name} ${r.client?.name ?? ""}`).includes(q) ||
    r.id.toLowerCase().includes(query.trim().toLowerCase())
  )
}
