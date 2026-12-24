import { alertMessage, DEFAULT_OPERATIONS, type Seller } from "@/lib/new-clients/seller"
import {
  buildSteps,
  byUrgency,
  dayNumber,
  isLate,
  stuckAt,
  type Check,
  type StepId,
  type StepRow,
} from "@/lib/new-clients/steps"
import type { NewClient, NewClientsBoard } from "@/lib/new-clients/view"

/** Datos de ejemplo de Clientes nuevos: un caso de cada estado. */

const users = [
  { id: "demo_ventas", name: "Vera Salas", firstName: "Vera" },
  { id: DEFAULT_OPERATIONS[0], name: "Isaías Ríos", firstName: "Isaías" },
]
const vera: Seller = { confirmed: true, ...users[0], source: "crm" }
const unknownSeller: Seller = {
  confirmed: false,
  reason: "La oportunidad está a nombre de Isaías Ríos, de operaciones.",
  hint: users[0],
}

export function demoNewClients(now: Date): NewClientsBoard {
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString()

  const client = (
    id: string,
    name: string,
    age: number,
    seller: Seller,
    done: Partial<Record<StepId, StepRow["source"]>>,
    pending: Partial<Record<StepId, Check>> = {},
    extra: Partial<NewClient> = {},
  ): NewClient => {
    const startedAt = daysAgo(age)
    const steps = buildSteps(
      Object.entries(done).map(([step, source], i) => ({
        step: step as StepId,
        source: source!,
        completedAt: daysAgo(Math.max(0, age - 1 - i)),
        detail: null,
      })),
      pending,
      {},
    )
    const missing = steps[0].state === "pending" && age >= 2
    return {
      locationId: id,
      name,
      locationName: name,
      slug: null,
      status: "active",
      origin: "created",
      startedAt,
      finishedAt: null,
      day: dayNumber(startedAt, now),
      late: isLate(startedAt, now),
      steps,
      stuck: stuckAt(steps),
      seller,
      alert: missing
        ? {
            status: "held",
            sellerName: seller.confirmed ? seller.name : null,
            message: alertMessage(seller, name, startedAt),
            createdAt: daysAgo(age - 2),
            sentAt: null,
            error: null,
            hold: seller.confirmed ? "El envío está apagado." : "Falta confirmar al vendedor.",
          }
        : null,
      unknown: false,
      flagged: missing,
      contacts: [{ id: `ct_${id}`, name: "Contacto de ejemplo", manual: false }],
      loose: [],
      readAt: now.toISOString(),
      ...extra,
    }
  }

  const noMessages: Check = { state: "pending", detail: "Todavía no entra ni sale un mensaje." }
  const fewLeads: Check = { state: "unverified", detail: "Todavía no le llegan leads: no hay con qué comprobarlo." }
  const noCard: Check = { state: "pending", detail: "Su cliente de Stripe no tiene método de pago." }
  const noSessions: Check = { state: "pending", detail: "Ninguna de las 4 sesiones ha pasado en el calendario." }
  const noOnboarding: Check = { state: "pending", detail: "Sin cita en el calendario Onboarding." }

  const { status, finishedAt, stuck } = { status: "finished" as const, finishedAt: daysAgo(3), stuck: null }
  return {
    active: [
      client("demo_atlas", "Atlas Fitness Collective", 10, unknownSeller, { onboarding: "detected", whatsapp: "manual" }, { assignment: fewLeads, payment: noCard, training: noSessions }),
      client("demo_lumen", "Lumen Aesthetics", 3, vera, {}, { onboarding: noOnboarding, whatsapp: noMessages, assignment: fewLeads, payment: noCard, training: noSessions }),
      client("demo_bright", "Brightpath Tutoring", 1, vera, { onboarding: "detected", payment: "detected" }, { whatsapp: noMessages, assignment: fewLeads, training: noSessions }, { origin: "moved" }),
    ].sort(byUrgency),
    finished: [
      client("demo_solstice", "Solstice Home Care", 9, vera, { onboarding: "detected", whatsapp: "detected", assignment: "detected", payment: "detected", training: "manual" }, {}, { status, finishedAt, stuck, late: false }),
    ],
    others: [],
    available: [{ id: "demo_north", name: "Northgate Dental Group" }],
    settings: { required: {}, operations: DEFAULT_OPERATIONS, users },
    scannedAt: now.toISOString(),
    alertsEnabled: false,
    error: null,
  }
}
