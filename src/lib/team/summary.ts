import {
  clientKey,
  similarity,
  type ActivityKind,
  type TeamActivity,
} from "@/lib/team/activities"

/** Lo que se deduce de las actividades: sesiones del mes, clientes y repeticiones. */

/** Una sesión: tiene hora de inicio, o alguien la anotó como junta o capacitación. */
export const isSession = (a: TeamActivity) =>
  Boolean(a.startsAt) || a.kind === "junta" || a.kind === "capacitacion"

export type SessionCount = { total: number; upcoming: number; unverified: number; items: TeamActivity[] }

/** Solo clientes de verdad: ni lo interno, ni prospectos que no están en el panel. */
export function sessionsByClient(activities: TeamActivity[], month: string, today: string) {
  const out = new Map<string, SessionCount>()
  for (const a of activities) {
    if (a.discardedAt || !a.day.startsWith(month) || !isSession(a)) continue
    if (a.internal || !(a.clientId || a.ghlLocationId)) continue
    // Un compromiso sin fecha cumplida no es una sesión; una cita por venir sí.
    if (a.status !== "hecho" && !(a.startsAt && a.day >= today)) continue
    const key = clientKey(a)!
    const s = out.get(key) ?? { total: 0, upcoming: 0, unverified: 0, items: [] }
    s.total++
    if (a.status === "pendiente") s.upcoming++
    if (a.unverified) s.unverified++
    s.items.push(a)
    out.set(key, s)
  }
  return out
}

export type ClientGroup = { key: string; name: string; activities: TeamActivity[] }

/** De la que más trabajo pidió a la que menos; lo que no tiene cliente, al final. */
export function groupByClient(activities: TeamActivity[]): ClientGroup[] {
  const groups = new Map<string, ClientGroup>()
  for (const a of activities) {
    const key = clientKey(a) ?? "?"
    const g = groups.get(key) ?? { key, name: clientLabel(a), activities: [] }
    g.activities.push(a)
    groups.set(key, g)
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.key === "?") - Number(b.key === "?") ||
      b.activities.length - a.activities.length ||
      a.name.localeCompare(b.name, "es"),
  )
}

export const clientLabel = (a: Pick<TeamActivity, "internal" | "clientName" | "clientId" | "ghlLocationId">) =>
  a.internal
    ? "Interno (Lezgo)"
    : (a.clientName ?? (a.clientId || a.ghlLocationId ? "Cliente sin nombre" : "Cliente por confirmar"))

export function countByKind(activities: TeamActivity[]) {
  const counts = new Map<ActivityKind, number>()
  for (const a of activities) counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1)
  return [...counts].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count)
}

export type Repeated = { label: string; clients: number; activities: TeamActivity[] }

const topicKey = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

const REPEATED = 3
const ALIKE = 0.4

/**
 * Trabajo que se repite tres veces o más: por tema y, lo que no lo tiene, por
 * parecido del texto. Las sesiones no cuentan: una junta no se automatiza, y
 * "Sesión de seguimiento" saldría siempre primero.
 */
export function repeatedWork(activities: TeamActivity[]): Repeated[] {
  const done = activities.filter((a) => a.status !== "pendiente" && !isSession(a))
  const byTopic = new Map<string, Repeated>()
  const loose: Repeated[] = []
  for (const a of done) {
    const key = a.topic && topicKey(a.topic)
    if (key) {
      const g = byTopic.get(key) ?? { label: a.topic!, clients: 0, activities: [] }
      g.activities.push(a)
      byTopic.set(key, g)
      continue
    }
    const near = loose.find((g) => similarity(g.activities[0].body, a.body) >= ALIKE)
    if (near) near.activities.push(a)
    else loose.push({ label: a.body, clients: 0, activities: [a] })
  }
  return [...byTopic.values(), ...loose]
    .filter((g) => g.activities.length >= REPEATED)
    .map((g) => ({
      ...g,
      clients: new Set(g.activities.map(clientKey).filter((k) => k && k !== "interno")).size,
    }))
    .sort((a, b) => b.activities.length - a.activities.length)
}
