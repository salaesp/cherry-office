// Servidor de desarrollo (ServidorDev.swift): sirve la interfaz (`oficina/`) y `/api/*` en http://localhost:PUERTO.
// Defensas: por defecto solo escucha en 127.0.0.1 (HQ_BIND lo cambia), `Host` de loopback (contra DNS rebinding), `Origin` propio y
// `Content-Type: application/json` en las escrituras, estáticos en lista blanca con contención por realpath.
// Diferencia buscada con Swift: sin límite de tiempo por pedido (Swift cortaba a los 120 s y eso mataba chats largos).
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'
import { assetLinks } from './app-android.js'
import { ErrorDispositivos, esTipo, igualesSeguro, LimiteIntentos, type Dispositivo, type Dispositivos } from './dispositivos.js'
import { codificar } from './json.js'
import type { APIHandler, Query } from './router.js'
import { qrSvg } from './tailscale.js'
import { ErrorAPI } from './errores.js'
import { aceptarWS, esPedidoWS, rechazarWS as rechazarWSCrudo } from './ws-mini.js'
import type { Duplex } from 'node:stream'

/** La biblioteca sube archivos en base64 dentro del JSON (25 MB → ~34 MB). */
export const maxCuerpo = 40 * 1024 * 1024
// manifest.webmanifest, sw.js e iconos/: la oficina instalable en el celular (docs/plan-celular.md); isla.html: la isla de
// la app de escritorio (desktop/src/isla.ts)
const estaticos = new Set(['index.html', 'isla.html', 'logo-prospera.svg', 'manifest.webmanifest', 'sw.js'])
const comunes = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export type OpcionesServidor = {
  router: APIHandler
  /** La carpeta `oficina/` (index.html, ui/). */
  raizUI: string
  /** `oficina/vendor` (fuentes). */
  raizVendor: string
  puerto: number
  /** Nombres extra por los que se entra (HQ_HOSTS), p. ej. `alfred.tu-red.ts.net` detrás de `tailscale serve`: se
   *  aceptan como `Host` (con y sin el puerto) y como `Origin` por http y https. Por defecto, solo localhost. */
  hostsExtra?: string[]
  /** El registro (hq.log): ahí quedan los WebSocket rechazados (la llamada en vivo del charm que no llega al puente). */
  log?: { info(m: string): void }
  /** Dirección donde escucha (HQ_BIND). Por defecto 127.0.0.1; en Docker, 0.0.0.0 (se publica solo a localhost o a la red privada desde compose). */
  escuchar?: string
  /** Con esto, todo (la interfaz y la API) pide un dispositivo emparejado: token (`Authorization: Bearer`) o cookie de sesión.
   *  Sin esto, la oficina queda como siempre: protegida solo por quién llega a su dirección (docs/acceso.md). */
  dispositivos?: Dispositivos
  /** Clave del panel de Docker: solo vale para `/api/dispositivos*` y `GET /api/estado`, nunca para el resto. */
  claveAdmin?: string
  /** Dirección pública (HQ_URL_PUBLICA), para armar enlaces completos (detrás de `tailscale serve` el Host llega reescrito). */
  urlPublica?: string
  /** `POST /mcp-memoria` (memoria-externa.ts): un pedido MCP de un dispositivo de alcance «memoria». Solo con `dispositivos`. */
  mcpMemoria?: (cuerpo: Buffer, quien: Dispositivo) => Promise<string | undefined>
}

export const COOKIE = 'hq_sesion'

export class ServidorDev {
  private server?: http.Server
  private readonly hosts: Set<string>
  private readonly origenes: Set<string>
  private readonly limite = new LimiteIntentos()

  constructor(private readonly op: OpcionesServidor) {
    this.hosts = new Set([`localhost:${op.puerto}`, `127.0.0.1:${op.puerto}`])
    this.origenes = new Set([...this.hosts].map((h) => `http://${h}`))
    for (const x of op.hostsExtra ?? []) {
      const h = x.trim().toLowerCase()
      if (!/^[a-z0-9.-]+(:\d+)?$/.test(h)) continue
      for (const v of h.includes(':') ? [h] : [h, `${h}:${op.puerto}`]) {
        this.hosts.add(v)
        this.origenes.add(`http://${v}`)
        this.origenes.add(`https://${v}`)
      }
    }
  }

  /** ¿Se acepta este `Host`? El puerto de siempre (:443, :80) es lo mismo que sin puerto: el WebSocket del charm (ESP-IDF)
   *  siempre lo pone («alfred.tu-red.ts.net:443»), aunque el navegador no. */
  private hostPermitido(host: string | undefined): boolean {
    const h = String(host ?? '').toLowerCase()
    return this.hosts.has(h) || this.hosts.has(h.replace(/:(443|80)$/, ''))
  }

  /** Empieza a escuchar en 127.0.0.1:puerto. Rechaza si el puerto está ocupado. */
  arrancar(): Promise<void> {
    const server = http.createServer({ requestTimeout: 0, headersTimeout: 60_000, keepAliveTimeout: 0 }, (req, res) => {
      this.atender(req, res).catch(() => responder(res, 500, json({ error: 'error interno' })))
    })
    // los pocos caminos que son WebSocket (la llamada en vivo del charm): ver `abrirWS`
    server.on('upgrade', (req: http.IncomingMessage, socket: Duplex, cabeza: Buffer) => {
      this.abrirWS(req, socket, cabeza).catch(() => rechazarWSCrudo(socket, 503, 'error interno'))
    })
    this.server = server
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.op.puerto, this.op.escuchar || '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
  }

  cerrar(): Promise<void> {
    const s = this.server
    this.server = undefined
    // los WebSocket abiertos ya no son conexiones del servidor HTTP: closeAllConnections no los cierra
    for (const w of this.sockets) w.destroy()
    this.sockets.clear()
    if (!s) return Promise.resolve()
    return new Promise((r) => {
      s.close(() => r())
      s.closeAllConnections()
    })
  }

  private async atender(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.headers['transfer-encoding'] !== undefined) return responder(res, 501, json({ error: 'pedido inválido' }), true)
    const largo = req.headers['content-length']
    if (largo !== undefined && !/^\d+$/.test(largo)) return responder(res, 400, json({ error: 'pedido inválido' }), true)
    if (Number(largo ?? 0) > maxCuerpo) return responder(res, 413, json({ error: 'pedido inválido' }), true)
    const cuerpo = await leerCuerpo(req)
    const r = await this.manejar(req.method ?? 'GET', req.url ?? '/', req.headers, cuerpo, req.socket.remoteAddress ?? '')
    responder(res, r.status, r)
  }

  /** Un WebSocket de la API (Router.registrarWebSocket). Las mismas defensas que el resto, más estrictas: con la oficina
   *  protegida hace falta un token (`Authorization: Bearer`, nunca la cookie: un sitio ajeno no puede abrir un WebSocket con la
   *  sesión del navegador), y un `Origin` que venga tiene que ser el propio. */
  private readonly sockets = new Set<Duplex>()
  private async abrirWS(req: http.IncomingMessage, socket: Duplex, cabeza: Buffer) {
    const rechazarWS = (s: Duplex, status: number, motivo: string) => {
      try { this.op.log?.info(`websocket rechazado ${(req.url ?? '/').split('?')[0]}: ${status} ${motivo} (host ${String(req.headers.host ?? '')})`) } catch { /* sin registro */ }
      rechazarWSCrudo(s, status, motivo)
    }
    socket.on('error', () => socket.destroy())
    this.sockets.add(socket)
    socket.on('close', () => this.sockets.delete(socket))
    if (!esPedidoWS(req)) return rechazarWS(socket, 400, 'pedido inválido')
    const cab = req.headers
    if (!this.hostPermitido(cab.host)) return rechazarWS(socket, 403, 'host no permitido')
    const url = req.url ?? '/'
    const q = url.indexOf('?')
    const ruta = decodificar(q >= 0 ? url.slice(0, q) : url)
    const query = parsearQuery(q >= 0 ? url.slice(q + 1) : '')
    const abrir = this.op.router.webSocket?.(ruta)
    if (!abrir) return rechazarWS(socket, 404, 'no')
    if (cab.origin !== undefined && !this.origenes.has(String(cab.origin))) return rechazarWS(socket, 403, 'origen no permitido')
    if (this.op.dispositivos) {
      const cliente = String(cab['x-forwarded-for'] ?? '').split(',')[0]?.trim() || req.socket.remoteAddress || ''
      if (this.limite.bloqueado(cliente)) return rechazarWS(socket, 429, 'Demasiados intentos: esperá un minuto.')
      const bearer = /^Bearer\s+(\S+)$/i.exec(String(cab.authorization ?? ''))?.[1]
      const quien = bearer ? this.op.dispositivos.autenticar({ token: bearer }) : undefined
      if (!quien) { if (bearer) this.limite.falla(cliente); return rechazarWS(socket, 401, 'sin sesión') }
      if (quien.alcance === 'charm' && !ruta.startsWith('/api/charm/')) return rechazarWS(socket, 403, 'este dispositivo no tiene permiso para eso')
      if (quien.alcance === 'memoria') return rechazarWS(socket, 403, 'este dispositivo no tiene permiso para eso')
    }
    let atender: Awaited<ReturnType<typeof abrir>>
    try {
      atender = await abrir(query)
    } catch (e) {
      return rechazarWS(socket, e instanceof ErrorAPI ? e.status : 503, e instanceof ErrorAPI ? e.mensaje : 'error interno')
    }
    if (socket.destroyed) return
    atender(aceptarWS(req, socket, cabeza))
  }

  /** Un pedido completo → la respuesta (sin red: lógica igual a ServidorDev.manejar). */
  async manejar(metodo: string, url: string, cabeceras: http.IncomingHttpHeaders, cuerpo: Buffer, origen = ''): Promise<Salida> {
    if (!this.hostPermitido(cabeceras.host)) return json({ error: 'host no permitido' }, 403)
    const q = url.indexOf('?')
    const ruta = decodificar(q >= 0 ? url.slice(0, q) : url)
    const query = parsearQuery(q >= 0 ? url.slice(q + 1) : '')
    // el aviso de otro sistema que arranca un flujo (flujos-eventos.ts): sin sesión ni Origin, la llave es el token de la
    // dirección; los intentos con un token que no existe cuentan para el límite de intentos fallidos
    if (/^\/api\/eventos\/[^/]+$/.test(ruta)) {
      const cliente = String(cabeceras['x-forwarded-for'] ?? '').split(',')[0]?.trim() || origen
      if (this.limite.bloqueado(cliente)) return json({ error: 'Demasiados intentos: esperá un minuto.' }, 429)
      if (metodo !== 'POST') return json({ error: 'método no permitido' }, 405)
      const r = await this.op.router.handle('POST', ruta, query, cuerpo.length === 0 ? undefined : cuerpo)
      if (r.status === 404) this.limite.falla(cliente)
      return { status: r.status, tipo: 'application/json; charset=utf-8', cuerpo: r.json }
    }
    // la vuelta del inicio de sesión de un conector MCP (conectores-mcp-oauth.ts): el navegador viene del servidor de
    // autorización y puede no tener sesión de la oficina (otra compu, el navegador del sistema); la protege el `state`
    if (ruta === '/oauth/mcp/vuelta') {
      const cliente = String(cabeceras['x-forwarded-for'] ?? '').split(',')[0]?.trim() || origen
      if (this.limite.bloqueado(cliente)) return paginaAcceso(429, 'Demasiados intentos', 'Esperá un minuto y probá de nuevo.')
      if (metodo !== 'GET') return json({ error: 'método no permitido' }, 405)
      const r = await this.op.router.handle('GET', '/api/conectores/mcp/oauth/vuelta', query)
      let o: { titulo?: unknown; texto?: unknown } = {}
      try { o = JSON.parse(r.json.toString('utf8')) as typeof o } catch { /* respuesta rara */ }
      if (r.status === 400 && o.titulo === 'Este enlace ya no sirve') this.limite.falla(cliente)
      const salida = paginaAcceso(r.status === 200 ? 200 : 400, typeof o.titulo === 'string' ? o.titulo : 'No se pudo iniciar sesión', typeof o.texto === 'string' ? o.texto : 'Volvé a la oficina y probá de nuevo.')
      return { ...salida, cabeceras: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } }
    }
    let porToken = false
    let quien: Dispositivo | undefined
    if (this.op.dispositivos) {
      const p = this.puerta(metodo, ruta, query, cabeceras, cuerpo, origen)
      if ('status' in p) return p
      if (p.dispositivos) return await this.apiDispositivos(metodo, ruta, cabeceras, cuerpo, p)
      porToken = p.porToken
      quien = p.quien
    }
    // la memoria para los Claude de afuera: solo con la oficina protegida y un token de alcance «memoria»
    if (ruta === '/mcp-memoria') {
      if (!this.op.dispositivos || !this.op.mcpMemoria) return json({ error: 'no' }, 404)
      if (!quien || quien.alcance !== 'memoria' || !porToken) return json({ error: 'hace falta el token de memoria' }, 403)
      if (metodo !== 'POST') return json({ error: 'método no permitido' }, 405)
      if (!String(cabeceras['content-type'] ?? '').includes('application/json')) return json({ error: 'se espera JSON' }, 415)
      const r = await this.op.mcpMemoria(cuerpo, quien)
      return r === undefined ? { status: 202, tipo: 'text/plain; charset=utf-8', cuerpo: Buffer.alloc(0) } : { status: 200, tipo: 'application/json; charset=utf-8', cuerpo: Buffer.from(r) }
    }
    if (ruta === '/api' || ruta.startsWith('/api/')) {
      if (metodo !== 'GET') {
        // el Origin protege a las cookies (un sitio ajeno no puede escribir con la sesión del navegador); un token en el header no lo necesita
        const o = cabeceras.origin
        if (!porToken && (!o || !this.origenes.has(o))) return json({ error: 'origen no permitido' }, 403)
        const ct = String(cabeceras['content-type'] ?? '')
        // el charm manda el audio tal cual (WAV, o ADPCM por Bluetooth) y el firmware se sube como archivo (charm.ts); lo demás, JSON
        const audioCharm = (ruta === '/api/charm/voz' || ruta === '/api/charm/transcribir') && (ct.startsWith('audio/') || ct.startsWith('application/octet-stream'))
        const firmwareCharm = ruta === '/api/charm-firmware' && ct.startsWith('application/octet-stream')
        if (!ct.includes('application/json') && !audioCharm && !firmwareCharm && !(cuerpo.length === 0 && metodo === 'DELETE')) {
          return json({ error: 'se espera JSON' }, 415)
        }
      }
      const r = await this.op.router.handle(metodo, ruta, query, cuerpo.length === 0 ? undefined : cuerpo)
      // lo que no es JSON (la voz y el firmware del charm) va tal cual
      if (r.tipo) return { status: r.status, tipo: r.tipo, cuerpo: r.json }
      // comprimida si es grande: desde el celular por Tailscale (y en 3g) pesa lo que se baja, no el gzip
      if (r.json.length > 2048 && /\bgzip\b/.test(String(cabeceras['accept-encoding'] ?? ''))) {
        return { status: r.status, tipo: 'application/json; charset=utf-8', cuerpo: zlib.gzipSync(r.json, { level: 4 }), cabeceras: { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } }
      }
      return { status: r.status, tipo: 'application/json; charset=utf-8', cuerpo: r.json }
    }
    if (metodo !== 'GET' && metodo !== 'HEAD') return json({ error: 'método no permitido' }, 405)
    // la app de Android (Trusted Web Activity): ver app-android.ts
    if (ruta === '/.well-known/assetlinks.json') return json(assetLinks())
    const f = this.archivo(ruta)
    let a: Estatico
    try {
      if (!f) throw new Error()
      a = this.cache.leer(f, ruta === '/' || ruta === '/index.html' ? (html) => this.versionar(html) : undefined)
    } catch {
      return json({ error: 'no' }, 404)
    }
    // Lo que se pide con ?v=<hash> (index.html lo agrega a cada .js y .css de ui/) no cambia nunca: el navegador lo guarda
    // un año y no vuelve a preguntar. Lo demás se guarda pero se revalida cada vez (ETag → 304 sin cuerpo).
    const fijo = query.v !== undefined && query.v === a.hash
    const cab: Record<string, string> = {
      'Cache-Control': fijo ? 'private, max-age=31536000, immutable' : 'no-cache',
      ETag: `"${a.hash}"`, Vary: 'Accept-Encoding',
    }
    if (!fijo && String(cabeceras['if-none-match'] ?? '').split(',').some((x) => x.trim().replace(/^W\//, '') === `"${a.hash}"`)) {
      return { status: 304, tipo: a.tipo, cuerpo: Buffer.alloc(0), cabeceras: cab }
    }
    const gz = a.gz && /\bgzip\b/.test(String(cabeceras['accept-encoding'] ?? '')) ? a.gz : undefined
    if (gz) cab['Content-Encoding'] = 'gzip'
    const datos = gz ?? a.datos
    return { status: 200, tipo: a.tipo, cuerpo: metodo === 'HEAD' ? Buffer.alloc(0) : datos, cabeceras: cab }
  }

  private readonly cache = new CacheEstaticos()

  /** index.html con `?v=<hash del contenido>` en cada `ui/….js` y `ui/….css`: al cambiar un archivo cambia su dirección. */
  private versionar(html: string): string {
    return html.replace(/(\s(?:src|href)=")(ui\/[^"?#]+\.(?:js|css))"/g, (todo, pre: string, rel: string) => {
      const f = this.archivo('/' + rel)
      if (!f) return todo
      try {
        return `${pre}${rel}?v=${this.cache.leer(f).hash}"`
      } catch {
        return todo
      }
    })
  }


  /** Quién entra. Devuelve la respuesta si no pasa (o si es una ruta pública con su propia lógica), o a quién dejar pasar. */
  private puerta(metodo: string, ruta: string, query: Query, cab: http.IncomingHttpHeaders, cuerpo: Buffer, origen: string): Salida | Pase {
    const disp = this.op.dispositivos!
    const esApi = ruta === '/api' || ruta.startsWith('/api/')
    const cliente = String(cab['x-forwarded-for'] ?? '').split(',')[0]?.trim() || origen
    // lo que no tiene nada que proteger: el manifiesto y los íconos (el navegador los pide sin cookie) y la verificación de la app de Android
    if (metodo === 'GET' && (ruta === '/.well-known/assetlinks.json' || ruta === '/manifest.webmanifest' || ruta.startsWith('/iconos/'))) return { porToken: false }
    // `/entrar/<código>`: un GET no gasta un código de navegador, solo muestra el botón «Entrar», que lo canjea con un POST. Las
    // vistas previas de los chats (WhatsApp, Telegram…) y la precarga de Chrome abren el enlace antes que la persona y lo
    // gastaban: después decía «ya se usó». El ticket de la app de Android (30 s, lo abre ella misma) sigue entrando directo.
    if ((metodo === 'GET' || metodo === 'POST') && ruta.startsWith('/entrar/')) {
      if (this.limite.bloqueado(cliente)) return paginaAcceso(429, 'Demasiados intentos', 'Esperá un minuto y probá de nuevo.')
      const codigo = ruta.slice('/entrar/'.length)
      if (metodo === 'GET') {
        const tipo = disp.tipoCodigo(codigo)
        if (tipo === 'navegador') return paginaEntrar()
        if (tipo !== 'ticket') {
          this.limite.falla(cliente)
          return paginaAcceso(401, 'Este enlace ya no sirve', 'Venció o ya se usó. Pedí uno nuevo a quien administra la oficina.')
        }
      }
      try {
        const valor = disp.abrirSesion(codigo, nombreNavegador(String(cab['user-agent'] ?? '')))
        const seguro = String(cab['x-forwarded-proto'] ?? '').split(',')[0]?.trim() === 'https'
        return { status: metodo === 'POST' ? 303 : 302, tipo: 'text/plain; charset=utf-8', cuerpo: Buffer.alloc(0), cabeceras: {
          Location: destinoLocal(query.siguiente), 'Cache-Control': 'no-store',
          'Set-Cookie': `${COOKIE}=${valor}; Path=/; Max-Age=${90 * 24 * 3600}; HttpOnly; SameSite=Lax${seguro ? '; Secure' : ''}` } }
      } catch (e) {
        this.limite.falla(cliente)
        return paginaAcceso(401, 'Este enlace ya no sirve', 'Venció o ya se usó. Pedí uno nuevo a quien administra la oficina.')
      }
    }
    if (metodo === 'POST' && ruta === '/api/dispositivos/canjear') {
      if (this.limite.bloqueado(cliente)) return json({ error: 'Demasiados intentos: esperá un minuto.' }, 429)
      let b: Record<string, unknown> = {}
      try { b = JSON.parse(cuerpo.toString('utf8')) } catch { /* sin cuerpo */ }
      try { return json(disp.canjear(b.codigo, b.nombre)) } catch (e) {
        this.limite.falla(cliente)
        if (e instanceof ErrorDispositivos) return json({ error: e.message }, e.status)
        throw e
      }
    }
    const bearer = /^Bearer\s+(\S+)$/i.exec(String(cab.authorization ?? ''))?.[1]
    const cookie = leerCookie(String(cab.cookie ?? ''), COOKIE)
    // la clave del panel: solo para administrar dispositivos y ver el estado
    if (bearer && this.op.claveAdmin && igualesSeguro(bearer, this.op.claveAdmin)) {
      if (ruta === '/api/dispositivos' || ruta.startsWith('/api/dispositivos/') || (metodo === 'GET' && ruta === '/api/estado')) {
        return { porToken: true, dispositivos: ruta.startsWith('/api/dispositivos'), admin: true }
      }
      return json({ error: 'esa clave solo sirve para administrar dispositivos' }, 403)
    }
    const quien = bearer || cookie ? disp.autenticar(bearer ? { token: bearer } : { cookie: cookie! }) : undefined
    if (!quien) {
      if (bearer || cookie) this.limite.falla(cliente)
      if (esApi) return json({ error: 'sin sesión', acceso: 'requiere-vinculo' }, 401)
      // la app de Android abre directo (sin ticket) mientras cree que Chrome tiene la cookie (avisosId lo pone solo ella):
      // si la perdió, que la app pida un ticket nuevo (oficina-android://entrar, AjustesAvisos.kt) en vez de quedar acá
      if (query.avisosId) return paginaAcceso(401, 'Hay que volver a entrar', 'Chrome perdió la sesión de la oficina. La app puede pedir una entrada nueva.', { texto: 'Volver a entrar', href: 'oficina-android://entrar' })
      return paginaAcceso(401, 'Este navegador no está vinculado', 'Para entrar a la oficina hace falta un enlace de acceso de un solo uso. Pedíselo a quien la administra.')
    }
    if (quien.alcance === 'charm' && !(ruta === '/api/charm' || ruta.startsWith('/api/charm/'))) return json({ error: 'este dispositivo no tiene permiso para eso' }, 403)
    if (quien.alcance === 'memoria' && ruta !== '/mcp-memoria') return json({ error: 'este dispositivo no tiene permiso para eso' }, 403)
    return { porToken: !!bearer, dispositivos: ruta === '/api/dispositivos' || ruta.startsWith('/api/dispositivos/'), quien }
  }

  /** `/api/dispositivos`: listar, pedir un código, pedir un ticket para la web, renombrar y revocar. Solo la clave del panel o un dispositivo con alcance total. */
  private async apiDispositivos(metodo: string, ruta: string, cab: http.IncomingHttpHeaders, cuerpo: Buffer, p: Pase): Promise<Salida> {
    const disp = this.op.dispositivos!
    if (!p.porToken) {
      const o = cab.origin
      if (metodo !== 'GET' && (!o || !this.origenes.has(o))) return json({ error: 'origen no permitido' }, 403)
    }
    let b: Record<string, unknown> = {}
    if ((metodo === 'POST' || metodo === 'PATCH') && cuerpo.length > 0) { try { b = JSON.parse(cuerpo.toString('utf8')) } catch { return json({ error: 'JSON no válido' }, 400) } }
    const ruta0 = ruta.replace(/\/+$/, '')
    if (ruta0 === '/api/dispositivos' && metodo === 'GET') return json({ dispositivos: disp.listar() })
    if (ruta0 === '/api/dispositivos/codigo' && metodo === 'POST') {
      if (!esTipo(b.tipo)) return json({ error: 'tipo no válido (navegador, celular, escritorio, charm o memoria)' }, 400)
      const c = disp.crearCodigo(b.tipo, { nombre: b.nombre as string | undefined })
      // la dirección con la que se entra: la que dice quien pide (solo si es una de las de esta oficina) o la pública configurada
      const pedida = typeof b.base === 'string' ? b.base.replace(/\/+$/, '') : ''
      const base = (this.origenes.has(pedida) ? pedida : this.op.urlPublica ?? '').replace(/\/+$/, '')
      // navegador: el enlace de acceso · celular: lo que escanea la app (la dirección y el código en el fragmento, que no viaja al servidor)
      // · escritorio: lo que se pega en la app de escritorio (de ahí saca la dirección y el código; desktop/src/remoto.ts)
      const url = !base ? undefined : b.tipo === 'navegador' ? `${base}/entrar/${c.codigo}` : b.tipo === 'celular' ? `${base}/?movil=1#vincular=${c.codigo}`
        : b.tipo === 'escritorio' ? `${base}/#vincular=${c.codigo}` : undefined
      const qr = url ? await qrSvg(url) : undefined
      // charm: la app se lo pasa por Bluetooth junto con el wifi; como el charm no está en Tailscale, prueba estas direcciones en orden
      const bases = b.tipo === 'charm' ? basesCharm([...this.hosts], this.op.puerto, this.op.urlPublica, pedida) : undefined
      return json({ codigo: c.codigo, expira: c.expira, ...(b.tipo === 'navegador' ? { ruta: `/entrar/${c.codigo}` } : {}), ...(url ? { url } : {}), ...(qr ? { qr } : {}), ...(bases ? { bases } : {}) })
    }
    // acceso para un Claude de afuera (memoria-externa.ts): no hay código que canjear, el token sale acá una sola vez,
    // dentro del comando `claude mcp add` listo para pegar en la otra compu
    if (ruta0 === '/api/dispositivos/memoria' && metodo === 'POST') {
      if (!this.op.mcpMemoria) return json({ error: 'esta oficina no tiene la memoria para los Claude de afuera' }, 404)
      const d = disp.crearDirecto('memoria', typeof b.nombre === 'string' && b.nombre.trim() !== '' ? b.nombre : 'Claude de afuera')
      const pedida = typeof b.base === 'string' ? b.base.replace(/\/+$/, '') : ''
      const base = (this.origenes.has(pedida) ? pedida : this.op.urlPublica ?? '').replace(/\/+$/, '')
      const url = `${base}/mcp-memoria`
      return json({ id: d.id, token: d.token, url, comando: `claude mcp add --transport http oficina ${url} --header "Authorization: Bearer ${d.token}"` })
    }
    if (ruta0 === '/api/dispositivos/sesion' && metodo === 'POST') {
      // la app del celular pide un ticket de 30 s para abrir la web con su sesión: solo un dispositivo, no la clave del panel
      if (!p.quien) return json({ error: 'solo un dispositivo vinculado puede pedirlo' }, 403)
      const c = disp.crearCodigo('ticket', { dispositivo: p.quien.id })
      return json({ ticket: c.codigo, ruta: `/entrar/${c.codigo}`, expira: c.expira })
    }
    const m = /^\/api\/dispositivos\/([A-Za-z0-9_-]{1,32})$/.exec(ruta0)
    if (m && metodo === 'PATCH') {
      try {
        const r = disp.renombrar(m[1]!, b.nombre)
        return r ? json({ dispositivo: r }) : json({ error: 'no encuentro ese dispositivo' }, 404)
      } catch (e) { if (e instanceof ErrorDispositivos) return json({ error: e.message }, e.status); throw e }
    }
    if (m && metodo === 'DELETE') return disp.revocar(m[1]!) ? json({ ok: true }) : json({ error: 'no encuentro ese dispositivo' }, 404)
    return json({ error: 'no' }, 404)
  }

  /** Archivo a servir para una ruta, solo de la lista blanca (index, logo, manifest, sw.js, ui/, iconos/, vendor/). undefined = 404. */
  archivo(ruta: string): string | undefined {
    let rel = ruta === '/' ? 'index.html' : ruta.slice(1)
    if (!ruta.startsWith('/') || rel.includes('\0') || rel.includes('\\') || rel.split('/').includes('..')) return undefined
    let base: string
    if (estaticos.has(rel) || rel.startsWith('ui/') || rel.startsWith('iconos/')) base = this.op.raizUI
    else if (rel.startsWith('vendor/')) {
      base = this.op.raizVendor
      rel = rel.slice('vendor/'.length)
    } else return undefined
    try {
      const f = fs.realpathSync.native(path.join(base, rel))
      const b = fs.realpathSync.native(base)
      if (!f.startsWith(b + path.sep) || !fs.statSync(f).isFile()) return undefined
      return f
    } catch {
      return undefined
    }
  }
}

type Salida = { status: number; tipo: string; cuerpo: Buffer; cabeceras?: Record<string, string> }

type Estatico = { clave: string; tipo: string; datos: Buffer; gz?: Buffer; hash: string }

/** Los archivos de la interfaz ya leídos, con su hash y su versión comprimida, mientras no cambien (tamaño y fecha). Antes
 *  cada carga leía y mandaba los ~75 archivos enteros sin comprimir (2 MB) y sin dejar que el navegador los guarde. */
class CacheEstaticos {
  private readonly m = new Map<string, Estatico>()

  leer(f: string, transformar?: (texto: string) => string): Estatico {
    const st = fs.statSync(f)
    const clave = `${st.size}:${st.mtimeMs}`
    const tipo = mime(f)
    // index.html depende de los otros archivos: se rearma siempre (es uno solo y chico)
    if (!transformar) {
      const ya = this.m.get(f)
      if (ya && ya.clave === clave) return ya
    }
    let datos = fs.readFileSync(f)
    if (transformar) datos = Buffer.from(transformar(datos.toString('utf8')))
    const hash = crypto.createHash('sha1').update(datos).digest('hex').slice(0, 12)
    const texto = /^(text\/|application\/(javascript|json|manifest\+json)|image\/svg)/.test(tipo)
    const gz = texto && datos.length > 1024 ? zlib.gzipSync(datos, { level: 6 }) : undefined
    const e: Estatico = { clave, tipo, datos, hash, ...(gz ? { gz } : {}) }
    if (!transformar) this.m.set(f, e)
    return e
  }
}
type Pase = { porToken: boolean; dispositivos?: boolean; admin?: boolean; quien?: Dispositivo }

/** Una página sencilla para quien llega sin vínculo (no depende de nada de la interfaz). */
function paginaAcceso(status: number, titulo: string, texto: string, boton?: { texto: string; href: string }): Salida {
  const e = (x: string) => x.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  const b = boton ? `<p><a href="${e(boton.href)}" style="display:inline-block;margin-top:.5rem;padding:.6rem 1.1rem;border-radius:10px;background:#222;color:#fff;text-decoration:none">${e(boton.texto)}</a></p>` : ''
  const html = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Oficina</title>
<body style="font:17px/1.5 system-ui,sans-serif;max-width:30rem;margin:18vh auto;padding:0 1.5rem;color:#222"><h1 style="font-size:1.4rem">${e(titulo)}</h1><p>${e(texto)}</p>${b}</body></html>`
  return { status, tipo: 'text/html; charset=utf-8', cuerpo: Buffer.from(html) }
}

/** La página de un enlace de acceso todavía sin usar: el botón lo canjea (POST a la misma dirección, con su `?siguiente`). */
function paginaEntrar(): Salida {
  const html = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Oficina</title>
<body style="font:17px/1.5 system-ui,sans-serif;max-width:30rem;margin:18vh auto;padding:0 1.5rem;color:#222"><h1 style="font-size:1.4rem">Entrar a la oficina</h1>
<p>Este enlace vincula este navegador. Vale una sola vez.</p>
<form method="post"><button type="submit" style="font:inherit;margin-top:.5rem;padding:.6rem 1.1rem;border:0;border-radius:10px;background:#222;color:#fff;cursor:pointer">Entrar</button></form></body></html>`
  return { status: 200, tipo: 'text/html; charset=utf-8', cuerpo: Buffer.from(html), cabeceras: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } }
}

/** A dónde sigue `/entrar/…?siguiente=/ruta`: solo una ruta de esta misma oficina (nunca otra dirección). */
function destinoLocal(s: string | undefined): string {
  return s && /^\/(?![/\\])[\x21-\x7e]*$/.test(s) && !s.includes('//') ? s : '/'
}

/** Un valor de la cabecera `Cookie`. */
function leerCookie(cabecera: string, nombre: string): string | undefined {
  for (const par of cabecera.split(';')) {
    const i = par.indexOf('=')
    if (i > 0 && par.slice(0, i).trim() === nombre) return par.slice(i + 1).trim()
  }
  return undefined
}

/** «Chrome en Android», «Safari en iPhone»… para reconocer el dispositivo en la lista. */
function nombreNavegador(ua: string): string {
  const nav = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador'
  const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return so ? `${nav} en ${so}` : nav
}

function json(obj: unknown, status = 200): Salida {
  return { status, tipo: 'application/json; charset=utf-8', cuerpo: codificar(obj) }
}

function responder(res: http.ServerResponse, status: number, s: Salida, cortar = false) {
  if (res.headersSent) return
  res.writeHead(status, { 'Content-Type': s.tipo, 'Content-Length': s.cuerpo.length, Connection: 'close', ...comunes, ...s.cabeceras })
  res.end(s.cuerpo)
  // si no leímos el cuerpo (413/501), no esperar a que llegue entero
  if (cortar) res.on('finish', () => res.req.destroy())
}

function leerCuerpo(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const partes: Buffer[] = []
    req.on('data', (c: Buffer) => partes.push(c))
    req.on('end', () => resolve(Buffer.concat(partes)))
    req.on('error', reject)
  })
}

/** Como `removingPercentEncoding ?? ""` de Swift. */
function decodificar(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return ''
  }
}

export function parsearQuery(s: string): Query {
  const q: Query = {}
  for (const par of s.split('&')) {
    if (par === '') continue
    const i = par.indexOf('=')
    const dec = (x: string) => {
      const y = x.replace(/\+/g, ' ')
      try {
        return decodeURIComponent(y)
      } catch {
        return y
      }
    }
    q[dec(i >= 0 ? par.slice(0, i) : par)] = i >= 0 ? dec(par.slice(i + 1)) : ''
  }
  return q
}

/** Las direcciones por las que un charm podría llegar a esta oficina, de la más probable a la menos: las de la red de la casa que la
 *  oficina acepta (HQ_HOSTS con su puerto: http), las que acepta sin puerto (detrás de un proxy: https), la pública y la de la app.
 *  Nunca localhost: el charm es otro aparato. */
export function basesCharm(hosts: string[], puerto: number, publica: string | undefined, pedida: string): string[] {
  const local = (h: string) => /^(localhost|127\.|\[?::1\]?)/i.test(h)
  const o: string[] = []
  const url = (u: string | undefined) => { const v = (u ?? '').replace(/\/+$/, ''); try { if (v && !local(new URL(v).host)) o.push(v) } catch { /* no es una dirección */ } }
  // la red de casa (rápida), la pública (anda desde cualquier wifi), los demás nombres (los de Tailscale el charm no los ve si no
  // están publicados) y la que se usó para sumarlo. El charm prueba en orden y se queda con la que contesta.
  for (const h of hosts) if (!local(h) && /:\d+$/.test(h)) o.push(`http://${h}`)
  url(publica)
  for (const h of hosts) if (!local(h) && !/:\d+$/.test(h)) { o.push(`https://${h}`); if (puerto === 80) o.push(`http://${h}`) }
  url(pedida)
  return [...new Set(o)].slice(0, 8)
}

export function mime(f: string): string {
  switch (path.extname(f).slice(1).toLowerCase()) {
    case 'html': return 'text/html; charset=utf-8'
    case 'js': return 'application/javascript; charset=utf-8'
    case 'css': return 'text/css; charset=utf-8'
    case 'json': return 'application/json; charset=utf-8'
    case 'webmanifest': return 'application/manifest+json; charset=utf-8'
    case 'svg': return 'image/svg+xml; charset=utf-8'
    case 'png': return 'image/png'
    case 'jpg': case 'jpeg': return 'image/jpeg'
    case 'woff2': return 'font/woff2'
    case 'woff': return 'font/woff'
    case 'ttf': return 'font/ttf'
    case 'mpd': case 'ldr': case 'dat': case 'txt': case 'md': return 'text/plain; charset=utf-8'
    default: return 'application/octet-stream'
  }
}
