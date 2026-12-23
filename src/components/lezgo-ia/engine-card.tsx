"use client"

import { useState, useTransition } from "react"
import { EyeIcon, PlayIcon } from "lucide-react"
import { toast } from "sonner"

import { rehearseLezgoIa, runLezgoIaNow } from "@/app/(panel)/lezgo-ia/actions"
import { Instrument } from "@/components/panel/page-header"
import { WhatsAppText } from "@/components/lezgo-ia/whatsapp-text"
import { StatusChip } from "@/components/signal/status-chip"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import type { RunSummary } from "@/lib/lezgo-ia/run"

const skipLabel: Record<string, string> = {
  "ia-inactiva": "IA inactiva",
  "avisos-apagados": "asesor con avisos apagados",
  "ajuste-apagado": "ajuste apagado",
  "dia-no-laborable": "día no laborable",
  "horario-de-silencio": "horario de silencio",
  "sin-gerente": "sin admin que haga de gerente",
}

/**
 * Prueba el motor sobre la subcuenta abierta, con la configuración guardada.
 * "Ensayar" enseña los mensajes sin mandar ni anotar nada, aunque la IA esté
 * apagada; "Correr ahora" es la corrida de verdad, y dice a quién le llega.
 */
export function EngineCard({
  locationId,
  demo,
  dirty,
}: {
  locationId: string
  demo: boolean
  dirty: boolean
}) {
  const [running, startRunning] = useTransition()
  const [repeat, setRepeat] = useState(false)
  const [everyone, setEveryone] = useState(true)
  const [result, setResult] = useState<RunSummary | null>(null)

  const run = () =>
    startRunning(async () => {
      const r = await runLezgoIaNow(locationId, { repeat })
      if (!r.ok) {
        toast.error("El motor no corrió", { description: r.error })
        return
      }
      setResult(r)
      const sent = r.messages.filter((m) => m.status === "sent").length
      toast.success(
        r.inactive
          ? "La IA de esta subcuenta no está activa"
          : r.mode === "real"
            ? `${sent} ${sent === 1 ? "mensaje mandado" : "mensajes mandados"} por línea`
            : r.mode === "prueba"
            ? `${sent} ${sent === 1 ? "mensaje mandado" : "mensajes mandados"} al contacto de pruebas`
            : "Corrida simulada: no se mandó nada",
      )
    })

  const rehearse = () =>
    startRunning(async () => {
      const r = await rehearseLezgoIa(locationId, { everyone })
      if (!r.ok) {
        toast.error("No se pudo ensayar", { description: r.error })
        return
      }
      setResult(r)
    })

  const disabledReason = demo
    ? "Datos de ejemplo: el motor necesita GHL y Neon."
    : dirty
      ? "Guarda los cambios: el motor usa la configuración guardada."
      : null

  return (
    <Instrument
      label="Probar el motor"
      hint="Revisa el pipeline con la configuración guardada"
    >
      <div className="space-y-3 px-4 py-3 text-sm">
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          <div className="space-y-2">
            <Button size="sm" onClick={rehearse} disabled={running || disabledReason !== null}>
              <EyeIcon aria-hidden /> {running ? "Revisando…" : "Ensayar sin mandar"}
            </Button>
            <p className="text-xs text-muted-foreground">
              Enseña qué diría y a quién con los leads de hoy, sin contar el horario ni lo que ya se mandó. Puede tardar un minuto.
            </p>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={everyone}
                onCheckedChange={setEveryone}
                aria-label="Como si todos los asesores tuvieran los avisos prendidos"
              />
              Como si todos tuvieran los avisos prendidos
            </label>
          </div>
          <div className="space-y-2">
            <Button
              size="sm"
              variant="outline"
              onClick={run}
              disabled={running || disabledReason !== null}
            >
              <PlayIcon aria-hidden /> {running ? "Revisando…" : "Correr y mandar ahora"}
            </Button>
            <p className="text-xs text-muted-foreground">
              Manda los avisos de verdad, igual que la corrida automática.
            </p>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={repeat}
                onCheckedChange={setRepeat}
                aria-label="Repetir avisos ya enviados"
              />
              Repetir avisos ya enviados
            </label>
          </div>
        </div>
        {disabledReason && <p className="text-xs text-muted-foreground">{disabledReason}</p>}
        {result && <RunResultView result={result} />}
      </div>
    </Instrument>
  )
}

function RunResultView({ result }: { result: RunSummary }) {
  if (result.inactive) {
    return (
      <p className="text-muted-foreground">
        La IA de {result.location} está pausada o sin configurar: el motor no revisó nada.
        Actívala y guarda para que corra.
      </p>
    )
  }

  const skipped = Object.entries(result.skipped)
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip tone={result.mode === "real" ? "live" : result.mode === "prueba" ? "build" : "idle"}>
          {result.mode === "real" ? "Envío real" : result.mode === "prueba" ? "Modo prueba" : result.mode === "ensayo" ? "Ensayo: no se mandó nada" : "Simulado"}
        </StatusChip>
        <span className="num text-xs text-muted-foreground">
          {result.opportunities} oportunidades abiertas
          {result.watchDays !== null &&
            ` de ${result.watchDays === 1 ? "el último día" : `los últimos ${result.watchDays} días`}`}
          {result.truncated && " (se leyeron las más recientes)"}
          {result.totalOpen > result.opportunities && ` de ${result.totalOpen} en total`}
          {result.visits !== null &&
            ` · ${result.visits} ${result.visits === 1 ? "cita" : "citas"} en 25 h`}
          {" · "}
          {result.alerts} avisos detectados
        </span>
      </div>

      {result.unrouted.length > 0 && (
        <p className="text-xs text-status-warn">
          No se les escribió:{" "}
          {result.unrouted.map((u) => `${u.recipient} (${u.reason})`).join(", ")}.
        </p>
      )}

      {result.messages.length > 0 ? (
        <ul className="space-y-3">
          {result.messages.map((m, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <StatusChip
                tone={m.status === "sent" ? "live" : m.status === "failed" ? "risk" : "idle"}
              >
                {m.status === "sent"
                  ? "Mandado"
                  : m.status === "failed"
                    ? "Falló"
                    : m.status === "logged"
                      ? "Solo bitácora"
                      : result.mode === "ensayo"
                        ? "Saldría"
                        : "Simulado"}
              </StatusChip>
              <span className="font-medium">{m.recipient}</span>
              {m.channel === "email" && (
                <span className="text-xs text-muted-foreground">por correo</span>
              )}
              <span className="num text-xs text-muted-foreground">
                {m.alerts} {m.alerts === 1 ? "aviso" : "avisos"}
              </span>
              {m.error && <span className="text-xs text-destructive">{m.error}</span>}
              {m.body && (
                <p className="basis-full rounded-lg sm:mr-[30%] border border-primary/25 bg-primary/10 px-3.5 py-2.5 leading-relaxed break-words whitespace-pre-wrap">
                  <WhatsAppText text={m.body} />
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">Nada que mandar en esta corrida.</p>
      )}

      <ul className="num space-y-0.5 text-xs text-muted-foreground">
        {result.deferred > 0 && (
          <li>{result.deferred} en espera por horario: salen en la siguiente corrida que caiga en horario.</li>
        )}
        {result.held > 0 && (
          <li>
            {result.held} oportunidades más necesitan atención: salen en la siguiente corrida (tope
            de 50 por corrida).
          </li>
        )}
        {result.alreadySent > 0 && <li>{result.alreadySent} ya se habían mandado antes.</li>}
        {result.postponed > 0 && (
          <li>{result.postponed} destinatarios quedan para la siguiente corrida (tope de mensajes).</li>
        )}
        {skipped.map(([reason, n]) => (
          <li key={reason}>
            {n} descartados: {skipLabel[reason] ?? reason}.
          </li>
        ))}
        {result.mode === "simulado" && (
          <li>Sin LEZGO_IA_TEST_CONTACT_ID: se anotó en la bitácora pero no salió ningún mensaje.</li>
        )}
      </ul>
    </div>
  )
}
