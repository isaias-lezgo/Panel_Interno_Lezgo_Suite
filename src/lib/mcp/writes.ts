import "server-only"

import type { McpServer } from "@modelcontextprotocol/server"
import { z } from "zod"

import {
  addChecklistItem,
  addTextNote,
  markChecklistItems,
  STAGES,
  updateImplementation,
} from "@/lib/implementations/write"
import { answer } from "@/lib/mcp/answer"
import { BUCKET_IDS } from "@/lib/pendings/buckets"
import { PENDING_OWNERS, type PendingOwner } from "@/lib/pendings/owners"
import { PROMPT_MAX } from "@/lib/pendings/prompt"
import { createPending, PENDING_MAX, updatePending } from "@/lib/pendings/write"

/**
 * Lo que Claude puede cambiar en el panel. Solo a Neon y nada que borre: lo
 * que sale de aquí se puede deshacer desde la interfaz.
 */

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const
/** Repetir la llamada deja lo mismo. */
const SET = { ...WRITE, idempotentHint: true } as const
/** Repetirla crea otro. */
const ADD = { ...WRITE, idempotentHint: false } as const

export function registerWrites(server: McpServer) {
  server.registerTool(
    "create_pending",
    {
      title: "Crear pendiente",
      description:
        "Escribe un pendiente en el panel. No lo uses para los que ya están en el tablero \"Pendientes de Operaciones\": esos pasan con sync_board_pendings y aquí saldrían dobles.",
      inputSchema: z.object({
        text: z.string().min(1).max(PENDING_MAX).describe("Una frase que se entienda sola."),
        owner: z.enum(PENDING_OWNERS.map((o) => o.id) as [PendingOwner, ...PendingOwner[]]),
        subaccountId: z.string().optional().describe("De find_subaccounts. Sin él, queda sin subcuenta."),
        bucket: z
          .enum(BUCKET_IDS)
          .optional()
          .describe("Cuándo toca: hoy, semana (por defecto) o espera (depende del cliente)."),
        prompt: z
          .string()
          .max(PROMPT_MAX)
          .optional()
          .describe("Qué se le pediría a Claude para avanzarlo, si puede ayudar. Sale en el botón del pendiente."),
      }),
      annotations: ADD,
    },
    ({ text, owner, subaccountId, bucket, prompt }) =>
      answer(() =>
        createPending({ body: text, owner, locationId: subaccountId ?? null, bucket, prompt }),
      ),
  )

  server.registerTool(
    "update_pending",
    {
      title: "Cerrar o mover pendiente",
      description:
        "Marca un pendiente como hecho o lo reabre, cambia cuándo toca (hoy, semana o espera, que depende del cliente) y guarda su prompt para Claude. El id sale de list_pendings. Si vino del tablero de Claude, cerrarlo o reabrirlo llega allá en su siguiente sincronización; moverlo no, y su prompt lo escribe el tablero.",
      inputSchema: z.object({
        id: z.string().min(1),
        done: z.boolean().optional(),
        bucket: z.enum(BUCKET_IDS).optional(),
        prompt: z
          .string()
          .max(PROMPT_MAX)
          .optional()
          .describe("Lo que se le pediría a Claude para avanzarlo. Vacío lo quita."),
      }),
      annotations: SET,
    },
    ({ id, done, bucket, prompt }) =>
      answer(() => updatePending(id, { done, bucket, prompt })),
  )

  server.registerTool(
    "update_implementation",
    {
      title: "Mover implementación",
      description:
        "Cambia la etapa o la fecha máxima de una implementación. Etapas: scoping = Alcance, building = Construcción, review = Revisión, launch = Lanzamiento, live = En producción.",
      inputSchema: z.object({
        id: z.string().min(1),
        stage: z.enum(STAGES).optional(),
        dueAt: z.iso.date().nullable().optional().describe("YYYY-MM-DD; null la quita."),
      }),
      annotations: SET,
    },
    ({ id, stage, dueAt }) => answer(() => updateImplementation(id, { stage, dueAt })),
  )

  server.registerTool(
    "check_items",
    {
      title: "Marcar puntos del checklist",
      description:
        "Marca o desmarca puntos del checklist de una implementación; el avance se recalcula. Los ids salen de get_implementation. Marcar un punto principal no marca sus sub-puntos.",
      inputSchema: z.object({
        implementationId: z.string().min(1),
        itemIds: z.array(z.string().min(1)).min(1).max(100),
        done: z.boolean(),
      }),
      annotations: SET,
    },
    ({ implementationId, itemIds, done }) =>
      answer(() => markChecklistItems(implementationId, itemIds, done)),
  )

  server.registerTool(
    "add_checklist_item",
    {
      title: "Agregar punto al checklist",
      description: "Agrega un punto al final del checklist, o un sub-punto si va `parentId`.",
      inputSchema: z.object({
        implementationId: z.string().min(1),
        label: z.string().min(1).max(300),
        parentId: z.string().optional(),
      }),
      annotations: ADD,
    },
    ({ implementationId, label, parentId }) =>
      answer(() => addChecklistItem(implementationId, label, parentId ?? null)),
  )

  server.registerTool(
    "add_note",
    {
      title: "Agregar nota a una implementación",
      description: "Deja una nota con fecha en la ficha de la implementación. Solo texto.",
      inputSchema: z.object({
        implementationId: z.string().min(1),
        text: z.string().min(1).max(2000),
      }),
      annotations: ADD,
    },
    ({ implementationId, text }) => answer(() => addTextNote(implementationId, text)),
  )
}
