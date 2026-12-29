import { OPERACIONES_LOCATION_ID } from "@/lib/ghl/lezgo-suite"

/**
 * TEMPORAL: prueba técnica del copiloto de soporte (29 de diciembre de 2026).
 * Comprueba si GHL avisa de los mensajes de un grupo de WhatsApp en Lezgo Suite
 * Operaciones y qué trae ese aviso. Se quita al terminar la prueba.
 */

/** "Grupo de Pruebas Copiloto": sin clientes. */
export const PROBE_CONTACT_ID = "mG00tnWtlYaNhZ0sE7pf"

/** Campos cuyo valor no dice nada de una persona. De los demás solo queda el tipo. */
const SAFE = new Set([
  "type",
  "locationId",
  "contactId",
  "conversationId",
  "messageId",
  "conversationProviderId",
  "messageType",
  "messageTypeId",
  "messageTypeString",
  "direction",
  "status",
  "source",
  "contentType",
  "dateAdded",
  "timestamp",
  "userId",
])

/**
 * La forma del aviso, o `null` si no es del grupo de pruebas. **Nunca lleva el
 * texto, un nombre ni un teléfono.**
 */
export function probeShape(body: Record<string, unknown> | null) {
  if (body?.locationId !== OPERACIONES_LOCATION_ID || body.contactId !== PROBE_CONTACT_ID) return null
  const fields = Object.fromEntries(
    Object.entries(body).map(([key, value]) => [
      key,
      SAFE.has(key) ? value : Array.isArray(value) ? `array(${value.length})` : typeof value,
    ]),
  )
  const text = typeof body.body === "string" ? body.body : ""
  const first = text.split("\n")[0]
  return {
    fields,
    text: {
      length: text.length,
      hasSpeaker: /^👤\s*\S/u.test(first),
      hasSpeakerPhone: /^👤.*\(\+?\d{8,}\)\s*$/u.test(first),
      fromDevice: /Sent from another device/i.test(text),
    },
  }
}
