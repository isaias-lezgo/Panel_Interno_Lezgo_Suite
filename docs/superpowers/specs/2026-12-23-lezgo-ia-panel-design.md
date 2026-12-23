# Lezgo IA: la vista del equipo que la opera

Aprobado por Isaías el 23 de diciembre de 2026.

## Por qué

Lezgo IA es para asesores y gerentes que no quieren saber de CRM: la IA es
proactiva y vive en su WhatsApp. **Este panel no es para ellos.** Es para quien
construye y opera Lezgo IA y necesita saber si funciona. La vista anterior
listaba 340 asesores por leads abiertos, que no contesta nada de eso, y decía
que la IA "no corre en ninguna subcuenta" mientras hacía 168 corridas al día.

Lo que se encontró en la bitácora: cada revisión completa detectaba entre 5 y
20 avisos y casi nunca mandaba uno. El motor calculaba el motivo y lo tiraba.
Tampoco anotaba las corridas que fallan.

## Qué contesta cada pestaña

- **Hoy** — ¿funciona?, ¿qué arreglo?, ¿qué hizo la IA y sirvió?
- **Equipos** — por subcuenta, su gerencia y sus asesores: qué recibió cada
  quien y qué atendió. Abajo, qué le falta a cada subcuenta para activarse.
- **Conversaciones** — un chat por persona con lo que la IA le dijo, lo que
  contestó, lo que la IA hizo en el CRM y si el lead se atendió.
- **Configuración** — subcuentas, y personas y líneas.

## Lo que el motor guarda de más

Sin cambiar el esquema: todo son renglones de `lezgo_ia_notifications`.

- El renglón `run` lleva cuántos avisos no salieron y por qué, y de quién eran
  los que se perdieron por tener los avisos apagados (solo ids).
- Una corrida que falla deja un renglón `run` con `status = "failed"` y llave
  `fail:<pasada>`. La llave es otra a propósito: `run:<pasada>` decide a quién
  le toca, y una falla no debe retrasar el reintento.
- `outcome`: un aviso enviado cuyo lead se atendió después. Comparte `run_id` y
  destinatario con el aviso.

**Atendido** = después del aviso hubo un mensaje de salida, la oportunidad
cambió de etapa o se cerró. Un mensaje automático también cuenta; la vista lo
dice. Se busca durante 14 días.

## Reglas

- Lo que el motor detecta se repite en cada corrida: no se suma. "Ahora" es la
  última revisión completa de cada subcuenta; lo enviado, contestado y atendido
  son 7 días.
- Nada se afirma sin dato. Una corrida anterior a este cambio no trae motivos y
  se dice; a nadie se le marca "no atiende" antes de que exista medición.
- La vista solo lee. Los botones llevan a donde se arregla.

## Alternativas descartadas

- Reacomodar la vista anterior: seguiría sin decir por qué no avisa.
- Un panel para gerentes y asesores: ellos viven en WhatsApp.

## Lo que se sumó al construirlo

- El aviso al gerente con recomendación (`teamFollowUp`): qué asesor no da
  seguimiento y qué pedirle.
- El ensayo: ver los mensajes tal cual, sin mandar ni anotar nada.
- Cada aviso dice el siguiente paso, y el asistente redacta el mensaje para que
  la persona lo mande.

## Fuera de esto

Que el asistente conteste por las líneas a los asesores reales.
