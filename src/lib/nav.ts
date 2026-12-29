import type { LucideIcon } from "lucide-react"
import {
  Banknote,
  BotMessageSquare,
  CalendarCheck,
  Eraser,
  Gauge,
  Hammer,
  ListChecks,
  Settings,
  Sparkles,
  UserPlus,
  Users,
} from "lucide-react"

export type NavItem = { href: string; title: string; icon: LucideIcon }
export type NavGroup = { label: string; items: NavItem[] }

export const nav: NavGroup[] = [
  {
    label: "Resumen",
    items: [{ href: "/", title: "Tablero", icon: Gauge }],
  },
  {
    label: "Cartera",
    items: [
      { href: "/clientes", title: "Clientes", icon: Users },
      { href: "/clientes-nuevos", title: "Clientes nuevos", icon: UserPlus },
      { href: "/implementaciones", title: "Implementaciones", icon: Hammer },
      { href: "/pendientes", title: "Pendientes", icon: ListChecks },
      { href: "/equipo", title: "Equipo", icon: CalendarCheck },
      { href: "/limpieza", title: "Limpieza", icon: Eraser },
      { href: "/facturacion", title: "Facturación", icon: Banknote },
    ],
  },
  {
    label: "Automatización",
    items: [
      { href: "/copiloto", title: "Copiloto", icon: Sparkles },
      { href: "/lezgo-ia", title: "Lezgo IA", icon: BotMessageSquare },
      { href: "/ajustes", title: "Ajustes", icon: Settings },
    ],
  },
]

/** `/clientes` no se marca en `/clientes-nuevos`, pero sí en `/clientes/<slug>`. */
export const isCurrent = (href: string, pathname: string) =>
  pathname === href || (href !== "/" && pathname.startsWith(`${href}/`))

export const flatNav: NavItem[] = nav.flatMap((group) => group.items)
