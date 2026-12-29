import { iaRoleOf, type Advisor, type Pipeline, type Voice } from "@/data/lezgo-ia"

import {
  idleMs,
  resolveAdvisor,
  shouldNotify,
  stageRuleFor,
  type AccountConfig,
  type NotifyDecision,
} from "./config"

/**
 * El motor de Lezgo IA, en dos pasos sin red ni base de datos:
 *
 * 1. `detectAlerts` mira las oportunidades abiertas y las citas por venir, y
 *    decide qué amerita un aviso y para quién (el asesor asignado o "manager").
 * 2. `planDeliveries` pasa cada aviso por `shouldNotify` —IA activa, avisos
 *    del asesor, el ajuste, fuera de oficina, días y horario— y junta lo
 *    que sí sale en un mensaje por persona.
 *
 * Quién lee GHL, quién manda y quién guarda está en `run.ts`. Aquí todo es
 * determinista: mismas entradas, mismos avisos.
 */

/* ------------------------------------------------------------------ tipos */

export type EngineOpportunity = {
  id: string
  name: string
  contactName: string
  /** Dos oportunidades del mismo contacto comparten conversación. */
  contactId: string | null
  pipelineId: string
  stageId: string
  assignedTo: string | null
  createdAt: string
  lastStageChangeAt: string | null
  /** `null` = el contacto no tiene conversación en GHL. */
  conversation: {
    lastMessageAt: string
    lastDirection: "inbound" | "outbound"
    /**
     * Lo que el lead escribió y nadie ha contestado. Solo se busca cuando lo
     * último del hilo es suyo y tiene menos de un día.
     */
    reply?: LeadReply | null
  } | null
  /**
   * Primer mensaje de salida después de que entró el lead. Solo se busca en
   * leads de menos de un día; `undefined` = no se buscó.
   */
  firstContactAt?: string | null
}

/** Lo último que escribió el lead, con lo que tardó en contestarnos. */
export type LeadReply = {
  text: string
  /** Del último mensaje nuestro a su respuesta. `null` = escribió sin que le escribieran. */
  replyMs: number | null
}

/** Una cita por venir en el calendario de la subcuenta. */
export type EngineAppointment = {
  id: string
  title: string
  /** Instante de inicio, con su zona. */
  startTime: string
  /** Id de GHL del asesor que la atiende. */
  assignedTo: string | null
  leadName: string | null
  address: string | null
}

export type AlertKind =
  | "newLeadUntouched"
  | "hotLead"
  | "visitReminder"
  | "abandonedLead"
  | "suggestLost"
  | "stageIdle"
  | "dailySummary"
  | "teamFollowUp"

export type Alert = {
  /** Identifica el aviso entre corridas: lo que ya salió no se repite. */
  key: string
  kind: AlertKind
  /** El ajuste del que cuelga; `null` en las reglas por etapa. */
  settingId: string | null
  /** Id de GHL del asesor, o "manager". */
  userId: string
  line: string
  /** La oportunidad de la que habla; el resumen del día no tiene. */
  opportunityId?: string
}

/** Oportunidades de las que se avisa por corrida. Las demás, en la siguiente. */
export const MAX_FLAGGED = 50
/** Oportunidades abiertas que se leen por corrida (páginas de 100). */
export const MAX_READ = 500

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const alertKindLabel: Record<AlertKind, string> = {
  newLeadUntouched: "Lead nuevo sin primer contacto",
  hotLead: "Leads calientes",
  visitReminder: "Visitas por venir",
  abandonedLead: "Leads que dejaron de contestar",
  suggestLost: "Propuestos para perdido",
  stageIdle: "Sin movimiento en su etapa",
  dailySummary: "Resumen del día",
  teamFollowUp: "Seguimiento del equipo",
}

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** Letras del nombre de un lead en un renglón: hay contactos que se llaman como un anuncio. */
const MAX_NAME = 40

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`

/** "BEGOÑA NIEMBRO" → "Begoña"; con dos del mismo nombre, también el apellido. */
function shortNames(advisors: Advisor[]) {
  const words = (name: string) =>
    name
      .trim()
      .split(/\s+/)
      .map((w) => (w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w))
  const firsts = advisors.map((a) => words(a.name)[0])
  return new Map(
    advisors.map((a, i) => {
      const repeated = firsts.filter((f) => f === firsts[i]).length > 1
      return [a.id, words(a.name).slice(0, repeated ? 2 : 1).join(" ")] as const
    }),
  )
}

/** 45 min, 3 h, 6 días. */
export function elapsed(ms: number) {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / MIN))} min`
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h`
  const days = Math.floor(ms / DAY)
  return days === 1 ? "1 día" : `${days} días`
}

/* -------------------------------------------------------- leads calientes */

/** Un lead que contesta en menos de esto está pendiente del teléfono. */
export const FAST_REPLY_MS = 10 * MIN

const CREDIT = /\b(creditos?|infonavit|fovissste|hipotecas?|hipotecario|financiamiento|enganche|mensualidad(es)?|precalificacion)\b/
const VISIT = /\b(visita(r|rla|rlo)?|verl[ao]s?|conocerl[ao]s?|conocer (el|la|los|las)|recorrido|agendar|cita|mostrar(me)?|cuando puedo (ir|pasar|verl[ao]))\b/

/**
 * De los mensajes de una conversación (del más reciente al más viejo), lo
 * que el lead escribió al final sin que nadie le conteste. `null` si lo
 * último es nuestro. La actividad que GHL anota como mensaje no cuenta.
 */
export function leadReply(
  messages: {
    direction: "inbound" | "outbound"
    dateAdded: string
    body?: string
    messageType?: string
  }[],
): LeadReply | null {
  const real = messages.filter((m) => !m.messageType?.startsWith("TYPE_ACTIVITY"))
  const run: typeof real = []
  for (const m of real) {
    if (m.direction !== "inbound") break
    run.push(m)
  }
  if (run.length === 0) return null
  const before = real[run.length]
  const first = run[run.length - 1]
  return {
    text: [...run]
      .reverse()
      .map((m) => m.body ?? "")
      .join("\n")
      .slice(0, 1_000),
    replyMs: before ? Math.max(0, Date.parse(first.dateAdded) - Date.parse(before.dateAdded)) : null,
  }
}

/**
 * Por qué este lead está caliente: contestó rápido, pregunta por crédito o
 * pide ver la propiedad. Vacío = no hay señal. Son palabras, no un modelo:
 * mismas entradas, mismas señales, sin gastar tokens.
 */
export function hotSignals(reply: LeadReply): string[] {
  const text = reply.text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
  return [
    ...(reply.replyMs !== null && reply.replyMs <= FAST_REPLY_MS
      ? [`contestó en ${elapsed(reply.replyMs)}`]
      : []),
    ...(CREDIT.test(text) ? ["pregunta por crédito"] : []),
    ...(VISIT.test(text) ? ["pide visita"] : []),
  ]
}

/* -------------------------------------------------------------- detección */

/**
 * Qué amerita aviso ahora. Las reglas:
 * - **Lead nuevo sin primer contacto**: entró hace más de lo configurado y
 *   menos de un día, y nadie le ha escrito.
 * - **Lead que dejó de contestar**: el último mensaje es nuestro y lleva más
 *   de lo configurado sin respuesta. Pasado el umbral de "Sugerir mover a
 *   perdido" (si está prendido), se propone perderlo en su lugar.
 * - **Lead caliente**: lo último del hilo es del lead, tiene menos de un
 *   día y trae una señal (`hotSignals`). Se avisa una vez por mensaje.
 * - **Etapa sin movimiento**: lleva en su etapa más de lo que tolera la
 *   regla de esa etapa; la acción de la regla dice a quién y qué proponer.
 * - **Visita por venir**: una cita del calendario que empieza dentro de lo
 *   que pide "Recordatorio de visita" (1 h, 3 h o un día antes).
 * - **Resumen del día** al gerente, pasada la hora configurada.
 * Un lead sin asignar se le avisa al gerente. Un contacto con dos
 * oportunidades tiene una sola conversación: lo que sale de ella —lead
 * nuevo, sin contestar, perdido— se dice una vez, no una por oportunidad.
 */
export function detectAlerts(input: {
  now: Date
  account: AccountConfig
  pipelines: Pipeline[]
  advisors: Advisor[]
  opportunities: EngineOpportunity[]
  /** Las citas por venir. Sin esto no hay recordatorios ni se cuentan en el resumen. */
  appointments?: EngineAppointment[]
}): Alert[] {
  const { now, account, pipelines, opportunities } = input
  const told = new Set<string>()
  const advisorName = new Map(input.advisors.map((a) => [a.id, a.name]))
  const at = now.getTime()
  const stageName = new Map(
    pipelines.flatMap((p) =>
      p.stages.filter((s) => s.id).map((s) => [`${p.id}:${s.id}`, s.stage] as const),
    ),
  )
  const alerts: Alert[] = []

  for (const opp of opportunities) {
    const owner = opp.assignedTo ?? "manager"
    const lead = clip(opp.contactName, MAX_NAME)
    const who = opp.assignedTo ? lead : `${lead} ${UNASSIGNED}`
    const settings = resolveAdvisor(account, owner).settings
    const option = (id: string, fallback: number) =>
      Number(settings[id]?.option ?? fallback) || fallback
    /** Verdadero la primera vez que este contacto da este aviso a esta persona. */
    const once = (topic: string) => {
      const key = `${topic}:${opp.contactId ?? opp.id}:${owner}`
      if (told.has(key)) return false
      told.add(key)
      return true
    }

    // Lead nuevo sin primer contacto.
    const age = at - Date.parse(opp.createdAt)
    if (
      opp.firstContactAt === null &&
      age >= option("newLeadUntouched", 30) * MIN &&
      age < DAY &&
      once("new")
    ) {
      alerts.push({
        key: `new:${opp.id}`,
        kind: "newLeadUntouched",
        settingId: "newLeadUntouched",
        userId: owner,
        line: `${who}: entró hace ${elapsed(age)}`,
        opportunityId: opp.id,
      })
    }

    // Lead que dejó de contestar, o propuesta de perdido.
    const conv = opp.conversation
    if (conv?.lastDirection === "outbound") {
      const silence = at - Date.parse(conv.lastMessageAt)
      const lost =
        settings.suggestLost?.enabled === true && silence >= option("suggestLost", 7) * DAY
      const abandoned = !lost && silence >= option("abandonedLead", 48) * HOUR
      // El encabezado del bloque ya dice qué se propone: el renglón no lo repite.
      if ((lost || abandoned) && once("silence")) {
        alerts.push({
          key: `${lost ? "lost" : "abandoned"}:${opp.id}:${conv.lastMessageAt}`,
          kind: lost ? "suggestLost" : "abandonedLead",
          settingId: lost ? "suggestLost" : "abandonedLead",
          userId: owner,
          line: `${who}: ${elapsed(silence)} sin contestar`,
          opportunityId: opp.id,
        })
      }
    }

    // Lead caliente: escribió hace poco, nadie le contesta y hay señal.
    if (conv?.lastDirection === "inbound" && conv.reply) {
      const waiting = at - Date.parse(conv.lastMessageAt)
      const signals = hotSignals(conv.reply)
      if (waiting < DAY && signals.length > 0 && once("hot")) {
        alerts.push({
          key: `hot:${opp.id}:${conv.lastMessageAt}`,
          kind: "hotLead",
          settingId: "hotLeads",
          userId: owner,
          line: `${who}: ${signals.join(", ")}. Espera respuesta hace ${elapsed(waiting)}`,
          opportunityId: opp.id,
        })
      }
    }

    // Etapa sin movimiento.
    const rule = stageRuleFor(account, opp.pipelineId, opp.stageId)
    const tolerance = idleMs(rule.idle)
    const since = opp.lastStageChangeAt ?? opp.createdAt
    const still = at - Date.parse(since)
    if (tolerance !== null && still >= tolerance) {
      const stage = stageName.get(`${opp.pipelineId}:${opp.stageId}`) ?? "su etapa"
      const base = `${who}: ${elapsed(still)} en ${stage}`
      const line =
        rule.action === "manager"
          ? `${base}. Asesor: ${opp.assignedTo ? (advisorName.get(opp.assignedTo) ?? "otro usuario") : "nadie"}`
          : rule.action === "task"
          ? `${base}. Agenda una tarea de seguimiento.`
          : rule.action === "lost"
            ? `${base}. ¿Lo pasamos a perdido?`
            : base
      alerts.push({
        key: `stage:${opp.id}:${opp.stageId}:${since}`,
        kind: "stageIdle",
        settingId: null,
        userId: rule.action === "manager" ? "manager" : owner,
        line,
        opportunityId: opp.id,
      })
    }
  }

  // Visitas por venir.
  const today = localTime(now, account.timezone).date
  const tomorrow = localTime(new Date(at + DAY), account.timezone).date
  for (const visit of input.appointments ?? []) {
    const owner = visit.assignedTo ?? "manager"
    const ahead = idleMs(resolveAdvisor(account, owner).settings.appointmentReminder?.option ?? "3h")
    const until = Date.parse(visit.startTime) - at
    if (ahead === null || Number.isNaN(until) || until <= 0 || until > ahead) continue
    const local = localTime(new Date(visit.startTime), account.timezone)
    const day =
      local.date === today
        ? "Hoy"
        : local.date === tomorrow
          ? "Mañana"
          : `${local.date.slice(8)}/${local.date.slice(5, 7)}`
    const title = visit.title.trim() || "Cita"
    // El título de una cita de GHL suele traer ya el nombre del lead.
    const leadName =
      visit.leadName && !title.toLowerCase().includes(visit.leadName.toLowerCase())
        ? visit.leadName
        : null
    const where = visit.address?.trim().slice(0, 80) || null
    alerts.push({
      key: `visit:${visit.id}:${visit.startTime}`,
      kind: "visitReminder",
      settingId: "appointmentReminder",
      userId: owner,
      line: [`${day} ${local.time}`, title, leadName, where, visit.assignedTo ? null : "sin asignar"]
        .filter(Boolean)
        .join(" · "),
    })
  }

  const summary = dailySummary({
    now,
    account,
    advisors: input.advisors,
    opportunities,
    alerts,
    visitsToday: input.appointments?.filter(
      (v) => localTime(new Date(v.startTime), account.timezone).date === today,
    ).length,
  })
  if (summary) alerts.push(summary)
  return alerts
}

/** Hora y fecha locales de la subcuenta, como "09:30" y "2026-10-18". */
function localTime(at: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ""
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  }
}

/** Leads que el resumen nombra; de los demás dice cuántos son. */
const MAX_URGENT = 3

/**
 * El resumen del gerente, para leerse de un vistazo: cuántos entraron, los
 * leads que no pueden esperar —calientes y nuevos sin contacto— con su
 * asesor, y el resto en un renglón. Los que no tienen asesor no se nombran
 * aquí: le llegan al gerente en su propio bloque.
 */
function dailySummary(input: {
  now: Date
  account: AccountConfig
  advisors: Advisor[]
  opportunities: EngineOpportunity[]
  alerts: Alert[]
  /** Citas que faltan hoy; `undefined` = no se leyó el calendario. */
  visitsToday?: number
}): Alert | null {
  const { now, account, opportunities, alerts } = input
  const setting = resolveAdvisor(account, "manager").settings.dailySummary
  const local = localTime(now, account.timezone)
  if (!setting?.enabled || local.time < (setting.option ?? "09:00")) return null

  const fresh = opportunities.filter((o) => now.getTime() - Date.parse(o.createdAt) < DAY).length
  const nameOf = shortNames(input.advisors)
  const urgent = (["hotLead", "newLeadUntouched"] as const)
    .flatMap((kind) => alerts.filter((a) => a.kind === kind && a.userId !== "manager"))
    .slice(0, MAX_URGENT)
  const left = (...kinds: AlertKind[]) =>
    alerts.filter((a) => kinds.includes(a.kind) && !urgent.includes(a)).length
  // Los urgentes sin asesor ya van con nombre en su bloque.
  const assigned = (kind: AlertKind) =>
    left(kind) - alerts.filter((a) => a.kind === kind && a.userId === "manager").length
  const visits = input.visitsToday ?? 0
  // Solo lo que hay: una lista de ceros es lo que enseña a no leer el resumen.
  const rest = (
    [
      [assigned("hotLead"), "lead caliente esperando respuesta", "leads calientes esperando respuesta"],
      [assigned("newLeadUntouched"), "lead nuevo sin primer contacto", "leads nuevos sin primer contacto"],
      [left("abandonedLead", "suggestLost"), "lead sin contestar", "leads sin contestar"],
      [left("stageIdle"), "oportunidad sin movimiento", "oportunidades sin movimiento"],
      [visits, "visita hoy", "visitas hoy"],
    ] as const
  ).flatMap(([n, one, many]) => (n > 0 ? [plural(n, one, many)] : []))

  const lines = [
    ...(fresh > 0 ? [`${plural(fresh, "lead nuevo", "leads nuevos")} en las últimas 24 h`] : []),
    ...urgent.map((a) => {
      const what = a.kind === "newLeadUntouched" ? `${a.line}, nadie le ha escrito` : a.line
      return `• ${what} (${nameOf.get(a.userId) ?? "otro usuario"})`
    }),
    ...(rest.length > 0
      ? [`${urgent.length > 0 ? "Además" : "Hay"}: ${new Intl.ListFormat("es").format(rest)}`]
      : urgent.length === 0
        ? ["Ningún lead pide atención"]
        : []),
    // Si ni el periodo cupo en la corrida, los números son de una parte.
    ...(opportunities.length >= MAX_READ ? [`Revisé las ${MAX_READ} oportunidades más nuevas`] : []),
  ]
  return {
    key: `summary:${local.date}`,
    kind: "dailySummary",
    settingId: "dailySummary",
    userId: "manager",
    line: lines.join("\n"),
  }
}

/* ------------------------------------------------- seguimiento del equipo */

/** Con menos leads sin atender que esto, no se le dice al gerente. */
export const MIN_NEGLECTED = 3
/** Asesores que se nombran en un aviso; de los demás se dice cuántos son. */
const MAX_NAMED = 3
/** Tiempo que tiene el asesor para reaccionar antes de contarle al gerente. */
const GRACE_MS = DAY
/** Lo que es seguimiento pendiente del asesor. */
const NEGLECT_KINDS: AlertKind[] = ["newLeadUntouched", "abandonedLead", "suggestLost", "stageIdle"]

/**
 * Lo que el gerente necesita saber de su equipo: qué asesor no está dando
 * seguimiento y qué pedirle. Cuenta un lead cuando el motor lo **sigue**
 * detectando y al asesor se le avisó hace más de un día —la llave de un aviso
 * cambia en cuanto alguien atiende al lead, así que seguir igual es no haber
 * hecho nada—, o cuando el asesor tiene los avisos apagados y nadie se lo ha
 * dicho. Un aviso al día, a la hora del resumen, con quien más tiene primero.
 */
export function teamFollowUp(input: {
  now: Date
  account: AccountConfig
  advisors: Advisor[]
  alerts: Alert[]
  /** Llave → cuándo salió por primera vez. */
  sentAt: Map<string, string>
}): Alert | null {
  const { now, account } = input
  const settings = resolveAdvisor(account, "manager").settings
  const local = localTime(now, account.timezone)
  if (!settings.teamFollowUp?.enabled || local.time < (settings.dailySummary?.option ?? "09:00")) {
    return null
  }

  const nameOf = shortNames(input.advisors)
  const team = input.advisors
    .filter((a) => iaRoleOf(a) === "advisor")
    .flatMap((advisor) => {
      const own = resolveAdvisor(account, advisor.id)
      const away = own.away && own.away.from <= local.date && local.date <= own.away.to
      if (away) return []
      const leads = new Set<string>()
      for (const alert of input.alerts) {
        if (alert.userId !== advisor.id || !alert.opportunityId) continue
        if (!NEGLECT_KINDS.includes(alert.kind)) continue
        const sent = input.sentAt.get(alert.key)
        const ignored = sent !== undefined && now.getTime() - Date.parse(sent) >= GRACE_MS
        if (ignored || !own.alerts) leads.add(alert.opportunityId)
      }
      return leads.size < MIN_NEGLECTED
        ? []
        : [{ name: nameOf.get(advisor.id)!, told: own.alerts, leads: leads.size }]
    })
    .sort((a, b) => b.leads - a.leads)
  if (team.length === 0) return null

  const usted = account.voice?.formality === "usted"
  const named = team.slice(0, MAX_NAMED)
  const list = new Intl.ListFormat("es")
  const who = named.map(({ name, leads }, i) => `${name} (${i === 0 ? `${leads} leads` : leads})`)
  if (team.length > MAX_NAMED) {
    who.push(plural(team.length - MAX_NAMED, "asesor más", "asesores más"))
  }
  // Por qué siguen así: a unos ya se les dijo y a otros no se les puede decir.
  const told = named.filter((a) => a.told).map((a) => a.name)
  const muted = named.filter((a) => !a.told).map((a) => a.name)
  const lines = [
    `${list.format(who)} sin dar seguimiento.`,
    ...(told.length > 0 ? [`Ya le avisé a ${list.format(told)}.`] : []),
    ...(muted.length > 0
      ? [`Con los avisos apagados: ${told.length === 0 && muted.length > 1 ? "todos" : list.format(muted)}.`]
      : []),
    `${usted ? "Empiece" : "Empieza"} por ${team[0].name}: ${usted ? "pídale" : "pídele"} que hoy les escriba o los marque como perdidos.`,
  ]
  return {
    key: `team:${local.date}`,
    kind: "teamFollowUp",
    settingId: "teamFollowUp",
    userId: "manager",
    line: lines.join("\n"),
  }
}

/* ---------------------------------------------------------------- entrega */

export type Recipient = {
  /** Id de GHL, o "manager". */
  id: string
  name: string
  role: "asesor" | "admin" | "gerente"
  /** Para "manager": los gerentes de la subcuenta. */
  members: string[]
}

export type Delivery = {
  recipient: Recipient
  alerts: Alert[]
  /** Oportunidades suyas que no entraron por el tope de la corrida. */
  more: number
}

export type DeliveryPlan = {
  deliveries: Delivery[]
  /** Fuera de horario o día no laborable: se vuelven a intentar en la siguiente corrida. */
  deferred: DeliveryPlan["skipped"]
  /** Descartados, con su razón. */
  skipped: { alert: Alert; reason: Exclude<NotifyDecision, { send: true }>["reason"] }[]
  /** Ya salieron en una corrida anterior. */
  alreadySent: number
  /** Oportunidades que quedan para la siguiente corrida por el tope. */
  held: number
}

/**
 * Pasa cada aviso por `shouldNotify` y junta los que salen por destinatario.
 * "manager" son los gerentes de la subcuenta (`iaRoleOf`: el rol elegido en
 * el panel o, sin él, los admins de GHL); sin gerentes, no hay a quién.
 *
 * Una corrida avisa de `maxOpportunities` oportunidades a lo sumo, lo más
 * urgente primero. Las demás no se mandan ni se anotan: como no quedan
 * `sent`, entran solas en la siguiente corrida.
 */
export function planDeliveries(input: {
  alerts: Alert[]
  account: AccountConfig
  advisors: Advisor[]
  at: Date
  sentKeys: Set<string>
  maxOpportunities?: number
}): DeliveryPlan {
  const max = input.maxOpportunities ?? MAX_FLAGGED
  const { account, advisors, at, sentKeys } = input
  const byId = new Map(advisors.map((a) => [a.id, a]))
  const admins = advisors.filter((a) => iaRoleOf(a) === "manager")
  const plan: DeliveryPlan = { deliveries: [], deferred: [], skipped: [], alreadySent: 0, held: 0 }
  const grouped = new Map<string, Delivery>()
  const flagged = new Set<string>()
  const held = new Map<string, Set<string>>()
  // Por urgencia: si no cabe todo, lo que se queda fuera es lo que más aguanta.
  const byUrgency = [...input.alerts].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))

  for (const alert of byUrgency) {
    if (sentKeys.has(alert.key)) {
      plan.alreadySent++
      continue
    }
    const decision = shouldNotify({
      account,
      userId: alert.userId,
      settingId: alert.settingId,
      at,
    })
    if (!decision.send) {
      (decision.deferred ? plan.deferred : plan.skipped).push({ alert, reason: decision.reason })
      continue
    }

    const recipient = recipientFor(decision.to, byId, admins)
    if (!recipient) {
      plan.skipped.push({ alert, reason: "sin-gerente" })
      continue
    }
    const oppId = alert.opportunityId
    if (oppId && !flagged.has(oppId)) {
      if (flagged.size >= max) {
        const mine = held.get(recipient.id) ?? new Set<string>()
        mine.add(oppId)
        held.set(recipient.id, mine)
        continue
      }
      flagged.add(oppId)
    }
    const delivery = grouped.get(recipient.id) ?? { recipient, alerts: [], more: 0 }
    delivery.alerts.push(alert)
    grouped.set(recipient.id, delivery)
  }

  plan.deliveries = [...grouped.values()].map((d) => ({
    ...d,
    more: held.get(d.recipient.id)?.size ?? 0,
  }))
  plan.held = new Set([...held.values()].flatMap((ids) => [...ids])).size
  return plan
}

function recipientFor(
  id: string,
  byId: Map<string, Advisor>,
  admins: Advisor[],
): Recipient | null {
  if (id === "manager") {
    if (admins.length === 0) return null
    return {
      id,
      name: "Gerente",
      role: "gerente",
      members: admins.map((a) => a.name),
    }
  }
  const advisor = byId.get(id)
  return {
    id,
    name: advisor?.name ?? id,
    role: advisor && iaRoleOf(advisor) === "manager" ? "admin" : "asesor",
    members: [],
  }
}

/* ----------------------------------------------------------------- mensaje */

const order: AlertKind[] = [
  "dailySummary",
  "teamFollowUp",
  "visitReminder",
  "newLeadUntouched",
  "hotLead",
  "stageIdle",
  "abandonedLead",
  "suggestLost",
]

/** Qué puede contestar el asistente si le responden al aviso. */
export type Offer = {
  /** Hay quien conteste por ese canal y la subcuenta lo tiene prendido. */
  replies: boolean
  /** Además puede crear tareas y marcar perdidos si se lo piden. */
  writes: boolean
}

/** Marca de los leads sin asesor en su renglón. */
const UNASSIGNED = "(sin asignar)"

/** Qué hacer con cada tipo de aviso, para quien no sabe por dónde empezar. */
const nextStep: Partial<Record<AlertKind, { tu: string; usted: string }>> = {
  newLeadUntouched: {
    tu: "Escríbeles ya: mientras más rápido, más contestan.",
    usted: "Escríbales ya: mientras más rápido, más contestan.",
  },
  hotLead: {
    tu: "Contéstales primero a ellos.",
    usted: "Contésteles primero a ellos.",
  },
  abandonedLead: {
    tu: "Mándales hoy un mensaje corto para saber si siguen interesados.",
    usted: "Mándeles hoy un mensaje corto para saber si siguen interesados.",
  },
  suggestLost: {
    tu: "Haz un último intento o márcalos como perdidos.",
    usted: "Haga un último intento o márquelos como perdidos.",
  },
}

/** Lo que se le puede pedir a la IA después de este aviso; `null` si nadie contestaría. */
function offerLine(
  delivery: Delivery,
  usted: boolean,
  offer: Offer,
  hidden: boolean,
): string | null {
  if (!offer.replies) return null
  if (hidden) {
    return usted
      ? "Pídame la lista completa, o pregúnteme por un nombre."
      : "Pídeme la lista completa, o pregúntame por un nombre."
  }
  if (delivery.recipient.role === "gerente") {
    return usted
      ? "Pregúnteme por los leads de cualquier asesor y le paso la lista."
      : "Pregúntame por los leads de cualquier asesor y te paso la lista."
  }
  if (!delivery.alerts.some((a) => a.opportunityId)) return null
  const ask = usted
    ? "Dígame un nombre y le cuento en qué se quedaron o le redacto el mensaje"
    : "Dime un nombre y te cuento en qué se quedaron o te redacto el mensaje"
  if (!offer.writes) return `${ask}.`
  return usted
    ? `${ask}. Si alguno ya no va, dígame y lo marco como perdido.`
    : `${ask}. Si alguno ya no va, dime y lo marco como perdido.`
}

/**
 * El WhatsApp de un destinatario: un saludo y un bloque por tipo de aviso.
 * En modo prueba arranca con a quién iba de verdad, porque todos llegan al
 * mismo número. Si el tope dejó oportunidades suyas fuera, lo dice al final.
 *
 * Si hay quien conteste (`offer.replies`), cabe en **un** WhatsApp: nombra
 * unos cuantos leads por bloque, dice cuántos faltan y el resto se lo da el
 * asistente (`listSentAlerts`). Sin nadie que conteste van todos: cada aviso
 * que viaja queda anotado como enviado, y lo que no se dijera se perdería.
 */
export function composeMessage(input: {
  delivery: Delivery
  voice: Voice | null
  test: boolean
  /** Con suplente: a quién suple y dónde. Sale en el encabezado. */
  simulating?: string
  /** Sin esto no se ofrece nada: prometer una respuesta que no llega es peor. */
  offer?: Offer
}): string {
  if (!input.offer?.replies) return compose(input, Infinity)
  let text = ""
  for (let names = MAX_NAMES; names >= 0; names--) {
    text = compose(input, names)
    if (text.length <= MAX_MESSAGE_CHARS) break
  }
  return text
}

/** Leads que se nombran por bloque cuando el resto se puede pedir. */
const MAX_NAMES = 3

function compose(input: Parameters<typeof composeMessage>[0], names: number): string {
  const { delivery, voice, test } = input
  let hidden = false
  const usted = voice?.formality === "usted"
  const { recipient } = delivery
  const parts: string[] = []

  if (input.simulating) {
    parts.push(`[Simulación → ${input.simulating}]`)
  } else if (test) {
    const who =
      recipient.role === "gerente"
        ? `Gerente (${recipient.members.join(", ")})`
        : `${recipient.name} · ${recipient.role}`
    parts.push(`[Prueba → ${who}]`)
  }

  const first = recipient.role === "gerente" ? "" : ` ${recipient.name.split(" ")[0]}`
  const agent = voice?.agentName ? `, soy ${voice.agentName}` : ""
  const lead = delivery.alerts.some((a) => a.kind === "dailySummary")
    ? "Así va hoy:"
    : usted
      ? "Le dejo lo pendiente:"
      : "Te dejo lo pendiente:"
  parts.push(`Hola${first}${agent}. ${lead}`)

  for (const kind of order) {
    const lines = delivery.alerts.filter((a) => a.kind === kind).map((a) => a.line)
    if (lines.length === 0) continue
    const whole = kind === "dailySummary" || kind === "teamFollowUp"
    // Una visita no se resume: la hora es lo que importa.
    // Con uno solo tampoco: nombrarlo ocupa lo mismo que decir que falta.
    const fit = whole || kind === "visitReminder" || lines.length === 1 ? lines.length : names
    const shown = lines.slice(0, fit).map((l) => (whole ? l : `• ${l}`))
    if (lines.length > fit) {
      hidden = true
      if (fit > 0) shown.push(`• y ${lines.length - fit} más`)
    }
    const count = whole ? "" : ` (${lines.length})`
    // Al gerente le llegan los que no tienen asesor: lo suyo es asignarlos.
    const orphans =
      recipient.role === "gerente" ? lines.filter((l) => l.includes(UNASSIGNED)).length : 0
    const step =
      orphans > 0 && !whole && kind !== "visitReminder"
        ? orphans === lines.length
          ? `${usted ? "Asígnelos" : "Asígnalos"} hoy a un asesor.`
          : `${usted ? "Asigne" : "Asigna"} los que no tienen asesor y ${usted ? "escríbales a los suyos" : "escríbeles a los tuyos"}.`
        : nextStep[kind]?.[usted ? "usted" : "tu"]
    if (step) shown.push(step)
    // El resumen abre el mensaje: el saludo ya le hace de título.
    const title = kind === "dailySummary" ? "" : `*${alertKindLabel[kind]}*${count}\n`
    parts.push(`${title}${shown.join("\n")}`)
  }

  if (delivery.more > 0) {
    const mine = new Set(delivery.alerts.flatMap((a) => a.opportunityId ?? [])).size
    const these = mine === 1 ? "esta" : `estas ${mine}`
    const rest =
      delivery.more === 1
        ? "Hay 1 oportunidad más que necesita atención."
        : `Hay ${delivery.more} oportunidades más que necesitan atención.`
    const ask =
      usted
        ? `Arregle ${these} primero y luego le ayudo con el resto.`
        : `Arregla ${these} primero y luego te ayudo con el resto.`
    parts.push(`${rest} ${ask}`)
  }

  const offer = input.offer && offerLine(delivery, usted, input.offer, hidden)
  if (offer) parts.push(offer)

  return parts.join("\n\n")
}

/**
 * Junta lo que le toca a una misma persona: un gerente con leads propios
 * recibía dos mensajes seguidos. Manda el papel de gerente, que abarca los dos.
 */
export function mergeDeliveries(deliveries: Delivery[]): Delivery {
  const main = deliveries.find((d) => d.recipient.role === "gerente") ?? deliveries[0]
  return {
    recipient: main.recipient,
    alerts: deliveries.flatMap((d) => d.alerts),
    more: deliveries.reduce((sum, d) => sum + d.more, 0),
  }
}

/**
 * El mismo mensaje, para correo: el formato de WhatsApp (*negritas*, saltos
 * de línea) pasado a HTML, con todo lo demás escapado.
 */
export function emailHtml(text: string) {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
  return `<div style="font-family:sans-serif;font-size:14px;line-height:1.5">${escaped
    .replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br>")}</div>`
}

/**
 * Caracteres por WhatsApp. Un mensaje de 1,044 llegó completo a GHL y roto
 * al teléfono: GoGHL lo cortó cerca del 940 y pegó la cola de otro renglón.
 * El límite del proveedor no está documentado; 700 deja margen.
 */
export const MAX_MESSAGE_CHARS = 700

/**
 * Parte un mensaje largo en varios que caben en un WhatsApp. Corta entre
 * bloques (línea en blanco) y, si un bloque solo no cabe, entre renglones;
 * nunca a media frase, salvo un renglón que por sí solo se pase.
 */
export function splitMessage(text: string, max = MAX_MESSAGE_CHARS): string[] {
  if (text.length <= max) return [text]

  // Piezas con el separador que las une a la anterior.
  const pieces: { sep: string; text: string }[] = []
  for (const block of text.split("\n\n")) {
    if (block.length <= max) {
      pieces.push({ sep: "\n\n", text: block })
      continue
    }
    block.split("\n").forEach((line, i) => {
      for (let at = 0; at < line.length || at === 0; at += max) {
        pieces.push({ sep: i === 0 && at === 0 ? "\n\n" : "\n", text: line.slice(at, at + max) })
      }
    })
  }

  const parts: string[] = []
  let current = ""
  for (const piece of pieces) {
    if (current && current.length + piece.sep.length + piece.text.length > max) {
      parts.push(current)
      current = piece.text
    } else {
      current = current ? current + piece.sep + piece.text : piece.text
    }
  }
  if (current) parts.push(current)
  return parts
}
