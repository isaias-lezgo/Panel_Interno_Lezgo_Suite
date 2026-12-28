import { PENDING_OWNERS, type PendingOwner } from "@/lib/pendings/owners"

/**
 * Quién es quién en cada fuente: con qué usuario de GoHighLevel y con qué correo
 * aparece cada persona de Pendientes. Equipo no las sigue a todas (`LEFT_OUT`).
 */
export type TeamPerson = PendingOwner

const IDENTITY: Record<TeamPerson, { short: string; ghlUserId: string; email: string }> = {
  "juan-carlos": { short: "JC", ghlUserId: "rSab1jOnUBnTA6iyfIiM", email: "soporte@lezgosuite.com" },
  isaias: { short: "Isaías", ghlUserId: "kzHFmolI07wJYXPPTBNj", email: "irios@lezgosuite.com" },
  ivan: { short: "Iván", ghlUserId: "g4lTMmyu0FJpAqbnN4K3", email: "isalazar@atmmexico.mx" },
}

const EVERYONE = PENDING_OWNERS.map((o) => ({ ...o, ...IDENTITY[o.id] }))

/**
 * A quién no se le lleva registro, por decisión de Isaías (28 de diciembre de
 * 2026). Sigue en Pendientes; en Equipo no se guarda nada suyo y lo que ya
 * estaba se esconde sin borrarse. Se le reconoce para no dejar su trabajo como
 * "Por confirmar".
 */
const LEFT_OUT: readonly TeamPerson[] = ["ivan"]

export const isLeftOut = (person: TeamPerson | null | undefined) =>
  person != null && LEFT_OUT.includes(person)

export const TEAM = EVERYONE.filter((p) => !isLeftOut(p.id))

export const TEAM_IDS = TEAM.map((p) => p.id) as [TeamPerson, ...TeamPerson[]]

/** La última persona elegida en la captura. La lee el servidor. */
export const PERSON_COOKIE = "equipo_persona"

export const isTeamPerson = (value: unknown): value is TeamPerson =>
  TEAM.some((p) => p.id === value)

export const personByGhlUser = (userId: string | null | undefined): TeamPerson | null =>
  TEAM.find((p) => p.ghlUserId === userId)?.id ?? null

export const isLeftOutGhlUser = (userId: string | null | undefined) =>
  isLeftOut(EVERYONE.find((p) => p.ghlUserId === userId)?.id)

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim()

/**
 * Un contacto que es del equipo. Solo con nombre y apellido, que un cliente
 * también puede llamarse igual de pila: por eso Juan Carlos no se reconoce así.
 */
export function personByContact(name: string | null | undefined): TeamPerson | null {
  const known = `${plain(name ?? "")} `
  return (
    EVERYONE.find((p) => p.id !== "juan-carlos" && known.startsWith(`${plain(p.name)} `))?.id ?? null
  )
}

/**
 * El responsable de una implementación es texto libre: solo cuenta si nombra a
 * una persona. Reconoce también a quien Equipo no sigue: ver `isLeftOut`.
 */
export function personByName(name: string | null | undefined): TeamPerson | null {
  const wanted = plain(name ?? "")
  if (!wanted) return null
  const hits = EVERYONE.filter((p) =>
    [p.name, p.short, p.name.split(" ")[0]].some((n) => {
      const known = plain(n)
      return wanted === known || wanted.startsWith(`${known} `)
    }),
  )
  return hits.length === 1 ? hits[0].id : null
}
