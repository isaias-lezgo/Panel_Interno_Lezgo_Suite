/**
 * Las líneas de WhatsApp de Lezgo IA. Mandarle avisos a cientos de asesores
 * desde un mismo número es pedir que lo bloqueen: cada línea es un número
 * conectado a Message Hub en la subcuenta Lezgo IA, con un cupo de personas.
 *
 * La línea de una persona es **fija**: se elige una vez y todo le llega de
 * ahí. Nada la cambia solo. Si su línea está en pausa, su mensaje espera; no
 * sale por otra, porque para el asesor sería un número desconocido.
 */

export type Line = {
  /** El N de `{WA#N}`: el orden del número en Message Hub, desde 1. */
  instance: number
  phone: string | null
  /** Personas que caben. */
  capacity: number
  active: boolean
}

/** Una persona del padrón que ya tiene contacto en la subcuenta Lezgo IA. */
export type PersonLink = {
  ghlUserId: string
  contactId: string
  line: number | null
}

export type Route =
  | { ok: true; contactId: string; instance: number }
  | { ok: false; reason: "sin-contacto" | "sin-linea" | "linea-en-pausa" }

export const routeReasonLabel: Record<Extract<Route, { ok: false }>["reason"], string> = {
  "sin-contacto": "sin contacto en Lezgo IA",
  "sin-linea": "sin línea asignada",
  "linea-en-pausa": "su línea está en pausa",
}

/** Por dónde sale el mensaje de una persona, o por qué no sale. */
export function routeFor(link: PersonLink | undefined, lines: Line[]): Route {
  if (!link) return { ok: false, reason: "sin-contacto" }
  if (link.line === null) return { ok: false, reason: "sin-linea" }
  const line = lines.find((l) => l.instance === link.line)
  if (!line?.active) return { ok: false, reason: "linea-en-pausa" }
  return { ok: true, contactId: link.contactId, instance: line.instance }
}

/** Cuántas personas tiene cada línea. */
export function lineLoad(links: PersonLink[]) {
  const load = new Map<number, number>()
  for (const { line } of links) if (line !== null) load.set(line, (load.get(line) ?? 0) + 1)
  return load
}

/**
 * Reparte a quienes aún no tienen línea entre las activas con lugar, siempre
 * a la que va más vacía. Quien ya tiene una la conserva, y quien no cabe
 * queda en `left`.
 */
export function assignLines(userIds: string[], links: PersonLink[], lines: Line[]) {
  const byId = new Map(links.map((l) => [l.ghlUserId, l]))
  const load = lineLoad(links)
  const assigned: { ghlUserId: string; line: number }[] = []
  const left: string[] = []
  for (const id of new Set(userIds)) {
    const link = byId.get(id)
    if (link && link.line !== null) continue
    const used = (l: Line) => load.get(l.instance) ?? 0
    const [target] = lines
      .filter((l) => l.active && used(l) < l.capacity)
      .sort((a, b) => used(a) / a.capacity - used(b) / b.capacity || a.instance - b.instance)
    if (!link || !target) {
      left.push(id)
      continue
    }
    load.set(target.instance, used(target) + 1)
    assigned.push({ ghlUserId: id, line: target.instance })
  }
  return { assigned, left }
}
