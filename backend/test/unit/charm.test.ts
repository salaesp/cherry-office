// El charm le habla a la secretaría: audio → texto → charla común → respuesta (src/charm.ts).
import { describe, expect, test } from 'vitest'
import { Charm, type DepsCharm } from '../../src/charm.js'
import { marcaNotaDeVoz } from '../../src/audio.js'

const SESION = '3f2b8c1e-9a4d-4e6b-8c7a-1d2e3f4a5b6c'
const wav = Buffer.from('RIFFxxxxWAVE').toString('base64')
const cuerpo = (o: object) => Buffer.from(JSON.stringify(o))

function armar(over: Partial<DepsCharm> = {}) {
  const chats: unknown[] = []
  let cara: Record<string, unknown> | undefined
  const deps: DepsCharm = {
    cara: () => cara,
    transcribir: async () => 'qué tengo hoy',
    secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
    chat: async (c) => { chats.push(c); return { status: 200, json: Buffer.from(JSON.stringify({ reply: 'Tenés dos cosas.' })) } },
    ...over,
  }
  const charm = new Charm(deps)
  const llamar = async (m: string, p: string, b?: object, q: Record<string, string> = {}) => { const r = await charm.handle(m, p, q, b ? cuerpo(b) : undefined); return r ? { status: r.status, j: JSON.parse(r.json.toString('utf8')) } : null }
  return { chats, llamar, poner: (c: Record<string, unknown>) => { cara = c } }
}

describe('charm', () => {
  test('lo que no es /api/charm no es suyo', async () => {
    expect(await armar().llamar('GET', '/api/estado')).toBeNull()
  })

  test('estado: dice con quién habla', async () => {
    expect(await armar().llamar('GET', '/api/charm/estado')).toEqual({ status: 200, j: { ok: true, secretaria: 'Ana' } })
    expect((await armar({ secretaria: () => undefined }).llamar('GET', '/api/charm/estado'))!.j.secretaria).toBeNull()
  })

  test('voz: transcribe, se lo manda a la secretaría como nota de voz en su charla y devuelve la respuesta', async () => {
    const { chats, llamar } = armar()
    const r = await llamar('POST', '/api/charm/voz', { wav, sesion: SESION.toUpperCase() })
    expect(r).toEqual({ status: 200, j: { texto: 'qué tengo hoy', reply: 'Tenés dos cosas.' } })
    expect(chats).toEqual([{ agent: 'ana', message: marcaNotaDeVoz + 'qué tengo hoy', session: SESION, charm: true }])
  })

  test('voz: también acepta el WAV tal cual, con la sesión en la dirección', async () => {
    const { chats } = armar()
    const charm = new Charm({ cara: () => undefined, transcribir: async (w) => (w.toString('ascii', 0, 4) === 'RIFF' ? 'hola' : 'mal'), secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
      chat: async (c) => { chats.push(c); return { status: 200, json: Buffer.from('{"reply":"ok"}') } } })
    const r = await charm.handle('POST', '/api/charm/voz', { sesion: SESION }, Buffer.from('RIFF....WAVEdatos'))
    expect(JSON.parse(r!.json.toString())).toEqual({ texto: 'hola', reply: 'ok' })
    expect(chats.at(-1)).toMatchObject({ session: SESION })
    expect((await charm.handle('POST', '/api/charm/voz', {}, Buffer.from('RIFF....WAVEdatos')))!.status).toBe(400)
  })

  test('voz: pide audio y una sesión válida', async () => {
    const { llamar } = armar()
    expect((await llamar('POST', '/api/charm/voz', { sesion: SESION }))!.status).toBe(400)
    expect((await llamar('POST', '/api/charm/voz', { wav, sesion: 'no-es-uuid' }))!.status).toBe(400)
  })

  test('voz: sin secretaría que atienda, 409; no llama a nadie', async () => {
    const { chats, llamar } = armar({ secretaria: () => undefined })
    expect((await llamar('POST', '/api/charm/voz', { wav, sesion: SESION }))!.status).toBe(409)
    expect(chats).toHaveLength(0)
  })

  test('voz: si no se entiende el audio o la secretaría falla, el error llega tal cual', async () => {
    const sinAudio = armar({ transcribir: async () => { const { ErrorAPI } = await import('../../src/errores.js'); throw new ErrorAPI(422, 'No se entendió nada en el audio.') } })
    expect(await sinAudio.llamar('POST', '/api/charm/voz', { wav, sesion: SESION })).toEqual({ status: 422, j: { error: 'No se entendió nada en el audio.' } })
    const falla = armar({ chat: async () => ({ status: 500, json: Buffer.from('{"error":"se cayó"}') }) })
    expect(await falla.llamar('POST', '/api/charm/voz', { wav, sesion: SESION })).toEqual({ status: 500, j: { error: 'se cayó' } })
  })

  test('cara: la oficina la arma y el charm la lee; sin cara, 404; no se escribe por la API', async () => {
    const { llamar, poner } = armar()
    expect((await llamar('GET', '/api/charm/cara'))!.status).toBe(404)
    poner({ ancho: 10, alto: 2, bits: 'ff00aa55' })
    expect(await llamar('GET', '/api/charm/cara')).toEqual({ status: 200, j: { ancho: 10, alto: 2, bits: 'ff00aa55' } })
    expect((await llamar('PUT', '/api/charm/cara', { ancho: 1, alto: 1, bits: 'ff' }))!.status).toBe(405)
  })

  test('cara a color: con ?color=1 pide la de color (la pantalla LCD); sin él, la de blanco y negro', async () => {
    const pedidos: boolean[] = []
    const charm = new Charm({ ...{ transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }), chat: async () => ({ status: 200, json: Buffer.from('{}') }) },
      cara: (color) => { pedidos.push(color); return color ? { ancho: 1, alto: 1, rgba: 'ff000000' } : { ancho: 1, alto: 1, bits: '80' } } })
    const j = async (q: Record<string, string>) => JSON.parse((await charm.handle('GET', '/api/charm/cara', q))!.json.toString('utf8'))
    expect(await j({ color: '1' })).toEqual({ ancho: 1, alto: 1, rgba: 'ff000000' })
    expect(await j({})).toEqual({ ancho: 1, alto: 1, bits: '80' })
    expect(pedidos).toEqual([true, false])
  })

  test('métodos y rutas que no existen', async () => {
    const { llamar } = armar()
    expect((await llamar('GET', '/api/charm/voz'))!.status).toBe(405)
    expect((await llamar('GET', '/api/charm/otra'))!.status).toBe(404)
  })
})

// ---------------- la experiencia nueva: inicio, tarjetas, preguntar en dos pasos, voz y firmware ----------------
import { adpcmAWav, agendaDeHoy, aTarjeta, aWav16k, conLoQueOfrece, esPreguntaSiNo, opcionesDe, leerWav, paraElCharm, paraPantalla, paraVoz, programaDeFirmware, proximoDeAgenda, versionDeFirmware, wavAAdpcm8, wavMono } from '../../src/charm.js'
import { basesCharm } from '../../src/servidor-dev.js'
import type { Mensaje } from '../../src/push.js'

const permiso: Mensaje = { titulo: 'Beto quiere usar Bash', texto: 'npm test', url: '/', tag: 'permiso-7', canal: 'necesitan', agente: { nombre: 'Beto' },
  botones: [{ id: 'una_vez', titulo: 'Permitir', fuerte: true }, { id: 'rechazar', titulo: 'No' }, { id: 'siempre', titulo: 'Siempre' }] }
const entrega: Mensaje = { titulo: '**Informe** listo', texto: 'Revisalo', url: '/', tag: 'entrega-3', canal: 'entregas',
  botones: [{ id: 'visto', titulo: 'Visto' }, { id: 'contestar', titulo: 'Contestar', escribir: 'Tu respuesta' }] }

function conAvisos(over: Partial<DepsCharm> = {}) {
  const acciones: unknown[] = []
  const deps: Partial<DepsCharm> = {
    avisos: () => ({ actuales: async () => [entrega, { titulo: 'Sin botones', texto: '', url: '/', tag: 'varios' }, permiso], accion: async (b) => { acciones.push(b); return { ok: true } } }),
    agenda: async () => ({ eventos: [{ dia: '2026-12-10', hora: '15:00', titulo: 'Reunión con Juli' }, { dia: '2026-12-10', hora: '09:00', titulo: 'Ya pasó' }] }),
    ahora: () => Date.parse('2026-12-10T13:42:00Z'), zona: () => -180,
    ...over,
  }
  return { ...armar(deps), acciones }
}

describe('charm: inicio y tarjetas', () => {
  test('inicio: la hora de la oficina, lo próximo de hoy y las tarjetas (las de «te necesita» primero, solo las que tienen botones)', async () => {
    const { llamar } = conAvisos()
    const { status, j } = (await llamar('GET', '/api/charm/inicio'))!
    expect(status).toBe(200)
    expect(j).toMatchObject({ secretaria: 'Ana', ahora: Date.parse('2026-12-10T13:42:00Z') / 1000, zona: -180, proximo: { hora: '15:00', texto: 'Reunión con Juli' }, avisos: [], ultimo: 0 })
    expect(j.tarjetas.map((t: { id: string }) => t.id)).toEqual(['permiso-7', 'entrega-3'])
    expect(j.tarjetas[0]).toEqual({ id: 'permiso-7', rotulo: 'Beto', titulo: 'Beto quiere usar Bash', detalle: 'npm test', botones: [{ id: 'una_vez', titulo: 'Permitir', fuerte: true }, { id: 'rechazar', titulo: 'No' }] })
    expect(j.tarjetas[1]).toMatchObject({ titulo: 'Informe listo', contestar: 'contestar', botones: [{ id: 'visto', titulo: 'Visto' }] })
    expect(j.firmware).toBeUndefined()
  })

  test('«Te espera» solo trae lo que pide una decisión: ni «te respondió» (va a su charla) ni lo que es para leer', async () => {
    const respondio: Mensaje = { titulo: 'Marce te respondió', texto: 'Listo', url: '/', tag: 'aviso-12', canal: 'respuestas', botones: [{ id: 'leida', titulo: 'Marcar como leída' }] }
    const leer: Mensaje = { titulo: 'Lu dejó «Resumen»', texto: '', url: '/', tag: 'entrega-9', canal: 'avance', botones: [{ id: 'visto', titulo: 'Visto' }] }
    const { llamar } = conAvisos({ avisos: () => ({ actuales: async () => [respondio, leer, entrega, permiso], accion: async () => ({ ok: true }) }) })
    const { j } = (await llamar('GET', '/api/charm/inicio'))!
    expect(j.tarjetas.map((t: { id: string }) => t.id)).toEqual(['permiso-7', 'entrega-3'])
    expect([respondio, leer, entrega, permiso].filter(paraElCharm).map((m) => m.tag)).toEqual(['entrega-3', 'permiso-7'])
  })

  test('la isla de la app de escritorio suma lo «para leer» y adónde lleva cada cosa; el charm no lo recibe', async () => {
    const respondio: Mensaje = { titulo: 'Marce te respondió', texto: '**Listo**', url: '/?movil=1#/equipo/marce', tag: 'aviso-12', canal: 'respuestas', agente: { nombre: 'Marce' } }
    const leer: Mensaje = { titulo: 'Lu dejó «Resumen»', texto: '', url: '/#/hecho', tag: 'entrega-9', canal: 'avance', botones: [{ id: 'visto', titulo: 'Visto' }] }
    const conIr: Mensaje = { ...permiso, url: '/?movil=1#/bandeja/hoy' }
    const { llamar } = conAvisos({ avisos: () => ({ actuales: async () => [respondio, leer, conIr], accion: async () => ({ ok: true }) }) })
    const { j } = (await llamar('GET', '/api/charm/inicio', undefined, { de: 'isla' }))!
    expect(j.ir).toEqual({ 'permiso-7': '#/bandeja/hoy' })
    expect(j.leer).toEqual([
      { id: 'aviso-12', rotulo: 'Marce', titulo: 'Marce te respondió', texto: 'Listo', ir: '#/equipo/marce' },
      { id: 'entrega-9', rotulo: '', titulo: 'Lu dejó «Resumen»', texto: '', ir: '#/hecho' },
    ])
    const charm = (await llamar('GET', '/api/charm/inicio'))!.j
    expect(charm.leer).toBeUndefined()
    expect(charm.ir).toBeUndefined()
  })

  test('inicio sin avisos ni agenda (oficina vieja o apagados): igual responde', async () => {
    const { j } = (await armar().llamar('GET', '/api/charm/inicio'))!
    expect(j).toMatchObject({ secretaria: 'Ana', tarjetas: [], avisos: [] })
  })

  test('avisos: lo que suena le llega al charm solo si preguntó hace poco, y se recoge desde el último que vio', async () => {
    const t = { ms: Date.parse('2026-12-10T13:42:00Z') }
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => undefined, chat: async () => ({ status: 200, json: Buffer.from('{}') }), ahora: () => t.ms })
    expect(charm.activo()).toBe(false)
    // la isla de la app de escritorio mira lo mismo, pero no es un charm
    await charm.handle('GET', '/api/charm/inicio', { de: 'isla' })
    expect(charm.activo()).toBe(false)
    await charm.handle('GET', '/api/charm/inicio', {})
    expect(charm.activo()).toBe(true)
    charm.recibir([permiso, { titulo: 'Te respondió', texto: '*Listo*', url: '/', tag: 'respuesta-1' }])
    const r = JSON.parse((await charm.handle('GET', '/api/charm/inicio', { desde: '1' }))!.json.toString())
    expect(r.ultimo).toBe(2)
    expect(r.avisos).toEqual([{ n: 2, titulo: 'Te respondió', texto: 'Listo', cuando: t.ms / 1000 }])
    t.ms += 31 * 60_000
    expect(charm.activo()).toBe(false)
  })

  test('tarjeta: un botón va a la misma acción que el botón del aviso en el celular', async () => {
    const { llamar, acciones } = conAvisos()
    expect(await llamar('POST', '/api/charm/tarjeta', { id: 'permiso-7', accion: 'una_vez' })).toEqual({ status: 200, j: { ok: true } })
    expect(acciones).toEqual([{ aviso: 'permiso-7', accion: 'una_vez' }])
    expect((await llamar('POST', '/api/charm/tarjeta', { id: 'permiso-7' }))!.status).toBe(400)
    expect((await armar().llamar('POST', '/api/charm/tarjeta', { id: 'x', accion: 'y' }))!.status).toBe(503)
  })
})

describe('charm: hablarle en dos pasos', () => {
  test('transcribir: el WAV tal cual, o el ADPCM que llega por Bluetooth (pasado a WAV)', async () => {
    const vistos: Buffer[] = []
    const charm = new Charm({ cara: () => undefined, transcribir: async (w) => { vistos.push(w); return 'hola' }, secretaria: () => ({ id: 'ana', nombre: 'Ana' }), chat: async () => ({ status: 200, json: Buffer.from('{}') }) })
    const r = await charm.handle('POST', '/api/charm/transcribir', {}, Buffer.from('RIFF....WAVEdatos'))
    expect(JSON.parse(r!.json.toString())).toEqual({ texto: 'hola' })
    await charm.handle('POST', '/api/charm/transcribir', { formato: 'adpcm' }, Buffer.from([0x00, 0x77, 0x88]))
    expect(leerWav(vistos[1]!)).toMatchObject({ frecuencia: 16000, canales: 1 })
    expect(leerWav(vistos[1]!).muestras.length).toBe(6)
    expect((await charm.handle('POST', '/api/charm/transcribir', {}))!.status).toBe(400)
  })

  test('preguntar: va a la charla como nota de voz, sin Markdown, y avisa si es una pregunta de sí o no', async () => {
    const { chats, llamar } = armar({ chat: async (c) => { chats.push(c); return { status: 200, json: Buffer.from(JSON.stringify({ reply: 'La reunión se pisa con el **dentista**. ¿La paso a las 16?' })) } } })
    const r = await llamar('POST', '/api/charm/preguntar', { texto: 'qué tengo hoy', sesion: SESION })
    expect(r).toEqual({ status: 200, j: { reply: 'La reunión se pisa con el dentista. ¿La paso a las 16?', sino: true } })
    expect(chats.at(-1)).toEqual({ agent: 'ana', message: marcaNotaDeVoz + 'qué tengo hoy', session: SESION, charm: true })
    await llamar('POST', '/api/charm/preguntar', { texto: 'Sí', sesion: SESION, voz: false })
    expect(chats.at(-1)).toMatchObject({ message: 'Sí' })
    expect((await llamar('POST', '/api/charm/preguntar', { texto: 'x', sesion: 'mal' }))!.status).toBe(400)
  })

  test('preguntar con una tarjeta: lo dicho es la respuesta a esa tarjeta (por su botón de escribir)', async () => {
    const { llamar, acciones, chats } = conAvisos()
    const r = await llamar('POST', '/api/charm/preguntar', { texto: 'Cambiá el título', tarjeta: 'entrega-3' })
    expect(r!.j).toEqual({ reply: 'Listo, se lo mandé.', hecho: true })
    expect(acciones).toEqual([{ aviso: 'entrega-3', accion: 'contestar', texto: 'Cambiá el título' }])
    expect(chats).toHaveLength(0)
    expect((await llamar('POST', '/api/charm/preguntar', { texto: 'x', tarjeta: 'permiso-7' }))!.status).toBe(409)   // no se contesta escribiendo
  })

  test('hablar: la voz en WAV de 16 kHz mono, sea cual sea la que devuelve el motor', async () => {
    const pedidos: string[] = []
    const voz24k = wavMono(Int16Array.from({ length: 2400 }, (_, i) => Math.round(Math.sin(i / 10) * 8000)), 24000)
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => undefined, chat: async () => ({ status: 200, json: Buffer.from('{}') }),
      hablar: async (t) => { pedidos.push(t); return voz24k } })
    const r = await charm.handle('POST', '/api/charm/hablar', {}, cuerpo({ texto: '**Hola**\n- uno\n- dos' }))
    expect(r!.status).toBe(200)
    expect(r!.tipo).toBe('audio/wav')
    expect(leerWav(r!.json)).toMatchObject({ frecuencia: 16000, canales: 1 })
    expect(leerWav(r!.json).muestras.length).toBe(1600)
    expect(pedidos).toEqual(['Hola. uno. dos'])
    const sinVoz = await armar().llamar('POST', '/api/charm/hablar', { texto: 'hola' })
    expect(sinVoz!.status).toBe(503)
  })
})

describe('charm: la respuesta en vivo y la voz por el celu', () => {
  test('preguntar con vivo: devuelve un id enseguida, muestra lo que va escribiendo y después el final (una sola vez)', async () => {
    let terminar: (v: { status: number; json: Buffer }) => void = () => {}
    const pasos: Record<string, unknown>[] = []
    const vistas: string[] = []
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
      chat: () => new Promise((r) => { terminar = r }),
      enVivo: async (a, s) => { vistas.push(a + ' ' + s); return pasos } })
    const pedir = async (m: string, p: string, q: Record<string, string> = {}, b?: object) => { const r = await charm.handle(m, p, q, b ? cuerpo(b) : undefined); return { status: r!.status, j: JSON.parse(r!.json.toString()) } }
    const { j } = await pedir('POST', '/api/charm/preguntar', {}, { texto: 'qué tengo hoy', sesion: SESION.toUpperCase(), vivo: true })
    expect(j).toEqual({ id: '1' })
    expect((await pedir('GET', '/api/charm/respuesta', { id: '1' })).j).toEqual({ texto: '' })
    pasos.push({ t: 'texto', c: 'Dale, **me fijo**.' }, { t: 'herramienta', nombre: 'Bash', objetivo: 'Mirando la agenda' })
    expect((await pedir('GET', '/api/charm/respuesta', { id: '1' })).j).toEqual({ texto: 'Dale, me fijo.', haciendo: 'Mirando la agenda' })
    pasos.push({ t: 'herramienta', nombre: 'mcp__Google_Calendar__list_events', objetivo: 'Mirando el calendario' })
    expect((await pedir('GET', '/api/charm/respuesta', { id: '1' })).j).toEqual({ texto: 'Dale, me fijo.', haciendo: 'Mirando el calendario', globo: 'agenda' })
    pasos.push({ t: 'texto', c: 'Tenés la reunión.' })
    expect((await pedir('GET', '/api/charm/respuesta', { id: '1' })).j).toEqual({ texto: 'Dale, me fijo.\n\nTenés la reunión.' })
    expect(vistas[0]).toBe('ana ' + SESION)
    terminar({ status: 200, json: Buffer.from(JSON.stringify({ reply: '¿La paso a las 16?' })) })
    await new Promise((r) => setTimeout(r, 0))
    expect((await pedir('GET', '/api/charm/respuesta', { id: '1' })).j).toEqual({ listo: true, reply: '¿La paso a las 16?', sino: true })
    expect((await pedir('GET', '/api/charm/respuesta', { id: '1' })).status).toBe(404)
  })

  test('preguntar con vivo: si la secretaría falla, el final trae el error', async () => {
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
      chat: async () => ({ status: 409, json: Buffer.from(JSON.stringify({ error: 'Ya está respondiendo.' })) }) })
    await charm.handle('POST', '/api/charm/preguntar', {}, cuerpo({ texto: 'hola', sesion: SESION, vivo: true }))
    await new Promise((r) => setTimeout(r, 0))
    const r = await charm.handle('GET', '/api/charm/respuesta', { id: '1' })
    expect(JSON.parse(r!.json.toString())).toEqual({ listo: true, error: 'Ya está respondiendo.', status: 409 })
  })

  test('inicio dice si está la llamada en vivo', async () => {
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => undefined, chat: async () => ({ status: 200, json: Buffer.from('{}') }), vivo: () => true })
    expect(JSON.parse((await charm.handle('GET', '/api/charm/inicio', {}))!.json.toString()).vivo).toBe(true)
  })

  test('inicio dice qué está haciendo ella (el globo del charm), y nada si no hace nada', async () => {
    let estado: string | undefined = 'leyendo'
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }), chat: async () => ({ status: 200, json: Buffer.from('{}') }), haciendo: () => estado })
    expect(JSON.parse((await charm.handle('GET', '/api/charm/inicio', {}))!.json.toString()).haciendo).toBe('leyendo')
    estado = undefined
    expect(JSON.parse((await charm.handle('GET', '/api/charm/inicio', {}))!.json.toString()).haciendo).toBeUndefined()
  })

  test('hablar con ?formato=adpcm8: la voz a 8 kHz en ADPCM, que el charm vuelve a 16 kHz y suena parecida', async () => {
    const seno = Int16Array.from({ length: 16000 }, (_, i) => Math.round(Math.sin((2 * Math.PI * 300 * i) / 16000) * 8000))
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => undefined, chat: async () => ({ status: 200, json: Buffer.from('{}') }),
      hablar: async () => wavMono(seno, 16000) })
    const r = await charm.handle('POST', '/api/charm/hablar', { formato: 'adpcm8' }, cuerpo({ texto: 'hola' }))
    expect(r!.tipo).toBe('application/octet-stream')
    expect(r!.json.length).toBe(4000)                                   // 8000 muestras de 4 bits
    expect(wavAAdpcm8(wavMono(seno, 16000))).toEqual(r!.json)
    // de vuelta (adpcmAWav decodifica de corrido): a 8 kHz, cada muestra cerca de la del medio par original
    const vuelta = leerWav(adpcmAWav(r!.json)).muestras
    let error = 0
    for (let i = 200; i < 8000; i++) error += Math.abs(vuelta[i]! - (seno[2 * i]! + seno[2 * i + 1]!) / 2)
    expect(error / 7800).toBeLessThan(400)
  })
})

describe('charm: seguir una charla', () => {
  const base = { cara: () => undefined, transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }), chat: async () => ({ status: 200, json: Buffer.from('{}') }) }
  const pedir = async (charm: Charm, p: string, q: Record<string, string> = {}) => { const r = await charm.handle('GET', p, q); return { status: r!.status, j: JSON.parse(r!.json.toString()) } }

  test('charlas: las de la secretaría (también las de la web), sin la marca de nota de voz ni las vacías', async () => {
    const pedidos: string[] = []
    const charm = new Charm({ ...base, sesiones: async (a) => { pedidos.push(a); return [
      { session: SESION, titulo: marcaNotaDeVoz + '¿Qué **tengo** hoy?', ts: 1700000000.5, n: 4 },
      { session: '22222222-2222-4222-8222-222222222222', titulo: '', ts: 1690000000, n: 0 },
    ] } })
    expect((await pedir(charm, '/api/charm/charlas')).j).toEqual({ charlas: [{ sesion: SESION, titulo: '¿Qué tengo hoy?', cuando: 1700000000, n: 4 }] })
    expect(pedidos).toEqual(['ana'])
  })

  test('charla: los intercambios de a pares, con lo de varios mensajes seguidos junto', async () => {
    const vistos: string[] = []
    const charm = new Charm({ ...base, historial: async (a, s) => { vistos.push(a + ' ' + s); return [
      { r: 'a', t: 'Buen día' },
      { r: 'u', t: marcaNotaDeVoz + 'qué tengo hoy' },
      { r: 'a', t: 'Tenés **dentista** a las 16.' },
      { r: 'u', t: 'pasalo' },
      { r: 'u', t: 'a mañana' },
      { r: 'a', t: 'Listo.' },
      { r: 'a', t: 'Te aviso.' },
    ] } })
    const { j } = await pedir(charm, '/api/charm/charla', { sesion: SESION.toUpperCase() })
    expect(j).toEqual({ sesion: SESION, n: 7, titulo: 'qué tengo hoy', intercambios: [
      { tuyo: '', respuesta: 'Buen día' },
      { tuyo: 'qué tengo hoy', respuesta: 'Tenés dentista a las 16.' },
      { tuyo: 'pasalo\na mañana', respuesta: 'Listo.\n\nTe aviso.' },
    ] })
    expect(vistos).toEqual(['ana ' + SESION])
    expect((await pedir(charm, '/api/charm/charla', { sesion: 'x' })).status).toBe(400)
  })

  test('sin secretaría o sin charlas guardadas, lo dice', async () => {
    expect((await pedir(new Charm({ ...base, secretaria: () => undefined, sesiones: async () => [] }), '/api/charm/charlas')).status).toBe(409)
    expect((await pedir(new Charm(base), '/api/charm/charlas')).status).toBe(503)
  })
})

describe('charm: el texto, el audio y el firmware', () => {
  test('paraPantalla y paraVoz sacan el Markdown', () => {
    expect(paraPantalla('# Hoy\n**Dos** cosas:\n- la [reunión](http://x)\n* `luz`')).toBe('Hoy\nDos cosas:\n· la reunión\n· luz')
    expect(paraVoz('a'.repeat(400) + '. ' + 'b'.repeat(400))).toBe('a'.repeat(400) + '.')
  })

  test('esPreguntaSiNo: solo las que se contestan con sí o no', () => {
    expect(esPreguntaSiNo('Listo. ¿La paso a las 16?')).toBe(true)
    expect(esPreguntaSiNo('¿Querés que te lo recuerde?')).toBe(true)
    expect(esPreguntaSiNo('¿A qué hora?')).toBe(false)
    expect(esPreguntaSiNo('¿Martes o jueves?')).toBe(false)
    expect(esPreguntaSiNo('Ya está.')).toBe(false)
    expect(esPreguntaSiNo('Hecho. ¿Cuándo vence?')).toBe(false)
  })

  test('proximoDeAgenda: lo que queda de hoy, según la hora de la oficina', () => {
    const ag = { eventos: [{ dia: '2026-12-10', hora: '09:30', hasta: '11:00', titulo: 'Médico' }, { dia: '2026-12-10', hora: '15:00', titulo: 'Juli' }, { dia: '2026-12-11', hora: '08:00', titulo: 'Mañana' }] }
    expect(proximoDeAgenda(ag, Date.parse('2026-12-10T13:00:00Z'), -180)).toEqual({ hora: '9:30', texto: 'Médico' })   // 10:00 acá: el médico sigue
    expect(proximoDeAgenda(ag, Date.parse('2026-12-10T15:00:00Z'), -180)).toEqual({ hora: '15:00', texto: 'Juli' })
    expect(proximoDeAgenda(ag, Date.parse('2026-12-10T22:00:00Z'), -180)).toBeUndefined()
  })

  test('agendaDeHoy: todo lo que queda de hoy, en orden y con tope', () => {
    const ag = { eventos: [{ dia: '2026-12-10', hora: '17:00', titulo: 'Dentista' }, { dia: '2026-12-10', hora: '09:30', hasta: '11:00', titulo: 'Médico' },
      { dia: '2026-12-10', hora: '08:00', titulo: 'Ya pasó' }, { dia: '2026-12-10', titulo: 'Sin hora' }, { dia: '2026-12-11', hora: '08:00', titulo: 'Mañana' }] }
    expect(agendaDeHoy(ag, Date.parse('2026-12-10T13:00:00Z'), -180)).toEqual([{ hora: 'Hoy', texto: 'Sin hora', tipo: 'evento' },
      { hora: '9:30', texto: 'Médico', tipo: 'evento' }, { hora: '17:00', texto: 'Dentista', tipo: 'evento' }])
    expect(agendaDeHoy(ag, Date.parse('2026-12-10T13:00:00Z'), -180, 1)).toHaveLength(1)
    expect(agendaDeHoy({}, 0, 0)).toEqual([])
  })

  test('agendaDeHoy: una tarea con inicio y fin que también sale en el calendario va una sola vez, como tarea', () => {
    const ag = {
      eventos: [{ dia: '2026-12-14', hora: '14:45', hasta: '15:15', titulo: 'Escribirle a seba para ir  a la casa' }, { dia: '2026-12-14', hora: '16:00', titulo: 'Dentista' }],
      tareas: [{ titulo: 'Escribirle a Seba para ir a la casa', dia: '2026-12-14', hora: '14:45', id: 'j0' }, { titulo: 'Dentista', dia: '2026-12-15', hora: '16:00', id: 'x' }],
    }
    expect(agendaDeHoy(ag, Date.parse('2026-12-14T16:00:00Z'), -180)).toEqual([
      { hora: '14:45', texto: 'Escribirle a Seba para ir a la casa', tipo: 'tarea' }, { hora: '16:00', texto: 'Dentista', tipo: 'evento' }])
    // mientras se cierra la tarea, el bloque del calendario tampoco aparece
    expect(agendaDeHoy({ ...ag, tareas: [{ ...ag.tareas[0], cerrando: true }] }, Date.parse('2026-12-14T16:00:00Z'), -180)).toEqual([{ hora: '16:00', texto: 'Dentista', tipo: 'evento' }])
  })

  test('agendaDeHoy: tus tareas de Google Tasks, como en la Bandeja (lo vencido y lo de hoy primero, las de hora a su hora)', () => {
    const ag = {
      eventos: [{ dia: '2026-12-11', hora: '06:30', hasta: '08:30', titulo: 'Gimnasio' }, { dia: '2026-12-11', titulo: '🎂 JuanMa' }, { dia: '2026-12-11', hora: '10:00', hasta: '11:00', titulo: 'Baño Rafa' }],
      tareas: [
        { titulo: 'Escribirle a Seba', dia: '2026-12-10', id: 'a' }, { titulo: 'Preguntar por la moto', dia: '2026-12-11', id: 'b' },
        { titulo: 'Tomar la creatina', dia: '2026-12-11', hora: '09:30', id: 'c' }, { titulo: 'Tomar el antiácido', dia: '2026-12-11', hora: '07:45', id: 'd' },
        { titulo: 'Vieja', dia: '2026-12-01' }, { titulo: 'Sin fecha' }, { titulo: 'Mañana', dia: '2026-12-12' },
        { titulo: 'Cerrándose', dia: '2026-12-11', cerrando: true }, { titulo: 'Se pasó', dia: '2026-12-11', hora: '05:00' },
      ],
    }
    expect(agendaDeHoy(ag, Date.parse('2026-12-11T09:38:00Z'), -180)).toEqual([
      { hora: '1/12', texto: 'Vieja', tipo: 'tarea' }, { hora: 'Ayer', texto: 'Escribirle a Seba', tipo: 'tarea' },
      { hora: 'Hoy', texto: 'Preguntar por la moto', tipo: 'tarea' }, { hora: '5:00', texto: 'Se pasó', tipo: 'tarea' },
      { hora: 'Hoy', texto: '🎂 JuanMa', tipo: 'evento' },
      { hora: '6:30', texto: 'Gimnasio', tipo: 'evento' }, { hora: '7:45', texto: 'Tomar el antiácido', tipo: 'tarea' },
      { hora: '9:30', texto: 'Tomar la creatina', tipo: 'tarea' }, { hora: '10:00', texto: 'Baño Rafa', tipo: 'evento' },
    ])
    // lo de los charms de antes: lo próximo del calendario a su hora
    expect(proximoDeAgenda(ag, Date.parse('2026-12-11T09:38:00Z'), -180)).toEqual({ hora: '6:30', texto: 'Gimnasio' })
  })

  test('opcionesDe: las opciones de una pregunta, solo si están claras', () => {
    expect(opcionesDe('¿Martes o jueves?')).toEqual(['Martes', 'Jueves'])
    expect(opcionesDe('Dale. ¿A qué hora le digo que pasás, a las 17, a las 18 o mañana a la mañana?')).toEqual(['A las 17', 'A las 18', 'Mañana a la mañana'])
    expect(opcionesDe('¿Cuál preferís?\n· La B\n· La C')).toEqual(['La B', 'La C'])
    expect(opcionesDe('¿Querés que lo mande hoy o mañana?')).toBeUndefined()          // no está claro qué se toca
    expect(opcionesDe('¿La paso a las 16?')).toBeUndefined()
    expect(opcionesDe('Tenés:\n· luz\n· gas')).toBeUndefined()                       // una lista que no responde una pregunta
    expect(opcionesDe('¿Cuál?\n· ' + 'una opción larguísima que no entra en un botón del charm\n· otra')).toBeUndefined()
    expect(opcionesDe('¿Cuál, a, b, c, d o e?')).toBeUndefined()                           // demasiadas
    expect(conLoQueOfrece('¿Martes o jueves?')).toEqual({ reply: '¿Martes o jueves?', opciones: ['Martes', 'Jueves'] })
    expect(conLoQueOfrece('¿Te lo recuerdo?')).toEqual({ reply: '¿Te lo recuerdo?', sino: true })
    expect(conLoQueOfrece('Listo.')).toEqual({ reply: 'Listo.' })
  })

  test('inicio: la agenda del día y cuánto hay para recordar; recordar se decide de a uno', async () => {
    const decididos: unknown[] = []
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
      chat: async () => ({ status: 200, json: Buffer.from('{}') }), ahora: () => Date.parse('2026-12-10T13:00:00Z'), zona: () => -180,
      agenda: async () => ({ eventos: [{ dia: '2026-12-10', hora: '15:00', titulo: 'Juli' }, { dia: '2026-12-10', hora: '17:00', titulo: 'Dentista' }] }),
      aprendizajes: { pendientes: async () => [{ id: 4, tema: 'Casa', hecho: 'El **gas** vence el 20', nombre: 'Clara' }, { id: 5, tema: 'x', hecho: 'y' }],
        decidir: async (id, accion) => { decididos.push([id, accion]) } } })
    const ini = JSON.parse((await charm.handle('GET', '/api/charm/inicio', {}))!.json.toString('utf8'))
    expect(ini.agenda).toEqual([{ hora: '15:00', texto: 'Juli', tipo: 'evento' }, { hora: '17:00', texto: 'Dentista', tipo: 'evento' }])
    expect(ini.proximo).toEqual({ hora: '15:00', texto: 'Juli' })
    expect(ini.recordar).toBe(2)
    const r = JSON.parse((await charm.handle('GET', '/api/charm/recordar', {}))!.json.toString('utf8'))
    expect(r).toEqual({ total: 2, items: [{ id: 4, tema: 'Casa', hecho: 'El gas vence el 20', de: 'Clara' }, { id: 5, tema: 'x', hecho: 'y' }] })
    expect((await charm.handle('POST', '/api/charm/recordar', {}, cuerpo({ id: 4, accion: 'sumar' })))!.status).toBe(200)
    expect((await charm.handle('POST', '/api/charm/recordar', {}, cuerpo({ id: 4, accion: 'borrar' })))!.status).toBe(400)
    expect(decididos).toEqual([[4, 'sumar']])
    const sin = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => undefined, chat: async () => ({ status: 200, json: Buffer.from('{}') }) })
    expect((await sin.handle('GET', '/api/charm/recordar', {}))!.status).toBe(503)
    expect(JSON.parse((await sin.handle('GET', '/api/charm/inicio', {}))!.json.toString('utf8')).recordar).toBeUndefined()
  })

  test('ADPCM: se decodifica igual que el charm lo codifica (empieza en 0, la primera muestra en los bits de abajo)', () => {
    // codificado en la compu con firmware/charm/logica.h (Adpcm) a partir de 0, 1000, 2000, 3000, -500, -4000, 12000, 0; lo que
    // sale es lo mismo que da decodificarAdpcm de logica.h (las dos puntas tienen que coincidir)
    const w = leerWav(adpcmAWav(Buffer.from([0x70, 0x77, 0xff, 0x97])))
    expect(Array.from(w.muestras)).toEqual([0, 11, 41, 104, -32, -325, 306, 35])
  })

  test('aWav16k: estéreo y otra frecuencia → 16 kHz mono', () => {
    const est = Buffer.from(wavMono(new Int16Array(8), 32000))
    est.writeUInt16LE(2, 22)                                   // lo mismo como estéreo: 4 pares
    expect(leerWav(aWav16k(est)).muestras.length).toBe(2)
    expect(() => aWav16k(Buffer.from('ID3 mp3...'))).toThrow()
  })

  test('firmware: de un charm.bin entero o del programa solo, con su versión; lo que no es del charm se rechaza', () => {
    const prog = Buffer.concat([Buffer.from([0xe9, 1, 2, 3]), Buffer.from('xx@@charm-version:2.1.0@@yy')])
    expect(versionDeFirmware(prog)).toBe('2.1.0')
    expect(programaDeFirmware(prog)).toEqual({ version: '2.1.0', datos: prog })
    const entero = Buffer.alloc(0x10000 + prog.length, 0xff)
    entero[0] = 0xe9; entero[0x8000] = 0xaa; entero[0x8001] = 0x50; prog.copy(entero, 0x10000)
    expect(programaDeFirmware(entero).datos.equals(prog)).toBe(true)
    expect(() => programaDeFirmware(Buffer.from('hola'))).toThrow(/no es un firmware/)
    expect(() => programaDeFirmware(Buffer.from([0xe9, 0, 0]))).toThrow(/no es del charm/)
  })

  test('firmware: se sube por /api/charm-firmware (fuera de /api/charm/, donde entra el charm) y el charm lo baja', async () => {
    let guardado: { version: string; datos: Buffer } | undefined
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => undefined, chat: async () => ({ status: 200, json: Buffer.from('{}') }),
      firmware: { leer: () => guardado, guardar: (d) => { guardado = programaDeFirmware(d); return { version: guardado.version } } } })
    expect((await charm.handle('GET', '/api/charm/firmware', {}))!.status).toBe(404)
    const prog = Buffer.concat([Buffer.from([0xe9]), Buffer.from('@@charm-version:2.1.0@@')])
    const r = await charm.handle('PUT', '/api/charm-firmware', {}, prog)
    expect(JSON.parse(r!.json.toString())).toEqual({ version: '2.1.0' })
    const baja = await charm.handle('GET', '/api/charm/firmware', {})
    expect(baja!.tipo).toBe('application/octet-stream')
    expect(baja!.json.equals(prog)).toBe(true)
    expect(JSON.parse((await charm.handle('GET', '/api/charm/inicio', {}))!.json.toString()).firmware).toBe('2.1.0')
  })

  test('aTarjeta: corta lo largo y deja dos botones como mucho', () => {
    const t = aTarjeta({ ...permiso, titulo: 'x'.repeat(200) })
    expect(t.titulo.length).toBe(90)
    expect(t.botones).toHaveLength(2)
  })

  test('basesCharm: las direcciones de la red de casa primero; nunca localhost', () => {
    expect(basesCharm(['localhost:8765', '127.0.0.1:8765', '192.168.1.5:8765', 'maquina.tu-red.ts.net'], 8765, 'https://maquina.tu-red.ts.net', 'http://localhost:8765'))
      .toEqual(['http://192.168.1.5:8765', 'https://maquina.tu-red.ts.net'])
  })

  test('basesCharm: la pública antes que los nombres de Tailscale (esos el charm solo los ve publicados)', () => {
    expect(basesCharm(['maquina.tu-red.ts.net'], 8765, 'https://oficina.ejemplo.com/', 'https://maquina.tu-red.ts.net'))
      .toEqual(['https://oficina.ejemplo.com', 'https://maquina.tu-red.ts.net'])
  })
})
