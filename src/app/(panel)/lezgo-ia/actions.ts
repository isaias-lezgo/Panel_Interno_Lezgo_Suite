"use server"

import { refresh, updateTag } from "next/cache"
import { after } from "next/server"
import { eq, inArray } from "drizzle-orm"
import { z } from "zod"

import { db, schema } from "@/db"
import { saveAccountInput, type SaveAccountInput } from "@/lib/lezgo-ia/config"
import { runLezgoIa, type RunResult } from "@/lib/lezgo-ia/run"
import { assignLines, lineLoad } from "@/lib/lezgo-ia/lines"
import { buildRoster, whatsappNumber } from "@/lib/lezgo-ia/roster"
import { syncRoster, type RosterSyncResult } from "@/lib/lezgo-ia/sync-roster"
import {
  getLezgoIaData,
  getLezgoIaDelivery,
  isLezgoIaLocation,
  LEZGO_IA_TAG,
} from "@/lib/repository"

type Done = { ok: true } | { ok: false; error: string }

/**
 * Guarda la configuración de una subcuenta de un jalón: la subcuenta y sus
 * asesores en una sola transacción. Después de responder, pasa los roles a
 * los contactos de esa gente en la subcuenta Lezgo IA; al CRM del cliente no
 * le escribe nada.
 *
 * De los asesores se guarda solo a quien se sale de lo por defecto (rol
 * elegido, avisos prendidos, ajustes propios o fuera de oficina); los demás heredan y no
 * ocupan fila.
 */
export async function saveLezgoIaAccount(raw: SaveAccountInput): Promise<Done> {
  if (!db) {
    return { ok: false, error: "Sin base de datos: la configuración no se guarda en modo demo." }
  }
  const parsed = saveAccountInput.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" }
  }
  const input = parsed.data

  // Solo subcuentas enlazadas a un cliente (o la propia): el navegador no elige a cuál escribir.
  if (!(await isLezgoIaLocation(input.locationId))) {
    return { ok: false, error: "Esa subcuenta no está enlazada a ningún cliente." }
  }

  const ids = new Set(input.advisors.map((a) => a.userId))
  const badCoverage = input.advisors.find(
    (a) => a.away && a.away.coverage !== "manager" && !ids.has(a.away.coverage),
  )
  if (badCoverage) {
    return { ok: false, error: "Quien cubre la ausencia no es asesor de esta subcuenta." }
  }

  const now = new Date().toISOString()
  const custom = input.advisors.filter(
    (a) => a.role || a.alerts || Object.keys(a.settings).length > 0 || a.away,
  )

  const account = {
    status: input.status,
    settings: input.settings,
    voice: input.voice,
    stageRules: input.stageRules,
    updatedAt: now,
  }

  try {
    await db.batch([
      db
        .insert(schema.lezgoIaAccounts)
        .values({ ghlLocationId: input.locationId, ...account })
        .onConflictDoUpdate({ target: schema.lezgoIaAccounts.ghlLocationId, set: account }),
      db
        .delete(schema.lezgoIaAdvisors)
        .where(eq(schema.lezgoIaAdvisors.ghlLocationId, input.locationId)),
      ...(custom.length > 0
        ? [
            db.insert(schema.lezgoIaAdvisors).values(
              custom.map((a) => ({
                ghlLocationId: input.locationId,
                ghlUserId: a.userId,
                role: a.role,
                alerts: a.alerts,
                settings: a.settings,
                awayFrom: a.away?.from ?? null,
                awayTo: a.away?.to ?? null,
                awayCoverage: a.away?.coverage ?? null,
                updatedAt: now,
              })),
            ),
          ]
        : []),
    ])
  } catch (error) {
    console.error("No se guardó la configuración de Lezgo IA", error)
    return { ok: false, error: "No se pudo guardar. Intenta de nuevo." }
  }

  after(async () => {
    try {
      const result = await syncRoster({ subaccountId: input.locationId })
      if (!result.ok || result.failed.length > 0) {
        console.error("El rol no llegó a todos los contactos de Lezgo IA", JSON.stringify(result))
      }
    } catch (error) {
      console.error("El rol no llegó a los contactos de Lezgo IA", error)
    }
  })

  refresh()
  return { ok: true }
}

/**
 * Corre el motor de Lezgo IA sobre una subcuenta, ahora, con la
 * configuración guardada. `repeat` vuelve a mandar avisos que ya salieron:
 * sirve para probar el mismo caso con otra configuración.
 */
export async function runLezgoIaNow(
  locationId: string,
  options: { repeat?: boolean } = {},
): Promise<RunResult> {
  if (!(await isLezgoIaLocation(locationId))) {
    return { ok: false, error: "Esa subcuenta no está enlazada a ningún cliente." }
  }
  try {
    const result = await runLezgoIa(locationId, { repeat: options.repeat === true })
    // Lo que salió ya está en la bitácora: que la vista lo muestre sin recargar.
    refresh()
    return result
  } catch (error) {
    console.error("El motor de Lezgo IA falló", error)
    return { ok: false, error: "El motor falló a la mitad. Revisa la bitácora antes de repetir." }
  }
}

/**
 * Un ensayo del motor: qué diría y a quién, sin mandar ni anotar nada. Sirve
 * también en una subcuenta pausada o sin configurar.
 */
export async function rehearseLezgoIa(
  locationId: string,
  options: { everyone: boolean },
): Promise<RunResult> {
  if (!(await isLezgoIaLocation(locationId))) {
    return { ok: false, error: "Esa subcuenta no está enlazada a ningún cliente." }
  }
  try {
    return await runLezgoIa(locationId, { rehearse: { everyone: options.everyone === true } })
  } catch (error) {
    console.error("El ensayo de Lezgo IA falló", error)
    return { ok: false, error: "El ensayo falló a la mitad. No se mandó nada." }
  }
}

/** Crea y actualiza en la subcuenta Lezgo IA el contacto de cada persona del padrón. */
export async function syncRosterNow(): Promise<RosterSyncResult> {
  try {
    // Los usuarios se guardan una hora: quien aprieta espera ver al que acaba de dar de alta.
    updateTag(LEZGO_IA_TAG)
    const result = await syncRoster()
    refresh()
    return result
  } catch (error) {
    console.error("No se pasó el padrón a Lezgo IA", error)
    return { ok: false, error: "GoHighLevel no respondió. Vuelve a intentar: no se duplica a nadie." }
  }
}

const lineInput = z.object({
  instance: z.number().int().min(1, "El número en Message Hub empieza en 1").max(50),
  phone: z.string().trim().max(30),
  capacity: z.number().int().min(1, "El cupo es de al menos una persona").max(500),
  active: z.boolean(),
})

/** Agrega una línea de WhatsApp o cambia su teléfono, su cupo o si está activa. */
export async function saveLine(raw: z.input<typeof lineInput>): Promise<Done> {
  if (!db) return { ok: false, error: "Sin base de datos: no hay dónde guardar la línea." }
  const parsed = lineInput.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" }
  }
  const { instance, ...input } = parsed.data
  const phone = input.phone ? whatsappNumber(input.phone) : null
  if (input.phone && !phone) return { ok: false, error: "Ese teléfono no se entiende." }
  const row = { ...input, phone, updatedAt: new Date().toISOString() }
  try {
    await db
      .insert(schema.lezgoIaLines)
      .values({ instance, ...row })
      .onConflictDoUpdate({ target: schema.lezgoIaLines.instance, set: row })
  } catch (error) {
    console.error("No se guardó la línea de Lezgo IA", error)
    return { ok: false, error: "No se pudo guardar. Intenta de nuevo." }
  }
  refresh()
  return { ok: true }
}

const assignInput = z.object({
  userIds: z.array(z.string().min(1)).min(1).max(1000),
  /** "auto" reparte entre las que tengan lugar; `null` quita la línea. */
  line: z.union([z.literal("auto"), z.number().int(), z.null()]),
})

/**
 * Da línea a una o varias personas. Repartir (`auto`) nunca mueve a quien ya
 * tiene; cambiarla o quitarla solo pasa pidiéndolo por su nombre.
 */
export async function assignLine(
  raw: z.input<typeof assignInput>,
): Promise<{ ok: true; assigned: number; left: number } | { ok: false; error: string }> {
  const parsed = assignInput.safeParse(raw)
  if (!parsed.success) return { ok: false, error: "Datos inválidos" }
  const { userIds, line } = parsed.data
  const delivery = await getLezgoIaDelivery()
  if (!db || !delivery) return { ok: false, error: "Sin base de datos no hay líneas." }

  let changes: { ghlUserId: string; line: number | null }[]
  let left = 0
  if (line === null) {
    changes = userIds.map((ghlUserId) => ({ ghlUserId, line }))
  } else {
    const data = await getLezgoIaData()
    const ready = new Set(
      buildRoster(data.subaccounts)
        .people.filter((p) => p.issues.length === 0)
        .map((p) => p.id),
    )
    const reachable = userIds.filter(
      (id) => ready.has(id) && delivery.links.some((l) => l.ghlUserId === id),
    )
    if (reachable.length === 0) {
      return { ok: false, error: "Falta su WhatsApp o su contacto en la subcuenta Lezgo IA." }
    }
    if (line === "auto") {
      const plan = assignLines(reachable, delivery.links, delivery.lines)
      changes = plan.assigned
      left = plan.left.length
      if (changes.length === 0 && left > 0) {
        return { ok: false, error: "Ninguna línea activa tiene lugar." }
      }
    } else {
      const target = delivery.lines.find((l) => l.instance === line)
      if (!target?.active) return { ok: false, error: "Esa línea no está activa." }
      const moving = reachable.filter(
        (id) => delivery.links.find((l) => l.ghlUserId === id)?.line !== line,
      )
      if ((lineLoad(delivery.links).get(line) ?? 0) + moving.length > target.capacity) {
        return { ok: false, error: `La línea ${line} ya llenó su cupo de ${target.capacity}.` }
      }
      changes = moving.map((ghlUserId) => ({ ghlUserId, line }))
    }
  }

  const updatedAt = new Date().toISOString()
  const people = schema.lezgoIaPeople
  try {
    for (const value of new Set(changes.map((c) => c.line))) {
      const ids = changes.filter((c) => c.line === value).map((c) => c.ghlUserId)
      await db.update(people).set({ line: value, updatedAt }).where(inArray(people.ghlUserId, ids))
    }
  } catch (error) {
    console.error("No se asignó la línea de Lezgo IA", error)
    return { ok: false, error: "No se pudo guardar. Intenta de nuevo." }
  }
  refresh()
  return { ok: true, assigned: changes.length, left }
}
