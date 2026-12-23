import { revalidateTag } from "next/cache"
import { NextResponse } from "next/server"

import { denyCron } from "@/lib/cron-auth"
import { syncRoster } from "@/lib/lezgo-ia/sync-roster"
import { LEZGO_IA_TAG } from "@/lib/repository"

/**
 * El repaso diario del padrón: vuelve a leer los usuarios de cada subcuenta y
 * pone al día sus contactos en Lezgo IA. Recoge lo que el webhook de usuarios
 * no avisó, bajas incluidas. La llama la programación `lezgo-ia-padron` de `vercel.json` a las
 * 10:00 UTC, 4:00 am en México. No manda mensajes ni da línea.
 */
export const maxDuration = 300

export async function GET(request: Request) {
  const denied = denyCron(request)
  if (denied) return denied
  revalidateTag(LEZGO_IA_TAG, { expire: 0 })
  try {
    const result = await syncRoster()
    console.info("Padrón de Lezgo IA", JSON.stringify(result))
    const ok = result.ok && result.failed.length === 0 && result.held === 0
    return NextResponse.json(result, { status: ok ? 200 : 500 })
  } catch (error) {
    console.error("Falló el repaso del padrón de Lezgo IA", error)
    return NextResponse.json({ ok: false, error: "GHL no respondió." }, { status: 500 })
  }
}
