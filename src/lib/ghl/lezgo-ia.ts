import "server-only"

import { GhlClient } from "./client"
import { WHATSAPP_PROVIDER_ID } from "./lezgo-suite"
import { locationToken } from "./oauth"

/**
 * La subcuenta "Lezgo IA": un contacto por persona del padrón y las líneas de
 * WhatsApp por las que salen sus avisos. Se entra con la app OAuth.
 */
export const LEZGO_IA_LOCATION_ID =
  process.env.GHL_LEZGO_IA_LOCATION_ID || "Iad2Hfw4CyMJeWym1iqq"

/**
 * `LEZGO_IA_DELIVERY=lineas` manda cada aviso a su destinatario **real** por
 * su línea. Con cualquier otro valor todo sigue llegando al contacto de
 * pruebas.
 */
export function deliversByLine() {
  return process.env.LEZGO_IA_DELIVERY === "lineas"
}

export async function lezgoIaClient() {
  return new GhlClient(await locationToken(LEZGO_IA_LOCATION_ID), LEZGO_IA_LOCATION_ID)
}

/**
 * WhatsApp a una persona por su línea. El `{WA#N}` va siempre: sin él, GoGHL
 * elige el número. El proveedor es el de la misma app en Lezgo Suite; **falta
 * confirmar con un envío real que aquí sea el mismo**.
 */
export async function sendFromLine(instance: number, contactId: string, text: string) {
  return (await lezgoIaClient()).sendMessage({
    type: "SMS",
    contactId,
    conversationProviderId: process.env.LEZGO_IA_WHATSAPP_PROVIDER_ID || WHATSAPP_PROVIDER_ID,
    message: `{WA#${instance}} ${text}`,
  })
}

export async function sendLezgoIaEmail(contactId: string, subject: string, html: string) {
  return (await lezgoIaClient()).sendMessage({ type: "Email", contactId, subject, html })
}
