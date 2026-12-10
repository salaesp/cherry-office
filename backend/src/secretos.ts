// Secretos de la oficina (Ajustes › Secretos): valores que la persona pega una sola vez (un token, un usuario y una
// clave, lo que pida cada app) y que los agentes usan sin verlos. Boceto en bocetos/secretos/flujo-token.html.
//
// - Un secreto tiene un nombre y los campos que quiera la persona (`token`, `email`, `clave`, `account_id`…). Se guardan
//   en `<datosDir>/secretos.json` (carpeta vedada a los agentes, datos-vedados.ts), cada campo cifrado con AES-256-GCM y
//   una clave que la carcasa guarda con el llavero del sistema (desktop/src/secretos.ts). Sin llavero (modo desarrollo o
//   un sistema sin cifrado) quedan en claro y Ajustes lo avisa. Ninguna ruta devuelve un valor y no se loguean.
// - Un agente con el permiso «secreto:<nombre>» (permisos.ts, `SecretosAgente`) tiene tres herramientas MCP:
//   · `secretos`: qué secretos puede usar, con sus campos (sin valores) y para qué hosts.
//   · `api`: una llamada HTTPS a uno de los hosts del secreto. El agente escribe `{{secreto.campo}}` donde va un valor
//     (encabezados, consulta, cuerpo, ruta) o nombra el secreto y van sus encabezados automáticos; la oficina reemplaza,
//     llama y devuelve la respuesta sin los valores.
//   · `comando`: corre un comando (wrangler, un script…) con valores como variables de entorno, si el secreto lo permite
//     («También en comandos»). La salida vuelve sin los valores; un agente que quisiera podría filtrarlos igual (por
//     ejemplo en base64): por eso cada comando pide permiso y está apagado por defecto.
// - Lo que cambia algo (todo comando, y en `api` todo menos GET y HEAD) pide permiso a la persona con la tarjeta de siempre
//   (PermisosVivos), salvo que ya esté permitido «siempre» para ese agente; en una corrida sin la persona (tareas, flujos)
//   solo pasa lo permitido siempre.
import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { mcpDe, sanear } from './consultas.js'
import { ErrorAPI } from './errores.js'
import { jsonCompacto } from './json-swift.js'
import { esObjeto, objetoOpcional, type Obj } from './json.js'
import { MCPResultados, type IdentidadMCP, type MCPHerramientas, type MCPResultado } from './mcp-protocolo.js'
import { OficinaStore, type Oficina } from './oficina.js'
import { PermisosVivos } from './permisos-vivos.js'
import { SecretosAgente, variableTokenMCP } from './permisos.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { enCarpetaTrabajo } from './trabajo.js'
import { largo, prefijo } from './validar.js'

// MARK: - tipos y límites

/** Lo que pone la carcasa: la clave (64 hex) para cifrar, guardada con el llavero. Las pruebas ponen también `fetch`. */
export type HostSecretos = {
  clave?: () => string | undefined
  fetch?: typeof fetch
}

/** Un encabezado que va solo cuando el agente nombra el secreto en `api`: `valor` es una plantilla con `{{campo}}`. */
export type EncabezadoAuto = { cabecera: string; valor: string }

/** Servicios conocidos: sus campos, host, encabezados y una ruta para probarlo. `otro` los arma la persona. */
export const ServiciosConocidos: Record<string, { titulo: string; sub: string; campos: string[]; hosts: string[]; encabezados: EncabezadoAuto[]; prueba: string }> = {
  cloudflare: { titulo: 'Cloudflare', sub: 'API token', campos: ['token'], hosts: ['api.cloudflare.com'],
    encabezados: [{ cabecera: 'Authorization', valor: 'Bearer {{token}}' }], prueba: '/client/v4/user/tokens/verify' },
  'cloudflare-global': { titulo: 'Cloudflare', sub: 'email y Global API Key', campos: ['email', 'clave'], hosts: ['api.cloudflare.com'],
    encabezados: [{ cabecera: 'X-Auth-Email', valor: '{{email}}' }, { cabecera: 'X-Auth-Key', valor: '{{clave}}' }], prueba: '/client/v4/user' },
  openai: { titulo: 'OpenAI', sub: 'API key', campos: ['token'], hosts: ['api.openai.com'],
    encabezados: [{ cabecera: 'Authorization', valor: 'Bearer {{token}}' }], prueba: '/v1/models' },
  gemini: { titulo: 'Gemini', sub: 'API key de Google AI Studio', campos: ['token'], hosts: ['generativelanguage.googleapis.com'],
    encabezados: [{ cabecera: 'x-goog-api-key', valor: '{{token}}' }], prueba: '/v1beta/models' },
  github: { titulo: 'GitHub', sub: 'token', campos: ['token'], hosts: ['api.github.com'],
    encabezados: [{ cabecera: 'Authorization', valor: 'Bearer {{token}}' }], prueba: '/user' },
}

export type UsoSecreto = { ts: number; oficina: string; agente: string; metodo: string; ruta: string; estado: number | null }
/** Lo que la persona permitió «siempre», por oficina y agente. api: `METODO host/ruta/con/*`; comando: `Bash(programa sub:*)`. */
export type SiempreSecreto = { oficina: string; agente: string; tipo: 'api' | 'comando'; regla: string }

export type SecretoGuardado = {
  nombre: string
  /** cloudflare | cloudflare-global | github | otro */
  servicio: string
  descripcion?: string
  /** `valor`: `v1:<base64 iv|tag|cifrado>` con clave, `claro:<base64>` sin ella. */
  campos: { nombre: string; valor: string }[]
  /** Adónde se pueden mandar sus valores con `api` (vacío = solo en comandos). */
  hosts: string[]
  encabezados: EncabezadoAuto[]
  /** Ruta para «Probar» (GET al primer host, con los encabezados automáticos). */
  prueba?: string
  /** ¿Se puede usar en `comando`? */
  comandos: boolean
  /** AAAA-MM-DD */
  vence?: string
  creado: number
  actualizado: number
  /** Lo último que se supo: válido (probado bien) o no válido (401 de la API). */
  estado?: 'valido' | 'invalido'
  verificado?: number
  usos?: UsoSecreto[]
  siempre?: SiempreSecreto[]
}

export const LimitesSecretos = {
  maxSecretos: 30,
  maxCampos: 10,
  maxHosts: 5,
  maxEncabezados: 5,
  maxValor: 4096,
  usos: 200,
  llamadasPorCorrida: 30,
  maxCuerpoPedido: 100_000,
  maxRespuesta: 100_000,
  timeoutMs: 30_000,
  timeoutComandoMs: 120_000,
  maxSalidaComando: 100_000,
  maxComando: 4000,
  maxVariables: 20,
  diasAvisoVence: 7,
  maxCabecerasExtra: 10,
  maxSiempre: 100,
}

export const metodosAPI = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const soloLeen = new Set(['GET', 'HEAD'])

// MARK: - lógica pura

export const reNombre = /^[a-z0-9][a-z0-9_-]{0,39}$/
export const reCampo = /^[a-z0-9_]{1,30}$/
const reHost = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const reCabecera = /^[A-Za-z0-9-]{1,40}$/
const reVariable = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
/** `{{secreto.campo}}` en lo que manda el agente. */
const reRefGlobal = /\{\{\s*([a-z0-9][a-z0-9_-]{0,39})\.([a-z0-9_]{1,30})\s*\}\}/g
/** `{{campo}}` en los encabezados automáticos de un secreto. */
const reRefLocal = /\{\{\s*([a-z0-9_]{1,30})\s*\}\}/g
/** Encabezados que nadie puede poner (los arma fetch o rompen la request). */
const cabecerasVedadas = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'keep-alive', 'expect'])
/** Variables de entorno que un comando con secretos no puede pisar. */
const variablesVedadas = new Set(['path', 'home', 'userprofile', 'shell', 'comspec', 'node_options', 'pathext', 'systemroot', 'tmpdir', 'temp', 'tmp'])

export type Ref = { secreto: string; campo: string }

export const SecretosPuros = {
  hostValido: (h: string) => reHost.test(h) && !h.endsWith('.local') && !h.endsWith('.internal') && !h.endsWith('.localhost'),
  /** Sin saltos de línea ni caracteres de control (pueden ir a un encabezado). */
  valorValido: (v: string) => v.length > 0 && largo(v) <= LimitesSecretos.maxValor && !/[\u0000-\u001f\u007f]/.test(v),
  fechaValida: (f: string) => /^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(f + 'T00:00:00Z')),
  variableValida: (n: string) => reVariable.test(n) && !variablesVedadas.has(n.toLowerCase()) && !/^(LD_|DYLD_|HQ_)/i.test(n),

  /** Las referencias `{{secreto.campo}}` de un texto (o de un valor JSON cualquiera). */
  refs(v: unknown): Ref[] {
    const t = typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v)
    const out: Ref[] = []
    for (const m of t.matchAll(reRefGlobal)) if (!out.some((r) => r.secreto === m[1] && r.campo === m[2])) out.push({ secreto: m[1]!, campo: m[2]! })
    return out
  },
  /** Reemplaza `{{secreto.campo}}` con `valor(secreto, campo)` pasado por `codificar`. */
  reemplazar(t: string, valor: (s: string, c: string) => string, codificar: (v: string) => string = (v) => v): string {
    return t.replace(reRefGlobal, (_m, s: string, c: string) => codificar(valor(s, c)))
  },
  /** Lo mismo dentro de un valor JSON: solo en los textos (claves y valores). */
  reemplazarJSON(v: unknown, valor: (s: string, c: string) => string): unknown {
    if (typeof v === 'string') return SecretosPuros.reemplazar(v, valor)
    if (Array.isArray(v)) return v.map((x) => SecretosPuros.reemplazarJSON(x, valor))
    if (esObjeto(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [SecretosPuros.reemplazar(k, valor), SecretosPuros.reemplazarJSON(x, valor)]))
    return v
  },
  /** Una plantilla de encabezado automático (`Bearer {{token}}`) con los campos del secreto. */
  plantilla(t: string, campo: (c: string) => string | undefined): string | undefined {
    let falta = false
    const r = t.replace(reRefLocal, (_m, c: string) => { const v = campo(c); if (v === undefined) falta = true; return v ?? '' })
    return falta ? undefined : r
  },
  camposDePlantilla(t: string): string[] { return [...t.matchAll(reRefLocal)].map((m) => m[1]!) },

  /** La ruta que manda el agente, validada: empieza con `/` (no una URL), sin `//` al principio, `\`, `#` ni caracteres de
   *  control. undefined si no sirve. */
  ruta(r: unknown): string | undefined {
    if (typeof r !== 'string') return undefined
    const t = r.trim()
    if (!t.startsWith('/') || t.startsWith('//') || t.length > 2000 || /[\s\\#\u0000-\u001f\u007f]/.test(t)) return undefined
    return t
  },

  /** La URL final contra el host, o undefined si se escaparía de ese host. */
  url(host: string, ruta: string, consulta?: Obj): URL | undefined {
    let u: URL
    try { u = new URL('https://' + host + ruta) } catch { return undefined }
    if (u.protocol !== 'https:' || u.host !== host || u.username !== '' || u.password !== '') return undefined
    if (consulta) {
      for (const [k, v] of Object.entries(consulta)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') u.searchParams.append(k, String(v))
        else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') u.searchParams.append(k, String(x))
      }
    }
    return u
  },

  /** Regla para «siempre» de `api`: método, host y ruta sin la consulta, con los segmentos que parecen ids cambiados por `*`. */
  regla(metodo: string, host: string, ruta: string): string {
    const segs = ruta.split('?')[0]!.split('/').map((s) => (SecretosPuros.pareceId(s) ? '*' : s))
    return `${metodo} ${host}${segs.join('/')}`
  },
  pareceId(s: string): boolean {
    if (s === '') return false
    if (/^\d+$/.test(s)) return true
    if (/^[0-9a-f]{16,}$/i.test(s)) return true
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true
    return s.length >= 20 && /^[A-Za-z0-9_-]+$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s)
  },
  /** ¿La llamada entra en la regla? Mismo método y host, misma cantidad de segmentos; `*` vale por uno. */
  coincide(regla: string, metodo: string, host: string, ruta: string): boolean {
    const i = regla.indexOf(' ')
    if (i < 0 || regla.slice(0, i) !== metodo) return false
    const resto = regla.slice(i + 1)
    if (!resto.startsWith(host + '/')) return false
    const a = resto.slice(host.length).split('/')
    const b = ruta.split('?')[0]!.split('/')
    return a.length === b.length && a.every((s, k) => (s === '*' ? b[k] !== '' : s === b[k]))
  },

  /** Saca los valores del texto en las formas en que suelen aparecer (tal cual, en una URL, en base64 o escapados en JSON). */
  redactar(texto: string, valores: { valor: string; etiqueta: string }[]): string {
    let t = texto
    // los más largos primero: un valor que contiene a otro se reemplaza entero
    for (const { valor, etiqueta } of [...valores].sort((a, b) => b.valor.length - a.valor.length)) {
      if (valor.length < 4) continue
      const formas = new Set([valor, encodeURIComponent(valor), Buffer.from(valor).toString('base64'), JSON.stringify(valor).slice(1, -1)])
      for (const f of formas) if (f.length >= 4) t = t.split(f).join(`[secreto ${etiqueta}]`)
    }
    return t
  },

  cifrar(valor: string, claveHex: string | undefined): string {
    if (!claveHex) return 'claro:' + Buffer.from(valor, 'utf8').toString('base64')
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', Buffer.from(claveHex, 'hex'), iv)
    const ct = Buffer.concat([c.update(valor, 'utf8'), c.final()])
    return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
  },
  /** undefined si no se puede descifrar (otra clave, o el llavero no está). */
  descifrar(guardado: string, claveHex: string | undefined): string | undefined {
    try {
      if (guardado.startsWith('claro:')) return Buffer.from(guardado.slice(6), 'base64').toString('utf8')
      if (!guardado.startsWith('v1:') || !claveHex) return undefined
      const b = Buffer.from(guardado.slice(3), 'base64')
      const d = createDecipheriv('aes-256-gcm', Buffer.from(claveHex, 'hex'), b.subarray(0, 12))
      d.setAuthTag(b.subarray(12, 28))
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
    } catch {
      return undefined
    }
  },

  /** Días que faltan para el vencimiento (negativo = vencido). */
  diasParaVencer(vence: string, ahora = Date.now()): number {
    const hoy = new Date(ahora)
    const base = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())
    return Math.round((Date.parse(vence + 'T00:00:00Z') - base) / 86_400_000)
  },

  /** Un secreto del formato anterior (un solo `valor` con `host`, `cabecera` y `prefijo`) en el de ahora. */
  normalizar(x: Obj): SecretoGuardado | undefined {
    if (typeof x.nombre !== 'string' || !reNombre.test(x.nombre)) return undefined
    const s = { ...x } as unknown as SecretoGuardado & { valor?: string; host?: string; cabecera?: string; prefijo?: string }
    if (!Array.isArray(s.campos)) {
      if (typeof s.valor !== 'string') return undefined
      s.campos = [{ nombre: 'token', valor: s.valor }]
      s.hosts = typeof s.host === 'string' ? [s.host] : []
      const cab = typeof s.cabecera === 'string' ? s.cabecera : 'Authorization'
      s.encabezados = [{ cabecera: cab, valor: s.prefijo ? `${s.prefijo} {{token}}` : '{{token}}' }]
      s.comandos = false
      s.siempre = (s.siempre ?? []).map((r) => (r.tipo ? r : { ...r, tipo: 'api' as const, regla: r.regla.replace(' ', ` ${s.host ?? ''}`) }))
      delete s.valor; delete s.host; delete s.cabecera; delete s.prefijo
    }
    s.campos = s.campos.filter((c) => esObjeto(c) && typeof c.nombre === 'string' && typeof c.valor === 'string')
    if (!Array.isArray(s.hosts)) s.hosts = []
    if (!Array.isArray(s.encabezados)) s.encabezados = []
    s.comandos = s.comandos === true
    if (typeof s.servicio !== 'string') s.servicio = 'otro'
    return s
  },
}

// MARK: - almacén

export class AlmacenSecretos {
  private cache?: SecretoGuardado[]
  constructor(readonly archivo: string, private readonly clave: () => string | undefined) {}

  /** ¿Se guardan cifrados? */
  get cifrado(): boolean { return !!this.claveValida() }

  private claveValida(): string | undefined {
    try {
      const k = this.clave()
      return k && /^[0-9a-f]{64}$/.test(k) ? k : undefined
    } catch { return undefined }
  }

  lista(): SecretoGuardado[] {
    if (this.cache) return this.cache
    try {
      const o = JSON.parse(fs.readFileSync(this.archivo, 'utf8')) as unknown
      const l = esObjeto(o) && Array.isArray(o.secretos) ? o.secretos : []
      this.cache = l.filter(esObjeto).map((x) => SecretosPuros.normalizar(x)).filter((x): x is SecretoGuardado => x !== undefined)
    } catch {
      this.cache = []
    }
    return this.cache
  }

  get(nombre: string): SecretoGuardado | undefined { return this.lista().find((x) => x.nombre === nombre) }

  /** El valor en claro de un campo: solo para armar una request o un comando, nunca para una respuesta. */
  valor(s: SecretoGuardado, campo: string): string | undefined {
    const c = s.campos.find((x) => x.nombre === campo)
    return c ? SecretosPuros.descifrar(c.valor, this.claveValida()) : undefined
  }

  /** ¿Se pueden leer todos sus campos? */
  legible(s: SecretoGuardado): boolean { return s.campos.length > 0 && s.campos.every((c) => this.valor(s, c.nombre) !== undefined) }

  sellar(valor: string): string { return SecretosPuros.cifrar(valor, this.claveValida()) }

  guardar(l: SecretoGuardado[]) {
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true })
    const tmp = this.archivo + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ version: 2, secretos: l }, null, 1), { mode: 0o600 })
    fs.renameSync(tmp, this.archivo)
    try { fs.chmodSync(this.archivo, 0o600) } catch {}
    this.cache = l
  }

  cambiar<T>(f: (l: SecretoGuardado[]) => T): T {
    const l = this.lista().map((x) => ({ ...x }))
    const r = f(l)
    this.guardar(l)
    return r
  }
}

// MARK: - servicio

type ResultadoLlamada = { estado: number; tipo: string; texto: string; recortado: boolean; ubicacion?: string }
type ValoresAgente = { valor: (s: string, c: string) => string; redactar: (t: string) => string }

export class ServicioSecretos {
  readonly almacen: AlmacenSecretos
  private readonly hacerFetch: typeof fetch

  constructor(private readonly s: Servicios, host: HostSecretos = {}) {
    this.almacen = new AlmacenSecretos(path.join(s.config.datosDir, 'secretos.json'), host.clave ?? (() => undefined))
    this.hacerFetch = host.fetch ?? fetch
  }

  // ---- vistas (nunca con valores) ----

  vista(x: SecretoGuardado, o?: Oficina, carpeta?: string): Obj {
    const d: Obj = {
      nombre: x.nombre, servicio: x.servicio, campos: x.campos.map((c) => c.nombre), hosts: x.hosts,
      encabezados: x.encabezados, comandos: x.comandos, creado: x.creado, actualizado: x.actualizado,
      cifrado: x.campos.every((c) => c.valor.startsWith('v1:')), legible: this.almacen.legible(x),
    }
    if (x.descripcion) d.descripcion = x.descripcion
    if (x.prueba) d.prueba = x.prueba
    if (x.vence) { d.vence = x.vence; d.diasParaVencer = SecretosPuros.diasParaVencer(x.vence) }
    if (x.estado) d.estado = x.estado
    if (x.verificado) d.verificado = x.verificado
    const ult = (x.usos ?? []).at(-1)
    if (ult) d.ultimoUso = this.usoJSON(ult, o)
    if (o && carpeta !== undefined) {
      d.agentes = o.agentes.filter((a) => SecretosAgente.nombres(a).includes(x.nombre)).map((a) => ({ id: a.id, nombre: a.nombre }))
      d.siempre = (x.siempre ?? []).filter((r) => r.oficina === carpeta).map((r) => ({ agente: r.agente, nombre: o.agentes.find((a) => a.id === r.agente)?.nombre ?? r.agente, tipo: r.tipo, regla: r.regla }))
    }
    return d
  }

  usoJSON(u: UsoSecreto, o?: Oficina): Obj {
    return { ts: u.ts, agente: u.agente, nombre: o?.agentes.find((a) => a.id === u.agente)?.nombre ?? u.agente, metodo: u.metodo, ruta: u.ruta, estado: u.estado }
  }

  // ---- validación de lo que manda la persona ----

  /** `{campo: valor}` (o `valor` suelto para el primer campo del servicio). null borra el campo (solo al editar). */
  private camposPedido(b: Obj, primero: string | undefined): Record<string, string | null> {
    const out: Record<string, string | null> = {}
    if (b.campos !== undefined) {
      if (!esObjeto(b.campos)) throw new ErrorAPI(400, '«campos» va como {nombre: valor}.')
      for (const [k, v] of Object.entries(b.campos)) {
        const n = k.trim().toLowerCase()
        if (!reCampo.test(n)) throw new ErrorAPI(400, `El campo «${sanear(k)}» va en minúsculas, con letras, números o «_» (hasta 30).`)
        if (v === null) { out[n] = null; continue }
        if (typeof v !== 'string') throw new ErrorAPI(400, `«${n}» tiene que ser un texto.`)
        const t = v.trim()
        if (t === '') continue // vacío al editar = no cambia
        if (!SecretosPuros.valorValido(t)) throw new ErrorAPI(400, `«${n}»: sin saltos de línea y hasta 4096 caracteres.`)
        out[n] = t
      }
    }
    if (typeof b.valor === 'string' && b.valor.trim() !== '') {
      if (!primero) throw new ErrorAPI(400, 'Usá «campos» para decir qué valor va en cada campo.')
      const t = b.valor.trim()
      if (!SecretosPuros.valorValido(t)) throw new ErrorAPI(400, 'Pegá el valor (sin saltos de línea, hasta 4096 caracteres).')
      out[primero] = t
    }
    return out
  }

  private hosts(v: unknown): string[] {
    if (v === undefined || v === null) return []
    const l = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,]+/) : undefined
    if (!l) throw new ErrorAPI(400, '«hosts» va como lista.')
    const out: string[] = []
    for (const x of l) {
      if (typeof x !== 'string' || x.trim() === '') continue
      const h = x.trim().toLowerCase()
      if (!SecretosPuros.hostValido(h)) throw new ErrorAPI(400, `«${sanear(h)}»: el host va sin https:// ni ruta, por ejemplo api.ejemplo.com.`)
      if (!out.includes(h)) out.push(h)
    }
    if (out.length > LimitesSecretos.maxHosts) throw new ErrorAPI(400, `Hasta ${LimitesSecretos.maxHosts} hosts.`)
    return out
  }

  private encabezados(v: unknown): EncabezadoAuto[] {
    if (v === undefined || v === null) return []
    if (!Array.isArray(v)) throw new ErrorAPI(400, '«encabezados» va como lista de {cabecera, valor}.')
    const out: EncabezadoAuto[] = []
    for (const e of v) {
      if (!esObjeto(e) || typeof e.cabecera !== 'string' || typeof e.valor !== 'string') throw new ErrorAPI(400, 'Cada encabezado va como {cabecera, valor}.')
      const cab = e.cabecera.trim(), val = e.valor.trim()
      if (cab === '' && val === '') continue
      if (!reCabecera.test(cab) || cabecerasVedadas.has(cab.toLowerCase())) throw new ErrorAPI(400, 'El encabezado va con letras, números y «-» (por ejemplo Authorization o X-Api-Key).')
      if (val === '' || val.length > 500 || /[\u0000-\u001f\u007f]/.test(val)) throw new ErrorAPI(400, `El valor de «${cab}» no sirve.`)
      if (SecretosPuros.camposDePlantilla(val).length === 0) throw new ErrorAPI(400, `«${cab}» tiene que usar algún campo, por ejemplo Bearer {{token}}.`)
      out.push({ cabecera: cab, valor: val })
    }
    if (out.length > LimitesSecretos.maxEncabezados) throw new ErrorAPI(400, `Hasta ${LimitesSecretos.maxEncabezados} encabezados.`)
    return out
  }

  private prueba(v: unknown): string | undefined {
    if (v === undefined || v === null || v === '') return undefined
    const r = SecretosPuros.ruta(v)
    if (!r) throw new ErrorAPI(400, 'La ruta de prueba empieza con / (por ejemplo /v1/me).')
    return r
  }

  private vence(v: unknown): string | undefined {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v !== 'string' || !SecretosPuros.fechaValida(v)) throw new ErrorAPI(400, 'El vencimiento va como AAAA-MM-DD.')
    return v
  }

  /** Que lo guardado tenga sentido: campos, encabezados que usan campos que existen, algo para usarlo. */
  private revisar(x: Pick<SecretoGuardado, 'campos' | 'encabezados' | 'hosts' | 'comandos'>) {
    if (x.campos.length === 0) throw new ErrorAPI(400, 'Agregá al menos un campo con su valor.')
    if (x.campos.length > LimitesSecretos.maxCampos) throw new ErrorAPI(400, `Hasta ${LimitesSecretos.maxCampos} campos.`)
    for (const e of x.encabezados) for (const c of SecretosPuros.camposDePlantilla(e.valor)) {
      if (!x.campos.some((y) => y.nombre === c)) throw new ErrorAPI(400, `«${e.cabecera}» usa {{${c}}}, pero no hay un campo «${c}».`)
    }
    if (x.encabezados.length > 0 && x.hosts.length === 0) throw new ErrorAPI(400, 'Los encabezados automáticos necesitan un host.')
    if (x.hosts.length === 0 && !x.comandos) throw new ErrorAPI(400, 'Poné un host (para llamadas a la API) o prendé «También en comandos».')
  }

  // ---- alta, cambios y baja ----

  /** La forma de un pedido de alta (o de «Probar» sin guardar), sin los valores. */
  forma(b: Obj): Pick<SecretoGuardado, 'servicio' | 'hosts' | 'encabezados' | 'prueba' | 'comandos'> & { camposServicio: string[] } {
    const servicio = typeof b.servicio === 'string' ? b.servicio : ''
    const comandos = b.comandos === true
    if (servicio === 'otro') {
      return { servicio, hosts: this.hosts(b.hosts), encabezados: this.encabezados(b.encabezados), prueba: this.prueba(b.prueba), comandos, camposServicio: [] }
    }
    const c = ServiciosConocidos[servicio]
    if (!c) throw new ErrorAPI(400, `«servicio» tiene que ser ${[...Object.keys(ServiciosConocidos), 'otro'].join(', ')}.`)
    return { servicio, hosts: [...c.hosts], encabezados: c.encabezados.map((e) => ({ ...e })), prueba: c.prueba, comandos, camposServicio: c.campos }
  }

  crear(b: Obj): SecretoGuardado {
    const nombre = typeof b.nombre === 'string' ? b.nombre.trim().toLowerCase() : ''
    if (!reNombre.test(nombre)) throw new ErrorAPI(400, 'El nombre va en minúsculas, con letras, números, «-» o «_» (hasta 40).')
    if (this.almacen.get(nombre)) throw new ErrorAPI(409, `Ya hay un secreto «${nombre}». Usá «Editar» para cambiar sus valores.`)
    if (this.almacen.lista().length >= LimitesSecretos.maxSecretos) throw new ErrorAPI(400, `Máximo ${LimitesSecretos.maxSecretos} secretos.`)
    const f = this.forma(b)
    const valores = this.camposPedido(b, f.camposServicio[0])
    for (const c of f.camposServicio) if (typeof valores[c] !== 'string') throw new ErrorAPI(400, `Falta «${c}».`)
    const campos = Object.entries(valores).filter((e): e is [string, string] => typeof e[1] === 'string').map(([k, v]) => ({ nombre: k, valor: this.almacen.sellar(v) }))
    const ahora = Date.now() / 1000
    const x: SecretoGuardado = { nombre, servicio: f.servicio, campos, hosts: f.hosts, encabezados: f.encabezados, comandos: f.comandos, creado: ahora, actualizado: ahora }
    if (f.prueba) x.prueba = f.prueba
    const vence = this.vence(b.vence)
    if (vence) x.vence = vence
    if (typeof b.descripcion === 'string' && b.descripcion.trim() !== '') x.descripcion = prefijo(sanear(b.descripcion.trim()), 200)
    this.revisar(x)
    this.almacen.cambiar((l) => { l.push(x) })
    this.s.log.info(`secretos: guardado «${nombre}» (${campos.length} campos)`)
    return x
  }

  editar(nombre: string, b: Obj): SecretoGuardado {
    const actual = this.almacen.get(nombre)
    if (!actual) throw new ErrorAPI(404, 'No existe ese secreto.')
    const otro = actual.servicio === 'otro'
    const valores = this.camposPedido(b, actual.campos.length === 1 ? actual.campos[0]!.nombre : undefined)
    const fijos = otro ? [] : ServiciosConocidos[actual.servicio]?.campos ?? []
    for (const [k, v] of Object.entries(valores)) if (v === null && fijos.includes(k)) throw new ErrorAPI(400, `«${k}» no se puede sacar: lo usa ${ServiciosConocidos[actual.servicio]!.titulo}.`)
    const x: SecretoGuardado = { ...actual, campos: actual.campos.map((c) => ({ ...c })) }
    let cambioValor = false
    for (const [k, v] of Object.entries(valores)) {
      const i = x.campos.findIndex((c) => c.nombre === k)
      if (v === null) { if (i >= 0) x.campos.splice(i, 1); continue }
      cambioValor = true
      if (i >= 0) x.campos[i] = { nombre: k, valor: this.almacen.sellar(v) }
      else x.campos.push({ nombre: k, valor: this.almacen.sellar(v) })
    }
    if (otro) {
      if ('hosts' in b) x.hosts = this.hosts(b.hosts)
      if ('encabezados' in b) x.encabezados = this.encabezados(b.encabezados)
      if ('prueba' in b) { const p = this.prueba(b.prueba); if (p) x.prueba = p; else delete x.prueba }
    }
    if ('comandos' in b) x.comandos = b.comandos === true
    if ('vence' in b) { const v = this.vence(b.vence); if (v) x.vence = v; else delete x.vence }
    if ('descripcion' in b) {
      const d = typeof b.descripcion === 'string' ? b.descripcion.trim() : ''
      if (d) x.descripcion = prefijo(sanear(d), 200); else delete x.descripcion
    }
    if (cambioValor) { delete x.estado; delete x.verificado }
    x.actualizado = Date.now() / 1000
    this.revisar(x)
    this.almacen.cambiar((l) => { l[l.findIndex((y) => y.nombre === nombre)] = x })
    if (cambioValor) this.s.log.info(`secretos: cambiados valores de «${nombre}»`)
    return x
  }

  /** Lo borra y le saca el permiso a los agentes de la oficina abierta (en las demás, el permiso queda sin efecto). */
  borrar(nombre: string) {
    if (!this.almacen.get(nombre)) throw new ErrorAPI(404, 'No existe ese secreto.')
    this.almacen.cambiar((l) => { l.splice(l.findIndex((y) => y.nombre === nombre), 1) })
    const act = this.s.oficinas.activa()
    if (act && act.oficina.agentes.some((a) => SecretosAgente.nombres(a).includes(nombre))) {
      this.s.oficinas.modificar((o) => {
        for (const a of o.agentes) {
          if (!a.permisos) continue
          a.permisos = a.permisos.filter((p) => p !== SecretosAgente.prefijo + nombre)
          if (a.permisos.length === 0) delete a.permisos
        }
      })
    }
    this.s.log.info(`secretos: borrado «${nombre}»`)
  }

  quitarSiempre(nombre: string, oficina: string, agente: string, regla: string) {
    if (!this.almacen.get(nombre)) throw new ErrorAPI(404, 'No existe ese secreto.')
    this.almacen.cambiar((l) => {
      const x = l.find((y) => y.nombre === nombre)!
      x.siempre = (x.siempre ?? []).filter((r) => !(r.oficina === oficina && r.agente === agente && r.regla === regla))
      if (x.siempre.length === 0) delete x.siempre
    })
  }

  private agregarSiempre(nombres: string[], r: SiempreSecreto) {
    this.almacen.cambiar((l) => {
      for (const x of l) {
        if (!nombres.includes(x.nombre)) continue
        const s = x.siempre ?? []
        if (!s.some((y) => y.oficina === r.oficina && y.agente === r.agente && y.tipo === r.tipo && y.regla === r.regla)) s.push(r)
        x.siempre = s.slice(-LimitesSecretos.maxSiempre)
      }
    })
  }

  private tieneSiempre(x: SecretoGuardado, ident: IdentidadMCP, tipo: 'api' | 'comando', ok: (regla: string) => boolean): boolean {
    return (x.siempre ?? []).some((r) => r.oficina === ident.oficina && r.agente === ident.agente && r.tipo === tipo && ok(r.regla))
  }

  private anotarUso(nombres: string[], u: UsoSecreto, estadoSecreto?: 'valido' | 'invalido') {
    this.almacen.cambiar((l) => {
      for (const x of l) {
        if (!nombres.includes(x.nombre)) continue
        x.usos = [...(x.usos ?? []), u].slice(-LimitesSecretos.usos)
        if (estadoSecreto) { x.estado = estadoSecreto; x.verificado = u.ts }
      }
    })
  }

  // ---- lo que comparten api y comando ----

  /** El agente y sus secretos: los que puede usar (para redactar) y un lector de valores de los que nombra. */
  private delAgente(ident: IdentidadMCP): { ag?: Oficina['agentes'][number]; o?: Oficina; permitidos: string[] } {
    let o: Oficina
    try { o = OficinaStore.leer(ident.oficina) } catch { return { permitidos: [] } }
    const ag = o.agentes.find((a) => a.id === ident.agente)
    return { ag, o, permitidos: ag ? SecretosAgente.nombres(ag) : [] }
  }

  /** Revisa que el agente pueda usar cada secreto y cada campo nombrado. Devuelve un error o los secretos. */
  private resolver(permitidos: string[], nombres: string[], refs: Ref[]): string | SecretoGuardado[] {
    const out: SecretoGuardado[] = []
    for (const n of nombres) {
      if (!permitidos.includes(n)) return `No tenés el secreto «${sanear(n)}». Pedile a la persona que lo prenda en tu ficha › Permisos.`
      const x = this.almacen.get(n)
      if (!x) return `El secreto «${n}» ya no existe. Se agregan en Ajustes › Secretos.`
      out.push(x)
    }
    for (const r of refs) {
      const x = out.find((y) => y.nombre === r.secreto)!
      if (!x.campos.some((c) => c.nombre === r.campo)) return `«${r.secreto}» no tiene el campo «${r.campo}» (tiene ${x.campos.map((c) => c.nombre).join(', ')}).`
    }
    return out
  }

  /** Lee los valores: undefined si alguno no se puede descifrar. Redacta con todos los secretos del agente. */
  private valores(permitidos: string[], usados: SecretoGuardado[]): ValoresAgente | string {
    const leidos = new Map<string, string>()
    for (const x of usados) for (const c of x.campos) {
      const v = this.almacen.valor(x, c.nombre)
      if (v === undefined) return `No pude leer el secreto «${x.nombre}». La persona lo tiene que volver a cargar en Ajustes › Secretos.`
      leidos.set(`${x.nombre}.${c.nombre}`, v)
    }
    const todos: { valor: string; etiqueta: string }[] = []
    for (const n of permitidos) {
      const x = this.almacen.get(n)
      if (!x) continue
      for (const c of x.campos) { const v = leidos.get(`${n}.${c.nombre}`) ?? this.almacen.valor(x, c.nombre); if (v !== undefined) todos.push({ valor: v, etiqueta: `${n}.${c.nombre}` }) }
    }
    return {
      valor: (s, c) => leidos.get(`${s}.${c}`) ?? '',
      redactar: (t) => SecretosPuros.redactar(t, todos),
    }
  }

  /** Pide permiso (o mira si ya está permitido siempre). undefined = sigue; un texto = error para el agente. */
  private async permiso(p: { token: string; ident: IdentidadMCP; usados: SecretoGuardado[]; tipo: 'api' | 'comando'; reglas: string[]; coincide: (regla: string) => boolean;
    herramienta: string; input: Obj; descripcion: string; detalle: string; reglasVisibles: string[]; queEs: string }): Promise<string | undefined> {
    if (p.usados.every((x) => this.tieneSiempre(x, p.ident, p.tipo, p.coincide))) return undefined
    const nombres = p.usados.map((x) => x.nombre)
    if (!p.ident.interactivo) {
      return `${p.queEs} y en una corrida sin la persona solo pasa lo permitido siempre. Pedile que lo permita desde una charla.`
    }
    const permisos = mcpDe(this.s)?.permisos
    if (!permisos) return 'No puedo pedirle permiso a la persona ahora.'
    const d = await permisos.pedir({
      token: p.token, identidad: p.ident, herramienta: p.herramienta, input: p.input, descripcion: p.descripcion, detalle: p.detalle,
      reglas: p.reglas.length ? p.reglasVisibles : [],
      alSiempre: () => { for (const r of p.reglas) this.agregarSiempre(nombres, { oficina: p.ident.oficina, agente: p.ident.agente, tipo: p.tipo, regla: r }) },
    })
    this.s.log.info(`secretos: permiso agente=${p.ident.agente} secretos=${nombres.join(',')} ${p.tipo} decision=${d ?? 'sin respuesta'}`)
    if (d === 'rechazar') return 'La persona no lo permitió. No lo intentes de otra forma.'
    if (d === undefined) return 'Nadie respondió el pedido de permiso a tiempo. No lo intentes de otra forma: avisá qué necesitás.'
    return undefined
  }

  // ---- la llamada ----

  async llamar(p: { host: string; metodo: string; url: URL; cabeceras: Record<string, string>; cuerpo?: string; redactar: (t: string) => string }): Promise<ResultadoLlamada> {
    const cab: Record<string, string> = { 'User-Agent': 'Oficina', Accept: 'application/json', ...p.cabeceras }
    if (p.cuerpo !== undefined && !Object.keys(cab).some((k) => k.toLowerCase() === 'content-type')) cab['Content-Type'] = 'application/json'
    const r = await this.hacerFetch(p.url, { method: p.metodo, headers: cab, body: p.cuerpo, redirect: 'manual', signal: AbortSignal.timeout(LimitesSecretos.timeoutMs) })
    const buf = p.metodo === 'HEAD' ? Buffer.alloc(0) : Buffer.from(await r.arrayBuffer())
    const recortado = buf.length > LimitesSecretos.maxRespuesta
    const texto = p.redactar(sanear(buf.subarray(0, LimitesSecretos.maxRespuesta).toString('utf8')))
    const res: ResultadoLlamada = { estado: r.status, tipo: (r.headers.get('content-type') ?? '').split(';')[0]!.trim(), texto, recortado }
    // una redirección: solo se cuenta adónde, y solo si es al mismo host (los valores no la siguen)
    const loc = r.headers.get('location')
    if (loc && r.status >= 300 && r.status < 400) {
      try {
        const u = new URL(loc, p.url)
        if (u.host === p.host) res.ubicacion = p.redactar(u.pathname + u.search)
      } catch {}
    }
    return res
  }

  /** «Probar»: un GET a la ruta de prueba del primer host, con los encabezados automáticos. `{ok, estado, mensaje}`. */
  async probar(x: Pick<SecretoGuardado, 'hosts' | 'encabezados' | 'prueba' | 'servicio'>, campo: (c: string) => string | undefined): Promise<Obj> {
    const host = x.hosts[0]
    if (!x.prueba || !host || x.encabezados.length === 0) throw new ErrorAPI(400, 'Para probarlo hace falta un host, un encabezado automático y una ruta de prueba (una que solo lea, por ejemplo /v1/me).')
    const url = SecretosPuros.url(host, x.prueba)
    if (!url) throw new ErrorAPI(400, 'La ruta de prueba no sirve.')
    const cabeceras: Record<string, string> = {}
    const valores: { valor: string; etiqueta: string }[] = []
    for (const e of x.encabezados) {
      const v = SecretosPuros.plantilla(e.valor, (c) => { const y = campo(c); if (y !== undefined) valores.push({ valor: y, etiqueta: c }); return y })
      if (v === undefined) throw new ErrorAPI(400, `Falta un campo de «${e.cabecera}».`)
      cabeceras[e.cabecera] = v
    }
    let r: ResultadoLlamada
    try {
      r = await this.llamar({ host, metodo: 'GET', url, cabeceras, redactar: (t) => SecretosPuros.redactar(t, valores) })
    } catch (e) {
      return { ok: false, estado: null, mensaje: `No pude llegar a ${host}: ${e instanceof Error ? sanear(e.message) : 'error de red'}.` }
    }
    let ok = r.estado >= 200 && r.estado < 300
    let mensaje = ok ? 'Funciona.' : r.estado === 401 || r.estado === 403 ? `${host} rechazó los datos (${r.estado}).` : `${host} respondió ${r.estado}.`
    if (x.servicio === 'cloudflare' && ok) {
      try {
        const st = (JSON.parse(r.texto) as { result?: { status?: string } }).result?.status
        if (st && st !== 'active') { ok = false; mensaje = `Cloudflare dice que el token está «${sanear(st)}».` }
        else mensaje = 'Token válido · activo.'
      } catch {}
    }
    return { ok, estado: r.estado, mensaje }
  }

  async probarGuardado(nombre: string): Promise<Obj> {
    const x = this.almacen.get(nombre)
    if (!x) throw new ErrorAPI(404, 'No existe ese secreto.')
    if (!this.almacen.legible(x)) throw new ErrorAPI(409, 'No pude leer el secreto (¿cambió el llavero?). Volvé a cargar sus valores.')
    const r = await this.probar(x, (c) => this.almacen.valor(x, c))
    if (typeof r.estado === 'number') {
      this.almacen.cambiar((l) => {
        const y = l.find((z) => z.nombre === nombre)
        if (!y) return
        y.verificado = Date.now() / 1000
        if (r.ok) y.estado = 'valido'
        else if (r.estado === 401) y.estado = 'invalido'
      })
    }
    return r
  }

  // ---- herramienta `api` ----

  async api(token: string, ident: IdentidadMCP, args: Obj): Promise<MCPResultado> {
    const { ag, permitidos } = this.delAgente(ident)
    if (!ag) return MCPResultados.error('No pude leer la oficina.')
    const principal = typeof args.secreto === 'string' && args.secreto.trim() !== '' ? args.secreto.trim().toLowerCase() : undefined
    const refs = [...SecretosPuros.refs(args.ruta), ...SecretosPuros.refs(args.consulta), ...SecretosPuros.refs(args.cuerpo), ...SecretosPuros.refs(args.cabeceras)]
    const nombres = [...new Set([...(principal ? [principal] : []), ...refs.map((r) => r.secreto)])]
    if (nombres.length === 0) return MCPResultados.error('Nombrá un secreto («secreto») o usá {{secreto.campo}} donde va cada valor.')
    const usados = this.resolver(permitidos, nombres, refs)
    if (typeof usados === 'string') return MCPResultados.error(usados)
    const prin = principal ? usados.find((x) => x.nombre === principal) : undefined

    // el host: el que dice el agente, o el único del secreto
    const hostPedido = typeof args.host === 'string' && args.host.trim() !== '' ? args.host.trim().toLowerCase() : undefined
    const base = prin ?? usados[0]!
    if (base.hosts.length === 0) return MCPResultados.error(`«${base.nombre}» no tiene hosts: solo se usa en comandos.`)
    const host = hostPedido ?? (base.hosts.length === 1 ? base.hosts[0]! : undefined)
    if (!host) return MCPResultados.error(`Decí a qué host («host»): ${base.hosts.join(', ')}.`)
    for (const x of usados) {
      if (!x.hosts.includes(host)) return MCPResultados.error(`«${x.nombre}» solo se puede mandar a ${x.hosts.length ? x.hosts.join(', ') : 'ningún host (solo comandos)'}.`)
    }
    if ('url' in args || (typeof args.ruta === 'string' && /^[a-z]+:/i.test(args.ruta.trim()))) {
      return MCPResultados.error(`Usá «host» y una ruta que empiece con / (por ejemplo /client/v4/...), no una URL.`)
    }
    const metodo = typeof args.metodo === 'string' ? args.metodo.trim().toUpperCase() : 'GET'
    if (!(metodosAPI as readonly string[]).includes(metodo)) return MCPResultados.error(`«metodo» tiene que ser ${metodosAPI.join(', ')}.`)
    const rutaPlantilla = SecretosPuros.ruta(args.ruta)
    if (!rutaPlantilla) return MCPResultados.error('«ruta» tiene que empezar con / y no llevar espacios, # ni \\.')
    if (args.cuerpo !== undefined && args.cuerpo !== null && soloLeen.has(metodo)) return MCPResultados.error(`${metodo} no lleva cuerpo.`)
    const extra: Record<string, string> = {}
    if (esObjeto(args.cabeceras)) {
      const ents = Object.entries(args.cabeceras)
      if (ents.length > LimitesSecretos.maxCabecerasExtra) return MCPResultados.error(`Hasta ${LimitesSecretos.maxCabecerasExtra} encabezados.`)
      for (const [k, v] of ents) {
        if (!reCabecera.test(k) || cabecerasVedadas.has(k.toLowerCase()) || k.toLowerCase().startsWith('proxy-')) return MCPResultados.error(`No podés poner el encabezado «${sanear(k)}».`)
        if (typeof v !== 'string' || v.length > 1000 || /[\u0000-\u001f\u007f]/.test(v)) return MCPResultados.error(`El valor de «${k}» no sirve.`)
        extra[k] = v
      }
    }

    // la URL sin valores (para el permiso y la regla): los {{…}} quedan a la vista tal cual
    const urlVisible = SecretosPuros.url(host, rutaPlantilla, esObjeto(args.consulta) ? args.consulta : undefined)
    if (!urlVisible) return MCPResultados.error(`Esa ruta se iría de ${host}.`)
    const cuerpoVisible = args.cuerpo === undefined || args.cuerpo === null ? undefined : typeof args.cuerpo === 'string' ? args.cuerpo : JSON.stringify(args.cuerpo)
    if (cuerpoVisible !== undefined && Buffer.byteLength(cuerpoVisible) > LimitesSecretos.maxCuerpoPedido) return MCPResultados.error('El cuerpo es demasiado grande (hasta 100 KB).')

    if (!soloLeen.has(metodo)) {
      const pathVisible = decodeURIComponent(urlVisible.pathname)
      const regla = SecretosPuros.regla(metodo, host, pathVisible)
      const nombresTxt = nombres.join(', ')
      const e = await this.permiso({
        token, ident, usados, tipo: 'api', reglas: [regla], coincide: (r) => SecretosPuros.coincide(r, metodo, host, pathVisible),
        herramienta: 'mcp__hq__api', input: args, queEs: `Esta llamada cambia algo (${metodo})`,
        descripcion: `Usar ${nombres.length === 1 ? 'el secreto' : 'los secretos'} ${nombres.map((n) => `«${n}»`).join(', ')}`,
        detalle: `${metodo} https://${host}${decodeURIComponent(urlVisible.pathname + urlVisible.search)}${cuerpoVisible !== undefined ? '\n' + cuerpoVisible : ''}`,
        reglasVisibles: [`Secreto(${nombresTxt}: ${regla})`],
      })
      if (e) return MCPResultados.error(e)
    }

    if (!mcpDe(this.s)?.tokens.tomar(token, 'secretos', LimitesSecretos.llamadasPorCorrida)) {
      return MCPResultados.error(`Ya hiciste ${LimitesSecretos.llamadasPorCorrida} usos de secretos en esta corrida.`)
    }
    const vs = this.valores(permitidos, usados)
    if (typeof vs === 'string') return MCPResultados.error(vs)

    // con los valores
    const ruta = SecretosPuros.reemplazar(rutaPlantilla, vs.valor, encodeURIComponent)
    const consulta = esObjeto(args.consulta) ? (SecretosPuros.reemplazarJSON(args.consulta, vs.valor) as Obj) : undefined
    const url = SecretosPuros.url(host, ruta, consulta)
    if (!url) return MCPResultados.error(`Esa ruta se iría de ${host}.`)
    const cabeceras: Record<string, string> = {}
    for (const [k, v] of Object.entries(extra)) cabeceras[k] = SecretosPuros.reemplazar(v, vs.valor)
    for (const e of prin?.encabezados ?? []) {
      if (Object.keys(cabeceras).some((k) => k.toLowerCase() === e.cabecera.toLowerCase())) continue
      cabeceras[e.cabecera] = SecretosPuros.plantilla(e.valor, (c) => vs.valor(prin!.nombre, c)) ?? ''
    }
    const cuerpo = args.cuerpo === undefined || args.cuerpo === null ? undefined
      : typeof args.cuerpo === 'string' ? SecretosPuros.reemplazar(args.cuerpo, vs.valor) : JSON.stringify(SecretosPuros.reemplazarJSON(args.cuerpo, vs.valor))

    const uso: UsoSecreto = { ts: Date.now() / 1000, oficina: ident.oficina, agente: ident.agente, metodo, ruta: host + decodeURIComponent(urlVisible.pathname), estado: null }
    let r: ResultadoLlamada
    try {
      r = await this.llamar({ host, metodo, url, cabeceras, cuerpo, redactar: vs.redactar })
    } catch (e) {
      this.anotarUso(nombres, uso)
      return MCPResultados.error(e instanceof Error && e.name === 'TimeoutError' ? `${host} no respondió en ${LimitesSecretos.timeoutMs / 1000} s.` : `No pude llegar a ${host}.`)
    }
    uso.estado = r.estado
    this.anotarUso(nombres, uso, r.estado === 401 ? 'invalido' : r.estado >= 200 && r.estado < 300 ? 'valido' : undefined)
    this.s.log.info(`secretos: agente=${ident.agente} secretos=${nombres.join(',')} ${metodo} ${host}${urlVisible.pathname} -> ${r.estado}`)

    const out: Obj = { estado: r.estado }
    if (r.tipo) out.tipo = r.tipo
    let cuerpoResp: unknown = r.texto
    if (/json/.test(r.tipo) && !r.recortado) { try { cuerpoResp = JSON.parse(r.texto) } catch {} }
    if (r.texto !== '') out.cuerpo = cuerpoResp
    if (r.ubicacion) out.ubicacion = r.ubicacion
    if (r.recortado) out.aviso = `La respuesta pasaba de ${LimitesSecretos.maxRespuesta / 1000} KB y se recortó: pedí menos (filtros, paginado).`
    if (r.estado === 401) out.aviso = `${host} rechazó los datos. La persona tiene que revisarlos en Ajustes › Secretos.`
    return r.estado >= 400 ? MCPResultados.error(jsonCompacto(out)) : MCPResultados.ok(jsonCompacto(out))
  }

  // ---- herramienta `comando` ----

  async comando(token: string, ident: IdentidadMCP, args: Obj): Promise<MCPResultado> {
    const { ag, o, permitidos } = this.delAgente(ident)
    if (!ag || !o) return MCPResultados.error('No pude leer la oficina.')
    const cmd = typeof args.comando === 'string' ? args.comando.trim() : ''
    if (cmd === '' || cmd.length > LimitesSecretos.maxComando) return MCPResultados.error(`«comando» va con el comando a correr (hasta ${LimitesSecretos.maxComando} caracteres).`)
    if (/\{\{/.test(cmd)) return MCPResultados.error('Los valores van en «variables» (por ejemplo {CLOUDFLARE_API_TOKEN: "{{cloudflare.token}}"}) y el comando los usa como variables de entorno: no escribas {{…}} en el comando.')
    const vars: Record<string, string> = {}
    if (args.variables !== undefined) {
      if (!esObjeto(args.variables)) return MCPResultados.error('«variables» va como {NOMBRE: "{{secreto.campo}}"}.')
      const ents = Object.entries(args.variables)
      if (ents.length > LimitesSecretos.maxVariables) return MCPResultados.error(`Hasta ${LimitesSecretos.maxVariables} variables.`)
      for (const [k, v] of ents) {
        if (!SecretosPuros.variableValida(k)) return MCPResultados.error(`No podés usar la variable «${sanear(k)}».`)
        if (typeof v !== 'string' || v.length > 1000) return MCPResultados.error(`El valor de «${k}» tiene que ser un texto.`)
        vars[k] = v
      }
    }
    const refs = SecretosPuros.refs(vars)
    const nombres = [...new Set(refs.map((r) => r.secreto))]
    if (nombres.length === 0) return MCPResultados.error('Ninguna variable usa un secreto ({{secreto.campo}}). Para un comando sin secretos usá Bash.')
    const usados = this.resolver(permitidos, nombres, refs)
    if (typeof usados === 'string') return MCPResultados.error(usados)
    for (const x of usados) if (!x.comandos) return MCPResultados.error(`«${x.nombre}» no está habilitado para comandos (solo para llamadas a la API). La persona lo puede prender en Ajustes › Secretos.`)

    // carpeta: la de la oficina o una carpeta de trabajo
    let cwd = ident.oficina
    if (typeof args.carpeta === 'string' && args.carpeta.trim() !== '') {
      const c = args.carpeta.trim()
      const abs = path.isAbsolute(c) ? path.resolve(c) : path.resolve(ident.oficina, c)
      const rel = path.relative(ident.oficina, abs)
      const enOficina = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
      if (!enOficina && !enCarpetaTrabajo(o, abs)) return MCPResultados.error('La carpeta tiene que estar dentro de la oficina o de una carpeta de trabajo.')
      try { if (!fs.statSync(abs).isDirectory()) throw new Error() } catch { return MCPResultados.error('Esa carpeta no existe.') }
      cwd = abs
    }

    const reglas = PermisosVivos.reglasSugeridas('Bash', { command: cmd })
    const nombresTxt = nombres.join(', ')
    const varsTxt = Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n')
    // «siempre» de comandos: cada parte del comando (programa y subcomando) tiene que estar permitida en cada secreto
    const yaPermitido = reglas.length > 0 && usados.every((x) => reglas.every((r) => this.tieneSiempre(x, ident, 'comando', (y) => y === r)))
    if (!yaPermitido) {
      const e = await this.permiso({
        token, ident, usados, tipo: 'comando', reglas, coincide: () => false, herramienta: 'mcp__hq__comando', input: args,
        queEs: 'Un comando con secretos pide permiso',
        descripcion: `Correr un comando con ${nombres.length === 1 ? 'el secreto' : 'los secretos'} ${nombres.map((n) => `«${n}»`).join(', ')}`,
        detalle: `${cmd}\n\n${varsTxt}${cwd !== ident.oficina ? `\nEn: ${cwd}` : ''}`,
        reglasVisibles: reglas.map((r) => `Secreto(${nombresTxt}: correr ${r.replace(/^Bash\(/, '').replace(/(:\*)?\)$/, '')})`),
      })
      if (e) return MCPResultados.error(e)
    }

    if (!mcpDe(this.s)?.tokens.tomar(token, 'secretos', LimitesSecretos.llamadasPorCorrida)) {
      return MCPResultados.error(`Ya hiciste ${LimitesSecretos.llamadasPorCorrida} usos de secretos en esta corrida.`)
    }
    const vs = this.valores(permitidos, usados)
    if (typeof vs === 'string') return MCPResultados.error(vs)
    const env: NodeJS.ProcessEnv = { ...this.s.env }
    delete env[variableTokenMCP]
    for (const [k, v] of Object.entries(vars)) env[k] = SecretosPuros.reemplazar(v, vs.valor)

    const r = await correrComando(cmd, cwd, env, LimitesSecretos.timeoutComandoMs, LimitesSecretos.maxSalidaComando)
    const programa = (cmd.split(/\s+/)[0] ?? '').slice(0, 60)
    this.anotarUso(nombres, { ts: Date.now() / 1000, oficina: ident.oficina, agente: ident.agente, metodo: 'CMD', ruta: programa, estado: r.codigo })
    this.s.log.info(`secretos: agente=${ident.agente} secretos=${nombres.join(',')} comando ${programa} -> ${r.codigo ?? 'sin código'}`)
    const out: Obj = { codigo: r.codigo }
    const salida = vs.redactar(sanear(r.salida)), errores = vs.redactar(sanear(r.errores))
    if (salida !== '') out.salida = salida
    if (errores !== '') out.errores = errores
    if (r.vencido) out.aviso = `Se cortó: tardó más de ${LimitesSecretos.timeoutComandoMs / 1000} s.`
    else if (r.recortado) out.aviso = `La salida pasaba de ${LimitesSecretos.maxSalidaComando / 1000} KB y se recortó.`
    return r.codigo === 0 ? MCPResultados.ok(jsonCompacto(out)) : MCPResultados.error(jsonCompacto(out))
  }

  secretosDe(ident: IdentidadMCP): MCPResultado {
    const { permitidos } = this.delAgente(ident)
    const l = permitidos.map((n) => {
      const x = this.almacen.get(n)
      if (!x) return { secreto: n, disponible: false, nota: 'ya no existe' }
      const d: Obj = { secreto: n, campos: x.campos.map((c) => `{{${n}.${c.nombre}}}`), hosts: x.hosts, comandos: x.comandos, disponible: x.estado !== 'invalido' }
      if (x.descripcion) d.descripcion = x.descripcion
      if (x.encabezados.length) d.encabezadosAutomaticos = x.encabezados.map((e) => e.cabecera)
      if (x.estado === 'invalido') d.nota = 'la API rechazó los datos: la persona los tiene que revisar'
      return d
    })
    return MCPResultados.ok(jsonCompacto(l))
  }
}

/** Corre un comando con la shell del sistema (sh en Mac y Linux, cmd en Windows), sin entrada, con tiempo y salida acotados. */
export function correrComando(cmd: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number, maxSalida: number): Promise<{ codigo: number | null; salida: string; errores: string; vencido: boolean; recortado: boolean }> {
  return new Promise((resolve) => {
    const esWindows = process.platform === 'win32'
    let hijo
    try {
      hijo = spawn(cmd, { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: !esWindows })
    } catch (e) {
      resolve({ codigo: null, salida: '', errores: e instanceof Error ? e.message : 'no pude correr el comando', vencido: false, recortado: false })
      return
    }
    const partes = { salida: [] as Buffer[], errores: [] as Buffer[] }
    let n = 0, recortado = false, vencido = false
    const juntar = (k: 'salida' | 'errores') => (d: Buffer) => { if (n + d.length > maxSalida) { recortado = true; d = d.subarray(0, Math.max(0, maxSalida - n)) } n += d.length; if (d.length) partes[k].push(d) }
    hijo.stdout!.on('data', juntar('salida'))
    hijo.stderr!.on('data', juntar('errores'))
    const matar = () => { try { if (!esWindows && hijo.pid) process.kill(-hijo.pid, 'SIGKILL'); else hijo.kill('SIGKILL') } catch {} }
    const t = setTimeout(() => { vencido = true; matar() }, timeoutMs)
    hijo.on('error', (e) => partes.errores.push(Buffer.from(e.message)))
    hijo.on('close', (codigo) => {
      clearTimeout(t)
      resolve({ codigo, salida: Buffer.concat(partes.salida).toString('utf8'), errores: Buffer.concat(partes.errores).toString('utf8'), vencido, recortado })
    })
  })
}

// MARK: - MCP

export class HerramientasSecretos implements MCPHerramientas {
  constructor(private readonly sv: ServicioSecretos, private readonly token: string, private readonly identidad: IdentidadMCP) {}

  readonly definiciones: Obj[] = [
    {
      name: 'secretos',
      description: 'Los secretos que podés usar: sus campos (como {{secreto.campo}}), a qué hosts se pueden mandar y si sirven en comandos. Nunca ves los valores.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'api',
      description: 'Llamada HTTPS a uno de los hosts de un secreto. Escribí {{secreto.campo}} donde va cada valor (encabezados, consulta, cuerpo o ruta), '
        + 'o nombrá el secreto en «secreto» y van solos sus encabezados automáticos. La oficina pone los valores (vos nunca los ves) y te devuelve {estado, tipo, cuerpo} sin ellos. '
        + `GET y HEAD van solos; lo que cambia algo (POST, PUT, PATCH, DELETE) le pide permiso a la persona. Hasta ${LimitesSecretos.llamadasPorCorrida} usos de secretos por corrida y respuestas de hasta 100 KB.`,
      inputSchema: {
        type: 'object',
        properties: {
          secreto: { type: 'string', description: 'el secreto principal: van sus encabezados automáticos (ver secretos). Opcional si usás {{secreto.campo}}.' },
          host: { type: 'string', description: 'el host, si el secreto tiene más de uno' },
          metodo: { type: 'string', enum: [...metodosAPI], description: 'GET por defecto' },
          ruta: { type: 'string', description: 'la ruta en ese host, empezando con / (por ejemplo /client/v4/zones). No una URL.' },
          consulta: { type: 'object', description: 'parámetros de la consulta (?a=1&b=2), opcional' },
          cuerpo: { description: 'el cuerpo JSON (objeto) para POST, PUT o PATCH, opcional' },
          cabeceras: { type: 'object', description: 'encabezados, opcional. Por ejemplo {"X-Auth-Key": "{{cloudflare.clave}}"}' },
        },
        required: ['ruta'],
      },
    },
    {
      name: 'comando',
      description: 'Corre un comando (un CLI como wrangler, un script) con valores de secretos como variables de entorno, en la carpeta de la oficina o en una carpeta de trabajo. '
        + 'Los valores van en «variables» ({"CLOUDFLARE_API_TOKEN": "{{cloudflare.token}}"}), nunca en el comando. Devuelve {codigo, salida, errores} sin los valores. '
        + 'Siempre le pide permiso a la persona (salvo lo que ya permitió siempre). Solo con secretos habilitados para comandos.',
      inputSchema: {
        type: 'object',
        properties: {
          comando: { type: 'string', description: 'el comando, por ejemplo: wrangler deploy' },
          variables: { type: 'object', description: 'variables de entorno: {"NOMBRE": "{{secreto.campo}}"}' },
          carpeta: { type: 'string', description: 'carpeta donde correrlo (relativa a la oficina, o una carpeta de trabajo), opcional' },
        },
        required: ['comando', 'variables'],
      },
    },
  ]

  async llamar(nombre: string, argumentos: Obj): Promise<MCPResultado | undefined> {
    if (nombre === 'secretos') return this.sv.secretosDe(this.identidad)
    if (nombre === 'api') return this.sv.api(this.token, this.identidad, argumentos)
    if (nombre === 'comando') return this.sv.comando(this.token, this.identidad, argumentos)
    return undefined
  }
}

export function herramientasSecretos(s: Servicios, token: string, identidad: IdentidadMCP): MCPHerramientas | undefined {
  const sv = secretosDe(s)
  if (!sv || identidad.perfil === 'creador') return undefined
  let o: Oficina
  try { o = OficinaStore.leer(identidad.oficina) } catch { return undefined }
  const ag = o.agentes.find((a) => a.id === identidad.agente)
  if (!ag || SecretosAgente.nombres(ag).length === 0) return undefined
  return new HerramientasSecretos(sv, token, identidad)
}

// MARK: - rutas

export class SecretosRouter implements SubRouter {
  constructor(private readonly s: Servicios, private readonly sv: ServicioSecretos) {}

  async handle(method: string, p: string, _q: Query, body?: Buffer) {
    if (p !== '/api/secretos' && !p.startsWith('/api/secretos/')) return null
    return atrapar(async () => this.despachar(method, p.split('/').slice(3).map(decodeURIComponent), body))
  }

  private lista(): Obj {
    const act = this.s.oficinas.activa()
    return {
      cifrado: this.sv.almacen.cifrado,
      servicios: [...Object.entries(ServiciosConocidos).map(([id, c]) => ({ id, titulo: c.titulo, sub: c.sub, campos: c.campos, hosts: c.hosts, encabezados: c.encabezados })),
        { id: 'otro', titulo: 'Otro', sub: 'los campos que quieras', campos: [], hosts: [], encabezados: [] }],
      secretos: this.sv.almacen.lista().map((x) => this.sv.vista(x, act?.oficina, act?.carpeta)),
    }
  }

  private async despachar(method: string, partes: string[], body?: Buffer): Promise<Resp> {
    const b = objetoOpcional(body)
    const [nombre, sub] = partes
    if (partes.length === 0) {
      if (method === 'GET') return [200, this.lista()]
      if (method === 'POST') { this.sv.crear(b); return [200, this.lista()] }
      return no405
    }
    if (nombre === 'probar' && partes.length === 1) {
      if (method !== 'POST') return no405
      const f = this.sv.forma(b)
      const valores: Record<string, string> = {}
      if (esObjeto(b.campos)) for (const [k, v] of Object.entries(b.campos)) if (typeof v === 'string' && v.trim() !== '') valores[k.trim().toLowerCase()] = v.trim()
      if (typeof b.valor === 'string' && b.valor.trim() !== '' && f.camposServicio[0]) valores[f.camposServicio[0]] = b.valor.trim()
      if (Object.keys(valores).length === 0) throw new ErrorAPI(400, 'Pegá los valores para probarlo.')
      return [200, await this.sv.probar(f, (c) => valores[c])]
    }
    if (!this.sv.almacen.get(nombre!)) return [404, { error: 'No existe ese secreto.' }]
    if (partes.length === 1) {
      if (method === 'PUT') { this.sv.editar(nombre!, b); return [200, this.lista()] }
      if (method === 'DELETE') { this.sv.borrar(nombre!); return [200, this.lista()] }
      return no405
    }
    if (partes.length === 2 && sub === 'probar') {
      if (method !== 'POST') return no405
      const r = await this.sv.probarGuardado(nombre!)
      return [200, { ...r, ...this.lista() }]
    }
    if (partes.length === 2 && sub === 'usos') {
      if (method !== 'GET') return no405
      const act = this.s.oficinas.activa()
      const usos = [...(this.sv.almacen.get(nombre!)!.usos ?? [])].reverse().filter((u) => !act || u.oficina === act.carpeta).map((u) => this.sv.usoJSON(u, act?.oficina))
      return [200, { usos }]
    }
    if (partes.length === 2 && sub === 'siempre') {
      if (method !== 'DELETE') return no405
      const act = this.s.oficinas.requerirActiva()
      if (typeof b.agente !== 'string' || typeof b.regla !== 'string') throw new ErrorAPI(400, 'Faltan «agente» y «regla».')
      this.sv.quitarSiempre(nombre!, act.carpeta, b.agente, b.regla)
      return [200, this.lista()]
    }
    return [404, { error: 'no' }]
  }
}

// MARK: - instalación

export const secretosDe = (s: Servicios) => s.huecos.secretos as ServicioSecretos | undefined

export function instalar(s: Servicios) {
  const sv = new ServicioSecretos(s, s.huecos.secretosHost as HostSecretos | undefined)
  s.huecos.secretos = sv
  s.router.registrarExtra(new SecretosRouter(s, sv))
  mcpDe(s)?.registrarHerramientas(herramientasSecretos)
  // avisos calculados: un secreto que la API rechazó o que vence pronto
  s.avisos.fuentes.push(() => {
    const out = []
    for (const x of sv.almacen.lista()) {
      if (x.estado === 'invalido') {
        out.push({ id: `secreto:${x.nombre}:invalido`, tipo: 'secreto', agente: '', ref: x.nombre, creado: x.verificado ?? x.actualizado,
          texto: `${x.hosts[0] ?? 'La API'} rechazó el secreto «${x.nombre}»: revisalo en Ajustes › Secretos.` })
      } else if (x.vence) {
        const d = SecretosPuros.diasParaVencer(x.vence)
        if (d <= LimitesSecretos.diasAvisoVence) {
          out.push({ id: `secreto:${x.nombre}:vence`, tipo: 'secreto', agente: '', ref: x.nombre, creado: Date.parse(x.vence + 'T00:00:00Z') / 1000 - LimitesSecretos.diasAvisoVence * 86400,
            texto: d < 0 ? `El secreto «${x.nombre}» venció el ${x.vence}: cambialo en Ajustes › Secretos.` : `El secreto «${x.nombre}» vence ${d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`} (${x.vence}).` })
        }
      }
    }
    return out
  })
}

registrarModulo('secretos', 75, instalar)
