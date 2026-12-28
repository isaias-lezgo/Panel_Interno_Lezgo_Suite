import type { GhlMessage } from "@/lib/ghl/client"
import { senderOf } from "@/lib/maintenance/messages"
import { isActivity, redactContact } from "@/lib/maintenance/sample"
import { isLeftOut, isLeftOutGhlUser, personByContact, personByGhlUser } from "@/lib/team/people"
import { mexicoDay } from "@/lib/time"

/**
 * De los mensajes de un día, las pláticas en las que trabajó el equipo. Puro.
 *
 * Los números del equipo están ligados a dos subcuentas, y un grupo de WhatsApp
 * crea un contacto por cada número: el mismo mensaje llega hasta tres veces. Aquí
 * se junta cada plática en una y cada mensaje queda una sola vez.
 */

export type TeamMessage = GhlMessage & { locationId: string }

/** Con qué se reconoce la misma plática en dos lados. */
export type Contact = { key: string; name: string | null }

export type Line = TeamMessage & { text: string; from: string }

export type Thread = {
  key: string
  name: string | null
  /** Con quién es, en cada subcuenta donde aparece. */
  contacts: { locationId: string; contactId: string }[]
  messages: Line[]
}

/** Las copias llegan con segundos de diferencia; la más tardada fue de 22. */
const COPY_MS = 120_000

const GROUP = "📢📢📢"
export const isGroupName = (name: string) => name.includes(GROUP)
export const groupName = (name: string) => name.replace(/\[?\s*📢📢📢\s*\]?/u, "").trim()

/** GoGHL pone quién habló en un grupo al principio, y desde qué aparato al final. */
export function splitBody(body: string) {
  const text = body
    .replace(/^\{WA#\d+\}\s*/, "")
    .replace(/\s*(🔁 Sent from another device|📱 \[Received on)[^\n]*\s*$/u, "")
  const head = /^👤\s*([^\n]*)(?:\n+|$)/u.exec(text)
  if (!head) return { speaker: null, text: text.trim() }
  return {
    speaker: head[1].replace(/\s*\([^()]*\)?\s*$/, "").trim() || null,
    text: text.slice(head[0].length).trim(),
  }
}

/** Dice quién escribió sin adivinar: del celular puede no venir el usuario. */
export function author(m: GhlMessage, contact: string | null = null) {
  if (m.direction === "inbound") {
    const speaker = splitBody(m.body ?? "").speaker
    const person = personByContact(speaker ?? contact)
    if (person) return isLeftOut(person) ? "otra persona de Lezgo" : person
    return speaker ? `cliente: ${redactContact(speaker)}` : "cliente"
  }
  if (!m.userId) return "equipo, sin saber quién"
  return personByGhlUser(m.userId) ?? "otra persona de Lezgo"
}

/** Un "ok" de dos personas a la vez es normal; una frase larga idéntica, no. */
const LONG_TEXT = 15

/**
 * En un grupo, lo que manda un número del equipo le llega al otro como recibido,
 * con el nombre de quien habló: también es copia, aunque cambie la dirección.
 */
const sameSide = (a: TeamMessage, b: TeamMessage) => {
  const [x, y] = [splitBody(a.body ?? ""), splitBody(b.body ?? "")]
  if (a.direction === b.direction) return x.speaker === y.speaker
  const received = a.direction === "inbound" ? x : y
  return received.speaker !== null && received.text.length >= LONG_TEXT
}

const sameMessage = (a: TeamMessage, b: TeamMessage) =>
  // Dentro de un mismo contacto, dos iguales son dos mensajes.
  (a.contactId !== b.contactId || a.locationId !== b.locationId) &&
  sameSide(a, b) &&
  (!a.userId || !b.userId || a.userId === b.userId) &&
  Math.abs(Date.parse(a.dateAdded) - Date.parse(b.dateAdded)) <= COPY_MS

/**
 * Solo las pláticas en las que contestó alguien a quien Equipo sigue, en un orden
 * que no cambia entre páginas. De cada mensaje queda la copia que dice quién fue.
 */
export function workedThreads(
  messages: TeamMessage[],
  day: string,
  contactOf: (m: TeamMessage) => Contact,
  skip: (contactId: string) => boolean,
): Thread[] {
  const threads = new Map<string, { name: string | null; messages: TeamMessage[] }>()
  for (const m of messages) {
    if (!m.contactId || isActivity(m) || !m.body?.trim() || mexicoDay(m.dateAdded) !== day) continue
    const { key, name } = contactOf(m)
    const thread = threads.get(key) ?? { name, messages: [] }
    thread.messages.push(m)
    threads.set(key, thread)
  }

  return [...threads].flatMap(([key, { name, messages: list }]): Thread[] => {
    if (list.some((m) => skip(m.contactId!))) return []
    // Primero la que trae usuario y luego la enviada; el id desempata para citar siempre la misma.
    const ordered = [...list].sort(
      (a, b) =>
        Number(Boolean(b.userId)) - Number(Boolean(a.userId)) ||
        Number(b.direction === "outbound") - Number(a.direction === "outbound") ||
        a.dateAdded.localeCompare(b.dateAdded) ||
        a.id.localeCompare(b.id),
    )
    const kept = new Map<string, { m: Line; copies: TeamMessage[] }[]>()
    for (const m of ordered) {
      const { text } = splitBody(m.body!)
      if (!text) continue
      const clean = redactContact(text)
      const group = kept.get(clean) ?? []
      // Cada copia va con el original que todavía no tiene una de ese contacto.
      const original = group.find((k) => k.copies.every((c) => sameMessage(c, m)))
      if (original) original.copies.push(m)
      else group.push({ m: { ...m, text: clean, from: author(m, name) }, copies: [m] })
      kept.set(clean, group)
    }
    const lines = [...kept.values()]
      .flat()
      // Lo que mandó una automatización se repite como si saliera del celular.
      .filter((k) => !k.copies.some((c) => senderOf(c) === "automatic"))
      .map((k) => k.m)
      .sort((a, b) => a.dateAdded.localeCompare(b.dateAdded) || a.id.localeCompare(b.id))
    if (!lines.some((m) => m.direction === "outbound" && !isLeftOutGhlUser(m.userId))) return []
    const contacts = new Map(
      list.map((m) => [`${m.locationId}:${m.contactId}`, { locationId: m.locationId, contactId: m.contactId! }]),
    )
    return [{ key, name, contacts: [...contacts.values()], messages: lines }]
  }).sort((a, b) => a.key.localeCompare(b.key))
}
