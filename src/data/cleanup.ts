import type { CleanupInput } from "@/lib/cleanup/rules"

/** Subcuentas de ejemplo para Limpieza, relativas a hoy: un caso por grupo. */
export function demoCleanup(now: Date): CleanupInput[] {
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()
  const base = {
    dateAdded: ago(300),
    readAt: ago(0),
    client: null,
    payment: null,
    onboarding: false,
    openPendings: 0,
    openImplementations: 0,
  }
  const seen = (contacts: number, days: number) => ({
    access: "ok" as const,
    contacts,
    lastContactAt: ago(days),
    lastMessageAt: ago(days),
  })
  const off = { access: "inactive" as const, contacts: null, lastContactAt: null, lastMessageAt: null }
  return [
    { ...base, id: "loc_demo_1", name: "Casa Prueba", reading: seen(5, 120) },
    { ...base, id: "loc_demo_2", name: "Inmobiliaria Norte", reading: off, client: { name: "Inmobiliaria Norte", orphaned: true } },
    { ...base, id: "loc_demo_3", name: "Base de datos 2025", reading: seen(4_820, 95) },
    { ...base, id: "loc_demo_4", name: "Torre Sur", reading: off, payment: { state: "overdue" }, client: { name: "Torre Sur", orphaned: false } },
    { ...base, id: "loc_demo_5", name: "Vivanta", reading: seen(930, 1), payment: { state: "ok" }, client: { name: "Vivanta", orphaned: false } },
  ]
}
