// Ajustes › Voz: elegir el motor de la transcripción (local, OpenAI o un servidor propio), la clave desde Secretos y la prueba.
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, test } from 'vitest'
import { createBackend } from '../../src/backend.js'
import { Config, vozPedida } from '../../src/config.js'
import { audioDe } from '../../src/audio.js'
import { eleccionHabla, eleccionTranscripcion, wavSilencio } from '../../src/voz.js'
import { leerWav, sinAlucinaciones } from '../../src/audio.js'
import { Sandbox } from '../support/sandbox.js'
import { llamar, oficina } from '../support/en-proceso.js'

let server: http.Server | undefined
afterEach(() => new Promise<void>((ok) => (server ? server.close(() => ok()) : ok())))

async function falso(responder: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const vistos: { url: string; auth?: string }[] = []
  server = http.createServer((req, res) => { req.resume(); req.on('end', () => { vistos.push({ url: req.url ?? '', auth: req.headers.authorization }); responder(req, res) }) })
  await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok))
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, vistos }
}
const texto = (t: string) => (_q: http.IncomingMessage, res: http.ServerResponse) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ text: t })) }

function preparar(extraEnv: Record<string, string> = {}) {
  const sb = new Sandbox()
  const env = { ...process.env, HOME: sb.home, HQ_HOME: sb.home, HQ_DATA_DIR: sb.datos, HQ_OFICINAS_DIR: sb.oficinasDir, HQ_PROGRAMADOR: '0', HQ_MEMORIA: '0', HQ_WHATSAPP: '0', ...extraEnv } as NodeJS.ProcessEnv
  fs.mkdirSync(sb.datos, { recursive: true })
  const b = createBackend({ config: Config.load(sb.home, env), claudePath: sb.bin, env, secretos: { clave: () => 'ab'.repeat(32) } })
  sb.antesDeBorrar(() => b.shutdown())
  return { b }
}

describe('voz: validar lo que se guarda', () => {
  test('solo motores, urls, modelos y nombres de secreto válidos', () => {
    expect(vozPedida({ transcripcion: { motor: 'openai', secreto: 'openai', url: 'http://x:1/v1/', modelo: 'whisper-1' } })).toEqual({ transcripcion: { motor: 'openai', secreto: 'openai', url: 'http://x:1/v1', modelo: 'whisper-1' } })
    expect(vozPedida({ transcripcion: { motor: 'nube', url: 'ftp://x', secreto: 'Con Espacios', modelo: 'a b' } })).toEqual({})
    expect(vozPedida({ otra: {} })).toEqual({})
  })
  test('el WAV de prueba es un WAV válido de un segundo', () => {
    expect(leerWav(wavSilencio())).toMatchObject({ canales: 1, frecuencia: 16000, segundos: 1 })
  })
})

describe('voz: motor de la transcripción', () => {
  test('sin elegir nada es local; HQ_VOZ_URL del entorno sigue valiendo', () => {
    expect(eleccionTranscripcion(preparar().b.servicios).motor).toBe('local')
    const e = eleccionTranscripcion(preparar({ HQ_VOZ_URL: 'http://mac:8080' }).b.servicios)
    expect(e).toMatchObject({ motor: 'servidor', origen: 'entorno', op: { url: 'http://mac:8080' } })
  })

  test('OpenAI sin clave dice qué falta; con la clave del secreto la usa, y la prueba y el audio salen al servidor', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    let r = await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'openai' } } })
    expect(r.status).toBe(200)
    expect(eleccionTranscripcion(b.servicios).falta).toMatch(/Falta la clave de OpenAI.*«openai»/)
    r = await llamar(b, 'POST', '/api/voz/probar', {})
    expect(r.obj).toMatchObject({ ok: false })

    expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'openai', servicio: 'openai', campos: { token: 'sk-PRUEBA-123456' } })).status).toBe(200)
    const e = eleccionTranscripcion(b.servicios)
    expect(e.op).toMatchObject({ url: 'https://api.openai.com/v1', modelo: 'gpt-4o-mini-transcribe', clave: 'sk-PRUEBA-123456' })
    // la API nunca devuelve la clave
    const g = await llamar(b, 'GET', '/api/voz')
    expect(JSON.stringify(g.obj)).not.toContain('sk-PRUEBA')
    expect(g.obj).toMatchObject({ transcripcion: { motor: 'openai', clave: { hay: true, legible: true } } })
  })

  test('un servidor propio: prueba y transcripción de un audio con la clave como Bearer', async () => {
    const { base, vistos } = await falso(texto('hola desde el servidor'))
    const { b } = preparar()
    await oficina(b, ['ana'])
    await llamar(b, 'POST', '/api/secretos', { nombre: 'mio', servicio: 'otro', hosts: ['voz.example.com'], encabezados: [{ cabecera: 'X-Api-Key', valor: '{{token}}' }], campos: { token: 'k-123456' } })
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'servidor' } } })).status).toBe(400) // sin url
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'servidor', url: base, secreto: 'mio' } } })).status).toBe(200)
    const p = await llamar(b, 'POST', '/api/voz/probar', {})
    expect(p.obj).toMatchObject({ ok: true })
    const t = await audioDe(b.servicios)!.texto(wavSilencio(1))
    expect(t).toBe('hola desde el servidor')
    expect(vistos.length).toBe(2)
    expect(vistos.every((v) => v.auth === 'Bearer k-123456' && v.url === '/v1/audio/transcriptions')).toBe(true)
  })

  test('probar usa el motor y la clave que se mandan, sin guardar nada', async () => {
    const { base, vistos } = await falso(texto(''))
    const { b } = preparar()
    await oficina(b, ['ana'])
    // guardado: local. En pantalla: servidor con una clave escrita
    expect((await llamar(b, 'POST', '/api/voz/probar', { motor: 'local' })).obj.mensaje).toMatch(/No hace falta probarlo/)
    await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'servidor', url: base, secreto: '' } } })
    await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'local' } } })
    expect((await llamar(b, 'POST', '/api/voz/probar', {})).obj.mensaje).toMatch(/No hace falta probarlo/)
    const p = await llamar(b, 'POST', '/api/voz/probar', { motor: 'servidor', clave: 'escrita-123' })
    expect(p.obj.ok).toBe(true)
    expect(vistos[0]!.auth).toBe('Bearer escrita-123')
    expect((await llamar(b, 'GET', '/api/voz')).obj.transcripcion.motor).toBe('local')
    // OpenAI sin clave guardada pero con una escrita: la usa (no dice que falta)
    expect((await llamar(b, 'POST', '/api/voz/probar', { motor: 'openai' })).obj.mensaje).toMatch(/Falta la clave/)
  })

  test('un servidor que rechaza la clave dice qué revisar', async () => {
    const { base } = await falso((_q, res) => { res.statusCode = 401; res.end('{}') })
    const { b } = preparar()
    await oficina(b, ['ana'])
    await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'servidor', url: base, secreto: '' } } })
    const p = await llamar(b, 'POST', '/api/voz/probar', {})
    expect(p.obj).toMatchObject({ ok: false })
    expect((p.obj as { mensaje: string }).mensaje).toMatch(/401.*revisá la clave/)
  })
})

describe('voz hablada', () => {
  const mp3 = (_q: http.IncomingMessage, res: http.ServerResponse) => { res.setHeader('content-type', 'audio/mpeg'); res.end(Buffer.from('ID3-audio-falso')) }

  test('validar lo que se guarda: motor, voz y url', () => {
    expect(vozPedida({ habla: { motor: 'servidor', url: 'http://localhost:8880/v1', voz: 'ef_dora', modelo: 'kokoro' } })).toEqual({ habla: { motor: 'servidor', url: 'http://localhost:8880/v1', voz: 'ef_dora', modelo: 'kokoro' } })
    expect(vozPedida({ habla: { motor: 'local', voz: 'con espacio' } })).toEqual({})
  })

  test('apagada: hablar responde 503 y dice qué falta; con servidor local (sin clave) devuelve el audio', async () => {
    const { base, vistos } = await falso(mp3)
    const { b } = preparar()
    await oficina(b, ['ana'])
    expect((await llamar(b, 'POST', '/api/voz/hablar', { texto: 'Hola' })).status).toBe(503)
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { habla: { motor: 'servidor', url: base, modelo: 'kokoro', voz: 'ef_dora', secreto: '' } } })).status).toBe(200)
    const r = await llamar(b, 'POST', '/api/voz/hablar', { texto: '  Hola,\n  ¿cómo estás?  ' })
    expect(r.status).toBe(200)
    expect(Buffer.from(r.obj.audio, 'base64').toString()).toBe('ID3-audio-falso')
    expect(r.obj.mime).toBe('audio/mpeg')
    expect(vistos[0]).toMatchObject({ url: '/v1/audio/speech' })
    expect(vistos[0]!.auth).toBeUndefined()
    // la transcripción no cambió: cada voz va por separado
    expect((await llamar(b, 'GET', '/api/voz')).obj).toMatchObject({ transcripcion: { motor: 'local' }, habla: { motor: 'servidor', efectiva: { voz: 'ef_dora' } } })
    expect((await llamar(b, 'POST', '/api/voz/hablar', { texto: 'x'.repeat(1001) })).status).toBe(400)
  })

  test('probar la voz hablada con lo que está en pantalla devuelve un saludo en audio, sin guardar', async () => {
    const { base, vistos } = await falso(mp3)
    const { b } = preparar()
    await oficina(b, ['ana'])
    const p = await llamar(b, 'POST', '/api/voz/probar', { voz: 'habla', motor: 'servidor', url: base, voz_nombre: 'ef_dora', clave: 'k-1' })
    expect(p.obj).toMatchObject({ ok: true, mime: 'audio/mpeg' })
    expect(p.obj.audio).toBeTruthy()
    expect(vistos[0]!.auth).toBe('Bearer k-1')
    expect((await llamar(b, 'GET', '/api/voz')).obj.habla.motor).toBe('apagada')
    // OpenAI sin clave: dice que falta, sin llamar a nadie
    expect((await llamar(b, 'POST', '/api/voz/probar', { voz: 'habla', motor: 'openai' })).obj).toMatchObject({ ok: false, mensaje: expect.stringMatching(/Falta la clave de OpenAI/) })
  })

  test('el error de un modelo o voz que no existe llega con el detalle del servidor', async () => {
    const { base } = await falso((_q, res) => { res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { message: 'Voice not found' } })) })
    const { b } = preparar()
    await oficina(b, ['ana'])
    const p = await llamar(b, 'POST', '/api/voz/probar', { voz: 'habla', motor: 'servidor', url: base })
    expect(p.obj).toMatchObject({ ok: false, mensaje: expect.stringMatching(/400: Voice not found/) })
  })

  test('las instrucciones (acento) van solo a OpenAI con modelos que las aceptan; las voces de un servidor salen de /v1/audio/voices', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    await llamar(b, 'POST', '/api/secretos', { nombre: 'openai', servicio: 'openai', campos: { token: 'sk-PRUEBA-123456' } })
    await llamar(b, 'PUT', '/api/preferencias', { voz: { habla: { motor: 'openai' } } })
    expect(eleccionHabla(b.servicios).op).toMatchObject({ modelo: 'gpt-4o-mini-tts', voz: 'coral', instrucciones: expect.stringMatching(/rioplatense/) })
    await llamar(b, 'PUT', '/api/preferencias', { voz: { habla: { modelo: 'tts-1', instrucciones: 'Con calma.' } } })
    expect(eleccionHabla(b.servicios).op?.instrucciones).toBeUndefined()
    await llamar(b, 'PUT', '/api/preferencias', { voz: { habla: { modelo: '' } } })
    expect(eleccionHabla(b.servicios).op?.instrucciones).toBe('Con calma.')
    expect((await llamar(b, 'GET', '/api/voz/voces')).obj.voces).toContain('coral')

    const { base } = await falso((_q, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ voices: ['ef_dora', 'em_alex', 'af_heart'] })) })
    expect((await llamar(b, 'GET', '/api/voz/voces', undefined, { url: base + '/v1' })).obj).toEqual({ voces: ['ef_dora', 'em_alex', 'af_heart'] })
  })
})


test('sinAlucinaciones: saca lo que Whisper inventa con audio sin voz y deja lo dicho de verdad', () => {
  expect(sinAlucinaciones('Subtítulos realizados por la comunidad de Amara.org Subtítulos realizados por la comunidad de Amara.org')).toBe('')
  expect(sinAlucinaciones('¿Qué tengo mañana? Subtítulos realizados por la comunidad de Amara.org')).toBe('¿Qué tengo mañana?')
  expect(sinAlucinaciones('Subtitles by the Amara.org community')).toBe('')
  expect(sinAlucinaciones('¡Gracias por ver el video!')).toBe('')
  expect(sinAlucinaciones('Suscríbete al canal.')).toBe('')
  // dicho en medio de otra cosa, queda
  expect(sinAlucinaciones('Mandale gracias por ver el video a Juan')).toBe('Mandale gracias por ver el video a Juan')
  expect(sinAlucinaciones('Gracias')).toBe('Gracias')
})
