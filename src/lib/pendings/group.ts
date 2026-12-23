import { bucketRank } from "@/lib/pendings/buckets"
import type { Pending, PendingGroup } from "@/lib/types"

/** El grupo de lo que no es de nadie. Siempre se dibuja al final. */
export const SIN_SUBCUENTA = "Sin subcuenta"

/** Cuándo se cerró; un hecho viejo sin `doneAt` se ordena por cuándo nació. */
export const closedAt = (p: Pending) => p.doneAt ?? p.createdAt

/**
 * El nombre de la subcuenta de un pendiente: lo que GHL dice hoy, si no el
 * que se guardó al escribirlo, y si tampoco hay, el id.
 */
export function locationName(
  p: Pick<Pending, "ghlLocationId" | "ghlLocationName">,
  names: ReadonlyMap<string, string>,
): string {
  if (!p.ghlLocationId) return SIN_SUBCUENTA
  return names.get(p.ghlLocationId) ?? p.ghlLocationName ?? p.ghlLocationId
}

/**
 * Agrupa los pendientes por subcuenta y los deja listos para pintarse. El
 * nombre sale de `names` —lo que GHL dice hoy— y cae al guardado cuando GHL
 * no contesta o la subcuenta ya no está; si tampoco hay, queda el id, que al
 * menos se puede buscar.
 *
 * Dentro de un grupo, lo abierto va por cuándo toca —hoy, esta semana,
 * esperando respuesta— y luego del más viejo al más nuevo. Los grupos van por
 * nombre y "Sin subcuenta" siempre al final. La vista no los usa: son la
 * forma en que leen los pendientes el MCP y el copiloto.
 */
export function groupPendings(
  rows: Pending[],
  names: ReadonlyMap<string, string>,
): PendingGroup[] {
  const groups = new Map<string, PendingGroup>()

  for (const row of rows) {
    const id = row.ghlLocationId
    const key = id ?? ""
    let group = groups.get(key)
    if (!group) {
      group = {
        locationId: id,
        name: locationName(row, names),
        open: [],
        done: [],
      }
      groups.set(key, group)
    }
    if (row.done) group.done.push(row)
    else group.open.push(row)
  }

  for (const group of groups.values()) {
    group.open.sort(
      (a, b) =>
        bucketRank(a.bucket) - bucketRank(b.bucket) ||
        a.createdAt.localeCompare(b.createdAt),
    )
    group.done.sort((a, b) => closedAt(b).localeCompare(closedAt(a)))
  }

  return [...groups.values()].sort((a, b) => {
    if (!a.locationId) return 1
    if (!b.locationId) return -1
    return a.name.localeCompare(b.name, "es")
  })
}
