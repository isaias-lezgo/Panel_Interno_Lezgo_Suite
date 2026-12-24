import "server-only"

import type { GhlMessage } from "@/lib/ghl/client"
import { lezgoSuite, lezgoSuiteEnabled, LEZGO_SUITE_LOCATION_ID } from "@/lib/ghl/lezgo-suite"
import { ghlContactUrl } from "@/lib/ghl/urls"
import { redactContact } from "@/lib/maintenance/sample"
import { readContactsById } from "@/lib/maintenance/sync"
import { createLimiter } from "@/lib/map-limit"
import { contactDisplayName } from "@/lib/repository"
import { clientIndex } from "@/lib/team/clients"
import { author, workedThreads } from "@/lib/team/conversations-map"
import { addDays } from "@/lib/team/week"
import { formatInMexico } from "@/lib/time"

/**
 * Las conversaciones de un día en Lezgo Suite, listas para que Claude resuma qué
 * se trabajó. No se guardan: van de GHL a Claude sin teléfonos, correos, enlaces
 * ni claves.
 */

const PAGE = 12
const TEXT_MAX = 400
const THREAD_MAX = 60
/** Cada página de GHL trae 500; un día normal son 200. */
const PAGES_MAX = 8

export async function dayConversations(day: string, offset: number) {
  if (!lezgoSuiteEnabled()) return { ok: false as const, error: "Falta GHL_LEZGO_SUITE_TOKEN." }
  const messages: GhlMessage[] = []
  let cursor: string | undefined
  let pages = 0
  do {
    const r = await lezgoSuite.exportMessages({
      // Medianoche en GMT-6 son las 06:00 UTC.
      startDate: `${day}T06:00:00.000Z`,
      endDate: `${addDays(day, 1)}T05:59:59.999Z`,
      limit: 500,
      cursor,
    })
    messages.push(...r.messages)
    cursor = r.nextCursor
    pages++
  } while (cursor && pages < PAGES_MAX)

  const test = process.env.LEZGO_IA_TEST_CONTACT_ID
  const threads = workedThreads(messages, day, (id) => id === test)
  const page = threads.slice(offset, offset + PAGE)
  const [index, contacts] = await Promise.all([
    clientIndex(),
    readContactsById(lezgoSuite, createLimiter(5), page.map((t) => t.contactId)),
  ])
  return {
    day,
    total: threads.length,
    nextOffset: offset + PAGE < threads.length ? offset + PAGE : null,
    /** El día tuvo más mensajes de los que se leyeron. */
    partial: Boolean(cursor),
    conversations: page.map((t) => {
      const known = index.byContact(t.contactId)
      const contact = contacts.get(t.contactId)
      return {
        contactId: t.contactId,
        contact: contact ? redactContact(contactDisplayName(contact)) : null,
        client: known?.clientName ?? null,
        clientId: known?.clientId ?? null,
        subaccountId: known?.ghlLocationId ?? null,
        url: ghlContactUrl(LEZGO_SUITE_LOCATION_ID, t.contactId),
        omitted: Math.max(0, t.messages.length - THREAD_MAX),
        messages: t.messages.slice(-THREAD_MAX).map((m) => ({
          ref: `msg:${m.id}`,
          at: formatInMexico(m.dateAdded, "es-MX", { hour: "2-digit", minute: "2-digit", hour12: false }),
          from: author(m),
          text: redactContact(m.body!.replace(/^\{WA#\d+\}\s*/, "")).slice(0, TEXT_MAX),
        })),
      }
    }),
  }
}
