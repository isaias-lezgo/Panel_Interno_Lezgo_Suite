import {
  plural,
  TONE,
  TONED_CARD,
  toneStyle,
} from "@/components/pendings/column"
import { Instrument } from "@/components/panel/page-header"
import {
  daysAgo,
  columnName,
  type accountLoad,
  type BoardColumn,
} from "@/lib/pendings/columns"

/** Un mosaico por columna de lo que está a la vista. */
export function SummaryTiles({
  columns,
  today,
}: {
  columns: BoardColumn[]
  today: string
}) {
  return (
    <ul aria-label="Resumen" className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
      {columns.map(({ id, open }) => {
        const oldest = open.reduce<string | null>(
          (min, p) => (min && min < p.createdAt ? min : p.createdAt),
          null,
        )
        return (
          <li
            key={id}
            className={`${TONED_CARD} px-4 py-3`}
            style={toneStyle(TONE[id])}
          >
            <p className="num display text-3xl leading-none">{open.length}</p>
            <p className="mt-2 text-sm font-medium">
              {columnName(id)}
            </p>
            <p className="num mt-0.5 text-xs text-muted-foreground">
              {oldest
                ? `El más viejo, ${daysAgo(oldest, today)}`
                : "Nada abierto"}
            </p>
          </li>
        )
      })}
    </ul>
  )
}

/** Las cuentas con más pendientes abiertos, en barras sobre la misma escala. */
export function LoadPanel({
  load,
  whose,
}: {
  load: ReturnType<typeof accountLoad>
  whose: string
}) {
  const { top, rest, loose } = load
  if (top.length === 0) return null

  const notes = [
    rest.accounts > 0 &&
      `${plural(rest.accounts, "cuenta más suma", "cuentas más suman")} ${plural(rest.open, "pendiente", "pendientes")}`,
    loose > 0 && `${loose} sin subcuenta`,
  ].filter(Boolean)

  return (
    <Instrument
      label="Dónde se concentra la carga"
      hint={`Pendientes abiertos por cuenta, ${whose}`}
    >
      <ul className="grid gap-x-10 gap-y-2.5 px-4 py-3.5 lg:grid-cols-2">
        {top.map((a) => (
          <li key={a.id} className="flex items-center gap-3 text-sm">
            <span className="w-32 shrink-0 truncate sm:w-44" title={a.name}>
              {a.name}
            </span>
            <span
              aria-hidden
              className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
            >
              <span
                className="block h-full rounded-full bg-chart-1"
                style={{ width: `${(a.open / top[0].open) * 100}%` }}
              />
            </span>
            <span className="num w-6 shrink-0 text-right font-medium">
              {a.open}
            </span>
          </li>
        ))}
      </ul>
      {notes.length > 0 && (
        <p className="num px-4 pb-3.5 text-xs text-muted-foreground">
          {notes.join(" · ")}
        </p>
      )}
    </Instrument>
  )
}
