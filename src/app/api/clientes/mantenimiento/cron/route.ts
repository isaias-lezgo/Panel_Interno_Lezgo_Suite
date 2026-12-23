import { NextResponse } from "next/server"

import { denyCron } from "@/lib/cron-auth"
import { syncMaintenance } from "@/lib/maintenance/sync"

/**
 * La foto diaria de Mantenimiento. La programación `mantenimiento-de-cuentas`
 * la llama a las 11:00, 11:10 y 11:20 UTC (5:00 am en México): cada llamada
 * lee solo las subcuentas que todavía no tienen foto de hoy.
 */
export const maxDuration = 300

export async function GET(request: Request) {
  const denied = denyCron(request)
  if (denied) return denied
  const result = await syncMaintenance()
  console.info("Mantenimiento de cuentas", JSON.stringify(result))
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
