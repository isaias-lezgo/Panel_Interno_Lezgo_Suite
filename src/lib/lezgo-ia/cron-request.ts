import "server-only"

import { NextResponse } from "next/server"

import { denyCron } from "@/lib/cron-auth"

import { runAllActive } from "./run-all"
import type { Pass } from "./schedule"

/** Deja un minuto de margen para que la última subcuenta termine. */
const BUDGET_MS = 230_000

/**
 * Una llamada programada al motor de Lezgo IA. Entra con
 * `Authorization: Bearer $CRON_SECRET` —Vercel lo manda solo en sus
 * programaciones—; sin esa variable no corre nada. Las dos rutas del cron
 * (`/api/lezgo-ia/cron` y `/api/lezgo-ia/cron/rapida`) pasan por aquí.
 */
export async function handleCron(request: Request, pass: Pass) {
  const denied = denyCron(request)
  if (denied) return denied

  const result = await runAllActive({ budgetMs: BUDGET_MS, pass })
  console.info("Cron de Lezgo IA", JSON.stringify(result))
  return NextResponse.json(result)
}
