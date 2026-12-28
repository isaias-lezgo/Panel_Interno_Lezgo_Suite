import "server-only"

import { normalizeName, phoneKey } from "@/lib/clients/match"
import { matchLocation } from "@/lib/pendings/board"
import { namedLocations } from "@/lib/pendings/board-sync"
import { listClients, listImplementations, listLocationLinks } from "@/lib/repository"
import type { ActivityFields } from "@/lib/team/activities"

export type ActivityClient = Pick<
  ActivityFields,
  "clientId" | "ghlLocationId" | "clientName" | "internal"
>

export const NO_CLIENT: ActivityClient = {
  clientId: null,
  ghlLocationId: null,
  clientName: null,
  internal: false,
}
export const INTERNAL: ActivityClient = { ...NO_CLIENT, internal: true }

/**
 * De qué cliente es algo, según lo que traiga cada fuente: una subcuenta, un
 * contacto de Lezgo Suite o un nombre suelto. Lo que no apunta a uno solo se
 * queda con el nombre escrito, sin enlazar: mal enlazado es peor.
 */
export async function clientIndex() {
  const [clients, links, { locations }, implementations] = await Promise.all([
    listClients(),
    listLocationLinks(),
    namedLocations(),
    listImplementations(),
  ])
  const clientById = new Map(clients.map((c) => [c.id, c]))
  const locationById = new Map(locations.map((l) => [l.id, l]))
  const ownerOf = new Map(links.map((l) => [l.ghlLocationId, l.clientId]))
  const locationsOf = new Map<string, string[]>()
  for (const l of links) {
    locationsOf.set(l.clientId, [...(locationsOf.get(l.clientId) ?? []), l.ghlLocationId])
  }
  const clientByContact = new Map(clients.map((c) => [c.ghlContactId, c.id]))
  const locationByContact = new Map<string, Set<string>>()
  for (const i of implementations) {
    if (!i.ghlLocationId) continue
    for (const c of i.contacts) {
      locationByContact.set(c.id, (locationByContact.get(c.id) ?? new Set()).add(i.ghlLocationId))
    }
  }

  const byLocation = (id: string): ActivityClient | null => {
    const clientId = ownerOf.get(id) ?? null
    const name = locationById.get(id)?.name ?? (clientId && clientById.get(clientId)?.name)
    return name ? { ...NO_CLIENT, clientId, ghlLocationId: id, clientName: name } : null
  }
  /** Con una sola subcuenta también es de ella; con varias, solo del cliente. */
  const byClient = (id: string): ActivityClient | null => {
    const client = clientById.get(id)
    if (!client) return null
    const own = locationsOf.get(id) ?? []
    return own.length === 1
      ? (byLocation(own[0]) ?? null)
      : { ...NO_CLIENT, clientId: id, clientName: client.name }
  }
  const byContact = (id: string): ActivityClient | null => {
    const client = clientByContact.get(id)
    if (client) return byClient(client)
    const found = [...(locationByContact.get(id) ?? [])]
    return found.length === 1 ? byLocation(found[0]) : null
  }
  /** Los contactos de Operaciones no son los de Lezgo Suite: coincide el teléfono. */
  const byPhone = (phone: string | null | undefined): ActivityClient | null => {
    const wanted = phoneKey(phone)
    const hits = wanted ? clients.filter((c) => phoneKey(c.phone) === wanted) : []
    return hits.length === 1 ? byClient(hits[0].id) : null
  }
  const byName = (name: string): ActivityClient => {
    const clean = name.trim().replace(/\s+/g, " ").slice(0, 120)
    if (!clean) return NO_CLIENT
    const location = matchLocation(clean, locations)
    if (location) return byLocation(location.id)!
    const wanted = normalizeName(clean)
    const hits = clients.filter((c) => [c.name, c.contactName].some((n) => normalizeName(n) === wanted))
    return (hits.length === 1 && byClient(hits[0].id)) || { ...NO_CLIENT, clientName: clean }
  }
  return { byLocation, byClient, byContact, byPhone, byName }
}

export type ClientIndex = Awaited<ReturnType<typeof clientIndex>>
