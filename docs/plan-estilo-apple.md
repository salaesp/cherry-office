# Estilo Apple: estructura y flujos de macOS e iOS

> **Nota (nov. 2026):** [`docs/diseno-unificado.md`](diseno-unificado.md) reemplaza a este documento donde se contradigan
> (reglas de «menos por pantalla», medidas, cinco estados, nombres y piezas canónicas).

Barrido de toda la interfaz (compu y celular), noviembre 2026. La idea no es copiar a Apple pieza por pieza, sino tomar
**cómo arma la experiencia** (navegación, jerarquía, cómo se elige, cómo se confirma) y dejar lo que hace reconocible a
la Oficina.

## Qué queda de la identidad
- Los tonos cálidos (`--fondo` #f2f0ec, los grises tirando a marrón) y la oficina pixel.
- El acento **grafito**: negro en claro, blanco en oscuro. Es el acento «Grafito» de macOS, así que no hace falta un azul.
- La letra del sistema (San Francisco en Mac y iPhone) y la base de 13px en la compu.
- Las burbujas de la charla: las tuyas siguen negras.

## Principios que se tomaron de Apple
1. **Relleno, no borde.** Botones secundarios, chips, buscadores y controles segmentados son grises rellenos, sin contorno.
2. **Lo elegido se marca con un relleno suave**, nunca con un contorno (lista, riel, Ajustes, ⌘K, detalles de la charla).
3. **Controles segmentados de verdad:** canal gris y un pulgar blanco que sobresale (Personas/Reuniones, Agenda/Todo y
   todas las elecciones cortas de `App.elegir`).
4. **Switches verdes** cuando están prendidos, como en iOS.
5. **Ajustes que se guardan solos.** En Ajustes › General el nombre se guarda al terminar de escribir, con «Deshacer»;
   ya no hay «Guardar».
6. **Confirmar es una alerta**, no una ventana: título adentro, sin barra, botones abajo (`App.confirmar`, `App.preguntar`).

## Compu (macOS)
- **Ventanas:** la barra de la ventana del riel y la de las hojas llevan el botón rojo de cerrar a la izquierda (la × aparece
  al pasar el mouse), **‹ ›** para volver e ir por el historial y el título, como Ajustes del Sistema o el Finder. En
  Windows la × queda a la derecha (`html.so-win`, en `base.js`).
- **Barra lateral traslúcida:** la columna de la lista y la barra de la ventana dejan ver la oficina borrosa detrás
  (`backdrop-filter`), como la barra lateral de macOS.
- **Ajustes como Ajustes del Sistema:** cada sección con su ícono blanco en un cuadradito de color, el contenido sobre
  gris y las opciones en cajas redondeadas (`App.grupoForm`; las filas `.ajuste` y las listas de `.renglon` seguidas se
  agrupan solas).
- **Menús de macOS:** vidrio, esquinas suaves y filas más bajas.

## Celular (iOS)
- **Barra de pestañas traslúcida** sin cajita alrededor de la elegida: la elegida se marca con el color del texto y un
  trazo más grueso. El «+» suelto de la barra se fue: crear algo se hace donde corresponde (redactar en Charlas, «+» en
  Trabajo).
- **Títulos grandes** en las pantallas de primer nivel (Charlas, Archivos, Trabajo, Hoy) y en Ajustes.
- **«‹ Lista» para volver:** lo que se abre desde una lista (una charla, la biblioteca, una entrega) tiene arriba a la
  izquierda la flecha con el nombre de la lista, en lugar de la × a la derecha (`App.botonAtrasMovil`,
  `App.Nav.listaPadre`). En la charla es solo la flecha, como en Mensajes; en sus detalles, «‹ Charla». Es un solo
  botón en toda la app: los «‹ Algo» dentro de un panel (`App.botonVolver`: Actividad → «‹ Bandeja», una corrida →
  «‹ Trabajo», una carpeta → «‹ carpeta de arriba») y el detalle de la Biblioteca o de un tema de la memoria
  (`App.volverEnBarra`, en la barra del panel, no dentro del contenido) se ven igual.
- **El Atrás del sistema hace lo mismo que «‹»:** las pantallas de adentro de una hoja (`hj.empujar`) y de un panel sin
  ruta propia (`App.subvista`, p. ej. Actividad) se anotan en el historial. Nunca cierra todo ni sale de la app desde
  una pantalla que tiene «‹».
- **Listas agrupadas** (insetGrouped): filas blancas en cajas redondeadas sobre gris, separadores finos que empiezan
  después de la cara y flechita en lo que lleva a otra pantalla. Charlas, Archivos, Reuniones y la lista de Ajustes.
- **Hojas que suben desde abajo** con una sola barra, como en iOS: [izquierda] título [derecha]. Sin agarradera ni ×
  (sobraban: hacían lo mismo que el gesto y que el botón del pie). Cada hoja marca sus botones con rol y `App.hoja` los
  pone en la barra en el celular y en el pie en la compu:
  - `App.boton.cancelar(hj)` → izquierda («Cancelar»);
  - `App.boton.principal(btn)` → derecha, en negrita (Guardar, Crear, Empezar…);
  - `App.boton.listo(hj)` / `App.boton.cerrar(hj)` → derecha como «Listo» si está solo, o izquierda como «Cerrar» si
    hay una acción principal;
  - sin ninguno, «Listo» a la derecha (`op.salida: 'cancelar'` pone «Cancelar» a la izquierda, para hojas de elegir).
  Lo demás del pie (Copiar, Descargar, «Nueva regla») queda abajo. Bajar con el dedo un formulario con algo escrito
  pregunta «¿Descartar los cambios?».
- **Pantallas de adentro de una hoja** (`hj.empujar({titulo})`, o `App.empujar(padre, op)` cuando no se sabe si el padre
  es una hoja): entran desde la derecha con «‹ Anterior» en la misma barra, y se anotan en el historial. Ajustes usa esto
  para cada sección; también Tu perfil (desde General), el historial de la secretaría, WhatsApp (leer un número, un
  chat), la memoria de la secretaría, borrar un departamento, editar una tarea y «Pedir cambios» en Revisar. En una
  pantalla de adentro no hay Cancelar ni Listo propio: «‹» es la salida, y a la derecha va su acción o el «Listo» de la
  hoja. En la compu `empujar` abre una hoja encima, como siempre.
- **Menús como hojas de acciones:** suben desde abajo sobre un velo, con «Cancelar» aparte (`App.emergente`).
- **Alertas centradas** con los botones como renglones separados por líneas finas (Cancelar a la izquierda).

## Dónde está
- `oficina/ui/apple.css`: toda la capa visual. Va última en `index.html` y retoca piezas de los otros CSS sin cambiarles
  la forma; si algo se ve raro, empezar por acá.
- `oficina/ui/base.js`: clase de plataforma (`so-mac`/`so-win`), hojas (barra de iOS, `App.boton`, `hj.empujar`,
  `App.empujar`) y `op.clase`, alertas, hojas de acciones, `App.botonAtrasMovil`, `App.botonVolver`,
  `App.volverEnBarra`, `App.subvista`, `App.grupoForm` y el ícono `redactar`.
- `oficina/ui/app.js`: barra de la ventana con cerrar y ‹ ›; Ajustes › General con guardado solo.
- `oficina/ui/nav.js`: `listaPadre()` y el título grande con «redactar» de Charlas en el celular.
- `oficina/ui/agente.js`: «‹» en la cabecera de la charla y «‹ Charla» en sus detalles (celular).
- `oficina/ui/ajustes.js`: colores de cada sección.

## Segunda etapa: cambios de UX (bocetos en `bocetos/ux-antes-despues.html`)
Revisados con el usuario en tres vueltas. Lo implementado:
1. **Avisos en un solo lugar.** Se fueron la pastilla de reunión, el banner de avisos, el punto verde de Equipo y la ayuda
   de teclado sobre la oficina. Queda un solo número en Bandeja (entregas + preguntas + avisos + permisos,
   `entregables.js` `pintarNumero`) y las señales de la oficina: el faro sobre el agente, el cartel del escritorio y
   «Te esperan» sobre la sala de reuniones (`App.Oficina.salaEspera`). «Contratá una secretaría» ya no flota: es una
   fila de «Primeros pasos» en la Bandeja que se puede cerrar.
2. **Bandeja unificada.** «Hoy», «Para revisar» y «Te piden permiso» son una sola lista, sin columna (`parte.js`).
   Cada entrega se resuelve en su fila: «Pedir cambios» o «Listo» (`propuestas.js` `tarjetaLista`). El informe del día
   pasó a «Actividad» (una línea al pie lleva ahí) y el historial de entregas vuelve con «‹ Bandeja».
3. **Agenda sin horas vacías.** Las horas vacías seguidas se juntan en un renglón «08:00 a 14:00 · libre» que se toca
   para crear una tarea; lo demás de la Agenda queda igual (`trabajo.js`).
4. **Charlas con lo último.** Debajo del nombre de cada persona, lo último que se dijeron y cuándo (en lugar del rol) y
   «Te pregunta» si hay una pregunta abierta (`nav.js` `pintarUltimos`).
5. **Nueva tarea.** Mismo orden arriba (para quién, nombre, consigna); tipo, días y hora juntos en «Cuándo», y archivos,
   modelo y esfuerzo plegados en «Más opciones» (`agente.js` `hojaTarea`).
6. **Flujo nuevo.** «✦ Proponer pasos» arma los pasos desde la descripción (`POST /api/flujos/borrador`,
   `backend/src/borrador-flujo.ts`); los pasos van primero y las palabras y los datos son fichas (`flujos.js`).
7. **Permisos.** La hoja de la primera vez es corta: dos opciones con «Automático» elegido y las advertencias detrás de
   «Más información» (`permisos.js`).
8. **Llamar a reunión.** Mismo orden (título, descripción, quiénes); participantes como fichas y tipo, rondas, líder y
   bandos como filas que se despliegan. Ahora también desde el celular (`reunion.js`).

## Gestos del celular (`oficina/ui/gestos.js`)
Los de iOS, que en la app instalada no da el navegador. Cada gesto aprieta el mismo botón que se tocaría a mano.
- **Volver:** deslizar a la derecha (desde el borde o desde cualquier parte de una pantalla con «‹»). La pantalla sigue
  al dedo y deja ver la de atrás: la lista debajo de una charla, la charla debajo de sus detalles, la pantalla anterior
  de una hoja (la lista de Ajustes debajo de una sección).
- **Cambiar de costado:** el día de la Agenda, Agenda | Todo, Personas | Reuniones y, pasado el borde, la sección vecina
  de la barra de abajo (Bandeja · Charlas · Trabajo).
- **Cerrar:** deslizar hacia abajo una hoja (desde su barra, o desde el contenido si está arriba de todo) o un menú.
- **Actualizar:** tirar hacia abajo una lista que está arriba de todo.
No hay acciones al deslizar una fila (aprobar, archivar): el usuario las descartó.

## Lo que falta (siguiente pasada)
- **Reglas** todavía tiene «Guardar»: pasarla a guardado solo por regla, con «Deshacer».
- Los detalles de la charla en el celular y las pantallas de contenido (Biblioteca, Trabajo › Todo) todavía no usan
  listas agrupadas.
- La barra de navegación del celular no se achica al hacer scroll (título grande → título chico, como en iOS).
- Deslizar una fila para archivar o borrar (acciones al deslizar de iOS).
- Las pestañas con subrayado (`.pestanas`) podrían pasar a controles segmentados.
- Probar el vidrio (`backdrop-filter`) en máquinas lentas: si la oficina animada detrás cuesta, bajar el desenfoque o
  sacarlo de la lista.
