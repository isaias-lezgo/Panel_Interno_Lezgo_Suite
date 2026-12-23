/** Una conversación entregada a Claude. Solo ids: el texto no se guarda. */
export type SampleRef = { conversationId: string; contactId: string | null }

export const CONVERSATION_SIGNALS = ["X1", "X2", "X3", "X4", "X5"] as const
export type ConversationSignalId = (typeof CONVERSATION_SIGNALS)[number]

/** Lo que Claude vio en la muestra. El conteo sale de los ids, no de él. */
export type ReviewSignal = {
  id: ConversationSignalId
  conversationIds: string[]
  note: string
}
