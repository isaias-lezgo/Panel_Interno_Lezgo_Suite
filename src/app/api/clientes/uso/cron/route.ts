import { NextResponse } from "next/server"

import { syncUsage } from "@/lib/clients/usage-sync"
import { denyCron } from "@/lib/cron-auth"

/**
 * La foto diaria del uso de las subcuentas. La llama la programación
 * `uso-de-cuentas` de `vercel.json` a las 10:30 UTC, 4:30 am en México.
 */
export const maxDuration = 300

export async function GET(request: Request) {
  const denied = denyCron(request)
  if (denied) return denied
  const result = await syncUsage()
  console.info("Uso de cuentas", JSON.stringify(result))
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
