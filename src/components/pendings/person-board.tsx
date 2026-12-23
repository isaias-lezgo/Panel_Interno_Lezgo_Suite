"use client"

import { useId, useRef, useState } from "react"
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core"
import {
  rectSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ChevronDownIcon, GripVerticalIcon, PlusIcon } from "lucide-react"

import {
  CountPill,
  PendingRows,
  plural,
  TONE,
  TONED_CARD,
  toneStyle,
  type RowActions,
} from "@/components/pendings/column"
import { BOARD_GRID, useMasonry } from "@/components/pendings/use-masonry"
import { Input } from "@/components/ui/input"
import { SIN_SUBCUENTA } from "@/lib/pendings/group"
import type { PendingOwner } from "@/lib/pendings/owners"
import type { PendingGroup } from "@/lib/types"
import { cn } from "@/lib/utils"

/**
 * La columna más cercana al puntero, no al centro de lo que se arrastra: el
 * asa va arriba y una columna larga tiene el centro muy lejos de ella. Con
 * teclado no hay puntero y manda el centro, que `stepByOrder` deja encima.
 */
const closestToPointer: CollisionDetection = (args) => {
  const point = args.pointerCoordinates
  if (!point) return closestCenter(args)
  return args.droppableContainers
    .flatMap((droppableContainer) => {
      const rect = args.droppableRects.get(droppableContainer.id)
      if (!rect) return []
      const value = Math.hypot(
        Math.max(rect.left - point.x, 0, point.x - rect.right),
        Math.max(rect.top - point.y, 0, point.y - rect.bottom),
      )
      return [{ id: droppableContainer.id, data: { droppableContainer, value } }]
    })
    .sort((a, b) => a.data.value - b.data.value)
}

const STEP: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
}

/**
 * Con teclado se avanza por el orden de la lista, un lugar por flecha. Lo
 * geométrico de dnd-kit se salta columnas cuando miden muy distinto.
 */
const stepByOrder =
  (ids: string[]): KeyboardCoordinateGetter =>
  (event, { active, context }) => {
    const step = STEP[event.code]
    if (!step) return
    event.preventDefault()
    const at = ids.indexOf(String(context.over?.id ?? active))
    const target = context.droppableRects.get(ids[at + step] ?? "")
    const moving = context.collisionRect
    if (!target || !moving) return
    return {
      x: target.left + (target.width - moving.width) / 2,
      y: target.top + (target.height - moving.height) / 2,
    }
  }

/**
 * Lo de una persona: una columna por subcuenta, reordenables desde el asa de
 * su encabezado. "Sin subcuenta" no se arrastra ni recibe: siempre va al
 * final.
 */
export function PersonBoard({
  owner,
  groups,
  showDone,
  today,
  isCollapsed,
  onCollapse,
  onMove,
  onAdd,
  actions,
}: {
  owner: PendingOwner
  groups: PendingGroup[]
  showDone: boolean
  today: string
  isCollapsed: (group: PendingGroup) => boolean
  onCollapse: (group: PendingGroup, collapsed: boolean) => void
  onMove: (moved: string, target: string) => void
  onAdd: (group: PendingGroup, body: string) => void
  actions: RowActions
}) {
  const dndId = useId()
  const sortable = groups.flatMap((g) => (g.locationId ? [g.locationId] : []))
  const grid = useMasonry<HTMLDivElement>(
    groups.map((g) => g.locationId ?? "-").join(),
  )
  const nameOf = (id: string | number) =>
    groups.find((g) => g.locationId === id)?.name ?? "la subcuenta"

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: stepByOrder(sortable) }),
  )

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    onMove(String(active.id), String(over.id))
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Tomaste ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over && over.id !== active.id
        ? `${nameOf(active.id)} va en el lugar de ${nameOf(over.id)}.`
        : `${nameOf(active.id)} sigue en su lugar.`,
    onDragEnd: ({ active, over }) =>
      over && over.id !== active.id
        ? `${nameOf(active.id)} quedó en el lugar de ${nameOf(over.id)}.`
        : `${nameOf(active.id)} se quedó donde estaba.`,
    onDragCancel: ({ active }) =>
      `Cancelado. ${nameOf(active.id)} se quedó donde estaba.`,
  }

  const column = (group: PendingGroup, grip: React.ReactNode) => (
    <Group
      group={group}
      grip={grip}
      showDone={showDone}
      today={today}
      collapsed={isCollapsed(group)}
      onCollapse={(value) => onCollapse(group, value)}
      onAdd={(body) => onAdd(group, body)}
      actions={actions}
    />
  )

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={closestToPointer}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            "Para mover una subcuenta, presiona espacio. Usa las flechas para adelantarla o atrasarla un lugar y vuelve a presionar espacio para soltarla. Escape cancela.",
        },
      }}
    >
      <SortableContext items={sortable} strategy={rectSortingStrategy}>
        <div ref={grid} className={BOARD_GRID}>
          {groups.map((group) =>
            group.locationId ? (
              <SortableColumn
                key={group.locationId}
                id={group.locationId}
                name={group.name}
                tone={TONE[owner]}
              >
                {(grip) => column(group, grip)}
              </SortableColumn>
            ) : (
              <section
                key={SIN_SUBCUENTA}
                className={TONED_CARD}
                style={toneStyle("var(--status-idle)")}
              >
                {column(group, null)}
              </section>
            ),
          )}
        </div>
      </SortableContext>
    </DndContext>
  )
}

function SortableColumn({
  id,
  name,
  tone,
  children,
}: {
  id: string
  name: string
  tone: string
  children: (grip: React.ReactNode) => React.ReactNode
}) {
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, attributes: { roleDescription: "subcuenta reordenable" } })

  return (
    <section
      ref={setNodeRef}
      style={{
        ...toneStyle(tone),
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      className={cn(
        TONED_CARD,
        "relative",
        isDragging && "z-10 shadow-md ring-1 ring-border",
      )}
    >
      {children(
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Mover ${name}`}
          className="-ml-1.5 flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing pointer-coarse:size-9"
        >
          <GripVerticalIcon className="size-3.5" aria-hidden />
        </button>,
      )}
    </section>
  )
}

function Group({
  group,
  grip,
  showDone,
  today,
  collapsed,
  onCollapse,
  onAdd,
  actions,
}: {
  group: PendingGroup
  /** Asa de arrastre; `null` en "Sin subcuenta", que no se mueve. */
  grip: React.ReactNode
  showDone: boolean
  today: string
  collapsed: boolean
  onCollapse: (collapsed: boolean) => void
  onAdd: (body: string) => void
  actions: RowActions
}) {
  const waiting = group.open.filter((p) => p.notUrgent).length
  const bodyId = useId()
  const summary = [
    plural(group.open.length, "abierto", "abiertos"),
    waiting > 0 && plural(waiting, "no urgente", "no urgentes"),
    group.done.length > 0 && plural(group.done.length, "hecho", "hechos"),
  ].filter(Boolean)

  return (
    <>
      <header className="flex items-start gap-2 px-4 py-3">
        {grip}
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">
            <button
              type="button"
              aria-expanded={!collapsed}
              aria-controls={bodyId}
              title={collapsed ? "Expandir" : "Colapsar"}
              className="flex w-full min-w-0 items-start gap-1.5 rounded-sm py-0.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={() => onCollapse(!collapsed)}
            >
              <span className="min-w-0 wrap-anywhere">{group.name}</span>
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform",
                  collapsed && "-rotate-90",
                )}
              />
            </button>
          </h2>
          <p className="num text-xs text-muted-foreground">
            {summary.join(" · ")}
          </p>
        </div>
        {/* La línea de abajo ya lo dice con palabras. */}
        <span aria-hidden>
          <CountPill>{group.open.length}</CountPill>
        </span>
      </header>

      <div id={bodyId} hidden={collapsed} className="border-t border-border">
        {group.open.length === 0 && (
          <p className="px-4 py-4 text-sm text-muted-foreground">
            Nada abierto aquí.
          </p>
        )}
        <PendingRows
          open={group.open}
          done={showDone ? group.done : []}
          today={today}
          actions={actions}
        />
        <AddToGroup name={group.name} onAdd={onAdd} />
      </div>
    </>
  )
}

/** La vía rápida: la subcuenta ya viene puesta, solo se escribe y Enter. */
function AddToGroup({
  name,
  onAdd,
}: {
  name: string
  onAdd: (body: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState("")
  const field = useRef<HTMLInputElement>(null)

  const submit = () => {
    const body = value.trim()
    if (!body) return
    setValue("")
    onAdd(body)
    // Se queda abierto: de a varios es como se escriben.
    field.current?.focus()
  }

  if (!open) {
    return (
      <button
        type="button"
        className="flex w-full items-center gap-2 border-t border-border px-4 py-2.5 text-left text-xs text-muted-foreground hover:bg-muted/30 hover:text-foreground focus-visible:bg-muted/30 focus-visible:text-foreground"
        onClick={() => setOpen(true)}
      >
        <PlusIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">Agregar a {name}…</span>
      </button>
    )
  }

  return (
    <form
      className="border-t border-border p-2"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !value.trim()) {
          setOpen(false)
        }
      }}
    >
      <Input
        ref={field}
        autoFocus
        aria-label={`Pendiente nuevo para ${name}`}
        placeholder="Escribe y Enter…"
        maxLength={280}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setValue("")
            setOpen(false)
          }
        }}
      />
    </form>
  )
}
