# Oficina para Android

La app de Android es **la oficina web del celular** (la PWA de `oficina/`, en modo celular) abierta en Chrome como
**Trusted Web Activity**: pantalla completa, sin barra de direcciones, con todo lo que tiene la web (Bandeja, charlas
con sus tarjetas, revisar entregas, audio, adjuntar). Lo nativo es solo lo que la web no puede:

- **Widget 2×2 de la secretaría** («sale del marco», opción D de `bocetos/widget-android/tarjeta.html`): la tarjeta
  toma el color de la ropa de la secretaría, su busto pixel se asoma por arriba y va su nombre. **Escribir** abre una
  charla nueva con ella con el cursor en el campo (`#/secretaria/escribir`); **Hablar** abre una charla nueva y empieza
  a grabar (`#/secretaria/hablar`; si Chrome pide un toque antes de usar el micrófono, el botón queda resaltado).
- **Avisos como avisos de la app** (`AvisosNativos.kt`): Chrome no puede verificar `assetlinks.json` en la dirección de
  Tailscale (no es pública), así que muestra la barra con la dirección y el Web Push saldría como aviso de Chrome. En
  vez de eso, con los avisos prendidos (Bandeja › Hoy o «Más › Avisos en este teléfono»), la app se anota en la oficina
  como `nativo:<id>` y un servicio deja abierto `GET /api/push/nativo/esperar` (`backend/src/push.ts`), que vuelve en
  cuanto hay algo para avisar. Android pide un aviso fijo mientras corre (canal «Conexión con la oficina», silencioso).
  Al prenderlos la app pide que Android no la frene para ahorrar batería; vuelve a arrancar al reiniciar el teléfono.
  Cada aviso viene armado de la oficina (título, texto, detalle, agente, lista y hasta tres botones, alguno con campo para
  escribir) y la app lo dibuja sin saber de qué se trata; un botón vuelve con `POST /api/push/accion`. Un aviso o un botón
  nuevo se agrega en `push.ts`, sin APK nuevo (`bocetos/avisos-android/index.html`, «Un solo formato»).
  Cada aviso va en el canal que dice su `canal` (Te necesitan, Entregas, Respuestas, Avance), para silenciarlos o apagarlos
  aparte desde Ajustes › Apps › Oficina › Notificaciones (o «Qué avisos suenan» en «Avisos en este teléfono»). Uno que
  llega con `actualiza` reemplaza al que sigue en pantalla sin sonar, y si ya lo sacaste no vuelve.
- **Lo que está pasando ahora** (`EnCurso.kt`, Live Updates de Android 16): con los avisos prendidos, la oficina manda en
  `vivos` la foto de lo que está en curso (`backend/src/en-curso.ts`): una delegación en sus 45 segundos para deshacer
  (cuenta para atrás, «Deshacer» y «Arrancar ya»), el encargo que sale de ahí, una respuesta de charla que pasa el minuto y
  una revisión de la secretaría que pediste. Se ven como pastilla en la barra de arriba y arriba de todo en la pantalla
  bloqueada; no suenan, se cambian en el lugar y se van solos al terminar. La llamada en vivo también se destaca así, con
  lo que va durando. Antes de Android 16 son un aviso fijo común; se apagan en Ajustes › Apps › Oficina › Notificaciones › En curso.
- **Llamada en vivo con la secretaría** (`Llamada.kt`, `LlamadaActivity.kt`): la llamada en vivo de Ajustes › Voz, con
  GPT-Live o con Gemini, nativa y como una llamada de teléfono. Sigue con la pantalla apagada o mientras usás otra app, con un aviso fijo de llamada
  y su botón para colgar. Suena por el auricular del teléfono (acercarlo a la oreja apaga la pantalla) o por los auriculares
  Bluetooth o con cable si hay, y se pasa sola si conectás o sacás uno; en la pantalla, Silenciar, Altavoz, Bluetooth y Colgar. Con GPT-Live (`MotorLive.kt`) el audio va
  directo entre el teléfono y OpenAI por WebRTC (`io.getstream:stream-webrtc-android`); la oficina cambia la oferta por la
  respuesta de OpenAI (`POST /api/voz/live`). Con Gemini (`MotorGemini.kt`) la oficina da un token efímero
  (`POST /api/voz/gemini`) y el teléfono abre el WebSocket directo a Google (OkHttp), con el micrófono a 16 kHz y lo que habla
  Gemini a 24 kHz a mano; cada ~10 minutos la conexión se reabre sola y sigue la misma charla. La clave no sale de la compu. Lo que la llamada delega se le pasa a la oficina
  (`POST /api/voz/llamada/pedido`), que se lo da a la secretaria y manda avances y resultado (`GET /api/voz/llamada/esperar`,
  `backend/src/voz-llamada.ts`): la app solo se los devuelve a la voz, igual que la web. Lo que pedís queda en
  una charla nueva con la secretaria. Se abre con el atajo «Llamar a la secretaría» y con «Hablar» del widget cuando la
  oficina tiene elegida la llamada con GPT-Live o con Gemini (si no, «Hablar» sigue dejando un audio).
- **Puente del charm** (`PuenteCharm.kt`, `PuenteActivity.kt`): el charm (firmware/charm/) usa el celular para llegar a la oficina cuando no
  tiene wifi. Un servicio con aviso fijo se conecta por Bluetooth LE al charm ya sumado desde este teléfono (el vínculo es del teléfono:
  no pide el número otra vez) y hace sus pedidos con la conexión del celular; solo deja pasar lo del charm (`/api/charm…`), con el token del
  charm. Anda con la app cerrada. Se prende desde la oficina, Ajustes › Dispositivos › Puente › Prender (`oficina-android://puente`, que pide
  el permiso «Dispositivos cercanos»), se apaga desde el aviso fijo y vuelve al reiniciar el teléfono. El formato es el de `docs/charm.md`.
- **Vincular con el QR** de Ajustes › Celular (o escribiendo la dirección). Los atajos del ícono: «Dejarle un audio»,
  «Llamar a la secretaría», «Escribirle a la secretaría» y «Cambiar de oficina».

## Cómo se conecta
Por Tailscale, como la PWA (docs/plan-celular.md): Tailscale prendido en la compu y en el celular, con la misma cuenta,
y Oficina abierta en la compu. Hace falta Chrome en el celular.

Al abrir, la app despierta a Chrome enseguida (mientras arma la dirección) y, si Chrome ya tiene la cookie de sesión de la
última vez (se pone con un ticket en `/entrar/…` y dura 90 días), abre la oficina directo, sin pedir otro ticket: son dos
idas y vueltas menos por Tailscale. Cada 60 días, o si la oficina contesta «hay que volver a entrar» (Chrome perdió la
cookie; el botón va a `oficina-android://entrar`), pide uno nuevo.

Para que Chrome confíe en la app (sin barra de direcciones y con los avisos delegados), el servidor de la oficina sirve
`/.well-known/assetlinks.json` (`backend/src/app-android.ts`) con el paquete `app.oficina.android` y la huella de la
clave con la que se firma el APK (`app/debug.keystore`). Si Chrome no logra verificarlo, la app funciona igual pero con
una barrita arriba que muestra la dirección. Si algún día cambia la clave, hay que cambiar la huella ahí también.

## El busto del widget
Se dibuja con el mismo código que la oficina pixel: el build copia `oficina/ui/pixel/personajes.js` y `avatar.js` a los
assets (tarea `copiarPixel`) y `Retrato.kt` los corre en un WebView que no se muestra. Cada vez que se abre la app se
pide a la oficina quién atiende la secretaría y su apariencia (`Secretaria.kt`); si cambió, se vuelve a dibujar.
Queda guardado para que el widget se dibuje sin red.

## Armar e instalar
Cada release lleva `Oficina-android-<versión>.apk` (workflow «Release»), y cada push que toca `android/` lo arma en el
workflow «Android» (artefacto `Oficina-android`). A mano:
```bash
cd android && ./gradlew assembleDebug    # necesita el SDK de Android (ANDROID_HOME o local.properties)
```
En el celular hay que permitir «instalar apps desconocidas». Va firmado con una clave de depuración fija
(`app/debug.keystore`, la contraseña de siempre de Android): cada APK nuevo se instala encima del anterior. La versión
es la de `desktop/package.json`.

## Archivos
| Archivo | Qué hace |
|---|---|
| `MainActivity.kt` | Abre la oficina en Chrome (TWA) en la ruta que toca; sin oficina vinculada, la pantalla de vincular |
| `AvisosNativos.kt` | Espera los avisos de la oficina y los dibuja; los botones (`AccionAviso`); arranque con el teléfono |
| `EnCurso.kt` | Lo que está pasando ahora como Live Updates de Android 16 (la foto `vivos` que llega con los avisos) |
| `AjustesAvisos.kt` | Lo que pide la web: abrir los ajustes de avisos de la app, prender los avisos |
| `Delegacion.kt` | El DelegationService de la TWA, con un diagnóstico de lo que pregunta el navegador |
| `Llamada.kt`, `LlamadaActivity.kt` | La llamada en vivo (servicio con aviso fijo, por dónde suena, pedidos a la oficina) y su pantalla |
| `MotorLlamada.kt`, `MotorLive.kt`, `MotorGemini.kt` | Cómo habla la llamada con la voz: GPT-Live por WebRTC o Gemini Live por WebSocket |
| `Vincular.kt` | Vincular con el QR o la dirección; desvincular |
| `WidgetSecretaria.kt`, `res/layout/widget_secretaria.xml` | El widget (solo vistas que acepta RemoteViews: lo revisa `WidgetLayoutTest`) |
| `Secretaria.kt`, `Api.kt`, `Prefs.kt` | Quién atiende la secretaría y su apariencia, para el widget |
| `Retrato.kt`, `assets/retrato.html` | El busto pixel con el código de la oficina |
