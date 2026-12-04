// Voz de la app (Ajustes › Voz): qué motor hace cada voz. Cada una se elige POR SEPARADO, así una puede correr en la compu (o en un
// servidor local) y la otra en OpenAI:
//   - transcripción (voz → texto): `local` (Whisper en esta compu), `openai` o `servidor` (uno propio con la API de OpenAI:
//     whisper.cpp, LM Studio, faster-whisper-server…).
//   - habla (texto → voz, para el modo conversación con la secretaría): `apagada`, `openai` o `servidor` (Kokoro-FastAPI, LocalAI…).
//
//   GET  /api/voz         → {transcripcion: {motor, url, modelo, secreto, efectiva, clave, openai}, habla: {…, voz}}
//   POST /api/voz/probar  {voz?: transcripcion|habla, motor?, clave?, url?, modelo?, voz?} → {ok, mensaje, ms?, audio?, mime?}
//                         Prueba lo que la persona tiene en pantalla (sin guardarlo); sin esos campos, lo guardado. La
//                         transcripción manda un segundo de silencio; el habla devuelve un saludo corto en `audio` (base64).
//   GET  /api/voz/voces   ?url= → {voces, libre?}: las voces de OpenAI, o las que publica ese servidor (libre: no dice cuáles)
//   POST /api/voz/hablar  {texto} → {audio (base64), mime}: una frase en voz (el modo conversación pide de a una)
//
// Lo que se elige se guarda con `PUT /api/preferencias` {voz: {transcripcion?, habla?}}. La clave no pasa por acá: es un secreto
// de Ajustes › Secretos (el primer campo del secreto `secreto`); este módulo la lee para llamar y nunca la devuelve.
import { instruccionesHablaOpenAI, modeloHablaOpenAI, modeloTranscripcionOpenAI, urlOpenAI, vocesOpenAI, vozHablaOpenAI, type MotorHabla, type MotorVoz } from './config.js'
import { sanear } from './consultas.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, objeto, objetoOpcional, type Obj } from './json.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { secretosDe } from './secretos.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { hablarRemoto, transcribirRemoto, vocesRemotas, type OpcionesHablaRemota, type OpcionesVozRemota } from './voz-remota.js'

/** Lo que la persona tiene en pantalla sin guardar (solo para «Probar»). */
export type SobreVoz = { motor?: string; clave?: string; url?: string; modelo?: string; voz?: string; instrucciones?: string }

/** Qué motor quedó para la transcripción, y cómo llamarlo. */
export type EleccionVoz = {
  /** Lo que de verdad se usa: `local` (Whisper en la compu), `openai` o `servidor`. */
  motor: MotorVoz
  /** `ajuste`: lo que eligió la persona; `entorno`: HQ_VOZ_URL (Docker o el panel) sin que haya elegido nada. */
  origen: 'ajuste' | 'entorno'
  /** Cómo llamar al motor remoto (undefined con `local` o si falta algo). */
  op?: OpcionesVozRemota
  /** Lo que falta para que ande, dicho para la persona. */
  falta?: string
}

/** Qué motor habla, y cómo llamarlo. */
export type EleccionHabla = { motor: MotorHabla; op?: OpcionesHablaRemota; falta?: string }

export const LimitesVoz = {
  /** Caracteres por frase en `/api/voz/hablar` (la interfaz parte la respuesta en frases). */
  maxTextoHabla: 1000,
}

/** La clave de un secreto de Ajustes › Secretos: su primer campo con valor. undefined si no hay o no se puede leer. */
export function claveDeSecreto(s: Servicios, nombre: string): string | undefined {
  const sv = secretosDe(s)
  const x = nombre ? sv?.almacen.get(nombre) : undefined
  if (!sv || !x) return undefined
  for (const c of x.campos) {
    const v = sv.almacen.valor(x, c.nombre)
    if (v) return v
  }
  return undefined
}

/** Lo guardado de una voz con lo que haya en pantalla encima (solo valores válidos). */
function conSobre<T extends { motor: string; url: string; modelo: string }>(p: T, motores: readonly string[], sobre?: SobreVoz): T {
  const r = { ...p }
  if (sobre?.motor && motores.includes(sobre.motor)) r.motor = sobre.motor as T['motor']
  if (typeof sobre?.url === 'string' && /^https?:\/\/[^\s]+$/.test(sobre.url.trim())) r.url = sobre.url.trim().replace(/\/+$/, '')
  if (typeof sobre?.modelo === 'string' && /^[A-Za-z0-9._:/@-]{0,120}$/.test(sobre.modelo.trim())) r.modelo = sobre.modelo.trim()
  return r
}

const faltaClaveOpenAI = (secreto: string) => secreto
  ? `Falta la clave de OpenAI: pegala en Ajustes › Voz (se guarda como el secreto «${secreto}»).`
  : 'Falta la clave de OpenAI: pegala en Ajustes › Voz.'

/** La clave de un servidor propio. Probando un servidor desde la pantalla, solo la que se escribió ahí (el secreto guardado puede
 *  ser el de OpenAI, y no se le manda a otro servidor); si no, la del secreto guardado, con un error si no existe. */
function claveServidor(s: Servicios, secreto: string, sobre?: SobreVoz): { clave?: string; falta?: string } {
  if (sobre?.motor === 'servidor') return { clave: sobre.clave }
  const clave = sobre?.clave || (secreto ? claveDeSecreto(s, secreto) : undefined)
  if (secreto && !clave && secretosDe(s)?.almacen.get(secreto) === undefined) {
    return { falta: `No encuentro el secreto «${secreto}» en Ajustes › Secretos. Cargalo, o dejá la clave vacía si el servidor no pide una.` }
  }
  return { clave }
}

/** Qué motor hace la transcripción ahora. `idioma`: el nombre de Whisper («spanish» o «auto») para el servidor remoto. */
export function eleccionTranscripcion(s: Servicios, idioma?: string, sobre?: SobreVoz): EleccionVoz {
  const p = conSobre(s.config.vozEfectiva.transcripcion, ['local', 'openai', 'servidor'], sobre)
  if (p.motor === 'local') {
    // sin elegir nada, HQ_VOZ_URL (Docker, o el panel que comparte un Whisper entre oficinas) sigue valiendo
    const url = (s.env.HQ_VOZ_URL ?? '').trim()
    if (!url) return { motor: 'local', origen: 'ajuste' }
    return { motor: 'servidor', origen: 'entorno', op: { url, modelo: s.env.HQ_VOZ_MODELO || undefined, clave: s.env.HQ_VOZ_CLAVE || undefined, idioma } }
  }
  if (p.motor === 'openai') {
    const clave = sobre?.clave || claveDeSecreto(s, p.secreto)
    if (!clave) return { motor: 'openai', origen: 'ajuste', falta: faltaClaveOpenAI(p.secreto) }
    return { motor: 'openai', origen: 'ajuste', op: { url: urlOpenAI, modelo: p.modelo || modeloTranscripcionOpenAI, clave, idioma } }
  }
  if (!p.url) return { motor: 'servidor', origen: 'ajuste', falta: 'Falta la dirección del servidor de voz (Ajustes › Voz).' }
  const c = claveServidor(s, p.secreto, sobre)
  if (c.falta) return { motor: 'servidor', origen: 'ajuste', falta: c.falta }
  return { motor: 'servidor', origen: 'ajuste', op: { url: p.url, modelo: p.modelo || undefined, clave: c.clave, idioma } }
}

/** Qué motor habla ahora (el modo conversación). */
export function eleccionHabla(s: Servicios, sobre?: SobreVoz): EleccionHabla {
  const p = conSobre(s.config.vozEfectiva.habla, ['apagada', 'openai', 'servidor'], sobre)
  if (typeof sobre?.voz === 'string' && /^[A-Za-z0-9._+-]{0,60}$/.test(sobre.voz.trim())) p.voz = sobre.voz.trim()
  if (typeof sobre?.instrucciones === 'string' && sobre.instrucciones.length <= 500) p.instrucciones = sobre.instrucciones.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  if (p.motor === 'apagada') return { motor: 'apagada', falta: 'La voz hablada está apagada: elegí con qué habla en Ajustes › Voz.' }
  if (p.motor === 'openai') {
    const clave = sobre?.clave || claveDeSecreto(s, p.secreto)
    if (!clave) return { motor: 'openai', falta: faltaClaveOpenAI(p.secreto) }
    const modelo = p.modelo || modeloHablaOpenAI
    // las instrucciones (acento, tono) solo las aceptan los modelos nuevos (gpt-4o-mini-tts…), no tts-1
    const instrucciones = /^gpt-/.test(modelo) ? p.instrucciones || instruccionesHablaOpenAI : undefined
    return { motor: 'openai', op: { url: urlOpenAI, modelo, voz: p.voz || vozHablaOpenAI, instrucciones, clave } }
  }
  if (!p.url) return { motor: 'servidor', falta: 'Falta la dirección del servidor de voz hablada (Ajustes › Voz).' }
  const c = claveServidor(s, p.secreto, sobre)
  if (c.falta) return { motor: 'servidor', falta: c.falta }
  return { motor: 'servidor', op: { url: p.url, modelo: p.modelo || undefined, voz: p.voz || undefined, clave: c.clave } }
}

/** Un WAV de silencio (PCM de 16 bits, 16 kHz, mono) para probar un motor sin mandar nada de la persona. */
export function wavSilencio(segundos = 1): Buffer {
  const datos = Math.round(16000 * segundos) * 2
  const b = Buffer.alloc(44 + datos)
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + datos, 4); b.write('WAVE', 8, 'ascii')
  b.write('fmt ', 12, 'ascii'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii'); b.writeUInt32LE(datos, 40)
  return b
}

/** Un error de un motor, dicho en Ajustes › Voz: quién contestó, sin mandar a la persona a la pantalla donde ya está. */
function mensajeError(err: unknown, openai: boolean): string {
  const m = err instanceof Error ? err.message : String(err)
  return (openai ? m.replace('No pude conectar con el servidor de voz', 'No pude conectar con OpenAI').replace('El servidor de voz', 'OpenAI') : m).replace(' en Ajustes › Voz', '')
}
const segundos = (ms: number) => `${Math.max(0.1, Math.round(ms / 100) / 10)} s`.replace('.', ',')

export class VozRouter implements SubRouter {
  constructor(private readonly s: Servicios) {}

  estado(): Obj {
    const v = this.s.config.vozEfectiva
    const sv = secretosDe(this.s)
    const clave = (nombre: string) => {
      const x = nombre ? sv?.almacen.get(nombre) : undefined
      return { nombre, hay: x !== undefined, legible: x !== undefined && !!sv?.almacen.legible(x) }
    }
    const t = eleccionTranscripcion(this.s)
    const h = eleccionHabla(this.s)
    return {
      transcripcion: {
        ...v.transcripcion,
        efectiva: { motor: t.motor, origen: t.origen, ...(t.op ? { url: t.op.url } : {}), ...(t.op?.modelo ? { modelo: t.op.modelo } : {}), ...(t.falta ? { falta: t.falta } : {}) },
        clave: clave(v.transcripcion.secreto),
        openai: { url: urlOpenAI, modelo: modeloTranscripcionOpenAI },
      },
      habla: {
        ...v.habla,
        efectiva: { motor: h.motor, ...(h.op ? { url: h.op.url } : {}), ...(h.op?.modelo ? { modelo: h.op.modelo } : {}), ...(h.op?.voz ? { voz: h.op.voz } : {}), ...(h.falta && h.motor !== 'apagada' ? { falta: h.falta } : {}) },
        clave: clave(v.habla.secreto),
        openai: { url: urlOpenAI, modelo: modeloHablaOpenAI, voz: vozHablaOpenAI, voces: vocesOpenAI, instrucciones: instruccionesHablaOpenAI },
      },
    }
  }

  async probarTranscripcion(sobre?: SobreVoz): Promise<Obj> {
    const e = eleccionTranscripcion(this.s, undefined, sobre)
    if (e.falta) return { ok: false, mensaje: e.falta }
    if (!e.op) return { ok: true, mensaje: 'Corre en esta compu, con Whisper. No hace falta probarlo.' }
    const t0 = Date.now()
    try {
      await transcribirRemoto({ ...e.op, tiempoMax: 30_000 }, wavSilencio(), 'audio/wav')
    } catch (err) {
      return { ok: false, mensaje: mensajeError(err, e.motor === 'openai') }
    }
    const ms = Date.now() - t0
    return { ok: true, mensaje: `Funciona (${e.motor === 'openai' ? 'OpenAI' : 'el servidor'} contestó en ${segundos(ms)}).`, ms }
  }

  async probarHabla(sobre?: SobreVoz): Promise<Obj> {
    const e = eleccionHabla(this.s, sobre)
    if (e.falta || !e.op) return { ok: false, mensaje: e.falta ?? 'La voz hablada está apagada.' }
    const t0 = Date.now()
    try {
      const r = await hablarRemoto({ ...e.op, tiempoMax: 30_000 }, 'Hola, ¿cómo andás? Así suena mi voz. Cuando quieras, contame qué necesitás.')
      const ms = Date.now() - t0
      return { ok: true, mensaje: `Funciona (${e.motor === 'openai' ? 'OpenAI' : 'el servidor'} contestó en ${segundos(ms)}).`, ms, audio: r.audio.toString('base64'), mime: r.mime }
    } catch (err) {
      return { ok: false, mensaje: mensajeError(err, e.motor === 'openai') }
    }
  }

  /** Una frase en voz, con lo guardado. 503 si la voz hablada no está lista. */
  async hablar(texto: string): Promise<Obj> {
    const e = eleccionHabla(this.s)
    if (e.falta || !e.op) throw new ErrorAPI(503, e.falta ?? 'La voz hablada está apagada.')
    try {
      const r = await hablarRemoto(e.op, texto)
      return { audio: r.audio.toString('base64'), mime: r.mime }
    } catch (err) {
      throw new ErrorAPI(503, 'No pude pasar el texto a voz: ' + (err instanceof Error ? err.message : String(err)).slice(0, 300))
    }
  }

  async handle(method: string, p: string, _q: Query, body?: Buffer) {
    if (p !== '/api/voz' && p !== '/api/voz/probar' && p !== '/api/voz/hablar' && p !== '/api/voz/voces') return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/voz') return method === 'GET' ? [200, this.estado()] : no405
      if (p === '/api/voz/voces') {
        // ?url=… : las de ese servidor (lo que está en pantalla); sin url, las de OpenAI
        if (method !== 'GET') return no405
        const url = typeof _q.url === 'string' ? _q.url.trim() : ''
        if (!url) return [200, { voces: vocesOpenAI }]
        if (!/^https?:\/\/[^\s]+$/.test(url)) throw new ErrorAPI(400, '«url» no sirve.')
        const voces = await vocesRemotas(url)
        return [200, voces ? { voces } : { voces: [], libre: true }]
      }
      if (method !== 'POST') return no405
      if (p === '/api/voz/hablar') {
        const b = objeto(body)
        const texto = typeof b.texto === 'string' ? sanear(b.texto).replace(/\s+/g, ' ').trim() : ''
        if (texto === '') throw new ErrorAPI(400, 'Falta «texto».')
        if (texto.length > LimitesVoz.maxTextoHabla) throw new ErrorAPI(400, `«texto» va de a una frase (hasta ${LimitesVoz.maxTextoHabla} caracteres).`)
        return [200, await this.hablar(texto)]
      }
      const b = objetoOpcional(body)
      const cual = b.voz ?? 'transcripcion'
      if (cual !== 'transcripcion' && cual !== 'habla') throw new ErrorAPI(400, '«voz» tiene que ser «transcripcion» o «habla».')
      const txt = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined)
      const sobre: SobreVoz = esObjeto(b) ? { motor: txt(b.motor), clave: txt(b.clave), url: txt(b.url), modelo: typeof b.modelo === 'string' ? b.modelo : undefined, voz: typeof b.voz_nombre === 'string' ? b.voz_nombre : undefined, instrucciones: typeof b.instrucciones === 'string' ? b.instrucciones : undefined } : {}
      return [200, cual === 'habla' ? await this.probarHabla(sobre) : await this.probarTranscripcion(sobre)]
    })
  }
}

registrarModulo('voz', 78, (s) => {
  s.router.registrarExtra(new VozRouter(s))
})
