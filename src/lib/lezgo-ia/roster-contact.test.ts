import { describe, expect, it } from "vitest"

import type { RosterMembership, RosterPerson } from "./roster"
import {
  contactChanges,
  duplicateOf,
  findContact,
  hasLeft,
  leaveChanges,
  rosterContact,
} from "./roster-contact"

const member = (subaccountName: string, role: RosterMembership["role"]): RosterMembership => ({
  subaccountId: subaccountName,
  subaccountName,
  role,
  roleChosen: false,
  ghlRole: "user",
  alerts: false,
  status: "unset",
})
const person = (extra: Partial<RosterPerson> = {}): RosterPerson => ({
  id: "u1",
  name: "Ana María López",
  email: "Ana@Casa.mx",
  phone: "+524421112233",
  phoneRaw: "4421112233",
  memberships: [member("Casa", "advisor")],
  issues: [],
  ...extra,
})

describe("rosterContact", () => {
  it("pone las subcuentas en Empresa y el rol en su campo", () => {
    expect(
      rosterContact(person({ memberships: [member("Casa", "advisor"), member("Loma ", "manager")] })),
    ).toEqual({
      firstName: "Ana",
      lastName: "María López",
      email: "ana@casa.mx",
      phone: "+524421112233",
      companyName: "Casa, Loma",
      role: "Gerente y asesor",
    })
  })

  it("un teléfono repetido no se pasa", () => {
    expect(rosterContact(person({ issues: ["telefono-repetido"] })).phone).toBeNull()
  })
})

describe("contactChanges", () => {
  const current = {
    id: "c1",
    firstName: "Ana",
    lastName: "María López",
    email: "ana@casa.mx",
    phone: "+524421112233",
    companyName: "Casa",
    customFields: [{ id: "rol", value: "Asesor" }],
  }

  it("al día no manda nada", () => {
    expect(contactChanges(rosterContact(person()), current, "rol")).toBeNull()
  })

  it("al cambiar el rol en el panel manda solo el rol", () => {
    const wanted = rosterContact(person({ memberships: [member("Casa", "manager")] }))
    expect(contactChanges(wanted, current, "rol")).toEqual({
      customFields: [{ id: "rol", field_value: "Gerente" }],
    })
  })

  it("no borra el teléfono del contacto si el padrón no lo tiene", () => {
    const wanted = rosterContact(person({ phone: null, issues: ["sin-telefono"] }))
    expect(contactChanges(wanted, current, "rol")).toBeNull()
  })
})

describe("contactChanges con una subcuenta sin leer", () => {
  it("no quita de Empresa la subcuenta que falló ni cambia el rol", () => {
    const current = {
      id: "c1",
      firstName: "Ana",
      lastName: "María López",
      email: "ana@casa.mx",
      phone: "+524421112233",
      companyName: "Casa, Loma",
      customFields: [{ id: "rol", value: "Gerente y asesor" }],
    }
    const wanted = rosterContact(person())
    expect(contactChanges(wanted, current, "rol", ["Loma"])).toBeNull()
    expect(contactChanges(wanted, current, "rol")).toMatchObject({ companyName: "Casa" })
  })
})

describe("findContact", () => {
  const contacts = [
    { id: "c1", email: "ana@casa.mx" },
    { id: "c2", phone: "+524421112233" },
  ]

  it("prefiere el contacto guardado y luego el correo", () => {
    const wanted = rosterContact(person())
    expect(findContact(wanted, "c2", contacts, new Set())?.id).toBe("c2")
    expect(findContact(wanted, undefined, contacts, new Set())?.id).toBe("c1")
  })

  it("no toma el contacto de otra persona", () => {
    expect(findContact(rosterContact(person()), undefined, contacts, new Set(["c1", "c2"]))).toBeNull()
  })
})

describe("bajas", () => {
  it("vacía Empresa y rol, y no toca nombre, correo ni teléfono", () => {
    expect(leaveChanges("rol")).toEqual({
      companyName: null,
      customFields: [{ id: "rol", field_value: "" }],
    })
  })

  it("quien vuelve con su correo recupera su contacto con todo de nuevo", () => {
    const old = { id: "c1", firstName: "Ana", lastName: "María López", email: "ana@casa.mx", phone: "+524421112233", companyName: "", tags: ["baja"], customFields: [] }
    const wanted = rosterContact(person({ id: "u2" }))
    expect(hasLeft(old)).toBe(true)
    expect(findContact(wanted, undefined, [old], new Set())?.id).toBe("c1")
    expect(contactChanges(wanted, old, "rol")).toEqual({
      companyName: "Casa",
      customFields: [{ id: "rol", field_value: "Asesor" }],
    })
  })

  it("un duplicado solo se toma como propio si coincide el correo", () => {
    expect(duplicateOf({ meta: { contactId: "c1", matchingField: "email" } })).toBe("c1")
    expect(duplicateOf({ meta: { contactId: "c1", matchingField: "phone" } })).toBeNull()
    expect(duplicateOf({ message: "otro error" })).toBeNull()
    expect(duplicateOf(undefined)).toBeNull()
  })
})
