/** Pestañas de Lezgo IA. En un módulo sin "use client" para que la página
 * (servidor) pueda validar `?tab=` con el mismo listado. */
export type LezgoIaTab = "hoy" | "equipos" | "conversaciones" | "configuracion"

export const lezgoIaTabs: { value: LezgoIaTab; label: string }[] = [
  { value: "hoy", label: "Hoy" },
  { value: "equipos", label: "Equipos" },
  { value: "conversaciones", label: "Conversaciones" },
  { value: "configuracion", label: "Configuración" },
]

/** Las pestañas de antes, para que los enlaces guardados sigan llegando. */
const renamed: Record<string, LezgoIaTab> = {
  resumen: "hoy",
  mensajes: "conversaciones",
  bitacora: "conversaciones",
  padron: "configuracion",
}

export function parseLezgoIaTab(value: string | undefined): LezgoIaTab {
  if (value && renamed[value]) return renamed[value]
  return lezgoIaTabs.find((t) => t.value === value)?.value ?? "hoy"
}
