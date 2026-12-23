import {
  bucketName,
  bucketRank,
  isPendingBucket,
  PENDING_BUCKETS,
  type PendingBucket,
} from "@/lib/pendings/buckets"
import { closedAt, locationName } from "@/lib/pendings/group"
import {
  DEFAULT_OWNER,
  ownerName,
  PENDING_OWNERS,
  type PendingOwner,
} from "@/lib/pendings/owners"
import { daysBetween, mexicoDay } from "@/lib/time"
import type { Pending } from "@/lib/types"

/** Una columna del tablero: un "cuándo" o, en "Todo", una persona. */
export type BoardColumn = {
  id: PendingBucket | PendingOwner
  /** Lo más nuevo primero; en la de una persona, antes lo que más urge. */
  open: Pending[]
  /** El último hecho primero. */
  done: Pending[]
}

export const columnName = (id: BoardColumn["id"]) =>
  isPendingBucket(id) ? bucketName(id) : ownerName(id)

const newestFirst = (a: Pending, b: Pending) =>
  b.createdAt.localeCompare(a.createdAt)

const column = (id: BoardColumn["id"], rows: Pending[]): BoardColumn => ({
  id,
  open: rows
    .filter((p) => !p.done)
    .sort(
      (a, b) => bucketRank(a.bucket) - bucketRank(b.bucket) || newestFirst(a, b),
    ),
  done: rows
    .filter((p) => p.done)
    .sort((a, b) => closedAt(b).localeCompare(closedAt(a))),
})

/**
 * Las columnas de una persona son para hoy, esta semana y esperando
 * respuesta. "Todo" (`owner` en `null`) tiene la forma del tablero de Claude:
 * esas tres con lo de Isaías y una por cada quien más. Una columna sale
 * aunque esté vacía.
 */
export function boardColumns(
  rows: readonly Pending[],
  owner: PendingOwner | null,
): BoardColumn[] {
  const of = (id: PendingOwner) => rows.filter((p) => p.owner === id)
  const main = of(owner ?? DEFAULT_OWNER)
  const buckets = PENDING_BUCKETS.map(({ id }) =>
    column(id, main.filter((p) => p.bucket === id)),
  )
  if (owner) return buckets
  return [
    ...buckets,
    ...PENDING_OWNERS.filter((o) => o.id !== DEFAULT_OWNER).map((o) =>
      column(o.id, of(o.id)),
    ),
  ]
}

export type AccountLoad = { id: string; name: string; open: number }

/**
 * Las cuentas con más pendientes abiertos, de mayor a menor. Lo que no es de
 * ninguna subcuenta no es una cuenta: se cuenta aparte en `loose`.
 */
export function accountLoad(
  rows: readonly Pending[],
  names: ReadonlyMap<string, string>,
  limit = 6,
) {
  const accounts = new Map<string, AccountLoad>()
  let loose = 0
  for (const p of rows) {
    if (p.done) continue
    if (!p.ghlLocationId) {
      loose++
      continue
    }
    const found = accounts.get(p.ghlLocationId)
    if (found) found.open++
    else {
      accounts.set(p.ghlLocationId, {
        id: p.ghlLocationId,
        name: locationName(p, names),
        open: 1,
      })
    }
  }
  const sorted = [...accounts.values()].sort(
    (a, b) => b.open - a.open || a.name.localeCompare(b.name, "es"),
  )
  const rest = sorted.slice(limit)
  return {
    top: sorted.slice(0, limit),
    /** Las cuentas que no cupieron y cuántos pendientes suman. */
    rest: {
      accounts: rest.length,
      open: rest.reduce((sum, a) => sum + a.open, 0),
    },
    loose,
  }
}

/**
 * "hoy", "ayer" o "hace 3 días", contando días de México. Un instante
 * posterior a `today` —la página lleva abierta desde ayer— cuenta como hoy.
 */
export function daysAgo(iso: string, today: string): string {
  const days = daysBetween(mexicoDay(iso), today)
  if (days <= 0) return "hoy"
  return days === 1 ? "ayer" : `hace ${days} días`
}
