// Transcripción en un servidor de voz aparte (Docker): en vez de cargar Whisper en cada oficina, se le manda el audio a un
// servidor con la API de OpenAI (`POST <HQ_VOZ_URL>/v1/audio/transcriptions`, multipart). La hablan whisper.cpp (`whisper-server`),
// mlx-whisper, LM Studio, faster-whisper-server, LocalAI… Así N oficinas comparten un solo modelo, que puede correr nativo en la
// compu anfitriona (con su GPU) y no dentro de un contenedor. Con `proveedor: 'gemini'` lo mismo va a Gemini (voz-gemini.ts).
import { hablarGemini, transcribirGemini } from './voz-gemini.js'

export type OpcionesVozRemota = {
  /** `gemini`: la API de Gemini en vez de una con la API de OpenAI (`url` es su base y `clave`, la de AI Studio). */
  proveedor?: 'gemini'
  /** Base del servidor, p. ej. `http://host.docker.internal:8080` (con o sin `/v1`). */
  url: string
  /** Nombre del modelo que pide el servidor (muchos lo ignoran). */
  modelo?: string
  /** Clave del servidor, si pide una (se manda como Bearer). */
  clave?: string
  /** `es`, `en`… o undefined para que el servidor lo detecte. */
  idioma?: string
  /** Milisegundos máximos por audio. */
  tiempoMax?: number
}

/** La URL completa del endpoint de transcripción, venga la base con `/v1`, sin ella o ya completa. */
export function urlTranscripcion(base: string): string {
  const b = base.trim().replace(/\/+$/, '')
  if (/\/audio\/transcriptions$/.test(b)) return b
  return (/\/v1$/.test(b) ? b : b + '/v1') + '/audio/transcriptions'
}

/** El idioma de la app (el nombre de Whisper: «spanish», o «auto») al código ISO que pide la API; undefined = que lo detecte. */
export function codigoIdioma(idioma: string | undefined): string | undefined {
  const i = (idioma ?? '').trim().toLowerCase()
  if (i === '' || i === 'auto') return undefined
  const mapa: Record<string, string> = { spanish: 'es', english: 'en', portuguese: 'pt', french: 'fr', italian: 'it', german: 'de' }
  return mapa[i] ?? i
}

const extension = (mime: string) => (/wav/i.test(mime) ? 'wav' : /ogg|opus/i.test(mime) ? 'ogg' : /mp4|m4a|aac/i.test(mime) ? 'm4a' : /mpeg|mp3/i.test(mime) ? 'mp3' : 'wav')

/** Manda un audio y devuelve el texto. Rechaza con un mensaje que la persona pueda leer. */
export async function transcribirRemoto(op: OpcionesVozRemota, datos: Buffer, mime: string): Promise<string> {
  if (op.proveedor === 'gemini') {
    return transcribirGemini({ url: op.url, modelo: op.modelo ?? '', clave: op.clave ?? '', tiempoMax: op.tiempoMax ?? 5 * 60_000 }, datos, mime, codigoIdioma(op.idioma))
  }
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(datos)], { type: mime }), `audio.${extension(mime)}`)
  form.append('model', op.modelo || 'whisper-1')
  form.append('response_format', 'json')
  const idioma = codigoIdioma(op.idioma)
  if (idioma) form.append('language', idioma)
  let r: Response
  try {
    r = await fetch(urlTranscripcion(op.url), {
      method: 'POST', body: form, headers: op.clave ? { Authorization: `Bearer ${op.clave}` } : {},
      signal: AbortSignal.timeout(op.tiempoMax ?? 5 * 60_000),
    })
  } catch (e) {
    const causa = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)
    throw new Error(`No pude conectar con el servidor de voz (${op.url}): ${causa}`)
  }
  if (!r.ok) throw new Error(`El servidor de voz respondió ${r.status}${r.status === 401 || r.status === 403 ? ' (revisá la clave en Ajustes › Voz)' : ''}.`)
  let j: unknown
  try { j = await r.json() } catch { throw new Error('El servidor de voz no devolvió un JSON.') }
  const texto = (j as { text?: unknown } | null)?.text
  if (typeof texto !== 'string') throw new Error('El servidor de voz no devolvió el texto.')
  return texto.replace(/\s+/g, ' ').trim()
}

// MARK: - voz hablada (texto → voz)

/** Para hablar: la base del servidor (OpenAI, Kokoro-FastAPI, LocalAI… o Gemini), el modelo, la voz y la clave.
  *  `formato`: mp3 (lo de siempre) o wav (el charm, que no decodifica mp3). Gemini contesta siempre en WAV. */
export type OpcionesHablaRemota = { proveedor?: 'gemini'; url: string; modelo?: string; voz?: string; instrucciones?: string; clave?: string; tiempoMax?: number; formato?: 'mp3' | 'wav' }

/** La URL completa del endpoint de voz hablada, venga la base con `/v1`, sin ella o ya completa. */
export function urlHabla(base: string): string {
  const b = base.trim().replace(/\/+$/, '')
  if (/\/audio\/speech$/.test(b)) return b
  return (/\/v1$/.test(b) ? b : b + '/v1') + '/audio/speech'
}

/** Pasa un texto a voz (MP3, o WAV con `formato`). Rechaza con un mensaje que la persona pueda leer. */
export async function hablarRemoto(op: OpcionesHablaRemota, texto: string): Promise<{ audio: Buffer; mime: string }> {
  if (op.proveedor === 'gemini') {
    return hablarGemini({ url: op.url, modelo: op.modelo ?? '', clave: op.clave ?? '', voz: op.voz ?? '', estilo: op.instrucciones, tiempoMax: op.tiempoMax }, texto)
  }
  const cuerpo: Record<string, string> = { input: texto, response_format: op.formato ?? 'mp3' }
  if (op.modelo) cuerpo.model = op.modelo
  if (op.voz) cuerpo.voice = op.voz
  if (op.instrucciones) cuerpo.instructions = op.instrucciones
  let r: Response
  try {
    r = await fetch(urlHabla(op.url), {
      method: 'POST', body: JSON.stringify(cuerpo),
      headers: { 'Content-Type': 'application/json', ...(op.clave ? { Authorization: `Bearer ${op.clave}` } : {}) },
      signal: AbortSignal.timeout(op.tiempoMax ?? 60_000),
    })
  } catch (e) {
    const causa = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)
    throw new Error(`No pude conectar con el servidor de voz (${op.url}): ${causa}`)
  }
  if (!r.ok) {
    // el detalle del error (OpenAI dice qué modelo o voz no existe), corto y sin saltos de línea
    let detalle = ''
    try { const j = (await r.json()) as { error?: { message?: unknown } | string; detail?: unknown }; const m = typeof j.error === 'string' ? j.error : j.error?.message ?? j.detail; if (typeof m === 'string') detalle = ': ' + m.replace(/\s+/g, ' ').slice(0, 200) } catch {}
    throw new Error(`El servidor de voz respondió ${r.status}${r.status === 401 || r.status === 403 ? ' (revisá la clave en Ajustes › Voz)' : ''}${detalle}.`)
  }
  const audio = Buffer.from(await r.arrayBuffer())
  if (audio.length === 0) throw new Error('El servidor de voz no devolvió audio.')
  return { audio, mime: (r.headers.get('content-type') ?? 'audio/mpeg').split(';')[0]!.trim() || 'audio/mpeg' }
}

/** Las voces que ofrece un servidor (Kokoro-FastAPI y otros publican `GET /v1/audio/voices`). undefined si no dice cuáles. */
export async function vocesRemotas(base: string, clave?: string): Promise<string[] | undefined> {
  const url = urlHabla(base).replace(/\/speech$/, '/voices')
  try {
    const r = await fetch(url, { headers: clave ? { Authorization: `Bearer ${clave}` } : {}, signal: AbortSignal.timeout(5000) })
    if (!r.ok) return undefined
    const j = (await r.json()) as unknown
    const lista = Array.isArray(j) ? j : (j as { voices?: unknown; data?: unknown } | null)?.voices ?? (j as { data?: unknown } | null)?.data
    if (!Array.isArray(lista)) return undefined
    const nombres = lista.map((v) => (typeof v === 'string' ? v : (v as { id?: unknown; name?: unknown } | null)?.id ?? (v as { name?: unknown } | null)?.name))
      .filter((v): v is string => typeof v === 'string' && /^[A-Za-z0-9._+-]{1,60}$/.test(v))
    return nombres.length ? [...new Set(nombres)].slice(0, 300) : undefined
  } catch {
    return undefined
  }
}
