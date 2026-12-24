import "server-only"

import { and, desc, eq, gte, inArray, lte, or, sql, type SQL } from "drizzle-orm"

import { db, schema } from "@/db"
import { isMissingTable } from "@/lib/clients/usage-sync"
import {
  BODY_MAX,
  changedFields,
  decide,
  guessKind,
  honestStatus,
  KIND_IDS,
  pastVersions,
  patchFrom,
  STATUS_IDS,
  type ActivityFields,
  type ActivityKind,
  type ActivityStatus,
  type Incoming,
  type TeamActivity,
} from "@/lib/team/activities"
import { clientIndex, INTERNAL, NO_CLIENT, type ActivityClient } from "@/lib/team/clients"
import { isTeamPerson, type TeamPerson } from "@/lib/team/people"
import { isDay } from "@/lib/team/week"
import { mexicoDay } from "@/lib/time"

/**
 * Escribir actividades del equipo, desde la vista, las fuentes automáticas o el
 * MCP. Solo a Neon: aquí nada llega a GoHighLevel ni a un cliente.
 */

type Failed = { ok: false; error: string }

const NO_DB = "Sin base de datos: las actividades no se guardan en modo demo."
export const NO_TABLE = "Faltan las tablas de Equipo en Neon: corre drizzle/equipo.sql."
const GONE = "Esa actividad ya no existe."

const activities = schema.teamActivities
const sources = schema.teamActivitySources
const changes = schema.teamActivityChanges

const cleanText = (s: string) => s.trim().replace(/\s+/g, " ")

const guard = async <T,>(run: () => Promise<T | Failed>): Promise<T | Failed> => {
  if (!db) return { ok: false, error: NO_DB }
  try {
    return await run()
  } catch (error) {
    if (isMissingTable(error)) return { ok: false, error: NO_TABLE }
    throw error
  }
}

/** Con sus fuentes. `where` va sobre `team_activities`. */
export async function readActivities(where: SQL | undefined): Promise<TeamActivity[]> {
  const rows = await db!.select().from(activities).where(where)
  if (rows.length === 0) return []
  const found = await db!.select().from(sources).where(inArray(sources.activityId, rows.map((r) => r.id)))
  const byActivity = new Map<string, TeamActivity["sources"]>()
  for (const { activityId, ...s } of found) {
    byActivity.set(activityId, [...(byActivity.get(activityId) ?? []), s])
  }
  return rows.map((r) => ({ ...r, sources: byActivity.get(r.id) ?? [] }))
}

export const readRange = (from: string, to: string) =>
  readActivities(and(gte(activities.day, from), lte(activities.day, to)))

const isDuplicate = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false
  const { code, cause } = error as { code?: unknown; cause?: unknown }
  return code === "23505" || isDuplicate(cause)
}

export type Saved = { id: string; result: "created" | "merged" | "updated" | "unchanged" | "discarded" }

/**
 * Guarda lo que mandan las fuentes. Repetirlo no duplica: ver `decide`. Una a la
 * vez y en orden, para que dos de la misma tanda también se reconozcan.
 */
export async function saveIncoming(items: Incoming[]): Promise<Saved[]> {
  if (!db || items.length === 0) return []
  const refs = items.flatMap((i) => i.sources.map((s) => s.ref))
  const owners = await db
    .select({ id: sources.activityId })
    .from(sources)
    .where(inArray(sources.ref, refs))
  const days = [...new Set(items.map((i) => i.day))]
  // Las que alguien pasó a otra fecha también se comparan en la que tenían.
  const moved = await db
    .select({ id: changes.activityId })
    .from(changes)
    .where(and(eq(changes.action, "edit"), inArray(sql`${changes.before}->>'day'`, days)))
  const ids = [
    ...new Set([...owners, ...moved].map((o) => o.id).concat(items.flatMap((i) => i.mergeInto ?? []))),
  ]
  const existing = await readActivities(
    ids.length ? or(inArray(activities.id, ids), inArray(activities.day, days)) : inArray(activities.day, days),
  )

  const corrected = existing.filter((a) => a.edited.length > 0).map((a) => a.id)
  const past = corrected.length
    ? pastVersions(
        existing,
        await db
          .select({ activityId: changes.activityId, before: changes.before })
          .from(changes)
          .where(and(eq(changes.action, "edit"), inArray(changes.activityId, corrected)))
          .orderBy(desc(changes.createdAt)),
      )
    : []

  const today = mexicoDay()
  const out: Saved[] = []
  for (const raw of items) {
    const input = { ...raw, status: honestStatus(raw.status, raw.day, today) }
    const decision = decide(input, [...existing, ...past])

    if (decision.type === "create") {
      const { sources: evidence, mergeInto, ...fields } = input
      void mergeInto
      const row: TeamActivity = {
        ...fields,
        id: `ta_${crypto.randomUUID()}`,
        edited: [],
        discardedAt: null,
        sources: evidence,
      }
      const { sources: rows, ...activity } = row
      try {
        await db.batch([
          db.insert(activities).values(activity),
          db.insert(sources).values(rows.map((s) => ({ ...s, activityId: row.id }))),
        ])
      } catch (error) {
        // Otra lectura al mismo tiempo la guardó primero: no hay nada que hacer.
        if (!isDuplicate(error)) throw error
        continue
      }
      existing.push(row)
      out.push({ id: row.id, result: "created" })
      continue
    }

    const current = existing.find((a) => a.id === decision.id)!
    const known = new Map(current.sources.map((s) => [s.ref, s]))
    const fresh = input.sources.filter((s) => !known.has(s.ref))
    if (fresh.length > 0) {
      await db
        .insert(sources)
        .values(fresh.map((s) => ({ ...s, activityId: current.id })))
        .onConflictDoNothing()
      current.sources.push(...fresh)
    }
    if (decision.type === "ignore") {
      out.push({ id: current.id, result: "discarded" })
      continue
    }
    const patch = patchFrom(current, input, decision.type)
    if (Object.keys(patch).length > 0) {
      await db.update(activities).set(patch).where(eq(activities.id, current.id))
      Object.assign(current, patch)
    }
    out.push({
      id: current.id,
      result:
        decision.type === "merge" ? "merged" : Object.keys(patch).length > 0 ? "updated" : "unchanged",
    })
  }
  return out
}

/**
 * Quita lo que una fuente ya no sostiene: un pendiente que se reabrió, un punto
 * que se desmarcó, una cita que se canceló. Nunca toca lo que una persona
 * corrigió o descartó, ni lo que también sale de otra fuente.
 */
export async function dropEvidence(refs: string[]) {
  if (!db || refs.length === 0) return
  const owners = await db.select().from(sources).where(inArray(sources.ref, refs))
  if (owners.length === 0) return
  const gone = new Set(refs)
  const found = await readActivities(inArray(activities.id, [...new Set(owners.map((o) => o.activityId))]))
  for (const a of found) {
    if (a.discardedAt || a.edited.length > 0) continue
    const left = a.sources.filter((s) => !gone.has(s.ref))
    if (left.length === 0) await db.delete(activities).where(eq(activities.id, a.id))
    else {
      await db.delete(sources).where(
        inArray(sources.ref, a.sources.filter((s) => gone.has(s.ref)).map((s) => s.ref)),
      )
    }
  }
}

/** Cómo llega el cliente desde el selector o el MCP. */
export type ClientChoice =
  | { type: "none" }
  | { type: "internal" }
  | { type: "location" | "client" | "name"; value: string }

export async function resolveChoice(choice: ClientChoice): Promise<ActivityClient | Failed> {
  if (choice.type === "none") return NO_CLIENT
  if (choice.type === "internal") return INTERNAL
  const index = await clientIndex()
  const found =
    choice.type === "location"
      ? index.byLocation(choice.value)
      : choice.type === "client"
        ? index.byClient(choice.value)
        : index.byName(choice.value)
  return found ?? { ok: false, error: "Ese cliente ya no está en el panel." }
}

function checkBody(body: string): Failed | null {
  if (!body) return { ok: false, error: "Escribe qué se hizo." }
  if (body.length > BODY_MAX) {
    return { ok: false, error: `Resúmelo: pasa de ${BODY_MAX} caracteres.` }
  }
  return null
}

export type NewActivity = {
  body: string
  person: TeamPerson
  client: ClientChoice
  day: string
  status: ActivityStatus
  /** Sin él se propone uno por sus palabras. */
  kind?: ActivityKind
}

/** La captura manual. Si ya estaba, se junta y se avisa. */
export const createActivity = (input: NewActivity) =>
  guard(async (): Promise<{ ok: true; id: string; merged: boolean } | Failed> => {
    const body = cleanText(input.body)
    const bad = checkBody(body)
    if (bad) return bad
    if (!isTeamPerson(input.person)) return { ok: false, error: "Esa persona no está en el equipo." }
    if (!isDay(input.day)) return { ok: false, error: "Fecha inválida." }
    if (!STATUS_IDS.includes(input.status)) return { ok: false, error: "Estado inválido." }
    if (input.kind && !KIND_IDS.includes(input.kind)) return { ok: false, error: "Tipo inválido." }
    const client = await resolveChoice(input.client)
    if ("ok" in client) return client

    const incoming: Incoming = {
      ...client,
      day: input.day,
      person: input.person,
      body,
      kind: input.kind ?? guessKind(body),
      status: input.status,
      topic: null,
      unverified: false,
      startsAt: null,
      sources: [{ ref: `manual:${crypto.randomUUID()}`, source: "manual", url: null, title: null }],
    }
    const [saved] = await saveIncoming([incoming])
    if (saved?.result !== "discarded") return { ok: true, id: saved.id, merged: saved.result === "merged" }
    // Alguien la escribió a propósito: vuelve a contar aunque se hubiera descartado.
    const restored = await setDiscarded(saved.id, false, { by: "panel" })
    return restored.ok ? { ok: true, id: saved.id, merged: true } : restored
  })

type Author = { by: "panel" | "claude"; reason?: string }

export type ActivityEdit = Partial<
  Pick<ActivityFields, "day" | "person" | "body" | "kind" | "status" | "topic" | "unverified">
> & { client?: ClientChoice }

export const editActivity = (id: string, edit: ActivityEdit, author: Author) =>
  guard(async (): Promise<{ ok: true } | Failed> => {
    const [current] = await readActivities(eq(activities.id, id))
    if (!current) return { ok: false, error: GONE }

    const { client, ...rest } = edit
    const next: Partial<ActivityFields> = { ...rest }
    if (next.body !== undefined) {
      next.body = cleanText(next.body)
      const bad = checkBody(next.body)
      if (bad) return bad
    }
    if (next.person !== undefined && next.person !== null && !isTeamPerson(next.person)) {
      return { ok: false, error: "Esa persona no está en el equipo." }
    }
    if (next.day !== undefined && !isDay(next.day)) return { ok: false, error: "Fecha inválida." }
    if (next.kind !== undefined && !KIND_IDS.includes(next.kind)) return { ok: false, error: "Tipo inválido." }
    if (next.status !== undefined && !STATUS_IDS.includes(next.status)) {
      return { ok: false, error: "Estado inválido." }
    }
    if (next.topic) next.topic = cleanText(next.topic).slice(0, 60)
    if (honestStatus(next.status ?? current.status, next.day ?? current.day, mexicoDay()) !== (next.status ?? current.status)) {
      return { ok: false, error: "Con fecha futura solo puede ir como pendiente." }
    }
    if (client) {
      const resolved = await resolveChoice(client)
      if ("ok" in resolved) return resolved
      Object.assign(next, resolved)
    }

    const changed = changedFields(current, next)
    if (changed.length === 0) return { ok: true }
    const pick = (from: Partial<ActivityFields>) =>
      Object.fromEntries(changed.map((f) => [f, from[f]])) as Partial<ActivityFields>
    // Ponerle tema es clasificar, no corregir: no bloquea nada ni es un ejemplo.
    const onlyTopic = author.by === "claude" && changed.every((f) => f === "topic")
    const update = db!
      .update(activities)
      .set({
        ...pick(next),
        ...(onlyTopic ? {} : { edited: [...new Set([...current.edited, ...changed])] }),
      })
      .where(eq(activities.id, id))
    if (onlyTopic) await update
    else {
      await db!.batch([
        update,
        db!.insert(changes).values({
          id: `tc_${crypto.randomUUID()}`,
          activityId: id,
          action: "edit",
          by: author.by,
          before: pick(current),
          after: pick(next),
          reason: author.reason?.trim() || null,
        }),
      ])
    }
    return { ok: true }
  })

export const setDiscarded = (id: string, discarded: boolean, author: Author) =>
  guard(async (): Promise<{ ok: true } | Failed> => {
    const [current] = await readActivities(eq(activities.id, id))
    if (!current) return { ok: false, error: GONE }
    if (Boolean(current.discardedAt) === discarded) return { ok: true }
    const { day, person, clientName, body, kind, status } = current
    await db!.batch([
      db!
        .update(activities)
        .set({ discardedAt: discarded ? new Date().toISOString() : null })
        .where(eq(activities.id, id)),
      db!.insert(changes).values({
        id: `tc_${crypto.randomUUID()}`,
        activityId: id,
        action: discarded ? "discard" : "restore",
        by: author.by,
        before: { day, person, clientName, body, kind, status },
        after: {},
        reason: author.reason?.trim() || null,
      }),
    ])
    return { ok: true }
  })
