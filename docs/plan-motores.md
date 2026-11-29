# Plan: dos motores de agentes (Claude Code y OpenCode)

## Contexto
Hoy cada agente corre como un proceso `claude -p`, con la suscripción de la persona. La idea es poder instalar la
Oficina como **aplicación web** donde cada persona trae su propia clave (OpenAI, Anthropic, OpenRouter, Google…), sin
perder lo que ya anda en la app de escritorio. Por eso no se reemplaza Claude Code: se suma un segundo motor.

- **Claude Code** sigue siendo el motor de la app de escritorio: suscripción de la persona, sus skills y servidores MCP
  instalados, conectores de claude.ai, medidor del plan, `/context`, modo automático de permisos.
- **OpenCode** (abierto, multi-proveedor, con servidor HTTP) para la web y para quien quiera otro proveedor con su clave.

Hasta donde sabemos (sin verificar), los proveedores no permiten usar el login de la suscripción (ChatGPT Plus, Claude
Pro) en un producto de terceros alojado: la web va con **claves de API**. OpenRouter da muchos modelos con una sola clave.

## Paso 1 — la interfaz del motor (hecho)
`backend/src/motor.ts` define `Motor`: lo que el backend le pide a quien corre los agentes, sin flags ni variables de
entorno. Se describe QUÉ correr (agente, mensaje, sesión, `ContextoOficina` con los permisos, token del servidor `hq`) y
cada motor lo traduce.

| Método | Qué es | Quién lo usa |
|---|---|---|
| `chat` | un mensaje de chat de un agente, con lo que rechazó por permisos | chat, tareas, encargos, Creador, biblioteca |
| `turnoSoloLectura` | turno que solo lee (con o sin sesión con nombre) | reuniones, consultas |
| `sinAgente` | corrida sin agente ni herramientas | síntesis, borradores, bibliotecario, sacar tareas |
| `conLectura` | sin agente, solo `Read` | describir imágenes de la biblioteca |
| `contexto?` | informe del contexto de una charla | chip de contexto (solo Claude Code) |
| `conCarrilDe`, `actividad`, `verificar`, `shutdown` | carriles, la oficina en vivo, comprobaciones, cierre | todos |

- `backend/src/motor-claude.ts` (`MotorClaude`) es el único adaptador: arma los argumentos con `permisos.ts`, las
  variables del hijo (`entorno` + `HQ_MCP_TOKEN`) y corre con `ClaudeRunner`.
- `Servicios.motor` es lo que usan los módulos. `Servicios.runner` queda solo para lo propio de Claude Code: skills y MCP
  instalados (`rutas-chat`, `rutas-skills`), detección de conectores de claude.ai (`conectores.ts`), medidor del plan
  (`uso-claude.ts`), sesión iniciada y binario (`infoClaude`, `desktop/src/main.ts`). `Motor.capacidades` dice cuáles tiene.
- Sin cambio de comportamiento: los mismos 920 tests pasan. Única diferencia: el chat de la biblioteca y el del Creador
  reciben ahora las mismas variables que el resto de los chats (`entorno(ctx)`), que solo agregan algo si el agente usa
  conectores de claude.ai o pide permiso en vivo.

Queda con forma de Claude Code (a resolver cuando entre el segundo motor): `TurnoConPermiso` (lleva el JSON de
`--mcp-config` y variables), `ClaudeError` (debería llamarse `ErrorMotor`) y las reglas de permiso, que son strings de
Claude Code (`Edit(//ruta/**)`, `Bash(git:*)`, `mcp__claude_ai_X__y`). Las reglas sirven igual como idioma común: el
adaptador de OpenCode las traduce (ver abajo).

## Paso 2 — spike de OpenCode (hecho)
`tools/opencode-spike/` corre un turno de chat de punta a punta con `opencode serve` 1.19.6, el servidor MCP **real** de
la Oficina y un modelo: uno falso que sigue un guion (sin clave, para probar la mecánica) y GPT-6 Luna por OpenRouter.

Resultado (29/11/2026), todo CONFIRMADO con el modelo falso y con `openai/gpt-6-luna`:
- **Servidor `hq`:** conecta por HTTP con el token Bearer de la corrida (config `mcp.hq`, `type: remote`, `headers`). Las
  herramientas llegan como `hq_<nombre>` (en Claude Code, `mcp__hq__<nombre>`). El servidor de la Oficina no cambia.
- **Agente:** el prompt del agente va en `agent.<id>.prompt` y las instrucciones de la oficina en `system` de cada
  mensaje (equivale a `--append-system-prompt`); llegan las dos al modelo.
- **Pedir permiso en vivo:** con `bash: 'ask'` llega el evento `permission.asked` (`permission`, `patterns` con el
  comando exacto) y se responde con `POST /permission/{id}/reply` `{reply: once|always|reject, message?}`. Con `once` el
  comando corre; con `reject` no, el agente recibe el mensaje y sigue. Es la tarjeta de permiso de la app sin
  `--permission-prompt-tool` ni el truco de `MCP_TOOL_TIMEOUT`: no hay timeout de herramienta MCP en el medio.
- **Escritura por regla:** `edit: 'deny'` en el agente + una regla `allow` para sus notas en la **sesión**
  (`POST /session` acepta `permission: [{permission, pattern, action}]`). Escribe sus notas y no puede escribir otro
  archivo, sin preguntar. Ojo: las rutas de `edit` se comparan **relativas a la raíz del proyecto** (`GET /path` →
  `worktree`; en una carpeta sin git es `/`, así que el patrón es `tmp/…/ana.md`, sin la barra inicial). Con la ruta
  absoluta la regla no aplica. GPT usa `apply_patch` en vez de `write`: el permiso `edit` cubre los dos.
- **Sesiones:** un segundo mensaje en la misma sesión ve el historial (equivale a `--resume`).
- **Eventos:** `message.part.updated` (texto, herramientas con estado), `permission.asked/replied`, `session.idle`,
  `session.error`: alcanza para la oficina en vivo y la caja del chat.
- **Costo y caché:** la respuesta trae `tokens` (entrada, salida, caché leída y escrita). Con GPT-6 Luna el turno costó
  ~3.600 tokens, 3.450 leídos de caché, y tardó 15 s.
- **Aislamiento:** toda la configuración va por `OPENCODE_CONFIG_CONTENT`; con `HOME`/`XDG_*` propios,
  `OPENCODE_DISABLE_CLAUDE_CODE`, `OPENCODE_DISABLE_PROJECT_CONFIG` y `--pure` no lee nada de la compu ni del proyecto.
  Arranca en ~1 s.
- **Un servidor, muchas oficinas:** cada pedido lleva `?directory=<carpeta>`, así que alcanza un `opencode serve` por
  backend. `--port 0` igual escuchó en 4096: hay que elegir un puerto libre a mano o leerlo de la salida.

No se probó: subagentes (`task`), skills, compactación de charlas largas, cancelar un turno a mitad
(`/session/{id}/abort`), varios turnos en paralelo y Windows.

## Prueba a fondo (29/11/2026)
`tools/opencode-spike/a-fondo.mjs`: 21 casos, todo lo que la app le pide hoy a Claude Code, con un solo
`opencode serve` 1.19.6 para dos oficinas, el servidor MCP real y dos modelos (el falso para lo exacto y GPT-6 Luna por
OpenRouter para el trabajo real). **Pasan los 21**, dos corridas seguidas. `sesion-mcp.mjs` prueba la identidad en el MCP.

| Lo que hace la app (Claude Code) | Con OpenCode | Resultado |
|---|---|---|
| `correrSinAgente` (`--tools ""` + `--system-prompt`) | agente con `tools: {"*": false}` y su `prompt` | sin herramientas, el prompt del agente reemplaza el de OpenCode (420 caracteres de sistema) |
| Reglas guardadas (`Bash(git status:*)`) | regla de sesión `bash` `git status*` → `allow` | pasa sin preguntar |
| «Siempre» en la tarjeta | `reply: always` | anda, pero **vale para todo el proyecto** (otras sesiones y agentes de esa oficina) y con un patrón más ancho (`echo *`). El adaptador tiene que responder `once` y guardar la regla en el agente, como hoy |
| Tareas sin la persona (`dontAsk` + `permission_denials`) | `ask` y el adaptador rechaza solo | lo rechazado llega con herramienta y comando exactos: es `denegados` |
| `--add-dir` (carpetas vinculadas) y carpeta de datos vedada | `external_directory` con la carpeta → `allow`; `read` de `.datos/*` → `deny` | lee la vinculada; otra carpeta y la base de datos, rechazadas sin preguntar |
| «Detener» (`Cancelacion`) | `POST /session/{id}/abort` | corta en el acto, también la conexión al proveedor (`MessageAbortedError`) |
| Varios agentes a la vez, varias oficinas | `?directory=` por pedido | dos turnos de 3 s en paralelo tardan 4 s y no se mezclan |
| `consultar` (un turno de un colega adentro de una herramienta) | otra sesión en el mismo servidor | anda: el servidor atiende turnos anidados |
| Herramienta MCP que devuelve imágenes | — | le llegan al modelo como imagen |
| Oficina en vivo (`Observador`) | eventos `message.part.updated`, `session.idle` | herramientas con estado, archivos escritos, texto, tokens y costo |
| Skills de la oficina (`.claude/skills`) | `skills.paths` o `.claude/skills` (OpenCode las lee) | el agente usa la suya. Apagar las de otros: negada **por sesión** no se puede usar pero el modelo la sigue viendo en la lista; negada **en el agente** desaparece de la lista |
| Charlas largas | compactación automática y `/summarize` | compacta sola al llenarse la ventana; tras compactar a mano, GPT-6 Luna recordó el pedido de la charla |
| `--effort` | `variant` del mensaje | llega al proveedor como `reasoning_effort` (low/high) |
| `--session-id` con UUID de la app | — | **no acepta id propio**: el adaptador guarda sid de la app → id de OpenCode |
| Conectores | servidor MCP remoto con OAuth (probado con Notion) | queda en `needs_auth` y da la URL de autorización (`/mcp/{name}/auth`). El retorno va a `127.0.0.1:19876`: en la web hay que configurar `oauth.redirectUri` |
| Trabajo real (GPT-6 Luna) | — | consultó a `colegas`, leyó la memoria y dejó el entregable con los nombres justos (10 s, US$0,00007); describió una imagen; leyó una página con `webfetch`; devolvió JSON exacto para la síntesis de una reunión |

Lo que obliga a cambiar el diseño del adaptador:
- **Identidad en el servidor `hq`.** OpenCode no le manda al MCP nada que identifique la sesión, y con un servidor
  compartido el token es uno solo. Solución probada: `plugin-sesion-hq.js` (8 líneas) agrega `_sesion` a cada llamada a
  `hq_*` y el modelo no la puede falsificar. El backend registra sesión → identidad (oficina, agente, perfil,
  interactivo, cupos) al crear la sesión, en lugar de emitir un token por corrida. La otra salida es un `opencode serve`
  por corrida, como hoy con `claude` (arranca en ~1 s), que conserva el token por corrida pero pesa más en la web.
- **Agentes como archivos.** Lo que tiene que filtrar la lista que ve el modelo (skills ajenas) va en el agente, no en la
  sesión. La configuración global no se cambia con el servidor andando (`PATCH /config` no agregó el agente), pero
  OpenCode lee `.opencode/agents/<id>.md` de la oficina (sin `OPENCODE_DISABLE_PROJECT_CONFIG`) y los recarga con
  `POST /instance/dispose`. No lee `.claude/agents`: el adaptador escribe los suyos al lado, como ya escribe los de Claude.
- **Una skill con órdenes absolutas manda.** En dos corridas, una skill de prueba que decía «saludá así y nada más» le
  ganó al pedido. No es un error de OpenCode (Claude haría lo mismo), pero las skills propias tienen que acotar en la
  descripción cuándo se usan.

Sigue sin probar: Windows, subagentes (`task`, la app no los usa) y el modo automático de permisos (no existe en
OpenCode: queda solo para Claude Code).

## Conectores
Es lo único que no se traslada solo: los de claude.ai dependen del login de claude.ai y solo existen con Claude Code.
OpenCode trae **OAuth para servidores MCP remotos** (`/mcp/{name}/auth`, `oauth` en la config) y una API de
integraciones (`/api/integration/{id}/connect/oauth|key`). Camino propuesto:
1. Generalizar los permisos de conectores, hoy atados al prefijo `mcp__claude_ai_*` (`ConectoresAgente`,
   `TodosConectores`, `entorno`), a «cualquier servidor de conectores», con el mismo leer/escribir por agente.
2. En el motor OpenCode, los conectores son servidores MCP remotos oficiales de cada servicio con el OAuth de OpenCode
   por persona. Empezar por los 3 o 4 más usados.
3. Un agregador (tipo Composio o Pipedream) solo si la lista crece; conectores propios solo para lo que no cubran (como
   WhatsApp, que ya es propio).

## Mantener OpenCode al día
- **Versión fijada** en el backend (no la que tenga cada persona, como pasa con Claude Code) y se sube a mano.
- **Pruebas de contrato:** el spike con el modelo falso es la base de un juego de pruebas que corre igual contra los dos
  motores (turno, retomar, pedir permiso, rechazo, regla de escritura, herramienta de `hq`). Antes de subir de versión se
  corre; si algo se rompe, se ve ahí.

## Paso 3 — los dos motores conviviendo (hecho, 29/11/2026)
Ajustes › Motor de agentes elige **Claude Code** u **OpenCode**; vale desde la próxima corrida, sin reiniciar.
- `backend/src/motor-opencode.ts` (`MotorOpenCode`): un `opencode serve` por corrida, como un `claude -p`, con la
  configuración por `OPENCODE_CONFIG_CONTENT` (proveedor, modelo, agente con sus permisos, servidor `hq` con el token de
  la corrida). Así cada corrida conserva su token y sus permisos sin el plugin de sesión, que queda para cuando haya un
  servidor compartido (la web). Los procesos arrancan de a uno (dos a la vez chocan al crear la base) y las sesiones
  quedan en `<datosDir>/opencode/`, con un mapa sid de la app → sesión de OpenCode (`sesiones.json`).
- Los permisos salen de **los mismos argumentos** que tendría `claude` (`permisos.ts`, `argumentos`), traducidos por
  `traducirPermisos`: lo que no está en `--tools` se niega, lo de `--allowedTools` pasa, lo demás se pregunta y lo de
  `--disallowedTools` gana; `--add-dir` y las carpetas de escritura fuera de la oficina van como `external_directory`;
  las skills apagadas, como `skill` negada en el agente (así tampoco aparecen en la lista). Los comandos que solo leen
  (`ls`, `git status`…) pasan sin preguntar como en Claude Code, pero cualquiera con `>` se pregunta (sin eso,
  `ls > x` escribía sin permiso: probado).
- Permisos: con la persona presente, la tarjeta de siempre (`PermisosVivos`; «Siempre» guarda la regla de Claude en el
  agente, que la próxima corrida se traduce); sin ella, se rechaza y vuelve en `denegados` (la tarea queda
  «esperando permiso» y retoma al aprobar).
- `backend/src/motor-elegible.ts` (`MotorElegible`): cada pedido va al motor elegido; los dos comparten la oficina en vivo
  y los carriles. `backend/src/rutas-motor.ts`: `GET /api/motor` y `POST /api/motor/probar`.
- Proveedores: **OpenRouter** (precios y ventana del modelo leídos de su lista pública de modelos, en caché 12 h, para que
  el costo de cada corrida no quede en 0) o **compatible con OpenAI** (URL base: OpenAI, Groq, un Ollama local…). La
  clave es el primer campo de un secreto de Ajustes › Secretos (por defecto `openrouter`).

Probado con la app entera (backend de desarrollo + API, GPT-6 Luna por OpenRouter):
- Chat: Ana leyó la memoria, usó `seguimientos`, `buscar` y `quien_sabe`, le **consultó a Beto** (otro turno de OpenCode
  adentro de la herramienta) y anotó el resultado en sus notas (21 s). Retomar la charla: se acordó del dato.
- Tarjeta de permiso: rechazar (el agente lo respeta) y «Siempre» (la regla `Bash(uname:*)` quedó en el agente y la
  charla siguiente corrió sin preguntar).
- Tarea programada: dejó su entregable. Con un modelo simulado que intenta un comando prohibido: la ejecución quedó
  «esperando permiso», el pedido apareció en la app, al aprobarlo retomó, corrió y terminó bien.
- Reunión de dos agentes y su síntesis con decisiones y pendientes; «Sacar tareas»; costo registrado por corrida.
- `POST /api/chat/contexto` responde 501 con un mensaje claro.

Para probarlo en la compu: elegir OpenCode en Ajustes › Motor de agentes, tocar «Instalar OpenCode», guardar la clave de
OpenRouter en Ajustes › Secretos («Otro», nombre `openrouter`, host `openrouter.ai`, un campo con la clave) y «Probar».

**Niveles de modelo, con una tabla por motor** (30/11/2026). La app guarda y elige NIVELES, no nombres de un proveedor:
`rapido`, `equilibrado`, `potente` y `defecto` (en la ficha de cada agente, en cada charla, en reuniones y tareas, y para
el Creador y las tareas de fondo en Ajustes › Modelos). Cada motor tiene su tabla en Ajustes › Motor de agentes:
- **Claude Code** (`motor.claude`): por defecto Rápido = `haiku`, Equilibrado = `sonnet`, Potente = `opus`; cada uno se
  puede cambiar por otro alias o un id completo (`claude-fable-5-2`). `defecto` no pasa `--model` (queda el de Claude Code).
- **OpenCode** (`motor.modelos`): Rápido (por defecto `openai/gpt-6-luna`, US$0,10/0,50 por millón), Equilibrado
  (`openai/gpt-6.2-sol`, 2/10, también «defecto») y Potente (`openai/gpt-6.2-astra`, 8/40).

Cómo se traduce: `permisos.ts` pone el nivel tal cual en `--model` (el de la charla o, si no, el del agente en
oficina.json, `modeloAgente`); `MotorClaude` lo cambia por el de su tabla (`modeloDeClaude`, `Config.modeloClaude`) y
`MotorOpenCode` por el modelo del proveedor (`nivelDe`). El nivel vive solo en oficina.json: el `.md` del agente (y
el del Creador) ya no lleva `model:` (Claude Code rechaza un nivel ahí, «unrecognized_model», probado; sin la línea,
abierto a mano usa el modelo que tenga elegido). Toda corrida con `--agent` pasa el `--model` del nivel (chat, tareas,
reuniones, consultas, biblioteca, Creador). Las oficinas viejas se migran solas al abrirlas o al arrancar
(`migrarModelos`, agentes.ts): el `model:` del `.md` pasa a oficina.json y se saca la línea; un `model:` puesto a mano
que no es un nivel (un id de Claude) se respeta y manda para ese agente. Lo guardado antes (haiku, sonnet, opus, inherit en oficina.json, tareas, reuniones, charlas y
config.json, y `motor.modelos` con esas claves) se sigue leyendo como su nivel (`normalizarModelo`, y `App.normModelo`
en la interfaz); los archivos de oficina no se reescriben por esto. El esfuerzo (`--effort`) va aparte y llega al proveedor como `reasoning_effort`. La configuración vieja de un
solo `modelo` pasa al nivel equilibrado. «Probar los modelos» hace una corrida con cada uno.

**La interfaz según el motor.** Con OpenCode:
- Modelo (ficha, contratar, selector de cada charla, reuniones, tareas, Ajustes › Modelos): «Rápido / Equilibrado /
  Potente» con el modelo y su precio (`App.MODELOS` se calcula con el motor, `oficina/ui/contratar.js`); «El de Claude
  Code» pasa a «Por defecto».
- Esfuerzo: «El de Claude Code» pasa a «El del modelo».
- Consumo: «Skills de tu Claude Code» pasa a «Skills de la oficina» y desaparece «Servidores MCP de tu Claude Code».
- El medidor del plan de Claude se oculta. El chip de contexto se queda, con la ventana del modelo (de OpenRouter).
- Conectores, Skills y MCP, el modo automático de permisos, los conectores de la ficha del agente y Gmail/Calendario de
  la secretaría muestran «Con OpenCode no se usa…» (no se esconden, para que no desaparezcan de golpe).
- Todo cambia al momento al elegir el motor, sin recargar.
- Barrido del 29/11/2026: el chat ya no exige Claude Code instalado con OpenCode elegido (`rutas-chat` verificaba con el
  runner de Claude); la app de escritorio no frena en «Falta Claude Code» ni pide iniciar sesión en Claude; el chip de
  contexto no pide el informe de `/context` (muestra solo lo usado y la ventana); con OpenCode, «Todas, resumidas» y el
  ahorro «Algo» dicen que son iguales a «completas»/«Nada» (OpenCode no acorta la lista de skills); la ventana de permisos
  de la primera vez y Ajustes avisan que el automático es de Claude Code. Los textos que valen para los dos motores
  dejaron de nombrar a Claude («Proponer perfil», «la charla se resume», «agentes de IA»).

**OpenCode autocontenido** (`backend/src/opencode-instalar.ts`): la app baja la versión probada (`versionOpenCode`,
1.19.6) del paquete oficial de npm de la plataforma (~80 MB; Mac Apple Silicon e Intel, Windows x64 y ARM, Linux x64 y
ARM), verifica su huella sha512 (la `integrity` de npm, fija en el código) antes de usarla y la deja en
`<datosDir>/opencode/bin/<versión>/`. El motor la prefiere al OpenCode de la compu (el campo «Dónde está OpenCode» y
`OPENCODE_BIN` la pisan). No va adentro del instalador de la app porque lo duplicaría (~200 MB por sistema).
Subir de versión: cambiar `versionOpenCode` y las huellas (`npm view opencode-<plataforma>@<versión> dist.integrity`) y
volver a correr `tools/opencode-spike/a-fondo.mjs`. Probado en Linux: instalación desde Ajustes en ~3 s y «Probar» con
ese binario. En Mac el binario lo baja la app (no el navegador), así que no queda en cuarentena; falta confirmarlo en una
Mac de verdad.

Sin probar todavía: Windows y Mac (todo fue en Linux), la app de escritorio empaquetada (el binario de OpenCode no va
adentro: hay que instalarlo aparte) y el flujo del Creador con OpenCode.

## Próximos pasos
3. Probarlo en Mac y Windows, y decidir si el binario de OpenCode va adentro de la app de escritorio.
   Para la web: un `opencode serve` compartido con el plugin de sesión (`tools/opencode-spike/plugin-sesion-hq.js`) en vez
   de un proceso por corrida.
4. Conectores generalizados y el primero por OAuth.
5. Lo propio de la web: cuentas, custodia de claves, una carpeta y un sandbox por oficina (los agentes corren Bash).
