/** Un contacto en la app de Lezgo Suite, con su conversación. */
export const ghlContactUrl = (locationId: string, contactId: string) =>
  `https://login.lezgosuite.com/v2/location/${locationId}/contacts/detail/${contactId}`
