import { iaRoleOf, type AdvisorRole, type IaRole, type IaStatus, type Subaccount } from "@/data/lezgo-ia"

/**
 * El padrón de Lezgo IA: una persona por usuario de GHL, con todas las
 * subcuentas donde está y su papel en cada una. Es lo que decide a quién se
 * le escribe: una persona tiene un solo WhatsApp aunque esté en cinco
 * proyectos, así que la conversación es suya y no de la subcuenta.
 *
 * Nada de esto se guarda: sale de los usuarios de GHL y del rol elegido en
 * la configuración de cada subcuenta. El teléfono es el del usuario en GHL,
 * que se captura en el onboarding.
 */

export type RosterIssue = "sin-telefono" | "telefono-invalido" | "telefono-repetido"

export const rosterIssueLabel: Record<RosterIssue, string> = {
  "sin-telefono": "Sin teléfono",
  "telefono-invalido": "Teléfono inválido",
  "telefono-repetido": "Teléfono repetido",
}

export type RosterMembership = {
  subaccountId: string
  subaccountName: string
  role: IaRole
  /** `false` = nadie lo eligió: sale del rol de GHL. */
  roleChosen: boolean
  ghlRole: AdvisorRole
  alerts: boolean
  status: IaStatus
}

export type RosterPerson = {
  /** Id del usuario en GHL: el mismo en todas sus subcuentas. */
  id: string
  name: string
  email: string | null
  /** Con lada de país, listo para WhatsApp; `null` si no hay o no se entiende. */
  phone: string | null
  /** Como viene de GHL. */
  phoneRaw: string | null
  memberships: RosterMembership[]
  issues: RosterIssue[]
}

export type Roster = {
  people: RosterPerson[]
  totals: {
    people: number
    /** Con teléfono utilizable y sin repetir: se les puede escribir. */
    ready: number
    /** En dos subcuentas o más. */
    multi: number
    /** Gerentes en al menos una subcuenta. */
    managers: number
    issues: Record<RosterIssue, number>
  }
}

/**
 * Deja un teléfono como lo pide WhatsApp: `+` y solo dígitos, con lada de
 * país. Diez dígitos se toman como México; el `1` que antes llevaban los
 * celulares mexicanos después del 52 se quita. Lo que no se entiende es
 * `null`: mejor declarar "inválido" que escribirle a otro número.
 */
export function whatsappNumber(raw: string | null | undefined): string | null {
  if (!raw) return null
  const international = raw.trim().startsWith("+")
  const digits = raw.replace(/\D/g, "")
  if (digits.length === 10 && !international) return `+52${digits}`
  if (digits.length === 13 && digits.startsWith("521")) return `+52${digits.slice(3)}`
  if (digits.length === 12 && digits.startsWith("52")) return `+${digits}`
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`
  if (international && digits.length >= 8 && digits.length <= 15) return `+${digits}`
  return null
}

export function buildRoster(subaccounts: Subaccount[]): Roster {
  const byId = new Map<string, RosterPerson>()
  for (const subaccount of subaccounts) {
    for (const advisor of subaccount.advisors) {
      const person = byId.get(advisor.id) ?? {
        id: advisor.id,
        name: advisor.name,
        email: advisor.email ?? null,
        phone: null,
        phoneRaw: null,
        memberships: [],
        issues: [],
      }
      // El teléfono es del usuario, no de la subcuenta: vale el primero que venga.
      if (!person.phoneRaw && advisor.phone) {
        person.phoneRaw = advisor.phone
        person.phone = whatsappNumber(advisor.phone)
      }
      person.memberships.push({
        subaccountId: subaccount.id,
        subaccountName: subaccount.name,
        role: iaRoleOf(advisor),
        roleChosen: advisor.iaRole != null,
        ghlRole: advisor.role,
        alerts: advisor.alerts,
        status: subaccount.status,
      })
      byId.set(advisor.id, person)
    }
  }

  const people = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "es"))
  // Dos usuarios distintos con el mismo número serían un solo contacto de WhatsApp.
  const owners = new Map<string, number>()
  for (const p of people) if (p.phone) owners.set(p.phone, (owners.get(p.phone) ?? 0) + 1)

  const issues: Roster["totals"]["issues"] = {
    "sin-telefono": 0,
    "telefono-invalido": 0,
    "telefono-repetido": 0,
  }
  for (const p of people) {
    if (!p.phoneRaw) p.issues.push("sin-telefono")
    else if (!p.phone) p.issues.push("telefono-invalido")
    else if ((owners.get(p.phone) ?? 0) > 1) p.issues.push("telefono-repetido")
    for (const issue of p.issues) issues[issue]++
    p.memberships.sort((a, b) => a.subaccountName.localeCompare(b.subaccountName, "es"))
  }

  return {
    people,
    totals: {
      people: people.length,
      ready: people.filter((p) => p.issues.length === 0).length,
      multi: people.filter((p) => p.memberships.length > 1).length,
      managers: people.filter((p) => p.memberships.some((m) => m.role === "manager")).length,
      issues,
    },
  }
}
