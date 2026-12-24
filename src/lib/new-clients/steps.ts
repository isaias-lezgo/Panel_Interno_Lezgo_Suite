import { daysBetween, mexicoDay } from "@/lib/time"

/**
 * Las reglas de "Clientes nuevos": los pasos de los primeros 7 días, en qué
 * estado va cada uno y cuándo avisar. Puro y sin red; quien lee GHL y Stripe
 * es `sync.ts`.
 */

export const GOAL_DAYS = 7
export const ALERT_HOURS = 48
export const TRAINING_SESSIONS = 4

export const STEPS = [
  {
    id: "onboarding",
    label: "Onboarding generado",
    short: "Onboarding",
    how: "Se detecta con una cita en el calendario Onboarding de Lezgo Suite.",
  },
  {
    id: "whatsapp",
    label: "WhatsApp conectado",
    short: "WhatsApp",
    how: "Se detecta cuando entra un mensaje, o sale uno y se entrega.",
  },
  {
    id: "assignment",
    label: "Asignación de leads activa",
    short: "Asignación",
    how: "Se detecta cuando al menos la mitad de los últimos leads tiene asesor.",
  },
  {
    id: "payment",
    label: "Método de pago configurado",
    short: "Método de pago",
    how: "Se detecta con un método de pago guardado en su cliente de Stripe.",
  },
  {
    id: "training",
    label: "Capacitación completada",
    short: "Capacitación",
    how: `Se detecta con ${TRAINING_SESSIONS} sesiones marcadas como asistidas en GoHighLevel.`,
  },
] as const

export type StepId = (typeof STEPS)[number]["id"]
export const STEP_IDS: StepId[] = STEPS.map((s) => s.id)
export const isStepId = (id: string): id is StepId => STEP_IDS.includes(id as StepId)

/** Lo que dijo la última lectura de un paso. */
export type Check =
  | { state: "done"; at: string; detail: string }
  | { state: "pending" | "unverified"; detail: string }

/** Un paso ya hecho, como se guarda. Uno detectado puede estar además a mano. */
export type StepRow = {
  step: StepId
  source: "detected" | "manual"
  completedAt: string
  detail: string | null
}

export type StepState = "detected" | "manual" | "pending" | "unverified"

export const stateLabel: Record<
  StepState,
  { label: string; tone: "live" | "build" | "warn" | "idle" }
> = {
  detected: { label: "Detectado", tone: "live" },
  manual: { label: "Marcado a mano", tone: "build" },
  pending: { label: "Pendiente", tone: "idle" },
  unverified: { label: "No se pudo verificar", tone: "warn" },
}

export type Step = {
  id: StepId
  label: string
  required: boolean
  state: StepState
  /** Cuándo se completó. */
  at: string | null
  detail: string
}

/** Qué pasos son obligatorios. Un paso que no viene lo es. */
export type Required = Partial<Record<StepId, boolean>>

export const isDone = (s: Pick<Step, "state">) => s.state === "detected" || s.state === "manual"

/** Lo detectado manda sobre lo marcado a mano, y lo hecho sobre la última lectura. */
export function buildSteps(
  rows: StepRow[],
  checks: Partial<Record<StepId, Check>> | null,
  required: Required,
): Step[] {
  return STEPS.map(({ id, label }) => {
    const base = { id, label, required: required[id] !== false }
    const row =
      rows.find((r) => r.step === id && r.source === "detected") ??
      rows.find((r) => r.step === id)
    if (row) {
      return { ...base, state: row.source, at: row.completedAt, detail: row.detail ?? "" }
    }
    const check = checks?.[id]
    if (!check || check.state === "done") {
      return { ...base, state: "unverified", at: null, detail: "Todavía no se lee." }
    }
    return { ...base, state: check.state, at: null, detail: check.detail }
  })
}

/** El primer paso obligatorio que falta: ahí está atorado. */
export const stuckAt = (steps: Step[]) => steps.find((s) => s.required && !isDone(s)) ?? null

export const isFinished = (steps: Step[]) => stuckAt(steps) === null

/** El día en que va: el de la apertura es el 1. */
export const dayNumber = (startedAt: string, now: Date) =>
  Math.max(1, daysBetween(mexicoDay(startedAt), mexicoDay(now)) + 1)

export const isLate = (startedAt: string, now: Date) => dayNumber(startedAt, now) > GOAL_DAYS

const past48 = (startedAt: string, now: Date) =>
  now.getTime() - Date.parse(startedAt) >= ALERT_HOURS * 3_600_000

/**
 * Toca avisar: ya pasaron 48 horas y se sabe que no hay onboarding. Si no se
 * pudo verificar no se avisa: sería decirle al vendedor algo que no consta.
 */
export function alertDue(startedAt: string, steps: Step[], now: Date) {
  return past48(startedAt, now) && steps.some((s) => s.id === "onboarding" && s.state === "pending")
}

/** Pasaron 48 horas y no hay cómo saber si agendó: alguien tiene que mirarlo. */
export function onboardingUnknown(startedAt: string, steps: Step[], now: Date) {
  return (
    past48(startedAt, now) && steps.some((s) => s.id === "onboarding" && s.state === "unverified")
  )
}

/** Primero los atrasados, luego los que tienen alerta, y en cada grupo el que lleva más días. */
export function byUrgency<T extends { late: boolean; flagged: boolean; startedAt: string }>(
  a: T,
  b: T,
) {
  return (
    Number(b.late) - Number(a.late) ||
    Number(b.flagged) - Number(a.flagged) ||
    a.startedAt.localeCompare(b.startedAt)
  )
}

/* ------------------------------------------------------------------ entrada */

export type Entry =
  | { status: "active"; origin: "created" | "moved"; startedAt: string }
  | { status: "known" | "dismissed" }

const DAY = 86_400_000
/** En la primera revisión, qué tan reciente es "nueva". */
const FIRST_SCAN_DAYS = 30
/** Una subcuenta recién creada puede tardar en salir en la búsqueda de GHL. */
const CREATED_MARGIN = 2 * DAY

/**
 * Qué hacer con una subcuenta que el panel no había visto. GHL conserva la
 * fecha de creación original al mudar una cuenta de agencia: si es vieja y
 * antes no estaba, se mudó, y su día 1 es cuando apareció.
 */
export function classifyLocation(
  location: { name: string; dateAdded: string | null },
  lastScanAt: string | null,
  now: Date,
): Entry {
  // Nuestras propias subcuentas ("Lezgo IA", "Lezgo Suite Operaciones").
  if (/^\s*lezgo\b/i.test(location.name)) return { status: "dismissed" }
  const created = location.dateAdded ? Date.parse(location.dateAdded) : NaN
  if (!lastScanAt) {
    return created >= now.getTime() - FIRST_SCAN_DAYS * DAY
      ? { status: "active", origin: "created", startedAt: location.dateAdded! }
      : { status: "known" }
  }
  return created >= Date.parse(lastScanAt) - CREATED_MARGIN
    ? { status: "active", origin: "created", startedAt: location.dateAdded! }
    : { status: "active", origin: "moved", startedAt: now.toISOString() }
}
