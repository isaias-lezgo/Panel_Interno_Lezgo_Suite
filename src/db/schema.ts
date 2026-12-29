import {
  type AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core"

import type { PendingBucket } from "@/lib/pendings/buckets"
import type { BoardState } from "@/lib/pendings/board"

import type { CleanupReading, Decision } from "../lib/cleanup/rules"
import type { UsageReading, UsageStatus } from "../lib/clients/usage"
import type { MaintenanceReading } from "../lib/maintenance/reading"
import type { ReviewSignal, SampleRef } from "../lib/maintenance/review-types"
import type { Finding, SignalId } from "../lib/maintenance/signals"
import type {
  ActivityFields,
  ActivityKind,
  ActivitySource,
  ActivityStatus,
} from "../lib/team/activities"
import type { TeamPerson } from "../lib/team/people"
import type { NewClientReading } from "../lib/new-clients/reading"
import type { AlertStatus, Person } from "../lib/new-clients/seller"
import type { Required, StepId } from "../lib/new-clients/steps"

/**
 * Schema mirrors the domain types in `src/lib/types.ts` one-to-one so the
 * repository can hand rows straight to the UI without a mapping layer.
 * `invoices` stores whole dollars (demo data); everything from Stripe is
 * cents and never touches these tables.
 */

export const clients = pgTable("clients", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  contactName: text("contact_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  ghlContactId: text("ghl_contact_id").notNull(),
  stage: text("stage").notNull(),
  wonAt: date("won_at", { mode: "string" }).notNull(),
  syncedAt: timestamp("synced_at", { withTimezone: true, mode: "string" }).notNull(),
  orphaned: boolean("orphaned").notNull().default(false),
  notes: text("notes"),
})

export const clientOpportunities = pgTable("client_opportunities", {
  id: text("id").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  monetaryValue: integer("monetary_value").notNull().default(0),
  stageId: text("stage_id").notNull(),
  stageName: text("stage_name").notNull(),
  wonAt: date("won_at", { mode: "string" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
})

/**
 * El enlace con Stripe: cada suscripción de la cartera tiene un solo dueño,
 * y un cliente tiene las que sean. `stripe_customer_id` es la foto del `cus_`
 * que la paga: con él se atribuyen los cobros que no traen suscripción
 * (recargas, SPEI) cuando todas las suscripciones de ese `cus_` son del mismo
 * cliente. Quitar un enlace lo archiva (`excluded`).
 */
export const clientStripeSubscriptions = pgTable("client_stripe_subscriptions", {
  stripeSubscriptionId: text("stripe_subscription_id").primaryKey(),
  stripeCustomerId: text("stripe_customer_id").notNull(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  linkedBy: text("linked_by").notNull(),
  linkedAt: timestamp("linked_at", { withTimezone: true, mode: "string" }).notNull(),
})

/**
 * Cuentas de cobro sin suscripción: un `cus_` enlazado a mano para que sus
 * recargas de wallet, SPEI y cobros sueltos sean del cliente. No representa
 * al cliente ni suma MRR; eso lo hacen sus suscripciones. La sync no la
 * llena. Quitar un enlace lo archiva (`excluded`).
 */
export const clientStripeCustomers = pgTable("client_stripe_customers", {
  stripeCustomerId: text("stripe_customer_id").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  linkedBy: text("linked_by").notNull(),
  linkedAt: timestamp("linked_at", { withTimezone: true, mode: "string" }).notNull(),
})

/**
 * Subcuentas de GHL de cada cliente: un cliente puede tener varias, una
 * subcuenta tiene un solo dueño. Quitar un enlace lo archiva (`excluded`).
 */
export const clientGhlLocations = pgTable("client_ghl_locations", {
  ghlLocationId: text("ghl_location_id").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  linkedBy: text("linked_by").notNull(),
  linkedAt: timestamp("linked_at", { withTimezone: true, mode: "string" }).notNull(),
})

/**
 * La foto diaria del uso de cada subcuenta. `reading` es la lectura cruda de
 * GHL (`UsageReading` en `src/lib/clients/usage.ts`): el estado que se muestra
 * se deduce de ella. `status` es el que tuvo ese día y solo sirve para decir
 * desde cuándo está así. `day` es el día de la lectura en GMT-6; leer dos
 * veces el mismo día reemplaza la foto.
 */
export const locationUsageSnapshots = pgTable(
  "location_usage_snapshots",
  {
    ghlLocationId: text("ghl_location_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    status: text("status").$type<UsageStatus>().notNull(),
    reading: jsonb("reading").$type<UsageReading>().notNull(),
    readAt: timestamp("read_at", { withTimezone: true, mode: "string" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.ghlLocationId, t.day] })],
)

/**
 * La foto diaria de Mantenimiento: solo números, nunca textos ni datos de los
 * leads. Los hallazgos se deducen de ella en `src/lib/maintenance/signals.ts`.
 */
export const locationMaintenanceSnapshots = pgTable(
  "location_maintenance_snapshots",
  {
    ghlLocationId: text("ghl_location_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    reading: jsonb("reading").$type<MaintenanceReading>().notNull(),
    readAt: timestamp("read_at", { withTimezone: true, mode: "string" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.ghlLocationId, t.day] })],
)

/**
 * La revisión de Claude de una subcuenta. `sample` son los ids de las
 * conversaciones que se le entregaron —el texto no se guarda— y solo se
 * aceptan señales que citen esos ids. Sin `reviewedAt`, se entregó la muestra
 * y no ha contestado.
 */
export const maintenanceReviews = pgTable(
  "maintenance_reviews",
  {
    ghlLocationId: text("ghl_location_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    sample: jsonb("sample").$type<SampleRef[]>().notNull(),
    summary: text("summary"),
    signals: jsonb("signals").$type<ReviewSignal[]>().notNull().default([]),
    /** Condición → párrafo para el cliente, con `{cifra}`. */
    paragraphs: jsonb("paragraphs").$type<Record<string, string>>().notNull().default({}),
    sampledAt: timestamp("sampled_at", { withTimezone: true, mode: "string" }).notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: "string" }),
  },
  (t) => [primaryKey({ columns: [t.ghlLocationId, t.day] })],
)

/**
 * Lo que el equipo hizo con cada hallazgo. Un mensaje enviado deja una fila
 * por punto, con el mismo `batchId` y la cifra de ese día, para comparar
 * después. Deshacer no borra: pone `undoneAt`.
 */
export const maintenanceActions = pgTable(
  "maintenance_actions",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    ghlLocationId: text("ghl_location_id").notNull(),
    signal: text("signal").$type<SignalId>().notNull(),
    condition: text("condition").notNull(),
    kind: text("kind").$type<"sent" | "dismissed">().notNull(),
    message: text("message"),
    value: real("value").notNull(),
    format: text("format").$type<Finding["format"]>().notNull(),
    better: text("better").$type<Finding["better"]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull(),
    undoneAt: timestamp("undone_at", { withTimezone: true, mode: "string" }),
  },
  (t) => [index("maintenance_actions_client_idx").on(t.clientId)],
)

/**
 * Una implementación nace de una subcuenta de GHL y de uno o más contactos
 * de Lezgo Suite. Tipo, responsable y entrega se llenan después, por eso
 * aceptan `null`. `clientId` apunta al cliente del panel cuando alguno de
 * los contactos lo es.
 */
export const implementations = pgTable("implementations", {
  id: text("id").primaryKey(),
  clientId: text("client_id").references(() => clients.id, {
    onDelete: "set null",
  }),
  ghlLocationId: text("ghl_location_id"),
  ghlLocationName: text("ghl_location_name"),
  name: text("name").notNull(),
  kind: text("kind"),
  stage: text("stage").notNull(),
  progress: integer("progress").notNull().default(0),
  owner: text("owner"),
  dueAt: date("due_at", { mode: "string" }),
  updatedAt: date("updated_at", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
    .notNull()
    .defaultNow(),
  blocked: boolean("blocked").notNull().default(false),
  blockedReason: text("blocked_reason"),
})

/**
 * Checklist propio de cada implementación. Nace de la plantilla en
 * `src/lib/implementations/checklist.ts`; un punto con `parentId` es un
 * sub-punto y se borra con su padre.
 */
export const implementationChecklistItems = pgTable(
  "implementation_checklist_items",
  {
    id: text("id").primaryKey(),
    implementationId: text("implementation_id")
      .notNull()
      .references(() => implementations.id, { onDelete: "cascade" }),
    parentId: text("parent_id").references(
      (): AnyPgColumn => implementationChecklistItems.id,
      { onDelete: "cascade" },
    ),
    label: text("label").notNull(),
    done: boolean("done").notNull().default(false),
    position: integer("position").notNull().default(0),
  },
)

/** Notas rápidas de una implementación: texto libre con fecha, sin edición. */
export const implementationNotes = pgTable("implementation_notes", {
  id: text("id").primaryKey(),
  implementationId: text("implementation_id")
    .notNull()
    .references(() => implementations.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
    .notNull()
    .defaultNow(),
})

/**
 * Imágenes de una nota rápida. El archivo vive en Vercel Blob (privado) bajo
 * `notas/<implementación>/…`; aquí solo su `pathname`. Se sirven por
 * `/api/notas/imagen/<id>`, detrás del candado del panel.
 */
export const implementationNoteImages = pgTable("implementation_note_images", {
  id: text("id").primaryKey(),
  noteId: text("note_id")
    .notNull()
    .references(() => implementationNotes.id, { onDelete: "cascade" }),
  pathname: text("pathname").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  position: integer("position").notNull(),
})

/** Contactos de la subcuenta Lezgo Suite ligados a una implementación. */
export const implementationContacts = pgTable(
  "implementation_contacts",
  {
    implementationId: text("implementation_id")
      .notNull()
      .references(() => implementations.id, { onDelete: "cascade" }),
    ghlContactId: text("ghl_contact_id").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
  },
  (t) => [primaryKey({ columns: [t.implementationId, t.ghlContactId] })],
)

/**
 * Un pendiente: una frase y, si viene al caso, la subcuenta de la que es.
 * `ghl_location_name` es la foto del nombre al escribirlo, como en
 * `implementations`, para que la lista se lea aunque GHL no conteste.
 * Marcar hecho no borra: `done_at` ordena los tachados al pie del grupo.
 * `owner` es la pestaña en la que vive (`src/lib/pendings/owners.ts`).
 * `bucket` es cuándo toca (`src/lib/pendings/buckets.ts`). Reemplazó a
 * `not_urgent`, que sigue en Neon pero ya no se lee.
 * `prompt` es lo que se le pediría a Claude (`src/lib/pendings/prompt.ts`).
 * `board` solo existe en los que vienen del tablero de Claude: lo último que
 * dijo el tablero, para saber quién cambió qué (`src/lib/pendings/board.ts`).
 */
export const pendings = pgTable("pendings", {
  id: text("id").primaryKey(),
  body: text("body").notNull(),
  owner: text("owner").notNull().default("isaias"),
  ghlLocationId: text("ghl_location_id"),
  ghlLocationName: text("ghl_location_name"),
  done: boolean("done").notNull().default(false),
  bucket: text("bucket").$type<PendingBucket>().notNull().default("semana"),
  prompt: text("prompt"),
  doneAt: timestamp("done_at", { withTimezone: true, mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
    .notNull()
    .defaultNow(),
  board: jsonb("board").$type<BoardState>(),
})

export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  number: text("number").notNull().unique(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  amount: integer("amount").notNull(),
  status: text("status").notNull(),
  issuedAt: date("issued_at", { mode: "string" }).notNull(),
  dueAt: date("due_at", { mode: "string" }).notNull(),
  paidAt: date("paid_at", { mode: "string" }),
  memo: text("memo").notNull(),
})

export const activity = pgTable("activity", {
  id: text("id").primaryKey(),
  at: timestamp("at", { withTimezone: true, mode: "string" }).notNull(),
  kind: text("kind").notNull(),
  actor: text("actor").notNull(),
  summary: text("summary").notNull(),
  clientId: text("client_id").references(() => clients.id, {
    onDelete: "set null",
  }),
})


/**
 * Tokens de la app OAuth de GHL. Una sola fila (`id = "agency"`): el token de
 * agencia y su refresh token, cifrados con AES-GCM (`src/lib/ghl/oauth.ts`).
 * Cada refresh token sirve una vez; `version` evita que dos renovaciones
 * simultáneas se pisen.
 */
export const ghlOauthTokens = pgTable("ghl_oauth_tokens", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }).notNull(),
  scope: text("scope").notNull(),
  version: integer("version").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
})

/**
 * Configuración de Lezgo IA por subcuenta. Solo guarda lo que el equipo
 * eligió; los asesores, pipelines y etapas siguen saliendo de GHL.
 * - `settings`: los del equipo, `{ [settingId]: { enabled, option? } }`.
 * - `stageRules`: `{ [pipelineId]: { [stageId]: { idle, action } } }`, por id
 *   de GHL: renombrar una etapa no pierde su regla.
 * Leer y resolver con `src/lib/lezgo-ia/config.ts`, no directo.
 */
export const lezgoIaAccounts = pgTable("lezgo_ia_accounts", {
  ghlLocationId: text("ghl_location_id").primaryKey(),
  status: text("status").notNull().default("unset"),
  settings: jsonb("settings").notNull().default({}),
  voice: jsonb("voice"),
  stageRules: jsonb("stage_rules").notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
})

/**
 * Ajustes de un asesor dentro de una subcuenta. Un mismo usuario de GHL en
 * dos subcuentas tiene dos filas. `settings` guarda solo lo que difiere del
 * equipo; lo demás se hereda.
 */
export const lezgoIaAdvisors = pgTable(
  "lezgo_ia_advisors",
  {
    ghlLocationId: text("ghl_location_id").notNull(),
    ghlUserId: text("ghl_user_id").notNull(),
    /** "manager" o "advisor"; `null` = lo decide el rol de GHL (admin → gerente). */
    role: text("role"),
    alerts: boolean("alerts").notNull().default(false),
    settings: jsonb("settings").notNull().default({}),
    awayFrom: date("away_from", { mode: "string" }),
    awayTo: date("away_to", { mode: "string" }),
    /** "manager" o el id de GHL del asesor que cubre. */
    awayCoverage: text("away_coverage"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.ghlLocationId, t.ghlUserId] })],
)

/**
 * Bitácora del motor de Lezgo IA: un renglón por aviso que salió (o que se
 * habría mandado, en modo simulado). `key` identifica el aviso entre
 * corridas —lead, etapa, fecha—: lo que ya tiene un renglón `sent` no se
 * vuelve a mandar. Varios avisos viajan en un mismo mensaje y comparten
 * `ghlMessageId` y `body`.
 * - `recipient`: id de GHL del asesor, o "manager".
 * - `status`: "sent", "failed" o "simulated".
 * - `testContactId`: en modo prueba, el contacto al que llegó de verdad.
 */
export const lezgoIaNotifications = pgTable(
  "lezgo_ia_notifications",
  {
    id: text("id").primaryKey(),
    ghlLocationId: text("ghl_location_id").notNull(),
    runId: text("run_id").notNull(),
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    recipient: text("recipient").notNull(),
    recipientName: text("recipient_name").notNull(),
    status: text("status").notNull(),
    body: text("body").notNull(),
    testContactId: text("test_contact_id"),
    ghlMessageId: text("ghl_message_id"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("lezgo_ia_notifications_key_idx").on(t.ghlLocationId, t.key)],
)

/**
 * Las líneas de WhatsApp de Lezgo IA (`src/lib/lezgo-ia/lines.ts`). `instance`
 * es el N de `{WA#N}`: el orden del número en Message Hub.
 */
export const lezgoIaLines = pgTable("lezgo_ia_lines", {
  instance: integer("instance").primaryKey(),
  phone: text("phone"),
  capacity: integer("capacity").notNull(),
  active: boolean("active").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
})

/**
 * Cada persona del padrón con su contacto en la subcuenta Lezgo IA y su línea
 * fija. `line` en `null` = nadie se la ha dado y no se le escribe.
 */
export const lezgoIaPeople = pgTable("lezgo_ia_people", {
  ghlUserId: text("ghl_user_id").primaryKey(),
  contactId: text("contact_id").notNull().unique(),
  line: integer("line").references(() => lezgoIaLines.instance),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
})

/**
 * Lo que trabajó el equipo (`src/lib/team/`). Descartar no borra: pone
 * `discarded_at` y la fila queda, para que ninguna fuente la vuelva a crear.
 * `edited` son los campos que corrigió una persona y que nada automático toca.
 */
export const teamActivities = pgTable(
  "team_activities",
  {
    id: text("id").primaryKey(),
    day: date("day", { mode: "string" }).notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "string" }),
    /** `null` = por confirmar. */
    person: text("person").$type<TeamPerson>(),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    ghlLocationId: text("ghl_location_id"),
    clientName: text("client_name"),
    internal: boolean("internal").notNull().default(false),
    body: text("body").notNull(),
    kind: text("kind").$type<ActivityKind>().notNull(),
    status: text("status").$type<ActivityStatus>().notNull(),
    topic: text("topic"),
    unverified: boolean("unverified").notNull().default(false),
    edited: jsonb("edited").$type<(keyof ActivityFields)[]>().notNull().default([]),
    discardedAt: timestamp("discarded_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("team_activities_day_idx").on(t.day)],
)

/** De dónde salió cada actividad. Que `ref` sea la llave impide que salga doble. */
export const teamActivitySources = pgTable(
  "team_activity_sources",
  {
    ref: text("ref").primaryKey(),
    activityId: text("activity_id")
      .notNull()
      .references(() => teamActivities.id, { onDelete: "cascade" }),
    source: text("source").$type<ActivitySource>().notNull(),
    url: text("url"),
    title: text("title"),
  },
  (t) => [index("team_activity_sources_activity_idx").on(t.activityId)],
)

/**
 * Cada corrección, con el antes y el después. Son los ejemplos para mejorar por
 * lote la instrucción de Claude; nada los lee para cambiar sus reglas solo.
 */
export const teamActivityChanges = pgTable("team_activity_changes", {
  id: text("id").primaryKey(),
  activityId: text("activity_id")
    .notNull()
    .references(() => teamActivities.id, { onDelete: "cascade" }),
  action: text("action").$type<"edit" | "discard" | "restore">().notNull(),
  by: text("by").$type<"panel" | "claude">().notNull(),
  before: jsonb("before").$type<Partial<ActivityFields>>().notNull(),
  after: jsonb("after").$type<Partial<ActivityFields>>().notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
    .notNull()
    .defaultNow(),
})

/**
 * Clientes nuevos: una fila por cada subcuenta que el panel ha visto en la
 * agencia, aunque no sea nueva: así se reconoce la que aparece después.
 * - `known`: ya estaba cuando empezó el seguimiento.
 * - `active`: en sus primeros días. `finished`: completó lo obligatorio.
 * - `dismissed`: no es un cliente nuevo. `gone`: salió de la agencia antes.
 * `started_at` es el día 1. `reading` es la última lectura; los pasos hechos
 * viven aparte, con su fecha.
 */
export const newClients = pgTable("new_clients", {
  ghlLocationId: text("ghl_location_id").primaryKey(),
  name: text("name").notNull(),
  status: text("status")
    .$type<"known" | "active" | "finished" | "dismissed" | "gone">()
    .notNull(),
  /** Creada con nosotros, mudada de otra agencia o agregada por el equipo. */
  origin: text("origin").$type<"created" | "moved" | "manual">(),
  startedAt: timestamp("started_at", { withTimezone: true, mode: "string" }),
  finishedAt: timestamp("finished_at", { withTimezone: true, mode: "string" }),
  /** Contactos de Lezgo Suite que el equipo agregó, además de los deducidos. */
  contacts: jsonb("contacts").$type<Person[]>().notNull().default([]),
  /** El vendedor que eligió el equipo; `null` = el dueño de la oportunidad. */
  seller: jsonb("seller").$type<Person>(),
  reading: jsonb("reading").$type<NewClientReading>(),
  readAt: timestamp("read_at", { withTimezone: true, mode: "string" }),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true, mode: "string" }).notNull(),
})

/** Los pasos hechos. Uno puede estar detectado y además marcado a mano. */
export const newClientSteps = pgTable(
  "new_client_steps",
  {
    ghlLocationId: text("ghl_location_id")
      .notNull()
      .references(() => newClients.ghlLocationId, { onDelete: "cascade" }),
    step: text("step").$type<StepId>().notNull(),
    source: text("source").$type<"detected" | "manual">().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }).notNull(),
    detail: text("detail"),
  },
  (t) => [primaryKey({ columns: [t.ghlLocationId, t.step, t.source] })],
)

/**
 * La alerta de 48 horas: la subcuenta es la llave, así que solo hay una.
 * `held` = generada sin mandar. `sending` la aparta antes de mandarla, para
 * que dos corridas a la vez no la dupliquen.
 */
export const newClientAlerts = pgTable("new_client_alerts", {
  ghlLocationId: text("ghl_location_id")
    .primaryKey()
    .references(() => newClients.ghlLocationId, { onDelete: "cascade" }),
  status: text("status").$type<AlertStatus>().notNull().default("held"),
  sellerId: text("seller_id"),
  sellerName: text("seller_name"),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true, mode: "string" }),
  ghlMessageId: text("ghl_message_id"),
  error: text("error"),
})

/** Una sola fila (`id = "default"`). `users` es la foto del equipo en GHL. */
export const newClientSettings = pgTable("new_client_settings", {
  id: text("id").primaryKey(),
  required: jsonb("required").$type<Required>().notNull().default({}),
  /** `null` = los de `DEFAULT_OPERATIONS`. */
  operations: jsonb("operations").$type<string[]>(),
  users: jsonb("users").$type<Person[]>().notNull().default([]),
  scannedAt: timestamp("scanned_at", { withTimezone: true, mode: "string" }),
})

/**
 * Limpieza de subcuentas: una fila por subcuenta de la agencia, tenga o no
 * cliente. `reading` es la última lectura de GHL; el grupo se deduce al
 * mostrar en `src/lib/cleanup/rules.ts`. `decision` y `note` son del equipo y
 * la lectura no las toca. `gone` = ya no existe en la agencia.
 */
export const locationCleanup = pgTable("location_cleanup", {
  ghlLocationId: text("ghl_location_id").primaryKey(),
  name: text("name").notNull(),
  dateAdded: timestamp("date_added", { withTimezone: true, mode: "string" }),
  gone: boolean("gone").notNull().default(false),
  reading: jsonb("reading").$type<CleanupReading>(),
  readAt: timestamp("read_at", { withTimezone: true, mode: "string" }),
  decision: text("decision").$type<Decision>(),
  note: text("note"),
  decidedAt: timestamp("decided_at", { withTimezone: true, mode: "string" }),
})
