import { daysUntil } from "@/lib/implementations/due"
import type { ClientRow, Membership, UsageRow } from "@/lib/types"

import {
  mrrByGroup,
  usageGroup,
  usageOrder,
  type UsageGroup,
  type UsageStatus,
} from "./usage"

/**
 * La pestaña Cartera de Clientes: salud de uso por cliente, vistas rápidas,
 * resumen y orden. Puro para poder probarlo sin navegador.
 */

/** Cómo está el uso de un cliente, contado por su subcuenta más sana. */
export type ClientHealth = {
  group: UsageGroup
  /** `null` si ninguna de sus subcuentas se ha leído todavía. */
  status: UsageStatus | null
  reasons: string[]
  /** La subcuenta que decide, y cuántas tiene en total. */
  locationName: string
  locations: number
}

/** `health` es `null` sin lectura de uso, sin subcuentas o si ya no es cliente. */
export type PortfolioRow = ClientRow & { health: ClientHealth | null }

/**
 * La salud de cada cliente. Qué grupo gana lo decide `mrrByGroup`, la misma
 * regla de la barra de salud de la pestaña Uso: con las filas de un solo
 * cliente, el grupo donde cuenta es el suyo.
 */
export function healthByClient(rows: UsageRow[]): Map<string, ClientHealth> {
  const byClient = new Map<string, UsageRow[]>()
  for (const r of rows) {
    if (r.orphaned) continue
    byClient.set(r.clientId, [...(byClient.get(r.clientId) ?? []), r])
  }
  const out = new Map<string, ClientHealth>()
  for (const [id, mine] of byClient) {
    const group = [...mrrByGroup(mine)].find(([, g]) => g.clients > 0)![0]
    // Dentro del grupo, la mejor: `usageOrder` va de lo más grave a lo menos.
    const rank = (r: UsageRow) => (r.usage ? usageOrder.indexOf(r.usage.status) : -1)
    const best = mine
      .filter((r) => usageGroup(r) === group)
      .reduce((a, b) => (rank(b) > rank(a) ? b : a))
    out.set(id, {
      group,
      status: best.usage?.status ?? null,
      reasons: best.usage?.reasons ?? [],
      locationName: best.locationName,
      locations: mine.length,
    })
  }
  return out
}

/* ---------------------------------------------------------- vistas rápidas */

export type ViewKey =
  | "activos"
  | "vencen7"
  | "sin_enlazar"
  | "riesgo"
  | "vencen30"
  | "implementacion"
  | "soporte"
  | "sin_mrr"
  | "huerfanos"

/** Lo vencido entra también: es lo más urgente de lo que está por vencer. */
const dueWithin = (c: ClientRow, days: number, now: Date) => {
  const due = c.account.licenseDueAt.value
  return due !== null && daysUntil(due, now) <= days
}

export const missingStripe = (c: ClientRow) => c.subscriptionCount === 0
export const missingLocation = (c: ClientRow) => c.locationNames.length === 0

/**
 * Si un cliente entra en una vista. Quien ya no tiene oportunidad ganada en
 * GHL (`orphaned`) solo sale en la suya: no cuenta en ninguna otra.
 */
export function inView(view: ViewKey, c: PortfolioRow, now = new Date()) {
  if (view === "huerfanos") return c.orphaned
  if (c.orphaned) return false
  switch (view) {
    case "activos":
      return true
    case "vencen7":
      return dueWithin(c, 7, now)
    case "vencen30":
      return dueWithin(c, 30, now)
    case "sin_enlazar":
      return missingStripe(c) || missingLocation(c)
    case "riesgo":
      return c.health?.group === "act"
    case "implementacion":
      return c.stage.toLowerCase().includes("implementaci")
    case "soporte":
      return c.account.support.value === true
    case "sin_mrr":
      // Con algo sin convertir sí paga: no saber cuánto no es no pagar.
      return !c.mrr && c.unconvertedSubs === 0
  }
}

export type ViewTotal = { count: number; mrr: number }

export function viewTotal(
  view: ViewKey,
  rows: PortfolioRow[],
  now = new Date(),
): ViewTotal {
  const mine = rows.filter((c) => inView(view, c, now))
  return { count: mine.length, mrr: sumMrr(mine) }
}

export const sumMrr = (rows: ClientRow[]) =>
  rows.reduce((s, c) => s + (c.mrr ?? 0), 0)

/* ---------------------------------------------------------------- búsqueda */

/** Sin acentos ni mayúsculas, con los espacios en su sitio. */
export const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()

export const sameName = (a: string, b: string) => plain(a) === plain(b)

export function matchesQuery(c: ClientRow, query: string) {
  const q = plain(query)
  return (
    !q ||
    [c.name, c.contactName, c.email ?? "", ...c.locationNames].some((s) =>
      plain(s).includes(q),
    )
  )
}

/* ------------------------------------------------------------------- orden */

export type SortKey =
  | "cliente"
  | "estado"
  | "plan"
  | "vencimiento"
  | "mrr"
  | "cerrado"

export type Sort = { key: SortKey; dir: "asc" | "desc" }

/** El sentido con el que arranca cada columna: el que responde su pregunta. */
export const firstDir: Record<SortKey, Sort["dir"]> = {
  cliente: "asc",
  estado: "asc",
  plan: "desc",
  vencimiento: "asc",
  mrr: "desc",
  cerrado: "desc",
}

export const nextSort = (sort: Sort, key: SortKey): Sort =>
  sort.key === key
    ? { key, dir: sort.dir === "asc" ? "desc" : "asc" }
    : { key, dir: firstDir[key] }

const tiers: Membership[] = ["start", "growth", "pro", "elite", "medida"]

function sortValue(c: PortfolioRow, key: SortKey): string | number | null {
  switch (key) {
    case "cliente":
      return c.name
    case "estado":
      return c.health?.status ? usageOrder.indexOf(c.health.status) : null
    case "plan": {
      const tier = c.account.membership.value
      return tier ? tiers.indexOf(tier) : null
    }
    case "vencimiento":
      return c.account.licenseDueAt.value
    case "mrr":
      return c.mrr
    case "cerrado":
      return c.wonAt
  }
}

/** Lo que no tiene dato va al final en los dos sentidos; los empates, por nombre. */
export function sortRows<T extends PortfolioRow>(rows: T[], { key, dir }: Sort): T[] {
  const sign = dir === "asc" ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = sortValue(a, key)
    const y = sortValue(b, key)
    const byName = a.name.localeCompare(b.name, "es")
    if (x === null || y === null) {
      return x === y ? byName : x === null ? 1 : -1
    }
    const order =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), "es")
    return order * sign || byName
  })
}
