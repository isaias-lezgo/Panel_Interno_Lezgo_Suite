import { createAgentUIStreamResponse } from "ai"

import { copilot } from "@/lib/ai/agent"

export const maxDuration = 60

export async function POST(request: Request) {
  const { messages } = await request.json()

  return createAgentUIStreamResponse({
    agent: copilot,
    uiMessages: messages,
    // El razonamiento no se guarda en el chat. Desde Sonnet 5.5, Anthropic
    // rechaza con 400 el de un turno anterior si cambió algo antes de él, y las
    // instrucciones llevan la fecha: un chat que cruza la medianoche, o que
    // sigue abierto tras publicar, se quedaría trabado.
    sendReasoning: false,
  })
}
