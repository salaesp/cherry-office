// Inicio de sesión (OAuth) de los conectores MCP agregados (conectores-mcp-oauth.ts): contra un servidor local que hace de
// servidor MCP y de servidor de autorización (metadatos RFC 9728 / 8414, registro dinámico, código con PKCE, renovación).
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createBackend, type Backend } from '../../src/backend.js'
import { Config } from '../../src/config.js'
import { descubrir, OAuthPuro } from '../../src/conectores-mcp-oauth.js'
import { mcpAgregadosDe } from '../../src/conectores-mcp.js'
import { contexto } from '../../src/permisos.js'
import { ServidorDev } from '../../src/servidor-dev.js'
import { Sandbox } from '../support/sandbox.js'
import { llamar, oficina } from '../support/en-proceso.js'

const LLAVERO = 'cd'.repeat(32)

/** El servidor falso: estado que las pruebas miran y cambian. */
const as = {
  registros: [] as { redirect_uris: string[]; token_endpoint_auth_method?: string }[],
  codigos: new Map<string, { desafio: string; redireccion: string; recurso: string }>(),
  validos: new Set<string>(),
  renovaciones: 0,
  renovarFalla: false,
  tokenPedidos: [] as Record<string, string>[],
}
let base = ''
let url = ''
let srv: http.Server
let n = 0

beforeAll(async () => {
  srv = http.createServer((req, res) => {
    let cuerpo = ''
    req.on('data', (d) => { cuerpo += d })
    req.on('end', () => {
      const u = new URL(req.url ?? '/', base)
      const json = (st: number, o: unknown, cab: Record<string, string> = {}) => { res.writeHead(st, { 'Content-Type': 'application/json', ...cab }); res.end(JSON.stringify(o)) }
      if (u.pathname === '/mcp') {
        const tok = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
        if (!tok || !as.validos.has(tok)) { json(401, { error: 'invalid_token' }, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }); return }
        const m = JSON.parse(cuerpo || '{}') as { id?: number; method?: string }
        if (m.method === 'initialize') { json(200, { jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'notas' } } }); return }
        if (m.id === undefined) { res.writeHead(202).end(); return }
        if (m.method === 'tools/list') { json(200, { jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'search', annotations: { readOnlyHint: true } }, { name: 'create_note' }] } }); return }
        json(200, { jsonrpc: '2.0', id: m.id, result: {} }); return
      }
      if (u.pathname === '/.well-known/oauth-protected-resource/mcp') { json(200, { resource: url, authorization_servers: [base + '/auth'], scopes_supported: ['notas.leer', 'notas.escribir'] }); return }
      if (u.pathname === '/.well-known/oauth-authorization-server/auth') {
        json(200, { issuer: base + '/auth', authorization_endpoint: base + '/auth/authorize', token_endpoint: base + '/auth/token', registration_endpoint: base + '/auth/register', code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] })
        return
      }
      if (u.pathname === '/auth/register' && req.method === 'POST') {
        const b = JSON.parse(cuerpo) as { redirect_uris: string[] }
        as.registros.push(b)
        json(201, { client_id: 'cli' + as.registros.length, redirect_uris: b.redirect_uris, token_endpoint_auth_method: 'none' }); return
      }
      if (u.pathname === '/auth/token' && req.method === 'POST') {
        const f = Object.fromEntries(new URLSearchParams(cuerpo))
        as.tokenPedidos.push(f)
        if (f.grant_type === 'authorization_code') {
          const c = as.codigos.get(f.code!)
          as.codigos.delete(f.code!)
          const desafio = crypto.createHash('sha256').update(f.code_verifier ?? '').digest('base64url')
          if (!c || c.desafio !== desafio || c.redireccion !== f.redirect_uri || c.recurso !== f.resource) { json(400, { error: 'invalid_grant', error_description: 'código o verificador mal' }); return }
          const at = 'at_' + ++n
          as.validos.add(at)
          json(200, { access_token: at, token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt_' + n }); return
        }
        if (f.grant_type === 'refresh_token') {
          as.renovaciones++
          if (as.renovarFalla) { json(400, { error: 'invalid_grant' }); return }
          const at = 'at_' + ++n
          as.validos.add(at)
          json(200, { access_token: at, token_type: 'bearer', expires_in: 3600 }); return
        }
      }
      res.writeHead(404).end()
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  url = base + '/mcp'
})
afterAll(() => new Promise<void>((r) => srv.close(() => r())))
beforeEach(() => { as.renovarFalla = false })

/** Lo que haría el servidor de autorización al aprobar: guarda el código y devuelve la dirección de vuelta. */
function aprobar(autorizacion: string): { vuelta: string; p: URLSearchParams } {
  const u = new URL(autorizacion)
  const p = u.searchParams
  const codigo = 'c_' + crypto.randomBytes(6).toString('hex')
  as.codigos.set(codigo, { desafio: p.get('code_challenge')!, redireccion: p.get('redirect_uri')!, recurso: p.get('resource')! })
  const v = new URL(p.get('redirect_uri')!)
  v.searchParams.set('code', codigo)
  v.searchParams.set('state', p.get('state')!)
  return { vuelta: v.toString(), p }
}

async function preparar() {
  const sb = new Sandbox()
  const env = { ...process.env, HOME: sb.home, HQ_HOME: sb.home, HQ_DATA_DIR: sb.datos, HQ_OFICINAS_DIR: sb.oficinasDir, HQ_PROGRAMADOR: '0', HQ_MEMORIA: '0', HQ_WHATSAPP: '0' } as NodeJS.ProcessEnv
  fs.mkdirSync(sb.datos, { recursive: true })
  const b: Backend = createBackend({ config: Config.load(sb.home, env), claudePath: sb.bin, env, secretos: { clave: () => LLAVERO } })
  sb.antesDeBorrar(() => { mcpAgregadosDe(b.servicios)?.vueltaLocal.cerrar(); return b.shutdown() })
  await oficina(b, ['ana'])
  return { b }
}
const vueltaAPI = (b: Backend, vuelta: string) => llamar(b, 'GET', '/api/conectores/mcp/oauth/vuelta', undefined, Object.fromEntries(new URL(vuelta).searchParams))

describe('lógica pura', () => {
  test('cabecera, candidatos, recurso y tokens', () => {
    const w = 'Bearer error="invalid_token", resource_metadata="https://x.com/.well-known/oauth-protected-resource", scope="a b"'
    expect(OAuthPuro.parametro(w, 'resource_metadata')).toBe('https://x.com/.well-known/oauth-protected-resource')
    expect(OAuthPuro.parametro(w, 'scope')).toBe('a b')
    expect(OAuthPuro.parametro('Bearer realm=x', 'scope')).toBeUndefined()
    expect(OAuthPuro.candidatosRecurso('https://x.com/v1/mcp/')).toEqual(['https://x.com/.well-known/oauth-protected-resource/v1/mcp', 'https://x.com/.well-known/oauth-protected-resource'])
    expect(OAuthPuro.candidatosAutorizacion('https://a.com')).toEqual(['https://a.com/.well-known/oauth-authorization-server', 'https://a.com/.well-known/openid-configuration'])
    expect(OAuthPuro.candidatosAutorizacion('https://a.com/t/1')[0]).toBe('https://a.com/.well-known/oauth-authorization-server/t/1')
    expect(OAuthPuro.recurso('https://x.com/mcp/#a')).toBe('https://x.com/mcp')
    expect(OAuthPuro.urlSegura('http://evil.com/x')).toBe(false)
    expect(OAuthPuro.urlSegura('http://127.0.0.1:5/x')).toBe(true)
    expect(OAuthPuro.tokens({ access_token: 'a', token_type: 'Bearer', expires_in: 60, refresh_token: 'r' }, 1000)).toEqual({ acceso: 'a', renovar: 'r', vence: 1060 })
    // una renovación sin token de renovación nuevo conserva el anterior
    expect(OAuthPuro.tokens({ access_token: 'b' }, 1000, { acceso: 'a', renovar: 'r' })).toEqual({ acceso: 'b', renovar: 'r' })
    expect(OAuthPuro.tokens({ access_token: 'b', token_type: 'mac' })).toBeUndefined()
    expect(OAuthPuro.porVencer({ vence: 1100 }, 1000)).toBe(true)
    expect(OAuthPuro.porVencer({}, 1000)).toBe(false)
    expect(OAuthPuro.desafio('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  test('descubre dónde iniciar sesión', async () => {
    const r = await descubrir(url)
    expect(r).toEqual({ ok: true, d: { autorizacion: base + '/auth/authorize', token: base + '/auth/token', registro: base + '/auth/register', recurso: url, alcance: 'notas.leer notas.escribir', metodos: ['none'] } })
  })
})

describe('de punta a punta', () => {
  test('agregar sin clave → iniciar sesión volviendo a la oficina → anda, cifrado, y renueva', async () => {
    const { b } = await preparar()
    const r = await llamar(b, 'POST', '/api/conectores/mcp', { nombre: 'Notas', url })
    expect(r.status).toBe(200)
    expect(r.obj).toMatchObject({ sesion: true, servidor: { id: 'notas', auth: 'oauth', sesion: 'falta', estado: 'sin_sesion' } })
    expect((b.servicios.catalogo?.() ?? []).find((x) => x.nombre === 'ofi_notas')?.estado).toBe('needs-auth')

    expect((await llamar(b, 'POST', '/api/conectores/mcp/notas/sesion', { base: 'javascript:alert(1)' })).status).toBe(400)
    const s = await llamar(b, 'POST', '/api/conectores/mcp/notas/sesion', { base: 'https://oficina.ejemplo.ts.net' })
    expect(s.status).toBe(200)
    const { vuelta, p } = aprobar(s.obj.url as string)
    expect(Object.fromEntries(p)).toMatchObject({ response_type: 'code', client_id: 'cli' + as.registros.length, redirect_uri: 'https://oficina.ejemplo.ts.net/oauth/mcp/vuelta', code_challenge_method: 'S256', resource: url, scope: 'notas.leer notas.escribir' })
    expect(as.registros.at(-1)?.redirect_uris).toEqual(['https://oficina.ejemplo.ts.net/oauth/mcp/vuelta'])
    expect((await llamar(b, 'GET', '/api/conectores/mcp/notas/sesion')).obj.fase).toBe('esperando')

    const v = await vueltaAPI(b, vuelta)
    expect(v.status).toBe(200)
    expect(v.obj).toMatchObject({ ok: true })
    expect((await llamar(b, 'GET', '/api/conectores/mcp/notas/sesion')).obj).toMatchObject({ fase: 'ok', servidor: { estado: 'ok', sesion: 'iniciada', renovable: true } })
    // el mismo state no sirve dos veces
    expect((await vueltaAPI(b, vuelta)).obj).toMatchObject({ ok: false, titulo: 'Este enlace ya no sirve' })

    const sv = mcpAgregadosDe(b.servicios)!
    const archivo = fs.readFileSync(sv.archivo, 'utf8')
    const at = [...as.validos].at(-1)!
    expect(archivo).not.toContain(at)
    expect(archivo).not.toContain('rt_')
    expect(JSON.stringify((await llamar(b, 'GET', '/api/conectores/mcp')).obj)).not.toContain(at)

    // a la corrida le llega como Authorization: Bearer
    await llamar(b, 'PATCH', '/api/agentes/ana', { conectores: [{ servidor: 'ofi_notas', leer: ['mcp__ofi_notas__search'], actuar: [] }] })
    const act = b.servicios.oficinas.requerirActiva()
    const ctx = contexto(act, act.oficina.agentes.find((a) => a.id === 'ana')!, { catalogo: b.servicios.catalogo?.(), config: b.servicios.config })
    expect(ctx.mcpExtra).toEqual([{ nombre: 'ofi_notas', url, encabezado: 'Authorization', variable: 'HQ_MCP_OFI_NOTAS', valor: `Bearer ${at}` }])

    // por vencer: «Probar» (y el reloj) lo renueva, conservando el token de renovación
    const crudo = JSON.parse(archivo) as { servidores: { oauth: { vence: number } }[] }
    crudo.servidores[0]!.oauth.vence = Math.floor(Date.now() / 1000) + 30
    fs.writeFileSync(sv.archivo, JSON.stringify(crudo))
    const antes = as.renovaciones
    expect((await llamar(b, 'POST', '/api/conectores/mcp/notas/probar')).obj).toMatchObject({ servidor: { estado: 'ok' } })
    expect(as.renovaciones).toBe(antes + 1)
    const ultimo = as.tokenPedidos.at(-1)!
    expect(ultimo).toMatchObject({ grant_type: 'refresh_token', client_id: 'cli' + as.registros.length, resource: url })
    const nuevo = (b.servicios.catalogo?.() ?? []).find((x) => x.nombre === 'ofi_notas')!.conexion!.valor()
    expect(nuevo).not.toBe(`Bearer ${at}`)
    expect(nuevo).toBe(`Bearer ${[...as.validos].at(-1)}`)
    expect(JSON.parse(fs.readFileSync(sv.archivo, 'utf8')).servidores[0].oauth.renovar).toBeTruthy()

    // si la renovación ya no sirve: hay que volver a iniciar sesión
    const c2 = JSON.parse(fs.readFileSync(sv.archivo, 'utf8')) as typeof crudo
    c2.servidores[0]!.oauth.vence = Math.floor(Date.now() / 1000) + 30
    fs.writeFileSync(sv.archivo, JSON.stringify(c2))
    as.renovarFalla = true
    await sv.renovarTodos()
    expect((await llamar(b, 'GET', '/api/conectores/mcp')).obj.servidores).toMatchObject([{ estado: 'sin_sesion', sesion: 'falta' }])
    expect(b.servicios.catalogo?.()?.find((x) => x.nombre === 'ofi_notas')?.conexion?.valor()).toBeUndefined()

    // cerrar sesión
    expect((await llamar(b, 'DELETE', '/api/conectores/mcp/notas/sesion')).obj).toMatchObject({ servidor: { sesion: 'falta' } })
  })

  test('en la app de escritorio la vuelta es en 127.0.0.1, y la ruta pública del servidor muestra una página', async () => {
    const { b } = await preparar()
    await llamar(b, 'POST', '/api/conectores/mcp', { nombre: 'Notas', url })
    const s = await llamar(b, 'POST', '/api/conectores/mcp/notas/sesion', {})
    const { vuelta, p } = aprobar(s.obj.url as string)
    expect(p.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/vuelta$/)
    const r = await fetch(vuelta)
    expect(r.status).toBe(200)
    expect(await r.text()).toContain('Listo, ya podés volver a la oficina')
    expect((await llamar(b, 'GET', '/api/conectores/mcp/notas/sesion')).obj.fase).toBe('ok')

    // la ruta pública del servidor web: sin sesión ni Origin, devuelve HTML
    const s2 = await llamar(b, 'POST', '/api/conectores/mcp/notas/sesion', { base: 'http://localhost:9998' })
    const a2 = aprobar(s2.obj.url as string)
    const srvDev = new ServidorDev({ router: b.router, raizUI: '/nada', raizVendor: '/nada', puerto: 9998 })
    const cab = { host: 'localhost:9998' }
    const ok = await srvDev.manejar('GET', new URL(a2.vuelta).pathname + new URL(a2.vuelta).search, cab, Buffer.alloc(0))
    expect(ok.status).toBe(200)
    expect(ok.tipo).toContain('text/html')
    expect(ok.cuerpo.toString()).toContain('Listo')
    const mal = await srvDev.manejar('GET', '/oauth/mcp/vuelta?state=inventado&code=x', cab, Buffer.alloc(0))
    expect(mal.status).toBe(400)
    expect(mal.cuerpo.toString()).toContain('ya no sirve')

    // no aprobar el acceso
    const s3 = await llamar(b, 'POST', '/api/conectores/mcp/notas/sesion', { base: 'http://localhost:9998' })
    const st = new URL(s3.obj.url as string).searchParams.get('state')!
    expect((await llamar(b, 'GET', '/api/conectores/mcp/oauth/vuelta', undefined, { state: st, error: 'access_denied' })).obj).toMatchObject({ ok: false, texto: 'No se aprobó el acceso.' })
    expect((await llamar(b, 'GET', '/api/conectores/mcp/notas/sesion')).obj).toMatchObject({ fase: 'error', mensaje: 'No se aprobó el acceso.' })
  })

  test('un servidor que pide clave (sin OAuth) sigue pidiendo la clave', async () => {
    const otro = http.createServer((_q, res) => { res.writeHead(401).end('{}') })
    await new Promise<void>((r) => otro.listen(0, '127.0.0.1', r))
    try {
      const { b } = await preparar()
      const u = `http://127.0.0.1:${(otro.address() as AddressInfo).port}/mcp`
      const r = await llamar(b, 'POST', '/api/conectores/mcp', { nombre: 'Clave', url: u })
      expect(r.status).toBe(400)
      expect(r.obj.error).toBe('El servidor pide una clave: pegala en «Clave o token».')
    } finally { otro.close() }
  })
})
