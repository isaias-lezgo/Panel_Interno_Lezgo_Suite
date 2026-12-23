/** Una conversación entregada a Claude: de quién es, sin su texto. A Claude no le llega el nombre. */
export type SampleRef = {
  conversationId: string
  contactId: string | null
  /** Para enseñarla de ejemplo; falta en las primeras revisiones. */
  name?: string | null
}

export const CONVERSATION_SIGNALS = ["X1", "X2", "X3", "X4", "X5"] as const
export type ConversationSignalId = (typeof CONVERSATION_SIGNALS)[number]

/**
 * Lo que Claude vio en la muestra. El conteo sale de los ids, no de él. `nota` es
 * lo que notó y ninguna señal cubre: no es un hallazgo ni va al cliente.
 */
export type ReviewSignal = {
  id: ConversationSignalId | "nota"
  conversationIds: string[]
  note: string
}
