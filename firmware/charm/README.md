# Firmware del charm (Waveshare ESP32-S3-ePaper-1.54, V2)

Escrito pero **sin probar en la placa**: la lógica (texto, páginas, JSON, WAV, direcciones) se prueba en la compu, y el resto
(pantalla, audio, wifi) compila contra stubs, pero nada de eso reemplaza cargarlo en la placa. Protocolo y vinculación: `../../docs/charm.md`.

## Qué hace
- **BOOT:** empieza a grabar (hasta 60 s); otra vez BOOT termina, lo manda a la oficina y muestra la respuesta de la secretaría.
- **PWR:** página siguiente de la respuesta. **BOOT apretado 5 s al encender:** borra la configuración.
- Sin configuración abre el wifi `Charm-XXXX`; en `192.168.4.1` se carga el wifi de la oficina, su dirección y el código de
  Ajustes › Dispositivos › Vincular el charm.

## Armarlo
1. **Arduino IDE 2** con el paquete **esp32 de Espressif 3.3.0 o más**. Placa «ESP32S3 Dev Module» con: *Flash Size* 8 MB,
   *PSRAM* «OPI PSRAM», *USB CDC On Boot* «Enabled», *Partition Scheme* «8M with spiffs».
2. **Copiar de Waveshare** (https://github.com/waveshareteam/ESP32-S3-ePaper-1.54, carpeta `02_Example/Arduino/08_Audio_Test/`)
   a esta carpeta (`firmware/charm/`), sin tocarlos:
   - `audio_bsp.c`, `audio_bsp.h`, `user_config.h`
   - las carpetas `src/codec_board`, `src/esp_codec_dev`, `src/display` y `src/power` (dentro de una carpeta `src/`)

   No se suben al repositorio (código de terceros): `.gitignore` los ignora. No hacen falta LVGL ni SensorLib.
3. Abrir `charm.ino`, elegir el puerto y cargar. Para ver lo que pasa: monitor serie a 115200.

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
