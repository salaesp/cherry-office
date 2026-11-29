# Spike: OpenCode como segundo motor

Corre un turno de chat de un agente de oficina con `opencode serve`, el servidor MCP real de la Oficina y un modelo
falso (sin clave) o uno real por OpenRouter. Resultados y conclusiones en [docs/plan-motores.md](../../docs/plan-motores.md).

```sh
# 1. el backend compilado (para usar su servidor MCP real)
cd backend && npx tsc && cd ..   # deja backend/dist (con sus node_modules al lado)
# 2. OpenCode, en una carpeta aparte
mkdir -p /tmp/oc && (cd /tmp/oc && npm i opencode-ai@1.19.6)
OC=$(find /tmp/oc/node_modules -path '*bin/opencode' -type f | grep -v baseline | head -1)
# 3. con el modelo falso (prueba la mecánica: MCP, permisos, reglas, sesión)
node tools/opencode-spike/spike.mjs backend/dist "$OC"
# 4. con un modelo real de OpenRouter
OPENROUTER_API_KEY=… SPIKE_MODELO=openai/gpt-6-luna node tools/opencode-spike/spike.mjs backend/dist "$OC"
```

Imprime un JSON con lo que pasó: herramientas que usó el agente y con qué estado, permisos que pidió y qué se le
respondió, archivos que quedaron, tokens y si el servidor `hq` se conectó. `SPIKE_LOG=1` agrega la salida de OpenCode.

## Prueba a fondo
`a-fondo.mjs` recorre todo lo que la app le pide a Claude Code (21 casos; con `SPIKE_MODELO` suma los de modelo real).
Un filtro como tercer argumento corre solo los casos que lo contienen (`… "$OC" real:`). `SPIKE_SIN_CONECTOR=1` saltea el
conector de Notion (necesita salir a internet).

```sh
SPIKE_MODELO=openai/gpt-6-luna node tools/opencode-spike/a-fondo.mjs backend/dist "$OC"
```

`sesion-mcp.mjs` muestra qué le llega al servidor MCP: sin plugin, nada que identifique la sesión; con
`plugin-sesion-hq.js`, `_sesion` en cada llamada (`node tools/opencode-spike/sesion-mcp.mjs "$OC" [--sin-plugin]`).
