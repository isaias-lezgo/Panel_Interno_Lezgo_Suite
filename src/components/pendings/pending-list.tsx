"use client"

import { useMemo, useOptimistic, useState, useTransition } from "react"
import { ChevronsDownUpIcon, ChevronsUpDownIcon } from "lucide-react"

import {
  createPending,
  deletePending,
  reorderPendingGroups,
  setPendingNotUrgent,
  togglePending,
} from "@/app/(panel)/pendientes/actions"
import { EmptyState } from "@/components/panel/page-header"
import type { RowActions } from "@/components/pendings/column"
import { NewPending } from "@/components/pendings/new-pending"
import { PersonBoard } from "@/components/pendings/person-board"
import { LoadPanel, SummaryTiles } from "@/components/pendings/summary"
import { TeamBoard } from "@/components/pendings/team-board"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  COLLAPSED_COOKIE,
  collapseKey,
  serializeCollapsed,
} from "@/lib/pendings/collapsed"
import { accountLoad, boardColumns } from "@/lib/pendings/columns"
import { groupPendings, moveGroup } from "@/lib/pendings/group"
import {
  OWNER_COOKIE,
  ownerName,
  PENDING_OWNERS,
  type PendingOwner,
} from "@/lib/pendings/owners"
import { serializeView, type PendingView } from "@/lib/pendings/view"
import type { LocationOption, Pending } from "@/lib/types"
import { cn } from "@/lib/utils"

type Done = { ok: true } | { ok: false; error: string }

type Edit =
  | { type: "add"; pending: Pending }
  | { type: "toggle"; id: string; done: boolean }
  | { type: "urgency"; id: string; notUrgent: boolean }
  | { type: "delete"; id: string }

/** Un pendiente recién escrito, mientras el servidor confirma. */
const draft = (
  body: string,
  owner: PendingOwner,
  locationId: string | null,
  name: string | null,
): Pending => ({
  id: `draft_${crypto.randomUUID()}`,
  body,
  owner,
  ghlLocationId: locationId,
  ghlLocationName: name,
  done: false,
  notUrgent: false,
  doneAt: null,
  createdAt: new Date().toISOString(),
})

function apply(current: Pending[], edit: Edit): Pending[] {
  if (edit.type === "add") return [...current, edit.pending]
  if (edit.type === "delete") return current.filter((p) => p.id !== edit.id)
  if (edit.type === "urgency") {
    return current.map((p) =>
      p.id === edit.id ? { ...p, notUrgent: edit.notUrgent } : p,
    )
  }
  return current.map((p) =>
    p.id === edit.id
      ? {
          ...p,
          done: edit.done,
          doneAt: edit.done ? new Date().toISOString() : null,
        }
      : p,
  )
}

type Order = Record<string, string[]>

const reorder = (current: Order, next: { owner: PendingOwner; ids: string[] }) => ({
  ...current,
  [next.owner]: next.ids,
})

/** Un año: el filtro se recuerda hasta que alguien elija otro. */
const rememberView = (view: PendingView) => {
  document.cookie = `${OWNER_COOKIE}=${serializeView(view)}; path=/; max-age=31536000; samesite=lax`
}

/** Igual que el filtro: un año, y el servidor la lee para no parpadear. */
const rememberCollapsed = (keys: Iterable<string>) => {
  document.cookie = `${COLLAPSED_COOKIE}=${serializeCollapsed(keys)}; path=/; max-age=31536000; samesite=lax`
}

/**
 * El tablero de pendientes. "Todo" tiene una columna por persona y otra con
 * lo que puede esperar; al elegir a una persona, las columnas son sus
 * subcuentas, y ahí se reordenan, se colapsan y se agrega dentro de cada una.
 *
 * Se reparte aquí y no en el servidor para que marcar uno lo mueva en el
 * acto, sin esperar el viaje de ida y vuelta. Qué filtro está puesto y qué
 * está colapsado es cosa de este navegador y no se guarda en Neon; el orden
 * de las subcuentas de cada persona, sí.
 */
export function PendingList({
  pendings,
  groupOrder,
  initialView,
  initialCollapsed,
  today,
  locations,
  locationsError,
}: {
  pendings: Pending[]
  groupOrder: Order
  initialView: PendingView
  /** Llaves de `collapseKey` que este navegador dejó cerradas. */
  initialCollapsed: string[]
  /** Hoy en México, `YYYY-MM-DD`; del servidor, para que los dos digan lo mismo. */
  today: string
  locations: LocationOption[]
  locationsError: string | null
}) {
  const [, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [hideDone, setHideDone] = useState(true)
  const [view, setView] = useState(initialView)
  const [collapsed, setCollapsed] = useState(() => new Set(initialCollapsed))
  const [all, edit] = useOptimistic(pendings, apply)
  const [order, setOrder] = useOptimistic(groupOrder, reorder)
  const { owner } = view

  const names = useMemo(
    () => new Map(locations.map((l) => [l.id, l.name])),
    [locations],
  )
  const list = view.all ? all : all.filter((p) => p.owner === owner)
  const done = list.filter((p) => p.done).length
  const columns = boardColumns(all)
  const groups = view.all ? [] : groupPendings(list, names, order[owner])
  const shown = hideDone ? groups.filter((g) => g.open.length > 0) : groups
  const shownKeys = shown.map((g) => collapseKey(owner, g.locationId))
  const allCollapsed =
    shownKeys.length > 0 && shownKeys.every((k) => collapsed.has(k))

  const show = (next: PendingView) => {
    setView(next)
    setError(null)
    rememberView(next)
  }

  /**
   * Cambia qué está colapsado y lo recuerda. De paso suelta las llaves de
   * grupos que ya no existen, para que la cookie no crezca sin fin.
   */
  const collapse = (change: (next: Set<string>) => void) => {
    const next = new Set(collapsed)
    change(next)
    const alive = new Set(all.map((p) => collapseKey(p.owner, p.ghlLocationId)))
    for (const key of next) if (!alive.has(key)) next.delete(key)
    setCollapsed(next)
    rememberCollapsed(next)
  }

  const run = (optimistic: Edit, fn: () => Promise<Done>) =>
    start(async () => {
      edit(optimistic)
      const r = await fn()
      setError(r.ok ? null : r.error)
    })

  const add = (body: string, locationId: string | null, name: string | null) => {
    // Lo recién escrito tiene que verse: si su grupo estaba colapsado, se abre.
    const key = collapseKey(owner, locationId)
    if (collapsed.has(key)) collapse((next) => next.delete(key))
    run({ type: "add", pending: draft(body, owner, locationId, name) }, () =>
      createPending({ body, owner, locationId }),
    )
  }

  const move = (moved: string, target: string) => {
    const ids = moveGroup(groups, moved, target)
    start(async () => {
      setOrder({ owner, ids })
      const r = await reorderPendingGroups(owner, ids)
      setError(r.ok ? null : r.error)
    })
  }

  const actions: RowActions = {
    onToggle: (id, value) =>
      run({ type: "toggle", id, done: value }, () => togglePending(id, value)),
    onNotUrgent: (id, value) =>
      run({ type: "urgency", id, notUrgent: value }, () =>
        setPendingNotUrgent(id, value),
      ),
    onDelete: (id) => run({ type: "delete", id }, () => deletePending(id)),
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <NewPending
          owner={owner}
          onOwner={
            view.all ? (next) => show({ all: true, owner: next }) : null
          }
          locations={locations}
          locationsError={locationsError}
          onAdd={add}
        />
        {error && (
          <p role="alert" className="mt-2 px-1 text-sm text-status-risk">
            {error}
          </p>
        )}
      </div>

      <SummaryTiles columns={columns} today={today} />
      <LoadPanel
        load={accountLoad(list, names)}
        whose={view.all ? "de todo el equipo" : `de ${ownerName(owner)}`}
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div
          role="group"
          aria-label="De quién son los pendientes"
          className="flex flex-wrap gap-2"
        >
          <FilterPill
            active={view.all}
            onClick={() => show({ all: true, owner })}
          >
            Todo
          </FilterPill>
          {PENDING_OWNERS.map((o) => (
            <FilterPill
              key={o.id}
              active={!view.all && owner === o.id}
              onClick={() => show({ all: false, owner: o.id })}
            >
              {o.name}
            </FilterPill>
          ))}
        </div>
        <p className="num text-xs text-muted-foreground">
          {done} de {list.length} {list.length === 1 ? "hecho" : "hechos"}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:ml-auto">
          {!view.all && (
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground"
              disabled={shownKeys.length === 0}
              onClick={() =>
                collapse((next) => {
                  for (const key of shownKeys) {
                    if (allCollapsed) next.delete(key)
                    else next.add(key)
                  }
                })
              }
            >
              {allCollapsed ? (
                <ChevronsUpDownIcon aria-hidden />
              ) : (
                <ChevronsDownUpIcon aria-hidden />
              )}
              {allCollapsed ? "Expandir todo" : "Colapsar todo"}
            </Button>
          )}
          <label className="flex cursor-pointer items-center gap-2 py-1 text-sm text-muted-foreground">
            <Checkbox
              checked={hideDone}
              onCheckedChange={(value) => setHideDone(value === true)}
            />
            Ocultar hechos
          </label>
        </div>
      </div>

      {view.all ? (
        <TeamBoard
          columns={columns}
          names={names}
          showDone={!hideDone}
          today={today}
          actions={actions}
        />
      ) : shown.length === 0 ? (
        <div className="rounded-lg border border-border bg-card">
          <EmptyState title={done > 0 ? "Nada pendiente" : "Sin pendientes"}>
            {done > 0
              ? "Todo lo escrito está hecho. Desmarca “Ocultar hechos” para repasarlo."
              : "Escribe el primero arriba. Una frase basta."}
          </EmptyState>
        </div>
      ) : (
        <PersonBoard
          // Cada persona estrena tablero: ni una caja a medio escribir ni un
          // "Ver más" abierto pasan de una a otra.
          key={owner}
          owner={owner}
          groups={shown}
          showDone={!hideDone}
          today={today}
          isCollapsed={(g) => collapsed.has(collapseKey(owner, g.locationId))}
          onCollapse={(g, value) =>
            collapse((next) => {
              const key = collapseKey(owner, g.locationId)
              if (value) next.add(key)
              else next.delete(key)
            })
          }
          onMove={move}
          onAdd={(g, body) =>
            add(body, g.locationId, g.locationId ? g.name : null)
          }
          actions={actions}
        />
      )}
    </div>
  )
}

function FilterPill({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "rounded-full border px-3 py-1 text-sm font-medium transition-colors pointer-coarse:py-2",
        active
          ? "border-foreground bg-foreground text-background"
          : "border-border bg-card text-muted-foreground hover:text-foreground",
      )}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
