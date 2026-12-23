"use client"

import { useId, useRef, useState, useTransition } from "react"
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react"
import { toast } from "sonner"

import { markSent } from "@/app/(panel)/clientes/actions"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { shortDate } from "@/lib/format"
import { MESSAGE_MAX } from "@/lib/maintenance/actions"
import { buildMessage, findingKey, type LocatedFinding } from "@/lib/maintenance/batch"
import type { MaintenanceRow } from "@/lib/maintenance/board"

import { attempt, Severity } from "./maintenance-client"
import { Examples } from "./maintenance-examples"

/**
 * La tanda y su mensaje. El texto se rearma al marcar o desmarcar puntos hasta
 * que alguien lo edita: desde ahí manda lo escrito.
 */
export function MaintenanceMessage({
  row,
  many,
  onDismiss,
}: {
  row: MaintenanceRow
  many: boolean
  onDismiss: (f: LocatedFinding) => void
}) {
  const [off, setOff] = useState<string[]>([])
  const [edited, setEdited] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [saving, start] = useTransition()
  const field = useRef<HTMLTextAreaElement>(null)
  // El mismo id si se aprieta dos veces; otro después de guardar, por si se deshace.
  const batchId = useRef<string | null>(null)
  const id = useId()

  const picked = row.batch.filter((f) => !off.includes(findingKey(f)))
  const again = row.followUps.some((f) => f.action.kind === "sent")
  const built = buildMessage(picked, row.paragraphs, many, again)
  const text = edited ?? built
  const byClaude = picked.filter((f) => row.paragraphs[findingKey(f)]).length
  const reviewed = row.locations.map((l) => l.reviewedDay).filter((d) => d !== null).sort().at(-1)
  const source =
    edited !== null
      ? "editado por ti"
      : byClaude === 0
        ? "texto base"
        : `${byClaude === picked.length ? "redactado" : "redactado en parte"} por Claude${reviewed ? `, ${shortDate(reviewed)}` : ""}`

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      field.current?.select()
      toast.error("El navegador no dejó copiarlo. Ya quedó seleccionado: cópialo tú.")
    }
  }

  const send = () =>
    start(async () => {
      batchId.current ??= crypto.randomUUID()
      const ok = await attempt(
        () =>
          markSent(
            row.clientId,
            batchId.current!,
            picked.map(({ locationId, condition }) => ({ locationId, condition })),
            text,
          ),
        "Anotado. El resultado sale en 28 días o antes.",
      )
      if (ok) batchId.current = null
    })

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ul className="divide-y divide-border">
        {row.batch.map((f) => {
          const key = findingKey(f)
          return (
            <li key={key} className="space-y-1.5 py-3 text-sm first:pt-0 last:pb-0">
              <label className="flex cursor-pointer items-start gap-3">
                <Checkbox
                  className="mt-0.5"
                  checked={!off.includes(key)}
                  onCheckedChange={(on) =>
                    setOff((prev) => (on ? prev.filter((k) => k !== key) : [...prev, key]))
                  }
                />
                <span className="min-w-0 space-y-1">
                  <Severity finding={f} />
                  <span className="block">
                    {many && <span className="text-muted-foreground">{f.locationName}: </span>}
                    {f.text}
                  </span>
                </span>
              </label>
              <div className="space-y-1.5 pl-7">
                <Examples examples={f.examples} locationId={f.locationId} />
                <Button
                  size="xs"
                  variant="ghost"
                  className="-ml-2 text-muted-foreground"
                  onClick={() => onDismiss(f)}
                >
                  Descartar
                </Button>
              </div>
            </li>
          )
        })}
      </ul>

      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <label htmlFor={id} className="eyebrow">
            Mensaje <span className="text-muted-foreground">· {source}</span>
          </label>
          {edited !== null && (
            <Button size="xs" variant="ghost" onClick={() => setEdited(null)}>
              Volver a armarlo
            </Button>
          )}
        </div>
        <Textarea
          id={id}
          ref={field}
          value={text}
          maxLength={MESSAGE_MAX}
          placeholder="Marca al menos un punto."
          onChange={(e) => setEdited(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={copy} disabled={!text.trim()}>
            {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            <span aria-live="polite">{copied ? "Copiado" : "Copiar mensaje"}</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<a href={row.chatUrl} target="_blank" rel="noreferrer" />}
          >
            Abrir su chat
            <ExternalLinkIcon aria-hidden />
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={send}
            disabled={saving || picked.length === 0 || !text.trim()}
          >
            {saving ? "Anotando…" : "Ya lo mandé"}
          </Button>
        </div>
      </div>
    </div>
  )
}
