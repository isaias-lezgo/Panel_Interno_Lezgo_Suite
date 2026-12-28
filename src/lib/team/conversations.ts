import "server-only"

import { phoneKey } from "@/lib/clients/match"
import { GhlClient, isTransientGhlError, type GhlContact } from "@/lib/ghl/client"
import {
  lezgoSuite,
  lezgoSuiteEnabled,
  LEZGO_SUITE_LOCATION_ID,
  OPERACIONES_LOCATION_ID,
} from "@/lib/ghl/lezgo-suite"
import { locationToken } from "@/lib/ghl/oauth"
import { ghlContactUrl } from "@/lib/ghl/urls"
import { redactContact } from "@/lib/maintenance/sample"
import { readContactsById } from "@/lib/maintenance/sync"
import { contactDisplayName } from "@/lib/repository"
import { clientIndex, type ActivityClient } from "@/lib/team/clients"
import {
  groupName,
  isGroupName,
  workedThreads,
  type Contact,
  type TeamMessage,
} from "@/lib/team/conversations-map"
import { addDays } from "@/lib/team/week"
import { formatInMexico } from "@/lib/time"

/**
 * Las conversaciones de un día en Lezgo Suite y en Lezgo Suite Operaciones, listas
 * para que Claude resuma qué se trabajó. No se guardan en ningún lado: van de GHL a Claude sin
 * teléfonos, correos, enlaces ni claves.
 */

const PAGE = 12
/** Una respuesta más larga no le cabe a Claude de una vez. */
const PAGE_CHARS = 45_000
const TEXT_MAX = 400
const THREAD_MAX = 100
/** Cada página de GHL trae 500; entre las dos, un día cargado son 900. */
const PAGES_MAX = 8

/** GHL a veces deja una lectura sin contestar y colgaba la consulta entera. */
const READ_MS = 15_000
/** Lo que tarda Claude en pedir todas las páginas de un día. */
const KEEP_MS = 5 * 60_000

const inTime = <T,>(run: () => Promise<T>) => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    run(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError()), READ_MS)
    }),
  ]).finally(() => clearTimeout(timer))
}
class TimeoutError extends Error {}

/** Una lectura con tiempo límite y un segundo intento. Solo para lecturas. */
async function read<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await inTime(run)
  } catch (error) {
    if (!(error instanceof TimeoutError) && !isTransientGhlError(error)) throw error
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    return inTime(run)
  }
}

type DayRead = Awaited<ReturnType<typeof readBoth>>
/** Solo en memoria y por unos minutos, para no releer el día en cada página. */
const recent = new Map<string, { at: number; days: Promise<DayRead> }>()

function readOnce(day: string) {
  const now = Date.now()
  for (const [key, r] of recent) if (now - r.at > KEEP_MS) recent.delete(key)
  const known = recent.get(day)
  if (known) return known.days
  const days = readBoth(day)
  recent.set(day, { at: now, days })
  days.catch(() => recent.delete(day))
  return days
}

const readBoth = (day: string) =>
  Promise.all([
    readDay(lezgoSuite, LEZGO_SUITE_LOCATION_ID, day),
    locationToken(OPERACIONES_LOCATION_ID).then((token) =>
      readDay(new GhlClient(token, OPERACIONES_LOCATION_ID), OPERACIONES_LOCATION_ID, day),
    ),
  ])

async function readDay(client: GhlClient, locationId: string, day: string) {
  const messages: TeamMessage[] = []
  let cursor: string | undefined
  let pages = 0
  do {
    const from = cursor
    const r = await read(() =>
      client.exportMessages({
        // Medianoche en GMT-6 son las 06:00 UTC.
        startDate: `${day}T06:00:00.000Z`,
        endDate: `${addDays(day, 1)}T05:59:59.999Z`,
        limit: 500,
        cursor: from,
      }),
    )
    messages.push(...r.messages.map((m) => ({ ...m, locationId })))
    cursor = r.nextCursor
    pages++
  } while (cursor && pages < PAGES_MAX)
  const ids = [...new Set(messages.flatMap((m) => m.contactId ?? []))]
  const contacts = await readContactsById(client, read, ids)
  return { messages, contacts, partial: Boolean(cursor) }
}

/** El mismo grupo se reconoce por su nombre y la misma persona por su teléfono. */
function identify(contact: GhlContact | undefined, fallback: string): Contact {
  if (!contact) return { key: fallback, name: null }
  const name = contactDisplayName(contact)
  if (isGroupName(name)) return { key: `grupo:${groupName(name).toLowerCase()}`, name: groupName(name) }
  const phone = phoneKey(contact.phone)
  return { key: phone ? `tel:${phone}` : fallback, name }
}

export async function dayConversations(day: string, offset: number) {
  if (!lezgoSuiteEnabled()) return { ok: false as const, error: "Falta GHL_LEZGO_SUITE_TOKEN." }
  // Si una de las dos falla se lanza: media lectura se tomaría por el día completo.
  const [[suite, operaciones], index] = await Promise.all([readOnce(day), clientIndex()])
  const contactIn = (locationId: string, id: string) =>
    (locationId === LEZGO_SUITE_LOCATION_ID ? suite : operaciones).contacts.get(id)

  const test = process.env.LEZGO_IA_TEST_CONTACT_ID
  const threads = workedThreads(
    [...suite.messages, ...operaciones.messages],
    day,
    (m) => identify(contactIn(m.locationId, m.contactId!), `${m.locationId}:${m.contactId}`),
    (id) => id === test,
  )
  const clientOf = (contacts: { locationId: string; contactId: string }[]): ActivityClient | null => {
    for (const c of contacts) {
      const known = c.locationId === LEZGO_SUITE_LOCATION_ID && index.byContact(c.contactId)
      if (known) return known
    }
    for (const c of contacts) {
      const known = index.byPhone(contactIn(c.locationId, c.contactId)?.phone)
      if (known) return known
    }
    return null
  }

  const page: object[] = []
  let size = 0
  for (const t of threads.slice(offset, offset + PAGE)) {
    const known = clientOf(t.contacts)
    const main = t.contacts.find((c) => c.locationId === OPERACIONES_LOCATION_ID) ?? t.contacts[0]
    const conversation = {
      contactId: main.contactId,
      contact: t.name && redactContact(t.name),
      group: t.key.startsWith("grupo:"),
      client: known?.clientName ?? null,
      clientId: known?.clientId ?? null,
      subaccountId: known?.ghlLocationId ?? null,
      url: ghlContactUrl(main.locationId, main.contactId),
      omitted: Math.max(0, t.messages.length - THREAD_MAX),
      messages: t.messages.slice(-THREAD_MAX).map((m) => ({
        ref: `msg:${m.id}`,
        at: formatInMexico(m.dateAdded, "es-MX", { hour: "2-digit", minute: "2-digit", hour12: false }),
        from: m.from,
        text: m.text.slice(0, TEXT_MAX),
      })),
    }
    size += JSON.stringify(conversation).length
    if (page.length > 0 && size > PAGE_CHARS) break
    page.push(conversation)
  }
  const next = offset + page.length
  return {
    day,
    total: threads.length,
    nextOffset: next < threads.length && page.length > 0 ? next : null,
    /** El día tuvo más mensajes de los que se leyeron. */
    partial: suite.partial || operaciones.partial,
    conversations: page,
  }
}
