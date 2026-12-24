import type { LooseBooking } from "./reading"
import type { AlertStatus, Person, Seller } from "./seller"
import type { Required, Step } from "./steps"

export type NewClientAlert = {
  status: AlertStatus
  sellerName: string | null
  message: string
  createdAt: string
  sentAt: string | null
  error: string | null
  /** Por qué no ha salido; `null` si ya salió o va a salir. */
  hold: string | null
}

export type NewClient = {
  locationId: string
  /** El del cliente enlazado o, si no hay, el de la subcuenta. */
  name: string
  locationName: string
  /** Ficha en Clientes, si está enlazado. */
  slug: string | null
  status: "active" | "finished" | "dismissed" | "gone"
  origin: "created" | "moved" | "manual" | null
  startedAt: string
  finishedAt: string | null
  day: number
  late: boolean
  steps: Step[]
  stuck: Step | null
  seller: Seller
  alert: NewClientAlert | null
  /** Pasaron 48 horas y no se sabe si agendó. */
  unknown: boolean
  /** Tiene algo que atender: alerta sin resolver u onboarding sin verificar. */
  flagged: boolean
  contacts: (Person & { manual: boolean })[]
  loose: LooseBooking[]
  readAt: string | null
}

export type NewClientsBoard = {
  active: NewClient[]
  finished: NewClient[]
  /** Quitados a mano o que se fueron de la agencia antes de terminar. */
  others: NewClient[]
  /** Subcuentas que ya se conocían: se pueden meter a mano. */
  available: { id: string; name: string }[]
  settings: { required: Required; operations: string[]; users: Person[] }
  scannedAt: string | null
  alertsEnabled: boolean
  /** Por qué no hay datos, si no los hay. */
  error: string | null
}
