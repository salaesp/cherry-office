// El charm (ESP32 con pantalla y micrófonos; firmware/charm/): le habla a la secretaría de la oficina.
//   GET  /api/charm/estado          → {ok, secretaria: nombre | null}: para comprobar la conexión y mostrar con quién habla
//   POST /api/charm/voz {wav, sesion} → {texto, reply}: `wav` es el audio en base64 (WAV PCM 16 bits, 16 kHz mono) y `sesion` el
//                                      UUID de su charla (el charm lo guarda en su memoria y lo manda siempre: así la charla sigue)
//   GET  /api/charm/cara            → {ancho, alto, bits}: la cara de la secretaría en blanco y negro (1 bit por punto, filas de
//                                      ceil(ancho/8) bytes, el bit más alto es el de más a la izquierda, 1 = negro, en hexadecimal).
//                                      La arma la propia oficina con el mismo dibujo pixel de la interfaz (charm-cara.ts), sin navegador;
//                                      404 si no hay secretaría o no se pudo dibujar.
//   GET  /api/charm/cara?color=1    → {ancho, alto, rgba}: la misma cara a color, para la pantalla LCD (20 × 20, 4 bytes por punto:
//                                      rojo, verde, azul y opacidad 0 o 255, por filas, en hexadecimal)
//   POST /api/charm/voz?sesion=<uuid> con el WAV tal cual (Content-Type: audio/wav): lo mismo sin el JSON ni el base64, que un
//                                      ESP32 con poca memoria agradece (un tercio menos de bytes y nada que codificar)
// El dispositivo entra con su token de alcance «charm» (dispositivos.ts), que solo vale en /api/charm/*: no abre nada más de la
// oficina. Acá el audio se transcribe con lo mismo que las notas de voz y el texto va a la secretaría como a una charla común.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CaraPixel, firmaDe } from './charm-cara.js'
import { audioDe, marcaNotaDeVoz } from './audio.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, objeto, type Obj } from './json.js'
import { atrapar, no404, no405, type Query, type Resp, type Router, type SubRouter } from './router.js'
import { registrarModulo } from './servicios.js'
import { uuidValido } from './validar.js'

/** El audio viaja en base64 en el JSON: 60 s de WAV 16 kHz mono son ~2 MB (~2,6 MB en base64). */
const maxCuerpoCharm = 4 * 1024 * 1024
/** Lo más que puede durar lo que se le dice al charm de una vez. */
export const maxSegundosCharm = 60

export type DepsCharm = {
  /** La cara de la secretaría de ahora: en blanco y negro ({ancho, alto, bits}) o, con `color`, a color ({ancho, alto, rgba}); undefined si no hay. */
  cara: (color: boolean) => Obj | undefined
  /** WAV → texto (audio.ts). */
  transcribir: (wav: Buffer) => Promise<string>
  /** La secretaría de la oficina abierta: {id, nombre, avatar}; undefined si no hay oficina o nadie la atiende. */
  secretaria: () => { id: string; nombre: string; avatar?: Obj } | undefined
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
        if (method !== 'GET') return no405
        const c = this.d.cara(q.color === '1')
        return c ? [200, c] : [404, { error: 'No hay una cara para el charm.' }]
      }
      return no404
    })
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
  s.router.registrarExtra(new Charm({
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
    chat: (cuerpo) => (s.router as Router).handle('POST', '/api/chat', {}, Buffer.from(JSON.stringify(cuerpo))),
  }))
})
