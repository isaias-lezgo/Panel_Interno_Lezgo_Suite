import { NewClientsView } from "@/components/new-clients/new-clients-view"
import { getNewClients, searchLezgoContacts } from "@/lib/repository"
import { mexicoDay } from "@/lib/time"

export const metadata = { title: "Clientes nuevos" }

/** "Revisar ahora" corre como acción de esta página y lee GHL y Stripe. */
export const maxDuration = 300

export default async function ClientesNuevosPage() {
  const [board, contacts] = await Promise.all([getNewClients(), searchLezgoContacts("")])
  return <NewClientsView board={board} contacts={contacts.options} today={mexicoDay()} />
}
