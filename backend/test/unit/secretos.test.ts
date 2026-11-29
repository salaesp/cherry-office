// Secretos de la oficina (secretos.ts): el valor nunca sale (rutas, archivo, log, respuestas de la herramienta), solo se
// manda al host guardado, solo lo usa un agente con el permiso y lo que cambia algo pide permiso.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { createBackend, type Backend } from '../../src/backend.js'
import { Config } from '../../src/config.js'
import { mcpDe } from '../../src/consultas.js'
import type { MCPHerramientas } from '../../src/mcp-protocolo.js'
import { OficinaStore } from '../../src/oficina.js'
import { HerramientasMCPAgente, Instrucciones } from '../../src/permisos.js'
import { SecretosPuros, secretosDe } from '../../src/secretos.js'
import { Sandbox, U, esperar } from '../support/sandbox.js'
import { llamar, oficina } from '../support/en-proceso.js'

const TOKEN = 'cf_SUPERsecreto_1234567890abcdef'
const CLAVE = 'ab'.repeat(32)

type Pedido = { url: string; metodo: string; cabeceras: Record<string, string>; cuerpo?: string }

/** Backend en proceso con la clave del llavero y un fetch falso que anota cada pedido y contesta lo que diga `responder`. */
function preparar(op: { clave?: string; responder?: (p: Pedido) => Response } = {}) {
  const clave = 'clave' in op ? op.clave : CLAVE
  const responder = op.responder
  const sb = new Sandbox()
  const env = { ...process.env, HOME: sb.home, HQ_HOME: sb.home, HQ_DATA_DIR: sb.datos, HQ_OFICINAS_DIR: sb.oficinasDir, HQ_PROGRAMADOR: '0', HQ_MEMORIA: '0', HQ_WHATSAPP: '0' } as NodeJS.ProcessEnv
  fs.mkdirSync(sb.datos, { recursive: true })
  const pedidos: Pedido[] = []
  const falso = (async (u: URL | string, init?: RequestInit) => {
    const p: Pedido = { url: String(u), metodo: String(init?.method ?? 'GET'), cabeceras: { ...(init?.headers as Record<string, string>) }, cuerpo: init?.body as string | undefined }
    pedidos.push(p)
    return responder ? responder(p) : Response.json({ success: true, result: { status: 'active' } })
  }) as typeof fetch
  const b: Backend = createBackend({ config: Config.load(sb.home, env), claudePath: sb.bin, env, secretos: { clave: () => clave, fetch: falso } })
  sb.antesDeBorrar(() => b.shutdown())
  return { sb, b, pedidos }
}

async function conOficina(op: Parameters<typeof preparar>[0] = {}) {
  const x = preparar(op)
  const carpeta = await oficina(x.b, ['ana', 'tomas'])
  const r = await llamar(x.b, 'POST', '/api/secretos', { nombre: 'cloudflare', servicio: 'cloudflare', valor: TOKEN, vence: '2099-01-01' })
  expect(r.status).toBe(200)
  const mcp = mcpDe(x.b.servicios)!
  const tools = (agente: string, interactivo = false): { h: MCPHerramientas; token: string } => {
    const token = mcp.tokens.emitir({ oficina: carpeta, agente, sid: U.a, perfil: 'agente', interactivo })
    return { h: mcp.consultas.herramientas(token, { oficina: carpeta, agente, sid: U.a, perfil: 'agente', interactivo }), token }
  }
  const darPermiso = async (agente: string, nombres = ['cloudflare']) =>
    expect((await llamar(x.b, 'PATCH', `/api/agentes/${agente}`, { permisos: nombres.map((n) => 'secreto:' + n) })).status).toBe(200)
  return { ...x, carpeta, mcp, tools, darPermiso }
}

const nombres = (h: MCPHerramientas) => h.definiciones.map((d) => d.name)

describe('Secretos: lógica pura', () => {
  test('rutas: solo rutas del host, nunca una URL ni algo que se escape', () => {
    expect(SecretosPuros.ruta('/client/v4/zones')).toBe('/client/v4/zones')
    for (const mala of ['https://otro.com/x', '//otro.com/x', 'client/v4', '/a b', '/a\\b', '/a#b', '/a\nb', 42]) expect(SecretosPuros.ruta(mala)).toBeUndefined()
    expect(SecretosPuros.url('api.cloudflare.com', '/x', { a: 1, b: ['y', 'z'] })?.toString()).toBe('https://api.cloudflare.com/x?a=1&b=y&b=z')
    expect(SecretosPuros.url('api.cloudflare.com', '/@otro.com')?.host).toBe('api.cloudflare.com')
    expect(SecretosPuros.hostValido('api.cloudflare.com')).toBe(true)
    for (const h of ['localhost', '127.0.0.1', 'https://x.com', 'x.com/a', 'algo.local', 'API.x.com']) expect(SecretosPuros.hostValido(h)).toBe(false)
  })

  test('reglas de «siempre»: los ids se generalizan y la coincidencia es por segmento', () => {
    const r = SecretosPuros.regla('POST', '/client/v4/zones/023e105f4ecef8ad9ca31a8372d0c353/dns_records')
    expect(r).toBe('POST /client/v4/zones/*/dns_records')
    expect(SecretosPuros.coincide(r, 'POST', '/client/v4/zones/aaaabbbbccccdddd1111/dns_records')).toBe(true)
    expect(SecretosPuros.coincide(r, 'DELETE', '/client/v4/zones/x/dns_records')).toBe(false)
    expect(SecretosPuros.coincide(r, 'POST', '/client/v4/zones/x/dns_records/y')).toBe(false)
    expect(SecretosPuros.coincide(r, 'POST', '/client/v4/zones//dns_records')).toBe(false)
    expect(SecretosPuros.regla('DELETE', '/repos/salaesp/app/issues/12?x=1')).toBe('DELETE /repos/salaesp/app/issues/*')
  })

  test('redactar saca el token tal cual, en URL, en base64 y escapado en JSON; cifrar y descifrar', () => {
    const v = 'a+b/c"d=1234'
    const t = `x ${v} ${encodeURIComponent(v)} ${Buffer.from(v).toString('base64')} ${JSON.stringify(v).slice(1, -1)} y`
    const r = SecretosPuros.redactar(t, v, 'cf')
    expect(r).not.toContain(v)
    expect(r).not.toContain(encodeURIComponent(v))
    expect(r).not.toContain(Buffer.from(v).toString('base64'))
    expect(r.match(/\[secreto cf\]/g)?.length).toBe(4)
    const c = SecretosPuros.cifrar(TOKEN, CLAVE)
    expect(c.startsWith('v1:')).toBe(true)
    expect(c).not.toContain(TOKEN)
    expect(SecretosPuros.descifrar(c, CLAVE)).toBe(TOKEN)
    expect(SecretosPuros.descifrar(c, 'cd'.repeat(32))).toBeUndefined()
    expect(SecretosPuros.descifrar(SecretosPuros.cifrar(TOKEN, undefined), undefined)).toBe(TOKEN)
  })
})

describe('Secretos: guardado y rutas', () => {
  test('el valor no sale en ninguna respuesta, en el archivo ni en el log; queda cifrado', async () => {
    const { b, sb, carpeta, darPermiso } = await conOficina()
    await darPermiso('ana')
    const respuestas = [
      await llamar(b, 'GET', '/api/secretos'),
      await llamar(b, 'POST', '/api/secretos/cloudflare/probar'),
      await llamar(b, 'GET', '/api/secretos/cloudflare/usos'),
      await llamar(b, 'POST', '/api/secretos/probar', { servicio: 'cloudflare', valor: TOKEN }),
      await llamar(b, 'GET', '/api/oficina'),
    ]
    for (const r of respuestas) expect(JSON.stringify(r.obj)).not.toContain(TOKEN)
    const g = respuestas[0]!
    expect(g.obj.cifrado).toBe(true)
    const s = g.obj.secretos[0]
    expect(s).toMatchObject({ nombre: 'cloudflare', servicio: 'cloudflare', host: 'api.cloudflare.com', cifrado: true, legible: true, vence: '2099-01-01' })
    expect(s.agentes).toEqual([{ id: 'ana', nombre: 'Ana' }])
    expect(s.valor).toBeUndefined()
    expect(respuestas[1]!.obj).toMatchObject({ ok: true, mensaje: 'Token válido · activo.' })
    const archivo = fs.readFileSync(path.join(sb.datos, 'secretos.json'), 'utf8')
    expect(archivo).not.toContain(TOKEN)
    expect((fs.statSync(path.join(sb.datos, 'secretos.json')).mode & 0o777).toString(8)).toBe('600')
    expect(fs.readFileSync(path.join(sb.datos, 'hq.log'), 'utf8')).not.toContain(TOKEN)
    expect(fs.readFileSync(path.join(carpeta, 'oficina.json'), 'utf8')).not.toContain(TOKEN)
  })

  test('sin llavero queda en claro y lo dice; validaciones; reemplazar y borrar (le saca el permiso a los agentes)', async () => {
    const { b } = await (async () => { const x = preparar({ clave: undefined }); await oficina(x.b, ['ana']); return x })()
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'Mal Nombre', servicio: 'cloudflare', valor: TOKEN })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'x', servicio: 'aws', valor: TOKEN })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'x', servicio: 'cloudflare', valor: 'a\nb' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'x', servicio: 'otro', host: 'localhost', valor: TOKEN })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'x', servicio: 'cloudflare', valor: TOKEN, vence: 'mañana' })).status).toBe(400)
    const ok = await llamar(b, 'POST', '/api/secretos', { nombre: 'mi-api', servicio: 'otro', host: 'api.ejemplo.com', cabecera: 'X-Api-Key', prefijo: '', valor: TOKEN })
    expect(ok.status).toBe(200)
    expect(ok.obj.cifrado).toBe(false)
    expect(ok.obj.secretos[0]).toMatchObject({ host: 'api.ejemplo.com', cabecera: 'X-Api-Key', prefijo: '', cifrado: false })
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'mi-api', servicio: 'cloudflare', valor: TOKEN })).status).toBe(409)
    expect((await llamar(b, 'PATCH', '/api/agentes/ana', { permisos: ['secreto:mi-api'] })).status).toBe(200)
    expect((await llamar(b, 'PATCH', '/api/agentes/ana', { permisos: ['secreto:MAL NOMBRE'] })).status).toBe(400)
    const r = await llamar(b, 'PUT', '/api/secretos/mi-api', { valor: 'otro-token-123', vence: '2030-05-01' })
    expect(r.obj.secretos[0].vence).toBe('2030-05-01')
    expect(secretosDe(b.servicios)!.almacen.valor(secretosDe(b.servicios)!.almacen.get('mi-api')!)).toBe('otro-token-123')
    expect((await llamar(b, 'DELETE', '/api/secretos/mi-api')).obj.secretos).toEqual([])
    expect(OficinaStore.leer(b.oficinas.activa()!.carpeta).agentes.find((a) => a.id === 'ana')?.permisos).toBeUndefined()
    expect((await llamar(b, 'DELETE', '/api/secretos/mi-api')).status).toBe(404)
  })

  test('avisos: un token que vence pronto o que la API rechazó', async () => {
    const { b } = await conOficina()
    const hoy = new Date()
    const en3 = new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 3)).toISOString().slice(0, 10)
    await llamar(b, 'PUT', '/api/secretos/cloudflare', { vence: en3 })
    const av = (await llamar(b, 'GET', '/api/actividad')).obj.avisos as { id: string; texto: string }[]
    expect(av.find((a) => a.id === 'secreto:cloudflare:vence')?.texto).toContain('en 3 días')
  })
})

describe('Secretos: la herramienta api', () => {
  test('solo un agente con el permiso tiene las herramientas, y van en su corrida', async () => {
    const { tools, darPermiso, carpeta } = await conOficina()
    expect(nombres(tools('ana').h)).not.toContain('api')
    await darPermiso('ana')
    expect(nombres(tools('ana').h)).toEqual(expect.arrayContaining(['api', 'secretos']))
    expect(nombres(tools('tomas').h)).not.toContain('api')
    const o = OficinaStore.leer(carpeta)
    const ana = o.agentes.find((a) => a.id === 'ana')!
    expect(HerramientasMCPAgente.lista(o, ana)).toEqual(expect.arrayContaining(['mcp__hq__api', 'mcp__hq__secretos']))
    expect(Instrucciones.para(o, ana, { conMCP: true })).toContain('«cloudflare»')
    // y un agente sin permiso que la llame igual (otra herramienta compuesta) no la encuentra
    expect(await tools('tomas').h.llamar('api', { secreto: 'cloudflare', ruta: '/x' })).toBeUndefined()
  })

  test('GET: pone el encabezado solo en el host guardado y devuelve la respuesta sin el token', async () => {
    const { tools, darPermiso, pedidos, b } = await conOficina({
      responder: (p) => Response.json({ result: [{ id: 'z1', name: 'ejemplo.com' }], eco: p.cabeceras.Authorization }, { status: 200 }),
    })
    await darPermiso('ana')
    const { h } = tools('ana')
    const r = await h.llamar('api', { secreto: 'cloudflare', ruta: '/client/v4/zones', consulta: { name: 'ejemplo.com' } })
    expect(r?.esError).toBe(false)
    expect(r?.texto).not.toContain(TOKEN)
    const o = JSON.parse(r!.texto)
    expect(o.estado).toBe(200)
    expect(o.cuerpo.result[0].name).toBe('ejemplo.com')
    expect(o.cuerpo.eco).toBe('Bearer [secreto cloudflare]')
    expect(pedidos.at(-1)).toMatchObject({ url: 'https://api.cloudflare.com/client/v4/zones?name=ejemplo.com', metodo: 'GET' })
    expect(pedidos.at(-1)!.cabeceras.Authorization).toBe('Bearer ' + TOKEN)
    const usos = (await llamar(b, 'GET', '/api/secretos/cloudflare/usos')).obj.usos
    expect(usos[0]).toMatchObject({ agente: 'ana', nombre: 'Ana', metodo: 'GET', ruta: '/client/v4/zones', estado: 200 })
  })

  test('frenos: otro secreto, una URL, otro host, encabezado de autorización y el tope por corrida', async () => {
    const { tools, darPermiso, pedidos } = await conOficina()
    await darPermiso('ana')
    const { h } = tools('ana')
    const err = async (args: Record<string, unknown>) => { const r = await h.llamar('api', args); expect(r?.esError).toBe(true); return r!.texto }
    expect(await err({ secreto: 'github', ruta: '/user' })).toContain('No tenés el secreto «github»')
    expect(await err({ secreto: 'cloudflare', url: 'https://otro-sitio.com/x', ruta: '/x' })).toContain('solo sirve para api.cloudflare.com')
    expect(await err({ secreto: 'cloudflare', ruta: 'https://otro-sitio.com/x' })).toContain('solo sirve para api.cloudflare.com')
    expect(await err({ secreto: 'cloudflare', ruta: '//otro-sitio.com/x' })).toContain('«ruta»')
    expect(await err({ secreto: 'cloudflare', ruta: '/x', cabeceras: { Authorization: 'Bearer robado' } })).toContain('No podés poner')
    expect(await err({ secreto: 'cloudflare', ruta: '/x', metodo: 'TRACE' })).toContain('«metodo»')
    expect(pedidos).toEqual([])
    for (let i = 0; i < 30; i++) expect((await h.llamar('api', { secreto: 'cloudflare', ruta: '/x' }))?.esError).toBe(false)
    expect(await err({ secreto: 'cloudflare', ruta: '/x' })).toContain('Ya hiciste 30 llamadas')
    expect(pedidos.every((p) => new URL(p.url).host === 'api.cloudflare.com')).toBe(true)
  })

  test('lo que cambia algo: sin la persona no pasa; en una charla pide permiso y «Siempre» lo guarda en el secreto', async () => {
    const { tools, darPermiso, pedidos, b, mcp } = await conOficina()
    await darPermiso('ana')
    const ruta = '/client/v4/zones/023e105f4ecef8ad9ca31a8372d0c353/dns_records'
    const args = { secreto: 'cloudflare', metodo: 'POST', ruta, cuerpo: { type: 'CNAME', name: 'app' } }
    // en una tarea (sin la persona): error, sin llamada
    const t = await tools('ana', false).h.llamar('api', args)
    expect(t?.esError).toBe(true)
    expect(t?.texto).toContain('solo pasa lo permitido siempre')
    expect(pedidos).toEqual([])

    // en una charla: aparece la tarjeta, sin el token y sin reglas para el agente
    const { h } = tools('ana', true)
    const espera = h.llamar('api', args)
    const pend = async () => (await llamar(b, 'GET', '/api/actividad')).obj.permisos as Record<string, any>[]
    expect(await esperar(async () => (await pend()).length === 1, 5)).toBe(true)
    const p = (await pend())[0]!
    expect(p).toMatchObject({ agente: 'ana', herramienta: 'mcp__hq__api', descripcion: 'Usar el secreto «cloudflare»', reglas: ['Secreto(cloudflare POST /client/v4/zones/*/dns_records)'] })
    expect(p.detalle).toContain('POST https://api.cloudflare.com' + ruta)
    expect(JSON.stringify(p)).not.toContain(TOKEN)
    const resp = await llamar(b, 'POST', `/api/permisos/${p.id}`, { decision: 'siempre' })
    expect(resp.status).toBe(200)
    expect(resp.obj.reglas).toBeUndefined()
    expect((await espera)?.esError).toBe(false)
    expect(pedidos.at(-1)).toMatchObject({ metodo: 'POST', cuerpo: JSON.stringify(args.cuerpo) })
    // no fue a las reglas del agente (irían a --allowedTools), sí al secreto
    expect(OficinaStore.leer(b.oficinas.activa()!.carpeta).agentes.find((a) => a.id === 'ana')?.reglas).toBeUndefined()
    const s = (await llamar(b, 'GET', '/api/secretos')).obj.secretos[0]
    expect(s.siempre).toEqual([{ agente: 'ana', nombre: 'Ana', regla: 'POST /client/v4/zones/*/dns_records' }])

    // la siguiente (otra zona) pasa sin preguntar, también en una tarea
    expect((await tools('ana', false).h.llamar('api', { ...args, ruta: '/client/v4/zones/aaaabbbbccccdddd1111/dns_records' }))?.esError).toBe(false)
    expect(mcp.permisos.pendientes(b.oficinas.activa()!.carpeta)).toEqual([])
    // pero otra cosa (DELETE) vuelve a preguntar; «No» la frena
    const otra = tools('ana', true).h.llamar('api', { secreto: 'cloudflare', metodo: 'DELETE', ruta: ruta + '/abc' })
    expect(await esperar(async () => (await pend()).length === 1, 5)).toBe(true)
    await llamar(b, 'POST', `/api/permisos/${(await pend())[0]!.id}`, { decision: 'rechazar' })
    const r = await otra
    expect(r?.esError).toBe(true)
    expect(r?.texto).toContain('La persona no permitió')
    // y se puede quitar el «siempre»
    const q = await llamar(b, 'DELETE', '/api/secretos/cloudflare/siempre', { agente: 'ana', regla: 'POST /client/v4/zones/*/dns_records' })
    expect(q.obj.secretos[0].siempre).toEqual([])
  })

  test('un 401 marca el token como no válido y avisa', async () => {
    const { tools, darPermiso, b } = await conOficina({ responder: () => Response.json({ success: false, errors: [{ code: 1000, message: 'Invalid API Token' }] }, { status: 401 }) })
    await darPermiso('ana')
    const r = await tools('ana').h.llamar('api', { secreto: 'cloudflare', ruta: '/client/v4/zones' })
    expect(r?.esError).toBe(true)
    expect(JSON.parse(r!.texto).aviso).toContain('no es válido')
    expect((await llamar(b, 'GET', '/api/secretos')).obj.secretos[0].estado).toBe('invalido')
    const av = (await llamar(b, 'GET', '/api/actividad')).obj.avisos as { id: string }[]
    expect(av.some((a) => a.id === 'secreto:cloudflare:invalido')).toBe(true)
    expect((await tools('ana').h.llamar('secretos', {}))?.texto).toContain('no es válido')
  })
})

describe('Secretos: el paso en el chat', () => {
  test('la llamada se ve con método, ruta y cuerpo (nunca el token: no pasa por el agente)', async () => {
    const { detalle } = await import('../../src/stream.js')
    expect(detalle('mcp__hq__api', { secreto: 'cloudflare', metodo: 'post', ruta: '/client/v4/zones/x/dns_records', cuerpo: { name: 'app' } }))
      .toBe('POST /client/v4/zones/x/dns_records\n{"name":"app"}')
    expect(detalle('mcp__hq__api', { secreto: 'cloudflare', ruta: '/client/v4/zones' })).toBe('GET /client/v4/zones')
  })
})
