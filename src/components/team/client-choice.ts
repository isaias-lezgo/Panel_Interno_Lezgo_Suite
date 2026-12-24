import type { PickerOption } from "@/components/clients/link-picker"
import type { ActivityFields } from "@/lib/team/activities"
import type { ClientChoice } from "@/lib/team/write"

/** El valor del selector: `loc:…`, `cl:…`, `int` o vacío. */
export const NONE = ""
export const INTERNAL = "int"

export function toChoice(value: string): ClientChoice {
  if (value === INTERNAL) return { type: "internal" }
  if (value.startsWith("loc:")) return { type: "location", value: value.slice(4) }
  if (value.startsWith("cl:")) return { type: "client", value: value.slice(3) }
  return { type: "none" }
}

export const choiceOf = (a: ActivityFields) =>
  a.internal ? INTERNAL : a.ghlLocationId ? `loc:${a.ghlLocationId}` : a.clientId ? `cl:${a.clientId}` : NONE

export const FIXED_OPTIONS: PickerOption[] = [
  { value: INTERNAL, label: "Interno (Lezgo)", detail: "Trabajo propio, sin cliente" },
  { value: NONE, label: "Cliente por confirmar" },
]
