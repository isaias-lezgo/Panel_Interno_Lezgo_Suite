import type { GhlContact } from "@/lib/ghl/client"

import type { RosterPerson } from "./roster"

/**
 * Cómo se ve una persona del padrón como contacto de la subcuenta Lezgo IA:
 * en "Empresa" van sus subcuentas y en el campo "Rol Lezgo IA", su papel. El
 * panel manda: lo que se cambie a mano en esos datos del contacto se pisa en
 * la siguiente sincronización.
 */

export const ROLE_FIELD_NAME = "Rol Lezgo IA"
/** El rol es por subcuenta: quien es gerente en una y asesor en otra lleva los dos. */
export const ROLE_OPTIONS = ["Gerente", "Asesor", "Gerente y asesor"] as const

export type RosterContact = {
  firstName: string
  lastName: string
  email: string | null
  /** `null` = no hay, no se entiende o es de dos usuarios. */
  phone: string | null
  companyName: string
  role: (typeof ROLE_OPTIONS)[number]
}

export function rosterContact(person: RosterPerson): RosterContact {
  const [firstName, ...rest] = person.name.trim().split(/\s+/)
  const roles = new Set(person.memberships.map((m) => m.role))
  return {
    firstName,
    lastName: rest.join(" "),
    email: person.email?.trim().toLowerCase() || null,
    // GHL no admite dos contactos con el mismo teléfono: el repetido entra sin él.
    phone: person.issues.length === 0 ? person.phone : null,
    companyName: person.memberships.map((m) => m.subaccountName.trim()).join(", "),
    role: roles.size > 1 ? "Gerente y asesor" : roles.has("manager") ? "Gerente" : "Asesor",
  }
}

/**
 * Lo que hay que mandarle a GHL para dejar el contacto al día; `null` si ya
 * lo está. `unread` son las subcuentas que esta vez no se pudieron leer: a
 * quien está en una de ellas no se le toca Empresa ni rol, porque el padrón
 * lo trae incompleto.
 */
export function contactChanges(
  wanted: RosterContact,
  current: GhlContact,
  roleFieldId: string,
  unread: string[] = [],
) {
  const incomplete = unread.some((name) => (current.companyName ?? "").includes(name))
  const changes: Record<string, unknown> = {}
  if (wanted.firstName !== (current.firstName ?? "")) changes.firstName = wanted.firstName
  if (wanted.lastName !== (current.lastName ?? "")) changes.lastName = wanted.lastName
  if (!incomplete && wanted.companyName !== (current.companyName ?? "")) {
    changes.companyName = wanted.companyName
  }
  if (wanted.email && wanted.email !== current.email?.toLowerCase()) changes.email = wanted.email
  // Sin teléfono en el padrón no se borra el que tenga el contacto.
  if (wanted.phone && wanted.phone !== current.phone) changes.phone = wanted.phone
  const role = [current.customFields?.find((f) => f.id === roleFieldId)?.value].flat()[0]
  if (!incomplete && role !== wanted.role) {
    changes.customFields = [{ id: roleFieldId, field_value: wanted.role }]
  }
  return Object.keys(changes).length > 0 ? changes : null
}

/**
 * El contacto que ya es de esta persona: el que se guardó al crearlo o, si
 * no, uno sin dueño con su mismo correo o teléfono.
 */
export function findContact(
  wanted: RosterContact,
  linkedId: string | undefined,
  contacts: GhlContact[],
  taken: Set<string>,
) {
  const linked = linkedId && contacts.find((c) => c.id === linkedId)
  if (linked) return linked
  const free = contacts.filter((c) => !taken.has(c.id))
  return (
    free.find((c) => wanted.email && c.email?.toLowerCase() === wanted.email) ??
    free.find((c) => wanted.phone && c.phone === wanted.phone) ??
    null
  )
}

/** La etiqueta del contacto de quien ya no existe como usuario en GHL. */
export const LEFT_TAG = "baja"
/** Más bajas que estas en un repaso se toman por una falla de GHL, no por bajas. */
export const MAX_LEAVES = 10

/**
 * Lo que hay que mandarle a GHL para dejar un contacto como baja. Conserva
 * nombre, correo, teléfono y conversación: si la persona vuelve con el mismo
 * correo, es el mismo contacto.
 */
export function leaveChanges(roleFieldId: string) {
  // Con "" GHL responde bien y deja la Empresa como estaba; con null la vacía.
  return { companyName: null, customFields: [{ id: roleFieldId, field_value: "" }] }
}

export const hasLeft = (contact: GhlContact) =>
  (contact.tags ?? []).some((tag) => tag.toLowerCase() === LEFT_TAG)

/**
 * El contacto que GHL dice que ya existía al rechazar uno por duplicado. Solo
 * si coincide el correo: el teléfono puede ser el de otra persona.
 */
export function duplicateOf(body: unknown): string | null {
  const meta = (body as { meta?: { contactId?: unknown; matchingField?: unknown } } | null)?.meta
  return meta?.matchingField === "email" && typeof meta.contactId === "string"
    ? meta.contactId
    : null
}
