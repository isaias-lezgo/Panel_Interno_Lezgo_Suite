import { NextResponse } from "next/server"

import { denyCron } from "@/lib/cron-auth"
import { syncNewClients } from "@/lib/new-clients/sync"

/**
 * Busca subcuentas nuevas y pone al día a los clientes en sus primeros días.
 * La llama la programación `clientes-nuevos` de `vercel.json` cada hora.
 */
export const maxDuration = 300

export async function GET(request: Request) {
  const denied = denyCron(request)
  if (denied) return denied
  const result = await syncNewClients()
  console.info("Clientes nuevos", JSON.stringify(result))
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
