// El temporizador del charm: la línea «[[temporizador: …]]» sale del texto y va aparte (src/temporizador-charm.ts).
import { describe, expect, test } from 'vitest'
import { separarTemporizador } from '../../src/temporizador-charm.js'
import { Charm } from '../../src/charm.js'

describe('temporizador del charm', () => {
  test('saca la línea y deja el texto', () => {
    expect(separarTemporizador('Listo, 7 minutos para la pasta.\n[[temporizador: 420 | Pasta]]')).toEqual({ texto: 'Listo, 7 minutos para la pasta.', temporizador: { segundos: 420, texto: 'Pasta' } })
    expect(separarTemporizador('Dale.\n[[temporizador: 60]]\n[[siguiente: Otro | Nada]]')).toEqual({ texto: 'Dale.\n[[siguiente: Otro | Nada]]', temporizador: { segundos: 60, texto: '' } })
    expect(separarTemporizador('Sin nada.')).toEqual({ texto: 'Sin nada.' })
  })
  test('lo que no tiene sentido no pone temporizador (pero no se ve)', () => {
    expect(separarTemporizador('Mucho.\n[[temporizador: 999999 | x]]')).toEqual({ texto: 'Mucho.' })
    expect(separarTemporizador('Cero.\n[[temporizador: 0 | x]]')).toEqual({ texto: 'Cero.' })
    expect(separarTemporizador('a\n[[temporizador: 10 | ' + 'x'.repeat(80) + ']]').temporizador!.texto).toHaveLength(40)
  })
  test('el charm lo recibe con la respuesta, también en vivo', async () => {
    const chat = async () => ({ status: 200, json: Buffer.from(JSON.stringify({ reply: 'Listo.', temporizador: { segundos: 420, texto: 'Pasta' } })) })
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }), chat })
    const b = Buffer.from(JSON.stringify({ texto: 'poné 7 minutos', sesion: '3f2b8c1e-9a4d-4e6b-8c7a-1d2e3f4a5b6c' }))
    expect(JSON.parse((await charm.handle('POST', '/api/charm/preguntar', {}, b))!.json.toString('utf8'))).toEqual({ reply: 'Listo.', temporizador: { segundos: 420, texto: 'Pasta' } })
    const bv = Buffer.from(JSON.stringify({ texto: 'poné 7 minutos', sesion: '3f2b8c1e-9a4d-4e6b-8c7a-1d2e3f4a5b6c', vivo: true }))
    const { id } = JSON.parse((await charm.handle('POST', '/api/charm/preguntar', {}, bv))!.json.toString('utf8'))
    await new Promise((r) => setTimeout(r, 10))
    expect(JSON.parse((await charm.handle('GET', '/api/charm/respuesta', { id }))!.json.toString('utf8'))).toEqual({ listo: true, reply: 'Listo.', temporizador: { segundos: 420, texto: 'Pasta' } })
  })
  test('lo que se va escribiendo no muestra las líneas [[…]]', async () => {
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
      chat: () => new Promise(() => {}), enVivo: async () => [{ t: 'texto', c: 'Listo, 7 minutos.\n[[temporiz' }] })
    const bv = Buffer.from(JSON.stringify({ texto: 'x', sesion: '3f2b8c1e-9a4d-4e6b-8c7a-1d2e3f4a5b6c', vivo: true }))
    const { id } = JSON.parse((await charm.handle('POST', '/api/charm/preguntar', {}, bv))!.json.toString('utf8'))
    expect(JSON.parse((await charm.handle('GET', '/api/charm/respuesta', { id }))!.json.toString('utf8')).texto).toBe('Listo, 7 minutos.')
  })
})
