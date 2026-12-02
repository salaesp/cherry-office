# Firmware del charm (Waveshare ESP32-S3-ePaper-1.54, V2)

Escrito pero **sin probar en la placa**: la lógica (texto, páginas, JSON, WAV, direcciones) se prueba en la compu y el programa completo
**compila** con el paquete de placas real (esp32 3.3.0), pero eso no reemplaza cargarlo y ver qué hace. Protocolo y vinculación: `../../docs/charm.md`.

## Qué hace
Dos botones, según la pantalla:

| Pantalla | BOOT | PWR |
|---|---|---|
| **Menú** (la cara esperando) | empieza a grabar | charla nueva |
| **Grabando** | termina y lo manda a la oficina | **cancela** y descarta la grabación |
| **Pensando** | (todavía no se puede cancelar: hay que esperar la respuesta) | |
| **Respuesta** (o un error) | vuelve al menú | página siguiente |

- **Charlas:** el menú dice arriba de la cara si lo próximo que digas abre una charla («charla nueva») o sigue una («charla en curso: 2 preguntas»).
  Lo que le decís sigue en la misma charla con la secretaría mientras no pasen 15 minutos sin hablar; si vence, el menú se redibuja solo con «charla nueva». Al encender, o con PWR en el
  menú, empieza una charla nueva (en la oficina aparece como otra conversación).
- **BOOT apretado 5 s al encender:** borra la configuración.
- Sin configuración abre el wifi `Charm-XXXX`; en `192.168.4.1` se carga el wifi de la oficina, su dirección y el código de
  Ajustes › Dispositivos › Vincular el charm.

## Armarlo
Esta carpeta ya trae todo (incluido el código de la placa de Waveshare, ver `NOTICE.md`): no hay que copiar nada. Se compila con el mismo paquete
de placas (**esp32 de Espressif 3.3.0**) y los mismos ajustes de las dos maneras:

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
2. Abrir `firmware/charm/charm.ino`. Placa «ESP32S3 Dev Module» con: *Flash Size* 8 MB, *PSRAM* «OPI PSRAM», *USB CDC On Boot* «Enabled»,
   *Partition Scheme* «8M with spiffs».
3. Conectar la placa, elegir el puerto y **Subir**. Monitor serie a 115200.

## Qué mirar al probar por primera vez
Todo esto lo asumí desde los ejemplos de Waveshare y no lo pude comprobar:
- **Colores de la pantalla:** si sale blanco sobre negro, intercambiar `COLOR_NEGRO` y `COLOR_BLANCO` al principio de `charm.ino`.
- **Botón PWR:** lo leo como GPIO18 en bajo al apretar. Si no responde, mirar `user_config.h` y cómo lo lee Waveshare (`src/button_bsp`).
- **Batería:** `charm.ino` pone en alto el pin de retención (`VBAT_POWER_ON`, GPIO17) para que la placa siga prendida al soltar PWR. El ejemplo
  de Waveshare lo deja comentado, así que con batería hay que comprobar que no se apague al soltar el botón (y si hace falta, sacar esa línea).
- **Micrófono:** el códec se abre en estéreo (como el ejemplo) y se toma el canal que más suena. Si la voz sale muy baja o muy fuerte,
  tocar `esp_codec_dev_set_in_gain` en `audio_bsp.c` (el ejemplo usa 45).
- **I2C:** `charm.ino` no llama a `i2c_master_Init()` (el ejemplo sí, para el reloj y el táctil); si `audio_bsp_init` falla con un error de I2C, agregarlo.
- **HTTPS:** usa el paquete de certificados del ESP-IDF (`esp_crt_bundle_attach`), sin `setInsecure()`. Con una dirección `http://` de la red local
  también anda (sin cifrar).
- La pantalla refresca completa en cada cambio (~2-3 s): es a propósito, para empezar simple. El refresco parcial queda para después.

## Probar la lógica
```bash
g++ -std=c++17 -Wall -Wextra -I. test/logica_test.cpp -o /tmp/logica_test && /tmp/logica_test
```
