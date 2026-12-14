// Ajustes › Voz: elegir el motor de la transcripción (local, OpenAI o un servidor propio), la clave desde Secretos y la prueba.
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createBackend } from '../../src/backend.js'
import { Config, vozPedida } from '../../src/config.js'
import { audioDe } from '../../src/audio.js'
import { eleccionHabla, eleccionTranscripcion, eleccionVivo, instruccionesLive, instruccionesVivo, saludoLlamada, wavSilencio } from '../../src/voz.js'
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

describe('voz: conversación en vivo (OpenAI Realtime)', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  /** fetch de mentira solo para api.openai.com (lo demás pasa) */
  function openaiFalso(responder: (cuerpo: any) => { status: number; json: unknown }) {
    const vistos: { url: string; auth?: string; cuerpo: any }[] = []
    const real = globalThis.fetch
    vi.stubGlobal('fetch', async (u: string | URL, init?: RequestInit) => {
      const url = String(u)
      if (!url.startsWith('https://api.openai.com/')) return real(u, init)
      const cuerpo = JSON.parse(String(init?.body ?? '{}'))
      vistos.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization, cuerpo })
      const r = responder(cuerpo)
      return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } })
    })
    return vistos
  }

  test('apagada por defecto; con OpenAI sin clave dice qué falta', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    expect(eleccionVivo(b.servicios).motor).toBe('apagada')
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { vivo: { motor: 'openai', voz: 'cedar' } } })).status).toBe(200)
    expect(eleccionVivo(b.servicios).falta).toMatch(/Falta la clave de OpenAI/)
    expect((await llamar(b, 'POST', '/api/voz/vivo', { agente: 'ana' })).status).toBe(503)
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { vivo: { motor: 'nube' } } })).status).toBe(400)
  })

  test('abre la sesión: pide una clave efímera con la clave de OpenAI y al navegador va solo la efímera', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    await llamar(b, 'POST', '/api/secretos', { nombre: 'openai', servicio: 'openai', campos: { token: 'sk-PRUEBA-123456' } })
    await llamar(b, 'PUT', '/api/preferencias', { voz: { vivo: { motor: 'openai', voz: 'cedar', instrucciones: 'Hablá con acento cordobés.' } } })
    const vistos = openaiFalso(() => ({ status: 200, json: { value: 'ek_EFIMERA', expires_at: 1900000000, session: {} } }))
    const r = await llamar(b, 'POST', '/api/voz/vivo', { agente: 'ana' })
    expect(r.status).toBe(200)
    // `saludo`: lo primero que dice al atender, con el nombre de quien llama (para que se note que conectó)
    expect(r.obj).toEqual({ clave: 'ek_EFIMERA', expira: 1900000000, modelo: 'gpt-realtime-2.1-mini', voz: 'cedar', saludo: saludoLlamada('Ana') })
    expect(r.obj.saludo).toMatch(/Saludá a Ana con un hola y su nombre/)
    expect(JSON.stringify(r.obj)).not.toContain('sk-PRUEBA')
    expect(vistos[0]!.url).toBe('https://api.openai.com/v1/realtime/client_secrets')
    expect(vistos[0]!.auth).toBe('Bearer sk-PRUEBA-123456')
    const ses = vistos[0]!.cuerpo.session
    expect(ses).toMatchObject({ type: 'realtime', model: 'gpt-realtime-2.1-mini', audio: { output: { voice: 'cedar' } } })
    expect(ses.tools.map((t: { name: string }) => t.name)).toEqual(['trabajar_en_la_oficina'])
    expect(ses.instructions).toContain('trabajar_en_la_oficina')
    expect(ses.instructions).toContain('Hablá con acento cordobés.')
    expect(ses.audio.input.transcription).toMatchObject({ model: 'gpt-4o-mini-transcribe' })
    // el estado de Ajustes no trae ninguna clave
    const g = await llamar(b, 'GET', '/api/voz')
    expect(g.obj).toMatchObject({ vivo: { motor: 'openai', efectiva: { motor: 'openai', modelo: 'gpt-realtime-2.1-mini', voz: 'cedar' }, clave: { hay: true } } })
    expect(JSON.stringify(g.obj)).not.toContain('sk-PRUEBA')
    expect((await llamar(b, 'POST', '/api/voz/vivo', { agente: 'nadie' })).status).toBe(404)
  })

  test('probar pide una clave de 10 s con lo de la pantalla; un 401 dice que revises la clave', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    let status = 200
    const vistos = openaiFalso(() => (status === 200 ? { status, json: { value: 'ek_x' } } : { status, json: { error: { message: 'Incorrect API key' } } }))
    let r = await llamar(b, 'POST', '/api/voz/probar', { voz: 'vivo', motor: 'openai', clave: 'sk-PANTALLA', modelo: 'gpt-realtime-2.1' })
    expect(r.obj).toMatchObject({ ok: true })
    expect(vistos[0]).toMatchObject({ auth: 'Bearer sk-PANTALLA', cuerpo: { expires_after: { seconds: 10 }, session: { model: 'gpt-realtime-2.1' } } })
    status = 401
    r = await llamar(b, 'POST', '/api/voz/probar', { voz: 'vivo', motor: 'openai', clave: 'sk-MALA' })
    expect(r.obj).toMatchObject({ ok: false })
    expect(String(r.obj.mensaje)).toMatch(/401.*revisá la clave.*Incorrect API key/)
  })

  test('las instrucciones: es la secretaria, habla como dice Ajustes › Voz y no inventa', () => {
    const t = instruccionesVivo('Clara', 'Ana', 'Hablá con acento cordobés.')
    expect(t).toContain('Sos Clara, la secretaria de Ana')
    expect(t).toContain('Hablá con acento cordobés.')
    expect(t).toContain('trabajar_en_la_oficina')
    expect(t).not.toMatch(/dale/i)
    expect(t).toMatch(/inventada/)
  })
  test('GPT-Live: cambia la oferta del navegador por la respuesta de OpenAI, con delegación a la app y sin sacar la clave', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    await llamar(b, 'POST', '/api/secretos', { nombre: 'openai', servicio: 'openai', campos: { token: 'sk-PRUEBA-123456' } })
    // la voz guardada para Realtime no existe en GPT-Live: va la de fábrica
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { vivo: { motor: 'live', voz: 'no-existe' } } })).status).toBe(200)
    const vistos = openaiFalso(() => ({ status: 201, json: { session: { id: 'live_123' }, transport: { type: 'webrtc', sdp: 'v=0 RESPUESTA' } } }))
    const r = await llamar(b, 'POST', '/api/voz/live', { agente: 'ana', sdp: 'v=0 OFERTA' })
    expect(r.status).toBe(200)
    expect(r.obj).toEqual({ sdp: 'v=0 RESPUESTA', id: 'live_123', modelo: 'gpt-live-1.1', voz: 'calandria' })
    expect(JSON.stringify(r.obj)).not.toContain('sk-PRUEBA')
    expect(vistos[0]!.url).toBe('https://api.openai.com/v1/live/sessions')
    expect(vistos[0]!.auth).toBe('Bearer sk-PRUEBA-123456')
    expect(vistos[0]!.cuerpo).toMatchObject({
      session: { model: 'gpt-live-1.1', audio: { output: { voice: 'calandria' } }, delegation: { type: 'client' }, wake_policy: { type: 'speech' } },
      transport: { type: 'webrtc', sdp: 'v=0 OFERTA' },
    })
    expect(vistos[0]!.cuerpo.session.instructions).toContain('Delegation policy:')
    // arranca saludando a quien llama, y sigue con la delegación
    expect(vistos[0]!.cuerpo.session.input).toEqual([{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: saludoLlamada('Ana') }] }])
    // cada forma con su puerta
    expect((await llamar(b, 'POST', '/api/voz/vivo', { agente: 'ana' })).status).toBe(409)
    expect((await llamar(b, 'POST', '/api/voz/live', { agente: 'ana', sdp: 'no es sdp' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/voz/live', { agente: 'nadie', sdp: 'v=0' })).status).toBe(404)
    const g = await llamar(b, 'GET', '/api/voz')
    expect(g.obj).toMatchObject({ vivo: { motor: 'live', efectiva: { motor: 'live', modelo: 'gpt-live-1.1', voz: 'calandria' }, live: { voz: 'calandria' } } })
    // gpt-live-1 quedó obsoleto: si estaba guardado, la llamada abre con el de por defecto
    await llamar(b, 'PUT', '/api/preferencias', { voz: { vivo: { motor: 'live', modelo: 'gpt-live-1' } } })
    expect((await llamar(b, 'GET', '/api/voz')).obj).toMatchObject({ vivo: { efectiva: { modelo: 'gpt-live-1.1' }, live: { modelos: ['gpt-live-1.1'] } } })
    await llamar(b, 'PUT', '/api/preferencias', { voz: { vivo: { motor: 'openai' } } })
    expect((await llamar(b, 'POST', '/api/voz/live', { agente: 'ana', sdp: 'v=0' })).status).toBe(409)
  })

  test('«Probar» una llamada: con lo de la pantalla, sin agente, solo para saludar', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    await llamar(b, 'POST', '/api/secretos', { nombre: 'openai', servicio: 'openai', campos: { token: 'sk-PRUEBA-123456' } })
    // sin nada guardado (la llamada está apagada): la prueba igual abre con lo de la pantalla
    const vistos = openaiFalso((c) => (c.transport ? { status: 201, json: { session: { id: 'live_1' }, transport: { type: 'webrtc', sdp: 'v=0 R' } } } : { status: 200, json: { value: 'ek_P' } }))
    let r = await llamar(b, 'POST', '/api/voz/live', { sdp: 'v=0 O', prueba: { voz: 'hornero', instrucciones: 'Hablá con acento cordobés.' } })
    expect(r.obj).toMatchObject({ sdp: 'v=0 R', voz: 'hornero', modelo: 'gpt-live-1.1' })
    const ses = vistos[0]!.cuerpo.session
    expect(ses.instructions).toContain('Hablá con acento cordobés.')
    expect(ses.input[0]).toMatchObject({ type: 'message', role: 'developer' })
    expect(ses.delegation).toBeUndefined()
    expect(ses.wake_policy).toBeUndefined()
    r = await llamar(b, 'POST', '/api/voz/vivo', { prueba: { voz: 'marin', modelo: 'gpt-realtime-2.1', instrucciones: '' } })
    expect(r.obj).toMatchObject({ clave: 'ek_P', voz: 'marin', modelo: 'gpt-realtime-2.1' })
    expect(vistos[1]!.cuerpo.session.tools).toBeUndefined()
    expect(vistos[1]!.cuerpo.session.instructions).toContain('rioplatense')
    // sin `prueba` sigue pidiendo el agente
    expect((await llamar(b, 'POST', '/api/voz/live', { sdp: 'v=0 O' })).status).toBe(400)
  })

  test('las instrucciones de GPT-Live: la plantilla de su guía, con el estilo de Ajustes › Voz', () => {
    const t = instruccionesLive('Clara', 'Ana', 'Hablá con acento cordobés.')
    expect(t).toContain('Sos Clara, la secretaria de Ana')
    expect(t).toContain('Hablá con acento cordobés.')
    for (const titulo of ['Backchannel policy:', 'Interruption policy:', 'Delegation policy:', 'Do not guess the result while waiting.']) expect(t).toContain(titulo)
  })
})
