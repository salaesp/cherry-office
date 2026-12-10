// Gemini (Google AI Studio) para las voces de la app, al lado de OpenAI y de un servidor propio (Ajustes › Voz):
//   - transcripción: `generateContent` de un modelo Flash con el audio adentro y el pedido de pasarlo a texto tal cual. No es
//     un transcriptor como Whisper: se le pide literal y que devuelva vacío si no hay voz (si no, con silencio inventa).
//   - voz hablada: un modelo TTS de Gemini por la API de Interactions; se pide WAV (24 kHz, mono).
//   - llamada en vivo: ver voz-gemini-vivo.ts.
// La clave va en el header `x-goog-api-key` y no sale nunca del servidor.
import { esObjeto } from './json.js'

/** Para llamar a Gemini: la base (`https://generativelanguage.googleapis.com`, o un servidor de prueba), el modelo y la clave. */
export type OpcionesGemini = { url: string; modelo: string; clave: string; tiempoMax?: number }

const causaDe = (e: unknown) => (e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e))

/** El mensaje de error de Gemini, corto, para la persona. */
function errorGemini(status: number, j: unknown): Error {
  const m = esObjeto(j) && esObjeto(j.error) && typeof j.error.message === 'string' ? ': ' + j.error.message.replace(/\s+/g, ' ').slice(0, 200) : ''
  const clave = status === 400 && /api key/i.test(m) ? ' (la clave no es válida: revisala en Ajustes › Voz)' : status === 401 || status === 403 ? ' (revisá la clave en Ajustes › Voz)' : ''
  return new Error(`Gemini respondió ${status}${clave}${m}`)
}

/** POST a `models/<modelo>:generateContent` → el JSON de la respuesta. */
async function generar(op: OpcionesGemini, cuerpo: unknown): Promise<Record<string, unknown>> {
  const url = `${op.url.replace(/\/+$/, '')}/v1beta/models/${encodeURIComponent(op.modelo)}:generateContent`
  let r: Response
  try {
    r = await fetch(url, {
      method: 'POST', body: JSON.stringify(cuerpo),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': op.clave },
      signal: AbortSignal.timeout(op.tiempoMax ?? 120_000),
    })
  } catch (e) {
    throw new Error(`No pude conectar con Gemini: ${causaDe(e)}`)
  }
  let j: unknown
  try { j = await r.json() } catch { j = undefined }
  if (!r.ok) throw errorGemini(r.status, j)
  if (!esObjeto(j)) throw new Error('Gemini no devolvió un JSON.')
  return j
}

/** Las partes de la primera respuesta. */
function partes(j: Record<string, unknown>): Record<string, unknown>[] {
  const c = Array.isArray(j.candidates) ? j.candidates[0] : undefined
  const content = esObjeto(c) && esObjeto(c.content) ? c.content : undefined
  return content && Array.isArray(content.parts) ? content.parts.filter(esObjeto) : []
}

/** El mime que entiende Gemini para cada audio que llega (WhatsApp manda ogg/opus; el micrófono y el charm, WAV). */
export function mimeAudioGemini(mime: string): string {
  const m = mime.split(';')[0]!.trim().toLowerCase()
  if (/wav/.test(m)) return 'audio/wav'
  if (/ogg|opus/.test(m)) return 'audio/ogg'
  if (/mpeg|mp3/.test(m)) return 'audio/mp3'
  if (/mp4|m4a|aac/.test(m)) return 'audio/aac'
  if (/flac/.test(m)) return 'audio/flac'
  if (/webm/.test(m)) return 'audio/webm'
  return m || 'audio/wav'
}

/** Lo que el modelo devuelve cuando no hay voz (se le pide esa marca para no confundir el silencio con texto). */
const SIN_VOZ = '[sin voz]'
const nombresIdioma: Record<string, string> = { es: 'español', en: 'inglés', pt: 'portugués', fr: 'francés', it: 'italiano', de: 'alemán' }

export function pedidoTranscripcion(idioma?: string): string {
  const en = idioma && nombresIdioma[idioma] ? ` Está en ${nombresIdioma[idioma]}.` : ''
  return `Transcribí este audio palabra por palabra, tal como se dice.${en} Devolvé solo el texto, sin comillas, sin aclaraciones, sin marcar quién habla y sin corregir ni resumir. Si no se escucha a nadie hablando, devolvé exactamente ${SIN_VOZ}.`
}

/** Audio → texto con Gemini. `idioma`: código ISO (es, en…) o undefined para que lo detecte. */
export async function transcribirGemini(op: OpcionesGemini, datos: Buffer, mime: string, idioma?: string): Promise<string> {
  // hasta 20 MB por pedido con el audio adentro: los audios de la app (60 s de WAV, notas de WhatsApp de hasta 16 MB) entran
  if (datos.length > 19 * 1024 * 1024) throw new Error('El audio es demasiado grande para Gemini (más de 19 MB).')
  const j = await generar(op, {
    contents: [{ role: 'user', parts: [{ text: pedidoTranscripcion(idioma) }, { inlineData: { mimeType: mimeAudioGemini(mime), data: datos.toString('base64') } }] }],
    generationConfig: { temperature: 0 },
  })
  const texto = partes(j).map((p) => (typeof p.text === 'string' ? p.text : '')).join(' ').replace(/\s+/g, ' ').trim()
  if (texto === SIN_VOZ || texto.replace(/[[\]().\s]/g, '').toLowerCase() === 'sinvoz') return ''
  return texto
}

/** Un WAV (PCM de 16 bits, mono) con estas muestras. */
export function wavDePcm(pcm: Buffer, frecuencia: number): Buffer {
  const b = Buffer.alloc(44)
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + pcm.length, 4); b.write('WAVE', 8, 'ascii')
  b.write('fmt ', 12, 'ascii'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(frecuencia, 24); b.writeUInt32LE(frecuencia * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii'); b.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([b, pcm])
}

/** La frecuencia de un mime de PCM de Gemini (`audio/L16;codec=pcm;rate=24000`); 24 kHz si no lo dice. */
export function frecuenciaDeMime(mime: string): number {
  const m = /rate=(\d+)/i.exec(mime)
  const f = m ? Number(m[1]) : 24000
  return f >= 8000 && f <= 48000 ? f : 24000
}

/** Texto → voz con Gemini (WAV), por la API de Interactions (la que usa la guía de voz de Gemini). `estilo`: cómo habla (acento,
 *  tono), que va como anotación de estilo y no se lee. */
export async function hablarGemini(op: OpcionesGemini & { voz: string; estilo?: string }, texto: string): Promise<{ audio: Buffer; mime: string }> {
  const parte: Record<string, unknown> = { type: 'text', text: texto }
  if (op.estilo) parte.annotations = [{ type: 'speech_metadata', style: op.estilo }]
  let r: Response
  try {
    r = await fetch(`${op.url.replace(/\/+$/, '')}/v1beta/interactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': op.clave },
      body: JSON.stringify({
        model: op.modelo,
        input: [{ type: 'user_input', content: [parte] }],
        response_format: { type: 'audio', mime_type: 'audio/wav' },
        generation_config: { speech_config: [{ voice: op.voz }] },
      }),
      signal: AbortSignal.timeout(op.tiempoMax ?? 60_000),
    })
  } catch (e) {
    throw new Error(`No pude conectar con Gemini: ${causaDe(e)}`)
  }
  let j: unknown
  try { j = await r.json() } catch { j = undefined }
  if (!r.ok) throw errorGemini(r.status, j)
  return audioDeInteraccion(j)
}

/** El último audio de la respuesta de Interactions (`steps[].content[]` con `type: audio`), como WAV. */
export function audioDeInteraccion(j: unknown): { audio: Buffer; mime: string } {
  let ultimo: Record<string, unknown> | undefined
  const pasos = esObjeto(j) && Array.isArray(j.steps) ? j.steps.filter(esObjeto) : []
  for (const p of pasos) {
    for (const c of Array.isArray(p.content) ? p.content.filter(esObjeto) : []) if (c.type === 'audio' && typeof c.data === 'string' && c.data) ultimo = c
  }
  if (!ultimo) throw new Error('Gemini no devolvió audio.')
  const audio = Buffer.from(ultimo.data as string, 'base64')
  const mime = typeof ultimo.mime_type === 'string' ? ultimo.mime_type : typeof ultimo.mimeType === 'string' ? ultimo.mimeType : ''
  // pedido como WAV; si llega PCM pelado (audio/l16), se le pone la cabecera
  if (audio.subarray(0, 4).toString('ascii') === 'RIFF') return { audio, mime: 'audio/wav' }
  return { audio: wavDePcm(audio, frecuenciaDeMime(mime)), mime: 'audio/wav' }
}

/** «Probar» sin gastar: que la clave vea el modelo (`GET models/<modelo>`). */
export async function probarModeloGemini(op: OpcionesGemini): Promise<void> {
  let r: Response
  try {
    r = await fetch(`${op.url.replace(/\/+$/, '')}/v1beta/models/${encodeURIComponent(op.modelo)}`, { headers: { 'x-goog-api-key': op.clave }, signal: AbortSignal.timeout(20_000) })
  } catch (e) {
    throw new Error(`No pude conectar con Gemini: ${causaDe(e)}`)
  }
  if (r.ok) return
  let j: unknown
  try { j = await r.json() } catch { j = undefined }
  if (r.status === 404) throw new Error(`Tu clave de Gemini no tiene acceso a ${op.modelo}.`)
  throw errorGemini(r.status, j)
}
