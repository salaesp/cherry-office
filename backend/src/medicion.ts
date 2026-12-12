// Modo medición: mientras no se usa Claude en otro lado, compara cuánto sube el uso del plan (la ventana de 5 horas y la
// semanal, de uso-claude.ts) con los dólares que gastan los agentes (tabla `costos`, de todas las oficinas: el plan es uno
// solo). De ahí sale cuántos puntos del plan es cada dólar; al terminar se puede guardar (tasas.ts), para el nivel en que
// corrió todo si fue uno solo, o como la general.
//
// Una medición a la vez, guardada en `meta` (sobrevive a un reinicio). Mientras mide, cada 2 minutos se toma una muestra
// (el % de cada ventana y los dólares desde el arranque). Si el % sube mucho más de lo que explica lo que gastó la oficina,
// se marca «Claude usado afuera» y se pregunta cómo seguir. Si la ventana de 5 horas se reinicia, termina con lo que tenía.
//
//   GET  /api/medicion                         → {medicion: Estado | null, tasas}
//   POST /api/medicion            {minutos, modo}   → empieza (minutos 0 = hasta que la frenen)
//   POST /api/medicion/terminar                → termina con lo medido (queda «lista» para decidir)
//   POST /api/medicion/cancelar                → la descarta
//   POST /api/medicion/afuera     {accion: 'antes'|'reiniciar'|'seguir'}
//   POST /api/medicion/usar                    → guarda la tasa medida
//   POST /api/medicion/descartar               → no la guarda
import { ErrorAPI } from './errores.js'
import { objeto, type Obj } from './json.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import type { Store } from './store.js'
import { guardarTasa, nivelesTasa, tasasEnUso, type Tasa } from './tasas.js'
import type { Uso } from './uso-claude.js'

export type Muestra = { t: number; p5: number; ps: number; usd: number }
export type Medicion = {
  id: number
  /** ms */
  inicio: number
  /** ms; 0 = hasta que la frenen */
  fin: number
  minutos: number
  modo: 'general' | 'nivel'
  estado: 'midiendo' | 'lista' | 'cancelada' | 'usada' | 'descartada'
  base: Muestra
  muestras: Muestra[]
  /** el % subió mucho más de lo que gastó la oficina: desde qué muestra (índice en `muestras`) */
  afuera?: { desde: number; t: number }
  /** se eligió seguir igual después de un aviso de uso afuera */
  ignorarAfuera?: boolean
  /** por qué terminó sola */
  nota?: 'tiempo' | 'reinicio'
  terminada?: number
}

export const CADA_MS = 120_000
/** Lo mínimo que tiene que subir el % de una ventana para que la cuenta diga algo (viene con un decimal). */
export const MIN_PCT = 1
const CLAVE = 'medicion'

/** La tasa entre la base y una muestra: puntos por dólar de cada ventana (null si todavía no alcanza). La semanal, si
 *  subió menos de MIN_PCT, sale de la de 5 horas con la relación de las tasas en uso. */
export function tasaEntre(base: Muestra, m: Muestra, relacion: number): { cinco_horas: number | null; semana: number | null; semanaDirecta: boolean } {
  const usd = m.usd - base.usd, d5 = m.p5 - base.p5, ds = m.ps - base.ps
  if (!(usd > 0)) return { cinco_horas: null, semana: null, semanaDirecta: false }
  const c = d5 >= MIN_PCT ? d5 / usd : null
  if (ds >= MIN_PCT) return { cinco_horas: c, semana: ds / usd, semanaDirecta: true }
  return { cinco_horas: c, semana: c !== null ? c * relacion : null, semanaDirecta: false }
}

/** ¿Entre dos muestras seguidas el % de 5 horas subió mucho más de lo que explica lo gastado? (con la tasa esperada) */
export function huboAfuera(a: Muestra, b: Muestra, esperada: number): boolean {
  const dp = b.p5 - a.p5, esperado = Math.max(0, b.usd - a.usd) * esperada
  return dp >= MIN_PCT && dp > esperado * 3 + 0.5
}

export class Medidor {
  private timer?: ReturnType<typeof setInterval>
  private tomando?: Promise<void>
  constructor(private readonly op: {
    store: Store
    fabrica: Tasa
    leerUso: (forzar: boolean) => Promise<Uso>
    /** dólares gastados desde `desde` (segundos epoch), en todas las oficinas, y por nivel */
    gastado?: (desde: number) => { usd: number; modelos: Record<string, number>; corridas: number; agentes: Record<string, number> }
    alTerminar?: (m: Medicion) => void
    ahora?: () => number
  }) {
    if (this.actual()?.estado === 'midiendo') this.arrancarTimer()
  }

  private get ahora() { return (this.op.ahora ?? Date.now)() }

  actual(): Medicion | undefined {
    try { const v = this.op.store.meta(CLAVE); return v ? JSON.parse(v) as Medicion : undefined } catch { return undefined }
  }
  private guardar(m: Medicion) { this.op.store.fijarMeta(CLAVE, JSON.stringify(m)) }

  gastado(desde: number) {
    if (this.op.gastado) return this.op.gastado(desde)
    const db = this.op.store.db
    const tot = db.query('SELECT COALESCE(SUM(costo),0) AS s, COUNT(*) AS n FROM costos WHERE ts>=?', [desde])[0]
    const modelos: Record<string, number> = {}, agentes: Record<string, number> = {}
    for (const f of db.query('SELECT modelo AS k, SUM(costo) AS s FROM costos WHERE ts>=? GROUP BY modelo', [desde])) modelos[String(f.k ?? '')] = Number(f.s) || 0
    for (const f of db.query("SELECT agente AS k, SUM(costo) AS s FROM costos WHERE ts>=? AND agente<>'' GROUP BY agente", [desde])) agentes[String(f.k ?? '')] = Number(f.s) || 0
    return { usd: Number(tot?.s) || 0, corridas: Number(tot?.n) || 0, modelos, agentes }
  }

  private async muestra(m: Pick<Medicion, 'inicio'>, forzar: boolean): Promise<Muestra | undefined> {
    const u = await this.op.leerUso(forzar)
    const p5 = u.cinco_horas?.pct, ps = u.semana?.pct
    if (u.fuente !== 'cuenta' || typeof p5 !== 'number' || typeof ps !== 'number') return undefined
    return { t: this.ahora, p5, ps, usd: this.gastado(m.inicio / 1000).usd }
  }

  /** El nivel en que corrió casi todo (90 % de lo gastado o más), si hay uno. */
  nivelDe(m: Medicion): string | undefined {
    const g = this.gastado(m.inicio / 1000)
    if (!(g.usd > 0)) return undefined
    for (const n of nivelesTasa) if ((g.modelos[n] ?? 0) >= g.usd * 0.9) return n
    return undefined
  }

  /** La tasa con la que se compara (la del nivel si corrió en uno solo, si no la general) y la relación semana / 5 horas. */
  private referencia(m: Medicion) {
    const t = tasasEnUso(this.op.store, this.op.fabrica), nivel = m.modo === 'nivel' ? this.nivelDe(m) : undefined
    const ref = nivel ? t.de(nivel) : t.general
    return { ref, nivel, relacion: ref.semana / ref.cinco_horas }
  }

  /** La medición para la interfaz y la Live Update. */
  estado(): Obj | null {
    const m = this.actual()
    if (!m) return null
    const { ref, nivel, relacion } = this.referencia(m)
    const hasta = m.afuera ? m.muestras.slice(0, m.afuera.desde) : m.muestras
    const ult = hasta[hasta.length - 1] ?? m.base
    const conAfuera = m.muestras[m.muestras.length - 1] ?? m.base
    const g = this.gastado(m.inicio / 1000)
    const tasa = tasaEntre(m.base, ult, relacion)
    const serie = [m.base, ...m.muestras].map((x) => ({ t: x.t, tasa: tasaEntre(m.base, x, relacion).cinco_horas }))
    return {
      ...m, base: m.base, muestras: undefined, serie,
      subio: { cinco_horas: ult.p5 - m.base.p5, semana: ult.ps - m.base.ps },
      usd: m.estado === 'midiendo' && !m.afuera ? g.usd : ult.usd - m.base.usd,
      corridas: g.corridas, agentes: g.agentes, modelos: g.modelos,
      tasa, enUso: ref, ...(nivel ? { nivel } : {}),
      ...(m.afuera ? { conAfuera: tasaEntre(m.base, conAfuera, relacion) } : {}),
    }
  }

  async empezar(minutos: number, modo: 'general' | 'nivel'): Promise<Obj | null> {
    if (this.actual()?.estado === 'midiendo') throw new ErrorAPI(409, 'Ya hay una medición en curso.')
    const inicio = this.ahora
    const base = await this.muestra({ inicio }, true)
    if (!base) throw new ErrorAPI(409, 'No puedo leer tu uso de Claude ahora: hace falta la cuenta para medir.')
    const m: Medicion = { id: Math.round(inicio / 1000), inicio, fin: minutos > 0 ? inicio + minutos * 60_000 : 0, minutos, modo, estado: 'midiendo', base: { ...base, usd: 0 }, muestras: [] }
    this.guardar(m)
    this.arrancarTimer()
    return this.estado()
  }

  /** Una vuelta: la muestra nueva, el aviso de uso afuera, el reinicio de la ventana y el fin por tiempo. */
  tomar(forzar = false): Promise<void> {
    this.tomando ??= this.tomarYa(forzar).finally(() => { this.tomando = undefined })
    return this.tomando
  }
  private async tomarYa(forzar: boolean) {
    const m = this.actual()
    if (!m || m.estado !== 'midiendo') { this.pararTimer(); return }
    const s = await this.muestra(m, forzar).catch(() => undefined)
    const fresca = this.actual()
    if (!fresca || fresca.id !== m.id || fresca.estado !== 'midiendo') return
    if (s) {
      const prev = fresca.muestras[fresca.muestras.length - 1] ?? fresca.base
      if (s.p5 + 0.05 < prev.p5) { this.cerrar(fresca, 'reinicio'); return }
      fresca.muestras.push(s)
      if (!fresca.afuera && !fresca.ignorarAfuera && huboAfuera(prev, s, this.referencia(fresca).ref.cinco_horas))
        fresca.afuera = { desde: fresca.muestras.length - 1, t: s.t }
      this.guardar(fresca)
    }
    if (fresca.fin > 0 && this.ahora >= fresca.fin) this.cerrar(this.actual()!, 'tiempo')
  }

  private cerrar(m: Medicion, nota?: Medicion['nota']) {
    // con uso de afuera sin resolver, se queda con lo de antes
    if (m.afuera && !m.ignorarAfuera) { m.muestras = m.muestras.slice(0, m.afuera.desde); delete m.afuera }
    m.estado = 'lista'
    m.terminada = this.ahora
    if (nota) m.nota = nota
    this.guardar(m)
    this.pararTimer()
    try { this.op.alTerminar?.(m) } catch {}
  }

  async terminar(): Promise<Obj | null> {
    const m = this.actual()
    if (!m || m.estado !== 'midiendo') throw new ErrorAPI(409, 'No hay una medición en curso.')
    await this.tomar(true)
    const f = this.actual()
    if (f && f.estado === 'midiendo') this.cerrar(f)
    return this.estado()
  }

  cancelar(): Obj | null {
    const m = this.actual()
    if (!m || m.estado !== 'midiendo') throw new ErrorAPI(409, 'No hay una medición en curso.')
    m.estado = 'cancelada'
    this.guardar(m)
    this.pararTimer()
    return this.estado()
  }

  async afuera(accion: string): Promise<Obj | null> {
    const m = this.actual()
    if (!m || m.estado !== 'midiendo' || !m.afuera) throw new ErrorAPI(409, 'No hay nada que resolver.')
    if (accion === 'antes') this.cerrar(m)
    else if (accion === 'seguir') { delete m.afuera; m.ignorarAfuera = true; this.guardar(m) }
    else if (accion === 'reiniciar') {
      const s = await this.muestra(m, true)
      if (!s) throw new ErrorAPI(409, 'No puedo leer tu uso de Claude ahora.')
      // arranca de nuevo desde acá, con el mismo tiempo que se había elegido
      const inicio = this.ahora
      Object.assign(m, { inicio, fin: m.minutos > 0 ? inicio + m.minutos * 60_000 : 0, base: { ...s, usd: 0 }, muestras: [] })
      delete m.afuera
      this.guardar(m)
    } else throw new ErrorAPI(400, 'Esa acción no existe.')
    return this.estado()
  }

  /** Guarda la tasa medida: para el nivel si corrió todo en uno (y se pidió por nivel), si no como la general. */
  usar(): Obj | null {
    const m = this.actual()
    const e = this.estado()
    if (!m || m.estado !== 'lista' || !e) throw new ErrorAPI(409, 'No hay una medición lista.')
    const t = e.tasa as ReturnType<typeof tasaEntre>
    if (t.cinco_horas === null || t.semana === null) throw new ErrorAPI(409, `El uso no subió lo suficiente (al menos ${MIN_PCT} %) para sacar una tasa.`)
    guardarTasa(this.op.store, typeof e.nivel === 'string' ? e.nivel : undefined, { cinco_horas: t.cinco_horas, semana: t.semana })
    m.estado = 'usada'
    this.guardar(m)
    return this.estado()
  }

  descartar(): Obj | null {
    const m = this.actual()
    if (!m || m.estado !== 'lista') throw new ErrorAPI(409, 'No hay una medición lista.')
    m.estado = 'descartada'
    this.guardar(m)
    return this.estado()
  }

  private arrancarTimer() {
    if (this.timer) return
    this.timer = setInterval(() => void this.tomar().catch(() => {}), CADA_MS)
    this.timer.unref?.()
  }
  private pararTimer() { if (this.timer) clearInterval(this.timer); this.timer = undefined }
  detener() { this.pararTimer() }
}

class MedicionRouter implements SubRouter {
  constructor(private readonly s: Servicios, private readonly med: Medidor) {}
  async handle(method: string, ruta: string, _q: Query, body?: Buffer) {
    if (ruta !== '/api/medicion' && !ruta.startsWith('/api/medicion/')) return null
    return atrapar(async () => {
      const t = tasasEnUso(this.s.store, this.s.config.puntosPorUsd)
      const resp = (m: Obj | null): Resp => [200, { medicion: m, tasas: { general: t.general, ...(t.medidas.niveles ? { niveles: t.medidas.niveles } : {}), fabrica: this.s.config.puntosPorUsd } }]
      if (ruta === '/api/medicion') {
        if (method === 'GET') {
          const m = this.med.actual()
          // al mirar, una muestra fresca si la última tiene más de un minuto (la cuenta no se pide más de una vez cada 30 s)
          if (m?.estado === 'midiendo' && Date.now() - (m.muestras[m.muestras.length - 1]?.t ?? m.base.t) > 60_000) await this.med.tomar(true)
          return resp(this.med.estado())
        }
        if (method !== 'POST') return no405
        const b = objeto(body)
        const minutos = Number(b.minutos)
        if (![0, 30, 60].includes(minutos)) throw new ErrorAPI(400, '«minutos» tiene que ser 30, 60 o 0 (hasta que la frenes).')
        return resp(await this.med.empezar(minutos, b.modo === 'nivel' ? 'nivel' : 'general'))
      }
      if (method !== 'POST') return no405
      const accion = ruta.slice('/api/medicion/'.length)
      if (accion === 'terminar') return resp(await this.med.terminar())
      if (accion === 'cancelar') return resp(this.med.cancelar())
      if (accion === 'afuera') return resp(await this.med.afuera(String(objeto(body).accion ?? '')))
      if (accion === 'usar') return resp(this.med.usar())
      if (accion === 'descartar') return resp(this.med.descartar())
      return null
    })
  }
}

/** «1,35» */
export const coma = (n: number, dec = 2) => n.toFixed(dec).replace('.', ',')

registrarModulo('medicion', 75, (s: Servicios) => {
  const medidor = s.huecos.usoClaude as { leer(forzar?: boolean): Promise<Uso> } | undefined
  if (!medidor) return
  const med = new Medidor({
    store: s.store, fabrica: s.config.puntosPorUsd, leerUso: (f) => medidor.leer(f),
    alTerminar: (m) => {
      // el aviso común que queda cuando se va la Live Update (push.ts lo manda a los celulares)
      const push = s.huecos.push as { mandarATodos(m: Obj): Promise<number> } | undefined
      const e = med.estado(), t = (e?.tasa ?? {}) as { cinco_horas?: number | null }
      const texto = typeof t.cinco_horas === 'number' ? `≈ ${coma(t.cinco_horas)} puntos por dólar. Tocá para ver el resultado y elegir si la usás.`
        : m.nota === 'reinicio' ? 'Se reinició la ventana de 5 horas antes de que el uso subiera lo suficiente.' : 'El uso no subió lo suficiente para sacar una tasa.'
      void push?.mandarATodos({ titulo: 'Medición lista', texto, url: '/?movil=1#/medicion', tag: `medicion-${m.id}`, canal: 'avance' }).catch(() => {})
    },
  })
  s.huecos.medicion = med
  s.alCerrar.push(() => med.detener())
  s.router.registrarExtra(new MedicionRouter(s, med))
})
