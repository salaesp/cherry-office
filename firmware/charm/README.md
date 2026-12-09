# Firmware del charm (Waveshare ESP32-S3-Touch-LCD-1.83)

Escrito pero **sin probar en la placa**: la lógica (gestos del táctil, desplazamiento, texto, JSON, WAV) y el dibujo de las pantallas se prueban
en la compu, y el programa completo **compila** con el paquete de placas real (esp32 3.3.0), pero eso no reemplaza cargarlo y ver qué hace.
Protocolo y vinculación: `../../docs/charm.md`.

## Qué hace
Todo se maneja con el dedo; los dos botones son atajos.

| Pantalla | Dedo | BOOT | PWR (corto) |
|---|---|---|---|
| **Menú** (la cara esperando) | **mantener apretado**: graba mientras no lo sueltes · deslizar de costado: charla nueva | graba | charla nueva |
| **Grabando** | soltar: la manda · deslizar de costado antes de soltar: cancela | (si se empezó con BOOT) la manda | cancela |
| **Pensando** | tocar: cancela | | cancela |
| **Respuesta** | deslizar arriba y abajo: la recorre · tocar: menú · mantener: otra pregunta | otra pregunta | menú |
| **Un error** | tocar: menú (o reintentar, si dice) | igual | igual |

- La respuesta muestra arriba, en azul, lo que entendió de lo que dijiste, y abajo lo que contestó la secretaría.
- Un pitido corto al empezar a grabar y otro al mandar.
- **Charlas:** el menú dice abajo de la cara si lo próximo que digas abre una charla («charla nueva») o sigue una («charla en curso: 2»). Sigue
  mientras no pasen 15 minutos sin hablar. Al encender empieza una nueva; al despertar de dormir, sigue la que había si no venció.
- **Cancelar mientras piensa:** la pregunta ya llegó a la oficina (allá queda en la charla); el charm solo descarta la respuesta.
- **Luz y batería:** arriba a la derecha, la batería (en verde si está cargando; no aparece si no hay batería). A los 30 s sin usarla la
  pantalla baja la luz; al minuto se apaga. Se prende tocándola, con un botón o **levantando el charm** (acelerómetro). Con batería y sin USB,
  a los 10 minutos apagada **duerme del todo**: se despierta tocando la pantalla o con BOOT (arranca de nuevo, unos segundos para el wifi).
- **PWR largo** apaga la placa (lo hace el chip de batería, no el programa).
- **BOOT apretado 5 s al encender:** borra la configuración.
- Sin configuración abre el wifi `Charm-XXXX`; en `192.168.4.1` se carga el wifi de la oficina, su dirección y el código de
  Ajustes › Dispositivos › Vincular el charm.

## Cómo está armado
| Archivo | Qué tiene |
|---|---|
| `charm.ino` | El programa: las pantallas como estados, los gestos, la grabación y el pedido a la oficina en tareas aparte (la pantalla sigue animada y se puede cancelar), la luz y el dormir |
| `placa.c`, `placa.h` | La placa: pantalla ST7789P, táctil CST816, chip de batería AXP2101 (y el botón PWR, que va a él), acelerómetro QMI8658, micrófonos (ES7210) y parlante (ES8311). Driver de ESP-IDF directo, sin librerías de Arduino |
| `pantallas.h`, `dibujo.h` | Cómo se ve cada pantalla, dibujada en memoria (sin hardware) |
| `logica.h`, `fuente.h`, `iconos.h` | Gestos del táctil, desplazamiento con inercia, texto y páginas, JSON, WAV, la letra |
| `test/` | Las pruebas de la lógica y `vista.cpp`, que dibuja las pantallas en la compu |

## Armarlo
Esta carpeta ya trae todo (ver `NOTICE.md`): no hay que copiar nada ni instalar librerías. Se compila con el paquete de placas
**esp32 de Espressif 3.3.0** de las dos maneras:

### Desde la terminal (recomendado)
Con [arduino-cli](https://arduino.github.io/arduino-cli/latest/installation/) y Python 3:
```bash
pip install esptool
bash firmware/charm/compilar.sh
```
La primera vez baja el paquete de la placa (unos 500 MB) y compila; tarda varios minutos. Deja `firmware/charm/build/charm.bin` (1,3 MB, con
todo adentro). Para cargarlo, con la placa conectada por USB-C:
```bash
python3 -m esptool --chip esp32s3 write-flash 0x0 firmware/charm/build/charm.bin
```
Si no encuentra la placa: desenchufala, mantené **BOOT** apretado mientras la enchufás, soltalo y repetí el comando (agregá `--port /dev/ttyACM0`, o
`COM3` en Windows, si hay más de un puerto). Para ver los mensajes: `python3 -m serial.tools.miniterm <puerto> 115200` (con `pip install pyserial`).

### Con el Arduino IDE 2
1. Instalar el paquete **esp32 de Espressif 3.3.0 o más** (Gestor de placas).
2. Abrir `firmware/charm/charm.ino`. Placa «ESP32S3 Dev Module» con: *Flash Size* 16 MB, *PSRAM* «OPI PSRAM», *USB CDC On Boot* «Enabled»,
   *Partition Scheme* «16M Flash (3MB APP/9.9MB FATFS)» (deja lugar para dos programas: hace falta para actualizarlo por wifi más adelante).
3. Conectar la placa, elegir el puerto y **Subir**. Monitor serie a 115200.

## Qué mirar al probar por primera vez
Al arrancar, el monitor serie dice qué anduvo: `pantalla 1 · táctil 1 · batería 1 · movimiento 1 · audio 1`. Lo que salga en 0 no se
encontró; el resto sigue andando. Lo que asumí desde el paquete y los ejemplos de Waveshare, y no pude comprobar (todo está arriba de `placa.c`):
- **Colores:** si se ven en negativo, poner `LCD_INVERTIR` en `false`. Si el rojo y el azul están cambiados, cambiar `LCD_RGB_ELEMENT_ORDER_RGB`
  por `..._BGR` en `iniciar_pantalla`.
- **La imagen corrida** (una franja de basura arriba o abajo): ajustar `LCD_GAP_Y` (los paneles parecidos de 240 × 280 usan 20). Si hay ruido o
  rayas, bajar `LCD_HZ` a 24 MHz, que es lo que usa Waveshare.
- **El táctil del otro lado:** `TACTIL_ESPEJO_X` / `TACTIL_ESPEJO_Y`.
- **El botón PWR:** se lee por el chip de batería (los avisos de apretada corta del AXP2101). Si no responde, el resto anda igual con el dedo.
- **El micrófono:** se graba con los dos micrófonos y se promedian. Si la voz llega baja o saturada, tocar `MIC_GANANCIA` (está en 30 dB;
  Waveshare usa 24). Si llega solo ruido, puede que el ES7210 no esté en la dirección de siempre (0x40): mirar el monitor serie.
- **El pitido:** si suena muy fuerte o nada, `PARLANTE_VOL`.
- **Levantar para prender:** el umbral está en `placa_movimiento` (2400, ~0,3 g). Si se prende sola sobre la mesa, subirlo.
- **Dormir del todo:** el táctil la despierta con su línea de aviso (TP_INT, GPIO 13). Si no se despierta tocándola, queda BOOT.
- **HTTPS:** usa el paquete de certificados del ESP-IDF (`esp_crt_bundle_attach`), sin `setInsecure()`. Con una dirección `http://` de la red local
  también anda (sin cifrar).

## Probar en la compu
La lógica:
```bash
g++ -std=c++17 -Wall -Wextra -I. test/logica_test.cpp -o /tmp/logica_test && /tmp/logica_test
```
Ver las pantallas sin la placa (deja un `.ppm` por pantalla; `cara.json` es lo que responde `GET /api/charm/cara?color=1`, y es opcional):
```bash
g++ -std=c++17 -I. test/vista.cpp -o /tmp/vista && /tmp/vista cara.json /tmp
```
