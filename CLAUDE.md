@AGENTS.md

# Lezgo Suite — Panel interno

## Qué es esto

Panel de operaciones de **Lezgo Suite**, una agencia que **revende GoHighLevel
en marca blanca**: CRM y automatización bajo nuestra propia marca. Este panel es
la herramienta interna del equipo, no un producto para el cliente final.

Resuelve cinco cosas:

1. **Clientes** — quién nos paga, en qué plan, con qué salud de cuenta y a qué
   subcuentas de GoHighLevel corresponde.
2. **Implementaciones** — cada snapshot, automatización, integración, migración
   y capacitación que estamos construyendo, con su etapa y sus bloqueos.
3. **Pendientes** — lo que falta por hacer y para cuándo, en una frase.
4. **Facturación** — lo cobrado, lo pendiente y lo vencido. La moneda base
   sigue a la fuente: con Stripe suma en MXN; sin él, en USD.
5. **Copiloto de IA** — un agente que consulta la cartera y **crea, lee,
   actualiza y elimina** registros en GoHighLevel a través de su API.

Hay además tres vistas: **Clientes nuevos**, que sigue los primeros 7 días de cada
subcuenta; **Equipo**, lo que trabajó cada quien por día y por cliente;
**Limpieza**, las subcuentas que ya nadie paga ni usa; y
**Lezgo IA**, el asistente que cuida los
leads de los equipos de nuestros clientes. Está en pruebas.

Un cliente tiene una o más **subcuentas (locations)** de GoHighLevel; cada
subcuenta tiene un solo dueño. Ese es el eje del modelo de datos: la tabla
`client_ghl_locations` es la llave hacia el mundo de GHL.

## Idioma

**Todo el texto visible va en español.** Títulos, etiquetas, mensajes de error,
estados vacíos, respuestas del copiloto. Los identificadores del código
(variables, tipos, rutas de archivo, nombres de herramientas del agente) siguen
en inglés; las rutas de la app sí están en español (`/clientes`, `/clientes-nuevos`,
`/implementaciones`, `/pendientes`, `/equipo`, `/limpieza`, `/facturacion`, `/copiloto`, `/lezgo-ia`,
`/ajustes`).

Registro: directo, sin relleno, en el mismo tono que usaría un colega del
equipo. Verbos activos. Un control dice exactamente qué pasa al usarlo.

## Stack

| Pieza | Elección |
|---|---|
| Framework | Next.js 16, App Router, React 19, Turbopack |
| Estilos | Tailwind v4 con tokens en `src/app/globals.css` |
| Componentes | shadcn/ui sobre Base UI (`@base-ui/react`), iconos Lucide |
| Gráficas | Recharts vía el envoltorio `src/components/ui/chart.tsx` |
| Datos | Drizzle ORM + Neon Postgres (`@neondatabase/serverless`) |
| IA | AI SDK v7 (`ai`), `ToolLoopAgent`; el modelo va directo a Anthropic o por AI Gateway |
| Formularios | react-hook-form + zod |
| Arrastrar | `@dnd-kit` en el tablero y en el checklist de implementaciones |

## Cómo está organizado

```
src/
  app/
    (panel)/            Shell del panel: rail, barra superior, vistas
      page.tsx          Tablero de operaciones
      clientes/         Lista y ficha de cliente
      clientes-nuevos/  Primeros 7 días de cada subcuenta
      implementaciones/ Tablero por etapa
      pendientes/       Tablero: para hoy, esta semana, esperando
      equipo/           Lo trabajado en la semana, por persona y por cliente
      limpieza/         Subcuentas que se pueden borrar
      facturacion/      Cobros y facturas
      copiloto/         Chat con el agente
      lezgo-ia/         Vista previa del producto de IA
      ajustes/          Conexiones y permisos
    api/copilot/        Route handler del agente
  components/
    ui/                 shadcn — no editar salvo para extender variantes
    shell/              Rail, barra superior, paleta ⌘K, tema
    panel/              PageHeader, Instrument, EmptyState, LinkButton, DatePicker
    signal/             SignalMeter (firma visual) y StatusChip
    charts/             Gráficas de Recharts
    providers/          Proveedor de tema
    clients/ new-clients/ implementations/ pendings/ team/ billing/ lezgo-ia/ ai/
  lib/
    repository.ts       ÚNICA superficie de lectura de datos
    clients/            Agrupación por contacto, auto-enlace, sync, cuenta y uso
    maintenance/        Lectura diaria, señales, tandas y revisión de Claude
    cleanup/            Qué subcuentas se pueden borrar
    new-clients/        Pasos, detección, vendedor y alerta de 48 horas
    implementations/    Plantilla de checklist y semáforo de entrega
    pendings/columns.ts Reparte los pendientes en columnas
    team/               Actividades del equipo: reglas, fuentes y resúmenes
    ghl/client.ts       Cliente tipado de la API v2 de GoHighLevel
    ghl/lezgo-suite.ts  Cliente con el token de la subcuenta Lezgo Suite
    stripe/             Cliente, cartera, mapeo de facturas, totales y series
    lezgo-ia/           Motor, asistente, salud del sistema y padrón
    ai/agent.ts         Definición del agente + aprobaciones
    ai/tools.ts         Herramientas de GHL del copiloto
    ai/panel-tools.ts   Lecturas del panel para el copiloto
    time.ts             Zona horaria del panel (GMT-6): día, mes y formato
    map-limit.ts        Promise.all con tope de llamadas simultáneas
    format.ts nav.ts types.ts utils.ts
  db/                   Esquema Drizzle, conexión, reintento y seed
  data/                 Datos de ejemplo (demo.ts, lezgo-ia.ts)
```

## Reglas del proyecto

**Hora.** Todo el panel vive en **GMT-6** (`America/Mexico_City`, que
desde 2022 ya no cambia de horario). El servidor corre en UTC y el navegador
en la zona de quien lo abre, así que ningún día, mes u hora sale de
`toISOString().slice(0, 10)`, `getDate()` ni de `toLocale*` sin zona: pasadas
las 6 pm esos ya dan el día de mañana. Usa `src/lib/time.ts` —`mexicoDay`,
`mexicoMonth`, `dayFromEpoch`, `daysBetween`, `formatInMexico`— o los
formatos de `src/lib/format.ts`, que ya lo usan. Los instantes se guardan
completos (`toISOString()`), sin zona que convertir. Solo Lezgo IA respeta la
zona de cada subcuenta de GHL, porque los horarios son los del cliente.

**Datos.** Toda lectura pasa por `src/lib/repository.ts`. Ese archivo decide
entre los datos de ejemplo y Neon según exista `DATABASE_URL`. No consultes la
base ni el demo directamente desde una página; agrega la función al repositorio.

**Base de datos.** Neon suspende el compute tras unos minutos sin uso y
despertarlo tarda ~18 s, más que los 10 s que el `fetch` de Node espera para
conectar. El driver HTTP de Neon no reintenta, así que la primera visita tras
un rato de silencio devolvía "Error connecting to database: fetch failed" y
tumbaba la vista. `src/db/retry.ts` reintenta **solo los fallos de conexión**
—los que ocurren antes de que la consulta salga, así que no pueden duplicar
nada— y se engancha por `neonConfig.fetchFunction`.

`pnpm db:push` es **interactivo**: pregunta si una tabla nueva es en realidad
un renombre de otra que desaparece, y vuelve a preguntar antes de cualquier
pérdida de datos. Necesita TTY — desde una herramienta sin terminal muere con
"Interactive prompts require a TTY terminal" y **no aplica nada**. Córrelo
desde una terminal de verdad y lee las tres líneas antes de aceptar.

**GoHighLevel.** Toda llamada pasa por `src/lib/ghl/client.ts`. Si necesitas un
endpoint que no está envuelto, usa `ghl.request()` y luego súbelo a método con
tipos. Detalles ya verificados contra la API real:

- Base `https://services.leadconnectorhq.com`, header `Version: 2021-07-28`.
- Los contactos se buscan con `POST /contacts/search` y el campo es
  **`pageLimit`**, no `limit`. Los nombres de campo van en camelCase.
- `GET /opportunities/search` usa `pipeline_id` en snake_case y pagina por
  cursor con `startAfter`/`startAfterId` del `meta`.
- El token de agencia **no** lee contactos ni oportunidades de una subcuenta
  (401). Para la subcuenta Lezgo Suite hay un token propio,
  `GHL_LEZGO_SUITE_TOKEN`, envuelto en `src/lib/ghl/lezgo-suite.ts`.
- Al eliminar, la API responde `succeded` (así, con la errata).
- Los usuarios de una subcuenta se leen con `GET /users/search?companyId=&locationId=`;
  `GET /users/?locationId=` con token de agencia da "Token's user type
  mismatch!". Los del equipo Lezgo salen ahí como `roles.type = "account"`
  igual que los del cliente: se reconocen porque tienen acceso a la subcuenta
  Lezgo Suite.
- **App OAuth "Lezgo AI"** (`src/lib/ghl/oauth.ts`), instalada en la agencia.
  Con su token de agencia, `POST /oauth/locationToken` da un token por
  subcuenta que sí lee pipelines, oportunidades y conversaciones. El token
  de agencia y su refresh token viven cifrados en `ghl_oauth_tokens`; el
  refresh token es de un solo uso y `version` evita dos renovaciones a la
  vez. El callback es `/api/oauth/callback` (sin "ghl" en la ruta) y solo
  acepta una instalación a nivel Company de nuestra agencia.
- En `/oauth/token`, GHL valida primero el `code` o el `refresh_token` y
  después las credenciales: un código falso responde "Authorization code
  not found" aunque el secret esté mal. Solo un código real prueba el
  secret.
- `GET /opportunities/search` filtra por asesor con `assigned_to` y
  `status=open`; con `limit=1`, `meta.total` es el conteo. Sin `order`
  devuelve de la más nueva a la más vieja (`added_desc`); `order=added_asc`
  lo invierte. `date=MM-DD-YYYY` deja solo las creadas desde ese día.
- **Las lecturas en lote a GHL llevan tope** (`src/lib/map-limit.ts`). El `fetch`
  de Node no limita conexiones por host y la carga de Lezgo IA son unas 360
  llamadas: sin tope, una carga real perdió 19 de 33 subcuentas con
  `UND_ERR_CONNECT_TIMEOUT`. Con cientos a la vez, conectar pasa de los 250 ms
  que Node da a cada dirección y el intento puede acabar en una IPv6 sin ruta
  (desde el Mac de desarrollo, `curl -6` a GHL no conecta).
- **Un fallo pasajero de GHL no se guarda.** `unstable_cache` guarda lo que se
  devuelve, no lo que se lanza, y si hay una entrada vieja la sigue sirviendo.
  Por eso Lezgo IA tiene una entrada por subcuenta: un fallo de red, 429 o 5xx
  (`isTransientGhlError`) se lanza, suma a `failed` y se reintenta en la
  siguiente carga sin releer las demás. Un 401 o 403 de la app sí se guarda como
  "sin pipelines". El tope va dentro de la función cacheada porque las entradas
  viejas se revalidan en segundo plano, fuera de cualquier tope por fuera de la
  caché.

**Stripe.** Toda llamada pasa por `src/lib/stripe/client.ts`, y es **solo
lectura**: el panel no cobra ni emite. Detalles verificados contra la cuenta
real (`acct_1LKAgaLSMWyOIdkA`):

- Los importes vienen en **centavos**: `539700` es $5,397.00.
- Conviven **MXN y USD**. La moneda base sigue a la fuente: con Stripe el
  panel suma en MXN; sin él, en USD. Las facturas en USD se convierten con
  `STRIPE_FX_USD_MXN`; sin esa variable se muestran pero quedan fuera de los
  totales. **Nunca inventes un tipo de cambio.**
- En `es-MX` el símbolo estrecho de MXN y el de USD son ambos `$`. Usa
  `moneySigned` donde puedan convivir monedas, o dos importes distintos se
  verán idénticos.
- `due_date` es `null` en cobro automático. "Vencida" se deduce de
  `attempt_count > 0 && next_payment_attempt === null`.
- Los estados `void` y `uncollectible` existen y **no** cuentan como por
  cobrar.
- **Lo cobrado no son solo facturas.** Entran también las recargas de
  wallet de GHL (cargos cuyo concepto dice "recharge") y los cobros sin
  factura: SPEI y links de pago de GHL (`py_…`, `customer_balance`) y
  cobros a mano. En septiembre de 2026 fueron más de la mitad del mes.
- Desde la API 2025-03-31 el cargo **ya no trae `invoice`**: filtrar con
  `!charge.invoice` cuenta cada factura pagada dos veces (un tablero externo
  lo hacía). Un cargo es "sin factura" si su `payment_intent` no aparece en
  `invoice_payments`. La regla vive en `src/lib/stripe/cobranza.ts` y la
  usan la vista de facturación y la serie del tablero.
- El concepto sale de la línea de **mayor importe**, no de `lines.data[0]`:
  Stripe a veces devuelve primero la línea del IVA.
- Los precios los creó GoHighLevel (`price.metadata.created_by =
  "LeadConnector"`), pero el `location_id` de ahí es el de la agencia, no el
  de cada cliente: **no sirve para mapear**.
- **Un cliente se representa en Stripe por sus suscripciones**, no por sus
  `cus_`: un mismo `cus_` puede pagar las de dos clientes. El enlace vive en
  `client_stripe_subscriptions` (un cliente, varias `sub_`; una `sub_`, un
  dueño), con la foto del `cus_` que la paga. La cartera sale de
  `listPortfolioSubscriptions()`: todas menos `incomplete_expired`, leídas
  por `src/lib/stripe/portfolio.ts`. La sync enlaza sola, en este orden: la
  que sustituye a otra ya enlazada (`reemplaza`, abajo); la que nombra
  subcuentas (`subcuenta_id`) de un solo cliente; la de un `cus_` que ya
  tiene todas sus demás suscripciones con un solo cliente; y la de un `cus_`
  que coincide por correo, teléfono o nombre exacto. El nombre se compara
  también con la metadata (`cliente`, `contacto_negocio`,
  `subcuenta_nombre`) y por partes de dos palabras o más
  (`nameVariants`, `src/lib/clients/match.ts`): "Hyundai Penta - Josué
  Vázquez" es también "Hyundai Penta", "L2M VICO BELLO (Grand Olivo)"
  también "Grand Olivo", y "Grupo Brocksa" es "Brocksa". Un nombre de pila
  suelto no enlaza. Lo demás se elige a mano en la ficha. Una factura se atribuye por
  `parent.subscription_details.subscription`; un cobro sin suscripción
  sigue la regla de abajo (`src/lib/clients/subscriptions.ts`).
- **La cuenta se reorganizó en noviembre y diciembre de 2026** y la
  metadata ahora dice lo que antes se adivinaba. Verificado el 10 de
  diciembre de 2026:
  - `subcuenta_id` (y `subcuenta_nombre`) en casi todos los `cus_` vivos, y
    en la suscripción cuando un `cus_` paga varias subcuentas ("id1,id2",
    separadas por coma). La de la suscripción manda sobre la del `cus_`.
    Las subcuentas que una suscripción viva enlazada nombra pasan a su
    cliente aunque ya tenga otras; nunca una con fila ni una que dos
    clientes reclaman.
  - Consolidación de `cus_` duplicados (17 y 26 de noviembre, 8 de
    diciembre): la suscripción nueva vive en otro `cus_` y dice a cuál
    sustituye en `reemplaza` ("sub_X (cus_Y)", a veces recortado:
    "sub_1UfCmQ"), `migrada_de` o "Reemplaza a sub_…" en una nota. Hereda
    al dueño de la anterior, y en "Altas y cancelaciones" no cuenta como
    alta ni la anterior como baja. Los `cus_` viejos quedan con
    `cliente_principal`/`duplicado_de` y el equipo los excluyó de las
    cuentas de cobro.
  - Catálogo: producto "Lezgo Suite a la medida" (`catalogo: a_la_medida`)
    con un precio por cliente, y algunas "Licencia Lezgo Suite - <cliente>"
    que siguen vivas. Las dos se leen como membresía "A la medida"
    (`medida`). Los precios del catálogo traen `paquete` y `plan` en la
    metadata y `lookup_key` ("Lezgo Growth Mensual").
  - Pausas con `pause_collection` (`void`): Stripe la sigue llamando
    `active`, el panel la muestra "En pausa" y no suma MRR. `keep_as_draft`
    (DRT) sí emite: no cuenta como pausa.
  - Cupones: el MRR los descuenta (porcentaje, o un fijo repartido entre
    los meses de la factura) mientras sigan vigentes; los de una sola vez
    no. Sin IVA, como el precio.
- **Cuentas de cobro sin suscripción** (`client_stripe_customers`): un `cus_`
  enlazado a mano en la ficha, solo para atribuir recargas, SPEI y cobros
  sueltos que salen de un `cus_` distinto al de la suscripción. No suma MRR
  ni cuenta como enlace. Un cobro se atribuye por su suscripción, luego por
  esta cuenta, luego por el `cus_` deducido. El desplegable ofrece los `cus_`
  con cobros en 12 meses que no se atribuyen ya solos.

**Implementaciones.** Se crean con "Agregar implementación": una subcuenta de
GHL y uno o más contactos de la subcuenta Lezgo Suite (tabla
`implementation_contacts`). Del navegador solo llegan ids; el nombre de la
subcuenta y los datos de cada contacto se leen de GHL en la acción. Entran en
Alcance con tipo, responsable y entrega en `null`. Escribe solo a Neon, nunca
a GHL. Buscar contactos usa `query` en `POST /contacts/search`.
Al hacer clic en la tarjeta se abre su ficha (diálogo centrado): nombre editable y un checklist
propio que nace de la plantilla en `src/lib/implementations/checklist.ts`.
El `progress` de la tarjeta es el porcentaje de puntos marcados y se
recalcula en cada cambio. A la derecha van las notas rápidas
(`implementation_notes`): texto con fecha, sin edición. Una nota puede llevar
imágenes (pegadas, arrastradas o con el clip; PNG, JPG, WebP o GIF, hasta 6 de
10 MB): el navegador las sube directo al **Blob privado** `panel-notas-imagenes`
con un token que firma `/api/notas/subir`, y `addNote` confirma cada una con
`head()` antes de guardarla en `implementation_note_images`. Se sirven por
`/api/notas/imagen/<id>`, detrás del candado; esa ruta no lleva extensión
porque el matcher de `src/proxy.ts` deja pasar `.png`/`.jpg`. Borrar la nota o
la implementación borra también los archivos de Blob. Las tarjetas se
arrastran entre etapas. Los puntos del checklist se reordenan desde su asa:
un punto principal se lleva sus sub-puntos y un sub-punto solo se mueve
entre sus hermanos. La fecha máxima (`due_at`) es opcional; su semáforo
(`src/lib/implementations/due.ts`) va en la tarjeta y en la ficha: ≤ 2 días
o vencida en rojo, ≤ 7 en amarillo, más en verde, sin fecha en azul.

**Clientes nuevos.** `/clientes-nuevos` (`src/lib/new-clients/`) dice quién ya puede
trabajar en la plataforma, quién está atorado y en qué paso. Meta: 7 días; quien se
pasa no sale, se marca atrasado. Se parece a Implementaciones, pero aquí nadie da de
alta ni arrastra: el estado lo dan los datos.
- **Entrada** (`classifyLocation`): cualquier subcuenta que no se conocía, tenga o no
  pagos. GHL conserva en `dateAdded` la fecha original al mudar una cuenta de agencia,
  así que una mudada cuenta su día 1 desde que el panel la vio. La primera revisión
  (23 de diciembre de 2026) tomó las creadas en 30 días y dejó las demás en `known`:
  se meten con "Agregar subcuenta" y su fecha. Las que se llaman "Lezgo …" no entran.
- **Pasos** (`steps.ts`, `checks.ts`): onboarding (cita en su calendario), WhatsApp
  (entra un mensaje, o sale uno y se entrega), asignación (la mitad de los últimos
  leads tiene asesor), método de pago (Stripe) y capacitación (4 sesiones). Los cinco
  son obligatorios hasta que el equipo diga otra cosa en "Configurar". Cada uno es
  detectado, marcado a mano, pendiente o "no se pudo verificar"; un paso detectado no
  se desmarca. Al completar lo obligatorio pasa a "Ya terminaron" con sus fechas.
- **La capacitación casi siempre se marca a mano**: en GHL las sesiones se quedan en
  `confirmed` y nadie las pasa a `showed`. Que pasara la hora no prueba que se dio.
- **Vendedor** (`seller.ts`): el dueño de la oportunidad ganada (o abierta). Si es de
  operaciones, no hay o hay varios, es "vendedor por confirmar" y se elige a mano; un
  seguidor solo se sugiere. Hoy la automatización reasigna muchas a operaciones.
- **Alerta de 48 horas**: una fila por subcuenta en `new_client_alerts`, así que no hay
  dos. **El envío está apagado** y sin probar: solo corre con
  `CLIENTES_NUEVOS_ALERTAS=1`, que Isaías tiene que autorizar. Aun prendido no sale sin
  vendedor confirmado, con citas de onboarding sin cliente o pasado el día 7
  (`holdReason`). Si no se pudo verificar el onboarding, no se genera.
- **Citas sin cliente**: a veces agenda alguien que no es el contacto enlazado. Se
  ofrecen en la ficha para decir "Es de este cliente".
- La lectura (`sync.ts`) corre cada hora con la programación `clientes-nuevos` de
  Vercel (`/api/clientes-nuevos/cron`) o con "Revisar ahora"; la vista solo lee Neon.
  Las cuatro tablas `new_client*` se crearon con `drizzle/clientes-nuevos.sql`,
  idénticas al esquema. No escribe en GHL ni en Stripe.

**Limpieza.** `/limpieza` (`src/lib/cleanup/`) dice qué subcuentas de la agencia se
pueden borrar, tengan o no cliente. **El panel no borra nada**: el equipo decide aquí y
la borra en GHL; en la siguiente lectura sale sola (`gone`). Tres grupos que deduce
`classifyCleanup` (`rules.ts`) al mostrar: se puede borrar, revisar antes y conservar.
- **Ante la duda, a revisar.** Solo sale como borrable la que se leyó bien hace menos de
  2 días, sin suscripción viva ni cliente activo, y además desactivada o con 20 contactos
  o menos y más de 60 días sin contactos nuevos ni mensajes. Si Stripe no responde, no
  sale ninguna. Pendientes abiertos, implementaciones sin terminar, nombre de Lezgo o
  una suscripción a su nombre que no dice qué paga la mandan a revisar.
- La suscripción se busca por `subcuenta_id` aunque nadie la haya enlazado: así se vio
  que "Sahai Base de datos" sí la pagan.
- Una desactivada responde 400 "Location is not active" y GHL no deja contar sus
  contactos: hay que reactivarla para exportarlos. La vista lo avisa.
- La lectura (`sync.ts`) corre a las 4:45 am con `limpieza-de-subcuentas` de Vercel
  (`/api/limpieza/cron`) o con "Actualizar"; tarda unos 15 s. La decisión y la nota viven
  en la misma fila de `location_cleanup` y la lectura no las toca. La tabla se creó con
  `drizzle/limpieza.sql`, idéntica al esquema.

**Pendientes.** Lo ligero al lado de las implementaciones: una frase y, si
viene al caso, la subcuenta de la que es (`pendings`). Sin fecha ni
checklist — lo que necesita eso es una implementación. Cada pendiente es de
una persona (`owner`): Juan Carlos, Isaías Rios o Ivan Salazar, fijos en
`src/lib/pendings/owners.ts`, y tiene un cuándo (`bucket`,
`src/lib/pendings/buckets.ts`): para hoy, esta semana —donde cae lo que nadie
clasificó— o esperando respuesta. Son los mismos grupos del tablero
"Pendientes de Operaciones" de Claude, y la vista tiene su forma: caja de
alta, un mosaico por columna, la carga por cuenta, píldoras para filtrar y
columnas (`board.tsx`, reparto en `src/lib/pendings/columns.ts`). **Una
persona** son sus tres columnas. **Todo** son esas tres con lo de Isaías y una
columna por cada quien más, con lo de hoy primero. Dentro de cada una, de lo
más nuevo a lo más viejo. Un pendiente se cambia de columna desde el menú de
su renglón. El filtro se recuerda en la cookie `pendientes_tab` (`todo:isaias`
o `isaias`, `src/lib/pendings/view.ts`), que lee el servidor para no
parpadear; la persona de esa cookie es la que propone la caja de alta en
"Todo". La caja recuerda la subcuenta y el cuándo entre un pendiente y el
siguiente. Cada pendiente abierto lleva un botón que copia un prompt para
pegarlo en Claude (`prompt-button.tsx`): `prompt` guarda solo qué se necesita y
`src/lib/pendings/prompt.ts` le pone los datos y las reglas (pedir visto bueno,
ofrecer cerrarlo). Sin nada guardado el botón dice "Generar" y sale con una
petición general. Lo guardan el tablero de Claude, por `sync_board_pendings`, y
`create_pending`/`update_pending` del MCP. Marcar hecho no borra: el renglón se
tacha y baja al pie de su columna, y la casilla "Ocultar hechos", marcada por
defecto, los esconde. No se editan: se borran y se vuelven a escribir. El reparto corre en el
navegador, para que marcar o mover uno se vea al instante; el nombre de la
subcuenta se resuelve en vivo contra GHL y cae al que se guardó al escribirlo.
Las columnas se acomodan sin huecos con `use-masonry.ts`, que mide alturas y
no cambia el orden del DOM. Escribe solo a Neon: un pendiente no existe en
GoHighLevel. Hasta el 22 de diciembre de 2026 las columnas eran subcuentas que
se arrastraban y había un "no urgente": la tabla `pending_group_order` y la
columna `not_urgent` salieron del esquema pero siguen en Neon, y el siguiente
`pnpm db:push` ofrecerá borrarlas.

**MCP del panel** (`/api/mcp`, `src/lib/mcp/`). Lo que Claude usa desde
claude.ai, Cowork o Claude Code, con `Authorization: Bearer $PANEL_MCP_TOKEN`.
Lee (`reads.ts`): resumen de la agencia, cartera y ficha de cliente, uso de las
cuentas, implementaciones con su checklist y sus notas, cobranza de un mes,
serie de ingresos, subcuentas y pendientes. Escribe (`writes.ts`), solo a Neon y
sin borrar nada: crear, cerrar, reabrir o mover un pendiente; cambiar la
etapa o la fecha de una implementación, marcar o agregar puntos del checklist y
dejar una nota de texto; la revisión de Mantenimiento (`maintenance.ts`); y las
actividades de Equipo (`team.ts`). Esas escrituras viven en `src/lib/pendings/write.ts` y
`src/lib/implementations/write.ts`, que también usan las Server Actions: ahí
`refresh()` no existe, lo llama la acción. Los importes salen en pesos o
dólares, no en centavos (`answer.ts`). **Si agregas una herramienta que borra,
cobra o manda mensajes, no va aquí**: por MCP no hay aprobación del panel.
No manda mensajes a clientes: eso va por el conector
de Lezgo Suite, con aprobación. `sync_board_pendings` pasa al panel el tablero
"Pendientes de Operaciones" de Claude: cada uno vive en `pendings` como
`tb_<id>`, en la misma columna que allá. Los de JC e Iván no traen cuándo y
entran en "Esta semana"; "Claude te espera" no se pasa. Los dos lados se pueden marcar: `pendings.board` guarda lo
último que dijo el tablero y manda quien cambió desde entonces
(`src/lib/pendings/board.ts`); lo cerrado o reabierto en el panel (no lo movido) vuelve en `updateBoard`
para que quien llama lo escriba en el tablero. Borrar uno de esos en el panel
lo esconde (`deleted`) en vez de quitar la fila, o la siguiente sincronización
lo crearía de nuevo.

**Tarea del tablero de pendientes.** De lunes a viernes a las 4:00 am (GMT-6)
una tarea en la nube de Claude, "Panel de pendientes de Operaciones", pone al
día el tablero y el panel. Su instrucción vive en la tarea, no en este repo.
Lee `list_pendings`, manda a `sync_board_pendings` solo las diferencias y
escribe en el tablero lo que vuelve en `updateBoard`; después revisa los
mensajes nuevos, las notas de Meet y la agenda, y sincroniza lo que cambió. Los
pendientes escritos a mano en el panel no los cierra, mueve ni edita: a los que
dicen con claridad qué hacer y no tienen prompt (`hasPrompt`) les guarda uno con
`update_pending`. El tablero también sincroniza al abrirse. Los dos dependen del
nombre del conector, `Panel-interno-lezgo-suite MCP`, y de los campos de esas
tres herramientas: si cambias algo ahí, ajusta el tablero y la tarea.

**Equipo.** Lo que trabajó cada quien, por día y por cliente (`/equipo`,
`src/lib/team/`), para llegar a la junta del jueves sabiendo qué se hizo y qué
falta. **Es interno: no manda nada ni escribe en GHL.** El diseño y sus supuestos
están en `docs/superpowers/specs/2026-12-23-equipo-design.md`. Cuatro pestañas:
Semana (lunes a domingo), Por cliente, Resumen del jueves (cubre de jueves a
miércoles) y Análisis (tipos, clientes y trabajo que se repite 3 veces o más).
- **Fuentes.** El panel lee con código lo exacto: pendientes cerrados
  (`syncPendings`, al abrir la vista), avances de implementaciones
  (`recordAdvance`, al marcar un punto o mover la etapa) y citas de Lezgo Suite
  (`syncAppointments`: `citas-del-equipo` de Vercel a las 3:30 am, o "Actualizar
  citas"). Lo que hay que interpretar —conversaciones, notas de Meet, Calendar— lo
  resume Claude por el MCP (`src/lib/mcp/team.ts`); su instrucción está en
  `docs/equipo-tarea.md`. Llamadas y lo presencial, solo a mano.
- **Conversaciones** (`conversations.ts`): las de Lezgo Suite y las de **Lezgo Suite
  Operaciones** (`BdF5x10QuYnJUKgKyP26`), que es donde el equipo atiende y casi
  siempre dice quién escribió. Los números están ligados a las dos y un grupo crea
  un contacto por cada número, así que un mensaje llega hasta tres veces, con
  segundos de diferencia: `workedThreads` junta la plática por el nombre del grupo o
  el teléfono y deja una copia, la que trae usuario. Si una cuenta falla no se
  entrega media lectura. Cada lectura tiene 15 s y un reintento: el cliente de GHL no
  tiene tiempo límite y una que no contesta colgaba el MCP.
- **No sale doble** (`decide` en `activities.ts`): cada evidencia tiene un `ref`
  único en `team_activity_sources`. Con un `ref` nuevo se junta si dice casi lo
  mismo, el mismo día, del mismo cliente y sin contradecir a la persona, o si son
  dos sesiones a menos de 45 minutos. Se compara también con cómo se leía antes de
  corregirla (`pastVersions`).
- **Lo descartado no regresa y lo corregido manda.** Descartar no borra la fila;
  `edited` guarda los campos que ya no toca ninguna fuente. Cada cambio deja su
  antes y después en `team_activity_changes`, que `team_examples` entrega por lote:
  de ahí se mejora la instrucción a mano. **Nada cambia sus reglas solo.**
- **No se inventa.** Sin persona o cliente dice "Por confirmar". Una cita pasada
  que nadie marcó como dada, también: las de Juan Carlos se quedan en `confirmed`.
  Una fecha futura nunca es "hecho". Los mensajes mandados desde el celular no
  traen usuario: no se sabe quién fue.
- Equipo sigue a Juan Carlos y a Isaías. A Iván no, por decisión de Isaías
  (`LEFT_OUT` en `people.ts`): no se guarda nada suyo, lo que ya estaba se esconde
  sin borrarse y en Pendientes sigue igual. Las sesiones por cliente en el mes solo
  avisan; no bloquean nada. No guarda el texto de ninguna conversación.
- Las tres tablas se crean con `drizzle/equipo.sql`, idénticas al esquema. Sin
  ellas la vista lo dice y el resto del panel sigue igual.

**Facturación.** La vista es la cobranza de un mes (`?mes=YYYY-MM`,
en GMT-6), armada en `src/lib/stripe/cobranza.ts`: seis cifras (cobrado,
por cobrar, total, facturas sin cobrar, recargas, requieren atención), dos
columnas —pendiente y próximos / cobros del mes— y un calendario. Las
facturas abiertas salen siempre, sean del mes que sean. "Por cobrar" son
renovaciones, schedules y pausas que reanudan, al precio de lista; una
suscripción que se cancela en el corte no cuenta. MXN y USD se suman por
separado, sin convertir. Debajo siguen el facturado por cliente y la
tabla de facturas de 12 meses.

**Series del tablero.** Las dos gráficas se derivan de Stripe en
`src/lib/stripe/series.ts`: "Cobrado por mes" con la misma regla que la
vista de facturación (`collectedEntries`), y
"Altas y cancelaciones" de las fechas `created` y `canceled_at` de cada
suscripción. **No hay serie de expansión**: Stripe no guarda el historial de
cambios de importe, y una barra estimada junto a dos exactas se leería igual
de cierta. Lo que no se puede convertir a la moneda base se cuenta en
`omitted` y se declara al pie del instrumento. Sin Stripe las gráficas
muestran un estado vacío: la tabla `revenue` de ejemplo se retiró porque
dibujaba una curva inventada junto a cifras reales, y ya no existe ni en el
esquema ni en Neon.

**Clientes.** Salen de las oportunidades **ganadas** del pipeline "Ventas" de
la subcuenta Lezgo Suite, agrupadas por contacto (`src/lib/clients/`). La sync
corre al apretar "Sincronizar con GHL" o sola si la última tiene más de una
hora. Un cliente que deja de aparecer se marca `orphaned`, no se borra. Las
subcuentas viven en `client_ghl_locations` (un cliente, varias subcuentas),
igual que Stripe: la sync enlaza las que Stripe dice que paga el cliente
(`subcuenta_id`), y por nombre (con las mismas partes), correo o teléfono
solo propone una a quien no tiene ninguna; el resto se agrega a mano en la ficha, y quitar un enlace
lo archiva (`excluded`). Un `sub_` o una subcuenta que ya tiene dueño no se
ofrece a otro.

El panel escribe poco y **a Neon (y a Blob)**. Son ocho cosas: los
enlaces (suscripción de Stripe y subcuenta), las implementaciones con su
checklist y sus notas, los clientes nuevos, los pendientes, las actividades del
equipo, la foto diaria de uso, las decisiones de Limpieza y las líneas de Lezgo IA. Las escrituras a GHL son
los WhatsApp de Lezgo IA, los contactos del
padrón en la subcuenta Lezgo IA y, solo con
`LEZGO_IA_WRITE_ACTIONS=1`, las tareas y los perdidos que pide un asesor.

**Cuenta del cliente.** La cartera lleva cuatro datos —membresía,
servicio técnico, periodicidad y vencimiento de licencia— de **solo
lectura** que **no existen como dato en ningún lado**: se deducen en cada
lectura (`src/lib/clients/account.ts`) de sus suscripciones enlazadas que
siguen vivas, con la etapa de GHL como respaldo. Para cambiar una se
cambia Stripe. Hasta el 10 de diciembre de 2026 se podían escribir a mano;
nadie lo había hecho y se quitó: lo ideal es que todo sea automático. Las
columnas `membership`, `billing_period`, `license_due_at` y
`support_active` salieron del esquema pero siguen en Neon (todas en
`null`); el siguiente `pnpm db:push` ofrecerá borrarlas. El nivel sale del
nombre del producto de Stripe (`Lezgo Growth MXN` → Growth) ignorando los
extras, que nombran dos niveles; "Lezgo Suite a la medida" y
"Licencia Lezgo Suite - …" son "A la medida", salvo que el apodo del
precio nombre un nivel ("Tiempo Cero Growth ajustado" → Growth); la
periodicidad, del `recurring` del precio; el vencimiento, del
`current_period_end` **del item**, no de la suscripción, que ya no lo
trae. El servicio técnico se afirma si lo nombra un producto o la etapa;
el "no" solo se dice cuando hay de dónde mirar. Al pasar el puntero, cada
celda dice de dónde salió.

**Cartera.** La pestaña abre con cuatro cifras que filtran al apretarlas —MRR,
vencen en 7 días, en riesgo y sin enlazar—, contadas siempre sobre toda la
cartera activa. Debajo van las píldoras con lo que no está en el resumen; las
dos comparten una sola vista activa (`src/lib/clients/portfolio.ts`). Quien ya
no está en GHL sale solo en su propia vista y no suma en las cifras. La salud
es la de la pestaña Uso, con la misma regla: un cliente cuenta por su subcuenta
más sana; si no se puede leer, la cartera sale sin salud. La lista junta lo de
cuenta en Cliente, Estado, Plan, Vencimiento y MRR: lo que casi todos comparten
va atenuado y lo que sale de lo normal lleva `StatusChip`. Toda la fila lleva a
la ficha y en angosto se apila. Los filtros viven en un solo panel
(`filter-panel.tsx`, lógica en `src/lib/clients/filters.ts`): valores a marcar
con su conteo —que cuenta sobre lo que dejan los demás filtros— y rango para el
MRR; los puestos salen como fichas que se quitan una por una. "Campos" elige
qué se ve y se guarda en el navegador (`src/lib/clients/fields.ts`). Un filtro
aplica aunque su campo esté escondido, porque su ficha está a la vista.

**Uso de las cuentas.** La pestaña "Uso" de Clientes (`/clientes?tab=uso`)
dice qué subcuentas están vivas, para ver venir una cancelación. Sale de una
foto diaria en Neon (`location_usage_snapshots`, una fila por subcuenta y día)
que toma `syncUsage()` (`src/lib/clients/usage-sync.ts`): a las 4:30 am la
programación `uso-de-cuentas` de Vercel, por `/api/clientes/uso/cron`, o el
botón "Actualizar uso". Leer la cartera entera tarda cerca de un minuto; por
eso nunca se lee en vivo. Solo lee de GHL, con la app OAuth. Se guarda la
lectura cruda y el estado se deduce al mostrar en `src/lib/clients/usage.ts`
de tres señales por subcuenta —pagos, leads y mensajes—, cada una sin alerta,
con alerta (`warn`) o grave (`critical`):
- **Pagos** (`payment.ts`, de las suscripciones enlazadas; una que nombra
  `subcuenta_id` solo habla de esa): grave si está vencido o si todo lo que se
  cobra tiene fecha de fin; alerta si está en pausa o no queda ninguna vigente.
  Sin suscripción enlazada no se sabe, y no alerta.
- **Leads**: grave con menos de 10 en 30 días; alerta con −30% contra los 30
  previos o −50% en la semana contra el promedio de las 4 anteriores.
- **Mensajes**: grave con 7 días de silencio si antes los había; alerta con −40%
  contra los 30 previos (base de 200). Cuentan también los automáticos: una
  campaña masiva puede fabricar una caída al mes siguiente.

Una grave o dos alertas es "En riesgo"; una alerta, "Con alerta" (`declining`);
30 días sin leads ni mensajes, "Zombi". Los primeros 45 días, esté o no en
implementación, se juzgan metas y no caídas: conversar al día 14 y leads
constantes al día 30; si falla una, "Arranque atorado" (`stalled`, en Vigila).
Un pago grave manda siempre, incluso en una subcuenta desactivada en GHL: suele
ser la causa y todavía se puede salvar. Sin alertas es "Muy activa" (15 leads al
día y el equipo escribió en los últimos 2 días) o "Estable". Por qué estas
señales: de 48 bajas de 12 meses en Stripe, 13 fueron por pago fallido y 39
tenían 3 facturas o menos (22 de diciembre de 2026). Verificado contra la API el
21 de diciembre de 2026:
- Un lead es un contacto creado; `total` de `POST /contacts/search` con
  `dateAdded` y `range` da el conteo exacto. Una importación infla un día
  (1,634 contactos en uno) y fabrica una caída al mes siguiente: `findImports`
  descarta los días de más de 50 y más de 10 veces la mediana de los otros.
- `GET /conversations/messages/export` trae el `total` de mensajes entre dos
  fechas, pero **no cuenta correos ni actividades**. El último mensaje de una
  persona, correos incluidos, sale de `lastManualMessageDate`.
- Ningún endpoint dice si un WhatsApp está desconectado. Aquí se infiere del
  silencio; Mantenimiento lo lee del motivo de los mensajes que fallan.
- Un fallo pasajero no guarda foto: queda la anterior.

La pestaña abre en un tablero por urgencia (`usage-board.tsx`): Actúa ya (zombi
y en riesgo), Vigila (con alerta y arranque atorado) y Sanas, con la curva de leads de 60 días; En
arranque, Sin acceso y "Ya no son clientes" (sin oportunidad ganada) van
plegados abajo. Nada se arrastra: el estado lo dan los datos. Cada curva va en
su propia escala y sin importaciones. `?vista=tabla` abre la tabla.
La barra de salud dice el MRR de cada grupo al pasar el puntero (`mrrByGroup`):
cada cliente suma una vez, en el grupo de su subcuenta más sana.

**Mantenimiento de las cuentas.** La pestaña "Mantenimiento"
(`/clientes?tab=mantenimiento`, `src/lib/maintenance/`) dice qué está usando mal
cada cliente y deja listo el mensaje para mandárselo. El equipo lo copia y lo
manda: **nada sale solo y nada se escribe en GHL**. Son 29 señales
(`signals.ts`): 24 las mide el código y 5 (`X1`–`X5`) las encuentra Claude
leyendo pláticas. El diseño, con umbrales y porqués, está en
`docs/superpowers/specs/2026-12-22-mantenimiento-design.md`.
- **Lectura** (`sync.ts`): `mantenimiento-de-cuentas` de Vercel llama a
  `/api/clientes/mantenimiento/cron` a las 5:00, 5:10 y 5:20 am; cada llamada
  lee solo las subcuentas sin foto de hoy, porque la cartera no siempre cabe en
  una. `location_maintenance_snapshots` guarda conteos, medianas y los ejemplos de
  abajo, **nunca el texto de un mensaje, un teléfono ni un correo**; los hallazgos
  se deducen al mostrar.
- **Ejemplos** (`examples.ts`): cada hallazgo dice a quién le pasó, hasta tres
  contactos con nombre y enlace, en la descripción y en el mensaje. Los anota la
  misma regla que cuenta (`Collect`): si agregas una señal, anota ahí también. De
  un contacto solo se guardan nombre e id. Un nombre lo escribe un desconocido:
  pasa por `cleanName`, que descarta enlaces, correos y teléfonos. Lo que es una
  ausencia (ninguna cita, ningún cierre) no lleva ejemplo.
- **Tandas** (`batch.ts`): un mensaje lleva los 3 hallazgos con más puntos y la
  siguiente tanda se abre a los 7 días. "Ya lo mandé" y "Descartar" viven en
  `maintenance_actions`; `followup.ts` compara después y dice si mejoró. Lo que
  es nuestro (WhatsApp desconectado, sin saldo, automatización mal armada) va en
  "Nos toca a nosotros" y no se le escribe al cliente; si es grave sale arriba del
  mensaje, para arreglarlo antes. "Abrir su chat" lleva a su contacto en Lezgo
  Suite. Una lectura de más de un día no entra a un mensaje.
- **Un mensaje no puede ser falso.** Si agregas una señal, dale una base mínima, su
  frase para el 100% (`whole`) y, si varias condiciones comparten señal, su caso en
  `canJudge`: perder la base no es "Resuelto". A quien ya tiene una implementación
  con bot no se le ofrece otro (`hasAutomation`). "Recientes" son las oportunidades
  creadas en 90 días, que es lo que se lee: el cliente ve más en su cuenta. Una
  llamada entrante no cuenta como mensaje sin contestar, ni lo de un contacto ya
  borrado: GHL sigue entregando sus mensajes (`dropDeleted`).
- Mientras un punto espera resultado, esa subcuenta no recibe otro con la misma
  solución (`solution` en `SIGNALS`): sería pedir lo mismo con otras palabras.
- **Qué no es un problema** (criterio de Isaías, 29 de diciembre de 2026): un lead
  sin asesor que atiende el bot o que ya está en perdido. Es problema el que sigue
  abierto más de 14 días sin asesor, sin plática y sin decidirse (`abandoned`). Al
  equipo se le juzga solo por lo que tiene asignado (`owned`), un administrador no
  cuenta como asesor inactivo, y las etapas de espera ("Leads descartados",
  "Nutrición"; `PARKED` en `crm.ts`) no cuentan como atoradas. De nivel 1 va
  máximo uno por mensaje. Si cambias qué mide una condición, dale otro nombre y
  retira la vieja en `canJudge`: si no, el párrafo de Claude o el "Resuelto" serían
  de otra cosa.
- **En arranque y zombis** solo muestran lo que nos toca a nosotros.
- **Revisión de Claude** (`review-store.ts`): una tarea en la nube a las 6:00 am
  usa `maintenance_queue`, `maintenance_account` y `save_maintenance_review` del
  MCP; su instrucción está en `docs/mantenimiento-tarea.md` y vive copiada en la
  tarea: si cambias una, cambia la otra. La muestra va de GHL
  a Claude sin guardarse y sin teléfonos, correos, enlaces ni nombres conocidos
  (`redact` en `sample.ts`; uno escrito a media frase puede escaparse). Claude cita
  conversaciones y el panel les pone el nombre. Lo que nota y ninguna señal cubre,
  como pláticas personales, va en `observations`: sale en "Claude también notó",
  nunca en un mensaje, y se guarda en `signals` con id `nota`. El código
  hace cumplir lo demás: solo se citan pláticas entregadas, el conteo lo hace el
  panel y un párrafo con dígitos se rechaza (`{cifra}` se llena al mostrar).
- Lo que aprendimos de la API el 22 de diciembre de 2026: `source` del mensaje
  distingue `workflow`, `ai`, `campaign` y `bulk_actions`, pero `app` sin
  `userId` es ambiguo (celular ligado o bot externo). `messages/export` acepta
  `limit=500` y pagina con cursor. Un mensaje fallido trae en `error` el motivo:
  de ahí se sabe si no hay saldo o si un WhatsApp falla. Los tres de GoGHL no
  dicen lo mismo (29 de diciembre de 2026): 104 es un número sin conectar; 101, que
  se cayeron todos (y si después pasó algo, ya volvió); 106, que no supo de qué
  número salir, típico de una automatización que le manda WhatsApp a quien
  escribió por Messenger o Instagram. Leer el 106 como desconexión fue un error. `/workflows/`
  responde 401 con la app. Con muchas lecturas seguidas GHL contesta 429 desde su
  buscador: esa subcuenta no guarda foto y la siguiente llamada la reintenta.
  Hasta 100 contactos se leen en una llamada con `POST /contacts/search` y el
  filtro `{ field: "id", operator: "eq", value: [ids] }`; los borrados no vienen, y
  una lista vacía devuelve a todos.
- Las tres tablas se crearon con `drizzle/mantenimiento.sql`, idénticas al esquema.
  El diagnóstico y las notas de Claude sí se guardan: solo la instrucción de la
  tarea evita que traigan un nombre.

**Lezgo IA.** Está en pruebas: el motor corre solo, pero todos los
mensajes llegan a un contacto de pruebas. La vista es la del equipo que lo
implementa: ver si funciona y qué arreglar. Con GHL y Neon, `getLezgoIaData()` toma las subcuentas de
`client_ghl_locations` y sus usuarios de GHL como asesores. Lo que no
se ha medido llega vacío (`null` o `[]`) y **no se rellena con números de
ejemplo**. Con la app OAuth sí llegan los pipelines (cada etapa
en "No vigilar" hasta que el equipo la configure) y los leads abiertos de
cada asesor. La configuración (estado de la IA, ajustes del equipo y de
cada asesor, reglas por etapa, fuera de oficina) se guarda en
`lezgo_ia_accounts` y `lezgo_ia_advisors` con `saveLezgoIaAccount`. El
motor de la IA la lee con `getLezgoIaConfig()` y decide con
`shouldNotify()` de `src/lib/lezgo-ia/config.ts`: código determinista, sin
gastar tokens en releer reglas. Sin GHL o Neon, la vista usa `src/data/lezgo-ia.ts`.

La vista tiene cuatro pestañas y sigue cada aviso hasta el final: **detectó →
avisó → contestaron → el lead se atendió**. *Hoy* dice si funciona, qué arreglar
y qué hizo; *Equipos*, qué hace cada persona con sus avisos y qué le falta a cada
subcuenta por activar; *Conversaciones*, un chat por persona con las acciones en
medio; *Configuración*, las subcuentas y "Personas y líneas" (el padrón). Todo lo
que juzga vive en `src/lib/lezgo-ia/health.ts`, puro y con pruebas:
- Lo detectado **no se suma** entre corridas (el motor vuelve a detectar lo
  mismo): "ahora" es la última completa de cada subcuenta activa.
- El renglón `run` guarda en su `body` (`RunStats`, `run-log.ts`) en qué acabó
  cada aviso (`fates`), a quién se le pierden por tenerlos apagados (`muted`) y
  cuántos leads se atendieron. Los de antes del 23 de diciembre de 2026 no lo
  traen: la vista dice que no se sabe, no pone cero. Una corrida que truena deja
  un renglón `run` con `status` `failed` y el error.
- Un aviso mandado antes del 9 de diciembre de 2026 nunca se midió: sale como
  "Enviado", no como "Sin atender" (`measuredSince`, `isUnattended`).
- "Atendido" (`outcome.ts`, renglones `outcome` con id `out_<aviso>`) es que
  después del aviso alguien le escribió al lead, lo movió de etapa o lo cerró, en
  14 días. **No prueba que el aviso lo causó.**
- A nadie se le dice "No atiende" con menos de 3 leads, antes de un día ni por un
  aviso de prueba, que nunca le llegó.

**Rol y padrón de Lezgo IA.** Gerente o asesor es un rol **por persona y
por subcuenta**, y no es el de GHL: un admin puede ser el dueño que no
quiere mensajes. Se elige en la tabla de asesores de la configuración y se
guarda en `lezgo_ia_advisors.role` (`manager`, `advisor` o `null`); en
`null` decide GHL —admin → gerente—, que es como se comportaba antes.
Todo el código pregunta con `iaRoleOf()` de `src/data/lezgo-ia.ts`, nunca
con `role === "admin"`: de ahí salen el destinatario "manager" del motor y
el alcance del asistente. La vista **Personas y líneas** (`src/lib/lezgo-ia/roster.ts`)
junta a los usuarios de todas las subcuentas en una fila por persona —el id
de usuario de GHL es el mismo en cada subcuenta donde está— con su rol en
cada una y su WhatsApp (`whatsappNumber`: diez dígitos son México, se quita
el `1` viejo de los celulares). Es de solo lectura y no guarda nada: el
teléfono es el del usuario en GHL, que se captura en el onboarding, y
declara a quien no se le puede escribir (sin teléfono, inválido o repetido
entre dos usuarios).

**Subcuenta Lezgo IA y líneas** (`Iad2Hfw4CyMJeWym1iqq`, 22 de diciembre de
2026). El canal es una subcuenta propia con un contacto por persona del
padrón. `syncRoster()` (`src/lib/lezgo-ia/sync-roster.ts`) los crea y los pone
al día con la app OAuth: "Empresa" son sus subcuentas y el campo "Rol Lezgo
IA" su papel (Gerente, Asesor o los dos). Corre con "Actualizar contactos" en
Personas y líneas; al guardar una configuración, solo para la gente de esa subcuenta;
cuando GHL avisa de un usuario creado, editado o borrado (`UserCreate`,
`UserUpdate`, `UserDelete` de la app OAuth, por `/api/lezgo-ia/entrada`), solo
para esa persona; y a las 4:00 am con la programación `lezgo-ia-padron`
(`/api/lezgo-ia/padron/cron`), que recoge lo que el webhook no avisó. Los
usuarios se guardan una hora en caché: quien necesite verlos frescos expira
`LEZGO_IA_TAG` o la etiqueta de su subcuenta. Quien entra así llega sin línea.
**El panel manda**: lo editado a mano en esos datos del contacto se pisa. No
borra contactos. A quien ya no existe como usuario en GHL (404, por el aviso
`UserDelete` o en el repaso) le pone la etiqueta `baja`, le vacía Empresa y rol
(Empresa con `null`: `""` GHL lo acepta y no lo aplica) y le quita el enlace,
con lo que libera su línea; la conversación se queda. Si vuelve con el mismo correo recupera su contacto, sin línea. Más de 10 bajas en
un repaso no se aplican (`held`): se toman por una falla de GHL. Quien existe
pero ya no está en ninguna subcuenta seguida se queda como estaba. GHL avisa
dos veces de una misma alta; el rechazo por duplicado se toma como hecho. Un
teléfono repetido entra sin teléfono, y a quien está en una
subcuenta que falló al leerse (`unread`) no se le toca Empresa ni rol. Quién es
qué contacto vive en `lezgo_ia_people`.
Para que no bloqueen el número, los avisos se reparten por **líneas**
(`lezgo_ia_lines`, `src/lib/lezgo-ia/lines.ts`): cada una es un número en
Message Hub (el N de `{WA#N}`) con su cupo. La línea de una persona es fija:
"Repartir" nunca mueve a quien ya tiene, y si está en pausa el mensaje espera,
no sale por otra. Sin línea no se le escribe a nadie: así se elige quién entra
a la prueba. Las dos tablas se crearon con SQL directo, idénticas al esquema.
El envío por línea se prende con `LEZGO_IA_DELIVERY=lineas`: el motor le
escribe a cada destinatario **real**, a cada gerente por su cuenta, aunque
`LEZGO_IA_TEST_CONTACT_ID` siga puesta. Sin ella todo sigue saliendo de Lezgo
Suite al contacto de pruebas. El envío por la línea 1 se
probó el 28 de diciembre de 2026 con el suplente: el proveedor de Message Hub es
el mismo ahí (`LEZGO_IA_WHATSAPP_PROVIDER_ID`).

**Suplentes** (`src/lib/lezgo-ia/stand-in.ts`). Para probar con los leads de un
cliente sin escribirle a su gente: `LEZGO_IA_STAND_INS` dice, por subcuenta, de
quién son los avisos y a quién le llegan. Ahí **solo** salen los de esa persona,
por la línea de quien los recibe, y nadie más recibe nada, esté como esté
`LEZGO_IA_DELIVERY`. Si contesta, el asistente le responde por esa línea como si
fuera la persona suplida, con su rol y **sin poder escribir en el CRM**. Si suple
en varias subcuentas consulta una a la vez (`pickLocation`): la que nombre, la
del aviso que cite o la última de la que se habló. El mensaje abre con "[Simulación → …]" y se anota como
prueba. Esas subcuentas entran a Lezgo IA aunque no tengan cliente enlazado. Los
avisos ya simulados cuentan como enviados: al pasar a envío real no se repiten.

**Motor de Lezgo IA** (`src/lib/lezgo-ia/engine.ts` + `run.ts`). Corre solo
por el cron (abajo) o a mano en la configuración de una subcuenta: **"Ensayar
sin mandar"** (`rehearse` en `runLezgoIa`) enseña los mensajes tal cual sin mandar
ni anotar nada, aunque la IA esté pausada, y "Correr y mandar ahora" es la corrida
de verdad. Para probar, siempre el ensayo. Lee las oportunidades abiertas
del periodo vigilado, la conversación de cada contacto y las citas por venir
con la app OAuth, detecta avisos (lead nuevo sin primer contacto, lead
caliente, visita por venir, lead que dejó de contestar, propuesta de
perdido, etapa sin movimiento según su regla, resumen al gerente), los pasa
por `shouldNotify` y junta un mensaje por destinatario. "Gerente" es quien
tenga ese rol ante Lezgo IA en la subcuenta (`iaRoleOf`, abajo). Cada aviso que sale queda en
`lezgo_ia_notifications` con una `key` estable, y lo que ya tiene un
renglón `sent` no se repite (el interruptor "Repetir avisos ya enviados" lo
salta para probar). Lo diferido por horario no se anota: se vuelve a
detectar en la siguiente corrida. Tope de 10 mensajes por corrida.

**Seguimiento del equipo** (`teamFollowUp` en `engine.ts`): una vez al día, a la
hora del resumen, le dice al gerente qué asesor no está dando seguimiento y qué
pedirle. Cuenta los leads que el motor sigue detectando un día después de haberle
avisado al asesor, o los de quien tiene los avisos apagados; con menos de 3 no
dice nada. Cada mensaje trae el siguiente paso y qué se le puede pedir a la IA, y
eso último solo si alguien contestaría (`offer`: por líneas todavía no).

**Un aviso cabe en un WhatsApp** (`composeMessage`, 700 caracteres; Iván lo pidió
el 29 de diciembre de 2026). Nombra hasta tres leads por bloque, dice cuántos
faltan y el resto se pide: `listSentAlerts` del asistente lo saca de la bitácora.
Si nadie contestaría (`offer.replies` apagado) van todos, porque un aviso que
viaja queda como enviado. El resumen nombra lo urgente con su asesor. Por líneas,
quien es gerente y también tiene leads recibe un solo mensaje (`mergeDeliveries`).

Lo que el motor lee de cada ajuste (`src/lib/lezgo-ia/`):
- **Antigüedad que vigila** (`watchWindow`, `window.ts`): solo las
  oportunidades creadas en ese periodo —30, 60, 90 (por defecto) o 180 días,
  o todas—, de la más nueva a la más vieja, con el `date` de GHL. Sigue el
  tope de 500 por corrida: Amir Cherit tiene 3,072 abiertas, 687 en 90 días y
  381 en 60. El
  asistente lista ese mismo periodo y dice cuántas quedaron fuera; las lee
  con `incluirAnteriores` solo si la persona lo pide. Buscar por nombre no
  tiene periodo.
- **Recordatorio de visita**: citas de `GET /calendars/events` (una llamada
  por calendario activo; no hay "todas las de la subcuenta") que empiezan
  dentro de 1 h, 3 h o un día. Va al `assignedUserId` de la cita, o al
  gerente. Si GHL no da las citas, la corrida sigue sin ellas.
- **Leads calientes**: lo último del hilo es del lead, tiene menos de un día
  y hay señal —contestó en menos de 10 minutos, o nombra crédito o visita—.
  Son palabras (`hotSignals`), no un modelo. Cuesta una lectura de mensajes
  solo para los que esperan respuesta hoy.
- **Análisis de la cartera**: cada cuánto le toca la pasada completa a la
  subcuenta en el cron (`fullGapMs`): cada hora, cada 4 h o diario. Apagado,
  la completa no corre sola.
- **Canal de aviso**, por persona (`channelFor`): WhatsApp; correo
  (`sendEmail`, mismo contacto, **sin verificar con un envío real**: el
  contacto de pruebas no tiene correo); o "Sin mensaje: solo bitácora", que
  se guarda como `crm`, queda `logged` y cuenta como entregado. El asistente
  solo conversa por WhatsApp.

Los avisos salen por **WhatsApp desde la subcuenta Lezgo Suite** con la app
de GoGHL ("Whatsapp, iMessage and SMS", proveedor "WhatsApp QR"):
`sendWhatsApp()` en `src/lib/ghl/lezgo-suite.ts` manda `type: "SMS"` con
ese `conversationProviderId` y antepone `{WA#2}` (el 442 931 5445). La
etiqueta va siempre: GoGHL recuerda en el tag `wa:` del contacto el último
número usado. `type: "WhatsApp"` es el canal oficial de Meta, otro número.
**Todavía no se le escribe a nadie real**: con `LEZGO_IA_TEST_CONTACT_ID`
todo llega a ese contacto con el destinatario real en el encabezado; sin
ella la corrida es simulada.

**Asistente de Lezgo IA** (`src/lib/lezgo-ia/reply.ts`). La mitad que
conversa: cuando alguien contesta un aviso por WhatsApp, el webhook de la
app OAuth llama a `/api/lezgo-ia/entrada` y un `ToolLoopAgent` responde por
el mismo número. La app está instalada en toda la agencia, así que ahí cae
el `InboundMessage` de **todas** las subcuentas: la ruta descarta en sus
primeras líneas lo que no sea de Lezgo Suite y del contacto de pruebas, con
200 (un no-2xx se reintenta hasta 12 veces) y sin guardar nada. Entra con la
firma de GHL (`X-GHL-Signature`, Ed25519; `src/lib/ghl/webhook-signature.ts`)
o con `LEZGO_IA_WEBHOOK_SECRET`. GHL rota esa llave (la última vez, el 21 de
diciembre de 2026): se le pide por su id, `X-GHL-Signature-Kid`, y no se
escribe a mano salvo como respaldo.
El motor sigue decidiendo con código cuándo avisar; el modelo solo entra
cuando el asesor escribe. Del webhook se usa nada más el id del contacto: la
pregunta se lee de la conversación en GHL. **Solo contesta a los
suplentes y al contacto de pruebas**, que hace de la última persona a la que el motor le escribió (su
subcuenta y su rol salen de la bitácora); al 442 931 5445 también le
escriben clientes. Sus herramientas (`assistant-tools.ts`) son de solo
lectura y nacen atadas a una subcuenta y a un alcance —gerente y admin ven
todo, un usuario según "Qué puede consultar cada rol"—: el modelo no los
elige. Quien ve todo puede pedir los leads de un asesor por su nombre (`asesor`
en `listLeads`); con dos parecidos, pregunta. Respeta "Responder preguntas del asesor". Cada intercambio queda en
`lezgo_ia_notifications` como dos renglones, `question` y `reply`; el de la
pregunta usa el id del mensaje como llave primaria, así un webhook repetido
no contesta dos veces. `getLead` trae las citas del
lead (`GET /contacts/:id/appointments`, con horas locales y sin zona) y aparte lo
que él escribió, que pesa más que lo que supuso el equipo; las llamadas y notas no
las ve. Con `?simular=1` la ruta devuelve la respuesta sin
mandarla ni anotarla.

**Acciones del asistente** (`src/lib/lezgo-ia/actions.ts`). Con
`LEZGO_IA_WRITE_ACTIONS` el asistente puede **escribir en el CRM** —`interna`
solo en la subcuenta propia de Lezgo Suite, que es como está en producción
mientras se prueba; `1` también en las de los clientes—: crear una tarea de seguimiento y marcar una oportunidad como
perdida. Sin la variable es solo lectura, diga lo que diga la configuración.
Con ella manda "Escribir en el CRM" de la subcuenta: "Nunca", "Con
confirmación" o "Sin confirmación". Con confirmación va en dos tiempos y lo
hace cumplir el código, no el modelo: `proposeAction` anota la propuesta y
`executeAction` solo corre si esa propuesta es de un turno **anterior**, o
sea que entre proponer y hacer hubo un mensaje del asesor. Propuestas
(`proposal`) y acciones hechas (`action`) viven en `lezgo_ia_notifications`
con el detalle en JSON; las acciones salen en Conversaciones. Los endpoints
(`PUT /opportunities/:id/status`, `POST /contacts/:id/tasks`) se verificaron
contra la API el 16 de noviembre de 2026 en la subcuenta propia, sobre una
oportunidad de prueba que ya se borró: el estado responde `{ success: true }`
y la tarea acepta `assignedTo`. Lo que no se ha probado es el camino completo
por WhatsApp: asesor pide, asistente propone, asesor confirma.

**Gasto en Anthropic.** Cada respuesta del asistente deja un renglón
`usage` en `lezgo_ia_notifications` con sus tokens y su costo estimado, y la
pestaña Hoy suma todos en "Gasto del asistente", siempre en
USD. Los precios son de lista y están en `src/lib/ai/pricing.ts`: un modelo
que no esté en esa tabla **no se estima** y se declara "sin precio". Es una
estimación —la cifra oficial es la consola de Anthropic— y cuenta desde el
10 de noviembre de 2026: las respuestas anteriores no guardaron sus tokens.
El Copiloto del panel no entra en esa cifra.

**Dónde va Lezgo IA** (23 de diciembre de 2026). Probado de punta a punta
con el número de pruebas: el motor avisa, el webhook de la app OAuth recibe
la respuesta y el asistente contesta consultando el CRM. Publicado con las
acciones prendidas solo en la subcuenta propia
(`LEZGO_IA_WRITE_ACTIONS=interna`). Falta, y depende de decisiones del equipo:
- **Conectar el número en la subcuenta "Lezgo IA"**, anotar su teléfono en la
  línea 1 (cupo de 5, para arrancar con 5 asesores) y mandar una prueba, antes
  de escribirle a un asesor real. Hoy sale del 442 931 5445, el del equipo: el admin de una
  subcuenta suele ser también el contacto del cliente en Lezgo Suite, y el
  asistente contestaría cualquier cosa que ese cliente escriba ahí.
- **Que el asistente les conteste a todos ahí**: `/api/lezgo-ia/entrada` y
  `answerInbound` solo atienden al contacto de pruebas en Lezgo Suite y, en la
  subcuenta Lezgo IA, a los suplentes. Falta reconocer a quien escribe por su contacto (`lezgo_ia_people`) y contestarle
  por su línea. Sin eso, un asesor que responda un aviso no recibe nada.
- Repartir el motor en paralelo antes de activar muchas subcuentas: hoy
  corren una tras otra y solo está activa la propia. Antes hace falta un
  candado por subcuenta (dos corridas encimadas repiten avisos), una cola
  única de salida de WhatsApp y un tope global de llamadas a GHL.
- Confirmar que la firma de GHL sola abre el webhook, para quitar el
  secreto de la URL. Se vio el 25 de noviembre de 2026, pero GHL cambió la
  llave el 21 de diciembre y con la nueva no se ha comprobado. Los logs de Vercel duran poco, así que
  cada pregunta contestada deja un renglón `webhook` en
  `lezgo_ia_notifications` (`status` `signed` o `unsigned`): basta un mensaje
  desde el número de pruebas y leer ese renglón.
- Probar con un envío real el canal de correo y el camino completo de una
  acción por WhatsApp.

**Cron de Lezgo IA.** `/api/lezgo-ia/cron` corre el motor en las
subcuentas activas a las que les toca; entra con `Authorization: Bearer
$CRON_SECRET`. La llaman dos programaciones de Vercel (Schedules, plan
Pro) declaradas en `vercel.json`, desde el 25 de noviembre de 2026; Vercel
manda el header solo, con el `CRON_SECRET` que había **al construir**:
cambiarlo pide volver a publicar. Las dos rutas comparten
`src/lib/lezgo-ia/cron-request.ts` y las dos están fuera del candado. No
cambies el nombre de una programación: renombrarla borra su historial. Para
pausarlas, `vercel schedules disable <nombre>` o el panel de Vercel. Tiene
dos pasadas (`src/lib/lezgo-ia/schedule.ts`):
- `lezgo-ia-rapida`, cada 10 minutos, a `/api/lezgo-ia/cron/rapida`: solo
  oportunidades creadas en el último día, y de ahí lead nuevo sin primer
  contacto, lead caliente y visita por venir. Tiene ruta propia porque la
  documentación no dice si el `path` de una programación acepta `?pasada=`.
- `lezgo-ia-completa`, cada hora al minuto 5, a `/api/lezgo-ia/cron`: todo
  lo demás. A cada subcuenta le toca según su "Análisis de la cartera".
No caben todas las subcuentas en una llamada, así que se reparte
(`run-all.ts`): primero la que lleva más tiempo sin revisarse, y las que no
alcanzan vuelven en `pending` para la siguiente llamada. Cada corrida deja
un renglón `run` en `lezgo_ia_notifications`; de ahí sale a quién le toca.
Una subcuenta no repite la rápida antes de 4 minutos, ni la completa antes
de lo que diga su ajuste (menos 10 minutos de margen).

**Lezgo IA en la subcuenta propia.** La subcuenta Lezgo Suite aparece en
Lezgo IA como "Equipo Lezgo (interna)" aunque no sea de ningún cliente, y
ahí los usuarios del equipo sí cuentan como asesores. Es el lugar para
probar el motor y las acciones del asistente sobre nuestro propio CRM, sin
tocar el de un cliente.

**Modelo.** `src/lib/ai/model.ts` resuelve el modelo por dos caminos: con
`ANTHROPIC_API_KEY` habla directo con Anthropic; sin ella usa el AI Gateway con
el identificador `proveedor/modelo`. Los créditos **gratis** del Gateway no
sirven — devuelven "Free tier users do not have access to this model" incluso
con tarjeta registrada; hay que comprar créditos. El Copiloto y el asistente
de Lezgo IA usan por defecto Claude Sonnet 5.6, que siempre razona. El Copiloto
no manda el razonamiento al navegador (`sendReasoning: false`): ese modelo
rechaza bloques viejos si cambió algo antes de ellos en la conversación.

**Copiloto.** Lee todo el panel con las herramientas de `src/lib/ai/panel-tools.ts`
—clientes con su cuenta, enlaces a Stripe y a subcuentas, ficha completa
(`getClient`), implementaciones, pendientes, facturas, series y la
configuración de Lezgo IA—, siempre a través del repositorio y **solo
lectura**: lo que el panel escribe a Neon lo escribe el equipo desde la
interfaz. Las de GHL eligen token por subcuenta (`ghlFor`): el de Lezgo Suite,
el de la app OAuth, o el de agencia como último recurso. Las instrucciones
llevan el modelo de datos y, en cada llamada, la fecha de México y qué fuentes
están conectadas. Las herramientas de GHL viven en `src/lib/ai/tools.ts` y nunca lanzan:
envuelven el error de GHL en `{ ok: false, error }` para que el modelo pueda
razonar sobre el fallo. Lo destructivo o lo que sale hacia un cliente
(`deleteContact`, `deleteOpportunity`, `sendMessage`) está detrás de
`toolApproval: "user-approval"` en `src/lib/ai/agent.ts`. **Si agregas una
herramienta que borra, cobra o manda mensajes, agrégala también a esa lista.**

**Diseño.** El sistema visual está en `globals.css` y se llama *Pit Wall*: una
consola de telemetría, pero tranquila. Una sola familia (Plus Jakarta Sans)
para todo el texto; JetBrains Mono solo en `code`, `kbd` y `.mono` (IDs,
variables de entorno). Sin texturas de fondo. Reglas que no se rompen:

- Toda cifra usa la clase `.num` (tabular, misma familia que el texto). Las
  columnas de números no deben bailar entre renders.
- Toda cifra de dinero lleva moneda explícita: `money(cents, currency)`. Una
  cifra convertida se declara como tal al pie del instrumento.
- Las etiquetas de instrumento usan `.eyebrow` (12 px, peso medio, sentence
  case; nunca mayúsculas ni tracking).
- El estado nunca se comunica solo con color: `StatusChip` siempre lleva punto
  **y** palabra.
- `SignalMeter` es el instrumento recurrente. Un medidor lleno significa lo
  mismo en la tabla, en la tarjeta y en la ficha.
- Las tarjetas no se anidan. Un `Instrument` sostiene una lectura o una lista.
- Paletas de gráficas: series fijas en orden, nunca cicladas; el juego oscuro se
  eligió y validó por separado, no es un volteo del claro.

**Accesibilidad.** Foco visible, `aria-label` en controles de solo icono,
`prefers-reduced-motion` respetado en `globals.css`, contenido ancho con scroll
propio en lugar de desbordar la página.

## Comandos

```bash
pnpm dev          # servidor de desarrollo
pnpm build        # build de producción
pnpm start        # sirve el build
pnpm typecheck    # tsc --noEmit
pnpm lint         # eslint
pnpm test         # vitest, 57 archivos: Stripe y cobranza, clientes, clientes nuevos, filtros, uso de cuentas, mantenimiento, entregas, pendientes, equipo, Lezgo IA, ritmo de GHL, hora, reintento y sesión
pnpm db:push      # aplica el esquema a Neon — interactivo, necesita TTY
pnpm db:generate  # escribe el SQL de la migración en drizzle/
pnpm db:seed      # carga src/data/demo.ts en Neon — VACÍA las tablas primero
pnpm db:studio    # explorador de Drizzle
```

## Variables de entorno

Ver `.env.example`. Ninguna es obligatoria para arrancar: sin `DATABASE_URL` el
panel sirve datos de ejemplo, y sin `GHL_API_KEY` las herramientas de GHL
devuelven un error explicado en la interfaz.

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | Rama de Neon de **este** proyecto |
| `GHL_API_KEY` | Token de agencia de GoHighLevel |
| `GHL_LOCATION_ID` | Subcuenta por defecto |
| `GHL_LEZGO_SUITE_TOKEN` | Token privado de la subcuenta Lezgo Suite: de ahí salen los clientes |
| `GHL_LEZGO_SUITE_LOCATION_ID` | Subcuenta Lezgo Suite (`uRFrk77agXq9is0a0gkp`) |
| `GHL_OAUTH_CLIENT_ID` / `GHL_OAUTH_CLIENT_SECRET` | App OAuth: tokens por subcuenta (pipelines, oportunidades) |
| `GHL_COMPANY_ID` | Agencia de GHL. Vacía = la del código |
| `ANTHROPIC_API_KEY` | Modelo del copiloto, directo a la API de Anthropic |
| `AI_GATEWAY_API_KEY` | Alternativa: modelo vía Vercel AI Gateway (requiere créditos comprados) |
| `COPILOT_MODEL` | Sobrescribe el modelo por defecto |
| `STRIPE_SECRET_KEY` | Clave de Stripe. Sin ella, facturación sigue en Neon/demo |
| `STRIPE_FX_USD_MXN` | Tipo de cambio USD→MXN para normalizar los KPI |
| `BLOB_READ_WRITE_TOKEN` | Blob privado de las imágenes de las notas. Lo pone Vercel al conectar el store |
| `LEZGO_IA_TEST_CONTACT_ID` | Contacto de Lezgo Suite al que llegan todos los avisos del motor en pruebas. Vacía = simulado |
| `LEZGO_IA_DELIVERY` | `lineas` = los avisos van a cada persona **real** por su línea, desde la subcuenta Lezgo IA. Vacía = al contacto de pruebas |
| `LEZGO_IA_STAND_INS` | Simulación: `subcuenta:persona>quien_recibe`, separadas por coma, con ids de GHL. Vacía = no hay |
| `GHL_LEZGO_IA_LOCATION_ID` / `LEZGO_IA_WHATSAPP_PROVIDER_ID` | Subcuenta Lezgo IA y su proveedor de Message Hub. Vacías = los del código |
| `LEZGO_IA_WEBHOOK_SECRET` | Secreto alterno del webhook de mensajes entrantes (`x-lezgo-ia-secret` o `?secreto=`) y el único que abre `?simular=1`. Vacía = solo entra la firma de GHL |
| `LEZGO_IA_WRITE_ACTIONS` | Deja al asistente crear tareas y marcar perdidos: `interna` solo en la subcuenta Lezgo Suite, `1` en todas. Vacía = solo lectura |
| `CLIENTES_NUEVOS_ALERTAS` | `1` = la alerta de 48 horas le llega de verdad al vendedor. Vacía = solo vista previa |
| `CRON_SECRET` | Secreto de las rutas de cron (Lezgo IA y uso de cuentas): lo mandan las programaciones de Vercel. Vacía = la ruta no corre nada |
| `PANEL_MCP_TOKEN` | Token del MCP del panel (`/api/mcp`), mínimo 32 caracteres. Vacía = la ruta no contesta |
| `PANEL_USER` / `PANEL_PASSWORD` | Candado del panel (`/entrar` + cookie). Sin contraseña en local no pide login |

## Cuidados

- **No tocar otros proyectos de Vercel o Neon.** Este repo está enlazado al
  proyecto de Vercel `panel-interno-lezgo-suite` (equipo
  `isaias-rios-projects`, plan Pro) y **cada push a `main` publica a
  producción** en `panel-interno-lezgo-suite.vercel.app`. Producción usa la
  misma base de Neon que local. Al conectar Neon, usa una rama nueva y
  exclusiva.
- **El panel está detrás de un candado** (`src/proxy.ts`): pantalla
  `/entrar` con `PANEL_USER` y `PANEL_PASSWORD`, y una cookie `httpOnly`
  firmada de 30 días (`src/lib/auth/session.ts`). La llave sale de la
  contraseña: cambiarla cierra todas las sesiones. Sin sesión, las páginas
  redirigen a `/entrar?next=` y las APIs responden 401. La única excepción es
  el `POST` a `/api/lezgo-ia/entrada`, el webhook de GHL, que exige la firma
  de GHL o `LEZGO_IA_WEBHOOK_SECRET`, y el `GET` a `/api/lezgo-ia/cron`,
  `/api/lezgo-ia/cron/rapida`, `/api/lezgo-ia/padron/cron`,
  `/api/clientes/uso/cron`, `/api/clientes/mantenimiento/cron`,
  `/api/clientes-nuevos/cron`, `/api/limpieza/cron` y `/api/equipo/cron`, que exigen
  `CRON_SECRET` (`src/lib/cron-auth.ts`), y `/api/mcp`, que exige
  `PANEL_MCP_TOKEN` (`src/lib/mcp/auth.ts`). En producción, sin `PANEL_PASSWORD` no
  entra nadie. La protección de Vercel del proyecto es la estándar, que **no**
  cubre el dominio de producción: el candado es lo único que lo cierra. No lo
  quites ni lo relajes sin reemplazo.
- Las variables de producción viven en Vercel como sensibles. Si cambias una
  en `.env.local` (p. ej. al regenerar `GHL_OAUTH_CLIENT_SECRET`), cámbiala
  también en Vercel y vuelve a publicar.
- **No ejecutar escrituras contra GoHighLevel** desde herramientas de
  desarrollo o MCP sin pedirlo explícitamente. Leer está bien; crear, editar,
  borrar y enviar mensajes no.
- **No correr `pnpm db:seed` contra una rama con datos reales.** Vacía cada
  tabla antes de llenarla, y la rama de este proyecto ya tiene los clientes
  sincronizados de GHL y sus enlaces de Stripe. Es solo para una rama vacía.
