// Secretos de la oficina (secretos.ts): un nombre con los campos que quiera la persona. Los valores nunca salen (rutas,
// archivo, log, respuestas de las herramientas), solo van a los hosts del secreto o a las variables de un comando
// permitido, solo los usa un agente con el permiso y lo que cambia algo pide permiso.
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
const CLAVE_GLOBAL = 'globalKEY_9876543210fedcba'
const CLAVE = 'ab'.repeat(32)

type Pedido = { url: string; metodo: string; cabeceras: Record<string, string>; cuerpo?: string }

/** Backend en proceso con la clave del llavero y un fetch falso que anota cada pedido y contesta lo que diga `responder`. */
function preparar(op: { clave?: string; responder?: (p: Pedido) => Response; antes?: (datos: string) => void } = {}) {
  const clave = 'clave' in op ? op.clave : CLAVE
  const sb = new Sandbox()
  const env = { ...process.env, HOME: sb.home, HQ_HOME: sb.home, HQ_DATA_DIR: sb.datos, HQ_OFICINAS_DIR: sb.oficinasDir, HQ_PROGRAMADOR: '0', HQ_MEMORIA: '0', HQ_WHATSAPP: '0' } as NodeJS.ProcessEnv
  fs.mkdirSync(sb.datos, { recursive: true })
  op.antes?.(sb.datos)
  const pedidos: Pedido[] = []
  const falso = (async (u: URL | string, init?: RequestInit) => {
    const p: Pedido = { url: String(u), metodo: String(init?.method ?? 'GET'), cabeceras: { ...(init?.headers as Record<string, string>) }, cuerpo: init?.body as string | undefined }
    pedidos.push(p)
    return op.responder ? op.responder(p) : Response.json({ success: true, result: { status: 'active' } })
  }) as typeof fetch
  const b: Backend = createBackend({ config: Config.load(sb.home, env), claudePath: sb.bin, env, secretos: { clave: () => clave, fetch: falso } })
  sb.antesDeBorrar(() => b.shutdown())
  return { sb, b, pedidos }
}

async function conOficina(op: Parameters<typeof preparar>[0] = {}) {
  const x = preparar(op)
  const carpeta = await oficina(x.b, ['ana', 'tomas'])
  const r = await llamar(x.b, 'POST', '/api/secretos', { nombre: 'cloudflare', servicio: 'cloudflare', campos: { token: TOKEN }, vence: '2099-01-01' })
  expect(r.status).toBe(200)
  const mcp = mcpDe(x.b.servicios)!
  const tools = (agente: string, interactivo = false): { h: MCPHerramientas; token: string } => {
    const token = mcp.tokens.emitir({ oficina: carpeta, agente, sid: U.a, perfil: 'agente', interactivo })
    return { h: mcp.consultas.herramientas(token, { oficina: carpeta, agente, sid: U.a, perfil: 'agente', interactivo }), token }
  }
  const darPermiso = async (agente: string, nombres = ['cloudflare']) =>
    expect((await llamar(x.b, 'PATCH', `/api/agentes/${agente}`, { permisos: nombres.map((n) => 'secreto:' + n) })).status).toBe(200)
  const pend = async () => (await llamar(x.b, 'GET', '/api/actividad')).obj.permisos as Record<string, any>[]
  /** Espera la tarjeta de permiso y la responde. */
  const responder = async (decision: string) => {
    expect(await esperar(async () => (await pend()).length === 1, 5)).toBe(true)
    const p = (await pend())[0]!
    expect((await llamar(x.b, 'POST', `/api/permisos/${p.id}`, { decision })).status).toBe(200)
    return p
  }
  return { ...x, carpeta, mcp, tools, darPermiso, pend, responder }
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

  test('reglas de «siempre»: los ids se generalizan y la coincidencia es por método, host y segmento', () => {
    const h = 'api.cloudflare.com'
    const r = SecretosPuros.regla('POST', h, '/client/v4/zones/023e105f4ecef8ad9ca31a8372d0c353/dns_records')
    expect(r).toBe('POST api.cloudflare.com/client/v4/zones/*/dns_records')
    expect(SecretosPuros.coincide(r, 'POST', h, '/client/v4/zones/aaaabbbbccccdddd1111/dns_records')).toBe(true)
    expect(SecretosPuros.coincide(r, 'POST', 'api.otro.com', '/client/v4/zones/x/dns_records')).toBe(false)
    expect(SecretosPuros.coincide(r, 'DELETE', h, '/client/v4/zones/x/dns_records')).toBe(false)
    expect(SecretosPuros.coincide(r, 'POST', h, '/client/v4/zones/x/dns_records/y')).toBe(false)
    expect(SecretosPuros.coincide(r, 'POST', h, '/client/v4/zones//dns_records')).toBe(false)
    expect(SecretosPuros.regla('DELETE', 'api.github.com', '/repos/salaesp/app/issues/12?x=1')).toBe('DELETE api.github.com/repos/salaesp/app/issues/*')
  })

  test('referencias {{secreto.campo}}, plantillas y reemplazos', () => {
    expect(SecretosPuros.refs({ a: 'x {{cf.email}} y {{ cf.clave }}', b: ['{{gh.token}}', '{{cf.email}}'] }))
      .toEqual([{ secreto: 'cf', campo: 'email' }, { secreto: 'cf', campo: 'clave' }, { secreto: 'gh', campo: 'token' }])
    const v = (s: string, c: string) => `${s}-${c}`
    expect(SecretosPuros.reemplazar('/bot{{tg.token}}/send', v, encodeURIComponent)).toBe('/bottg-token/send')
    expect(SecretosPuros.reemplazarJSON({ k: ['{{a.b}}'], n: 3 }, v)).toEqual({ k: ['a-b'], n: 3 })
    expect(SecretosPuros.plantilla('Bearer {{token}}', (c) => (c === 'token' ? 'T' : undefined))).toBe('Bearer T')
    expect(SecretosPuros.plantilla('{{otro}}', () => undefined)).toBeUndefined()
  })

  test('redactar saca cada valor tal cual, en URL, en base64 y escapado en JSON; cifrar y descifrar', () => {
    const v = 'a+b/c"d=1234'
    const t = `x ${v} ${encodeURIComponent(v)} ${Buffer.from(v).toString('base64')} ${JSON.stringify(v).slice(1, -1)} y`
    const r = SecretosPuros.redactar(t, [{ valor: v, etiqueta: 'cf.clave' }])
    expect(r).not.toContain(v)
    expect(r.match(/\[secreto cf\.clave\]/g)?.length).toBe(4)
    const c = SecretosPuros.cifrar(TOKEN, CLAVE)
    expect(c.startsWith('v1:')).toBe(true)
    expect(c).not.toContain(TOKEN)
    expect(SecretosPuros.descifrar(c, CLAVE)).toBe(TOKEN)
    expect(SecretosPuros.descifrar(c, 'cd'.repeat(32))).toBeUndefined()
    expect(SecretosPuros.descifrar(SecretosPuros.cifrar(TOKEN, undefined), undefined)).toBe(TOKEN)
  })
})

describe('Secretos: guardado y rutas', () => {
  test('los valores no salen en ninguna respuesta, en el archivo ni en el log; quedan cifrados', async () => {
    const { b, sb, carpeta, darPermiso } = await conOficina()
    await darPermiso('ana')
    const respuestas = [
      await llamar(b, 'GET', '/api/secretos'),
      await llamar(b, 'POST', '/api/secretos/cloudflare/probar'),
      await llamar(b, 'GET', '/api/secretos/cloudflare/usos'),
      await llamar(b, 'POST', '/api/secretos/probar', { servicio: 'cloudflare', campos: { token: TOKEN } }),
      await llamar(b, 'GET', '/api/oficina'),
    ]
    for (const r of respuestas) expect(JSON.stringify(r.obj)).not.toContain(TOKEN)
    const g = respuestas[0]!
    expect(g.obj.cifrado).toBe(true)
    expect(g.obj.servicios.map((s: { id: string }) => s.id)).toEqual(['cloudflare', 'cloudflare-global', 'openai', 'gemini', 'github', 'otro'])
    const s = g.obj.secretos[0]
    expect(s).toMatchObject({ nombre: 'cloudflare', servicio: 'cloudflare', campos: ['token'], hosts: ['api.cloudflare.com'], cifrado: true, legible: true, vence: '2099-01-01', comandos: false })
    expect(s.encabezados).toEqual([{ cabecera: 'Authorization', valor: 'Bearer {{token}}' }])
    expect(s.agentes).toEqual([{ id: 'ana', nombre: 'Ana' }])
    expect(respuestas[1]!.obj).toMatchObject({ ok: true, mensaje: 'Token válido · activo.' })
    const archivo = fs.readFileSync(path.join(sb.datos, 'secretos.json'), 'utf8')
    expect(archivo).not.toContain(TOKEN)
    expect((fs.statSync(path.join(sb.datos, 'secretos.json')).mode & 0o777).toString(8)).toBe('600')
    expect(fs.readFileSync(path.join(sb.datos, 'hq.log'), 'utf8')).not.toContain(TOKEN)
    expect(fs.readFileSync(path.join(carpeta, 'oficina.json'), 'utf8')).not.toContain(TOKEN)
  })

  test('varios campos: «otro» con los campos que quiera, editar uno, agregar, sacar; validaciones', async () => {
    const { b } = await (async () => { const x = preparar({ clave: undefined }); await oficina(x.b, ['ana']); return x })()
    const mal = async (cuerpo: Record<string, unknown>, msj: string) => { const r = await llamar(b, 'POST', '/api/secretos', cuerpo); expect(r.status).toBe(400); expect(r.obj.error).toContain(msj) }
    await mal({ nombre: 'Mal Nombre', servicio: 'cloudflare', campos: { token: TOKEN } }, 'minúsculas')
    await mal({ nombre: 'x', servicio: 'aws', campos: { token: TOKEN } }, '«servicio»')
    await mal({ nombre: 'x', servicio: 'cloudflare', campos: { token: 'a\nb' } }, 'saltos de línea')
    await mal({ nombre: 'x', servicio: 'cloudflare-global', campos: { email: 'yo@x.com' } }, 'Falta «clave»')
    await mal({ nombre: 'x', servicio: 'otro', hosts: ['localhost'], campos: { a: 'b' } }, 'host')
    await mal({ nombre: 'x', servicio: 'otro', hosts: ['api.x.com'], campos: { usuario: 'u' }, encabezados: [{ cabecera: 'X-Key', valor: '{{clave}}' }] }, 'no hay un campo «clave»')
    await mal({ nombre: 'x', servicio: 'otro', campos: { usuario: 'u' } }, 'También en comandos')
    await mal({ nombre: 'x', servicio: 'otro', hosts: ['api.x.com'], campos: { 'Mal Campo': 'u' } }, 'campo')
    const ok = await llamar(b, 'POST', '/api/secretos', {
      nombre: 'mi-api', servicio: 'otro', hosts: 'api.ejemplo.com, files.ejemplo.com', comandos: true,
      campos: { usuario: 'pepe', clave: 'clave-larga-123', account_id: 'acc-777' },
      encabezados: [{ cabecera: 'X-User', valor: '{{usuario}}' }, { cabecera: 'X-Key', valor: '{{clave}}' }], prueba: '/v1/me',
    })
    expect(ok.status).toBe(200)
    expect(ok.obj.cifrado).toBe(false)
    expect(ok.obj.secretos[0]).toMatchObject({ campos: ['usuario', 'clave', 'account_id'], hosts: ['api.ejemplo.com', 'files.ejemplo.com'], comandos: true, cifrado: false, prueba: '/v1/me' })
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'mi-api', servicio: 'cloudflare', campos: { token: TOKEN } })).status).toBe(409)
    expect((await llamar(b, 'PATCH', '/api/agentes/ana', { permisos: ['secreto:mi-api'] })).status).toBe(200)
    expect((await llamar(b, 'PATCH', '/api/agentes/ana', { permisos: ['secreto:MAL NOMBRE'] })).status).toBe(400)
    // cambiar un valor, agregar un campo y sacar otro; un vacío no cambia nada
    const sv = secretosDe(b.servicios)!
    const r = await llamar(b, 'PUT', '/api/secretos/mi-api', { campos: { clave: 'nueva-clave-456', usuario: '', region: 'sa', account_id: null }, vence: '2030-05-01' })
    expect(r.status).toBe(200)
    expect(r.obj.secretos[0]).toMatchObject({ campos: ['usuario', 'clave', 'region'], vence: '2030-05-01' })
    const x = sv.almacen.get('mi-api')!
    expect([sv.almacen.valor(x, 'usuario'), sv.almacen.valor(x, 'clave'), sv.almacen.valor(x, 'region')]).toEqual(['pepe', 'nueva-clave-456', 'sa'])
    // sacar un campo que usa un encabezado: no
    expect((await llamar(b, 'PUT', '/api/secretos/mi-api', { campos: { clave: null } })).obj.error).toContain('no hay un campo «clave»')
    expect((await llamar(b, 'DELETE', '/api/secretos/mi-api')).obj.secretos).toEqual([])
    expect(OficinaStore.leer(b.oficinas.activa()!.carpeta).agentes.find((a) => a.id === 'ana')?.permisos).toBeUndefined()
    expect((await llamar(b, 'DELETE', '/api/secretos/mi-api')).status).toBe(404)
  })

  test('un secreto del formato anterior (un solo valor) se lee como uno con el campo «token»', async () => {
    const viejo = SecretosPuros.cifrar(TOKEN, CLAVE)
    const { b, tools, pedidos } = await (async () => {
      const x = preparar({ antes: (d) => fs.writeFileSync(path.join(d, 'secretos.json'), JSON.stringify({ version: 1, secretos: [{
        nombre: 'viejo', servicio: 'cloudflare', host: 'api.cloudflare.com', cabecera: 'Authorization', prefijo: 'Bearer', valor: viejo, creado: 1, actualizado: 1,
        siempre: [{ oficina: 'o', agente: 'ana', regla: 'POST /client/v4/zones/*/dns_records' }] }] })) })
      const carpeta = await oficina(x.b, ['ana'])
      await llamar(x.b, 'PATCH', '/api/agentes/ana', { permisos: ['secreto:viejo'] })
      const mcp = mcpDe(x.b.servicios)!
      const tools = () => { const t = mcp.tokens.emitir({ oficina: carpeta, agente: 'ana', sid: U.a, perfil: 'agente' }); return mcp.consultas.herramientas(t, { oficina: carpeta, agente: 'ana', sid: U.a, perfil: 'agente' }) }
      return { ...x, tools }
    })()
    const s = (await llamar(b, 'GET', '/api/secretos')).obj.secretos[0]
    expect(s).toMatchObject({ nombre: 'viejo', campos: ['token'], hosts: ['api.cloudflare.com'], encabezados: [{ cabecera: 'Authorization', valor: 'Bearer {{token}}' }], comandos: false })
    expect(secretosDe(b.servicios)!.almacen.get('viejo')!.siempre![0]).toMatchObject({ tipo: 'api', regla: 'POST api.cloudflare.com/client/v4/zones/*/dns_records' })
    expect((await tools().llamar('api', { secreto: 'viejo', ruta: '/client/v4/zones' }))?.esError).toBe(false)
    expect(pedidos.at(-1)!.cabeceras.Authorization).toBe('Bearer ' + TOKEN)
  })

  test('avisos: un secreto que vence pronto o que la API rechazó', async () => {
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
    expect(nombres(tools('ana').h)).toEqual(expect.arrayContaining(['api', 'secretos', 'comando']))
    expect(nombres(tools('tomas').h)).not.toContain('api')
    const o = OficinaStore.leer(carpeta)
    const ana = o.agentes.find((a) => a.id === 'ana')!
    expect(HerramientasMCPAgente.lista(o, ana)).toEqual(expect.arrayContaining(['mcp__hq__api', 'mcp__hq__secretos', 'mcp__hq__comando']))
    expect(Instrucciones.para(o, ana, { conMCP: true })).toContain('«cloudflare»')
    expect(await tools('tomas').h.llamar('api', { secreto: 'cloudflare', ruta: '/x' })).toBeUndefined()
    expect(JSON.parse((await tools('ana').h.llamar('secretos', {}))!.texto)).toEqual([
      { secreto: 'cloudflare', campos: ['{{cloudflare.token}}'], hosts: ['api.cloudflare.com'], comandos: false, disponible: true, encabezadosAutomaticos: ['Authorization'] }])
  })

  test('nombrando el secreto van sus encabezados solos; la respuesta vuelve sin los valores', async () => {
    const { tools, darPermiso, pedidos, b } = await conOficina({
      responder: (p) => Response.json({ result: [{ id: 'z1', name: 'ejemplo.com' }], eco: p.cabeceras.Authorization }, { status: 200 }),
    })
    await darPermiso('ana')
    const r = await tools('ana').h.llamar('api', { secreto: 'cloudflare', ruta: '/client/v4/zones', consulta: { name: 'ejemplo.com' } })
    expect(r?.esError).toBe(false)
    expect(r?.texto).not.toContain(TOKEN)
    const o = JSON.parse(r!.texto)
    expect(o.estado).toBe(200)
    expect(o.cuerpo.eco).toBe('Bearer [secreto cloudflare.token]')
    expect(pedidos.at(-1)).toMatchObject({ url: 'https://api.cloudflare.com/client/v4/zones?name=ejemplo.com', metodo: 'GET' })
    expect(pedidos.at(-1)!.cabeceras.Authorization).toBe('Bearer ' + TOKEN)
    const usos = (await llamar(b, 'GET', '/api/secretos/cloudflare/usos')).obj.usos
    expect(usos[0]).toMatchObject({ agente: 'ana', nombre: 'Ana', metodo: 'GET', ruta: 'api.cloudflare.com/client/v4/zones', estado: 200 })
  })

  test('Cloudflare con email y Global API Key: dos encabezados; {{secreto.campo}} en encabezados, cuerpo y ruta', async () => {
    const { tools, darPermiso, pedidos, b } = await conOficina({ responder: (p) => Response.json({ ok: true, cuerpo: p.cuerpo ?? null }) })
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'cfg', servicio: 'cloudflare-global', campos: { email: 'yo@ejemplo.com', clave: CLAVE_GLOBAL } })).status).toBe(200)
    await darPermiso('ana', ['cloudflare', 'cfg'])
    const { h } = tools('ana')
    expect((await h.llamar('api', { secreto: 'cfg', ruta: '/client/v4/user' }))?.esError).toBe(false)
    expect(pedidos.at(-1)!.cabeceras).toMatchObject({ 'X-Auth-Email': 'yo@ejemplo.com', 'X-Auth-Key': CLAVE_GLOBAL })
    // a mano, sin nombrar el secreto: solo lo que escribe
    const r = await h.llamar('api', { ruta: '/client/v4/accounts/{{cfg.email}}/x', cabeceras: { 'X-Auth-Key': '{{cfg.clave}}' }, consulta: { u: '{{cfg.email}}' } })
    expect(r?.esError).toBe(false)
    const p = pedidos.at(-1)!
    expect(p.url).toBe('https://api.cloudflare.com/client/v4/accounts/yo%40ejemplo.com/x?u=yo%40ejemplo.com')
    expect(p.cabeceras['X-Auth-Key']).toBe(CLAVE_GLOBAL)
    expect(p.cabeceras['X-Auth-Email']).toBeUndefined()
    // en el cuerpo, y el eco del cuerpo vuelve redactado
    const ec = await h.llamar('api', { secreto: 'cloudflare', metodo: 'GET', ruta: '/eco', cabeceras: { 'X-Otro': 'pre {{cfg.clave}} pos' } })
    expect(pedidos.at(-1)!.cabeceras['X-Otro']).toBe(`pre ${CLAVE_GLOBAL} pos`)
    expect(ec?.texto).not.toContain(CLAVE_GLOBAL)
    // campos que no existen
    expect((await h.llamar('api', { ruta: '/x', cabeceras: { A: '{{cfg.nada}}' } }))?.texto).toContain('no tiene el campo «nada»')
  })

  test('frenos: otro secreto, una URL, otro host, el tope por corrida', async () => {
    const { tools, darPermiso, pedidos, b } = await conOficina()
    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'gh', servicio: 'github', campos: { token: 'ghp_1234567890' } })).status).toBe(200)
    await darPermiso('ana')
    const { h } = tools('ana')
    const err = async (args: Record<string, unknown>) => { const r = await h.llamar('api', args); expect(r?.esError).toBe(true); return r!.texto }
    expect(await err({ secreto: 'gh', ruta: '/user' })).toContain('No tenés el secreto «gh»')
    expect(await err({ ruta: '/user', cabeceras: { A: '{{gh.token}}' } })).toContain('No tenés el secreto «gh»')
    expect(await err({ secreto: 'cloudflare', url: 'https://otro-sitio.com/x', ruta: '/x' })).toContain('no una URL')
    expect(await err({ secreto: 'cloudflare', ruta: 'https://otro-sitio.com/x' })).toContain('no una URL')
    expect(await err({ secreto: 'cloudflare', host: 'otro-sitio.com', ruta: '/x' })).toContain('solo se puede mandar a api.cloudflare.com')
    expect(await err({ secreto: 'cloudflare', ruta: '//otro-sitio.com/x' })).toContain('«ruta»')
    expect(await err({ secreto: 'cloudflare', ruta: '/x', metodo: 'TRACE' })).toContain('«metodo»')
    expect(await err({ ruta: '/x' })).toContain('Nombrá un secreto')
    expect(pedidos).toEqual([])
    for (let i = 0; i < 30; i++) expect((await h.llamar('api', { secreto: 'cloudflare', ruta: '/x' }))?.esError).toBe(false)
    expect(await err({ secreto: 'cloudflare', ruta: '/x' })).toContain('Ya hiciste 30 usos')
    expect(pedidos.every((p) => new URL(p.url).host === 'api.cloudflare.com')).toBe(true)
  })

  test('lo que cambia algo: sin la persona no pasa; en una charla pide permiso y «Siempre» lo guarda en el secreto', async () => {
    const { tools, darPermiso, pedidos, b, mcp, pend, responder } = await conOficina()
    await darPermiso('ana')
    const ruta = '/client/v4/zones/023e105f4ecef8ad9ca31a8372d0c353/dns_records'
    const args = { secreto: 'cloudflare', metodo: 'POST', ruta, cuerpo: { type: 'CNAME', name: 'app' } }
    const t = await tools('ana', false).h.llamar('api', args)
    expect(t?.esError).toBe(true)
    expect(t?.texto).toContain('solo pasa lo permitido siempre')
    expect(pedidos).toEqual([])

    const espera = tools('ana', true).h.llamar('api', args)
    const p = await responder('siempre')
    expect(p).toMatchObject({ agente: 'ana', herramienta: 'mcp__hq__api', descripcion: 'Usar el secreto «cloudflare»',
      reglas: ['Secreto(cloudflare: POST api.cloudflare.com/client/v4/zones/*/dns_records)'] })
    expect(p.detalle).toContain('POST https://api.cloudflare.com' + ruta)
    expect(JSON.stringify(p)).not.toContain(TOKEN)
    expect((await espera)?.esError).toBe(false)
    expect(pedidos.at(-1)).toMatchObject({ metodo: 'POST', cuerpo: JSON.stringify(args.cuerpo) })
    expect(OficinaStore.leer(b.oficinas.activa()!.carpeta).agentes.find((a) => a.id === 'ana')?.reglas).toBeUndefined()
    const s = (await llamar(b, 'GET', '/api/secretos')).obj.secretos[0]
    expect(s.siempre).toEqual([{ agente: 'ana', nombre: 'Ana', tipo: 'api', regla: 'POST api.cloudflare.com/client/v4/zones/*/dns_records' }])

    expect((await tools('ana', false).h.llamar('api', { ...args, ruta: '/client/v4/zones/aaaabbbbccccdddd1111/dns_records' }))?.esError).toBe(false)
    expect(mcp.permisos.pendientes(b.oficinas.activa()!.carpeta)).toEqual([])
    const otra = tools('ana', true).h.llamar('api', { secreto: 'cloudflare', metodo: 'DELETE', ruta: ruta + '/abc' })
    await responder('rechazar')
    const r = await otra
    expect(r?.esError).toBe(true)
    expect(r?.texto).toContain('no lo permitió')
    expect(await pend()).toEqual([])
    const q = await llamar(b, 'DELETE', '/api/secretos/cloudflare/siempre', { agente: 'ana', regla: 'POST api.cloudflare.com/client/v4/zones/*/dns_records' })
    expect(q.obj.secretos[0].siempre).toEqual([])
  })

  test('un 401 marca el secreto como no válido y avisa', async () => {
    const { tools, darPermiso, b } = await conOficina({ responder: () => Response.json({ success: false, errors: [{ code: 1000, message: 'Invalid API Token' }] }, { status: 401 }) })
    await darPermiso('ana')
    const r = await tools('ana').h.llamar('api', { secreto: 'cloudflare', ruta: '/client/v4/zones' })
    expect(r?.esError).toBe(true)
    expect(JSON.parse(r!.texto).aviso).toContain('rechazó los datos')
    expect((await llamar(b, 'GET', '/api/secretos')).obj.secretos[0].estado).toBe('invalido')
    const av = (await llamar(b, 'GET', '/api/actividad')).obj.avisos as { id: string }[]
    expect(av.some((a) => a.id === 'secreto:cloudflare:invalido')).toBe(true)
    expect((await tools('ana').h.llamar('secretos', {}))?.texto).toContain('rechazó los datos')
  })
})

describe('Secretos: la herramienta comando', () => {
  async function conComandos() {
    const x = await conOficina()
    expect((await llamar(x.b, 'POST', '/api/secretos', { nombre: 'deploy', servicio: 'otro', comandos: true, campos: { usuario: 'deployer', clave: CLAVE_GLOBAL } })).status).toBe(200)
    await x.darPermiso('ana', ['cloudflare', 'deploy'])
    return x
  }

  test('corre con los valores como variables y la salida vuelve sin ellos; pide permiso y «Siempre» vale para ese programa', async () => {
    const { tools, responder, b } = await conComandos()
    const args = { comando: 'printenv MI_CLAVE; printenv MI_USER; echo listo', variables: { MI_CLAVE: '{{deploy.clave}}', MI_USER: 'u={{deploy.usuario}}' } }
    const espera = tools('ana', true).h.llamar('comando', args)
    const p = await responder('una_vez')
    expect(p).toMatchObject({ herramienta: 'mcp__hq__comando', descripcion: 'Correr un comando con el secreto «deploy»' })
    expect(p.detalle).toContain('MI_CLAVE={{deploy.clave}}')
    expect(JSON.stringify(p)).not.toContain(CLAVE_GLOBAL)
    const r = await espera
    expect(r?.esError).toBe(false)
    const o = JSON.parse(r!.texto)
    expect(o.codigo).toBe(0)
    expect(o.salida).toBe('[secreto deploy.clave]\nu=[secreto deploy.usuario]\nlisto\n')
    expect(r!.texto).not.toContain(CLAVE_GLOBAL)
    expect((await llamar(b, 'GET', '/api/secretos/deploy/usos')).obj.usos[0]).toMatchObject({ metodo: 'CMD', ruta: 'printenv', estado: 0 })

    // «Siempre» con un comando simple: después pasa sin preguntar, también sin la persona; otro programa no
    const e2 = tools('ana', true).h.llamar('comando', { comando: 'echo hola', variables: { A: '{{deploy.usuario}}' } })
    const p2 = await responder('siempre')
    expect(p2.reglas).toEqual(['Secreto(deploy: correr echo)'])
    expect((await e2)?.esError).toBe(false)
    expect((await tools('ana', false).h.llamar('comando', { comando: 'echo chau', variables: { A: '{{deploy.usuario}}' } }))?.esError).toBe(false)
    const sin = await tools('ana', false).h.llamar('comando', { comando: 'ls', variables: { A: '{{deploy.usuario}}' } })
    expect(sin?.texto).toContain('sin la persona solo pasa lo permitido siempre')
  })

  test('frenos: secreto no habilitado para comandos, {{…}} en el comando, variables vedadas, carpeta de afuera, sin secretos', async () => {
    const { tools } = await conComandos()
    const { h } = tools('ana', true)
    const err = async (args: Record<string, unknown>) => { const r = await h.llamar('comando', args); expect(r?.esError).toBe(true); return r!.texto }
    expect(await err({ comando: 'wrangler deploy', variables: { CLOUDFLARE_API_TOKEN: '{{cloudflare.token}}' } })).toContain('no está habilitado para comandos')
    expect(await err({ comando: 'echo {{deploy.clave}}', variables: {} })).toContain('no escribas {{…}} en el comando')
    expect(await err({ comando: 'echo x', variables: { PATH: '{{deploy.clave}}' } })).toContain('No podés usar la variable «PATH»')
    expect(await err({ comando: 'echo x', variables: { LD_PRELOAD: '{{deploy.clave}}' } })).toContain('No podés usar la variable')
    expect(await err({ comando: 'echo x', variables: { A: 'nada' } })).toContain('Para un comando sin secretos usá Bash')
    expect(await err({ comando: 'echo x', variables: { A: '{{deploy.clave}}' }, carpeta: '/etc' })).toContain('dentro de la oficina')
  })

  test('un código distinto de 0 vuelve como error con la salida de errores redactada', async () => {
    const { tools, responder } = await conComandos()
    const espera = tools('ana', true).h.llamar('comando', { comando: 'echo "fallo con $K" >&2; exit 3', variables: { K: '{{deploy.clave}}' } })
    await responder('una_vez')
    const r = await espera
    expect(r?.esError).toBe(true)
    expect(JSON.parse(r!.texto)).toEqual({ codigo: 3, errores: 'fallo con [secreto deploy.clave]\n' })
  })
})

describe('Secretos: el paso en el chat', () => {
  test('la llamada y el comando se ven con sus {{…}}, nunca con los valores', async () => {
    const { detalle } = await import('../../src/stream.js')
    expect(detalle('mcp__hq__api', { secreto: 'cloudflare', metodo: 'post', ruta: '/client/v4/zones/x/dns_records', cuerpo: { name: 'app' } }))
      .toBe('POST /client/v4/zones/x/dns_records\n{"name":"app"}')
    expect(detalle('mcp__hq__api', { secreto: 'cloudflare', ruta: '/client/v4/zones' })).toBe('GET /client/v4/zones')
    expect(detalle('mcp__hq__comando', { comando: 'wrangler deploy', variables: { CLOUDFLARE_API_TOKEN: '{{cloudflare.token}}' } }))
      .toBe('wrangler deploy\n\nCLOUDFLARE_API_TOKEN={{cloudflare.token}}')
  })
})
