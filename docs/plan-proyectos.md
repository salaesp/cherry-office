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

### Darse cuenta de que una charla es de un proyecto que ya existe
El caso: ya existía el proyecto y empezaste a hablar del tema en otra charla, sin tocarlo.
- **Sin otra llamada a la IA:** igual que `[[siguiente: …]]` (`sugerencias-charla.ts`), el agente cierra su respuesta con
  `[[proyecto: slug]]` cuando lo que se habla es de un proyecto que existe y la charla no está vinculada. La línea se quita
  del texto y aparece una tarjeta liviana: **«Esto parece de «X». ¿Sumarlo?»** con «Sumar» y «No es de ahí».
- **Respaldo barato:** si el agente no la pone, al cerrar la charla se compara lo hablado con el título y las palabras clave
  de cada proyecto (`similitud` / FTS5, como la memoria). No usa embeddings: la Pi no da.
- «No es de ahí» se recuerda para esa charla y ese proyecto: no se vuelve a sugerir.

### Sumar lo de una charla a un proyecto
«Sumar» corre una extracción aparte (`correrSinAgente`, como `chat-tareas.ts`) que propone:
- líneas para la bitácora (lo que se decidió o avanzó),
- hitos nuevos o cambios de fecha,
- tareas (las mismas que «¿Sacamos tareas?», ya asociadas al proyecto),
- si hace falta, un cambio de objetivo (marcado aparte).

Revisás, sacás lo que no va y aprobás. La charla queda vinculada: lo que siga ahí ya sabe del proyecto, y lo nuevo se
propone sumar al final de la charla, sin preguntar otra vez si es del proyecto.

### Convertir una charla en proyecto
- Al final de una charla larga, junto a «¿Sacamos tareas de esta charla?», aparece **«¿Lo armamos como proyecto?»** cuando
  la charla tiene pinta de largo plazo (fechas futuras, varias etapas, se retomó en días distintos, varios agentes) y no
  se parece a ningún proyecto existente (si se parece, se sugiere sumarla a ese).
- La extracción propone título, objetivo, responsable, participantes, hitos y primeras tareas; se aprueba en una sola
  tarjeta y la charla queda vinculada.
- También se puede pedir a mano desde el menú ⋯ de la charla («Convertir en proyecto» / «Sumar a un proyecto…»).

## En pantalla
Menos cosas a la vez (la app ya se ve cargada).
- **Trabajo** suma un tercer grupo, «Proyectos», con su «+». Cada ficha muestra el título y una línea (estado · próximo
  hito); la bitácora y lo vinculado van plegados.
- **La página del proyecto:** objetivo arriba, una acción principal («Pedir revisión»), el resto en ⋯.
- **En la charla:** un chip chico con el proyecto vinculado bajo el título; tocarlo abre el proyecto.

## Etapas
1. **Proyecto básico:** el archivo, las herramientas MCP, la vista en Trabajo y la página. Las charlas saben que existen
   (la sección «Proyectos de la oficina»).
2. **Charlas ↔ proyectos:** `[[proyecto: slug]]` y la tarjeta «¿Sumarlo?», la extracción para sumar, «¿Lo armamos como
   proyecto?», vincular charlas, el menú ⋯.
3. **Que se mueva solo:** asociar tareas, flujos y entregas, la bitácora automática y la revisión periódica.
4. **Avisos:** trabados en el Parte del día y en Hoy, y el respaldo por similitud al cerrar una charla.

## Preguntas abiertas
- ¿Alcanza con un responsable o hace falta un equipo con roles?
- ¿Cada cuánto conviene la revisión periódica por defecto?
- ¿Los temas en seguimiento de un agente pueden «subir» a proyecto?
