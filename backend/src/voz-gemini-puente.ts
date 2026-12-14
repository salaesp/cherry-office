// El puente de voz en vivo con Gemini, en la oficina: para el charm (ESP32), que no habla con Google directo. El charm abre un
// WebSocket con la oficina y manda el audio del micrófono; la oficina lo pasa a Gemini Live con su clave (no sale de acá), le
// devuelve la voz y hace ella misma lo que pide la herramienta (voz-llamada.ts, lo mismo que la web y Android).
//
//   WebSocket /api/charm/vivo?sesion=<uuid>   (con el token del charm: `Authorization: Bearer`)
//     charm → oficina: binario = PCM de 16 bits, mono, 16 kHz (de a 20–100 ms). Texto: {"tipo":"colgar"}.
//     oficina → charm: binario = PCM de 16 bits, mono, 16 kHz (la voz; Gemini la manda a 24 kHz y acá se baja).
//                      Texto: {"tipo":"listo"} (ya podés hablar) · {"tipo":"interrumpida"} (vaciá lo que tengas por sonar: le
//                      hablaron encima) · {"tipo":"estado","estado":"escuchando|hablando|pensando"} · {"tipo":"oido","texto"}
//                      (lo que entendió que dijiste) · {"tipo":"dicho","texto"} (lo que dice ella) · {"tipo":"haciendo","texto"}
//                      (en qué anda la oficina con el pedido; "" cuando terminó) · {"tipo":"error","mensaje"} (y se cierra).
//   `audio=adpcm` (desde el charm 3.0.8): los binarios, en las dos direcciones, van en IMA ADPCM de corrido (4 bits por muestra,
//   la primera en los bits de abajo, firmware/charm/logica.h): 4 veces menos, porque sin comprimir la conexión del charm no daba
//   abasto. Con «interrumpida» el codificador de acá empieza de cero, y el decodificador del charm también.
//   `pronto=1` (desde el charm 3.1.5): «listo» sale apenas el charm se conecta con la oficina, sin esperar a Gemini; lo que se
//   dice mientras tanto se guarda (hasta 10 s) y se le pasa a Gemini cuando atiende, que avisa con {"tipo":"atendio"}. Si Gemini
//   no atiende llega el error de siempre (y el charm sigue por turnos, porque no hubo «atendio»).
//   `sesion`: la charla del charm (la misma de /api/charm/voz), para que lo que pidas quede ahí.
// La llamada tiene que estar puesta en Gemini (Ajustes › Voz › Llamada en vivo con Gemini): si no, se rechaza con 409.
// La conexión con Gemini dura ~10 minutos: con `goAway` se abre otra con el último `handle` y el charm no se entera.
import { randomUUID } from 'node:crypto'
import { instruccionesVivoOpenAI } from './config.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, type Obj } from './json.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { uuidValido } from './validar.js'
import { eleccionVivo, saludoLlamada } from './voz.js'
import { instruccionesGemini, MARCA_OFICINA, setupVivoGemini, wsGemini, type OpVivoGemini } from './voz-gemini-vivo.js'
import type { LlamadasVoz, MensajeLlamada } from './voz-llamada.js'
import type { ConexionWS } from './ws-mini.js'

/** De 24 kHz (Gemini) a 16 kHz (el charm), por interpolación lineal, sin cortes entre pedazos. */
export class Remuestreo {
  private pos = 0
  private ant = 0
  constructor(private readonly de: number, private readonly a: number) {}
  pasar(pcm: Buffer): Buffer {
    const n = pcm.length >> 1
    if (!n) return Buffer.alloc(0)
    const paso = this.de / this.a
    const salida: number[] = []
    // la muestra -1 es la última del pedazo anterior
    while (this.pos < n) {
      const i0 = Math.floor(this.pos), f = this.pos - i0
      const a = i0 === 0 ? this.ant : pcm.readInt16LE((i0 - 1) * 2)
      const b = pcm.readInt16LE(i0 * 2)
      salida.push(Math.round(a + (b - a) * f))
      this.pos += paso
    }
    this.pos -= n
    this.ant = pcm.readInt16LE((n - 1) * 2)
    const out = Buffer.alloc(salida.length * 2)
    for (let i = 0; i < salida.length; i++) out.writeInt16LE(salida[i]!, i * 2)
    return out
  }
}

const pasosAdpcm = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253,
  279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358,
  5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767]
const ajusteAdpcm = [-1, -1, -1, -1, 2, 4, 6, 8]

/** IMA ADPCM de corrido, por pedazos (guarda el estado): ADPCM → PCM de 16 bits. Igual que AdpcmDec del charm. */
export class AdpcmDec {
  private pred = 0
  private idx = 0
  pasar(datos: Buffer): Buffer {
    const out = Buffer.alloc(datos.length * 4)
    for (let i = 0; i < datos.length * 2; i++) {
      const nib = (datos[i >> 1]! >> ((i & 1) * 4)) & 15, p = pasosAdpcm[this.idx]!
      let dif = p >> 3
      if (nib & 4) dif += p
      if (nib & 2) dif += p >> 1
      if (nib & 1) dif += p >> 2
      this.pred = Math.max(-32768, Math.min(32767, this.pred + (nib & 8 ? -dif : dif)))
      this.idx = Math.max(0, Math.min(88, this.idx + ajusteAdpcm[nib & 7]!))
      out.writeInt16LE(this.pred, i * 2)
    }
    return out
  }
}

/** PCM de 16 bits → IMA ADPCM de corrido, por pedazos: guarda el estado y la muestra que sobra (cada byte lleva dos). Igual que
 *  Adpcm del charm. */
export class AdpcmEnc {
  private pred = 0
  private idx = 0
  private sobra: number | undefined
  private una(m: number): number {
    const p = pasosAdpcm[this.idx]!
    let d = m - this.pred, nib = 0
    if (d < 0) { nib = 8; d = -d }
    let dif = p >> 3
    if (d >= p) { nib |= 4; d -= p; dif += p }
    if (d >= p >> 1) { nib |= 2; d -= p >> 1; dif += p >> 1 }
    if (d >= p >> 2) { nib |= 1; dif += p >> 2 }
    this.pred = Math.max(-32768, Math.min(32767, this.pred + (nib & 8 ? -dif : dif)))
    this.idx = Math.max(0, Math.min(88, this.idx + ajusteAdpcm[nib & 7]!))
    return nib
  }
  pasar(pcm: Buffer): Buffer {
    const muestras: number[] = this.sobra === undefined ? [] : [this.sobra]
    for (let i = 0; i + 1 < pcm.length; i += 2) muestras.push(pcm.readInt16LE(i))
    this.sobra = muestras.length & 1 ? muestras.pop() : undefined
    const out = Buffer.alloc(muestras.length >> 1)
    for (let i = 0; i < muestras.length; i += 2) { const a = this.una(muestras[i]!); out[i >> 1] = a | (this.una(muestras[i + 1]!) << 4) }
    return out
  }
}

/** Los tiempos del puente (los tests los achican). */
export const TiemposPuente = {
  /** Tiempo para que Gemini confirme la sesión (cada intento; son dos). */
  conectar: 10_000,
  /** Entre el primer intento con Gemini y el segundo. */
  reintentar: 500,
  /** Después de lo último que se oyó de la persona, cuánto se la da por callada. */
  callada: 900,
  /** Cada cuánto se mira si ya se puede contarle algo de la oficina. */
  revisar: 400,
}

export type OpcionesPuente = {
  agente: string
  op: OpVivoGemini
  instrucciones: string
  /** Lo que dice apenas atiende (un hola con el nombre de quien llama), para que se note que conectó. */
  saludo?: string
  sesion?: string
  /** La base de los WebSocket de Gemini (los tests ponen uno propio). */
  ws?: string
  /** El audio con el charm va en ADPCM (`audio=adpcm`). */
  adpcm?: boolean
  /** «listo» apenas se conecta el charm, y lo que dice mientras Gemini atiende se guarda (`pronto=1`). */
  pronto?: boolean
}

/** Lo que se guarda de lo que dice la persona mientras Gemini todavía no atendió: 10 s de PCM a 16 kHz. */
const GUARDA_MAX = 16000 * 2 * 10

/** Una llamada del charm con Gemini Live, mientras dure su conexión con la oficina. */
export class PuenteGemini {
  private gemini?: WebSocket
  private handle = ''
  private cerrado = false
  private reconectando = false
  private readonly llamada = 'charm-' + randomUUID().replace(/-/g, '').slice(0, 20)
  private readonly porCerrar = new Map<string, string>()
  private pendientes = 0
  private desde = 0
  private esperando = false
  private generando = false
  private hablaHasta = 0
  private oidoEn = 0
  private porContar: string[] = []
  private porSaber: string[] = []
  private dicho = ''
  private revisar?: NodeJS.Timeout
  private remuestreo = new Remuestreo(24000, 16000)
  private deCharm = new AdpcmDec()
  private aCharm = new AdpcmEnc()
  private estado = ''
  private bytesCharm = 0
  private oidoTotal = 0
  private guardado: Buffer[] = []
  private guardadoBytes = 0

  constructor(private readonly s: Servicios, private readonly c: ConexionWS, private readonly o: OpcionesPuente) {}

  private get llamadas(): LlamadasVoz | undefined { return this.s.huecos.llamadasVoz as LlamadasVoz | undefined }

  /** Abre la conexión con Gemini y empieza a pasar audio. */
  arrancar() {
    this.c.alBinario = (b) => this.audioDelCharm(b)
    this.c.alTexto = (t) => {
      let m: unknown
      try { m = JSON.parse(t) } catch { return }
      if (esObjeto(m) && m.tipo === 'colgar') {
        // cómo anduvo el audio en el charm (desde la 3.0.5): lo grabado, lo mandado y lo que se perdió, en ms
        const n = (k: string) => (typeof m[k] === 'number' && Number.isFinite(m[k]) ? Math.round(m[k] as number) : undefined)
        if (n('grabado_ms') !== undefined) this.anotar(`el charm grabó ${n('grabado_ms')} ms, mandó ${n('mandado_ms')} ms, perdió ${n('perdido_ms')} ms; el envío más lento tardó ${n('envio_max_ms')} ms`)
        this.cerrar('colgó')
      }
    }
    this.c.alCerrar = (codigo) => this.cerrar(`el charm cortó, ${codigo ?? 'sin código'}`)
    this.revisar = setInterval(() => { this.soltarContexto(); this.ponerEstado() }, TiemposPuente.revisar)
    this.anotar('conectando con Gemini')
    const t0 = Date.now()
    if (this.o.pronto) this.evento({ tipo: 'listo', pronto: true })   // pronto: «atendio» viene después
    this.conectarConReintento().then(() => {
      this.anotar(`Gemini atendió en ${Date.now() - t0} ms${this.guardadoBytes ? `; le paso ${Math.round(this.guardadoBytes / 32)} ms que se dijeron mientras` : ''}`)
      if (this.cerrado) return
      this.evento({ tipo: this.o.pronto ? 'atendio' : 'listo' })
      // primero el saludo; si la persona ya habló mientras atendía, lo que se guardó lo interrumpe como cualquier charla
      if (this.o.saludo) this.enviar({ clientContent: { turns: [{ role: 'user', parts: [{ text: this.o.saludo }] }], turnComplete: true } })
      this.soltarGuardado()
      this.ponerEstado()
    }, (e) => this.fallar(e instanceof Error ? e.message : String(e)))
  }

  /** Gemini a veces no contesta o corta al abrir: un segundo intento, salvo que lo haya rechazado (la clave o el modelo). */
  private async conectarConReintento(): Promise<void> {
    try {
      await this.conectar()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (this.cerrado || (e as { rechazo?: boolean }).rechazo) throw e
      this.anotar(`el primer intento con Gemini no anduvo (${msg}); pruebo de nuevo`)
      await new Promise((r) => setTimeout(r, TiemposPuente.reintentar))
      if (this.cerrado) throw e
      await this.conectar()
    }
  }

  private evento(o: Obj) { if (!this.cerrado) this.c.enviarTexto(JSON.stringify(o)) }
  /** El registro de la oficina: por dónde va la llamada (si falla en el charm, ahí se ve en qué paso quedó). */
  private anotar(texto: string) { try { this.s.log?.info(`llamada del charm ${this.llamada}: ${texto}`) } catch { /* sin registro */ } }
  private fallar(mensaje: string) {
    if (this.cerrado) return
    this.anotar('error: ' + mensaje)
    this.evento({ tipo: 'error', mensaje })
    this.cerrar('error')
  }

  /** Cierra todo: la conexión con Gemini, con el charm y la llamada en la oficina (lo que la secretaria esté haciendo sigue). */
  cerrar(motivo = '') {
    if (this.cerrado) return
    this.cerrado = true
    this.anotar(`terminó${motivo ? ' (' + motivo + ')' : ''}; audio del charm: ${Math.round(this.bytesCharm / 32000)} s, oído: ${this.oidoTotal ? 'sí' : 'nada'}`)
    clearInterval(this.revisar)
    try { this.gemini?.close(1000) } catch { /* ya cerrada */ }
    try { this.llamadas?.colgar(this.llamada) } catch { /* nada */ }
    try { this.c.cerrar(1000, motivo) } catch { /* nada */ }
  }

  /** Una conexión nueva con Gemini (con el último `handle`, si hay): resuelve cuando confirmó la sesión. */
  private conectar(): Promise<void> {
    const setup = setupVivoGemini(this.o.op, this.o.instrucciones, true, this.handle || undefined)
    const url = `${this.o.ws ?? wsGemini}.BidiGenerateContent?key=${encodeURIComponent(this.o.op.clave)}`
    return new Promise((ok, mal) => {
      let listo = false
      let ws: WebSocket
      try { ws = new WebSocket(url) } catch (e) { mal(new Error(`No pude conectar con Gemini: ${e instanceof Error ? e.message : e}`)); return }
      ws.binaryType = 'arraybuffer'
      const t = setTimeout(() => { if (!listo) { try { ws.close() } catch { /* nada */ } mal(new Error('Gemini no contestó.')) } }, TiemposPuente.conectar)
      ws.onopen = () => ws.send(JSON.stringify({ setup }))
      ws.onmessage = (e) => {
        let m: unknown
        try { m = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data as ArrayBuffer).toString('utf8')) } catch { return }
        if (!esObjeto(m)) return
        if (!listo && m.setupComplete !== undefined) {
          listo = true
          clearTimeout(t)
          const vieja = this.gemini
          this.gemini = ws
          if (vieja && vieja !== ws) { try { vieja.close(1000) } catch { /* nada */ } }
          ok()
          return
        }
        if (listo && this.gemini === ws) this.mensaje(m)
      }
      ws.onerror = () => { /* llega también onclose */ }
      ws.onclose = (e) => {
        clearTimeout(t)
        if (!listo) {
          // 1007/1008: rechazó lo que se le pidió (la clave, el modelo): otro intento no cambia nada
          const err = Object.assign(new Error(`Gemini cortó la conexión${e.reason ? ': ' + e.reason : ''}.`), { rechazo: e.code === 1007 || e.code === 1008 })
          mal(err)
          return
        }
        // se cortó la que se estaba usando (y no por una reconexión): se intenta seguir con el handle
        if (this.gemini === ws && !this.cerrado) { this.anotar(`Gemini cortó (${e.code}${e.reason ? ': ' + e.reason.slice(0, 120) : ''})`); this.reconectar() }
      }
    })
  }

  private reconectar() {
    if (this.cerrado || this.reconectando) return
    if (!this.handle) { this.fallar('Se cortó la llamada con Gemini.'); return }
    this.reconectando = true
    this.conectar().then(() => { this.reconectando = false; this.soltarGuardado() }, () => { this.reconectando = false; this.fallar('Se cortó la llamada con Gemini.') })
  }

  private enviar(o: Obj) {
    const ws = this.gemini
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o))
  }

  private audioDelCharm(b: Buffer) {
    if (this.cerrado || b.length < 1 || b.length > 64_000) return
    const pcm = this.o.adpcm ? this.deCharm.pasar(b) : b.subarray(0, b.length & ~1)
    if (!pcm.length) return
    this.bytesCharm += pcm.length
    const ws = this.gemini
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      // Gemini todavía no atendió (o se está reconectando): se guarda lo último, y sale cuando atienda
      this.guardado.push(Buffer.from(pcm))
      this.guardadoBytes += pcm.length
      while (this.guardadoBytes > GUARDA_MAX && this.guardado.length > 1) this.guardadoBytes -= this.guardado.shift()!.length
      return
    }
    this.mandarAudio(pcm)
  }

  /** Lo que se dijo mientras Gemini no estaba, ahora que está. */
  private soltarGuardado() {
    const g = this.guardado
    this.guardado = []
    this.guardadoBytes = 0
    for (const pcm of g) this.mandarAudio(pcm)
  }

  private mandarAudio(pcm: Buffer) {
    this.enviar({ realtimeInput: { audio: { data: pcm.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } })
  }

  private hablando() { return Date.now() < this.hablaHasta }
  private callada() { return Date.now() - this.oidoEn > TiemposPuente.callada }

  private ponerEstado() {
    if (this.cerrado) return
    const e = this.hablando() ? 'hablando' : this.pendientes > 0 && this.callada() ? 'pensando' : 'escuchando'
    if (e !== this.estado) { this.estado = e; this.evento({ tipo: 'estado', estado: e }) }
  }

  /** Lo que manda Gemini. */
  mensaje(m: Obj) {
    const sc = esObjeto(m.serverContent) ? m.serverContent : undefined
    if (sc) {
      if (sc.interrupted) { this.hablaHasta = 0; this.remuestreo = new Remuestreo(24000, 16000); this.aCharm = new AdpcmEnc(); this.evento({ tipo: 'interrumpida' }) }
      if (sc.modelTurn) this.generando = true
      if (sc.turnComplete || sc.interrupted || sc.generationComplete) this.generando = false
      const oido = esObjeto(sc.inputTranscription) && typeof sc.inputTranscription.text === 'string' ? sc.inputTranscription.text : ''
      if (oido) { this.dicho += oido; this.oidoEn = Date.now(); this.oidoTotal += oido.length; this.evento({ tipo: 'oido', texto: oido }) }
      const dice = esObjeto(sc.outputTranscription) && typeof sc.outputTranscription.text === 'string' ? sc.outputTranscription.text : ''
      if (dice) this.evento({ tipo: 'dicho', texto: dice })
      const turno = esObjeto(sc.modelTurn) && Array.isArray(sc.modelTurn.parts) ? sc.modelTurn.parts.filter(esObjeto) : []
      for (const p of turno) {
        const d = esObjeto(p.inlineData) ? p.inlineData : undefined
        if (!d || typeof d.data !== 'string' || !d.data) continue
        const mime = typeof d.mimeType === 'string' ? d.mimeType : 'audio/pcm;rate=24000'
        if (!/^audio\//.test(mime)) continue
        const f = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000)
        let pcm: Buffer = Buffer.from(d.data, 'base64')
        if (f !== 16000) {
          if (f !== 24000) this.remuestreo = new Remuestreo(f, 16000)
          pcm = this.remuestreo.pasar(pcm)
        }
        if (!pcm.length) continue
        // lo que va a sonar en el charm: hasta cuándo está hablando
        this.hablaHasta = Math.max(this.hablaHasta, Date.now()) + (pcm.length / 2 / 16000) * 1000
        const sale = this.o.adpcm ? this.aCharm.pasar(pcm) : pcm
        if (sale.length) this.c.enviarBinario(sale)
      }
    }
    const tc = esObjeto(m.toolCall) && Array.isArray(m.toolCall.functionCalls) ? m.toolCall.functionCalls.filter(esObjeto) : []
    if (tc.length) this.anotar(`Gemini pide: ${tc.map((fc) => String(fc.name)).join(', ')}`)
    for (const fc of tc) this.herramienta(fc)
    if (esObjeto(m.toolCallCancellation) && Array.isArray(m.toolCallCancellation.ids)) for (const id of m.toolCallCancellation.ids) this.porCerrar.delete(String(id))
    const ru = esObjeto(m.sessionResumptionUpdate) ? m.sessionResumptionUpdate : undefined
    if (ru && ru.resumable === true && typeof ru.newHandle === 'string' && ru.newHandle) this.handle = ru.newHandle
    if (m.goAway !== undefined) this.reconectar()
    this.ponerEstado()
  }

  private responderHerramienta(id: string, nombre: string, respuesta: Obj) {
    this.enviar({ toolResponse: { functionResponses: [{ id, name: nombre, response: respuesta }] } })
  }

  /** La voz pidió algo a la oficina: el pedido es lo que dijo la persona desde el último (lo que arma la voz lo reescribe). */
  private herramienta(fc: Obj) {
    const id = typeof fc.id === 'string' ? fc.id : ''
    const nombre = typeof fc.name === 'string' ? fc.name : ''
    if (!id) return
    if (nombre !== 'trabajar_en_la_oficina') { this.responderHerramienta(id, nombre, { error: 'Esa herramienta no existe.' }); return }
    const args = esObjeto(fc.args) ? fc.args : {}
    const pedido = this.dicho.replace(/\s+/g, ' ').trim() || (typeof args.pedido === 'string' ? args.pedido.trim() : '')
    this.anotar(`pedido para la oficina (${this.dicho.trim() ? 'lo que se oyó' : 'lo que armó Gemini'}, ${pedido.length} letras)`)
    this.dicho = ''
    if (!pedido) { this.responderHerramienta(id, nombre, { error: 'Faltó el pedido: preguntale qué necesita.' }); return }
    const ll = this.llamadas
    if (!ll) { this.responderHerramienta(id, nombre, { error: 'La oficina no puede trabajar en esto ahora.' }); return }
    try {
      ll.pedido({ llamada: this.llamada, agente: this.o.agente, delegacion: id, pedido, ...(this.o.sesion ? { session: this.o.sesion } : {}) })
    } catch (e) {
      this.responderHerramienta(id, nombre, { error: 'No pude pasarle esto a la oficina: ' + (e instanceof Error ? e.message : String(e)) })
      return
    }
    this.porCerrar.set(id, nombre)
    this.pendientes++
    this.evento({ tipo: 'haciendo', texto: 'Se lo paso a la oficina' })
    void this.escucharOficina()
  }

  /** Lo que va mandando la oficina mientras trabaja (como en la web: GET /api/voz/llamada/esperar, acá directo). */
  private async escucharOficina() {
    const ll = this.llamadas
    if (this.esperando || !ll) return
    this.esperando = true
    try {
      while (!this.cerrado && this.pendientes > 0) {
        let r: Obj
        try { r = await ll.esperar(this.llamada, String(this.desde), 30_000) } catch { break }
        if (typeof r.ultimo === 'number') this.desde = r.ultimo
        for (const m of Array.isArray(r.mensajes) ? (r.mensajes as MensajeLlamada[]) : []) this.recibir(m)
      }
    } finally { this.esperando = false }
  }

  private recibir(m: MensajeLlamada) {
    if (this.cerrado) return
    if (m.fin) {
      this.pendientes = Math.max(0, this.pendientes - 1)
      this.anotar(`la oficina terminó (${/^Terminé\./.test(m.texto) ? 'con resultado' : 'sin poder'})`)
      if (!this.pendientes) this.evento({ tipo: 'haciendo', texto: '' })
      const ok = /^Terminé\./.test(m.texto)
      const salida = ok ? { lo_que_hiciste: m.texto.replace(/^Terminé\.\s*(Resultado:\s*)?/, '') } : { error: m.texto }
      const nombre = this.porCerrar.get(m.delegacion)
      this.porCerrar.delete(m.delegacion)
      // la llamada a la herramienta se canceló (la interrumpieron): el resultado va como aviso que cuenta
      if (nombre) this.responderHerramienta(m.delegacion, nombre, { ...salida, scheduling: 'WHEN_IDLE' })
      else this.contexto(ok ? salida.lo_que_hiciste! : m.texto, true)
    } else if (m.tipo === 'saber') {
      const ahora = /^Todavía trabajando en el pedido\. Ahora: (.*?)\.?$/.exec(m.texto)?.[1]
      if (ahora) this.evento({ tipo: 'haciendo', texto: (ahora.split('; ').pop() ?? ahora).slice(0, 80) })
      this.contexto(m.texto, false)
    }
    else this.contexto(m.texto, true)
    this.ponerEstado()
  }

  /** Algo de la oficina, en la conversación: `hablar` = que lo cuente; si no, solo lo sabe. Un `clientContent` corta lo que esté
   *  generando: espera a que nadie hable, y lo que solo tiene que saber se junta en uno. */
  private contexto(texto: string, hablar: boolean) {
    if (!texto) return
    if (hablar) this.porContar = [...this.porContar.filter((x) => !(/^Sigo con eso/.test(x) && /^Sigo con eso/.test(texto))), texto]
    else this.porSaber = [...this.porSaber, texto].slice(-4)
    this.soltarContexto()
  }

  private soltarContexto() {
    if (this.cerrado || (!this.porContar.length && !this.porSaber.length)) return
    if (this.generando || this.hablando() || !this.callada() || !this.gemini) return
    const hablar = this.porContar.length > 0
    const texto = [...this.porSaber, ...this.porContar].join(' ')
    this.porSaber = []
    this.porContar = []
    this.enviar({ clientContent: { turns: [{ role: 'user', parts: [{ text: `${MARCA_OFICINA} ${texto}${hablar ? ' Contalo en una frase corta.' : ''}` }] }], turnComplete: hablar } })
  }
}

/** Quién atiende el charm: la secretaría de la oficina abierta. */
function secretariaDe(s: Servicios): { id: string; nombre: string; duenio: string } | undefined {
  let act
  try { act = s.oficinas.requerirActiva() } catch { return undefined }
  const id = act.oficina.secretaria && typeof act.oficina.secretaria.agente === 'string' ? act.oficina.secretaria.agente : undefined
  const def = id ? act.oficina.agentes.find((a) => a.id === id) : undefined
  return id && def ? { id, nombre: def.nombre, duenio: act.oficina.duenio ?? '' } : undefined
}

registrarModulo('voz-gemini-puente', 84, (s) => {
  const abiertos = new Set<PuenteGemini>()
  s.alCerrar.push(() => { for (const p of abiertos) p.cerrar('la oficina se está cerrando') })
  s.router.registrarWebSocket('/api/charm/vivo', async (q) => {
    const sec = secretariaDe(s)
    if (!sec) throw new ErrorAPI(409, 'Nadie atiende la secretaría de la oficina.')
    const e = eleccionVivo(s)
    if (e.motor !== 'gemini') throw new ErrorAPI(409, 'Para hablar en vivo desde el charm, elegí «Llamada en vivo con Gemini» en Ajustes › Voz.')
    if (e.falta || !e.op) throw new ErrorAPI(503, e.falta ?? 'Falta la clave de Gemini (Ajustes › Voz).')
    const sesion = typeof q.sesion === 'string' && uuidValido(q.sesion) ? q.sesion.toLowerCase() : undefined
    if (q.sesion !== undefined && !sesion) throw new ErrorAPI(400, '«sesion» tiene que ser un UUID.')
    const estilo = s.config.vozEfectiva.vivo.instrucciones || instruccionesVivoOpenAI
    const op = e.op
    const ws = typeof s.env.HQ_GEMINI_WS === 'string' && /^wss?:\/\//.test(s.env.HQ_GEMINI_WS) ? s.env.HQ_GEMINI_WS : undefined
    return (c) => {
      const p = new PuenteGemini(s, c, { agente: sec.id, op, instrucciones: instruccionesGemini(sec.nombre, sec.duenio, estilo), saludo: saludoLlamada(sec.duenio), ...(sesion ? { sesion } : {}), ...(ws ? { ws } : {}), ...(q.audio === 'adpcm' ? { adpcm: true } : {}), ...(q.pronto === '1' ? { pronto: true } : {}) })
      abiertos.add(p)
      p.arrancar()
      const cerrar = c.alCerrar
      c.alCerrar = (codigo, motivo) => { abiertos.delete(p); cerrar?.(codigo, motivo) }
    }
  })
})
