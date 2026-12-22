# Uso de las cuentas — plan

**Goal:** pestaña "Uso" en Clientes que clasifica cada subcuenta por riesgo de cancelar.

**Architecture:** una lectura diaria de GHL guarda la foto cruda en Neon; una función pura clasifica al mostrar.

**Tech Stack:** Next.js 16, Drizzle/Neon, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-uso-de-cuentas-design.md`

## Global Constraints

- Texto visible en español; días en GMT-6 (`src/lib/time.ts`).
- Solo lectura en GHL; toda llamada por `src/lib/ghl/client.ts`, con ritmo.
- La base se lee por `src/lib/repository.ts`.

## Review Focus

- La tabla aún no existe en Neon: la vista explica qué correr, no se cae.
- Un fallo pasajero de GHL conserva la foto anterior y se cuenta.
- Una importación no fabrica una caída.
- Una cuenta que solo usa correo no es zombi.
- Una subcuenta sin lectura no se clasifica.

## Tareas

- [x] **1. Reglas** — `src/lib/clients/usage.ts` + prueba. `classifyUsage(reading, ctx): { status, reasons, leads30, leadsPrev30, … }`, `withoutImports(leads)`, `statusSince(history)`, `mrrAtRisk(rows)`.
- [x] **2. Lectura** — tabla `location_usage_snapshots` (subcuenta + día); `src/lib/clients/usage-sync.ts` con `syncUsage()`; `exportMessages` en el cliente de GHL; cron `/api/clientes/uso/cron` con `src/lib/cron-auth.ts`, en `proxy.ts` y `vercel.json`.
- [x] **3. Pantalla** — `getUsageBoard(rows)` en el repositorio; `src/components/clients/usage-table.tsx`; pestañas en la página; acción `refreshUsage`; ejemplo para el modo demo.
- [x] **4. Verificar** — pruebas, tipos, lint, build, lectura real contra GHL y la vista en el navegador. Actualizar `CLAUDE.md`.
