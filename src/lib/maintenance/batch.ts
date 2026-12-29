import { shiftDay } from "@/lib/clients/usage"
import { mexicoDay } from "@/lib/time"

import { withExamples, type Example } from "./examples"
import type { Action, Outcome } from "./followup"
import { formatValue, SIGNALS, type Finding, type SignalId } from "./signals"

/** Qué se le recomienda a un cliente ahora, y con qué mensaje. */

export const BATCH_SIZE = 3
/** De orden y datos (nivel 1) va uno: más, y el mensaje suena a regaño. */
const MAX_MINOR = 1
/** La siguiente tanda no espera resultados, solo un respiro. */
export const BATCH_DAYS = 7
const DISMISSED_DAYS = 60
/** Con resultado, la misma señal descansa antes de volver a proponerse. */
const REST_DAYS = 30

export type LocatedFinding = Finding & {
  locationId: string
  locationName: string
  /** A quién le pasó. Los de Claude pueden ser más de tres. */
  examples?: Example[]
}

/** El envío con su resultado y el día en que se supo. */
export type FollowUp = {
  action: Action
  outcome: Outcome
  at: string | null
  /** La cifra de la última lectura; `null` si ya no sale o no se pudo saber. */
  now?: number | null
}

const order = Object.keys(SIGNALS) as SignalId[]

export const points = (f: Finding) =>
  SIGNALS[f.signal].tier + (f.severity === "critical" ? 1 : 0)

/** De lo más importante a lo menos. */
export const byImportance = (a: Finding, b: Finding) =>
  points(b) - points(a) ||
  SIGNALS[b.signal].tier - SIGNALS[a.signal].tier ||
  order.indexOf(a.signal) - order.indexOf(b.signal) ||
  b.value - a.value

export const findingKey = (f: { locationId: string; condition: string }) =>
  `${f.locationId}:${f.condition}`

export function pickBatch(
  findings: LocatedFinding[],
  followUps: FollowUp[],
  today: string,
): { batch: LocatedFinding[]; nextAt: string | null } {
  const live = followUps.filter((f) => !f.action.undoneAt)
  const lastSent = live
    .filter((f) => f.action.kind === "sent")
    .map((f) => mexicoDay(f.action.createdAt))
    .sort()
    .at(-1)
  const nextAt = lastSent ? shiftDay(lastSent, BATCH_DAYS) : null
  if (nextAt && today < nextAt) return { batch: [], nextAt }

  const resting = (f: LocatedFinding) =>
    live.some(({ action, at }) => {
      if (action.locationId !== f.locationId) return false
      // Mientras espera resultado, tampoco se pide lo mismo con otras palabras.
      const waiting = action.kind === "sent" && at === null
      if (waiting && SIGNALS[action.signal].solution === SIGNALS[f.signal].solution) return true
      if (action.signal !== f.signal) return false
      if (action.kind === "dismissed") {
        return today < shiftDay(mexicoDay(action.createdAt), DISMISSED_DAYS)
      }
      return at === null || today < shiftDay(at, REST_DAYS)
    })

  const batch: LocatedFinding[] = []
  const used = new Set<string>()
  let minor = 0
  for (const f of findings.filter((x) => x.audience === "client").sort(byImportance)) {
    const { solution, tier } = SIGNALS[f.signal]
    if (tier === 1 && minor === MAX_MINOR) continue
    if (batch.length === BATCH_SIZE || used.has(solution) || resting(f)) continue
    used.add(solution)
    if (tier === 1) minor++
    batch.push(f)
  }
  return { batch, nextAt: null }
}

const COUNT = ["", "una cosa que te puede", "2 cosas que te pueden", "3 cosas que te pueden"]
const MORE = ["", "otra cosa que te puede", "otras 2 cosas que te pueden", "otras 3 cosas que te pueden"]

/** `paragraphs` va por `findingKey`; lo que no esté ahí usa el texto base. */
export function buildMessage(
  items: LocatedFinding[],
  paragraphs: Record<string, string>,
  multiLocation: boolean,
  /** Ya se le mandó otra antes. */
  again = false,
): string {
  if (items.length === 0) return ""
  const body = items.map((f, i) => {
    const all = f.format === "percent" && f.value >= 100 ? f.whole : undefined
    const text = (paragraphs[findingKey(f)] ?? all ?? f.paragraph).replaceAll("{cifra}", formatValue(f))
    const where = multiLocation ? `${f.locationName}: ` : ""
    return `${items.length > 1 ? `${i + 1}. ` : ""}${where}${withExamples(text, f.condition, f.examples)}`
  })
  return [
    `Hola, ${again ? "seguimos revisando" : "revisamos"} tu cuenta y vimos ${(again ? MORE : COUNT)[items.length]} ayudar a vender más:`,
    ...body,
    "¿Te ayudamos a dejarlo listo?",
  ].join("\n\n")
}
