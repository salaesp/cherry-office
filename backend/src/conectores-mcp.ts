// Conectores MCP agregados (Ajustes › Conectores › «De la oficina»): servidores MCP remotos que la persona suma con su URL y,
// si hace falta, una clave o token. A diferencia de los de claude.ai andan con cualquier motor: la app los pasa a cada
// corrida (Claude Code: `--mcp-config`; OpenCode: `mcp` de su configuración) solo cuando el agente tiene alguna de sus
// herramientas permitidas.
//
// - Se guardan en `<datosDir>/conectores-mcp.json` (carpeta vedada a los agentes), con la clave cifrada con la misma clave
//   del llavero que los secretos. Ninguna respuesta la devuelve; a la corrida le llega por una variable de entorno.
// - Al agregarlo (y con «Probar») se le pide la lista de herramientas (`initialize` + `tools/list`, HTTP «streamable» con
//   respuestas JSON o SSE). Cada herramienta es de leer o de actuar según su anotación `readOnlyHint` (o, sin ella, por el
//   nombre, como los de claude.ai). Las de actuar pasan, como siempre, por `proponer_accion` y la aprobación de la persona.
// - Entran al mismo catálogo que los de claude.ai (`catalogoCompleto`) con `origen: "mcp"` y nombre `ofi_<id>`: la tabla
//   por agente, «todos usan todos», lo que habilita la oficina y las acciones los tratan igual.
// - Si el servidor pide iniciar sesión (OAuth) en vez de una clave, conectores-mcp-oauth.ts hace el inicio de sesión; los
//   tokens se guardan cifrados igual que una clave y el de acceso llega a la corrida como `Authorization: Bearer …`.
import fs from 'node:fs'
import path from 'node:path'
import { descubrir, LimitesOAuth, OAuthPuro, pedirTokens, registrar, VueltaLocal, type Cliente, type Descubierto, type MetodoCliente, type Tokens } from './conectores-mcp-oauth.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, objeto, objetoOpcional, type Obj } from './json.js'
import { clasificarHerramienta, type ConexionMCP, type ServidorConector } from './permisos.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { SecretosPuros, type HostSecretos } from './secretos.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { largo, prefijo } from './validar.js'

export type TipoHerramienta = 'leer' | 'actuar'
export type HerramientaMCPAgregada = { nombre: string; tipo: TipoHerramienta; descripcion?: string }
export type ServidorMCPAgregado = {
  id: string
  nombre: string
  url: string
  /** Encabezado donde va la clave: `Authorization` (con «Bearer ») u otro (la clave sola). */
  encabezado: string
  /** `v1:…` cifrada con la clave del llavero, o `claro:…` sin ella. */
  clave?: string
  herramientas: HerramientaMCPAgregada[]
  /** `oauth` = se entra iniciando sesión (sin clave). */
  auth?: 'oauth'
  oauth?: SesionOAuth
  estado: 'ok' | 'error' | 'sin_probar' | 'sin_sesion'
  error?: string
  probado?: number
  creado: number
}
/** Lo guardado del inicio de sesión: secretos (`secreto`, `acceso`, `renovar`) cifrados como la clave. */
export type SesionOAuth = {
  d?: Descubierto
  cliente?: { id: string; secreto?: string; metodo: MetodoCliente; redireccion: string }
  acceso?: string
  renovar?: string
  vence?: number
  alcance?: string
}
type Archivo = { version: 1; servidores: ServidorMCPAgregado[] }
type Pendiente = { id: string; verificador: string; redireccion: string; vence: number }
export type FaseSesion = { fase: 'esperando' | 'ok' | 'error'; mensaje?: string }

export const LimitesMCP = {
  maxServidores: 20,
  maxHerramientas: 200,
  maxNombre: 40,
  maxDescripcion: 300,
  timeoutMs: 20_000,
  /** Prefijo del nombre del servidor en las corridas: herramientas `mcp__ofi_<id>__<nombre>` (OpenCode: `ofi_<id>_<nombre>`). */
  prefijoServidor: 'ofi_',
}

// MARK: - lógica pura

export const MCPAgregadosPuro = {
  /** «Mi Notion» → «minotion»: letras y números (sin `_`, así OpenCode separa servidor y herramienta sin dudas). */
  id(nombre: string, usados: Set<string>): string {
    const base = nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'mcp'
    let id = base
    for (let i = 2; usados.has(id); i++) id = base + i
    return id
  },
  /** https, o http solo a esta misma compu (un servidor local). */
  urlValida(u: string): boolean {
    let x: URL
    try { x = new URL(u) } catch { return false }
    if (x.username || x.password) return false
    if (x.protocol === 'https:') return true
    return x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)
  },
  encabezadoValido: (h: string) => /^[A-Za-z][A-Za-z0-9-]{0,39}$/.test(h),
  nombreHerramientaValido: (n: string) => /^[A-Za-z0-9_-]{1,64}$/.test(n),
  /** Leer si la herramienta se declara de solo lectura; actuar si dice que cambia o borra algo; si no dice, por el nombre. */
  tipo(t: Obj): TipoHerramienta {
    const a = esObjeto(t.annotations) ? t.annotations : {}
    if (a.readOnlyHint === true) return 'leer'
    if (a.readOnlyHint === false || a.destructiveHint === true) return 'actuar'
    return clasificarHerramienta(String(t.name ?? ''))
  },
  /** Las herramientas de una respuesta de `tools/list` (sin las de nombre raro: no se podrían permitir ni vedar). */
  herramientas(lista: unknown[]): HerramientaMCPAgregada[] {
    const out: HerramientaMCPAgregada[] = []
    for (const t of lista) {
      if (!esObjeto(t) || typeof t.name !== 'string' || !MCPAgregadosPuro.nombreHerramientaValido(t.name)) continue
      if (out.some((x) => x.nombre === t.name)) continue
      const d = typeof t.description === 'string' ? t.description.replace(/\s+/g, ' ').trim() : ''
      out.push({ nombre: t.name, tipo: MCPAgregadosPuro.tipo(t), ...(d ? { descripcion: largo(d) > LimitesMCP.maxDescripcion ? prefijo(d, LimitesMCP.maxDescripcion - 1) + '…' : d } : {}) })
      if (out.length >= LimitesMCP.maxHerramientas) break
    }
    return out
  },
  /** Los mensajes JSON-RPC de una respuesta: JSON suelto o eventos SSE (`data: …`). */
  mensajes(texto: string, tipo: string): Obj[] {
    const out: Obj[] = []
    const sumar = (s: string) => { try { const j = JSON.parse(s) as unknown; for (const x of Array.isArray(j) ? j : [j]) if (esObjeto(x)) out.push(x) } catch {} }
    if (tipo.includes('text/event-stream')) {
      let datos: string[] = []
      for (const l of texto.split(/\r?\n/)) {
        if (l === '') { if (datos.length) sumar(datos.join('\n')); datos = [] }
        else if (l.startsWith('data:')) datos.push(l.slice(5).replace(/^ /, ''))
      }
      if (datos.length) sumar(datos.join('\n'))
    } else if (texto.trim() !== '') sumar(texto)
    return out
  },
  nombreServidor: (id: string) => LimitesMCP.prefijoServidor + id,
  prefijo: (id: string) => 'mcp__' + LimitesMCP.prefijoServidor + id,
  variable: (id: string) => 'HQ_MCP_OFI_' + id.toUpperCase(),
}

/** Lo guardado del inicio de sesión, validado (lo que no cierra se descarta: habrá que volver a iniciarla). */
function leerSesion(x: unknown): SesionOAuth {
  if (!esObjeto(x)) return {}
  const o: SesionOAuth = {}
  const d = x.d
  if (esObjeto(d) && OAuthPuro.urlSegura(d.autorizacion) && OAuthPuro.urlSegura(d.token) && typeof d.recurso === 'string') {
    o.d = {
      autorizacion: d.autorizacion, token: d.token, recurso: d.recurso, ...(OAuthPuro.urlSegura(d.registro) ? { registro: d.registro } : {}),
      ...(typeof d.alcance === 'string' ? { alcance: d.alcance } : {}),
      ...(Array.isArray(d.metodos) ? { metodos: d.metodos.filter((m): m is string => typeof m === 'string') } : {}),
    }
  }
  const c = x.cliente
  if (esObjeto(c) && typeof c.id === 'string' && typeof c.redireccion === 'string' && (c.metodo === 'none' || c.metodo === 'client_secret_post' || c.metodo === 'client_secret_basic')) {
    o.cliente = { id: c.id, metodo: c.metodo, redireccion: c.redireccion, ...(typeof c.secreto === 'string' ? { secreto: c.secreto } : {}) }
  }
  if (typeof x.acceso === 'string') o.acceso = x.acceso
  if (typeof x.renovar === 'string') o.renovar = x.renovar
  if (typeof x.vence === 'number') o.vence = x.vence
  if (typeof x.alcance === 'string') o.alcance = x.alcance
  return o
}

// MARK: - cliente MCP (lo justo para listar herramientas)

export type ResultadoPrueba = { ok: true; herramientas: HerramientaMCPAgregada[]; servidor?: string } | { ok: false; estado: number; mensaje: string }

export async function listarHerramientas(url: string, encabezados: Record<string, string>, hacerFetch: typeof fetch = fetch): Promise<ResultadoPrueba> {
  let sesion: string | undefined
  let version = '2025-06-18'
  let id = 0
  const pedir = async (metodo: string, params: Obj | undefined, notificacion = false): Promise<{ estado: number; mensajes: Obj[] }> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...encabezados }
    if (sesion) h['Mcp-Session-Id'] = sesion
    if (metodo !== 'initialize') h['MCP-Protocol-Version'] = version
    const cuerpo: Obj = { jsonrpc: '2.0', method: metodo, ...(params ? { params } : {}) }
    if (!notificacion) cuerpo.id = ++id
    const r = await hacerFetch(url, { method: 'POST', headers: h, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(LimitesMCP.timeoutMs) })
    const s = r.headers.get('mcp-session-id')
    if (s) sesion = s
    const tx = await r.text()
    return { estado: r.status, mensajes: r.ok ? MCPAgregadosPuro.mensajes(tx, r.headers.get('content-type') ?? '') : [] }
  }
  const respuesta = (m: Obj[], i: number) => m.find((x) => x.id === i)
  const fallo = (estado: number): ResultadoPrueba => ({
    ok: false, estado,
    mensaje: estado === 401 || estado === 403 ? 'El servidor rechazó la clave.'
      : estado === 404 ? 'En esa dirección no hay un servidor MCP (respondió 404). Revisá la URL.'
      : `El servidor respondió ${estado}.`,
  })
  try {
    const ini = await pedir('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'oficina', version: '1' } })
    if (ini.estado < 200 || ini.estado >= 300) return fallo(ini.estado)
    const ri = respuesta(ini.mensajes, id)
    if (!ri) return { ok: false, estado: ini.estado, mensaje: 'Respondió, pero no como un servidor MCP. Revisá la URL (suele terminar en /mcp).' }
    if (esObjeto(ri.error)) return { ok: false, estado: ini.estado, mensaje: 'El servidor no aceptó la conexión: ' + prefijo(String(ri.error.message ?? ''), 160) }
    const res = esObjeto(ri.result) ? ri.result : {}
    if (typeof res.protocolVersion === 'string') version = res.protocolVersion
    const servidor = esObjeto(res.serverInfo) && typeof res.serverInfo.name === 'string' ? prefijo(res.serverInfo.name, 80) : undefined
    await pedir('notifications/initialized', undefined, true).catch(() => undefined)
    const crudas: unknown[] = []
    let cursor: string | undefined
    for (let pagina = 0; pagina < 10; pagina++) {
      const tl = await pedir('tools/list', cursor ? { cursor } : {})
      if (tl.estado < 200 || tl.estado >= 300) return fallo(tl.estado)
      const rt = respuesta(tl.mensajes, id)
      if (!rt || !esObjeto(rt.result)) return { ok: false, estado: tl.estado, mensaje: 'No pude leer la lista de herramientas del servidor.' }
      if (Array.isArray(rt.result.tools)) crudas.push(...rt.result.tools)
      cursor = typeof rt.result.nextCursor === 'string' && rt.result.nextCursor !== '' ? rt.result.nextCursor : undefined
      if (!cursor || crudas.length >= LimitesMCP.maxHerramientas) break
    }
    return { ok: true, herramientas: MCPAgregadosPuro.herramientas(crudas), ...(servidor ? { servidor } : {}) }
  } catch (e) {
    const m = e instanceof Error ? (e.name === 'TimeoutError' ? 'no respondió en 20 s' : e.message) : String(e)
    return { ok: false, estado: 0, mensaje: 'No pude conectarme: ' + prefijo(m, 160) }
  }
}

// MARK: - servicio

/** Los servidores de un `conectores-mcp.json` (o de lo que trae una mudanza), sin lo que no tenga forma válida. */
function leerServidores(o: unknown): ServidorMCPAgregado[] {
  if (!esObjeto(o) || !Array.isArray(o.servidores)) return []
  const out: ServidorMCPAgregado[] = []
  for (const x of o.servidores) {
    if (!esObjeto(x) || typeof x.id !== 'string' || !/^[a-z0-9]{1,30}$/.test(x.id) || typeof x.url !== 'string' || typeof x.nombre !== 'string') continue
    out.push({
      id: x.id, nombre: x.nombre, url: x.url,
      encabezado: typeof x.encabezado === 'string' && MCPAgregadosPuro.encabezadoValido(x.encabezado) ? x.encabezado : 'Authorization',
      ...(typeof x.clave === 'string' ? { clave: x.clave } : {}),
      herramientas: Array.isArray(x.herramientas) ? x.herramientas.filter((t): t is HerramientaMCPAgregada => esObjeto(t) && typeof t.nombre === 'string'
        && MCPAgregadosPuro.nombreHerramientaValido(t.nombre) && (t.tipo === 'leer' || t.tipo === 'actuar')) : [],
      ...(x.auth === 'oauth' ? { auth: 'oauth' as const, oauth: leerSesion(x.oauth) } : {}),
      estado: x.estado === 'ok' || x.estado === 'error' || x.estado === 'sin_sesion' ? x.estado : 'sin_probar',
      ...(typeof x.error === 'string' ? { error: x.error } : {}),
      ...(typeof x.probado === 'number' ? { probado: x.probado } : {}),
      creado: typeof x.creado === 'number' ? x.creado : 0,
    })
  }
  return out
}

/** Pasa los secretos de un servidor de una clave a otra (`undefined` = `claro:`). Lo que no se puede descifrar se saca:
 *  sin clave el servidor queda con error y sin sesión queda «sin_sesion», como si nunca la hubiera tenido. */
function recifrar(sv: ServidorMCPAgregado, de: string | undefined, a: string | undefined): ServidorMCPAgregado {
  const pasar = (x: string | undefined) => {
    if (x === undefined) return undefined
    const v = SecretosPuros.descifrar(x, de)
    return v === undefined ? undefined : SecretosPuros.cifrar(v, a)
  }
  const out: ServidorMCPAgregado = { ...sv }
  delete out.clave
  if (sv.clave !== undefined) {
    const c = pasar(sv.clave)
    if (c !== undefined) out.clave = c
    else { out.estado = 'error'; out.error = 'No pude traer la clave: volvé a cargarla.' }
  }
  if (sv.oauth) {
    const o: SesionOAuth = { ...sv.oauth }
    delete o.acceso; delete o.renovar
    if (sv.oauth.cliente) {
      const cl = { ...sv.oauth.cliente }
      delete cl.secreto
      const sec = pasar(sv.oauth.cliente.secreto)
      if (sec !== undefined) cl.secreto = sec
      o.cliente = cl
    }
    const acc = pasar(sv.oauth.acceso), ren = pasar(sv.oauth.renovar)
    if (acc !== undefined) o.acceso = acc
    if (ren !== undefined) o.renovar = ren
    if (sv.oauth.acceso !== undefined && acc === undefined) { delete o.renovar; delete o.vence; out.estado = 'sin_sesion' }
    out.oauth = o
  }
  return out
}

export class ServicioMCPAgregados {
  readonly archivo: string
  /** Las pruebas lo reemplazan. */
  hacerFetch: typeof fetch

  /** Inicios de sesión esperando la vuelta del navegador, por `state` (de un solo uso). */
  private readonly pendientes = new Map<string, Pendiente>()
  /** Cómo va el último inicio de sesión de cada servidor (la interfaz lo consulta mientras espera). */
  private readonly fases = new Map<string, FaseSesion>()
  /** Renovaciones en curso: una sola por servidor (el token de renovación puede cambiar en cada una). */
  private readonly renovando = new Map<string, Promise<void>>()
  /** La vuelta en la app de escritorio (127.0.0.1). */
  readonly vueltaLocal = new VueltaLocal(async (q) => this.vuelta(Object.fromEntries(q)))

  constructor(private readonly s: Servicios, private readonly host: HostSecretos = {}) {
    this.archivo = path.join(s.config.datosDir, 'conectores-mcp.json')
    this.hacerFetch = host.fetch ?? fetch
  }

  private claveLlavero(): string | undefined {
    try { const k = this.host.clave?.(); return k && /^[0-9a-f]{64}$/.test(k) ? k : undefined } catch { return undefined }
  }

  lista(): ServidorMCPAgregado[] {
    try {
      return leerServidores(JSON.parse(fs.readFileSync(this.archivo, 'utf8')) as unknown)
    } catch { return [] }
  }

  /** Para la mudanza (mudanza.ts): los servidores con sus secretos en claro (`claro:…`), porque la clave del llavero es de
   *  esta compu. Solo para meterlos en el archivo de la mudanza, que va cifrado entero con la contraseña. */
  paraMudanza(): ServidorMCPAgregado[] {
    return this.lista().map((sv) => recifrar(sv, this.claveLlavero(), undefined))
  }

  /** Al importar una mudanza: los servidores que trajo, con sus secretos cifrados con el llavero de esta compu. Uno con el
   *  mismo id reemplaza al de acá (los agentes de la oficina que llega lo nombran por su id). Devuelve cuántos trajo. */
  traerDeMudanza(datos: unknown): number {
    const llegados = leerServidores(datos).map((sv) => recifrar(sv, undefined, this.claveLlavero()))
    if (llegados.length === 0) return 0
    const ids = new Set(llegados.map((x) => x.id))
    this.guardar([...this.lista().filter((x) => !ids.has(x.id)), ...llegados])
    return llegados.length
  }

  private guardar(l: ServidorMCPAgregado[]) {
    const a: Archivo = { version: 1, servidores: l }
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true })
    const tmp = this.archivo + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(a, null, 1), { mode: 0o600 })
    fs.renameSync(tmp, this.archivo)
    try { fs.chmodSync(this.archivo, 0o600) } catch {}
  }

  /** El valor del encabezado (con «Bearer » si va en Authorization), en claro: solo para una corrida o una prueba. */
  private valor(sv: ServidorMCPAgregado): string | undefined {
    if (sv.auth === 'oauth') {
      const a = sv.oauth?.acceso ? SecretosPuros.descifrar(sv.oauth.acceso, this.claveLlavero()) : undefined
      return a ? `Bearer ${a}` : undefined
    }
    if (!sv.clave) return undefined
    const k = SecretosPuros.descifrar(sv.clave, this.claveLlavero())
    if (k === undefined) return undefined
    return sv.encabezado.toLowerCase() === 'authorization' ? `Bearer ${k}` : k
  }

  private encabezados(sv: ServidorMCPAgregado): Record<string, string> {
    const v = this.valor(sv)
    return v ? { [this.encabezado(sv)]: v } : {}
  }

  private encabezado = (sv: ServidorMCPAgregado) => (sv.auth === 'oauth' ? 'Authorization' : sv.encabezado)

  /** Para el catálogo de conectores (permisos.ts): conectado si la última prueba anduvo. */
  catalogo(): ServidorConector[] {
    return this.lista().map((sv) => {
      const pref = MCPAgregadosPuro.prefijo(sv.id)
      const conexion: ConexionMCP = { url: sv.url, encabezado: this.encabezado(sv), variable: MCPAgregadosPuro.variable(sv.id), valor: () => this.valor(sv) }
      return {
        nombre: MCPAgregadosPuro.nombreServidor(sv.id), titulo: sv.nombre, origen: 'mcp' as const, prefijo: pref,
        estado: sv.estado === 'ok' ? 'connected' : sv.estado === 'error' ? 'failed' : sv.estado === 'sin_sesion' ? 'needs-auth' : 'pending',
        herramientas: sv.herramientas.map((t) => `${pref}__${t.nombre}`),
        tipos: Object.fromEntries(sv.herramientas.map((t) => [`${pref}__${t.nombre}`, t.tipo])),
        conexion,
      }
    })
  }

  vista(sv: ServidorMCPAgregado): Obj {
    const act = this.s.oficinas.activa()
    const nombre = MCPAgregadosPuro.nombreServidor(sv.id)
    const agentes = act ? act.oficina.agentes.filter((a) => (a.conectores ?? []).some((c) => c.servidor === nombre && (c.leer.length > 0 || c.actuar.length > 0))) : []
    return {
      id: sv.id, nombre: sv.nombre, servidor: nombre, url: sv.url, encabezado: this.encabezado(sv), conClave: !!sv.clave,
      legible: sv.auth === 'oauth' ? !sv.oauth?.acceso || this.valor(sv) !== undefined : !sv.clave || this.valor(sv) !== undefined,
      cifrada: sv.auth === 'oauth' ? !!sv.oauth?.acceso?.startsWith('v1:') : !!sv.clave && sv.clave.startsWith('v1:'),
      ...(sv.auth === 'oauth' ? { auth: 'oauth', sesion: sv.oauth?.acceso ? 'iniciada' : 'falta', ...(sv.oauth?.vence ? { vence: sv.oauth.vence } : {}), ...(sv.oauth?.renovar ? { renovable: true } : {}) } : {}),
      estado: sv.estado, ...(sv.error ? { error: sv.error } : {}), ...(sv.probado ? { probado: sv.probado } : {}),
      herramientas: sv.herramientas, agentes: agentes.map((a) => ({ id: a.id, nombre: a.nombre })),
    }
  }

  private aplicarPrueba(sv: ServidorMCPAgregado, p: ResultadoPrueba) {
    sv.probado = Math.floor(Date.now() / 1000)
    if (p.ok) { sv.estado = 'ok'; sv.herramientas = p.herramientas; delete sv.error }
    else if (sv.auth === 'oauth' && (p.estado === 401 || p.estado === 403)) { sv.estado = 'sin_sesion'; sv.error = 'La sesión venció o se cerró: volvé a iniciarla.' }
    else { sv.estado = 'error'; sv.error = p.mensaje }
  }

  private datos(b: Obj, actual?: ServidorMCPAgregado): { nombre: string; url: string; encabezado: string; clave?: string | null } {
    const nombre = b.nombre === undefined && actual ? actual.nombre : typeof b.nombre === 'string' ? b.nombre.replace(/\s+/g, ' ').trim() : ''
    if (nombre === '' || largo(nombre) > LimitesMCP.maxNombre) throw new ErrorAPI(400, `Ponele un nombre de hasta ${LimitesMCP.maxNombre} letras (por ejemplo «Notion»).`)
    const url = b.url === undefined && actual ? actual.url : typeof b.url === 'string' ? b.url.trim() : ''
    if (!MCPAgregadosPuro.urlValida(url)) throw new ErrorAPI(400, 'La dirección tiene que empezar con https:// (o ser un servidor de esta compu, http://localhost).')
    const encabezado = b.encabezado === undefined || b.encabezado === null || b.encabezado === '' ? (actual?.encabezado ?? 'Authorization') : String(b.encabezado).trim()
    if (!MCPAgregadosPuro.encabezadoValido(encabezado)) throw new ErrorAPI(400, 'El encabezado de la clave son letras, números y guiones (por ejemplo Authorization o X-Api-Key).')
    let clave: string | null | undefined
    if (b.clave === null) clave = null
    else if (b.clave !== undefined) {
      if (typeof b.clave !== 'string' || !SecretosPuros.valorValido(b.clave.trim())) throw new ErrorAPI(400, 'Pegá la clave sin saltos de línea.')
      const k = b.clave.trim().replace(/^Bearer\s+/i, '')
      clave = k === '' ? null : k
    }
    return { nombre, url, encabezado, ...(clave !== undefined ? { clave } : {}) }
  }

  /** POST /api/conectores/mcp: lo prueba antes de guardar; si no anda por la clave, no se guarda. */
  async agregar(b: Obj): Promise<{ servidor: Obj; mensaje: string; sesion?: boolean }> {
    const l = this.lista()
    if (l.length >= LimitesMCP.maxServidores) throw new ErrorAPI(409, `Hasta ${LimitesMCP.maxServidores} conectores MCP.`)
    const d = this.datos(b)
    if (l.some((x) => x.url === d.url)) throw new ErrorAPI(409, 'Ese servidor ya está agregado.')
    const sv: ServidorMCPAgregado = {
      id: MCPAgregadosPuro.id(d.nombre, new Set(l.map((x) => x.id))), nombre: d.nombre, url: d.url, encabezado: d.encabezado,
      ...(d.clave ? { clave: SecretosPuros.cifrar(d.clave, this.claveLlavero()) } : {}),
      herramientas: [], estado: 'sin_probar', creado: Math.floor(Date.now() / 1000),
    }
    const p = await listarHerramientas(sv.url, this.encabezados(sv), this.hacerFetch)
    if (!p.ok && p.estado === 401 && !sv.clave) {
      // sin clave y pide credenciales: ¿se inicia sesión? (si no, falta una clave)
      const d = await descubrir(sv.url, this.hacerFetch)
      if (!d.ok) throw new ErrorAPI(400, d.mensaje)
      sv.auth = 'oauth'
      sv.oauth = { d: d.d }
      sv.estado = 'sin_sesion'
      sv.error = 'Falta iniciar sesión.'
      this.guardar([...l, sv])
      return { servidor: this.vista(sv), mensaje: `${sv.nombre} pide iniciar sesión.`, sesion: true }
    }
    if (!p.ok && (p.estado === 401 || p.estado === 403)) throw new ErrorAPI(400, p.mensaje)
    this.aplicarPrueba(sv, p)
    this.guardar([...l, sv])
    return { servidor: this.vista(sv), mensaje: p.ok ? `${sv.nombre} conectado: ${p.herramientas.length === 1 ? '1 herramienta' : p.herramientas.length + ' herramientas'}.` : `Lo guardé, pero no anda todavía: ${p.mensaje}` }
  }

  private buscar(id: string): { l: ServidorMCPAgregado[]; sv: ServidorMCPAgregado } {
    const l = this.lista()
    const sv = l.find((x) => x.id === id)
    if (!sv) throw new ErrorAPI(404, 'Ese conector ya no está.')
    return { l, sv }
  }

  /** PATCH /api/conectores/mcp/:id: nombre, url, encabezado o clave (null la saca). Si cambia cómo se conecta, se prueba de nuevo. */
  async cambiar(id: string, b: Obj): Promise<{ servidor: Obj; mensaje?: string }> {
    const { l, sv } = this.buscar(id)
    const d = this.datos(b, sv)
    const conexion = d.url !== sv.url || d.encabezado !== sv.encabezado || d.clave !== undefined
    if (d.url !== sv.url && l.some((x) => x !== sv && x.url === d.url)) throw new ErrorAPI(409, 'Ese servidor ya está agregado.')
    const nuevo: ServidorMCPAgregado = { ...sv, nombre: d.nombre, url: d.url, encabezado: d.encabezado }
    if (d.clave === null) delete nuevo.clave
    else if (d.clave !== undefined) nuevo.clave = SecretosPuros.cifrar(d.clave, this.claveLlavero())
    // con clave se deja de iniciar sesión; con otra dirección la sesión (y el cliente registrado) ya no valen
    if (nuevo.clave) { delete nuevo.auth; delete nuevo.oauth }
    let mensaje: string | undefined
    if (nuevo.auth === 'oauth' && d.url !== sv.url) {
      nuevo.oauth = {}
      nuevo.estado = 'sin_sesion'
      nuevo.error = 'Falta iniciar sesión.'
      nuevo.herramientas = []
      mensaje = 'Cambió la dirección: volvé a iniciar sesión.'
    } else if (conexion) {
      const p = await listarHerramientas(nuevo.url, this.encabezados(nuevo), this.hacerFetch)
      if (!p.ok && (p.estado === 401 || p.estado === 403) && d.clave) throw new ErrorAPI(400, p.mensaje)
      this.aplicarPrueba(nuevo, p)
      mensaje = p.ok ? 'Anda.' : p.mensaje
    }
    this.guardar(l.map((x) => (x === sv ? nuevo : x)))
    return { servidor: this.vista(nuevo), ...(mensaje ? { mensaje } : {}) }
  }

  /** POST /api/conectores/mcp/:id/probar: vuelve a pedir la lista de herramientas. */
  async probar(id: string): Promise<{ servidor: Obj; mensaje: string }> {
    if (this.buscar(id).sv.auth === 'oauth') await this.renovar(id)
    const { l, sv } = this.buscar(id)
    if (sv.auth === 'oauth' && !sv.oauth?.acceso) {
      return { servidor: this.vista(sv), mensaje: sv.error ?? 'Falta iniciar sesión.' }
    }
    const p = await listarHerramientas(sv.url, this.encabezados(sv), this.hacerFetch)
    this.aplicarPrueba(sv, p)
    this.guardar(l)
    return { servidor: this.vista(sv), mensaje: p.ok ? `Anda: ${p.herramientas.length === 1 ? '1 herramienta' : p.herramientas.length + ' herramientas'}.` : p.mensaje }
  }

  // MARK: inicio de sesión

  private sesion(sv: ServidorMCPAgregado): { d?: Descubierto; c?: Cliente; t?: Tokens } {
    const o = sv.oauth ?? {}
    const k = this.claveLlavero()
    const des = (x: string | undefined) => (x ? SecretosPuros.descifrar(x, k) : undefined)
    const secreto = des(o.cliente?.secreto)
    const acceso = des(o.acceso)
    const renovar = des(o.renovar)
    return {
      ...(o.d ? { d: o.d } : {}),
      ...(o.cliente ? { c: { id: o.cliente.id, metodo: o.cliente.metodo, redireccion: o.cliente.redireccion, ...(secreto ? { secreto } : {}) } } : {}),
      ...(acceso ? { t: { acceso, ...(renovar ? { renovar } : {}), ...(o.vence ? { vence: o.vence } : {}), ...(o.alcance ? { alcance: o.alcance } : {}) } } : {}),
    }
  }

  private ponerTokens(sv: ServidorMCPAgregado, t: Tokens) {
    const k = this.claveLlavero()
    const o: SesionOAuth = { ...(sv.oauth ?? {}), acceso: SecretosPuros.cifrar(t.acceso, k) }
    if (t.renovar) o.renovar = SecretosPuros.cifrar(t.renovar, k); else delete o.renovar
    if (t.vence) o.vence = t.vence; else delete o.vence
    if (t.alcance) o.alcance = t.alcance; else delete o.alcance
    sv.oauth = o
  }

  private sacarTokens(sv: ServidorMCPAgregado, motivo: string) {
    if (sv.oauth) { delete sv.oauth.acceso; delete sv.oauth.renovar; delete sv.oauth.vence; delete sv.oauth.alcance }
    sv.estado = 'sin_sesion'
    sv.error = motivo
  }

  /** POST /api/conectores/mcp/:id/sesion `{base?}`: arranca el inicio de sesión y devuelve la página a abrir en el navegador.
   *  `base` = el origen de la oficina tal como la ve el navegador (sin él, la vuelta es en 127.0.0.1: app de escritorio). */
  async iniciarSesion(id: string, b: Obj): Promise<{ url: string }> {
    const { l, sv } = this.buscar(id)
    let base: string | undefined
    if (b.base !== undefined && b.base !== null && b.base !== '') {
      if (typeof b.base !== 'string' || !/^https?:\/\/[A-Za-z0-9.\-[\]:]+$/.test(b.base.replace(/\/+$/, ''))) throw new ErrorAPI(400, 'base no válida')
      base = b.base.replace(/\/+$/, '')
    }
    let d = sv.oauth?.d
    if (!d) {
      const r = await descubrir(sv.url, this.hacerFetch)
      if (!r.ok) throw new ErrorAPI(400, r.mensaje)
      d = r.d
    }
    const redireccion = base ? `${base}/oauth/mcp/vuelta` : await this.vueltaLocal.direccion()
    let c = this.sesion(sv).c
    if (!c || c.redireccion !== redireccion) {
      const r = await registrar(d, redireccion, this.hacerFetch)
      if (!r.ok) throw new ErrorAPI(400, r.mensaje)
      c = r.c
    }
    // pasa a ser de inicio de sesión (si tenía clave, deja de usarla)
    delete sv.clave
    sv.auth = 'oauth'
    sv.oauth = {
      ...(sv.oauth ?? {}), d,
      cliente: { id: c.id, metodo: c.metodo, redireccion: c.redireccion, ...(c.secreto ? { secreto: SecretosPuros.cifrar(c.secreto, this.claveLlavero()) } : {}) },
    }
    if (!sv.oauth.acceso) { sv.estado = 'sin_sesion'; sv.error = 'Falta iniciar sesión.' }
    this.guardar(l)
    const ahora = Date.now()
    for (const [k, p] of this.pendientes) if (p.vence < ahora || p.id === id) this.pendientes.delete(k)
    const verificador = OAuthPuro.verificador()
    const estado = OAuthPuro.estado()
    this.pendientes.set(estado, { id, verificador, redireccion, vence: ahora + LimitesOAuth.pendienteMs })
    this.fases.set(id, { fase: 'esperando' })
    return { url: OAuthPuro.urlAutorizacion(d, c, estado, OAuthPuro.desafio(verificador)) }
  }

  /** La vuelta del navegador (`?code&state` o `?error`): canjea el código y prueba el servidor. Devuelve la página a mostrar. */
  async vuelta(q: Query): Promise<{ ok: boolean; titulo: string; texto: string }> {
    const p = typeof q.state === 'string' ? this.pendientes.get(q.state) : undefined
    if (!p || p.vence < Date.now()) return { ok: false, titulo: 'Este enlace ya no sirve', texto: 'El inicio de sesión venció o ya se usó. Volvé a la oficina y probá de nuevo.' }
    this.pendientes.delete(q.state!)
    const fallar = (texto: string) => { this.fases.set(p.id, { fase: 'error', mensaje: texto }); return { ok: false, titulo: 'No se pudo iniciar sesión', texto } }
    if (q.error) return fallar(q.error === 'access_denied' ? 'No se aprobó el acceso.' : 'El servidor dijo: ' + prefijo(String(q.error_description || q.error), 200))
    if (!q.code) return fallar('La vuelta no trajo el código.')
    let sv: ServidorMCPAgregado
    try { sv = this.buscar(p.id).sv } catch { return fallar('El conector ya no está.') }
    const { d, c } = this.sesion(sv)
    if (!d || !c || c.redireccion !== p.redireccion) return fallar('Cambió la configuración del conector mientras tanto: probá de nuevo.')
    const r = await pedirTokens(d, c, { grant_type: 'authorization_code', code: q.code, redirect_uri: p.redireccion, code_verifier: p.verificador }, undefined, this.hacerFetch)
    if (!r.ok) return fallar('No pude canjear el código: ' + r.mensaje)
    // se vuelve a leer: pudo cambiar mientras se esperaba
    const { l, sv: actual } = this.buscar(p.id)
    this.ponerTokens(actual, r.t)
    const prueba = await listarHerramientas(actual.url, this.encabezados(actual), this.hacerFetch)
    this.aplicarPrueba(actual, prueba)
    this.guardar(l)
    if (!prueba.ok) {
      this.fases.set(p.id, { fase: 'error', mensaje: actual.error ?? prueba.mensaje })
      return { ok: false, titulo: 'Se inició la sesión, pero el servidor no responde bien', texto: actual.error ?? prueba.mensaje }
    }
    const n = prueba.herramientas.length
    const mensaje = `${actual.nombre} conectado: ${n === 1 ? '1 herramienta' : n + ' herramientas'}.`
    this.fases.set(p.id, { fase: 'ok', mensaje })
    if (![...this.pendientes.values()].some((x) => x.redireccion.startsWith('http://127.0.0.1:'))) this.vueltaLocal.cerrar()
    return { ok: true, titulo: 'Listo, ya podés volver a la oficina', texto: `${mensaje} Podés cerrar esta pestaña.` }
  }

  /** GET /api/conectores/mcp/:id/sesion: cómo va el inicio de sesión. */
  faseSesion(id: string): Obj {
    const { sv } = this.buscar(id)
    const f = this.fases.get(id)
    return { ...(f ?? { fase: sv.oauth?.acceso ? 'ok' : 'inactivo' }), servidor: this.vista(sv) }
  }

  /** DELETE /api/conectores/mcp/:id/sesion: cierra la sesión (se olvidan los tokens; el servidor sigue agregado). */
  cerrarSesion(id: string): { servidor: Obj } {
    const { l, sv } = this.buscar(id)
    if (sv.auth !== 'oauth') throw new ErrorAPI(400, 'Este conector usa una clave, no una sesión.')
    this.sacarTokens(sv, 'Cerraste la sesión.')
    this.fases.delete(id)
    this.guardar(l)
    return { servidor: this.vista(sv) }
  }

  /** Renueva el token de acceso si está por vencer (sin vencimiento conocido, nada). Una sola renovación por servidor a la vez. */
  async renovar(id: string): Promise<void> {
    const ya = this.renovando.get(id)
    if (ya) return ya
    const p = (async () => {
      let sv: ServidorMCPAgregado
      try { sv = this.buscar(id).sv } catch { return }
      const { d, c, t } = this.sesion(sv)
      if (sv.auth !== 'oauth' || !d || !c || !t || !OAuthPuro.porVencer(t)) return
      if (!t.renovar) {
        if (t.vence! <= Math.floor(Date.now() / 1000)) { const { l, sv: x } = this.buscar(id); this.sacarTokens(x, 'La sesión venció: volvé a iniciarla.'); this.guardar(l) }
        return
      }
      const r = await pedirTokens(d, c, { grant_type: 'refresh_token', refresh_token: t.renovar }, t, this.hacerFetch)
      const { l, sv: x } = this.buscar(id)
      if (r.ok) this.ponerTokens(x, r.t)
      else if (r.invalido) this.sacarTokens(x, 'La sesión venció o se cerró: volvé a iniciarla.')
      else return // el servidor no respondió: se reintenta en la próxima vuelta del reloj
      this.guardar(l)
    })().catch(() => undefined).finally(() => this.renovando.delete(id))
    this.renovando.set(id, p)
    return p
  }

  /** El reloj (cada minuto): renueva los tokens que están por vencer. */
  async renovarTodos() {
    for (const sv of this.lista()) if (sv.auth === 'oauth' && sv.oauth?.acceso && OAuthPuro.porVencer(sv.oauth)) await this.renovar(sv.id)
  }

  /** DELETE /api/conectores/mcp/:id: lo saca y se lo saca a los agentes que lo tenían. */
  quitar(id: string) {
    const { l, sv } = this.buscar(id)
    this.guardar(l.filter((x) => x !== sv))
    const act = this.s.oficinas.activa()
    if (!act) return
    const nombre = MCPAgregadosPuro.nombreServidor(sv.id)
    if (!act.oficina.agentes.some((a) => (a.conectores ?? []).some((c) => c.servidor === nombre))) return
    try {
      this.s.oficinas.modificar((o) => {
        for (const a of o.agentes) {
          if (!a.conectores) continue
          a.conectores = a.conectores.filter((c) => c.servidor !== nombre)
          if (a.conectores.length === 0) delete a.conectores
        }
        if (o.ia?.conectores) o.ia.conectores = o.ia.conectores.filter((c) => c !== nombre)
      })
    } catch { /* la oficina no se pudo guardar: los agentes conservan una asignación a un servidor que ya no existe (no se carga) */ }
  }
}

// MARK: - rutas

export class MCPAgregadosRouter implements SubRouter {
  constructor(private readonly sv: ServicioMCPAgregados) {}

  async handle(method: string, p: string, q: Query, body?: Buffer) {
    if (p !== '/api/conectores/mcp' && !p.startsWith('/api/conectores/mcp/')) return null
    return atrapar(async (): Promise<Resp> => {
      const partes = p.slice('/api/conectores/mcp'.length).split('/').filter((x) => x !== '')
      if (partes.length === 0) {
        if (method === 'GET') return [200, { servidores: this.sv.lista().map((x) => this.sv.vista(x)) }]
        if (method === 'POST') return [200, await this.sv.agregar(objeto(body))]
        return no405
      }
      // la vuelta del navegador (servidor-dev.ts la atiende en /oauth/mcp/vuelta, sin sesión: la protege el state)
      if (partes.length === 2 && partes[0] === 'oauth' && partes[1] === 'vuelta') {
        if (method !== 'GET') return no405
        const r = await this.sv.vuelta(q)
        return [r.ok ? 200 : 400, r]
      }
      const id = partes[0]!
      if (!/^[a-z0-9]{1,30}$/.test(id)) return [404, { error: 'no' }]
      if (partes.length === 1) {
        if (method === 'PATCH') return [200, await this.sv.cambiar(id, objetoOpcional(body))]
        if (method === 'DELETE') { this.sv.quitar(id); return [200, { ok: true }] }
        return no405
      }
      if (partes.length === 2 && partes[1] === 'probar') return method === 'POST' ? [200, await this.sv.probar(id)] : no405
      if (partes.length === 2 && partes[1] === 'sesion') {
        if (method === 'POST') return [200, await this.sv.iniciarSesion(id, objetoOpcional(body))]
        if (method === 'GET') return [200, this.sv.faseSesion(id)]
        if (method === 'DELETE') return [200, this.sv.cerrarSesion(id)]
        return no405
      }
      return [404, { error: 'no' }]
    })
  }
}

// MARK: - instalación

export const mcpAgregadosDe = (s: Servicios) => s.huecos.mcpAgregados as ServicioMCPAgregados | undefined

export function instalar(s: Servicios) {
  const sv = new ServicioMCPAgregados(s, s.huecos.secretosHost as HostSecretos | undefined)
  s.huecos.mcpAgregados = sv
  s.router.registrarExtra(new MCPAgregadosRouter(sv))
  // mantiene vigentes los tokens de los que se entra con sesión (las corridas leen el de acceso tal como está)
  setInterval(() => { void sv.renovarTodos() }, 60_000).unref()
  // el catálogo de las corridas suma los MCP agregados a los de claude.ai (gobierno.ts lo armó antes)
  const deClaude = s.catalogo
  s.catalogo = () => {
    const c = deClaude?.()
    const m = sv.catalogo()
    if (c === undefined && m.length === 0) return undefined
    return [...(c ?? []), ...m]
  }
}

registrarModulo('conectores-mcp', 73, instalar)
