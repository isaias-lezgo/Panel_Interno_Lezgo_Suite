import type { looseBookings } from "./checks"
import type { Deal, Person } from "./seller"
import type { Check, StepId } from "./steps"

export type LooseBooking = ReturnType<typeof looseBookings>[number]

/** La última lectura de un cliente nuevo. Lo que se muestra se deduce de ella. */
export type NewClientReading = {
  checks: Record<StepId, Check>
  deal: Deal | null
  /** Contactos de Lezgo Suite con los que se revisó. */
  contacts: Person[]
  /** Citas de onboarding sin cliente: una puede ser suya. */
  loose: LooseBooking[]
}
