// El puente de voz del charm con Gemini Live (voz-gemini-puente.ts) y los WebSocket del servidor (ws-mini.ts, servidor-dev.ts):
// con un Gemini de mentira (un servidor WebSocket local) y una oficina de mentira para lo que pide la herramienta.
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { afterEach, describe, expect, test } from 'vitest'
import type { APIHandler } from '../../src/router.js'
import { ServidorDev } from '../../src/servidor-dev.js'
import { AdpcmDec, AdpcmEnc, PuenteGemini, Remuestreo, TiemposPuente } from '../../src/voz-gemini-puente.js'
import type { MensajeLlamada } from '../../src/voz-llamada.js'
import { aceptarWS, esPedidoWS, type ConexionWS } from '../../src/ws-mini.js'

const cerrar: (() => Promise<void> | void)[] = []
afterEach(async () => { for (const f of cerrar.splice(0)) await f() })

const esperar = async (cond: () => boolean, ms = 10_000) => {
  const t0 = Date.now()
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('no pasó a tiempo'); await new Promise((r) => setTimeout(r, 10)) }
}

/** Un Gemini de mentira: guarda lo que le mandan y deja contestar desde el test. */
async function geminiFalso() {
  const conexiones: { url: string; recibidos: any[]; c: ConexionWS }[] = []
  const srv = http.createServer((_q, r) => { r.statusCode = 404; r.end() })
  srv.on('upgrade', (req, socket, cabeza) => {
    if (!esPedidoWS(req)) { socket.destroy(); return }
    const c = aceptarWS(req, socket, cabeza)
    const x = { url: req.url ?? '', recibidos: [] as any[], c }
    conexiones.push(x)
    c.alTexto = (t) => {
      const m = JSON.parse(t)
      x.recibidos.push(m)
      if (m.setup) c.enviarTexto(JSON.stringify({ setupComplete: {} }))
    }
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  cerrar.push(() => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()) }))
  return { ws: `ws://127.0.0.1:${(srv.address() as AddressInfo).port}/ws/servicio`, conexiones, mandar: (i: number, o: unknown) => conexiones[i]!.c.enviarTexto(JSON.stringify(o)) }
}

/** El charm de mentira: lo que el puente le manda. */
function charmFalso() {
  const textos: any[] = [], audios: Buffer[] = []
  let cerrada = false
  const c: ConexionWS = {
    enviarTexto: (t) => { textos.push(JSON.parse(t)) },
    enviarBinario: (b) => { audios.push(b) },
    cerrar: () => { if (!cerrada) { cerrada = true; c.alCerrar?.(1000, '') } },
    pendiente: 0,
  }
  return { c, textos, audios, cerrada: () => cerrada }
}

/** La oficina de mentira: los pedidos y lo que contesta (lo que haría voz-llamada.ts). */
function oficinaFalsa() {
  const pedidos: any[] = []
  let mensajes: MensajeLlamada[] = []
  let avisar: (() => void) | undefined
  const colgadas: string[] = []
  const ll = {
    pedido: (b: any) => { pedidos.push(b); return { ok: true, session: 'x' } },
    esperar: async (_id: string, desde: string) => {
      const d = Number(desde)
      if (!mensajes.some((m) => m.n > d)) await new Promise<void>((r) => { avisar = r; setTimeout(r, 200) })
      return { ultimo: mensajes.length ? mensajes[mensajes.length - 1]!.n : d, mensajes: mensajes.filter((m) => m.n > d) }
    },
    colgar: (id: string) => { colgadas.push(id); return { ok: true } },
  }
  return { ll, pedidos, colgadas, mandar: (m: Omit<MensajeLlamada, 'n'>) => { mensajes = [...mensajes, { ...m, n: mensajes.length + 1 }]; avisar?.() } }
}

describe('puente de voz con Gemini (charm)', () => {
  test('remuestreo de 24 kHz a 16 kHz: 2 de cada 3 muestras, sin cortes entre pedazos', () => {
    const r = new Remuestreo(24000, 16000)
    const pcm = (vals: number[]) => { const b = Buffer.alloc(vals.length * 2); vals.forEach((v, i) => b.writeInt16LE(v, i * 2)); return b }
    const a = r.pasar(pcm(Array.from({ length: 300 }, () => 1000)))
    const b = r.pasar(pcm(Array.from({ length: 300 }, () => 1000)))
    expect((a.length + b.length) / 2).toBe(400)
    expect(b.readInt16LE(0)).toBe(1000)
  })

  test('sesión, audio en las dos direcciones, herramienta → oficina → respuesta, interrupción y reconexión con el handle', async () => {
    TiemposPuente.callada = 50
    TiemposPuente.revisar = 20
    const g = await geminiFalso()
    const ch = charmFalso()
    const of = oficinaFalsa()
    const s = { huecos: { llamadasVoz: of.ll } } as any
    const p = new PuenteGemini(s, ch.c, { agente: 'ana', op: { clave: 'AIzaCLAVE', modelo: 'gemini-4-live', voz: 'Kore' }, instrucciones: 'Sos Ana.', sesion: '3f2b8c1e-9a4d-4e6b-8c7a-1d2e3f4a5b6c', ws: g.ws })
    cerrar.push(() => p.cerrar())
    p.arrancar()
    await esperar(() => ch.textos.some((t) => t.tipo === 'listo'))
    // la clave va en la dirección (del servidor a Google), la sesión es la de la llamada
    expect(g.conexiones[0]!.url).toBe('/ws/servicio.BidiGenerateContent?key=AIzaCLAVE')
    expect(g.conexiones[0]!.recibidos[0].setup).toMatchObject({ model: 'models/gemini-4-live', systemInstruction: { parts: [{ text: 'Sos Ana.' }] } })

    // el audio del charm va a Gemini tal cual (16 kHz)
    ch.c.alBinario!(Buffer.alloc(640, 1))
    await esperar(() => g.conexiones[0]!.recibidos.some((m) => m.realtimeInput))
    const ri = g.conexiones[0]!.recibidos.find((m) => m.realtimeInput).realtimeInput
    expect(ri.audio.mimeType).toBe('audio/pcm;rate=16000')
    expect(Buffer.from(ri.audio.data, 'base64').length).toBe(640)

    // la voz de Gemini (24 kHz) llega al charm a 16 kHz, y lo que se oyó, escrito
    g.mandar(0, { serverContent: { inputTranscription: { text: '¿qué tengo hoy?' } } })
    g.mandar(0, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(4800).toString('base64') } }] } } })
    await esperar(() => ch.audios.length > 0)
    expect(ch.audios[0]!.length).toBe(3200)
    expect(ch.textos).toContainEqual({ tipo: 'oido', texto: '¿qué tengo hoy?' })
    g.mandar(0, { serverContent: { interrupted: true } })
    await esperar(() => ch.textos.some((t) => t.tipo === 'interrumpida'))

    // la herramienta: el pedido es lo que dijo la persona, en la charla del charm
    g.mandar(0, { toolCall: { functionCalls: [{ id: 'fc1', name: 'trabajar_en_la_oficina', args: { pedido: 'agenda' } }] } })
    await esperar(() => of.pedidos.length === 1)
    expect(of.pedidos[0]).toMatchObject({ agente: 'ana', delegacion: 'fc1', pedido: '¿qué tengo hoy?', session: '3f2b8c1e-9a4d-4e6b-8c7a-1d2e3f4a5b6c' })
    // un avance: lo sabe sin cortar el turno (cuando nadie habla)
    g.mandar(0, { serverContent: { turnComplete: true } })
    of.mandar({ delegacion: 'fc1', tipo: 'saber', texto: 'Todavía trabajando. Ahora: Leyendo agenda.' })
    await esperar(() => g.conexiones[0]!.recibidos.some((m) => m.clientContent))
    const cc = g.conexiones[0]!.recibidos.find((m) => m.clientContent).clientContent
    expect(cc.turnComplete).toBe(false)
    expect(cc.turns[0].parts[0].text).toMatch(/^\[Aviso de la oficina\] Todavía trabajando/)
    // al charm le llega en qué anda la oficina (para la pantalla de la llamada)
    expect(ch.textos).toContainEqual({ tipo: 'haciendo', texto: 'Se lo paso a la oficina' })
    of.mandar({ delegacion: 'fc1', tipo: 'saber', texto: 'Todavía trabajando en el pedido. Ahora: Leyendo la agenda; Mirando los mails.' })
    await esperar(() => ch.textos.some((t) => t.tipo === 'haciendo' && t.texto === 'Mirando los mails'))
    // el resultado, como respuesta de la herramienta
    of.mandar({ delegacion: 'fc1', tipo: 'decir', texto: 'Terminé. Resultado: Tenés dentista a las 5.', fin: true })
    await esperar(() => g.conexiones[0]!.recibidos.some((m) => m.toolResponse))
    expect(g.conexiones[0]!.recibidos.find((m) => m.toolResponse).toolResponse.functionResponses[0]).toEqual({
      id: 'fc1', name: 'trabajar_en_la_oficina', response: { lo_que_hiciste: 'Tenés dentista a las 5.', scheduling: 'WHEN_IDLE' },
    })
    expect(ch.textos.filter((t) => t.tipo === 'haciendo').pop()).toEqual({ tipo: 'haciendo', texto: '' })

    // goAway: se abre otra conexión con el último handle y sigue
    g.mandar(0, { sessionResumptionUpdate: { newHandle: 'h-42', resumable: true } })
    g.mandar(0, { goAway: { timeLeft: '10s' } })
    await esperar(() => g.conexiones.length === 2 && g.conexiones[1]!.recibidos.length > 0)
    expect(g.conexiones[1]!.recibidos[0].setup.sessionResumption).toEqual({ handle: 'h-42' })
    ch.c.alBinario!(Buffer.alloc(320, 2))
    await esperar(() => g.conexiones[1]!.recibidos.some((m) => m.realtimeInput))

    // colgar desde el charm: se cuelga la llamada en la oficina
    ch.c.alTexto!(JSON.stringify({ tipo: 'colgar' }))
    expect(ch.cerrada()).toBe(true)
    expect(of.colgadas.length).toBe(1)
  })

  test('ADPCM por pedazos: el mismo vector que el charm (logica_test.cpp), cortado donde sea', () => {
    const pcm = (vals: number[]) => { const b = Buffer.alloc(vals.length * 2); vals.forEach((v, i) => b.writeInt16LE(v, i * 2)); return b }
    const e = new AdpcmEnc()
    const c = Buffer.concat([e.pasar(pcm([0, 1000, 2000])), e.pasar(pcm([3000, -500])), e.pasar(pcm([-4000, 12000, 0]))])
    expect([...c]).toEqual([0x70, 0x77, 0xff, 0x97])
    const d = new AdpcmDec()
    const v = Buffer.concat([d.pasar(c.subarray(0, 1)), d.pasar(c.subarray(1))])
    expect(Array.from({ length: 8 }, (_, i) => v.readInt16LE(i * 2))).toEqual([0, 11, 41, 104, -32, -325, 306, 35])
  })

  test('con audio=adpcm: lo del charm llega a Gemini en PCM y la voz de Gemini va al charm comprimida', async () => {
    TiemposPuente.callada = 50
    TiemposPuente.revisar = 20
    const g = await geminiFalso()
    const ch = charmFalso()
    const s = { huecos: { llamadasVoz: oficinaFalsa().ll } } as any
    const p = new PuenteGemini(s, ch.c, { agente: 'ana', op: { clave: 'K', modelo: 'm', voz: 'Kore' }, instrucciones: 'x', ws: g.ws, adpcm: true })
    cerrar.push(() => p.cerrar())
    p.arrancar()
    await esperar(() => ch.textos.some((t) => t.tipo === 'listo'))
    ch.c.alBinario!(Buffer.alloc(160, 0x77))                          // 160 bytes de ADPCM = 320 muestras
    await esperar(() => g.conexiones[0]!.recibidos.some((m) => m.realtimeInput))
    expect(Buffer.from(g.conexiones[0]!.recibidos.find((m) => m.realtimeInput).realtimeInput.audio.data, 'base64').length).toBe(640)
    g.mandar(0, { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(4800).toString('base64') } }] } } })
    await esperar(() => ch.audios.length > 0)
    expect(ch.audios[0]!.length).toBe(800)                            // 1600 muestras a 16 kHz, de a 4 bits
    p.cerrar()                                                        // antes que el Gemini de mentira (que espera a que se cierre)
  })

  test('si Gemini rechaza la sesión, el charm recibe el error y se cierra', async () => {
    const srv = http.createServer()
    srv.on('upgrade', (req, socket, cabeza) => { const c = aceptarWS(req, socket, cabeza); c.alTexto = () => c.cerrar(1008, 'API key not valid') })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    cerrar.push(() => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()) }))
    const ch = charmFalso()
    const p = new PuenteGemini({ huecos: {} } as any, ch.c, { agente: 'ana', op: { clave: 'x', modelo: 'm', voz: 'v' }, instrucciones: '', ws: `ws://127.0.0.1:${(srv.address() as AddressInfo).port}/ws/s` })
    p.arrancar()
    await esperar(() => ch.cerrada())
    expect(ch.textos.find((t) => t.tipo === 'error').mensaje).toMatch(/Gemini cortó la conexión: API key not valid/)
  })
  test('con pronto=1: «listo» enseguida, lo dicho mientras Gemini no atiende le llega cuando atiende («atendio»)', async () => {
    TiemposPuente.callada = 50
    TiemposPuente.revisar = 20
    let atender: (() => void) | undefined
    const recibidos: any[] = []
    const srv = http.createServer()
    srv.on('upgrade', (req, socket, cabeza) => {
      const c = aceptarWS(req, socket, cabeza)
      c.alTexto = (t) => { const m = JSON.parse(t); recibidos.push(m); if (m.setup) atender = () => c.enviarTexto(JSON.stringify({ setupComplete: {} })) }
    })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    cerrar.push(() => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()) }))
    const ch = charmFalso()
    const p = new PuenteGemini({ huecos: {} } as any, ch.c, { agente: 'ana', op: { clave: 'K', modelo: 'm', voz: 'v' }, instrucciones: 'x', saludo: 'Saludá a Sal.', ws: `ws://127.0.0.1:${(srv.address() as AddressInfo).port}/ws/s`, pronto: true })
    cerrar.push(() => p.cerrar())
    p.arrancar()
    expect(ch.textos[0]).toEqual({ tipo: 'listo', pronto: true })
    ch.c.alBinario!(Buffer.alloc(640, 1))
    ch.c.alBinario!(Buffer.alloc(320, 2))
    await esperar(() => !!atender)
    expect(recibidos.some((m) => m.realtimeInput)).toBe(false)
    atender!()
    await esperar(() => ch.textos.some((t) => t.tipo === 'atendio'))
    await esperar(() => recibidos.filter((m) => m.realtimeInput).length === 2)
    expect(recibidos.filter((m) => m.realtimeInput).map((m) => Buffer.from(m.realtimeInput.audio.data, 'base64').length)).toEqual([640, 320])
    expect(ch.textos.filter((t) => t.tipo === 'listo').length).toBe(1)
    // al atender saluda (antes que lo guardado: si la persona ya habló, eso lo interrumpe como en cualquier charla)
    const i = recibidos.findIndex((m) => m.clientContent)
    expect(recibidos[i].clientContent).toEqual({ turns: [{ role: 'user', parts: [{ text: 'Saludá a Sal.' }] }], turnComplete: true })
    expect(i).toBeLessThan(recibidos.findIndex((m) => m.realtimeInput))
    p.cerrar()
  })

  test('si Gemini no contesta al primer intento, prueba otra vez', async () => {
    const conectar = TiemposPuente.conectar, reintentar = TiemposPuente.reintentar
    TiemposPuente.conectar = 150
    TiemposPuente.reintentar = 10
    cerrar.push(() => { TiemposPuente.conectar = conectar; TiemposPuente.reintentar = reintentar })
    let intentos = 0
    const srv = http.createServer()
    srv.on('upgrade', (req, socket, cabeza) => {
      const c = aceptarWS(req, socket, cabeza)
      const n = ++intentos
      c.alTexto = () => { if (n > 1) c.enviarTexto(JSON.stringify({ setupComplete: {} })) }   // el primero no contesta
    })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    cerrar.push(() => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()) }))
    const ch = charmFalso()
    const p = new PuenteGemini({ huecos: {} } as any, ch.c, { agente: 'ana', op: { clave: 'K', modelo: 'm', voz: 'v' }, instrucciones: 'x', ws: `ws://127.0.0.1:${(srv.address() as AddressInfo).port}/ws/s` })
    cerrar.push(() => p.cerrar())
    p.arrancar()
    await esperar(() => ch.textos.some((t) => t.tipo === 'listo'))
    expect(intentos).toBe(2)
    expect(ch.cerrada()).toBe(false)
    p.cerrar()
  })
})

describe('WebSocket en el servidor de la oficina', () => {
  async function servidor(op: { protegida?: boolean } = {}) {
    const router: APIHandler = {
      handle: async () => ({ status: 404, json: Buffer.from('{}') }),
      webSocket: (ruta) => (ruta === '/api/charm/eco' ? async (q) => (c) => { c.alTexto = (t) => c.enviarTexto(q.prefijo + t); c.alBinario = (b) => c.enviarBinario(Buffer.concat([b, b])) } : undefined),
    }
    const puerto = await new Promise<number>((ok) => { const x = net.createServer(); x.listen(0, '127.0.0.1', () => { const n = (x.address() as AddressInfo).port; x.close(() => ok(n)) }) })
    const disp = op.protegida ? { autenticar: (x: { token?: string }) => (x.token === 'tok-charm' ? { id: 'c', nombre: 'charm', alcance: 'charm' } : undefined), vacio: () => false } as any : undefined
    const s = new ServidorDev({ router, raizUI: '/tmp', raizVendor: '/tmp', puerto, ...(disp ? { dispositivos: disp } : {}) })
    await s.arrancar()
    cerrar.push(() => s.cerrar())
    return puerto
  }
  /** Un pedido de WebSocket a mano: el status con el que contesta. */
  const pedirWS = (puerto: number, ruta: string, cab: Record<string, string> = {}) => new Promise<number>((ok) => {
    const r = http.request({ host: '127.0.0.1', port: puerto, path: ruta, headers: { Host: `localhost:${puerto}`, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...cab } })
    r.on('upgrade', (res, socket) => { socket.destroy(); ok(res.statusCode ?? 0) })
    r.on('response', (res) => { res.resume(); ok(res.statusCode ?? 0) })
    r.end()
  })

  test('abre, manda texto y binario, y lo que no es un WebSocket registrado es 404', async () => {
    const puerto = await servidor()
    const ws = new WebSocket(`ws://localhost:${puerto}/api/charm/eco?prefijo=eco:`)
    ws.binaryType = 'arraybuffer'
    const llegan: unknown[] = []
    ws.onmessage = (e) => llegan.push(typeof e.data === 'string' ? e.data : Buffer.from(e.data as ArrayBuffer).length)
    await new Promise<void>((ok, mal) => { ws.onopen = () => ok(); ws.onerror = () => mal(new Error('no abrió')) })
    ws.send('hola')
    ws.send(new Uint8Array(70_000))   // más de 64 KB: largo de 64 bits
    await esperar(() => llegan.length === 2)
    expect(llegan).toEqual(['eco:hola', 140_000])
    ws.close()
    expect(await pedirWS(puerto, '/api/charm/otra')).toBe(404)
    expect(await pedirWS(puerto, '/api/charm/eco', { Origin: 'https://sitio-ajeno.com' })).toBe(403)
    expect(await pedirWS(puerto, '/api/charm/eco', { Host: 'otro:1' })).toBe(403)
  })

  test('con la oficina protegida hace falta el token (la cookie no sirve)', async () => {
    const puerto = await servidor({ protegida: true })
    expect(await pedirWS(puerto, '/api/charm/eco')).toBe(401)
    expect(await pedirWS(puerto, '/api/charm/eco', { Cookie: 'hq_sesion=algo' })).toBe(401)
    expect(await pedirWS(puerto, '/api/charm/eco', { Authorization: 'Bearer malo' })).toBe(401)
    expect(await pedirWS(puerto, '/api/charm/eco', { Authorization: 'Bearer tok-charm' })).toBe(101)
  })
})
