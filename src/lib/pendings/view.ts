import {
  DEFAULT_OWNER,
  isPendingOwner,
  type PendingOwner,
} from "@/lib/pendings/owners"

/**
 * Qué se ve en Pendientes: el tablero de todos o el de una persona. `owner`
 * se conserva también en "Todo", porque es a quien se le apunta lo que se
 * escriba ahí mientras no se elija a alguien más.
 */
export type PendingView = { all: boolean; owner: PendingOwner }

const ALL = "todo"

/**
 * Lee la cookie: `isaias` es la pestaña de esa persona —así se guardaba
 * antes de que existiera "Todo", y sigue sirviendo— y `todo:isaias` es el
 * tablero completo con Isaías como última persona abierta.
 */
export function parseView(value: string | undefined): PendingView {
  if (isPendingOwner(value)) return { all: false, owner: value }
  const [kind, owner] = (value ?? "").split(":")
  return {
    all: true,
    owner: kind === ALL && isPendingOwner(owner) ? owner : DEFAULT_OWNER,
  }
}

export const serializeView = ({ all, owner }: PendingView): string =>
  all ? `${ALL}:${owner}` : owner
