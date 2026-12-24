import type { GhlCalendarEvent } from "@/lib/ghl/client"
import { ghlContactUrl } from "@/lib/ghl/urls"
import { clip, type ActivityFields, type ActivityKind, type Incoming } from "@/lib/team/activities"
import { personByGhlUser } from "@/lib/team/people"
import { mexicoDay } from "@/lib/time"

/** Una cita de Lezgo Suite como actividad. Puro; la lectura está en `appointments.ts`. */

const LEZGO_SUITE = process.env.GHL_LEZGO_SUITE_LOCATION_ID ?? "uRFrk77agXq9is0a0gkp"

export const citaRef = (id: string) => `cita:${id}`
/** `cancelled` y `noshow` son sesiones que no hubo. */
const DEAD = new Set(["cancelled", "noshow", "invalid"])

export function kindOfCalendar(name: string): ActivityKind {
  if (/onboarding|capacita/i.test(name)) return "capacitacion"
  if (/soporte/i.test(name)) return "soporte"
  if (/seguimiento|customer success/i.test(name)) return "seguimiento"
  return "junta"
}

export function fromEvent(
  event: GhlCalendarEvent,
  calendar: string,
  client: Pick<ActivityFields, "clientId" | "ghlLocationId" | "clientName" | "internal">,
  now: number,
): Incoming | null {
  const person = personByGhlUser(event.assignedUserId)
  if (!person || event.deleted || DEAD.has(event.appointmentStatus ?? "")) return null
  const past = Date.parse(event.endTime ?? event.startTime) <= now
  const title = event.title?.trim()
  return {
    ...client,
    day: mexicoDay(event.startTime),
    person,
    // Casi todos los títulos ya repiten el nombre del calendario.
    body: clip(
      !title
        ? calendar
        : title.toLowerCase().includes(calendar.toLowerCase())
          ? title
          : `${calendar}: ${title}`,
    ),
    kind: kindOfCalendar(calendar),
    status: past ? "hecho" : "pendiente",
    topic: null,
    unverified: past && event.appointmentStatus !== "showed",
    startsAt: new Date(event.startTime).toISOString(),
    sources: [
      {
        ref: citaRef(event.id),
        source: "cita",
        url: event.contactId ? ghlContactUrl(LEZGO_SUITE, event.contactId) : null,
        title: calendar,
      },
    ],
  }
}
