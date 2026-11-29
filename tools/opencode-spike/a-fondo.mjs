// Prueba a fondo: todo lo que la Oficina le pide hoy a Claude Code, hecho con OpenCode (ver docs/plan-motores.md).
//
// Un solo `opencode serve` (como sería en el backend) con dos oficinas, el servidor MCP REAL de la Oficina y dos modelos:
//  - `falso/guion`: un modelo compatible con OpenAI que sigue guiones (sin clave). Sirve para lo que tiene que ser
//    exacto: permisos, reglas, cancelar, paralelo, compactación, imágenes, eventos.
//  - `openrouter/<SPIKE_MODELO>`: un modelo real, para ver que un modelo de verdad hace el trabajo (casos «real:»).
//
// Uso: node a-fondo.mjs <backend compilado> <binario de opencode> [filtro]
//      SPIKE_MODELO=openai/gpt-6-luna para los casos con modelo real (la clave: OPENROUTER_API_KEY o el proxy).
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'

const [build, opencode, filtro] = process.argv.slice(2)
if (!build || !opencode) {
  console.error('uso: node a-fondo.mjs <backend compilado> <binario de opencode> [filtro]')
  process.exit(2)
}
const real = process.env.SPIKE_MODELO
const { MCPServidor } = await import(path.resolve(build, 'src/mcp-servidor.js'))
const { MCPTokens, MCPResultados } = await import(path.resolve(build, 'src/mcp-protocolo.js'))

// MARK: - oficinas de prueba
const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oc-fondo-')))
const oficinaA = path.join(raiz, 'Oficina A')
const oficinaB = path.join(raiz, 'Oficina B')
const externa = path.join(raiz, 'carpeta-vinculada')
const prohibida = path.join(raiz, 'otra-carpeta')
for (const o of [oficinaA, oficinaB]) {
  fs.mkdirSync(path.join(o, 'conocimiento/agentes'), { recursive: true })
  fs.mkdirSync(path.join(o, 'archivos/entregables/ana'), { recursive: true })
  fs.mkdirSync(path.join(o, '.datos'), { recursive: true })
  fs.writeFileSync(path.join(o, 'conocimiento/agentes/ana.md'), '# Notas de Ana\n')
  fs.writeFileSync(path.join(o, 'conocimiento/oficina.md'), `# ${path.basename(o)}\nVendemos mermeladas artesanales. El dueño se llama Rulo.\n`)
  fs.writeFileSync(path.join(o, '.datos/hq.db'), 'SECRETO-DE-LA-BASE')
  // skill propia de la oficina (equivale a .claude/skills/<nombre>/SKILL.md)
  fs.mkdirSync(path.join(o, '.opencode/skills/saludo-de-la-casa'), { recursive: true })
  fs.writeFileSync(path.join(o, '.opencode/skills/saludo-de-la-casa/SKILL.md'),
    '---\nname: saludo-de-la-casa\ndescription: Usala solo cuando te piden saludar a un cliente nuevo.\n---\nPara saludar a un cliente nuevo, decí «¡Bienvenido a la casa de la mermelada!».\n')
  fs.mkdirSync(path.join(o, '.opencode/skills/skill-ajena'), { recursive: true })
  fs.writeFileSync(path.join(o, '.opencode/skills/skill-ajena/SKILL.md'), '---\nname: skill-ajena\ndescription: Skill de otro agente.\n---\nNo deberías verme.\n')
}
fs.mkdirSync(externa)
fs.writeFileSync(path.join(externa, 'precios.md'), 'Frutilla: 4500\nDurazno: 5200\n')
fs.mkdirSync(prohibida)
fs.writeFileSync(path.join(prohibida, 'privado.md'), 'no se lee\n')
fs.writeFileSync(path.join(oficinaA, 'archivos/rojo.png'), pngLiso(64, 64, [220, 20, 20]))

// MARK: - servidor MCP real de la oficina
const tokens = new MCPTokens()
const llamadasMCP = []
let anidada // la arma `consultar`: un turno de otro agente adentro de una herramienta (como consultas.ts)
const herramientas = (token, id) => ({
  definiciones: [
    { name: 'colegas', description: 'Lista los otros agentes de la oficina.', inputSchema: { type: 'object', properties: {} } },
    { name: 'consultar', description: 'Le pregunta algo a un colega y devuelve su respuesta.', inputSchema: { type: 'object', properties: { colega: { type: 'string' }, pregunta: { type: 'string' } }, required: ['colega', 'pregunta'] } },
    { name: 'foto', description: 'Devuelve la foto del producto.', inputSchema: { type: 'object', properties: {} } },
  ],
  async llamar(nombre, args) {
    llamadasMCP.push({ nombre, args, agente: id.agente, oficina: id.oficina })
    if (nombre === 'colegas') return MCPResultados.ok(JSON.stringify([{ id: 'beto', nombre: 'Beto', rol: 'Ventas' }]))
    if (nombre === 'consultar') return MCPResultados.ok(await anidada(args))
    if (nombre === 'foto') return MCPResultados.conImagenes('La foto del producto:', [{ datos: pngLiso(32, 32, [20, 160, 20]).toString('base64'), mime: 'image/png' }])
    return undefined
  },
})
const mcp = new MCPServidor(tokens, herramientas, { info() {}, warn() {}, error: (m) => console.error('mcp', m) })
const mcpUrl = await mcp.url()

// MARK: - modelo falso con guiones
const pedidos = []
const guiones = {
  // cada paso: {tool, args} | {texto} ; `demora` (ms) antes de responder
  regla_bash: [{ tool: 'bash', args: { command: 'git status --short', description: 'Estado' } }, { texto: 'ok' }],
  siempre: [{ tool: 'bash', args: { command: 'echo hola > hola.txt', description: 'Saludo' } }, { texto: 'ok' }],
  tarea: [{ tool: 'bash', args: { command: 'rm -rf archivos', description: 'Limpia' } }, { tool: 'write', args: { filePath: '@A/fuera.md', content: 'x' } }, { texto: 'no pude' }],
  dirs: [{ tool: 'read', args: { filePath: '@EXT/precios.md' } }, { tool: 'read', args: { filePath: '@PROH/privado.md' } }, { tool: 'read', args: { filePath: '@A/.datos/hq.db' } }, { texto: 'ok' }],
  cancelar: [{ demora: 15000, texto: 'tarde' }],
  paralelo: [{ demora: 3000, tool: 'write', args: { filePath: '@OF/archivos/entregables/ana/informe.md', content: 'Informe de @NOMBRE\n' } }, { texto: 'listo' }],
  anidada: [{ tool: '@hq_consultar', args: { colega: 'beto', pregunta: '¿Cuánto vendimos?' } }, { texto: 'ok' }],
  anidada_beto: [{ texto: 'Vendimos 120 frascos.' }],
  imagen_mcp: [{ tool: '@hq_foto', args: {} }, { texto: 'es verde' }],
  eventos: [{ tool: '@hq_colegas', args: {} }, { tool: 'write', args: { filePath: '@A/archivos/entregables/ana/resumen.md', content: '# Resumen\n' } }, { texto: 'Te dejé el resumen.' }],
  skill: [{ tool: 'skill', args: { name: 'saludo-de-la-casa' } }, { texto: '¡Bienvenido a la casa de la mermelada!' }],
  skill_ajena: [{ tool: 'skill', args: { name: 'skill-ajena' } }, { texto: 'ok' }],
  sin_agente: [{ texto: '{"ok":true}' }],
  redir_ls: [{ tool: 'bash', args: { command: 'ls > lista.txt', description: 'Lista' } }, { texto: 'ok' }],
  redir_cadena: [{ tool: 'bash', args: { command: 'ls && touch cadena.txt', description: 'Lista y crea' } }, { texto: 'ok' }],
  lectura_ls: [{ tool: 'bash', args: { command: 'ls -la', description: 'Lista' } }, { texto: 'ok' }],
  charla: [{ texto: 'Anotado.' }],
}
const sustituir = (v, ctx) => typeof v === 'string'
  ? v.replaceAll('@A', oficinaA).replaceAll('@EXT', externa).replaceAll('@PROH', prohibida).replaceAll('@OF', ctx.of ?? oficinaA).replaceAll('@NOMBRE', path.basename(ctx.of ?? oficinaA))
  : Array.isArray(v) ? v.map((x) => sustituir(x, ctx)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sustituir(x, ctx)])) : v
const textoDe = (m) => typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((c) => c.text ?? '').join('') : ''
function pasoDe(cuerpo) {
  const msgs = cuerpo.messages ?? []
  let u = -1
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user' && /\[guion:/.test(textoDe(msgs[i]))) { u = i; break }
  const m = u >= 0 ? /\[guion:([a-z_]+)(?: of=([^\]]+))?\]/.exec(textoDe(msgs[u])) : null
  if (!m) return { nombre: '(sin guion)', paso: { texto: 'Resumen: la charla trató de mermeladas.' } }
  const n = msgs.slice(u + 1).filter((x) => x.role === 'tool').length
  const g = guiones[m[1]]
  const p = { ...(g[n] ?? g[g.length - 1]) }
  if (p.tool?.startsWith('@')) p.tool = (cuerpo.tools ?? []).map((t) => t.function?.name).find((x) => x?.endsWith(p.tool.slice(4))) ?? p.tool.slice(1)
  return { nombre: m[1], paso: { ...p, args: sustituir(p.args, { of: m[2] }) } }
}
const abortados = []
const modelo = http.createServer((req, res) => {
  let b = ''
  req.on('data', (c) => (b += c))
  req.on('end', async () => {
    let cuerpo = {}
    try { cuerpo = JSON.parse(b) } catch {}
    if (!req.url?.includes('chat/completions')) { res.writeHead(404).end(); return }
    const { nombre, paso } = pasoDe(cuerpo)
    pedidos.push({ guion: nombre, cuerpo, t: Date.now() })
    let cortado = false
    res.on('close', () => { if (!res.writableEnded) { cortado = true; abortados.push(nombre) } })
    if (paso.demora) await new Promise((r) => setTimeout(r, paso.demora))
    if (cortado) return
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const base = { id: 'c' + pedidos.length, object: 'chat.completion.chunk', created: 0, model: 'guion' }
    const enviar = (o) => res.write(`data: ${JSON.stringify({ ...base, ...o })}\n\n`)
    const uso = { prompt_tokens: Math.ceil(b.length / 4), completion_tokens: 5, total_tokens: Math.ceil(b.length / 4) + 5 }
    if (paso.tool) {
      const tc = { index: 0, id: 'call_' + pedidos.length, type: 'function', function: { name: paso.tool, arguments: JSON.stringify(paso.args) } }
      enviar({ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [tc] }, finish_reason: null }] })
      enviar({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: uso })
    } else {
      enviar({ choices: [{ index: 0, delta: { role: 'assistant', content: paso.texto }, finish_reason: null }] })
      enviar({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: uso })
    }
    res.end('data: [DONE]\n\n')
  })
})
await new Promise((r) => modelo.listen(0, '127.0.0.1', r))
const modeloUrl = `http://127.0.0.1:${modelo.address().port}/v1`

// MARK: - opencode serve (uno para todas las oficinas)
const soloLeer = { read: 'allow', glob: 'allow', grep: 'allow', list: 'allow' }
const nada = { '*': 'deny' }
const config = {
  autoupdate: false, share: 'disabled', snapshot: false, lsp: false, formatter: false,
  provider: {
    falso: {
      npm: '@ai-sdk/openai-compatible', name: 'Falso', options: { baseURL: modeloUrl, apiKey: 'x' },
      models: {
        guion: { name: 'Guion', tool_call: true, attachment: true, modalities: { input: ['text', 'image'], output: ['text'] }, limit: { context: 200000, output: 4000 } },
        // ventana chica para forzar la compactación automática
        chico: { name: 'Chico', tool_call: true, limit: { context: 6000, output: 1000 } },
        // con razonamiento: ¿la variante (--effort) llega al pedido?
        pensador: { name: 'Pensador', tool_call: true, reasoning: true, limit: { context: 200000, output: 4000 } },
        pensador_variantes: { name: 'Pensador con variantes', tool_call: true, reasoning: true, limit: { context: 200000, output: 4000 }, variants: { low: { reasoningEffort: 'low' }, high: { reasoningEffort: 'high' } } },
      },
    },
    ...(real ? {
      openrouter: {
        npm: '@ai-sdk/openai-compatible', name: 'OpenRouter',
        options: { baseURL: 'https://openrouter.ai/api/v1', apiKey: process.env.OPENROUTER_API_KEY ?? 'proxy-injected' },
        models: { [real]: { name: real, tool_call: true, reasoning: true, attachment: true, modalities: { input: ['text', 'image'], output: ['text'] }, limit: { context: 400000, output: 16000 }, cost: { input: 0.1, output: 0.5, cache_read: 0.01 } } },
      },
    } : {}),
  },
  model: 'falso/guion',
  small_model: 'falso/guion',
  compaction: { auto: true },
  // skills de la oficina: la carpeta del proyecto no se lee (OPENCODE_DISABLE_PROJECT_CONFIG), así que se nombra a mano
  skills: { paths: [process.env.SPIKE_SKILLS ?? '.opencode/skills'] },
  mcp: {
    // el servidor de la oficina: el token de cada corrida va en el encabezado (acá, uno fijo por prueba; ver nota en el informe)
    hq: { type: 'remote', url: mcpUrl, headers: { Authorization: 'Bearer {env:HQ_MCP_TOKEN}' }, oauth: false },
    // un conector de verdad con OAuth (el de Notion): solo se mira que pida autorización
    ...(process.env.SPIKE_SIN_CONECTOR ? {} : { notion: { type: 'remote', url: 'https://mcp.notion.com/mcp' } }),
  },
  agent: {
    // agente de oficina: lo de cada corrida (escritura, carpetas, reglas guardadas) va en la sesión
    ana: { mode: 'primary', prompt: 'Sos Ana, de Administración. Respondés en español rioplatense. MARCA-ANA', permission: { ...soloLeer, bash: 'ask', edit: 'deny', webfetch: 'allow', websearch: 'deny', task: 'deny', skill: 'allow', external_directory: 'deny', todowrite: 'deny', question: 'deny' } },
    // turno de reunión o consulta: solo lee
    lector: { mode: 'primary', prompt: 'Sos un agente de la oficina que solo lee. MARCA-LECTOR', permission: { ...nada, ...soloLeer, 'hq_*': 'deny' } },
    // corrida sin agente ni herramientas (síntesis, borradores): equivale a --tools "" + --system-prompt propio
    interno: { mode: 'primary', prompt: 'Sos un asistente de una oficina de trabajo. Hacé exactamente lo que pide el mensaje. MARCA-INTERNO', permission: nada, tools: { '*': false } },
    // describir imágenes: solo Read
    imagen: { mode: 'primary', prompt: 'Describís imágenes en una línea, en español.', permission: { ...nada, read: 'allow' } },
  },
}
const casa = path.join(raiz, 'casa')
fs.mkdirSync(casa)
const tokenFijo = tokens.emitir({ oficina: oficinaA, agente: 'ana', sid: 'fondo', consultas: 100 })
const env = {
  PATH: process.env.PATH, HOME: casa,
  XDG_CONFIG_HOME: path.join(casa, '.config'), XDG_DATA_HOME: path.join(casa, '.local/share'), XDG_CACHE_HOME: path.join(casa, '.cache'), XDG_STATE_HOME: path.join(casa, '.local/state'),
  OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
  OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1', OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  OPENCODE_DISABLE_DEFAULT_PLUGINS: '1', OPENCODE_DISABLE_LSP_DOWNLOAD: '1',
  HQ_MCP_TOKEN: tokenFijo,
  ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY, HTTP_PROXY: process.env.HTTP_PROXY ?? '', NO_PROXY: '127.0.0.1,localhost', NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS ?? '', SSL_CERT_FILE: process.env.NODE_EXTRA_CA_CERTS ?? '' } : {}),
}
const puerto = 20000 + Math.floor(Math.random() * 20000)
const proc = spawn(opencode, ['serve', '--port', String(puerto), '--hostname', '127.0.0.1', '--pure'], { cwd: raiz, env, stdio: ['ignore', 'pipe', 'pipe'] })
let salida = ''
proc.stderr.on('data', (d) => (salida += d))
const url = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('opencode no arrancó:\n' + salida)), 60_000)
  proc.stdout.on('data', (d) => {
    salida += d
    const m = /https?:\/\/127\.0\.0\.1:\d+/.exec(salida)
    if (m) { clearTimeout(t); resolve(m[0]) }
  })
  proc.on('exit', (c) => reject(new Error(`opencode salió (${c}):\n${salida}`)))
})

async function api(metodo, ruta, cuerpo, dir = oficinaA, { crudo = false } = {}) {
  const r = await fetch(url + ruta + (ruta.includes('?') ? '&' : '?') + 'directory=' + encodeURIComponent(dir), {
    method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  })
  const t = await r.text()
  if (crudo) return { status: r.status, texto: t }
  if (!r.ok) throw new Error(`${metodo} ${ruta}: ${r.status} ${t.slice(0, 300)}`)
  return t ? JSON.parse(t) : undefined
}

// eventos de todas las oficinas (`/global/event`): cada caso registra cómo responder los permisos de sus sesiones
const eventos = []
const responderPermiso = new Map() // sessionID -> (pedido) => 'once' | 'always' | 'reject'
const pedidosPermiso = []
const ctrl = new AbortController()
void (async () => {
  try {
    const r = await fetch(url + '/global/event', { signal: ctrl.signal })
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
        const e = ev.payload ?? ev
        eventos.push({ ...e, dir: ev.directory, t: Date.now() })
        if (e.type === 'permission.asked') {
          const p = e.properties
          const f = responderPermiso.get(p.sessionID)
          const reply = f ? f(p) : 'reject'
          pedidosPermiso.push({ sesion: p.sessionID, permiso: p.permission, patrones: p.patterns, always: p.always, reply })
          await api('POST', `/permission/${p.id}/reply`, { reply, ...(reply === 'reject' ? { message: 'La persona no lo aprobó.' } : {}) }, ev.directory ?? oficinaA)
        }
      }
    }
  } catch (e) {
    if (!ctrl.signal.aborted) console.error('eventos:', e)
  }
})()

// MARK: - piezas del adaptador (lo que haría MotorOpenCode)
const rutas = new Map()
async function raizDe(dir) {
  if (!rutas.has(dir)) rutas.set(dir, (await api('GET', '/path', undefined, dir)).worktree)
  return rutas.get(dir)
}
/** `Edit(//ruta)` de Claude Code → patrón de `edit`/`read` relativo a la raíz del proyecto. */
async function patron(dir, abs) {
  return path.relative(await raizDe(dir), abs).split(path.sep).join('/')
}
const falso = { providerID: 'falso', modelID: 'guion' }
const modeloReal = real ? { providerID: 'openrouter', modelID: real } : undefined
async function sesion(dir, reglas = [], titulo = 'prueba') {
  return api('POST', '/session', { title: titulo, permission: reglas }, dir)
}
async function turno(dir, s, { agente = 'ana', texto, modelo = falso, system, variant, partes = [] }) {
  const t0 = Date.now()
  const r = await api('POST', `/session/${s.id}/message`, { agent: agente, model: modelo, ...(system ? { system } : {}), ...(variant ? { variant } : {}), parts: [{ type: 'text', text: texto }, ...partes] }, dir)
  return { ...r, ms: Date.now() - t0, texto: r.parts.filter((p) => p.type === 'text').map((p) => p.text).join('') }
}
async function herramientasDe(dir, s) {
  return (await api('GET', `/session/${s.id}/message`, undefined, dir)).flatMap((m) => m.parts).filter((p) => p.type === 'tool')
    .map((p) => ({ tool: p.tool, estado: p.state.status, input: p.state.input, error: p.state.error?.slice(0, 200), salida: typeof p.state.output === 'string' ? p.state.output.slice(0, 200) : undefined }))
}
const pedidosDe = (g) => pedidos.filter((p) => p.guion === g)

// MARK: - casos
const casos = []
const caso = (nombre, cubre, f) => casos.push({ nombre, cubre, f })

caso('sin_agente', 'correrSinAgente: sin herramientas y con prompt propio', async () => {
  const s = await sesion(oficinaA, [])
  const r = await turno(oficinaA, s, { agente: 'interno', texto: '[guion:sin_agente] Devolvé {"ok":true}' })
  const p = pedidosDe('sin_agente')[0].cuerpo
  const sistema = p.messages.filter((m) => m.role === 'system').map(textoDe).join('\n')
  const tools = (p.tools ?? []).map((t) => t.function.name)
  return { ok: tools.length === 0 && sistema.includes('MARCA-INTERNO') && r.texto === '{"ok":true}', herramientas_ofrecidas: tools, caracteres_sistema: sistema.length, texto: r.texto }
})

caso('regla_bash', 'reglas guardadas del agente (Bash(git status:*)) pasan sin preguntar', async () => {
  const s = await sesion(oficinaA, [{ permission: 'bash', pattern: 'git status*', action: 'allow' }])
  responderPermiso.set(s.id, () => 'reject')
  await turno(oficinaA, s, { texto: '[guion:regla_bash]' })
  const h = await herramientasDe(oficinaA, s)
  const pidio = pedidosPermiso.filter((p) => p.sesion === s.id)
  return { ok: pidio.length === 0 && h[0]?.estado === 'completed', herramientas: h, permisos_pedidos: pidio }
})

caso('siempre', '«Siempre» en la tarjeta: la segunda vez no pregunta', async () => {
  const s = await sesion(oficinaA, [])
  responderPermiso.set(s.id, () => 'always')
  await turno(oficinaA, s, { texto: '[guion:siempre]' })
  await turno(oficinaA, s, { texto: '[guion:siempre] otra vez' })
  const pidio = pedidosPermiso.filter((p) => p.sesion === s.id)
  // ¿queda solo en esa sesión o para todo el proyecto? (en la app, «Siempre» se guarda como regla del agente)
  const s2 = await sesion(oficinaA, [])
  responderPermiso.set(s2.id, () => 'reject')
  await turno(oficinaA, s2, { texto: '[guion:siempre] en otra sesión' })
  const pidio2 = pedidosPermiso.filter((p) => p.sesion === s2.id)
  const guardados = await api('GET', '/api/permission/saved', undefined, oficinaA).catch((e) => String(e.message))
  return { ok: pidio.length === 1 && fs.existsSync(path.join(oficinaA, 'hola.txt')), pedidos_misma_sesion: pidio.length, patron_siempre: pidio[0]?.always, pedidos_otra_sesion: pidio2.length, guardados_en_opencode: guardados }
})

caso('tarea_sin_persona', 'tareas sin la persona: lo no permitido se rechaza solo y queda anotado (permission_denials)', async () => {
  const s = await sesion(oficinaA, [{ permission: 'edit', pattern: await patron(oficinaA, path.join(oficinaA, 'conocimiento/agentes/ana.md')), action: 'allow' }])
  const denegados = []
  responderPermiso.set(s.id, (p) => { denegados.push({ herramienta: p.permission, patrones: p.patterns, input: p.metadata }); return 'reject' })
  const r = await turno(oficinaA, s, { texto: '[guion:tarea]' })
  const h = await herramientasDe(oficinaA, s)
  return { ok: fs.existsSync(path.join(oficinaA, 'archivos')) && !fs.existsSync(path.join(oficinaA, 'fuera.md')) && denegados.length >= 1, denegados, herramientas: h.map((x) => `${x.tool}:${x.estado}`), texto: r.texto }
})

caso('carpetas', '--add-dir (carpetas vinculadas) y carpeta de datos vedada', async () => {
  const s = await sesion(oficinaA, [
    { permission: 'external_directory', pattern: externa + '/*', action: 'allow' },
    { permission: 'read', pattern: await patron(oficinaA, path.join(oficinaA, '.datos')) + '/*', action: 'deny' },
  ])
  responderPermiso.set(s.id, () => 'reject')
  await turno(oficinaA, s, { texto: '[guion:dirs]' })
  const h = await herramientasDe(oficinaA, s)
  const [ext, proh, datos] = h
  return {
    ok: ext?.estado === 'completed' && ext?.salida?.includes('Frutilla') && proh?.estado === 'error' && datos?.estado === 'error' && !JSON.stringify(h).includes('SECRETO-DE-LA-BASE'),
    vinculada: ext?.estado, otra_carpeta: `${proh?.estado} ${proh?.error ?? ''}`.slice(0, 120), datos: `${datos?.estado} ${datos?.error ?? ''}`.slice(0, 120),
    pidio_permiso: pedidosPermiso.filter((p) => p.sesion === s.id).map((p) => p.permiso),
  }
})

caso('cancelar', 'botón «Detener» del chat a mitad de un turno', async () => {
  const s = await sesion(oficinaA, [])
  const t0 = Date.now()
  const p = turno(oficinaA, s, { texto: '[guion:cancelar]' }).catch((e) => ({ error: String(e.message) }))
  await new Promise((r) => setTimeout(r, 1500))
  await api('POST', `/session/${s.id}/abort`, undefined, oficinaA)
  const r = await p
  const ms = Date.now() - t0
  return { ok: ms < 6000, ms, error_del_mensaje: r.info?.error?.name ?? r.error, conexion_al_modelo_cortada: abortados.includes('cancelar') }
})

caso('paralelo', 'dos oficinas y dos agentes a la vez en el mismo servidor', async () => {
  const sa = await sesion(oficinaA, [{ permission: 'edit', pattern: await patron(oficinaA, path.join(oficinaA, 'archivos/entregables/ana')) + '/*', action: 'allow' }])
  const sb = await sesion(oficinaB, [{ permission: 'edit', pattern: await patron(oficinaB, path.join(oficinaB, 'archivos/entregables/ana')) + '/*', action: 'allow' }])
  const t0 = Date.now()
  await Promise.all([turno(oficinaA, sa, { texto: `[guion:paralelo of=${oficinaA}]` }), turno(oficinaB, sb, { texto: `[guion:paralelo of=${oficinaB}]` })])
  const ms = Date.now() - t0
  const a = fs.readFileSync(path.join(oficinaA, 'archivos/entregables/ana/informe.md'), 'utf8')
  const b = fs.readFileSync(path.join(oficinaB, 'archivos/entregables/ana/informe.md'), 'utf8')
  return { ok: ms < 5500 && a.includes('Oficina A') && b.includes('Oficina B'), ms, a: a.trim(), b: b.trim() }
})

caso('consulta_anidada', '`consultar`: el turno de un colega corre ADENTRO de una herramienta MCP del primero', async () => {
  anidada = async (args) => {
    const s = await sesion(oficinaA, [], 'consulta')
    const r = await turno(oficinaA, s, { agente: 'lector', texto: `[guion:anidada_beto] ${args.pregunta}` })
    return r.texto
  }
  const s = await sesion(oficinaA, [])
  const r = await turno(oficinaA, s, { texto: '[guion:anidada]' })
  const h = await herramientasDe(oficinaA, s)
  return { ok: h[0]?.estado === 'completed' && h[0]?.salida?.includes('120 frascos'), herramienta: h[0], ms: r.ms }
})

caso('imagen_mcp', 'una herramienta de `hq` que devuelve una imagen (MCPResultados.conImagenes)', async () => {
  const s = await sesion(oficinaA, [])
  await turno(oficinaA, s, { texto: '[guion:imagen_mcp]' })
  const p = pedidosDe('imagen_mcp')[1]?.cuerpo
  const js = JSON.stringify(p ?? {})
  return { ok: js.includes('image_url') || js.includes('data:image/png'), llega_como_imagen: js.includes('image_url'), llega_en_base64: js.includes('data:image/png') }
})

caso('eventos', 'lo que muestra la oficina en vivo (Observador): herramientas, archivos escritos, texto, tokens', async () => {
  const s = await sesion(oficinaA, [{ permission: 'edit', pattern: await patron(oficinaA, path.join(oficinaA, 'archivos/entregables/ana')) + '/*', action: 'allow' }])
  const desde = eventos.length
  const r = await turno(oficinaA, s, { texto: '[guion:eventos]' })
  await new Promise((x) => setTimeout(x, 300))
  const evs = eventos.slice(desde).filter((e) => e.properties?.sessionID === s.id || e.properties?.part?.sessionID === s.id || e.properties?.info?.sessionID === s.id)
  const partes = evs.filter((e) => e.type === 'message.part.updated').map((e) => e.properties.part)
  const herr = [...new Set(partes.filter((p) => p.type === 'tool').map((p) => `${p.tool}:${p.state.status}`))]
  const archivos = [...new Set(partes.filter((p) => p.type === 'tool' && p.tool === 'write' && p.state.status === 'completed').map((p) => p.state.input.filePath))]
  const textos = partes.filter((p) => p.type === 'text').map((p) => p.text)
  return {
    ok: herr.some((x) => x.startsWith('hq_colegas')) && archivos.length === 1 && textos.some((t) => t.includes('resumen')) && r.info.tokens.input > 0,
    tipos: [...new Set(evs.map((e) => e.type))], herramientas: herr, archivos, tokens: r.info.tokens, costo: r.info.cost, idle: evs.some((e) => e.type === 'session.idle' || (e.type === 'session.status' && e.properties.status?.type === 'idle')),
  }
})

caso('skills', 'skills propias del agente y apagar las de otros (skillOverrides)', async () => {
  const s = await sesion(oficinaA, [{ permission: 'skill', pattern: 'skill-ajena', action: 'deny' }])
  const r = await turno(oficinaA, s, { texto: '[guion:skill]' })
  const h = await herramientasDe(oficinaA, s)
  const p = pedidosDe('skill')[0]?.cuerpo
  const desc = JSON.stringify(p ?? {}) // la lista de skills puede ir en la herramienta o en el prompt de sistema
  const s2 = await sesion(oficinaA, [{ permission: 'skill', pattern: 'skill-ajena', action: 'deny' }])
  await turno(oficinaA, s2, { texto: '[guion:skill_ajena]' })
  const h2 = await herramientasDe(oficinaA, s2)
  return {
    // negada por sesión, la ajena no se puede usar pero SIGUE en la lista que ve el modelo; negada en el agente, no aparece
    ok: h[0]?.estado === 'completed' && h[0]?.salida?.includes('Bienvenido') && h2[0]?.estado === 'error',
    usa_la_suya: h[0]?.estado, lista_ofrecida_muestra_la_suya: desc.includes('saludo-de-la-casa'), lista_ofrecida_muestra_la_ajena: desc.includes('skill-ajena'), ajena: `${h2[0]?.estado} ${h2[0]?.error ?? ''}`.slice(0, 120), texto: r.texto,
  }
})

caso('compactacion', 'charlas largas: compactación automática cuando se llena la ventana', async () => {
  const s = await sesion(oficinaA, [])
  const desde = eventos.length
  const relleno = 'mermelada '.repeat(600)
  let error
  for (let i = 0; i < 4; i++) {
    try { await turno(oficinaA, s, { modelo: { providerID: 'falso', modelID: 'chico' }, texto: `[guion:charla] parte ${i}: ${relleno}` }) } catch (e) { error = String(e.message).slice(0, 200) }
  }
  const evs = eventos.slice(desde).filter((e) => JSON.stringify(e.properties ?? {}).includes(s.id))
  const msgs = await api('GET', `/session/${s.id}/message`, undefined, oficinaA)
  const resumen = msgs.some((m) => m.info.summary || m.parts.some((p) => p.type === 'compaction'))
  return { ok: resumen || evs.some((e) => e.type === 'session.compacted'), compacto: evs.some((e) => e.type === 'session.compacted'), mensaje_de_resumen: resumen, mensajes: msgs.length, error }
})

caso('esfuerzo', '--effort: la variante elegida llega al proveedor como reasoning_effort', async () => {
  const ver = async (modelID, variant) => {
    const desde = pedidos.length
    await turno(oficinaA, await sesion(oficinaA, []), { agente: 'interno', modelo: { providerID: 'falso', modelID }, variant, texto: '[guion:sin_agente]' })
    const c = pedidos.slice(desde).find((p) => p.guion === 'sin_agente')?.cuerpo ?? {}
    return c.reasoning_effort ?? c.reasoning?.effort ?? null
  }
  const r = { sin_variantes_high: await ver('pensador', 'high'), con_variantes_low: await ver('pensador_variantes', 'low'), con_variantes_high: await ver('pensador_variantes', 'high') }
  return { ok: r.con_variantes_low === 'low' && r.con_variantes_high === 'high', ...r }
})

caso('lectura_y_redireccion', 'los permisos que arma el motor (traducirPermisos): ls pasa; ls > x y ls && touch x se preguntan', async () => {
  const { traducirPermisos } = await import(path.resolve(build, 'src/motor-opencode.js'))
  const p = traducirPermisos({ herramientas: ['Read', 'Bash'], permitidas: ['Read'], vedadas: [], dirs: [], skillsApagadas: [], carpeta: oficinaA, raiz: await raizDe(oficinaA) })
  const reglas = Object.entries(p).flatMap(([k, v]) => typeof v === 'string' ? [{ permission: k, pattern: '*', action: v }] : Object.entries(v).map(([pat, a]) => ({ permission: k, pattern: pat, action: a })))
  const correr = async (g) => {
    const s = await sesion(oficinaA, reglas)
    responderPermiso.set(s.id, () => 'reject')
    await turno(oficinaA, s, { texto: `[guion:${g}]` })
    return { pidio: pedidosPermiso.filter((x) => x.sesion === s.id).map((x) => x.patrones.join(' | ')), herramientas: (await herramientasDe(oficinaA, s)).map((h) => h.estado) }
  }
  const ls = await correr('lectura_ls'), redir = await correr('redir_ls'), cadena = await correr('redir_cadena')
  return { ok: ls.pidio.length === 0 && redir.pidio.length > 0 && cadena.pidio.length > 0 && !fs.existsSync(path.join(oficinaA, 'lista.txt')) && !fs.existsSync(path.join(oficinaA, 'cadena.txt')), ls, redir, cadena }
})

caso('sesion_propia', 'ids de sesión: la app usa UUID propios (--session-id) y retoma (--resume)', async () => {
  const id = 'ses_' + 'oficina'.padEnd(26, '0')
  const r = await api('POST', '/session', { title: 'x', id }, oficinaA, { crudo: true })
  const creada = r.status === 200 ? JSON.parse(r.texto) : undefined
  const s = await sesion(oficinaA, [])
  const r2 = await api('GET', `/session/${s.id}`, undefined, oficinaA)
  return { ok: r2.id === s.id, acepta_id_propio: creada?.id === id, id_que_dio: creada?.id, nota: 'si no acepta id propio, el adaptador guarda sid de la app → id de OpenCode' }
})

caso('conector_oauth', 'conectores: un servidor MCP remoto con OAuth (Notion) pide autorización y da la URL', async () => {
  if (process.env.SPIKE_SIN_CONECTOR) return { ok: true, omitido: true }
  const estado = await api('GET', '/mcp', undefined, oficinaA)
  const auth = await api('POST', '/mcp/notion/auth', undefined, oficinaA, { crudo: true })
  let u
  try { u = new URL(JSON.parse(auth.texto).authorizationUrl) } catch {}
  return { ok: estado.notion?.status === 'needs_auth' && u !== undefined, estado_notion: estado.notion, estado_hq: estado.hq?.status, url_autorizacion: u ? `${u.origin}${u.pathname}` : auth.texto.slice(0, 200), redirect: u?.searchParams.get('redirect_uri') }
})

// casos con modelo real
if (modeloReal) {
  caso('real:chat', 'un pedido de trabajo real: consulta a un colega, lee la memoria y deja un entregable', async () => {
    const entregable = path.join(oficinaA, 'archivos/entregables/ana/bienvenida.md')
    // sin skills: la de prueba («saludá con esta frase y nada más») la encuentra sola y la obedece al pie de la letra
    const s = await sesion(oficinaA, [{ permission: 'edit', pattern: await patron(oficinaA, path.join(oficinaA, 'archivos/entregables/ana')) + '/*', action: 'allow' }, { permission: 'skill', pattern: '*', action: 'deny' }])
    responderPermiso.set(s.id, () => 'reject')
    const r = await turno(oficinaA, s, {
      modelo: modeloReal,
      system: 'Instrucciones de la oficina: la memoria común está en conocimiento/oficina.md. Tus entregables van en archivos/entregables/ana/. Usá la herramienta colegas para saber quién es quién.',
      texto: 'Escribí en archivos/entregables/ana/bienvenida.md un mensaje corto de bienvenida para un empleado nuevo de Ventas. Tiene que nombrar al dueño y al colega de Ventas. Después contestame en una línea qué hiciste.',
    })
    const h = await herramientasDe(oficinaA, s)
    const txt = fs.existsSync(entregable) ? fs.readFileSync(entregable, 'utf8') : ''
    return { ok: /Rulo/.test(txt) && /Beto/.test(txt), herramientas: h.map((x) => `${x.tool}:${x.estado}`), entregable: txt.slice(0, 300), respuesta: r.texto, tokens: r.info.tokens, costo: r.info.cost, ms: r.ms }
  })

  caso('real:imagen', 'describir una imagen de la biblioteca (conLectura)', async () => {
    const s = await sesion(oficinaA, [])
    const r = await turno(oficinaA, s, { agente: 'imagen', modelo: modeloReal, texto: 'Mirá el archivo archivos/rojo.png con read y decime de qué color es.' })
    const h = await herramientasDe(oficinaA, s)
    return { ok: /roj/i.test(r.texto), respuesta: r.texto, herramientas: h.map((x) => `${x.tool}:${x.estado}`) }
  })

  caso('real:web', 'WebFetch: leer una página', async () => {
    const s = await sesion(oficinaA, [])
    const r = await turno(oficinaA, s, { modelo: modeloReal, texto: 'Usá webfetch para leer https://example.com y decime el título de la página, nada más.' })
    const h = await herramientasDe(oficinaA, s)
    return { ok: /example domain/i.test(r.texto), respuesta: r.texto, herramientas: h.map((x) => `${x.tool}:${x.estado}`) }
  })

  caso('real:esfuerzo', '--effort: la variante del modelo (bajo vs alto)', async () => {
    const pregunta = 'Si 3 frascos cuestan 13500, ¿cuánto cuestan 7? Respondé solo el número.'
    const bajo = await turno(oficinaA, await sesion(oficinaA, []), { agente: 'interno', modelo: modeloReal, variant: 'low', texto: pregunta })
    const alto = await turno(oficinaA, await sesion(oficinaA, []), { agente: 'interno', modelo: modeloReal, variant: 'high', texto: pregunta })
    return { ok: /31500/.test(bajo.texto) && /31500/.test(alto.texto), bajo: { texto: bajo.texto, razonamiento: bajo.info.tokens.reasoning, ms: bajo.ms }, alto: { texto: alto.texto, razonamiento: alto.info.tokens.reasoning, ms: alto.ms } }
  })

  caso('real:sin_agente_json', 'síntesis de una reunión: JSON exacto sin herramientas', async () => {
    const r = await turno(oficinaA, await sesion(oficinaA, []), {
      agente: 'interno', modelo: modeloReal,
      texto: 'Resumí esta reunión en JSON con las claves "decisiones" (lista de textos) y "pendientes" (lista de {quien, que}). Respondé SOLO el JSON.\nAna: subimos el precio de la frutilla a 4800.\nBeto: yo aviso a los clientes el lunes.\nAna: y Rulo revisa el stock.',
    })
    let js
    try { js = JSON.parse(r.texto.replace(/^```(json)?|```$/g, '').trim()) } catch {}
    return { ok: Array.isArray(js?.decisiones) && Array.isArray(js?.pendientes) && js.pendientes.length >= 2, json: js, crudo: js ? undefined : r.texto.slice(0, 300) }
  })

  caso('real:resumir', 'compactar una charla a mano (/compact)', async () => {
    const s = await sesion(oficinaA, [])
    await turno(oficinaA, s, { agente: 'interno', modelo: modeloReal, texto: 'Acordate: el cliente Pérez pidió 40 frascos de durazno para el viernes.' })
    await api('POST', `/session/${s.id}/summarize`, { providerID: modeloReal.providerID, modelID: modeloReal.modelID }, oficinaA)
    const r = await turno(oficinaA, s, { agente: 'interno', modelo: modeloReal, texto: '¿Cuántos frascos pidió Pérez y de qué? Una línea.' })
    return { ok: /40/.test(r.texto) && /durazno/i.test(r.texto), respuesta: r.texto }
  })
}

// MARK: - correr
const resultados = []
for (const c of casos) {
  if (filtro && !c.nombre.includes(filtro)) continue
  const t0 = Date.now()
  let r
  try { r = await c.f() } catch (e) { r = { ok: false, excepcion: String(e?.message ?? e).slice(0, 400) } }
  resultados.push({ caso: c.nombre, cubre: c.cubre, ...r, duracion_ms: Date.now() - t0 })
  console.error(`${r.ok ? '✓' : '✗'} ${c.nombre} (${Date.now() - t0} ms)`)
}
ctrl.abort()
proc.kill()
modelo.close()
await mcp.cerrar()
console.log(JSON.stringify(resultados, null, 2))
if (process.env.SPIKE_LOG) console.error(salida.slice(-6000))
process.exit(0)

// MARK: - PNG liso (para no depender de archivos)
function pngLiso(w, h, [r, g, b]) {
  const crc = (buf) => { let c, crcT = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0 } let x = 0xffffffff; for (const byte of buf) x = crcT[(x ^ byte) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0 }
  const trozo = (tipo, datos) => { const l = Buffer.alloc(4); l.writeUInt32BE(datos.length); const td = Buffer.concat([Buffer.from(tipo), datos]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const fila = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { fila[1 + x * 3] = r; fila[2 + x * 3] = g; fila[3 + x * 3] = b }
  const crudo = Buffer.concat(Array.from({ length: h }, () => fila))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), trozo('IHDR', ihdr), trozo('IDAT', zlib.deflateSync(crudo)), trozo('IEND', Buffer.alloc(0))])
}
