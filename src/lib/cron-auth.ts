import "server-only"

import { timingSafeEqual } from "node:crypto"

import { NextResponse } from "next/server"

/**
 * El candado de las rutas de cron: `Authorization: Bearer $CRON_SECRET`, que
 * Vercel manda solo en sus programaciones. Devuelve la respuesta de rechazo,
 * o `null` si puede pasar. Sin la variable no pasa nadie.
 */
export function denyCron(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: "Falta CRON_SECRET." }, { status: 503 })
  const given = Buffer.from(request.headers.get("authorization") ?? "")
  const expected = Buffer.from(`Bearer ${secret}`)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 })
  }
  return null
}
