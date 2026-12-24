import { stateLabel, isDone, type Step } from "@/lib/new-clients/steps"
import { cn } from "@/lib/utils"

/** Los pasos en una línea: lleno es hecho, hueco falta, rayado no se pudo verificar. */
export function StepTrack({ steps }: { steps: Step[] }) {
  return (
    <span
      role="img"
      aria-label={steps
        .map((s) => `${s.label}: ${stateLabel[s.state].label.toLowerCase()}${s.required ? "" : ", opcional"}`)
        .join(". ")}
      className="flex w-full max-w-40 gap-1"
    >
      {steps.map((s) => (
        <span
          key={s.id}
          title={`${s.label}: ${stateLabel[s.state].label}${s.required ? "" : " (opcional)"}`}
          className={cn(
            "h-1.5 flex-1 rounded-full",
            isDone(s)
              ? s.state === "manual" ? "bg-status-build" : "bg-status-live"
              : s.state === "unverified"
                ? "border border-dashed border-status-warn"
                : "bg-muted-foreground/25",
            !s.required && "opacity-50",
          )}
        />
      ))}
    </span>
  )
}
