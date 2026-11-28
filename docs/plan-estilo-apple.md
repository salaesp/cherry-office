# Estilo Apple: estructura y flujos de macOS e iOS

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
  `App.Nav.listaPadre`). En la charla es solo la flecha, como en Mensajes; en sus detalles, «‹ Charla».
- **Listas agrupadas** (insetGrouped): filas blancas en cajas redondeadas sobre gris, separadores finos que empiezan
  después de la cara y flechita en lo que lleva a otra pantalla. Charlas, Archivos, Reuniones y la lista de Ajustes.
- **Hojas que suben desde abajo** con agarradera, título centrado, × en un círculo gris y botones grandes.
- **Menús como hojas de acciones:** suben desde abajo sobre un velo, con «Cancelar» aparte (`App.emergente`).
- **Alertas centradas** con los botones como renglones separados por líneas finas (Cancelar a la izquierda).

## Dónde está
- `oficina/ui/apple.css`: toda la capa visual. Va última en `index.html` y retoca piezas de los otros CSS sin cambiarles
  la forma; si algo se ve raro, empezar por acá.
- `oficina/ui/base.js`: clase de plataforma (`so-mac`/`so-win`), hojas con agarradera y `op.clase`, alertas,
  hojas de acciones, `App.botonAtrasMovil`, `App.grupoForm` y el ícono `redactar`.
- `oficina/ui/app.js`: barra de la ventana con cerrar y ‹ ›; Ajustes › General con guardado solo.
- `oficina/ui/nav.js`: `listaPadre()` y el título grande con «redactar» de Charlas en el celular.
- `oficina/ui/agente.js`: «‹» en la cabecera de la charla y «‹ Charla» en sus detalles (celular).
- `oficina/ui/ajustes.js`: colores de cada sección.

## Lo que falta (siguiente pasada)
- **Reglas** todavía tiene «Guardar»: pasarla a guardado solo por regla, con «Deshacer».
- Los detalles de la charla en el celular y las pantallas de contenido (Biblioteca, Trabajo › Todo) todavía no usan
  listas agrupadas.
- La barra de navegación del celular no se achica al hacer scroll (título grande → título chico, como en iOS).
- Deslizar una fila para archivar o borrar (acciones al deslizar de iOS).
- Las pestañas con subrayado (`.pestanas`) podrían pasar a controles segmentados.
- Probar el vidrio (`backdrop-filter`) en máquinas lentas: si la oficina animada detrás cuesta, bajar el desenfoque o
  sacarlo de la lista.
