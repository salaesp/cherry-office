# El charm

Un dispositivo de bolsillo para hablarle a la secretaría de la oficina y ver lo que te espera: mantenés apretado el botón del costado, hablás,
y en la charla aparece lo tuyo y la respuesta a medida que la escribe (en texto, o en voz si la tocás). **Inicio** en el medio (la
secretaría grande y sola, con el mismo globo que en la oficina; abajo, lo de ahora en una tarjeta: un aviso, la reunión que se acerca, el
temporizador, lo que te espera; la hora, al tocarla); desde arriba los **Ajustes**, desde abajo **Hoy** (lo de ahora abierto, lo que te espera y la agenda), a la izquierda la **Charla** y a la derecha la
**Biblioteca**; los avisos los trae ella a Inicio y la llamada aparece encima. Al lado de cada botón del costado va un ícono que dice qué hace. La charla es la misma
que en la web: se sigue de un lado o del otro. Cómo se usa: `firmware/charm/README.md`.
Hardware: **Waveshare ESP32-S3-Touch-LCD-1.83**: ESP32-S3 con 16 MB de flash y 8 MB de PSRAM, pantalla IPS táctil de 1,83" a color
(240 × 284, ST7789P, táctil CST816), dos micrófonos (ES7210, que también sirve para cancelar el eco) y parlante (ES8311), chip de batería
AXP2101 (carga, porcentaje y el botón PWR), acelerómetro QMI8658, reloj PCF85063, microSD, wifi 2,4 GHz y Bluetooth LE.
La pantalla refresca al instante: la cara va a color, los estados se animan y la respuesta se recorre con el dedo.

La primera versión era para la **Waveshare ESP32-S3-ePaper-1.54** (e-paper en blanco y negro, que refresca despacio). Ese firmware nunca se
llegó a probar y se reemplazó por el de la placa nueva; quedó en la historia de git. La oficina sigue sirviendo la cara en blanco y negro
para esa placa.

## Estado
- **Servidor: hecho** (`backend/src/charm.ts`, `push.ts`, `voz-remota.ts`). Probado con tests y con `tools/charm/simulador.mjs`, sin hardware.
- **Firmware:** la versión 1 **anda en la placa**. La 2.x (el Bluetooth, el puente, la llamada en vivo) y la **3.0** (las pantallas nuevas,
  según el lienzo «Charm: pantallas elegidas») están escritas y compilan con el paquete real de la placa, la lógica y las pantallas se prueban
  en la compu, pero **falta probarlas en la placa** (el README dice qué mirar).
  Trae todo lo que necesita (`NOTICE.md`): `bash firmware/charm/compilar.sh`.

## Cómo se vincula
1. En la oficina abierta en el celu (Chrome en Android): Ajustes › Dispositivos › **Sumar charm**. El celu busca el charm por Bluetooth LE.
2. Los dos muestran el mismo número de seis cifras (emparejamiento con comparación de números) y se acepta en los dos.
3. El charm le pasa al celu las redes wifi que ve; se elige una y su clave (o «Sin wifi», para usarlo solo con el puente).
4. El celu pide un código de un solo uso, el charm se conecta al wifi, prueba las direcciones de la oficina que le pasó el celu y canjea el
   código (`POST /api/dispositivos/canjear`; si no tiene wifi, por el puente). Guarda el **token** y la dirección en su memoria flash (NVS).

El token del charm tiene **alcance `charm`**: solo vale en `/api/charm/*`. Si se pierde o lo roban, no abre nada más de la oficina, y
se revoca en Ajustes › Dispositivos. El vínculo Bluetooth queda guardado en los dos: el puente no pide el número otra vez.

## Si dice «Sin conexión»
El charm llega a la oficina por **wifi directo** (necesita una dirección que se vea desde ese wifi: la pública o la de la red de casa; la de
Tailscale, `….ts.net`, solo si la oficina está publicada con Funnel, porque el charm no está en Tailscale) o por **el puente del celu** (que sí
está en Tailscale). Al sumarlo, `POST /api/dispositivos/codigo {tipo: 'charm'}` devuelve `bases`: las direcciones de la red de casa, la pública
(`HQ_URL_PUBLICA`), los nombres de `HQ_HOSTS` y la que usó el celu, en ese orden. El charm guarda todas, usa la que anduvo y, si por wifi no
puede ni conectarse, prueba las otras (como mucho cada 2 minutos) y se queda con la que contesta. Si no llega a ninguna y el puente está
abierto, va por el celu y sigue por ahí 3 minutos antes de volver a probar el wifi. Si al sumarlo ninguna se veía desde el wifi, el estado
`listo` por Bluetooth trae `soloCelu: true` y el celu avisa que va a andar solo con el puente.

**Al despertar** (del sueño profundo arranca de cero) lo que más tarda es el wifi: buscar la red canal por canal, conectarse y pedir la IP.
Para que sea más rápido: guarda el canal y el punto de acceso de la última vez en la memoria que sobrevive al sueño y va directo (si no
sirve, busca la red como siempre); no corta el intento de conectarse que empezó al arrancar (antes el primer pedido lo cortaba y empezaba de
nuevo); muestra lo que trajo la oficina sin esperar a la cara, y la cara queda guardada para el próximo despertar (no la vuelve a pedir si
no cambió la secretaría). La cara también queda guardada cuando lo apagás (en las preferencias, `cara`): al prenderlo se dibuja enseguida y
la de la oficina se pide igual una vez, justo después de lo primero y antes de las charlas y la Biblioteca, por si cambió sin cambiar el nombre. Si lo último anduvo por el celu, el primer pedido espera hasta 8 s a que el celu se reconecte (o a que conecte el
wifi, si por wifi se llegaba) en vez de ir por wifi y fallar. El monitor serie dice cuánto tardó: `[wifi] conectado … ms después de
arrancar` y `[arranque] lo primero de la oficina llegó … ms después`. Arriba a la derecha en Inicio (como la barra de Android) y en los Ajustes, dos íconos dicen por dónde está
conectado (wifi y Bluetooth: verde el que se usa, gris el que está, apagado el que no).

En el charm, tocar «Sin conexión» (o Ajustes › Conexión) muestra el camino, la dirección, cuándo anduvo por última vez y el último error en
palabras; cada falla también sale por el monitor serie. Qué significa cada mensaje: `firmware/charm/README.md`, «Si dice Sin conexión».

Si no llega a conectar, el motivo sale de la conexión segura misma (`esp_http_client_get_and_clear_last_tls_error`: el error de ESP-TLS, el
de mbedTLS y las banderas del certificado) y del `errno`; si el nombre da una IP de Tailscale (100.64.0.0/10), lo dice. Los códigos van
chiquitos al final del mensaje. mbedTLS reserva primero de la memoria interna y, si no alcanza (con el Bluetooth prendido pasa), de la PSRAM
(`mbedtls_platform_set_calloc_free`).

## Protocolo
Todos los pedidos van con `Authorization: Bearer <token>`.

| Pedido | Qué hace |
|---|---|
| `GET /api/charm/estado` | `{ok, secretaria}`: comprueba la conexión y con quién habla (`null` si nadie la atiende) |
| `GET /api/charm/inicio?desde=<n>` | Lo que muestra el charm: la hora de la oficina, `agenda` (lo que queda de hoy, hasta 12: `[{hora, texto}]`; y `proximo`, el primero, para los charms de antes de la 3.0), las tarjetas de lo que te espera, `recordar` (cuánto hay «Para recordar»), los avisos nuevos desde el número `desde`, si hay firmware más nuevo y `haciendo`, qué está haciendo ella en la oficina (`pensando`, `leyendo`, `escribiendo`…, como en `/api/actividad`, o el globo de la herramienta si tiene uno propio: `agenda`, `mensaje`, `plata`, `telefono`, `alcelu`; el charm le pone el mismo globo que la oficina) |
| `POST /api/charm/transcribir` | `{texto}`: el audio a texto. WAV PCM 16 bits tal cual, o IMA ADPCM 16 kHz mono con `?formato=adpcm` (el que llega por el puente). De 0,3 a 60 s |
| `POST /api/charm/preguntar` `{texto, sesion, voz?, vivo?, tarjeta?, accion?, archivo?}` | `{reply, sino?, opciones?, hecho?, temporizador?, hechos?}`. Sin `tarjeta`, el texto va a la secretaría en la charla `sesion` (como nota de voz si `voz`); `sino` dice si terminó con una pregunta de sí o no, y `opciones`, las que ofreció para elegir (de 2 a 4, cortas: una lista al final o «¿Martes o jueves?»), para tocarlas. `temporizador` (`{segundos, texto}`) es uno que pediste («poné 7 minutos para la pasta»): la secretaría lo pide con una línea `[[temporizador: …]]` que no se ve, y el charm lo cuenta solo y suena aunque esté dormido. `hechos` (`[{id, texto}]`) es lo que hizo mientras contestaba (acciones ya hechas): se puede deshacer. Con `archivo` (el `id` de la Biblioteca), la pregunta es sobre ese archivo. Con `tarjeta`, es la respuesta hablada a esa tarjeta. Con `vivo: true` no espera: `{id}` |
| `GET /api/charm/respuesta?id=<id>` | La respuesta en vivo: `{texto, haciendo?, globo?}` mientras escribe (lo que lleva escrito, qué herramienta usa y su globo, si tiene uno: la llamada lo muestra) y al final `{listo: true, reply, sino?, opciones?, temporizador?, hechos?}` o `{listo: true, error, status}`. El charm pregunta cada 0,7 s (1,5 s por el celu) |
| `POST /api/charm/tarjeta` `{id, accion, texto?}` | `{ok}`: un botón de una tarjeta (lo mismo que los botones de los avisos del celular) |
| `GET /api/charm/recordar` | `{total, items: [{id, tema, hecho, de?}]}`: «Para recordar», lo que se propone sumar a la memoria de las charlas (los primeros 10) |
| `POST /api/charm/recordar` `{id, accion}` | `{ok}`: `accion` es `sumar` o `descartar` |
| `POST /api/charm/deshacer` `{id}` | `{ok}`: deshace una de las `hechos` (como «Deshacer» en las acciones de la oficina; 409 si ya no se puede) |
| `GET /api/charm/biblioteca` | `{archivos: [{id, titulo, linea, cuando}]}`: la Biblioteca, lo más nuevo primero (hasta 30). `linea` es la primera frase del resumen (o «Leyéndolo…») y `cuando`, cuándo cambió (segundos) |
| `GET /api/charm/archivo?id=<id>` | `{tipo, cuando, titulo, resumen, datos: [{nombre, valor}]}`: la ficha de un archivo, con hasta 3 datos clave («Vence: marzo de 2027») |
| `POST /api/charm/mandar` `{id}` | `{ok, celus}`: «Mandar al celu», un aviso a los teléfonos con avisos prendidos que abre el archivo en la oficina (409 si no hay ninguno) |
| `POST /api/charm/hablar` `{texto}` | `audio/wav` 16 kHz mono: la respuesta en voz, con la voz de Ajustes › Voz. Con `?formato=adpcm8`, IMA ADPCM de 8 kHz (lo que viaja por el celu) |
| `GET /api/charm/charlas` | `{charlas: [{sesion, titulo, cuando, n}]}`: las últimas charlas con la secretaría (también las de la web), la más reciente primero, hasta 6. `titulo` es lo primero que se dijo y `cuando` el último mensaje (segundos) |
| `GET /api/charm/charla?sesion=<uuid>` | `{sesion, n, titulo, intercambios: [{tuyo, respuesta}]}`: los últimos 20 intercambios de una charla, como los muestra el charm (sin Markdown ni la marca de nota de voz; varios mensajes seguidos del mismo lado van juntos). El charm la pide al mirar la charla y cada 10 s mientras la mira |
| `GET /api/charm/firmware` | El programa nuevo (`application/octet-stream`), si se subió uno |
| `GET /api/charm/cara?color=1` | `{ancho, alto, rgba, boca?}`: la cara a color (20 × 20, rojo, verde, azul y opacidad por punto, en hexadecimal) y dónde va la boca cuando habla. Sin `?color=1`: `{ancho, alto, bits}` en blanco y negro (el charm de e-paper) |
| `POST /api/charm/voz?sesion=<uuid>` | `{texto, reply}`: transcribir y preguntar de una vez (el charm de antes) |
| `POST /api/charm/bateria` `{charm, version, muestras, eventos?}` | `{ok, guardadas}`: el registro de batería (ver «Batería y reposo»). Cada muestra es `[t, pct, marcas, brillo, prendida, hablando, dormido]`: la hora (segundos), el porcentaje, las marcas (1 cargando, 2 enchufado, 4 wifi, 8 celu), el brillo en % y los segundos con la pantalla prendida, escuchando o hablando y durmiendo del todo desde la anterior. Desde la 3.0.16, cada evento es `[t, tipo, dato, n]`: 1 se despertó (dato: 0 al prenderse, 1 toque, 2 reloj, 3 botón; n: segundos que durmió), 2 se durmió (dato: 0 sin usarlo, 1 después de fijarse solo; n: segundos despierto), 3 no se duerme (dato: el motivo, `Freno`), 4 wifi (1 conectó, 0 cayó), 5 enchufe (1, 0), 6 charla (n: segundos), 7 se reinició solo (1 se colgó, 2 se trabó, 3 le faltó batería) |
| `GET /api/charm-bateria?horas=<n>` | `{charms: [{id, version, ultima, muestras, resumen, estados, eventos}]}`: las muestras de las últimas `n` horas (24 de fábrica, 744 —un mes— como mucho); `estados`: en esas horas, los segundos en cada estado y cuánto bajó en él (`totales`: dormido, despierto, pantalla, hablando, cargando, cada uno `{s, bajo}`), las franjas (`tramos`: `{desde, hasta, estado}`) y el rato más largo despierto con la pantalla apagada (`despiertoMasLargo`, si pasó de 15 minutos); `eventos`: los de esas horas (`{t, tipo, dato, n}`); y, con la última semana sin contar cuando carga, cuánto dura guardado, usándolo y despierto con la pantalla apagada (`resumen`: `{horas, bajo, dura?}`; sin `dura` si todavía no alcanzan los datos). Para Ajustes › Dispositivos › Batería (fuera de `/api/charm/`) |
| `GET`/`PUT /api/charm-firmware` | Ver o subir el firmware desde Ajustes › Dispositivos (fuera de `/api/charm/`: un charm no puede). Acepta el `.bin` completo o solo el programa |

- La charla aparece en la oficina como una charla común con la secretaría.
- **Cómo contesta en el charm:** todo lo que el charm le manda a la secretaría va con `charm: true` (`POST /api/chat`), y la oficina le
  avisa en ese turno que viene del charm y que siga lo que digan las reglas de la oficina para el charm (`instruccionCharm` en
  `backend/src/rutas-chat.ts`). Qué hacer ahí (corto, sin listas…) lo decidís con una regla de la oficina. En la web no va el aviso.
- La respuesta puede tardar (la secretaría es un agente): el charm espera hasta un par de minutos.
- Errores: 400 (audio o pedido mal), 401 (token revocado: hay que volver a vincular), 409 (sin secretaría), 422 (no se entendió),
  503 (sin transcriptor o sin voz en la oficina).
- **El audio se transcribe en la oficina** con lo mismo que las notas de voz de WhatsApp (OpenAI, Gemini o un servidor
  propio, según Ajustes › Voz); con Docker se puede usar la voz compartida (`HQ_VOZ_URL`).

## Bluetooth
Un servicio GATT (`c4a70001-6b1d-4f3e-9a52-3c7e1d0f8b21`); las características son `c4a7000N-…` con el mismo resto. Todas piden conexión
cifrada y autenticada (el número de seis cifras).

| N | Nombre | Qué es |
|---|---|---|
| 2 | INFO | Leer: `{nombre, version, vinculado}` |
| 3 | REDES | Leer: las redes wifi que ve el charm |
| 4 | CONFIG | Escribir: `{ssid, clave, bases, codigo}` para vincularlo |
| 5 | ESTADO | Leer y avisar: `{paso}`: en qué anda el vínculo (`conectando`, `listo` o `error` con el motivo) |
| 6 | SALIDA | Avisar: los pedidos del charm hacia la oficina (puente) |
| 7 | ENTRADA | Escribir: las respuestas del celu |

**El puente:** cada pedido va en pedazos de hasta 180 bytes; el primer byte de cada pedazo dice si es el primero (bit 0) y el último (bit 1).
El pedido es una cabecera JSON `{m, r, t, a}` (método, ruta, tipo y el token), un salto de línea y el cuerpo; la respuesta, `{s, t, e?}`
(estado, tipo, error), un salto de línea y el cuerpo. El celu solo reenvía `/api/charm…` y `/api/dispositivos/canjear`, sin las cookies de la
oficina. Lo hacen dos: la oficina web (`oficina/ui/charm-ble.js`, Web Bluetooth, solo con esa pantalla abierta) y la app de Android
(`android/…/PuenteCharm.kt`, un servicio con el charm ya vinculado, que anda con la app cerrada).

## Llamada en vivo con Gemini (el puente)
Para charlar de corrido (sin apretar para hablar), la oficina hace de puente con Gemini Live: `backend/src/voz-gemini-puente.ts`.
**Servidor y firmware: hechos** (`firmware/charm/vivo.cpp`; falta probarlo en la placa). Hace falta tener elegida «Llamada en vivo con Gemini» en Ajustes › Voz (con la clave de Gemini).

`WebSocket /api/charm/vivo?sesion=<uuid>` con `Authorization: Bearer <token>` (con la oficina protegida es obligatorio; la cookie no sirve).
- **Charm → oficina:** mensajes binarios con PCM de 16 bits, mono, 16 kHz (de a 20–100 ms). Texto `{"tipo":"colgar"}` para cortar.
- **Oficina → charm:** binarios con la voz, también PCM de 16 bits, mono, 16 kHz (Gemini la manda a 24 kHz y la oficina la baja). Textos:
  `{"tipo":"listo"}` (ya se puede hablar), `{"tipo":"interrumpida"}` (vaciar lo que falte sonar: le hablaron encima),
  `{"tipo":"estado","estado":"escuchando|hablando|pensando"}`, `{"tipo":"oido","texto"}` (lo que entendió),
  `{"tipo":"dicho","texto"}` (lo que dice ella) y `{"tipo":"error","mensaje"}` (y se cierra).
- Rechazos al abrir: 401 (sin token o revocado), 409 (sin secretaría, o la llamada no está puesta en Gemini), 503 (falta la clave).
- La clave de Gemini no sale de la oficina. Lo que se pide va a la charla del charm (`sesion`) y lo trabaja la secretaria como en la web.
- La conexión con Gemini dura ~10 minutos; la oficina la renueva sola con el `handle` de la sesión y el charm no se entera.
- **En el firmware es medio dúplex:** mientras ella habla no se manda el micrófono (oiría al parlante) y un toque la calla. Cancelar el eco
  (el ES7210 da la señal de referencia para el AEC de ESP-SR) dejaría interrumpirla hablando: queda para más adelante.
- El charm sabe si la llamada está puesta por `vivo: true` en `/api/charm/inicio`; si no puede abrirla, sigue por turnos.
- **Conectar rápido y sin fallar** (charm 3.1.5): la llamada arma su conexión segura sola (los pedidos nuevos esperan y ella espera
  a que terminen los que estaban en curso: dos a la vez no le entran a la memoria) y, si la oficina ni contestó, prueba una vez más.
  Con `pronto=1` la oficina contesta `{"tipo":"listo","pronto":true}` apenas se conecta el charm, sin esperar a Gemini: ya se
  puede hablar, la oficina guarda lo dicho (hasta 10 s) y se lo pasa a Gemini cuando atiende, con `{"tipo":"atendio"}`. Si Gemini no
  atiende (dos intentos de 10 s, salvo que rechace la clave o el modelo) llega el error y el charm sigue por turnos. En el registro
  de la oficina queda `llamada del charm …: Gemini atendió en N ms`; en el monitor serie del charm, `[vivo] …` con los tiempos.
- **Registro de llamadas** (Más ajustes › Estado › Llamadas): las últimas seis quedan en el charm (en la memoria que sobrevive al
  sueño, no a apagarlo) y se ven las cuatro más nuevas: en vivo con cuánto tardaron la oficina y Gemini (y si hizo falta el segundo
  intento), por turnos o sin conexión con el porqué, y «Colgaste» si se cortó mientras llamaba (con cuánto llevaba). La fila
  «Llamadas» de Estado dice cómo salió la última. En el monitor serie, `[llamada] …`.

## La cara
La arma **la propia oficina**, sin navegador y sin subir nada: `backend/src/charm-cara.ts` corre el mismo código que dibuja a los personajes en la
interfaz (`oficina/ui/pixel/`, que solo usa `fillStyle` y `fillRect`) y saca el busto de 20 × 20 de la secretaría.
- **A color** (`?color=1`, la pantalla LCD): el busto tal cual, con sus colores y lo de alrededor transparente. El charm lo agranda ×9 y lo
  muestra adentro de un círculo, como la foto de un contacto.
- **En blanco y negro** (el e-paper): dos tonos, sin grises ni tramados: estira el contraste entre lo más oscuro y lo más claro del dibujo, pinta de
  negro lo que queda por debajo de la mitad (el pelo oscuro, la ropa oscura), marca con una línea negra donde termina el pelo claro (así la cara no
  se pierde con el pelo rubio) y le pone un contorno. 22 × 22.

El charm baja la cara al arrancar (mientras, muestra la que guardó); si cambiás la apariencia de la secretaría, la ve al reiniciarse. Cambiar cómo se ve la cara es un cambio solo
de la oficina: el charm dibuja los puntos que le llegan, así que no hay que volver a cargarle el firmware.
Hace falta que la oficina tenga la carpeta `oficina/ui/pixel` (en el Docker y en la versión web está; la app de escritorio no la usa).

## Probar sin la placa
```bash
node tools/charm/simulador.mjs https://mi-maquina.tu-red.ts.net <código> mi-audio.wav
```
Se vincula con el código, comprueba que el token del charm no abre el resto de la oficina y le habla a la secretaría con el audio
(un WAV de 16 kHz, mono, 16 bits). Guarda su token en `~/.cherry-charm-simulado.json`; las veces siguientes no hace falta el código.

## Lo que sigue
Escrito, falta probarlo en la placa: las cinco tandas del plan (la base nueva y hablar con el botón del costado; Para vos y los avisos;
vincular por Bluetooth; la voz de respuesta y la llamada por turnos; el celu como puente) y lo que siguió: la respuesta en vivo, la voz por el
celu, la llamada en vivo con Gemini y el puente nativo en la app de Android. Queda:
- **Interrumpirla hablando** en la llamada en vivo: cancelar el eco del parlante (AEC de ESP-SR).
- **La respuesta en vivo letra por letra:** hoy llega de a bloques (lo que el agente escribe entre herramienta y herramienta).

## Para el firmware
- **Entorno:** Arduino (arduino-esp32 3.3.0 o más), con el driver de ESP-IDF directo para la placa. Los pines y la inicialización salen del
  paquete de Waveshare (`waveshare/esp32_s3_touch_lcd_1_83`) y de sus ejemplos (https://github.com/waveshareteam/ESP32-S3-Touch-LCD-1.83), que
  no están en la documentación en texto.
- **Pantalla:** poca cosa por pantalla; la letra es Inter ya dibujada (`letras.h`), con bordes suaves.
- **Grabar:** mientras está apretado BOOT (la pantalla ya no graba), 16 kHz mono 16 bits, hasta 60 s. En la llamada corta sola cuando
  terminás de hablar. Por wifi va el WAV tal cual; por el puente, ADPCM.
- **Batería y reposo:** la pantalla LCD gasta mientras está prendida: bajar la luz, apagarla y dormir del todo entre usos; despertar con un
  botón o (si se prende en Más ajustes › «Al levantarlo»; viene apagado) al levantarlo. Con batería, a los 10 minutos de apagada duerme del todo **aunque el celu esté de puente** (antes una
  conexión Bluetooth abierta no lo dejaba dormir nunca: se descargaba en horas). Corta la conexión con el celu y se despierta cada 15
  minutos a ver si hay avisos: por wifi o, si lo último anduvo por el celu, prendiendo el Bluetooth (anunciándose seguido) y esperando hasta
  20 s a que el celu se conecte (la app de Android se reconecta sola con `autoConnect`; la pantalla Puente de Chrome también, mientras esté
  abierta). Si el celu no aparece cuatro veces seguidas, deja de buscarlo hasta que se use. Levantarlo (dos movimientos en poco más de un
  segundo, no un golpe solo) la prende 15 s: es un vistazo, que no vuelve a contar los 10 minutos; después de tres
  vistazos seguidos sin usarlo, levantarlo ya no la prende. Desde la 3.0.19, con la pantalla apagada el táctil duerme del todo (no la
  prende ni despierta el sueño profundo): la prende PWR o BOOT y, dormido del todo, BOOT.
  **Sensores a pedido (3.0.19):** cada chip está prendido solo mientras se usa. El acelerómetro, con la pantalla apagada y «Al
  levantarlo» prendido (21 lecturas por segundo, en bajo consumo); el giroscopio del QMI8658 no se prende nunca. Los micrófonos, mientras
  escucha (al apretar BOOT se prenden antes del pitido; en la llamada en vivo, mientras dura; por turnos, en cada turno). El parlante se
  prende al sonar algo y se apaga al segundo y medio sin sonar; en la llamada queda prendido hasta que se corta. El reloj PCF85063 y la
  microSD no se usan ni se inician.
  Ajustes › Conexión dice cuánto durmió desde que se usó («Durmió») o qué no lo dejó dormir; el monitor serie lo cuenta con `[dormir]`.
  El brillo de fábrica es 50 % (la 3.0.13 lo bajó de 80 %, también en los charms que lo tenían guardado así, una sola vez).
  Antes de dormirse del todo apaga los dos chips de audio (micrófonos ES7210 y parlante ES8311) y el acelerómetro: siguen con
  corriente mientras el ESP32 duerme y, prendidos, gastaban varios mA (más que todo lo demás junto). Desde la 3.0.15; antes quedaban
  prendidos toda la noche.
- **Registro de batería (3.0.13):** cada 5 minutos despierto, al dormirse y al despertar anota el porcentaje y qué hizo desde la
  muestra anterior (segundos con la pantalla prendida, escuchando o hablando, y durmiendo del todo), en la memoria que sobrevive al
  sueño (las últimas 64; `RegistroBat` en `logica.h`). Despierto lo manda a la oficina cada 10 minutos; despierto solo, cuando juntó 4
  (aprovecha que ya está conectado). La oficina lo guarda un mes (`charm-bateria.ts`, `datos/charm/bateria.json`): la última semana
  entera y lo anterior juntado de a media hora (`compactar`). Ajustes › Dispositivos › Batería muestra 1 día, 7 días o 1 mes, y
  cuánto dura guardado y usándolo (con la última semana). El chip de batería da el porcentaje, no la
  corriente: se mide lo que baja con el tiempo. El monitor serie lo cuenta con `[bateria]`.
- **Eventos de batería (3.0.16):** además de las muestras anota qué pasó, con la hora (las últimas 64, `RegistroEv` en `logica.h`):
  se despertó y por qué (al prenderse, toque, reloj o botón, y cuánto había dormido), se durmió (sin usarlo o después de fijarse solo
  si había avisos, y cuánto estuvo despierto), algo no lo dejó dormir (los mismos motivos que Ajustes › Conexión), se conectó o se
  cayó el wifi, lo enchufaste o desenchufaste, una charla (cuánto duró) y si se reinició solo (se colgó, se trabó, le faltó batería).
  Viajan con las muestras, en `eventos`. Ajustes › Dispositivos › Batería muestra el día en una franja de colores por estado
  (durmiendo, despierto con la pantalla apagada, pantalla prendida, hablando, cargando) con la línea de la batería encima, cuánto
  estuvo en cada estado y cuánto bajó en él, el rato más largo despierto sin usarlo (y qué no lo dejó dormir, si lo dijo), cuánto dura
  y la lista de lo que pasó. El tiempo en cada estado sale de las muestras, así que también se ve con un charm de antes; la lista, no.
- **Lo que tarda cada pedido:** cada uno arma una conexión segura nueva (2 o 3 segundos en este chip; la reanudación de sesiones TLS
  viene apagada en el paquete de Arduino). Por eso, mientras se usa (pantalla prendida), el sondeo trae también la lista de charlas
  y la Biblioteca cada 3 minutos (`PREVIA_MS`), y al abrirlas se ve enseguida lo último que trajo. El monitor serie dice cuánto tardó
  cada pedido por wifi y cuánto de eso fue conectarse (`[oficina] GET … por wifi: 200 en … ms (conectar … ms)`).
- **HTTPS:** validar el certificado (el de Let's Encrypt de Tailscale Funnel) con el paquete de certificados del ESP-IDF; no usar
  `setInsecure()`.
