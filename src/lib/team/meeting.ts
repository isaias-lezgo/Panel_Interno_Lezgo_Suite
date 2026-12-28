import type { TeamActivity } from "@/lib/team/activities"
import { clientLabel } from "@/lib/team/summary"
import { isLeftOut, personByName, TEAM, type TeamPerson } from "@/lib/team/people"
import { addDays } from "@/lib/team/week"
import { daysBetween, mexicoDay } from "@/lib/time"
import type { Implementation, Pending } from "@/lib/types"

/** El resumen de los jueves: qué se hizo, qué falta y qué está atorado. */

export type OpenItem = {
  id: string
  text: string
  client: string | null
  person: TeamPerson | null
  /** Días que lleva abierto; negativo si es para después. */
  days: number
  /** Solo en lo atorado. */
  why?: string
  href: string
}

const STALE_DAYS = 7

export function implementationTrouble(implementations: Implementation[], today: string): OpenItem[] {
  return implementations.flatMap((i): OpenItem[] => {
    if (i.stage === "live" || isLeftOut(personByName(i.owner))) return []
    const late = i.dueAt ? daysBetween(i.dueAt, today) : 0
    const why = i.blocked
      ? `Bloqueada${i.blockedReason ? `: ${i.blockedReason}` : ""}`
      : late > 0
        ? `Vencida hace ${late} ${late === 1 ? "día" : "días"}`
        : null
    if (!why) return []
    return [
      {
        id: i.id,
        text: `Implementación ${i.name}, al ${i.progress}%`,
        client: i.ghlLocationName ?? null,
        person: personByName(i.owner),
        days: Math.max(late, 0),
        why,
        href: "/implementaciones",
      },
    ]
  })
}

export function meetingSummary(
  activities: TeamActivity[],
  pendings: Pending[],
  trouble: OpenItem[],
  period: { from: string; to: string },
  today: string,
) {
  const live = activities.filter((a) => !a.discardedAt)
  const done = live.filter((a) => a.status === "hecho" && a.day >= period.from && a.day <= period.to)

  // Lo abierto se arrastra de semanas anteriores; una cita futura no es algo que falte.
  const openActivities = live.filter(
    (a) => a.status !== "hecho" && !(a.startsAt && a.day >= today),
  )
  const fromActivity = (a: TeamActivity): OpenItem => ({
    id: a.id,
    text: a.body,
    client: clientLabel(a),
    person: a.person,
    days: daysBetween(a.day, today),
    href: `/equipo?semana=${a.day}`,
  })
  const fromPending = (p: Pending): OpenItem => ({
    id: p.id,
    text: p.body,
    client: p.ghlLocationName,
    person: p.owner,
    days: Math.max(0, daysBetween(mexicoDay(p.createdAt), today)),
    href: "/pendientes",
  })
  const open = pendings.filter((p) => !p.done && !isLeftOut(p.owner))
  const stale = (a: TeamActivity) => a.day < addDays(today, -STALE_DAYS)
  const oldest = (a: OpenItem, b: OpenItem) => b.days - a.days

  return {
    done,
    missing: [
      ...open.filter((p) => p.bucket !== "espera").map(fromPending),
      ...openActivities.filter((a) => !stale(a)).map(fromActivity),
    ].sort(oldest),
    stuck: [
      ...trouble,
      ...open.filter((p) => p.bucket === "espera").map((p) => ({ ...fromPending(p), why: "Espera respuesta" })),
      ...openActivities.filter(stale).map((a) => {
        const item = fromActivity(a)
        return { ...item, why: `Abierta hace ${item.days} días` }
      }),
    ].sort(oldest),
  }
}

/** Por persona, en el orden del equipo; lo que no tiene dueño, al final. */
export function byPerson<T extends { person: TeamPerson | null }>(items: T[]) {
  return [...TEAM.map((p) => ({ id: p.id as TeamPerson | null, name: p.name as string })), { id: null, name: "Por confirmar" }]
    .map((p) => ({ ...p, items: items.filter((i) => i.person === p.id) }))
    .filter((g) => g.items.length > 0)
}
