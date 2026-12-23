"use client"

import { useMemo, useOptimistic, useState, useTransition } from "react"

import {
  createPending,
  deletePending,
  movePending,
  togglePending,
} from "@/app/(panel)/pendientes/actions"
import { Board } from "@/components/pendings/board"
import type { RowActions } from "@/components/pendings/column"
import { NewPending } from "@/components/pendings/new-pending"
import { LoadPanel, SummaryTiles } from "@/components/pendings/summary"
import { Checkbox } from "@/components/ui/checkbox"
import type { PendingBucket } from "@/lib/pendings/buckets"
import { accountLoad, boardColumns } from "@/lib/pendings/columns"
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
  | { type: "move"; id: string; bucket: PendingBucket }
  | { type: "delete"; id: string }

/** Un pendiente recién escrito, mientras el servidor confirma. */
const draft = (
  body: string,
  owner: PendingOwner,
  bucket: PendingBucket,
  location: LocationOption | null,
): Pending => ({
  id: `draft_${crypto.randomUUID()}`,
  body,
  owner,
  ghlLocationId: location?.id ?? null,
  ghlLocationName: location?.name ?? null,
  done: false,
  bucket,
  prompt: null,
  doneAt: null,
  createdAt: new Date().toISOString(),
})

function apply(current: Pending[], edit: Edit): Pending[] {
  if (edit.type === "add") return [...current, edit.pending]
  if (edit.type === "delete") return current.filter((p) => p.id !== edit.id)
  if (edit.type === "move") {
    return current.map((p) =>
      p.id === edit.id ? { ...p, bucket: edit.bucket } : p,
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

/** Un año: el filtro se recuerda hasta que alguien elija otro. */
const rememberView = (view: PendingView) => {
  document.cookie = `${OWNER_COOKIE}=${serializeView(view)}; path=/; max-age=31536000; samesite=lax`
}

/**
 * El tablero de pendientes. Las columnas dicen cuándo toca cada cosa: para
 * hoy, esta semana o esperando respuesta. "Todo" muestra así lo de Isaías y
 * agrega una columna por cada quien más; al elegir a una persona, las tres
 * columnas son las suyas.
 *
 * Se reparte aquí y no en el servidor para que marcar o mover uno se vea en
 * el acto, sin esperar el viaje de ida y vuelta. Qué filtro está puesto es
 * cosa de este navegador y no se guarda en Neon.
 */
export function PendingList({
  pendings,
  initialView,
  today,
  locations,
  locationsError,
}: {
  pendings: Pending[]
  initialView: PendingView
  /** Hoy en México, `YYYY-MM-DD`; del servidor, para que los dos digan lo mismo. */
  today: string
  locations: LocationOption[]
  locationsError: string | null
}) {
  const [, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [hideDone, setHideDone] = useState(true)
  const [view, setView] = useState(initialView)
  const [all, edit] = useOptimistic(pendings, apply)
  const { owner } = view

  const names = useMemo(
    () => new Map(locations.map((l) => [l.id, l.name])),
    [locations],
  )
  const list = view.all ? all : all.filter((p) => p.owner === owner)
  const done = list.filter((p) => p.done).length
  const columns = boardColumns(all, view.all ? null : owner)

  const show = (next: PendingView) => {
    setView(next)
    setError(null)
    rememberView(next)
  }

  const run = (optimistic: Edit, fn: () => Promise<Done>) =>
    start(async () => {
      edit(optimistic)
      const r = await fn()
      setError(r.ok ? null : r.error)
    })

  const add = (
    body: string,
    bucket: PendingBucket,
    location: LocationOption | null,
  ) =>
    run({ type: "add", pending: draft(body, owner, bucket, location) }, () =>
      createPending({ body, owner, bucket, locationId: location?.id ?? null }),
    )

  const actions: RowActions = {
    onToggle: (id, value) =>
      run({ type: "toggle", id, done: value }, () => togglePending(id, value)),
    onMove: (id, bucket) =>
      run({ type: "move", id, bucket }, () => movePending(id, bucket)),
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
        <label className="flex cursor-pointer items-center gap-2 py-1 text-sm text-muted-foreground sm:ml-auto">
          <Checkbox
            checked={hideDone}
            onCheckedChange={(value) => setHideDone(value === true)}
          />
          Ocultar hechos
        </label>
      </div>

      <Board
        // Cada vista estrena tablero: un "Ver más" abierto no pasa a otra.
        key={view.all ? "todo" : owner}
        columns={columns}
        names={names}
        showDone={!hideDone}
        today={today}
        actions={actions}
      />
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
