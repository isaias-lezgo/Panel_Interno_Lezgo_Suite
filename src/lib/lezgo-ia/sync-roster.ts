import "server-only"

import { eq } from "drizzle-orm"

import { db, schema } from "@/db"
import { ghl, GhlError, type GhlClient, type GhlContact } from "@/lib/ghl/client"
import { LEZGO_IA_LOCATION_ID, lezgoIaClient } from "@/lib/ghl/lezgo-ia"
import { createPacedReader } from "@/lib/ghl/pace"
import { mapLimit } from "@/lib/map-limit"
import { getLezgoIaData } from "@/lib/repository"

import { buildRoster } from "./roster"
import {
  contactChanges,
  duplicateOf,
  findContact,
  hasLeft,
  leaveChanges,
  LEFT_TAG,
  MAX_LEAVES,
  ROLE_FIELD_NAME,
  ROLE_OPTIONS,
  rosterContact,
} from "./roster-contact"

/**
 * Pasa el padrón a la subcuenta Lezgo IA: crea el contacto de quien no lo
 * tiene, corrige el de quien cambió y da de baja el de quien ya no existe en
 * GHL. No borra contactos, no manda mensajes y no da línea: eso se elige en la
 * pestaña Padrón. Repetirla sin cambios no escribe nada en GHL.
 */

export type RosterSyncResult =
  | {
      ok: true
      created: number
      updated: number
      unchanged: number
      /** Dados de baja: ya no existen como usuarios en GHL. */
      left: number
      /** Bajas que no se aplicaron porque eran demasiadas de golpe. */
      held: number
      failed: { name: string; error: string }[]
    }
  | { ok: false; error: string }

type Pace = ReturnType<typeof createPacedReader>

export async function syncRoster(
  options: { subaccountId?: string; userIds?: string[] } = {},
): Promise<RosterSyncResult> {
  if (!db) return { ok: false, error: "Sin base de datos no hay padrón que pasar." }
  const data = await getLezgoIaData()
  if (data.source !== "ghl") return { ok: false, error: "GoHighLevel no devolvió el padrón." }

  // El padrón se arma completo aunque se pida una subcuenta: "Empresa" lleva todas.
  const roster = buildRoster(data.subaccounts).people
  const selected = roster.filter(
    (p) =>
      (!options.subaccountId ||
        p.memberships.some((m) => m.subaccountId === options.subaccountId)) &&
      (!options.userIds || options.userIds.includes(p.id)),
  )

  const client = await lezgoIaClient()
  // Aquí reintentar un 429 también vale para escribir: GHL lo rechaza antes de hacer nada.
  const paced = createPacedReader()
  const [roleFieldId, contacts, links] = await Promise.all([
    ensureRoleField(client, paced),
    readContacts(client, paced),
    db.select().from(schema.lezgoIaPeople),
  ])

  // Quién ya no existe. Al avisar GHL de alguien se le pregunta por esa persona
  // aunque siga en el padrón, que puede venir de la caché; en el repaso, por
  // los enlaces que no salieron en ninguna subcuenta. Con una sola subcuenta no.
  const present = new Set(roster.map((p) => p.id))
  const suspects = options.userIds
    ? options.userIds
    : options.subaccountId
      ? []
      : links.filter((l) => !present.has(l.ghlUserId)).map((l) => l.ghlUserId)
  const gone = new Set<string>()
  await mapLimit(suspects, 4, async (id) => {
    if (await userIsGone(id, paced)) gone.add(id)
  })
  const people = selected.filter((p) => !gone.has(p.id))

  const linkOf = new Map(links.map((l) => [l.ghlUserId, l.contactId]))
  const taken = new Set(linkOf.values())

  // Se empareja antes de escribir, uno por uno: en paralelo, dos personas
  // podrían quedarse con el mismo contacto.
  const plan = people.map((person) => {
    const wanted = rosterContact(person)
    const current = findContact(wanted, linkOf.get(person.id), contacts, taken)
    if (current) taken.add(current.id)
    return { person, wanted, current }
  })

  const result = { ok: true as const, created: 0, updated: 0, unchanged: 0, left: 0, held: 0, failed: [] as { name: string; error: string }[] }

  const leaving = links.filter((l) => gone.has(l.ghlUserId))
  if (leaving.length > MAX_LEAVES) result.held = leaving.length
  else {
    // Antes que las altas: quien vuelve con otro usuario encuentra libre su contacto.
    await mapLimit(leaving, 4, async (link) => {
      const contact = contacts.find((c) => c.id === link.contactId)
      try {
        if (contact) {
          await paced(() => client.addContactTags(contact.id, [LEFT_TAG]))
          await paced(() =>
            client.request(`/contacts/${contact.id}`, {
              method: "PUT",
              body: leaveChanges(roleFieldId),
            }),
          )
        }
        // El enlace al final: si algo falló antes, el siguiente repaso lo reintenta.
        await db!
          .delete(schema.lezgoIaPeople)
          .where(eq(schema.lezgoIaPeople.ghlUserId, link.ghlUserId))
        result.left++
      } catch (error) {
        result.failed.push({
          name: contact?.contactName ?? link.ghlUserId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    })
  }

  await mapLimit(plan, 4, async ({ person, wanted, current }) => {
    try {
      let contactId = current?.id
      if (!current) {
        try {
          const { contact } = await paced(() =>
            client.request<{ contact: GhlContact }>("/contacts/", {
              method: "POST",
              body: {
                locationId: LEZGO_IA_LOCATION_ID,
                firstName: wanted.firstName,
                lastName: wanted.lastName,
                companyName: wanted.companyName,
                ...(wanted.email ? { email: wanted.email } : {}),
                ...(wanted.phone ? { phone: wanted.phone } : {}),
                customFields: [{ id: roleFieldId, field_value: wanted.role }],
                source: "Panel Lezgo IA",
              },
            }),
          )
          contactId = contact.id
          result.created++
        } catch (error) {
          // GHL avisa dos veces de una misma alta: el otro aviso ya lo creó.
          const existing = error instanceof GhlError ? duplicateOf(error.body) : null
          if (!existing) throw error
          contactId = existing
          result.unchanged++
        }
      } else {
        const changes = contactChanges(wanted, current, roleFieldId, data.unread)
        const back = hasLeft(current)
        if (changes) {
          await paced(() =>
            client.request(`/contacts/${current.id}`, { method: "PUT", body: changes }),
          )
        }
        if (back) await paced(() => client.removeContactTags(current.id, [LEFT_TAG]))
        if (changes || back) result.updated++
        else result.unchanged++
      }
      if (contactId && linkOf.get(person.id) !== contactId) {
        // La línea no se toca: es de la persona, aunque su contacto sea otro.
        const updatedAt = new Date().toISOString()
        await db!
          .insert(schema.lezgoIaPeople)
          .values({ ghlUserId: person.id, contactId, updatedAt })
          .onConflictDoUpdate({
            target: schema.lezgoIaPeople.ghlUserId,
            set: { contactId, updatedAt },
          })
      }
    } catch (error) {
      result.failed.push({
        name: person.name,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
  return result
}

/**
 * Solo un 404 dice que ya no existe. Cualquier otro fallo es no saber, y sin
 * saber no se da de baja a nadie.
 */
async function userIsGone(userId: string, paced: Pace) {
  try {
    return (await paced(() => ghl.getUser(userId))).deleted === true
  } catch (error) {
    return error instanceof GhlError && error.status === 404
  }
}

/** El campo del rol, creado la primera vez. */
async function ensureRoleField(client: GhlClient, paced: Pace) {
  const { customFields } = await paced(() => client.listCustomFields())
  const found = customFields.find((f) => f.name === ROLE_FIELD_NAME)
  if (found) return found.id
  const { customField } = await paced(() =>
    client.request<{ customField: { id: string } }>(
      `/locations/${LEZGO_IA_LOCATION_ID}/customFields`,
      {
        method: "POST",
        body: {
          name: ROLE_FIELD_NAME,
          dataType: "SINGLE_OPTIONS",
          model: "contact",
          options: [...ROLE_OPTIONS],
        },
      },
    ),
  )
  return customField.id
}

async function readContacts(client: GhlClient, paced: Pace) {
  const all: GhlContact[] = []
  let searchAfter: unknown[] | undefined
  for (;;) {
    const page = await paced(() => client.searchContacts({ pageLimit: 100, searchAfter }))
    all.push(...page.contacts)
    // El cursor viene en cada contacto; el de la página no siempre llega.
    searchAfter =
      page.searchAfter ?? (page.contacts.at(-1) as { searchAfter?: unknown[] })?.searchAfter
    if (page.contacts.length < 100) return all
    if (!searchAfter) throw new Error("GHL no devolvió cómo seguir leyendo los contactos.")
  }
}
