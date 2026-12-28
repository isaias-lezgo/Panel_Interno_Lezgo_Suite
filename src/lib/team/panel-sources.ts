import "server-only"

import { eq } from "drizzle-orm"

import { db, schema } from "@/db"
import { listImplementations, listPendings } from "@/lib/repository"
import { clip, guessKind, type Incoming } from "@/lib/team/activities"
import { clientIndex, NO_CLIENT } from "@/lib/team/clients"
import { isLeftOut, personByName } from "@/lib/team/people"
import { addDays } from "@/lib/team/week"
import { dropEvidence, saveIncoming } from "@/lib/team/write"
import { mexicoDay } from "@/lib/time"
import type { Implementation, ImplementationStage } from "@/lib/types"

/** Lo que el propio panel ya sabe: pendientes cerrados y avances de implementaciones. */

const WINDOW_DAYS = 35
const pendingRef = (id: string) => `pendiente:${id}`

/**
 * Pasa a actividades los pendientes cerrados en los últimos 35 días. Se llama al
 * abrir Equipo: si no hay nada nuevo son tres lecturas a Neon.
 */
export async function syncPendings() {
  if (!db) return
  const since = addDays(mexicoDay(), -WINDOW_DAYS)
  const [pendings, known] = await Promise.all([
    listPendings(),
    db
      .select({ ref: schema.teamActivitySources.ref })
      .from(schema.teamActivitySources)
      .where(eq(schema.teamActivitySources.source, "pendiente")),
  ])
  const saved = new Set(known.map((k) => k.ref))
  await dropEvidence(pendings.filter((p) => !p.done && saved.has(pendingRef(p.id))).map((p) => pendingRef(p.id)))

  const fresh = pendings.filter(
    (p) =>
      p.done && !isLeftOut(p.owner) && p.doneAt && mexicoDay(p.doneAt) >= since && !saved.has(pendingRef(p.id)),
  )
  if (fresh.length === 0) return
  const index = await clientIndex()
  await saveIncoming(
    fresh.map((p): Incoming => ({
      ...((p.ghlLocationId && index.byLocation(p.ghlLocationId)) || {
        ...NO_CLIENT,
        ghlLocationId: p.ghlLocationId,
        clientName: p.ghlLocationName,
      }),
      day: mexicoDay(p.doneAt!),
      person: p.owner,
      body: clip(p.body),
      kind: guessKind(p.body),
      status: "hecho",
      topic: null,
      unverified: false,
      startsAt: null,
      sources: [{ ref: pendingRef(p.id), source: "pendiente", url: "/pendientes", title: null }],
    })),
  )
}

const STAGE: Record<ImplementationStage, string> = {
  scoping: "Alcance",
  building: "Construcción",
  review: "Revisión",
  launch: "Lanzamiento",
  live: "En producción",
}

export type Advance =
  | { items: { id: string; label: string }[]; done: boolean }
  | { stage: ImplementationStage }

/**
 * Anota un avance cuando ocurre, porque el checklist no guarda cuándo se marcó
 * cada punto. Un día de avances en una implementación es una sola actividad. Un
 * fallo aquí nunca tumba el cambio que lo provocó.
 */
export async function recordAdvance(implementationId: string, advance: Advance) {
  if (!db) return
  try {
    if ("items" in advance && !advance.done) {
      await dropPoints(implementationId, advance.items.map((i) => i.id))
      return
    }
    const implementation = (await listImplementations()).find((i) => i.id === implementationId)
    if (!implementation) return
    const day = mexicoDay()
    const evidence =
      "items" in advance
        ? advance.items.map((i) => ({ ref: `avance:${implementationId}:${day}:punto:${i.id}`, title: i.label }))
        : [{ ref: `avance:${implementationId}:${day}:etapa:${advance.stage}`, title: `pasó a ${STAGE[advance.stage]}` }]
    await saveDay(implementation, day, evidence)
  } catch (error) {
    console.error("No se anotó el avance en Equipo", error)
  }
}

/** La evidencia ya anotada de una implementación, de un día o de todos. */
async function evidenceOf(implementationId: string, day?: string) {
  const rows = await db!
    .select()
    .from(schema.teamActivitySources)
    .where(eq(schema.teamActivitySources.source, "implementacion"))
  const prefix = `avance:${implementationId}:${day ? `${day}:` : ""}`
  return rows.filter((s) => s.ref.startsWith(prefix))
}

function describe(name: string, titles: string[]) {
  const shown = titles.slice(0, 4).join("; ")
  const more = titles.length - 4
  return clip(`Avance en ${name}: ${shown}${more > 0 ? ` y ${more} más` : ""}`)
}

async function saveDay(
  implementation: Implementation,
  day: string,
  evidence: { ref: string; title: string }[],
) {
  const person = personByName(implementation.owner)
  if (isLeftOut(person)) return
  const [index, before] = await Promise.all([clientIndex(), evidenceOf(implementation.id, day)])
  const all = new Map([...before, ...evidence].map((e) => [e.ref, e.title!]))
  await saveIncoming([
    {
      ...((implementation.ghlLocationId && index.byLocation(implementation.ghlLocationId)) ||
        (implementation.clientId && index.byClient(implementation.clientId)) || {
          ...NO_CLIENT,
          clientName: implementation.ghlLocationName ?? implementation.name,
        }),
      day,
      person,
      body: describe(implementation.name, [...all.values()]),
      kind: "configuracion",
      status: "hecho",
      topic: null,
      unverified: false,
      startsAt: null,
      sources: [...all].map(([ref, title]) => ({
        ref,
        source: "implementacion" as const,
        url: "/implementaciones",
        title,
      })),
    },
  ])
}

/** Desmarcar un punto quita su evidencia y, si era lo único, la actividad. */
async function dropPoints(implementationId: string, itemIds: string[]) {
  const wanted = new Set(itemIds)
  const refs = (await evidenceOf(implementationId))
    .map((s) => s.ref)
    .filter((r) => wanted.has(r.split(":").at(-1)!))
  if (refs.length === 0) return
  await dropEvidence(refs)
  for (const day of new Set(refs.map((r) => r.split(":")[2]))) {
    const left = await evidenceOf(implementationId, day)
    const implementation = left.length && (await listImplementations()).find((i) => i.id === implementationId)
    if (implementation) {
      await saveDay(implementation, day, left.map((s) => ({ ref: s.ref, title: s.title! })))
    }
  }
}
