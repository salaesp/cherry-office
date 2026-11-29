# Spike: OpenCode como segundo motor

Corre un turno de chat de un agente de oficina con `opencode serve`, el servidor MCP real de la Oficina y un modelo
falso (sin clave) o uno real por OpenRouter. Resultados y conclusiones en [docs/plan-motores.md](../../docs/plan-motores.md).

```sh
# 1. el backend compilado (para usar su servidor MCP real)
cd backend && npx tsc --outDir /tmp/hq-build && cd ..
# 2. OpenCode, en una carpeta aparte
mkdir -p /tmp/oc && (cd /tmp/oc && npm i opencode-ai@1.19.6)
OC=$(find /tmp/oc/node_modules -path '*bin/opencode' -type f | grep -v baseline | head -1)
# 3. con el modelo falso (prueba la mecánica: MCP, permisos, reglas, sesión)
node tools/opencode-spike/spike.mjs /tmp/hq-build "$OC"
# 4. con un modelo real de OpenRouter
OPENROUTER_API_KEY=… SPIKE_MODELO=openai/gpt-6-luna node tools/opencode-spike/spike.mjs /tmp/hq-build "$OC"
```

Imprime un JSON con lo que pasó: herramientas que usó el agente y con qué estado, permisos que pidió y qué se le
respondió, archivos que quedaron, tokens y si el servidor `hq` se conectó. `SPIKE_LOG=1` agrega la salida de OpenCode.
