# Acceso protegido

Por defecto la oficina no tiene usuario ni clave: la protege que solo se llega a su dirección (localhost o la red privada de
Tailscale). Con **`HQ_AUTH=1`** (o `HQ_CLAVE_ADMIN`) pasa a pedir que cada dispositivo esté **emparejado**, y entonces se la puede
publicar fuera de la red privada (por ejemplo con Tailscale Funnel). Sin esa variable todo sigue igual que siempre.

Importa porque la oficina corre Claude Code con la sesión de quien la usa: abrirla sin protección a internet es darle esa sesión
a quien encuentre la dirección.

## Cómo funciona
- **Emparejar** un dispositivo es canjear un **código de un solo uso** (vale 5 minutos). El código se pide desde un dispositivo
  ya vinculado, desde el panel de Docker o con el comando de abajo.
- **Navegador:** el enlace `…/entrar/<código>` pone una cookie de sesión (`HttpOnly`, `SameSite=Lax`, `Secure` si llegó por https)
  que dura 90 días y se renueva con el uso. Abrir el enlace no lo gasta: muestra un botón «Entrar» que lo canjea con un POST,
  porque las vistas previas de los chats (WhatsApp, Telegram…) y la precarga de Chrome lo abren antes y lo dejaban «ya usado».
  El ticket de la app del celular sí entra directo con el GET.
- **Celular, app de escritorio y charm:** `POST /api/dispositivos/canjear {codigo, nombre}` devuelve un **token** (una sola vez) que se manda como
  `Authorization: Bearer <token>`. No vence hasta que se revoca. El charm tiene alcance `charm`: solo vale en `/api/charm/*`.
- **Claude de afuera (memoria):** `emparejar.js memoria [nombre]` crea directo un token de alcance `memoria`, que solo vale en
  `POST /mcp-memoria` (la memoria de la oficina por MCP, `memoria-externa.ts`), e imprime el comando `claude mcp add`.
  Desde la interfaz: Ajustes › Dispositivos › «Conectar un Claude de afuera» (`POST /api/dispositivos/memoria`).
  Ver docs/plan-memoria-compartida.md, etapa 3.
- **La app del celular** cambia su token por un **ticket de 30 s** (`POST /api/dispositivos/sesion`) y abre `…/entrar/<ticket>`,
  porque Chrome no deja agregar headers a la web.
- Al servidor solo llegan **hashes** (sha256): leer `dispositivos.json` no permite entrar. Revocar un dispositivo
  (`DELETE /api/dispositivos/<id>`) lo saca de inmediato, con sus sesiones.
- Sin credenciales, la API da 401 y la interfaz una página que explica cómo pedir un enlace. Quedan abiertos solo el canje de
  códigos y los enlaces `/entrar` (con límite de 10 fallos por minuto), el manifiesto, los íconos y `assetlinks.json`.
- Las escrituras con cookie siguen exigiendo el `Origin` de la oficina; con token no hace falta (no hay cookie que robar).

## En una Raspberry o una compu (sin Docker)
```bash
HQ_AUTH=1 node backend/dist/src/dev.js            # el servicio, con la protección
HQ_URL_PUBLICA=https://mi-maquina.tu-red.ts.net node backend/dist/src/emparejar.js            # enlace + QR para un navegador
node backend/dist/src/emparejar.js celular        # código para la app del celular
node backend/dist/src/emparejar.js escritorio     # enlace para la app de Mac/Windows (docs/plan-oficina-remota.md)
node backend/dist/src/emparejar.js charm          # código para el charm
node backend/dist/src/emparejar.js memoria "Notebook"  # acceso por MCP a la memoria para otra compu
```
`emparejar` escribe en el mismo archivo que usa el servidor (`dispositivos.json`, en su carpeta de datos), así que sirve
también para el **primer** dispositivo y no hace falta reiniciar. `actualizar.sh` agrega `HQ_AUTH=1` al servicio de systemd (drop-in `hq-auth.conf`) o al proceso si no hay systemd: el servicio nace protegido.

## En Docker (el panel)
- Toda oficina **nueva** nace protegida. El panel le pasa `HQ_AUTH`, `HQ_URL_PUBLICA` (cuando se conoce su nombre en Tailscale)
  y una `HQ_CLAVE_ADMIN` propia, derivada de un secreto del panel (`secreto` en `~/.cherry-office-panel/config.json`, solo para
  el dueño del archivo). Esa clave solo sirve para administrar dispositivos y leer `/api/estado`: no abre nada más.
- «Abrir» en una oficina protegida pide un enlace de un solo uso y lo abre. La sección **Dispositivos** de cada tarjeta da el
  enlace para otro navegador, el de la app de escritorio, los códigos para el celular y el charm, y lista y revoca lo vinculado.
- Nuevo acceso **«Desde internet (Funnel)»**: igual que Tailscale propio, pero con `AllowFunnel`. Hay que permitir Funnel una vez
  en la consola de Tailscale de esa red (el panel muestra el enlace).
- Las oficinas creadas **antes** no tienen protección ni se pueden vincular: hay que borrarlas (con o sin datos) y crearlas de nuevo.

## Todavía no está
La pantalla de vincular dentro de la oficina (Ajustes › Dispositivos), el cambio de la app de Android (QR, token y ticket) y el
endpoint y el firmware del charm. Los códigos hoy se piden con `emparejar` o desde el panel.
