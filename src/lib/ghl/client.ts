import "server-only"

/**
 * Thin, typed wrapper over the GoHighLevel API v2.
 *
 * Everything the AI copilot can do goes through this client, so rate limits,
 * auth, and error shape are handled once. Methods are grouped by the object
 * they touch; `request` stays public as an escape hatch for endpoints we
 * have not wrapped yet.
 *
 * Docs: https://highlevel.stoplight.io/docs/integrations
 */

const API_BASE = "https://services.leadconnectorhq.com"
const API_VERSION = "2021-07-28"

export class GhlError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly endpoint: string,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = "GhlError"
  }
}

/**
 * Lo que puede salir bien al reintentar: un fallo de red (no llega a ser
 * `GhlError`), un 429 o un 5xx. Un 401 o un 404 seguirán igual hasta que
 * alguien cambie algo.
 */
export function isTransientGhlError(error: unknown) {
  return !(error instanceof GhlError) || error.status === 429 || error.status >= 500
}

export type GhlContact = {
  assignedTo?: string | null
  id: string
  locationId?: string
  firstName?: string
  lastName?: string
  /** GHL lo devuelve en minúsculas; para mostrar usa `firstName`/`lastName`. */
  contactName?: string
  companyName?: string | null
  email?: string
  phone?: string
  tags?: string[]
  source?: string
  dateAdded?: string
  customFields?: { id: string; value: unknown }[]
  /** Cursor de la búsqueda: el del último contacto pide la página siguiente. */
  searchAfter?: unknown[]
  /** Solo en `POST /contacts/search`: vacío si no tiene ninguna. */
  opportunities?: { id: string }[]
  /** De dónde llegó. "CRM UI" es captura a mano. */
  attributionSource?: { sessionSource?: string | null; medium?: string | null } | null
}

/** One clause of a contact search. Fields are camelCase; snake_case is rejected. */
export type ContactFilter = {
  field: string
  operator:
    | "eq"
    | "not_eq"
    | "contains"
    | "not_contains"
    | "wildcard"
    | "not_wildcard"
    | "exists"
    | "not_exists"
    | "range"
    | "contains_set"
    | "gt"
    | "gte"
    | "lt"
    | "lte"
    | "nested"
  value?: unknown
}

export type GhlOpportunity = {
  id: string
  name: string
  pipelineId: string
  pipelineStageId: string
  status: "open" | "won" | "lost" | "abandoned"
  monetaryValue?: number | null
  contactId?: string
  assignedTo?: string
  createdAt?: string
  updatedAt?: string
  lastStatusChangeAt?: string | null
  /** Cuándo entró a su etapa actual. */
  lastStageChangeAt?: string | null
  source?: string | null
  /** Solo en las perdidas con motivo. */
  lostReasonId?: string | null
  /** Ids de los usuarios que la siguen. */
  followers?: string[]
  /** Solo lo devuelve `GET /opportunities/search`. */
  contact?: {
    id: string
    name?: string | null
    companyName?: string | null
    email?: string | null
    phone?: string | null
  } | null
}

export type GhlLocation = {
  id: string
  companyId?: string
  name: string
  address?: string
  city?: string
  country?: string
  timezone?: string
  email?: string
  phone?: string
  /** Cuándo se creó, aunque haya sido en otra agencia. */
  dateAdded?: string
  /** `saasSettings` solo viene al pedir una subcuenta, no en la búsqueda. */
  settings?: { saasSettings?: { customerId?: string } }
}

/** Usuario de GHL. `roles.type` es "account" para los de subcuenta. */
export type GhlUser = {
  id: string
  name: string
  firstName?: string
  lastName?: string
  email?: string
  phone?: string
  deleted?: boolean
  dateAdded?: string
  roles?: {
    type?: "account" | "agency"
    role?: "admin" | "user"
    locationIds?: string[]
  }
}

export type GhlPipeline = {
  id: string
  name: string
  stages: { id: string; name: string; position: number }[]
}

/** Lo que trae `GET /conversations/search`: un resumen, no los mensajes. */
export type GhlConversation = {
  id: string
  contactId: string
  /** Epoch en milisegundos. */
  lastMessageDate?: number
  lastMessageDirection?: "inbound" | "outbound"
  lastMessageType?: string
  /** Último mensaje que mandó una persona, correos incluidos. Epoch en ms. */
  lastManualMessageDate?: number
  /** Texto del último mensaje, recortado por GHL. */
  lastMessageBody?: string
}

/** Una cita de `GET /calendars/events`. Las horas traen su zona ("…-06:00"). */
export type GhlCalendarEvent = {
  id: string
  calendarId: string
  title?: string
  address?: string
  startTime: string
  endTime?: string
  contactId?: string
  assignedUserId?: string
  /** "confirmed", "new", "showed", "cancelled", "noshow" o "invalid". */
  appointmentStatus?: string
  /** Cuándo se agendó. */
  dateAdded?: string
  deleted?: boolean
}

export type GhlMessage = {
  id: string
  direction: "inbound" | "outbound"
  messageType?: string
  /** Texto del mensaje. Lo que salió por GoGHL conserva su `{WA#N}` inicial. */
  body?: string
  dateAdded: string
  /** "workflow", "ai", "api", "app" o "mobile". */
  source?: string
  /** También lo traen los automáticos: no basta para saber que fue una persona. */
  userId?: string
  conversationId?: string
  contactId?: string
  /** "delivered", "read", "sent", "failed"… */
  status?: string
  /** Por qué falló; solo con `status: "failed"`. */
  error?: unknown
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE"
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
  /** Overrides the agency token — use when acting inside a sub-account. */
  token?: string
}

export class GhlClient {
  constructor(
    private readonly token = process.env.GHL_API_KEY,
    private readonly defaultLocationId = process.env.GHL_LOCATION_ID,
  ) {}

  get isConfigured() {
    return Boolean(this.token)
  }

  private locationOrThrow(locationId?: string) {
    const id = locationId ?? this.defaultLocationId
    if (!id) {
      throw new GhlError(
        "No locationId given and GHL_LOCATION_ID is not set.",
        400,
        "(client)",
      )
    }
    return id
  }

  async request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    const token = options.token ?? this.token
    if (!token) {
      throw new GhlError(
        "GHL_API_KEY is not set. Add it to .env.local to enable live calls.",
        401,
        endpoint,
      )
    }

    const url = new URL(endpoint, API_BASE)
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }

    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Version: API_VERSION,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
    })

    const text = await response.text()
    const payload = text ? safeJson(text) : undefined

    if (!response.ok) {
      throw new GhlError(
        readMessage(payload) ?? `${response.status} ${response.statusText}`,
        response.status,
        endpoint,
        payload,
      )
    }

    return payload as T
  }

  /* ---------------------------------------------------------------- contacts */

  /**
   * Contact search is a POST with a filter body — the old `GET /contacts/`
   * list endpoint is gone. Note it takes `pageLimit`, not `limit`, and field
   * names must be camelCase.
   */
  searchContacts(params: {
    locationId?: string
    pageLimit?: number
    /** Texto libre: nombre, correo, teléfono o empresa. */
    query?: string
    filters?: ContactFilter[]
    sort?: { field: string; direction: "asc" | "desc" }[]
    searchAfter?: unknown[]
  }) {
    return this.request<{
      contacts: GhlContact[]
      total?: number
      searchAfter?: unknown[]
    }>("/contacts/search", {
      method: "POST",
      body: {
        locationId: this.locationOrThrow(params.locationId),
        pageLimit: params.pageLimit ?? 20,
        query: params.query,
        filters: params.filters,
        sort: params.sort ?? [{ field: "dateAdded", direction: "desc" }],
        searchAfter: params.searchAfter,
      },
    })
  }

  getContact(contactId: string) {
    return this.request<{ contact: GhlContact }>(`/contacts/${contactId}`)
  }

  createContact(input: Partial<GhlContact> & { locationId?: string }) {
    return this.request<{ contact: GhlContact }>("/contacts/", {
      method: "POST",
      body: { ...input, locationId: this.locationOrThrow(input.locationId) },
    })
  }

  updateContact(contactId: string, input: Partial<GhlContact>) {
    return this.request<{ contact: GhlContact }>(`/contacts/${contactId}`, {
      method: "PUT",
      body: input,
    })
  }

  deleteContact(contactId: string) {
    return this.request<{ succeded: boolean }>(`/contacts/${contactId}`, {
      method: "DELETE",
    })
  }

  addContactTags(contactId: string, tags: string[]) {
    return this.request<{ tags: string[] }>(`/contacts/${contactId}/tags`, {
      method: "POST",
      body: { tags },
    })
  }

  removeContactTags(contactId: string, tags: string[]) {
    return this.request<{ tags: string[] }>(`/contacts/${contactId}/tags`, {
      method: "DELETE",
      body: { tags },
    })
  }

  /* ----------------------------------------------------------- opportunities */

  /**
   * `pipeline_id` va en snake_case aquí (verificado contra la API); el resto
   * de campos de búsqueda no. La paginación es por cursor: `meta.startAfter`
   * y `meta.startAfterId` de la respuesta anterior. Sin `order` llegan de
   * la más nueva a la más vieja (igual que `added_desc`). `date` deja solo
   * las creadas desde ese día, en formato MM-DD-YYYY.
   */
  searchOpportunities(params: {
    locationId?: string
    pipelineId?: string
    status?: GhlOpportunity["status"]
    /** Id del usuario de GHL que la tiene asignada. */
    assignedTo?: string
    contactId?: string
    /** Texto libre: nombre de la oportunidad o del contacto. */
    query?: string
    order?: "added_asc" | "added_desc"
    /** Creadas desde este día, MM-DD-YYYY. */
    date?: string
    limit?: number
    startAfter?: number
    startAfterId?: string
    token?: string
  }) {
    return this.request<{
      opportunities: GhlOpportunity[]
      meta: {
        total: number
        startAfter?: number
        startAfterId?: string
        nextPageUrl?: string
      }
    }>("/opportunities/search", {
      token: params.token,
      query: {
        location_id: this.locationOrThrow(params.locationId),
        pipeline_id: params.pipelineId,
        status: params.status,
        assigned_to: params.assignedTo,
        contact_id: params.contactId,
        q: params.query,
        order: params.order,
        date: params.date,
        limit: params.limit ?? 25,
        startAfter: params.startAfter,
        startAfterId: params.startAfterId,
      },
    })
  }

  getOpportunity(opportunityId: string) {
    return this.request<{ opportunity: GhlOpportunity & { locationId?: string } }>(
      `/opportunities/${opportunityId}`,
    )
  }

  /**
   * Cambia solo el estado: abierta, ganada, perdida o abandonada. Verificado
   * contra la API el 16 nov 2026: responde `{ success: true }` (aquí sin la
   * errata de los borrados).
   */
  setOpportunityStatus(opportunityId: string, status: GhlOpportunity["status"]) {
    return this.request<{ success?: boolean }>(`/opportunities/${opportunityId}/status`, {
      method: "PUT",
      body: { status },
    })
  }

  /**
   * Tarea en un contacto. `dueDate` es un instante ISO. Verificado contra la
   * API el 16 nov 2026, con y sin `assignedTo` (id de usuario de GHL).
   */
  createTask(
    contactId: string,
    input: { title: string; body?: string; dueDate: string; assignedTo?: string },
  ) {
    return this.request<{ task: { id: string } }>(`/contacts/${contactId}/tasks`, {
      method: "POST",
      body: { ...input, completed: false },
    })
  }

  createOpportunity(input: {
    locationId?: string
    pipelineId: string
    pipelineStageId: string
    name: string
    status?: GhlOpportunity["status"]
    monetaryValue?: number
    contactId?: string
  }) {
    return this.request<{ opportunity: GhlOpportunity }>("/opportunities/", {
      method: "POST",
      body: {
        ...input,
        status: input.status ?? "open",
        locationId: this.locationOrThrow(input.locationId),
      },
    })
  }

  updateOpportunity(
    opportunityId: string,
    input: Partial<Omit<GhlOpportunity, "id">>,
  ) {
    return this.request<{ opportunity: GhlOpportunity }>(
      `/opportunities/${opportunityId}`,
      { method: "PUT", body: input },
    )
  }

  deleteOpportunity(opportunityId: string) {
    return this.request<{ succeded: boolean }>(
      `/opportunities/${opportunityId}`,
      { method: "DELETE" },
    )
  }

  listPipelines(locationId?: string, token?: string) {
    return this.request<{ pipelines: GhlPipeline[] }>(
      "/opportunities/pipelines",
      { token, query: { locationId: this.locationOrThrow(locationId) } },
    )
  }

  /* --------------------------------------------------------------- locations */

  /** Sub-accounts. One per client in our book of business. */
  searchLocations(params: { limit?: number; skip?: number } = {}) {
    return this.request<{ locations: GhlLocation[] }>("/locations/search", {
      query: { limit: params.limit ?? 50, skip: params.skip ?? 0 },
    })
  }

  /** Todas las subcuentas de la agencia. Pagina de 100 en 100 con `skip`. */
  async listAllLocations() {
    const all: GhlLocation[] = []
    for (let skip = 0; ; skip += 100) {
      const { locations } = await this.searchLocations({ limit: 100, skip })
      all.push(...locations)
      if (locations.length < 100) return all
    }
  }

  getLocation(locationId?: string) {
    return this.request<{ location: GhlLocation }>(
      `/locations/${this.locationOrThrow(locationId)}`,
    )
  }

  listCustomFields(locationId?: string) {
    return this.request<{ customFields: { id: string; name: string }[] }>(
      `/locations/${this.locationOrThrow(locationId)}/customFields`,
    )
  }

  /* ------------------------------------------------------------------- users */

  /** Un usuario por su id. 404 = ya no existe en ninguna subcuenta. */
  getUser(userId: string) {
    return this.request<GhlUser>(`/users/${userId}`)
  }

  /**
   * Usuarios de una subcuenta. Con token de agencia `GET /users/?locationId=`
   * responde "Token's user type mismatch!"; hay que usar `/users/search` con
   * `companyId`. Trae también a los de agencia que tienen acceso a la
   * subcuenta, con `roles.type` = "account" igual que los del cliente.
   */
  searchUsers(params: { companyId: string; locationId: string; limit?: number }) {
    return this.request<{ users: GhlUser[]; count: number }>("/users/search", {
      query: {
        companyId: params.companyId,
        locationId: params.locationId,
        limit: params.limit ?? 100,
      },
    })
  }

  /* ----------------------------------------------------- conversations & ops */

  /**
   * Con `conversationProviderId` sale por un proveedor propio (p. ej. el
   * WhatsApp de GoGHL) aunque el `type` diga "SMS".
   */
  sendMessage(input: {
    contactId: string
    type: "SMS" | "Email"
    conversationProviderId?: string
    message?: string
    subject?: string
    html?: string
  }) {
    return this.request<{ conversationId: string; messageId: string }>(
      "/conversations/messages",
      { method: "POST", body: input },
    )
  }

  searchConversations(params: {
    locationId?: string
    contactId?: string
    limit?: number
    sortBy?: "last_message_date" | "last_manual_message_date"
  }) {
    return this.request<{ conversations: GhlConversation[]; total: number }>(
      "/conversations/search",
      {
        query: {
          locationId: this.locationOrThrow(params.locationId),
          contactId: params.contactId,
          limit: params.limit ?? 20,
          sortBy: params.sortBy,
          sort: params.sortBy ? "desc" : undefined,
        },
      },
    )
  }

  /**
   * Los mensajes de toda la subcuenta entre dos instantes ISO, del más nuevo
   * al más viejo, con su `total`. No trae correos ni actividades.
   */
  exportMessages(params: {
    locationId?: string
    startDate: string
    endDate?: string
    /** Hasta 500. */
    limit?: number
    /** El `nextCursor` de la página anterior. */
    cursor?: string
    /** `asc` = del más viejo al más nuevo. */
    sortOrder?: "asc" | "desc"
  }) {
    return this.request<{ messages: GhlMessage[]; total: number; nextCursor?: string }>(
      "/conversations/messages/export",
      {
        query: {
          locationId: this.locationOrThrow(params.locationId),
          startDate: params.startDate,
          endDate: params.endDate,
          limit: params.limit ?? 10,
          cursor: params.cursor,
          sortBy: "createdAt",
          sortOrder: params.sortOrder ?? "desc",
        },
      },
    )
  }

  /** Los más recientes primero. */
  listMessages(conversationId: string, limit = 20) {
    return this.request<{ messages: { messages: GhlMessage[]; nextPage?: boolean } }>(
      `/conversations/${conversationId}/messages`,
      { query: { limit } },
    )
  }

  listWorkflows(locationId?: string) {
    return this.request<{ workflows: { id: string; name: string; status: string }[] }>(
      "/workflows/",
      { query: { locationId: this.locationOrThrow(locationId) } },
    )
  }

  listCalendars(locationId?: string) {
    return this.request<{ calendars: { id: string; name: string; isActive?: boolean }[] }>(
      "/calendars/",
      { query: { locationId: this.locationOrThrow(locationId) } },
    )
  }

  /**
   * Todas las citas de un contacto, pasadas y por venir. Aquí las horas vienen
   * en la zona de la subcuenta y **sin decirla** ("2026-12-17 15:30:00"), a
   * diferencia de `/calendars/events`.
   */
  listContactAppointments(contactId: string) {
    return this.request<{ events: GhlCalendarEvent[] }>(`/contacts/${contactId}/appointments`)
  }

  /**
   * Citas de un calendario entre dos instantes (epoch en milisegundos). GHL
   * exige `calendarId`, `userId` o `groupId`: no hay "todas las de la
   * subcuenta" en una sola llamada.
   */
  listCalendarEvents(params: {
    locationId?: string
    calendarId: string
    startTime: number
    endTime: number
  }) {
    return this.request<{ events: GhlCalendarEvent[] }>("/calendars/events", {
      query: {
        locationId: this.locationOrThrow(params.locationId),
        calendarId: params.calendarId,
        startTime: params.startTime,
        endTime: params.endTime,
      },
    })
  }
}

function safeJson(text: string) {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function readMessage(payload: unknown): string | undefined {
  if (typeof payload === "string") return payload
  if (payload && typeof payload === "object" && "message" in payload) {
    const message = (payload as { message: unknown }).message
    return Array.isArray(message) ? message.join(", ") : String(message)
  }
  return undefined
}

export const ghl = new GhlClient()
