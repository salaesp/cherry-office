// El charm (ESP32 con pantalla táctil y micrófonos; firmware/charm/): le habla a la secretaría de la oficina y muestra lo que te espera.
//   GET  /api/charm/estado            → {ok, secretaria: nombre | null}: para comprobar la conexión y mostrar con quién habla
//   GET  /api/charm/inicio?desde=<n>  → lo que muestra el charm (con `de=isla`, la isla de la app de escritorio: no cuenta como un charm despierto y suma `leer` y `ir`, ver `paraIsla`) (ver `inicio`): la hora de la oficina, la agenda de
//                                       hoy (tus tareas de Google Tasks y lo que queda del calendario, ver `agendaDeHoy`), lo que te espera (tarjetas), cuánto hay «Para recordar», los avisos nuevos desde el número
//                                       `desde`, si hay firmware más nuevo y qué está haciendo ella (`haciendo`: pensando, leyendo, escribiendo…, o el
//                                       globo de la herramienta si tiene uno propio: agenda, mensaje, plata, telefono, alcelu; ver ActividadRegistro.globo)
//   POST /api/charm/transcribir       → {texto}: el audio (WAV PCM 16 bits, o IMA ADPCM 16 kHz mono con ?formato=adpcm, el que llega
//                                       por Bluetooth) a texto. Es el primer paso de hablarle: el charm muestra lo que entendió
//   POST /api/charm/preguntar {texto, sesion, voz?, tarjeta?, accion?, archivo?}
//                                     → {reply, sino?, opciones?, hecho?, temporizador?, hechos?}: el segundo paso. Sin `tarjeta`, el texto va a la secretaría
//                                       en la charla `sesion` (como nota de voz si `voz`); `sino` dice si terminó con una pregunta de sí o
//                                       no (el charm ofrece los dos botones) y `opciones`, las que ofreció para elegir (para tocarlas).
//                                       Con `tarjeta`, el texto es la respuesta a esa tarjeta; con `archivo`, la pregunta es sobre ese archivo de la Biblioteca
//                                     Con `vivo: true` no espera: → {id}, y la respuesta se sigue con /api/charm/respuesta
//   GET  /api/charm/respuesta?id=<id> → {texto, haciendo?, globo?} mientras escribe (lo que lleva escrito, qué está haciendo y su globo, si tiene uno) y, al
//                                       terminar, {listo: true, reply, sino?} o {listo: true, error, status}
//   POST /api/charm/tarjeta {id, accion, texto?} → {ok}: un botón de una tarjeta (lo mismo que los botones de los avisos del celular)
//   GET  /api/charm/recordar          → {total, items: [{id, tema, hecho, de?}]}: «Para recordar», lo que se propone sumar a la memoria
//   POST /api/charm/recordar {id, accion: sumar|descartar} → {ok}
//   POST /api/charm/deshacer {id}     → {ok}: deshace una acción que la secretaría hizo al contestar (las `hechos` de preguntar)
//   GET  /api/charm/biblioteca        → {archivos: [{id, titulo, linea, cuando}]}: la Biblioteca, lo más nuevo primero
//   GET  /api/charm/archivo?id=<id>   → {tipo, cuando, titulo, resumen, datos: [{nombre, valor}]}: la ficha de un archivo
//   POST /api/charm/mandar {id}       → {ok, celus}: «Mandar al celu», un aviso a los teléfonos que abre el archivo en la oficina
//   POST /api/charm/hablar {texto}    → audio/wav (16 kHz mono): la respuesta en voz, con la voz de Ajustes › Voz. Con
//                                       ?formato=adpcm8: IMA ADPCM de 8 kHz (8 veces menos: lo que entra por el Bluetooth del celu)
//   GET  /api/charm/firmware          → el programa nuevo del charm (application/octet-stream), si se subió uno
//   GET  /api/charm/cara?color=1      → {ancho, alto, rgba, boca?}: la cara de la secretaría a color (20 × 20, 4 bytes por punto: rojo,
//                                       verde, azul y opacidad 0 o 255, por filas, en hexadecimal) y dónde va la boca cuando habla.
//                                       Sin ?color=1: {ancho, alto, bits}, en blanco y negro (el charm de e-paper)
//   POST /api/charm/voz?sesion=<uuid> → {texto, reply}: transcribir y preguntar de una vez (el charm de antes; también con JSON {wav, sesion})
// El dispositivo entra con su token de alcance «charm» (dispositivos.ts), que solo vale en /api/charm/*: no abre nada más de la oficina.
//   GET|PUT /api/charm-firmware       → subir el firmware desde Ajustes › Dispositivos (fuera de /api/charm/: un charm no puede)
//   POST /api/charm/bateria {charm, version, muestras, eventos?} → {ok, guardadas}: el registro de batería (charm-bateria.ts)
//   GET  /api/charm-bateria?horas=<n> (hasta un mes) → {charms}: el registro, el tiempo en cada estado, los eventos y cuánto dura (Ajustes › Dispositivos)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CaraPixel, firmaDe } from './charm-cara.js'
import { muestrasDe, RegistroBateria } from './charm-bateria.js'
import { ActividadRegistro } from './actividad.js'
import { audioDe, marcaNotaDeVoz } from './audio.js'
import { ErrorAPI } from './errores.js'
import { codificar, esObjeto, objeto, type Obj } from './json.js'
import type { AvisosPush, Mensaje } from './push.js'
import { atrapar, no404, no405, type Query, type RespuestaAPI, type Router, type SubRouter } from './router.js'
import { registrarModulo } from './servicios.js'
import { uuidValido } from './validar.js'
import { eleccionHabla, eleccionVivo } from './voz.js'
import { hablarRemoto } from './voz-remota.js'

/** El audio viaja en base64 en el JSON: 60 s de WAV 16 kHz mono son ~2 MB (~2,6 MB en base64). */
const maxCuerpoCharm = 4 * 1024 * 1024
/** Lo más que puede durar lo que se le dice al charm de una vez. */
export const maxSegundosCharm = 60
/** Lo más que se dice en voz de una respuesta (el resto queda escrito en la pantalla). */
const maxVoz = 700
/** Lo que llega al charm (sus avisos y «Te espera»): solo lo que pide una decisión, como el número rojo de la Bandeja. Las
 *  respuestas de los agentes van a su charla (en la oficina, «sin leer» en Equipo) y lo que es para leer no lo interrumpe. */
export const paraElCharm = (m: Mensaje) => m.canal !== 'avance' && m.canal !== 'respuestas'

/** Cuántas tarjetas manda como mucho (la pantalla las muestra de a una). */
const maxTarjetas = 12
/** Los avisos que guarda para el charm (los recoge al preguntar por `inicio`). */
const maxAvisos = 20, vidaAvisos = 6 * 3600_000
/** Un charm que no preguntó en este tiempo se da por apagado: no se le juntan avisos. */
const charmActivoMs = 30 * 60_000

/** Una tarjeta de «Para vos»: un aviso con botones. `contestar` es el botón que lleva lo que se dice (si se puede contestar hablando). */
export type TarjetaCharm = { id: string; rotulo: string; titulo: string; detalle: string; botones: { id: string; titulo: string; fuerte?: boolean }[]; contestar?: string }
export type AvisoCharm = { n: number; titulo: string; texto: string; tarjeta?: string; cuando: number; familia?: boolean }

export type DepsCharm = {
  /** La cara de la secretaría de ahora: en blanco y negro ({ancho, alto, bits}) o, con `color`, a color ({ancho, alto, rgba}); undefined si no hay. */
  cara: (color: boolean) => Obj | undefined
  /** WAV → texto (audio.ts). */
  transcribir: (wav: Buffer) => Promise<string>
  /** La secretaría de la oficina abierta: {id, nombre, avatar}; undefined si no hay oficina o nadie la atiende. */
  secretaria: () => { id: string; nombre: string; avatar?: Obj } | undefined
  /** POST /api/chat del núcleo → su respuesta (status, cuerpo JSON). */
  chat: (cuerpo: Obj) => Promise<{ status: number; json: Buffer }>
  /** Los avisos de la oficina (push.ts): lo que avisaría ahora y cómo se resuelve un botón. */
  avisos?: () => Pick<AvisosPush, 'actuales' | 'accion'> | undefined
  /** Texto → voz en WAV (cualquier frecuencia); se pasa a 16 kHz acá. */
  hablar?: (texto: string) => Promise<Buffer>
  /** GET /api/agenda del núcleo (agenda.ts). */
  agenda?: () => Promise<Obj | undefined>
  /** «Para recordar»: lo que se propone sumar a la memoria de las charlas (aprendizajes-charla.ts) y cómo se decide. */
  aprendizajes?: {
    pendientes: () => Promise<{ id: number; tema: string; hecho: string; nombre?: string }[]>
    decidir: (id: number, accion: 'sumar' | 'descartar') => Promise<void>
  }
  /** La Biblioteca (biblioteca.ts, GET /api/archivos): la lista y un archivo con su ficha. */
  biblioteca?: {
    lista: () => Promise<Obj[]>
    archivo: (slug: string) => Promise<Obj | undefined>
  }
  /** Manda un aviso a todos los teléfonos con avisos prendidos (push.ts) y dice a cuántos llegó. */
  alCelu?: (m: { titulo: string; texto: string; url: string; tag: string }) => Promise<number>
  /** Las acciones de una charla (GET /api/acciones?sid=, acciones.ts) y cómo se deshace una (las «hechas» en la llamada). */
  acciones?: {
    deCharla: (sesion: string) => Promise<{ id: number; resumen: string; estado: string; creada: string }[]>
    deshacer: (id: number) => Promise<void>
  }
  /** El registro de batería de los charms (charm-bateria.ts). */
  bateria?: Pick<RegistroBateria, 'guardar' | 'ver'>
  /** El firmware que se subió para los charms. */
  firmware?: { leer(): { version: string; datos: Buffer } | undefined; guardar(datos: Buffer): { version: string } }
  /** Lo que la secretaría lleva escrito en la charla `sesion` mientras contesta (GET /api/chat/vivo): sus pasos. */
  enVivo?: (agente: string, sesion: string) => Promise<Obj[] | undefined>
  /** ¿Está lista la llamada en vivo con Gemini (Ajustes › Voz)? El charm la usa en vez de la llamada por turnos. */
  vivo?: () => boolean
  /** Las charlas guardadas de un agente, la más reciente primero (GET /api/sesiones): `ts` en segundos. */
  sesiones?: (agente: string) => Promise<{ session: string; titulo: string; ts: number; n: number }[]>
  /** Los mensajes de una charla (GET /api/historial): `r` es 'u' (la persona) o 'a' (el agente). */
  historial?: (agente: string, sesion: string) => Promise<{ r: string; t: string; e?: boolean }[]>
  /** Qué está haciendo ahora la secretaría en la oficina (pensando, leyendo, escribiendo…, como en /api/actividad, o el globo de
   *  la herramienta: agenda, mensaje, plata…); undefined si nada.
   *  El charm le pone el mismo globo que la oficina. */
  haciendo?: () => string | undefined
  /** Ahora, en milisegundos (para probar). */
  ahora?: () => number
  /** La diferencia con UTC de la compu de la oficina, en minutos (para que el charm muestre la hora de acá). */
  zona?: () => number
}

/** Las respuestas en vivo que se guardan (por si el charm se pierde, vencen a los 10 minutos). */
const maxRespuestas = 8, vidaRespuesta = 10 * 60_000
type RespuestaEnCurso = { sesion: string; agente: string; desde: number; fin?: Obj }

/** Cuántas charlas muestra la lista del charm y cuántos intercambios trae de una. */
const maxCharlas = 6, maxIntercambios = 20
/** Lo que se manda de la agenda de hoy, de «Para recordar» y cuántas opciones como mucho. */
const maxAgenda = 12, maxRecordar = 10, maxOpciones = 4
/** Cuántos archivos de la Biblioteca, cuántos datos clave de uno y cuántas acciones hechas se mandan con una respuesta. */
const maxArchivos = 30, maxDatosArchivo = 3, maxHechos = 3
/** El id de un archivo de la Biblioteca (su slug). */
const slugValido = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9][a-z0-9._-]{0,120}$/i.test(x)

const binario = (datos: Buffer, tipo: string): RespuestaAPI => ({ status: 200, json: datos, tipo })

export class Charm implements SubRouter {
  private avisos: AvisoCharm[] = []
  private respuestas = new Map<string, RespuestaEnCurso>()
  private ultimaRespuesta = 0
  private ultimoAviso = 0
  private visto = 0

  constructor(private readonly d: DepsCharm) {}

  private ahora() { return this.d.ahora?.() ?? Date.now() }
  /** ¿Algún charm preguntó hace poco? (si no, no se le juntan avisos) */
  activo() { return this.visto > 0 && this.ahora() - this.visto < charmActivoMs }
  /** Lo que suena en el celular, también para el charm (canal extra de push.ts). */
  recibir(ms: Mensaje[]) {
    const ahora = this.ahora()
    for (const m of ms) {
      this.avisos.push({ n: ++this.ultimoAviso, titulo: recortar(m.titulo, 80), texto: recortar(paraPantalla(m.texto), 240), ...(m.botones?.length ? { tarjeta: m.tag } : {}), cuando: Math.floor(ahora / 1000), ...(m.familia ? { familia: true } : {}) })
    }
    this.avisos = this.avisos.filter((a) => ahora - a.cuando * 1000 < vidaAvisos).slice(-maxAvisos)
  }

  async handle(method: string, p: string, q: Query, body?: Buffer): Promise<RespuestaAPI | null> {
    if (p === '/api/charm-firmware') return this.subirFirmware(method, body)
    if (p === '/api/charm-bateria') return atrapar(async () => {
      if (method !== 'GET') return no405
      if (!this.d.bateria) return [503, { error: 'Esta oficina no guarda la batería del charm.' }]
      const horas = Math.min(744, Math.max(1, Number.parseInt(String(q.horas ?? '24'), 10) || 24))
      return [200, this.d.bateria.ver(horas)]
    })
    if (p !== '/api/charm' && !p.startsWith('/api/charm/')) return null
    if (p === '/api/charm/hablar' && method === 'POST') {
      try {
        const wav = await this.hablar(body)
        return q.formato === 'adpcm8' ? binario(wavAAdpcm8(wav), 'application/octet-stream') : binario(wav, 'audio/wav')
      } catch (e) { return atrapar(async () => { throw e }) }
    }
    if (p === '/api/charm/firmware' && method === 'GET') {
      const f = this.d.firmware?.leer()
      return f ? binario(f.datos, 'application/octet-stream') : { status: 404, json: codificar({ error: 'No hay firmware nuevo para el charm.' }) }
    }
    return atrapar(async () => {
      if (p === '/api/charm/estado') return method === 'GET' ? [200, { ok: true, secretaria: this.d.secretaria()?.nombre ?? null }] : no405
      if (p === '/api/charm/inicio') return method === 'GET' ? [200, await this.inicio(q)] : no405
      if (p === '/api/charm/transcribir') return method === 'POST' ? [200, { texto: await this.d.transcribir(this.audio(body, q)) }] : no405
      if (p === '/api/charm/preguntar') return method === 'POST' ? [200, await this.preguntar(objeto(body))] : no405
      if (p === '/api/charm/respuesta') return method === 'GET' ? [200, await this.respuesta(q)] : no405
      if (p === '/api/charm/charlas') return method === 'GET' ? [200, await this.charlas()] : no405
      if (p === '/api/charm/charla') return method === 'GET' ? [200, await this.charla(q)] : no405
      if (p === '/api/charm/tarjeta') return method === 'POST' ? [200, await this.tarjeta(objeto(body))] : no405
      if (p === '/api/charm/biblioteca') return method === 'GET' ? [200, await this.bibliotecaCharm()] : no405
      if (p === '/api/charm/archivo') return method === 'GET' ? [200, await this.archivoCharm(q)] : no405
      if (p === '/api/charm/mandar') return method === 'POST' ? [200, await this.mandarAlCelu(objeto(body))] : no405
      if (p === '/api/charm/deshacer') return method === 'POST' ? [200, await this.deshacer(objeto(body))] : no405
      if (p === '/api/charm/recordar') return method === 'GET' ? [200, await this.recordar()] : method === 'POST' ? [200, await this.decidirRecordar(objeto(body))] : no405
      if (p === '/api/charm/voz') return method === 'POST' ? this.voz(body, q) : no405
      if (p === '/api/charm/bateria') {
        if (method !== 'POST') return no405
        if (!this.d.bateria) return [503, { error: 'Esta oficina no guarda la batería del charm.' }]
        const b = muestrasDe(objeto(body))
        return [200, { ok: true, guardadas: this.d.bateria.guardar(b.charm, b.version, b.muestras, b.eventos) }]
      }
      if (p === '/api/charm/cara') {
        if (method !== 'GET') return no405
        const c = this.d.cara(q.color === '1')
        return c ? [200, c] : [404, { error: 'No hay una cara para el charm.' }]
      }
      return no404
    })
  }

  /** El audio que manda el charm: WAV tal cual, ADPCM (lo que viaja por Bluetooth) o JSON {wav: base64}. */
  private audio(body: Buffer | undefined, q: Query): Buffer {
    if (!body || body.length === 0) throw new ErrorAPI(400, 'Falta el audio.')
    if (body.length > maxCuerpoCharm) throw new ErrorAPI(413, 'El audio es demasiado largo.')
    if (q.formato === 'adpcm') return adpcmAWav(body)
    if (body.length > 12 && body.toString('ascii', 0, 4) === 'RIFF') return body
    const b = objeto(body, maxCuerpoCharm)
    if (typeof b.wav !== 'string' || b.wav === '') throw new ErrorAPI(400, 'Falta «wav» (el audio en base64).')
    return Buffer.from(b.wav.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64')
  }

  private secretariaOError() {
    const sec = this.d.secretaria()
    if (!sec) throw new ErrorAPI(409, 'La oficina no tiene una secretaría que atienda: abrí la oficina y elegí quién la atiende.')
    return sec
  }

  /** Le manda `message` a la secretaría en la charla `sesion` y devuelve lo que contesta (y el temporizador, si pidió uno). */
  private async charlar(message: string, sesion: string): Promise<string> {
    return (await this.charlarTodo(message, sesion)).reply
  }
  private async charlarTodo(message: string, sesion: string, simple = false): Promise<{ reply: string; temporizador?: Obj; hechos?: Obj[] }> {
    const sec = this.secretariaOError()
    const desde = this.ahora()
    // `charm: true`: la secretaría sabe que contesta en la pantalla chiquita y lo hace corto (rutas-chat.ts, instruccionCharm);
    // `simple: true`: la vista simple de la app (oficina/ui/simple.js), con letra grande y para alguien que prefiere lo simple
    const r = await this.d.chat({ agent: sec.id, message, session: sesion.toLowerCase(), ...(simple ? { simple: true } : { charm: true }) })
    let j: unknown
    try { j = JSON.parse(r.json.toString('utf8')) } catch { j = undefined }
    if (r.status !== 200) throw new ErrorAPI(r.status >= 400 ? r.status : 502, esObjeto(j) && typeof j.error === 'string' ? j.error : 'La secretaría no pudo responder.')
    const reply = esObjeto(j) && typeof j.reply === 'string' ? j.reply : ''
    const hechos = await this.hechosDesde(sesion, desde)
    return { reply, ...(esObjeto(j) && esObjeto(j.temporizador) ? { temporizador: j.temporizador } : {}), ...(hechos.length ? { hechos } : {}) }
  }

  /** Lo que la secretaría hizo en la charla mientras contestaba (acciones ya hechas, que se pueden deshacer): {id, texto}. */
  private async hechosDesde(sesion: string, desde: number): Promise<Obj[]> {
    if (!this.d.acciones) return []
    try {
      const as = await this.d.acciones.deCharla(sesion.toLowerCase())
      return as.filter((a) => a.estado === 'hecha' && Date.parse(a.creada) >= desde - 2000).slice(-maxHechos)
        .map((a) => ({ id: a.id, texto: recortar(paraPantalla(a.resumen).replace(/\s+/g, ' ').trim(), 80) }))
    } catch { return [] }
  }

  private async deshacer(b: Obj): Promise<Obj> {
    if (!this.d.acciones) throw new ErrorAPI(503, 'Esta oficina no deshace acciones.')
    if (typeof b.id !== 'number' || !Number.isInteger(b.id) || b.id <= 0) throw new ErrorAPI(400, 'Falta «id» (la acción).')
    await this.d.acciones.deshacer(b.id)
    return { ok: true }
  }

  /** La Biblioteca para el charm: lo más nuevo primero, con una línea (el resumen) y cuándo cambió, en segundos. */
  private async bibliotecaCharm(): Promise<Obj> {
    if (!this.d.biblioteca) throw new ErrorAPI(404, 'Esta oficina no tiene biblioteca.')
    const as = (await this.d.biblioteca.lista()).filter((a) => slugValido(a.slug))
    const cuando = (a: Obj) => Date.parse(String(a.actualizado ?? a.creado ?? '')) || 0
    as.sort((a, b) => cuando(b) - cuando(a))
    return {
      archivos: as.slice(0, maxArchivos).map((a) => ({
        id: a.slug, titulo: recortar(String(a.titulo ?? a.nombre ?? a.slug).replace(/\s+/g, ' ').trim(), 60),
        linea: lineaDeArchivo(a), cuando: Math.floor(cuando(a) / 1000),
      })),
    }
  }

  /** Un archivo con su ficha: tipo, título, resumen y hasta tres datos clave («Vence: 3/2»). */
  private async archivoCharm(q: Query): Promise<Obj> {
    if (!this.d.biblioteca) throw new ErrorAPI(404, 'Esta oficina no tiene biblioteca.')
    if (!slugValido(q.id)) throw new ErrorAPI(400, 'Falta «id» (el archivo).')
    const a = await this.d.biblioteca.archivo(q.id)
    if (!a) throw new ErrorAPI(404, 'Ese archivo ya no está en la biblioteca.')
    return fichaDeArchivo(a)
  }

  /** «Mandar al celu»: un aviso a los teléfonos que abre el archivo en la oficina. */
  private async mandarAlCelu(b: Obj): Promise<Obj> {
    if (!this.d.alCelu || !this.d.biblioteca) throw new ErrorAPI(503, 'Esta oficina no manda avisos al celular.')
    if (!slugValido(b.id)) throw new ErrorAPI(400, 'Falta «id» (el archivo).')
    const a = await this.d.biblioteca.archivo(b.id)
    if (!a) throw new ErrorAPI(404, 'Ese archivo ya no está en la biblioteca.')
    const titulo = String(a.titulo ?? a.nombre ?? b.id)
    const n = await this.d.alCelu({ titulo, texto: 'Te lo mandé desde el charm: tocalo para abrirlo.', url: '/?movil=1#/archivos/biblioteca/' + encodeURIComponent(b.id), tag: 'charm-archivo-' + b.id })
    if (!n) throw new ErrorAPI(409, 'No hay celulares con los avisos prendidos: prendelos en la oficina, desde el celu.')
    return { ok: true, celus: n }
  }

  private async voz(body: Buffer | undefined, q: Query): Promise<[number, Obj]> {
    let sesion: unknown = q.sesion
    if (!(body && body.length > 12 && body.toString('ascii', 0, 4) === 'RIFF')) { try { sesion = objeto(body, maxCuerpoCharm).sesion } catch { /* lo dice `audio` */ } }
    const wav = this.audio(body, q)
    if (typeof sesion !== 'string' || !uuidValido(sesion)) throw new ErrorAPI(400, 'Falta «sesion» (un UUID).')
    this.secretariaOError()
    const texto = await this.d.transcribir(wav)
    return [200, { texto, reply: await this.charlar(marcaNotaDeVoz + texto, sesion) }]
  }

  private async preguntar(b: Obj): Promise<Obj> {
    const texto = typeof b.texto === 'string' ? b.texto.trim().slice(0, 4000) : ''
    if (!texto) throw new ErrorAPI(400, 'Falta «texto».')
    if (typeof b.tarjeta === 'string' && b.tarjeta) {
      // la respuesta a una tarjeta («Contestar»): va por el botón que lleva texto
      let accion = typeof b.accion === 'string' ? b.accion : ''
      if (!accion) accion = (await this.tarjetas()).find((t) => t.id === b.tarjeta)?.contestar ?? ''
      if (!accion) throw new ErrorAPI(409, 'Eso ya no espera una respuesta.')
      await this.avisosOError().accion({ aviso: b.tarjeta, accion, texto })
      return { reply: 'Listo, se lo mandé.', hecho: true }
    }
    if (typeof b.sesion !== 'string' || !uuidValido(b.sesion)) throw new ErrorAPI(400, 'Falta «sesion» (un UUID).')
    let mensaje = (b.voz === false ? '' : marcaNotaDeVoz) + texto
    if (b.archivo !== undefined) {
      if (!slugValido(b.archivo)) throw new ErrorAPI(400, '«archivo» no es un archivo de la biblioteca.')
      mensaje = await this.sobreArchivo(b.archivo) + mensaje
    }
    const simple = b.vista === 'simple'
    if (b.vivo === true) return this.empezarRespuesta(mensaje, b.sesion, simple)
    const r = await this.charlarTodo(mensaje, b.sesion, simple)
    return { ...conLoQueOfrece(paraPantalla(r.reply)), ...extrasDe(r) }
  }

  /** Lo que va antes de una pregunta sobre un archivo: cuál es y dónde están su ficha y su texto (la secretaría trabaja en la carpeta). */
  private async sobreArchivo(slug: string): Promise<string> {
    const a = this.d.biblioteca ? await this.d.biblioteca.archivo(slug) : undefined
    if (!a) throw new ErrorAPI(404, 'Ese archivo ya no está en la biblioteca.')
    const titulo = String(a.titulo ?? a.nombre ?? slug).replace(/\s+/g, ' ').trim()
    const ficha = typeof a.fichaRuta === 'string' ? a.fichaRuta : `conocimiento/fuentes/${slug}.md`
    const textoRuta = typeof a.textoRuta === 'string' ? a.textoRuta : `archivos/.texto/${slug}.md`
    return `(Te pregunto sobre el archivo «${titulo}» de la Biblioteca: su ficha está en ${ficha} y su texto en ${textoRuta}.)\n`
  }

  /** Manda la pregunta sin esperar: la respuesta queda con un id para que el charm la vaya mirando mientras se escribe. */
  private empezarRespuesta(mensaje: string, sesion: string, simple = false): Obj {
    const sec = this.secretariaOError()
    const ahora = this.ahora()
    for (const [k, r] of this.respuestas) if (ahora - r.desde > vidaRespuesta) this.respuestas.delete(k)
    while (this.respuestas.size >= maxRespuestas) this.respuestas.delete(this.respuestas.keys().next().value!)
    const id = String(++this.ultimaRespuesta)
    const r: RespuestaEnCurso = { sesion: sesion.toLowerCase(), agente: sec.id, desde: ahora }
    this.respuestas.set(id, r)
    this.charlarTodo(mensaje, sesion, simple).then((t) => {
      r.fin = { listo: true, ...conLoQueOfrece(paraPantalla(t.reply)), ...extrasDe(t) }
    }, (e: unknown) => {
      r.fin = { listo: true, error: e instanceof ErrorAPI ? e.mensaje : 'La secretaría no pudo responder.', status: e instanceof ErrorAPI ? e.status : 502 }
    })
    return { id }
  }

  /** Las últimas charlas con la secretaría (las de la web también), para seguir una desde el charm. */
  private async charlas(): Promise<Obj> {
    const sec = this.secretariaOError()
    if (!this.d.sesiones) throw new ErrorAPI(503, 'Esta oficina no guarda charlas.')
    const ss = (await this.d.sesiones(sec.id)).filter((x) => x.n > 0).slice(0, maxCharlas)
    return { charlas: ss.map((x) => ({ sesion: x.session, titulo: recortar(sinMarca(paraPantalla(x.titulo)).replace(/\s+/g, ' ').trim() || 'Charla', 48), cuando: Math.floor(x.ts), n: x.n })) }
  }

  /** Los últimos intercambios de una charla (lo que dijo la persona y lo que contestó la secretaría), como los muestra el charm,
   *  con `titulo` (lo primero que dijo la persona) y `n` (cuántos mensajes tiene). */
  private async charla(q: Query): Promise<Obj> {
    const sesion = String(q.sesion ?? '')
    if (!uuidValido(sesion)) throw new ErrorAPI(400, 'Falta «sesion» (un UUID).')
    const sec = this.secretariaOError()
    if (!this.d.historial) throw new ErrorAPI(503, 'Esta oficina no guarda charlas.')
    const ms = await this.d.historial(sec.id, sesion.toLowerCase())
    const primero = ms.find((m) => m.r === 'u' && sinMarca(m.t).trim())
    const titulo = primero ? recortar(paraPantalla(sinMarca(primero.t)).replace(/\s+/g, ' ').trim(), 48) : ''
    return { sesion: sesion.toLowerCase(), n: ms.length, titulo, intercambios: aIntercambios(ms).slice(-maxIntercambios) }
  }

  /** Cómo va una respuesta en vivo: lo que lleva escrito (los bloques de texto, sin Markdown) y qué está haciendo, o el final. */
  private async respuesta(q: Query): Promise<Obj> {
    const r = this.respuestas.get(String(q.id ?? ''))
    if (!r) throw new ErrorAPI(404, 'Esa respuesta ya no está.')
    if (r.fin) { this.respuestas.delete(String(q.id)); return r.fin }
    const pasos = (await this.d.enVivo?.(r.agente, r.sesion).catch(() => undefined)) ?? []
    let texto = '', haciendo = '', globo: string | undefined
    for (const p of pasos) {
      if (p.t === 'texto' && typeof p.c === 'string' && p.c.trim()) { texto += (texto ? '\n\n' : '') + p.c.trim(); haciendo = ''; globo = undefined }
      else if (p.t === 'herramienta') {
        haciendo = typeof p.objetivo === 'string' && p.objetivo ? p.objetivo : typeof p.nombre === 'string' ? p.nombre : ''
        globo = ActividadRegistro.globo(typeof p.nombre === 'string' ? p.nombre : undefined)
      }
    }
    texto = texto.replace(/\n?[ \t]*\[\[[^\]\n]*(\]\]|$)/g, '')   // las líneas «[[…]]» del final no se ven (tampoco a medio escribir)
    return { texto: cola(paraPantalla(texto), 1500), ...(haciendo ? { haciendo: recortar(haciendo, 60), ...(globo ? { globo } : {}) } : {}) }
  }

  private avisosOError() {
    const a = this.d.avisos?.()
    if (!a) throw new ErrorAPI(503, 'Los avisos de la oficina no están andando.')
    return a
  }

  private async tarjeta(b: Obj): Promise<Obj> {
    if (typeof b.id !== 'string' || !b.id || typeof b.accion !== 'string' || !b.accion) throw new ErrorAPI(400, 'Faltan «id» y «accion».')
    await this.avisosOError().accion({ aviso: b.id, accion: b.accion, ...(typeof b.texto === 'string' ? { texto: b.texto } : {}) })
    return { ok: true }
  }

  private async tarjetas(): Promise<TarjetaCharm[]> {
    const a = this.d.avisos?.()
    if (!a) return []
    const ms = await a.actuales()
    const orden = (m: Mensaje) => (m.canal === 'necesitan' ? 0 : m.canal === 'entregas' ? 1 : 2)
    return ms.filter((m) => m.botones?.length && paraElCharm(m)).sort((x, y) => orden(x) - orden(y)).slice(0, maxTarjetas).map(aTarjeta)
  }

  /** Lo que la isla de la app de escritorio suma a `inicio`: adónde lleva cada tarjeta (`ir`: la ruta de la app) y lo que
   *  hay «para leer» (lo que dejaron, las respuestas sin leer), que el charm no muestra. */
  private async paraIsla(): Promise<Obj> {
    const a = this.d.avisos?.()
    if (!a) return {}
    const ms = await a.actuales()
    const ir = (m: Mensaje) => { const i = (m.url ?? '').indexOf('#'); const h = i >= 0 ? m.url.slice(i) : ''; return /^#\/[\w\-./%]*$/.test(h) ? h : '' }
    const ires: Obj = {}
    for (const m of ms) if (m.botones?.length && paraElCharm(m) && ir(m)) ires[m.tag] = ir(m)
    const leer = ms.filter((m) => !paraElCharm(m)).slice(0, maxTarjetas).map((m) => ({
      id: m.tag, rotulo: recortar(m.agente?.nombre ?? '', 24), titulo: recortar(paraPantalla(m.titulo), 90),
      texto: recortar(paraPantalla(m.texto ?? ''), 140), ...(ir(m) ? { ir: ir(m) } : {}),
    }))
    return { ir: ires, leer }
  }

  /** «Para recordar»: lo pendiente, para decidirlo desde el charm de a uno. */
  private async recordar(): Promise<Obj> {
    if (!this.d.aprendizajes) throw new ErrorAPI(503, 'Esta oficina no propone qué recordar.')
    const ps = await this.d.aprendizajes.pendientes()
    return { total: ps.length, items: ps.slice(0, maxRecordar).map((a) => ({ id: a.id, tema: recortar(a.tema, 40), hecho: recortar(paraPantalla(a.hecho), 300), ...(a.nombre ? { de: a.nombre } : {}) })) }
  }

  private async decidirRecordar(b: Obj): Promise<Obj> {
    if (!this.d.aprendizajes) throw new ErrorAPI(503, 'Esta oficina no propone qué recordar.')
    if (!Number.isInteger(b.id) || (b.id as number) <= 0 || (b.accion !== 'sumar' && b.accion !== 'descartar')) throw new ErrorAPI(400, 'Faltan «id» y «accion» (sumar o descartar).')
    await this.d.aprendizajes.decidir(b.id as number, b.accion)
    return { ok: true }
  }

  /** Lo que el charm muestra: todo junto, para que pregunte una sola vez cada tanto. */
  private async inicio(q: Query): Promise<Obj> {
    // la isla de la app de escritorio (oficina/ui/isla.js) usa lo mismo, pero no es un charm: no lo da por despierto
    if (q.de !== 'isla') this.visto = this.ahora()
    const desde = Number(q.desde) || 0
    const [tarjetas, agenda, recordar] = await Promise.all([
      this.tarjetas().catch(() => []),
      this.d.agenda?.().catch(() => undefined),
      this.d.aprendizajes?.pendientes().then((ps) => ps.length, () => 0),
    ])
    const ahora = this.ahora(), zona = this.d.zona?.() ?? -new Date(ahora).getTimezoneOffset()
    const hoy = agenda ? agendaDeHoy(agenda, ahora, zona) : undefined
    const proximo = agenda ? proximoDeAgenda(agenda, ahora, zona) : undefined
    const f = this.d.firmware?.leer()
    const haciendo = this.d.haciendo?.()
    const isla = q.de === 'isla' ? await this.paraIsla().catch(() => ({})) : {}
    return {
      ...isla,
      secretaria: this.d.secretaria()?.nombre ?? null,
      ahora: Math.floor(ahora / 1000), zona,
      ...(proximo ? { proximo } : {}),   // los charms de antes de la 3.0
      ...(hoy ? { agenda: hoy } : {}),
      ...(recordar ? { recordar } : {}),
      tarjetas,
      avisos: this.avisos.filter((x) => x.n > desde),
      ultimo: this.ultimoAviso,
      ...(f ? { firmware: f.version } : {}),
      ...(this.d.vivo?.() ? { vivo: true } : {}),
      ...(haciendo ? { haciendo } : {}),
    }
  }

  private async hablar(body: Buffer | undefined): Promise<Buffer> {
    const b = objeto(body)
    const texto = typeof b.texto === 'string' ? paraVoz(b.texto) : ''
    if (!texto) throw new ErrorAPI(400, 'Falta «texto».')
    if (!this.d.hablar) throw new ErrorAPI(503, 'La voz hablada no está disponible.')
    return aWav16k(await this.d.hablar(texto))
  }

  private async subirFirmware(method: string, body?: Buffer): Promise<RespuestaAPI | null> {
    return atrapar(async () => {
      if (!this.d.firmware) return [503, { error: 'Esta oficina no guarda firmware.' }]
      if (method === 'GET') { const f = this.d.firmware.leer(); return [200, f ? { version: f.version, bytes: f.datos.length } : {}] }
      if (method !== 'PUT' && method !== 'POST') return no405
      if (!body?.length) throw new ErrorAPI(400, 'Falta el archivo.')
      return [200, this.d.firmware.guardar(body)]
    })
  }
}

// ---------------- las charlas ----------------

const sinMarca = (t: string) => (t.startsWith(marcaNotaDeVoz) ? t.slice(marcaNotaDeVoz.length) : t)

/** Los mensajes de una charla en pares «lo que dijiste / lo que te contestó»: varios seguidos del mismo lado se juntan,
 *  y una respuesta sin pregunta (la secretaría que escribe sola) va con `tuyo` vacío. */
export function aIntercambios(ms: { r: string; t: string; e?: boolean }[]): { tuyo: string; respuesta: string }[] {
  const r: { tuyo: string; respuesta: string }[] = []
  for (const m of ms) {
    const t = m.r === 'u' ? sinMarca(m.t).trim() : paraPantalla(m.t)
    if (!t) continue
    const ult = r[r.length - 1]
    if (m.r === 'u') {
      if (ult && !ult.respuesta) ult.tuyo = recortar(ult.tuyo + '\n' + t, 300)
      else r.push({ tuyo: recortar(t, 300), respuesta: '' })
    } else if (ult && (!ult.respuesta || ult.respuesta.length < 1200)) {
      ult.respuesta = recortar(ult.respuesta ? ult.respuesta + '\n\n' + t : t, 1200)
    } else r.push({ tuyo: '', respuesta: recortar(t, 1200) })
  }
  return r
}

// ---------------- las tarjetas ----------------

/** Un aviso (push.ts) como tarjeta del charm: hasta dos botones de tocar y, si tiene uno para escribir, ese se contesta hablando. */
export function aTarjeta(m: Mensaje): TarjetaCharm {
  const botones = (m.botones ?? []).filter((b) => !b.escribir).slice(0, 2).map((b) => ({ id: b.id, titulo: recortar(b.titulo, 14), ...(b.fuerte ? { fuerte: true } : {}) }))
  const contestar = (m.botones ?? []).find((b) => b.escribir)?.id
  const rotulo = m.agente?.nombre ?? (m.canal === 'entregas' ? 'Para revisar' : m.canal === 'necesitan' ? 'Te necesita' : 'Oficina')
  const detalle = [m.texto, m.detalle].filter(Boolean).join('\n')
  return { id: m.tag, rotulo: recortar(rotulo, 24), titulo: recortar(paraPantalla(m.titulo), 90), detalle: recortar(paraPantalla(detalle), 400), botones, ...(contestar ? { contestar } : {}) }
}

/** Una fila de la agenda del charm: la marca de la izquierda («15:00», «Hoy», «Ayer», «9/12») y el texto. `tipo`: si es una
 *  tarea tuya (Google Tasks) o un evento del calendario (los charms de hoy no lo usan: la marca ya lo dice). */
export type FilaAgendaCharm = { hora: string; texto: string; tipo?: 'tarea' | 'evento' }

/** Lo de hoy en la agenda, como en la Bandeja: primero lo que es para hoy sin hora (tus tareas de Google Tasks vencidas,
 *  las de hoy y los eventos de todo el día), después lo que queda a su hora (los
 *  eventos que no terminaron y tus tareas con hora que no pasaron), en orden, según la hora de la oficina. Las tareas sin
 *  fecha no van (en la Bandeja también van aparte) ni las que se están cerrando. */
export function agendaDeHoy(agenda: Obj, ahoraMs: number, zonaMin: number, max = maxAgenda): FilaAgendaCharm[] {
  const local = new Date(ahoraMs + zonaMin * 60_000)
  const hoy = local.toISOString().slice(0, 10), ya = local.toISOString().slice(11, 16)
  const ayer = new Date(local.getTime() - 86_400_000).toISOString().slice(0, 10)
  const esHora = (x: unknown): x is string => typeof x === 'string' && /^\d{2}:\d{2}$/.test(x)
  const hora = (x: string) => x.replace(/^0/, '')
  const esDia = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)
  const todas = (Array.isArray(agenda.tareas) ? agenda.tareas : []).filter(esObjeto).filter((t) => typeof t.titulo === 'string' && t.titulo.trim())
  const tareas = todas.filter((t) => !t.cerrando && esDia(t.dia) && t.dia <= hoy)
  // una tarea de Google Tasks con hora de inicio y de fin también sale en el calendario como bloque: un evento y una tarea con
  // el mismo nombre a la misma hora son lo mismo, va una sola fila, la de la tarea (como en la agenda de la app, agenda.js)
  const norm = (x: unknown) => String(x).toLowerCase().replace(/\s+/g, ' ').trim()
  const esTarea = (e: Obj) => esHora(e.hora) && todas.some((t) => t.dia === hoy && t.hora === e.hora && norm(t.titulo) === norm(e.titulo))
  const eventos = (Array.isArray(agenda.eventos) ? agenda.eventos : []).filter(esObjeto)
    .filter((e) => e.dia === hoy && typeof e.titulo === 'string' && e.titulo.trim() && !esTarea(e))
  // para hoy, sin hora: lo vencido primero (lo más viejo arriba), lo de hoy y los eventos de todo el día
  const vencidas = tareas.filter((t) => (t.dia as string) < hoy).sort((a, b) => String(a.dia).localeCompare(String(b.dia)))
    .map((t): FilaAgendaCharm => ({ hora: t.dia === ayer ? 'Ayer' : `${Number(String(t.dia).slice(8))}/${Number(String(t.dia).slice(5, 7))}`, texto: String(t.titulo), tipo: 'tarea' }))
  const deHoy = tareas.filter((t) => t.dia === hoy && (!esHora(t.hora) || t.hora < ya))
    .sort((a, b) => String(a.hora ?? '').localeCompare(String(b.hora ?? '')))
    .map((t): FilaAgendaCharm => ({ hora: esHora(t.hora) ? hora(t.hora) : 'Hoy', texto: String(t.titulo), tipo: 'tarea' }))
  const todoElDia = eventos.filter((e) => !esHora(e.hora)).map((e): FilaAgendaCharm => ({ hora: 'Hoy', texto: String(e.titulo), tipo: 'evento' }))
  // a su hora: los eventos que no terminaron y tus tareas con hora que todavía no pasaron
  const aSuHora = [
    ...eventos.filter((e) => esHora(e.hora) && (esHora(e.hasta) ? e.hasta : e.hora) >= ya).map((e) => ({ h: e.hora as string, f: { hora: hora(e.hora as string), texto: String(e.titulo), tipo: 'evento' as const }, n: 0 })),
    ...tareas.filter((t) => t.dia === hoy && esHora(t.hora) && t.hora >= ya).map((t) => ({ h: t.hora as string, f: { hora: hora(t.hora as string), texto: String(t.titulo), tipo: 'tarea' as const }, n: 1 })),
  ].sort((a, b) => a.h.localeCompare(b.h) || a.n - b.n).map((x) => x.f)
  return [...vencidas, ...deHoy, ...todoElDia, ...aSuHora].slice(0, max).map((f) => ({ ...f, texto: recortar(f.texto.trim(), 60) }))
}
/** Lo próximo de hoy en la agenda a su hora (los charms de antes de la 3.0, que muestran una sola cosa con su hora). */
export function proximoDeAgenda(agenda: Obj, ahoraMs: number, zonaMin: number): { hora: string; texto: string } | undefined {
  const f = agendaDeHoy(agenda, ahoraMs, zonaMin, Infinity).find((x) => /^\d{1,2}:\d{2}$/.test(x.hora) && x.tipo === 'evento')
  return f ? { hora: f.hora, texto: f.texto } : undefined
}

// ---------------- el texto ----------------

/** El final de un texto largo (lo que se está escribiendo se lee por abajo). */
const cola = (t: string, n: number) => (t.length > n ? '…' + t.slice(t.length - n + 1).trimStart() : t)
const recortar = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t)

/** Sin las marcas de Markdown que la secretaría usa en la app (negritas, títulos, viñetas, enlaces): la pantalla las mostraría tal cual. */
export function paraPantalla(t: string): string {
  return t
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Lo que se lee en voz: el mismo texto sin viñetas ni saltos, cortado en una oración si es largo. */
export function paraVoz(t: string): string {
  const s = paraPantalla(t).replace(/^· /gm, '').replace(/\s*\n+\s*/g, '. ').replace(/\.\.+/g, '.').replace(/\s+/g, ' ').trim()
  if (s.length <= maxVoz) return s
  const corte = s.lastIndexOf('. ', maxVoz)
  return corte > maxVoz / 2 ? s.slice(0, corte + 1) : s.slice(0, maxVoz).trimEnd() + '…'
}

/** La respuesta con lo que ofrece para tocar en el charm: No / Sí (`sino`) u opciones. */
/** Lo que viaja con una respuesta además del texto: el temporizador que pidió y lo que hizo (para deshacer). */
function extrasDe(r: { temporizador?: Obj; hechos?: Obj[] }): Obj {
  return { ...(r.temporizador ? { temporizador: r.temporizador } : {}), ...(r.hechos?.length ? { hechos: r.hechos } : {}) }
}

/** La línea de un archivo en la lista del charm: la primera frase del resumen, o cómo va si todavía no está leído. */
export function lineaDeArchivo(a: Obj): string {
  if (a.estado === 'error') return 'No lo pude leer.'
  const ficha = esObjeto(a.ficha) ? a.ficha : undefined
  const resumen = ficha && typeof ficha.resumen === 'string' ? paraPantalla(ficha.resumen).replace(/\s+/g, ' ').trim() : ''
  if (resumen) return recortar(resumen.split(/(?<=[.!?])\s/)[0]!, 70)
  if (a.estado && a.estado !== 'listo') return 'Leyéndolo…'
  return typeof a.tipo === 'string' && a.tipo ? a.tipo.toUpperCase() : ''
}

/** Un dato clave de la ficha («Vence: 3 de febrero») partido en nombre y valor; sin un nombre corto, no va. */
function datoDeFicha(t: string): { nombre: string; valor: string } | undefined {
  const m = /^\s*([^:]{1,16}):\s*(.+)$/.exec(paraPantalla(t).replace(/\s+/g, ' '))
  if (!m || m[1]!.trim().split(' ').length > 2) return undefined
  return { nombre: m[1]!.trim(), valor: recortar(m[2]!.trim(), 40) }
}

/** La ficha de un archivo como la muestra el charm: {tipo, cuando (segundos), titulo, resumen, datos: [{nombre, valor}]}. */
export function fichaDeArchivo(a: Obj): Obj {
  const ficha = esObjeto(a.ficha) ? a.ficha : {}
  const lista = (x: unknown) => Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : []
  const datos: { nombre: string; valor: string }[] = []
  for (const t of [...lista(ficha.datos_clave), ...lista(ficha.fechas)]) {
    const d = datoDeFicha(t)
    if (d && !datos.some((x) => x.nombre.toLowerCase() === d.nombre.toLowerCase())) datos.push(d)
    if (datos.length >= maxDatosArchivo) break
  }
  let resumen = typeof ficha.resumen === 'string' ? recortar(paraPantalla(ficha.resumen).replace(/\s+/g, ' ').trim(), 300) : ''
  if (!resumen) resumen = a.estado === 'error' ? 'No lo pude leer.' : a.estado && a.estado !== 'listo' ? 'Todavía lo estoy leyendo.' : ''
  return {
    tipo: typeof a.tipo === 'string' ? a.tipo.toUpperCase() : '',
    cuando: Math.floor((Date.parse(String(a.actualizado ?? a.creado ?? '')) || 0) / 1000),
    titulo: recortar(String(a.titulo ?? a.nombre ?? a.slug ?? '').replace(/\s+/g, ' ').trim(), 80),
    resumen, datos,
  }
}

export function conLoQueOfrece(reply: string): Obj {
  const opciones = opcionesDe(reply)
  return { reply, ...(opciones ? { opciones } : esPreguntaSiNo(reply) ? { sino: true } : {}) }
}

const palabras = (t: string) => t.split(/\s+/).filter(Boolean).length
const mayuscula = (t: string) => t.charAt(0).toLocaleUpperCase('es') + t.slice(1)
/** Si termina con una pregunta que ofrece opciones, las opciones (de 2 a 4, cortas), para tocarlas en vez de decirlas:
 *  una lista al final («¿Cuál preferís?\n· A las 17\n· A las 18») o en la misma pregunta («¿Martes o jueves?», «¿A qué hora, a las 17,
 *  a las 18 o mañana?»). Si no está claro, nada: mejor sin botones que con botones raros. */
export function opcionesDe(t: string): string[] | undefined {
  const s = t.trim()
  const limpiar = (o: string) => mayuscula(o.trim().replace(/[.,;:?!¿]+$/, '').replace(/^[¿\s]+/, '').trim())
  const buenas = (os: string[]) => os.length >= 2 && os.length <= maxOpciones && os.every((o) => o.length > 0 && o.length <= 32 && palabras(o) <= 5) && new Set(os.map((o) => o.toLowerCase())).size === os.length
  // una lista al final, después de una pregunta
  const renglones = s.split('\n').map((r) => r.trim()).filter(Boolean)
  let i = renglones.length
  while (i > 0 && renglones[i - 1]!.startsWith('· ')) i--
  if (i < renglones.length && i > 0 && renglones[i - 1]!.endsWith('?')) {
    const os = renglones.slice(i).map((r) => limpiar(r.slice(2)))
    return buenas(os) ? os : undefined
  }
  // en la misma pregunta: «…, A, B o C?»
  if (!s.endsWith('?')) return undefined
  const desde = Math.max(s.lastIndexOf('¿'), Math.max(s.lastIndexOf('. ', s.length - 2), s.lastIndexOf('\n', s.length - 2)) + 1)
  const q = s.slice(desde).replace(/^[¿\s]+/, '').replace(/\?$/, '').trim()
  const k = q.lastIndexOf(' o ')
  if (k < 0) return undefined
  const partes = q.slice(0, k).split(/,\s*/)
  if (partes.length > 1) partes.shift()                    // «A qué hora le digo, …»: lo de antes de la primera coma es la pregunta
  else if (palabras(partes[0] ?? '') > 3) return undefined       // «¿Querés que lo mande hoy o mañana?»: no está claro qué se toca
  const os = [...partes, q.slice(k + 3)].map(limpiar)
  return buenas(os) ? os : undefined
}

/** ¿Termina con una pregunta que se contesta con sí o no? («¿La paso a las 16?» sí; «¿A qué hora?» o «¿Martes o jueves?» no) */
export function esPreguntaSiNo(t: string): boolean {
  const s = t.trim()
  if (!s.endsWith('?')) return false
  const i = Math.max(s.lastIndexOf('¿'), Math.max(s.lastIndexOf('. ', s.length - 2), s.lastIndexOf('\n', s.length - 2)) + 1)
  const p = s.slice(i).replace(/^[¿\s]+/, '').toLowerCase()
  if (/^(qué|que|cuál|cual|cuáles|cuándo|cuando|dónde|donde|adónde|cómo|como|quién|quien|quiénes|cuánto|cuanto|cuánta|cuántos|cuántas|por qué|para qué|a qué|de qué|con quién|en qué)(?=[\s,?]|$)/.test(p)) return false
  if (/\so\s(?!sea\b)/.test(p)) return false
  return p.length > 2
}

// ---------------- el audio ----------------

/** Lee un WAV PCM de 16 bits: frecuencia, canales y las muestras. Acepta el largo «hasta el final» (0xFFFFFFFF) de la voz que se genera de a poco. */
export function leerWav(w: Buffer): { frecuencia: number; canales: number; muestras: Int16Array } {
  if (w.length < 12 || w.toString('ascii', 0, 4) !== 'RIFF' || w.toString('ascii', 8, 12) !== 'WAVE') throw new ErrorAPI(502, 'La voz no llegó en WAV.')
  let p = 12, frecuencia = 0, canales = 0
  while (p + 8 <= w.length) {
    const id = w.toString('ascii', p, p + 4), largo = w.readUInt32LE(p + 4)
    if (id === 'fmt ') {
      if (w.readUInt16LE(p + 8) !== 1 || w.readUInt16LE(p + 22) !== 16) throw new ErrorAPI(502, 'La voz llegó en un WAV que no es PCM de 16 bits.')
      canales = w.readUInt16LE(p + 10); frecuencia = w.readUInt32LE(p + 12)
    } else if (id === 'data') {
      if (!canales || !frecuencia) break
      let n = Math.min(largo, w.length - p - 8)
      n -= n % 2
      const muestras = new Int16Array(n / 2)
      for (let i = 0; i < muestras.length; i++) muestras[i] = w.readInt16LE(p + 8 + i * 2)
      return { frecuencia, canales, muestras }
    }
    p += 8 + largo + (largo & 1)
  }
  throw new ErrorAPI(502, 'La voz llegó en un WAV que no se entiende.')
}

/** Arma un WAV PCM de 16 bits mono. */
export function wavMono(m: Int16Array, frecuencia: number): Buffer {
  const h = Buffer.alloc(44 + m.length * 2)
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + m.length * 2, 4); h.write('WAVEfmt ', 8, 'ascii')
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(frecuencia, 24); h.writeUInt32LE(frecuencia * 2, 28)
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36, 'ascii'); h.writeUInt32LE(m.length * 2, 40)
  for (let i = 0; i < m.length; i++) h.writeInt16LE(m[i]!, 44 + i * 2)
  return h
}

/** Cualquier WAV PCM 16 → 16 kHz mono (lo que toca el charm): junta los canales y cambia la frecuencia (lineal, alcanza para la voz). */
export function aWav16k(w: Buffer): Buffer {
  const { frecuencia, canales, muestras } = leerWav(w)
  const n = Math.floor(muestras.length / canales)
  const mono = new Float32Array(n)
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < canales; c++) s += muestras[i * canales + c]!; mono[i] = s / canales }
  if (frecuencia === 16000) return wavMono(Int16Array.from(mono, (v) => Math.round(v)), 16000)
  const r = frecuencia / 16000, salida = new Int16Array(Math.floor(n / r))
  for (let i = 0; i < salida.length; i++) {
    const x = i * r, k = Math.floor(x), f = x - k
    const a = mono[k] ?? 0, b = mono[k + 1] ?? a
    salida[i] = Math.max(-32768, Math.min(32767, Math.round(a + (b - a) * f)))
  }
  return wavMono(salida, 16000)
}

const pasosAdpcm = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253,
  279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358,
  5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767]
const ajusteAdpcm = [-1, -1, -1, -1, 2, 4, 6, 8]

/** IMA ADPCM de corrido (4 bits por muestra, la primera en los bits de abajo, empieza en 0; firmware/charm/logica.h Adpcm) → WAV 16 kHz mono. */
export function adpcmAWav(datos: Buffer): Buffer {
  const m = new Int16Array(datos.length * 2)
  let pred = 0, idx = 0
  for (let i = 0; i < m.length; i++) {
    const nib = (datos[i >> 1]! >> ((i & 1) * 4)) & 15, p = pasosAdpcm[idx]!
    let dif = p >> 3
    if (nib & 4) dif += p
    if (nib & 2) dif += p >> 1
    if (nib & 1) dif += p >> 2
    pred += nib & 8 ? -dif : dif
    pred = Math.max(-32768, Math.min(32767, pred))
    idx = Math.max(0, Math.min(88, idx + ajusteAdpcm[nib & 7]!))
    m[i] = pred
  }
  return wavMono(m, 16000)
}

/** WAV → IMA ADPCM de 8 kHz mono, de corrido (lo inverso de `adpcmAWav`, a la mitad de frecuencia): la voz que viaja por el
 *  Bluetooth del celu, 4 KB por segundo. Se baja a 8 kHz promediando de a dos (corta lo agudo que no entraría). */
export function wavAAdpcm8(wav: Buffer): Buffer {
  const m16 = leerWav(aWav16k(wav)).muestras
  const n = m16.length >> 1
  const out = Buffer.alloc((n + 1) >> 1)
  let pred = 0, idx = 0
  for (let i = 0; i < n; i++) {
    const x = (m16[2 * i]! + m16[2 * i + 1]!) >> 1
    const paso = pasosAdpcm[idx]!
    let dif = x - pred, nib = 0
    if (dif < 0) { nib = 8; dif = -dif }
    let delta = paso >> 3
    if (dif >= paso) { nib |= 4; dif -= paso; delta += paso }
    if (dif >= paso >> 1) { nib |= 2; dif -= paso >> 1; delta += paso >> 1 }
    if (dif >= paso >> 2) { nib |= 1; delta += paso >> 2 }
    pred = Math.max(-32768, Math.min(32767, pred + (nib & 8 ? -delta : delta)))
    idx = Math.max(0, Math.min(88, idx + ajusteAdpcm[nib & 7]!))
    out[i >> 1] = out[i >> 1]! | (nib << ((i & 1) * 4))
  }
  return out
}

// ---------------- el firmware ----------------

/** La versión que el firmware lleva escrita adentro («@@charm-version:1.2.0@@», firmware/charm/charm.ino). */
export function versionDeFirmware(b: Buffer): string | undefined {
  const i = b.indexOf('@@charm-version:')
  if (i < 0) return undefined
  const f = b.indexOf('@@', i + 16)
  const v = f > 0 ? b.toString('ascii', i + 16, f) : ''
  return /^\d+\.\d+\.\d+$/.test(v) ? v : undefined
}

/** Del archivo que se sube, el programa que se carga por wifi: charm.ino.bin tal cual, o el charm.bin entero (el de cargar por cable,
 *  con el arranque y las particiones: el programa empieza en 0x10000). Falla si no es un firmware del charm. */
export function programaDeFirmware(b: Buffer): { version: string; datos: Buffer } {
  let p = b
  if (b.length > 0x10000 && b[0] === 0xe9 && b[0x8000] === 0xaa && b[0x8001] === 0x50 && b[0x10000] === 0xe9) p = b.subarray(0x10000)
  if (p[0] !== 0xe9) throw new ErrorAPI(400, 'Ese archivo no es un firmware (falta la marca del ESP32).')
  const version = versionDeFirmware(p)
  if (!version) throw new ErrorAPI(400, 'Ese firmware no es del charm (no dice su versión).')
  if (p.length > 3 * 1024 * 1024) throw new ErrorAPI(413, 'El firmware es más grande que el lugar que tiene el charm.')
  return { version, datos: Buffer.from(p) }
}

/** La carpeta `oficina/ui/pixel` (HQ_UI_DIR cambia la de `oficina/`): igual que dev.ts, relativa a este archivo. */
export function dirPixel(env: NodeJS.ProcessEnv): string {
  const aqui = path.dirname(fileURLToPath(import.meta.url))
  const repo = path.resolve(aqui, aqui.includes(`${path.sep}dist${path.sep}`) ? '../../..' : '../..')
  return path.join(env.HQ_UI_DIR ? path.resolve(env.HQ_UI_DIR) : path.join(repo, 'oficina'), 'ui', 'pixel')
}

registrarModulo('charm', 83, (s) => {
  const audio = audioDe(s)
  let pixel: CaraPixel | undefined | null = null          // null: todavía no se intentó cargar
  const ultimas = new Map<boolean, { firma: string; cara: Obj | undefined }>()   // una por formato (blanco y negro, color)
  const secretaria = () => {
    let act
    try { act = s.oficinas.requerirActiva() } catch { return undefined }
    const id = act.oficina.secretaria && typeof act.oficina.secretaria.agente === 'string' ? act.oficina.secretaria.agente : undefined
    const def = id ? act.oficina.agentes.find((a) => a.id === id) : undefined
    const avatar = def && esObjeto((def as { avatar?: unknown }).avatar) ? (def as { avatar: Obj }).avatar : undefined
    return id && def ? { id, nombre: def.nombre, ...(avatar ? { avatar } : {}) } : undefined
  }
  const router = s.router as Router
  const dirFirm = path.join(s.config.datosDir, 'charm')
  const bateria = new RegistroBateria(path.join(dirFirm, 'bateria.json'))
  let firm: { version: string; datos: Buffer } | undefined | null = null
  // los avisos de la oficina (push.ts se arma después que este módulo): el charm se suma como canal la primera vez que pregunta
  let enganchado = false
  const push = () => {
    const p = s.huecos.push as AvisosPush | undefined
    if (p && !enganchado) {
      enganchado = true
      p.canalesExtra.push({ activo: () => charm.activo(), quiere: paraElCharm, enviar: async (ms) => charm.recibir(ms) })
    }
    return p
  }
  const charm: Charm = new Charm({
    cara: (color) => {
      const sec = secretaria()
      if (!sec) return undefined
      const firma = firmaDe(sec.id, sec.avatar)
      const ultima = ultimas.get(color)
      if (ultima?.firma === firma) return ultima.cara
      if (pixel === null) pixel = CaraPixel.cargar(dirPixel(s.env))
      let cara: Obj | undefined
      try { cara = color ? pixel?.caraColor(sec.avatar, sec.id) : pixel?.cara(sec.avatar, sec.id) } catch { cara = undefined }
      ultimas.set(color, { firma, cara })
      return cara
    },
    transcribir: (wav) => {
      if (!audio) throw new ErrorAPI(503, 'No hay transcriptor de audio en esta instalación.')
      return audio.texto(wav)
    },
    secretaria,
    haciendo: () => {
      const sec = secretaria()
      if (!sec) return undefined
      try {
        const e = s.motor.actividad.vista(s.oficinas.requerirActiva().carpeta).get(sec.id)
        return e && (ActividadRegistro.globo(e.herramienta) ?? e.estado)
      } catch { return undefined }
    },
    chat: (cuerpo) => router.handle('POST', '/api/chat', {}, Buffer.from(JSON.stringify(cuerpo))),
    avisos: push,
    hablar: async (texto) => {
      const e = eleccionHabla(s)
      if (!e.op) throw new ErrorAPI(409, e.falta ?? 'La voz hablada está apagada (Ajustes › Voz).')
      return (await hablarRemoto({ ...e.op, formato: 'wav', tiempoMax: 30_000 }, texto)).audio
    },
    enVivo: async (agente, sesion) => {
      const r = await router.handle('GET', '/api/chat/vivo', { agent: agente, session: sesion })
      if (r.status !== 200) return undefined
      const j = JSON.parse(r.json.toString('utf8')) as Obj
      return j.activo === true && Array.isArray(j.pasos) ? (j.pasos as Obj[]) : undefined
    },
    sesiones: async (agente) => {
      const r = await router.handle('GET', '/api/sesiones', { agent: agente })
      if (r.status !== 200) return []
      const j = JSON.parse(r.json.toString('utf8')) as { sesiones?: { session: string; titulo: string; ts: number; n: number }[] }
      return Array.isArray(j.sesiones) ? j.sesiones : []
    },
    historial: async (agente, sesion) => {
      const r = await router.handle('GET', '/api/historial', { agent: agente, session: sesion })
      if (r.status !== 200) return []
      const j = JSON.parse(r.json.toString('utf8')) as { msgs?: { r: string; t: string; e?: boolean }[] }
      return Array.isArray(j.msgs) ? j.msgs : []
    },
    aprendizajes: {
      pendientes: async () => {
        const r = await router.handle('GET', '/api/aprendizajes', {})
        if (r.status !== 200) return []
        const j = JSON.parse(r.json.toString('utf8')) as { aprendizajes?: { id: number; tema: string; hecho: string; nombre?: string }[] }
        return Array.isArray(j.aprendizajes) ? j.aprendizajes : []
      },
      decidir: async (id, accion) => {
        const r = await router.handle('POST', `/api/aprendizajes/${id}/${accion}`, {}, Buffer.from('{}'))
        if (r.status !== 200) throw new ErrorAPI(r.status, 'No pude ' + (accion === 'sumar' ? 'sumarlo' : 'descartarlo') + '.')
        const j = JSON.parse(r.json.toString('utf8')) as Obj
        if (j.ok === false) throw new ErrorAPI(409, typeof j.error === 'string' ? j.error : 'No se pudo.')
      },
    },
    biblioteca: {
      lista: async () => {
        const r = await router.handle('GET', '/api/archivos', {})
        if (r.status !== 200) throw new ErrorAPI(r.status === 404 ? 503 : r.status, 'No pude ver la biblioteca.')
        const j = JSON.parse(r.json.toString('utf8')) as { archivos?: Obj[] }
        return Array.isArray(j.archivos) ? j.archivos : []
      },
      archivo: async (slug) => {
        const r = await router.handle('GET', '/api/archivos/' + encodeURIComponent(slug), {})
        if (r.status === 404) return undefined
        if (r.status !== 200) throw new ErrorAPI(r.status, 'No pude ver ese archivo.')
        const j = JSON.parse(r.json.toString('utf8')) as { archivo?: Obj }
        return esObjeto(j.archivo) ? j.archivo : undefined
      },
    },
    alCelu: async (m) => {
      const p = push()
      return p ? p.mandarATodos({ ...m, canal: 'respuestas' }) : 0
    },
    acciones: {
      deCharla: async (sesion) => {
        const r = await router.handle('GET', '/api/acciones', { sid: sesion })
        if (r.status !== 200) return []
        const j = JSON.parse(r.json.toString('utf8')) as { acciones?: { id: number; resumen: string; estado: string; creada: string }[] }
        return Array.isArray(j.acciones) ? j.acciones : []
      },
      deshacer: async (id) => {
        const r = await router.handle('POST', `/api/acciones/${id}/deshacer`, {}, Buffer.from('{}'))
        if (r.status !== 200 && r.status !== 202) {
          let msg = 'No se pudo deshacer.'
          try { const j = JSON.parse(r.json.toString('utf8')) as Obj; if (typeof j.error === 'string') msg = j.error } catch {}
          throw new ErrorAPI(r.status === 409 ? 409 : r.status, msg)
        }
      },
    },
    vivo: () => { try { const e = eleccionVivo(s); return e.motor === 'gemini' && !!e.op } catch { return false } },
    agenda: async () => {
      const r = await router.handle('GET', '/api/agenda', {})
      return r.status === 200 ? JSON.parse(r.json.toString('utf8')) as Obj : undefined
    },
    bateria,
    firmware: {
      leer: () => {
        if (firm === null) {
          try { firm = programaDeFirmware(fs.readFileSync(path.join(dirFirm, 'firmware.bin'))) } catch { firm = undefined }
        }
        return firm
      },
      guardar: (datos) => {
        const f = programaDeFirmware(datos)
        fs.mkdirSync(dirFirm, { recursive: true })
        fs.writeFileSync(path.join(dirFirm, 'firmware.bin.tmp'), f.datos)
        fs.renameSync(path.join(dirFirm, 'firmware.bin.tmp'), path.join(dirFirm, 'firmware.bin'))
        firm = f
        return { version: f.version }
      },
    },
  })
  s.router.registrarExtra(charm)
})
