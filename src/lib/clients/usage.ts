import { daysBetween, mexicoDay } from "@/lib/time"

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
  | "declining"
  | "stable"
  | "busy"
  | "starting"
  | "no_access"

/** De lo más grave a lo menos: así se ordena la tabla. */
export const usageOrder: UsageStatus[] = [
  "zombie",
  "risk",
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
    rule: "Menos de 10 leads en 30 días, o 7 días sin mensajes",
  },
  declining: {
    label: "En declive",
    tone: "warn",
    rule: "Leads: 30% menos en el mes o 50% menos en la semana",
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
    rule: "Ganada hace menos de 45 días, esté o no en implementación; no se juzga",
  },
  no_access: { label: "Sin acceso", tone: "idle", rule: "GoHighLevel no deja leerla" },
}

export type Usage = {
  status: UsageStatus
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
export type UsageContext = { stage: string; wonAt: string }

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

/** `today` es el día en que se leyó, en GMT-6. */
export function classifyUsage(
  reading: UsageReading,
  context: UsageContext,
  today: string,
): Usage {
  if (reading.access !== "ok") {
    return {
      status: "no_access",
      reasons: [accessReason[reading.access]],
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

  const leads30 = sum(0, 30)
  const leadsPrev30 = sum(30, 60)
  const week = sum(0, 7)
  const usualWeek = sum(7, 35) / 4
  const trend = Array.from({ length: USAGE_DAYS / TREND_DAYS }, (_, i) =>
    sum(i * TREND_DAYS, (i + 1) * TREND_DAYS),
  ).reverse()
  const since = (at: string | null) => (at ? daysBetween(mexicoDay(at), today) : null)
  const silent = since(reading.lastMessageAt)
  const result = (status: UsageStatus, reasons: string[]): Usage => ({
    status,
    reasons,
    leads30,
    leadsPrev30,
    week,
    usualWeek,
    trend,
    imports,
  })

  const risk: string[] = []
  if (leads30 < LOW_LEADS) {
    risk.push(
      leads30 === 0 ? "Sin leads en 30 días" : `Solo ${plural(leads30, "lead", "leads")} en 30 días`,
    )
  }
  // Sin `lastMessageAt` pero con mensajes en la ventana anterior, calló hace más de 30 días.
  const talkedBefore = silent !== null || reading.messagesPrev30 > 0
  if (talkedBefore && (silent === null || silent >= SILENT_DAYS)) {
    risk.push(
      silent === null || silent >= 30
        ? "Más de 30 días sin mensajes"
        : `${silent} días sin mensajes: revisa si su WhatsApp sigue conectado`,
    )
  }
  // No se juzga, pero lo que en otra cuenta sería una alerta se dice igual. La
  // etapa solo cambia el texto: una implementación olvidada en GHL no puede
  // esconder para siempre a una cuenta que se apaga.
  const age = Math.max(0, daysBetween(context.wonAt, today))
  if (age < NEW_CLIENT_DAYS) {
    const since = `liente desde hace ${plural(age, "día", "días")}`
    return result("starting", [
      context.stage.toLowerCase().includes("implementaci")
        ? `En implementación, c${since}`
        : `C${since}`,
      ...risk,
    ])
  }

  const noMessages = silent === null || silent >= 30
  if (leads30 === 0 && noMessages && reading.messages30 === 0) {
    return result("zombie", ["30 días sin leads ni mensajes"])
  }

  if (risk.length > 0) return result("risk", risk)

  const decline: string[] = []
  if (leadsPrev30 >= MONTH_BASE && leads30 <= leadsPrev30 * (1 - MONTH_DROP)) {
    decline.push(`${dropOf(leads30, leadsPrev30)}% menos leads que los 30 días previos`)
  }
  if (usualWeek >= WEEK_BASE && week <= usualWeek * (1 - WEEK_DROP)) {
    decline.push(
      `${plural(week, "lead", "leads")} en 7 días; lo normal eran ${Math.round(usualWeek)}`,
    )
  }
  if (decline.length > 0) return result("declining", decline)

  const teamSilent = since(reading.lastTeamMessageAt)
  const perDay = leads30 / 30
  if (perDay >= BUSY_PER_DAY && teamSilent !== null && teamSilent <= TEAM_REPLY_DAYS) {
    return result("busy", [`${Math.round(perDay)} leads al día y el equipo contesta`])
  }
  if (perDay >= BUSY_PER_DAY) {
    return result("stable", [
      `${Math.round(perDay)} leads al día, pero ${
        teamSilent === null
          ? "nadie del equipo ha escrito"
          : `el equipo no escribe desde hace ${plural(teamSilent, "día", "días")}`
      }`,
    ])
  }
  return result("stable", [
    reading.messages30 === 0
      ? `${plural(leads30, "lead", "leads")} y ningún mensaje en 30 días, sin contar correos`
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
 * La cifra grande de la tarjeta, lo que la explica y las demás alertas. Solo
 * para lo que pide atención: zombi, en riesgo o en declive.
 */
export function usageHeadline(usage: Usage): {
  value: string
  detail: string
  extra: string[]
} {
  const { leads30, leadsPrev30, week, usualWeek, reasons } = usage
  if (usage.status === "declining") {
    const month = leadsPrev30 >= MONTH_BASE ? dropOf(leads30, leadsPrev30) : 0
    const recent = usualWeek >= WEEK_BASE ? dropOf(week, usualWeek) : 0
    return recent > month
      ? {
          value: `−${recent}%`,
          detail: `${plural(week, "lead", "leads")} en 7 días; lo normal eran ${Math.round(usualWeek)}`,
          extra: [],
        }
      : {
          value: `−${month}%`,
          detail: `${plural(leads30, "lead", "leads")} en 30 días; eran ${leadsPrev30.toLocaleString("es-MX")}`,
          extra: [],
        }
  }
  if (usage.status === "zombie" || leads30 < LOW_LEADS) {
    return {
      value: plural(leads30, "lead", "leads"),
      detail:
        usage.status === "zombie"
          ? "ni mensajes en 30 días"
          : `en 30 días; ${leadsPrev30 === 1 ? "era" : "eran"} ${leadsPrev30.toLocaleString("es-MX")}`,
      extra: usage.status === "zombie" ? [] : reasons.slice(1),
    }
  }
  return {
    value: "Sin mensajes",
    detail: reasons[0],
    extra: [`${plural(leads30, "lead", "leads")} en 30 días`],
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
