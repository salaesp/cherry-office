# Diseño unificado de Oficina: reglas y piezas de la interfaz

La referencia para quien toque `oficina/ui/`. Salió de la consolidación de diseño de noviembre de 2026 (boceto aprobado:
`bocetos/diseno-unificado.html`). Donde `docs/plan-coherencia-ui.md`, `docs/plan-estilo-apple.md` o
`docs/plan-ui-presentacion.md` digan otra cosa, vale esto.

**Regla de oro: una pieza no se retoca en la pantalla.** Si a una pantalla le falta algo, se agrega a la pieza (en
`base.js` y en la sección PIEZAS de `estilo.css`, retrocompatible) y se anota acá; nunca con `style: {…}` ni con una
clase de pantalla que pise la pieza.

## 0. Las reglas

### Menos por pantalla
La queja de fondo del usuario: «Esto es mucha data toda junta, muy comprimido todo». Ante la duda entre mostrar y
plegar, plegar; entre apretar y dar aire, dar aire.
- **El título tiene su propia línea.** En el celular, «‹ Volver» va arriba solo (barra de navegación) y el título abajo,
  entero, hasta dos renglones. En la compu, «‹ Volver» va en una línea chica arriba de la cabecera. El título de una
  pantalla nunca se corta con «…».
- **Una sola línea de datos bajo el título**: quién y cuándo, más la insignia de estado. Lo demás (origen, costo, ids,
  rutas, modelo) va al «⋯» (su renglón al pie) o a un bloque plegado.
- **Hasta dos botones a la vista por zona, uno solo relleno** (tres como máximo en un pie de compu). Lo demás va al «⋯».
  Lo destructivo (Borrar, Cancelar algo en curso) va en el «⋯», en rojo, nunca al lado de «Guardar».
- **Lo que se repite va en una caja con filas**, no en pastillas o botones sueltos apilados.
- **En una fila, a la derecha va una sola cosa**: el botón si hay algo para hacer, la insignia si hay algo para saber o
  la flecha si solo se abre (más un «⋯» opcional).
- **Sin tarjeta dentro de tarjeta** y **sin raya de color al costado** para marcar estado o selección.

### Medidas
- **Espacios**: 4 · 8 · 12 · 16 · 24 · 32, sin valores intermedios nuevos. 24 entre bloques, 8 dentro de un bloque,
  12–16 de relleno de caja.
- **Letra**, seis roles (compu / celular): rótulo 11/12 (600, MAYÚS, .05em, `--tenue`) · bajada 12/13 (`--suave`) ·
  cuerpo 13/15 · lectura 15/16 (interlineado 1.55) · título 17/22 (600; 700 en el celular) · grande 22/28 (700). Pesos
  400, 500, 600 y 700 (este solo en títulos del celular y grandes). En CSS: `font-size: var(--letra-…)`, nunca un número.
- **Radios**: `--r-chico` 6 · `--r-control` 8 · `--r-caja` 12 · `--r-hoja` 16 · píldora 999px · círculo 50%.
- **Sombras**: `--sombra` (baja), `--sombra-alta` y el anillo fino de caja `--anillo`. Foco: el anillo `--foco`.
- **Alturas**: controles 28 chico · 32 normal · 44 táctil (celular). Filas 48 en la compu, 56 en el celular; compacta 36.
- **Hojas**: tres anchos (420, 520, 680). **Ventana de sección en compu**: dos anchos (lectura y trabajo).

### Cinco estados
Una palabra y un color cada uno, siempre con `App.estado`: **Trabajando** (info, con giro) · **Te espera** (aviso: el
ámbar es SOLO para lo que espera al usuario) · **Falló** (peligro) · **Listo** (ok; «Revisada» también es ok) · neutro gris
para lo que no corre («En pausa», «Cancelada», «Se cortó», «Saltado», «Por empezar», «Borrador»). El punto de color queda solo para
«nuevo / sin leer»; nada de opacidad ni de puntos como estado. Una advertencia no se pinta como error.

### Nombres
«Nueva charla» · «Nueva reunión» · «Nueva tarea» · «Nuevo flujo» · «Correr un flujo» · «Contratar agente» ·
«Nuevo departamento» · «Guardar» · «Todo al día» (nada pendiente) · «Te esperan» (grupo de lo que te necesita) ·
«Para revisar» (entregas sin revisar) · «Entregas» (nunca «Entregables» a la vista; la ruta `#/archivos/entregables` no
cambia) · «Conectar / Probar / Cambiar / Desconectar / Borrar» · «Equipo» (en la compu y en el celular). Una sola lista de
acciones «Nuevo…» (`App.accionesNuevo`, app.js) de la que salen el menú Nuevo, la paleta ⌘K, el menú Más del celular y
los botones de las listas. Un solo «hace cuánto» (`App.hace`) y un solo plural (`App.plural`).

## 1. Dónde vive cada cosa
- **Tokens** (colores claro y oscuro, letra, radios, sombras, capas `--z-*`, duraciones `--t-*`, estructura): solo en el
  `:root` de `oficina/ui/estilo.css` (y su bloque oscuro). Ningún otro archivo define colores de tema.
- **Piezas**: los helpers `App.*` en `oficina/ui/base.js` y su forma en la sección **PIEZAS** al final de `estilo.css`
  (con el tema oscuro por los tokens y el celular en `@media (max-width: 720px)`).
- **Un CSS por área** (cargados en el orden de `oficina/index.html`), con lo propio de sus pantallas: `parte.css` (la
  Bandeja, propuestas y reporte de la secretaría), `dock.css` (el dock, Hoy, las listas de sección y la pantalla de
  inicio), `tarjetas.css` (las tarjetas de la charla), `chat-rico.css` (la charla: código, artefactos, archivos),
  `ficha.css` (la ficha del agente, contratar, departamentos, reuniones), `trabajo.css`, `flujos.css`, `creador.css`,
  `archivos.css` (Biblioteca, Memoria, Conocimiento, la carpeta), `revisar.css`, `ajustes.css` (Ajustes y lo que cuelga
  de ahí: WhatsApp, Instagram, secretos, secretaría, celular, avisos), `obra.css` (la obra al actualizar) y `apple.css`
  para lo propio de mac/iOS (ventana mac, hoja iOS, `.gf-*` de los formularios, `.ft-*`, `.modo-*`, `.rn-*`, alertas).
- **La oficina pixel** (`oficina/ui/pixel/`) queda aparte: no usa estas piezas.

## 2. Criterio de «celular» (uno solo)
- **Forma** (dónde va «‹ Volver», cuántos botones entran, menú u hoja de acciones): ancho ≤ 720 px. CSS:
  `@media (max-width: 720px)`. JS: **`App.angosto()`**. Nada de `window.matchMedia(...)` suelto ni `App.movil` para decidir
  la forma.
- `App.movil` / `html.modo-movil` = la app instalada en el teléfono (sin oficina pixel, otras pestañas). Solo para qué
  funciones hay (por ejemplo, el Creador y Contratar son de la compu: en la app del celular no se ofrecen). `App.tactil()`
  = cómo se escribe (Enter no manda, las hojas no enfocan solas).
- Lo que en el celular no entra: el botón lleva **`.solo-ancho`** (se esconde ≤720) y el mismo ítem va en el «⋯» con
  **`soloAngosto: true`** (App.menu lo muestra solo ≤720). También existe `soloAncho: true` para ítems de menú.

## 3. Fila + caja — `App.fila(op)`, `App.caja(hijos, clase?)`
- Clases: `.caja` > `.fila` (`.cmp` compacta 36 px, `.tocable`, `.sin-marca`, `.sub2`, `.sub2-angosto`) > `.fila-marca`
  (img o `.ico.<tono>`), `.fila-txt` > `.fila-tit` + `.fila-sub`, `.fila-der` (> `.fila-flecha`, insignia, botón,
  `.boton-mas`).
- `op`: `{marca: agente | 'icono' | nodo, tono?: 'info'|'aviso'|'ok'|'error', titulo, sub?, principal?: .btn.chico (o un
  control: interruptor, control partido), estado?: App.estado(...), flecha?: bool, mas?: ítems de App.menu (o función),
  notaMas?, alTocar?, cmp?, sub2?: true | 'angosto', clase?, etiqueta?: aria-label, title?}`. Con `alTocar` la fila es
  `role=button` y Tab + Enter/Espacio la abren.
- **A la derecha una sola cosa**: botón | insignia | flecha. La flecha sale sola si hay `alTocar` y nada más. «⋯» opcional.
- **`sub2`**: la bajada en hasta dos renglones; `true` siempre (un fragmento de búsqueda: Biblioteca, Conocimiento),
  `'angosto'` solo en el celular (una conexión de Ajustes con su motivo de error).
- **En el celular, con insignia Y botón** no entra el título: la insignia baja sola al principio de la bajada
  (`.fila-sub-estado`) y la bajada pasa a dos renglones.
- **Siempre dentro de una caja.** Varias cajas con título: `App.seccion(titulo, App.caja(filas))`. Lo que se abre debajo
  de una fila (un selector, las corridas de una tarea) va en la misma caja, en un contenedor de la pantalla, no en otra caja.
- Ejemplo (entregables.js, `filaEntrega`):
  ```js
  return App.fila({ marca: marcaDe(e), titulo: tituloLista(e), sub: nombreDe(e) + ' · ' + App.hace(e.creada),
    principal: principal, estado: estado, flecha: !principal && !estado, mas: mas.length ? mas : null, alTocar: ver });
  cont.appendChild(App.caja(orden.map(function (x) { return filaEntrega(x[2], porEntrega[x[2].id], alCambiar); })));
  ```
- Las corridas de una tarea son filas compactas: `App.Tareas.renglonCorrida(agente, ejecucion, {tid, antes, unica})`.

## 4. Insignia de estado — `App.estado(clave, {texto?, title?})` → `span.insignia.estado.<tono>`
| clave | palabra | tono |
|---|---|---|
| `trabajando` (alias: corriendo, en_curso, en_marcha, ejecutando) | Trabajando + giro | info |
| `te_espera` (tu_permiso, espera_tu_ok, esperando_aprobacion, esperando_persona, esperando_permiso, te_toca, sin_revisar, pendiente…) | Te espera | aviso |
| `fallo` (error, con_error, trabada, se_trabo, fallida) | Falló | error |
| `listo` (hecha, hecho, termino, creada, terminada) | Listo | ok |
| `revisada` | Revisada | ok |
| `en_pausa` `cancelada` `saltado` `por_empezar` `borrador` `reemplazada` `descartada` | (su palabra) | neutro |
| `cortada` (un paso cortó la corrida de un flujo o de una cadena) | Se cortó | neutro |
- También acepta la palabra vieja tal cual («Sin revisar», «Con error», «Corriendo»…). Clave desconocida → neutra con
  ese texto. `texto` cambia la palabra y conserva tono y giro: `App.estado('trabajando', {texto: 'Conectando'})`.
- Las claves de la API (estados de corridas, pasos, ejecuciones) se pasan tal cual: son alias de la tabla. La única
  excepción conocida: un paso de flujo `pendiente` es «Por empezar» (flujos.js, `ESTADO_PASO`).
- `App.estado.de(clave)` → `{clave, palabra, tono, giro}`; `App.estado.tabla`.
- `.insignia` es siempre rellena: `.ok .aviso .error(.peligro) .info` + neutra.

## 5. Cabecera de panel — `App.cabPanel(op)` → `div.der-cab.cab-panel`
- `op`: `{titulo, sub?: texto|nodo (UNA línea: quién · hace cuánto), estado?: App.estado(...), icono?: 'nombre' |
  agente | nodo, volver?: {texto, accion, titulo?}, mas?: ítems (o función: se arma al tocar), notaMas?: texto|función
  (renglón al pie del «⋯»), acciones?: [botones] (pocos: «+ Nuevo»), cerrar?, sinVolver?: bool, clase?}`. Devuelve el
  nodo con **`.ponerSub(x)`** y **`.ponerEstado(insignia)`**.
- Compu: «‹ Volver» en su línea chica; marca 40; título 17 entero; bajada + insignia; a la derecha acciones, «⋯», ×.
  Celular: barra «‹ Volver» (azul) + «⋯» arriba, título 22/700 abajo, bajada con la cara chica (20) y la insignia a la
  derecha. Sin `volver`, en el celular pone «‹ <lista de la sección>» (App.Nav.listaPadre); sin lista (primer nivel:
  Bandeja, Trabajo) no hay barra y las acciones van al lado del título.
- **`sinVolver: true`**: el primer nivel de una lista (Equipo, Archivos en la columna de sección): ni «‹ Volver» ni ×.
- `App.hojaEnPanel(op, modo)` acepta lo mismo (`volver`, `estado`, `mas`, `notaMas`) y su objeto trae `.sub(x)` y `.estado(x)`.
- **Volver, un solo constructor**: `App.volver(texto, accion, {titulo?, clase?})` → `button.volver` (la forma la pone el CSS).

## 6. Pie de acciones — `App.acciones(izq, der, {mas?, nota?})` y «⋯» — `App.botonMas(items, {nota?, titulo?})`
- `izq`: lo secundario, a la izquierda; `der`: nodo o lista, a la derecha; el ÚLTIMO es el principal y el único
  `.btn.primario`. Máx. 3 botones en compu. En el celular el pie de un panel (`.der-pie`) muestra botones de 44
  repartidos a lo ancho: **hasta dos**; el tercero lleva `.solo-ancho` y va al «⋯» con `soloAngosto: true`.
- `App.botonMas(items, {nota})`: el «⋯». `items` = ítems de `App.menu` o una función. `nota` = renglón chico al pie
  (`{pie: texto}` en App.menu): de dónde salió, cuánto costó, qué modelo usa.
- Botón de peligro único: **`.btn.peligro`** (`.primario.peligro` lleno, solo en la alerta de confirmar).
  `App.confirmar/preguntar` usan `App.boton.cancelar`. Prohibido a mano: `span{flex:1}`, `marginRight:auto`, flex inline.

## 7. Estado vacío — `App.vacio(icono, titulo, texto?, botones?)` → `div.nav-vacio`
Ícono, una frase, una línea de qué va a aparecer, un botón opcional. Nada pendiente: **«Todo al día»**.

## 8. Aviso en caja — `App.avisoCaja(tono, contenido, {icono?, giro?, acciones?})` → `div.aviso-caja.<tono>`
`tono`: `'info' | 'aviso' | 'error'` (una advertencia es `aviso`, NO `error`). `giro: true` = algo trabajando.
`acciones`: botones chicos a la derecha; **en el celular bajan debajo del texto**. Una lista (`ul`/`li`) adentro tiene
su forma en la pieza. Ejemplo: `App.avisoCaja('info', 'Está trabajando en esto ahora.', { giro: true, acciones: [mirar] })`.

## 9. Título de grupo, texto de apoyo, elegir, elegido
- Título de grupo: **`App.seccion(titulo, hijos, {cuenta?, accion?, ayuda?})`** (`h4.seccion-tit.rot`; `accion` a la
  derecha) o un rótulo suelto `h('div.rot', texto)`.
- Texto de apoyo: **`.ayuda`** (debajo de una caja o de un campo); entre etiqueta y control: `.ayuda.antes`. Alias que
  quedan por compatibilidad: `.ajuste-ayuda`, `.grupo-form-nota`, `.seccion-ayuda`.
- Elegir: 2 opciones = **`App.interruptor(valor, alCambiar, etiqueta)`** · 3–5 = control partido **`App.elegir({forma:
  'segmento', opciones, valor, alCambiar, etiqueta, ancho?})`** → `.seg` con `.seg-op`, pulgar blanco · más = lista
  (`App.elegir({forma: 'lista'})`) o **`App.menu`** (las seis partes de la ficha del agente en el celular: un botón con
  la que se ve que abre el menú). Nada de `<select>` nativos ni casillas/radios crudas.
- Elegido: una sola clase, **`.sel`** (también el riel/dock y el día de la Agenda; `gestos.js` mira `.sel` o aria).

## 10. Tarjeta de la charla — `App.Tarjetas.caja(op)` → `div.tj.<clase>`
`op`: `{clase, icono, titulo, estado?: clave/palabra de App.estado o nodo, cuerpo: [nodos], botones?: [.btn.chico]}`.
Ícono de tipo 24 radio 6, título 13/600, insignia arriba a la derecha, cuerpo 13 sin borde propio, botones a la derecha:
**rechazar primero sin relleno, principal al final relleno**. En los permisos: `[No] [Permitir siempre] [Permitir una vez]`.

## 11. Caja agrupada (formularios y Ajustes) — `App.grupoForm(filas, nota?)` y `App.ajuste(titulo, ayuda?, control)`
- Las dos rinden la MISMA fila `.gf-fila` (44 de alto, 48 en celular, etiqueta a la izquierda, control a la derecha,
  separador fino).
- `App.grupoForm`: `.grupo-form-caja > .grupo-form > .gf-fila`, nota debajo (`.ayuda`). Cada fila es `[etiqueta, control,
  op?]` con `op = {ayuda?: texto entre la etiqueta y el control, opcional?: «(opcional)» tenue, ancho?: la etiqueta arriba
  y el control abajo a lo ancho (texto largo, chips, deslizador), clase?}`. **Una etiqueta con ayuda crece** y el control
  queda a la derecha, como en `App.ajuste`.
- `App.ajuste`: una `.gf-fila.ajuste` suelta con su ayuda bajo el título; las seguidas se ven como una sola caja. **No
  tiene márgenes propios**: los pone el bloque (`App.Ajustes.grupo`). En el celular el control baja debajo del título.
- **Ajustes** tiene su molde (ajustes.js, también para whatsapp.js, instagram.js, secretos.js, secretaria.js,
  celular.js, push.js y las secciones General y Permisos): `App.Ajustes.bloques([...])` (bloques separados 24),
  `App.Ajustes.grupo(titulo, [App.ajuste…], ayuda)`, `App.Ajustes.lista(titulo, [App.fila…], ayuda)` y
  `App.Ajustes.conexion(op)` (una conexión: estado con `App.Ajustes.estadoConexion`, UNA acción a la vista, lo demás en
  «⋯»). Ajustes se guarda solo, con `App.guardado` + «Deshacer».

## 12. Cuerpo y lectura
- **`div.der-cuerpo > div.cuerpo-panel`**: bloques separados 24, relleno 16 (8 arriba). Las secciones, cajas y avisos van
  como hijos directos; un hijo `div` vacío no ocupa lugar. Dentro de un bloque, 8. Sirve también dentro de una hoja
  (la hoja de una tarea: `div.ver-tarea.cuerpo-panel`).
- Texto de lectura (una entrega, un documento): **`.lectura`** (15/1.55, 16 en celular).

## Cómo migrar o armar una pantalla
1. Anotá CADA acción de la pantalla (botones, links, insignias-link). Ninguna puede desaparecer: a la vista (máx. 2–3) o
   al «⋯».
2. Cabecera: `App.cabPanel` con `volver`, `titulo`, `sub` = «quién · hace cuánto», `estado`, `mas` (función) y `notaMas`.
   Lo que llega después: `cab.ponerEstado()` / `ponerSub()`.
3. Cuerpo: `h('div.der-cuerpo', h('div.cuerpo-panel', …))`. Lo que se repite → `App.seccion(título, App.caja(filas))` con
   `App.fila`. Avisos → `App.avisoCaja`. Texto largo → `.lectura`.
4. Pie: `App.acciones(izq, der)`; el último de `der` es el único `.primario`.
5. Listas: filtros armados una vez (`App.elegir({forma: 'segmento'})` + «Filtrar» en un menú); vacíos con `App.vacio`;
   errores con `App.avisoCaja('error', …)`.
6. Estados con `App.estado`. Nombres de §0.
7. Sin estilos inline salvo lo que depende de un dato (ancho de una barra, color de un departamento, posición, alto de
   un textarea, geometría de gestos y de la oficina pixel); mostrar/ocultar con `.oculto` o `hidden`. Borrá el CSS que
   quede sin uso (grep en todo `oficina/` antes: hay clases que se arman concatenando, como `.etq-*`, `.ancho-*`,
   `.modo-*`/`.tipo-*` de Revisar, `.wa-ini.t0`–`.t4`, `.ctx-c-*`).
8. Probá compu (1440×900), celular (390×844) y oscuro, con el «⋯» abierto, y mirá la consola (`pageerror` y
   `console.error`).
