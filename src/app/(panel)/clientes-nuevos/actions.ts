"use server"

import { refresh } from "next/cache"

import { isStepId, type Required } from "@/lib/new-clients/steps"
import { syncNewClients, type NewClientsSync } from "@/lib/new-clients/sync"
import * as write from "@/lib/new-clients/write"
import { getLezgoContact } from "@/lib/repository"
import { mexicoDay } from "@/lib/time"

type Done = { ok: true } | { ok: false; error: string }

const painted = (r: Done): Done => {
  if (r.ok) refresh()
  return r
}

/** Busca subcuentas nuevas y vuelve a leer a todos. */
export async function refreshNewClients(): Promise<NewClientsSync> {
  const result = await syncNewClients()
  refresh()
  return result
}

/** Relee a uno: cambió algo de lo que depende lo que se detecta. */
async function reread(locationId: string, r: Done): Promise<Done> {
  if (!r.ok) return r
  const result = await syncNewClients({ only: locationId })
  refresh()
  return result.ok && result.failed === 0
    ? { ok: true }
    : { ok: false, error: "Quedó guardado, pero no se pudo volver a leer. Aprieta «Revisar ahora»." }
}

export async function markStep(locationId: string, step: string, done: boolean): Promise<Done> {
  if (!isStepId(step)) return { ok: false, error: "Ese paso no existe." }
  return painted(await write.markStep(locationId, step, done))
}

export async function setSeller(locationId: string, sellerId: string | null): Promise<Done> {
  return painted(await write.setSeller(locationId, sellerId))
}

/** Del navegador solo llega el id: el nombre se lee de GHL. */
export async function addContact(locationId: string, contactId: string): Promise<Done> {
  const contact = await getLezgoContact(contactId)
  if (!contact) return { ok: false, error: "No se encontró ese contacto en Lezgo Suite." }
  return reread(
    locationId,
    await write.addContact(locationId, { id: contact.id, name: contact.name }),
  )
}

export async function removeContact(locationId: string, contactId: string): Promise<Done> {
  return reread(locationId, await write.removeContact(locationId, contactId))
}

export async function dismissNewClient(locationId: string): Promise<Done> {
  return painted(await write.dismiss(locationId))
}

/** `day` es su día 1, `YYYY-MM-DD` en hora de México. */
export async function trackLocation(locationId: string, day: string): Promise<Done> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || day > mexicoDay()) {
    return { ok: false, error: "Elige una fecha de hoy o anterior." }
  }
  // Medianoche en GMT-6 son las 06:00 UTC.
  return reread(locationId, await write.track(locationId, `${day}T06:00:00.000Z`))
}

export async function saveSettings(required: Required, operations: string[]): Promise<Done> {
  return painted(await write.saveSettings(required, operations.map(String)))
}
