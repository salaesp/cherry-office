# El charm

Un dispositivo de bolsillo para hablarle a la secretaría de la oficina: apretás, hablás, y la respuesta se lee en su pantalla.
Botones y charlas: ver `firmware/charm/README.md` (BOOT graba y envía, PWR cancela o pasa de página, y cada charla nueva es otra conversación en la oficina).
Hardware: **Waveshare ESP32-S3-ePaper-1.54** (ESP32-S3, pantalla e-paper de 200 × 200, micrófono y parlante con el códec ES8311,
wifi 2,4 GHz y Bluetooth LE, botones BOOT y PWR, reloj RTC, sensor de temperatura y humedad, ranura microSD, y conector para batería
de litio). Según el SKU trae táctil (FT6336) y batería. **Hay dos revisiones y sus ejemplos no son intercambiables:** la V1 tiene
4 MB de flash y solo **2 MB de PSRAM**; la V2 (desde noviembre de 2025), 8 MB de flash y 8 MB de PSRAM. La tuya es la **V2**.
En esta primera versión la respuesta es solo texto, y como el e-paper refresca despacio, se muestra por páginas y no en vivo.

## Estado
- **Servidor: hecho** (`backend/src/charm.ts`). Probado con tests y con `tools/charm/simulador.mjs`, sin hardware.
- **Firmware: escrito, sin probar en la placa** (`firmware/charm/`, con su README). La lógica se prueba en la compu y el resto compila
  contra stubs; falta cargarlo en la placa, ver qué no anda y ajustarlo. Trae incluido el código de la placa de Waveshare (`NOTICE.md`): se abre `charm.ino` en el Arduino IDE y se carga.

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
| `GET /api/charm/cara` | `{ancho, alto, bits}`: la cara de la secretaría en blanco y negro (22 × 22, filas de `ceil(ancho/8)` bytes, el bit más alto a la izquierda, 1 = negro, en hexadecimal). 404 si no hay secretaría |
| `POST /api/charm/voz?sesion=<uuid>` con el WAV tal cual (`Content-Type: audio/wav`) | **La forma pensada para el ESP32** (nada que codificar ni armar). Audio WAV PCM 16 bits, 16 kHz, mono, de 0,3 a 60 s. `sesion`: el UUID de su charla. Responde `{texto, reply}`: lo que entendió y lo que contestó la secretaría |
| `POST /api/charm/voz` `{wav, sesion}` | Lo mismo con JSON: `wav` en base64 |

- La charla aparece en la oficina como una charla común con la secretaría, y el mensaje como nota de voz.
- La respuesta puede tardar (la secretaría es un agente): el charm tiene que esperar hasta un par de minutos antes de rendirse.
- Errores: 400 (audio o sesión mal), 401 (token revocado: hay que volver a vincular), 409 (sin secretaría), 422 (no se entendió),
  503 (sin transcriptor de audio en la oficina).
- **El audio se transcribe en la oficina** con lo mismo que las notas de voz de WhatsApp. En una Raspberry puede ser lento o no estar
  instalado; con Docker, se puede usar la voz compartida (`HQ_VOZ_URL`).

## La cara
La arma **la propia oficina**, sin navegador y sin subir nada: `backend/src/charm-cara.ts` corre el mismo código que dibuja a los personajes en la
interfaz (`oficina/ui/pixel/`, que solo usa `fillStyle` y `fillRect`) y pasa el busto de 20 × 20 a **dos tonos, blanco y negro**: estira el contraste entre lo más oscuro y lo más claro del dibujo, pinta de negro lo que queda por debajo de la
mitad (el pelo oscuro, la ropa oscura), marca con una línea negra donde termina el pelo claro (así la cara no se pierde con el pelo rubio: dos puntos
claros pegados de color distinto se separan) y le pone un contorno. Sin grises ni tramados, para que se lea de lejos. El charm baja el dibujo de 22 × 22 al arrancar y lo
agranda ×7; si cambiás la apariencia de la secretaría, la ve al reiniciarse. Cambiar cómo se ve la cara es un cambio solo de la oficina: el charm dibuja los puntos
que le llegan, así que no hay que volver a cargarle el firmware.
Hace falta que la oficina tenga la carpeta `oficina/ui/pixel` (en el Docker y en la versión web está; la app de escritorio no la usa).

## Probar sin la placa
```bash
node tools/charm/simulador.mjs https://mi-maquina.tu-red.ts.net <código> mi-audio.wav
```
Se vincula con el código, comprueba que el token del charm no abre el resto de la oficina y le habla a la secretaría con el audio
(un WAV de 16 kHz, mono, 16 bits). Guarda su token en `~/.cherry-charm-simulado.json`; las veces siguientes no hace falta el código.

## Para el firmware
- **Entorno:** Arduino (arduino-esp32 3.3.0 o más) o ESP-IDF 5.5 o más. Waveshare trae ejemplos de cada cosa que se necesita:
  `08_Audio_Test` (grabar con el micrófono y reproducir), `06_WIFI_STA`, `05_WIFI_AP` (la base del portal de configuración),
  `04_SD_Card` y `12_FT6336_Test` (táctil). De ahí salen los pines y la inicialización de la placa, que no están en la documentación en texto.
- **Pantalla:** respuestas cortas, texto grande, páginas que se cambian con un botón o con un toque. Estados: reposo, escuchando,
  pensando, respuesta y error (el motivo en una línea). Para el e-paper conviene refrescar poco: un cambio por estado, no animaciones.
- **Grabar:** apretar BOOT para empezar y otra vez para terminar (o mantener apretado), 16 kHz mono 16 bits (32 KB por segundo).
  Con 2 MB de PSRAM (V1) el límite razonable es ~20 s; con 8 MB (V2), 60 s. Mandar el WAV tal cual.
- **Batería y reposo:** el e-paper no gasta para mantener la imagen. Dormir entre usos y despertar con un botón.
- **HTTPS:** validar el certificado (el de Let's Encrypt de Tailscale Funnel) con el paquete de certificados del ESP-IDF; no usar
  `setInsecure()`.
- **Más adelante:** voz de respuesta por el parlante (Piper en la Pi o un servicio en la nube) y mostrar el estado de la oficina en reposo.
