import type { GhlMessage } from "@/lib/ghl/client"
import { plain } from "@/lib/mcp/answer"

import { isClosing, senderOf } from "./messages"
import type { SampleRef } from "./review-types"

/** La muestra de conversaciones que lee Claude, y lo que se le quita antes. */

export const SAMPLE_SIZE = 20
const DAY = 86_400_000

const LINK =
  /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|mx|net|org|io|app|link|ly|me)\b(?:\/\S*)?/gi
/** RFC y CURP. */
const KEY = /\b[A-ZÑ&]{3,4}\d{6}(?:[HM][A-Z]{5}[A-Z\d]\d|[A-Z\d]{3})\b/gi
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
/** Un adjunto suele llevar el nombre de la persona en el del archivo. */
const FILE = />(?:DOCUMENT|IMAGE|VIDEO|AUDIO)<\s*[^\n]*|[\p{L}\p{N}_()-]+\.(?:pdf|docx?|xlsx?|jpe?g|png|heic|mp4|vcf)\b/giu
/** Diez dígitos o más: teléfonos, tarjetas y CLABE. Una coma es un precio. */
const PHONE = /\+?\(?\d(?:[\s().-]*\d){9,}/g

/** "Soy René Tenorio": hasta cuatro palabras con mayúscula después de presentarse. */
const INTRODUCTION =
  /((?:^|[^\p{L}])(?:[Ss]oy|[Mm]e llamo|[Mm]i nombre(?: completo)? es|[Nn]ombre(?: completo)?:|[Aa] nombre de|[Aa]tiende|[Ll]e saluda)\s+)\p{Lu}\p{L}+(?:\s+(?:de(?: la| los)?\s+)?\p{Lu}\p{L}+){0,3}/gu

/** "Me llamo pedro ramírez y…": en minúsculas solo si la frase no deja duda. */
const LOWER_NAME =
  /((?:^|[^\p{L}])(?:me llamo|mi nombre(?: completo)? es)\s+)\p{L}{3,}(?:\s+(?!(?:y|de|del|soy|para|por|en|quiero|busco)(?!\p{L}))\p{L}{3,}){0,3}/giu
/** "Hola Alma", "Mucho gusto Mónica"; "Hola Buenas tardes" no es un nombre. */
const GREETING =
  /((?:^|[^\p{L}])(?:[Hh]ola|[Mm]ucho gusto|[Gg]racias|[Ee]stimad[oa]),?[ ]+)(?!(?:Buen|Muy|Much|Qu[eé]|Soy|Me|Mi|Te|Con|Una?|El|La|Somos|Quier|Gracias)\p{L}*(?!\p{L}))\p{Lu}\p{Ll}+/gu

const words = (s: string) => plain(s).split(/[^\p{L}]+/u)
const PARTICLES = new Set(["del", "los", "las", "san", "santa"])

/** Sin enlaces, correos, teléfonos, claves ni archivos. Los nombres se quedan. */
export const redactContact = (text: string) =>
  text
    .replace(FILE, "[archivo]")
    .replace(EMAIL, "[correo]")
    .replace(LINK, "[enlace]")
    .replace(KEY, "[clave]")
    .replace(PHONE, "[teléfono]")

/**
 * Quita enlaces, correos, teléfonos, los nombres que se conocen (del contacto y
 * de los usuarios) y los de quien se presenta o a quien se saluda. Un nombre escrito en el texto que no esté en `names`
 * puede escaparse.
 */
export function redact(text: string, names: string[]): string {
  const known = new Set(names.flatMap(words).filter((w) => w.length > 2 && !PARTICLES.has(w)))
  return redactContact(text)
    .replace(INTRODUCTION, "$1[nombre]")
    .replace(LOWER_NAME, "$1[nombre]")
    .replace(GREETING, "$1[nombre]")
    .replace(/[\p{L}\p{M}]+/gu, (w) => (known.has(plain(w)) ? "[nombre]" : w))
}

export const isActivity = (m: GhlMessage) => m.messageType?.startsWith("TYPE_ACTIVITY") ?? false

/**
 * Conversaciones en las que el lead escribió, repartidas entre sin respuesta,
 * atendidas por bot y atendidas por personas; si falta un grupo, las llena otro.
 * Sin respuesta es más de 24 h, igual que en R1: lo de hace rato todavía no cuenta.
 */
export function pickSample(
  messages: GhlMessage[],
  now: number,
  size = SAMPLE_SIZE,
): SampleRef[] {
  const threads = new Map<string, GhlMessage[]>()
  for (const m of messages) {
    if (!m.conversationId || isActivity(m)) continue
    threads.set(m.conversationId, [...(threads.get(m.conversationId) ?? []), m])
  }
  const groups: { ref: SampleRef; at: string }[][] = [[], [], []]
  for (const [conversationId, thread] of threads) {
    if (!thread.some((m) => m.direction === "inbound" && m.body?.trim())) continue
    thread.sort((a, b) => a.dateAdded.localeCompare(b.dateAdded))
    const last = thread.at(-1)!
    const reply = thread.filter((m) => m.direction === "outbound").at(-1)
    const waiting = !reply || (last.direction === "inbound" && !isClosing(last.body))
    const recent = now - Date.parse(last.dateAdded) < DAY
    if (!reply && recent) continue
    const group = !reply || (waiting && !recent) ? 0 : senderOf(reply) === "automatic" ? 1 : 2
    const contactId = thread.find((m) => m.contactId)?.contactId ?? null
    groups[group].push({ ref: { conversationId, contactId }, at: last.dateAdded })
  }
  for (const g of groups) g.sort((a, b) => b.at.localeCompare(a.at))

  const picked: SampleRef[] = []
  for (let i = 0; picked.length < size && groups.some((g) => i < g.length); i++) {
    for (const g of groups) if (g[i] && picked.length < size) picked.push(g[i].ref)
  }
  return picked
}
