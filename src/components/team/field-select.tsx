"use client"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

/** Un desplegable de opciones fijas con su nombre visible. */
export function FieldSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  value: T
  options: readonly { id: T; name: string }[]
  onChange: (next: T) => void
  className?: string
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const found = options.find((o) => o.id === next)
        if (found) onChange(found.id)
      }}
    >
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue>{(id: T) => options.find((o) => o.id === id)?.name ?? label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
