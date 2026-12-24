import { describe, expect, it } from "vitest"

import type { GhlContact, GhlMessage } from "@/lib/ghl/client"

import {
  checkAssignment, checkOnboarding, checkPayment, checkTraining, checkWhatsApp, looseBookings,
  type Booking,
} from "./checks"
import { alertMessage, dealOf, holdReason, resolveSeller } from "./seller"
import {
  alertDue, buildSteps, byUrgency, classifyLocation, dayNumber, isFinished, isLate,
  onboardingUnknown, STEP_IDS, stuckAt, type Check, type StepRow,
} from "./steps"

const now = new Date("2026-12-23T20:00:00Z")
const start = "2026-12-20T18:00:00.000Z"
const row = (step: StepRow["step"], source: StepRow["source"] = "detected"): StepRow => ({
  step, source, completedAt: start, detail: null,
})
const pending: Check = { state: "pending", detail: "falta" }
const unknown: Check = { state: "unverified", detail: "no se sabe" }

describe("entrada", () => {
  const last = "2026-12-23T19:00:00Z"
  it("una subcuenta recién creada entra con su fecha de creación", () => {
    expect(classifyLocation({ name: "Nueva", dateAdded: "2026-12-23T19:30:00Z" }, last, now)).toEqual({
      status: "active", origin: "created", startedAt: "2026-12-23T19:30:00Z",
    })
  })
  it("una que se mudó entra desde que apareció, no desde que la crearon", () => {
    expect(classifyLocation({ name: "Grand Olivo", dateAdded: "2025-09-22T18:45:53Z" }, last, now)).toEqual({
      status: "active", origin: "moved", startedAt: now.toISOString(),
    })
  })
  it("la primera revisión solo toma las de los últimos 30 días", () => {
    expect(classifyLocation({ name: "A", dateAdded: "2026-12-11T00:00:00Z" }, null, now).status).toBe("active")
    expect(classifyLocation({ name: "B", dateAdded: "2026-10-01T00:00:00Z" }, null, now).status).toBe("known")
    expect(classifyLocation({ name: "C", dateAdded: null }, null, now).status).toBe("known")
  })
  it("las nuestras no son clientes", () => {
    expect(classifyLocation({ name: "Lezgo IA", dateAdded: now.toISOString() }, last, now).status).toBe("dismissed")
  })
})

describe("días", () => {
  it("el día de la apertura es el 1, en hora de México", () => {
    expect(dayNumber("2026-12-24T02:00:00Z", new Date("2026-12-24T05:00:00Z"))).toBe(1)
    expect(dayNumber("2026-12-24T02:00:00Z", new Date("2026-12-24T07:00:00Z"))).toBe(2)
  })
  it("el día 7 va a tiempo y el 8 está atrasado", () => {
    expect(isLate("2026-12-17T18:00:00Z", now)).toBe(false)
    expect(isLate("2026-12-16T18:00:00Z", now)).toBe(true)
  })
})

describe("pasos", () => {
  it("distingue detectado, a mano, pendiente y sin verificar", () => {
    const steps = buildSteps(
      [row("onboarding"), row("onboarding", "manual"), row("whatsapp", "manual")],
      { assignment: unknown, payment: pending },
      {},
    )
    expect(steps.map((s) => s.state)).toEqual(["detected", "manual", "unverified", "pending", "unverified"])
    expect(stuckAt(steps)?.id).toBe("assignment")
  })
  it("sale con todo lo obligatorio, aunque falte lo opcional", () => {
    const rows = [row("onboarding"), row("whatsapp", "manual")]
    const optional = { assignment: false, payment: false, training: false }
    expect(isFinished(buildSteps(rows, null, optional))).toBe(true)
    expect(isFinished(buildSteps(rows, null, { ...optional, payment: true }))).toBe(false)
    expect(isFinished(buildSteps(STEP_IDS.map((s) => row(s)), null, {}))).toBe(true)
  })
  it("ordena atrasados, luego con alerta, luego por antigüedad", () => {
    const list = [
      { id: "nuevo", late: false, flagged: false, startedAt: "2026-12-22" },
      { id: "alerta", late: false, flagged: true, startedAt: "2026-12-21" },
      { id: "viejo", late: false, flagged: false, startedAt: "2026-12-19" },
      { id: "atrasado", late: true, flagged: false, startedAt: "2026-12-10" },
    ]
    expect(list.sort(byUrgency).map((x) => x.id)).toEqual(["atrasado", "alerta", "viejo", "nuevo"])
  })
})

describe("alerta de 48 horas", () => {
  const steps = (c: Check, rows: StepRow[] = []) => buildSteps(rows, { onboarding: c }, {})
  const at = (h: number) => new Date(Date.parse(start) + h * 3_600_000)
  it("toca a las 48 horas y no antes", () => {
    expect(alertDue(start, steps(pending), at(47.9))).toBe(false)
    expect(alertDue(start, steps(pending), at(48))).toBe(true)
  })
  it("no toca con onboarding, ni a mano, ni si no se pudo verificar", () => {
    expect(alertDue(start, steps(pending, [row("onboarding", "manual")]), at(60))).toBe(false)
    expect(alertDue(start, steps(unknown), at(60))).toBe(false)
    expect(onboardingUnknown(start, steps(unknown), at(60))).toBe(true)
  })
  it("solo puede salir con todo en regla", () => {
    const ok = {
      enabled: true, onboardingPending: true, loose: 0, day: 3,
      seller: { confirmed: true, id: "v", name: "Vera", source: "crm" } as const,
    }
    expect(holdReason(ok)).toBeNull()
    expect(holdReason({ ...ok, enabled: false })).toMatch(/apagado/)
    expect(holdReason({ ...ok, seller: { confirmed: false, reason: "", hint: null } })).toMatch(/vendedor/)
    expect(holdReason({ ...ok, loose: 1 })).toMatch(/citas/)
    expect(holdReason({ ...ok, day: 8 })).toMatch(/7 días/)
    expect(holdReason({ ...ok, onboardingPending: false })).toMatch(/Ya no hace falta/)
  })
  it("el mensaje nombra a quien vendió y al cliente", () => {
    const text = alertMessage(
      { confirmed: true, id: "v", name: "Jose Mauricio Alanis", firstName: "Jose Mauricio", source: "crm" },
      "City Fit", start,
    )
    expect(text).toContain("Hola, Jose Mauricio.")
    expect(text).toContain("City Fit está abierta desde el 20 de diciembre")
    expect(alertMessage({ confirmed: false, reason: "", hint: null }, "City Fit", start)).toContain("[vendedor por confirmar]")
  })
})

describe("vendedor", () => {
  const users = [{ id: "v", name: "Vera" }, { id: "w", name: "Wen" }, { id: "op", name: "Ivo" }]
  const won = (assignedTo?: string, followers: string[] = []) => ({ status: "won" as const, assignedTo, followers })
  const seller = (...o: Parameters<typeof dealOf>[0]) => resolveSeller(dealOf(o, users), ["op"])
  it("es el dueño de la oportunidad", () => {
    expect(seller(won("v", ["op"]))).toMatchObject({ confirmed: true, id: "v", source: "crm" })
  })
  it("no adivina: operaciones, sin dueño, usuario borrado, dos dueños o sin oportunidad", () => {
    expect(seller(won("op", ["v"]))).toMatchObject({ confirmed: false, hint: { id: "v" } })
    expect(seller(won("op", ["v", "w"]))).toMatchObject({ confirmed: false, hint: null })
    for (const s of [seller(won()), seller(won("borrado")), seller(won("v"), won("w")), seller()]) {
      expect(s.confirmed).toBe(false)
    }
  })
  it("ignora las perdidas y usa las abiertas si no hay ganada", () => {
    expect(seller({ status: "lost", assignedTo: "w" }, won("v"))).toMatchObject({ id: "v" })
    expect(seller({ status: "open", assignedTo: "w" })).toMatchObject({ id: "w" })
  })
  it("lo elegido a mano manda", () => {
    expect(resolveSeller(null, ["op"], users[1])).toMatchObject({ confirmed: true, id: "w", source: "manual" })
  })
})

describe("detección", () => {
  const mine = new Set(["c1"])
  const cita = (e: Partial<Booking> = {}): Booking => ({
    contactId: "c1", startTime: "2026-12-22T10:00:00-06:00", dateAdded: "2026-12-21T16:00:00Z",
    appointmentStatus: "confirmed", title: "Onboarding Lezgo Suite - Maryfer Gama", ...e,
  })
  it("onboarding: cuenta la fecha en que se agendó", () => {
    expect(checkOnboarding([cita()], mine, start)).toMatchObject({ state: "done", at: "2026-12-21T16:00:00.000Z" })
  })
  it("onboarding: una cancelada, ajena o de hace meses no cuenta; sin contacto no se sabe", () => {
    const no = [cita({ appointmentStatus: "cancelled" }), cita({ contactId: "x" }), cita({ dateAdded: "2026-08-01T00:00:00Z" })]
    expect(checkOnboarding(no, mine, start).state).toBe("pending")
    expect(checkOnboarding([cita()], new Set(), start).state).toBe("unverified")
  })
  it("enseña las citas que no son de nadie conocido, una por persona", () => {
    expect(looseBookings([cita({ contactId: "x" }), cita({ contactId: "x" }), cita()], mine, start)).toEqual([
      { contactId: "x", name: "Maryfer Gama", startTime: "2026-12-22T16:00:00.000Z" },
    ])
  })
  it("capacitación: solo cuatro asistidas la completan", () => {
    const four = (s: string) => [19, 20, 21, 22].map((d) => cita({ startTime: `2026-12-${d}T10:00:00-06:00`, appointmentStatus: s }))
    expect(checkTraining(four("showed"), mine, start, now)).toMatchObject({ state: "done", at: "2026-12-22T16:00:00.000Z" })
    expect(checkTraining(four("confirmed"), mine, start, now).state).toBe("unverified")
    expect(checkTraining(four("noshow"), mine, start, now).state).toBe("pending")
    expect(checkTraining([cita({ startTime: "2026-12-28T10:00:00-06:00" })], mine, start, now).state).toBe("pending")
  })
  const msg = (m: Partial<GhlMessage>): GhlMessage => ({
    id: "m", direction: "outbound", messageType: "TYPE_WHATSAPP", dateAdded: "2026-12-21T00:00:00Z", ...m,
  })
  it("WhatsApp: entra uno o se entrega uno; los fallidos y otros canales no prueban nada", () => {
    expect(checkWhatsApp([msg({ status: "failed" }), msg({ direction: "inbound", status: "pending" })]).state).toBe("done")
    expect(checkWhatsApp([msg({ messageType: "TYPE_CUSTOM_PROVIDER_SMS", status: "read" })]).state).toBe("done")
    expect(checkWhatsApp([msg({ status: "failed" }), msg({ messageType: "TYPE_INSTAGRAM", direction: "inbound" })]).state).toBe("pending")
  })
  const leads = (...who: (string | null)[]) => who.map((assignedTo, i) => ({ id: `${i}`, assignedTo }) as GhlContact)
  it("asignación: la mitad o más con asesor del cliente", () => {
    const team = new Set(["a"])
    expect(checkAssignment(leads("a", "a", null, "lezgo"), team, now).state).toBe("done")
    expect(checkAssignment(leads("a", null, "lezgo"), team, now).state).toBe("pending")
    expect(checkAssignment(leads("a", "a"), team, now).state).toBe("unverified")
    expect(checkAssignment(leads("a", "a", "a"), new Set(), now).state).toBe("pending")
  })
  it("pago: con método, sin método y sin cliente de Stripe son tres cosas", () => {
    expect(checkPayment({ at: start, kind: "Tarjeta" }).state).toBe("done")
    expect(checkPayment(null).state).toBe("pending")
    expect(checkPayment(undefined).state).toBe("unverified")
  })
})
