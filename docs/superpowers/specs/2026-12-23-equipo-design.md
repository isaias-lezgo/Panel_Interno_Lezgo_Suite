# Equipo: qué se trabajó, por persona y por cliente

Fecha: 23 de diciembre de 2026. **Estado: por confirmar.** Isaías pidió avanzar
sin preguntas y con el mejor supuesto; lo asumido está en "Supuestos".

## Para qué

Llegar a la junta de los jueves sabiendo qué se hizo y qué falta, y juntar
ejemplos para detectar trabajo repetitivo. Es interno: no manda nada a clientes
ni escribe en GoHighLevel.

## Fuentes, verificadas el 23 de diciembre de 2026

| Fuente | Quién la lee | Cómo se sabe quién fue | Límite |
|---|---|---|---|
| Pendientes cerrados | El panel | Dueño del pendiente | Quien lo cierra puede no ser quien lo hizo |
| Avances de implementaciones | El panel, al marcar un punto o mover la etapa | Responsable de la implementación | Hoy casi todas están sin responsable: "por confirmar" |
| Citas de Lezgo Suite | El panel, con el token de la subcuenta | `assignedUserId` | Las de JC se quedan en "confirmed": no consta si se dieron |
| Conversaciones de Lezgo Suite | Claude, con `team_conversations` | `userId` del mensaje | De 7 días, 85 salientes traen usuario y unos 380 no: se mandaron desde el celular |
| Notas de Gemini en Drive | Claude, con el conector de Drive | Dueño del documento y asistentes | Solo las de Isaías y las que le comparten |
| Google Calendar | Claude, con el conector | Organizador y asistentes | Se ven los de Isaías, soporte e Iván |
| Granola | Claude, con el conector | Es la cuenta de Isaías | Pocas notas; las de JC e Iván no están |
| Llamadas por WhatsApp y en persona | Nadie | Captura manual | No dejan rastro |

## Caminos

1. **El panel lee lo exacto y Claude lo que hay que interpretar** (elegido).
   Pendientes, avances y citas son código. Conversaciones y notas las resume
   una tarea de Claude por el MCP, con los límites del plan.
2. Todo con el API de Anthropic dentro del panel: gasta créditos y el panel no
   tiene acceso a Drive ni a Calendar.
3. Todo con la tarea de Claude: lo exacto dependería de un modelo sin necesidad.

## Reglas que hace cumplir el código

- **No sale doble.** Cada evidencia tiene una referencia única (`msg:…`, `cita:…`,
  `pendiente:…`) que solo puede ser de una actividad. Si la referencia es nueva
  pero la frase dice casi lo mismo, el mismo día, del mismo cliente y sin
  contradecir a la persona, se junta. Dos sesiones del mismo cliente que empiezan
  con menos de 45 minutos de diferencia son la misma.
- **Lo descartado no regresa.** Descartar no borra: la fila y sus referencias
  quedan, y lo que coincida con ella se ignora.
- **Lo corregido manda.** Un campo que alguien cambió no lo vuelve a tocar una
  fuente automática (`edited`).
- **No se inventa.** Sin persona o sin cliente queda "por confirmar". Una cita
  pasada sin resultado dice "¿se dio?".
- **Un compromiso va como pendiente**, y una fecha futura nunca queda como hecha.
- **Se resume.** Máximo 280 caracteres; `team_conversations` entrega los mensajes
  sin teléfonos, correos, enlaces ni claves, y no se guardan.

## Vista

`/equipo?semana=YYYY-MM-DD` con cuatro pestañas:

- **Semana**: días en renglones, personas en columnas. Filtros por persona,
  cliente y tipo. Arriba, la captura: frase, persona, cliente y Enter.
- **Por cliente**: lo trabajado en la semana y las sesiones del mes. Con más de
  una avisa; no bloquea nada.
- **Resumen del jueves**: de jueves a miércoles, para no perder lo del jueves
  por la tarde y el viernes. Hecho, falta y atorado.
- **Análisis**: 4, 8 o 12 semanas. Tipos más frecuentes, clientes que más piden y
  tareas que se repiten 3 veces o más, con sus ejemplos.

## Mejora continua

Cada corrección, descarte o unión deja una fila en `team_activity_changes` con el
antes y el después. `team_examples` las entrega por lote. Nada cambia sus reglas
solo: la instrucción de la tarea la cambia una persona.

## Supuestos

1. El equipo son Juan Carlos e Isaías. Iván salió el 28 de diciembre de 2026 por
   decisión de Isaías; sigue en Pendientes (`LEFT_OUT` en `people.ts`). Mauricio
   Alanis tuvo 9 demos y 24 mensajes, pero parece ventas: no entra. Se agrega en
   `src/lib/team/people.ts`.
2. Pendientes y avances se ven al momento; citas, a las 3:30 am y con el botón
   "Actualizar citas"; conversaciones y videollamadas, una vez al día a las 4:30 am.
3. Todos ven y corrigen lo de todos. El panel tiene una sola contraseña, así que
   no sabe quién corrigió.
4. La junta es el jueves a las 11:00.
5. Se incluye el trabajo con prospectos y el interno.

## Lo que no hace

No mide horas ni productividad, no compara personas y no avisa a nadie por mensaje.
