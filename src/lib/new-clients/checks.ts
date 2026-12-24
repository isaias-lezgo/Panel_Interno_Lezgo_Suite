import type { GhlCalendarEvent, GhlContact, GhlMessage } from "@/lib/ghl/client"
import { formatInMexico } from "@/lib/time"

import { TRAINING_SESSIONS, type Check } from "./steps"

/**
 * Cada paso, juzgado con datos. Verificado contra la API el 23 de diciembre
 * de 2026. Lo que no se puede afirmar ni negar sale `unverified`, nunca
 * `pending`.
 */

const DAY = 86_400_000
/** Hay quien agenda su onboarding antes de que le abran la cuenta. */
const BOOKED_BEFORE = 30 * DAY

export const NO_CONTACT = "No se sabe qué contacto de Lezgo Suite es. Agrégalo para poder revisarlo."

const dayOf = (at: string) => formatInMexico(at, "es-MX", { day: "numeric", month: "short" })

export type Booking = Pick<
  GhlCalendarEvent,
  "contactId" | "startTime" | "appointmentStatus" | "deleted" | "title"
> & { dateAdded?: string }

const alive = (e: Booking) =>
  !e.deleted && !["cancelled", "invalid"].includes(e.appointmentStatus ?? "")

/** Las citas vigentes que son de esta apertura y no de una relación anterior. */
function current(events: Booking[], startedAt: string) {
  const since = Date.parse(startedAt) - BOOKED_BEFORE
  return events.filter((e) => alive(e) && Date.parse(e.dateAdded ?? e.startTime) >= since)
}

export function checkOnboarding(events: Booking[], contacts: Set<string>, startedAt: string): Check {
  if (contacts.size === 0) return { state: "unverified", detail: NO_CONTACT }
  const [first] = current(events, startedAt)
    .filter((e) => e.contactId && contacts.has(e.contactId))
    .sort((a, b) => Date.parse(a.dateAdded ?? a.startTime) - Date.parse(b.dateAdded ?? b.startTime))
  return first
    ? {
        state: "done",
        at: new Date(first.dateAdded ?? first.startTime).toISOString(),
        detail: `Cita para el ${dayOf(first.startTime)}.`,
      }
    : { state: "pending", detail: "Sin cita en el calendario Onboarding." }
}

/**
 * Citas de onboarding que no son de ningún cliente conocido. El onboarding lo
 * puede agendar otra persona del equipo del cliente: hay que enseñarlas antes
 * de afirmar que nadie agendó.
 */
export function looseBookings(events: Booking[], known: Set<string>, startedAt: string) {
  const seen = new Set<string>()
  return events
    .filter(
      (e) =>
        alive(e) && e.contactId && !known.has(e.contactId) &&
        Date.parse(e.dateAdded ?? e.startTime) >= Date.parse(startedAt),
    )
    .filter((e) => !seen.has(e.contactId!) && seen.add(e.contactId!))
    .map((e) => ({
      contactId: e.contactId!,
      name: (e.title ?? "").replace(/^Onboarding Lezgo Suite\s*-\s*/i, "").trim() || "Sin nombre",
      startTime: new Date(e.startTime).toISOString(),
    }))
}

/**
 * Una sesión solo cuenta si alguien la marcó como asistida. Que haya pasado su
 * hora no prueba que se dio, así que con cuatro pasadas se pide confirmarlo.
 */
export function checkTraining(
  events: Booking[],
  contacts: Set<string>,
  startedAt: string,
  now: Date,
): Check {
  if (contacts.size === 0) return { state: "unverified", detail: NO_CONTACT }
  const past = current(events, startedAt)
    .filter((e) => e.contactId && contacts.has(e.contactId) && e.appointmentStatus !== "noshow")
    .filter((e) => Date.parse(e.startTime) < now.getTime())
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))
  const showed = past.filter((e) => e.appointmentStatus === "showed")
  if (showed.length >= TRAINING_SESSIONS) {
    return {
      state: "done",
      at: new Date(showed[TRAINING_SESSIONS - 1].startTime).toISOString(),
      detail: `${showed.length} sesiones asistidas.`,
    }
  }
  if (past.length >= TRAINING_SESSIONS) {
    return {
      state: "unverified",
      detail: `Ya pasaron ${past.length} sesiones, pero no están marcadas como asistidas. Si se dieron, márcalo a mano.`,
    }
  }
  return {
    state: "pending",
    detail:
      past.length === 0
        ? `Ninguna de las ${TRAINING_SESSIONS} sesiones ha pasado en el calendario.`
        : `${past.length} de ${TRAINING_SESSIONS} sesiones ya pasaron en el calendario: ${past.map((e) => dayOf(e.startTime)).join(", ")}.`,
  }
}

/** API oficial de Meta y el WhatsApp de Message Hub, que entra como proveedor propio. */
const WHATSAPP = ["TYPE_WHATSAPP", "TYPE_CUSTOM_SMS", "TYPE_CUSTOM_PROVIDER_SMS"]

export const provesWhatsApp = (m: GhlMessage) =>
  WHATSAPP.includes(m.messageType ?? "") &&
  (m.direction === "inbound" || m.status === "delivered" || m.status === "read")

export function checkWhatsApp(messages: GhlMessage[]): Check {
  const [first] = messages
    .filter(provesWhatsApp)
    .sort((a, b) => Date.parse(a.dateAdded) - Date.parse(b.dateAdded))
  if (first) {
    return {
      state: "done",
      at: new Date(first.dateAdded).toISOString(),
      detail: first.direction === "inbound" ? "Ya entran mensajes." : "Ya salen mensajes y se entregan.",
    }
  }
  const tried = messages.some((m) => WHATSAPP.includes(m.messageType ?? ""))
  return {
    state: "pending",
    detail: tried
      ? "Hay intentos, pero ningún mensaje se ha entregado."
      : "Todavía no entra ni sale un mensaje. Si ya está conectado, márcalo a mano.",
  }
}

const MIN_LEADS = 3

/** Un lead llegó solo: trae de dónde vino y nadie lo capturó a mano ni lo importó. */
export const arrivedAlone = (c: GhlContact) => {
  const source = c.attributionSource?.sessionSource
  return Boolean(source) && source !== "CRM UI"
}

/** `leads`: los últimos que llegaron solos. `team`: usuarios del cliente, sin el equipo Lezgo. */
export function checkAssignment(leads: GhlContact[], team: Set<string>, now: Date): Check {
  if (team.size === 0) return { state: "pending", detail: "La subcuenta todavía no tiene asesores." }
  if (leads.length < MIN_LEADS) {
    return {
      state: "unverified",
      detail:
        leads.length === 0
          ? "Todavía no le llegan leads: no hay con qué comprobarlo."
          : `Solo le ha llegado ${leads.length === 1 ? "1 lead" : `${leads.length} leads`}: es muy poco para comprobarlo.`,
    }
  }
  const assigned = leads.filter((c) => c.assignedTo && team.has(c.assignedTo)).length
  const detail = `${assigned} de los últimos ${leads.length} leads ${assigned === 1 ? "tiene" : "tienen"} asesor.`
  return assigned * 2 >= leads.length
    ? { state: "done", at: now.toISOString(), detail }
    : { state: "pending", detail }
}

export type PaymentMethod = { at: string; kind: string } | null

/** `undefined`: no hay cliente de Stripe en el cual buscar. */
export function checkPayment(method: PaymentMethod | undefined): Check {
  if (method === undefined) {
    return { state: "unverified", detail: "La subcuenta no tiene un cliente de Stripe ligado." }
  }
  return method
    ? { state: "done", at: method.at, detail: `${method.kind} en Stripe.` }
    : { state: "pending", detail: "Su cliente de Stripe no tiene método de pago." }
}
