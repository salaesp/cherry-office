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
- **Trabajo** suma un tercer grupo, «Proyectos», con su «+». Cada ficha muestra el título y una línea (estado · próximo
  hito); la bitácora y lo vinculado van plegados.
- **La página del proyecto:** objetivo arriba, una acción principal («Pedir revisión»), el resto en ⋯.
- **En la charla:** un chip chico con el proyecto vinculado bajo el título; tocarlo abre el proyecto.

## Etapas
1. **Proyecto básico:** el archivo, las herramientas MCP, la vista en Trabajo y la página. Las charlas saben que existen
   (la sección «Proyectos de la oficina»).
2. **Charlas ↔ proyectos:** `proponer_proyecto` y su tarjeta (sumar a uno existente o crear uno nuevo), vincular charlas,
   el menú ⋯.
3. **Que se mueva solo:** asociar tareas, flujos y entregas, la bitácora automática y la revisión periódica.
4. **Avisos:** trabados en el Parte del día y en Hoy, y el respaldo por similitud al cerrar una charla.

## Preguntas abiertas
- ¿Alcanza con un responsable o hace falta un equipo con roles?
- ¿Cada cuánto conviene la revisión periódica por defecto?
- ¿Los temas en seguimiento de un agente pueden «subir» a proyecto?
