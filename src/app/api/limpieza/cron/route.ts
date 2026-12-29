import { NextResponse } from "next/server"

import { syncCleanup } from "@/lib/cleanup/sync"
import { denyCron } from "@/lib/cron-auth"

/**
 * La lectura diaria de Limpieza. La llama la programación
 * `limpieza-de-subcuentas` de `vercel.json` a las 10:45 UTC, 4:45 am en México.
 */
export const maxDuration = 300

export async function GET(request: Request) {
  const denied = denyCron(request)
  if (denied) return denied
  const result = await syncCleanup()
  console.info("Limpieza de subcuentas", JSON.stringify(result))
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
