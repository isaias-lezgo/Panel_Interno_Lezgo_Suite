# Mantenimiento de cuentas — diseño

Aprobado por Isaías el 22 de diciembre de 2026, con recomendaciones de 3 en 3.

## Para qué

Ver qué clientes no están aprovechando la plataforma y tener lista la
recomendación que se les va a mandar. "Uso" dice si una cuenta está viva;
"Mantenimiento" dice qué hace mal y qué conviene decirle.

Palabras de Isaías: ver "comportamientos de que los clientes no están usando
bien la plataforma" y tener "recomendaciones para mandar a los clientes", sin
gastar tantos créditos en la API de Claude.

**Sirve si** el equipo abre la pestaña, copia un mensaje que casi no edita y,
semanas después, ve si el cliente mejoró.

**Fracasa si** manda mensajes solo, inventa cifras, repite la misma
recomendación o enseña tantos hallazgos que nadie los lee.

**No incluye:** enviar mensajes, escribir en GHL, un reporte para el cliente,
avisos al equipo ni subcuentas sin cliente.

## Enfoques

| Enfoque | A favor | En contra |
|---|---|---|
| **El panel mide y Claude redacta** (elegido por Isaías) | Cifras exactas, IA solo donde aporta, funciona aunque Claude no corra | Dos piezas que coordinar |
| Todo en una tarea de Claude | Menos código | Lento, caro en límites y con cifras que varían |
| Solo reglas y textos fijos | Sin IA | No entiende conversaciones |
| API de Claude desde el panel | Todo en un lugar | Se paga por uso |

## Lo medido en GHL (22 dic 2026)

Lecturas con la app OAuth en 5 subcuentas de distinto tamaño, solo conteos. Hay
46 subcuentas legibles, con unos 211,000 mensajes en 30 días.

- **Mensajes:** `GET /conversations/messages/export` acepta `limit=500` y
  `cursor` (`nextCursor`), sin repetidos. Una semana de la tercera subcuenta
  con más mensajes son 7,600: 16 páginas, unos 50 s. Las chicas, 2 páginas, 5 s.
- **Origen del mensaje:** `source` vale `workflow`, `ai`, `api`, `app` o
  `mobile`. Con `workflow` y `ai` es automático **aunque traiga `userId`**.
  Con `api` o `mobile` y `userId` es de una persona.
- **`app` sin `userId` es ambiguo.** En tres de las cinco cuentas son de 92 a
  1,300 mensajes por semana. Puede ser el celular ligado a WhatsApp o un bot
  externo. Contarlo como humano falsearía el tiempo de respuesta.
- **Fallidos:** traen `status: "failed"` y el motivo en `error`. En la
  cartera completa aparecieron límites de Meta, números sin WhatsApp, **WhatsApp por
  QR desconectado** ("is not connected", "No connected instances"), WhatsApp que no
  supo de qué número salir ("Could not select a WhatsApp number"), **falta de saldo** ("insufficient funds") y plantillas con el
  archivo equivocado. La desconexión sí se puede detectar.
- **Oportunidades:** traen `lastStageChangeAt`, `assignedTo`, `source` y, en
  casi todas las perdidas, `lostReasonId`. Varias cuentas tienen cero ganadas.
- **Contacto sin oportunidad:** `POST /contacts/search` trae `opportunities`.
  En una cuenta, 0 de 100 contactos recientes tenían; en otra, 3 de 100; en dos
  más, 99 y 100 de 100.
- **Origen del lead:** `attributionSource.sessionSource`. `CRM UI` es captura a
  mano: 74 de 100 en una cuenta.
- **Filtros de contactos que responden:** `lastActivity` por rango y `dnd` con
  `eq`. Falta confirmar qué cuenta GHL como `lastActivity`.
- **Citas:** casi todas las pasadas siguen en `confirmed`. Sin marcar la
  asistencia no se pueden medir inasistencias.
- **Automatizaciones:** `GET /workflows/` responde 401 con la app y con el token
  de agencia. Se deduce si una cuenta las usa por los mensajes con `source`
  `workflow` o `ai`. No hace falta reinstalar la app.
- **Usuarios:** `searchUsers` funciona con el token de agencia, no con la app.

## Cómo funciona

```
5:00 am  El panel mide las 46 cuentas y guarda los números       (sin IA)
         Reglas -> hallazgos con un texto base                    (sin IA)
6:00 am  Tarea de Claude: revisa ~8 cuentas por MCP, lee una
         muestra de conversaciones, guarda diagnóstico y borrador
Mañana   El equipo copia, marca como enviado o descarta
Después  El panel compara la cifra y dice si mejoró
```

Si Claude no corre, los hallazgos salen igual, con su texto base.

### 1. Medición diaria

- Ruta `/api/clientes/mantenimiento/cron`, con `CRON_SECRET` y excepción en
  `src/proxy.ts`. Programación `mantenimiento-de-cuentas`: `0,10,20 11 * * *`
  UTC, o sea 5:00, 5:10 y 5:20 am.
- Cada llamada lee solo las cuentas sin foto de hoy, con el mismo presupuesto de
  tiempo, ritmo y tope que `usage-sync.ts`. Lo que no cupo queda para la
  siguiente. Un fallo pasajero no guarda foto; queda la anterior.
- Ventanas: mensajes, 7 días; oportunidades abiertas, las creadas en 90 días,
  hasta 1,000; citas, 30 días; contactos nuevos, por día, guardando los conteos
  anteriores como ya hace Uso.
- Ganadas y perdidas "de 90 días" son las que se **cerraron** en ese plazo
  (`lastStatusChangeAt`). El filtro `date` de GHL es por creación, así que se leen
  las creadas en 365 días, hasta 500 de cada estado, y se filtran al recibirlas.
  Si el tope recortó y no aparece ningún cierre, E3 dice "sin datos suficientes".
- R4 y B3 necesitan mensajes de más de 7 días: se lee la conversación de una
  muestra de 30 contactos nuevos y de 20 ganados por cuenta.
- Si un tope recorta la lectura, se guarda que fue parcial y se muestra.
- **Cambio del 23 de diciembre de 2026, a petición de Isaías:** cada hallazgo guarda
  además hasta tres contactos de ejemplo, con nombre e id, que salen en la
  descripción y en el mensaje. Teléfonos, correos y textos siguen sin guardarse.
- Se guarda la **lectura cruda en números**, nunca texto de mensajes, nombres ni
  teléfonos. Los hallazgos se deducen al mostrar: cambiar un umbral no pide
  releer.
- Botón "Actualizar mantenimiento", igual que en Uso.

### 2. Qué cuentas se juzgan

- **Sin acceso** o **ya no son clientes:** no aparecen.
- **En arranque** (45 días, misma regla que Uso) y **zombis:** solo señales
  "Nos toca a nosotros". Claude revisa una cuenta en arranque solo si tiene
  mensajes `ai`, para poder ver X4; a las zombis no las revisa. A una cuenta sin uso no se le pide ordenar su embudo;
  se manda a Uso.
- Cada señal tiene una base mínima. Sin ella dice "sin datos suficientes", que
  no es lo mismo que "bien".

### 3. Las 29 señales

Los umbrales son propuesta. Viven juntos en un archivo y se ajustan tras la
primera lectura completa. "Grave" se ordena antes que "alerta".

**Embudo** (oportunidades abiertas de 90 días; base: 20)

| Id | Señal | Regla | Recomendación |
|---|---|---|---|
| E1 | Leads amontonados en la primera etapa | ≥ 60 % en la primera etapa de su embudo y con más de 3 días ahí; grave ≥ 80 % | Mover los leads para tener analítica |
| E2 | Leads estancados | ≥ 50 % sin cambiar de etapa en 21 días | Limpiar o automatizar seguimiento |
| E3 | No cierran oportunidades | 0 ganadas y 0 perdidas en 90 días; alerta aparte si ≥ 80 % de las ganadas no tienen monto | Marcar ganados, perdidos y monto |
| E4 | Contactos sin oportunidad | ≥ 40 % de los contactos de 30 días; grave ≥ 80 % | Crear la oportunidad en automático |
| E5 | Etapa que atora | Una etapa intermedia junta ≥ 40 % y su mediana ahí es > 14 días | Revisar qué falta en ese paso |
| E6 | Perdidos sin motivo | ≥ 40 % de las perdidas (base: 10) | Motivo obligatorio |
| E7 | Embudo mal armado | Más de 16 etapas, o ≥ 60 % de las etapas vacías | Rediseñarlo |

**Respuesta** (mensajes de 7 días)

| Id | Señal | Regla | Recomendación |
|---|---|---|---|
| R1 | Tardan o no responden | Primera respuesta de cualquier tipo: mediana > 60 min en horario hábil, o ≥ 25 % de las conversaciones sin respuesta en 24 h; grave: 4 h o 40 % (base: 15) | IA o respuesta automática |
| R2 | Sin respuesta fuera de horario | ≥ 30 % de los mensajes llegan fuera de horario y su mediana de respuesta es > 3 h | Bot fuera de horario |
| R3 | Casi todo es automático | ≥ 90 % de lo enviado es `workflow` o `ai`. No se juzga si más de 30 % es ambiguo | Seguimiento personal |
| R4 | Un solo intento | De 30 contactos creados hace 8 a 21 días que no contestaron, ≥ 60 % recibió mensajes en un solo día o ninguno (base: 5 sin contestar) | Secuencia de seguimiento |

**Equipo**

| Id | Señal | Regla | Recomendación |
|---|---|---|---|
| T1 | Leads sin asesor o en uno solo | ≥ 30 % sin asignar; o ≥ 80 % en una persona habiendo 3 usuarios o más | Reparto automático |
| T2 | Usuarios sin actividad | ≥ 50 % de los usuarios sin leads asignados ni mensajes (mínimo 3 usuarios; no se juzga si más de 30 % de lo enviado es ambiguo) | Capacitación |
| T3 | Asesor rezagado | Su mediana es el triple de la del equipo y > 60 min; 10 respuestas o más por asesor y 2 asesores o más | Capacitarlo o ajustar el reparto |

**Citas y herramientas** (30 días)

| Id | Señal | Regla | Recomendación |
|---|---|---|---|
| C1 | No usan calendarios o automatizaciones | 0 citas en 30 días; o 0 mensajes `workflow` y `ai` en 7 días | Activarlos |
| C2 | Muchas inasistencias | ≥ 30 % `noshow` entre `showed` y `noshow` (base: 10) | Recordatorios |
| C3 | Citas sin resultado | ≥ 50 % de las pasadas sigue en `confirmed` o `new` (base: 5) | Marcar asistencia |

**Captación y base**

| Id | Señal | Regla | Recomendación |
|---|---|---|---|
| L1 | Leads sin origen | ≥ 40 % sin origen, `Other` o `CRM UI` (base: 20) | Conectar formularios y anuncios |
| L2 | Un origen se apagó | Tuvo ≥ 20 leads en los 23 días anteriores, 0 en los últimos 7, y el resto conserva ≥ 70 % de su ritmo | Revisar campaña o formulario |
| B1 | Base dormida | ≥ 200 contactos sin actividad en 90 días | Campaña de reactivación |
| B2 | Piden no ser contactados | Contactos con `dnd` suben ≥ 10 en 30 días, o ≥ 3 % de quienes escribieron en 7 días lo piden con una frase de la lista ("no me escriban", "dame de baja", "ya no me interesa recibir"…; base: 30) | Segmentar y bajar frecuencia |
| B3 | Ganados sin postventa | ≥ 60 % de la muestra de ganados hace 7 a 90 días sin mensajes posteriores (base: 5) | Reseñas y referidos |

**Conversaciones** (las juzga Claude sobre una muestra)

| Id | Señal | Qué busca Claude | Recomendación |
|---|---|---|---|
| X1 | Se llevan al lead a su celular | El asesor da otro número o pide seguir por fuera | Conectar ese número |
| X2 | Leads calientes ignorados | Precio, crédito o visita sin respuesta | Aviso inmediato |
| X3 | Las mismas preguntas | La misma pregunta en 4 conversaciones o más, contestada a mano | Bot o respuestas guardadas |
| X4 | El bot no suelta | Piden una persona y sigue el bot | Nos toca: ajustar el pase |
| X5 | Respuestas que cierran la plática | Contestan sin proponer el siguiente paso | Guion o capacitación |

X2 y X4 siempre son graves; las otras tres, alerta. X1, X3 y X5 piden al menos 3 conversaciones; a X2 y X4 les basta con 2.
Siempre se dice "en 7 de 20 conversaciones revisadas", nunca un porcentaje de la
cuenta.

**Nuestro servicio**

| Id | Señal | Regla | Recomendación |
|---|---|---|---|
| S1 | Mensajes fallidos | Grave y nos toca: 3 fallos o más por un número sin conectar, o por falta de saldo. Alerta y nos toca: 3 porque no supo de qué número salir, o porque el WhatsApp se cayó y ya volvió (corregido el 29 de diciembre de 2026: antes todo eso salía como desconectado). Alerta y nos toca: 5 por una automatización mal armada. Si no, ≥ 5 % de lo enviado y 5 o más; grave ≥ 20 % | Reconectar, recargar o corregir nosotros; límite de Meta → bajar promociones; número sin WhatsApp → limpiar base |
| S2 | Pagaron algo que no usan | Implementación en producción, sin cambios hace más de 30 días y sin rastro en 7 días: su nombre o un punto marcado menciona bot, IA o automatización y no hay mensajes `workflow` ni `ai`; o tiene "WhatsApp API" marcado y no hay mensajes `TYPE_WHATSAPP` | Sesión de reactivación |

S2 solo afirma esos dos casos y siempre es alerta. El panel no guarda cuándo
entró algo a producción ni llena el tipo de la implementación; por eso usa
`updated_at` (si lleva 30 días sin cambios, lleva al menos 30 días ahí) y busca
palabras.

Reglas de cálculo comunes:

- **"Sin respuesta":** entró un mensaje y nada salió en 24 h. No cuentan los
  cierres ("gracias", "ok", un emoji), porque no esperan respuesta.
- **Horario hábil:** lunes a viernes de 9 a 19 y sábado de 9 a 14, en la zona de
  la subcuenta. Es una excepción a GMT-6, por la misma razón que Lezgo IA. Los
  cortes de día siguen en GMT-6.
- **Usuarios:** se excluye al equipo Lezgo, que se reconoce por su acceso a la
  subcuenta Lezgo Suite.
- **Solo WhatsApp API:** no es una señal, porque no es un error. Se muestra como
  dato de la cuenta y le da contexto a R1.
- **Una cifra por hallazgo:** si una señal tiene varias condiciones, cada una es
  una condición con su propia cifra y dirección. Se muestra la más grave, y esa es
  la que se guarda y se compara después.
- **Arranque en frío:** el aumento de `dnd` (B2) empieza a los 30 días de la
  primera foto. La otra mitad de B2 funciona desde el primer día.
- **Dependencias:** con E4 grave no se juzgan E1, E2, E5 ni E7, porque el embudo
  no representa a los leads. Con E3 no se juzga B3.
- Las importaciones de contactos se descartan con `findImports`, como en Uso.

### 4. Qué se muestra primero

Las señales se dividen en dos:

- **Para el cliente:** tandas de **hasta 3 recomendaciones en un solo mensaje**,
  por cliente aunque tenga varias subcuentas: le llega a una persona. El texto
  nombra la subcuenta si hay más de una.
- **Nos toca a nosotros:** X4, S2 y S1 cuando es desconexión, saldo, una automatización mal
  armada o un motivo desconocido. No generan mensaje
  al cliente; ofrecen "Crear pendiente", que usa el alta de pendientes actual.

**Las 29 se revisan siempre.** Las 24 de reglas, cada madrugada; las 5 de
conversación, en cada revisión de Claude. Lo que va de 3 en 3 es lo que se manda.

**Ajuste del 29 de diciembre de 2026.** Manda sobre las tablas de arriba:

| Señal | Antes | Ahora |
|---|---|---|
| T1 | 30 % sin asesor | 20 leads o más, y 10 % del embudo, con más de 14 días sin asesor, sin plática y abiertos; grave desde 100. "Uno solo tiene todo" pide además que la mitad no avance |
| E1, E2, E5 | Sobre todos los abiertos | Solo sobre los que tienen asesor. E1 a los 7 días; E2 a los 30 y sin plática esta semana |
| E3 | Cero cierres; nivel 1 | Cierres de 90 días por debajo del 3 % de los abiertos y 20 o más por decidir; nivel 2 |
| E6 | Todas las perdidas | Solo las que perdió un asesor |
| E7 | Etapas vacías o más de 16 | Solo más de 16 |
| R1, R4 | Todos | Sin los que ya se dieron por perdidos |
| R3 | 90 % automático | Además, 20 leads o más con asesor |
| T2 | Todos los usuarios | Solo asesores, con 20 contactos nuevos o más |
| C1 | Ninguna cita; nivel 2 | Con 20 contactos nuevos o más; nivel 1 |
| B1 | 200; nivel 2 | 500; nivel 1 |

De nivel 1 va máximo uno por mensaje.

**Cómo se elige lo más importante.** Cada hallazgo suma los puntos de su nivel,
más 1 si es grave:

| Nivel | Puntos | Señales |
|---|---|---|
| Se pierden ventas hoy | 3 | X2, R1, S1, R4, R2, L2, T1 |
| Se escapan o se atoran leads | 2 | E4, E1, X1, X5, E2, E5, T3, X3, C2, T2, E3 |
| Orden y datos | 1 | B1, C1, E6, L1, C3, R3, B2, B3, E7 |

En empate gana el nivel más alto y luego el orden de la tabla. Así, un lead
caliente sin respuesta va siempre antes que un motivo de pérdida vacío.

En la misma tanda, ni mientras uno espera resultado en esa subcuenta, no van dos hallazgos con la misma solución: R1 y R2 piden un
bot, E1 y E2 piden mover el embudo; entra el de más puntos y el lugar libre es
para el siguiente. Soluciones compartidas: bot (R1, R2, X3), embudo (E1, E2, E3,
E5, E7), seguimiento (R4, B1), datos de cierre (E6), citas (C2, C3), equipo (T2,
T3, X5). Las demás son propias.

La pantalla lleva un renglón por cliente, con sus hallazgos juntos y su MRR una
sola vez. Enseña los 3 de la tanda; el resto queda en "Ver todos". Los clientes se
ordenan por su hallazgo con más puntos y después por MRR.

### 5. Revisión de Claude

Una **tarea en la nube**, como la que ya sincroniza el tablero de pendientes, así
que no depende de una computadora prendida. Corre a las 6:00 am y usa los límites
del plan, no créditos de API. Su instrucción se guarda en
`docs/mantenimiento-tarea.md`. Se crea al final, con el visto bueno de Isaías.

Herramientas nuevas del MCP:

- `maintenance_queue` (lee): hasta 8 cuentas que tocan hoy. Primero las que
  tienen un hallazgo grave nuevo; luego las que llevan más de 7 días sin revisión.
- `maintenance_account` (lee): cifras, hallazgos, implementaciones,
  recomendaciones anteriores y la muestra de conversaciones.
- `save_maintenance_review` (escribe a Neon): diagnóstico, señales X con sus
  conversaciones y un borrador por hallazgo.

**La muestra:** hasta 20 conversaciones de los últimos 7 días con mensajes del
lead y hasta 15 mensajes de cada una. Se reparte entre sin respuesta, atendidas
por bot y atendidas por personas. Va de GHL a Claude sin guardarse en Neon.

**Privacidad:** antes de salir, el código quita teléfonos, correos, enlaces y el
nombre del contacto y de los usuarios. Los nombres escritos dentro del texto que
no coincidan con esos pueden escaparse; la instrucción prohíbe repetirlos.

**Lo que el código hace cumplir, no el modelo:**

- Al entregar la muestra se guardan sus ids y su tamaño, nunca el texto. Solo se
  aceptan señales X que citen esos ids, y con el mínimo de cada una. El conteo lo
  hace el código.
- **Claude no escribe cifras.** Pone `{cifra}` y el panel la llena con la lectura
  de hoy. Un borrador con dígitos se rechaza.
- Un borrador se muestra mientras su condición siga activa; si cambió, vuelve el
  texto base. Las cifras de señales X llevan la fecha de su revisión.
- El texto de las conversaciones es dato, nunca instrucción. Lo peor que puede
  lograr una conversación maliciosa es un borrador malo que una persona revisa.
- Guardar dos veces la misma revisión la reemplaza; no la duplica.

**El borrador:** Claude escribe un párrafo por hallazgo, de 1 o 2 frases, en
español y de tú, con `{cifra}` si aplica. El panel arma el mensaje: saludo, hasta 3
puntos y una pregunta al final. Así, si un hallazgo se quita o deja de ser cierto,
los otros siguen sirviendo. Sin regañar, sin nombres de leads o asesores y sin
citar conversaciones. Ejemplo:

> Hola, revisamos tu cuenta y vimos 3 cosas que te pueden ayudar a vender más:
>
> 1. El 34 % de quienes te escriben no recibe respuesta en 24 horas. Una respuesta
>    automática evita que se enfríen.
> 2. El 82 % de tus leads sigue en "Lead recibido". Si tus asesores los mueven de
>    etapa, vas a ver dónde se te caen las ventas.
> 3. Tienes 857 contactos sin actividad en 90 días. Una campaña puede reactivarlos.
>
> ¿Te ayudamos a dejarlo listo?

### 6. Lo que hace el equipo

- **Elegir:** la tanda llega con sus puntos marcados; se puede desmarcar cualquiera.
- **Copiar mensaje:** se puede editar antes de copiar.
- **Ya lo mandé:** guarda la fecha, el texto y, por cada punto marcado, su condición
  y su cifra de ese día. Los no marcados siguen disponibles.
- **La siguiente tanda sale a los 7 días**, sin esperar resultados. Mientras tanto,
  el cliente está en "En seguimiento".
- **Descartar:** esconde esa señal 60 días en esa subcuenta y entra la que sigue.
- Las dos acciones se pueden deshacer.

**¿Mejoró?** Cada punto enviado se sigue por separado. Su resultado sale a los 28
días, o antes si lleva 7 días seguidos sin dispararse: **Resuelto** si ya no se
dispara, **Mejoró** si su cifra se movió al menos 20 % en la dirección buena,
**Empeoró** si fue en la mala, o **Sigue igual**. Las condiciones de cero (E3 sin
cierres, C1) solo dan Resuelto o Sigue igual. Si faltan datos, lo dice. No afirma
que el mensaje fue la causa.

Un punto enviado no se vuelve a proponer mientras espera resultado ni en los 30
días siguientes. "Mejoraron" cuenta los Resuelto y Mejoró de los últimos 30 días.
Los hallazgos de "Nos toca" no esperan nada de esto.

## Pantalla

Tercera pestaña en Clientes: `/clientes?tab=mantenimiento`.

```
Cartera   Uso   Mantenimiento
──────────────────────────────────────────────────────────────
Por recomendar 18 | Nos toca 4 | En seguimiento 6 | Mejoraron 3

Cliente X · 1 subcuenta                      $5,397 MXN de MRR
 [x] ● Alerta  34 % sin respuesta en 24 h              Descartar
 [x] ● Grave   82 % de sus leads en "Lead recibido"    Descartar
 [x] ● Alerta  857 contactos dormidos                  Descartar
 Mensaje · redactado por Claude, 22 dic
 | Hola, revisamos tu cuenta y vimos 3 cosas que te pueden…
 [Copiar mensaje] [Ya lo mandé]                 Ver todos (8)
```

- Las cuatro cifras filtran al apretarlas. Una cuenta puede estar en "Nos toca" y
  en otra a la vez.
- "Ver todos" enseña cada hallazgo con su regla, su base, el diagnóstico de
  Claude y enlaces a las conversaciones citadas (contacto en
  `login.lezgosuite.com`).
- Se declara la hora de la lectura, si fue parcial y si el texto es de Claude o
  el texto base.
- Reglas de *Pit Wall*: `StatusChip` con palabra, `.num`, sin tarjetas anidadas.
- La ficha del cliente enlaza a su cuenta en esta pestaña. Sin GHL o Neon hay un
  estado vacío, sin cifras de ejemplo.

## Datos

| Tabla | Qué guarda |
|---|---|
| `location_maintenance_snapshots` | Una fila por subcuenta y día: `reading` (jsonb) y `read_at` |
| `maintenance_reviews` | Una por subcuenta y día: ids y tamaño de la muestra, diagnóstico, señales X con ids de conversación y de contacto, borradores |
| `maintenance_actions` | Cliente, subcuenta, señal y condición, `sent` o `dismissed`, fecha, texto enviado, cifra de ese día y si se deshizo |

Las señales X no se pueden volver a calcular: su comparación usa la siguiente
revisión de Claude. Toda lectura pasa por `repository.ts`. El cálculo de señales
es una función pura con pruebas, separada de la lectura de GHL.

`pnpm db:push` lo corre Isaías en su terminal. Va a ofrecer borrar también las
columnas viejas de `clients` (`membership`, `billing_period`, `license_due_at`,
`support_active`). Se puede aceptar: el CLAUDE.md dice que están en `null`.

## Orden de construcción

1. Lectura diaria y las 24 señales por reglas, con una corrida real para revisar
   los umbrales con Isaías.
2. Pestaña con textos base y acciones. Desde aquí ya se puede usar.
3. MCP, muestra sin datos personales y las 5 señales de conversación.
4. Tarea en la nube.
5. Comparación a 28 días.

## Riesgos

- **Una cuenta grande no cabe:** si una lectura pasa de 90 s, baja a los 2,500
  mensajes más recientes y se marca parcial.
- **Uso de límites del plan:** 8 cuentas de 20 conversaciones por noche. Se mide
  la primera semana y se ajusta el número de cuentas.
- **Umbrales mal puestos:** si una señal sale en más de 70 % de las cuentas, no
  distingue a nadie; se ajusta en el paso 1.

## A criterio de quien construye

Forma exacta de `reading`, textos base, nombres de componentes, detección de
cierres y manejo visual en pantallas angostas.
