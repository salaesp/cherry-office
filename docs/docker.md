# Oficina en Docker

> Para crear y administrar oficinas sin tocar la terminal (voz compartida y Tailscale incluidos), usá el [panel](../panel/README.md): `node panel/server.mjs`.

Un contenedor por persona: cada una inicia sesión en Claude con **su** cuenta, desde el navegador, y sus datos no se mezclan.
El `docker-compose.yml` trae dos oficinas (`oficina` en el 8765 y `oficina-2` en el 8766); para más, se copia el bloque.

## Levantar
```bash
docker compose up -d --build
```
Abrí http://localhost:8765 (la primera) y http://localhost:8766 (la segunda). Si Claude no tiene sesión, la app abre «Iniciar sesión en
Claude»: se abre la página de Claude, se aprueba con la cuenta y se pega el código. Se hace una vez por oficina; queda en su volumen.

## Voz compartida (un solo modelo para todas las oficinas)
Docker en Mac no puede usar la GPU del Mac: un modelo de voz **dentro** del contenedor corre solo en CPU y se carga una vez por oficina.
Lo mejor es correr el modelo **nativo en la Mac** y que los contenedores lo usen:

1. En la Mac, levantá un servidor de transcripción con la API de OpenAI (`/v1/audio/transcriptions`): por ejemplo
   `whisper-server` de whisper.cpp, mlx-whisper, LM Studio o faster-whisper-server. Tiene que escuchar en todas las interfaces
   o al menos donde llegue Docker (no solo en `127.0.0.1` de la Mac).
2. Levantá las oficinas diciéndoles dónde está:
   ```bash
   HQ_VOZ_URL=http://host.docker.internal:8080 docker compose up -d --build
   ```
   `host.docker.internal` es la Mac vista desde un contenedor. Si el servidor pide el nombre del modelo o una clave:
   `HQ_VOZ_MODELO` y `HQ_VOZ_CLAVE`.

Las dos oficinas le mandan sus audios al mismo servidor (de a uno por oficina; el servidor decide cómo los encola). Con `HQ_VOZ_URL`, el
modelo y el idioma que se elijan en Ajustes › WhatsApp no cuentan: vale el modelo que tenga cargado el servidor (el idioma sí se manda;
«detectar automáticamente» lo deja al servidor). Sin `HQ_VOZ_URL`, cada oficina baja y carga su propio Whisper (~80 MB en su volumen).

## Entrar desde otra compu o el celular
- `OFICINA_BIND=<ip de la máquina>` publica los puertos en esa IP (por defecto solo `127.0.0.1`).
- `HQ_HOSTS=<nombre o ip>` lista los nombres por los que se entra (el servidor rechaza cualquier otro `Host`). Con Tailscale,
  `tailscale serve` da https y el navegador deja usar el micrófono.
- No hay usuario ni clave en la app: quien llegue al puerto usa la sesión de Claude de esa oficina. Publicala solo en una red de
  confianza (Tailscale, LAN).

## Sin probar todavía
El `Dockerfile` no se construyó en la sesión donde se escribió (no había daemon de Docker). El login web y la voz remota sí se probaron
con simuladores (un `claude` falso y un servidor de transcripción falso), pero la imagen, los volúmenes, los permisos de `/datos` y
la conexión real a `host.docker.internal` hay que verificarlos al levantarla por primera vez.
