/**
 * Los avisos de GHL sobre usuarios (`UserCreate`, `UserUpdate`, `UserDelete`).
 * Del cuerpo solo se usan ids: los datos de la persona se leen de GHL. Un
 * usuario de subcuenta trae `locationId`; uno de agencia, `locations`.
 */
const TYPES = ["UserCreate", "UserUpdate", "UserDelete"]
const ID = /^[\w-]{1,64}$/

export type UserEvent = { userId: string; locationIds: string[] }

export function parseUserEvent(body: Record<string, unknown> | null): UserEvent | null {
  if (!body || !TYPES.includes(String(body.type))) return null
  const { id, locationId, locations } = body
  if (typeof id !== "string" || !ID.test(id)) return null
  const locationIds = [locationId, ...(Array.isArray(locations) ? locations : [])].filter(
    (l): l is string => typeof l === "string" && ID.test(l),
  )
  return { userId: id, locationIds: [...new Set(locationIds)] }
}
