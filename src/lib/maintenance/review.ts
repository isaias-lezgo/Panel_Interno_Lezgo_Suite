import { shiftDay } from "@/lib/clients/usage"
import { shortDate } from "@/lib/format"

import { CONVERSATION_SIGNALS, type ConversationSignalId, type ReviewSignal } from "./review-types"
import type { SignalDay } from "./followup"
import type { Finding } from "./signals"

/** La revisión de Claude: qué se le acepta y cómo se vuelve hallazgo. */

/** Pasados estos días la muestra ya no dice cómo atienden hoy. */
export const REVIEW_DAYS = 14

const NOTE_MAX = 300
const SUMMARY_MAX = 600
const PARAGRAPH_MAX = 320

type Rule = {
  min: number
  severity: Finding["severity"]
  audience: Finding["audience"]
  text: string
  paragraph: string
}

export const REVIEW_RULES: Record<ConversationSignalId, Rule> = {
  X1: {
    min: 3, severity: "warn", audience: "client",
    text: "los asesores se llevan al lead a otro número",
    paragraph:
      "Parte de tu equipo sigue la plática desde otro número. Si lo conectamos a la plataforma, el historial y el seguimiento se quedan contigo.",
  },
  X2: {
    min: 2, severity: "critical", audience: "client",
    text: "un lead preguntó por precio, crédito o visita y nadie le contestó",
    paragraph:
      "Hay leads que preguntan por precio, crédito o visita y se quedan sin respuesta. Un aviso inmediato a tu equipo evita que se pierdan.",
  },
  X3: {
    min: 4, severity: "warn", audience: "client",
    text: "contestan a mano la misma pregunta",
    paragraph:
      "Tu equipo contesta a mano la misma pregunta muchas veces. Un asistente o respuestas guardadas les ahorra ese tiempo.",
  },
  X4: {
    min: 2, severity: "warn", audience: "us",
    text: "el lead pidió una persona y siguió el bot",
    paragraph: "",
  },
  X5: {
    min: 3, severity: "warn", audience: "client",
    text: "la respuesta no propone un siguiente paso",
    paragraph:
      "Varias respuestas de tu equipo contestan la duda pero no proponen el siguiente paso. Un guion corto ayuda a que más pláticas terminen en cita.",
  },
}

/** El conteo sale de los ids citados; Claude no escribe cifras. */
export function reviewFindings(signals: ReviewSignal[], sampleSize: number, day: string): Finding[] {
  return signals.flatMap((s) => {
    if (s.id === "nota") return []
    const rule = REVIEW_RULES[s.id]
    const count = new Set(s.conversationIds).size
    if (count < rule.min) return []
    return {
      signal: s.id,
      condition: s.id,
      severity: rule.severity,
      value: count,
      format: "count" as const,
      // La muestra cambia cada vez: comparar conteos diría "mejoró" por azar.
      better: "zero" as const,
      base: sampleSize,
      text: `En ${count} de ${sampleSize} conversaciones revisadas el ${shortDate(day)}, ${rule.text}`,
      paragraph: rule.paragraph,
      audience: rule.audience,
    }
  })
}

/** Con menos pláticas, no encontrar una señal no dice que se resolvió. */
const MIN_SAMPLE = 10

export function reviewDay(
  condition: string,
  review: { signals: ReviewSignal[]; sample: unknown[]; day: string },
): SignalDay {
  const { signals, sample, day } = review
  const finding =
    reviewFindings(signals, sample.length, day).find((f) => f.condition === condition) ?? null
  return { day, finding, judged: finding !== null || sample.length >= MIN_SAMPLE }
}

export const isFresh = (day: string, today: string) => day >= shiftDay(today, -REVIEW_DAYS)

export type ReviewInput = {
  summary: string
  signals: (ReviewSignal & { id: ConversationSignalId })[]
  observations?: { text: string; conversationIds: string[] }[]
  paragraphs: { condition: string; text: string }[]
}

export type CleanReview = {
  summary: string
  signals: ReviewSignal[]
  paragraphs: Record<string, string>
}

/**
 * `active` son los hallazgos de reglas de esa subcuenta. Lo que se rechaza dice
 * por qué, para que Claude lo corrija y vuelva a intentar.
 */
export function validateReview(
  input: ReviewInput,
  sampleIds: string[],
  active: Finding[],
): { ok: true; review: CleanReview } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error })
  const summary = input.summary.trim()
  if (!summary || summary.length > SUMMARY_MAX) {
    return fail(`El diagnóstico va de 1 a ${SUMMARY_MAX} caracteres.`)
  }

  const known = new Set(sampleIds)
  const seen = new Set<string>()
  const signals: ReviewSignal[] = []
  for (const s of input.signals) {
    if (!CONVERSATION_SIGNALS.includes(s.id)) return fail(`"${s.id}" no es una señal de conversación.`)
    if (seen.has(s.id)) return fail(`${s.id} viene dos veces.`)
    seen.add(s.id)
    const ids = [...new Set(s.conversationIds)]
    const stranger = ids.find((id) => !known.has(id))
    if (stranger) return fail(`La conversación ${stranger} no está en la muestra que se entregó.`)
    const { min } = REVIEW_RULES[s.id]
    if (ids.length < min) return fail(`${s.id} necesita al menos ${min} conversaciones distintas.`)
    if (s.note.length > NOTE_MAX) return fail(`La nota de ${s.id} pasa de ${NOTE_MAX} caracteres.`)
    signals.push({ id: s.id, conversationIds: ids, note: s.note.trim() })
  }

  for (const o of input.observations ?? []) {
    const ids = [...new Set(o.conversationIds)]
    const text = o.text.trim()
    if (!text || text.length > NOTE_MAX) return fail(`Cada observación va de 1 a ${NOTE_MAX} caracteres.`)
    if (ids.length === 0) return fail("Cada observación cita al menos una conversación.")
    const stranger = ids.find((id) => !known.has(id))
    if (stranger) return fail(`La conversación ${stranger} no está en la muestra que se entregó.`)
    signals.push({ id: "nota", conversationIds: ids, note: text })
  }

  const findings = [...active, ...reviewFindings(signals, sampleIds.length, "2000-01-01")]
  const paragraphs: Record<string, string> = {}
  for (const p of input.paragraphs) {
    const text = p.text.trim()
    const finding = findings.find((f) => f.condition === p.condition)
    if (!finding) return fail(`"${p.condition}" no es un hallazgo activo de esta subcuenta.`)
    if (finding.audience === "us") return fail(`"${p.condition}" nos toca a nosotros: no lleva párrafo.`)
    if (!text || text.length > PARAGRAPH_MAX) {
      return fail(`El párrafo de ${p.condition} va de 1 a ${PARAGRAPH_MAX} caracteres.`)
    }
    if (/\d/.test(text)) return fail(`El párrafo de ${p.condition} trae dígitos: usa {cifra}.`)
    if (/https?:|www\.|@|\w\.(com|mx|net|org|io|app|link|ly|me)\b/i.test(text)) return fail(`El párrafo de ${p.condition} trae un enlace o correo.`)
    if (/\b(mitad|tercio|cuarta parte)\b/i.test(text)) {
      return fail(`El párrafo de ${p.condition} trae una cantidad: usa {cifra}.`)
    }
    if (text.split("{cifra}").length > 2) return fail("{cifra} va una sola vez.")
    if (/[{}]/.test(text.replaceAll("{cifra}", ""))) return fail("El único hueco permitido es {cifra}.")
    if (text.includes("{cifra}") && !finding.paragraph.includes("{cifra}")) {
      return fail(`${p.condition} no lleva cifra: quita {cifra}.`)
    }
    paragraphs[p.condition] = text
  }
  return { ok: true, review: { summary, signals, paragraphs } }
}
