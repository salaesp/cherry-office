// Voz de la app (Ajustes › Voz): qué motor hace cada voz. Cada una se elige POR SEPARADO (hoy solo la transcripción, voz → texto;
// la voz hablada, texto → voz, va a vivir al lado con la misma forma): `local` (en esta compu), `openai` (api.openai.com con la clave
// de la persona) o `servidor` (uno propio con la API de OpenAI: whisper.cpp, LM Studio, LocalAI…).
//
//   GET  /api/voz         → {transcripcion: {motor, url, modelo, secreto, efectiva: {motor, origen, url?, modelo?, falta?},
//                            clave: {nombre, hay, legible}, openai: {url, modelo}}}
//   POST /api/voz/probar  {voz?, motor?, clave?} → {ok, mensaje, ms?}: manda un segundo de silencio y mira que conteste. `motor` y `clave`
//                            (opcionales) prueban lo que la persona tiene en pantalla sin guardarlo; sin ellos, lo guardado
//
// Lo que se elige se guarda con `PUT /api/preferencias` {voz: {transcripcion: {...}}}. La clave no pasa por acá: es un secreto de
// Ajustes › Secretos (el primer campo del secreto `secreto`); este módulo la lee para llamar y nunca la devuelve.
import { modeloTranscripcionOpenAI, urlOpenAI, type MotorVoz } from './config.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, objetoOpcional, type Obj } from './json.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { secretosDe } from './secretos.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { transcribirRemoto, type OpcionesVozRemota } from './voz-remota.js'

/** Qué motor quedó para una voz, y cómo llamarlo. */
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

/** Qué motor hace la transcripción ahora. `idioma`: el nombre de Whisper («spanish» o «auto») para el servidor remoto. */
export function eleccionTranscripcion(s: Servicios, idioma?: string, sobre?: { motor?: MotorVoz; clave?: string }): EleccionVoz {
  // `sobre`: lo que la persona tiene en pantalla sin guardar (solo para probar)
  const p = { ...s.config.vozEfectiva.transcripcion, ...(sobre?.motor ? { motor: sobre.motor } : {}) }
  if (p.motor === 'local') {
    // sin elegir nada, HQ_VOZ_URL (Docker, o el panel que comparte un Whisper entre oficinas) sigue valiendo
    const url = (s.env.HQ_VOZ_URL ?? '').trim()
    if (!url) return { motor: 'local', origen: 'ajuste' }
    return { motor: 'servidor', origen: 'entorno', op: { url, modelo: s.env.HQ_VOZ_MODELO || undefined, clave: s.env.HQ_VOZ_CLAVE || undefined, idioma } }
  }
  if (p.motor === 'openai') {
    const clave = sobre?.clave || claveDeSecreto(s, p.secreto)
    if (!clave) {
      return { motor: 'openai', origen: 'ajuste', falta: p.secreto
        ? `Falta la clave de OpenAI: guardala en Ajustes › Secretos con el nombre «${p.secreto}».`
        : 'Falta la clave de OpenAI: elegí el secreto que la tiene en Ajustes › Voz.' }
    }
    return { motor: 'openai', origen: 'ajuste', op: { url: urlOpenAI, modelo: p.modelo || modeloTranscripcionOpenAI, clave, idioma } }
  }
  if (!p.url) return { motor: 'servidor', origen: 'ajuste', falta: 'Falta la dirección del servidor de voz (Ajustes › Voz).' }
  const clave = sobre?.clave || (p.secreto ? claveDeSecreto(s, p.secreto) : undefined)
  if (p.secreto && !clave && secretosDe(s)?.almacen.get(p.secreto) === undefined) {
    return { motor: 'servidor', origen: 'ajuste', falta: `No encuentro el secreto «${p.secreto}» en Ajustes › Secretos. Cargalo, o dejá la clave vacía si el servidor no pide una.` }
  }
  return { motor: 'servidor', origen: 'ajuste', op: { url: p.url, modelo: p.modelo || undefined, clave, idioma } }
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

export class VozRouter implements SubRouter {
  constructor(private readonly s: Servicios) {}

  estado(): Obj {
    const p = this.s.config.vozEfectiva.transcripcion
    const e = eleccionTranscripcion(this.s)
    const sv = secretosDe(this.s)
    const x = p.secreto ? sv?.almacen.get(p.secreto) : undefined
    return {
      transcripcion: {
        ...p,
        efectiva: { motor: e.motor, origen: e.origen, ...(e.op ? { url: e.op.url } : {}), ...(e.op?.modelo ? { modelo: e.op.modelo } : {}), ...(e.falta ? { falta: e.falta } : {}) },
        clave: { nombre: p.secreto, hay: x !== undefined, legible: x !== undefined && !!sv?.almacen.legible(x) },
        openai: { url: urlOpenAI, modelo: modeloTranscripcionOpenAI },
      },
    }
  }

  async probar(sobre?: { motor?: MotorVoz; clave?: string }): Promise<Obj> {
    const e = eleccionTranscripcion(this.s, undefined, sobre)
    if (e.falta) return { ok: false, mensaje: e.falta }
    if (!e.op) return { ok: true, mensaje: 'Corre en esta compu, con Whisper. No hace falta probarlo.' }
    const t0 = Date.now()
    try {
      await transcribirRemoto({ ...e.op, tiempoMax: 30_000 }, wavSilencio(), 'audio/wav')
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err)
      // en Ajustes › Voz: decir quién contestó, sin mandar a la persona a la pantalla donde ya está
      return { ok: false, mensaje: (e.motor === 'openai' ? m.replace('El servidor de voz', 'OpenAI').replace('No pude conectar con el servidor de voz', 'No pude conectar con OpenAI') : m).replace(' en Ajustes › Voz', '') }
    }
    return { ok: true, mensaje: `Funciona (${e.motor === 'openai' ? 'OpenAI' : 'el servidor'} contestó en ${Math.max(1, Math.round((Date.now() - t0) / 100) / 10)} s).`, ms: Date.now() - t0 }
  }

  async handle(method: string, p: string, _q: Query, body?: Buffer) {
    if (p !== '/api/voz' && p !== '/api/voz/probar') return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/voz') return method === 'GET' ? [200, this.estado()] : no405
      if (method !== 'POST') return no405
      const b = objetoOpcional(body)
      if (b && esObjeto(b) && b.voz !== undefined && b.voz !== 'transcripcion') throw new ErrorAPI(400, '«voz» tiene que ser «transcripcion».')
      const motor = b?.motor === 'local' || b?.motor === 'openai' || b?.motor === 'servidor' ? b.motor : undefined
      const clave = typeof b?.clave === 'string' && b.clave.trim() !== '' ? b.clave.trim() : undefined
      return [200, await this.probar({ motor, clave })]
    })
  }
}

registrarModulo('voz', 78, (s) => {
  s.router.registrarExtra(new VozRouter(s))
})
