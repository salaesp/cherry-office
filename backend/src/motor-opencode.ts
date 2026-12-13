// Motor OpenCode: corre los agentes con OpenCode (https://opencode.ai) y la clave de un proveedor, en vez de Claude Code.
// Probado en tools/opencode-spike/ (resultados en docs/plan-motores.md).
//
// - Un `opencode serve` por corrida, como un `claude -p`: la configuración entera (proveedor, modelo, agente con sus
//   permisos, servidor `hq` con el token de la corrida) va por `OPENCODE_CONFIG_CONTENT`, aislado del ~/.config y del
//   ~/.claude de la persona. Arranca en ~1 s. Las sesiones quedan en `<datosDir>/opencode/` y se retoman desde otro proceso.
// - Los permisos salen de los MISMOS argumentos que tendría `claude` (`permisos.ts`, `argumentos`): `--tools`,
//   `--allowedTools`, `--disallowedTools`, `--add-dir`, `--settings` (skills apagadas) se traducen a `permission` de
//   OpenCode (`traducirArgumentos`). Así una regla nueva de la app vale para los dos motores.
// - Lo no permitido se pregunta (`ask`): con la persona presente va a la tarjeta de siempre (PermisosVivos, «Siempre»
//   guarda la regla en el agente); sin ella (tareas) se rechaza y queda en `denegados`, como `permission_denials`.
// - Los eventos de OpenCode se traducen a los de la oficina en vivo (`EventoClaude`).
//
// Sin equivalente en OpenCode (quedan solo para Claude Code): conectores de claude.ai, skills y MCP instalados por la
// persona, medidor del plan, `/context` y el modo automático de permisos (acá vale como «preguntar»).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { ClaudeError, ClaudeRunner, type Cancelacion, type Denegacion } from './claude-runner.js'
import { nivelDe, nivelesModelo, type Config, type NivelModelo, type PreferenciasMotor } from './config.js'
import { esObjeto, type Obj } from './json.js'
import type { HQLog } from './log.js'
import type { IdentidadMCP } from './mcp-protocolo.js'
import type { Capacidades, Motor, OpcionesSinAgente, PedidoChat, PedidoLectura, PedidoSoloLectura, RespuestaChat } from './motor.js'
import { argumentos, variableTokenMCP, type ServidorExtra } from './permisos.js'
import type { PermisosVivos } from './permisos-vivos.js'
import { detalle as detalleHerramienta, motivoError, objetivo, planDe, salidaDe, type EventoClaude, type Observador } from './stream.js'
import { vedadasDatos } from './datos-vedados.js'
import { InstaladorOpenCode, binarioInstalado } from './opencode-instalar.js'

const esWindows = process.platform === 'win32'

// MARK: - dónde está opencode

/** El binario de OpenCode: el elegido en Ajustes, `OPENCODE_BIN`, el que instaló la app (versión probada), el PATH o los
 *  lugares de instalación conocidos. */
export function ubicarOpenCode(pref: string, env: NodeJS.ProcessEnv, home: string, deLaApp?: string): string | undefined {
  const existe = (p: string) => { try { return fs.statSync(p).isFile() } catch { return false } }
  if (pref !== '') return existe(pref) ? pref : undefined
  if (env.OPENCODE_BIN && existe(env.OPENCODE_BIN)) return env.OPENCODE_BIN
  if (deLaApp && existe(deLaApp)) return deLaApp
  const nombres = esWindows ? ['opencode.exe', 'opencode.cmd'] : ['opencode']
  for (const d of (env.PATH ?? '').split(path.delimiter)) for (const n of nombres) if (d !== '' && existe(path.join(d, n))) return path.join(d, n)
  const candidatos = esWindows
    ? [path.join(env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'npm', 'node_modules', 'opencode-ai', 'node_modules', 'opencode-windows-x64', 'bin', 'opencode.exe'), path.join(home, '.opencode', 'bin', 'opencode.exe')]
    : [path.join(home, '.opencode', 'bin', 'opencode'), '/opt/homebrew/bin/opencode', '/usr/local/bin/opencode', path.join(home, '.local', 'bin', 'opencode'), path.join(home, '.bun', 'bin', 'opencode')]
  return candidatos.find(existe)
}

// MARK: - traducción de permisos (lógica pura)

/** `permission` de OpenCode: por herramienta, una acción o patrones → acción (gana el último que coincide). */
export type PermisoOC = Record<string, string | Record<string, string>>

/** Herramienta de Claude Code → permiso de OpenCode. undefined = no existe en OpenCode (conectores de claude.ai, MCP de la
 *  persona): se ignora. Los conectores MCP agregados (`mcp__ofi_<id>__<herramienta>`) son `ofi_<id>_<herramienta>`; el
 *  servidor entero (`mcp__ofi_<id>`), `ofi_<id>_*`. */
export function permisoDe(h: string): string | undefined {
  switch (h) {
    case 'Read': return 'read'
    case 'Glob': return 'glob'
    case 'Grep': return 'grep'
    case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit': return 'edit'
    case 'Bash': return 'bash'
    case 'WebFetch': return 'webfetch'
    case 'WebSearch': return 'websearch'
    case 'Skill': return 'skill'
    case 'TodoWrite': return 'todowrite'
  }
  if (h.startsWith('mcp__hq__')) return 'hq_' + h.slice('mcp__hq__'.length)
  if (h.startsWith('mcp__ofi_')) {
    const r = h.slice('mcp__'.length)
    const i = r.indexOf('__')
    return i < 0 ? r + '_*' : r.slice(0, i) + '_' + r.slice(i + 2)
  }
  return undefined
}

/** Herramienta de OpenCode → nombre de Claude Code, para la oficina en vivo y los permisos (las reglas son de Claude). */
export function nombreClaude(t: string): string {
  const m: Record<string, string> = { read: 'Read', glob: 'Glob', grep: 'Grep', list: 'Glob', edit: 'Edit', write: 'Write', apply_patch: 'Edit', bash: 'Bash', webfetch: 'WebFetch', websearch: 'WebSearch', skill: 'Skill', todowrite: 'TodoWrite', task: 'Task' }
  if (m[t]) return m[t]
  if (t.startsWith('hq_')) return 'mcp__hq__' + t.slice(3)
  // el id de un MCP agregado no lleva `_`: el primero después de `ofi_` separa servidor y herramienta
  const o = /^ofi_([a-z0-9]+)_(.+)$/.exec(t)
  if (o) return `mcp__ofi_${o[1]}__${o[2]}`
  return t
}

/** `//abs/carpeta/**` (regla de Claude) → ruta absoluta y si abarca la carpeta entera. */
function rutaDeRegla(spec: string): { abs: string; carpeta: boolean } | undefined {
  if (!spec.startsWith('//')) return undefined
  let p = spec.slice(1)
  const carpeta = p.endsWith('/**') || p.endsWith('/*')
  if (carpeta) p = p.replace(/\/\*\*?$/, '')
  return { abs: p, carpeta }
}

/** `mcp` de la configuración de OpenCode: el servidor `hq` de la oficina y los conectores MCP agregados, todos remotos y
 *  sin OAuth; las claves, por variable de entorno (`{env:VAR}`), nunca en la configuración. */
export function configMCPOpenCode(hq: { url: string } | undefined, extra: ServidorExtra[] = []): Record<string, Obj> {
  const out: Record<string, Obj> = {}
  if (hq) out.hq = { type: 'remote', url: hq.url, headers: { Authorization: `Bearer {env:${variableTokenMCP}}` }, oauth: false, timeout: 900000 }
  for (const x of extra) out[x.nombre] = { type: 'remote', url: x.url, ...(x.valor ? { headers: { [x.encabezado]: `{env:${x.variable}}` } } : {}), oauth: false }
  return out
}

/** Patrón de OpenCode para una ruta: relativo a la raíz del proyecto (sin git, `/`), con `/*` si es carpeta. */
export function patronRuta(raiz: string, abs: string, carpeta: boolean): string {
  const rel = path.relative(raiz, abs).split(path.sep).join('/')
  return carpeta ? (rel === '' ? '*' : rel + '/*') : rel
}

/** Regla de Claude (`Bash(git status:*)`, `Edit(//ruta/**)`, `Read`) → [permiso, patrón | undefined (= todo)]. */
export function reglaOC(regla: string, raiz: string): { permiso: string; patron?: string; dir?: string } | undefined {
  const i = regla.indexOf('(')
  const h = i < 0 ? regla : regla.slice(0, i)
  const permiso = permisoDe(h)
  if (!permiso) return undefined
  if (i < 0 || !regla.endsWith(')')) return { permiso }
  const spec = regla.slice(i + 1, -1)
  if (permiso === 'bash') return { permiso, patron: spec.endsWith(':*') ? spec.slice(0, -2) + '*' : spec }
  if (permiso === 'read' || permiso === 'edit' || permiso === 'glob' || permiso === 'grep') {
    const r = rutaDeRegla(spec)
    if (!r) return undefined
    return { permiso, patron: patronRuta(raiz, r.abs, r.carpeta), dir: r.carpeta ? r.abs : path.dirname(r.abs) }
  }
  return { permiso, patron: spec }
}

export type ArgumentosLeidos = {
  agente?: string
  sesion?: { sid: string; retomar: boolean }
  herramientas: string[]
  permitidas: string[]
  vedadas: string[]
  dirs: string[]
  /** Hay tarjeta de permiso (`--permission-prompt-tool`). */
  preguntar: boolean
  mcpUrl?: string
  instrucciones?: string
  sistema?: string
  esfuerzo?: string
  /** `--model` (lo elegido en la charla); sin él, el del `.md` del agente. */
  modelo?: string
  skillsApagadas: string[]
  mensaje: string
}

const flagsConValor = new Set(['--agent', '--resume', '--session-id', '--output-format', '--tools', '--permission-mode', '--permission-prompt-tool',
  '--mcp-config', '--add-dir', '--allowedTools', '--disallowedTools', '--settings', '--append-system-prompt', '--system-prompt', '--model', '--effort'])

/** Lee los argumentos de `claude` que arma `permisos.ts` (`argumentos`) o el runner. */
export function leerArgumentos(args: string[]): ArgumentosLeidos {
  const r: ArgumentosLeidos = { herramientas: [], permitidas: [], vedadas: [], dirs: [], preguntar: false, skillsApagadas: [], mensaje: '' }
  const fin = args.lastIndexOf('--')
  const cuerpo = fin >= 0 ? args.slice(0, fin) : args
  if (fin >= 0) r.mensaje = args.slice(fin + 1).join(' ')
  let flag: string | undefined
  for (const a of cuerpo) {
    if (a.startsWith('--') || a === '-p') {
      flag = flagsConValor.has(a) ? a : undefined
      continue
    }
    switch (flag) {
      case '--agent': r.agente = a; flag = undefined; break
      case '--resume': r.sesion = { sid: a, retomar: true }; flag = undefined; break
      case '--session-id': r.sesion = { sid: a, retomar: false }; flag = undefined; break
      case '--tools': r.herramientas = a.split(',').map((x) => x.trim()).filter((x) => x !== ''); flag = undefined; break
      case '--permission-prompt-tool': r.preguntar = true; flag = undefined; break
      case '--mcp-config': {
        try {
          const o = JSON.parse(a) as { mcpServers?: { hq?: { url?: string } } }
          if (typeof o.mcpServers?.hq?.url === 'string') r.mcpUrl = o.mcpServers.hq.url
        } catch {}
        flag = undefined
        break
      }
      case '--add-dir': r.dirs.push(a); flag = undefined; break
      case '--allowedTools': r.permitidas.push(a); break
      case '--disallowedTools': r.vedadas.push(a); break
      case '--settings': {
        try {
          const o = JSON.parse(a) as { skillOverrides?: Record<string, string> }
          for (const [k, v] of Object.entries(o.skillOverrides ?? {})) if (v === 'off') r.skillsApagadas.push(k)
        } catch {}
        flag = undefined
        break
      }
      case '--append-system-prompt': r.instrucciones = a; flag = undefined; break
      case '--system-prompt': r.sistema = a; flag = undefined; break
      case '--effort': r.esfuerzo = a; flag = undefined; break
      case '--model': r.modelo = a; flag = undefined; break
      default: flag = undefined
    }
  }
  return r
}

/** Comandos que solo leen y pasan sin preguntar, como en Claude Code (lo vedado igual gana: va después). */
export const comandosDeLectura = ['ls', 'ls *', 'pwd', 'git status*', 'git log*', 'git diff*', 'git show*', 'git branch', 'cat *', 'head *', 'tail *', 'wc *', 'which *', 'date', 'date *']

/** `permission` de OpenCode para una corrida: lo que no está en `--tools` se niega; lo de `--allowedTools` pasa; lo demás
 *  se pregunta (`ask`); lo de `--disallowedTools` se niega (va último: gana). Las carpetas fuera de la oficina (`--add-dir`
 *  y las de las reglas de escritura) se habilitan con `external_directory`. */
export function traducirPermisos(p: { herramientas: string[]; permitidas: string[]; vedadas: string[]; dirs: string[]; skillsApagadas: string[]; carpeta: string; raiz: string }): PermisoOC {
  const base: Record<string, string> = {}
  const patrones: Record<string, Record<string, string>> = {}
  const externos = new Set<string>()
  const fuera = (d: string) => { const rel = path.relative(p.carpeta, d); return rel.startsWith('..') || path.isAbsolute(rel) }
  const visibles = new Set(p.herramientas.map(permisoDe).filter((x): x is string => x !== undefined))
  if (visibles.has('read')) visibles.add('list')
  for (const v of visibles) base[v] = 'ask'
  const poner = (permiso: string, patron: string | undefined, accion: string) => {
    if (patron === undefined) { base[permiso] = accion; delete patrones[permiso]; return }
    const o = patrones[permiso] ?? (patrones[permiso] = {})
    delete o[patron]
    o[patron] = accion
  }
  for (const regla of p.permitidas) {
    const r = reglaOC(regla, p.raiz)
    // las herramientas de un conector MCP agregado no van en --tools: se permiten de a una
    if (!r || (!visibles.has(r.permiso) && !r.permiso.startsWith('ofi_'))) continue
    poner(r.permiso, r.patron, 'allow')
    if (r.permiso === 'read' && r.patron === undefined) base.list = 'allow'
    if (r.dir && fuera(r.dir)) externos.add(r.dir)
  }
  for (const d of p.dirs) externos.add(d)
  // Claude Code deja pasar solo los comandos que solo leen (ls, git status…); OpenCode los pregunta: los mismos, a mano
  if (visibles.has('bash')) {
    for (const c of comandosDeLectura) if (patrones.bash?.[c] === undefined) poner('bash', c, 'allow')
    // una redirección escribe aunque el comando solo lea (`ls > x`): esas siempre se preguntan
    poner('bash', '*>*', 'ask')
  }
  for (const regla of p.vedadas) {
    const r = reglaOC(regla, p.raiz)
    if (!r) continue
    poner(r.permiso, r.patron, 'deny')
  }
  for (const s of p.skillsApagadas) poner('skill', s, 'deny')
  const out: PermisoOC = { '*': 'deny' }
  const todos = new Set([...Object.keys(base), ...Object.keys(patrones)])
  for (const k of todos) {
    const pats = patrones[k]
    if (!pats) { out[k] = base[k] ?? 'deny'; continue }
    out[k] = { '*': base[k] ?? 'deny', ...pats }
  }
  out.external_directory = externos.size === 0 ? 'deny' : Object.fromEntries([['*', 'deny'], ...[...externos].map((d) => [d.split(path.sep).join('/') + '/*', 'allow'])])
  return out
}

/** Raíz del proyecto para OpenCode: la carpeta del repositorio git que contiene a `carpeta`, o `/` (la unidad en Windows). */
export function raizProyecto(carpeta: string): string {
  let d = path.resolve(carpeta)
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d
    const padre = path.dirname(d)
    if (padre === d) return d
    d = padre
  }
}

/** El prompt del agente (el cuerpo de `.claude/agents/<id>.md`, sin el frontmatter) y su `model:`. */
export function definicionAgente(carpeta: string, agente: string): { prompt: string; modelo?: string } | undefined {
  let t: string
  try { t = fs.readFileSync(path.join(carpeta, '.claude', 'agents', `${agente}.md`), 'utf8') } catch { return undefined }
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(t)
  const modelo = m ? /^model:\s*(\S+)\s*$/m.exec(m[1]!)?.[1] : undefined
  return { prompt: (m ? t.slice(m[0].length) : t).trim(), ...(modelo ? { modelo } : {}) }
}
export const promptAgente = (carpeta: string, agente: string) => definicionAgente(carpeta, agente)?.prompt

/** Pedido de permiso de OpenCode → herramienta e input como los de Claude Code (para la tarjeta y «Siempre»). */
export function pedidoClaude(p: { permission: string; patterns?: string[]; metadata?: Obj }, carpeta: string, raiz: string): { herramienta: string; input: Obj } {
  const md = p.metadata ?? {}
  const pat = p.patterns?.[0]
  const s = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined)
  switch (p.permission) {
    case 'bash': return { herramienta: 'Bash', input: { command: s(md.command) ?? pat ?? '', ...(s(md.description) ? { description: md.description } : {}) } }
    case 'edit': {
      const f = s(md.filepath) ?? s(md.filePath) ?? (pat !== undefined ? path.resolve(raiz, pat) : carpeta)
      return { herramienta: 'Edit', input: { file_path: f } }
    }
    case 'external_directory': return { herramienta: 'Read', input: { file_path: s(md.filepath) ?? (pat ?? '').replace(/\/\*$/, '') } }
    case 'webfetch': return { herramienta: 'WebFetch', input: { url: s(md.url) ?? pat ?? '' } }
    default: return { herramienta: nombreClaude(p.permission), input: { ...md } }
  }
}

/** Rutas que escribió `apply_patch` (`*** Add File: x`, `*** Update File: x`). */
function rutasParche(texto: unknown): string[] {
  if (typeof texto !== 'string') return []
  const out: string[] = []
  for (const m of texto.matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)) out.push(m[1]!.trim())
  return out
}

// MARK: - el motor

/** Precio por millón de tokens (como lo pide OpenCode) y ventana de contexto. */
export type InfoModelo = { costo?: { input: number; output: number; cache_read?: number; cache_write?: number }; contexto?: number; nombre?: string; creado?: number; herramientas?: boolean }

type Turno = {
  /** Agente de OpenCode (nombre y definición). */
  agente: string
  prompt: string
  permiso: PermisoOC
  mensaje: string
  instrucciones?: string
  carpeta: string
  dirs?: string[]
  mcp?: { url: string; token: string }
  /** Conectores MCP agregados de la corrida (permisos.ts, `mcpExtra`): van a `mcp` con su clave por variable. */
  mcpExtra?: ServidorExtra[]
  /** Con la persona presente: la tarjeta de permiso (identidad del token interactivo). */
  preguntar?: { token: string }
  sesion?: { sid: string; retomar: boolean }
  esfuerzo?: string
  timeout: number
  obs?: Observador
  cancelacion?: Cancelacion
  /** Sin herramientas en absoluto (`tools: {"*": false}`). */
  sinHerramientas?: boolean
  /** Qué modelo del proveedor usa: el de este nivel (Ajustes › Motor de agentes). */
  nivel: NivelModelo
}

export type DepsOpenCode = {
  config: Config
  log: HQLog
  /** Para compartir la oficina en vivo y los carriles con Claude Code. */
  runner: ClaudeRunner
  env?: NodeJS.ProcessEnv
  /** La clave del proveedor (del secreto de Ajustes › Secretos). */
  clave: () => string | undefined
  /** Tarjetas de permiso e identidad de los tokens del servidor `hq`. */
  permisos?: () => { vivos?: PermisosVivos; identidad?: (token: string) => IdentidadMCP | undefined } | undefined
}

export class MotorOpenCode implements Motor {
  readonly id = 'opencode' as const
  readonly capacidades: Capacidades = { conectoresCuenta: false, instaladosPersona: false, medidorPlan: false, informeContexto: false, modoAuto: false }
  private readonly vivos = new Set<ChildProcess>()
  private cerrado = false
  /** El arranque va de a uno: dos procesos que crean la base a la vez chocan (docs/plan-motores.md). */
  private arranque: Promise<unknown> = Promise.resolve()
  private sesiones?: Record<string, string>

  constructor(private readonly d: DepsOpenCode) { this.instalador = new InstaladorOpenCode(d.config.datosDir) }

  get actividad() { return this.d.runner.actividad }
  conCarrilDe<T>(oficina: string, agente: string, body: () => Promise<T>): Promise<T> { return this.d.runner.conCarrilDe(oficina, agente, body) }
  private get pref(): PreferenciasMotor { return this.d.config.motorEfectivo }
  private get dir() { return path.join(this.d.config.datosDir, 'opencode') }
  get binario(): string | undefined { return ubicarOpenCode(this.pref.bin, this.d.env ?? process.env, this.d.config.home, binarioInstalado(this.d.config.datosDir)) }
  /** Bajar e instalar la versión probada de OpenCode (Ajustes › Motor de agentes). */
  readonly instalador: InstaladorOpenCode

  /** Qué falta para poder correr (para Ajustes y para los errores). */
  estado(): { binario?: string; clave: boolean; listo: boolean; falta?: string } {
    const binario = this.binario
    const clave = (this.d.clave() ?? '') !== ''
    const falta = !binario ? 'Falta OpenCode: instalalo desde Ajustes › Agentes e IA › Motor de agentes («Instalar OpenCode»).'
      : !clave ? `Falta la clave del proveedor: guardala en Ajustes › Secretos con el nombre «${this.pref.secreto}».` : undefined
    return { ...(binario ? { binario } : {}), clave, listo: falta === undefined, ...(falta ? { falta } : {}) }
  }

  verificar(carpeta?: string) {
    if (this.cerrado) throw new ClaudeError('cerrando')
    const e = this.estado()
    if (e.falta) throw new ClaudeError('claude', e.falta)
    if (carpeta !== undefined) {
      let ok = false
      try { ok = fs.statSync(carpeta).isDirectory() } catch {}
      if (!ok) throw new ClaudeError('sin_proyecto', carpeta)
    }
  }

  // MARK: pedidos del backend

  async chat(p: PedidoChat): Promise<RespuestaChat> {
    const carpeta = p.carpeta ?? p.ctx.carpeta
    this.verificar(carpeta)
    const a = leerArgumentos(argumentos(this.d.config, p.ctx, { agente: p.agente, mensaje: p.mensaje, sid: p.sid, flag: p.activa ? '--resume' : '--session-id' }))
    const raiz = raizProyecto(carpeta)
    const permiso = traducirPermisos({ ...a, carpeta, raiz })
    const def = definicionAgente(carpeta, p.agente)
    const prompt = def?.prompt ?? `Sos ${p.agente}, un agente de la oficina.`
    const r = await this.turno({
      agente: 'oficina', prompt, permiso, nivel: nivelDe(a.modelo ?? def?.modelo), mensaje: p.mensaje, instrucciones: a.instrucciones, carpeta, dirs: a.dirs,
      ...(a.mcpUrl && p.tokenMCP ? { mcp: { url: a.mcpUrl, token: p.tokenMCP } } : {}),
      ...(p.ctx.mcpExtra?.length ? { mcpExtra: p.ctx.mcpExtra } : {}),
      ...(a.preguntar && p.tokenMCP ? { preguntar: { token: p.tokenMCP } } : {}),
      sesion: { sid: p.sid, retomar: p.activa }, esfuerzo: a.esfuerzo, timeout: this.d.config.timeout, obs: p.obs, cancelacion: p.cancelacion,
    })
    return r
  }

  async sinAgente(prompt: string, op: OpcionesSinAgente = {}): Promise<string> {
    const carpeta = op.cwd ?? this.d.config.datosDir
    this.verificar()
    fs.mkdirSync(carpeta, { recursive: true })
    const r = await this.turno({
      agente: 'interno', prompt: ClaudeRunner.promptInterno, permiso: { '*': 'deny' }, sinHerramientas: true, mensaje: prompt, carpeta,
      nivel: nivelDe(op.modelo ?? this.d.config.modelo('internos')),
      esfuerzo: op.esfuerzo ?? (this.d.config.iaEfectiva.esfuerzo || undefined), timeout: op.timeout ?? this.d.config.timeout, obs: op.obs,
    })
    return r.texto
  }

  async conLectura(p: PedidoLectura): Promise<string> {
    this.verificar(p.cwd)
    const raiz = raizProyecto(p.cwd)
    const permiso = traducirPermisos({ herramientas: ['Read'], permitidas: ['Read'], vedadas: vedadasDatos(this.d.config.datosDir, [p.cwd], false), dirs: p.dirs, skillsApagadas: [], carpeta: p.cwd, raiz })
    const r = await this.turno({ agente: 'lectura', prompt: ClaudeRunner.promptInterno, permiso, mensaje: p.prompt, carpeta: p.cwd, dirs: p.dirs, timeout: p.timeout, obs: p.obs, nivel: nivelDe(this.d.config.modelo('internos')) })
    return r.texto
  }

  async turnoSoloLectura(p: PedidoSoloLectura): Promise<string> {
    this.verificar(p.cwd)
    const raiz = raizProyecto(p.cwd)
    const q = p.preguntar
    const herramientas = ['Read', 'Glob', 'Grep', ...(q?.herramientas ?? [])]
    // conectores de leer (una consulta): acá solo existen los MCP agregados (los de claude.ai son de Claude Code)
    const con = !q && p.conectores && p.conectores.permitidas.length > 0 ? p.conectores : undefined
    const permitidas = ['Read', 'Glob', 'Grep', ...(q?.permitidas ?? []), ...(con?.permitidas ?? [])]
    const dirs = [...this.d.config.oficinaDirsExtra, ...(p.dirsExtra ?? [])]
    const permiso = traducirPermisos({ herramientas, permitidas, vedadas: vedadasDatos(this.d.config.datosDir, [p.cwd], herramientas.includes('Bash')), dirs, skillsApagadas: [], carpeta: p.cwd, raiz })
    let mcp: Turno['mcp']
    const token = q?.env[variableTokenMCP]
    if (q && token) {
      try {
        const url = (JSON.parse(q.mcpConfig) as { mcpServers?: { hq?: { url?: string } } }).mcpServers?.hq?.url
        if (url) mcp = { url, token }
      } catch {}
    }
    const def = definicionAgente(p.cwd, p.agente)
    const r = await this.turno({
      agente: 'oficina', prompt: def?.prompt ?? `Sos ${p.agente}, un agente de la oficina.`, permiso, mensaje: p.prompt, nivel: nivelDe(p.modelo ?? def?.modelo),
      instrucciones: p.instrucciones, carpeta: p.cwd, dirs, ...(mcp ? { mcp } : {}), ...(mcp && token ? { preguntar: { token } } : {}),
      ...(con?.extra?.length ? { mcpExtra: con.extra } : {}),
      ...(p.sesion ? { sesion: p.sesion } : {}), esfuerzo: p.esfuerzo, timeout: p.timeout ?? this.d.config.timeout, obs: p.obs,
    })
    return r.texto
  }

  async shutdown() {
    this.cerrado = true
    for (const h of [...this.vivos]) matar(h, false)
    const limite = Date.now() + 3000
    while (this.vivos.size > 0 && Date.now() < limite) await new Promise((r) => setTimeout(r, 50))
    for (const h of [...this.vivos]) matar(h, true)
  }

  // MARK: sesiones (sid de la app → id de OpenCode)

  private get archivoSesiones() { return path.join(this.dir, 'sesiones.json') }
  private mapa(): Record<string, string> {
    if (!this.sesiones) {
      try { const o = JSON.parse(fs.readFileSync(this.archivoSesiones, 'utf8')); this.sesiones = esObjeto(o) ? o as Record<string, string> : {} } catch { this.sesiones = {} }
    }
    return this.sesiones
  }
  private anotarSesion(sid: string, id: string) {
    const m = this.mapa()
    m[sid] = id
    const claves = Object.keys(m)
    if (claves.length > 5000) for (const k of claves.slice(0, claves.length - 5000)) delete m[k]
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      const tmp = this.archivoSesiones + '.' + randomUUID().slice(0, 8)
      fs.writeFileSync(tmp, JSON.stringify(m))
      fs.renameSync(tmp, this.archivoSesiones)
    } catch {}
  }

  // MARK: una corrida

  private catalogo?: { t: number; modelos: Map<string, InfoModelo> }

  /** Los modelos de OpenRouter con su precio y ventana (su lista pública, en caché 12 h): sin esto OpenCode no sabe cuánto
   *  cuesta cada corrida (el costo de la oficina queda en 0) ni cuándo compactar. Con otro proveedor, undefined. */
  async catalogoModelos(): Promise<Map<string, InfoModelo> | undefined> {
    if (this.pref.proveedor !== 'openrouter') return undefined
    return this.catalogoOpenRouter()
  }

  /** La lista pública de OpenRouter, sea cual sea el proveedor elegido (no pide clave): la usa la calculadora de Uso
   *  para comparar precios aunque los agentes corran con Claude Code u otro proveedor. */
  async catalogoOpenRouter(): Promise<Map<string, InfoModelo> | undefined> {
    if (!this.catalogo || Date.now() - this.catalogo.t > 12 * 3600_000) {
      try {
        const r = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(8000) })
        const o = await r.json() as { data?: { id: string; name?: string; created?: number; context_length?: number; pricing?: Record<string, string>; supported_parameters?: string[] }[] }
        const modelos = new Map<string, InfoModelo>()
        const m = (v: string | undefined) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n * 1e6 : undefined }
        for (const x of o.data ?? []) {
          const p = x.pricing ?? {}
          const input = m(p.prompt), output = m(p.completion)
          modelos.set(x.id, {
            ...(x.name ? { nombre: x.name } : {}), ...(x.created ? { creado: x.created } : {}), herramientas: (x.supported_parameters ?? []).includes('tools'),
            ...(input !== undefined && output !== undefined ? { costo: { input, output, ...(m(p.input_cache_read) !== undefined ? { cache_read: m(p.input_cache_read)! } : {}), ...(m(p.input_cache_write) !== undefined ? { cache_write: m(p.input_cache_write)! } : {}) } } : {}),
            ...(x.context_length ? { contexto: x.context_length } : {}),
          })
        }
        this.catalogo = { t: Date.now(), modelos }
      } catch (e) {
        this.d.log.warn(`opencode: no pude leer los precios de OpenRouter (${e instanceof Error ? e.message : e})`)
        return undefined
      }
    }
    return this.catalogo.modelos
  }

  /** Los tres niveles con su modelo, precio y ventana (para Ajustes y las etiquetas de la app). */
  async niveles(): Promise<{ nivel: NivelModelo; modelo: string; precio?: { entrada: number; salida: number }; contexto?: number; nombre?: string }[]> {
    const cat = await this.catalogoModelos()
    return nivelesModelo.map((nivel) => {
      const modelo = this.pref.modelos[nivel]
      const i = cat?.get(modelo)
      return { nivel, modelo, ...(i?.costo ? { precio: { entrada: i.costo.input, salida: i.costo.output } } : {}), ...(i?.contexto ? { contexto: i.contexto } : {}), ...(i?.nombre ? { nombre: i.nombre } : {}) }
    })
  }

  /** Configuración de OpenCode para una corrida. */
  configuracion(t: Turno, cat?: Map<string, InfoModelo>): Obj {
    const pref = this.pref
    const proveedor = pref.proveedor === 'openrouter'
      ? { npm: '@ai-sdk/openai-compatible', name: 'OpenRouter', options: { baseURL: 'https://openrouter.ai/api/v1', apiKey: '{env:HQ_CLAVE_PROVEEDOR}' } }
      : { npm: '@ai-sdk/openai-compatible', name: 'Proveedor', options: { baseURL: pref.url, apiKey: '{env:HQ_CLAVE_PROVEEDOR}' } }
    // los tres niveles van declarados; la corrida usa el suyo (y los títulos de OpenCode, el más barato)
    const models: Obj = {}
    for (const id of new Set(Object.values(pref.modelos))) {
      const info = cat?.get(id)
      models[id] = {
        name: id, tool_call: true, reasoning: true, attachment: true, modalities: { input: ['text', 'image'], output: ['text'] },
        limit: { context: info?.contexto ?? 200000, output: 16000 }, ...(info?.costo ? { cost: info.costo } : {}),
      }
    }
    const agente: Obj = { mode: 'primary', prompt: t.prompt, permission: t.permiso }
    if (t.sinHerramientas) agente.tools = { '*': false }
    return {
      autoupdate: false, share: 'disabled', snapshot: false, lsp: false, formatter: false,
      provider: { hq: { ...proveedor, models } },
      model: `hq/${pref.modelos[t.nivel]}`, small_model: `hq/${pref.modelos.rapido}`,
      compaction: { auto: true },
      // las skills de la oficina (las propias de cada agente): OpenCode lee `.claude/skills` del proyecto
      skills: { paths: ['.claude/skills'] },
      mcp: configMCPOpenCode(t.mcp, t.mcpExtra),
      agent: { [t.agente]: agente },
    }
  }

  private async turno(t: Turno): Promise<RespuestaChat> {
    if (this.cerrado) throw new ClaudeError('cerrando')
    if (t.cancelacion?.cancelado) throw new ClaudeError('cancelado')
    const bin = this.binario
    if (!bin) throw new ClaudeError('claude', this.estado().falta ?? 'No encontré OpenCode.')
    const casa = path.join(this.dir, 'casa')
    fs.mkdirSync(casa, { recursive: true })
    // el entorno de la persona (los comandos de Bash lo necesitan: HOME, PATH, git…), pero OpenCode aislado: su
    // configuración, credenciales y caché en la carpeta de la app, y nada del ~/.claude ni del proyecto
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(this.d.env ?? process.env)) if (v !== undefined && !k.startsWith('OPENCODE_') && !k.startsWith('XDG_')) env[k] = v
    Object.assign(env, {
      XDG_CONFIG_HOME: path.join(casa, 'config'), XDG_CACHE_HOME: path.join(casa, 'cache'),
      // las sesiones quedan acá: se retoman desde otro proceso
      XDG_DATA_HOME: path.join(this.dir, 'datos'), XDG_STATE_HOME: path.join(this.dir, 'estado'),
      OPENCODE_CONFIG_CONTENT: JSON.stringify(this.configuracion(t, await this.catalogoModelos())),
      OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1', OPENCODE_DISABLE_AUTOUPDATE: '1',
      OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_DEFAULT_PLUGINS: '1', OPENCODE_DISABLE_LSP_DOWNLOAD: '1',
      HQ_CLAVE_PROVEEDOR: this.d.clave() ?? '',
    })
    delete env[variableTokenMCP]
    if (t.mcp) env[variableTokenMCP] = t.mcp.token
    for (const x of t.mcpExtra ?? []) { delete env[x.variable]; if (x.valor) env[x.variable] = x.valor }
    // el servidor de OpenCode y el `hq` están en loopback: que un proxy de la persona no se meta
    if (env.HTTPS_PROXY || env.HTTP_PROXY) env.NO_PROXY = [env.NO_PROXY, '127.0.0.1', 'localhost'].filter(Boolean).join(',')

    const puerto = await puertoLibre()
    let hijo: ChildProcess | undefined
    let salida = ''
    const arrancar = async () => {
      hijo = spawn(bin, ['serve', '--port', String(puerto), '--hostname', '127.0.0.1', '--pure'], { cwd: t.carpeta, env, stdio: ['ignore', 'pipe', 'pipe'], detached: !esWindows, windowsHide: true })
      this.vivos.add(hijo)
      hijo.once('exit', () => { if (hijo) this.vivos.delete(hijo) })
      hijo.stderr!.on('data', (d: Buffer) => { salida = (salida + d.toString('utf8')).slice(-4000) })
      return new Promise<string>((resolve, reject) => {
        const tm = setTimeout(() => reject(new ClaudeError('no_ejecuta', 'OpenCode no arrancó en 60 s. ' + salida.slice(-300))), 60_000)
        let o = ''
        hijo!.stdout!.on('data', (d: Buffer) => {
          o += d.toString('utf8')
          const m = /https?:\/\/127\.0\.0\.1:\d+/.exec(o)
          if (m) { clearTimeout(tm); resolve(m[0]) }
        })
        hijo!.once('error', (e) => { clearTimeout(tm); reject(new ClaudeError('no_ejecuta', e.message)) })
        hijo!.once('exit', (c) => { clearTimeout(tm); reject(new ClaudeError('no_ejecuta', `OpenCode salió (${c}). ${salida.slice(-300)}`)) })
      })
    }
    const turnoArranque = this.arranque.then(arrancar, arrancar)
    this.arranque = turnoArranque.catch(() => undefined)
    const ctrl = new AbortController()
    let timer: NodeJS.Timeout | undefined
    try {
      const url = await turnoArranque
      const q = '?directory=' + encodeURIComponent(t.carpeta)
      const api = async (metodo: string, ruta: string, cuerpo?: unknown) => {
        const r = await fetch(url + ruta + q, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), signal: ctrl.signal })
        const tx = await r.text()
        if (!r.ok) throw new ClaudeError('claude', `OpenCode respondió ${r.status}: ${tx.slice(0, 300)}`)
        return tx ? JSON.parse(tx) as unknown : undefined
      }
      // sesión: la de la app si ya existe en OpenCode; si no, una nueva
      let id = t.sesion ? this.mapa()[t.sesion.sid] : undefined
      if (id) {
        try { await api('GET', `/session/${id}`) } catch { id = undefined }
      }
      if (!id) {
        const s = await api('POST', '/session', { title: t.sesion?.sid ?? 'corrida' }) as { id: string }
        id = s.id
        if (t.sesion) this.anotarSesion(t.sesion.sid, id)
      }
      const sesionId = id
      this.d.log.info(`opencode: corrida agente=${t.agente} nivel=${t.nivel} modelo=${this.pref.modelos[t.nivel]}`)
      t.obs?.({ tipo: 'inicio', sesion: t.sesion?.sid ?? sesionId })
      const denegados: Denegacion[] = []
      const raiz = raizProyecto(t.carpeta)
      const ev = this.escuchar(url, q, sesionId, ctrl.signal, t, denegados, raiz, api)
      // cancelar y vencer: abortar en OpenCode y cortar
      const cortar = () => { void api('POST', `/session/${sesionId}/abort`).catch(() => {}) }
      t.cancelacion?.atar(cortar)
      let vencido = false
      timer = setTimeout(() => { vencido = true; cortar() }, t.timeout * 1000)
      timer.unref?.()
      const r = await api('POST', `/session/${sesionId}/message`, {
        agent: t.agente, model: { providerID: 'hq', modelID: this.pref.modelos[t.nivel] },
        ...(t.instrucciones ? { system: t.instrucciones } : {}), ...(t.esfuerzo ? { variant: t.esfuerzo } : {}),
        parts: [{ type: 'text', text: t.mensaje }],
      }) as { info: { error?: { name?: string; data?: { message?: string } }; cost?: number; tokens?: { input: number; output: number; reasoning: number; cache: { read: number; write: number } } }; parts: { type: string; text?: string }[] }
      await ev.final(500)
      if (t.cancelacion?.cancelado) throw new ClaudeError('cancelado')
      if (vencido) throw new ClaudeError('timeout')
      const tk = r.info.tokens
      // la ventana del modelo (para el chip de contexto de la charla): la de OpenRouter, si se sabe
      const idModelo = this.pref.modelos[t.nivel]
      const ventana = (await this.catalogoModelos())?.get(idModelo)?.contexto
      t.obs?.({ tipo: 'resultado', costo: r.info.cost, error: r.info.error !== undefined, ...(tk ? { tokens: { entrada: tk.input, cacheLeida: tk.cache.read, cacheEscrita: tk.cache.write, salida: tk.output } } : {}), ...(ventana ? { ventanas: { [idModelo]: ventana } } : {}) })
      const texto = r.parts.filter((x) => x.type === 'text').map((x) => x.text ?? '').join('').trim()
      if (r.info.error && r.info.error.name !== 'MessageAbortedError') {
        const m = r.info.error.data?.message ?? r.info.error.name ?? 'error'
        if (texto === '') throw new ClaudeError(/auth|401|api key/i.test(m) ? 'claude' : 'claude', `El proveedor respondió con un error: ${m}`)
      }
      return { texto, denegados }
    } catch (e) {
      if (t.cancelacion?.cancelado) throw new ClaudeError('cancelado')
      if (this.cerrado) throw new ClaudeError('cerrando')
      if (e instanceof ClaudeError) throw e
      throw new ClaudeError('no_ejecuta', e instanceof Error ? e.message : String(e))
    } finally {
      clearTimeout(timer)
      ctrl.abort()
      if (hijo) {
        const h = hijo
        matar(h, false)
        setTimeout(() => { if (this.vivos.has(h)) matar(h, true) }, 3000).unref()
      }
    }
  }

  /** Eventos de la sesión: permisos (tarjeta o rechazo anotado) y la oficina en vivo. */
  private escuchar(url: string, q: string, sesion: string, signal: AbortSignal, t: Turno, denegados: Denegacion[], raiz: string, api: (m: string, r: string, c?: unknown) => Promise<unknown>) {
    const vistos = new Set<string>()
    let ultimo = Date.now()
    const pendientes: Promise<unknown>[] = []
    const emitir = (e: EventoClaude) => t.obs?.(e)
    const atender = async (e: { type: string; properties: Obj }) => {
      const pr = e.properties
      if (e.type === 'permission.asked') {
        if (pr.sessionID !== sesion) return
        const id = String(pr.id)
        pendientes.push(this.responder(id, pr as { permission: string; patterns?: string[]; metadata?: Obj }, t, denegados, raiz, api))
        return
      }
      if (e.type === 'message.part.updated') {
        const part = esObjeto(pr.part) ? pr.part : {}
        if (part.sessionID !== sesion) return
        const st = esObjeto(part.state) ? part.state : {}
        if (part.type === 'tool') {
          const nombre = nombreClaude(String(part.tool))
          const input = esObjeto(st.input) ? st.input : {}
          const parcheadas = part.tool === 'apply_patch' ? rutasParche(input.patchText ?? input.patch) : []
          const archivo = typeof input.filePath === 'string' ? input.filePath : parcheadas[0]
          const claudeInput: Obj = { ...input, ...(archivo !== undefined ? { file_path: archivo } : {}) }
          const clave = `${part.id}:${st.status}`
          if (vistos.has(clave)) return
          vistos.add(clave)
          if (st.status === 'running' || (st.status === 'completed' && !vistos.has(`${part.id}:running`)) || (st.status === 'error' && !vistos.has(`${part.id}:running`))) {
            if (!vistos.has(`${part.id}:anunciada`)) {
              vistos.add(`${part.id}:anunciada`)
              const her: EventoClaude = { tipo: 'herramienta', nombre, objetivo: objetivo(claudeInput) }
              const det = detalleHerramienta(nombre, claudeInput)
              if (det !== undefined) her.detalle = det
              her.id = String(part.id)
              const plan = planDe(nombre, input)
              if (plan) her.plan = plan
              emitir(her)
            }
          }
          if (st.status === 'completed') {
            const sal = salidaDe(st.output)
            emitir(sal ? { tipo: 'herramientaFin', id: String(part.id), error: false, salida: sal } : { tipo: 'herramientaFin', id: String(part.id), error: false })
          }
          else if (st.status === 'error') {
            const m = motivoError(typeof st.error === 'string' ? st.error : '')
            emitir(m ? { tipo: 'herramientaFin', id: String(part.id), error: true, motivo: m } : { tipo: 'herramientaFin', id: String(part.id), error: true })
          }
          if (st.status === 'completed') {
            const rutas = part.tool === 'apply_patch' ? parcheadas : (part.tool === 'write' || part.tool === 'edit') && typeof input.filePath === 'string' ? [input.filePath] : []
            for (const r of rutas) emitir({ tipo: 'archivo', ruta: path.resolve(t.carpeta, r) })
          }
          return
        }
        if (part.type === 'reasoning' && !vistos.has(`${part.id}:r`)) { vistos.add(`${part.id}:r`); emitir({ tipo: 'pensando' }); return }
        if (part.type === 'text' && esObjeto(part.time) && part.time.end !== undefined && !vistos.has(`${part.id}:t`)) {
          vistos.add(`${part.id}:t`)
          const tx = typeof part.text === 'string' ? part.text : ''
          emitir(tx !== '' ? { tipo: 'texto', contenido: tx } : { tipo: 'texto' })
        }
        return
      }
      if (e.type === 'message.updated') {
        const info = esObjeto(pr.info) ? pr.info : {}
        if (info.sessionID !== sesion || info.role !== 'assistant') return
        const tk = esObjeto(info.tokens) ? info.tokens : undefined
        const cache = tk && esObjeto(tk.cache) ? tk.cache : {}
        const usados = tk ? Number(tk.input ?? 0) + Number(cache.read ?? 0) + Number(cache.write ?? 0) : 0
        if (usados > 0) emitir({ tipo: 'contexto', usados, modelo: typeof info.modelID === 'string' ? info.modelID : undefined })
      }
    }
    const lazo = (async () => {
      try {
        const r = await fetch(url + '/event' + q, { signal })
        if (!r.body) return
        const dec = new TextDecoder()
        let buf = ''
        for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
          buf += dec.decode(chunk, { stream: true })
          let i: number
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const bloque = buf.slice(0, i)
            buf = buf.slice(i + 2)
            const dato = bloque.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')
            if (!dato) continue
            ultimo = Date.now()
            try {
              const e = JSON.parse(dato) as { type: string; properties: Obj }
              if (e && typeof e.type === 'string' && esObjeto(e.properties)) await atender(e)
            } catch {}
          }
        }
      } catch {}
    })()
    return {
      lazo,
      /** Espera a que lleguen los últimos eventos (hasta `ms` de silencio) y a que se respondan los permisos. */
      final: async (ms: number) => {
        const tope = Date.now() + 3000
        while (Date.now() - ultimo < ms && Date.now() < tope) await new Promise((r) => setTimeout(r, 50))
        await Promise.allSettled(pendientes)
      },
    }
  }

  /** Un pedido de permiso: con la persona presente, la tarjeta; sin ella, se rechaza y se anota. */
  private async responder(id: string, pr: { permission: string; patterns?: string[]; metadata?: Obj }, t: Turno, denegados: Denegacion[], raiz: string, api: (m: string, r: string, c?: unknown) => Promise<unknown>) {
    const { herramienta, input } = pedidoClaude(pr, t.carpeta, raiz)
    let reply: 'once' | 'always' | 'reject' = 'reject'
    let mensaje = 'No tenés permiso para esto en esta corrida. No lo intentes de otra forma: seguí sin eso o avisá qué necesitás.'
    const ps = t.preguntar ? this.d.permisos?.() : undefined
    const identidad = t.preguntar ? ps?.identidad?.(t.preguntar.token) : undefined
    if (t.preguntar && ps?.vivos && identidad) {
      const d = await ps.vivos.pedir({ token: t.preguntar.token, identidad, herramienta, input })
      this.d.log.info(`permiso (opencode) agente=${identidad.agente} herramienta=${herramienta} decision=${d ?? 'sin respuesta'}`)
      // «Siempre» lo guarda la app en el agente (vale desde la próxima corrida); en esta, para todo el proceso
      reply = d === 'una_vez' ? 'once' : d === 'siempre' ? 'always' : 'reject'
      mensaje = d === 'rechazar' ? 'La persona no dio permiso para esto. No lo intentes de otra forma: seguí sin eso o preguntale.'
        : 'Nadie respondió el pedido de permiso a tiempo. No lo intentes de otra forma: seguí sin eso o avisá qué necesitás.'
    } else {
      denegados.push({ herramienta, input })
    }
    try {
      await api('POST', `/permission/${id}/reply`, { reply, ...(reply === 'reject' ? { message: mensaje } : {}) })
    } catch {}
  }
}

/** Terminar (o matar) el proceso y lo que lanzó. */
function matar(h: ChildProcess, forzar: boolean) {
  if (h.pid === undefined || h.exitCode !== null) return
  if (esWindows) {
    spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(h.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    return
  }
  try { process.kill(-h.pid, forzar ? 'SIGKILL' : 'SIGTERM') } catch { try { h.kill(forzar ? 'SIGKILL' : 'SIGTERM') } catch {} }
}

/** Un puerto libre de loopback (OpenCode con `--port 0` igual escucha en 4096). */
function puertoLibre(): Promise<number> {
  return import('node:net').then(({ createServer }) => new Promise<number>((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const a = s.address()
      const p = typeof a === 'object' && a ? a.port : 0
      s.close(() => resolve(p))
    })
  }))
}

