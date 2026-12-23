import { Fragment } from "react"

import { shortDate } from "@/lib/format"
import { ghlContactUrl } from "@/lib/ghl/urls"
import { EXAMPLES, type Example } from "@/lib/maintenance/examples"

/** A quién le pasó, con enlace a su contacto en GHL. */
export function Examples({
  examples = [],
  locationId,
  max = EXAMPLES,
}: {
  examples?: Example[]
  locationId: string
  max?: number
}) {
  if (examples.length === 0) return null
  return (
    <p className="text-xs text-muted-foreground">
      Ejemplos:{" "}
      {examples.slice(0, max).map((e, i) => (
        <Fragment key={e.contactId ?? e.name}>
          {i > 0 && ", "}
          {e.contactId ? (
            <a
              href={ghlContactUrl(locationId, e.contactId)}
              target="_blank"
              rel="noreferrer"
              className="rounded-sm text-foreground underline decoration-muted-foreground/50 underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {e.name ?? "contacto sin nombre"}
            </a>
          ) : (
            <span className="text-foreground">{e.name}</span>
          )}
          {e.day && ` (${shortDate(e.day)})`}
        </Fragment>
      ))}
    </p>
  )
}
