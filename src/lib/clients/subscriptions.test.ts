import { describe, expect, test } from "vitest"

import {
  adoptLocations,
  attribution,
  followCustomer,
  inheritOwners,
  isLive,
  resolveReplacements,
} from "./subscriptions"

const link = (
  sub: string,
  cus: string,
  clientId: string,
  linkedBy: "auto" | "manual" | "excluded" = "manual",
) => ({ stripeSubscriptionId: sub, stripeCustomerId: cus, clientId, linkedBy })

describe("attribution", () => {
  test("la suscripción manda sobre el cus_", () => {
    const { clientFor } = attribution([
      link("sub_a", "cus_agencia", "cl_uno"),
      link("sub_b", "cus_agencia", "cl_dos"),
    ])
    expect(clientFor("sub_a", "cus_agencia")).toBe("cl_uno")
    expect(clientFor("sub_b", "cus_agencia")).toBe("cl_dos")
  })

  test("un cobro sin suscripción va al único dueño de su cus_", () => {
    const { clientFor } = attribution([
      link("sub_a", "cus_x", "cl_uno"),
      link("sub_b", "cus_x", "cl_uno"),
    ])
    expect(clientFor(null, "cus_x")).toBe("cl_uno")
  })

  test("un cus_ que paga a dos clientes no se adivina", () => {
    const { clientFor } = attribution([
      link("sub_a", "cus_agencia", "cl_uno"),
      link("sub_b", "cus_agencia", "cl_dos"),
    ])
    expect(clientFor(null, "cus_agencia")).toBeNull()
    expect(clientFor("sub_otra", "cus_agencia")).toBeNull()
  })

  test("la cuenta de cobro enlazada a mano manda sobre lo deducido", () => {
    const { clientFor } = attribution(
      [link("sub_a", "cus_agencia", "cl_uno"), link("sub_b", "cus_agencia", "cl_dos")],
      [{ stripeCustomerId: "cus_agencia", clientId: "cl_dos", linkedBy: "manual" }],
    )
    expect(clientFor(null, "cus_agencia")).toBe("cl_dos")
    // La suscripción sigue mandando sobre la cuenta de cobro.
    expect(clientFor("sub_a", "cus_agencia")).toBe("cl_uno")
  })

  test("una cuenta de cobro sin suscripciones atribuye sus recargas", () => {
    const { clientFor } = attribution(
      [],
      [
        { stripeCustomerId: "cus_wallet", clientId: "cl_uno", linkedBy: "manual" },
        { stripeCustomerId: "cus_vieja", clientId: "cl_uno", linkedBy: "excluded" },
      ],
    )
    expect(clientFor(null, "cus_wallet")).toBe("cl_uno")
    expect(clientFor(null, "cus_vieja")).toBeNull()
  })

  test("un enlace archivado no atribuye", () => {
    const { clientFor } = attribution([link("sub_a", "cus_x", "cl_uno", "excluded")])
    expect(clientFor("sub_a", "cus_x")).toBeNull()
    expect(clientFor(null, "cus_x")).toBeNull()
  })
})

describe("followCustomer", () => {
  test("una suscripción nueva sigue al dueño de su cus_", () => {
    const found = followCustomer(
      [link("sub_vieja", "cus_x", "cl_uno")],
      [
        { id: "sub_vieja", customerId: "cus_x" },
        { id: "sub_nueva", customerId: "cus_x" },
        { id: "sub_ajena", customerId: "cus_y" },
      ],
    )
    expect([...found]).toEqual([["sub_nueva", "cl_uno"]])
  })

  test("no toca lo que alguien quitó a mano", () => {
    const found = followCustomer(
      [link("sub_vieja", "cus_x", "cl_uno"), link("sub_quitada", "cus_x", "cl_uno", "excluded")],
      [{ id: "sub_quitada", customerId: "cus_x" }],
    )
    expect(found.size).toBe(0)
  })

  test("con dos dueños para el mismo cus_ no propone nada", () => {
    const found = followCustomer(
      [link("sub_a", "cus_x", "cl_uno"), link("sub_b", "cus_x", "cl_dos")],
      [{ id: "sub_c", customerId: "cus_x" }],
    )
    expect(found.size).toBe(0)
  })
})

test("isLive: las canceladas y las incompletas no son cartera", () => {
  expect(isLive("active")).toBe(true)
  expect(isLive("past_due")).toBe(true)
  expect(isLive("paused")).toBe(true)
  expect(isLive("canceled")).toBe(false)
  expect(isLive("incomplete")).toBe(false)
})

const portfolio = (
  id: string,
  o: { replaces?: string[]; locationIds?: string[]; status?: "active" | "canceled" | "paused" } = {},
) => ({
  id,
  replaces: o.replaces ?? [],
  locationIds: o.locationIds ?? [],
  status: o.status ?? ("active" as const),
})

describe("resolveReplacements", () => {
  test("completa un id recortado si solo una suscripción empieza así", () => {
    const out = resolveReplacements([
      portfolio("sub_1UfhFKLSMWyOIdkAaHVUwKE4", { replaces: ["sub_1UfCmQ", "sub_1UXNWz"] }),
      portfolio("sub_1UfCmQLSMWyOIdkAxxxxxxxx"),
      portfolio("sub_1UXNWzLSMWyOIdkAZ7x4pe8E"),
    ])
    expect(out.get("sub_1UfhFKLSMWyOIdkAaHVUwKE4")).toEqual([
      "sub_1UfCmQLSMWyOIdkAxxxxxxxx",
      "sub_1UXNWzLSMWyOIdkAZ7x4pe8E",
    ])
  })

  test("un id completo vale aunque no esté en la lista", () => {
    const out = resolveReplacements([
      portfolio("sub_nueva", { replaces: ["sub_1T0UUGLSMWyOIdkAKmqc2YFc"] }),
    ])
    expect(out.get("sub_nueva")).toEqual(["sub_1T0UUGLSMWyOIdkAKmqc2YFc"])
  })

  test("un recorte ambiguo o desconocido no se adivina", () => {
    const out = resolveReplacements([
      portfolio("sub_nueva", { replaces: ["sub_1Ab", "sub_nadie"] }),
      portfolio("sub_1AbX"),
      portfolio("sub_1AbY"),
    ])
    expect(out.has("sub_nueva")).toBe(false)
  })
})

describe("inheritOwners", () => {
  test("la que sustituye a otra hereda su dueño aunque cambie de cus_", () => {
    const out = inheritOwners(
      [link("sub_vieja", "cus_viejo", "cl_herrera", "auto")],
      [portfolio("sub_vieja", { status: "canceled" }), portfolio("sub_nueva", { replaces: ["sub_vieja"] })],
      new Map(),
    )
    expect(out.get("sub_nueva")).toBe("cl_herrera")
  })

  test("no hereda de un enlace que alguien quitó", () => {
    const out = inheritOwners(
      [link("sub_vieja", "cus_viejo", "cl_herrera", "excluded")],
      [portfolio("sub_nueva", { replaces: ["sub_vieja"] })],
      new Map(),
    )
    expect(out.size).toBe(0)
  })

  test("va con el único dueño de las subcuentas que nombra", () => {
    const owners = new Map([
      ["loc_hotel", "cl_cinthya"],
      ["loc_saki", "cl_cinthya"],
      ["loc_otra", "cl_otro"],
    ])
    const out = inheritOwners(
      [],
      [
        portfolio("sub_hotel", { locationIds: ["loc_hotel"] }),
        portfolio("sub_dos", { locationIds: ["loc_hotel", "loc_saki", "loc_sin_dueño"] }),
        portfolio("sub_empate", { locationIds: ["loc_hotel", "loc_otra"] }),
        portfolio("sub_nadie", { locationIds: ["loc_sin_dueño"] }),
      ],
      owners,
    )
    expect(Object.fromEntries(out)).toEqual({ sub_hotel: "cl_cinthya", sub_dos: "cl_cinthya" })
  })

  test("el reemplazo manda sobre la subcuenta, y una con fila no se toca", () => {
    const out = inheritOwners(
      [link("sub_vieja", "cus_x", "cl_uno"), link("sub_tomada", "cus_y", "cl_tres")],
      [
        portfolio("sub_vieja", { status: "canceled" }),
        portfolio("sub_nueva", { replaces: ["sub_vieja"], locationIds: ["loc_dos"] }),
        portfolio("sub_tomada", { locationIds: ["loc_dos"] }),
      ],
      new Map([["loc_dos", "cl_dos"]]),
    )
    expect(Object.fromEntries(out)).toEqual({ sub_nueva: "cl_uno" })
  })
})

describe("adoptLocations", () => {
  const known = new Set(["loc_a", "loc_b", "loc_c", "loc_quitada"])

  test("las subcuentas de una suscripción viva pasan a su dueño", () => {
    const out = adoptLocations(
      [link("sub_1", "cus_1", "cl_sahai")],
      [portfolio("sub_1", { locationIds: ["loc_a", "loc_b"] })],
      [],
      known,
    )
    expect(Object.fromEntries(out)).toEqual({ loc_a: "cl_sahai", loc_b: "cl_sahai" })
  })

  test("ni una con fila, ni una que GHL no conoce, ni de una cancelada", () => {
    const out = adoptLocations(
      [link("sub_1", "cus_1", "cl_uno"), link("sub_2", "cus_2", "cl_uno")],
      [
        portfolio("sub_1", { locationIds: ["loc_quitada", "loc_inventada"] }),
        portfolio("sub_2", { locationIds: ["loc_c"], status: "canceled" }),
      ],
      [{ ghlLocationId: "loc_quitada" }],
      known,
    )
    expect(out.size).toBe(0)
  })

  test("una subcuenta que dos clientes reclaman no se adivina", () => {
    const out = adoptLocations(
      [link("sub_1", "cus_1", "cl_uno"), link("sub_2", "cus_2", "cl_dos")],
      [portfolio("sub_1", { locationIds: ["loc_a"] }), portfolio("sub_2", { locationIds: ["loc_a"] })],
      [],
      known,
    )
    expect(out.size).toBe(0)
  })

  test("una en pausa sigue siendo de su cliente", () => {
    const out = adoptLocations(
      [link("sub_1", "cus_1", "cl_uno")],
      [portfolio("sub_1", { locationIds: ["loc_a"], status: "paused" })],
      [],
      known,
    )
    expect(out.get("loc_a")).toBe("cl_uno")
  })
})
