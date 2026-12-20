"use client"

import { ChevronRightIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  iaRoleLabel,
  iaRoleOf,
  overriddenKeys,
  relativeTime,
  type Advisor,
  type IaRole,
  type SettingValues,
} from "@/data/lezgo-ia"
import { initials } from "@/lib/format"
import { cn } from "@/lib/utils"

export function AdvisorsTable({
  advisors,
  teamSettings,
  selectedId,
  now,
  onSelect,
  onAlertsChange,
  onRoleChange,
}: {
  now: string
  advisors: Advisor[]
  teamSettings: SettingValues
  /** Asesor cuyos ajustes se están editando, si no es el equipo. */
  selectedId?: string
  onSelect: (advisorId: string) => void
  onAlertsChange: (advisorId: string, alerts: boolean) => void
  /** `null` devuelve el rol a lo que diga GHL. */
  onRoleChange: (advisorId: string, role: IaRole | null) => void
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-4">Asesor</TableHead>
          <TableHead>Rol en Lezgo IA</TableHead>
          <TableHead className="text-right">Leads</TableHead>
          <TableHead className="text-right">Responde en</TableHead>
          <TableHead>Última actividad</TableHead>
          <TableHead className="text-right">Avisos de IA</TableHead>
          <TableHead className="pr-4 text-right">Ajustes</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {advisors.map((advisor) => {
          const minutes = advisor.responseMinutes
          const slow = minutes !== null && minutes > 45
          const own = overriddenKeys(teamSettings, advisor).length
          const selected = advisor.id === selectedId
          return (
            <TableRow
              key={advisor.id}
              data-state={selected ? "selected" : undefined}
              className={cn(selected && "bg-accent/60")}
            >
              <TableCell className="pl-4">
                <span className="flex items-center gap-2.5">
                  <span
                    aria-hidden
                    className="num grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-[10px] font-medium"
                  >
                    {initials(advisor.name)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{advisor.name}</span>
                    {advisor.email && (
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {advisor.email}
                      </span>
                    )}
                  </span>
                </span>
              </TableCell>
              <TableCell>
                <RoleSelect
                  advisor={advisor}
                  onChange={(role) => onRoleChange(advisor.id, role)}
                />
              </TableCell>
              <TableCell
                className={cn(
                  "num text-right",
                  advisor.activeLeads === null && "text-muted-foreground",
                )}
              >
                {advisor.activeLeads ?? "—"}
              </TableCell>
              <TableCell
                className={cn(
                  "num text-right",
                  slow && "text-status-warn",
                  !minutes && "text-muted-foreground",
                )}
              >
                {!minutes
                  ? "—"
                  : minutes >= 60
                    ? `${Math.round(minutes / 60)} h`
                    : `${minutes} min`}
              </TableCell>
              <TableCell className="num text-muted-foreground">
                {relativeTime(advisor.lastActiveAt, now)}
              </TableCell>
              <TableCell className="text-right">
                <Switch
                  size="sm"
                  checked={advisor.alerts}
                  onCheckedChange={(checked) =>
                    onAlertsChange(advisor.id, checked)
                  }
                  aria-label={`Avisos de IA para ${advisor.name}`}
                />
              </TableCell>
              <TableCell className="pr-4 text-right">
                <Button
                  variant={selected ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => onSelect(advisor.id)}
                  aria-pressed={selected}
                  className={cn(!selected && own === 0 && "text-muted-foreground")}
                >
                  {own > 0 ? (
                    <>
                      <span className="num">{own}</span>{" "}
                      {own === 1 ? "propio" : "propios"}
                    </>
                  ) : (
                    "Como el equipo"
                  )}
                  <ChevronRightIcon aria-hidden />
                </Button>
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

/**
 * Gerente o asesor ante Lezgo IA. "Como en GHL" deja que decida el rol del
 * usuario allá (admin → gerente); elegir uno lo fija para esta subcuenta.
 * El gerente recibe el resumen y lo que no tiene asesor asignado.
 */
function RoleSelect({
  advisor,
  onChange,
}: {
  advisor: Advisor
  onChange: (role: IaRole | null) => void
}) {
  const fromGhl = iaRoleOf({ role: advisor.role })
  const ghlRole = advisor.role === "admin" ? "admin" : "usuario"
  const label = (value: string) =>
    value === "auto" ? iaRoleLabel[fromGhl] : iaRoleLabel[value as IaRole]
  return (
    <div className="flex flex-col gap-0.5">
      <Select
        value={advisor.iaRole ?? "auto"}
        onValueChange={(v) => onChange(v === "auto" ? null : (v as IaRole))}
      >
        <SelectTrigger
          size="sm"
          className="w-32"
          aria-label={`Rol de ${advisor.name} en Lezgo IA`}
        >
          <SelectValue>{(v: string) => label(v)}</SelectValue>
        </SelectTrigger>
        <SelectContent className="min-w-52">
          <SelectItem value="auto">Como en GHL · {iaRoleLabel[fromGhl]}</SelectItem>
          <SelectItem value="manager">{iaRoleLabel.manager}</SelectItem>
          <SelectItem value="advisor">{iaRoleLabel.advisor}</SelectItem>
        </SelectContent>
      </Select>
      <span className="text-[11px] text-muted-foreground">
        {advisor.iaRole ? `Elegido · ${ghlRole} en GHL` : `Automático · ${ghlRole} en GHL`}
      </span>
    </div>
  )
}
