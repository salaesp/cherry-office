// Trabajos de fondo que no son corridas de agentes: traer anteriores de WhatsApp, leerlos para la memoria, transcribir notas
// de voz, instalar OpenCode, armar una mudanza, exportar o importar la oficina… El front los muestra en «Trabajando
// ahora» (Hoy y la Bandeja) con una barra, y una tostada al terminar (trabajos.js). Viajan en GET /api/actividad.
//
// Dos maneras de aportar:
// - `fuentes`: una función que arma la lista con el estado que el módulo ya lleva (WhatsApp, el transcriptor, OpenCode).
// - `empezar()`: para lo que no tiene estado propio (la mudanza, el paquete); devuelve con qué avisar el avance y el final.
// Lo terminado se queda un rato (`retencion`) con estado listo/fallo: así el front, que lo vio activo, se entera del final.
import type { Obj } from './json.js'

export type EstadoTrabajo = 'activo' | 'pausa' | 'listo' | 'fallo'

export type Trabajo = {
  /** Estable mientras dura (p. ej. `wa-anteriores:<jid>`): el front lo sigue para saber cuándo termina. */
  id: string
  /** whatsapp | memoria | voz | motor | mudanza | oficina */
  tipo: string
  titulo: string
  /** La bajada: cuánto lleva, en palabras («150 mensajes · hasta 500»). */
  sub?: string
  /** Avance de 0 a 1, si se sabe; sin él la fila va sin barra. */
  pct?: number
  estado: EstadoTrabajo
  /** Con pausa: cuándo sigue (ms). */
  sigue?: number
  /** Al terminar: el texto de la tostada. Sin él, termina sin tostada. */
  fin?: string
  /** Qué abre tocar la fila o el botón de la tostada: `ajustes:<sección>` | `memoria`. */
  abrir?: string
  /** Momento del último cambio de estado (ms). */
  cuando: number
}

export type FuenteTrabajos = () => Trabajo[]

export type Avance = {
  avanzar(p: { sub?: string; pct?: number }): void
  terminar(fin?: string, abrir?: string): void
  /** Sin texto, termina mal sin tostada (cuando la pantalla que lo pidió ya muestra el error). */
  fallar(texto?: string): void
}

export class Trabajos {
  static readonly retencion = 2 * 60_000
  readonly fuentes: FuenteTrabajos[] = []
  private propios = new Map<string, Trabajo>()

  constructor(private readonly reloj: () => number = () => Date.now()) {}

  /** Un trabajo sin estado propio. Si ya había uno con ese id, lo reemplaza. */
  empezar(t: { id: string; tipo: string; titulo: string; sub?: string; pct?: number; abrir?: string }): Avance {
    const tr: Trabajo = { ...t, estado: 'activo', cuando: this.reloj() }
    this.propios.set(t.id, tr)
    const vigente = () => this.propios.get(t.id) === tr && tr.estado === 'activo'
    return {
      avanzar: (p) => {
        if (!vigente()) return
        if (p.sub !== undefined) tr.sub = p.sub
        if (p.pct !== undefined) tr.pct = Math.max(0, Math.min(1, p.pct))
      },
      terminar: (fin, abrir) => {
        if (!vigente()) return
        tr.estado = 'listo'; tr.pct = 1; tr.cuando = this.reloj()
        if (fin !== undefined) tr.fin = fin
        if (abrir !== undefined) tr.abrir = abrir
      },
      fallar: (texto) => {
        if (!vigente()) return
        tr.estado = 'fallo'; tr.cuando = this.reloj()
        if (texto) tr.fin = texto
      },
    }
  }

  /** Los activos y los terminados hace poco, en el orden en que llegan. Una fuente que falla no tapa a las demás. */
  lista(): Trabajo[] {
    const ahora = this.reloj()
    for (const [id, t] of this.propios) if (t.estado !== 'activo' && ahora - t.cuando > Trabajos.retencion) this.propios.delete(id)
    const out: Trabajo[] = []
    for (const f of this.fuentes) {
      try { out.push(...f()) } catch {}
    }
    out.push(...this.propios.values())
    return out.filter((t) => t.estado === 'activo' || t.estado === 'pausa' || ahora - t.cuando <= Trabajos.retencion)
  }

  json(): Obj[] {
    return this.lista().map((t) => {
      const o: Obj = { id: t.id, tipo: t.tipo, titulo: t.titulo, estado: t.estado }
      if (t.sub) o.sub = t.sub
      if (t.pct !== undefined && Number.isFinite(t.pct)) o.pct = Math.round(Math.max(0, Math.min(1, t.pct)) * 1000) / 1000
      if (t.sigue !== undefined) o.sigue = t.sigue
      if (t.fin) o.fin = t.fin
      if (t.abrir) o.abrir = t.abrir
      return o
    })
  }
}

/** «120 MB», «3,4 GB», «800 KB»: para la bajada de los trabajos que mueven archivos. */
export function tamTrabajo(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}

/** Mientras corre `f`, cada medio segundo le pregunta a `medir` cuánto va y lo pasa a `a` (el avance que se cuenta solo). */
export async function conAvance<T>(a: Avance, medir: () => { sub?: string; pct?: number }, f: () => Promise<T>): Promise<T> {
  const t = setInterval(() => { try { a.avanzar(medir()) } catch {} }, 500)
  t.unref?.()
  try { return await f() } finally { clearInterval(t) }
}
