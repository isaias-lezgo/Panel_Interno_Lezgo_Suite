/**
 * Suplentes: para probar Lezgo IA con los leads de un cliente sin escribirle
 * a su gente. En una subcuenta con suplente **solo** salen los avisos de una
 * persona, y le llegan a otra por su propia línea. Nadie más de esa
 * subcuenta recibe nada, diga lo que diga `LEZGO_IA_DELIVERY`.
 */
export type StandIn = {
  locationId: string
  /** Usuario de GHL a quien le tocarían los avisos. */
  personaId: string
  /** Usuario de GHL a quien le llegan de verdad. */
  receiverId: string
}

const ENTRY = /^([\w-]+):([\w-]+)>([\w-]+)$/

/**
 * Lee `LEZGO_IA_STAND_INS`: `subcuenta:persona>quien recibe`, separadas por
 * coma. Una entrada mal escrita truena en vez de ignorarse: sin su suplente,
 * la subcuenta mandaría como cualquier otra.
 */
export function parseStandIns(raw: string | undefined): StandIn[] {
  const entries = (raw ?? "").split(",").map((e) => e.trim()).filter(Boolean)
  const standIns = entries.map((entry) => {
    const match = ENTRY.exec(entry)
    if (!match) throw new Error("LEZGO_IA_STAND_INS está mal escrita.")
    return { locationId: match[1], personaId: match[2], receiverId: match[3] }
  })
  if (new Set(standIns.map((s) => s.locationId)).size !== standIns.length) {
    throw new Error("LEZGO_IA_STAND_INS repite una subcuenta.")
  }
  return standIns
}

export const standIns = () => parseStandIns(process.env.LEZGO_IA_STAND_INS)

export const standInFor = (locationId: string) =>
  standIns().find((s) => s.locationId === locationId) ?? null

/** "Yconia" y "Iconia" suenan igual y se escriben de las dos formas. */
const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/y/g, "i")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4)

/**
 * De qué subcuenta habla quien suple a alguien en varias: la que nombra, si no
 * la del aviso que citó, si no la última de la que se habló. Solo cuentan las
 * palabras que distinguen a una de otra; si nombra varias, no decide.
 */
export function pickLocation(input: {
  accounts: { locationId: string; name: string }[]
  text: string
  quoted: string
  last: string
}): string {
  const named = (text: string) => {
    const said = new Set(words(text))
    const hits = input.accounts.filter((account) => {
      const others = new Set(
        input.accounts.filter((a) => a !== account).flatMap((a) => words(a.name)),
      )
      return words(account.name).some((w) => !others.has(w) && said.has(w))
    })
    return hits.length === 1 ? hits[0].locationId : null
  }
  return named(input.text) ?? named(input.quoted) ?? input.last
}

/**
 * ¿Este aviso le tocaría a la persona suplida? Los de "manager" cuentan si es
 * gerente de la subcuenta.
 */
export function reachesPersona(standIn: StandIn, recipientId: string, managerIds: string[]) {
  return recipientId === "manager"
    ? managerIds.includes(standIn.personaId)
    : recipientId === standIn.personaId
}
