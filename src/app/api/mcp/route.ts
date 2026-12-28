import { createMcpHandler, McpServer } from "@modelcontextprotocol/server"

import { denyMcp } from "@/lib/mcp/auth"
import { MCP_INSTRUCTIONS, registerPanelTools } from "@/lib/mcp/tools"

/**
 * El MCP del panel: Claude (claude.ai, Cowork, Claude Code) lee la
 * cartera, la cobranza y las implementaciones, y lleva los pendientes. Fuera del candado del panel;
 * lo cierra `PANEL_MCP_TOKEN`.
 */
/** Leer un día de conversaciones o una cuenta de GHL puede pasar del minuto. */
export const maxDuration = 120

const handler = createMcpHandler(
  () => {
    const server = new McpServer(
      { name: "panel-lezgo-suite", version: "1.1.0" },
      { instructions: MCP_INSTRUCTIONS },
    )
    registerPanelTools(server)
    return server
  },
  { legacy: "stateless", onerror: (e) => console.error("MCP", e) },
)

async function route(request: Request) {
  return denyMcp(request) ?? handler.fetch(request)
}

export { route as GET, route as POST, route as DELETE }
