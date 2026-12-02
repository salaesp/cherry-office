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
    cara: { leer: () => cara, guardar: (c) => { cara = c } },
    transcribir: async () => 'qué tengo hoy',
    secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
    chat: async (c) => { chats.push(c); return { status: 200, json: Buffer.from(JSON.stringify({ reply: 'Tenés dos cosas.' })) } },
    ...over,
  }
  const charm = new Charm(deps)
  const llamar = async (m: string, p: string, b?: object) => { const r = await charm.handle(m, p, {}, b ? cuerpo(b) : undefined); return r ? { status: r.status, j: JSON.parse(r.json.toString('utf8')) } : null }
  return { chats, llamar }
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
    expect(chats).toEqual([{ agent: 'ana', message: marcaNotaDeVoz + 'qué tengo hoy', session: SESION }])
  })

  test('voz: también acepta el WAV tal cual, con la sesión en la dirección', async () => {
    const { chats } = armar()
    const charm = new Charm({ cara: { leer: () => undefined, guardar: () => {} }, transcribir: async (w) => (w.toString('ascii', 0, 4) === 'RIFF' ? 'hola' : 'mal'), secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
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

  test('cara: la sube la interfaz, la lee el charm; se valida el tamaño y los puntos', async () => {
    const { llamar } = armar()
    expect((await llamar('GET', '/api/charm/cara'))!.status).toBe(404)
    // 10 × 2: filas de 2 bytes → 4 bytes → 8 caracteres hexadecimales
    expect(await llamar('PUT', '/api/charm/cara', { ancho: 10, alto: 2, bits: 'FF00AA55' })).toEqual({ status: 200, j: { ok: true } })
    expect(await llamar('GET', '/api/charm/cara')).toEqual({ status: 200, j: { ancho: 10, alto: 2, bits: 'ff00aa55'.toLowerCase() } })
    for (const mala of [{ ancho: 10, alto: 2, bits: 'FF00' }, { ancho: 10, alto: 2, bits: 'xyz12345' }, { ancho: 0, alto: 2, bits: '' }, { ancho: 97, alto: 1, bits: 'ff'.repeat(13) }, { ancho: 1.5, alto: 1, bits: 'ff' }, { alto: 2, bits: 'ff' }]) {
      expect((await llamar('PUT', '/api/charm/cara', mala))!.status, JSON.stringify(mala)).toBe(400)
    }
    expect((await llamar('GET', '/api/charm/cara'))!.j.bits).toBe('ff00aa55') // lo inválido no pisó la cara guardada
    expect((await llamar('POST', '/api/charm/cara', {}))!.status).toBe(405)
  })

  test('métodos y rutas que no existen', async () => {
    const { llamar } = armar()
    expect((await llamar('GET', '/api/charm/voz'))!.status).toBe(405)
    expect((await llamar('GET', '/api/charm/otra'))!.status).toBe(404)
  })
})
