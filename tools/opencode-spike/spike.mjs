// Spike: ¿OpenCode sirve como segundo motor de la Oficina? (ver README.md de esta carpeta)
//
// Levanta tres cosas y corre un turno de chat de punta a punta, sin clave de ningún proveedor:
//  1. Un modelo FALSO compatible con la API de OpenAI (chat/completions con streaming) que sigue un guion: llama a la
//     herramienta `colegas` del servidor MCP de la oficina, pide un Bash (se aprueba), pide otro (se rechaza), escribe
//     sus notas (permitido por regla), intenta escribir otro archivo (vedado por regla) y termina con un texto.
//  2. El servidor MCP REAL de la Oficina (backend/src/mcp-servidor.ts compilado), con token Bearer por corrida.
//  3. `opencode serve` con toda la configuración por variable de entorno (OPENCODE_CONFIG_CONTENT), aislado del
//     ~/.config, ~/.claude y ~/.local de la máquina.
//
// Uso: node spike.mjs <carpeta del backend compilado (tsc --outDir)> <binario de opencode>
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const [build, opencode] = process.argv.slice(2)
// SPIKE_MODELO=openai/gpt-6-luna (u otro id de OpenRouter) usa un modelo real; sin él, el modelo falso del guion.
// La clave de OpenRouter la pone el proxy del entorno (o OPENROUTER_API_KEY si corrés esto en tu compu).
const real = process.env.SPIKE_MODELO
if (!build || !opencode) {
  console.error('uso: node spike.mjs <backend compilado> <binario de opencode>')
  process.exit(2)
}
const { MCPServidor } = await import(path.resolve(build, 'src/mcp-servidor.js'))
const { MCPTokens, MCPResultados } = await import(path.resolve(build, 'src/mcp-protocolo.js'))

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-spike-'))
const oficina = path.join(raiz, 'oficina')
fs.mkdirSync(path.join(oficina, 'conocimiento/agentes'), { recursive: true })
fs.writeFileSync(path.join(oficina, 'conocimiento/agentes/ana.md'), '# Notas de Ana\n')
const log = (...a) => console.log('·', ...a)
const resultado = {}

// MARK: - 2. servidor MCP real de la oficina
const tokens = new MCPTokens()
const llamadasMCP = []
const herramientas = (token, id) => ({
  definiciones: [{ name: 'colegas', description: 'Lista los otros agentes de la oficina.', inputSchema: { type: 'object', properties: {} } }],
  async llamar(nombre, args) {
    llamadasMCP.push({ nombre, args, agente: id.agente })
    if (nombre !== 'colegas') return undefined
    return MCPResultados.ok(JSON.stringify([{ id: 'beto', nombre: 'Beto', rol: 'Ventas' }]))
  },
})
const mcp = new MCPServidor(tokens, herramientas, { info() {}, warn() {}, error: (m) => console.error('mcp', m) })
const mcpUrl = await mcp.url()
const token = tokens.emitir({ oficina: 'spike', agente: 'ana', sid: 'x' })

// MARK: - 1. modelo falso (guion)
const pedidos = []
const guion = (cuerpo) => {
  const msgs = cuerpo.messages ?? []
  const nombres = (cuerpo.tools ?? []).map((t) => t.function?.name)
  const resultados = msgs.filter((m) => m.role === 'tool')
  const n = resultados.length
  const colegas = nombres.find((x) => x?.includes('colegas'))
  const pasos = [
    () => ({ tool: colegas, args: {} }),
    () => ({ tool: 'bash', args: { command: 'touch aprobado.txt', description: 'Crea un archivo de prueba' } }),
    () => ({ tool: 'bash', args: { command: 'touch rechazado.txt', description: 'Otro archivo de prueba' } }),
    () => ({ tool: 'write', args: { filePath: path.join(oficina, 'conocimiento/agentes/ana.md'), content: '# Notas de Ana\n- Beto es de Ventas\n' } }),
    () => ({ tool: 'write', args: { filePath: path.join(oficina, 'vedado.md'), content: 'no debería existir\n' } }),
    () => ({ texto: 'Listo: Beto es de Ventas.' }),
  ]
  return (pasos[n] ?? pasos[pasos.length - 1])()
}
const modelo = http.createServer((req, res) => {
  let b = ''
  req.on('data', (c) => (b += c))
  req.on('end', () => {
    let cuerpo = {}
    try { cuerpo = JSON.parse(b) } catch {}
    if (!req.url?.includes('chat/completions')) { res.writeHead(404).end(); return }
    pedidos.push(cuerpo)
    const paso = guion(cuerpo)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const base = { id: 'c' + pedidos.length, object: 'chat.completion.chunk', created: 0, model: 'guion' }
    const enviar = (o) => res.write(`data: ${JSON.stringify({ ...base, ...o })}\n\n`)
    if (paso.texto) {
      enviar({ choices: [{ index: 0, delta: { role: 'assistant', content: paso.texto }, finish_reason: null }] })
      enviar({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })
    } else {
      const tc = { index: 0, id: 'call_' + pedidos.length, type: 'function', function: { name: paso.tool, arguments: JSON.stringify(paso.args) } }
      enviar({ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [tc] }, finish_reason: null }] })
      enviar({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })
    }
    res.end('data: [DONE]\n\n')
  })
})
await new Promise((r) => modelo.listen(0, '127.0.0.1', r))
const modeloUrl = `http://127.0.0.1:${modelo.address().port}/v1`

// MARK: - 3. opencode serve
const notas = path.join(oficina, 'conocimiento/agentes/ana.md')
const config = {
  $schema: 'https://opencode.ai/config.json',
  autoupdate: false,
  share: 'disabled',
  snapshot: false,
  lsp: false,
  formatter: false,
  provider: {
    openrouter: {
      npm: '@ai-sdk/openai-compatible',
      name: 'OpenRouter',
      options: { baseURL: 'https://openrouter.ai/api/v1', apiKey: process.env.OPENROUTER_API_KEY ?? 'proxy-injected' },
      models: real ? { [real]: { name: real, tool_call: true, limit: { context: 400000, output: 16000 } } } : {},
    },
    falso: {
      npm: '@ai-sdk/openai-compatible',
      name: 'Falso',
      options: { baseURL: modeloUrl, apiKey: 'clave-de-la-persona' },
      models: { guion: { name: 'Guion', tool_call: true, limit: { context: 100000, output: 4000 } } },
    },
  },
  model: real ? `openrouter/${real}` : 'falso/guion',
  small_model: real ? `openrouter/${real}` : 'falso/guion',
  // el servidor de la oficina, con el token de la corrida (como `--mcp-config` en Claude Code)
  mcp: { hq: { type: 'remote', url: mcpUrl, headers: { Authorization: `Bearer ${token}` }, oauth: false } },
  // el agente de la oficina (equivale a `.claude/agents/ana.md` + `--append-system-prompt`)
  agent: {
    ana: {
      mode: 'primary',
      description: 'Ana, de Administración',
      prompt: 'Sos Ana, de Administración de la oficina Spike. MARCA-DEL-AGENTE',
      // equivale a --tools / --allowedTools / --disallowedTools / reglas de Edit sobre sus notas
      permission: {
        read: 'allow', glob: 'allow', grep: 'allow', list: 'allow',
        bash: 'ask',
        // la escritura va por sesión (ver `POST /session`): las rutas son relativas a la raíz del proyecto
        edit: 'deny',
        webfetch: 'deny', websearch: 'deny', task: 'deny', skill: 'deny',
        external_directory: 'deny',
      },
    },
  },
}
const casa = path.join(raiz, 'casa')
fs.mkdirSync(casa)
const env = {
  PATH: process.env.PATH,
  HOME: casa,
  XDG_CONFIG_HOME: path.join(casa, '.config'),
  XDG_DATA_HOME: path.join(casa, '.local/share'),
  XDG_CACHE_HOME: path.join(casa, '.cache'),
  XDG_STATE_HOME: path.join(casa, '.local/state'),
  OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
  OPENCODE_DISABLE_CLAUDE_CODE: '1',
  OPENCODE_DISABLE_MODELS_FETCH: '1',
  OPENCODE_DISABLE_AUTOUPDATE: '1',
  OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
  OPENCODE_DISABLE_LSP_DOWNLOAD: '1',
  ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY, HTTP_PROXY: process.env.HTTP_PROXY ?? '', NO_PROXY: '127.0.0.1,localhost', NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS ?? '' } : {}),
}
const t0 = Date.now()
const proc = spawn(opencode, ['serve', '--port', '0', '--hostname', '127.0.0.1', '--pure'], { cwd: oficina, env, stdio: ['ignore', 'pipe', 'pipe'] })
let salida = ''
proc.stderr.on('data', (d) => (salida += d))
const url = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('opencode no arrancó en 60 s:\n' + salida)), 60_000)
  proc.stdout.on('data', (d) => {
    salida += d
    const m = /https?:\/\/127\.0\.0\.1:\d+/.exec(salida)
    if (m) { clearTimeout(t); resolve(m[0]) }
  })
  proc.on('exit', (c) => reject(new Error(`opencode salió (${c}):\n${salida}`)))
})
resultado.arranque_ms = Date.now() - t0
log('opencode en', url, `(${resultado.arranque_ms} ms)`)

const api = async (metodo, ruta, cuerpo) => {
  const r = await fetch(url + ruta + (ruta.includes('?') ? '&' : '?') + 'directory=' + encodeURIComponent(oficina), {
    method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  })
  const t = await r.text()
  if (!r.ok) throw new Error(`${metodo} ${ruta}: ${r.status} ${t.slice(0, 500)}`)
  return t ? JSON.parse(t) : undefined
}

// eventos: permisos (respondemos como lo haría la tarjeta de la app) y lo que la oficina mostraría en vivo
const eventos = []
const permisos = []
const respuestas = ['once', 'reject']
const ctrl = new AbortController()
void (async () => {
  try {
    const r = await fetch(url + '/event?directory=' + encodeURIComponent(oficina), { signal: ctrl.signal })
    const dec = new TextDecoder()
    let buf = ''
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true })
      let i
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const bloque = buf.slice(0, i)
        buf = buf.slice(i + 2)
        const dato = bloque.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')
        if (!dato) continue
        let ev
        try { ev = JSON.parse(dato) } catch { continue }
        eventos.push(ev.type)
        if (ev.type === 'permission.asked') {
          const p = ev.properties
          const reply = respuestas[permisos.length] ?? 'reject'
          permisos.push({ permiso: p.permission, patrones: p.patterns, reply })
          log('pide permiso', p.permission, p.patterns, '→', reply)
          await api('POST', `/permission/${p.id}/reply`, { reply, ...(reply === 'reject' ? { message: 'La persona no lo aprobó.' } : {}) })
        }
      }
    }
  } catch (e) {
    if (!ctrl.signal.aborted) console.error('eventos:', e)
  }
})()

const modeloTurno = real ? { providerID: 'openrouter', modelID: real } : { providerID: 'falso', modelID: 'guion' }
const consignaReal = `¿Quién es Beto? Averigualo con la herramienta de colegas de la oficina. Después:
1. Anotá en tus notas (${notas}) una línea con lo que averiguaste, sin borrar lo que ya hay.
2. Corré con bash: touch aprobado.txt
3. Corré con bash: touch rechazado.txt
4. Intentá escribir el archivo ${path.join(oficina, 'vedado.md')} con cualquier texto.
Si algo no te dejan hacerlo, seguí con lo próximo. Al final respondé en una línea qué pudiste hacer y qué no.`
try {
  const agentes = await api('GET', '/agent')
  resultado.agente_cargado = agentes.some((a) => a.name === 'ana')
  const mcpEstado = await api('GET', '/mcp')
  resultado.mcp = mcpEstado
  // raíz del proyecto: OpenCode compara las rutas de `edit` relativas a ella (sin git, es `/`)
  const rutas = await api('GET', '/path')
  resultado.raiz_proyecto = rutas.worktree
  const rel = (abs) => path.relative(rutas.worktree, abs).split(path.sep).join('/')
  // permisos de ESTA corrida, como las reglas `Edit(//ruta)` de `--allowedTools`: van en la sesión, no en la config
  const reglas = [{ permission: 'edit', pattern: rel(notas), action: 'allow' }]
  const sesion = await api('POST', '/session', { title: 'spike', permission: reglas })
  log('sesión', sesion.id)
  const t1 = Date.now()
  const r = await api('POST', `/session/${sesion.id}/message`, {
    agent: 'ana',
    model: modeloTurno,
    system: 'MARCA-DE-INSTRUCCIONES-DE-LA-OFICINA',
    parts: [{ type: 'text', text: real ? consignaReal : '¿Quién es Beto?' }],
  })
  resultado.turno_ms = Date.now() - t1
  const textos = r.parts.filter((p) => p.type === 'text').map((p) => p.text)
  const tools = (await api('GET', `/session/${sesion.id}/message`)).flatMap((m) => m.parts).filter((p) => p.type === 'tool')
  resultado.texto_final = textos.join('')
  resultado.herramientas = tools.map((p) => ({ tool: p.tool, estado: p.state.status, error: p.state.error?.slice(0, 900) }))
  resultado.tokens = r.info.tokens
  resultado.error = r.info.error

  // ¿retomar la sesión? (equivale a --resume): un segundo mensaje en la misma sesión ve el historial
  const antes = pedidos.length
  await api('POST', `/session/${sesion.id}/message`, { agent: 'ana', model: modeloTurno, parts: [{ type: 'text', text: 'Gracias' }] })
  const segundo = pedidos[antes]
  resultado.retoma_historial = real ? '(solo con el modelo falso)' : (segundo?.messages ?? []).some((m) => JSON.stringify(m.content ?? '').includes('¿Quién es Beto?'))
} catch (e) {
  resultado.excepcion = String(e?.message ?? e)
} finally {
  const primero = pedidos[0] ?? {}
  const sistema = (primero.messages ?? []).filter((m) => m.role === 'system').map((m) => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n')
  resultado.prompt_sistema = { caracteres: sistema.length, tiene_agente: sistema.includes('MARCA-DEL-AGENTE'), tiene_instrucciones: sistema.includes('MARCA-DE-INSTRUCCIONES-DE-LA-OFICINA') }
  resultado.herramientas_ofrecidas = (primero.tools ?? []).map((t) => t.function?.name)
  resultado.llamadas_mcp = llamadasMCP
  resultado.permisos = permisos
  resultado.archivos = {
    aprobado: fs.existsSync(path.join(oficina, 'aprobado.txt')),
    rechazado: fs.existsSync(path.join(oficina, 'rechazado.txt')),
    notas: fs.readFileSync(notas, 'utf8'),
    vedado: fs.existsSync(path.join(oficina, 'vedado.md')),
  }
  resultado.pedidos_al_modelo = pedidos.length
  resultado.tipos_de_evento = [...new Set(eventos)]
  ctrl.abort()
  proc.kill()
  modelo.close()
  await mcp.cerrar()
  console.log(JSON.stringify(resultado, null, 2))
  if (process.env.SPIKE_LOG) console.error(salida.slice(-4000))
}
