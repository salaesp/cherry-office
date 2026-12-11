# Oficina en Docker

Para tener oficinas corriendo en una compu (por ejemplo una Mac) y entrar desde el navegador, el celular u otra compu, con **una
oficina por persona** (cada una con su cuenta de Claude, sus datos y su propia conexión de Tailscale) y **un solo modelo de voz**
compartido por todas.

Esto es solo para Docker. Instalar el `.dmg`/`.exe` o levantar la app con `node` sigue siendo igual que siempre.

## Qué hace falta (una vez)
| Qué | Para qué | Cómo |
|---|---|---|
| **Docker Desktop** | correr las oficinas | https://www.docker.com/products/docker-desktop — abrilo antes de empezar |
| **Node 22 o más** | correr el panel | `brew install node` o https://nodejs.org |
| **Este repositorio** | el panel y la imagen de la oficina | `git clone https://github.com/salaesp/cherry-office` |
| **Homebrew** | instalar la voz desde el panel | https://brew.sh (solo si querés voz compartida) |

## Levantar todo con el panel (recomendado)
```bash
cd cherry-office
node panel/server.mjs
```
Abrí **http://localhost:8800**. Es una página local (no se ve desde afuera de tu compu) y no hay nada que instalar con `npm`.
Se hace de arriba hacia abajo:

1. **Preparar la imagen.** La primera vez la página dice «Falta preparar la imagen»: tocá **Preparar imagen**. Tarda unos minutos
   (construye la oficina dentro de Docker) y no hay que repetirlo, salvo cuando actualices el repositorio.
   La imagen trae `git`, para que los agentes puedan clonar y trabajar en repositorios (el token va en Ajustes › Secretos, no en
   la imagen).
2. **Voz compartida** (opcional, pero conviene antes de crear oficinas).
   - Si falta, tocá **Instalar whisper.cpp** (corre `brew install` por vos). Si querés que también entienda las notas de voz de
     WhatsApp, **Instalar ffmpeg**.
   - Elegí un modelo y tocá **Descargar**. «Excelente» (574 MB) es un buen punto de partida; «Normal» (148 MB) para algo liviano.
   - Tocá **Usar este**. Cuando diga «Funcionando», probá **Probar desde una oficina**: confirma que las oficinas llegan a la voz.
3. **Nueva oficina.** Tocá **Nueva oficina**, ponele nombre y elegí desde dónde se entra:
   - **Solo desde esta compu**: lo más simple, `http://localhost:<puerto>`.
   - **Desde cualquier lado, con su propia cuenta de Tailscale**: para que la persona entre desde su celular o su compu (ver abajo).
   - **Desde esta red**: la IP de la compu en el wifi de casa (http: el celular no deja usar el micrófono).
   Marcá **Usar la voz compartida** si hiciste el paso 2.
4. **Abrir la oficina** con el botón **Abrir**. La primera vez pide **iniciar sesión en Claude**: se abre la página de Claude, se aprueba
   con la cuenta de la persona que la va a usar y se pega el código. Se hace una vez por oficina y queda guardado.

Para sumar otra persona, repetí el paso 3: cada oficina tiene su volumen, así que sus sesiones, archivos e historial no se mezclan.

### Conectar a Tailscale (la oficina de otra persona)
Cada oficina con acceso Tailscale lleva su propio contenedor de Tailscale, que se une a la red de **quien lo autorice**: la
oficina de tu novia entra en la red de ella, no en la tuya.

1. Al crearla, la tarjeta de la oficina muestra **«Falta conectar esta oficina a Tailscale»** con el botón **Autorizar en Tailscale**.
2. Ese enlace lo abre **ella** con su cuenta de Tailscale (mandáselo con **Copiar**). Si ya tiene Tailscale en el celular o la compu, es
   la misma cuenta.
3. Si la tarjeta pide **Habilitar HTTPS**, es un paso único en la consola de Tailscale de ella (sin eso el micrófono no anda en el celular).
4. Cuando termina, la tarjeta muestra la dirección `https://oficina-….ts.net`. Ella la abre desde su celular o su compu (con Tailscale
   prendido), inicia sesión en Claude y listo. Se puede instalar como app desde el navegador del celular.

Si preferís no usar el enlace, en «Ya tengo una clave de Tailscale» se puede pegar una clave de autenticación que ella genere en su consola.

### Día a día
- **Abrir el panel**: `node panel/server.mjs`. Las oficinas siguen corriendo aunque cierres el panel (Docker las reinicia solas);
  el panel solo hace falta para crear, cambiar o ver su estado. La **voz** sí es parte del panel: si lo cerrás, se apaga y vuelve a
  arrancar sola al abrirlo (con el último modelo elegido).
- **La compu tiene que estar prendida y despierta** para que entren desde afuera.
- **Parar, arrancar, reiniciar o borrar** una oficina: botones de su tarjeta. Al borrar pregunta si también borra sus datos
  (su sesión de Claude, sus archivos e historial; no se puede deshacer). Si tenía Tailscale, sacá la máquina `oficina-…` de la
  consola de Tailscale de esa cuenta.
- **Actualizar**: `git pull` en el repositorio. El panel avisa que el repositorio cambió: tocá **Preparar imagen** y, cuando
  termine, **Actualizar todas** (o **Actualizar** en la tarjeta de cada una). Eso vuelve a crear el contenedor con la imagen nueva y
  conserva todo lo de la oficina (datos, sesión de Claude, dispositivos vinculados, puerto y dirección de Tailscale); se corta unos
  segundos. **Reiniciar no alcanza**: un contenedor reiniciado sigue con la imagen con la que se creó. Las oficinas que siguen con
  la versión anterior muestran «Versión anterior» en su tarjeta.
- **Actualizar desde la oficina** (también desde el celular): **Ajustes › Actualizar**, como en la versión web. La oficina se lo
  pide al panel, que hace todo lo de arriba solo (`git pull`, preparar la imagen y rehacer las oficinas) mientras la oficina queda
  en obra; cuando vuelve, la página se recarga. Hace falta que el **panel esté abierto** en la compu. Se actualizan **todas** las
  oficinas de esa compu, no solo la que lo pidió (es una sola imagen). Las oficinas creadas antes de esto no traen cómo llegar al
  panel: actualizalas una vez desde el panel y desde ahí ya pueden solas. El panel las escucha en el puerto 8799 (`oficinasPuerto`
  y `oficinasHost` en `config.json`) y solo atiende a una oficina suya que se presenta con su clave.
  Si actualizás el panel con `git pull`, reinicialo cuando puedas para que corra con el código nuevo.

## Seguridad
- Las oficinas nuevas **piden un dispositivo vinculado** (enlace o código de un solo uso, desde la tarjeta de la oficina): ver
  [acceso.md](acceso.md). «Desde internet» (Funnel) solo tiene sentido con eso. Las creadas antes de esa protección no pedían
  nada: quien llegaba a su dirección usaba la sesión de Claude de esa oficina; conviene borrarlas y crearlas de nuevo.
- El panel escucha solo en `127.0.0.1` y rechaza pedidos de otras páginas. Maneja Docker con el comando `docker`, sin exponer el socket.

## Si algo no anda
| Síntoma | Qué probar |
|---|---|
| «Docker no responde» | Abrí Docker Desktop y esperá a que diga que está corriendo. |
| «Probar desde una oficina» falla | La voz escucha solo en tu compu y el contenedor no llega. En `~/.cherry-office-panel/config.json` poné `"vozHost": "0.0.0.0"` y reiniciá el panel. |
| La oficina dice 403 al abrirla | Entrás por un nombre que el servidor no conoce. Usá el botón **Abrir** de la tarjeta, o agregá el nombre en `hostsExtra` del `config.json` y reiniciá la oficina. |
| «Falta iniciar sesión en Claude» no se va | Abrí la oficina y completá el inicio de sesión (se pega el código que muestra Claude). |
| La tarjeta de Tailscale queda en «Conectando…» | Mirá `docker logs oficina-<id>-ts`. Lo más común es que falte autorizar con el enlace. |
| En la oficina, Ajustes › Actualizar dice que no encuentra el panel | Abrí el panel (`node panel/server.mjs`). Si está abierto, en `~/.cherry-office-panel/config.json` poné `"oficinasHost": "0.0.0.0"` y reinicialo. |
| La voz no arranca | Mirá el error en la tarjeta de voz; el modelo tiene que estar descargado y whisper.cpp instalado. |

## Sin el panel (compose)
Para dos oficinas fijas, sin página de administración, hay un `docker-compose.yml` (`oficina` en el 8765 y `oficina-2` en el 8766):
```bash
docker compose up -d --build
```
Cada una tiene su volumen y se entra por `http://localhost:8765` y `http://localhost:8766`. Variables útiles:
`TZ` (zona horaria de arranque; sin ella el contenedor queda en UTC. También se elige desde la oficina, en Ajustes › Sistema ›
Zona horaria, que manda sobre `TZ`), `OFICINA_PUERTO`, `OFICINA_PUERTO_2`, `OFICINA_BIND` (publicar en otra IP en vez de solo `127.0.0.1`),
`HQ_HOSTS` (nombres extra por los que se entra) y, para la voz compartida,
`HQ_VOZ_URL=http://host.docker.internal:<puerto>` hacia un servidor con la API de OpenAI (`/v1/audio/transcriptions`:
whisper.cpp, mlx-whisper, LM Studio…), más `HQ_VOZ_MODELO` y `HQ_VOZ_CLAVE` si lo pide. Sin `HQ_VOZ_URL`, cada oficina baja y carga su
propio Whisper (~80 MB en su volumen) y corre solo en CPU.

## Qué falta verificar en una compu real
Se escribió y probó con simuladores (Docker, `claude`, `whisper-server`, `brew` y Tailscale falsos; el modelo `tiny` sí se bajó de
verdad), no contra el Docker de la Mac. Al levantar por primera vez conviene comprobar: que la imagen se construye, que las oficinas
llegan a la voz (`host.docker.internal`), los argumentos de `whisper-server` con tu versión, y el contenedor de Tailscale.
La lista está en [panel/README.md](../panel/README.md).
