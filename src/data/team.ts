import type { ActivitySource, TeamActivity } from "@/lib/team/activities"
import { mondayOf, addDays } from "@/lib/team/week"
import { mexicoDay } from "@/lib/time"

/** Actividades de ejemplo de la semana en curso, para el modo demo. */
export function demoTeamActivities(): TeamActivity[] {
  const today = mexicoDay()
  const monday = mondayOf(today)
  const make = (
    n: number,
    offset: number,
    source: ActivitySource,
    fields: Partial<TeamActivity> & Pick<TeamActivity, "body">,
  ): TeamActivity => ({
    id: `ta_demo_${n}`,
    day: addDays(monday, offset),
    person: null,
    clientId: null,
    ghlLocationId: null,
    clientName: null,
    internal: false,
    kind: "otro",
    status: addDays(monday, offset) > today ? "pendiente" : "hecho",
    topic: null,
    unverified: false,
    startsAt: null,
    edited: [],
    discardedAt: null,
    sources: [{ ref: `demo:${n}`, source, url: null, title: null }],
    ...fields,
  })
  const northgate = { clientId: "cl_northgate", clientName: "Northgate Dental Group" }
  const veloz = { clientId: "cl_veloz", clientName: "Veloz Auto Group" }
  const topic = "reconectar WhatsApp"
  return [
    make(1, 0, "conversacion", { ...northgate, person: "juan-carlos", kind: "soporte", topic, body: "Reconectó el WhatsApp de recepción, que dejó de mandar mensajes." }),
    make(2, 0, "cita", { ...northgate, person: "isaias", kind: "capacitacion", startsAt: `${monday}T16:00:00.000Z`, body: "Onboarding: calendario y citas con recepción." }),
    make(3, 1, "pendiente", { ...veloz, person: "juan-carlos", kind: "configuracion", topic, body: "Volvió a ligar el número de WhatsApp de ventas." }),
    make(4, 1, "conversacion", { ...veloz, kind: "soporte", body: "Explicó cómo reasignar leads entre asesores." }),
    make(5, 2, "manual", { person: "isaias", internal: true, kind: "junta", body: "Revisó con el equipo las cuentas que vencen este mes." }),
    make(6, 2, "conversacion", { ...northgate, person: "juan-carlos", kind: "soporte", topic, body: "Reconectó otra vez el WhatsApp de recepción." }),
  ]
}
