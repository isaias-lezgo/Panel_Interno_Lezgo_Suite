import { daysBetween, formatInMexico, mexicoDay } from "@/lib/time"

/**
 * Qué tan viva está una subcuenta, para ver venir una cancelación. En Neon
 * vive la lectura cruda de GHL (`UsageReading`); el estado se deduce aquí
 * cada vez que se muestra, así que cambiar una regla no pide volver a leer.
 */

/** Días completos que se leen: 30 y los 30 anteriores. Hoy no cuenta. */
export const USAGE_DAYS = 60

/** Cada punto de la curva junta estos días: uno suelto es puro ruido. */
const TREND_DAYS = 5

/** Una importación: un día con más de esto y más de 10 veces lo normal. */
const IMPORT_MIN = 50
const IMPORT_TIMES = 10

const NEW_CLIENT_DAYS = 45
const SILENT_DAYS = 7
const LOW_LEADS = 10
const BUSY_PER_DAY = 15
const TEAM_REPLY_DAYS = 2
const MONTH_DROP = 0.3
const WEEK_DROP = 0.5
/** Con menos base que esto, un porcentaje es ruido. */
const MONTH_BASE = 20
const WEEK_BASE = 10
const MESSAGE_DROP = 0.4
const MESSAGE_BASE = 200
/** Metas de arranque: a los 14 días ya conversa; a los 30 ya le llegan leads. */
const START_MESSAGES_DAY = 14
const START_LEADS_DAY = 30

export type UsageAccess = "ok" | "inactive" | "missing" | "denied"

export type UsageReading = {
  access: UsageAccess
  /** Contactos creados por día (`YYYY-MM-DD`, GMT-6), solo días completos. */
  leadsByDay: Record<string, number>
  lastLeadAt: string | null
  /** Mensajes de los últimos 30 días. GHL no cuenta aquí los correos. */
  messages30: number
  /** Los de los 30 días anteriores. */
  messagesPrev30: number
  /** El último mensaje en cualquier dirección, correos del equipo incluidos. */
  lastMessageAt: string | null
  /** El último que mandó una persona, no una automatización. */
  lastTeamMessageAt: string | null
}

export type UsageStatus =
  | "zombie"
  | "risk"
  | "stalled"
  | "declining"
  | "stable"
  | "busy"
  | "starting"
  | "no_access"

/** De lo más grave a lo menos: así se ordena la tabla. */
export const usageOrder: UsageStatus[] = [
  "zombie",
  "risk",
  "stalled",
  "declining",
  "stable",
  "busy",
  "starting",
  "no_access",
]

export const usageLabel: Record<
  UsageStatus,
  { label: string; tone: "live" | "build" | "warn" | "risk" | "idle"; rule: string }
> = {
  zombie: { label: "Zombi", tone: "risk", rule: "30 días sin leads ni mensajes" },
  risk: {
    label: "En riesgo",
    tone: "risk",
    rule: "Pago vencido o cancelación programada, menos de 10 leads en 30 días, 7 días sin mensajes, o dos alertas a la vez",
  },
  stalled: {
    label: "Arranque atorado",
    tone: "warn",
    rule: "Menos de 45 días de cliente y sin conversar al día 14 o sin leads constantes al día 30",
  },
  declining: {
    label: "Con alerta",
    tone: "warn",
    rule: "Una alerta: leads 30% abajo en el mes o 50% en la semana, mensajes 40% abajo, o cobro en pausa",
  },
  stable: { label: "Estable", tone: "live", rule: "Sin alertas" },
  busy: {
    label: "Muy activa",
    tone: "live",
    rule: "15 o más leads al día y el equipo contesta",
  },
  starting: {
    label: "En arranque",
    tone: "build",
    rule: "Ganada hace menos de 45 días y cumpliendo sus metas de arranque",
  },
  no_access: { label: "Sin acceso", tone: "idle", rule: "GoHighLevel no deja leerla" },
}

/** El pago de la subcuenta en Stripe; lo arma `payment.ts`. */
export type UsagePayment =
  | { state: "ok" | "overdue" | "paused" | "none" }
  /** Todo lo que se le cobra ya tiene fecha de fin. */
  | { state: "ending"; day: string }

export type SignalKey = "payment" | "leads" | "messages"

/** Algo que anda mal. `critical` basta para actuar; `warn` pide vigilar. */
export type UsageSignal = {
  key: SignalKey
  level: "warn" | "critical"
  /** La frase completa; `value` y `detail` son lo mismo en formato de cifra. */
  texts: string[]
  value: string
  detail: string
}

export type Usage = {
  status: UsageStatus
  /** Lo que falla, de lo más grave a lo menos. Vacío o ausente: nada. */
  signals?: UsageSignal[]
  /** `false` o ausente: no se sabe cómo va el pago, que no es ir bien. */
  paymentKnown?: boolean
  /** Por qué quedó así, en frases cortas. */
  reasons: string[]
  leads30: number
  leadsPrev30: number
  /** Leads de los últimos 7 días y de una semana normal (promedio de las 4 anteriores). */
  week: number
  usualWeek: number
  /** Leads de los 60 días en tramos de 5, del más viejo al más nuevo. */
  trend: number[]
  /** Días descartados por importación, dentro de los 60. */
  imports: { day: string; count: number }[]
}

/** El cliente, en lo que importa para juzgar el uso. */
export type UsageContext = {
  stage: string
  wonAt: string
  /** Ausente si no se sabe: sin Stripe o sin suscripción enlazada. */
  payment?: UsagePayment | null
}

/** `day` desplazado `delta` días. */
export function shiftDay(day: string, delta: number) {
  return new Date(Date.parse(day) + delta * 86_400_000).toISOString().slice(0, 10)
}

/** Los días completos de la ventana, de ayer hacia atrás. */
export function usageDays(today: string) {
  return Array.from({ length: USAGE_DAYS }, (_, i) => shiftDay(today, -(i + 1)))
}

function median(values: number[]) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/**
 * Los días que son una importación y no leads. Se comparan con la mediana de
 * los **otros** días con leads: una campaña que arranca fuerte repite su
 * volumen al día siguiente; una importación, no.
 */
export function findImports(leadsByDay: Record<string, number>) {
  const days = Object.entries(leadsByDay).filter(([, n]) => n > 0)
  return days
    .filter(([day, n]) => {
      const normal = median(days.filter(([d]) => d !== day).map(([, v]) => v))
      return n > IMPORT_MIN && n > IMPORT_TIMES * Math.max(normal, 5)
    })
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => b.day.localeCompare(a.day))
}

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString("es-MX")} ${n === 1 ? one : many}`

const dropOf = (now: number, before: number) => Math.round((1 - now / before) * 100)

const accessReason: Record<Exclude<UsageAccess, "ok">, string> = {
  inactive: "Desactivada en GoHighLevel",
  missing: "Ya no existe en GoHighLevel",
  denied: "La app Lezgo AI no tiene acceso",
}

const dayLabel = (day: string) =>
  formatInMexico(day, "es-MX", { day: "numeric", month: "short" })

function paymentSignal(payment: UsagePayment | null | undefined): UsageSignal | null {
  const signal = (
    level: UsageSignal["level"],
    text: string,
    value: string,
    detail: string,
  ): UsageSignal => ({ key: "payment", level, texts: [text], value, detail })
  switch (payment?.state) {
    case "overdue":
      return signal("critical", "Pago vencido en Stripe", "Pago vencido", "Stripe no ha podido cobrarle")
    case "ending":
      return signal(
        "critical",
        `Su suscripción termina el ${dayLabel(payment.day)}`,
        "Se va",
        `su suscripción termina el ${dayLabel(payment.day)}`,
      )
    case "paused":
      return signal("warn", "Cobro en pausa en Stripe", "Cobro en pausa", "en Stripe")
    case "none":
      return signal("warn", "Sin suscripción vigente en Stripe", "Sin suscripción", "vigente en Stripe")
    default:
      return null
  }
}

function leadsSignal(n: Pick<Usage, "leads30" | "leadsPrev30" | "week" | "usualWeek">): UsageSignal | null {
  const { leads30, leadsPrev30, week, usualWeek } = n
  if (leads30 < LOW_LEADS) {
    return {
      key: "leads",
      level: "critical",
      texts: [
        leads30 === 0 ? "Sin leads en 30 días" : `Solo ${plural(leads30, "lead", "leads")} en 30 días`,
      ],
      value: plural(leads30, "lead", "leads"),
      detail: `en 30 días; ${leadsPrev30 === 1 ? "era" : "eran"} ${leadsPrev30.toLocaleString("es-MX")}`,
    }
  }
  const drops: { drop: number; text: string; detail: string }[] = []
  if (leadsPrev30 >= MONTH_BASE && leads30 <= leadsPrev30 * (1 - MONTH_DROP)) {
    const drop = dropOf(leads30, leadsPrev30)
    drops.push({
      drop,
      text: `${drop}% menos leads que los 30 días previos`,
      detail: `${plural(leads30, "lead", "leads")} en 30 días; eran ${leadsPrev30.toLocaleString("es-MX")}`,
    })
  }
  if (usualWeek >= WEEK_BASE && week <= usualWeek * (1 - WEEK_DROP)) {
    const text = `${plural(week, "lead", "leads")} en 7 días; lo normal eran ${Math.round(usualWeek)}`
    drops.push({ drop: dropOf(week, usualWeek), text, detail: text })
  }
  if (drops.length === 0) return null
  const worst = drops.reduce((a, b) => (b.drop > a.drop ? b : a))
  return {
    key: "leads",
    level: "warn",
    texts: drops.map((d) => d.text),
    value: `−${worst.drop}%`,
    detail: worst.detail,
  }
}

/** `silent`: días desde el último mensaje, o `null` si no hubo en 60 días. */
function messagesSignal(reading: UsageReading, silent: number | null): UsageSignal | null {
  const { messages30, messagesPrev30 } = reading
  // Sin `lastMessageAt` pero con mensajes en la ventana anterior, calló hace más de 30 días.
  const talkedBefore = silent !== null || messagesPrev30 > 0
  if (talkedBefore && (silent === null || silent >= SILENT_DAYS)) {
    const text =
      silent === null || silent >= 30
        ? "Más de 30 días sin mensajes"
        : `${silent} días sin mensajes: revisa si su WhatsApp sigue conectado`
    return { key: "messages", level: "critical", texts: [text], value: "Sin mensajes", detail: text }
  }
  if (messagesPrev30 >= MESSAGE_BASE && messages30 <= messagesPrev30 * (1 - MESSAGE_DROP)) {
    const drop = dropOf(messages30, messagesPrev30)
    return {
      key: "messages",
      level: "warn",
      texts: [`${drop}% menos mensajes que los 30 días previos`],
      value: `−${drop}%`,
      detail: `${plural(messages30, "mensaje", "mensajes")} en 30 días; eran ${messagesPrev30.toLocaleString("es-MX")}`,
    }
  }
  return null
}

/** Lo que un cliente nuevo ya debería haber logrado a su edad. */
function startingSignals(
  age: number,
  silent: number | null,
  n: Pick<Usage, "leads30" | "week">,
): UsageSignal[] {
  const out: UsageSignal[] = []
  if (age >= START_LEADS_DAY && (n.leads30 < LOW_LEADS || n.week === 0)) {
    const few = n.leads30 < LOW_LEADS
    const value = few ? plural(n.leads30, "lead", "leads") : "0 leads"
    const detail = few ? "en 30 días; aún no arranca" : "en 7 días, aunque ya le llegaban"
    out.push({
      key: "leads",
      level: "warn",
      texts: [
        few
          ? n.leads30 === 0
            ? "Sin leads en 30 días"
            : `Solo ${plural(n.leads30, "lead", "leads")} en 30 días`
          : "Sin leads en 7 días, aunque ya le llegaban",
      ],
      value,
      detail,
    })
  }
  if (age >= START_MESSAGES_DAY && (silent === null || silent >= SILENT_DAYS)) {
    const text =
      silent === null ? "Todavía no conversa con sus leads" : `${silent} días sin mensajes`
    out.push({
      key: "messages",
      level: "warn",
      texts: [text],
      value: "Sin mensajes",
      detail: silent === null ? "todavía no conversa con sus leads" : `desde hace ${silent} días`,
    })
  }
  return out
}

/** `today` es el día en que se leyó, en GMT-6. */
export function classifyUsage(
  reading: UsageReading,
  context: UsageContext,
  today: string,
): Usage {
  const payment = paymentSignal(context.payment)
  if (reading.access !== "ok") {
    // Desactivada y sin pagar suele ser lo mismo: eso todavía se puede salvar.
    const unpaid = payment?.level === "critical"
    const why = accessReason[reading.access]
    return {
      status: unpaid ? "risk" : "no_access",
      signals: payment ? [payment] : [],
      paymentKnown: Boolean(context.payment),
      reasons: unpaid ? [...payment.texts, why] : [why, ...(payment?.texts ?? [])],
      leads30: 0,
      leadsPrev30: 0,
      week: 0,
      usualWeek: 0,
      trend: [],
      imports: [],
    }
  }

  const days = usageDays(today)
  const inWindow = Object.fromEntries(days.map((d) => [d, reading.leadsByDay[d] ?? 0]))
  const imports = findImports(inWindow)
  const importDays = new Set(imports.map((i) => i.day))
  const leads = days.map((d) => (importDays.has(d) ? 0 : inWindow[d]))
  const sum = (from: number, to: number) =>
    leads.slice(from, to).reduce((s, n) => s + n, 0)

  const counts = {
    leads30: sum(0, 30),
    leadsPrev30: sum(30, 60),
    week: sum(0, 7),
    usualWeek: sum(7, 35) / 4,
  }
  const trend = Array.from({ length: USAGE_DAYS / TREND_DAYS }, (_, i) =>
    sum(i * TREND_DAYS, (i + 1) * TREND_DAYS),
  ).reverse()
  const since = (at: string | null) => (at ? daysBetween(mexicoDay(at), today) : null)
  const silent = since(reading.lastMessageAt)
  const result = (
    status: UsageStatus,
    signals: UsageSignal[],
    reasons = signals.flatMap((s) => s.texts),
  ): Usage => ({
    status,
    signals,
    paymentKnown: Boolean(context.payment),
    reasons,
    ...counts,
    trend,
    imports,
  })

  // Un cliente nuevo no se compara con su pasado, que no tiene, sino con sus
  // metas de arranque. La etapa de GHL solo cambia el texto: una olvidada en
  // implementación no puede esconder para siempre a una cuenta que se apaga.
  const age = Math.max(0, daysBetween(context.wonAt, today))
  if (age < NEW_CLIENT_DAYS) {
    const since = `liente desde hace ${plural(age, "día", "días")}`
    const intro = context.stage.toLowerCase().includes("implementaci")
      ? `En implementación, c${since}`
      : `C${since}`
    const missed = startingSignals(age, silent, counts)
    const signals = [...(payment ? [payment] : []), ...missed]
    const texts = signals.flatMap((s) => s.texts)
    if (payment?.level === "critical") return result("risk", signals, [...texts, intro])
    if (missed.length > 0) return result("stalled", signals, [...texts, intro])
    return result("starting", signals, [intro, ...texts])
  }

  const signals = [
    payment,
    leadsSignal(counts),
    messagesSignal(reading, silent),
  ].filter((s) => s !== null)
  // Estable: entre iguales se queda el orden pago, leads, mensajes.
  signals.sort((a, b) => Number(b.level === "critical") - Number(a.level === "critical"))

  const noMessages = silent === null || silent >= 30
  if (counts.leads30 === 0 && noMessages && reading.messages30 === 0) {
    return result("zombie", signals, [
      "30 días sin leads ni mensajes",
      ...(payment?.texts ?? []),
    ])
  }
  if (signals.length > 1 || signals[0]?.level === "critical") return result("risk", signals)
  if (signals.length === 1) return result("declining", signals)

  const teamSilent = since(reading.lastTeamMessageAt)
  const perDay = counts.leads30 / 30
  if (perDay >= BUSY_PER_DAY && teamSilent !== null && teamSilent <= TEAM_REPLY_DAYS) {
    return result("busy", [], [`${Math.round(perDay)} leads al día y el equipo contesta`])
  }
  if (perDay >= BUSY_PER_DAY) {
    return result("stable", [], [
      `${Math.round(perDay)} leads al día, pero ${
        teamSilent === null
          ? "nadie del equipo ha escrito"
          : `el equipo no escribe desde hace ${plural(teamSilent, "día", "días")}`
      }`,
    ])
  }
  return result("stable", [], [
    reading.messages30 === 0
      ? `${plural(counts.leads30, "lead", "leads")} y ningún mensaje en 30 días, sin contar correos`
      : "Sin alertas",
  ])
}

/**
 * Desde qué día lleva el estado de hoy, según las fotos guardadas (de la más
 * nueva a la más vieja). `null` si no hay una foto anterior con otro estado:
 * entonces no se sabe cuándo empezó.
 */
export function statusSince(history: { day: string; status: UsageStatus }[]) {
  if (history.length === 0) return null
  const change = history.findIndex((h) => h.status !== history[0].status)
  return change === -1 ? null : history[change - 1].day
}

const AT_RISK = new Set<UsageStatus>(["zombie", "risk"])

/**
 * MRR de los clientes cuyas subcuentas legibles están todas en zombi o en
 * riesgo. Cada cliente suma una vez: con otra subcuenta sana, que una muera no
 * dice que se vaya.
 */
export function mrrAtRisk(
  rows: { clientId: string; mrr: number | null; orphaned: boolean; status: UsageStatus | null }[],
) {
  const byClient = new Map<string, { mrr: number; allAtRisk: boolean }>()
  for (const r of rows) {
    if (r.orphaned || r.status === null || r.status === "no_access") continue
    const seen = byClient.get(r.clientId)
    byClient.set(r.clientId, {
      mrr: r.mrr ?? 0,
      allAtRisk: (seen?.allAtRisk ?? true) && AT_RISK.has(r.status),
    })
  }
  const clients = [...byClient.values()].filter((c) => c.allAtRisk)
  return { clients: clients.length, mrr: clients.reduce((s, c) => s + c.mrr, 0) }
}

/**
 * Las columnas del tablero, por lo que toca hacer. `former` son los que ya no
 * tienen oportunidad ganada: no hay nada que salvar ahí.
 */
export type UsageGroup =
  | "act"
  | "watch"
  | "healthy"
  | "starting"
  | "no_access"
  | "former"
  | "unread"

const groupOf: Record<UsageStatus, UsageGroup> = {
  zombie: "act",
  risk: "act",
  stalled: "watch",
  declining: "watch",
  stable: "healthy",
  busy: "healthy",
  starting: "starting",
  no_access: "no_access",
}

export function usageGroup(row: { orphaned: boolean; usage: Usage | null }): UsageGroup {
  if (row.orphaned) return "former"
  return row.usage ? groupOf[row.usage.status] : "unread"
}

/**
 * La cifra grande de la tarjeta, lo que la explica y lo demás que falla. Solo
 * para lo que pide atención.
 */
export function usageHeadline(usage: Usage): {
  value: string
  detail: string
  extra: string[]
} {
  const { leads30, reasons } = usage
  if (usage.status === "zombie") {
    return { value: plural(leads30, "lead", "leads"), detail: "ni mensajes en 30 días", extra: reasons.slice(1) }
  }
  const top = usage.signals?.[0]
  if (!top) return { value: plural(leads30, "lead", "leads"), detail: reasons[0], extra: [] }
  const extra = reasons.filter((r) => !top.texts.includes(r))
  return {
    value: top.value,
    detail: top.detail,
    extra:
      extra.length === 0 && top.key !== "leads"
        ? [`${plural(leads30, "lead", "leads")} en 30 días`]
        : extra,
  }
}

/** De la mejor a la peor: un cliente cuenta donde está su subcuenta más sana. */
const healthFirst: UsageGroup[] = [
  "healthy",
  "starting",
  "watch",
  "act",
  "no_access",
  "unread",
  "former",
]

export type GroupMoney = {
  /** MRR de los clientes que cuentan en este grupo. */
  mrr: number
  clients: number
  /** De esos, cuántos no tienen MRR: el importe no los incluye. */
  withoutMrr: number
  /** Clientes con una subcuenta aquí que cuentan en otro grupo más sano. */
  elsewhere: number
}

/**
 * El MRR de cada grupo. Es del cliente, no de la subcuenta: cada cliente suma
 * una sola vez, con la misma regla que `mrrAtRisk`, así que los grupos suman
 * la cartera sin contar a nadie dos veces ni inventar un reparto.
 */
export function mrrByGroup(
  rows: { clientId: string; mrr: number | null; orphaned: boolean; usage: Usage | null }[],
): Map<UsageGroup, GroupMoney> {
  const byClient = new Map<string, { mrr: number | null; groups: Set<UsageGroup> }>()
  for (const r of rows) {
    const client = byClient.get(r.clientId) ?? { mrr: r.mrr, groups: new Set() }
    client.groups.add(usageGroup(r))
    byClient.set(r.clientId, client)
  }
  const out = new Map<UsageGroup, GroupMoney>()
  for (const { mrr, groups } of byClient.values()) {
    const home = healthFirst.find((g) => groups.has(g))
    for (const g of groups) {
      const sum = out.get(g) ?? { mrr: 0, clients: 0, withoutMrr: 0, elsewhere: 0 }
      if (g === home) {
        sum.mrr += mrr ?? 0
        sum.clients += 1
        if (!mrr) sum.withoutMrr += 1
      } else {
        sum.elsewhere += 1
      }
      out.set(g, sum)
    }
  }
  return out
}
