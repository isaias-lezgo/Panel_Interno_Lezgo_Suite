import type { GhlMessage } from "@/lib/ghl/client"
import { senderOf } from "@/lib/maintenance/messages"
import { isActivity } from "@/lib/maintenance/sample"
import { personByGhlUser } from "@/lib/team/people"
import { mexicoDay } from "@/lib/time"

/** De los mensajes de un día, las pláticas en las que trabajó el equipo. Puro. */

export type Thread = { contactId: string; messages: GhlMessage[] }

/** Solo las pláticas en las que alguien contestó, en un orden que no cambia entre páginas. */
export function workedThreads(messages: GhlMessage[], day: string, skip: (contactId: string) => boolean): Thread[] {
  const threads = new Map<string, GhlMessage[]>()
  for (const m of messages) {
    if (!m.contactId || isActivity(m) || !m.body?.trim()) continue
    if (mexicoDay(m.dateAdded) !== day || skip(m.contactId)) continue
    if (m.direction === "outbound" && senderOf(m) === "automatic") continue
    threads.set(m.contactId, [...(threads.get(m.contactId) ?? []), m])
  }
  return [...threads]
    .filter(([, list]) => list.some((m) => m.direction === "outbound"))
    .map(([contactId, list]) => ({
      contactId,
      messages: list.sort((a, b) => a.dateAdded.localeCompare(b.dateAdded)),
    }))
    .sort((a, b) => a.contactId.localeCompare(b.contactId))
}

/** `null` si es del equipo pero GHL no dice de quién: salió de un celular. */
export function author(m: GhlMessage) {
  if (m.direction === "inbound") return "cliente"
  if (!m.userId) return "equipo, sin saber quién"
  return personByGhlUser(m.userId) ?? "otra persona de Lezgo"
}
