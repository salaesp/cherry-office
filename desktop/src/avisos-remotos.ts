// Avisos de una oficina remota (docs/plan-oficina-remota.md, etapa 3). En modo local salen de `backend.avisos`, en proceso;
// conectada a otra máquina, la app hace lo mismo que la de Android (android/…/AvisosNativos.kt): se anota en la oficina como
// `nativo:<id>` (POST /api/push/suscribir) y espera los avisos con GET /api/push/nativo/esperar, que queda abierto hasta que
// hay algo nuevo o pasan ~45 s. Cada aviso viene armado de la oficina (backend/src/push.ts): título, texto, `url` (un #/…
// de la interfaz), `tag` y `botones`; un botón vuelve con POST /api/push/accion {aviso: tag, accion}.
//   userData/avisos.json   { id }  (el id de esta app en la oficina; por dónde va la cola queda en memoria: al abrir la app
//   no aparecen de golpe los avisos de mientras estuvo cerrada, eso lo muestra la Bandeja)
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OficinaRemota } from './remoto.js'

export type AvisoRemoto = {
  titulo?: string; texto?: string; url?: string; tag?: string; detalle?: string
  botones?: { id: string; titulo: string; fuerte?: boolean; escribir?: boolean }[]
}

type Estado = { id: string; desde?: string; epoca?: string }

const ESPERA_MS = 45_000
const PAUSA_MIN = 5_000
const PAUSA_MAX = 60_000

export class AvisosRemotos {
  private corriendo = false
  private estado: Estado
  private readonly archivo: string

  constructor(carpeta: string, private readonly oficina: OficinaRemota, private readonly mostrar: (a: AvisoRemoto) => void,
    private readonly dormir: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
    this.archivo = path.join(carpeta, 'avisos.json')
    let e: Partial<Estado> = {}
    try { e = JSON.parse(fs.readFileSync(this.archivo, 'utf8')) } catch { /* primera vez */ }
    this.estado = { id: typeof e.id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(e.id) ? e.id : `escritorio-${randomUUID()}` }
    this.guardar()
  }

  get endpoint() { return `nativo:${this.estado.id}` }

  private guardar() {
    try { fs.mkdirSync(path.dirname(this.archivo), { recursive: true }); fs.writeFileSync(this.archivo, JSON.stringify({ id: this.estado.id })) } catch { /* */ }
  }

  private async anotar(): Promise<boolean> {
    const nombre = `App en ${os.hostname().replace(/\.local$/i, '')}`.slice(0, 60)
    const r = await this.oficina.pedir('POST', '/api/push/suscribir', Buffer.from(JSON.stringify({ nativo: { id: this.estado.id }, nombre })))
    return r.status === 200
  }

  /** Arranca el bucle (una sola vez). Termina con `parar()` o si la oficina ya no reconoce a la app (401). */
  iniciar() {
    if (this.corriendo) return
    this.corriendo = true
    void this.bucle()
  }

  parar() { this.corriendo = false }

  /** Al desconectarse: que la oficina deje de juntarle avisos. */
  async borrar() {
    this.parar()
    await this.oficina.pedir('POST', '/api/push/desuscribir', Buffer.from(JSON.stringify({ endpoint: this.endpoint }))).catch(() => {})
    try { fs.rmSync(this.archivo, { force: true }) } catch { /* */ }
  }

  /** Un botón de un aviso (en Mac). */
  async accion(tag: string, accion: string) {
    await this.oficina.pedir('POST', '/api/push/accion', Buffer.from(JSON.stringify({ aviso: tag, accion })))
  }

  private async bucle() {
    let pausa = PAUSA_MIN
    let anotada = false
    while (this.corriendo) {
      if (!anotada) {
        anotada = await this.anotar()
        if (!anotada) { await this.dormir(pausa); pausa = Math.min(pausa * 2, PAUSA_MAX); continue }
      }
      // la primera vez, una consulta que vuelve enseguida (para saber por dónde va la cola sin mostrar lo viejo); después,
      // la que queda esperando
      const primera = this.estado.epoca === undefined
      const q = new URLSearchParams({ id: this.estado.id, ms: primera ? '0' : String(ESPERA_MS) })
      if (this.estado.desde) q.set('desde', this.estado.desde)
      if (this.estado.epoca) q.set('epoca', this.estado.epoca)
      const r = await this.oficina.pedir('GET', `/api/push/nativo/esperar?${q}`)
      if (!this.corriendo) break
      if (r.status === 401) break                                  // la revocaron: main.ts vuelve a la pantalla de vincular
      if (r.status === 404) { anotada = false; continue }          // la oficina la olvidó (la borraron de la lista): se anota de nuevo
      if (r.status !== 200) { await this.dormir(pausa); pausa = Math.min(pausa * 2, PAUSA_MAX); continue }
      pausa = PAUSA_MIN
      let d: { epoca?: unknown; ultimo?: unknown; mensajes?: unknown } = {}
      try { d = JSON.parse(r.cuerpo.toString('utf8')) } catch { continue }
      // otra época (la oficina se reinició): la oficina manda todo lo de su cola nueva, que es posterior al reinicio
      if (typeof d.epoca === 'string') this.estado.epoca = d.epoca
      if (typeof d.ultimo === 'number') this.estado.desde = String(d.ultimo)
      if (primera) continue
      for (const m of Array.isArray(d.mensajes) ? d.mensajes : []) if (m && typeof m === 'object') this.mostrar(m as AvisoRemoto)
    }
    this.corriendo = false
  }
}
