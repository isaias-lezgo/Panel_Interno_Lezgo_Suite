import { useLayoutEffect, useRef } from "react"

/** Separación entre columnas, igual que el `gap-4` de la rejilla. */
const GAP = 16

/**
 * Acomoda una rejilla de tarjetas de alturas distintas sin dejar huecos: las
 * filas miden 1 px y cada tarjeta ocupa las que mide de alto, así la que
 * sigue sube hasta donde haya lugar. El orden del DOM no cambia, y con él
 * tampoco el de lectura, el del teclado ni el que ve dnd-kit.
 *
 * Antes de medir —el HTML del servidor— es una rejilla normal. `ids` son las
 * tarjetas que hay: al cambiar se vuelven a observar.
 */
export function useMasonry<T extends HTMLElement>(ids: string) {
  const ref = useRef<T>(null)

  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid) return
    const cards = [...grid.children] as HTMLElement[]

    const place = () => {
      const heights = cards.map((card) => card.offsetHeight)
      grid.style.gridAutoRows = "1px"
      grid.style.rowGap = "0px"
      cards.forEach((card, i) => {
        card.style.gridRowEnd = `span ${heights[i] + GAP}`
      })
    }

    place()
    const observer = new ResizeObserver(place)
    for (const card of cards) observer.observe(card)
    return () => observer.disconnect()
  }, [ids])

  return ref
}

/** Columnas de 310 px o más, las que quepan; en un teléfono, una. */
export const BOARD_GRID =
  "grid grid-cols-[repeat(auto-fit,minmax(min(100%,310px),1fr))] items-start gap-4"

/** "Todo" son siempre cuatro: algo más angostas para que quepan en un portátil. */
export const TEAM_GRID =
  "grid grid-cols-[repeat(auto-fit,minmax(min(100%,270px),1fr))] items-start gap-4"
