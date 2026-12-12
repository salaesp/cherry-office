# Firmware del charm (Waveshare ESP32-S3-Touch-LCD-1.83)

La versión 1 (la cara a color, el táctil, la batería y el dormir) **anda en la placa**. La **3.0** (esta) rehace las pantallas según los
bocetos del lienzo «Charm: pantallas elegidas» y todavía **no se probó en la placa**: la lógica y las pantallas se prueban en la compu, y el
programa completo compila con el paquete de placas real (esp32 3.3.0). Protocolo, vínculo y Bluetooth: `../../docs/charm.md`.

## Cómo se usa
**Al prenderlo** aparece la oficina en pixel (el ícono de la app) con las ventanas apagadas: se van prendiendo de a una mientras
arranca, con una barra de cuadritos abajo y en qué está («Prendiendo…», «Buscando el wifi…» o «Buscando el celu…», «Llegando a la
oficina…»). Cuando la oficina contesta se prenden todas, la barra se pone verde, dice «Listo» y pasa a Inicio. No demora el arranque
(el wifi y la oficina ya se están buscando) y, si la oficina no contesta en 6 s, sigue igual. Tocarla o apretar un botón la saltea.
Solo al prenderlo: al despertarse solo, con un toque o con un aviso, va directo.

**Inicio** en el medio: ella sola y bien grande (el busto de la oficina, al doble de detalle y con ojos y boca), que respira, parpadea
y tiene encima **el mismo globo que en la oficina**: el café si está libre, lo que está haciendo (el lápiz, el libro, la lupa…, o el de
la herramienta: la agenda, un sobre, la plata, el teléfono, algo al celu) o el de lo que muestra la tarjeta de abajo. **Tocarla**
(o prender la pantalla) muestra **la hora** un rato, con la fecha, la batería, los caminos a la oficina y «Hoy» abajo; otro toque la saca.

Abajo, si hay, **lo de ahora** en una tarjeta (ella se achica y asoma por detrás). Una sola cosa, la más urgente:
1. un **aviso que pide decidir** (Permitir / No): con sus botones ahí mismo, hasta que se decida;
2. un **aviso** de los últimos 15 minutos;
3. una **reunión** que empieza dentro de media hora (o empezó hace menos de 5 minutos), con una barrita que se va llenando;
4. el **temporizador**, en números grandes y con su barrita;
5. por qué no anda («Sin conexión»: tocarla dice por qué; «Desvinculado»; «Nadie atiende»);
6. lo que **te espera** hace más («Te espera · y 2 más»);
7. a la mañana, **cómo viene el día** («Buen día · hoy: 3 cosas en la agenda»).

Si lo de la tarjeta se puede contestar, dice «Contestale» y **BOOT contesta hablando** (al terminar vuelve a Inicio: «✓ Le contesté»).
Tocar la tarjeta (o subirla) abre Hoy, con ella abierta arriba. Desde Inicio:
- **Deslizar hacia abajo** baja los **Ajustes**; **hacia arriba** (o tocar la tarjeta) sube **Hoy**.
- **Deslizar a la derecha** muestra la **Charla** (queda a la izquierda); **a la izquierda**, la **Biblioteca**.

**Al lado de los dos botones del costado va un ícono** que dice qué hace cada uno (el micrófono, volver, apagar, cancelar, colgar), con su
raya a la altura del botón; ese lugar queda libre de los dos lados, estén donde estén los botones, así las pantallas no quedan
corridas para un costado. Si no quedan al lado de los botones, en Ajustes › Más ajustes › **Botones** se
elige de qué lado están y cuál va arriba: el de arriba hace eso de verdad (con «Apagar» arriba, PWR habla y BOOT vuelve; los íconos
lo siguen). Ahí también está **Pantalla dada vuelta**: gira la imagen y el táctil 180° (para usarlo al revés, con los botones del
otro lado) sin cambiar qué hace cada botón, y los íconos se mudan solos al lado donde quedan.

- **Hablarle:** tocá el botón de hablar (**BOOT** de fábrica) y hablá: cuando dejás de hablar lo manda solo (otro toque lo manda
  antes; el otro botón cancela), desde cualquier pantalla. Es igual con cualquiera de los dos botones y como sea que estén puestos. Pasa en la Charla: abajo «Te escucho»
  con las barritas rojas; al terminar, lo tuyo aparece arriba en una burbuja, los puntitos mientras piensa y la respuesta **a medida que la
  escribe** (abajo dice qué está haciendo: «Mirando la agenda»). Lo de antes queda atenuado. Si termina con una pregunta de sí o no, la barra
  de abajo cambia a **No / Sí**; si trae opciones, van debajo de la respuesta para tocarlas. BOOT mientras piensa la interrumpe y escucha de
  nuevo.
- **Charla:** la charla de ahora (las últimas 20 idas y vueltas): lo último arriba, con un poquito de lo anterior; si la última respuesta
  es corta (hasta cinco renglones) va **en letra grande**. **También se ve lo que
  seguiste desde la web o el celu**: el charm la trae de la oficina al mirarla y cada 10 s mientras la mirás. Abajo, **«+»** empieza otra y
  **el teléfono verde llama** (si la respuesta no entra, esa barra se esconde para dejar leer: tocar abajo la trae de vuelta); tocar el título abre las últimas charlas (las de la web también) para seguir una. Tocar una respuesta la dice
  en voz alta; otro toque la calla.
- **Hoy:** arriba, **lo de ahora abierto** con sus botones (lo que te espera: los de la oficina; un aviso suelto: «Listo»; el
  temporizador: «Cancelar»; sin conexión: «Ver por qué»). Después, lo demás que **te espera** (tocarlo abre su tarjeta: los botones hacen
  lo mismo que en los avisos del celular, con **4 segundos para deshacer**, y si se puede contestar, BOOT contesta hablando) y la
  **agenda** del día.
  En Hoy también aparece **«Para recordar»** si la oficina propone sumar algo a la memoria: tocarlo las muestra de a una, con
  **Descartar** y **Sumar**.
- **Biblioteca:** los archivos de la oficina, lo más nuevo primero. Tocar uno abre su **ficha** (el resumen y hasta tres datos clave,
  como cuándo vence). Ahí **BOOT pregunta sobre ese archivo** (empieza una charla con «Sobre: …» arriba) y **«Mandar al celu»** te
  manda un aviso al teléfono que lo abre en la oficina.
- **Temporizador:** pedíselo hablando («poné 7 minutos para la pasta»). En Inicio queda en la tarjeta de abajo con lo que falta; en Hoy,
  con «Cancelar». Al terminar suena (aunque esté dormido o en No molestar) y aparece **«Listo»**.
- **Lo que hizo:** si la secretaría hizo algo al contestar (agendar, mandar un mail), abajo aparece «✓ …» con **Deshacer** por 10
  segundos; en la llamada, en una pastillita arriba con **Deshacer** que se va sola a los 8 segundos.
- **Ajustes** (desde arriba, a pantalla completa): la conexión (tocarla abre la pantalla Conexión), la batería, **brillo** y **volumen** (se toca la barra en el
  escalón que querés; al cambiar el volumen suena un pitido), **No molestar** (una hora: los avisos no suenan ni prenden la pantalla, quedan
  en Inicio) y cuándo se apaga (30 s, 1 minuto o 5 minutos; tocar cambia). **Más ajustes:** Estado (si todo anda: la conexión del charm y la
  oficina), Botones, Modo mesa (prendido o apagado), **Al levantarlo** (si levantarlo prende la pantalla; viene apagado) y **Este charm** (la versión, actualizar, ver de nuevo cómo se usa y desvincular, con
  un segundo toque para confirmar). Deslizar a la derecha vuelve.
- **Avisos:** cuando la oficina avisa algo (lo mismo que llega al celular), suena dos veces y **lo trae ella**: vuelve a Inicio, pone
  cara de aviso y el aviso queda en la tarjeta de abajo con un **borde ámbar** (se va al tocar Inicio o al apagarse la pantalla); si tiene
  botones (Permitir, No), van en la tarjeta. Si la pantalla estaba apagada, aparece **en negro y bajito** (la hora y quién te necesita):
  tocarlo lo abre en Inicio.
- **Llamada:** desde el teléfono verde de la Charla. Si la oficina tiene puesta la **llamada en vivo con Gemini** (Ajustes › Voz) y hay
  wifi, es de corrido, como por teléfono: contesta enseguida y con subtítulos. Ella ocupa la pantalla, como en una videollamada, y el
  borde de la pantalla dice cómo está. Mientras ella habla el charm no escucha (no tiene cómo sacar
  el eco del parlante): **BOOT (la mano) la calla** para que hables. Si no, es por turnos, sin apretar nada: escucha (aro rojo), piensa (azul)
  y contesta en voz (verde, con la boca moviéndose y el subtítulo); BOOT mientras escucha da por terminado lo que dijiste; si no decís nada
  tres veces seguidas, corta sola. Mientras escucha, unas barras se mueven con lo que oye el micrófono; abajo dice qué está haciendo la
  oficina (también en vivo). PWR (el teléfono rojo) corta. Cada paso de la llamada en vivo queda en el registro de la oficina.
- **Modo mesa:** enchufado, en vez de apagarse queda de reloj, con la luz bien baja y lo próximo de la agenda; ella abajo, apagadita:
  de noche (de 22 a 8) duerme con las zetas, de día queda quieta. Si lo enchufás con la pantalla apagada, pasa a reloj solo (en un
  segundo; si estaba dormido del todo, cuando se despierta a fijarse si hay avisos, a lo sumo en 15 minutos, o con BOOT). Apagado a
  mano con PWR queda apagado hasta que lo desenchufes. Se apaga en Más ajustes.
- **Luz y batería:** a la mitad del tiempo elegido en Ajustes baja la luz y al cumplirlo se apaga (de fábrica, a los 30 s y al minuto); se prende con un botón (PWR o BOOT) o (si está prendido «Al levantarlo») levantándolo:
  con la pantalla apagada **el táctil duerme**, así tocarla en la mochila no la prende. Con batería, a los
  10 minutos apagado **duerme del todo**, aunque el celu esté de puente, y se despierta solo cada 15 minutos a ver si hay avisos (sin
  prender la pantalla si no hay nada): por wifi o, si lo último anduvo por el celu, prendiendo el Bluetooth un ratito para que el celu se
  conecte. Dormido del todo, solo lo despierta **BOOT**. Levantarlo (si está prendido «Al levantarlo» en Más ajustes; viene apagado) la prende 15 s (un **vistazo**): si no lo usás, no vuelve a contar los 10 minutos, así
  en la mochila igual se duerme; después de tres vistazos seguidos sin usarlo, levantarlo ya no la prende. Al despertarse solo no prende el parlante (prenderlo hace «clic»)
  ni la luz, salvo que haya un aviso. La pantalla **Conexión** dice cuánto **durmió** desde que lo usaste, o qué no lo dejó dormir, y si
  en los últimos días **se reinició solo** (se colgó, se trabó o le faltó batería).
- **Cada sensor, solo mientras se usa:** el acelerómetro se prende con la pantalla apagada y «Al levantarlo» prendido (en su modo de
  bajo consumo); el giroscopio no se usa nunca; los micrófonos, mientras te escucha (al apretar BOOT se prenden y el pitido avisa que
  ya escucha; en la llamada, mientras dura); el parlante se prende para sonar algo y se apaga al segundo y medio (en la llamada queda
  prendido hasta que se corta). Prender el parlante puede hacer un «clic» bajito antes del sonido.
- **Cuánto dura la batería:** el charm anota la batería cada pocos minutos (y qué estuvo haciendo) y se la manda a la oficina. En
  la oficina, Ajustes › Dispositivos › **Batería** muestra las últimas 24 horas y cuánto dura **guardado** y **usándolo** (hacen falta
  un par de horas guardado para el primero). El brillo de fábrica es 50 %: es lo que más gasta con la pantalla prendida.
- **PWR corto:** vuelve (cierra lo de encima, va a Inicio o, en Inicio, apaga la pantalla). **PWR largo** apaga la placa.
- **BOOT apretado 5 s al encender:** borra la configuración y los vínculos con el celu.
- Una charla sigue mientras no pasen 6 horas sin hablar (aunque se apague); después, lo próximo empieza otra y la pantalla de la charla
  queda vacía, así se ve.

### Vincularlo
Se suma **desde el celu, por Bluetooth** (Chrome en Android; el iPhone no deja usar Bluetooth desde una página): en la oficina, Ajustes ›
Dispositivos › **Sumar charm**. El charm y el celu muestran el mismo número de seis cifras y se acepta en los dos; después se elige el wifi
y listo; el charm muestra cada paso (el celu, el wifi, la oficina) y, si algo falla, en cuál. Al terminar te saluda y ofrece un recorrido
corto: el botón de hablar y los dos gestos (desde arriba, desde abajo). Se puede volver a ver en Más ajustes › Este charm.

### Sin wifi (en la calle)
El charm usa el celu para llegar a la oficina cuando no tiene wifi. Dos maneras:
- **Con la app de Android** (lo mejor): en la oficina dentro de la app, Ajustes › Dispositivos › Puente › **Prender**. Anda siempre, con la app
  cerrada y la pantalla apagada (queda un aviso fijo «Puente del charm», con el botón para apagarlo).
- **Con Chrome:** la oficina abierta en Ajustes › Dispositivos › **Puente**; anda mientras esa pantalla esté abierta (cuando el charm se
  duerme se corta, y se vuelve a conectar sola cuando se despierta).

Por el celu la voz va comprimida: lo que decís, 4 veces menos; la respuesta en voz, 8 veces menos (tarda unos segundos más en empezar). Hay
voz y llamada por turnos; la llamada en vivo con Gemini necesita wifi.

### Por dónde está conectado
Arriba a la derecha en Inicio, como la barra de Android, van dos íconos chiquitos: el **wifi** y el **Bluetooth** (el puente del celu). En
**verde** el camino por el que llega a la oficina ahora; en **gris** el que está conectado pero no se usa; **más tenue** el que está buscando
(recién despierto); **apagado** el que no está. El wifi no aparece si no tiene una red guardada. Bajando los Ajustes se ve el detalle: los mismos íconos y por dónde anda («Casa · anda»).

### Si dice «Sin conexión»
Tocá la tarjeta «Sin conexión» en Inicio (o la conexión, arriba en los Ajustes): dice si anda, **por dónde intentó** (wifi o el puente del celu), **a qué
dirección** de la oficina, **cuándo anduvo por última vez** y **por qué no anda**, en palabras. «Probar» vuelve a intentar enseguida.

El charm llega a la oficina por uno de dos caminos:
- **Wifi directo:** necesita una dirección de la oficina que se vea **desde ese wifi**. La de Tailscale (`….ts.net`) **no** se ve: el charm no
  está en Tailscale, salvo que la oficina esté **publicada en internet** con Tailscale Funnel (`tailscale funnel status` en la compu de la oficina dice si lo está; en el panel de Docker es el acceso «Desde internet (Funnel)»). Sirve la pública
  o la de la red de casa (la IP de la compu con el puerto, si la oficina escucha en la red: `HQ_BIND` y esa IP en `HQ_HOSTS`).
- **El puente del celu:** el charm le pasa los pedidos al celu por Bluetooth y el celu, que sí está en Tailscale, los lleva a la oficina
  (ver «Sin wifi», arriba). Si el wifi no llega a la oficina y el puente está abierto, el charm va solo por el celu (y por 3 minutos sigue
  por ahí antes de volver a probar el wifi).

Al sumarlo, la oficina le pasa todas sus direcciones; el charm usa la que anduvo y, si no contesta, prueba las otras y se queda con la que
contesta. Si al sumarlo ninguna se ve desde el wifi, el celu avisa que va a andar solo con el puente.

Qué significa cada mensaje:
| Mensaje | Qué pasa |
|---|---|
| «La dirección es de Tailscale…» | La dirección guardada es `.ts.net` y desde ese wifi no se ve: publicá la oficina o usá el puente |
| «No encuentro la dirección…» | El nombre no existe para ese wifi (DNS) |
| «La compu de la oficina no acepta la conexión» | Llega a la compu pero no hay nada escuchando: la oficina está cerrada o en otro puerto |
| «La oficina no contestó a tiempo» | No llega (otra red, firewall) o la oficina está colgada |
| «No reconozco quién firmó el certificado…» | El https anda pero el certificado no lo firmó nadie que el charm conozca |
| «El certificado es de otra dirección» | El certificado es de otro nombre (por ejemplo, una IP con https) |
| «No se pudo armar la conexión segura…» | Llega, pero el https se corta antes de empezar (la otra punta cortó o no se entendieron) |
| «Me faltó memoria para la conexión segura» | Al charm no le alcanzó la memoria en ese momento: se reintenta solo (y va por el celu si está) |
| «No me puedo conectar al wifi…» | La red no está o cambió la clave: sumalo de nuevo |
| «No hay wifi y el puente del celu está cerrado» | Abrí el puente en el celu |
| «Se cortó el Bluetooth con el celu» / «El celu no llega a la oficina» | El puente está abierto pero el celu no llega (¿tiene Tailscale prendido?) |
| «La oficina no reconoce este charm» (401) | Lo desvincularon: sumalo de nuevo desde el celu |
| «La oficina rechazó el pedido» (403) | La oficina no acepta esa dirección (falta en `HQ_HOSTS`) |
| «La oficina no tiene el charm» (404) | La oficina está sin actualizar |
| «Hay algo en el medio…» (502-504) | Tailscale o el proxy no llegan a la oficina: fijate que esté abierta |

**El monitor serie** (USB, 115200 baudios: `python3 -m serial.tools.miniterm <puerto> 115200`) muestra cada falla con el camino, la dirección,
el código y el error tal cual (`[oficina] GET /api/charm/inicio por wifi a https://…: -1 …`), cuándo pasa al celu y qué dirección queda.
Cuando no llega a conectar, una línea `[oficina] no conecta a …` trae el error de la conexión segura (el de ESP-TLS, el de mbedTLS y,
si es el certificado, sus banderas), el `errno` y la memoria interna libre. En la pantalla, esos códigos van chiquitos al final del
mensaje, entre paréntesis (`-0x2700/8`: mbedTLS dice «falló el certificado» y la bandera 8, «no conozco quién lo firmó»).
Una falla suelta no se muestra en la pantalla: reintenta a los 5 y a los 15 s y recién a la tercera seguida dice «Sin conexión»,
sin borrar lo que ya tenía.

### Actualizarlo por wifi
Esta vez hay que cargarlo por cable. Las próximas: en Ajustes › Dispositivos › **Firmware › Subir…** se sube el `charm.bin` y el charm ofrece
«Hay una versión nueva» en Hoy y en Más ajustes › Este charm.

## Cómo está armado
| Archivo | Qué tiene |
|---|---|
| `charm.ino` | El programa: las pantallas, los gestos, grabar, preguntar en dos pasos, la voz, la llamada, los avisos, el modo mesa, actualizar y vincular |
| `oficina.h`, `oficina.cpp` | Los pedidos a la oficina: por wifi si hay, si no por el celu |
| `vivo.h`, `vivo.cpp` | La llamada en vivo con Gemini: el WebSocket con la oficina, el micrófono y el parlante |
| `ble_charm.h`, `ble_charm.c` | El Bluetooth (NimBLE): el servicio para vincularlo, el puente y los vínculos guardados |
| `placa.c`, `placa.h` | La placa: pantalla, táctil, chip de batería y PWR, acelerómetro, micrófonos y parlante. Driver de ESP-IDF directo |
| `logo.h`, `herramientas/logo.py` | El ícono de la oficina en pixel y sus ventanas para el arranque, armado desde `desktop/build/icono.svg`: `python3 herramientas/logo.py > logo.h` |
| `pantallas.h`, `dibujo.h`, `letras.h` | Cómo se ve cada pantalla (dibujada en memoria, sin hardware) y la letra Inter, ya dibujada |
| `cara.h` | La cara grande y sus gestos (el busto de la oficina agrandado con EPX, con ojos y boca), y los globos de la oficina copiados de `oficina/ui/pixel/oficina-pixel.js` |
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
Por cable va **siempre `charm.bin`**, el que tiene todo. `build/charm.ino.bin` es solo el programa: grabado en `0x0` pisa el arranque y
el charm queda reiniciándose con `Invalid image block, can't boot` en el monitor serie (se arregla cargando `charm.bin`). Cargarlo así
borra lo guardado (el vínculo con la oficina y el wifi): después hay que sumarlo de nuevo desde el celu.
Si no encuentra la placa: desenchufala, mantené **BOOT** apretado mientras la enchufás, soltalo y repetí el comando. Para ver los mensajes:
`python3 -m serial.tools.miniterm <puerto> 115200` (con `pip install pyserial`).

Con el Arduino IDE 2: paquete **esp32 de Espressif 3.3.0**, placa «ESP32S3 Dev Module», *Flash Size* 16 MB, *PSRAM* «OPI PSRAM», *USB CDC On
Boot* «Enabled», *Partition Scheme* «16M Flash (3MB APP/9.9MB FATFS)».

## Qué mirar al probar la 3.0
Las pantallas nuevas (comparalas con el lienzo «Charm: pantallas elegidas»):
- **Las guías:** que el ícono y su raya queden a la altura de cada botón. Si no, Más ajustes › Botones; si la altura no coincide, las
  bandas están en `pantallas.h` (`BANDA_ARRIBA`, `BANDA_ABAJO`).
- **Las letras:** salen de los bocetos a la mitad; si algo se lee chico en la placa, los tamaños están en `herramientas/letras.py` (`LETRAS`).
- **Los gestos:** deslizar abajo/arriba en Inicio (Ajustes/Hoy) y de costado (Charla/Biblioteca); en la Charla y la Biblioteca, los Ajustes
  bajan tirando desde el borde de arriba (`BORDE_ARRIBA` en `charm.ino`). En Hoy, deslizar hacia abajo estando arriba de todo vuelve a Inicio.
- **Hablar en la charla:** que «Te escucho» muestre las barritas, que la burbuja aparezca al entender y que la respuesta se vaya escribiendo.
- **El aviso con la pantalla apagada:** que se vea en negro y bajito, y que tocarlo lo abra.
- **El temporizador:** pedir uno corto (1 minuto), apagar la pantalla y esperar: tiene que sonar y mostrar «Listo». Para probarlo dormido,
  uno de 12 minutos con la pantalla apagada (se duerme a los 10).
- **La Biblioteca:** que la ficha se lea bien con títulos largos, que «Mandar al celu» llegue al teléfono y que la charla sobre un archivo
  conteste sobre ese archivo.
- **Deshacer:** pedir algo que haga una acción (con el juez prendido) y tocar Deshacer: en la oficina tiene que quedar «deshecha».

- **El arranque (3.0.12):** apagarlo con PWR largo y prenderlo: las ventanas se prenden con la barra y, al llegar a la oficina, «Listo».
  El monitor serie dice cuándo llegó lo primero (`[arranque] lo primero de la oficina llegó … ms`). Si se ve demasiado rápido o lento,
  los tiempos están en `logica.h` (`ARRANQUE_…`).

Lo de la 2.x sigue igual:
Lo que funcionaba en la 1 (pantalla, táctil, audio, batería) no cambió. Lo nuevo:
- **Bluetooth:** que aparezca como «Charm-XXXX» en «Sumar charm» y que el número salga en las dos pantallas. Si el celu no pide el número y
  falla, mirá el monitor serie.
- **Que se acuerde del celu:** después de apagarlo y prenderlo, el puente no debería volver a pedir el número.
- **Wifi y Bluetooth a la vez:** comparten la antena; si los pedidos se cortan seguido, avisame.
- **La voz:** que la respuesta en voz suene bien (`PARLANTE_VOL` en `placa.c` si está fuerte o baja) y que la boca se mueva.
- **La llamada:** cuándo da por terminado lo que dijiste está en `FinDeHabla` (`logica.h`): 1,1 s de silencio. Si te corta a mitad de una frase,
  subir `SILENCIO_MS`.
- **La respuesta en vivo:** que el texto aparezca mientras escribe y que, al terminar, quede la respuesta entera en la charla.
- **La llamada en vivo:** que conecte (si no, dice por qué y sigue por turnos), que se oiga sin cortes (si se traba, subir `ARRANCA` en
  `vivo.cpp`) y que tocar la pantalla la calle.
- **La voz por el celu:** con el wifi apagado, tocar una respuesta: tarda un poco más y suena a 8 kHz (más opaca, pero se entiende).
- **El despertar cada 15 minutos:** que no prenda la pantalla si no hay avisos.
- **Dormir con el puente (2.4):** con el puente de la app prendido y sin wifi que llegue a la oficina, apagar la pantalla y esperar 10
  minutos: el monitor serie dice `[dormir] me duermo (al despertar me fijo por el celu)` y, cada 15 minutos, `[dormir] el celu se conectó
  en … ms` y `[dormir] me fijé por el celu: 200, 0 avisos`. Si el celu tarda en conectarse más de 20 s (`el celu no apareció`), subir
  `ESPERA_PUENTE_MS` en `charm.ino`. A la mañana, Ajustes › Conexión tiene que decir «Durmió» con las horas de la noche.
- **Levantarlo (2.4):** con «Al levantarlo» prendido en Más ajustes, que levantarlo prenda la pantalla y que apoyarlo de golpe o darle un golpecito no. Si no la prende al levantarlo,
  bajar el umbral de `placa_movimiento` (`placa.c`) o agrandar la ventana de `Levantar` (`logica.h`).
- **Registro de batería (3.0.13):** usarlo un rato y guardarlo un par de horas. El monitor serie dice `[bateria] mandé N muestras: 200`
  (despierto, cada 10 minutos; guardado, cada hora). En la oficina, Ajustes › Dispositivos › Batería tiene que mostrar la línea y, con
  un par de horas guardado, cuánto dura. Si dice 404, la oficina es de antes: actualizala.
- **Charlas y Biblioteca más rápidas (3.0.14):** cada pedido arma una conexión segura nueva (2 o 3 segundos). Mientras lo usás, el
  charm trae la lista de charlas y la Biblioteca cada 3 minutos, y al abrirlas muestra enseguida lo último que trajo mientras las
  pide de nuevo. El monitor serie dice cuánto tardó cada pedido: `[oficina] GET /api/charm/charlas por wifi: 200 en 2400 ms
  (conectar 2100 ms)`; si «conectar» es casi todo, lo que tarda es la conexión, no la oficina.
- **Dormido gasta menos (3.0.15):** antes de dormirse apaga los chips de audio y el acelerómetro (seguían prendidos y gastaban
  varios mA). Después de cargarlo, guardarlo un par de horas: en la oficina, «Guardado» en Ajustes › Dispositivos › Batería tiene que
  durar días, no horas. Que después de dormir el micrófono y el parlante anden igual (hablarle y que conteste en voz).
- **Eventos de batería (3.0.16):** usarlo, guardarlo, enchufarlo y desenchufarlo. El monitor serie dice `[bateria] mandé N muestras y
  M eventos: 200`. En la oficina (actualizada), Ajustes › Dispositivos › Batería tiene que mostrar la franja de colores con la línea
  encima, el tiempo en cada estado y, abajo, «Qué pasó» con «Se despertó», «Se durmió», «Lo enchufaste», etc., a la hora en que pasó.
  Si algo no lo deja dormir (por ejemplo, una respuesta pendiente), tiene que aparecer «No se duerme» con el motivo.
- **Sensores a pedido (3.0.19):** con la pantalla apagada, tocarla no tiene que prenderla (PWR o BOOT sí; dormido del todo, solo
  BOOT); al prenderla, el táctil tiene que andar enseguida (si el primer toque no llega, el táctil tarda más en despertar: subir los
  60 ms de `tactil_dormir` en `placa.c`). Que «Al levantarlo» siga andando: el acelerómetro ahora lee 21 veces por segundo en bajo
  consumo; si no la prende al levantarlo, volver `IMU_ODR` (`placa.c`) a `0x06`. Al apretar BOOT, que el pitido suene y lo primero
  que digas llegue entero (si se corta el principio, el micrófono tarda en arrancar: subir `descartar` en `tareaDeGrabar`). Que los
  avisos y el temporizador suenen con la pantalla apagada, que la respuesta en voz se oiga entera y que en la llamada (en vivo y por
  turnos) se escuche y se oiga como antes. Si el «clic» del parlante molesta, subir `PARLANTE_REPOSO_MS`.
- **La cara al prenderlo (3.0.20):** la cara queda guardada también cuando lo apagás, y la de la oficina se pide apenas llega lo
  primero (antes iba después de las charlas y la Biblioteca, una conexión segura cada una, y se veía la «C» un buen rato). Apagarlo
  con PWR largo y prenderlo: la cara tiene que estar desde el principio. La primera vez después de actualizar todavía no hay nada
  guardado: el monitor serie dice `[arranque] la cara: no hay guardada, la pido a la oficina`, después `[arranque] la cara de la
  oficina llegó … ms` y `[cara] guardada para el próximo arranque`; las veces siguientes, `la guardada (al prenderlo)`.
- **Actualizar sin trabarse y los globos nuevos (3.0.21):** mientras baja la actualización no sale ninguna otra conexión con la
  oficina (el sondeo espera y lo que estaba pidiendo termina antes de empezar): en la 3.0.17 se reiniciaba a la mitad. Actualizar
  desde la oficina y que llegue al final sin «se reinició porque se trabó». Los globos: que la secretaría mire el calendario, mande un
  correo o cargue un gasto y que en Inicio (y en la llamada, mientras lo hace) aparezca la agenda, el sobre o el billete; con un
  temporizador andando y ella libre, el cronómetro en lugar del café.
- **Dar vuelta la pantalla (3.0.22):** en Más ajustes › Botones, prender «Dar vuelta la pantalla»: la imagen tiene que quedar
  derecha con el charm al revés, los toques caer donde se toca (si caen espejados, revisar el bloque `girada` de `placa_tactil`) y
  los íconos del costado quedar al lado de cada botón; BOOT sigue hablando y PWR volviendo. Apagarlo y prenderlo de nuevo (y después
  de dormir del todo) tiene que recordarlo.
- **El margen de las guías de los dos lados (3.0.25):** con «Pantalla dada vuelta» (o los botones a la izquierda), bajar los
  Ajustes: las barras de brillo y volumen no tienen que tapar el micrófono ni el ícono de volver, y tocar cada barra, No molestar,
  Se apaga y Más ajustes tiene que andar. Inicio, la charla, la llamada y el modo mesa quedan centrados igual con los botones de
  cualquier lado.
- **Botones intercambiados (3.0.23):** en Más ajustes › Botones, «¿Cuál va arriba?» en «Apagar»: tocar PWR tiene que empezar a
  escuchar (cortando sola al callarte) y BOOT volver/cancelar, con los íconos al lado de cada uno; dar vuelta la pantalla no lo
  cambia. Con «Hablar» arriba, de nuevo BOOT habla (también de un toque).
- **Modo mesa con el táctil dormido (3.0.24):** desde la 3.0.19 el táctil duerme con la pantalla, así que ya no se podía tocar la
  pantalla apagada para prenderla y que pasara a reloj, y enchufado nunca se dormía: quedaba en negro. Ahora, con la pantalla
  apagada (o dormido del todo) y enchufado, entra solo al modo mesa. Probar: dejar que se apague, enchufarlo y ver el reloj en un
  segundo; tocarlo de reloj lo prende; PWR desde Inicio lo apaga y queda apagado hasta desenchufarlo. Dormido del todo y enchufado,
  al despertarse solo el monitor serie dice `[dormir] está enchufado: quedo de reloj`.
- **Más lugar en la pantalla (3.0.26):** los costados de las guías pasan de 32 a 24 puntos (`GUIA_LUGAR` en `pantallas.h`) y el
  ícono va pegado al borde: que el vidrio no tape el micrófono ni el ícono de abajo (si los tapa, volver a 28). En la Charla, con
  una respuesta larga la barra de «+» y el teléfono no está: tocar el borde de abajo la trae. La Biblioteca ya no tiene el
  cuadradito ni los puntitos (entran cinco archivos). En Inicio ella es más grande y el globo queda al lado del micrófono sin
  pisarlo. El modo mesa muestra lo próximo en dos renglones, y en la llamada «✓ … Deshacer» va de borde a borde, en el lugar del
  nombre, mientras se ve.
- **Ajustes rápidos (3.0.27):** bajan a pantalla completa. Las barras de brillo y volumen marcan sus cinco escalones; debajo, No molestar
  y Modo mesa con su interruptor y Se apaga con su valor (tocar cambia). Probar que cada fila responda al toque y que «Más ajustes ›» abra.
- **Todo junto (3.1.0):** Inicio es ella sola: tocarla muestra la hora unos segundos (también al prender la pantalla) y otro toque la
  saca. Probar la tarjeta de abajo con cada cosa: pedir un temporizador (números grandes que bajan cada segundo; en Hoy, «Cancelar»),
  una reunión en el calendario dentro de media hora (la barrita se llena), un aviso con botones desde la oficina (vuelve a Inicio,
  borde ámbar, «Dale» ahí mismo con Deshacer) y uno que se pueda contestar (BOOT: «Contestando a …» en la Charla y vuelve a Inicio con
  «✓ Le contesté»). Tocar la tarjeta o subirla abre Hoy con ella arriba y sus botones. Sin wifi ni celu, la tarjeta «Sin conexión»
  abre la pantalla Conexión. En la Charla, una respuesta corta queda en letra grande; una larga, como siempre.
- **Ajustes de las fotos (3.1.1):** en Inicio, lo que no es un aviso (la reunión, el temporizador, lo que te espera, el resumen
  de la mañana) va en una tira chica abajo y ella sigue grande; tocarla abre Hoy, con la tarjeta abierta. En Hoy, «Hoy» y la fecha
  sobre la misma línea. En una charla vacía: «Hablar» grande en el medio y «Llamar» abajo; con algo hablado, «Nueva» y «Llamar»
  con nombre. Al apretar el micrófono con la charla vacía, el medio es «Te escucho» con las barras grandes. Apagarlo y prenderlo:
  enseguida tiene que verse su cara y la agenda de la última vez (en Hoy, «actualizando…»; en Inicio, el globo de los puntitos)
  hasta que conteste la oficina.
- **La charla y Hoy (3.1.2):** en una charla vacía está ella, con «Hablame»; al apretar el micrófono, «Te escucho» con las barras
  debajo de ella. Abajo, «Nueva» y «Llamar» redondos con el nombre debajo (vacía, solo «Llamar»). En Hoy, lo de ahora va sin caja:
  una raya de color al costado, el texto a todo lo ancho y los botones debajo (probar «Hecho», «Después», «Cancelar» del
  temporizador y «Listo» de un aviso).
- **La tarjeta se esconde (3.1.3):** en Inicio, la tarjeta de lo de ahora se ve con la hora unos segundos al prender la pantalla
  (10 si acaba de llegar un aviso) y después se esconde: queda ella entera y, abajo, la flechita a «Hoy», con un puntito del color
  de lo que hay (ámbar un aviso o algo que te espera, azul la agenda). Tocarla la vuelve a mostrar; tocar «Hoy» o deslizar abre Hoy. Desde la 3.1.4 ella no cambia de tamaño ni de lugar: la tarjeta, mientras se ve, va encima.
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
