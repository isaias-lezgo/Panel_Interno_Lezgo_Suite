import { findImports, shiftDay } from "@/lib/clients/usage"
import { plain } from "@/lib/mcp/answer"

import { NO_SOURCE } from "./crm"
import { idleUsers } from "./examples"
import { mainFailure, median } from "./messages"
import type { MaintenanceStats } from "./reading"

/**
 * Qué hace mal una cuenta. En Neon vive la lectura (`MaintenanceStats`); los
 * hallazgos se deducen aquí cada vez que se muestran, así que mover un umbral
 * no pide volver a leer GHL.
 */

export const LIMITS = {
  E1: { base: 20, warn: 0.6, critical: 0.8 },
  E2: { base: 20, warn: 0.5 },
  /** Contactos nuevos en 30 días para hablar de citas o de asesores sin leads. */
  leads: 20,
  /** Con menos respuestas la mediana es la anécdota de una persona. */
  replies: 10,
  E3: { base: 50, pending: 20, closings: 0.03, wonBase: 5, noValue: 0.8 },
  E4: { base: 20, warn: 0.4, critical: 0.8 },
  E5: { base: 20, warn: 0.4, days: 14 },
  E6: { base: 10, warn: 0.4 },
  E7: { base: 20, stages: 16 },
  R1: { base: 15, warnMin: 60, criticalMin: 240, warn: 0.25, critical: 0.4 },
  R2: { base: 30, share: 0.3, minutes: 180 },
  R3: { base: 50, owned: 20, warn: 0.9, unknown: 0.3 },
  R4: { base: 5, warn: 0.6 },
  T1: { base: 20, abandoned: 20, share: 0.1, critical: 100, top: 0.8, users: 3 },
  T2: { users: 3, warn: 0.5 },
  T3: { replies: 10, times: 3, minutes: 60 },
  C1: { outbound: 30 },
  C2: { base: 10, warn: 0.3 },
  C3: { base: 5, warn: 0.5 },
  L1: { base: 20, warn: 0.4 },
  L2: { before: 20, rest: 0.7 },
  B1: { warn: 500 },
  B2: { dnd: 10, base: 30, share: 0.03 },
  B3: { base: 5, warn: 0.6 },
  S1: { ours: 3, count: 5, many: 50, warn: 0.05, critical: 0.2 },
  S2: { days: 30 },
} as const

export type SignalId =
  | "E1" | "E2" | "E3" | "E4" | "E5" | "E6" | "E7"
  | "R1" | "R2" | "R3" | "R4"
  | "T1" | "T2" | "T3"
  | "C1" | "C2" | "C3"
  | "L1" | "L2"
  | "B1" | "B2" | "B3"
  | "S1" | "S2"
  | "X1" | "X2" | "X3" | "X4" | "X5"

export type SignalInfo = {
  title: string
  /** Puntos: 3 = se pierden ventas hoy, 2 = se escapan leads, 1 = orden y datos. */
  tier: 1 | 2 | 3
  /** Dos señales con la misma solución no van en la misma tanda. */
  solution: string
  rule: string
}

/** En orden de importancia: así se desempata dentro de un nivel. */
export const SIGNALS: Record<SignalId, SignalInfo> = {
  X2: { title: "Leads calientes ignorados", tier: 3, solution: "X2", rule: "Claude encontró al menos 2 conversaciones con precio, crédito o visita sin respuesta" },
  R1: { title: "Tardan o no responden", tier: 3, solution: "bot", rule: "En 7 días: mediana de respuesta de más de 1 h en horario hábil, o 25% de las conversaciones sin respuesta en 24 h ni darse por perdidas" },
  S1: { title: "Mensajes fallidos", tier: 3, solution: "S1", rule: "En 7 días: 3 fallos porque el WhatsApp se cayó, no supo de qué número salir o no había saldo; 5 por una automatización mal armada; o 5% o más de lo enviado sin entregar" },
  R4: { title: "Un solo intento de contacto", tier: 3, solution: "seguimiento", rule: "De los leads de hace 8 a 21 días que no contestaron ni se dieron por perdidos, a 60% o más se les escribió un solo día" },
  R2: { title: "Sin respuesta fuera de horario", tier: 3, solution: "bot", rule: "30% o más de los mensajes llega fuera de horario y espera más de 3 h" },
  L2: { title: "Un origen se apagó", tier: 3, solution: "L2", rule: "Un origen que traía 20 leads o más lleva 7 días en cero y los demás siguen igual" },
  T1: { title: "Leads sin asesor y sin descartar", tier: 3, solution: "T1", rule: "20 leads abiertos o más, y 10% del embudo, con más de 2 semanas sin asesor, sin plática y sin darse por perdidos; o una sola persona con 80% y la mitad sin avanzar" },
  E4: { title: "Contactos sin oportunidad", tier: 2, solution: "E4", rule: "40% o más de los contactos de 30 días no tiene oportunidad" },
  E1: { title: "Leads amontonados en la primera etapa", tier: 2, solution: "embudo", rule: "60% o más de los leads con asesor lleva más de 7 días en la primera etapa" },
  X1: { title: "Se llevan al lead a su celular", tier: 2, solution: "X1", rule: "Claude encontró al menos 3 conversaciones que siguieron por fuera" },
  X5: { title: "Respuestas que cierran la plática", tier: 2, solution: "equipo", rule: "Claude encontró al menos 3 respuestas sin siguiente paso" },
  E2: { title: "Leads estancados", tier: 2, solution: "embudo", rule: "50% o más de los leads con asesor lleva más de 30 días en la misma etapa y sin plática esta semana" },
  E5: { title: "Una etapa atora el embudo", tier: 2, solution: "embudo", rule: "Una etapa intermedia junta 40% o más de los leads con asesor, con más de 14 días ahí" },
  T3: { title: "Un asesor rezagado", tier: 2, solution: "equipo", rule: "Un asesor tarda el triple que los demás y más de 1 h" },
  X3: { title: "Las mismas preguntas a mano", tier: 2, solution: "bot", rule: "Claude encontró la misma pregunta en al menos 4 conversaciones" },
  X4: { title: "El bot no suelta", tier: 2, solution: "X4", rule: "Claude encontró al menos 2 leads que pidieron una persona y siguió el bot" },
  C2: { title: "Muchas inasistencias", tier: 2, solution: "citas", rule: "30% o más de las citas marcadas no llegó" },
  T2: { title: "Asesores sin actividad", tier: 2, solution: "equipo", rule: "La mitad o más de los asesores, sin contar administradores, no tiene leads recientes ni mensajes en 7 días" },
  S2: { title: "Pagaron algo que no usan", tier: 2, solution: "S2", rule: "Algo entregado hace más de 30 días sin rastro en los últimos 7" },
  E3: { title: "Casi nada se gana ni se pierde", tier: 2, solution: "embudo", rule: "Las ganadas y perdidas de 90 días no llegan al 3% de las abiertas y hay 20 o más por decidir; o 80% o más de las ganadas sin monto" },
  B1: { title: "Base dormida", tier: 1, solution: "seguimiento", rule: "500 contactos o más sin actividad en 90 días" },
  C1: { title: "No usan calendarios o automatizaciones", tier: 1, solution: "C1", rule: "Con 20 contactos nuevos o más, ninguna cita en 30 días; o ningún mensaje automático en 7" },
  E6: { title: "Perdidos sin motivo", tier: 1, solution: "cierre", rule: "40% o más de lo que un asesor dio por perdido en 90 días no tiene motivo; lo que descartó el bot no cuenta" },
  L1: { title: "Leads sin origen", tier: 1, solution: "L1", rule: "40% o más de los contactos de 30 días no dice de dónde vino" },
  C3: { title: "Citas sin resultado", tier: 1, solution: "citas", rule: "En la mitad o más de las citas pasadas nadie marcó si llegó" },
  R3: { title: "Ya tienen asesor y solo les escribe el bot", tier: 1, solution: "R3", rule: "Con 20 leads asignados o más, 90% o más de lo que envían es automático" },
  B2: { title: "Piden no ser contactados", tier: 1, solution: "B2", rule: "10 bajas más en 30 días, o 3% o más de quienes escribieron lo pide" },
  B3: { title: "Ganados sin postventa", tier: 1, solution: "B3", rule: "A 60% o más de los ganados nadie les volvió a escribir" },
  E7: { title: "Embudo con demasiadas etapas", tier: 1, solution: "embudo", rule: "Más de 16 etapas" },
}

export type Finding = {
  signal: SignalId
  /** Estable: con ella se compara un envío contra la lectura de semanas después. */
  condition: string
  severity: "critical" | "warn"
  value: number
  format: "percent" | "minutes" | "count"
  /** Hacia dónde mejora. `zero`: solo se resuelve o sigue igual. */
  better: "down" | "zero"
  /** Sobre cuántos se midió. */
  base: number
  /** Para el equipo. */
  text: string
  /** Para el cliente, con `{cifra}`. Es el texto base si Claude no escribió uno. */
  paragraph: string
  /** Lo mismo cuando es el 100%: "el 100% de…" suena a máquina. */
  whole?: string
  /** `us`: nos toca a nosotros y no genera mensaje. */
  audience: "client" | "us"
}

export type SignalContext = {
  /** Zombi o en arranque: a esa cuenta no se le pide ordenar su embudo. */
  usOnly: boolean
  /** Contactos con `dnd` hace 30 días; `null` si no hay foto. */
  dnd30DaysAgo: number | null
  implementations: { name: string; stage: string; updatedAt: string; doneItems: string[] }[]
  /** Día de la lectura, en GMT-6. */
  today: string
}

export type Evaluation = {
  /** Uno por señal: el más grave. */
  findings: Finding[]
  /** Todo lo que se dispara: un envío se compara contra su propia condición. */
  firing: Finding[]
  /** Señales que no se pudieron juzgar, que no es lo mismo que ir bien. */
  insufficient: SignalId[]
}

export function formatValue({ value, format }: Pick<Finding, "value" | "format">): string {
  if (format === "percent") {
    const rounded = Math.round(value)
    // "100%" es todos: con uno que falte ya no es cierto.
    return `${rounded === 100 && value < 100 ? 99 : rounded}%`
  }
  if (format === "count") return Math.round(value).toLocaleString("es-MX")
  if (value < 59.5) return `${Math.round(value)} min`
  if (value < 48 * 60) return `${Math.round(value / 60)} h`
  return `${Math.round(value / 1440)} días`
}

type Draft = Partial<Finding> &
  Pick<Finding, "condition" | "value" | "format" | "base" | "paragraph"> & {
    /** Con `{cifra}`, igual que el párrafo. */
    text: string
  }

const make = (d: Draft): Finding => ({
  severity: "warn",
  better: "down",
  audience: "client",
  ...d,
  signal: d.condition.split(".")[0] as SignalId,
  text: d.text.replace("{cifra}", formatValue(d)),
})

const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0)
const level = (share: number, critical: number) =>
  share >= critical ? ("critical" as const) : ("warn" as const)

/** Lo que devuelve cada regla: hallazgos, nada, o "no se puede juzgar". */
type Verdict = (Finding | false)[] | "insufficient"

const AUTOMATION = /\b(bot|bots|ia|ai|chatbot|agente|automatizacion(es)?|workflows?)\b/

const hasAutomation = (i: SignalContext["implementations"][number]) =>
  [i.name, ...i.doneItems].some((t) => AUTOMATION.test(plain(t)))

/**
 * Una condición puede perder su base sin que su señal deje de juzgarse. Eso no
 * es haberla resuelto.
 */
export function canJudge(condition: string, r: MaintenanceStats, ctx: SignalContext): boolean {
  const { messages: m, closed } = r
  const enough = (n: number | undefined) => (n ?? LIMITS.replies) >= LIMITS.replies
  switch (condition) {
    // Reglas retiradas el 30 de diciembre de 2026: que no salgan no es haberlas resuelto.
    case "E1":
    case "E2":
    case "E5":
    case "E6":
    case "E3.sin_cierres":
    case "E7.sin_uso":
    case "T1.sin_asesor":
      return false
    case "C1.citas":
      return r.contacts.recent >= LIMITS.leads
    case "E3.sin_monto":
      return closed.won >= LIMITS.E3.wonBase
    case "R1.mediana":
      return enough(m.repliesInHours)
    case "T1.concentrado":
      return (r.advisorIds?.length ?? 0) >= LIMITS.T1.users
    case "B2.piden":
      return m.writers >= LIMITS.B2.base
    case "B2.bajas":
      return ctx.dnd30DaysAgo !== null
    // Sin saber quién mandó los mensajes no se puede decir que ya automatizaron.
    case "C1.automatizaciones":
      return m.outbound.automatic > 0
    default:
      return true
  }
}

export function evaluate(r: MaintenanceStats, ctx: SignalContext): Evaluation {
  const { funnel, closed, appointments: citas, messages: m } = r
  const L = LIMITS
  const sent = m.outbound.person + m.outbound.automatic + m.outbound.unknown
  const unknownShare = sent > 0 ? m.outbound.unknown / sent : 0

  // Ofrecerle un asistente a quien ya nos lo compró sería no conocer su cuenta.
  const bot = ctx.implementations.find(hasAutomation)
  const assistant = bot
    ? bot.stage === "live"
      ? "Conviene ajustar el asistente que ya tienes para que los atienda a todos."
      : "El asistente que te estamos preparando los va a atender al momento."
    : unknownShare > L.R3.unknown
      ? "Si nadie los está atendiendo, un asistente con IA puede contestarles al momento."
      : "Un asistente con IA les contesta al momento y le pasa a tu equipo los interesados."

  // Un día de importación no son leads: ni su origen ni su embudo dicen nada.
  const totals = Object.fromEntries(
    Object.entries(r.contacts.byDay).map(([day, d]) => [day, d.total]),
  )
  const imported = new Set(findImports(totals).map((i) => i.day))
  const days = Object.entries(r.contacts.byDay).filter(([day]) => !imported.has(day))
  const contacts = days.reduce((s, [, d]) => s + d.total, 0)
  const orphans = days.reduce((s, [, d]) => s + d.withoutOpportunity, 0)
  const noSource = days.reduce((s, [, d]) => s + (d.sources[NO_SOURCE] ?? 0), 0)

  const e4 = pct(orphans, contacts)
  /** Si los leads no entran al embudo, el embudo no los representa. */
  const blindFunnel = contacts >= L.E4.base && e4 >= L.E4.critical * 100
  const funnelBase = (base: number) => !blindFunnel && funnel.open >= base
  const noClosings = closed.won + closed.lost === 0
  /** Al equipo se le juzga por lo que tiene asignado; lo demás es del bot o de nadie. */
  const owned = funnel.owned ?? 0
  const teamBase = (base: number) => !blindFunnel && owned >= base

  const rules: Partial<Record<SignalId, () => Verdict>> = {
    E1: () => {
      if (!teamBase(L.E1.base)) return "insufficient"
      const share = pct(funnel.ownedFirst ?? 0, owned)
      const stage = funnel.firstStageName ? `"${funnel.firstStageName}"` : "la primera etapa"
      return [
        share >= L.E1.warn * 100 &&
          make({
            condition: "E1.con_asesor",
            severity: level(share, L.E1.critical * 100),
            value: share,
            format: "percent",
            base: owned,
            text: `{cifra} de sus leads con asesor llevan más de una semana en ${stage}`,
            paragraph: `El {cifra} de tus leads recientes con asesor lleva más de una semana en ${stage}. Si tus asesores los mueven de etapa, vas a ver dónde se te caen las ventas.`,
            whole: `Todos tus leads recientes con asesor llevan más de una semana en ${stage}. Si tus asesores los mueven de etapa, vas a ver dónde se te caen las ventas.`,
          }),
      ]
    },
    E2: () => {
      if (!teamBase(L.E2.base)) return "insufficient"
      const share = pct(funnel.ownedStale ?? 0, owned)
      return [
        share >= L.E2.warn * 100 &&
          make({
            condition: "E2.con_asesor",
            value: share,
            format: "percent",
            base: owned,
            text: "{cifra} de sus leads con asesor llevan más de un mes en la misma etapa y sin plática esta semana",
            paragraph:
              "El {cifra} de tus leads recientes con asesor lleva más de un mes sin avanzar. Conviene retomarlos o darlos por perdidos.",
            whole:
              "Todos tus leads recientes con asesor llevan más de un mes sin avanzar. Conviene retomarlos o darlos por perdidos.",
          }),
      ]
    },
    E3: () => {
      const closings = closed.won + closed.lost
      // Que no cierren solo es un problema si ya hay leads viejos que decidir.
      const pending = (funnel.abandoned ?? 0) + (funnel.ownedStale ?? 0)
      if (closings === 0 && (closed.truncated || !funnelBase(L.E3.base))) return "insufficient"
      if (funnel.owned === undefined && closed.won < L.E3.wonBase) return "insufficient"
      if (
        funnelBase(L.E3.base) &&
        !closed.truncated &&
        pending >= L.E3.pending &&
        closings <= funnel.open * L.E3.closings
      ) {
        return [
          make({
            condition: "E3.sin_decidir",
            value: closings,
            format: "count",
            better: "zero",
            base: funnel.open,
            text:
              closings === 0
                ? "Ninguna oportunidad ganada ni perdida en 90 días"
                : `Casi no cierran: {cifra} ${closings === 1 ? "ganada o perdida" : "ganadas o perdidas"} en 90 días`,
            paragraph:
              "En los últimos 3 meses casi ningún lead se marcó como ganado o perdido. Si los que ya no interesan pasan a perdidos, tu equipo ve de un vistazo a quién atender.",
          }),
        ]
      }
      const share = pct(closed.wonNoValue, closed.won)
      return [
        closed.won >= L.E3.wonBase &&
          share >= L.E3.noValue * 100 &&
          make({
            condition: "E3.sin_monto",
            value: share,
            format: "percent",
            base: closed.won,
            text: "{cifra} de sus ganadas no tienen monto",
            paragraph:
              "El {cifra} de tus ventas ganadas en 3 meses no tiene monto. Con el monto, tu tablero te dice cuánto vendiste y de dónde vino.",
            whole:
              "Ninguna de tus ventas ganadas en 3 meses tiene monto. Con el monto, tu tablero te dice cuánto vendiste y de dónde vino.",
          }),
      ]
    },
    E4: () =>
      contacts < L.E4.base
        ? "insufficient"
        : [
            e4 >= L.E4.warn * 100 &&
              make({
                condition: "E4",
                severity: level(e4, L.E4.critical * 100),
                value: e4,
                format: "percent",
                base: contacts,
                text: "{cifra} de sus contactos de 30 días no tienen oportunidad",
                paragraph:
                  "El {cifra} de tus contactos nuevos no llega a tu embudo, así que nadie les da seguimiento ahí. Se puede dejar automático para que entren solos.",
                whole:
                  "Ninguno de tus contactos nuevos llega a tu embudo, así que nadie les da seguimiento ahí. Se puede dejar automático para que entren solos.",
              }),
          ],
    E5: () => {
      if (!teamBase(L.E5.base)) return "insufficient"
      const stage = funnel.worstStage
      const share = stage ? pct(stage.count, owned) : 0
      return [
        stage !== null &&
          share >= L.E5.warn * 100 &&
          stage.medianDays > L.E5.days &&
          make({
            condition: "E5.con_asesor",
            value: share,
            format: "percent",
            base: owned,
            text: `{cifra} de sus leads con asesor se atoran en "${stage.name}", con ${stage.medianDays} días ahí`,
            paragraph: `El {cifra} de tus leads recientes con asesor está detenido en "${stage.name}". Vale la pena revisar qué les falta para pasar al siguiente paso.`,
          }),
      ]
    },
    E6: () => {
      const { lostOwned, lostOwnedNoReason = 0 } = closed
      if (lostOwned === undefined || lostOwned < L.E6.base) return "insufficient"
      const share = pct(lostOwnedNoReason, lostOwned)
      return [
        share >= L.E6.warn * 100 &&
          make({
            condition: "E6.con_asesor",
            value: share,
            format: "percent",
            base: lostOwned,
            text: "{cifra} de lo que sus asesores dieron por perdido no tiene motivo",
            paragraph:
              "El {cifra} de los leads que tus asesores dieron por perdidos en 3 meses no dice por qué. Con el motivo vas a saber qué corregir.",
            whole:
              "Ninguno de los leads que tus asesores dieron por perdidos en 3 meses dice por qué. Con el motivo vas a saber qué corregir.",
          }),
      ]
    },
    E7: () => {
      if (!funnelBase(L.E7.base)) return "insufficient"
      return [
        funnel.maxStages > L.E7.stages &&
          make({
            condition: "E7.etapas",
            value: funnel.maxStages,
            format: "count",
            base: funnel.totalStages,
            text: "Su embudo tiene {cifra} etapas",
            paragraph:
              "Tu embudo tiene {cifra} etapas. Con menos, tu equipo lo va a mantener al día más fácil.",
          }),
      ]
    },
    R1: () => {
      if (m.waiting < L.R1.base) return "insufficient"
      const share = pct(m.unanswered24h, m.waiting)
      const wait = (m.repliesInHours ?? L.replies) >= L.replies ? m.medianReplyMin : null
      return [
        share >= L.R1.warn * 100 &&
          make({
            condition: "R1.sin_respuesta",
            severity: level(share, L.R1.critical * 100),
            value: share,
            format: "percent",
            base: m.waiting,
            text: "{cifra} de quienes escriben no reciben respuesta en 24 h",
            paragraph:
              `El {cifra} de quienes te escriben no recibe respuesta en 24 horas. ${assistant}`,
            whole:
              `Nadie de quienes te escriben recibe respuesta en 24 horas. ${assistant}`,
          }),
        wait !== null &&
          wait > L.R1.warnMin &&
          make({
            condition: "R1.mediana",
            severity: level(wait, L.R1.criticalMin),
            value: wait,
            format: "minutes",
            base: m.waiting,
            text: "Tarda {cifra} en responder (mediana, en horario hábil)",
            paragraph:
              `Los leads que te escriben en horario de trabajo esperan {cifra} la primera respuesta. ${assistant}`,
          }),
      ]
    },
    R2: () => {
      if (m.inbound < L.R2.base) return "insufficient"
      const wait = m.medianOffHoursMin
      if ((m.repliesOffHours ?? L.replies) < L.replies) return "insufficient"
      return [
        m.inboundOffHours / m.inbound >= L.R2.share &&
          wait !== null &&
          wait > L.R2.minutes &&
          make({
            condition: "R2",
            value: wait,
            format: "minutes",
            base: m.inboundOffHours,
            text: "Quien escribe fuera de horario espera {cifra}",
            paragraph:
              `Muchos de tus leads escriben de noche o en fin de semana y esperan {cifra}. ${assistant}`,
          }),
      ]
    },
    R3: () => {
      const known = m.outbound.person + m.outbound.automatic
      // Mientras no haya asesor, que conteste el bot es lo que se busca.
      if (known < L.R3.base || unknownShare > L.R3.unknown || !teamBase(L.R3.owned)) return "insufficient"
      const share = pct(m.outbound.automatic, known)
      return [
        share >= L.R3.warn * 100 &&
          make({
            condition: "R3",
            value: share,
            format: "percent",
            base: known,
            text: "{cifra} de lo que envían es automático",
            paragraph:
              "Tus leads ya tienen asesor, pero el {cifra} de los mensajes que reciben es automático. Un mensaje personal de tu equipo en el momento clave ayuda a cerrar.",
          }),
      ]
    },
    R4: () => {
      if (r.follow.sampled < L.R4.base) return "insufficient"
      const share = pct(r.follow.singleAttempt, r.follow.sampled)
      return [
        share >= L.R4.warn * 100 &&
          make({
            condition: "R4",
            value: share,
            format: "percent",
            base: r.follow.sampled,
            text: "A {cifra} de los leads que no contestaron se les buscó un solo día o ninguno",
            paragraph:
              "Al {cifra} de los leads que no contestan se les busca una sola vez o ninguna. Una secuencia de varios días recupera a muchos sin trabajo extra.",
            whole:
              "A los leads que no contestan se les busca una sola vez o ninguna. Una secuencia de varios días recupera a muchos sin trabajo extra.",
          }),
      ]
    },
    T1: () => {
      const { abandoned } = funnel
      if (abandoned === undefined || !funnelBase(L.T1.base)) return "insufficient"
      const top = (funnel.topOwnerShare ?? 0) * 100
      const more = r.partial.includes("oportunidades") ? "más de " : ""
      return [
        abandoned >= L.T1.abandoned &&
          abandoned >= funnel.open * L.T1.share &&
          make({
            condition: "T1.abandonados",
            severity: level(abandoned, L.T1.critical),
            value: abandoned,
            format: "count",
            base: funnel.open,
            text: `${more ? "Más de {cifra}" : "{cifra}"} leads abiertos llevan más de 2 semanas sin asesor y nadie los ha dado por perdidos`,
            paragraph: `Tienes ${more}{cifra} leads abiertos con más de 2 semanas sin asesor y sin darse por perdidos. Conviene asignar los que valen la pena y pasar los demás a perdidos; se puede dejar automático.`,
          }),
        // Que uno lleve todo puede ser a propósito; que además se le junten, no.
        (r.advisorIds?.length ?? 0) >= L.T1.users &&
          owned >= L.T1.base &&
          top >= L.T1.top * 100 &&
          (funnel.ownedStale ?? 0) >= owned * L.E2.warn &&
          make({
            condition: "T1.concentrado",
            value: top,
            format: "percent",
            base: owned,
            text: "Un solo asesor tiene {cifra} de los leads recientes y la mitad o más no avanza",
            paragraph:
              "Una sola persona de tu equipo tiene el {cifra} de los leads recientes. Un reparto automático evita que se le junten.",
            whole:
              "Una sola persona de tu equipo tiene todos los leads recientes. Un reparto automático evita que se le junten.",
          }),
      ]
    },
    T2: () => {
      const team = r.advisorIds?.length ?? 0
      if (team < L.T2.users || contacts < L.leads || unknownShare > L.R3.unknown) return "insufficient"
      const share = pct(idleUsers(r).length, team)
      return [
        share >= L.T2.warn * 100 &&
          make({
            condition: "T2",
            value: share,
            format: "percent",
            base: team,
            text: "{cifra} de sus asesores no tienen leads recientes ni mensajes en 7 días",
            paragraph:
              "El {cifra} de los asesores de tu cuenta no tiene leads recientes ni mandó mensajes esta semana. Una capacitación corta los pone a trabajar en la plataforma.",
            whole:
              "Ninguno de los asesores de tu cuenta tiene leads recientes ni mandó mensajes esta semana. Una capacitación corta los pone a trabajar en la plataforma.",
          }),
      ]
    },
    T3: () => {
      const team = Object.values(m.byUser).filter(
        (u) => u.replies >= L.T3.replies && u.medianMin !== null,
      )
      if (team.length < 2) return "insufficient"
      const waits = team.map((u) => u.medianMin!).sort((a, b) => b - a)
      const usual = median(waits.slice(1))!
      return [
        waits[0] > L.T3.minutes &&
          waits[0] >= usual * L.T3.times &&
          make({
            condition: "T3",
            value: waits[0],
            format: "minutes",
            base: team.length,
            text: `Un asesor tarda {cifra} en responder; los demás, ${formatValue({ value: usual, format: "minutes" })}`,
            paragraph:
              "Hay una diferencia grande dentro de tu equipo: una persona tarda {cifra} en responder, mucho más que los demás. Conviene apoyarla o ajustar el reparto.",
          }),
      ]
    },
    C1: () => {
      return [
        contacts >= L.leads &&
          citas.past === 0 &&
          !citas.upcoming &&
          !citas.cancelled &&
          make({
            condition: "C1.citas",
            value: 0,
            format: "count",
            better: "zero",
            base: 0,
            text: "Ninguna cita en 30 días",
            paragraph:
              "En el último mes no se agendó ninguna cita en la plataforma. Con el calendario conectado, tus leads agendan solos y reciben su recordatorio.",
          }),
        // "Todo lo escribe tu equipo" pide saber quién mandó cada uno.
        sent >= L.C1.outbound &&
          m.outbound.unknown === 0 &&
          m.outbound.automatic === 0 &&
          make({
            condition: "C1.automatizaciones",
            value: 0,
            format: "count",
            better: "zero",
            base: sent,
            text: "Ningún mensaje automático en 7 días",
            paragraph:
              "Todo lo que envías lo escribe tu equipo a mano. Podemos dejar automática la bienvenida y el seguimiento.",
          }),
      ]
    },
    C2: () => {
      const marked = citas.showed + citas.noshow
      if (marked < L.C2.base) return "insufficient"
      const share = pct(citas.noshow, marked)
      return [
        share >= L.C2.warn * 100 &&
          make({
            condition: "C2",
            value: share,
            format: "percent",
            base: marked,
            text: "{cifra} de sus citas marcadas no llegaron",
            paragraph:
              "En el {cifra} de tus citas con resultado marcado, el lead no llegó. Con recordatorios y confirmación por WhatsApp suele bajar.",
          }),
      ]
    },
    C3: () => {
      if (citas.past < L.C3.base) return "insufficient"
      const share = pct(citas.unmarked, citas.past)
      return [
        share >= L.C3.warn * 100 &&
          make({
            condition: "C3",
            value: share,
            format: "percent",
            base: citas.past,
            text: "En {cifra} de sus citas nadie marcó si el lead llegó",
            paragraph:
              "En el {cifra} de tus citas pasadas nadie marcó si el lead llegó. Marcarlo toma un clic y te dice qué tan buenas son tus citas.",
            whole:
              "En ninguna de tus citas pasadas se marcó si el lead llegó. Marcarlo toma un clic y te dice qué tan buenas son tus citas.",
          }),
      ]
    },
    L1: () => {
      if (contacts < L.L1.base) return "insufficient"
      const share = pct(noSource, contacts)
      return [
        share >= L.L1.warn * 100 &&
          make({
            condition: "L1",
            value: share,
            format: "percent",
            base: contacts,
            text: "{cifra} de sus contactos nuevos no dicen de dónde vinieron",
            paragraph:
              "El {cifra} de tus contactos nuevos no dice de dónde vino. Si conectamos tus formularios y anuncios, vas a saber qué campaña te trae clientes.",
            whole:
              "Ninguno de tus contactos nuevos dice de dónde vino. Si conectamos tus formularios y anuncios, vas a saber qué campaña te trae clientes.",
          }),
      ]
    },
    L2: () => {
      const since = shiftDay(ctx.today, -7)
      const recent: Record<string, number> = {}
      const before: Record<string, number> = {}
      for (const [day, d] of days) {
        if (day >= ctx.today) continue
        const side = day >= since ? recent : before
        for (const [source, n] of Object.entries(d.sources)) side[source] = (side[source] ?? 0) + n
      }
      const total = (o: Record<string, number>, skip?: string) =>
        Object.entries(o).reduce((s, [k, n]) => (k === skip ? s : s + n), 0)
      const sources = Object.entries(before)
        .filter(([source, n]) => source !== NO_SOURCE && n >= L.L2.before)
        .sort((a, b) => b[1] - a[1])
      if (sources.length === 0) return "insufficient"
      const off = sources.find(([source]) => {
        const rest = total(before, source)
        // Si todo cayó, no se apagó un origen: es una baja de leads, y eso lo ve Uso.
        return !recent[source] && rest > 0 && total(recent, source) / 7 >= (rest / 23) * L.L2.rest
      })
      return [
        off !== undefined &&
          make({
            condition: `L2.${off[0]}`,
            value: off[1],
            format: "count",
            better: "zero",
            base: total(before),
            text: `"${off[0]}" trajo {cifra} leads el mes pasado y lleva 7 días en cero`,
            paragraph: `Tus leads de "${off[0]}" se detuvieron hace una semana, y los demás siguen llegando igual. Revisa si la campaña o el formulario siguen activos.`,
          }),
      ]
    },
    B1: () => [
      r.dormant >= L.B1.warn &&
        make({
          condition: "B1",
          value: r.dormant,
          format: "count",
          base: r.dormant,
          text: "{cifra} contactos sin actividad en 90 días",
          paragraph:
            "Tienes {cifra} contactos sin actividad en 90 días. Una campaña de reactivación puede sacar ventas de leads que ya pagaste.",
        }),
    ],
    B2: () => {
      const more = ctx.dnd30DaysAgo === null ? null : r.dnd - ctx.dnd30DaysAgo
      const judged = m.writers >= L.B2.base
      if (!judged && more === null) return "insufficient"
      const share = pct(m.optOutContacts, m.writers)
      return [
        judged &&
          share >= L.B2.share * 100 &&
          make({
            condition: "B2.piden",
            value: share,
            format: "percent",
            base: m.writers,
            text: "{cifra} de quienes escribieron piden que ya no les escriban",
            paragraph:
              "El {cifra} de quienes te escribieron esta semana pidió no recibir más mensajes. Conviene separar tu base y mandar menos, pero mejor dirigido.",
          }),
        more !== null &&
          more >= L.B2.dnd &&
          make({
            condition: "B2.bajas",
            value: more,
            format: "count",
            base: r.dnd,
            text: "{cifra} contactos más en \"no molestar\" que hace 30 días",
            paragraph:
              "En el último mes, {cifra} contactos pidieron no recibir más mensajes. Conviene separar tu base y mandar menos, pero mejor dirigido.",
          }),
      ]
    },
    B3: () => {
      if (noClosings || r.aftercare.sampled < L.B3.base) return "insufficient"
      const share = pct(r.aftercare.silent, r.aftercare.sampled)
      return [
        share >= L.B3.warn * 100 &&
          make({
            condition: "B3",
            value: share,
            format: "percent",
            base: r.aftercare.sampled,
            text: "A {cifra} de sus ganados nadie les volvió a escribir",
            paragraph:
              "Al {cifra} de tus clientes ganados nadie le volvió a escribir. Un mensaje automático puede pedirles reseña y referidos.",
            whole:
              "A tus clientes ganados nadie les volvió a escribir. Un mensaje automático puede pedirles reseña y referidos.",
          }),
      ]
    },
    S1: () => {
      const ours = (condition: string, value: number, severity: Finding["severity"], text: string) =>
        make({
          condition, value, severity, text, format: "count", base: sent, paragraph: "", audience: "us",
        })
      // Las fotos anteriores al 29 de diciembre de 2026 no separan estos dos.
      const { disconnected, funds, setup, unrouted = 0, recovered = 0 } = m.failed
      const size = (n: number) => (n >= L.S1.many ? ("critical" as const) : ("warn" as const))
      const social = (m.unroutedSocial ?? 0) * 2 >= unrouted
      const known = [
        disconnected >= L.S1.ours &&
          ours("S1.desconectado", disconnected, "critical", "Un número de WhatsApp no está conectado: {cifra} mensajes no salieron"),
        funds >= L.S1.ours &&
          ours("S1.saldo", funds, "critical", "Sin saldo: {cifra} mensajes no salieron"),
        setup >= L.S1.count &&
          ours("S1.configuracion", setup, size(setup), "Una automatización está mal armada: {cifra} mensajes no salieron"),
        unrouted >= L.S1.ours &&
          ours("S1.sin_numero", unrouted, size(unrouted), social
            ? "Una automatización le manda WhatsApp a quien escribió por Messenger o Instagram: {cifra} mensajes no salieron"
            : "GoHighLevel no supo desde qué número mandar {cifra} WhatsApp y no salieron"),
        recovered >= L.S1.ours &&
          ours("S1.caida", recovered, "warn", "Su WhatsApp se cayó y ya volvió: {cifra} mensajes no salieron"),
      ].filter((f) => f !== false)
      if (known.length > 0) return known
      const failed = Object.values(m.failed).reduce((s, n) => s + n, 0)
      const share = pct(failed, sent)
      if (failed < L.S1.count || share < L.S1.warn * 100) return []
      const kind = mainFailure(m.failed)
      const why = {
        meta: "WhatsApp frenó los promocionales",
        invalid: "números sin WhatsApp",
        disconnected: "un número de WhatsApp sin conectar",
        recovered: "su WhatsApp se cayó un rato",
        unrouted: "no supo desde qué número salir",
        funds: "sin saldo",
        setup: "una automatización mal armada",
        other: "motivo por revisar",
      }[kind]
      return [
        make({
          condition: "S1.sin_entregar",
          severity: level(share, L.S1.critical * 100),
          value: share,
          format: "percent",
          base: sent,
          text: `{cifra} de sus mensajes no se entregan: ${why}`,
          audience: kind === "meta" || kind === "invalid" ? "client" : "us",
          paragraph:
            kind === "invalid"
              ? "El {cifra} de tus mensajes no llega, sobre todo porque hay números que no tienen WhatsApp. Limpiar la base mejora tus resultados."
              : "El {cifra} de tus mensajes no llega, sobre todo porque WhatsApp limita los promocionales. Conviene mandar menos y a quien sí te contesta.",
        }),
      ]
    },
    S2: () => {
      const live = ctx.implementations.filter(
        (i) => i.stage === "live" && i.updatedAt <= shiftDay(ctx.today, -L.S2.days),
      )
      if (live.length === 0) return "insufficient"
      const automation = live.find(hasAutomation)
      const whatsapp = live.some((i) => i.doneItems.some((t) => plain(t).includes("whatsapp api")))
      const unused = (condition: string, text: string) =>
        make({
          condition, value: 0, format: "count", better: "zero", base: live.length,
          text, paragraph: "", audience: "us",
        })
      return [
        automation !== undefined &&
          m.outbound.automatic === 0 &&
          unused("S2.automatizacion", `Le entregamos "${automation.name}" y no hay mensajes automáticos en 7 días`),
        whatsapp &&
          m.whatsappApi === 0 &&
          unused("S2.whatsapp", "Le entregamos WhatsApp API y no hay mensajes por ahí en 7 días"),
      ]
    },
  }

  const findings: Finding[] = []
  const firing: Finding[] = []
  const insufficient: SignalId[] = []
  for (const id of Object.keys(SIGNALS) as SignalId[]) {
    const verdict = rules[id]?.()
    if (!verdict) continue
    if (verdict === "insufficient") {
      insufficient.push(id)
      continue
    }
    const found = verdict.filter((f) => f !== false)
    firing.push(...found)
    // Una cifra por señal: la más grave y, entre iguales, la primera.
    const worst = found.find((f) => f.severity === "critical") ?? found[0]
    if (worst && (!ctx.usOnly || worst.audience === "us")) findings.push(worst)
  }
  return { findings, firing, insufficient }
}
