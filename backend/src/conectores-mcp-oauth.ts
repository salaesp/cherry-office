// Inicio de sesión (OAuth) para los conectores MCP agregados (conectores-mcp.ts), según la autorización de MCP
// (2025-06-18): el servidor responde 401 → se busca dónde se inicia sesión (metadatos del recurso protegido, RFC 9728, y
// del servidor de autorización, RFC 8414 / OpenID) → la app se registra sola (registro dinámico, RFC 7591) → código con
// PKCE (S256) e indicador de recurso (RFC 8707) → tokens. El de acceso va como `Authorization: Bearer …` a las corridas
// igual que una clave; el de renovación lo mantiene vigente (un reloj cada minuto y antes de cada prueba).
//
// A dónde vuelve el navegador después de aprobar:
// - la oficina servida por HTTP (web, Docker, celular, escritorio conectado a una oficina remota): `<origen>/oauth/mcp/vuelta`,
//   una ruta pública de servidor-dev.ts (el navegador de afuera no tiene sesión de la oficina; la protege el `state`, de un
//   solo uso, y el verificador PKCE, que nunca sale del backend);
// - la app de escritorio local (la página sale de hq://, no hay puerto): un servidor de un rato en 127.0.0.1 (RFC 8252).
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { esObjeto, type Obj } from './json.js'
import { prefijo } from './validar.js'

export type MetodoCliente = 'none' | 'client_secret_post' | 'client_secret_basic'

/** Lo que se sabe de cómo iniciar sesión en un servidor (sin secretos). */
export type Descubierto = {
  autorizacion: string
  token: string
  registro?: string
  /** `resource` (RFC 8707): la dirección canónica del servidor MCP. */
  recurso: string
  alcance?: string
  metodos?: string[]
}

export type ResultadoDescubrir = { ok: true; d: Descubierto } | { ok: false; mensaje: string; sinSesion?: boolean }
export type Cliente = { id: string; secreto?: string; metodo: MetodoCliente; redireccion: string }
export type Tokens = { acceso: string; renovar?: string; vence?: number; alcance?: string }
export type ResultadoTokens = { ok: true; t: Tokens } | { ok: false; mensaje: string; invalido?: boolean }

export const LimitesOAuth = {
  timeoutMs: 15_000,
  /** Cuánto dura un inicio de sesión pendiente. */
  pendienteMs: 10 * 60_000,
  /** Se renueva el token de acceso si le quedan menos de estos segundos. */
  margenS: 5 * 60,
  /** Puerto preferido para la vuelta en la app de escritorio (si está ocupado, cualquiera). */
  puertoLocal: 47815,
  nombreCliente: 'Oficina',
}

// MARK: - lógica pura

export const OAuthPuro = {
  /** https, o http a esta misma compu: lo único a lo que se le piden metadatos, tokens o se manda al navegador. */
  urlSegura(u: unknown): u is string {
    if (typeof u !== 'string') return false
    let x: URL
    try { x = new URL(u) } catch { return false }
    if (x.username || x.password) return false
    return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname))
  },
  /** Un parámetro de `WWW-Authenticate: Bearer resource_metadata="…", scope="…"`. */
  parametro(cabecera: string, nombre: string): string | undefined {
    const m = new RegExp(`(?:^|[\\s,])${nombre}\\s*=\\s*(?:"([^"]*)"|([^\\s,]+))`, 'i').exec(cabecera)
    return m ? (m[1] ?? m[2]) : undefined
  },
  /** Dónde buscar los metadatos del recurso protegido (RFC 9728): con la ruta del servidor y en la raíz. */
  candidatosRecurso(url: string): string[] {
    const u = new URL(url)
    const ruta = u.pathname.replace(/\/+$/, '')
    return [...new Set([...(ruta ? [`${u.origin}/.well-known/oauth-protected-resource${ruta}`] : []), `${u.origin}/.well-known/oauth-protected-resource`])]
  },
  /** Dónde buscar los metadatos del servidor de autorización (RFC 8414 y OpenID, con y sin ruta en el emisor). */
  candidatosAutorizacion(emisor: string): string[] {
    const u = new URL(emisor)
    const ruta = u.pathname.replace(/\/+$/, '')
    if (!ruta) return [`${u.origin}/.well-known/oauth-authorization-server`, `${u.origin}/.well-known/openid-configuration`]
    return [`${u.origin}/.well-known/oauth-authorization-server${ruta}`, `${u.origin}/.well-known/openid-configuration${ruta}`, `${u.origin}${ruta}/.well-known/openid-configuration`]
  },
  /** La dirección canónica del recurso: sin fragmento ni barra final. */
  recurso(url: string): string {
    const u = new URL(url)
    u.hash = ''
    return u.toString().replace(/\/+$/, '')
  },
  verificador: () => crypto.randomBytes(32).toString('base64url'),
  desafio: (verificador: string) => crypto.createHash('sha256').update(verificador).digest('base64url'),
  estado: () => crypto.randomBytes(24).toString('base64url'),
  urlAutorizacion(d: Descubierto, c: Cliente, estado: string, desafio: string): string {
    const u = new URL(d.autorizacion)
    u.searchParams.set('response_type', 'code')
    u.searchParams.set('client_id', c.id)
    u.searchParams.set('redirect_uri', c.redireccion)
    u.searchParams.set('code_challenge', desafio)
    u.searchParams.set('code_challenge_method', 'S256')
    u.searchParams.set('state', estado)
    u.searchParams.set('resource', d.recurso)
    if (d.alcance) u.searchParams.set('scope', d.alcance)
    return u.toString()
  },
  /** Los tokens de una respuesta del endpoint de tokens. */
  tokens(o: Obj, ahora = Math.floor(Date.now() / 1000), anterior?: Tokens): Tokens | undefined {
    if (typeof o.access_token !== 'string' || o.access_token === '') return undefined
    if (typeof o.token_type === 'string' && o.token_type.toLowerCase() !== 'bearer') return undefined
    const exp = typeof o.expires_in === 'number' ? o.expires_in : typeof o.expires_in === 'string' ? Number(o.expires_in) : NaN
    const renovar = typeof o.refresh_token === 'string' && o.refresh_token !== '' ? o.refresh_token : anterior?.renovar
    return {
      acceso: o.access_token, ...(renovar ? { renovar } : {}),
      ...(Number.isFinite(exp) && exp > 0 ? { vence: ahora + Math.floor(exp) } : {}),
      ...(typeof o.scope === 'string' ? { alcance: o.scope } : anterior?.alcance ? { alcance: anterior.alcance } : {}),
    }
  },
  /** ¿Hay que renovar? (sin vencimiento conocido, no). */
  porVencer: (t: Pick<Tokens, 'vence'>, ahora = Math.floor(Date.now() / 1000)) => t.vence !== undefined && t.vence - ahora < LimitesOAuth.margenS,
  /** El texto de un error OAuth (`error_description` o `error`). */
  error(o: unknown, estado: number): string {
    if (esObjeto(o)) {
      const d = typeof o.error_description === 'string' ? o.error_description : typeof o.error === 'string' ? o.error : ''
      if (d) return prefijo(d.replace(/\s+/g, ' '), 200)
    }
    return `respondió ${estado}`
  },
}

// MARK: - pedidos

async function pedirJSON(hacerFetch: typeof fetch, url: string, init: RequestInit = {}): Promise<{ estado: number; o: unknown; cab: Headers } | undefined> {
  try {
    const r = await hacerFetch(url, { ...init, headers: { Accept: 'application/json', ...(init.headers as Record<string, string> | undefined) }, signal: AbortSignal.timeout(LimitesOAuth.timeoutMs) })
    let o: unknown
    try { o = JSON.parse(await r.text()) } catch { o = undefined }
    return { estado: r.status, o, cab: r.headers }
  } catch { return undefined }
}

/** Busca dónde se inicia sesión en un servidor MCP. `sinSesion` = el servidor no la pide (anda sin clave). */
export async function descubrir(url: string, hacerFetch: typeof fetch = fetch): Promise<ResultadoDescubrir> {
  // 1. el servidor sin credenciales: tiene que responder 401 y, ojalá, decir dónde están sus metadatos
  let www = ''
  try {
    const r = await hacerFetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'oficina', version: '1' } } }),
      signal: AbortSignal.timeout(LimitesOAuth.timeoutMs),
    })
    await r.text().catch(() => '')
    if (r.ok) return { ok: false, sinSesion: true, mensaje: 'Este servidor no pide iniciar sesión.' }
    if (r.status !== 401) return { ok: false, mensaje: `El servidor respondió ${r.status}.` }
    www = r.headers.get('www-authenticate') ?? ''
  } catch (e) {
    return { ok: false, mensaje: 'No pude conectarme: ' + prefijo(e instanceof Error ? e.message : String(e), 160) }
  }
  // 2. metadatos del recurso protegido: qué servidor de autorización usa
  const indicado = OAuthPuro.parametro(www, 'resource_metadata')
  let recurso: Obj | undefined
  for (const c of indicado && OAuthPuro.urlSegura(indicado) ? [indicado] : OAuthPuro.candidatosRecurso(url)) {
    const r = await pedirJSON(hacerFetch, c)
    if (r && r.estado === 200 && esObjeto(r.o) && Array.isArray(r.o.authorization_servers) && r.o.authorization_servers.length > 0) { recurso = r.o; break }
  }
  const emisor = recurso ? recurso.authorization_servers && (recurso.authorization_servers as unknown[])[0] : new URL(url).origin
  if (!OAuthPuro.urlSegura(emisor)) return { ok: false, mensaje: 'El servidor indica un lugar para iniciar sesión que no es https.' }
  // 3. metadatos del servidor de autorización
  let meta: Obj | undefined
  for (const c of OAuthPuro.candidatosAutorizacion(emisor)) {
    const r = await pedirJSON(hacerFetch, c)
    if (r && r.estado === 200 && esObjeto(r.o) && typeof r.o.authorization_endpoint === 'string' && typeof r.o.token_endpoint === 'string') { meta = r.o; break }
  }
  // sin metadatos no se adivinan rutas (la versión 2025-03-26 las permitía): un 401 a secas es un servidor que pide clave
  const autorizacion = meta?.authorization_endpoint
  const token = meta?.token_endpoint
  const registro = meta?.registration_endpoint
  if (!meta) return { ok: false, mensaje: recurso ? 'No encontré dónde iniciar sesión en este servidor.' : 'El servidor pide una clave: pegala en «Clave o token».' }
  if (!OAuthPuro.urlSegura(autorizacion) || !OAuthPuro.urlSegura(token)) return { ok: false, mensaje: 'El servidor indica un lugar para iniciar sesión que no es https.' }
  const metodos = meta && Array.isArray(meta.code_challenge_methods_supported) ? meta.code_challenge_methods_supported.filter((x): x is string => typeof x === 'string') : undefined
  if (metodos && metodos.length > 0 && !metodos.includes('S256')) return { ok: false, mensaje: 'El servidor no admite el inicio de sesión seguro (PKCE S256) que usa la app.' }
  const alcanceCabecera = OAuthPuro.parametro(www, 'scope')
  const alcances = recurso && Array.isArray(recurso.scopes_supported) ? recurso.scopes_supported.filter((x): x is string => typeof x === 'string') : []
  const alcance = alcanceCabecera ?? (alcances.length > 0 ? alcances.join(' ') : undefined)
  const metodosAuth = meta && Array.isArray(meta.token_endpoint_auth_methods_supported) ? meta.token_endpoint_auth_methods_supported.filter((x): x is string => typeof x === 'string') : undefined
  return {
    ok: true,
    d: {
      autorizacion, token, ...(OAuthPuro.urlSegura(registro) ? { registro } : {}),
      recurso: recurso && typeof recurso.resource === 'string' && OAuthPuro.urlSegura(recurso.resource) ? recurso.resource : OAuthPuro.recurso(url),
      ...(alcance ? { alcance: prefijo(alcance, 500) } : {}), ...(metodosAuth ? { metodos: metodosAuth } : {}),
    },
  }
}

/** Registra la app como cliente (RFC 7591) para esa dirección de vuelta. */
export async function registrar(d: Descubierto, redireccion: string, hacerFetch: typeof fetch = fetch): Promise<{ ok: true; c: Cliente } | { ok: false; mensaje: string }> {
  if (!d.registro) return { ok: false, mensaje: 'Este servidor no deja que la app se registre sola (no tiene registro dinámico de clientes), así que todavía no se puede conectar desde acá.' }
  const metodo: MetodoCliente = !d.metodos || d.metodos.includes('none') ? 'none' : d.metodos.includes('client_secret_post') ? 'client_secret_post' : 'client_secret_basic'
  const r = await pedirJSON(hacerFetch, d.registro, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: LimitesOAuth.nombreCliente, redirect_uris: [redireccion], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: metodo, ...(d.alcance ? { scope: d.alcance } : {}),
    }),
  })
  if (!r) return { ok: false, mensaje: 'No pude registrar la app en el servidor (no respondió).' }
  if (r.estado < 200 || r.estado >= 300 || !esObjeto(r.o) || typeof r.o.client_id !== 'string' || r.o.client_id === '') {
    return { ok: false, mensaje: 'El servidor no aceptó registrar la app: ' + OAuthPuro.error(r.o, r.estado) }
  }
  const secreto = typeof r.o.client_secret === 'string' && r.o.client_secret !== '' ? r.o.client_secret : undefined
  const dicho = r.o.token_endpoint_auth_method
  const m: MetodoCliente = dicho === 'none' || dicho === 'client_secret_post' || dicho === 'client_secret_basic' ? dicho : secreto ? 'client_secret_basic' : 'none'
  return { ok: true, c: { id: r.o.client_id, ...(secreto ? { secreto } : {}), metodo: secreto ? m : 'none', redireccion } }
}

/** Pide tokens: canje del código o renovación. `invalido` = el servidor dice que la sesión ya no sirve (hay que volver a iniciarla). */
export async function pedirTokens(d: Descubierto, c: Cliente, campos: Record<string, string>, anterior: Tokens | undefined, hacerFetch: typeof fetch = fetch): Promise<ResultadoTokens> {
  const form = new URLSearchParams({ ...campos, resource: d.recurso })
  const h: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (c.secreto && c.metodo === 'client_secret_basic') {
    h.Authorization = 'Basic ' + Buffer.from(`${encodeURIComponent(c.id)}:${encodeURIComponent(c.secreto)}`).toString('base64')
  } else {
    form.set('client_id', c.id)
    if (c.secreto) form.set('client_secret', c.secreto)
  }
  const r = await pedirJSON(hacerFetch, d.token, { method: 'POST', headers: h, body: form.toString() })
  if (!r) return { ok: false, mensaje: 'El servidor de inicio de sesión no respondió.' }
  if (r.estado < 200 || r.estado >= 300 || !esObjeto(r.o)) {
    const codigo = esObjeto(r.o) ? r.o.error : undefined
    return { ok: false, mensaje: OAuthPuro.error(r.o, r.estado), invalido: codigo === 'invalid_grant' || codigo === 'invalid_client' || codigo === 'unauthorized_client' }
  }
  const t = OAuthPuro.tokens(r.o, undefined, anterior)
  return t ? { ok: true, t } : { ok: false, mensaje: 'La respuesta del servidor no trae un token válido.' }
}

// MARK: - vuelta en la app de escritorio (127.0.0.1)

export function paginaVuelta(ok: boolean, titulo: string, texto: string): string {
  const e = (x: string) => x.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Oficina</title>
<body style="font:17px/1.5 system-ui,sans-serif;max-width:30rem;margin:18vh auto;padding:0 1.5rem;color:#222"><h1 style="font-size:1.4rem">${ok ? '✓ ' : ''}${e(titulo)}</h1><p>${e(texto)}</p></body></html>`
}

/** Un servidor HTTP en 127.0.0.1 que recibe la vuelta (`/vuelta?code&state`) y se cierra solo. */
export class VueltaLocal {
  private srv?: http.Server
  private puerto = 0
  private cierre?: NodeJS.Timeout

  constructor(private readonly atender: (q: URLSearchParams) => Promise<{ ok: boolean; titulo: string; texto: string }>) {}

  /** La dirección de vuelta; lo arranca si hace falta (y lo mantiene abierto el tiempo de un inicio de sesión). */
  async direccion(): Promise<string> {
    if (!this.srv) {
      const srv = http.createServer((req, res) => {
        const u = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (req.method !== 'GET' || u.pathname !== '/vuelta') { res.writeHead(404).end(); return }
        void this.atender(u.searchParams).then((p) => {
          res.writeHead(p.ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end(paginaVuelta(p.ok, p.titulo, p.texto))
        }, () => { res.writeHead(500).end() })
      })
      this.puerto = await new Promise<number>((resolve, reject) => {
        const probar = (p: number) => {
          srv.once('error', (e: NodeJS.ErrnoException) => { if (p !== 0 && e.code === 'EADDRINUSE') probar(0); else reject(e) })
          srv.listen(p, '127.0.0.1', () => resolve((srv.address() as AddressInfo).port))
        }
        probar(LimitesOAuth.puertoLocal)
      })
      srv.unref()
      this.srv = srv
    }
    if (this.cierre) clearTimeout(this.cierre)
    this.cierre = setTimeout(() => this.cerrar(), LimitesOAuth.pendienteMs + 30_000)
    this.cierre.unref()
    return `http://127.0.0.1:${this.puerto}/vuelta`
  }

  cerrar() {
    if (this.cierre) { clearTimeout(this.cierre); this.cierre = undefined }
    this.srv?.close()
    this.srv = undefined
  }
}
