# Panel de oficinas en Docker

Una página local para **crear oficinas en Docker**, **bajar y compartir un modelo de voz** y **conectar cada oficina con Tailscale**.
Es solo para Docker: la app de escritorio (`.exe`/`.dmg`) y `node` no lo usan ni cambian.

```bash
node panel/server.mjs        # http://localhost:8800   (PANEL_PORT cambia el puerto)
```
Hace falta Node 22+ y Docker Desktop abierto. No tiene dependencias que instalar.

Corre **nativo en la compu**, no en un contenedor: así el modelo de voz usa la GPU del Mac y Docker se maneja con el comando
`docker`, sin darle a nadie el socket de Docker. Escucha solo en `127.0.0.1` y rechaza `Host`/`Origin` ajenos.

## Qué hace
- **Nueva oficina**: nombre, desde dónde se entra y si usa la voz compartida. Crea su volumen (sesión de Claude, oficinas, historial)
  y un contenedor de la imagen `cherry-office:local` (la primera vez, el panel ofrece construirla).
- **Acceso**
  - *Solo esta compu*: `localhost:<puerto>`.
  - *Red local*: también por la IP de la compu (http; el celular no deja usar el micrófono).
  - *Tailscale propio*: un contenedor de Tailscale por oficina publica la oficina con https en la red de **quien lo autorice**
    (la de la persona dueña de esa oficina). El panel muestra el enlace de autorización; al autorizar, carga el nombre `…ts.net`
    en `HQ_HOSTS` de la oficina sola. Si falta habilitar HTTPS en esa red, muestra el enlace.
- **Protección**: toda oficina nueva pide dispositivos vinculados (enlace o código de un solo uso; «Abrir» y la sección
  «Dispositivos» de la tarjeta lo hacen) y existe el acceso *Internet* (Tailscale Funnel). Ver [docs/acceso.md](../docs/acceso.md).
- **Voz compartida**: baja modelos de [whisper.cpp](https://github.com/ggerganov/whisper.cpp) (Hugging Face) a
  `~/.cherry-office-panel/modelos`, corre `whisper-server` nativo con el modelo elegido y lo ofrece a todas las oficinas como
  `HQ_VOZ_URL=http://host.docker.internal:8178`. Cambiar de modelo no obliga a tocar las oficinas.
  **Instala solo lo que falta** con un botón: whisper.cpp y, si querés entender las notas de voz de WhatsApp, ffmpeg (corre
  `brew install` con el progreso a la vista; solo esos dos programas, no acepta otros). Necesita Homebrew: si no está, el panel
  manda a https://brew.sh, porque instalarlo pide contraseña y una terminal.
- **Oficinas**: estado, si ya iniciaron sesión en Claude, enlace para abrirlas, parar, arrancar, reiniciar, actualizar a la imagen nueva (rehace el contenedor con lo mismo) y borrar (con o sin datos).
- **Actualizar desde la oficina**: Ajustes › Actualizar en una oficina se lo pide al panel por el puerto 8799 (con su clave de administración); el panel hace `git pull`, prepara la imagen y rehace las oficinas (`lib/actualizar.mjs`).
  No guarda estado propio: lee los contenedores de Docker por sus etiquetas `cherry-office.*`.

## Tests
```bash
node --test panel/test/*.test.mjs
```
Usan un Docker falso y un `whisper-server` falso. Sin probar contra el Docker, Tailscale y whisper.cpp reales: ver «Pendiente de verificar».

## Pendiente de verificar en la compu real
- Que un contenedor llegue a la voz por `host.docker.internal` (el botón «Probar desde una oficina» lo comprueba; si falla con
  `vozHost` en `127.0.0.1`, poner `0.0.0.0` en `~/.cherry-office-panel/config.json`).
- `brew install whisper-cpp` y `brew install ffmpeg` desde el botón (probado con un `brew` falso).
- Los argumentos de `whisper-server` (`--inference-path`, `--convert`, `--language auto`) con la versión de whisper.cpp instalada.
- El contenedor de Tailscale (`TS_SERVE_CONFIG`, estado `NeedsLogin`/`AuthURL`) y que la oficina acepte el `Host` que le llega.
- Al borrar una oficina con Tailscale, la máquina `oficina-<id>` queda en la consola de esa cuenta: hay que sacarla a mano.
