# Uso de las cuentas — diseño

Aprobado el 21 de diciembre de 2026.

## Para qué

Detectar qué cliente va a cancelar antes de que lo haga, por el uso de sus
subcuentas de GHL. No es una estadística de uso ni un reporte para el cliente.

## Lo medido (21 dic 2026, 59 subcuentas enlazadas)

- Los conteos de contactos y mensajes salen exactos de GHL (`total`).
- Una importación infla un día (1,634 contactos en Edmond Tuachi) y fabrica
  caídas falsas al mes siguiente.
- Un día suelto no dice nada: VAEO va de 23 a 81 leads diarios estando sana.
- `/conversations/messages/export` no cuenta correos ni actividades; hay
  cuentas que solo usan correo.
- GHL no dio un estado de conexión de WhatsApp: se infiere del silencio.
- 12 subcuentas no se leen: inactivas, inexistentes o sin acceso.

## Categorías, por subcuenta, en orden

1. **Sin acceso** — GHL no deja leerla.
2. **En arranque** — cliente ganado hace menos de 45 días, esté o no en implementación (el 22 de diciembre de 2026 se quitó la exención sin tope de la etapa y se bajó de 60 a 45). No se juzga.
3. **Zombi** — 30 días sin leads ni mensajes.
4. **En riesgo** — menos de 10 leads en 30 días, o 7 días o más sin mensajes si antes los había.
5. **En declive** — leads −30 % contra los 30 días previos, o −50 % en 7 días contra el promedio de las 4 semanas anteriores.
6. **Muy activa** — 15 o más leads al día y un mensaje del equipo en los últimos 2 días.
7. **Estable** — lo demás.

Decisiones de quien construye: solo días completos en GMT-6 (hoy no entra);
el declive exige base de 20 leads al mes o 10 por semana; se descarta como
importación un día de más de 50 contactos y más de 10 veces la mediana de los
otros días con leads (base mínima de 5).

## Enfoques

- **Leer al abrir la vista**: siempre al día, pero tarda cerca de un minuto. No.
- **Webhooks de GHL**: tiempo real, pero sin historial y con mucho volumen. No.
- **Foto diaria en Neon** (elegido): abre al instante y guarda historial.

Se guarda la lectura cruda y se clasifica al mostrar: cambiar una regla no pide
releer. Aparte queda el estado de ese día, solo para decir desde cuándo está así.

## Pantalla

Pestaña "Uso" en Clientes (`/clientes?tab=uso`), junto a "Cartera". Un botón
por categoría con su conteo, que filtra; MRR en riesgo; y una tabla con el
motivo de cada estado, lo más grave y de mayor MRR arriba. Botón "Actualizar uso".

"MRR en riesgo" suma una vez a cada cliente cuyas subcuentas legibles están
**todas** en zombi o en riesgo.

## Fuera de alcance

Avisos automáticos, subcuentas sin cliente y escribir en GHL.
