# Firmware del charm (Waveshare ESP32-S3-Touch-LCD-1.83)

La versión 1 (la cara a color, el táctil, la batería y el dormir) **anda en la placa**. La **2.0** (esta) cambia la experiencia entera y
todavía **no se probó en la placa**: la lógica y las pantallas se prueban en la compu, y el programa completo compila con el paquete de placas
real (esp32 3.3.0). Protocolo, vínculo y Bluetooth: `../../docs/charm.md`.

## Cómo se usa
Tres pantallas, de costado: **Charla · Inicio · Para vos**. Arranca en Inicio.

- **Hablarle:** mantené apretado el **botón del costado (BOOT)**, hablá y soltalo. También manteniendo el dedo en la pantalla (fuera de un
  botón); deslizar de costado antes de soltar cancela. Primero aparece lo que entendió y después la respuesta. Si la secretaría terminó con una
  pregunta de sí o no, aparecen los dos botones.
- **Inicio:** la hora, la secretaría y una sola línea: lo que te espera («3 para vos»), lo próximo de la agenda o «Sin conexión». Tocar la
  línea lleva a Para vos. **Tocar la cara empieza una llamada.**
- **Charla:** lo que hablaron (las últimas 20), lo tuyo chico a la derecha. **Tocar una respuesta la dice en voz alta**; otro toque la calla.
- **Para vos:** lo que te espera en la oficina, de a una tarjeta (deslizar arriba y abajo para pasar). Los botones hacen lo mismo que en los
  avisos del celular, con **4 segundos para deshacer**. «Contestar» (o BOOT con la tarjeta a la vista) contesta hablando.
- **Avisos:** cuando la oficina avisa algo (lo mismo que llega al celular), suena dos veces y aparece encima con un borde amarillo, aunque la
  pantalla esté apagada.
- **Llamada:** se habla por turnos, sin apretar nada: escucha (aro rojo), piensa (azul) y contesta en voz (verde, con la boca moviéndose y el
  subtítulo). El botón rojo o PWR corta; si no decís nada tres veces seguidas, corta sola.
- **Modo mesa:** enchufado, en vez de apagarse queda de reloj, con la luz bien baja y lo próximo abajo.
- **Luz y batería:** a los 30 s baja la luz, al minuto se apaga; se prende tocándola, con un botón o levantándolo. Con batería, a los
  10 minutos apagado **duerme del todo** y se despierta solo cada 15 minutos a ver si hay avisos (sin prender la pantalla si no hay nada).
- **PWR corto:** vuelve (cierra lo de encima, va a Inicio o apaga la pantalla). **PWR largo** apaga la placa.
- **BOOT apretado 5 s al encender:** borra la configuración y los vínculos con el celu.
- Una charla sigue mientras no pasen 15 minutos sin hablar; después la oficina la ve como otra conversación.

### Vincularlo
Se suma **desde el celu, por Bluetooth** (Chrome en Android; el iPhone no deja usar Bluetooth desde una página): en la oficina, Ajustes ›
Dispositivos › **Sumar charm**. El charm y el celu muestran el mismo número de seis cifras y se acepta en los dos; después se elige el wifi
y listo. Ya no abre un wifi propio.

### Sin wifi (en la calle)
Con la oficina abierta en el celu en Ajustes › Dispositivos › **Puente**, el charm usa el celu para llegar a la oficina cuando no tiene wifi.
La voz va comprimida (4 veces menos). Por el puente no hay voz de respuesta ni llamada: la respuesta se lee.

### Actualizarlo por wifi
Esta vez hay que cargarlo por cable. Las próximas: en Ajustes › Dispositivos › **Firmware › Subir…** se sube el `charm.bin` y el charm ofrece
«Hay una versión nueva» en Para vos.

## Cómo está armado
| Archivo | Qué tiene |
|---|---|
| `charm.ino` | El programa: las pantallas, los gestos, grabar, preguntar en dos pasos, la voz, la llamada, los avisos, el modo mesa, actualizar y vincular |
| `oficina.h`, `oficina.cpp` | Los pedidos a la oficina: por wifi si hay, si no por el celu |
| `ble_charm.h`, `ble_charm.c` | El Bluetooth (NimBLE): el servicio para vincularlo, el puente y los vínculos guardados |
| `placa.c`, `placa.h` | La placa: pantalla, táctil, chip de batería y PWR, acelerómetro, micrófonos y parlante. Driver de ESP-IDF directo |
| `pantallas.h`, `dibujo.h`, `letras.h` | Cómo se ve cada pantalla (dibujada en memoria, sin hardware) y la letra Inter, ya dibujada |
| `logica.h` | Gestos, desplazamiento, texto, JSON, WAV, ADPCM, cuándo terminaste de hablar, hora y fecha |
| `herramientas/letras.py` | Arma `letras.h` desde la Inter (OFL 1.1): `python3 herramientas/letras.py > letras.h` |
| `test/` | Las pruebas de la lógica y `vista.cpp`, que dibuja las pantallas en la compu |

## Armarlo
Esta carpeta ya trae todo (ver `NOTICE.md`). Con [arduino-cli](https://arduino.github.io/arduino-cli/latest/installation/) y Python 3:
```bash
pip install esptool
```
```bash
bash firmware/charm/compilar.sh
```
Deja `firmware/charm/build/charm.bin` (1,6 MB, con todo adentro). Para cargarlo, con la placa conectada por USB-C:
```bash
python3 -m esptool --chip esp32s3 write-flash 0x0 firmware/charm/build/charm.bin
```
Si no encuentra la placa: desenchufala, mantené **BOOT** apretado mientras la enchufás, soltalo y repetí el comando. Para ver los mensajes:
`python3 -m serial.tools.miniterm <puerto> 115200` (con `pip install pyserial`).

Con el Arduino IDE 2: paquete **esp32 de Espressif 3.3.0**, placa «ESP32S3 Dev Module», *Flash Size* 16 MB, *PSRAM* «OPI PSRAM», *USB CDC On
Boot* «Enabled», *Partition Scheme* «16M Flash (3MB APP/9.9MB FATFS)».

## Qué mirar al probar la 2.0
Lo que funcionaba en la 1 (pantalla, táctil, audio, batería) no cambió. Lo nuevo:
- **Bluetooth:** que aparezca como «Charm-XXXX» en «Sumar charm» y que el número salga en las dos pantallas. Si el celu no pide el número y
  falla, mirá el monitor serie.
- **Que se acuerde del celu:** después de apagarlo y prenderlo, el puente no debería volver a pedir el número.
- **Wifi y Bluetooth a la vez:** comparten la antena; si los pedidos se cortan seguido, avisame.
- **La voz:** que la respuesta en voz suene bien (`PARLANTE_VOL` en `placa.c` si está fuerte o baja) y que la boca se mueva.
- **La llamada:** cuándo da por terminado lo que dijiste está en `FinDeHabla` (`logica.h`): 1,1 s de silencio. Si te corta a mitad de una frase,
  subir `SILENCIO_MS`.
- **El despertar cada 15 minutos:** que no prenda la pantalla si no hay avisos.
- **Actualizar:** subir el mismo `charm.bin` con otra versión (cambiar `VERSION_CHARM` en `charm.ino`) y probar «Actualizar».

## Probar en la compu
La lógica (con los detectores de errores de memoria):
```bash
g++ -std=c++17 -Wall -Wextra -fsanitize=address,undefined -I. test/logica_test.cpp -o /tmp/logica_test && /tmp/logica_test
```
Ver las pantallas sin la placa (deja un `.ppm` por pantalla; `cara.json` es lo que responde `GET /api/charm/cara?color=1`, y es opcional):
```bash
g++ -std=c++17 -I. test/vista.cpp -o /tmp/vista && /tmp/vista cara.json /tmp
```
