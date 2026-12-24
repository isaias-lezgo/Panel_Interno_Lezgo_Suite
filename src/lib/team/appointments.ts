import "server-only"

import { isMissingTable } from "@/lib/clients/usage-sync"
import { db } from "@/db"
import { lezgoSuite, lezgoSuiteEnabled } from "@/lib/ghl/lezgo-suite"
import { createLimiter } from "@/lib/map-limit"
import { readContactsById } from "@/lib/maintenance/sync"
import { contactDisplayName } from "@/lib/repository"
import type { Incoming } from "@/lib/team/activities"
import { citaRef, fromEvent } from "@/lib/team/appointments-map"
import { clientIndex, NO_CLIENT, type ActivityClient } from "@/lib/team/clients"
import { personByGhlUser } from "@/lib/team/people"
import { addDays } from "@/lib/team/week"
import { dropEvidence, NO_TABLE, saveIncoming } from "@/lib/team/write"
import { mexicoDay } from "@/lib/time"

/**
 * Las citas de la subcuenta Lezgo Suite como actividades. Solo lee de GHL.
 * Entran las que tienen a alguien del equipo asignado: las de ventas no.
 */

const BACK = 35
const AHEAD = 31
const DAY = 86_400_000

export async function syncAppointments(now = Date.now()) {
  if (!db) return { ok: false as const, error: "Sin base de datos." }
  if (!lezgoSuiteEnabled()) return { ok: false as const, error: "Falta GHL_LEZGO_SUITE_TOKEN." }
  try {
    const limit = createLimiter(5)
    const { calendars } = await lezgoSuite.listCalendars()
    const startTime = Date.parse(`${addDays(mexicoDay(now), -BACK)}T06:00:00Z`)
    const read = await Promise.all(
      calendars.map((c) =>
        limit(() =>
          lezgoSuite.listCalendarEvents({ calendarId: c.id, startTime, endTime: now + AHEAD * DAY }),
        ).then(({ events }) => events.map((event) => ({ event, calendar: c.name.trim() }))),
      ),
    )
    const all = read.flat().filter(({ event }) => personByGhlUser(event.assignedUserId))
    const ids = [...new Set(all.flatMap(({ event }) => event.contactId ?? []))]
    const [index, contacts] = await Promise.all([
      clientIndex(),
      readContactsById(lezgoSuite, limit, ids),
    ])
    const clientOf = (id: string | undefined): ActivityClient => {
      if (!id) return NO_CLIENT
      const known = index.byContact(id)
      const contact = contacts.get(id)
      return known ?? (contact ? { ...NO_CLIENT, clientName: contactDisplayName(contact) } : NO_CLIENT)
    }
    const incoming: Incoming[] = []
    const gone: string[] = []
    for (const { event, calendar } of all) {
      const activity = fromEvent(event, calendar, clientOf(event.contactId), now)
      if (activity) incoming.push(activity)
      else gone.push(citaRef(event.id))
    }
    await dropEvidence(gone)
    const saved = await saveIncoming(incoming)
    return {
      ok: true as const,
      read: all.length,
      created: saved.filter((s) => s.result === "created").length,
    }
  } catch (error) {
    console.error("Falló la lectura de citas del equipo", error)
    return {
      ok: false as const,
      error: isMissingTable(error)
        ? NO_TABLE
        : "GoHighLevel no entregó las citas. Inténtalo de nuevo.",
    }
  }
}
