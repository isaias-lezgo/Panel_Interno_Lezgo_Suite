import "server-only"

import { and, eq } from "drizzle-orm"

import { db, schema } from "@/db"
import { GhlError } from "@/lib/ghl/client"
import { lezgoSuite, sendWhatsApp } from "@/lib/ghl/lezgo-suite"
import { whatsappNumber } from "@/lib/lezgo-ia/roster"

import { holdReason, resolveSeller } from "./seller"
import { buildSteps, dayNumber } from "./steps"
import { readSettings } from "./write"

/**
 * El envío de la alerta de 48 horas. **Apagado** hasta que Isaías lo autorice:
 * solo corre con `CLIENTES_NUEVOS_ALERTAS=1`. **Sin probar con un envío real.**
 */
export const alertsEnabled = () => process.env.CLIENTES_NUEVOS_ALERTAS === "1"

/** El contacto del vendedor en Lezgo Suite: por ahí le llega el WhatsApp. */
async function sellerContact(sellerId: string) {
  const { phone } = await lezgoSuite.getUser(sellerId)
  const number = whatsappNumber(phone)
  if (!number) return { error: "El vendedor no tiene un teléfono válido en GoHighLevel." }
  const { contacts } = await lezgoSuite.searchContacts({
    pageLimit: 2,
    filters: [{ field: "phone", operator: "eq", value: number }],
  })
  return contacts.length === 1
    ? { id: contacts[0].id }
    : { error: "El vendedor no tiene un contacto único con su teléfono en Lezgo Suite." }
}

/** Manda las que pueden salir, una vez cada una. Devuelve cuántas salieron. */
export async function sendDueAlerts(now = new Date()) {
  if (!db || !alertsEnabled()) return 0
  const table = schema.newClientAlerts
  const [settings, rows, steps] = await Promise.all([
    readSettings(),
    db
      .select()
      .from(table)
      .innerJoin(schema.newClients, eq(schema.newClients.ghlLocationId, table.ghlLocationId))
      .where(and(eq(table.status, "held"), eq(schema.newClients.status, "active"))),
    db.select().from(schema.newClientSteps),
  ])
  let sent = 0
  for (const { new_client_alerts: alert, new_clients: client } of rows) {
    const id = client.ghlLocationId
    const seller = resolveSeller(client.reading?.deal ?? null, settings.operations, client.seller)
    const list = buildSteps(
      steps.filter((s) => s.ghlLocationId === id),
      client.reading?.checks ?? null,
      settings.required,
    )
    const held = holdReason({
      enabled: true,
      seller,
      onboardingPending: list.some((s) => s.id === "onboarding" && s.state === "pending"),
      loose: client.reading?.loose.length ?? 0,
      day: dayNumber(client.startedAt!, now),
    })
    if (held || !seller.confirmed || seller.id !== alert.sellerId) continue

    const mark = (set: Partial<typeof table.$inferInsert>) =>
      db!.update(table).set(set).where(eq(table.ghlLocationId, id))
    try {
      const to = await sellerContact(seller.id)
      if (!to.id) {
        // Sigue pendiente: en cuanto se corrija el teléfono, sale.
        await mark({ error: to.error })
        continue
      }
      // Quien la aparta la manda; otra corrida a la vez ya no la encuentra en `held`.
      const claimed = await db
        .update(table)
        .set({ status: "sending", error: null })
        .where(and(eq(table.ghlLocationId, id), eq(table.status, "held")))
        .returning({ id: table.ghlLocationId })
      if (claimed.length === 0) continue
      const { messageId } = await sendWhatsApp(to.id, alert.message)
      await mark({ status: "sent", sentAt: now.toISOString(), ghlMessageId: messageId })
      sent++
    } catch (error) {
      console.error(`No salió la alerta de ${id}`, error)
      // Un 4xx dice que no salió y se reintenta. Con lo demás no se sabe: antes que repetirla, se deja.
      const rejected = error instanceof GhlError && error.status < 500
      await db
        .update(table)
        .set({
          status: rejected ? "held" : "failed",
          error: rejected ? error.message : "GoHighLevel no confirmó el envío. Revisa si le llegó.",
        })
        .where(and(eq(table.ghlLocationId, id), eq(table.status, "sending")))
    }
  }
  return sent
}
