import { PENDING_OWNERS, type PendingOwner } from "@/lib/pendings/owners"

/**
 * Quién es quién en cada fuente. El equipo es el mismo de Pendientes; aquí se
 * agrega con qué usuario de GoHighLevel y con qué correo aparece cada quien.
 */
export type TeamPerson = PendingOwner

const IDENTITY: Record<TeamPerson, { short: string; ghlUserId: string; email: string }> = {
  "juan-carlos": { short: "JC", ghlUserId: "rSab1jOnUBnTA6iyfIiM", email: "soporte@lezgosuite.com" },
  isaias: { short: "Isaías", ghlUserId: "kzHFmolI07wJYXPPTBNj", email: "irios@lezgosuite.com" },
  ivan: { short: "Iván", ghlUserId: "g4lTMmyu0FJpAqbnN4K3", email: "isalazar@atmmexico.mx" },
}

export const TEAM = PENDING_OWNERS.map((o) => ({ ...o, ...IDENTITY[o.id] }))

export const TEAM_IDS = TEAM.map((p) => p.id) as [TeamPerson, ...TeamPerson[]]

/** La última persona elegida en la captura. La lee el servidor. */
export const PERSON_COOKIE = "equipo_persona"

export const isTeamPerson = (value: unknown): value is TeamPerson =>
  TEAM.some((p) => p.id === value)

export const personByGhlUser = (userId: string | null | undefined): TeamPerson | null =>
  TEAM.find((p) => p.ghlUserId === userId)?.id ?? null

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim()

/** El responsable de una implementación es texto libre: solo cuenta si nombra a una persona. */
export function personByName(name: string | null | undefined): TeamPerson | null {
  const wanted = plain(name ?? "")
  if (!wanted) return null
  const hits = TEAM.filter((p) =>
    [p.name, p.short, p.name.split(" ")[0]].some((n) => {
      const known = plain(n)
      return wanted === known || wanted.startsWith(`${known} `)
    }),
  )
  return hits.length === 1 ? hits[0].id : null
}
