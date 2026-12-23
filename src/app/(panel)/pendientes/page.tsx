import { cookies } from "next/headers"

import { PageHeader } from "@/components/panel/page-header"
import { PendingList } from "@/components/pendings/pending-list"
import { COLLAPSED_COOKIE, parseCollapsed } from "@/lib/pendings/collapsed"
import { OWNER_COOKIE } from "@/lib/pendings/owners"
import { parseView } from "@/lib/pendings/view"
import {
  listLocationOptions,
  listPendingGroupOrder,
  listPendings,
} from "@/lib/repository"
import { mexicoDay } from "@/lib/time"

export const metadata = { title: "Pendientes" }

export default async function PendientesPage() {
  const [pendings, groupOrder, locations, store] = await Promise.all([
    listPendings(),
    listPendingGroupOrder(),
    listLocationOptions(),
    cookies(),
  ])

  return (
    <div className="blueprint">
      <PageHeader
        eyebrow="Cartera"
        title="Pendientes"
        description="Lo que falta por hacer, por persona y por subcuenta. Una frase por pendiente; lo que necesita etapa y checklist es una implementación."
      />

      <div className="px-4 pb-12 md:px-6">
        <PendingList
          pendings={pendings}
          groupOrder={groupOrder}
          initialView={parseView(store.get(OWNER_COOKIE)?.value)}
          initialCollapsed={parseCollapsed(store.get(COLLAPSED_COOKIE)?.value)}
          today={mexicoDay()}
          locations={locations.options}
          locationsError={locations.error}
        />
      </div>
    </div>
  )
}
