import { nameVariants, normalizeName } from "@/lib/clients/match"
import type { PendingBucket } from "@/lib/pendings/buckets"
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
  /**
   * `null` si el tablero no dice cuándo (lo de JC e Iván). Falta en las filas
   * sincronizadas antes del 22 de diciembre de 2026.
   */
  bucket?: PendingBucket | null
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
  /** Sin él no se toca el que ya haya; vacío lo quita. */
  prompt?: string
}

export const boardRowId = (id: string) => `tb_${id}`

/**
 * En qué pestaña cae cada grupo. "Claude te espera" son chats de Isaías con
 * Claude: no es trabajo del equipo y no se pasa.
 */
export function boardPlace(
  group: BoardGroup,
): { owner: PendingOwner; bucket: PendingBucket | null } | null {
  switch (group) {
    case "hoy":
    case "semana":
    case "espera":
      return { owner: "isaias", bucket: group }
    case "jc":
      return { owner: "juan-carlos", bucket: null }
    case "ivan":
      return { owner: "ivan", bucket: null }
    case "claude":
      return null
  }
}

/** Cada campo por separado: manda el tablero solo si cambió desde la última vez. */
export function mergeBoard(
  item: { done: boolean; bucket: PendingBucket | null },
  row: { done: boolean; bucket: PendingBucket; board: BoardState },
): { done: boolean; bucket: PendingBucket } {
  if (row.board.deleted) return { done: true, bucket: row.bucket }
  return {
    done: item.done !== row.board.done ? item.done : row.done,
    bucket:
      item.bucket && item.bucket !== row.board.bucket ? item.bucket : row.bucket,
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
