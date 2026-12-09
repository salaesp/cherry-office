# Código de terceros incluido

Para que el firmware se arme sin copiar nada a mano, esta carpeta incluye:

| Archivos | Qué son | Licencia |
|---|---|---|
| `src/esp_codec_dev/` | La librería `esp_codec_dev` de Espressif (versión 1.3.1), **sin cambios**: el manejo de los chips de audio (ES7210 para los micrófonos, ES8311 para el parlante) y del I2S. Vino con el ejemplo de audio de Waveshare | Apache-2.0 (`src/esp_codec_dev/LICENSE`, y cada archivo lo dice en su cabecera) |

`placa.c` es propio, pero los pines y los ajustes de la placa salen del paquete de Waveshare para la ESP32-S3-Touch-LCD-1.83
(componente `waveshare/esp32_s3_touch_lcd_1_83` 2.0.0, Apache-2.0), de sus ejemplos (https://github.com/waveshareteam/ESP32-S3-Touch-LCD-1.83,
Apache-2.0) y del esquema de la placa. De esos ejemplos no se copió código.

El resto de la carpeta (`charm.ino`, `placa.*`, `logica.h`, `dibujo.h`, `pantallas.h`, `fuente.h`, `iconos.h`, `test/`) es propio.

La versión anterior del firmware, para la Waveshare ESP32-S3-ePaper-1.54, traía además código de Waveshare sin licencia (pantalla
e-paper, energía y pines). Ese código ya no está: quedó en la historia de git, con esa versión.
