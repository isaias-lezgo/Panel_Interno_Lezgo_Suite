"use client"

import { useSyncExternalStore } from "react"
import { SlidersHorizontalIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  defaultFields,
  fieldLabel,
  fieldOrder,
  readFields,
  type FieldKey,
} from "@/lib/clients/fields"

const CLAVE = "lezgo.clientes.campos"
/** La de la tabla anterior; `readFields` la traduce mientras no haya una nueva. */
const CLAVE_VIEJA = "lezgo.clientes.columnas"

/**
 * La elección vive fuera de React —en `localStorage`— y por eso se lee con
 * `useSyncExternalStore`: el servidor devuelve los de siempre y el navegador
 * los guardados, sin que el primer render pinte un HTML distinto al del
 * servidor. `guardados` se conserva para que la instantánea sea estable.
 */
let guardados: FieldKey[] | null = null
const oyentes = new Set<() => void>()

function leer(): FieldKey[] {
  if (guardados) return guardados
  try {
    guardados = readFields(
      localStorage.getItem(CLAVE),
      localStorage.getItem(CLAVE_VIEJA),
    )
  } catch {
    // Un navegador sin almacenamiento se queda con los de siempre.
    guardados = defaultFields
  }
  return guardados
}

function escribir(next: FieldKey[]) {
  guardados = next
  try {
    localStorage.setItem(CLAVE, JSON.stringify(next))
  } catch {}
  for (const o of oyentes) o()
}

function suscribir(cb: () => void) {
  oyentes.add(cb)
  return () => {
    oyentes.delete(cb)
  }
}

export function useFields() {
  const fields = useSyncExternalStore(suscribir, leer, () => defaultFields)

  const toggle = (key: FieldKey, on: boolean) =>
    escribir(
      on
        ? fieldOrder.filter((c) => c === key || fields.includes(c))
        : fields.filter((c) => c !== key),
    )

  return { fields, toggle, reset: () => escribir(defaultFields) }
}

export function FieldPicker({
  fields,
  toggle,
  reset,
}: ReturnType<typeof useFields>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" size="sm" aria-label="Elegir qué datos se ven">
            <SlidersHorizontalIcon aria-hidden />
            Campos
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Datos visibles</DropdownMenuLabel>
          {fieldOrder.map((key) => (
            <DropdownMenuCheckboxItem
              key={key}
              checked={fields.includes(key)}
              closeOnClick={false}
              onCheckedChange={(on) => toggle(key, on)}
            >
              {fieldLabel[key]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={reset}>Restablecer</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
