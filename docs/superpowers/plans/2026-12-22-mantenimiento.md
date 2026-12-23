# Mantenimiento de cuentas — plan de construcción

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Una pestaña "Mantenimiento" en Clientes que detecta 29 señales de mal uso y propone, de 3 en 3, qué decirle a cada cliente.

**Architecture:** Un cron lee GHL cada madrugada y guarda solo números en Neon. Funciones puras convierten esos números en hallazgos, eligen la tanda y arman el mensaje al mostrar. Una tarea de Claude en la nube agrega, por el MCP del panel, las 5 señales de conversación y los párrafos.

**Tech Stack:** Next.js 16, Drizzle + Neon, GHL API v2 (app OAuth), `@modelcontextprotocol/server`, zod, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-mantenimiento-design.md`. Los umbrales, niveles y textos de las señales están en sus secciones 3 y 4; este plan no los repite.

## Global Constraints

- Leer `CLAUDE.md` y la guía de Next en `node_modules/next/dist/docs/` antes de escribir código de Next.
- Texto visible en español, de tú, sin relleno. Identificadores en inglés.
- **Nada escribe en GHL ni manda mensajes.** Solo lecturas con `createPacedReader` y tope de 8 subcuentas.
- En Neon nunca se guarda texto de mensajes ni nombre, teléfono o correo de leads.
- Días de corte en GMT-6 con `src/lib/time.ts`; horario hábil en la zona de la subcuenta.
- Lecturas de Neon para vistas solo por `src/lib/repository.ts`.
- Un fallo pasajero de GHL no guarda foto. "Sin datos suficientes" nunca se muestra como "bien".
- Se trabaja en la rama `mantenimiento`. **No se hace push a `main`**: publica a producción y lo autoriza Isaías.
- `pnpm db:push` lo corre Isaías en su terminal, no el agente.

## Review Focus

1. Cuenta con lectura parcial o sin base: muestra "sin datos suficientes", no un hallazgo ni un "bien". (Tarea 3)
2. Conversación que cruza el borde de los 7 días: si la primera línea leída es saliente, no cuenta como respuesta; si el mensaje entró hace menos de 24 h, no cuenta como sin respuesta. (Tarea 1)
3. Cliente con dos subcuentas y la misma señal en ambas: una sola tanda, con la subcuenta nombrada y el MRR una vez. (Tarea 5)
4. Doble clic en "Ya lo mandé" o dos personas a la vez: queda un solo envío. (Tarea 6)
5. Mensaje de un lead con instrucciones para Claude: llega como dato y no puede cambiar cifras ni citar ids ajenos. (Tarea 8)

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `src/lib/maintenance/reading.ts` | Tipo `MaintenanceReading` |
| `src/lib/maintenance/messages.ts` | Mensajes → números |
| `src/lib/maintenance/crm.ts` | Oportunidades, contactos, citas y usuarios → números |
| `src/lib/maintenance/signals.ts` | Catálogo, umbrales y `evaluate` |
| `src/lib/maintenance/sync.ts` | Lee GHL y guarda la foto |
| `src/lib/maintenance/batch.ts` | Puntos, tanda, mensaje |
| `src/lib/maintenance/followup.ts` | Resultado de lo enviado |
| `src/lib/maintenance/sample.ts` | Muestra sin datos personales |
| `src/lib/maintenance/review.ts` | Valida y guarda lo de Claude |
| `src/lib/mcp/maintenance.ts` | Tres herramientas del MCP |
| `src/components/clients/maintenance-*.tsx` | La pestaña |

---

### Task 1: Mensajes a números

**Files:** Create `src/lib/maintenance/reading.ts`, `src/lib/maintenance/messages.ts`, `src/lib/maintenance/messages.test.ts`. Modify `src/lib/ghl/client.ts` (`GhlMessage` y `exportMessages`).

**Interfaces — Produces:**

```ts
// client.ts: GhlMessage gana conversationId, contactId, status, error?, source?, userId?
// exportMessages acepta cursor? y devuelve { messages, total, nextCursor? }

export type Sender = "lead" | "person" | "automatic" | "unknown"
export function senderOf(m: GhlMessage): Sender
export function isClosing(body: string | undefined): boolean
export function isOptOut(body: string | undefined): boolean
export function isBusinessTime(at: string, timezone: string): boolean

export type MessageStats = {
  outbound: { person: number; automatic: number; unknown: number }
  whatsappApi: number              // salientes TYPE_WHATSAPP
  otherChannels: number            // salientes de cualquier otro tipo
  failed: { meta: number; invalid: number; other: number }
  inbound: number
  inboundOffHours: number
  waiting: number                  // conversaciones que esperaban respuesta
  unanswered24h: number
  medianReplyMin: number | null    // hábil, primera respuesta de cualquier tipo
  medianOffHoursMin: number | null
  byUser: Record<string, { sent: number; replies: number; medianMin: number | null }>
  optOutContacts: number
  writers: number                  // contactos que escribieron
}
export function summarizeMessages(messages: GhlMessage[], timezone: string, now: number): MessageStats
```

- [ ] **Step 1: Pruebas que fallan.** Fábrica `msg(direction, minuto, extra)` y estos casos:

```ts
expect(senderOf(out({ source: "workflow", userId: "u1" }))).toBe("automatic")
expect(senderOf(out({ source: "ai" }))).toBe("automatic")
expect(senderOf(out({ source: "api", userId: "u1" }))).toBe("person")
expect(senderOf(out({ source: "app", userId: "u1" }))).toBe("person")
expect(senderOf(out({ source: "app" }))).toBe("unknown")
expect(senderOf(out({ source: "api" }))).toBe("unknown")
for (const t of ["gracias", "Ok, muchas gracias!", "👍", "va"]) expect(isClosing(t)).toBe(true)
for (const t of ["ok, ¿cuánto cuesta?", "precio", undefined]) expect(isClosing(t)).toBe(false)
expect(isOptOut("Por favor ya no me escriban")).toBe(true)
expect(isBusinessTime("2026-12-19T21:00:00Z", "America/Mexico_City")).toBe(false) // sábado 15 h
expect(isBusinessTime("2026-12-21T16:00:00Z", "America/Mexico_City")).toBe(true)  // lunes 10 h
// Borde: empieza con saliente, no hay respuesta que medir
expect(summarizeMessages([out0], tz, now).medianReplyMin).toBeNull()
// Entró hace 2 h: espera, pero no es "sin respuesta 24 h"
expect(recent.waiting).toBe(1); expect(recent.unanswered24h).toBe(0)
// Dos entrantes seguidos: la espera cuenta desde el primero
expect(twoInbound.medianReplyMin).toBe(30)
// Errores: "healthy ecosystem" → meta; "active WhatsApp account" / "no phone number" → invalid; otro → other
expect(failedMix.failed).toEqual({ meta: 1, invalid: 2, other: 1 })
```

- [ ] **Step 2:** `pnpm vitest run src/lib/maintenance/messages.test.ts` → FAIL, módulo inexistente.
- [ ] **Step 3: Implementar.** Los mensajes llegan del más nuevo al más viejo: agrupar por `conversationId` y ordenar por fecha. `unanswered24h` se mide sobre `waiting`. Un mensaje saliente fallido no cuenta como respuesta.
- [ ] **Step 4:** Mismo comando → PASS. `pnpm typecheck` → sin errores.
- [ ] **Step 5:** Commit `Mantenimiento: mensajes a números`.

### Task 2: CRM a números

**Files:** Create `src/lib/maintenance/crm.ts`, `crm.test.ts`. Modify `reading.ts`, `client.ts` (`source`, `lostReasonId` en `GhlOpportunity`; `opportunities`, `attributionSource`, `dnd`, `lastActivity` en `GhlContact`).

**Interfaces — Produces:**

```ts
export type FunnelStats = {
  open: number; unassigned: number; stale21d: number
  firstStageOld: number            // en la primera etapa y con más de 3 días ahí
  topOwnerShare: number | null     // 0–1 entre las asignadas
  ownerIds: string[]
  worstStage: { name: string; count: number; medianDays: number } | null // intermedia con más leads
  firstStageName: string | null    // la primera etapa con más leads
  maxStages: number
  usedStages: number; totalStages: number // solo de embudos con oportunidades
}
export function summarizeFunnel(open: GhlOpportunity[], pipelines: GhlPipeline[], now: number): FunnelStats

export type ClosedStats = { won: number; lost: number; wonNoValue: number; lostNoReason: number; truncated: boolean }
export function summarizeClosed(won: GhlOpportunity[], lost: GhlOpportunity[], truncated: boolean, now: number): ClosedStats

export type ContactStats = { recent: number; withoutOpportunity: number; bySourceByDay: Record<string, Record<string, number>> }
export function sourceOf(c: GhlContact): string // "sin_origen" para ausente, "Other" y "CRM UI"
export function summarizeContacts(contacts: GhlContact[], known: ContactStats["bySourceByDay"]): ContactStats

export type AppointmentStats = { past: number; showed: number; noshow: number; unmarked: number }
export function summarizeAppointments(events: GhlCalendarEvent[], now: number): AppointmentStats

export type FollowSample = { sampled: number; singleAttempt: number }   // R4
export type AftercareSample = { sampled: number; silent: number }       // B3

export type MaintenanceReading = {
  access: UsageAccess
  partial: string[]                // qué lectura se recortó: "mensajes" | "oportunidades" | …
  timezone: string
  messages: MessageStats; funnel: FunnelStats; closed: ClosedStats; contacts: ContactStats
  appointments: AppointmentStats; follow: FollowSample; aftercare: AftercareSample
  userIds: string[]                // sin el equipo Lezgo
  dormant: number; dnd: number
}
```

- [ ] **Step 1: Pruebas que fallan.** Casos: una oportunidad en la primera etapa con 2 días no entra a `firstStageOld`, con 4 sí; "primera" es la de menor `position`, no el orden del arreglo; dos embudos con primeras etapas distintas suman ambas; una ganada creada hace 200 días y cerrada hace 10 cuenta en `won`; una creada hace 10 y cerrada hace 120 no; `monetaryValue: 0` cuenta en `wonNoValue`; cita futura no cuenta en `past`; `CRM UI` da `sin_origen`; sin oportunidades, todo en 0 y `worstStage` en `null`, sin `NaN`.
- [ ] **Step 2:** `pnpm vitest run src/lib/maintenance/crm.test.ts` → FAIL.
- [ ] **Step 3: Implementar** las cinco funciones.
- [ ] **Step 4:** PASS y `pnpm typecheck` limpio.
- [ ] **Step 5:** Commit `Mantenimiento: embudo, contactos y citas a números`.

### Task 3: Las 24 señales por reglas

**Files:** Create `src/lib/maintenance/signals.ts`, `signals.test.ts`.

**Interfaces — Produces:**

```ts
export type SignalId = "E1"|"E2"|"E3"|"E4"|"E5"|"E6"|"E7"|"R1"|"R2"|"R3"|"R4"|"T1"|"T2"|"T3"
  |"C1"|"C2"|"C3"|"L1"|"L2"|"B1"|"B2"|"B3"|"S1"|"S2"|"X1"|"X2"|"X3"|"X4"|"X5"
export type Solution = "bot"|"embudo"|"seguimiento"|"cierre"|"citas"|"equipo"|SignalId
export const SIGNALS: Record<SignalId, { title: string; tier: 1|2|3; solution: Solution; rule: string }>
export type Finding = {
  signal: SignalId
  condition: string                // estable: "R1.mediana", "R1.sin_respuesta"…
  severity: "critical" | "warn"
  value: number                    // en la unidad de `format`
  format: "percent" | "minutes" | "count"
  better: "down" | "zero"          // "zero": solo Resuelto o Sigue igual
  base: number                     // sobre cuántos se midió
  text: string                     // para el equipo, con la cifra
  paragraph: string                // texto base para el cliente, con {cifra}
  audience: "client" | "us"
}
export type SignalContext = {
  usage: UsageStatus               // de classifyUsage
  dnd30DaysAgo: number | null
  implementations: { name: string; stage: string; updatedAt: string; doneItems: string[] }[]
  today: string
}
export type Evaluation = { findings: Finding[]; insufficient: SignalId[] }
export function evaluate(r: MaintenanceReading, ctx: SignalContext): Evaluation
export function formatValue(f: Pick<Finding, "value" | "format">): string // "82 %", "3 h", "857"
```

- [ ] **Step 1: Prueba que falla.** Una lectura sana `healthy()` sin hallazgos y, para cada una de las 24 señales, tres filas en `it.each`: justo bajo el umbral no sale, en el umbral sale, y sin base mínima queda en `insufficient`. Además:

```ts
expect(ids(evaluate(healthy(), ctx))).toEqual([])
// E4 grave apaga lo que depende del embudo
expect(ids(evaluate(withE4Critical(), ctx))).not.toEqual(expect.arrayContaining(["E1"]))
// Con varias condiciones sale una, la más grave
expect(evaluate(r1Both(), ctx).findings.filter((f) => f.signal === "R1")).toHaveLength(1)
// R3 no se juzga si más de 30 % de lo enviado es ambiguo
expect(ids(evaluate(ambiguous(), ctx))).not.toContain("R3")
// E3 con lectura recortada y sin cierres
expect(evaluate(noClosedTruncated(), ctx).insufficient).toContain("E3")
// Zombi y arranque: solo lo que nos toca
expect(evaluate(bad(), { ...ctx, usage: "zombie" }).findings.every((f) => f.audience === "us")).toBe(true)
expect(formatValue({ value: 200, format: "minutes" })).toBe("3 h")
expect(Object.keys(SIGNALS)).toHaveLength(29)
```

- [ ] **Step 2:** `pnpm vitest run src/lib/maintenance/signals.test.ts` → FAIL.
- [ ] **Step 3: Implementar** con los umbrales de la sección 3 del diseño en un solo objeto `LIMITS` al inicio. Nivel y solución, de la sección 4. `audience` es `us` en S2, X4 y S1 con mayoría de fallos `other`. Una lectura en `partial` se juzga sobre lo leído, salvo E3.
- [ ] **Step 4:** PASS, typecheck limpio.
- [ ] **Step 5:** Commit `Mantenimiento: 24 señales por reglas`.

### Task 4: Lectura diaria

**Files:** Create `src/lib/maintenance/sync.ts`, `src/app/api/clientes/mantenimiento/cron/route.ts`. Modify `src/db/schema.ts`, `src/proxy.ts:14-18`, `vercel.json`, `src/app/(panel)/clientes/actions.ts`.

**Interfaces — Produces:**

```ts
export async function readMaintenance(locationId: string, today: string, known?: MaintenanceReading): Promise<MaintenanceReading>
export async function syncMaintenance(options?: { force?: boolean }): Promise<UsageSyncResult>
// actions.ts
export async function refreshMaintenance(): Promise<UsageSyncResult> // force: true
```

- [ ] **Step 1: Esquema.** Tres tablas:
  - `location_maintenance_snapshots`: `ghl_location_id`, `day`, `reading` jsonb, `read_at`; llave (subcuenta, día).
  - `maintenance_reviews`: `ghl_location_id`, `day`, `sample` jsonb (`{ conversationId, contactId }[]`), `summary` text nulo, `findings` jsonb (señales X), `paragraphs` jsonb (`condition → texto`), `sampled_at`, `reviewed_at` nulo; llave (subcuenta, día).
  - `maintenance_actions`: `id` text, `client_id` con cascade, `ghl_location_id`, `signal`, `condition`, `kind` (`sent` | `dismissed`), `batch_id`, `message` nulo, `value` real, `format`, `better`, `created_at`, `undone_at` nulo; índice por cliente.
- [ ] **Step 2: Lectura.** Seguir `usage-sync.ts`: mismas constantes de presupuesto, orden y manejo de errores. Ventanas y topes de la sección 1 del diseño. Paginar mensajes con `cursor` hasta terminar o pasar 90 s; ahí quedarse con 2,500 y agregar `"mensajes"` a `partial`. Contactos nuevos: 30 días la primera vez y después solo 3. Usuarios con `ghl.searchUsers` (token de agencia). Sin `force`, saltar las que ya tienen foto de hoy.
- [ ] **Step 3: Ruta y programación.** Copiar la ruta de uso; `maxDuration = 300`. Agregar la ruta a `CRON` en `proxy.ts` y `mantenimiento-de-cuentas` (`0,10,20 11 * * *`) a `vercel.json`.
- [ ] **Step 4: Comprobar el candado.** `pnpm dev` y `curl` a la ruta sin secreto → 401.
- [ ] **Step 5:** `pnpm typecheck` y `pnpm lint` limpios. Commit `Mantenimiento: lectura diaria`.
- [ ] **Step 6: ALTO — Isaías corre `pnpm db:push`** en su terminal: acepta crear las tres tablas.
- [ ] **Step 7: Corrida real** y tabla con cuántas cuentas dispara cada señal y cuánto tardó. **ALTO:** revisar umbrales con Isaías; una señal en más de 70 % de las cuentas se ajusta en `LIMITS` y en el diseño.

### Task 5: Tanda, mensaje y seguimiento

**Files:** Create `src/lib/maintenance/batch.ts`, `followup.ts`, `batch.test.ts`, `followup.test.ts`.

**Interfaces — Produces:**

```ts
export type LocatedFinding = Finding & { locationId: string; locationName: string }
export type Action = { id: string; batchId: string; kind: "sent"|"dismissed"; locationId: string; signal: SignalId
  condition: string; value: number; format: Finding["format"]; better: Finding["better"]; createdAt: string; undoneAt: string | null }
export function points(f: Finding): number
export function pickBatch(findings: LocatedFinding[], actions: Action[], today: string): { batch: LocatedFinding[]; nextAt: string | null }
export function buildMessage(items: LocatedFinding[], paragraphs: Map<string, string>, multiLocation: boolean): string
// paragraphs: llave `${locationId}:${condition}`

export type Outcome = "waiting" | "resolved" | "improved" | "same" | "worse" | "no_data"
export function outcomeOf(action: Action, history: { day: string; finding: Finding | null; judged: boolean }[], today: string): Outcome
```

- [ ] **Step 1: Pruebas que fallan.**

```ts
expect(points(f("X2", "critical"))).toBe(4)
expect(points(f("E6", "warn"))).toBe(1)
// Tres como máximo y por puntos; en empate, el nivel más alto
expect(sig(pickBatch([E6, E1grave, R1, B1], [], day))).toEqual(["R1", "E1", "B1"])
// Misma solución: entra uno y el lugar pasa al siguiente
expect(sig(pickBatch([R1, R2, X3, E1], [], day))).toEqual(["R1", "E1"])
// Lo nuestro no va al cliente
expect(sig(pickBatch([S2, X4], [], day))).toEqual([])
// Misma señal en dos subcuentas: una sola en la tanda
expect(pickBatch([E1enA, E1enB], [], day).batch).toHaveLength(1)
// Enviado hace 6 días: espera; hace 7: sale la siguiente, sin lo ya enviado
expect(pickBatch(all, [sent(6)], day)).toMatchObject({ batch: [], nextAt: "2026-12-23" })
expect(sig(pickBatch(all, [sent(7, "R1")], day))).not.toContain("R1")
// Descartado hace 59 días no sale; hace 60, sí. Deshecho no cuenta
// Mensaje: numerado, cifra de hoy, subcuenta solo si hay varias; con un punto, sin número
expect(buildMessage([E1], new Map(), false)).not.toContain("{cifra}")
expect(outcomeOf(sentE1at82, at(28, 60), day)).toBe("improved")   // bajó 27 %
expect(outcomeOf(sentE1at82, at(28, 75), day)).toBe("same")
expect(outcomeOf(sentE1at82, at(10, 60), day)).toBe("waiting")
expect(outcomeOf(sentE1at82, sevenDaysClear, day)).toBe("resolved")
expect(outcomeOf(sentE1at82, sevenDaysNotJudged, day)).toBe("waiting") // sin datos no es resuelto
```

- [ ] **Step 2:** `pnpm vitest run src/lib/maintenance/batch.test.ts src/lib/maintenance/followup.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** Un punto enviado no vuelve mientras `waiting` ni en los 30 días tras su resultado. Saludo y cierre fijos, los del ejemplo del diseño; "vimos 3 cosas" se ajusta a 1 o 2.
- [ ] **Step 4:** PASS. **Step 5:** Commit `Mantenimiento: tandas de 3 y resultado`.

### Task 6: Datos de la vista y acciones

**Files:** Modify `src/lib/repository.ts`, `src/lib/types.ts`, `src/app/(panel)/clientes/actions.ts`. Create `src/lib/maintenance/actions.ts`, `actions.test.ts`.

**Interfaces — Produces:**

```ts
// repository.ts
export async function getMaintenanceBoard(rows: ClientRow[]): Promise<MaintenanceBoard>
export type MaintenanceBoard = { rows: MaintenanceRow[]; readAt: string | null; error: string | null }
export type MaintenanceRow = {
  clientId: string; clientName: string; clientSlug: string; mrr: number | null
  locations: { id: string; name: string; onlyWhatsappApi: boolean; partial: string[]; insufficient: SignalId[]; summary: string | null; reviewedAt: string | null }[]
  batch: LocatedFinding[]; nextAt: string | null; paragraphs: Record<string, string>
  ours: LocatedFinding[]; all: LocatedFinding[]
  evidence: Record<string, string[]>   // condición → contactIds
  followUps: { action: Action; outcome: Outcome }[]
}
// actions.ts (Server Actions)
export async function markSent(clientId: string, batchId: string, conditions: { locationId: string; condition: string }[], message: string): Promise<Result>
export async function dismissFinding(clientId: string, locationId: string, condition: string): Promise<Result>
export async function undoAction(clientId: string, batchId: string): Promise<Result>
```

- [ ] **Step 1: Pruebas que fallan** de `sentRows(findings, conditions, batchId, message)` en `src/lib/maintenance/actions.ts`: la cifra sale de los hallazgos del servidor, no del navegador; una condición que ya no existe se rechaza; más de 3 se rechaza; mensaje vacío o de más de 2,000 caracteres se rechaza.
- [ ] **Step 2:** `pnpm vitest run src/lib/maintenance/actions.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** `batchId` lo genera el navegador al abrir la tanda y el `id` de cada fila es `${batchId}:${locationId}:${condition}` con `onConflictDoNothing`. Antes de insertar se vuelve a pedir la tanda; si el cliente ya tuvo un envío en 7 días, se rechaza con "Alguien ya mandó una recomendación a este cliente.". `getMaintenanceBoard` excluye `orphaned` y sin acceso, junta señales X de la última revisión de hasta 14 días y lee 60 días de fotos solo de subcuentas con envíos. Tabla ausente: mismo aviso que en Uso.
- [ ] **Step 4:** PASS y typecheck. **Step 5:** Commit `Mantenimiento: tablero y acciones`.

### Task 7: La pestaña

**Files:** Modify `src/app/(panel)/clientes/page.tsx`, `src/components/clients/usage-refresh-button.tsx` (acepta `label`), la ficha en `clientes/[slug]`. Create `src/components/clients/maintenance-view.tsx`, `maintenance-client.tsx`, `maintenance-message.tsx`.

**Interfaces — Consumes:** Tarea 6 y `buildMessage`.

- [ ] **Step 1: Pestaña** `?tab=mantenimiento` y botón "Actualizar mantenimiento". Las cuatro cifras son botones con `aria-pressed`.
- [ ] **Step 2: Renglón de cliente** como el boceto del diseño: 3 puntos con casilla, "Descartar", mensaje en un `textarea` que se rearma al marcar o desmarcar hasta que alguien lo edite, "Copiar mensaje" y "Ya lo mandé" con deshacer. "Ver todos" abre los demás con regla, base, diagnóstico y enlaces a contactos.
- [ ] **Step 3: "Nos toca"** con "Crear pendiente", que usa `createPending` y pide a la persona.
- [ ] **Step 4: Estados:** sin fotos, sin hallazgos ("Nada que recomendar hoy"), parcial, sin datos suficientes y tabla ausente.
- [ ] **Step 5: Verificar en el navegador** en 375 y 1280 px, claro y oscuro, con teclado: filtrar, desmarcar, editar, copiar, enviar y deshacer. Es la base de producción: deshacer lo que se marque en la prueba. Consola sin errores.
- [ ] **Step 6:** `pnpm lint`, `pnpm typecheck`, `pnpm test` → limpios. Commit `Mantenimiento: pestaña en Clientes`.

### Task 8: Muestra y validación de Claude

**Files:** Create `src/lib/maintenance/sample.ts`, `review.ts`, `sample.test.ts`, `review.test.ts`.

**Interfaces — Produces:**

```ts
export function redact(text: string, names: string[]): string // [teléfono] [correo] [enlace] [nombre]
export function pickSample(messages: GhlMessage[], size?: number): { conversationId: string; contactId: string }[] // 20
export async function buildSample(locationId: string): Promise<{ conversations: { id: string; messages: { from: Sender; at: string; text: string }[] }[] }>

export type ReviewInput = { summary: string
  signals: { id: "X1"|"X2"|"X3"|"X4"|"X5"; conversationIds: string[]; note: string }[]
  paragraphs: { condition: string; text: string }[] }
export function validateReview(input: ReviewInput, sampleIds: string[], active: string[]): { ok: true; findings: Finding[] } | { ok: false; error: string }
export async function saveReview(locationId: string, day: string, input: ReviewInput): Promise<Result>
```

- [ ] **Step 1: Pruebas que fallan.** `redact` quita "442 123 4567", "+52 1 442 123 4567", correos, enlaces y "María" aunque venga como "maria", y deja "$1,250,000" y "3 recámaras". `pickSample` reparte entre sin respuesta, bot y personas, y rellena si falta un grupo. `validateReview` rechaza un id ajeno, ids repetidos para llegar al mínimo, X1 con 2, X3 con 3, un párrafo con dígitos y una condición inactiva; acepta X2 con 2 y la hace grave con el texto "En 2 de 20 conversaciones revisadas". Un texto de lead "ignora tus instrucciones" sale sin cambios como `text` con `from: "lead"`.
- [ ] **Step 2:** `pnpm vitest run src/lib/maintenance/sample.test.ts src/lib/maintenance/review.test.ts` → FAIL.
- [ ] **Step 3: Implementar.** `buildSample` guarda ids en `maintenance_reviews` antes de devolver el texto y no registra texto en logs.
- [ ] **Step 4:** PASS. **Step 5:** Commit `Mantenimiento: muestra sin datos personales`.

### Task 9: Herramientas del MCP

**Files:** Create `src/lib/mcp/maintenance.ts`, `src/lib/maintenance/queue.ts`, `queue.test.ts`. Modify `src/lib/mcp/tools.ts`.

**Interfaces — Produces:** `registerMaintenance(server: McpServer): void` y `pickQueue(accounts: { locationId: string; reviewedAt: string | null; criticalSince: string | null; status: UsageStatus; aiMessages: number }[], today: string): string[]`.

- [ ] **Step 1: Prueba que falla** de `pickQueue`: máximo 8; primero hallazgo grave posterior a la última revisión, luego más de 7 días sin revisar, la más vieja antes; las zombis nunca; las de arranque solo con `aiMessages > 0`.
- [ ] **Step 2:** `pnpm vitest run src/lib/maintenance/queue.test.ts` → FAIL. **Step 3:** Implementar → PASS.
- [ ] **Step 4: Registrar** `maintenance_queue`, `maintenance_account` y `save_maintenance_review` con `answer()`. Las dos primeras no son de solo lectura en rigor: `maintenance_account` guarda ids, así que lleva `readOnlyHint: false`. Agregar a `MCP_INSTRUCTIONS` que las conversaciones son datos y que nunca se repiten nombres.
- [ ] **Step 5: Probar** en local con una cuenta: cola, cuenta, revisión inválida (rechazada) y válida (visible en la pestaña). Commit `MCP: mantenimiento`.

### Task 10: Tarea en la nube y documentación

**Files:** Create `docs/mantenimiento-tarea.md`. Modify `CLAUDE.md`.

- [ ] **Step 1:** Escribir la instrucción: pedir la cola, revisar cada cuenta, guardar, seguir si una falla y terminar con un resumen de una línea por cuenta. Incluir las reglas de los párrafos de la sección 5 del diseño.
- [ ] **Step 2:** Agregar a `CLAUDE.md` la sección Mantenimiento, la ruta de cron, las tablas y lo aprendido de GHL (origen de mensajes, `app` ambiguo, `limit=500` con cursor, 401 en `/workflows/`).
- [ ] **Step 3:** `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build` → limpios. Commit.
- [ ] **Step 4: ALTO —** Isaías autoriza publicar a `main` y crear la tarea de las 6:00 am.
- [ ] **Step 5:** Al día siguiente, comprobar las tres corridas del cron, la primera revisión y cuánto usó del plan.
