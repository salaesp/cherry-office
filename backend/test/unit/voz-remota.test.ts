// Transcripción en un servidor de voz compartido (API de OpenAI): la URL, el idioma, lo que se manda y los errores.
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, test } from 'vitest'
import { codigoIdioma, transcribirRemoto, urlTranscripcion } from '../../src/voz-remota.js'

type Visto = { url: string; auth?: string; tipo?: string; cuerpo: string }
let server: http.Server | undefined
afterEach(() => new Promise<void>((ok) => (server ? server.close(() => ok()) : ok())))

async function servidor(responder: (res: http.ServerResponse) => void): Promise<{ base: string; vistos: Visto[] }> {
  const vistos: Visto[] = []
  server = http.createServer((req, res) => {
    const partes: Buffer[] = []
    req.on('data', (d: Buffer) => partes.push(d))
    req.on('end', () => {
      vistos.push({ url: req.url ?? '', auth: req.headers.authorization, tipo: req.headers['content-type'], cuerpo: Buffer.concat(partes).toString('latin1') })
      responder(res)
    })
  })
  await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok))
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, vistos }
}
const json = (o: unknown) => (res: http.ServerResponse) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)) }

describe('voz remota', () => {
  test('la URL del endpoint, con o sin /v1', () => {
    expect(urlTranscripcion('http://mac:8080')).toBe('http://mac:8080/v1/audio/transcriptions')
    expect(urlTranscripcion('http://mac:8080/')).toBe('http://mac:8080/v1/audio/transcriptions')
    expect(urlTranscripcion('http://mac:8080/v1')).toBe('http://mac:8080/v1/audio/transcriptions')
    expect(urlTranscripcion('http://mac:8080/v1/audio/transcriptions')).toBe('http://mac:8080/v1/audio/transcriptions')
  })

  test('el idioma de la app a código ISO; auto = que lo detecte el servidor', () => {
    expect(codigoIdioma('spanish')).toBe('es')
    expect(codigoIdioma('auto')).toBeUndefined()
    expect(codigoIdioma(undefined)).toBeUndefined()
    expect(codigoIdioma('pt')).toBe('pt')
  })

  test('manda el audio como multipart con modelo, idioma y clave, y devuelve el texto', async () => {
    const { base, vistos } = await servidor(json({ text: '  hola   mundo \n' }))
    const t = await transcribirRemoto({ url: base, modelo: 'large-v3', clave: 'secreta', idioma: 'spanish' }, Buffer.from('RIFFxxxxWAVE'), 'audio/wav')
    expect(t).toBe('hola mundo')
    const v = vistos[0]!
    expect(v.url).toBe('/v1/audio/transcriptions')
    expect(v.auth).toBe('Bearer secreta')
    expect(v.tipo).toMatch(/^multipart\/form-data/)
    expect(v.cuerpo).toContain('name="model"')
    expect(v.cuerpo).toContain('large-v3')
    expect(v.cuerpo).toContain('name="language"')
    expect(v.cuerpo).toContain('filename="audio.wav"')
    expect(v.cuerpo).toContain('RIFFxxxxWAVE')
  })

  test('sin idioma (auto) y sin clave no manda ni language ni Authorization', async () => {
    const { base, vistos } = await servidor(json({ text: 'ok' }))
    await transcribirRemoto({ url: base, idioma: 'auto' }, Buffer.from('OggS'), 'audio/ogg; codecs=opus')
    expect(vistos[0]!.auth).toBeUndefined()
    expect(vistos[0]!.cuerpo).not.toContain('name="language"')
    expect(vistos[0]!.cuerpo).toContain('filename="audio.ogg"')
    expect(vistos[0]!.cuerpo).toContain('whisper-1')
  })

  test('errores legibles: servidor caído, clave mala, respuesta sin texto', async () => {
    await expect(transcribirRemoto({ url: 'http://127.0.0.1:1' }, Buffer.from('x'), 'audio/wav')).rejects.toThrow(/No pude conectar con el servidor de voz/)
    const a = await servidor((res) => { res.statusCode = 401; res.end('no') })
    await expect(transcribirRemoto({ url: a.base }, Buffer.from('x'), 'audio/wav')).rejects.toThrow(/401.*revisá la clave/)
    await new Promise<void>((ok) => server!.close(() => ok()))
    const b = await servidor(json({ otra: 1 }))
    await expect(transcribirRemoto({ url: b.base }, Buffer.from('x'), 'audio/wav')).rejects.toThrow(/no devolvió el texto/)
  })
})
