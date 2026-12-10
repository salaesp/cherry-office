# El charm

Un dispositivo de bolsillo para hablarle a la secretaría de la oficina: mantenés apretada la pantalla, hablás, y la respuesta se lee en su pantalla.
Botones, gestos y charlas: ver `firmware/charm/README.md` (mantener apretada la pantalla graba, soltar la manda, y cada charla nueva es otra
conversación en la oficina).
Hardware: **Waveshare ESP32-S3-Touch-LCD-1.83**: ESP32-S3 con 16 MB de flash y 8 MB de PSRAM, pantalla IPS táctil de 1,83" a color
(240 × 284, ST7789P, táctil CST816), dos micrófonos (ES7210, que también sirve para cancelar el eco) y parlante (ES8311), chip de batería
AXP2101 (carga, porcentaje y el botón PWR), acelerómetro QMI8658, reloj PCF85063, microSD, wifi 2,4 GHz y Bluetooth LE.
La pantalla refresca al instante: la cara va a color, los estados se animan y la respuesta se recorre con el dedo.

La primera versión era para la **Waveshare ESP32-S3-ePaper-1.54** (e-paper en blanco y negro, que refresca despacio). Ese firmware nunca se
llegó a probar y se reemplazó por el de la placa nueva; quedó en la historia de git. La oficina sigue sirviendo la cara en blanco y negro
para esa placa.

## Estado
- **Servidor: hecho** (`backend/src/charm.ts`). Probado con tests y con `tools/charm/simulador.mjs`, sin hardware.
- **Firmware: escrito, sin probar en la placa** (`firmware/charm/`, con su README). La lógica y el dibujo de las pantallas se prueban en la
  compu y el programa completo compila con el paquete real de la placa; falta cargarlo en la placa, ver qué no anda y ajustarlo (el README dice
  qué mirar). Trae todo lo que necesita (`NOTICE.md`): `bash firmware/charm/compilar.sh` y se carga con esptool.

## Cómo se vincula
1. En Ajustes › Dispositivos (o en la tarjeta de la oficina en el panel de Docker): **Vincular el charm** → un código de un solo
   uso (vale 5 minutos).
2. El charm, la primera vez, abre su propio wifi con una página de configuración (portal cautivo). Ahí se cargan: el wifi de la
   oficina, la dirección de la oficina y el código.
3. El charm canjea el código (`POST /api/dispositivos/canjear`) y guarda el **token** en su memoria flash (NVS), junto con el UUID de
   su charla. Desde ahí manda el token en cada pedido. Para volver a vincularlo hay que revocarlo y repetir.

El token del charm tiene **alcance `charm`**: solo vale en `/api/charm/*`. Si se pierde o lo roban, no abre nada más de la oficina, y
se revoca en Ajustes › Dispositivos.

## Protocolo
Todos los pedidos van con `Authorization: Bearer <token>`.

| Pedido | Qué hace |
|---|---|
| `GET /api/charm/estado` | `{ok, secretaria}`: comprueba la conexión y con quién habla (`secretaria` es `null` si nadie la atiende) |
| `GET /api/charm/cara?color=1` | `{ancho, alto, rgba}`: la cara de la secretaría a color (20 × 20, 4 bytes por punto: rojo, verde, azul y opacidad 0 o 255, por filas, en hexadecimal). Es la que usa la pantalla LCD. 404 si no hay secretaría |
| `GET /api/charm/cara` | `{ancho, alto, bits}`: la misma cara en blanco y negro, para el e-paper (22 × 22, filas de `ceil(ancho/8)` bytes, el bit más alto a la izquierda, 1 = negro, en hexadecimal) |
| `POST /api/charm/voz?sesion=<uuid>` con el WAV tal cual (`Content-Type: audio/wav`) | **La forma pensada para el ESP32** (nada que codificar ni armar). Audio WAV PCM 16 bits, 16 kHz, mono, de 0,3 a 60 s. `sesion`: el UUID de su charla. Responde `{texto, reply}`: lo que entendió y lo que contestó la secretaría |
| `POST /api/charm/voz` `{wav, sesion}` | Lo mismo con JSON: `wav` en base64 |

- La charla aparece en la oficina como una charla común con la secretaría, y el mensaje como nota de voz.
- La respuesta puede tardar (la secretaría es un agente): el charm tiene que esperar hasta un par de minutos antes de rendirse.
- Errores: 400 (audio o sesión mal), 401 (token revocado: hay que volver a vincular), 409 (sin secretaría), 422 (no se entendió),
  503 (sin transcriptor de audio en la oficina).
- **El audio se transcribe en la oficina** con lo mismo que las notas de voz de WhatsApp (en esta compu, OpenAI, Gemini o un servidor propio, según Ajustes › Voz). En una Raspberry puede ser lento o no estar
  instalado; con Docker, se puede usar la voz compartida (`HQ_VOZ_URL`).

## Llamada en vivo con Gemini (el puente)
Para charlar de corrido (sin apretar para hablar), la oficina hace de puente con Gemini Live: `backend/src/voz-gemini-puente.ts`.
**Servidor: hecho y probado con tests; firmware: falta.** Hace falta tener elegida «Llamada en vivo con Gemini» en Ajustes › Voz (con la clave de Gemini).

`WebSocket /api/charm/vivo?sesion=<uuid>` con `Authorization: Bearer <token>` (con la oficina protegida es obligatorio; la cookie no sirve).
- **Charm → oficina:** mensajes binarios con PCM de 16 bits, mono, 16 kHz (de a 20–100 ms). Texto `{"tipo":"colgar"}` para cortar.
- **Oficina → charm:** binarios con la voz, también PCM de 16 bits, mono, 16 kHz (Gemini la manda a 24 kHz y la oficina la baja). Textos:
  `{"tipo":"listo"}` (ya se puede hablar), `{"tipo":"interrumpida"}` (vaciar lo que falte sonar: le hablaron encima),
  `{"tipo":"estado","estado":"escuchando|hablando|pensando"}`, `{"tipo":"oido","texto"}` (lo que entendió),
  `{"tipo":"dicho","texto"}` (lo que dice ella) y `{"tipo":"error","mensaje"}` (y se cierra).
- Rechazos al abrir: 401 (sin token o revocado), 409 (sin secretaría, o la llamada no está puesta en Gemini), 503 (falta la clave).
- La clave de Gemini no sale de la oficina. Lo que se pide va a la charla del charm (`sesion`) y lo trabaja la secretaria como en la web.
- La conexión con Gemini dura ~10 minutos; la oficina la renueva sola con el `handle` de la sesión y el charm no se entera.
- **Para el firmware:** el micrófono abierto todo el tiempo necesita cancelar el eco del parlante. El ES7210 de esta placa da la señal de
  referencia para el AEC de ESP-SR; sin eso, cortar el micrófono mientras ella habla (medio dúplex) y usar un toque para interrumpirla.

## La cara
La arma **la propia oficina**, sin navegador y sin subir nada: `backend/src/charm-cara.ts` corre el mismo código que dibuja a los personajes en la
interfaz (`oficina/ui/pixel/`, que solo usa `fillStyle` y `fillRect`) y saca el busto de 20 × 20 de la secretaría.
- **A color** (`?color=1`, la pantalla LCD): el busto tal cual, con sus colores y lo de alrededor transparente. El charm lo agranda ×9 y lo
  muestra adentro de un círculo, como la foto de un contacto.
- **En blanco y negro** (el e-paper): dos tonos, sin grises ni tramados: estira el contraste entre lo más oscuro y lo más claro del dibujo, pinta de
  negro lo que queda por debajo de la mitad (el pelo oscuro, la ropa oscura), marca con una línea negra donde termina el pelo claro (así la cara no
  se pierde con el pelo rubio) y le pone un contorno. 22 × 22.

El charm baja la cara al arrancar; si cambiás la apariencia de la secretaría, la ve al reiniciarse. Cambiar cómo se ve la cara es un cambio solo
de la oficina: el charm dibuja los puntos que le llegan, así que no hay que volver a cargarle el firmware.
Hace falta que la oficina tenga la carpeta `oficina/ui/pixel` (en el Docker y en la versión web está; la app de escritorio no la usa).

## Probar sin la placa
```bash
node tools/charm/simulador.mjs https://mi-maquina.tu-red.ts.net <código> mi-audio.wav
```
Se vincula con el código, comprueba que el token del charm no abre el resto de la oficina y le habla a la secretaría con el audio
(un WAV de 16 kHz, mono, 16 bits). Guarda su token en `~/.cherry-charm-simulado.json`; las veces siguientes no hace falta el código.

## Lo que sigue (por tandas)
1. **Hecha (falta probarla en la placa):** el charm en la placa nueva, con la cara a color, los estados animados (el nivel de la voz al grabar, los
   puntitos al pensar), el táctil (mantener para hablar, deslizar para cancelar o para una charla nueva, recorrer la respuesta con el dedo),
   cancelar mientras piensa, la batería en pantalla, y la luz que baja, se apaga, se prende al levantarlo y duerme del todo con batería.
2. **La voz:** la oficina contesta también en audio (Piper o la voz compartida) y el charm lo reproduce mientras muestra el texto. **Los avatares
   se mueven cuando hablan:** la oficina ya dibuja a los personajes respirando y en estado «hablar»; puede mandar varios cuadros y el charm los
   anima mientras suena la respuesta. Y **la respuesta en vivo:** el texto va apareciendo mientras la secretaría escribe, en vez de esperar a que
   termine.
3. **El reposo útil:** en la pantalla de espera, el reloj y **lo pendiente de la oficina** (lo de la Bandeja, lo próximo de la agenda, si la
   secretaría te dejó algo). Y que la oficina pueda **avisarle** al charm (un sonido y un aviso en pantalla).
4. **Bluetooth con el celu:** el charm le pasa el audio al celu por Bluetooth LE y el celu lo manda a la oficina con su conexión, para usarlo
   donde no hay un wifi conocido. Con los dos: wifi si hay, y si no, el celu. Del lado del celu, una pantalla «Puente del charm» en la app de
   Android (Web Bluetooth, que anda con esa pantalla abierta; para que ande siempre de fondo haría falta un servicio nativo). El audio viaja
   comprimido (ADPCM, 4 veces menos) y la oficina lo descomprime.
5. **Actualizar por wifi:** el charm se actualiza solo desde la oficina, sin enchufarlo a la compu (la flash ya está partida en dos lugares
   para el programa).

## Para el firmware
- **Entorno:** Arduino (arduino-esp32 3.3.0 o más), con el driver de ESP-IDF directo para la placa. Los pines y la inicialización salen del
  paquete de Waveshare (`waveshare/esp32_s3_touch_lcd_1_83`) y de sus ejemplos (https://github.com/waveshareteam/ESP32-S3-Touch-LCD-1.83), que
  no están en la documentación en texto.
- **Pantalla:** poca cosa por pantalla: la cara y una línea de estado; la respuesta se recorre con el dedo. Estados: reposo, escuchando,
  pensando, respuesta y error (el motivo en pocas líneas).
- **Grabar:** mantener apretada la pantalla (o BOOT para empezar y otra vez para terminar), 16 kHz mono 16 bits (32 KB por segundo), hasta
  60 s. Mandar el WAV tal cual.
- **Batería y reposo:** la pantalla LCD gasta mientras está prendida: bajar la luz, apagarla y dormir del todo entre usos; despertar con un
  toque, un botón o al levantarlo.
- **HTTPS:** validar el certificado (el de Let's Encrypt de Tailscale Funnel) con el paquete de certificados del ESP-IDF; no usar
  `setInsecure()`.
