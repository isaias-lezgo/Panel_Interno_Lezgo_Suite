import { NextResponse } from "next/server"

import { denyCron } from "@/lib/cron-auth"
import { syncAppointments } from "@/lib/team/appointments"

/**
 * Las citas del equipo, a diario. La llama la programación `citas-del-equipo`
 * de `vercel.json` a las 9:30 UTC, 3:30 am en México: antes de la tarea de Claude.
 */
export const maxDuration = 120

export async function GET(request: Request) {
  const denied = denyCron(request)
  if (denied) return denied
  const result = await syncAppointments()
  console.info("Citas del equipo", JSON.stringify(result))
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
