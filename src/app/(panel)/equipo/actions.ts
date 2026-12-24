"use server"

import { refresh } from "next/cache"

import { syncAppointments } from "@/lib/team/appointments"
import * as write from "@/lib/team/write"

type Done = { ok: true } | { ok: false; error: string }

/** Las reglas viven en `lib/team/write.ts`, que también usa el MCP. */
const painted = <T extends { ok: boolean }>(r: T): T => {
  if (r.ok) refresh()
  return r
}

export async function createActivity(input: write.NewActivity) {
  return painted(await write.createActivity(input))
}

export async function editActivity(
  id: string,
  edit: write.ActivityEdit,
  reason?: string,
): Promise<Done> {
  return painted(await write.editActivity(id, edit, { by: "panel", reason }))
}

/** Descartar no borra: ninguna fuente la vuelve a crear. */
export async function discardActivity(id: string, discarded: boolean, reason?: string): Promise<Done> {
  return painted(await write.setDiscarded(id, discarded, { by: "panel", reason }))
}

export async function refreshAppointments() {
  return painted(await syncAppointments())
}
