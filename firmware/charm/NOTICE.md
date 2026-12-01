# Código de terceros incluido

Para que el firmware se arme sin copiar nada a mano, esta carpeta incluye, **sin cambios**, archivos del ejemplo `08_Audio_Test` de
Waveshare para la placa (https://github.com/waveshareteam/ESP32-S3-ePaper-1.54, carpeta `02_Example/Arduino/08_Audio_Test/`), bajados tal cual:

| Archivos | Qué son | Licencia |
|---|---|---|
| `src/esp_codec_dev/` | La librería `esp_codec_dev` de Espressif (el manejo del códec de audio ES8311 y del I2S) | Apache-2.0 (`src/esp_codec_dev/LICENSE`, y cada archivo lo dice en su cabecera) |
| `audio_bsp.*`, `user_config.h`, `src/codec_board/` (incluye `cfg_parse.c`, `lcd_init.c` y `drv/`), `src/display/`, `src/power/` | El código de Waveshare para esta placa: audio, pantalla e-paper, energía y los pines | **No traen licencia** ni el repositorio de Waveshare tiene un archivo de licencia. Se publican como ejemplos para usar con la placa; si este repositorio se hace público o se reparte, conviene pedirle permiso a Waveshare o reemplazar estos archivos |

El resto de la carpeta (`charm.ino`, `logica.h`, `fuente.h`, `iconos.h`, `test/`) es propio. El código de la placa V2 usa los mismos
pines que ese ejemplo (los mismos archivos sirven para la V1 y la V2 en el árbol de Arduino de Waveshare).
