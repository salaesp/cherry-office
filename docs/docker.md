# Oficina en Docker

Un contenedor por persona: cada una inicia sesión en Claude con **su** cuenta, desde el navegador, y sus datos no se mezclan.

## Levantar una oficina
```bash
docker volume create oficina-modelos        # una sola vez en la máquina: el modelo de voz que comparten todas las oficinas
docker compose up -d --build
```
Abrí http://localhost:8765. Si Claude no tiene sesión, la app abre «Iniciar sesión en Claude»: se abre la página de Claude,
se aprueba con la cuenta y se pega el código. Se hace una vez; queda guardado en el volumen `datos`.

## Otra persona en la misma máquina
```bash
OFICINA_PUERTO=8766 docker compose -p oficina-ana up -d --build
```
`-p` da un proyecto aparte: volumen `datos` propio (sesión de Claude, oficinas, historial) y su puerto. El volumen `oficina-modelos` sí se comparte.

## Entrar desde otra compu o el celular
- `OFICINA_BIND=<ip de la máquina>` publica el puerto en esa IP (por defecto solo `127.0.0.1`).
- `HQ_HOSTS=<nombre o ip>` lista los nombres por los que se entra (el servidor rechaza cualquier otro `Host`). Con Tailscale, `tailscale serve` da https y el navegador deja usar el micrófono.
- No hay usuario ni clave en la app: quien llegue al puerto usa la sesión de Claude de esa oficina. Publicala solo en una red de confianza (Tailscale, LAN).

## Modelo de voz
Se baja la primera vez que se transcribe un audio (~80 MB) a `/modelos` (`HQ_WA_MODELOS`). Con el volumen compartido se baja una sola vez para todas.
Si dos oficinas lo usan por primera vez a la vez, pueden pisarse la descarga: conviene que la primera vez lo use una sola.

## Sin probar todavía
El `Dockerfile` no se construyó en la sesión donde se escribió (no había daemon de Docker): el login web sí se probó de punta a punta
con un `claude` simulado, pero la imagen, los volúmenes y los permisos de `/datos` hay que verificarlos al levantarla por primera vez.
