"use client"

import { useEffect, useRef, useState } from "react"
import { CheckIcon, SparklesIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { promptFor } from "@/lib/pendings/prompt"
import type { Pending } from "@/lib/types"
import { cn } from "@/lib/utils"

/**
 * Copia el prompt del pendiente para pegarlo en un chat de Claude. "Copiar" si
 * ya hay uno guardado; "Generar", con borde punteado, si se arma con los
 * datos. Si el navegador no deja copiar, abre el texto para copiarlo a mano.
 */
export function PromptButton({
  pending,
  account,
  disabled,
}: {
  pending: Pending
  account: string | null
  disabled: boolean
}) {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const saved = Boolean(pending.prompt?.trim())
  const text = promptFor(pending, account)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2500)
    } catch {
      setManual(true)
    }
  }

  return (
    <>
      <Button
        size="xs"
        variant="outline"
        className={cn("pointer-coarse:h-9", !saved && "border-dashed")}
        disabled={disabled}
        onClick={copy}
      >
        {copied ? <CheckIcon /> : <SparklesIcon />}
        <span aria-live="polite">
          {copied
            ? "Copiado: pégalo en Claude"
            : `${saved ? "Copiar" : "Generar"} prompt para Claude`}
        </span>
      </Button>
      <Dialog open={manual} onOpenChange={setManual}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Prompt para Claude</DialogTitle>
            <DialogDescription>
              El navegador no dejó copiarlo. Cópialo de aquí y pégalo en un chat
              nuevo.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            readOnly
            aria-label="Prompt para Claude"
            value={text}
            className="max-h-[50vh] min-h-56"
            onFocus={(e) => e.currentTarget.select()}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}
