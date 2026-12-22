import { nameVariants, normalizeName } from "@/lib/clients/match"
import type { PendingOwner } from "@/lib/pendings/owners"

/**
 * Los pendientes que vienen del tablero "Pendientes de Operaciones" de
 * Claude. Cada uno vive en `pendings` con el id `tb_<id del tablero>`, así
 * que repetir una sincronización nunca lo duplica.
 *
 * Los dos lados se pueden marcar. Para saber quién cambió qué se guarda lo
 * último que dijo el tablero (`BoardState`): si el tablero dice algo distinto
 * de eso, cambió el tablero y manda; si dice lo mismo, manda el panel.
 */

export type BoardState = {
  done: boolean
  notUrgent: boolean
  /** Se borró en el panel: la fila queda, escondida, para que no regrese. */
  deleted?: boolean
}

export const BOARD_GROUPS = ["hoy", "semana", "espera", "jc", "ivan", "claude"] as const
export type BoardGroup = (typeof BOARD_GROUPS)[number]

export type BoardItem = {
  id: string
  client: string
  text: string
  group: BoardGroup
  done: boolean
  createdAt?: string
}

export const boardRowId = (id: string) => `tb_${id}`

/**
 * En qué pestaña cae cada grupo. "Claude te espera" son chats de Isaías con
 * Claude: no es trabajo del equipo y no se pasa.
 */
export function boardPlace(
  group: BoardGroup,
): { owner: PendingOwner; notUrgent: boolean } | null {
  switch (group) {
    case "hoy":
    case "semana":
      return { owner: "isaias", notUrgent: false }
    case "espera":
      return { owner: "isaias", notUrgent: true }
    case "jc":
      return { owner: "juan-carlos", notUrgent: false }
    case "ivan":
      return { owner: "ivan", notUrgent: false }
    case "claude":
      return null
  }
}

/** Mezcla de un campo: manda el tablero solo si cambió desde la última vez. */
function merge(board: boolean, last: boolean, panel: boolean) {
  return board !== last ? board : panel
}

export function mergeBoard(
  item: { done: boolean; notUrgent: boolean },
  row: { done: boolean; notUrgent: boolean; board: BoardState },
) {
  if (row.board.deleted) return { done: true, notUrgent: row.notUrgent }
  return {
    done: merge(item.done, row.board.done, row.done),
    notUrgent: merge(item.notUrgent, row.board.notUrgent, row.notUrgent),
  }
}

export type NamedLocation = { id: string; name: string; aliases: string[] }

/**
 * La subcuenta que nombra el texto libre del tablero, o `null`. Primero el
 * nombre completo, luego sus partes ("Zanda (Grupo DRT)") y al final como
 * inicio del nombre ("VAEO" es "VAEO & MESH"). Si apunta a más de una no se
 * elige: un pendiente en la cuenta equivocada es peor que uno
 * sin cuenta.
 */
export function matchLocation(client: string, locations: NamedLocation[]) {
  const pick = (wanted: Set<string>, namesOf: (l: NamedLocation) => Set<string>) => {
    const hits = locations.filter((l) => [...namesOf(l)].some((n) => wanted.has(n)))
    return hits.length === 1 ? hits[0] : null
  }
  const whole = normalizeName(client)
  if (!whole) return null
  const parts = new Set(client.split(/\s\/\s/).flatMap((p) => [...nameVariants(p)]))
  const all = (l: NamedLocation) =>
    new Set([l.name, ...l.aliases].flatMap((n) => [...nameVariants(n)]))
  return (
    pick(new Set([whole]), (l) => new Set([normalizeName(l.name)])) ??
    pick(new Set([whole]), all) ??
    pick(parts, all) ??
    startsWith(whole, locations)
  )
}

/** Solo por palabras completas, y solo si hay una: "Stanza" son tres. */
function startsWith(whole: string, locations: NamedLocation[]) {
  const hits = locations.filter((l) => {
    const words = l.name.trim().split(/\s+/)
    return words.some((_, i) => i > 0 && normalizeName(words.slice(0, i).join(" ")) === whole)
  })
  return whole.length >= 4 && hits.length === 1 ? hits[0] : null
}
