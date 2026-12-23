import { describe, expect, it } from "vitest"

import {
  baseSettings,
  demoRuns,
  DEMO_NOW,
  subaccounts,
  threads as demoThreads,
  type Advisor,
  type LezgoIaData,
  type Subaccount,
  type Thread,
} from "@/data/lezgo-ia"

import {
  answeredThreads,
  attentionOf,
  fatesOf,
  funnelOf,
  measuredSince,
  readinessOf,
  resultOf,
  teamsOf,
  verdictOf,
} from "./health"
import { parseRunStats, type AccountRuns, type RunStats } from "./run-log"

const NOW = "2026-12-23T18:00:00.000Z"
const ago = (hours: number) => new Date(Date.parse(NOW) - hours * 3_600_000).toISOString()

const advisor = (id: string, over: Partial<Advisor> = {}): Advisor => ({
  id,
  name: id,
  role: "user",
  phone: "4421234567",
  activeLeads: 0,
  responseMinutes: null,
  lastActiveAt: null,
  alerts: true,
  metrics: null,
  ...over,
})

const account = (over: Partial<Subaccount> = {}): Subaccount => ({
  id: "loc",
  name: "Altavista",
  ghlLocationId: "loc",
  city: "",
  status: "active",
  activity: 0,
  weeklyMessages: 0,
  settings: baseSettings,
  voice: { agentName: "IA", formality: "tu" },
  pipelines: [{ id: "p", name: "Ventas", stages: [{ stage: "Nuevo", idle: "24h", action: "notify" }] }],
  advisors: [advisor("jefa", { role: "admin" }), advisor("ana")],
  ...over,
})

const stats = (over: Partial<RunStats> = {}): RunStats => ({
  opportunities: 20,
  totalOpen: 30,
  watchDays: 90,
  visits: 0,
  alerts: 10,
  leads: 8,
  fates: { "ya-avisado": 10 },
  muted: {},
  attended: 0,
  ...over,
})

const runs = (over: Partial<AccountRuns> = {}, s: Partial<RunStats> = {}): AccountRuns => ({
  subaccountId: "loc",
  ok24h: 168,
  failed24h: 0,
  lastOkAt: ago(0.1),
  lastFailure: null,
  full: { at: ago(0.5), stats: stats(s) },
  ...over,
})

let n = 0
const thread = (over: Partial<Thread> = {}, at = ago(48)): Thread => ({
  id: `t${++n}`,
  subaccountId: "loc",
  advisorId: "ana",
  kind: "alert",
  subject: "Aviso",
  unread: false,
  delivery: { status: "sent" },
  leads: [],
  attended: [],
  messages: [{ id: `m${n}`, from: "ia", text: "Hola", at }],
  ...over,
})
const question = (at: string) =>
  thread({ kind: "question", messages: [{ id: `q${++n}`, from: "advisor", text: "¿Cuál?", at }] })

const data = (over: Partial<LezgoIaData> = {}): LezgoIaData => ({
  source: "ghl",
  now: NOW,
  subaccounts: [account()],
  threads: [],
  actions: [],
  runs: [runs()],
  logUnread: false,
  aiSpend: null,
  failed: 0,
  unread: [],
  inactive: [],
  ...over,
})

describe("verdictOf", () => {
  it("dice que no llega cuando la mayoría se pierde", () => {
    const v = verdictOf(data({ runs: [runs({}, { fates: { "avisos-apagados": 8, "ya-avisado": 2 } })] }))
    expect(v.label).toBe("No llega")
    expect(v.detail).toContain("8")
  })

  it("lo que espera por horario no es una falla", () => {
    expect(verdictOf(data({ runs: [runs({}, { fates: { "horario-de-silencio": 10 } })] })).tone).toBe("live")
  })

  it("distingue detenido, fallando, sin primera corrida y sin lectura", () => {
    expect(verdictOf(data({ runs: [runs({ lastOkAt: ago(2) })] })).label).toBe("Detenido")
    const lastFailure = { at: ago(0.01), pass: "quick" as const, error: "GHL 401" }
    expect(verdictOf(data({ runs: [runs({ lastFailure })] }))).toMatchObject({
      label: "Falla",
      detail: "GHL 401",
    })
    // Una falla ya superada no cuenta.
    expect(verdictOf(data({ runs: [runs({ lastFailure: { ...lastFailure, at: ago(3) } })] })).tone).toBe("live")
    expect(verdictOf(data({ runs: [] })).label).toBe("Por arrancar")
    expect(verdictOf(data({ runs: [], logUnread: true })).label).toBe("Sin lectura")
    expect(verdictOf(data({ subaccounts: [account({ status: "paused" })] })).label).toBe("Apagada")
  })

  it("con una corrida vieja no inventa el motivo", () => {
    const old = parseRunStats(JSON.stringify({ opportunities: 22, alerts: 13, messages: 0, held: 0 }))!
    const d = data({ runs: [runs({ full: { at: ago(1), stats: old } })] })
    expect(fatesOf(d)).toBeNull()
    expect(funnelOf(d).now).toMatchObject({ watched: 22, leads: null, alerts: 13 })
    expect(funnelOf(d).week.attended).toBeNull()
    expect(verdictOf(d).title).toContain("falta saber")
    const muted = account({ advisors: [advisor("ana", { alerts: false })] })
    expect(verdictOf({ ...d, subaccounts: [muted] }).label).toBe("No llega")
  })
})

describe("funnelOf", () => {
  it("cuenta leads y no avisos, y solo los 7 días", () => {
    const d = data({
      threads: [
        thread({ leads: ["a", "b"], attended: ["a"] }),
        thread({ leads: ["a"], attended: ["a"] }, ago(24)),
        thread({ leads: ["z"], attended: ["z"] }, ago(24 * 9)),
        thread({ delivery: { status: "failed" }, leads: ["c"] }),
      ],
    })
    expect(funnelOf(d).week).toEqual({ messages: 2, answered: 0, leads: 2, attended: 1 })
  })
})

describe("answeredThreads", () => {
  it("la respuesta es del último aviso, y solo dentro de un día", () => {
    const first = thread({}, ago(60))
    const second = thread({}, ago(50))
    const late = thread({}, ago(40))
    const ids = answeredThreads([question(ago(49)), late, second, first, question(ago(2))])
    expect([...ids]).toEqual([second.id])
  })
})

describe("teamsOf", () => {
  const state = (threads: Thread[], over: Partial<Advisor> = {}) =>
    teamsOf(
      data({ threads, subaccounts: [account({ advisors: [advisor("ana", over)] })] }),
    )[0].people[0].state
  const three = { leads: ["a", "b", "c"] }

  it("solo dice que alguien no atiende con base, con tiempo y si de verdad le llegó", () => {
    expect(state([thread(three)])).toBe("ignora")
    expect(state([thread(three, ago(5))])).toBe("esperando")
    expect(state([thread({ leads: ["a"] })])).toBe("esperando")
    expect(state([thread({ ...three, test: true })])).toBe("prueba")
    expect(state([thread({ ...three, attended: ["a"] })])).toBe("a-medias")
    expect(state([thread({ ...three, attended: ["a", "b"] })])).toBe("atiende")
  })

  it("distingue apagado, sin teléfono y sin avisos", () => {
    expect(state([], { alerts: false })).toBe("apagado")
    expect(state([], { phone: null })).toBe("sin-whatsapp")
    expect(state([])).toBe("sin-avisos")
  })
})

describe("attentionOf", () => {
  it("nombra a quién se le pierden los avisos y manda a donde se arregla", () => {
    const d = data({
      subaccounts: [account({ advisors: [advisor("jefa", { role: "admin" }), advisor("ana", { alerts: false })] })],
      runs: [runs({}, { muted: { ana: 6 }, fates: { "avisos-apagados": 6 } })],
    })
    expect(attentionOf(d)).toEqual([
      expect.objectContaining({
        id: "muted:loc",
        title: "6 avisos se pierden en Altavista",
        action: { label: "Prender avisos", target: { tab: "configuracion", account: "loc" } },
      }),
    ])
  })

  it("lo urgente va primero y sin problemas no hay nada", () => {
    expect(attentionOf(data())).toEqual([])
    const d = data({
      subaccounts: [account({ advisors: [advisor("ana")] })],
      threads: [thread({ leads: ["a", "b", "c"] })],
    })
    expect(attentionOf(d).map((i) => i.id)).toEqual(["manager:loc", "ignored:loc:ana"])
  })
})

describe("resultOf", () => {
  const label = (t: Thread, d = data()) => resultOf(t, new Set(), measuredSince(d)).label
  it("dice en qué acabó cada mensaje", () => {
    expect(label(thread({ leads: ["a"], attended: ["a"] }))).toBe("Lead atendido")
    expect(label(thread({ leads: ["a", "b"], attended: ["a"] }))).toBe("1 de 2 leads atendidos")
    expect(label(thread({ leads: ["a"] }))).toBe("Sin atender")
    expect(label(thread({ leads: ["a"] }), data({ runs: [] }))).toBe("Enviado")
    // Mandado antes de que el motor midiera: no se sabe, y no se acusa a nadie.
    expect(label(thread({ leads: ["a"] }, "2026-12-05T18:00:00.000Z"))).toBe("Enviado")
    expect(label(thread())).toBe("Enviado")
    expect(label(question(ago(1)))).toBe("Sin contestar")
  })
})

describe("readinessOf", () => {
  it("una subcuenta recién enlazada dice qué le falta", () => {
    const needs = readinessOf(account({ advisors: [advisor("ana", { alerts: false })], pipelines: [] }))
    expect(needs.every((x) => !x.ok)).toBe(true)
    expect(readinessOf(account()).every((x) => x.ok)).toBe(true)
  })
})

it("los datos de ejemplo arman la vista completa", () => {
  const d = data({
    source: "demo",
    now: DEMO_NOW,
    subaccounts,
    threads: demoThreads,
    runs: demoRuns,
  })
  expect(funnelOf(d).week.attended).toBeGreaterThan(0)
  expect(attentionOf(d).length).toBeGreaterThan(0)
  expect(fatesOf(d)?.length).toBeGreaterThan(0)
})
