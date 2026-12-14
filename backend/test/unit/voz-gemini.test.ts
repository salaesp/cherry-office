// Gemini en las tres voces (Ajustes › Voz), al lado de OpenAI: la clave (secreto «gemini»), la transcripción, la voz hablada y
// el token de la llamada en vivo. Con un fetch de mentira para generativelanguage.googleapis.com.
import fs from 'node:fs'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { audioDe } from '../../src/audio.js'
import { createBackend } from '../../src/backend.js'
import { Config } from '../../src/config.js'
import { eleccionHabla, eleccionTranscripcion, eleccionVivo, wavSilencio } from '../../src/voz.js'
import { audioDeInteraccion, frecuenciaDeMime, mimeAudioGemini, wavDePcm } from '../../src/voz-gemini.js'
import { instruccionesGemini, setupVivoGemini } from '../../src/voz-gemini-vivo.js'
import { leerWav } from '../../src/audio.js'
import { Sandbox } from '../support/sandbox.js'
import { llamar, oficina } from '../support/en-proceso.js'

function preparar() {
  const sb = new Sandbox()
  const env = { ...process.env, HOME: sb.home, HQ_HOME: sb.home, HQ_DATA_DIR: sb.datos, HQ_OFICINAS_DIR: sb.oficinasDir, HQ_PROGRAMADOR: '0', HQ_MEMORIA: '0', HQ_WHATSAPP: '0' } as NodeJS.ProcessEnv
  delete env.HQ_VOZ_URL
  fs.mkdirSync(sb.datos, { recursive: true })
  const b = createBackend({ config: Config.load(sb.home, env), claudePath: sb.bin, env, secretos: { clave: () => 'ab'.repeat(32) } })
  sb.antesDeBorrar(() => b.shutdown())
  return { b }
}

type Visto = { url: string; clave?: string; cuerpo: any }
/** fetch de mentira solo para Gemini (lo demás pasa). `responder` recibe la URL y el cuerpo. */
function geminiFalso(responder: (url: string, cuerpo: any) => { status: number; json: unknown }) {
  const vistos: Visto[] = []
  const real = globalThis.fetch
  vi.stubGlobal('fetch', async (u: string | URL, init?: RequestInit) => {
    const url = String(u)
    if (!url.startsWith('https://generativelanguage.googleapis.com/')) return real(u, init)
    const cuerpo = init?.body ? JSON.parse(String(init.body)) : undefined
    vistos.push({ url, clave: (init?.headers as Record<string, string>)?.['x-goog-api-key'], cuerpo })
    const r = responder(url, cuerpo)
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } })
  })
  return vistos
}
const conClave = async (b: ReturnType<typeof preparar>['b']) => {
  expect((await llamar(b, 'POST', '/api/secretos', { nombre: 'gemini', servicio: 'gemini', campos: { token: 'AIzaPRUEBA123456' } })).status).toBe(200)
}

afterEach(() => { vi.unstubAllGlobals() })

describe('Gemini: transcripción', () => {
  test('sin clave dice dónde sacarla; con la clave el audio va a generateContent y vuelve el texto', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'gemini' } } })).status).toBe(200)
    expect(eleccionTranscripcion(b.servicios).falta).toMatch(/clave de Gemini.*aistudio/)
    await conClave(b)
    const vistos = geminiFalso(() => ({ status: 200, json: { candidates: [{ content: { parts: [{ text: ' hola   desde Gemini ' }] } }] } }))
    const e = eleccionTranscripcion(b.servicios)
    expect(e).toMatchObject({ motor: 'gemini', op: { proveedor: 'gemini', modelo: 'gemini-3.5-flash-lite', clave: 'AIzaPRUEBA123456' } })
    expect(await audioDe(b.servicios)!.texto(wavSilencio(1))).toBe('hola desde Gemini')
    expect(vistos[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(vistos[0]!.clave).toBe('AIzaPRUEBA123456')
    const partes = vistos[0]!.cuerpo.contents[0].parts
    expect(partes[0].text).toMatch(/palabra por palabra.*español/)
    expect(partes[1].inlineData.mimeType).toBe('audio/wav')
    expect(Buffer.from(partes[1].inlineData.data, 'base64').subarray(0, 4).toString()).toBe('RIFF')
    // la API nunca devuelve la clave
    const g = await llamar(b, 'GET', '/api/voz')
    expect(g.obj).toMatchObject({ gemini: { clave: { nombre: 'gemini', hay: true } }, transcripcion: { motor: 'gemini' } })
    expect(JSON.stringify(g.obj)).not.toContain('AIzaPRUEBA')
  })

  test('con silencio, «[sin voz]» es nada (422), y «Probar» con silencio anda', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    await conClave(b)
    await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'gemini' } } })
    geminiFalso(() => ({ status: 200, json: { candidates: [{ content: { parts: [{ text: '[sin voz]' }] } }] } }))
    await expect(audioDe(b.servicios)!.texto(wavSilencio(1))).rejects.toMatchObject({ status: 422 })
    expect((await llamar(b, 'POST', '/api/voz/probar', {})).obj).toMatchObject({ ok: true })
  })

  test('una clave mala dice que la revises; OpenAI sigue igual al lado', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    geminiFalso(() => ({ status: 400, json: { error: { message: 'API key not valid. Please pass a valid API key.' } } }))
    const p = await llamar(b, 'POST', '/api/voz/probar', { motor: 'gemini', clave: 'AIzaMALA' })
    expect(p.obj).toMatchObject({ ok: false })
    expect(String(p.obj.mensaje)).toMatch(/Gemini respondió 400.*revisala/)
    // un modelo de OpenAI guardado no se le pasa a Gemini
    await conClave(b)
    await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'gemini', modelo: 'gpt-4o-mini-transcribe' } } })
    expect(eleccionTranscripcion(b.servicios).op?.modelo).toBe('gemini-3.5-flash-lite')
    await llamar(b, 'POST', '/api/secretos', { nombre: 'openai', servicio: 'openai', campos: { token: 'sk-PRUEBA-123456' } })
    await llamar(b, 'PUT', '/api/preferencias', { voz: { transcripcion: { motor: 'openai', modelo: '' } } })
    expect(eleccionTranscripcion(b.servicios).op).toMatchObject({ url: 'https://api.openai.com/v1', clave: 'sk-PRUEBA-123456' })
  })

  test('los mime de los audios que llegan', () => {
    expect(mimeAudioGemini('audio/ogg; codecs=opus')).toBe('audio/ogg')
    expect(mimeAudioGemini('audio/mpeg')).toBe('audio/mp3')
    expect(mimeAudioGemini('audio/mp4')).toBe('audio/aac')
    expect(mimeAudioGemini('audio/x-wav')).toBe('audio/wav')
  })
})

describe('Gemini: voz hablada', () => {
  test('pide WAV por Interactions con la voz y el estilo; si llega PCM le pone la cabecera', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    await conClave(b)
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { habla: { motor: 'gemini', voz: 'Aoede', instrucciones: 'Con acento porteño.' } } })).status).toBe(200)
    expect(eleccionHabla(b.servicios).op).toMatchObject({ proveedor: 'gemini', modelo: 'gemini-3.8-flash-tts', voz: 'Aoede', instrucciones: 'Con acento porteño.' })
    const pcm = Buffer.alloc(4800)
    const vistos = geminiFalso(() => ({ status: 200, json: { steps: [{ type: 'model_output', content: [{ type: 'audio', data: pcm.toString('base64'), mime_type: 'audio/l16;rate=24000' }] }] } }))
    const r = await llamar(b, 'POST', '/api/voz/hablar', { texto: 'Hola, ¿cómo andás?' })
    expect(r.status).toBe(200)
    expect(r.obj.mime).toBe('audio/wav')
    expect(leerWav(Buffer.from(r.obj.audio, 'base64'))).toMatchObject({ frecuencia: 24000, canales: 1 })
    expect(vistos[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(vistos[0]!.cuerpo).toMatchObject({
      model: 'gemini-3.8-flash-tts', response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice: 'Aoede' }] },
      input: [{ type: 'user_input', content: [{ type: 'text', text: 'Hola, ¿cómo andás?', annotations: [{ type: 'speech_metadata', style: 'Con acento porteño.' }] }] }],
    })
  })

  test('una voz o un modelo que no son de Gemini se cambian por los de por defecto', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    await conClave(b)
    await llamar(b, 'PUT', '/api/preferencias', { voz: { habla: { motor: 'gemini', voz: 'coral', modelo: 'gpt-4o-mini-tts' } } })
    expect(eleccionHabla(b.servicios).op).toMatchObject({ voz: 'Kore', modelo: 'gemini-3.8-flash-tts' })
  })

  test('el audio de Interactions: el último, WAV tal cual o PCM con cabecera', () => {
    const wav = wavDePcm(Buffer.alloc(32), 24000)
    expect(audioDeInteraccion({ steps: [{ content: [{ type: 'audio', data: wav.toString('base64') }] }] }).audio.equals(wav)).toBe(true)
    expect(leerWav(audioDeInteraccion({ steps: [{ content: [{ type: 'audio', data: Buffer.alloc(32).toString('base64'), mime_type: 'audio/l16;rate=16000' }] }] }).audio)).toMatchObject({ frecuencia: 16000 })
    expect(() => audioDeInteraccion({ steps: [] })).toThrow(/no devolvió audio/)
    expect(frecuenciaDeMime('audio/pcm')).toBe(24000)
  })
})

describe('Gemini: llamada en vivo', () => {
  test('el token efímero lleva la sesión fija adentro; al navegador va el token, nunca la clave', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    expect((await llamar(b, 'PUT', '/api/preferencias', { voz: { vivo: { motor: 'gemini', voz: 'Leda', instrucciones: 'Hablá con acento cordobés.' } } })).status).toBe(200)
    expect(eleccionVivo(b.servicios).falta).toMatch(/clave de Gemini/)
    expect((await llamar(b, 'POST', '/api/voz/gemini', { agente: 'ana' })).status).toBe(503)
    await conClave(b)
    const vistos = geminiFalso(() => ({ status: 200, json: { name: 'auth_tokens/EFIMERO' } }))
    const r = await llamar(b, 'POST', '/api/voz/gemini', { agente: 'ana' })
    expect(r.status).toBe(200)
    expect(r.obj).toMatchObject({ token: 'auth_tokens/EFIMERO', modelo: 'gemini-4-live', voz: 'Leda', url: expect.stringMatching(/^wss:\/\/generativelanguage\.googleapis\.com\/ws\/.*BidiGenerateContentConstrained$/) })
    expect(JSON.stringify(r.obj)).not.toContain('AIzaPRUEBA')
    expect(r.obj.saludo).toMatch(/^Acabás de atender la llamada\. Saludá/)
    expect(vistos[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/auth_tokens')
    expect(vistos[0]!.clave).toBe('AIzaPRUEBA123456')
    const c = vistos[0]!.cuerpo
    expect(c.uses).toBe(1)
    expect(Date.parse(c.expireTime) - Date.now()).toBeGreaterThan(25 * 60_000)
    const setup = c.bidiGenerateContentSetup
    expect(setup).toEqual(r.obj.setup)
    expect(setup).toMatchObject({
      model: 'models/gemini-4-live',
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Leda' } } } },
      inputAudioTranscription: {}, contextWindowCompression: { slidingWindow: {} }, sessionResumption: {},
    })
    expect(setup.tools[0].functionDeclarations[0]).toMatchObject({ name: 'trabajar_en_la_oficina', behavior: 'NON_BLOCKING' })
    expect(setup.systemInstruction.parts[0].text).toContain('Hablá con acento cordobés.')
    // reconectar: con el handle de la sesión
    const re = await llamar(b, 'POST', '/api/voz/gemini', { agente: 'ana', handle: 'h-123' })
    expect(vistos[1]!.cuerpo.bidiGenerateContentSetup.sessionResumption).toEqual({ handle: 'h-123' })
    expect(re.obj.saludo).toBeUndefined()   // al reconectar no vuelve a saludar
    expect((await llamar(b, 'POST', '/api/voz/gemini', { agente: 'ana', handle: 'con espacio' })).status).toBe(400)
    // con otra forma elegida no se abre
    await llamar(b, 'PUT', '/api/preferencias', { voz: { vivo: { motor: 'live' } } })
    const otra = await llamar(b, 'POST', '/api/voz/gemini', { agente: 'ana' })
    expect(otra.status).toBe(409)
    expect(String(otra.obj.error)).toMatch(/con Gemini no está elegida.*GPT-Live/)
  })

  test('probar: el modelo con la clave; la prueba de la llamada saluda sin herramienta', async () => {
    const { b } = preparar()
    await oficina(b, ['ana'])
    const vistos = geminiFalso((url) => (url.includes('/auth_tokens') ? { status: 200, json: { name: 'auth_tokens/P' } } : { status: 200, json: { name: 'models/gemini-4-live' } }))
    const p = await llamar(b, 'POST', '/api/voz/probar', { voz: 'vivo', motor: 'gemini', clave: 'AIzaPANTALLA' })
    expect(p.obj).toMatchObject({ ok: true, mensaje: expect.stringMatching(/gemini-4-live/) })
    expect(vistos[0]).toMatchObject({ url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-live', clave: 'AIzaPANTALLA' })
    await conClave(b)
    const r = await llamar(b, 'POST', '/api/voz/gemini', { prueba: { modelo: 'gemini-3.8-live', voz: 'Puck' } })
    expect(r.status).toBe(200)
    expect(r.obj.saludo).toMatch(/Saludá/)
    expect(r.obj.setup).toMatchObject({ model: 'models/gemini-3.8-live' })
    expect(r.obj.setup.tools).toBeUndefined()
  })

  test('las instrucciones: es la secretaria, usa la herramienta y sabe qué son los avisos de la oficina', () => {
    const t = instruccionesGemini('Clara', 'Ana', 'Hablá con acento cordobés.')
    expect(t).toContain('Sos Clara, la secretaria de Ana')
    expect(t).toContain('trabajar_en_la_oficina')
    expect(t).toContain('[Aviso de la oficina]')
    expect(setupVivoGemini({ modelo: 'm', voz: 'v' }, 'x', false).tools).toBeUndefined()
  })
})
