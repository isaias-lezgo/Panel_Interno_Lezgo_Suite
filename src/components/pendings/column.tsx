"use client"

import { useState } from "react"
import { ArrowRightLeftIcon, Trash2Icon } from "lucide-react"

import { PromptButton } from "@/components/pendings/prompt-button"
import { StatusChip } from "@/components/signal/status-chip"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  bucketName,
  isPendingBucket,
  PENDING_BUCKETS,
  type PendingBucket,
} from "@/lib/pendings/buckets"
import { daysAgo, type BoardColumn } from "@/lib/pendings/columns"
import { stampDateTime } from "@/lib/format"
import type { Pending } from "@/lib/types"
import { cn } from "@/lib/utils"

/**
 * El color de cada columna. El naranja queda fuera a propósito: es el de las
 * acciones. Nunca va solo: el nombre siempre está escrito al lado.
 */
export const TONE: Record<BoardColumn["id"], string> = {
  hoy: "var(--status-risk)",
  semana: "var(--status-live)",
  espera: "var(--status-warn)",
  "juan-carlos": "var(--chart-3)",
  isaias: "var(--chart-3)",
  ivan: "var(--chart-3)",
}

export const toneStyle = (tone: string) =>
  ({ "--tone": tone }) as React.CSSProperties

/** El marco de mosaicos y columnas: borde superior grueso del color del grupo. */
export const TONED_CARD =
  "rounded-lg border border-t-4 border-border border-t-(--tone) bg-card"

export const plural = (n: number, uno: string, varios: string) =>
  `${n} ${n === 1 ? uno : varios}`

/** Un pendiente recién escrito, mientras el servidor confirma. */
export const isDraft = (p: Pending) => p.id.startsWith("draft_")

export type RowActions = {
  onToggle: (id: string, done: boolean) => void
  onMove: (id: string, bucket: PendingBucket) => void
  onDelete: (id: string) => void
}

export function CountPill({ children }: { children: React.ReactNode }) {
  return (
    <span className="num shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
      {children}
    </span>
  )
}

/** Hechos que se ven de entrada, y cuántos más trae cada "Ver más". */
const DONE_FIRST = 8
const DONE_MORE = 20

/**
 * Los renglones de una columna: todo lo abierto y, si se piden, los hechos
 * más recientes. Los hechos solo crecen, así que el resto se pide.
 */
export function PendingRows({
  open,
  done,
  today,
  accountOf,
  showBucket,
  actions,
}: {
  open: Pending[]
  done: Pending[]
  /** Hoy en México, `YYYY-MM-DD`. */
  today: string
  accountOf: (p: Pending) => string
  /** En la columna de una persona, cada renglón dice cuándo toca. */
  showBucket: boolean
  actions: RowActions
}) {
  const [limit, setLimit] = useState(DONE_FIRST)
  const hidden = done.length - limit

  return (
    <>
      <ul className="divide-y divide-border">
        {[...open, ...done.slice(0, limit)].map((p) => (
          <Row
            key={p.id}
            pending={p}
            today={today}
            account={accountOf(p)}
            showBucket={showBucket}
            actions={actions}
          />
        ))}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          className="w-full border-t border-border px-4 py-2.5 text-left text-xs text-muted-foreground hover:bg-muted/30 hover:text-foreground"
          onClick={() => setLimit(limit + DONE_MORE)}
        >
          Ver <span className="num">{Math.min(hidden, DONE_MORE)}</span> más de{" "}
          <span className="num">{plural(hidden, "hecho", "hechos")}</span>
        </button>
      )}
    </>
  )
}

/*
 * Con ratón, las acciones aparecen al pasar por el renglón o al llegar con el
 * teclado. Donde no hay puntero que pasar encima —pantallas táctiles— se ven
 * siempre y son más grandes.
 */
const ACTION =
  "pointer-coarse:size-9 [@media(hover:hover)]:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"

function Row({
  pending,
  today,
  account,
  showBucket,
  actions,
}: {
  pending: Pending
  today: string
  account: string
  showBucket: boolean
  actions: RowActions
}) {
  // Un pendiente que el servidor todavía no confirma no se puede marcar ni
  // borrar: su id no existe en Neon.
  const draft = isDraft(pending)
  const when = pending.done
    ? `hecho ${daysAgo(pending.doneAt ?? pending.createdAt, today)}`
    : daysAgo(pending.createdAt, today)

  return (
    <li className="group px-4 py-2.5 hover:bg-muted/30">
      <label className="flex cursor-pointer items-start gap-3">
        <Checkbox
          className="mt-0.5"
          checked={pending.done}
          disabled={draft}
          onCheckedChange={(value) =>
            actions.onToggle(pending.id, value === true)
          }
        />
        <span className={cn("min-w-0 flex-1", pending.done && "opacity-70")}>
          {/* El color se acerca al del texto para que se lea en chico. */}
          <span className="block text-xs font-semibold text-[color-mix(in_oklab,var(--tone)_65%,var(--foreground))]">
            {account}
          </span>
          <span
            className={cn(
              "block text-sm leading-snug wrap-anywhere",
              pending.done && "text-muted-foreground line-through",
            )}
          >
            {pending.body}
          </span>
        </span>
      </label>
      <div className="mt-1 flex min-h-6 items-center gap-1 pl-7">
        <p className="num min-w-0 flex-1 text-xs text-muted-foreground">
          {draft ? (
            "guardando…"
          ) : (
            <span title={`Escrito el ${stampDateTime(pending.createdAt)}`}>
              {when}
            </span>
          )}
          {pending.id.startsWith("tb_") && " · Tablero de Claude"}
        </p>
        {/* "Esta semana" es lo normal y no se anuncia; lo hecho ya no toca. */}
        {showBucket && !pending.done && pending.bucket !== "semana" && (
          <StatusChip
            tone={pending.bucket === "hoy" ? "risk" : "warn"}
            className="shrink-0"
          >
            {bucketName(pending.bucket)}
          </StatusChip>
        )}
        {!pending.done && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className={cn(ACTION, "aria-expanded:opacity-100")}
                  disabled={draft}
                  title="Mover a otra columna"
                  aria-label={`Mover “${pending.body}” a otra columna`}
                />
              }
            >
              <ArrowRightLeftIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Mover a</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={pending.bucket}
                  onValueChange={(next) => {
                    if (isPendingBucket(next) && next !== pending.bucket) {
                      actions.onMove(pending.id, next)
                    }
                  }}
                >
                  {PENDING_BUCKETS.map((b) => (
                    <DropdownMenuRadioItem key={b.id} value={b.id} closeOnClick>
                      {b.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          className={ACTION}
          disabled={draft}
          title="Eliminar"
          aria-label={`Eliminar “${pending.body}”`}
          onClick={() => actions.onDelete(pending.id)}
        >
          <Trash2Icon />
        </Button>
      </div>
      {!pending.done && (
        <div className="mt-1.5 pl-7">
          <PromptButton
            pending={pending}
            account={pending.ghlLocationId ? account : null}
            disabled={draft}
          />
        </div>
      )}
    </li>
  )
}
