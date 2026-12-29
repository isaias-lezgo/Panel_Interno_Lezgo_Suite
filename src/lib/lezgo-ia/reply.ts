import "server-only"

import { ToolLoopAgent, stepCountIs } from "ai"
import { and, desc, eq } from "drizzle-orm"

import { iaRoleOf } from "@/data/lezgo-ia"
import { COPILOT_MODEL, model } from "@/lib/ai/model"
import { usageCost } from "@/lib/ai/pricing"
import { db, schema } from "@/db"
import { ghlFor } from "@/lib/ghl/for-location"
import type { GhlClient } from "@/lib/ghl/client"
import { lezgoIaClient, sendFromLine } from "@/lib/ghl/lezgo-ia"
import {
  LEZGO_SUITE_LOCATION_ID,
  lezgoSuite,
  lezgoSuiteEnabled,
  sendWhatsApp,
} from "@/lib/ghl/lezgo-suite"
import {
  getLastNotificationTo,
  getLezgoIaConfig,
  getLezgoIaData,
  getLezgoIaDelivery,
} from "@/lib/repository"

import { describeAction, isLive, writeMode, type ActionDetail } from "./actions"
import { assistantInstructions, leadScope, pendingQuestion, transcript } from "./assistant"
import { assistantTools } from "./assistant-tools"
import { resolveAdvisor } from "./config"
import { splitMessage } from "./engine"
import { routeFor } from "./lines"
import { pickLocation, standIns, type StandIn } from "./stand-in"
import { watchDays } from "./window"

/**
 * El asistente de Lezgo IA contesta lo que un asesor escribe por WhatsApp.
 * Llega aquí desde el webhook de mensajes entrantes (`/api/lezgo-ia/entrada`).
 *
 * **Solo contesta a dos**: a quien suple a alguien (`stand-in.ts`), desde la
 * subcuenta Lezgo IA, por su línea y sin poder escribir en el CRM; y al
 * contacto de pruebas (`LEZGO_IA_TEST_CONTACT_ID`), desde Lezgo Suite. Este
 * número hace de la última persona a la que el motor le escribió: su
 * subcuenta, su rol y su alcance salen del último aviso en la bitácora. Al
 * 442 931 5445 también le escriben clientes y el equipo; a nadie más se le
 * contesta.
 *
 * Del webhook solo se usa el id del contacto: la pregunta se lee de la
 * conversación en GHL, no del cuerpo de la petición.
 *
 * Lee GHL y escribe dos cosas: la respuesta por WhatsApp y dos renglones en
 * `lezgo_ia_notifications` (`question` y `reply`). El renglón de la
 * pregunta lleva el id del mensaje como llave primaria: si GHL repite el
 * webhook, el segundo intento no contesta.
 */

/** Una pregunta más vieja que esto no se contesta: es un webhook repetido o tardío. */
const MAX_AGE_MS = 15 * 60_000
/** Pasos del modelo: buscar, abrir uno o dos leads y contestar. */
const MAX_STEPS = 8

export type ReplyResult =
  | {
      ok: true
      status: "sent" | "failed" | "simulated"
      location: string
      to: string
      question: string
      answer: string
      error?: string
    }
  | { ok: false; ignored: string }

const ignored = (reason: string): ReplyResult => ({ ok: false, ignored: reason })

/** Las propuestas del asistente a esta persona que siguen esperando su sí. */
async function livingProposals(locationId: string, recipient: string, now: Date) {
  const rows = await db!
    .select({
      status: schema.lezgoIaNotifications.status,
      body: schema.lezgoIaNotifications.body,
      createdAt: schema.lezgoIaNotifications.createdAt,
    })
    .from(schema.lezgoIaNotifications)
    .where(
      and(
        eq(schema.lezgoIaNotifications.ghlLocationId, locationId),
        eq(schema.lezgoIaNotifications.recipient, recipient),
        eq(schema.lezgoIaNotifications.kind, "proposal"),
        eq(schema.lezgoIaNotifications.status, "pending"),
      ),
    )
    .orderBy(desc(schema.lezgoIaNotifications.createdAt))
    .limit(20)
  return rows
    .filter((row) => isLive(row, now.getTime()))
    .flatMap((row) => {
      try {
        const detail = JSON.parse(row.body) as ActionDetail
        return [
          {
            action: detail.action,
            opportunityId: detail.opportunityId,
            lead: detail.lead,
            summary: describeAction(detail),
          },
        ]
      } catch {
        return []
      }
    })
}

/**
 * Un renglón `usage` por llamada al modelo: tokens y su costo estimado a
 * precio de lista. De aquí sale "Gasto en Anthropic" en la vista. Si no se
 * puede anotar, la respuesta sale igual.
 */
async function recordUsage(
  common: {
    ghlLocationId: string
    runId: string
    recipient: string
    recipientName: string
    testContactId: string | null
  },
  questionId: string,
  usage: {
    inputTokens: number | undefined
    outputTokens: number | undefined
    inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number }
  },
) {
  const tokens = {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    cacheReadTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
  }
  try {
    await db!
      .insert(schema.lezgoIaNotifications)
      .values({
        ...common,
        id: `ln_use_${questionId}`,
        key: `usage:${questionId}`,
        kind: "usage",
        status: "done",
        body: JSON.stringify({
          model: COPILOT_MODEL,
          ...tokens,
          microUsd: usageCost(COPILOT_MODEL, tokens),
        }),
      })
      .onConflictDoNothing()
  } catch (error) {
    console.error("No se anotó el gasto del asistente de Lezgo IA", error)
  }
}

/**
 * Deja en Neon con qué entró el webhook de esta pregunta: la firma de GHL,
 * el secreto de la URL o los dos. Los logs de Vercel en plan Hobby duran una
 * hora; este renglón es la prueba de que la firma sola ya basta para quitar
 * el secreto de la URL. Si no se puede anotar, la respuesta sale igual.
 */
async function recordWebhookAuth(
  common: Parameters<typeof recordUsage>[0],
  questionId: string,
  auth: WebhookAuth,
) {
  try {
    await db!
      .insert(schema.lezgoIaNotifications)
      .values({
        ...common,
        id: `ln_wh_${questionId}`,
        key: "webhook:auth",
        kind: "webhook",
        status: auth.signature ? "signed" : "unsigned",
        body: JSON.stringify(auth),
      })
      .onConflictDoNothing()
  } catch (error) {
    console.error("No se anotó la firma del webhook de Lezgo IA", error)
  }
}

/** Con qué se autenticó el webhook que trajo el mensaje. */
export type WebhookAuth = { signature: boolean; secret: boolean }

/** Por dónde se platica con quien escribió: de qué subcuenta se lee y cómo se le contesta. */
type Thread = {
  client: GhlClient
  send: (text: string) => Promise<{ messageId: string }>
  /** Las subcuentas donde suple a alguien; vacío = el contacto de pruebas. */
  standIns: StandIn[]
}

async function threadOf(contactId: string): Promise<Thread | null> {
  if (contactId === process.env.LEZGO_IA_TEST_CONTACT_ID) {
    return { client: lezgoSuite, send: (text) => sendWhatsApp(contactId, text), standIns: [] }
  }
  const active = standIns()
  if (active.length === 0) return null
  const delivery = await getLezgoIaDelivery()
  const link = delivery?.links.find((l) => l.contactId === contactId)
  const mine = active.filter((s) => s.receiverId === link?.ghlUserId)
  if (!delivery || mine.length === 0) return null
  const route = routeFor(link, delivery.lines)
  if (!route.ok) return null
  return {
    client: await lezgoIaClient(),
    send: (text) => sendFromLine(route.instance, contactId, text),
    standIns: mine,
  }
}

export async function answerInbound(
  contactId: string,
  options: { simulate?: boolean; auth?: WebhookAuth } = {},
): Promise<ReplyResult> {
  const simulate = options.simulate === true
  // En la bitácora, a quién le llegó de verdad: aquí siempre es una prueba.
  const testContactId = contactId
  if (!db) return ignored("Sin base de datos.")
  if (!lezgoSuiteEnabled()) return ignored("Falta GHL_LEZGO_SUITE_TOKEN.")
  const thread = await threadOf(contactId)
  if (!thread) {
    return ignored("No es el contacto de pruebas ni suple a nadie: por ahora no se le contesta a nadie más.")
  }

  // A quién representa: el último aviso que recibió. Un suplente puede escribir antes.
  const last = await getLastNotificationTo(contactId)
  if (!last && thread.standIns.length === 0) {
    return ignored("El motor nunca le ha escrito a este contacto.")
  }

  const { conversations } = await thread.client.searchConversations({ contactId, limit: 1 })
  if (!conversations[0]) return ignored("El contacto no tiene conversación.")
  const { messages } = await thread.client.listMessages(conversations[0].id, 30)
  const question = pendingQuestion(messages.messages)
  if (!question) return ignored("Lo último del hilo es nuestro: no hay nada que contestar.")
  if (!simulate && Date.now() - Date.parse(question.at) > MAX_AGE_MS) {
    return ignored("El mensaje tiene más de 15 minutos.")
  }

  const data = await getLezgoIaData()
  const mine = data.subaccounts.filter((a) =>
    thread.standIns.some((s) => s.locationId === a.ghlLocationId),
  )
  const lastLocation = mine.some((a) => a.ghlLocationId === last?.ghlLocationId)
    ? last!.ghlLocationId
    : mine[0]?.ghlLocationId
  const locationId =
    thread.standIns.length === 0
      ? last!.ghlLocationId
      : lastLocation &&
        pickLocation({
          accounts: mine.map((a) => ({ locationId: a.ghlLocationId, name: a.name })),
          text: question.text,
          quoted: question.prompt,
          last: lastLocation,
        })
  const account = data.subaccounts.find((s) => s.ghlLocationId === locationId)
  if (data.source !== "ghl" || !locationId || !account) {
    return ignored("La subcuenta no se pudo leer de GHL.")
  }
  // Un suplente habla siempre como la persona de esa subcuenta, con su rol.
  const standIn = thread.standIns.find((s) => s.locationId === locationId)
  const persona = standIn && account.advisors.find((a) => a.id === standIn.personaId)
  if (standIn && !persona) return ignored("La persona de la simulación ya no está en esa subcuenta.")
  const who = persona
    ? { recipient: persona.id, recipientName: persona.name }
    : { recipient: last!.recipient, recipientName: last!.recipientName }
  const config = await getLezgoIaConfig(locationId, account.timezone)
  if (config.status !== "active" && !simulate) return ignored("La IA de la subcuenta no está activa.")
  const settings = resolveAdvisor(config, who.recipient).settings
  if (!settings.crmQuestions?.enabled) {
    return ignored('"Responder preguntas del asesor" está apagado.')
  }

  // Aparta la pregunta antes de gastar en el modelo: un webhook repetido se detiene aquí.
  const claimId = `ln_in_${question.id}`
  const runId = `reply_${question.id}`
  const common = {
    ghlLocationId: locationId,
    runId,
    ...who,
    testContactId,
  }
  if (!simulate) {
    const claimed = await db
      .insert(schema.lezgoIaNotifications)
      .values({
        ...common,
        id: claimId,
        key: `in:${question.id}`,
        kind: "question",
        status: "received",
        body: question.text,
      })
      .onConflictDoNothing()
      .returning({ id: schema.lezgoIaNotifications.id })
    if (claimed.length === 0) return ignored("Esa pregunta ya se contestó.")
    if (options.auth) await recordWebhookAuth(common, question.id, options.auth)
  }

  const advisor = account.advisors.find((a) => a.id === who.recipient) ?? null
  const scope = leadScope({
    recipient: who.recipient,
    // El alcance sigue al rol ante Lezgo IA, no al de GHL.
    role: advisor ? (iaRoleOf(advisor) === "manager" ? "admin" : "user") : null,
    crmScope: settings.crmScope?.option,
  })
  const now = new Date()
  // Escribir en el CRM del cliente pide el interruptor y el ajuste de la subcuenta.
  // Un suplente nunca escribe: serían cambios en los leads de un cliente a nombre de otro.
  const writes = standIn
    ? "off"
    : writeMode({
        flag: process.env.LEZGO_IA_WRITE_ACTIONS,
        internal: locationId === LEZGO_SUITE_LOCATION_ID,
        crmWrite: settings.crmWrite?.option,
      })

  const pendingProposals = writes === "confirm" ? await livingProposals(locationId, who.recipient, now) : []

  const isManager =
    who.recipient === "manager" || (persona ? iaRoleOf(persona) === "manager" : false)

  let answer: string
  try {
    const agent = new ToolLoopAgent({
      model,
      instructions: assistantInstructions({
        voice: config.voice ?? account.voice,
        subaccount: account.name,
        otherSubaccounts: mine.filter((a) => a !== account).map((a) => a.name),
        name: who.recipientName,
        isManager,
        ownOnly: scope.assignedTo !== null,
        writes,
        pendingProposals,
        watchDays: watchDays(config.settings),
        now: now.toLocaleString("es-MX", {
          timeZone: config.timezone,
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }),
        transcript: transcript(messages.messages, question.count),
      }),
      tools: assistantTools({
        client: await ghlFor(locationId),
        locationId,
        assignedTo: scope.assignedTo,
        stageName: new Map(
          account.pipelines.flatMap((p) =>
            p.stages.filter((s) => s.id).map((s) => [`${p.id}:${s.id}`, s.stage] as const),
          ),
        ),
        pipelineName: new Map(account.pipelines.map((p) => [p.id, p.name])),
        advisorName: new Map(account.advisors.map((a) => [a.id, a.name])),
        now,
        timezone: config.timezone,
        alertRecipients: isManager ? [...new Set([who.recipient, "manager"])] : [who.recipient],
        watchDays: watchDays(config.settings),
        writes:
          writes === "off"
            ? null
            : {
                mode: writes,
                runId,
                ...who,
                testContactId,
                simulate,
              },
      }),
      stopWhen: stepCountIs(MAX_STEPS),
    })
    const result = await agent.generate({ prompt: question.prompt })
    answer = result.text.trim()
    // Lo gastado se anota aunque la respuesta venga vacía: los tokens ya se cobraron.
    if (!simulate) await recordUsage(common, question.id, result.totalUsage)
    if (!answer) throw new Error("El modelo no devolvió texto.")
  } catch (error) {
    // Sin respuesta no se mandó nada: se suelta la pregunta para poder reintentar.
    console.error("El asistente de Lezgo IA no contestó", error)
    if (!simulate) {
      await db.delete(schema.lezgoIaNotifications).where(eq(schema.lezgoIaNotifications.id, claimId))
    }
    return ignored(`El modelo falló: ${error instanceof Error ? error.message : String(error)}`)
  }

  let status: "sent" | "failed" | "simulated" = "simulated"
  let ghlMessageId: string | null = null
  let failure: string | null = null
  if (!simulate) {
    try {
      for (const part of splitMessage(answer)) {
        const { messageId } = await thread.send(part)
        ghlMessageId ??= messageId
      }
      status = "sent"
    } catch (error) {
      status = "failed"
      failure = error instanceof Error ? error.message : String(error)
      console.error("Lezgo IA no mandó su respuesta", error)
    }
    await db.insert(schema.lezgoIaNotifications).values({
      ...common,
      id: `ln_out_${question.id}`,
      key: `out:${question.id}`,
      kind: "reply",
      status,
      body: answer,
      ghlMessageId,
      error: failure,
    })
  }

  return {
    ok: true,
    status,
    location: account.name,
    to: who.recipientName,
    question: question.text,
    answer,
    ...(failure ? { error: failure } : {}),
  }
}
