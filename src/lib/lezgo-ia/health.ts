import type { LezgoIaData, Subaccount, Thread } from "@/data/lezgo-ia"
import { iaRoleOf } from "@/data/lezgo-ia"

import type { AccountRuns, AlertFate } from "./run-log"

/**
 * Lo que contesta la pestaña Hoy: ¿funciona?, ¿qué arreglo? y ¿sirvió? Todo
 * sale de la bitácora, sin red ni modelo.
 *
 * El motor vuelve a detectar lo mismo en cada corrida, así que lo detectado
 * **no se suma**: "ahora" es la última revisión completa de cada subcuenta
 * activa. Lo enviado, contestado y atendido sí son hechos, y se cuentan a 7
 * días. Lo que no se guardó o no se pudo leer se dice; no se vuelve cero.
 */

/** A quién le llegan los avisos hoy. */
export type DeliveryMode = "real" | "prueba" | "simulado" | "demo"
export type Tone = "live" | "build" | "warn" | "risk" | "idle"

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
/** La pasada rápida corre cada 10 min: tres perdidas seguidas ya es que se paró. */
const STOPPED_MS = 35 * MIN
/** Cuánto después de un mensaje todavía cuenta como que lo contestaron. */
const ANSWER_MS = DAY

export const lastAt = (thread: Thread) =>
  Date.parse(thread.messages[thread.messages.length - 1].at)
export const firstAt = (thread: Thread) => Date.parse(thread.messages[0].at)

/** La persona de un hilo. "Gerente" es de cada subcuenta; lo demás es un usuario de GHL. */
export const personKey = (t: Pick<Thread, "subaccountId" | "advisorId">) =>
  `${t.subaccountId}:${t.advisorId}`

const isNotice = (t: Thread) => t.kind !== "question"
const wasSent = (t: Thread) => isNotice(t) && t.delivery?.status === "sent"

/** Avisos que la persona contestó: escribió dentro del día siguiente y antes del próximo aviso. */
export function answeredThreads(threads: Thread[]): Set<string> {
  const byPerson = new Map<string, Thread[]>()
  for (const t of threads) byPerson.set(personKey(t), [...(byPerson.get(personKey(t)) ?? []), t])
  const answered = new Set<string>()
  for (const list of byPerson.values()) {
    list.sort((a, b) => firstAt(a) - firstAt(b))
    let open: Thread | null = null
    for (const t of list) {
      if (wasSent(t)) {
        open = t
        // En los hilos de ejemplo la respuesta va dentro del mismo hilo.
        if (t.messages.some((m) => m.from === "advisor")) answered.add(t.id)
      } else if (t.kind === "question" && open && firstAt(t) - firstAt(open) <= ANSWER_MS) {
        answered.add(open.id)
      }
    }
  }
  return answered
}

/* ----------------------------------------------------------------- embudo */

export type Funnel = {
  now: {
    /** Leads abiertos que vigila; `total` incluye los que quedan fuera del periodo. */
    watched: number
    total: number
    /** Leads que piden atención. `null` = la última revisión no lo guardó. */
    leads: number | null
    alerts: number
    /** La revisión más vieja de las que suman aquí. */
    at: string | null
  }
  week: {
    messages: number
    answered: number
    leads: number
    /** `null` = todavía no se mide. */
    attended: number | null
  }
}

const activeOf = (data: LezgoIaData) => data.subaccounts.filter((s) => s.status === "active")

function activeRuns(data: LezgoIaData) {
  const active = new Set(activeOf(data).map((s) => s.id))
  return data.runs.filter((r) => active.has(r.subaccountId))
}

export function funnelOf(data: LezgoIaData): Funnel {
  const fulls = activeRuns(data).flatMap((r) => r.full ?? [])
  const sum = (pick: (f: (typeof fulls)[number]) => number) =>
    fulls.reduce((total, f) => total + pick(f), 0)
  const since = Date.parse(data.now) - 7 * DAY
  const week = data.threads.filter((t) => wasSent(t) && firstAt(t) >= since)
  const answered = answeredThreads(data.threads)
  const attended = new Set(week.flatMap((t) => t.attended ?? []))
  return {
    now: {
      watched: sum((f) => f.stats.opportunities),
      total: sum((f) => f.stats.totalOpen),
      leads: fulls.some((f) => f.stats.leads === null) ? null : sum((f) => f.stats.leads ?? 0),
      alerts: sum((f) => f.stats.alerts),
      at: fulls.map((f) => f.at).sort()[0] ?? null,
    },
    week: {
      messages: week.length,
      answered: week.filter((t) => answered.has(t.id)).length,
      leads: new Set(week.flatMap((t) => t.leads ?? [])).size,
      attended: isMeasured(data) ? attended.size : null,
    },
  }
}

/** ¿El motor ya anota si los leads se atienden? Antes de su primera medición, nadie "ignora" nada. */
export const isMeasured = (data: LezgoIaData) =>
  data.source === "demo" || data.runs.some((r) => typeof r.full?.stats.attended === "number")

/* ---------------------------------------------------- por qué no salieron */

/**
 * - `ok`: llegó, o ya le había llegado.
 * - `wait`: sale solo más tarde.
 * - `lost`: nadie se entera hasta que alguien cambie algo.
 */
export type FateGroup = "ok" | "wait" | "lost"

export const fateInfo: Record<AlertFate, { label: string; group: FateGroup }> = {
  enviado: { label: "Salieron en esa revisión", group: "ok" },
  "ya-avisado": { label: "Ya se les había avisado", group: "ok" },
  bitacora: { label: "Su canal es «Sin mensaje»", group: "ok" },
  "horario-de-silencio": { label: "Esperan a que termine el horario de silencio", group: "wait" },
  "dia-no-laborable": { label: "Esperan al siguiente día laborable", group: "wait" },
  tope: { label: "Esperan turno: hay un tope por revisión", group: "wait" },
  fallo: { label: "Fallaron al mandarse; se reintentan", group: "wait" },
  "avisos-apagados": { label: "Son de asesores con los avisos apagados", group: "lost" },
  "sin-gerente": { label: "Iban al gerente y no hay ninguno", group: "lost" },
  "sin-linea": { label: "Esa persona no tiene línea de WhatsApp", group: "lost" },
  "ajuste-apagado": { label: "Ese tipo de aviso está apagado", group: "lost" },
  "ia-inactiva": { label: "La IA no estaba activa", group: "lost" },
  simulado: { label: "Corrida simulada: no se mandan", group: "lost" },
}

export type FateRow = { fate: AlertFate; label: string; group: FateGroup; count: number }

/** Qué pasó con cada aviso de la última revisión. `null` = alguna no guardó el motivo. */
export function fatesOf(data: LezgoIaData): FateRow[] | null {
  const totals = new Map<AlertFate, number>()
  for (const { full } of activeRuns(data)) {
    if (!full) continue
    if (!full.stats.fates) {
      if (full.stats.alerts > 0) return null
      continue
    }
    for (const [fate, count] of Object.entries(full.stats.fates)) {
      if (fate in fateInfo) {
        totals.set(fate as AlertFate, (totals.get(fate as AlertFate) ?? 0) + count)
      }
    }
  }
  const groups: FateGroup[] = ["lost", "wait", "ok"]
  return [...totals]
    .map(([fate, count]) => ({ fate, count, ...fateInfo[fate] }))
    .sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || b.count - a.count)
}

/* ------------------------------------------------------------- veredicto */

export type Verdict = { tone: Tone; label: string; title: string; detail: string }

const stopped = (run: AccountRuns, now: number) =>
  run.lastOkAt === null || now - Date.parse(run.lastOkAt) > STOPPED_MS

/** La falla es lo último que pasó: no hubo una corrida buena después. */
const failing = (run: AccountRuns) =>
  run.lastFailure !== null &&
  (run.lastOkAt === null || Date.parse(run.lastFailure.at) > Date.parse(run.lastOkAt))

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function verdictOf(data: LezgoIaData): Verdict {
  if (data.logUnread) {
    return {
      tone: "warn",
      label: "Sin lectura",
      title: "No se pudo leer la bitácora",
      detail: "No se sabe cómo va el motor. Recarga la página; si sigue igual, revisa la base de datos.",
    }
  }
  const active = activeOf(data)
  if (active.length === 0) {
    return {
      tone: "idle",
      label: "Apagada",
      title: "Lezgo IA no está activa en ninguna subcuenta",
      detail: "Elige una en Equipos, revisa qué le falta y actívala.",
    }
  }
  const now = Date.parse(data.now)
  const runs = activeRuns(data)
  if (runs.length === 0) {
    return {
      tone: "build",
      label: "Por arrancar",
      title: "Esperando la primera revisión",
      detail: "El motor revisa cada 10 minutos las subcuentas activas.",
    }
  }
  const broken = runs.filter(failing)
  if (broken.length > 0) {
    return {
      tone: "risk",
      label: "Falla",
      title:
        active.length === 1
          ? "El motor está fallando"
          : `El motor falla en ${broken.length} de ${count(active.length, "subcuenta", "subcuentas")}`,
      detail: broken[0].lastFailure!.error,
    }
  }
  if (runs.every((r) => stopped(r, now))) {
    return {
      tone: "risk",
      label: "Detenido",
      title: "El motor dejó de revisar",
      detail: "Debería correr cada 10 minutos. Revisa las programaciones en Vercel.",
    }
  }

  const fates = fatesOf(data)
  const funnel = funnelOf(data)
  if (fates === null) {
    // Sin el motivo guardado, la configuración todavía dice lo más grave.
    const team = active.flatMap((s) => s.advisors.filter((a) => iaRoleOf(a) === "advisor"))
    if (team.length > 0 && team.every((a) => !a.alerts)) {
      return {
        tone: "warn",
        label: "No llega",
        title: "El motor corre, pero ningún asesor recibe avisos",
        detail: `Encontró ${count(funnel.now.alerts, "aviso", "avisos")} en la última revisión y ${count(team.length, "asesor tiene", "asesores tienen")} los avisos apagados. Solo le escribe a la gerencia.`,
      }
    }
    return {
      tone: "build",
      label: "Corriendo",
      title: "El motor corre; falta saber qué pasa con sus avisos",
      detail:
        "La última revisión completa es de una versión que no guardaba el motivo. Con la siguiente ya se verá aquí.",
    }
  }
  const of = (group: FateGroup) =>
    fates.filter((f) => f.group === group).reduce((sum, f) => sum + f.count, 0)
  const lost = of("lost")
  if (lost > 0 && lost >= of("ok") + of("wait")) {
    return {
      tone: "warn",
      label: "No llega",
      title: "El motor corre, pero casi nada llega al equipo",
      detail: `De ${count(funnel.now.alerts, "aviso", "avisos")} en la última revisión, ${lost} no ${lost === 1 ? "le llegó" : "les llegaron"} a nadie. Abajo está por qué.`,
    }
  }
  if (funnel.week.attended === 0 && funnel.week.leads >= 5) {
    return {
      tone: "warn",
      label: "Sin efecto",
      title: "Los avisos llegan, pero nadie los atiende",
      detail: `En 7 días se avisó de ${funnel.week.leads} leads y ninguno se ha movido.`,
    }
  }
  return {
    tone: "live",
    label: "Funciona",
    title: "Lezgo IA está trabajando",
    detail:
      funnel.now.alerts === 0
        ? "En la última revisión ningún lead pedía atención."
        : `En la última revisión encontró ${count(funnel.now.alerts, "aviso", "avisos")} y ${lost === 0 ? "todos tienen a quién llegarle" : `${lost} no ${lost === 1 ? "tuvo" : "tuvieron"} a quién llegarle`}.`,
  }
}

/* ---------------------------------------------------- necesita atención */

export type Target =
  | { tab: "configuracion"; account: string }
  | { tab: "configuracion"; people: true }
  | { tab: "conversaciones"; person: string }
  | { tab: "equipos" }

export type AttentionItem = {
  id: string
  tone: "risk" | "warn"
  title: string
  detail: string
  action: { label: string; target: Target }
}

const list = (names: string[]) =>
  names.length <= 3
    ? names.join(", ").replace(/, ([^,]*)$/, " y $1")
    : `${names.slice(0, 3).join(", ")} y ${names.length - 3} más`

export function attentionOf(data: LezgoIaData): AttentionItem[] {
  const now = Date.parse(data.now)
  const items: AttentionItem[] = []
  const runOf = new Map(data.runs.map((r) => [r.subaccountId, r]))

  for (const s of activeOf(data)) {
    const configure = {
      label: "Abrir configuración",
      target: { tab: "configuracion", account: s.id },
    } as const
    const run = runOf.get(s.id)
    const stats = run?.full?.stats
    if (run && failing(run)) {
      items.push({
        id: `fail:${s.id}`,
        tone: "risk",
        title: `El motor falla en ${s.name}`,
        detail: run.lastFailure!.error,
        action: configure,
      })
    } else if (run && stopped(run, now)) {
      items.push({
        id: `stopped:${s.id}`,
        tone: "risk",
        title: `${s.name} dejó de revisarse`,
        detail: "Lleva más de media hora sin una corrida buena; lo normal es cada 10 minutos.",
        action: configure,
      })
    }

    const managers = s.advisors.filter((a) => iaRoleOf(a) === "manager")
    if (managers.length === 0) {
      items.push({
        id: `manager:${s.id}`,
        tone: "risk",
        title: `${s.name} no tiene gerente`,
        detail: "El resumen del día, los leads sin asignar y el seguimiento del equipo no le llegan a nadie.",
        action: { ...configure, label: "Elegir gerente" },
      })
    }

    const muted = Object.entries(stats?.muted ?? {}).sort((a, b) => b[1] - a[1])
    const team = s.advisors.filter((a) => iaRoleOf(a) === "advisor")
    const off = team.filter((a) => !a.alerts)
    if (muted.length > 0) {
      const lost = muted.reduce((sum, [, n]) => sum + n, 0)
      const names = muted.map(([id]) => s.advisors.find((a) => a.id === id)?.name ?? "alguien que ya no está")
      items.push({
        id: `muted:${s.id}`,
        tone: "warn",
        title: `${count(lost, "aviso se pierde", "avisos se pierden")} en ${s.name}`,
        detail: `${list(names)} ${names.length === 1 ? "tiene" : "tienen"} los avisos apagados: nadie les dice que sus leads esperan.`,
        action: { ...configure, label: "Prender avisos" },
      })
    } else if (!stats?.fates && team.length > 0 && off.length === team.length) {
      items.push({
        id: `muted:${s.id}`,
        tone: "warn",
        title: `Ningún asesor de ${s.name} recibe avisos`,
        detail: `${count(off.length, "asesor tiene", "asesores tienen")} los avisos apagados.`,
        action: { ...configure, label: "Prender avisos" },
      })
    }

    const unrouted = stats?.fates?.["sin-linea"] ?? 0
    if (unrouted > 0) {
      items.push({
        id: `line:${s.id}`,
        tone: "warn",
        title: `${count(unrouted, "aviso", "avisos")} sin línea en ${s.name}`,
        detail: "Su destinatario no tiene una línea de WhatsApp activa: el mensaje espera hasta que la tenga.",
        action: { label: "Asignar línea", target: { tab: "configuracion", people: true } },
      })
    }
  }

  const names = new Map(data.subaccounts.map((s) => [s.id, s]))
  const failed = new Map<string, Thread[]>()
  for (const t of data.threads) {
    if (t.delivery?.status !== "failed" || firstAt(t) < now - DAY) continue
    failed.set(personKey(t), [...(failed.get(personKey(t)) ?? []), t])
  }
  for (const [person, threads] of failed) {
    items.push({
      id: `failed:${person}`,
      tone: "risk",
      title: `${count(threads.length, "mensaje no salió", "mensajes no salieron")} para ${nameOf(threads[0], names)}`,
      detail: threads[0].delivery?.error ?? "GoHighLevel no dijo por qué.",
      action: { label: "Ver mensaje", target: { tab: "conversaciones", person } },
    })
  }

  for (const row of teamsOf(data).flatMap((t) => t.people)) {
    if (row.state !== "ignora") continue
    items.push({
      id: `ignored:${row.key}`,
      tone: "warn",
      title: `${row.name} no atiende sus avisos`,
      detail: `Se le avisó de ${row.leads} leads en 7 días y ninguno se ha movido.`,
      action: { label: "Ver conversación", target: { tab: "conversaciones", person: row.key } },
    })
  }

  return items.sort((a, b) => Number(b.tone === "risk") - Number(a.tone === "risk"))
}

export function nameOf(thread: Thread, accounts: Map<string, Subaccount>) {
  if (thread.advisorId === "manager") return "Gerencia"
  return (
    accounts.get(thread.subaccountId)?.advisors.find((a) => a.id === thread.advisorId)?.name ??
    thread.recipientName ??
    "Alguien que ya no está"
  )
}

/* ------------------------------------------------------------ resultado */

/**
 * El motor mide desde el 23 de diciembre de 2026 y mira 14 días atrás: de lo
 * mandado antes de esto nunca se supo si se atendió.
 */
const MEASURED_SINCE = Date.parse("2026-12-09T07:06:00Z")

/** Desde cuándo se sabe si los avisos se atendieron. */
export const measuredSince = (data: LezgoIaData) =>
  !isMeasured(data) ? Infinity : data.source === "demo" ? 0 : MEASURED_SINCE

/** Se avisó de leads y alguno sigue igual. Lo que nunca se midió no cuenta. */
export const isUnattended = (thread: Thread, since: number) =>
  thread.delivery?.status === "sent" &&
  firstAt(thread) >= since &&
  (thread.leads?.length ?? 0) > (thread.attended?.length ?? 0)

/** En qué acabó un mensaje, para su etiqueta. */
export function resultOf(
  thread: Thread,
  answered: Set<string>,
  since: number,
): { tone: Tone; label: string } {
  const status = thread.delivery?.status
  if (status === "failed") return { tone: "risk", label: "No salió" }
  if (thread.kind === "question") {
    return thread.messages.some((m) => m.from === "ia")
      ? { tone: "live", label: "Contestada" }
      : { tone: "warn", label: "Sin contestar" }
  }
  if (status === "simulated") return { tone: "idle", label: "Simulado" }
  if (status === "logged") return { tone: "idle", label: "Solo anotado" }
  const leads = thread.leads?.length ?? 0
  const attended = thread.attended?.length ?? 0
  if (leads > 0 && attended === leads) {
    return { tone: "live", label: leads === 1 ? "Lead atendido" : `${leads} leads atendidos` }
  }
  if (attended > 0) return { tone: "build", label: `${attended} de ${leads} leads atendidos` }
  if (answered.has(thread.id)) return { tone: "live", label: "Contestó" }
  if (isUnattended(thread, since)) return { tone: "warn", label: "Sin atender" }
  return { tone: "idle", label: "Enviado" }
}

/* -------------------------------------------------------------- equipos */

export type PersonState =
  | "apagado"
  | "sin-whatsapp"
  | "sin-avisos"
  | "prueba"
  | "esperando"
  | "atiende"
  | "a-medias"
  | "ignora"

export const personStateInfo: Record<PersonState, { label: string; tone: Tone }> = {
  ignora: { label: "No atiende", tone: "risk" },
  "a-medias": { label: "Atiende a medias", tone: "warn" },
  "sin-whatsapp": { label: "No le llegan", tone: "warn" },
  atiende: { label: "Atiende", tone: "live" },
  esperando: { label: "Recién avisado", tone: "build" },
  prueba: { label: "En prueba", tone: "idle" },
  "sin-avisos": { label: "Nada que avisarle", tone: "idle" },
  apagado: { label: "Avisos apagados", tone: "idle" },
}

export type PersonRow = {
  /** `subcuenta:usuario`, para abrir su conversación. */
  key: string
  id: string
  name: string
  role: "manager" | "advisor"
  state: PersonState
  /** Últimos 7 días. */
  messages: number
  answered: number
  leads: number
  attended: number
  /** Avisos que se perdieron en la última revisión por tenerlos apagados. */
  lost: number
  lastAt: number | null
  hasThread: boolean
}

export type TeamView = { account: Subaccount; people: PersonRow[] }

/** Avisos con menos de esto no cuentan en contra: hay que darle tiempo. */
const GRACE_MS = DAY
/** Con menos leads avisados que esto no se dice que alguien "no atiende". */
const MIN_JUDGED = 3

const stateOrder: PersonState[] = [
  "ignora",
  "a-medias",
  "sin-whatsapp",
  "apagado",
  "esperando",
  "atiende",
  "prueba",
  "sin-avisos",
]

/** Las subcuentas con la IA activa, con su gente y qué hace cada quien con los avisos. */
export function teamsOf(data: LezgoIaData): TeamView[] {
  const now = Date.parse(data.now)
  const answered = answeredThreads(data.threads)
  const measured = isMeasured(data)
  const byPerson = new Map<string, Thread[]>()
  for (const t of data.threads) byPerson.set(personKey(t), [...(byPerson.get(personKey(t)) ?? []), t])
  const runOf = new Map(data.runs.map((r) => [r.subaccountId, r]))

  return activeOf(data).map((account) => {
    const people = account.advisors.map((advisor): PersonRow => {
      const role = iaRoleOf(advisor)
      const own = byPerson.get(`${account.id}:${advisor.id}`) ?? []
      // Los avisos a la gerencia van en un solo hilo aunque sean varias personas.
      const shared = role === "manager" ? (byPerson.get(`${account.id}:manager`) ?? []) : []
      const threads = [...own, ...shared]
      const week = threads.filter((t) => wasSent(t) && firstAt(t) >= now - 7 * DAY)
      const leads = new Set(week.flatMap((t) => t.leads ?? []))
      const attended = new Set(week.flatMap((t) => t.attended ?? []))
      // Para juzgar: lo que de verdad le llegó, y ya tuvo un día para atender.
      const judged = new Set(
        week.filter((t) => !t.test && firstAt(t) < now - GRACE_MS).flatMap((t) => t.leads ?? []),
      )
      const done = [...judged].filter((id) => attended.has(id)).length
      const lost = runOf.get(account.id)?.full?.stats.muted[advisor.id] ?? 0

      const state: PersonState =
        role === "advisor" && !advisor.alerts
          ? "apagado"
          : data.source === "ghl" && !advisor.phone
            ? "sin-whatsapp"
            : week.length === 0
              ? "sin-avisos"
              : week.every((t) => t.test)
                ? "prueba"
                : !measured || judged.size < MIN_JUDGED
                ? attended.size > 0 && attended.size === leads.size
                  ? "atiende"
                  : "esperando"
                : done === 0
                  ? "ignora"
                  : done < judged.size / 2
                    ? "a-medias"
                    : "atiende"
      return {
        key: own.length > 0 || role === "advisor" ? `${account.id}:${advisor.id}` : `${account.id}:manager`,
        id: advisor.id,
        name: advisor.name,
        role,
        state,
        messages: week.length,
        answered: week.filter((t) => answered.has(t.id)).length,
        leads: leads.size,
        attended: attended.size,
        lost,
        lastAt: threads.length > 0 ? Math.max(...threads.map(lastAt)) : null,
        hasThread: threads.length > 0,
      }
    })
    people.sort(
      (a, b) =>
        Number(b.role === "manager") - Number(a.role === "manager") ||
        stateOrder.indexOf(a.state) - stateOrder.indexOf(b.state) ||
        b.lost - a.lost ||
        a.name.localeCompare(b.name, "es"),
    )
    return { account, people }
  })
}

/* ---------------------------------------------------- qué falta activar */

export type Requirement = { id: string; label: string; ok: boolean; missing: string }

/**
 * Lo que necesita una subcuenta para que activarla sirva de algo, en el orden
 * en que conviene resolverlo.
 */
export function readinessOf(account: Subaccount): Requirement[] {
  const managers = account.advisors.filter((a) => iaRoleOf(a) === "manager")
  const team = account.advisors.filter((a) => iaRoleOf(a) === "advisor")
  const receivers = [...managers, ...team.filter((a) => a.alerts)]
  const mute = receivers.filter((a) => !a.phone)
  const watched = account.pipelines.flatMap((p) => p.stages).filter((r) => r.idle !== "off")
  return [
    {
      id: "pipeline",
      label: "Pipeline",
      ok: account.pipelines.length > 0,
      missing: "La app no lee sus pipelines",
    },
    {
      id: "manager",
      label: "Gerente",
      ok: managers.length > 0,
      missing: "Elegir quién es gerente",
    },
    {
      id: "team",
      label: "Asesores con avisos",
      ok: team.some((a) => a.alerts),
      missing: team.length === 0 ? "No tiene asesores en GHL" : "Prender avisos a los asesores",
    },
    {
      id: "phone",
      label: "WhatsApp",
      ok: receivers.length > 0 && mute.length === 0,
      missing:
        receivers.length === 0
          ? "Nadie recibe todavía"
          : `${mute.length === 1 ? "Falta el teléfono de" : "Faltan los teléfonos de"} ${list(mute.map((a) => a.name))}`,
    },
    {
      id: "stages",
      label: "Etapas vigiladas",
      ok: watched.length > 0,
      missing: "Elegir qué etapas vigila",
    },
  ]
}
