import { formatInMexico, mexicoDay } from "@/lib/time"

/** Semanas de lunes a domingo. Los días son `YYYY-MM-DD` y no llevan zona. */

export function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export const isDay = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  addDays(value, 0) === value

/** El lunes de la semana de `day`. */
export const mondayOf = (day: string) =>
  addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))

/** El lunes que pide la URL; cualquier día de la semana sirve. */
export const parseWeek = (value: unknown, today = mexicoDay()) =>
  mondayOf(isDay(value) ? value : today)

export const weekDays = (monday: string) =>
  Array.from({ length: 7 }, (_, i) => addDays(monday, i))

const short = (day: string) => formatInMexico(day, "es-MX", { day: "numeric", month: "short" })

export const rangeLabel = (from: string, to: string) =>
  `${short(from)} al ${short(to)} de ${to.slice(0, 4)}`

export const dayLabel = (day: string) =>
  formatInMexico(day, "es-MX", { weekday: "long", day: "numeric", month: "short" })

/**
 * Lo que cubre la junta del jueves de esa semana: del jueves anterior al
 * miércoles. Con lunes a jueves se perdería lo hecho el jueves por la tarde y
 * el viernes.
 */
export const meetingPeriod = (monday: string) => ({
  from: addDays(monday, -4),
  to: addDays(monday, 2),
  meeting: addDays(monday, 3),
})

/** Pasado el jueves, lo que sigue es la junta de la otra semana. */
export const nextMeetingWeek = (today: string) => {
  const monday = mondayOf(today)
  return today > addDays(monday, 3) ? addDays(monday, 7) : monday
}
