// El charm (ESP32 con pantalla redonda y micrófonos; firmware/charm/): le habla a la secretaría de la oficina.
//   GET  /api/charm/estado          → {ok, secretaria: nombre | null}: para comprobar la conexión y mostrar con quién habla
//   POST /api/charm/voz {wav, sesion} → {texto, reply}: `wav` es el audio en base64 (WAV PCM 16 bits, 16 kHz mono) y `sesion` el
//                                      UUID de su charla (el charm lo guarda en su memoria y lo manda siempre: así la charla sigue)
//   GET  /api/charm/cara            → {ancho, alto, bits}: la cara de la secretaría en blanco y negro (1 bit por punto, filas de
//                                      ceil(ancho/8) bytes, el bit más alto es el de más a la izquierda, 1 = negro, en hexadecimal).
//                                      404 si todavía no hay. La arma la interfaz web (con el mismo dibujo pixel de la oficina) y la
//                                      sube con PUT /api/charm/cara cada vez que cambia la apariencia de la secretaría.
//   POST /api/charm/voz?sesion=<uuid> con el WAV tal cual (Content-Type: audio/wav): lo mismo sin el JSON ni el base64, que un
//                                      ESP32 con poca memoria agradece (un tercio menos de bytes y nada que codificar)
// El dispositivo entra con su token de alcance «charm» (dispositivos.ts), que solo vale en /api/charm/*: no abre nada más de la
// oficina. Acá el audio se transcribe con lo mismo que las notas de voz y el texto va a la secretaría como a una charla común.
import fs from 'node:fs'
import path from 'node:path'
import { audioDe, marcaNotaDeVoz } from './audio.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, objeto, type Obj } from './json.js'
import { atrapar, no404, no405, type Query, type Resp, type Router, type SubRouter } from './router.js'
import { escribirAtomico } from './oficina.js'
import { registrarModulo } from './servicios.js'
import { uuidValido } from './validar.js'

/** El audio viaja en base64 en el JSON: 60 s de WAV 16 kHz mono son ~2 MB (~2,6 MB en base64). */
const maxCuerpoCharm = 4 * 1024 * 1024
/** Lo más que puede durar lo que se le dice al charm de una vez. */
export const maxSegundosCharm = 60

export type DepsCharm = {
  /** La cara guardada (charm-cara.json): leer y guardar. */
  cara: { leer: () => Obj | undefined; guardar: (c: Obj) => void }
  /** WAV → texto (audio.ts). */
  transcribir: (wav: Buffer) => Promise<string>
  /** La secretaría de la oficina abierta: {id, nombre}; undefined si no hay oficina o nadie la atiende. */
  secretaria: () => { id: string; nombre: string } | undefined
  /** POST /api/chat del núcleo → su respuesta (status, cuerpo JSON). */
  chat: (cuerpo: Obj) => Promise<{ status: number; json: Buffer }>
}

export class Charm implements SubRouter {
  constructor(private readonly d: DepsCharm) {}

  async handle(method: string, p: string, q: Query, body?: Buffer) {
    if (p !== '/api/charm' && !p.startsWith('/api/charm/')) return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/charm/estado') return method === 'GET' ? [200, { ok: true, secretaria: this.d.secretaria()?.nombre ?? null }] : no405
      if (p === '/api/charm/voz') return method === 'POST' ? this.voz(body, q) : no405
      if (p === '/api/charm/cara') {
        if (method === 'GET') { const c = this.d.cara.leer(); return c ? [200, c] : [404, { error: 'Todavía no hay una cara para el charm.' }] }
        if (method === 'PUT') return this.guardarCara(body)
        return no405
      }
      return no404
    })
  }

  private guardarCara(body?: Buffer): Resp {
    const b = objeto(body, 16 * 1024)
    const w = b.ancho, h = b.alto
    if (typeof w !== 'number' || typeof h !== 'number' || !Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 96 || h > 96) throw new ErrorAPI(400, 'El tamaño de la cara no es válido (hasta 96 × 96).')
    if (typeof b.bits !== 'string' || !/^[0-9a-fA-F]+$/.test(b.bits) || b.bits.length !== Math.ceil(w / 8) * h * 2) throw new ErrorAPI(400, 'Los puntos de la cara no coinciden con su tamaño.')
    this.d.cara.guardar({ ancho: w, alto: h, bits: b.bits.toLowerCase() })
    return [200, { ok: true }]
  }

  private async voz(body: Buffer | undefined, q: Query): Promise<Resp> {
    let wav: Buffer, sesion: unknown
    if (body && body.length > 12 && body.toString('ascii', 0, 4) === 'RIFF') {
      // el WAV tal cual, con la sesión en la dirección
      if (body.length > maxCuerpoCharm) throw new ErrorAPI(413, 'El audio es demasiado largo.')
      wav = body; sesion = q.sesion
    } else {
      const b = objeto(body, maxCuerpoCharm)
      if (typeof b.wav !== 'string' || b.wav === '') throw new ErrorAPI(400, 'Falta «wav» (el audio en base64).')
      wav = Buffer.from(b.wav.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64'); sesion = b.sesion
    }
    if (typeof sesion !== 'string' || !uuidValido(sesion)) throw new ErrorAPI(400, 'Falta «sesion» (un UUID).')
    const sec = this.d.secretaria()
    if (!sec) throw new ErrorAPI(409, 'La oficina no tiene una secretaría que atienda: abrí la oficina y elegí quién la atiende.')
    const texto = await this.d.transcribir(wav)
    const r = await this.d.chat({ agent: sec.id, message: marcaNotaDeVoz + texto, session: sesion.toLowerCase() })
    let j: unknown
    try { j = JSON.parse(r.json.toString('utf8')) } catch { j = undefined }
    if (r.status !== 200) throw new ErrorAPI(r.status >= 400 ? r.status : 502, esObjeto(j) && typeof j.error === 'string' ? j.error : 'La secretaría no pudo responder.')
    return [200, { texto, reply: esObjeto(j) && typeof j.reply === 'string' ? j.reply : '' }]
  }
}

registrarModulo('charm', 83, (s) => {
  const audio = audioDe(s)
  const archivoCara = path.join(s.config.datosDir, 'charm-cara.json')
  s.router.registrarExtra(new Charm({
    cara: {
      leer: () => { try { const j = JSON.parse(fs.readFileSync(archivoCara, 'utf8')); return esObjeto(j) ? j : undefined } catch { return undefined } },
      guardar: (c) => { fs.mkdirSync(path.dirname(archivoCara), { recursive: true }); escribirAtomico(JSON.stringify(c), archivoCara) },
    },
    transcribir: (wav) => {
      if (!audio) throw new ErrorAPI(503, 'No hay transcriptor de audio en esta instalación.')
      return audio.texto(wav)
    },
    secretaria: () => {
      let act
      try { act = s.oficinas.requerirActiva() } catch { return undefined }
      const id = act.oficina.secretaria && typeof act.oficina.secretaria.agente === 'string' ? act.oficina.secretaria.agente : undefined
      const def = id ? act.oficina.agentes.find((a) => a.id === id) : undefined
      return id && def ? { id, nombre: def.nombre } : undefined
    },
    chat: (cuerpo) => (s.router as Router).handle('POST', '/api/chat', {}, Buffer.from(JSON.stringify(cuerpo))),
  }))
})
