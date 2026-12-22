import { usageDays, type UsageReading } from "@/lib/clients/usage"
import { mexicoDay } from "@/lib/time"

/** Uso de ejemplo para el modo demo, relativo a hoy: un caso por estado. */
export function usageReadings(): Record<string, UsageReading> {
  const now = Date.now()
  const ago = (days: number) => new Date(now - days * 86_400_000).toISOString()
  const make = (
    perDay: (i: number) => number,
    messages: number,
    lastMessage: number | null,
  ): UsageReading => ({
    access: "ok",
    leadsByDay: Object.fromEntries(
      usageDays(mexicoDay()).map((d, i) => [d, perDay(i)]),
    ),
    lastLeadAt: ago(1),
    messages30: messages,
    messagesPrev30: messages,
    lastMessageAt: lastMessage === null ? null : ago(lastMessage),
    lastTeamMessageAt: lastMessage === null ? null : ago(lastMessage),
  })
  return {
    loc_9Xk2Qm4Tb: make((i) => 18 + (i % 5), 9_400, 0),
    loc_Nd4Hs8Pq: make((i) => (i < 30 ? 4 : 9), 1_250, 0),
    loc_Vz8Lp3Rq: { ...make(() => 0, 0, null), lastLeadAt: ago(74) },
    loc_Cs4Rf7Wn: make(() => 3, 380, 11),
    loc_Md2Wl9Pk: make((i) => (i === 41 ? 1_634 : 4), 2_100, 0),
  }
}
