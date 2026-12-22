import "server-only"

import { createHash, timingSafeEqual } from "node:crypto"

import { NextResponse } from "next/server"

const digest = (s: string) => createHash("sha256").update(s).digest()

/**
 * El candado del MCP: `Authorization: Bearer $PANEL_MCP_TOKEN`. Devuelve el
 * rechazo, o `null` si puede pasar. Falla cerrado, también en local: sin la
 * variable, o con una demasiado corta, no pasa nadie.
 */
export function denyMcp(request: Request) {
  const token = process.env.PANEL_MCP_TOKEN
  if (!token || token.length < 32) {
    return NextResponse.json({ error: "Falta PANEL_MCP_TOKEN." }, { status: 503 })
  }
  const given = request.headers.get("authorization") ?? ""
  if (!timingSafeEqual(digest(given), digest(`Bearer ${token}`))) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 })
  }
  return null
}
