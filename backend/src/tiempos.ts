// Tiempos de arranque de la interfaz (Ajustes › General › «Exportar, mudanza, tiempos y borrar» › Tiempos de arranque).
// Cada vez que se abre la oficina (la web, el celular, la app de Android) la interfaz mide en qué se le fue el tiempo
// hasta quedar lista (ui/tiempos.js) y lo manda acá. Se guardan los últimos MAX_ARRANQUES en la carpeta de datos de la
// app, para ver desde cualquier lado qué es lo lento (la red por Tailscale, los datos o armar la pantalla):
//   POST   /api/tiempos  {donde, total, etapas, pedidos, contexto}  → {ok}
//   GET    /api/tiempos                                             → {arranques: [...]} (el más nuevo primero)
//   DELETE /api/tiempos                                             → {ok}
import fs from 'node:fs'
import path from 'node:path'
import { esObjeto, objeto, type Obj } from './json.js'
import { escribirAtomico } from './oficina.js'
import { atrapar, no405, type RespuestaAPI, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'

export const MAX_ARRANQUES = 20
const MAX_PEDIDOS = 40
const ETAPAS = ['red', 'interfaz', 'datos', 'armar'] as const
const DONDES = ['android', 'celular', 'compu', 'escritorio']

/** Milisegundos razonables (0 a 10 minutos), redondeados; si no, undefined. */
function ms(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 600_000 ? Math.round(v) : undefined
}
const corto = (v: unknown, n = 60): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined)

/** Lo que manda la interfaz, limpio: solo números y textos cortos que se conocen, nada que se pueda inflar. */
export function limpiarArranque(d: Obj, fecha = new Date()): Obj {
  const total = ms(d.total)
  if (total === undefined) throw new Error('total')
  const etapas: Obj = {}
  const e = esObjeto(d.etapas) ? d.etapas : {}
  for (const k of ETAPAS) { const v = ms(e[k]); if (v !== undefined) etapas[k] = v }
  const pedidos = (Array.isArray(d.pedidos) ? d.pedidos : []).slice(0, MAX_PEDIDOS).flatMap((p) => {
    if (!esObjeto(p)) return []
    const ruta = corto(p.ruta, 80), t = ms(p.ms), desde = ms(p.desde)
    if (!ruta || !ruta.startsWith('/api/') || t === undefined) return []
    return [{ ruta, ms: t, ...(desde !== undefined ? { desde } : {}), ...(p.error === true ? { error: true } : {}) }]
  })
  const c = esObjeto(d.contexto) ? d.contexto : {}
  const contexto: Obj = {}
  for (const k of ['conexion', 'version', 'origen']) { const v = corto(c[k], 40); if (v) contexto[k] = v }
  for (const k of ['visible', 'recarga', 'sw', 'cortado', 'copia']) if (typeof c[k] === 'boolean') contexto[k] = c[k]
  for (const k of ['scripts', 'scriptsRed', 'kbRed', 'nucleos', 'memoria', 'montada']) {
    const v = c[k]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e6) contexto[k] = Math.round(v * 10) / 10
  }
  const donde = typeof d.donde === 'string' && DONDES.includes(d.donde) ? d.donde : 'compu'
  return { fecha: fecha.toISOString(), donde, total, etapas, pedidos, contexto }
}

export class Tiempos implements SubRouter {
  private lista: Obj[] | undefined
  constructor(private readonly archivo: string) {}

  arranques(): Obj[] {
    if (this.lista) return this.lista
    try {
      const d = JSON.parse(fs.readFileSync(this.archivo, 'utf8'))
      this.lista = Array.isArray(d) ? d.filter(esObjeto).slice(0, MAX_ARRANQUES) : []
    } catch { this.lista = [] }
    return this.lista
  }

  anotar(a: Obj) {
    this.lista = [a, ...this.arranques()].slice(0, MAX_ARRANQUES)
    this.guardar()
  }

  borrar() { this.lista = []; this.guardar() }

  private guardar() {
    try {
      fs.mkdirSync(path.dirname(this.archivo), { recursive: true })
      escribirAtomico(JSON.stringify(this.lista), this.archivo)
    } catch { /* medir no puede romper nada */ }
  }

  async handle(method: string, p: string, _q: unknown, body?: Buffer): Promise<RespuestaAPI | null> {
    if (p !== '/api/tiempos') return null
    return atrapar(async () => {
      if (method === 'GET') return [200, { arranques: this.arranques() }]
      if (method === 'DELETE') { this.borrar(); return [200, { ok: true }] }
      if (method !== 'POST') return no405
      let a: Obj
      try { a = limpiarArranque(objeto(body, 20_000)) } catch { return [400, { error: 'pedido inválido' }] }
      this.anotar(a)
      return [200, { ok: true }]
    })
  }
}

registrarModulo('tiempos', 79, (s: Servicios) => {
  s.router.registrarExtra(new Tiempos(path.join(s.config.datosDir, 'tiempos-arranque.json')))
})
