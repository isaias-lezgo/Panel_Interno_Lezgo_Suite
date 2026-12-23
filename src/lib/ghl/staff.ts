import type { GhlUser } from "./client"
import { LEZGO_SUITE_LOCATION_ID } from "./lezgo-suite"

/**
 * Un usuario con acceso a la subcuenta Lezgo Suite, o con correo nuestro, es
 * del equipo de la agencia: GHL lo lista como "account" en cada subcuenta
 * que atiende, pero no es asesor del cliente.
 */
export function isLezgoStaff(user: GhlUser) {
  return (
    (user.roles?.locationIds ?? []).includes(LEZGO_SUITE_LOCATION_ID) ||
    /lezgosuite/i.test(user.email ?? "")
  )
}
