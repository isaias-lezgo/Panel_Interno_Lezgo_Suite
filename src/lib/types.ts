/** Domain model for the Lezgo Suite control panel. */

import type { PlanLine } from "@/lib/clients/account"
import type { Usage } from "@/lib/clients/usage"
import type { PendingBucket } from "@/lib/pendings/buckets"
import type { PendingOwner } from "@/lib/pendings/owners"

/**
 * `excluded` es un enlace que alguien quitó a mano: la fila se queda para
 * que la siguiente sincronización no vuelva a proponerlo sola.
 */
export type LinkedBy = "auto" | "manual" | "excluded"

/** Cada cuánto se cobra la licencia, tal como se vende. */
export type BillingPeriod = "1m" | "3m" | "6m" | "1y"

/**
 * Los cuatro niveles del catálogo de Lezgo Suite y la licencia "a la
 * medida", que en Stripe es su propio producto con precio por cliente.
 */
export const MEMBERSHIPS = ["start", "growth", "pro", "elite", "medida"] as const
export type Membership = (typeof MEMBERSHIPS)[number]

/**
 * De dónde salió el dato de una columna de cuenta. Nadie lo escribe: se
 * deduce en cada lectura de Stripe y, cuando Stripe no alcanza, de la etapa
 * en GHL.
 */
export type AccountSource = "stripe" | "ghl"

/** Un valor deducido que sabe de dónde vino. `null` es "no se sabe". */
export type Derived<T> = { value: T | null; source: AccountSource | null }

/**
 * Las cuatro lecturas de cuenta de un cliente: lo que paga, cada cuánto,
 * hasta cuándo y si lleva servicio técnico.
 */
export type ClientAccount = {
  support: Derived<boolean>
  licenseDueAt: Derived<string>
  period: Derived<BillingPeriod>
  membership: Derived<Membership>
}

/**
 * Un cliente es un contacto de la subcuenta Lezgo Suite con al menos una
 * oportunidad ganada. Los enlaces viven aparte: a sus suscripciones de
 * Stripe en `SubscriptionLink`, a sus subcuentas de GHL en `LocationLink`.
 */
export type Client = {
  /** Id del contacto en GHL. Agrupa sus oportunidades. */
  id: string
  slug: string
  /** Empresa del contacto; si no hay, el nombre del contacto. */
  name: string
  contactName: string
  email: string | null
  phone: string | null
  ghlContactId: string
  /** Etapa de su oportunidad más reciente, tal cual la nombra el pipeline. */
  stage: string
  /** Cierre más antiguo entre sus oportunidades. */
  wonAt: string
  syncedAt: string
  /** No apareció en la última sincronización. No se borra. */
  orphaned: boolean
  notes: string | null
}

export type ClientOpportunity = {
  id: string
  clientId: string
  name: string
  /** Pesos enteros, como lo entrega GHL. */
  monetaryValue: number
  stageId: string
  stageName: string
  wonAt: string
  updatedAt: string
}

/**
 * Una suscripción de Stripe enlazada a un cliente. El cliente se representa
 * en Stripe por sus suscripciones, no por sus `cus_`: un mismo `cus_` puede
 * pagar las de dos clientes (una agencia que paga por otros).
 */
export type SubscriptionLink = {
  stripeSubscriptionId: string
  /** El `cus_` que la paga, tal como estaba al enlazarla. */
  stripeCustomerId: string
  clientId: string
  linkedBy: LinkedBy
  linkedAt: string
}

/**
 * Un `cus_` enlazado a mano como cuenta de cobro sin suscripción. No
 * representa al cliente —eso lo hacen sus suscripciones— ni cuenta para el
 * MRR: solo dice de quién son sus recargas, SPEI y cobros sueltos.
 */
export type CustomerLink = {
  stripeCustomerId: string
  clientId: string
  linkedBy: LinkedBy
  linkedAt: string
}

/** Un `cus_` con cobros en los últimos 12 meses, resumido. */
export type ChargeAccount = {
  id: string
  name: string
  email: string | null
  /** Cobros exitosos y no reembolsados en 12 meses. */
  charges: number
  /** De esos, cuántos son recargas de wallet de GHL. */
  recharges: number
  /** Centavos por moneda. */
  totals: Partial<Record<Currency, number>>
  /** Último cobro, `YYYY-MM-DD` en GMT-6. */
  lastAt: string | null
}

/**
 * Estado de una suscripción tal cual lo nombra Stripe, salvo `paused`: el
 * panel la usa también para una `active` con el cobro en pausa
 * (`pause_collection`), que no cobra aunque Stripe la siga llamando activa.
 */
export type SubscriptionStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "unpaid"
  | "paused"
  | "canceled"
  | "incomplete"
  | "incomplete_expired"

/** Una suscripción de la cartera de Stripe, ya resumida para el panel. */
export type PortfolioSubscription = {
  id: string
  customerId: string
  /** Nombre del `cus_`; su correo o su id cuando no tiene nombre. */
  customerName: string
  email: string | null
  phone: string | null
  status: SubscriptionStatus
  /** Lo que se cobra: los productos de sus líneas, el plan primero. */
  label: string
  /**
   * Subcuentas de GHL que paga, según la metadata `subcuenta_id` de la
   * suscripción o, si no trae, la de su `cus_`. Vacío si ninguna lo dice.
   */
  locationIds: string[]
  /** `subcuenta_nombre` de la misma metadata, para mostrarla. */
  locationName: string | null
  /**
   * Otros nombres con los que la metadata identifica al cliente: `cliente`
   * de la suscripción o del `cus_`, `contacto_negocio` y `subcuenta_nombre`.
   * El enlace por nombre también los compara.
   */
  aliases: string[]
  /**
   * Suscripciones a las que sustituye, tal como las cita su metadata
   * (`reemplaza`, `migrada_de`, "Reemplaza a sub_…" en una nota). Pueden
   * venir recortadas: `resolveReplacements` las completa.
   */
  replaces: string[]
  /** Lo que vale al mes, por moneda, con sus cupones. Vacío si no se cobra hoy. */
  amounts: { amount: number; currency: Currency }[]
  /** Sus líneas, solo si está activa: de ahí sale la cuenta del cliente. */
  plan: PlanLine[]
  /** Alta, `YYYY-MM-DD` en GMT-6. */
  createdAt: string
  canceledAt: string | null
  /** Último día si la cancelación ya está programada y sigue viva. */
  cancelsAt: string | null
}

export type LocationLink = {
  ghlLocationId: string
  clientId: string
  linkedBy: LinkedBy
  linkedAt: string
}

/**
 * Formas de vista que arma el repositorio. Viven aquí y no en
 * `repository.ts` porque ese módulo es `server-only` y los componentes
 * cliente necesitan importar los tipos.
 */
export type ClientRow = Client & {
  /** Nombres de sus subcuentas enlazadas; vacío si no tiene ninguna. */
  locationNames: string[]
  /** Suscripciones de Stripe enlazadas, vivas o no. */
  subscriptionCount: number
  /** Centavos en la moneda base; `null` si no hay nada que sumar. */
  mrr: number | null
  /** Suscripciones activas que no se pudieron convertir a la moneda base. */
  unconvertedSubs: number
  /** Membresía, periodicidad, vencimiento y servicio técnico ya resueltos. */
  account: ClientAccount
}

/** Una subcuenta en la pestaña Uso de Clientes. */
export type UsageRow = {
  locationId: string
  locationName: string
  clientId: string
  clientName: string
  clientSlug: string
  /** Cuántas subcuentas tiene el cliente: el MRR es de todas juntas. */
  clientLocations: number
  orphaned: boolean
  mrr: number | null
  /** `null` si todavía no se ha leído. */
  usage: Usage | null
  /** Desde qué día está así; `null` si no se vio el cambio. */
  since: string | null
  lastLeadAt: string | null
  lastMessageAt: string | null
  messages30: number
  readAt: string | null
}

export type UsageBoard = {
  rows: UsageRow[]
  /** La lectura más reciente de todas. */
  readAt: string | null
  error: string | null
}

export type SubscriptionOption = {
  id: string
  customerId: string
  customerName: string
  email: string | null
  label: string
  /** Subcuenta que paga, según la metadata de Stripe. */
  locationName: string | null
  status: SubscriptionStatus
  mrr: number | null
}

export type LocationOption = {
  id: string
  name: string
  email: string | null
}

export type ClientDetail = {
  client: Client
  opportunities: ClientOpportunity[]
  subscriptions: (SubscriptionLink & {
    customerName: string
    email: string | null
    label: string
    /** Subcuenta que paga, según la metadata de Stripe. */
    locationName: string | null
    /** `null` si Stripe no la devolvió: borrada o Stripe sin conectar. */
    status: SubscriptionStatus | null
    mrr: number | null
    /** Sus líneas activas, tal como las cobra Stripe. */
    plan: PlanLine[]
  })[]
  /** Cuentas de cobro sin suscripción: atribuyen cobros, no suman MRR. */
  chargeAccounts: (CustomerLink & Omit<ChargeAccount, "id">)[]
  locations: (LocationLink & { name: string; email: string | null })[]
  mrr: number | null
}

export type ImplementationStage =
  | "scoping"
  | "building"
  | "review"
  | "launch"
  | "live"

export type ImplementationKind =
  | "snapshot"
  | "workflow"
  | "integration"
  | "migration"
  | "training"

/** Contacto de la subcuenta Lezgo Suite, tal como se guardó al ligarlo. */
export type ImplementationContact = {
  id: string
  name: string
  email: string | null
  phone: string | null
}

/** La fila de `implementations` y de los datos de ejemplo. */
export type ImplementationRow = {
  id: string
  /** Cliente del panel, si alguno de los contactos lo es. */
  clientId: string | null
  ghlLocationId?: string | null
  /** Nombre de la subcuenta al crearla; GHL no se consulta para pintarla. */
  ghlLocationName?: string | null
  name: string
  /** `null` hasta que se define en un paso posterior. */
  kind: ImplementationKind | null
  stage: ImplementationStage
  /** 0–100. */
  progress: number
  owner: string | null
  dueAt: string | null
  updatedAt: string
  /** ISO con zona. En los datos de ejemplo no existe. */
  createdAt?: string
  blocked: boolean
  blockedReason?: string | null
}

export type ChecklistItem = {
  id: string
  /** `null` en un punto principal; el id del padre en un sub-punto. */
  parentId: string | null
  label: string
  done: boolean
  position: number
}

export type ImplementationNote = {
  id: string
  body: string
  /** ISO con zona. */
  createdAt: string
  images: NoteImage[]
}

/** `src` es la ruta del panel que la sirve, o un `blob:` mientras se guarda. */
export type NoteImage = {
  id: string
  src: string
}

export type Implementation = ImplementationRow & {
  contacts: ImplementationContact[]
  /** Ordenado: cada punto principal seguido de sus sub-puntos. */
  checklist: ChecklistItem[]
  /** La más reciente primero. */
  notes: ImplementationNote[]
}

/**
 * Un pendiente: una frase, de quién es y, si viene al caso, de qué subcuenta.
 * Lo que necesita fecha o checklist es una implementación, no esto.
 */
export type Pending = {
  id: string
  body: string
  /** De quién es: cada persona del equipo tiene su pestaña. */
  owner: PendingOwner
  /** `null` a propósito: un pendiente puede no ser de ninguna subcuenta. */
  ghlLocationId: string | null
  /** Nombre al escribirlo; sirve de respaldo cuando GHL no contesta. */
  ghlLocationName: string | null
  done: boolean
  /** Cuándo toca: para hoy, esta semana o esperando respuesta. */
  bucket: PendingBucket
  /** Lo que se le pediría a Claude; `null` si nadie lo ha escrito. */
  prompt: string | null
  /** ISO con zona, `null` mientras siga abierto. */
  doneAt: string | null
  /** ISO con zona. */
  createdAt: string
}

/** Los pendientes de una subcuenta, ya ordenados para pintarse. */
export type PendingGroup = {
  /** `null` en el grupo "Sin subcuenta", que siempre va al final. */
  locationId: string | null
  name: string
  /**
   * Primero lo de hoy, luego lo de la semana y al final lo que espera
   * respuesta; en cada uno, el más viejo primero.
   */
  open: Pending[]
  /** El último hecho primero. */
  done: Pending[]
}

export type Currency = "mxn" | "usd"

export type InvoiceStatus =
  | "paid"
  | "due"
  | "overdue"
  | "draft"
  | "void"
  | "uncollectible"

/**
 * La factura tal como vive en la tabla `invoices` de Neon y en los datos de
 * ejemplo: dólares enteros, siempre ligada a un cliente. Esa tabla no se
 * migró; el repositorio la adapta a `Invoice` en memoria.
 */
export type InvoiceRow = {
  id: string
  number: string
  clientId: string
  amount: number
  status: "paid" | "due" | "overdue" | "draft"
  issuedAt: string
  dueAt: string
  paidAt?: string
  memo: string
}

export type Invoice = {
  /** Id de Stripe (`in_...`) cuando la factura viene de Stripe. */
  id: string
  number: string
  /** `null` mientras no exista mapeo con un cliente del panel. */
  clientId: string | null
  /** Nombre a mostrar cuando `clientId` es `null`. */
  customerName: string
  /** Importe total, en centavos de `currency`. Ya incluye IVA. */
  amount: number
  currency: Currency
  /**
   * Centavos convertidos a la moneda base del panel: lo que suman los KPI.
   * `null` cuando la conversión no es posible porque falta
   * `STRIPE_FX_USD_MXN`: la factura se muestra, pero no entra en ningún
   * total. Nunca se inventa un tipo de cambio para rellenarlo.
   */
  amountBase: number | null
  status: InvoiceStatus
  issuedAt: string
  /** `null` en cobro automático, donde Stripe no fija vencimiento. */
  dueAt: string | null
  paidAt?: string
  memo: string
  /** Abre la factura real en Stripe. */
  hostedUrl?: string
}

export type ActivityKind =
  | "ghl"
  | "billing"
  | "implementation"
  | "client"
  | "ai"

export type ActivityEvent = {
  id: string
  at: string
  kind: ActivityKind
  actor: string
  summary: string
  clientId?: string
}

