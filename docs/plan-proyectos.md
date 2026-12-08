# Plan: proyectos

Hoy la oficina tiene piezas para cosas que duran, pero sueltas: el seguimiento de cada agente (`seguimiento.ts`) es de un
solo agente y se ve solo en su ficha; los flujos y las tareas empiezan y terminan; la memoria guarda lo aprendido, no hacia
dónde va algo. Falta un **proyecto a nivel oficina**: algo de semanas o meses, que tocan varios agentes, que junta tareas,
flujos, entregas y charlas, y que va cambiando con el tiempo.

## Qué es un proyecto

Un archivo por proyecto, `conocimiento/proyectos/<slug>.md`, con el formato de `seguimiento-formato.ts` (así viaja en el
.zip, entra en `buscar` y se puede editar a mano):

- título, **objetivo** (una o dos líneas), estado (`abierto`, `esperando`, `pausado`, `terminado`, `descartado`),
  responsable (un agente o la persona), otros agentes que participan,
- **próximos hitos** con fecha,
- `## Bitácora`: lo que fue pasando, con fecha y origen (`[charla con Clara]`, `[flujo Reels]`, `[entrega]`),
- `## Vinculado`: tareas, flujos, entregas y charlas asociadas (por id).

Una oficina = una instancia: los proyectos son de la oficina, no hay nada por persona.

## Cómo cambia con el tiempo

- **Los agentes anotan** con herramientas MCP como las del seguimiento: `proyecto(slug, nota?, estado?, hito?)`,
  `proyectos()` y `proyecto_leer(slug)`. Escribe solo el backend; puede anotar el responsable y los que participan.
- **Lo vinculado entra solo a la bitácora:** cuando termina una tarea o una corrida de flujo, o llega una entrega marcada con
  el proyecto, se suma una línea.
- **Revisión periódica:** cada proyecto puede tener una tarea programada (semanal por defecto) en la que el responsable
  mira cómo va y propone el próximo paso, que llega a la Bandeja.
- **Cambiar el objetivo o el plan** siempre llega como propuesta para aprobar, nunca directo.
- **Parte del día y Hoy:** avisan de un proyecto trabado (hito vencido o más de N días sin movimiento).

## Las charlas y los proyectos

### Que las charlas sepan que hay proyectos
- Las instrucciones de cada charla llevan una sección corta **«Proyectos de la oficina»**: los activos, uno por línea
  (`slug · título · próximo hito`), hasta ~15, más los que tienen a ese agente como responsable o participante primero.
  El detalle se pide con `proyecto_leer`, así no se llena el contexto.
- Una charla **vinculada** a un proyecto lleva además su objetivo y sus últimas líneas de bitácora.

### Que se dé cuenta solo
Sin botones de «¿Sacamos…?» ni pasos aparte: el agente se da cuenta en medio de la charla, como ya hace con `delegar`
cuando deduce que algo es para un colega («lo que dedujo queda como propuesta»).

- **Herramienta `proponer_proyecto`:** el agente la llama cuando nota que
  - lo que se habla es de un proyecto que ya existe y la charla no está vinculada (el caso: ya lo tenías creado y
    empezaste a hablar del tema en otra charla sin tocarlo), o
  - la charla ya tiene pinta de proyecto (fechas futuras, varias etapas, algo que se retoma, varios agentes) y no se parece
    a ninguno existente; si se parece, propone sumarla a ese y no crear otro.
- **Lo que propone viene armado:** la misma llamada trae qué sumar (líneas de bitácora, hitos o fechas, tareas; un cambio de
  objetivo va marcado aparte) o, si es nuevo, título, objetivo, responsable e hitos. Lo arma el agente con lo que ya tiene
  en la charla: no hace falta otra llamada a la IA.
- **En la charla queda una tarjeta** como las de `delegar`: «Esto parece de «X»: sumo esto» con «Sumar», «Ver» (para sacar
  algo) y «No es de ahí». Aparece también en Bandeja › Hoy. Lo que cambia el proyecto siempre lo aprobás vos, con un toque.
- **Sin insistir:** la instrucción le pide proponerlo una sola vez por charla y solo cuando es claro; «No es de ahí» se
  recuerda para esa charla y ese proyecto y la herramienta lo rechaza si lo vuelve a intentar.
- **Ya vinculada:** desde ahí la charla sabe del proyecto, y el agente anota los avances con `proyecto(...)` sin volver a
  preguntar si es de ahí (lo reversible, como una línea de bitácora, va directo; hitos y objetivo, con tarjeta).
- **Respaldo barato:** si el agente no se dio cuenta, al cerrar la charla se compara lo hablado con el título y las palabras
  clave de cada proyecto (`similitud` / FTS5, como la memoria) y, si hay coincidencia clara, sale la misma tarjeta. No usa
  embeddings: la Pi no da.
- A mano, solo como último recurso, en el menú ⋯ de la charla: «Sumar a un proyecto…».

## En pantalla
Menos cosas a la vez (la app ya se ve cargada).
- **Dentro de Trabajo** (antes era una sección propia del dock, escondida en «Más» en el celular; se juntaron el
  2026-12-04). Arriba de Trabajo, una **franja** con una tarjeta por proyecto activo: título, próximo hito y una barrita
  de hitos cumplidos; los trabados primero, en naranja. Debajo sigue Agenda · Todo, y **la agenda muestra los hitos** el
  día que vencen (en verde, con un círculo para marcarlos cumplidos); un hito vencido sube a «Te esperan». El «+ Nuevo»
  de Trabajo ofrece también «Nuevo proyecto».
- **La lista** («Ver todos», `#/trabajo/proyectos`): cada proyecto con su título y una línea (estado · próximo hito).
  Arriba, los trabados; plegados al pie, los terminados y los asuntos que siguen los agentes.
- **La página del proyecto:** objetivo arriba, una acción principal («Pedir revisión»), la bitácora y lo vinculado plegados,
  el resto en ⋯.
- **En las otras secciones, solo como referencia:** en Trabajo, las tareas y los flujos de un proyecto llevan una etiqueta
  chica con su nombre (abre el proyecto); en la charla, un chip bajo el título; en Hoy, el aviso de un proyecto trabado.

## Proyectos a partir de lo que ya hay
Una oficina que ya corre tiene proyectos escondidos en lo que guardó: no tienen que nacer de cero. La primera vez que se
abre Proyectos (con la lista vacía) la pantalla ofrece **«Buscar proyectos en lo que ya hay»**; después queda en ⋯ como
«Buscar proyectos nuevos».

**De dónde saca** (lo arma el backend sin IA, como un resumen corto de cada fuente, para no mandar charlas enteras):
- los **temas en seguimiento** de todos los agentes (`conocimiento/agentes/<id>/temas/`): ya traen estado, fecha, próximo
  paso y personas, así que son la mejor pista;
- los **temas de la memoria** de la oficina (`conocimiento/temas/`) y las decisiones vigentes;
- las **tareas programadas** y los **flujos** (nombre y consigna), con sus últimas corridas;
- las **entregas** y las **reuniones** de los últimos meses (título y resumen o acta);
- las **charlas** de los últimos meses: título, agente, fechas en que se retomó y las primeras líneas, no la charla entera;
- la **memoria privada de la secretaría**, solo si la persona lo prende en esa pantalla (es privada: apagado por defecto).

**Cómo:** una sola corrida aparte (`correrSinAgente`, como `chat-tareas.ts`) agrupa lo que habla de lo mismo y propone
proyectos candidatos. No gasta cómputo de la Pi: lo hace el motor de siempre. Antes de correr dice cuánto material hay.

**Qué propone, por candidato:** título, objetivo, estado (si todo está quieto hace meses, «pausado»), responsable (el agente
que más aparece), participantes, próximos hitos si hay fechas, y **de dónde salió** (qué temas, charlas, tareas o flujos),
para que se entienda por qué lo propone.

**La revisión:** una lista de candidatos, cada uno con su casilla; se puede cambiar el título o el responsable, juntar dos o
descartar. «Crear los elegidos» crea los proyectos y deja vinculado lo que les dio origen: las charlas quedan vinculadas,
las tareas y los flujos con la etiqueta del proyecto y los temas en seguimiento enlazados en la bitácora. Lo descartado se
recuerda y no se vuelve a proponer en la próxima búsqueda.

**Después:** lo nuevo nace solo de las charlas (ver «Que se dé cuenta solo»); la búsqueda queda para cuando se quiera
repasar todo de nuevo.

## Etapas
1. **Proyecto básico:** el archivo, las herramientas MCP, la sección Proyectos y la página. Las charlas saben que existen
   (la sección «Proyectos de la oficina»).
2. **Buscar proyectos en lo que ya hay:** el resumen de las fuentes, la corrida que propone candidatos y la revisión.
3. **Charlas ↔ proyectos:** `proponer_proyecto` y su tarjeta (sumar a uno existente o crear uno nuevo), vincular charlas,
   el menú ⋯.
4. **Que se mueva solo:** asociar tareas, flujos y entregas, la bitácora automática y la revisión periódica.
5. **Avisos:** trabados en el Parte del día y en Hoy, y el respaldo por similitud al cerrar una charla.

## Preguntas abiertas
- ¿Alcanza con un responsable o hace falta un equipo con roles?
- ¿Cada cuánto conviene la revisión periódica por defecto?
- ¿Los temas en seguimiento de un agente pueden «subir» a proyecto?

## Decisiones después de revisar la etapa 1

- **Quién escribe directo:** un agente anota (nota, estado, hitos) solo en los proyectos que lleva o en los que participa. El resto se propone con una tarjeta (etapa 3). Ningún agente termina ni descarta un proyecto, ni cambia el objetivo: eso lo hacés vos.
- **Nombres aproximados:** para escribir, el proyecto se nombra por su identificador o su título exacto. Si el nombre se parece a otro, el agente recibe «¿es X?» y no escribe. Un hito se actualiza solo si el texto es igual; si se parece, es otro hito.
- **Hitos desde la interfaz:** «Agregar» siempre agrega. Para marcar, cambiar o sacar, la interfaz manda el texto que vio. Si el hito se movió, se busca por ese texto; si ya no está, avisa que cambió.
- **Formato de los vínculos:** charla `sesión:agente`, tema `agente/slug`, entrega el número, y tarea, flujo y reunión su id. El servidor lo valida.
- **Dónde vive el vínculo:** solo en el archivo del proyecto. Tareas y flujos no guardan nada; la etiqueta en Trabajo se calcula con `deVinculo`.
- **Descartes:** van en hq.db, nunca en el archivo del proyecto: los candidatos descartados de la búsqueda (`proy_descartados`) y «No es de ahí» por charla y proyecto (etapa 3).
- **Palabras:** al crear, si no vienen, salen del título y el objetivo. Las usan los avisos y el parecido.
- **La revisión periódica** queda escondida en el formulario hasta la etapa 4. Cuando llegue, la tarea que la corre se guarda aparte de los vínculos `tarea`.
- **En la charla,** cada proyecto ocupa una línea corta: identificador, título, próximo hito, y si está trabado.

## Decisiones después de revisar la etapa 3

- **Una propuesta por charla, de verdad:** si la persona dijo que no a una propuesta de proyecto en una charla, esa charla no recibe otra (ni de otro proyecto ni de uno nuevo con otro nombre), y sus instrucciones dejan de pedir propuestas. Con una propuesta abierta o aprobada, tampoco hay otra.
- **Charla vinculada:** el agente anota notas directo; los hitos los propone con `proponer_proyecto` (tarjeta «¿Sumamos estos hitos?»). No hay otra forma de proponer otra cosa desde ahí.
- **Respaldo más estricto:** dos palabras clave en el mismo mensaje (o el título entero), sin contar lo que manda la interfaz («Elijo: …»), con una lista más larga de palabras vacías, y solo después de una respuesta que terminó bien.
- **Respaldo solo con el título (2026-12-07):** dos palabras sueltas en común proponían proyectos que no tenían nada que ver (un pendiente de «escribirle a Seba» terminó ofrecido a «Bot de WhatsApp para el negocio» por «whatsapp» y «definir»). Ahora el respaldo sale solo si la persona escribe el título entero del proyecto (de dos palabras o más), sin contar las líneas citadas ni el texto que agrega «Contestar» de un pendiente. Lo demás lo juzga el agente, que ve el contexto, con la consigna de proponer solo cuando el tema de la charla es ese proyecto.
- **Control de la conversación (2026-12-08):** se sacó el respaldo por palabras. La lectura de «Para recordar» (cada 5 mensajes o 5 minutos, y la pasada final) devuelve además `charla: {proyecto, seguro, por_que}`, sin otra llamada al modelo. Sale tarjeta solo si es «seguro» y firme (la pasada final, dos lecturas seguidas que dicen lo mismo, o 2+ hechos de esa lectura que van a ese proyecto). Empieza en modo observador por oficina: se anota en `proy_veredictos` y se ve en Ajustes › Agentes › Charlas y proyectos, donde se marca si acertó y se pasa a «Proponer». API: GET/PUT `/api/charlas-proyectos`, POST `/api/charlas-proyectos/:id/acierto`.
- **Tarjetas que quedan sin piso:** si el proyecto se borró, «Sumar» cierra la tarjeta; si mientras tanto se creó uno con ese nombre, «Crear» suma a ese. No se proponen ni se suman proyectos terminados o descartados.
- **Títulos en el texto para el agente:** van dentro del bloque de datos o sin marcas (pueden venir de texto de terceros).

## La etapa 4: cómo se mueven solos

- **Lo vinculado entra solo a la bitácora,** como notas (lo reversible va directo): una tarea vinculada que corre o falla, una corrida de un flujo vinculado que termina, se traba o se corta, y una entrega de una tarea o de una charla vinculada (que además queda vinculada). Una línea por cosa y por día. Hitos y estado no cambian solos.
- **La revisión:** con «Revisión» semanal, quincenal o mensual, cuando le toca, el responsable mira el proyecto y lo que pasó con lo vinculado (una consulta aparte, sin su sesión) y deja una entrega en la Bandeja: cómo viene, el próximo paso, qué tenés que decidir y, si hacen falta, hitos sugeridos (que no se agregan solos). Queda una línea en la bitácora. Se puede pedir a mano: «Pedir revisión» es la acción principal del proyecto; «Anotar un avance» pasó al ⋯.
- **Cuándo fue la última** vive en hq.db (`proy_revisiones`), no en una tarea programada: no ensucia Trabajo. Un proyecto sin revisión anotada empieza a contar desde que se ve; de a una por pasada, cada hora. Si falla, vuelve a tocar en el próximo período.
- **En Trabajo,** las tareas y los flujos de un proyecto llevan su nombre al final del renglón (sin chips nuevos). Desde el ⋯ del proyecto se vincula una tarea o un flujo.

## La etapa 5: avisos de trabados

- **Dónde:** un proyecto trabado (en marcha con un hito vencido, o más de 14 días sin movimiento; uno pausado no) entra a los bloqueos del Parte del día: se ve en Bandeja › Hoy (tocarlo abre el proyecto), lo cuenta el parte narrado y lo ve el coordinador con `bloqueos`. Se ordena con el resto por antigüedad (desde el hito vencido más viejo, o los días quieto).
- **Sin avisos push:** no se manda una notificación por cada proyecto trabado; aparece donde ya mirás lo trabado. La lista de proyectos los sigue mostrando arriba.
- **El respaldo por similitud** al terminar una charla quedó en la etapa 3.

## Decisiones después de revisar la etapa 4

- **Lo automático, una línea por origen y por día:** «Tarea X» o «Flujo Y» dejan una sola línea diaria con la última novedad y cuántas van («(van 3 hoy)»). No cuenta como movimiento (un proyecto con una tarea diaria también puede quedar quieto y avisarse como trabado). Al hacer lugar en la bitácora se van primero las líneas automáticas y, si el archivo no entra, se compactan en vez de fallar.
- **Entregas:** la de una tarea vinculada no se vincula (ya está su línea); la de una charla vinculada sí. Si se llega al tope de vínculos, se van las entregas viejas, nunca tareas, flujos ni charlas.
- **La revisión arranca semanal** en los proyectos nuevos (se cambia en «Editar»). La hace una consulta aparte con la voz del responsable, sin su memoria ni su sesión: es más barata y no tiene herramientas. Primero se registra la entrega y después la línea en la bitácora; «última revisión» es solo la que llegó (ver el proyecto por primera vez no cuenta).
- **El texto de terceros** que entra a la revisión va dentro del bloque de datos, saneado como en las charlas.

## Decisiones después de revisar la etapa 5

- **Pocos a la vez y después de lo urgente:** en Hoy van hasta 3 proyectos trabados (los de más días) y un renglón «N más» que abre Proyectos. Van después de lo operativo (corridas, entregas, tareas, esperas), que se resuelve hoy. El renglón es corto: el nombre del proyecto y «Hito «X» vencido hace N días» o «Quieto hace N días».
- **Cómo se apaga:** pedir una revisión a mano cuenta como movimiento (la periódica, no). Si un proyecto lo llevan tareas o flujos y está bien así, «Sigue bien así» en el ⋯ (solo aparece si está trabado) deja una nota y saca el aviso.
- **Esperando:** un proyecto que espera a un tercero se avisa por quieto al doble de días (28).
- **Al importar** («Buscar proyectos»), un hito con fecha pasada entra como hecho: el proyecto no nace trabado.

## Etapa 6: lo de un proyecto va al proyecto, no a la memoria

La persona notó que muchas cosas que se sugieren para la memoria (o que los agentes anotan ahí) son avances, decisiones o fechas de un proyecto.

- **Sugerencias con destino:** al leer una charla quieta (y lo traído de WhatsApp), el modelo recibe la lista corta de proyectos en curso y marca cada hecho con `proyecto` si es de uno. Si no lo marca, se reconoce sin IA cuando el hecho nombra claramente un solo proyecto (su título entero o dos palabras clave). En la charla y en Bandeja › Para la memoria se ve «Para el proyecto «X»»; «Sumar al proyecto» lo deja en la bitácora. «Mejor a la memoria» (en el ⋯) lo manda a la memoria igual. Nada entra sin aprobación, como antes.
- **La secretaría:** `memoria_para_oficina` acepta `proyecto`, y su consigna le pide usarlo para avances, decisiones y fechas de un proyecto.
- **Los agentes:** `anotar` dice que lo de un proyecto va con `proyecto(nota)`. Si el tema que ponen es un proyecto en curso, no anota y les dice dónde va; pueden insistir con `memoria: true` si de verdad vale más allá del proyecto.
- **Lo que ya está en la memoria no se mueve solo:** «Buscar proyectos» ya lee los temas de la memoria y puede traerlo al armar o sumar un proyecto.
- **Las fechas** quedan como nota en la bitácora (con la fecha en el texto); los hitos se siguen agregando a mano o con las tarjetas de la charla.

### Decisiones después de revisar la etapa 6

- **«proyecto» vacío es una decisión:** si el modelo deja `proyecto` vacío a propósito (vale más allá del proyecto), va a la memoria aunque nombre el proyecto. La detección sin IA solo actúa si el campo falta. Si en vez del identificador manda el título, se reconoce igual.
- **Proyecto cerrado o borrado mientras esperaba:** la sugerencia se ve como de la memoria y al sumarla va ahí, con un aviso. Si se manda a la memoria, queda registrado (ya no figura como del proyecto).
- **Agente que no participa:** si `anotar` trae el tema de un proyecto en el que no participa, queda como sugerencia para su bitácora (la persona la aprueba) en vez de rechazarlo sin salida. Un tema que la memoria ya tenía no se frena. Con tema vacío, si el hecho nombra un proyecto, la respuesta lo sugiere para la próxima.
- **Las instrucciones de todos los agentes** (la línea de `anotar` y la sección de proyectos) dicen que lo de un proyecto va a su bitácora.
- **Lo que sale de una charla vinculada** no vuelve a proponerse si el agente ya lo anotó en el proyecto.
- **«De afuera» y «Compartir» también:** lo que anota un Claude de otra compu (`anotar` con `proyecto`, o un texto que nombre claro un proyecto) queda marcado para ese proyecto y al sumarlo va a su bitácora (⋯ «Mejor a la memoria»). Una sugerencia de compartir de la secretaría cuyo tema es un proyecto en curso ofrece «Sumar al proyecto» (⋯ «Compartir con la memoria»). Si el proyecto se cerró o se borró mientras esperaba, va a la memoria avisando (en las tres entradas). El `indice` del MCP de afuera lista al final los proyectos en curso, y si un Claude nombra uno que no está, la respuesta se lo dice. Las fichas de la secretaría (personas) no se ofrecen para un proyecto. La marca de proyecto se borra recién cuando lo mandado a la memoria se escribió.
