"use client"

import {
  CountPill,
  PendingRows,
  TONE,
  TONED_CARD,
  toneStyle,
  type RowActions,
} from "@/components/pendings/column"
import { TEAM_GRID, useMasonry } from "@/components/pendings/use-masonry"
import type { BoardColumn } from "@/lib/pendings/columns"
import { locationName } from "@/lib/pendings/group"
import { ownerName } from "@/lib/pendings/owners"
import type { Pending } from "@/lib/types"

/** "Todo": una columna por persona y, al final, lo que puede esperar. */
export function TeamBoard({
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
    <div ref={grid} className={TEAM_GRID}>
      {columns.map(({ id, open, done }) => {
        const waiting = id === "no-urgente"
        const shownDone = showDone ? done : []
        return (
          <section key={id} className={TONED_CARD} style={toneStyle(TONE[id])}>
            <header className="border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <h2 className="min-w-0 flex-1 text-sm font-semibold">
                  {waiting ? "No urgente" : ownerName(id)}
                </h2>
                <CountPill>
                  {open.length}
                  <span className="sr-only"> abiertos</span>
                </CountPill>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {waiting
                  ? "Lo que puede esperar, de todos."
                  : "Lo que sí corre, lo más nuevo arriba."}
              </p>
            </header>
            {open.length === 0 && (
              <p className="px-4 py-4 text-sm text-muted-foreground">
                Nada abierto aquí.
              </p>
            )}
            <PendingRows
              open={open}
              done={shownDone}
              today={today}
              accountOf={(p) => locationName(p, names)}
              ownerOf={waiting ? (p: Pending) => ownerName(p.owner) : undefined}
              actions={actions}
            />
          </section>
        )
      })}
    </div>
  )
}
