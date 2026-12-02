// Bajar desde otra compu lo que arma la oficina en su propio disco (exportar la oficina, la mudanza): la app de escritorio
// conectada a una oficina remota y la versión web no ven la carpeta de Descargas del servidor (docs/plan-oficina-remota.md).
// Solo se bajan archivos que esta oficina anotó en esta corrida, por un id al azar (nunca por ruta), y por partes para no
// armar respuestas enormes:
//   GET /api/bajadas/:id?desde=<byte>  → {nombre, tam, desde, base64, fin}
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { atrapar, no404, no405, type Query, type RespuestaAPI, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'

/** Lo que va en cada parte (antes de pasarlo a base64). */
export const PARTE_BAJADA = 8 * 1024 * 1024
const MAX_ANOTADAS = 20

export class Bajadas implements SubRouter {
  private readonly anotadas = new Map<string, string>()

  /** Anota un archivo recién armado y devuelve su id para bajarlo. */
  anotar(ruta: string): string {
    const id = crypto.randomBytes(12).toString('base64url')
    this.anotadas.set(id, ruta)
    while (this.anotadas.size > MAX_ANOTADAS) this.anotadas.delete(this.anotadas.keys().next().value!)
    return id
  }

  async handle(method: string, p: string, query: Query): Promise<RespuestaAPI | null> {
    const m = /^\/api\/bajadas\/([A-Za-z0-9_-]{8,40})$/.exec(p)
    if (!m) return null
    return atrapar(async () => {
      if (method !== 'GET') return no405
      const ruta = this.anotadas.get(m[1]!)
      if (!ruta) return [404, { error: 'Ese archivo ya no está para bajar: armalo de nuevo.' }]
      let st: fs.Stats
      try { st = fs.statSync(ruta) } catch { return [404, { error: 'El archivo ya no está en la oficina.' }] }
      if (!st.isFile()) return no404
      const desde = Math.max(0, Math.floor(Number(query.desde) || 0))
      if (desde > st.size) return [400, { error: 'desde no válido' }]
      const largo = Math.min(PARTE_BAJADA, st.size - desde)
      const buf = Buffer.alloc(largo)
      const fd = fs.openSync(ruta, 'r')
      try { fs.readSync(fd, buf, 0, largo, desde) } finally { fs.closeSync(fd) }
      return [200, { nombre: path.basename(ruta), tam: st.size, desde, base64: buf.toString('base64'), fin: desde + largo >= st.size }]
    })
  }
}

export const bajadasDe = (s: Servicios) => s.huecos.bajadas as Bajadas | undefined

registrarModulo('bajadas', 78, (s) => {
  const b = new Bajadas()
  s.huecos.bajadas = b
  s.router.registrarExtra(b)
})
