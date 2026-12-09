// Acceso protegido (docs/acceso.md): sin dispositivo emparejado no se entra; cada dispositivo tiene su token o su cookie.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, test } from 'vitest'
import { Dispositivos, LimiteIntentos, VIDA_CODIGO_MS, VIDA_SESION_MS } from '../../src/dispositivos.js'
import { esLocal, ServidorDev } from '../../src/servidor-dev.js'

const router = { handle: async () => ({ status: 200, json: Buffer.from('{"ok":true}') }) }
let t = 1_000_000
let archivo: string
let disp: Dispositivos
let srv: ServidorDev
const H = { host: 'localhost:8765' }

beforeEach(() => {
  t = 1_000_000
  archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'disp-')), 'dispositivos.json')
  disp = new Dispositivos(archivo, () => t)
  srv = new ServidorDev({ router, raizUI: '/nada', raizVendor: '/nada', puerto: 8765, dispositivos: disp, claveAdmin: 'clave-del-panel', urlPublica: 'https://of.ts.net/' })
})

const pedir = (m: string, u: string, cab: Record<string, string> = {}, cuerpo?: unknown) =>
  srv.manejar(m, u, { ...H, ...(cuerpo !== undefined ? { 'content-type': 'application/json' } : {}), ...cab }, cuerpo !== undefined ? Buffer.from(JSON.stringify(cuerpo)) : Buffer.alloc(0), '1.2.3.4')
const json = (r: { cuerpo: Buffer }) => JSON.parse(r.cuerpo.toString('utf8'))
const bearer = (x: string) => ({ authorization: `Bearer ${x}` })

function emparejarCelular(): string {
  const { codigo } = disp.crearCodigo('celular')
  return disp.canjear(codigo, 'Pixel').token
}

describe('sin credenciales', () => {
  test('la API da 401 y la interfaz una página que explica; solo lo público pasa', async () => {
    expect((await pedir('GET', '/api/estado')).status).toBe(401)
    const p = await pedir('GET', '/')
    expect(p.status).toBe(401)
    expect(p.tipo).toContain('text/html')
    expect((await pedir('GET', '/.well-known/assetlinks.json')).status).toBe(200)
    expect((await pedir('GET', '/manifest.webmanifest')).status).not.toBe(401)
  })

  test('abierta por la app de Android (avisosId) sin cookie: ofrece volver a entrar por la app', async () => {
    const p = await pedir('GET', '/?movil=1&avisosId=abc')
    expect(p.status).toBe(401)
    expect(p.cuerpo.toString('utf8')).toContain('href="oficina-android://entrar"')
    expect((await pedir('GET', '/')).cuerpo.toString('utf8')).not.toContain('oficina-android://')
  })

  test('un token o una cookie inventados no sirven', async () => {
    expect((await pedir('GET', '/api/estado', bearer('hq_falso'))).status).toBe(401)
    expect((await pedir('GET', '/api/estado', { cookie: 'hq_sesion=hqs_falso' })).status).toBe(401)
  })
})

describe('celular (token)', () => {
  test('con su token entra a todo, sin Origin en las escrituras; sin él, no', async () => {
    const tk = emparejarCelular()
    expect((await pedir('GET', '/api/estado', bearer(tk))).status).toBe(200)
    expect((await pedir('POST', '/api/chat', bearer(tk), {})).status).toBe(200)
  })

  test('el código se usa una sola vez y vence a los 5 minutos', async () => {
    const a = disp.crearCodigo('celular')
    disp.canjear(a.codigo)
    expect(() => disp.canjear(a.codigo)).toThrow(/no sirve/)
    const b = disp.crearCodigo('celular')
    t += VIDA_CODIGO_MS + 1
    expect(() => disp.canjear(b.codigo)).toThrow(/no sirve/)
  })

  test('canjear por HTTP devuelve el token una vez; un código malo da 401', async () => {
    const { codigo } = disp.crearCodigo('celular')
    const r = await pedir('POST', '/api/dispositivos/canjear', {}, { codigo, nombre: 'Mi celu' })
    expect(r.status).toBe(200)
    expect(json(r).token).toMatch(/^hq_/)
    expect((await pedir('POST', '/api/dispositivos/canjear', {}, { codigo })).status).toBe(401)
    expect(disp.listar().map((d) => d.nombre)).toEqual(['Mi celu'])
  })

  test('el archivo guarda hashes: ni el token ni el código se pueden leer', () => {
    const { codigo } = disp.crearCodigo('celular')
    const { token } = disp.canjear(codigo)
    const c = disp.crearCodigo('navegador')
    const txt = fs.readFileSync(archivo, 'utf8')
    expect(txt).not.toContain(token)
    expect(txt).not.toContain(c.codigo)
  })

  test('renombrar cambia el nombre y el acceso sigue igual', async () => {
    const tk = emparejarCelular()
    const id = disp.listar()[0]!.id
    const r = await pedir('PATCH', `/api/dispositivos/${id}`, bearer(tk), { nombre: '  Celu de Sol\n ' })
    expect(r.status).toBe(200)
    expect(json(r).dispositivo).toMatchObject({ id, nombre: 'Celu de Sol', tipo: 'celular' })
    expect(json(r).dispositivo.hash).toBeUndefined()
    expect(disp.listar()[0]!.nombre).toBe('Celu de Sol')
    expect((await pedir('PATCH', `/api/dispositivos/${id}`, bearer(tk), { nombre: '   ' })).status).toBe(400)
    expect((await pedir('PATCH', '/api/dispositivos/noexiste', bearer(tk), { nombre: 'X' })).status).toBe(404)
    expect((await pedir('GET', '/api/estado', bearer(tk))).status).toBe(200)
  })

  test('revocar lo deja afuera de inmediato', async () => {
    const tk = emparejarCelular()
    const id = disp.listar()[0]!.id
    expect((await pedir('DELETE', `/api/dispositivos/${id}`, bearer(tk))).status).toBe(200)
    expect((await pedir('GET', '/api/estado', bearer(tk))).status).toBe(401)
  })
})

describe('navegador (cookie)', () => {
  test('el enlace da una cookie HttpOnly y manda a la oficina; vale una vez', async () => {
    const { codigo } = disp.crearCodigo('navegador')
    const r = await pedir('GET', `/entrar/${codigo}`, { 'x-forwarded-proto': 'https', 'user-agent': 'Mozilla/5.0 (X11; Linux) Chrome/120 Safari/537' })
    expect(r.status).toBe(302)
    expect(r.cabeceras!.Location).toBe('/')
    const c = r.cabeceras!['Set-Cookie']!
    expect(c).toMatch(/^hq_sesion=hqs_/)
    for (const x of ['HttpOnly', 'SameSite=Lax', 'Secure']) expect(c).toContain(x)
    expect((await pedir('GET', `/entrar/${codigo}`)).status).toBe(401)
    const cookie = c.split(';')[0]!
    expect((await pedir('GET', '/api/estado', { cookie })).status).toBe(200)
    expect(disp.listar()[0]!.nombre).toBe('Chrome en Linux')
  })

  test('las escrituras con cookie siguen pidiendo el Origin de la oficina', async () => {
    const { codigo } = disp.crearCodigo('navegador')
    const cookie = (await pedir('GET', `/entrar/${codigo}`)).cabeceras!['Set-Cookie']!.split(';')[0]!
    expect((await pedir('POST', '/api/chat', { cookie }, {})).status).toBe(403)
    expect((await pedir('POST', '/api/chat', { cookie, origin: 'http://localhost:8765' }, {})).status).toBe(200)
  })

  test('la sesión dura 90 días y se renueva con el uso', async () => {
    const { codigo } = disp.crearCodigo('navegador')
    const cookie = (await pedir('GET', `/entrar/${codigo}`)).cabeceras!['Set-Cookie']!.split(';')[0]!
    t += VIDA_SESION_MS - 1000
    expect((await pedir('GET', '/api/estado', { cookie })).status).toBe(200) // renueva
    t += VIDA_SESION_MS - 1000
    expect((await pedir('GET', '/api/estado', { cookie })).status).toBe(200)
    t += VIDA_SESION_MS + 1000
    expect((await pedir('GET', '/api/estado', { cookie })).status).toBe(401)
  })

  test('«siguiente» lleva a una ruta de la oficina y nunca a otra dirección', async () => {
    for (const [pedido, esperado] of [['/?movil=1', '/?movil=1'], ['/a/b', '/a/b'], ['//evil.com', '/'], ['https://evil.com', '/'], ['/\\evil.com', '/'], ['', '/']] as const) {
      const { codigo } = disp.crearCodigo('navegador')
      const r = await pedir('GET', `/entrar/${codigo}?siguiente=${encodeURIComponent(pedido)}`)
      expect(r.cabeceras!.Location, pedido).toBe(esperado)
    }
  })

  test('cada ticket reemplaza la sesión anterior de ese dispositivo (no se juntan)', async () => {
    const tk = emparejarCelular()
    const cookies: string[] = []
    for (let i = 0; i < 3; i++) {
      const tr = json(await pedir('POST', '/api/dispositivos/sesion', bearer(tk), {}))
      cookies.push((await pedir('GET', tr.ruta)).cabeceras!['Set-Cookie']!.split(';')[0]!)
    }
    expect((await pedir('GET', '/api/estado', { cookie: cookies[2]! })).status).toBe(200)
    expect((await pedir('GET', '/api/estado', { cookie: cookies[0]! })).status).toBe(401)
    expect(JSON.parse(fs.readFileSync(archivo, 'utf8')).sesiones).toHaveLength(1)
  })

  test('la app del celular cambia su token por un ticket de 30 s que abre la web', async () => {
    const tk = emparejarCelular()
    const r = await pedir('POST', '/api/dispositivos/sesion', bearer(tk), {})
    expect(r.status).toBe(200)
    const e = await pedir('GET', json(r).ruta)
    expect(e.status).toBe(302)
    const cookie = e.cabeceras!['Set-Cookie']!.split(';')[0]!
    expect((await pedir('GET', '/api/estado', { cookie })).status).toBe(200)
    expect(disp.listar()).toHaveLength(1) // la sesión es del mismo dispositivo, no uno nuevo
    const vencido = json(await pedir('POST', '/api/dispositivos/sesion', bearer(tk), {}))
    t += 31_000
    expect((await pedir('GET', vencido.ruta)).status).toBe(401)
  })
})

describe('charm (alcance limitado)', () => {
  test('su token solo vale en /api/charm', async () => {
    const { codigo } = disp.crearCodigo('charm')
    const { token, alcance } = disp.canjear(codigo, 'Charm')
    expect(alcance).toBe('charm')
    expect((await pedir('GET', '/api/estado', bearer(token))).status).toBe(403)
    expect((await pedir('GET', '/api/dispositivos', bearer(token))).status).toBe(403)
    expect((await pedir('POST', '/api/charm/voz', bearer(token), {})).status).toBe(200)
  })
})

describe('charm: el WAV tal cual', () => {
  test('/api/charm/voz acepta audio/wav; en otra ruta sigue pidiendo JSON', async () => {
    const { codigo } = disp.crearCodigo('charm')
    const { token } = disp.canjear(codigo, 'Charm')
    const wav = Buffer.from('RIFF....WAVEdatos')
    const ok = await srv.manejar('POST', '/api/charm/voz?sesion=x', { ...H, authorization: `Bearer ${token}`, 'content-type': 'audio/wav' }, wav, '1.2.3.4')
    expect(ok.status).toBe(200)
    const otra = await srv.manejar('POST', '/api/charm/otra', { ...H, authorization: `Bearer ${token}`, 'content-type': 'audio/wav' }, wav, '1.2.3.4')
    expect(otra.status).toBe(415)
  })
})

describe('app de escritorio (oficina remota, docs/plan-oficina-remota.md)', () => {
  test('el panel da un enlace con la dirección y el código; el token entra a todo desde hq://app y puede revocarse a sí mismo', async () => {
    const adm = bearer('clave-del-panel')
    const c = json(await pedir('POST', '/api/dispositivos/codigo', adm, { tipo: 'escritorio', base: 'http://localhost:8765' }))
    expect(c.url).toBe(`http://localhost:8765/#vincular=${c.codigo}`)
    const r = await pedir('POST', '/api/dispositivos/canjear', {}, { codigo: c.codigo, nombre: 'App en mac' })
    expect(json(r)).toMatchObject({ tipo: 'escritorio', alcance: 'total' })
    const tk = bearer(json(r).token)
    // la app reenvía con su token y el Origin de su esquema: pasa (el Origin solo cuida a las cookies)
    expect((await pedir('POST', '/api/chat', { ...tk, origin: 'hq://app' }, {})).status).toBe(200)
    // sin Content-Type JSON, 415: la app tiene que reenviarlo
    expect((await srv.manejar('POST', '/api/chat', { ...H, ...tk }, Buffer.from('{}'), '1.2.3.4')).status).toBe(415)
    // al desconectarse, la app revoca su propio acceso
    expect((await pedir('DELETE', `/api/dispositivos/${json(r).id}`, tk)).status).toBe(200)
    expect((await pedir('GET', '/api/estado', tk)).status).toBe(401)
  })

  test('sin dirección conocida, solo el código', async () => {
    const srv2 = new ServidorDev({ router, raizUI: '/nada', raizVendor: '/nada', puerto: 8765, dispositivos: disp, claveAdmin: 'k' })
    const r = await srv2.manejar('POST', '/api/dispositivos/codigo', { ...H, ...bearer('k'), 'content-type': 'application/json' }, Buffer.from('{"tipo":"escritorio"}'), '1.2.3.4')
    expect(json(r).url).toBeUndefined()
    expect(json(r).codigo).toMatch(/^[A-Za-z0-9_-]{8,}$/)
  })
})

describe('charm: enlace de vinculación', () => {
  test('trae la dirección y el código, sin QR; con «localhost» usa la dirección pública (el charm no llega a esta compu por localhost)', async () => {
    const adm = bearer('clave-del-panel')
    const c = json(await pedir('POST', '/api/dispositivos/codigo', adm, { tipo: 'charm', base: 'http://localhost:8765' }))
    expect(c.url).toBe(`https://of.ts.net/#vincular=${c.codigo}`)
    expect(c.qr).toBeUndefined()
    const r = await pedir('POST', '/api/dispositivos/canjear', {}, { codigo: c.codigo, nombre: 'Charm' })
    expect(json(r)).toMatchObject({ tipo: 'charm', alcance: 'charm' })
  })

  test('con localhost y sin dirección pública, solo el código', async () => {
    const srv2 = new ServidorDev({ router, raizUI: '/nada', raizVendor: '/nada', puerto: 8765, dispositivos: disp, claveAdmin: 'k' })
    const r = await srv2.manejar('POST', '/api/dispositivos/codigo', { ...H, ...bearer('k'), 'content-type': 'application/json' }, Buffer.from('{"tipo":"charm","base":"http://localhost:8765"}'), '1.2.3.4')
    expect(json(r).url).toBeUndefined()
    expect(json(r).codigo).toMatch(/^[A-Za-z0-9_-]{8,}$/)
  })

  test('esLocal', () => {
    expect(esLocal('http://localhost:8765')).toBe(true)
    expect(esLocal('http://127.0.0.1:8765')).toBe(true)
    expect(esLocal('https://of.ts.net')).toBe(false)
    expect(esLocal('no es url')).toBe(false)
  })
})

describe('clave del panel', () => {
  test('administra dispositivos y lee el estado; no sirve para nada más', async () => {
    const adm = bearer('clave-del-panel')
    expect((await pedir('GET', '/api/estado', adm)).status).toBe(200)
    expect((await pedir('GET', '/api/chat', adm)).status).toBe(403)
    expect((await pedir('POST', '/api/chat', adm, {})).status).toBe(403)
    const r = await pedir('POST', '/api/dispositivos/codigo', adm, { tipo: 'navegador' })
    expect(r.status).toBe(200)
    expect(json(r).url).toBe(`https://of.ts.net/entrar/${json(r).codigo}`)
    expect((await pedir('POST', '/api/dispositivos/codigo', adm, { tipo: 'ticket' })).status).toBe(400)
    expect((await pedir('POST', '/api/dispositivos/sesion', adm, {})).status).toBe(403)
    expect((await pedir('GET', '/api/dispositivos', adm)).status).toBe(200)
  })

  test('con la dirección de la oficina devuelve el QR: enlace para el navegador, código en el fragmento para el celular', async () => {
    const adm = bearer('clave-del-panel')
    const cel = json(await pedir('POST', '/api/dispositivos/codigo', adm, { tipo: 'celular', base: 'http://localhost:8765' }))
    expect(cel.url).toBe(`http://localhost:8765/?movil=1#vincular=${cel.codigo}`)
    expect(cel.qr).toContain('<svg')
    const nav = json(await pedir('POST', '/api/dispositivos/codigo', adm, { tipo: 'navegador', base: 'http://localhost:8765/' }))
    expect(nav.url).toBe(`http://localhost:8765/entrar/${nav.codigo}`)
    // una dirección que no es de esta oficina se ignora (cae a la pública configurada)
    const raro = json(await pedir('POST', '/api/dispositivos/codigo', adm, { tipo: 'celular', base: 'https://evil.com' }))
    expect(raro.url).toBe(`https://of.ts.net/?movil=1#vincular=${raro.codigo}`)
    // el charm no se escanea: un enlace para pegar (la dirección y el código), sin QR
    const ch = json(await pedir('POST', '/api/dispositivos/codigo', adm, { tipo: 'charm', base: 'http://localhost:8765' }))
    expect([ch.url, ch.qr]).toEqual([`https://of.ts.net/#vincular=${ch.codigo}`, undefined])
  })

  test('otra clave no sirve', async () => {
    expect((await pedir('GET', '/api/estado', bearer('clave-del-panelX'))).status).toBe(401)
  })
})

describe('límite de intentos', () => {
  test('después de 10 códigos malos seguidos, frena', async () => {
    for (let i = 0; i < 10; i++) expect((await pedir('POST', '/api/dispositivos/canjear', {}, { codigo: 'x'.repeat(20) })).status).toBe(401)
    expect((await pedir('POST', '/api/dispositivos/canjear', {}, { codigo: 'x'.repeat(20) })).status).toBe(429)
    expect((await pedir('GET', '/entrar/' + 'y'.repeat(20))).status).toBe(429)
  })

  test('la ventana se libera con el tiempo', () => {
    let n = 0
    const l = new LimiteIntentos(2, 1000, () => n)
    l.falla('a'); l.falla('a')
    expect(l.bloqueado('a')).toBe(true)
    n = 1500
    expect(l.bloqueado('a')).toBe(false)
  })
})

describe('sin protección configurada', () => {
  test('todo sigue como antes', async () => {
    const s = new ServidorDev({ router, raizUI: '/nada', raizVendor: '/nada', puerto: 8765 })
    expect((await s.manejar('GET', '/api/estado', H, Buffer.alloc(0))).status).toBe(200)
    expect((await s.manejar('GET', '/api/dispositivos', H, Buffer.alloc(0))).status).toBe(200) // lo atiende el router, no la puerta
  })
})
