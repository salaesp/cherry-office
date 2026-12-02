# Plan: la app de escritorio conectada a una oficina remota

Estado: **relevamiento** (2026-12-02). Nada implementado todavía.

Idea: que la app de Mac/Windows, en vez de correr el backend adentro, use una oficina que corre en otra máquina (Docker,
otra compu) por Tailscale (`https://<máquina>.<red>.ts.net`), con un dispositivo emparejado.

## Resumen

Es viable y la base ya está: el front habla con el backend casi solo por `/api/*` en JSON (sin SSE, WebSocket ni binarios:
los archivos van en base64 dentro del JSON), y el servidor HTTP ya tiene dispositivos emparejados con token Bearer que no
vence. El trabajo grande no es el transporte sino todo lo que hoy supone que **el disco del backend es el disco del
usuario**: elegir carpetas, abrir/mostrar en Finder, importar/exportar, borrar la oficina, el login de Claude, el acceso
desde el celular, los avisos y la bandeja.

Forma propuesta: el front sigue saliendo del bundle (`hq://app/`) y el proceso principal de Electron reenvía `/api/*` a la
oficina remota con `net.fetch` y `Authorization: Bearer`. El token vive solo en el proceso principal (cifrado con
`safeStorage`); el renderer nunca lo ve y no hay problemas de CORS (el servidor no manda cabeceras CORS).

## Qué ya sirve tal cual

- Todo `/api/*` responde JSON en los dos caminos (router en proceso y `ServidorDev`): `backend/src/router.ts`,
  `backend/src/servidor-dev.ts:135-137`.
- Archivos, imágenes, descargas, vistas, QR de WhatsApp: base64/data URL dentro del JSON.
- Micrófono: `getUserMedia` corre local en `hq://` y manda WAV en base64 a `/api/audio/transcribir`.
- Con token Bearer el servidor no chequea el Origin (`servidor-dev.ts:126-128`), así que `hq://app` no molesta.
- Emparejar: códigos de un solo uso (5 min) → `POST /api/dispositivos/canjear` → token `hq_…` sin vencimiento, revocable
  (`backend/src/dispositivos.ts`).
- Avisos remotos: el mismo long-poll que usa Android (`POST /api/push/suscribir {nativo:{id}}` +
  `GET /api/push/nativo/esperar`, `backend/src/push.ts`; `AvisosNativos.kt`).
- WhatsApp, Instagram, Secretos: son puro `/api`, actúan sobre el servidor (correcto: uno por instancia).
- Seguridad de Electron (`contextIsolation`, navegación encerrada en `hq://`) y el actualizador de la app: sin cambios.
- Certificados de `tailscale serve` (Let's Encrypt): `net.fetch` usa el almacén del sistema, nada especial.

## Lo que hay que cambiar

### 1. El reenvío (`desktop/src/main.ts`, handler `hq`)
- Reenviar `url.search` tal cual (hoy pasa a un objeto y pierde claves repetidas, `main.ts:64-65`).
- Mandar `Content-Type` del pedido (el servidor responde 415 a escrituras sin `application/json`, `servidor-dev.ts:129-134`)
  y `Authorization: Bearer`; no mandar Origin ni Cookie.
- Cuerpo bufferizado con `Content-Length`: el servidor responde 501 a cualquier `Transfer-Encoding`
  (`servidor-dev.ts:91`) y 413 arriba de 40 MB.
- Sin timeout total: hay pedidos largos (`POST /api/chat` minutos; reuniones `cerrar`/`resumen` hasta 3 min;
  `/api/chat/tareas` y `/skill` 180 s; `/api/motor/probar` 90 s por modelo; el long-poll de avisos 45 s). El chat se
  recupera solo por `/api/chat/vivo` si se corta, lo demás no.
- Errores de red → JSON 502/504 con un texto útil («no llego a la oficina: ¿está prendido Tailscale?»; los `*.ts.net`
  solo resuelven con Tailscale andando).
- 401 `{acceso:'requiere-vinculo'}` → volver a la pantalla de vincular (token revocado).

### 2. Modo remoto en el front (`oficina/`)
Hoy `App.nativo.hay` (`oficina/ui/base.js:39-41`) es la única bandera y decide todo. Hace falta una segunda,
`window.oficinaApp.remoto`, expuesta desde `desktop/src/preload.ts`, y que el front la use para:
- **abrir / revelar** (`base.js:46-47`; llamados en app.js, base.js, chat-rico.js, reunion.js, revisar.js, carpetas.js,
  agente.js, entregables.js, ajustes.js, secretaria-memoria.js): caer en la rama web (`App.descargar` / «Ver archivos»).
- **elegirCarpeta** (`carpetas.js:11`; app.js, ajustes.js, biblioteca.js, secretaria-memoria.js): usar el explorador web
  sobre `/api/fs/carpetas` (disco del servidor, encerrado en su `$HOME`).
- **elegirArchivo** para importar `.zip` / mudanza (`carpetas.js:19,34`; `app.js:275,336`): hoy manda una ruta local.
  Requiere subir el archivo (endpoint nuevo) o dejarlo fuera del modo remoto.
- **Exportar** (`app.js:198-259`): escribe en Descargas del servidor y solo ofrece «Mostrar en Finder». Hace falta bajarlo.
- **Borrar la oficina** (`base.js:65`, `app.js:188`): usar `api.del('/api/oficina')` en vez del puente.
- **Ajustes › Dispositivos** (`ajustes.js:405-411`): mostrar `App.Dispositivos` (vincular/revocar) en vez de Celular.
- **Login de Claude**: `login-claude.js:12` oculta el login web si hay `oficinaApp`; en remoto tiene que poder verse
  (Docker reporta `login_web`).
- Textos «en Finder», «atado a esta compu» (`app.js:311`): cosméticos.

### 3. La carcasa (`desktop/src/`)
- No crear el backend local en modo remoto (`main.ts:55`), ni `AccesoCelular` (`celular.ts`), ni WhatsApp/Secretos locales.
- `api()` (`main.ts:117-124`, usado por bandeja, onboarding, `abrirRuta`, `borrarOficina`) → por el reenvío.
- Bandeja (`main.ts:428-490`): lee 4 endpoints cada 60 s; tiene que tolerar la oficina caída. `cuando()` usa
  `backend.config.formatoHora` → tomarlo de `/api/estado`.
- Avisos nativos (`main.ts:88,347-362`): hoy salen de `backend.avisos` en proceso. En remoto, un bucle de long-poll como
  Android, con las acciones por `POST /api/push/accion`.
- Mensajes IPC a desactivar en remoto: `abrir`, `revelar`, `login`, `celular`, `elegirCarpeta`, `elegirArchivo`,
  `borrarOficina` (o resolverlos por API). Menú «Abrir carpeta de la oficina» (⌘⇧O, `main.ts:384-387`): ocultar.
- Cierre (`main.ts:105-114`): saltear `celular.cerrar()` y `backend.shutdown()`.
- Onboarding (`main.ts:175-178`, `onboarding.html`): pantalla nueva para remoto: dirección + código de vínculo, y los
  estados «no llego», «vínculo revocado», «la oficina no tiene Claude iniciado».
- Guardar la dirección en `userData/remoto.json` (junto a `ventana.json`/`celular.json`, no en la carpeta del backend) y
  el token cifrado con `safeStorage` como en `secretos.ts:12-24`; si no hay cifrado disponible, no guardarlo.

### 4. El servidor (`backend/`)
- **Versión**: `/api/estado` devuelve `version`, pero fuera del escritorio queda fija en `'1.0.0'` (`config.ts:178`). Hace
  falta una versión real (de `package.json` o del build) y, mejor, un número de API para que la app avise «la oficina es
  vieja / la app es vieja».
- **Tipo de dispositivo**: no existe `escritorio` (hay navegador/celular/charm/memoria). Se puede canjear un código
  `celular` (da alcance `total`), pero conviene un tipo propio para que se vea bien en la lista.
- **Subir archivos** para importar, si se quiere importar en remoto.
- Oficinas sin protección (`HQ_AUTH` / `HQ_CLAVE_ADMIN` apagados, `dev.ts:44`): sin token, las escrituras desde `hq://app`
  dan 403 por Origin. Lo razonable es exigir oficina protegida para el modo remoto.

## Riesgos y cosas a tener presentes

- **No hay identidad de persona en la API**: el router no sabe quién pide (`router.ts:13`). Si varias personas usan la
  misma oficina, chats, aprobaciones y ediciones no quedan atribuidos y todos usan la sesión de Claude del dueño.
  `docs/docker.md` plantea «una oficina por persona», así que hoy es coherente; compartir de verdad es otro proyecto.
- **Cualquier dispositivo `total` administra dispositivos** (lista, crea códigos, revoca a otros, `servidor-dev.ts:200-249`).
- Rate limit por `X-Forwarded-For` (falsificable si no está detrás de `tailscale serve`); solo cuenta fallos.
- El servidor cierra la conexión en cada respuesta (sin keep-alive): más latencia por pedido, aceptable.
- Las rutas absolutas que manda el servidor (`oficina.carpeta`, `ruta` de archivos/vínculos) son del servidor: mostrarlas,
  no actuar sobre ellas.
- El instalador sigue llevando el backend y la captura de WhatsApp aunque se use solo en remoto (mismo tamaño).

## Decisiones pendientes

1. **¿Una app, dos modos, o elegir al arrancar?** Propuesta: una app; en el primer arranque «Usar en esta compu» o
   «Conectarme a una oficina»; cambiar después desde Ajustes › Avanzado. Coherente con «una oficina por app».
2. **Importar en remoto**: ¿subir el `.zip` (endpoint nuevo) o no ofrecerlo? Propuesta: no en la primera etapa.
3. **Borrar la oficina desde un cliente remoto**: ¿permitido? Propuesta: no.
4. **Tipo `escritorio`** de dispositivo: propuesta sí (cambio chico).
5. **Exigir oficina protegida** para conectarse: propuesta sí.

## Etapas propuestas

1. **Conexión**: modo remoto, pantalla de vincular (dirección + código), token en `safeStorage`, reenvío de `/api/*`
   con todo lo del punto 1, sin backend local. Versión real + número de API en el servidor y aviso de incompatibilidad.
2. **Front sin disco local**: bandera `remoto`; abrir/revelar → descargar; explorador web de carpetas; exportar con
   bajada; Dispositivos en vez de Celular; login web de Claude; borrar/importar según lo decidido.
3. **Avisos y bandeja**: long-poll de avisos con acciones, bandeja e insignia tolerantes a la oficina caída.
4. (Opcional) Tipo `escritorio`, subida para importar, mostrar «este dispositivo» y los demás conectados.
