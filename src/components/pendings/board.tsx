"use client"

import {
  CountPill,
  PendingRows,
  TONE,
  TONED_CARD,
  toneStyle,
  type RowActions,
} from "@/components/pendings/column"
import { BOARD_GRID, useMasonry } from "@/components/pendings/use-masonry"
import { columnName, type BoardColumn } from "@/lib/pendings/columns"
import { isPendingBucket, PENDING_BUCKETS } from "@/lib/pendings/buckets"
import { locationName } from "@/lib/pendings/group"

/** Las columnas del tablero: por cuándo toca y, en "Todo", una por cada quien más. */
export function Board({
  columns,
  names,
  showDone,
  today,
  actions,
}: {
  columns: BoardColumn[]
  names: ReadonlyMap<string, string>
  showDone: boolean
  today: string
  actions: RowActions
}) {
  const grid = useMasonry<HTMLDivElement>(columns.map((c) => c.id).join())

  return (
    <div ref={grid} className={BOARD_GRID}>
      {columns.map(({ id, open, done }) => (
        <section key={id} className={TONED_CARD} style={toneStyle(TONE[id])}>
          <header className="border-b border-border px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="min-w-0 flex-1 text-sm font-semibold">
                {columnName(id)}
              </h2>
              <CountPill>
                {open.length}
                <span className="sr-only"> abiertos</span>
              </CountPill>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {PENDING_BUCKETS.find((b) => b.id === id)?.hint ??
                "Todo lo suyo, lo de hoy primero."}
            </p>
          </header>
          {open.length === 0 && (
            <p className="px-4 py-4 text-sm text-muted-foreground">
              Nada abierto aquí.
            </p>
          )}
          <PendingRows
            open={open}
            done={showDone ? done : []}
            today={today}
            accountOf={(p) => locationName(p, names)}
            showBucket={!isPendingBucket(id)}
            actions={actions}
          />
        </section>
      ))}
    </div>
  )
}
