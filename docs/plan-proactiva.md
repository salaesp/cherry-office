# Plan: una secretaría proactiva (ideas de Claude Duet)

> Estado: etapas 1 a 5 hechas (2026-12-11), con lo que queda afuera anotado en cada una («Hecho:» / «Falta:»). Decisiones del usuario del 2026-12-10 y del 2026-12-11 al final («Decidido»). Sale de comparar la oficina con Claude Duet (Anthropic, lanzado el 2026-10-21 y sin
> lista de espera desde el 2026-12-10) y con los otros agentes proactivos del momento (Meta Muse, OpenAI dots, Gemini
> Daily Brief, Copilot en Outlook, Superhuman), más lo que dice la investigación sobre cuándo conviene interrumpir.
> Fuentes al final.

## En pocas palabras
Hoy la secretaría **lee, anota y cuenta**. Duet **lee, adelanta el trabajo y te trae la decisión ya armada**. Al
salto de una cosa a la otra le falta poco: la oficina ya tiene revisiones periódicas, memoria por temas y personas,
propuestas con juez, «Deshacer» y avisos al celular. Lo que no tiene es esto:

| Falta | Hoy, en el código |
|---|---|
| Avisar en el momento justo | Un URGENTE espera 40 s–2 min como cualquier aviso (canal `entregas`, prioridad normal) y en las horas de silencio del celular **se pierde**, no se demora (`push.ts`, `enSilencio` después de vaciar la tanda). No se mira si estás usando la app |
| Lo que quedó sin respuesta | Un tema «trabado» es solo uno con más de 5 días sin movimiento o con la fecha pasada (`secretaria-memoria.ts`), y aparece solo en el reporte. Nada detecta «le preguntaste a Juan y no contestó» ni «Mamá te preguntó y no le contestaste». Un chat donde solo escribiste vos ni siquiera arranca una revisión (`whatsapp.ts` cuenta solo `propio=0`) |
| Respuestas preparadas | Ninguna. Gmail se asigna solo para leer, WhatsApp solo tiene herramientas de leer y las consignas prohíben escribirle a nadie (`secretaria.ts`) |
| Preparar el día | El Parte del día se arma solo cuando lo abrís. No hay resumen de la mañana a una hora. Nada pasa antes de un evento: la agenda (`agenda.json`) es una copia, sin reloj |
| Hacer antes de que le pidas | Desde una revisión solo se proponen eventos del calendario y completar una Google Task. Delegar en otro agente, crear tareas o cargar un gasto queda como texto en «Para hacer». El reporte no puede proponer nada |
| Aprender de lo que no te sirvió | «No era urgente» existe. Descartar una propuesta no lleva motivo (`gobierno.ts`) y no hay «no me sirvió» en los avisos ni en el reporte |
| Decir de dónde salió | Los renglones del reporte son texto («**quién** · fuente · HH:MM — qué»). Las propuestas traen la cita, pero sin enlace al mensaje o al mail |

## Lo que hace Duet (lo que importa para acá)
- **Revisa cada algunas horas**, no todo el tiempo: el costo sale del límite semanal del plan. Desde el 2026-12-10
  pregunta un tercio menos antes de ponerse con mail, calendario y documentos, y cuando pide una decisión **trae su
  recomendación**.
- **Resumen de la mañana**: prioridades, lo que pasó a la noche, la preparación de cada reunión (qué leer, lo último
  que se habló, quién va) y, a veces, primeros pasos ya hechos (respuestas en borrador).
- **Avisos a media mañana** de lo que corre prisa, aunque no te hayan nombrado.
- **Compromisos**: si dijiste que ibas a mandar algo y no lo mandaste, te lo recuerda y te deja el borrador.
  Sigue los hilos que se enfriaron.
- **Choques de agenda**: los ve antes y ofrece moverlos.
- **Espera una pausa** antes de avisar y elige mejor el momento.
- **Reglas fijas** («Ajustes › Rules»): le decís una vez qué puede hacer sin preguntar. Sin preguntar ya hace lo chico,
  como guardar un borrador de mail o crear un evento sin invitados. Siempre pregunta antes de mandar, pagar o borrar,
  y muestra el destinatario y el texto exactos.
- **Tarjeta de aprobación con recomendación** y «Permitir una vez». Si no contestás, sigue con el resto y vuelve después.
- **Pide permiso antes de aprender cómo escribís.**
- **Un control de datos sensibles** revisa cada mensaje antes de mandarlo: lo que nunca se comparte (claves, tarjetas,
  documentos) y lo que necesita tu permiso (salud, plata).
- **«Pausar todo»**: frena el resumen, las revisiones y lo programado sin borrar nada.

De los demás:
- **OpenAI dots**: la investigación en segundo plano solo puede leer; actuar va por otro camino, con reglas por acción
  (permitir, preguntar, bloquear) y un registro de lo que hizo.
- **Meta Muse**: después de trabajar solo, decide si lo que encontró merece un aviso. Vos subís o bajás cuánto te escribe.
- **Gemini Daily Brief**: cada renglón muestra de qué mail o evento salió, y lo que marcás como útil o no cambia el
  próximo.
- **Superhuman y Gmail**: «no te contestó» (la IA decide si tu último mensaje esperaba respuesta) y «te olvidaste de
  contestar», con el seguimiento ya escrito en tu tono.
- **ChatGPT Pulse** (un muro de tarjetas cada mañana) se dio de baja en junio de 2026. La lección de OpenAI: lo
  proactivo sirve cuando es personal, lleva a una acción y lo podés dirigir. Un muro de cosas interesantes no alcanza.

Y la investigación:
- Los avisos en **tandas, unas 3 por día**, rinden más que en el momento y más que sin avisos.
- **Topar las preguntas** (1 a 3 por tarea) baja mucho la carga sin perder casi nada.
- Un aviso **a destiempo** puede hacer más mal que bien.
- **Esperar a un momento mejor** es una opción en sí misma.

## Principios
1. **Leer y preparar sola; preguntar solo para lo que sale de la oficina.** El piso duro del juez queda como está:
   mandar, pagar, borrar o invitar siempre se pregunta.
2. **Cada pregunta viene con la recomendación y el trabajo hecho.** «Juan no contestó el presupuesto. Te dejé este
   recordatorio: ¿lo mando?», no «Juan no contestó».
3. **Pocas interrupciones, bien elegidas.** Lo urgente sale ya. Lo para leer va en tandas. Si estás usando la app,
   no suena el celular.
4. **Siempre se sabe de dónde salió y por qué avisó.**
5. **Aprende de lo que no te sirvió**, con un toque, sin formularios.
6. **Cuidar la suscripción y la Pi.** Cada etapa dice si usa IA, y las revisiones se espacian cuando no pasa nada.
   Nada de embeddings ni modelos locales (ver `docs/plan-memoria-compartida.md`).

## Etapas

### Etapa 1: avisar bien (todo en código, sin IA) — hecha
La base para que lo demás no termine en ruido. Quedó así (`push.ts`, `secretaria.ts`, `acciones.ts`, `gobierno.ts`,
`oficina/ui/actividad.js`, `propuestas.js`):
- el urgente de la secretaría va por `necesitan` con `Urgency: high`;
- el no molestar guarda lo que llega por teléfono y lo manda al terminar si sigue pendiente;
- la app manda `POST /api/push/presencia` (a la vista y tocada en los últimos 3 min, cada 30 s como mucho) y por 2 min
  no suena nada, ni el celular ni WhatsApp; lo que llega mientras tanto no se repite después;
- lo para leer (salvo reportes y pasos de flujo) sale a las horas del reporte de la secretaría (o 09, 13 y 19);
- Gmail se espacia: tras 2 revisiones automáticas vacías seguidas, el doble; tras 4, el cuádruple (hasta un día). El
  calendario no, porque de él sale la agenda. En Ajustes › Secretaría › Gmail se ve cuando está espaciado;
- al descartar una propuesta sale «Descartada. ¿Por qué?» con cuatro opciones (`motivo` en la acción,
  `POST /api/acciones/:id/motivo`) y la secretaría lo ve en sus consignas;
- «Pausar» ya existía: el interruptor «Revisa sola» en Ajustes › Secretaría.

Lo que se había propuesto:
- **Lo urgente sale ya:** la entrega URGENTE de la secretaría va por el canal `necesitan`, con `Urgency: high`.
- **El silencio retiene, no pierde:** lo que llega en las horas de silencio queda guardado y sale junto al terminar el
  silencio. Nada lo atraviesa, tampoco lo urgente de «Pueden interrumpir» (decidido).
- **No sonar si estás en la app:** el front avisa cuándo está a la vista y cuándo usaste la app por última vez (en la
  compu y en el celular). Si la usaste en los últimos ~2 minutos, el celular no suena: lo ves en la app. Si estás
  charlando con un agente, se espera a que termine la charla (la «pausa» de Duet).
- **Lo para leer, en tandas:** lo azul (para leer) se junta y sale a las horas del reporte. Solo lo rojo (te espera)
  y lo urgente suenan solos.
- **Revisiones que se espacian:** si Gmail o el Calendario vuelven vacíos varias veces seguidas, la próxima tarda el
  doble (hasta un tope); con novedades vuelve a lo configurado. Ahorra suscripción en la Pi.
- **Un toque para decir qué no sirvió:** al descartar una propuesta o cerrar un aviso, chips opcionales («ya lo hice»,
  «no es para mí», «no me interesa», «avisame menos de esto»). Van a lo «aprendido» de la fuente, como hoy «No era
  urgente», y la secretaría los ve junto a sus propuestas descartadas de los últimos 14 días.
- **«Pausar la secretaría»:** un interruptor que frena revisiones, reportes y resumen sin borrar nada (como «Pausar
  todo» de Duet). Sirve para vacaciones o para cuando se acaba la suscripción.

### Etapa 2: compromisos y lo que quedó sin respuesta (IA en las revisiones que ya corren) — hecha
> **Hecho:** la consigna de la revisión (`lineasProactivas` en `secretaria.ts`) pide anotar compromisos como temas, sin
> campo nuevo: el próximo paso empieza con «Le debe:» (lo que prometió la persona) o «Le deben:» (lo que espera, con el
> tema «esperando»). «No te contestó» a los 2 días hábiles y «Te quedó sin contestar» a las 24 h van en «Para saber»;
> por WhatsApp, solo el aviso. Un chat de WhatsApp con solo mensajes propios entra en la revisión que ya corre (no la
> arranca). En pantalla (issue #73, opción A, 2026-12-11) siguen siendo asuntos: ese comienzo pasa a ser una insignia
> «Le debés» (ámbar) o «Te deben» (azul) en Trabajo › Asuntos, la agenda de la Bandeja, la ficha del agente y la
> memoria de la secretaría, y el texto va sin él (`compromiso()` en `memoria-agente.js`). **Falta:** que los 2 días se
> puedan cambiar, y la propuesta de cargar en Gastienzos lo pagado.

- **Tus compromisos:** en las revisiones, la secretaría marca lo que vos prometiste («te lo mando el viernes»,
  «mañana te paso el número») y lo que te pidieron. Queda como tema con un dato nuevo: `compromiso` con quién le debe
  a quién (yo / otro), a quién y para cuándo.
- **Leer también tus mensajes:** un chat donde solo escribiste vos (prometiste algo, preguntaste algo) entra en la
  revisión siguiente, sin arrancarla solo.
- **No te contestó:** le preguntaste algo a alguien y pasaron N días (por defecto 2 hábiles, configurable) → «Juan no
  contestó lo del presupuesto». Si fue por mail, con el recordatorio escrito (etapa 3).
- **Te quedó sin contestar:** alguien te preguntó algo y pasaron 24 h sin respuesta tuya → «Mamá te preguntó a qué hora
  llegás». Si fue por mail, con la respuesta escrita. Por WhatsApp, solo el aviso.
- **Vencimientos:** facturas, cuotas, inscripciones y turnos que llegan por mail → un tema con fecha y la propuesta del
  evento con recordatorio (lo que ya hace), y cuando se pagó, la propuesta de cargarlo en Gastienzos.
- Esto aparece en la Bandeja como un renglón rojo (te espera) solo cuando hay algo que hacer, y nunca dos veces por lo
  mismo.

### Etapa 3: respuestas preparadas (IA, con el piso duro intacto) — hecha
> **Hecho:** `proponer_accion` con `mail {para, asunto, texto}`; la tarjeta lo muestra con «Cambiar», «Mandar» y
> «Guardar borrador» (y «Escrita como escribís vos»); `ejecutar` recibe `{como, mail}`. Hasta 3 por revisión. La forma
> de escribir es una ficha de su memoria («Forma de escribir de X», sacada de `in:sent` y, desde el 2026-12-11, también
> de sus mensajes de WhatsApp en las revisiones: solo el estilo, sin copiar mensajes), con su interruptor y «Aprende de»
> (Mails, WhatsApp o los dos). Lo vedado
> (tarjetas con dígito verificador y claves) lo frena `datoVedado` en `acciones.ts`. Un borrador de Gmail es piso duro
> aunque esté liberado. **Falta:** el control de salud y plata («solo si el pedido vino de vos»).

- **Gmail:** la respuesta se escribe en la tarjeta, con el destinatario y el texto exactos, y **nada se guarda en Gmail
  sin tu aprobación** (decidido: no como Duet). La tarjeta trae «Guardar como borrador», «Mandar», «Cambiar» y
  «Descartar». Mandar sigue siempre con aprobación (piso duro de `decisiones.ts`); guardar el borrador también se
  aprueba. A la fuente Gmail se le asigna `create_draft` y `send`/`reply`, solo para ejecutar lo aprobado.
- **WhatsApp: no se hace** (decidido). Ni borradores ni mandar: WhatsApp sigue siendo solo de leer, y lo que quedó sin
  respuesta ahí es solo un aviso.
- **Tu forma de escribir:** permitido (decidido), con un interruptor para apagarlo. Arma una ficha de estilo general y por persona (cómo le hablás a tu mamá
  y cómo a un cliente), sacada de tus mensajes.
- **Control de datos antes de mostrar o mandar:** el borrador pasa por `datos-vedados.ts`: nunca números de tarjeta,
  documentos ni claves. Salud y plata, solo si el pedido vino de vos.

### Etapa 4: preparar el día (IA una o dos veces por día, más reloj en código) — hecha
> **Hecho:** resumen de la mañana (`resumir`, 08:30 por defecto, solo si hay algo; «Buen día» en la Bandeja con «Empezá
> por», «Tu día» con «Proponer otro horario» en lo que se pisa y «Hice sola desde ayer» con «Deshacer»), choques en
> código (`choquesAgenda`) y el aviso de antes (`avisarAntes`, 60 minutos, sin IA, con la nota que dejó el resumen).
> La agenda guarda `con`. **Falta:** refrescar el calendario antes de cada aviso, el cierre del día y de la semana, y
> que el Parte del día salga solo.

- **Resumen de la mañana** a la hora que elijas, como renglón en la Bandeja y aviso al celular, y solo si hay algo
  que decir. Va aparte del reporte de las 9, que sigue igual (decidido):
  - lo que te espera, con la recomendación;
  - choques de agenda;
  - lo de cada evento del día (con quién, qué hay abierto con esa persona según sus fichas, qué llevar);
  - compromisos que vencen hoy;
  - lo que la secretaría hizo sola desde ayer (con «Deshacer»);
  - «empezá por esto» (una o dos cosas).
- **Choques y huecos de agenda en código:** con `agenda.json` se detectan superposiciones y eventos pegados en lugares
  distintos. La propuesta de mover algo va como siempre.
- **Antes de cada cosa:** un reloj sobre la agenda, a X minutos de un evento con personas o con lugar (por defecto
  60), deja un renglón para leer: «En una hora: dentista. Llevá la orden; la última vez quedó pendiente la placa». Para
  esto, el calendario tiene que estar más fresco: una revisión liviana del día de hoy antes de cada aviso, o bajar
  el `cada` del calendario.
- **Cierre del día y semana (opcional):** a la tarde, qué se resolvió y qué pasa para mañana; el viernes, «lo que
  prometiste esta semana y en qué quedó». Ningún producto grande ofrece un cierre del día: es un hueco.
- **Del Parte del día:** que salga solo a la hora del resumen. Hoy hay que abrirlo o tocar «Redactar».

### Etapa 5: hacer antes de que le pidas (lo más Duet) — hecha
> **Hecho:** la revisión puede pasarle algo a un colega con `delegar` (queda como propuesta y pasa por el juez);
> «Tus reglas» en Ajustes › Secretaría (urgente y no avisar van a la consigna de la revisión; «puede hacer sin
> preguntar» lo lee el juez); avisar lo de los grupos aunque no te nombren; tope de preguntas por día en el celular
> (5 por defecto; pasado el tope esperan a la tanda de lo para leer). **Falta:** más tipos de propuesta (Google Task,
> Gastienzos, proyectos) y sugerir rutinas.

- **De la revisión al trabajo:** cuando la secretaría encuentra algo que es de un área, en vez de anotarlo en «Para
  hacer» se lo pasa al agente que corresponde, con `delegar` y pasando por el juez (lo deducido sale como propuesta, o
  con «Deshacer» si el juez lo deja pasar). Te llega el resultado para aprobar: «Te pidieron presupuesto → Martín ya lo
  armó, ¿se lo mando?».
- **Más tipos de propuesta desde la revisión:** crear una Google Task, una tarea de la oficina, cargar un gasto en
  Gastienzos o sumar algo a un proyecto. Hoy solo eventos y completar tareas.
- **Reglas fijas en tus palabras** (Ajustes › Secretaría › Reglas), una sola lista para todo:
  - qué es urgente («lo del colegio siempre es urgente»);
  - de qué no avisar («de los grupos, solo si me nombran»);
  - qué puede hacer sin preguntar (solo lo reversible de la oficina; nunca guardar ni mandar en Gmail).

  Lo de actuar se suma a «Tu regla» del juez; lo de avisar, a lo «aprendido» de cada fuente. Mandar, pagar y borrar
  quedan afuera de las reglas, como en Duet.
- **Urgente aunque no te nombren:** en los grupos, avisar lo que te toca aunque no te hayan mencionado, con la regla
  anterior para frenarlo.
- **Tope de preguntas por día:** pasado el tope, lo que no es urgente espera al resumen siguiente.
- **Sugerir rutinas:** «Esto lo hacés todos los lunes, ¿querés que lo haga yo?», como tarea programada. Tiene que ver
  con la detección de repeticiones que quedó para revisar alrededor del 2026-12-20.

### Transversal: de dónde salió
- Cada renglón del reporte y cada propuesta enlaza a lo original: el hilo de Gmail, el evento o el mensaje de WhatsApp
  citado (con su chat).
- El reporte dice explícitamente lo que no pudo leer: «No pude leer Gmail (el conector no respondió)». Hoy eso queda
  en el estado de la fuente y no llega al reporte.
- «Por qué te avisé» en los urgentes: la regla o el chat que lo hizo urgente.

## Lo que no se copia
- **Pagos** (Link, Shop Pay), el navegador en la nube y el control de la Mac: fuera de alcance, y en la Pi no van.
- **Un muro de tarjetas cada mañana:** OpenAI lo dio de baja. El resumen es una lista corta y lleva a acciones.
- **Revisar todo el tiempo:** Duet tampoco lo hace. Cuesta suscripción y la Pi no da.

## Orden propuesto
1. **Etapa 1** (avisar bien). Chica, sin IA. Es la base para que el resto no sea ruido.
2. **Etapas 2 y 3 juntas** (compromisos con la respuesta ya escrita). Es lo que más trabajo saca y lo más propio
   de Duet.
3. **Etapa 4** (resumen de la mañana y antes de cada cosa).
4. **Etapa 5** (trabajar antes de que le pidas). Necesita que lo anterior ande bien, para que no se dispare.

Las pantallas nuevas (tarjeta con borrador, resumen de la mañana, Ajustes › Reglas) se muestran antes en bocetos,
en compu y en celu.

## Decidido (2026-12-10)
1. **WhatsApp:** no se hace. Ni borradores ni que la app mande; sigue siendo solo de leer.
2. **Borradores de Gmail:** no se guardan sin preguntar. Se escriben en la tarjeta y se guardan o mandan con tu aprobación.
3. **Horas de silencio:** nada las atraviesa, tampoco lo urgente. Lo que llega se guarda y sale al terminar.
4. **Resumen de la mañana:** va aparte; el reporte de las 9 sigue.
5. **Tu forma de escribir:** sí, la secretaría la puede aprender de tus mensajes.

## Decidido (2026-12-11)
1. **Tope de preguntas:** 5 por día por defecto (se cambia en Ajustes › Secretaría: 3, 5, 10 o sin tope).
2. **Resumen de la mañana:** a las 8:30 por defecto.
3. **Tus reglas:** en Ajustes › Secretaría, una sola lista con tres grupos.

## Fuentes
- Anthropic: [Claude Duet](https://claude.com/product/claude-duet) ·
  [lanzamiento](https://claude.com/resources/articles/claude-duet) ·
  [seguridad y privacidad](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security) ·
  [fin de la lista de espera](https://claude.com/resources/articles/claude-duet-waitlist-lifted) ·
  [ayuda: primeros pasos](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)
- Prensa: [TechCrunch](https://techcrunch.com/2026/10/22/claude-duet-app-is-anthropics-bet-on-agents/) ·
  [The Decoder](https://the-decoder.com/anthropic-officially-launches-claude-duet-in-more-than-150-countries-without-a-waitlist/) ·
  [Flavio Copes](https://flaviocopes.com/claude-duet/) · [DataCamp](https://www.datacamp.com/blog/claude-duet)
- Otros agentes: [Meta Muse](https://about.fb.com/newsroom/introducing-muse-personal-ai-agent/) ·
  [OpenAI dots](https://openai.com/index/introducing-dots/) ·
  [baja de ChatGPT Pulse](https://www.digit.in/news/general/openai-is-retiring-chatgpt-pulse-and-replacing-it-with-scheduled-tasks-here-is-why.html) ·
  [Gemini Daily Brief](https://gemini.google/us/overview/daily-brief/?hl=en) ·
  [Copilot en Outlook](https://techcommunity.microsoft.com/blog/Outlook/copilot-in-outlook-new-agentic-experiences-for-email-and-calendar/4514601) ·
  [Superhuman](https://blog.superhuman.com/introducing-email-assistant/) ·
  [Viva Briefing](https://learn.microsoft.com/en-us/Briefing/be-overview)
- Investigación: [avisos en tandas (Fitz et al. 2019)](https://static1.squarespace.com/static/57a40c19414fb54f51f8095f/t/614a55faa7b89e25f4e48ad1/1632261627146/2019+Fitz+Batching.pdf) ·
  [tope de preguntas](https://arxiv.org/abs/2610.24411) ·
  [cuándo ayudar](https://arxiv.org/pdf/2605.06717) ·
  [Horvitz 1999](https://erichorvitz.com/chi99horvitz.pdf) ·
  [pautas de Microsoft](https://www.microsoft.com/en-us/research/project/guidelines-for-human-ai-interaction/)
