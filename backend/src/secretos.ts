// Secretos de la oficina (Ajustes › Secretos): tokens de API que la persona pega una sola vez y que los agentes usan sin
// verlos nunca. Boceto en bocetos/secretos/flujo-token.html.
//
// - Se guardan en `<datosDir>/secretos.json` (carpeta vedada a los agentes, datos-vedados.ts), cifrados con AES-256-GCM y
//   una clave que la carcasa guarda con el llavero del sistema (desktop/src/secretos.ts). Sin llavero (modo desarrollo o
//   un sistema sin cifrado) quedan en claro y Ajustes lo avisa.
// - Ninguna ruta devuelve el valor. No se loguea.
// - Un agente con el permiso «secreto:<nombre>» (permisos.ts, `SecretosAgente`) tiene las herramientas MCP `secretos` y
//   `api`: pide la llamada (método, ruta, cuerpo) y el backend la arma contra el host guardado, pone el encabezado y le
//   devuelve la respuesta sin el token. Lo que cambia algo (todo menos GET y HEAD) pide permiso a la persona con la tarjeta
//   de siempre (PermisosVivos), salvo que ya esté permitido «siempre» para ese agente; en una corrida sin la persona
//   (tareas, flujos) solo pasa lo permitido siempre.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { mcpDe, sanear } from './consultas.js'
import { ErrorAPI } from './errores.js'
import { jsonCompacto } from './json-swift.js'
import { esObjeto, objetoOpcional, type Obj } from './json.js'
import { MCPResultados, type IdentidadMCP, type MCPHerramientas, type MCPResultado } from './mcp-protocolo.js'
import { OficinaStore, type Oficina } from './oficina.js'
import { SecretosAgente } from './permisos.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { largo } from './validar.js'

// MARK: - tipos y límites

/** Lo que pone la carcasa: la clave (64 hex) para cifrar, guardada con el llavero. Las pruebas ponen también `fetch`. */
export type HostSecretos = {
  clave?: () => string | undefined
  fetch?: typeof fetch
}

export type ServicioSecreto = 'cloudflare' | 'github' | 'otro'

/** Servicios conocidos: host, cómo va el token y una ruta para probarlo. */
export const ServiciosConocidos: Record<Exclude<ServicioSecreto, 'otro'>, { titulo: string; host: string; cabecera: string; prefijo: string; prueba: string }> = {
  cloudflare: { titulo: 'Cloudflare', host: 'api.cloudflare.com', cabecera: 'Authorization', prefijo: 'Bearer', prueba: '/client/v4/user/tokens/verify' },
  github: { titulo: 'GitHub', host: 'api.github.com', cabecera: 'Authorization', prefijo: 'Bearer', prueba: '/user' },
}

export type UsoSecreto = { ts: number; oficina: string; agente: string; metodo: string; ruta: string; estado: number | null }
export type SiempreSecreto = { oficina: string; agente: string; regla: string }

export type SecretoGuardado = {
  nombre: string
  servicio: ServicioSecreto
  host: string
  cabecera: string
  /** Palabra antes del valor en el encabezado (`Bearer`); '' = el valor solo. */
  prefijo: string
  /** Ruta para «Probar» (GET). */
  prueba?: string
  /** `v1:<base64 iv|tag|cifrado>` con clave, `claro:<base64>` sin ella. */
  valor: string
  /** AAAA-MM-DD */
  vence?: string
  creado: number
  actualizado: number
  /** Lo último que se supo: válido (probado bien) o no válido (401 de la API). */
  estado?: 'valido' | 'invalido'
  verificado?: number
  /** Las llamadas que se hicieron (las últimas `Limites.usos`). */
  usos?: UsoSecreto[]
  /** Lo que la persona permitió «siempre» (por oficina y agente): `METODO /ruta/con/*`. */
  siempre?: SiempreSecreto[]
}

export const LimitesSecretos = {
  maxSecretos: 30,
  maxValor: 4096,
  usos: 200,
  llamadasPorCorrida: 30,
  maxCuerpoPedido: 100_000,
  maxRespuesta: 100_000,
  timeoutMs: 30_000,
  diasAvisoVence: 7,
  maxCabecerasExtra: 10,
  maxSiempre: 100,
}

export const metodosAPI = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const soloLeen = new Set(['GET', 'HEAD'])

// MARK: - lógica pura

export const reNombre = /^[a-z0-9][a-z0-9_-]{0,39}$/
const reHost = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const reCabecera = /^[A-Za-z0-9-]{1,40}$/
const rePrefijo = /^[A-Za-z][A-Za-z-]{0,15}$/
/** Encabezados que el agente no puede poner (los arma el backend o rompen la request). */
const cabecerasVedadas = new Set(['authorization', 'proxy-authorization', 'cookie', 'host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'keep-alive', 'expect'])

export const SecretosPuros = {
  hostValido: (h: string) => reHost.test(h) && !h.endsWith('.local') && !h.endsWith('.internal') && !h.endsWith('.localhost'),
  /** Sin saltos de línea ni caracteres de control (irían a un encabezado). */
  valorValido: (v: string) => v.length > 0 && largo(v) <= LimitesSecretos.maxValor && !/[\u0000-\u001f\u007f]/.test(v),
  fechaValida: (f: string) => /^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(f + 'T00:00:00Z')),

  /** La ruta que manda el agente, validada: empieza con `/` (no una URL), sin `//` al principio, `\`, `#`, `@` antes del
   *  path ni caracteres de control. undefined si no sirve. */
  ruta(r: unknown): string | undefined {
    if (typeof r !== 'string') return undefined
    const t = r.trim()
    if (!t.startsWith('/') || t.startsWith('//') || t.length > 2000 || /[\s\\#\u0000-\u001f\u007f]/.test(t)) return undefined
    return t
  },

  /** La URL final contra el host del secreto, o undefined si se escaparía de ese host. */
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

  /** Regla para «siempre»: el método y la ruta sin la consulta, con los segmentos que parecen ids cambiados por `*`. */
  regla(metodo: string, ruta: string): string {
    const p = ruta.split('?')[0]!
    const segs = p.split('/').map((s) => (SecretosPuros.pareceId(s) ? '*' : s))
    return `${metodo} ${segs.join('/')}`
  },
  pareceId(s: string): boolean {
    if (s === '') return false
    if (/^\d+$/.test(s)) return true
    if (/^[0-9a-f]{16,}$/i.test(s)) return true
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true
    // ids largos con letras y números mezclados (p. ej. 32 caracteres base62)
    return s.length >= 20 && /^[A-Za-z0-9_-]+$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s)
  },
  /** ¿La llamada entra en la regla? Mismo método y misma cantidad de segmentos; `*` vale por uno. */
  coincide(regla: string, metodo: string, ruta: string): boolean {
    const i = regla.indexOf(' ')
    if (i < 0 || regla.slice(0, i) !== metodo) return false
    const a = regla.slice(i + 1).split('/')
    const b = ruta.split('?')[0]!.split('/')
    return a.length === b.length && a.every((s, k) => s === '*' ? b[k] !== '' : s === b[k])
  },

  /** Saca el valor del texto en las formas en que suele aparecer (tal cual, en una URL, en base64 o escapado en JSON). */
  redactar(texto: string, valor: string, nombre: string): string {
    if (valor.length < 4) return texto
    const formas = new Set([valor, encodeURIComponent(valor), Buffer.from(valor).toString('base64'), JSON.stringify(valor).slice(1, -1)])
    let t = texto
    for (const f of formas) if (f.length >= 4) t = t.split(f).join(`[secreto ${nombre}]`)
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
      const l = esObjeto(o) && Array.isArray(o.secretos) ? (o.secretos as SecretoGuardado[]) : []
      this.cache = l.filter((x) => esObjeto(x) && typeof x.nombre === 'string' && typeof x.valor === 'string' && typeof x.host === 'string')
    } catch {
      this.cache = []
    }
    return this.cache
  }

  get(nombre: string): SecretoGuardado | undefined { return this.lista().find((x) => x.nombre === nombre) }

  /** El valor en claro: solo para armar una request, nunca para una respuesta. */
  valor(s: SecretoGuardado): string | undefined { return SecretosPuros.descifrar(s.valor, this.claveValida()) }

  sellar(valor: string): string { return SecretosPuros.cifrar(valor, this.claveValida()) }

  guardar(l: SecretoGuardado[]) {
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true })
    const tmp = this.archivo + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, secretos: l }, null, 1), { mode: 0o600 })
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

export class ServicioSecretos {
  readonly almacen: AlmacenSecretos
  private readonly hacerFetch: typeof fetch

  constructor(private readonly s: Servicios, host: HostSecretos = {}) {
    this.almacen = new AlmacenSecretos(path.join(s.config.datosDir, 'secretos.json'), host.clave ?? (() => undefined))
    this.hacerFetch = host.fetch ?? fetch
  }

  // ---- vistas (nunca con el valor) ----

  vista(x: SecretoGuardado, o?: Oficina, carpeta?: string): Obj {
    const d: Obj = {
      nombre: x.nombre, servicio: x.servicio, host: x.host, cabecera: x.cabecera, prefijo: x.prefijo,
      creado: x.creado, actualizado: x.actualizado, cifrado: x.valor.startsWith('v1:'),
      legible: this.almacen.valor(x) !== undefined,
    }
    if (x.prueba) d.prueba = x.prueba
    if (x.vence) { d.vence = x.vence; d.diasParaVencer = SecretosPuros.diasParaVencer(x.vence) }
    if (x.estado) d.estado = x.estado
    if (x.verificado) d.verificado = x.verificado
    const ult = (x.usos ?? []).at(-1)
    if (ult) d.ultimoUso = this.usoJSON(ult, o)
    if (o && carpeta !== undefined) {
      d.agentes = o.agentes.filter((a) => SecretosAgente.nombres(a).includes(x.nombre)).map((a) => ({ id: a.id, nombre: a.nombre }))
      d.siempre = (x.siempre ?? []).filter((r) => r.oficina === carpeta).map((r) => ({ agente: r.agente, nombre: o.agentes.find((a) => a.id === r.agente)?.nombre ?? r.agente, regla: r.regla }))
    }
    return d
  }

  usoJSON(u: UsoSecreto, o?: Oficina): Obj {
    return { ts: u.ts, agente: u.agente, nombre: o?.agentes.find((a) => a.id === u.agente)?.nombre ?? u.agente, metodo: u.metodo, ruta: u.ruta, estado: u.estado }
  }

  // ---- alta, cambios y baja ----

  crear(b: Obj): SecretoGuardado {
    const nombre = typeof b.nombre === 'string' ? b.nombre.trim().toLowerCase() : ''
    if (!reNombre.test(nombre)) throw new ErrorAPI(400, 'El nombre va en minúsculas, con letras, números, «-» o «_» (hasta 40).')
    if (this.almacen.get(nombre)) throw new ErrorAPI(409, `Ya hay un secreto «${nombre}». Usá «Reemplazar» para cambiar su valor.`)
    if (this.almacen.lista().length >= LimitesSecretos.maxSecretos) throw new ErrorAPI(400, `Máximo ${LimitesSecretos.maxSecretos} secretos.`)
    const forma = this.forma(b)
    const valor = typeof b.valor === 'string' ? b.valor.trim() : ''
    if (!SecretosPuros.valorValido(valor)) throw new ErrorAPI(400, 'Pegá el token (sin saltos de línea, hasta 4096 caracteres).')
    const vence = this.vence(b.vence)
    const ahora = Date.now() / 1000
    const x: SecretoGuardado = { nombre, ...forma, valor: this.almacen.sellar(valor), creado: ahora, actualizado: ahora }
    if (vence) x.vence = vence
    this.almacen.cambiar((l) => { l.push(x) })
    this.s.log.info(`secretos: guardado «${nombre}» para ${forma.host}`)
    return x
  }

  /** Servicio, host, encabezado, prefijo y ruta de prueba de un pedido de alta (o de «Probar» sin guardar). */
  forma(b: Obj): Pick<SecretoGuardado, 'servicio' | 'host' | 'cabecera' | 'prefijo' | 'prueba'> {
    const servicio = b.servicio === 'cloudflare' || b.servicio === 'github' || b.servicio === 'otro' ? b.servicio : undefined
    if (!servicio) throw new ErrorAPI(400, '«servicio» tiene que ser cloudflare, github u otro.')
    if (servicio !== 'otro') {
      const c = ServiciosConocidos[servicio]
      return { servicio, host: c.host, cabecera: c.cabecera, prefijo: c.prefijo, prueba: c.prueba }
    }
    const host = typeof b.host === 'string' ? b.host.trim().toLowerCase() : ''
    if (!SecretosPuros.hostValido(host)) throw new ErrorAPI(400, 'El host va sin https:// ni ruta, por ejemplo api.ejemplo.com.')
    const cabecera = typeof b.cabecera === 'string' && b.cabecera.trim() !== '' ? b.cabecera.trim() : 'Authorization'
    if (!reCabecera.test(cabecera) || ['host', 'cookie', 'content-length', 'transfer-encoding', 'connection'].includes(cabecera.toLowerCase())) {
      throw new ErrorAPI(400, 'El encabezado va con letras, números y «-» (por ejemplo Authorization o X-Api-Key).')
    }
    const pref = typeof b.prefijo === 'string' ? b.prefijo.trim() : cabecera.toLowerCase() === 'authorization' ? 'Bearer' : ''
    if (pref !== '' && !rePrefijo.test(pref)) throw new ErrorAPI(400, 'La palabra antes del token va sola, por ejemplo Bearer o Token.')
    const f: Pick<SecretoGuardado, 'servicio' | 'host' | 'cabecera' | 'prefijo' | 'prueba'> = { servicio, host, cabecera, prefijo: pref }
    if (b.prueba !== undefined && b.prueba !== null && b.prueba !== '') {
      const r = SecretosPuros.ruta(b.prueba)
      if (!r) throw new ErrorAPI(400, 'La ruta de prueba empieza con / (por ejemplo /v1/me).')
      f.prueba = r
    }
    return f
  }

  private vence(v: unknown): string | undefined {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v !== 'string' || !SecretosPuros.fechaValida(v)) throw new ErrorAPI(400, 'El vencimiento va como AAAA-MM-DD.')
    return v
  }

  reemplazar(nombre: string, b: Obj): SecretoGuardado {
    if (!this.almacen.get(nombre)) throw new ErrorAPI(404, 'No existe ese secreto.')
    const valor = typeof b.valor === 'string' ? b.valor.trim() : undefined
    if (valor !== undefined && !SecretosPuros.valorValido(valor)) throw new ErrorAPI(400, 'Pegá el token (sin saltos de línea, hasta 4096 caracteres).')
    const vence = 'vence' in b ? this.vence(b.vence) ?? null : undefined
    const x = this.almacen.cambiar((l) => {
      const x = l.find((y) => y.nombre === nombre)!
      if (valor !== undefined) { x.valor = this.almacen.sellar(valor); delete x.estado; delete x.verificado }
      if (vence === null) delete x.vence
      else if (vence !== undefined) x.vence = vence
      x.actualizado = Date.now() / 1000
      return x
    })
    if (valor !== undefined) this.s.log.info(`secretos: reemplazado «${nombre}»`)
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

  private agregarSiempre(nombre: string, r: SiempreSecreto) {
    this.almacen.cambiar((l) => {
      const x = l.find((y) => y.nombre === nombre)
      if (!x) return
      const s = x.siempre ?? []
      if (!s.some((y) => y.oficina === r.oficina && y.agente === r.agente && y.regla === r.regla)) s.push(r)
      x.siempre = s.slice(-LimitesSecretos.maxSiempre)
    })
  }

  private anotarUso(nombre: string, u: UsoSecreto, estadoSecreto?: 'valido' | 'invalido') {
    this.almacen.cambiar((l) => {
      const x = l.find((y) => y.nombre === nombre)
      if (!x) return
      x.usos = [...(x.usos ?? []), u].slice(-LimitesSecretos.usos)
      if (estadoSecreto) { x.estado = estadoSecreto; x.verificado = u.ts }
    })
  }

  // ---- la llamada ----

  /** Arma y manda la request con el token. El resultado ya viene sin el token. */
  async llamar(p: { host: string; cabecera: string; prefijo: string; valor: string; nombre: string; metodo: string; url: URL; cuerpo?: string; cabeceras?: Record<string, string> }): Promise<ResultadoLlamada> {
    const cab: Record<string, string> = { 'User-Agent': 'Oficina', Accept: 'application/json', ...(p.cabeceras ?? {}) }
    if (p.cuerpo !== undefined) cab['Content-Type'] = 'application/json'
    cab[p.cabecera] = p.prefijo ? `${p.prefijo} ${p.valor}` : p.valor
    const r = await this.hacerFetch(p.url, { method: p.metodo, headers: cab, body: p.cuerpo, redirect: 'manual', signal: AbortSignal.timeout(LimitesSecretos.timeoutMs) })
    const buf = p.metodo === 'HEAD' ? Buffer.alloc(0) : Buffer.from(await r.arrayBuffer())
    const recortado = buf.length > LimitesSecretos.maxRespuesta
    const texto = SecretosPuros.redactar(sanear(buf.subarray(0, LimitesSecretos.maxRespuesta).toString('utf8')), p.valor, p.nombre)
    const res: ResultadoLlamada = { estado: r.status, tipo: (r.headers.get('content-type') ?? '').split(';')[0]!.trim(), texto, recortado }
    // una redirección: solo se cuenta adónde, y solo si es al mismo host (el token no la sigue)
    const loc = r.headers.get('location')
    if (loc && r.status >= 300 && r.status < 400) {
      try {
        const u = new URL(loc, p.url)
        if (u.host === p.host) res.ubicacion = SecretosPuros.redactar(u.pathname + u.search, p.valor, p.nombre)
      } catch {}
    }
    return res
  }

  /** «Probar»: un GET a la ruta de prueba. `{ok, estado, mensaje}`. */
  async probar(x: Pick<SecretoGuardado, 'host' | 'cabecera' | 'prefijo' | 'prueba' | 'servicio'> & { nombre: string }, valor: string): Promise<Obj> {
    if (!x.prueba) throw new ErrorAPI(400, 'Para probarlo poné una ruta de prueba (una que solo lea, por ejemplo /v1/me).')
    const url = SecretosPuros.url(x.host, x.prueba)
    if (!url) throw new ErrorAPI(400, 'La ruta de prueba no sirve.')
    let r: ResultadoLlamada
    try {
      r = await this.llamar({ ...x, valor, metodo: 'GET', url })
    } catch (e) {
      return { ok: false, estado: null, mensaje: `No pude llegar a ${x.host}: ${e instanceof Error ? sanear(e.message) : 'error de red'}.` }
    }
    let ok = r.estado >= 200 && r.estado < 300
    let mensaje = ok ? 'Token válido.' : r.estado === 401 ? `${x.host} dice que el token no es válido (401).` : `${x.host} respondió ${r.estado}.`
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
    const v = this.almacen.valor(x)
    if (v === undefined) throw new ErrorAPI(409, 'No pude leer el secreto (¿cambió el llavero?). Reemplazalo.')
    const r = await this.probar(x, v)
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
    let o: Oficina
    try { o = OficinaStore.leer(ident.oficina) } catch { return MCPResultados.error('No pude leer la oficina.') }
    const ag = o.agentes.find((a) => a.id === ident.agente)
    const nombre = typeof args.secreto === 'string' ? args.secreto.trim().toLowerCase() : ''
    if (!ag || !SecretosAgente.nombres(ag).includes(nombre)) {
      return MCPResultados.error(`No tenés el secreto «${sanear(nombre)}». Pedile a la persona que lo prenda en tu ficha › Permisos.`)
    }
    const x = this.almacen.get(nombre)
    if (!x) return MCPResultados.error(`El secreto «${nombre}» ya no existe. Se agregan en Ajustes › Secretos.`)
    if ('url' in args || ('ruta' in args && typeof args.ruta === 'string' && /^[a-z]+:/i.test(args.ruta.trim()))) {
      return MCPResultados.error(`«${nombre}» solo sirve para ${x.host}. Usá una ruta (por ejemplo /client/v4/...), no una URL.`)
    }
    const metodo = typeof args.metodo === 'string' ? args.metodo.trim().toUpperCase() : 'GET'
    if (!(metodosAPI as readonly string[]).includes(metodo)) return MCPResultados.error(`«metodo» tiene que ser ${metodosAPI.join(', ')}.`)
    const ruta = SecretosPuros.ruta(args.ruta)
    if (!ruta) return MCPResultados.error('«ruta» tiene que empezar con / y no llevar espacios, # ni \\.')
    const url = SecretosPuros.url(x.host, ruta, esObjeto(args.consulta) ? args.consulta : undefined)
    if (!url) return MCPResultados.error(`Esa ruta se iría de ${x.host}.`)
    let cuerpo: string | undefined
    if (args.cuerpo !== undefined && args.cuerpo !== null) {
      if (soloLeen.has(metodo)) return MCPResultados.error(`${metodo} no lleva cuerpo.`)
      cuerpo = typeof args.cuerpo === 'string' ? args.cuerpo : JSON.stringify(args.cuerpo)
      if (Buffer.byteLength(cuerpo) > LimitesSecretos.maxCuerpoPedido) return MCPResultados.error('El cuerpo es demasiado grande (hasta 100 KB).')
    }
    const cabeceras: Record<string, string> = {}
    if (esObjeto(args.cabeceras)) {
      const ents = Object.entries(args.cabeceras)
      if (ents.length > LimitesSecretos.maxCabecerasExtra) return MCPResultados.error(`Hasta ${LimitesSecretos.maxCabecerasExtra} encabezados.`)
      for (const [k, v] of ents) {
        if (!reCabecera.test(k) || cabecerasVedadas.has(k.toLowerCase()) || k.toLowerCase() === x.cabecera.toLowerCase() || k.toLowerCase().startsWith('proxy-')) {
          return MCPResultados.error(`No podés poner el encabezado «${sanear(k)}».`)
        }
        if (typeof v !== 'string' || v.length > 500 || /[\u0000-\u001f\u007f]/.test(v)) return MCPResultados.error(`El valor de «${k}» no sirve.`)
        cabeceras[k] = v
      }
    }

    // lo que cambia algo pide permiso, salvo que ya esté permitido siempre
    if (!soloLeen.has(metodo)) {
      const permitido = (x.siempre ?? []).some((r) => r.oficina === ident.oficina && r.agente === ident.agente && SecretosPuros.coincide(r.regla, metodo, url.pathname))
      if (!permitido) {
        const regla = SecretosPuros.regla(metodo, url.pathname)
        if (!ident.interactivo) {
          return MCPResultados.error(`Esta llamada cambia algo (${metodo}) y en una corrida sin la persona solo pasa lo permitido siempre. Pedile que la permita desde una charla (queda «${nombre}: ${regla}»).`)
        }
        const permisos = mcpDe(this.s)?.permisos
        if (!permisos) return MCPResultados.error('No puedo pedirle permiso a la persona ahora.')
        const visible = url.pathname + url.search
        const d = await permisos.pedir({
          token, identidad: ident, herramienta: 'mcp__hq__api', input: args,
          descripcion: `Usar el secreto «${nombre}»`,
          detalle: `${metodo} https://${x.host}${visible}${cuerpo !== undefined ? '\n' + cuerpo : ''}`,
          reglas: [`Secreto(${nombre} ${regla})`],
          alSiempre: () => this.agregarSiempre(nombre, { oficina: ident.oficina, agente: ident.agente, regla }),
        })
        this.s.log.info(`secretos: permiso agente=${ident.agente} secreto=${nombre} ${metodo} decision=${d ?? 'sin respuesta'}`)
        if (d === 'rechazar') return MCPResultados.error(`La persona no permitió ${metodo} ${visible} con ${nombre}. No lo intentes de otra forma.`)
        if (d === undefined) return MCPResultados.error('Nadie respondió el pedido de permiso a tiempo. No lo intentes de otra forma: avisá qué necesitás.')
      }
    }

    if (!mcpDe(this.s)?.tokens.tomar(token, 'secretos-api', LimitesSecretos.llamadasPorCorrida)) {
      return MCPResultados.error(`Ya hiciste ${LimitesSecretos.llamadasPorCorrida} llamadas con secretos en esta corrida.`)
    }
    const valor = this.almacen.valor(x)
    if (valor === undefined) return MCPResultados.error(`No pude leer el secreto «${nombre}». La persona lo tiene que reemplazar en Ajustes › Secretos.`)

    const uso: UsoSecreto = { ts: Date.now() / 1000, oficina: ident.oficina, agente: ident.agente, metodo, ruta: url.pathname, estado: null }
    let r: ResultadoLlamada
    try {
      r = await this.llamar({ host: x.host, cabecera: x.cabecera, prefijo: x.prefijo, valor, nombre, metodo, url, cuerpo, cabeceras })
    } catch (e) {
      this.anotarUso(nombre, uso)
      const m = e instanceof Error && e.name === 'TimeoutError' ? `${x.host} no respondió en ${LimitesSecretos.timeoutMs / 1000} s.` : `No pude llegar a ${x.host}.`
      return MCPResultados.error(m)
    }
    uso.estado = r.estado
    this.anotarUso(nombre, uso, r.estado === 401 ? 'invalido' : r.estado >= 200 && r.estado < 300 ? 'valido' : undefined)
    this.s.log.info(`secretos: agente=${ident.agente} secreto=${nombre} ${metodo} ${url.pathname} -> ${r.estado}`)

    const out: Obj = { estado: r.estado }
    if (r.tipo) out.tipo = r.tipo
    let cuerpoResp: unknown = r.texto
    if (/json/.test(r.tipo) && !r.recortado) { try { cuerpoResp = JSON.parse(r.texto) } catch {} }
    if (r.texto !== '') out.cuerpo = cuerpoResp
    if (r.ubicacion) out.ubicacion = r.ubicacion
    if (r.recortado) out.aviso = `La respuesta pasaba de ${LimitesSecretos.maxRespuesta / 1000} KB y se recortó: pedí menos (filtros, paginado).`
    if (r.estado === 401) out.aviso = `${x.host} dice que el token no es válido. La persona lo tiene que reemplazar en Ajustes › Secretos.`
    return r.estado >= 400 ? MCPResultados.error(jsonCompacto(out)) : MCPResultados.ok(jsonCompacto(out))
  }

  secretosDe(ident: IdentidadMCP): MCPResultado {
    let o: Oficina
    try { o = OficinaStore.leer(ident.oficina) } catch { return MCPResultados.error('No pude leer la oficina.') }
    const ag = o.agentes.find((a) => a.id === ident.agente)
    const l = (ag ? SecretosAgente.nombres(ag) : []).map((n) => {
      const x = this.almacen.get(n)
      if (!x) return { secreto: n, disponible: false, nota: 'ya no existe' }
      const d: Obj = { secreto: n, host: x.host, servicio: x.servicio === 'otro' ? x.host : ServiciosConocidos[x.servicio].titulo, disponible: x.estado !== 'invalido' }
      if (x.estado === 'invalido') d.nota = 'el token no es válido: la persona lo tiene que reemplazar'
      return d
    })
    return MCPResultados.ok(jsonCompacto(l))
  }
}

// MARK: - MCP

export class HerramientasSecretos implements MCPHerramientas {
  constructor(private readonly sv: ServicioSecretos, private readonly token: string, private readonly identidad: IdentidadMCP) {}

  readonly definiciones: Obj[] = [
    {
      name: 'secretos',
      description: 'Los secretos (tokens de API) que podés usar con api: nombre y para qué host es cada uno. Nunca ves el valor.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'api',
      description: 'Llama a la API de un secreto: la oficina arma la request contra el host del secreto y pone el token (vos nunca lo ves). '
        + 'GET y HEAD van solos; lo que cambia algo (POST, PUT, PATCH, DELETE) le pide permiso a la persona. Devuelve {estado, tipo, cuerpo}. '
        + `Hasta ${LimitesSecretos.llamadasPorCorrida} llamadas por corrida y respuestas de hasta 100 KB.`,
      inputSchema: {
        type: 'object',
        properties: {
          secreto: { type: 'string', description: 'el nombre del secreto (ver secretos)' },
          metodo: { type: 'string', enum: [...metodosAPI], description: 'GET por defecto' },
          ruta: { type: 'string', description: 'la ruta en ese host, empezando con / (por ejemplo /client/v4/zones). No una URL.' },
          consulta: { type: 'object', description: 'parámetros de la consulta (?a=1&b=2), opcional' },
          cuerpo: { description: 'el cuerpo JSON (objeto) para POST, PUT o PATCH, opcional' },
          cabeceras: { type: 'object', description: 'encabezados extra (por ejemplo Accept), opcional. No el de autorización.' },
        },
        required: ['secreto', 'ruta'],
      },
    },
  ]

  async llamar(nombre: string, argumentos: Obj): Promise<MCPResultado | undefined> {
    if (nombre === 'secretos') return this.sv.secretosDe(this.identidad)
    if (nombre === 'api') return this.sv.api(this.token, this.identidad, argumentos)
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
      servicios: Object.entries(ServiciosConocidos).map(([id, c]) => ({ id, titulo: c.titulo, host: c.host })),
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
      const valor = typeof b.valor === 'string' ? b.valor.trim() : ''
      if (!SecretosPuros.valorValido(valor)) throw new ErrorAPI(400, 'Pegá el token para probarlo.')
      return [200, await this.sv.probar({ ...f, nombre: 'nuevo' }, valor)]
    }
    if (!this.sv.almacen.get(nombre!)) return [404, { error: 'No existe ese secreto.' }]
    if (partes.length === 1) {
      if (method === 'PUT') { this.sv.reemplazar(nombre!, b); return [200, this.lista()] }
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
  // avisos calculados: un token que la API rechazó o que vence pronto
  s.avisos.fuentes.push(() => {
    const out = []
    for (const x of sv.almacen.lista()) {
      if (x.estado === 'invalido') {
        out.push({ id: `secreto:${x.nombre}:invalido`, tipo: 'secreto', agente: '', ref: x.nombre, creado: x.verificado ?? x.actualizado,
          texto: `El token «${x.nombre}» no es válido para ${x.host}: reemplazalo en Ajustes › Secretos.` })
      } else if (x.vence) {
        const d = SecretosPuros.diasParaVencer(x.vence)
        if (d <= LimitesSecretos.diasAvisoVence) {
          out.push({ id: `secreto:${x.nombre}:vence`, tipo: 'secreto', agente: '', ref: x.nombre, creado: Date.parse(x.vence + 'T00:00:00Z') / 1000 - LimitesSecretos.diasAvisoVence * 86400,
            texto: d < 0 ? `El token «${x.nombre}» venció el ${x.vence}: reemplazalo en Ajustes › Secretos.` : `El token «${x.nombre}» vence ${d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`} (${x.vence}).` })
        }
      }
    }
    return out
  })
}

registrarModulo('secretos', 75, instalar)
