// El registro de batería del charm (docs/charm.md, «Batería»): el charm anota cada tanto el porcentaje y qué hizo desde la muestra
// anterior (pantalla prendida, escuchando o hablando, durmiendo del todo) y lo manda de a tandas. Acá se guarda (una semana por
// charm) y se calcula cuánto dura guardado y cuánto usándolo, para el gráfico de Ajustes › Dispositivos › Batería del charm.
//   POST /api/charm/bateria {charm, version, muestras: [[t, pct, marcas, brillo, prendida, hablando, dormido], …]} (el charm)
//   GET  /api/charm-bateria?horas=<n>  → {charms: [{id, version, ultima, muestras, resumen}]} (Ajustes; fuera de /api/charm/)
import fs from 'node:fs'
import path from 'node:path'
import { ErrorAPI } from './errores.js'
import { esObjeto, type Obj } from './json.js'

/** Las marcas de una muestra (las mismas que firmware/charm/logica.h). */
export const BAT_CARGANDO = 1, BAT_ENCHUFADO = 2, BAT_WIFI = 4, BAT_CELU = 8

/** Una muestra: `t` en segundos; `prendida`, `hablando` y `dormido`: segundos desde la anterior. */
export type MuestraBateria = { t: number; pct: number; marcas: number; brillo: number; prendida: number; hablando: number; dormido: number }

/** Lo que se guarda de cada charm: una semana, como mucho `maxMuestras`. */
const vidaMuestras = 7 * 24 * 3600, maxMuestras = 5000, maxCharms = 8, maxPorTanda = 200
/** Entre dos muestras más separadas que esto no se sabe qué pasó (se apagó, se quedó sin batería): no cuenta para el resumen. */
const huecoMax = 3 * 3600

const entero = (x: unknown, min: number, max: number): number | undefined =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max ? x : undefined

/** Lo que manda el charm, revisado: las muestras que no se entienden se descartan. */
export function muestrasDe(b: Obj): { charm: string; version: string; muestras: MuestraBateria[] } {
  const charm = typeof b.charm === 'string' ? b.charm.replace(/[^\w.-]/g, '').slice(0, 40) : ''
  if (!charm) throw new ErrorAPI(400, 'Falta «charm» (de qué charm es).')
  if (!Array.isArray(b.muestras)) throw new ErrorAPI(400, 'Falta «muestras».')
  if (b.muestras.length > maxPorTanda) throw new ErrorAPI(413, 'Demasiadas muestras de una vez.')
  const version = typeof b.version === 'string' ? b.version.replace(/[^\w.-]/g, '').slice(0, 20) : ''
  const muestras: MuestraBateria[] = []
  for (const m of b.muestras) {
    if (!Array.isArray(m)) continue
    const [t, pct, marcas, brillo, prendida, hablando, dormido] = [entero(m[0], 1_600_000_000, 4_000_000_000), entero(m[1], 0, 100), entero(m[2], 0, 255),
      entero(m[3], 0, 100), entero(m[4], 0, 65535), entero(m[5], 0, 65535), entero(m[6], 0, 65535)]
    if (t === undefined || pct === undefined || marcas === undefined || brillo === undefined || prendida === undefined || hablando === undefined || dormido === undefined) continue
    muestras.push({ t, pct, marcas, brillo, prendida, hablando, dormido })
  }
  return { charm, version, muestras }
}

/** Junta lo nuevo con lo que había: sin repetidas (la misma hora), en orden y solo lo de la última semana. */
export function juntar(antes: MuestraBateria[], nuevas: MuestraBateria[], ahoraS: number): MuestraBateria[] {
  const porT = new Map<number, MuestraBateria>()
  for (const m of [...antes, ...nuevas]) porT.set(m.t, m)
  return [...porT.values()].filter((m) => m.t > ahoraS - vidaMuestras && m.t <= ahoraS + 600).sort((a, b) => a.t - b.t).slice(-maxMuestras)
}

/** Cuánto bajó la batería haciendo una cosa: en cuántas horas y, si alcanzan los datos, cuántas horas dura de 100 a 0. */
export type Gasto = { horas: number; bajo: number; dura?: number }
export type ResumenBateria = { guardado: Gasto; uso: Gasto; despierto: Gasto }

/** Con menos que esto (horas mirando y puntos que bajó) el cálculo no es confiable: no se dice cuánto dura. */
const minimo: Record<keyof ResumenBateria, { horas: number; bajo: number }> = {
  guardado: { horas: 2, bajo: 2 }, uso: { horas: 0.25, bajo: 3 }, despierto: { horas: 0.5, bajo: 2 },
}

/** Qué estuvo haciendo entre una muestra y la siguiente: durmiendo del todo (guardado), con la pantalla prendida (uso) o despierto
 *  con la pantalla apagada (los 10 minutos antes de dormirse, o algo que no lo dejó dormir). */
export function queHizo(b: MuestraBateria, dt: number): keyof ResumenBateria {
  if (b.dormido >= dt * 0.6) return 'guardado'
  if (b.prendida + b.hablando >= dt * 0.4) return 'uso'
  return 'despierto'
}

/** Cuánto gasta guardado y usándolo, con las muestras de corrido sin cargar. */
export function resumenBateria(ms: MuestraBateria[]): ResumenBateria {
  const r: ResumenBateria = { guardado: { horas: 0, bajo: 0 }, uso: { horas: 0, bajo: 0 }, despierto: { horas: 0, bajo: 0 } }
  for (let i = 1; i < ms.length; i++) {
    const a = ms[i - 1]!, b = ms[i]!, dt = b.t - a.t
    if (dt <= 0 || dt > huecoMax) continue
    if ((a.marcas | b.marcas) & (BAT_CARGANDO | BAT_ENCHUFADO)) continue
    if (b.pct > a.pct) continue                    // el chip recalculó el porcentaje: ese tramo no dice nada
    const g = r[queHizo(b, dt)]
    g.horas += dt / 3600; g.bajo += a.pct - b.pct
  }
  for (const k of Object.keys(r) as (keyof ResumenBateria)[]) {
    const g = r[k]
    g.horas = Math.round(g.horas * 100) / 100
    if (g.horas >= minimo[k].horas && g.bajo >= minimo[k].bajo) g.dura = Math.round((100 * g.horas / g.bajo) * 10) / 10
  }
  return r
}

/** Una muestra para la pantalla (nombres claros). */
const paraVer = (m: MuestraBateria): Obj => ({
  t: m.t, pct: m.pct, brillo: m.brillo, prendida: m.prendida, hablando: m.hablando, dormido: m.dormido,
  cargando: (m.marcas & BAT_CARGANDO) !== 0, enchufado: (m.marcas & BAT_ENCHUFADO) !== 0,
  camino: m.marcas & BAT_WIFI ? 'wifi' : m.marcas & BAT_CELU ? 'celu' : null,
})

type Guardado = { charms: Record<string, { version: string; muestras: MuestraBateria[] }> }

/** El archivo con las muestras (datos/charm/bateria.json). */
export class RegistroBateria {
  private datos?: Guardado
  constructor(private readonly archivo: string, private readonly ahora: () => number = Date.now) {}

  private leer(): Guardado {
    if (this.datos) return this.datos
    try {
      const j = JSON.parse(fs.readFileSync(this.archivo, 'utf8')) as unknown
      this.datos = esObjeto(j) && esObjeto(j.charms) ? (j as Guardado) : { charms: {} }
    } catch { this.datos = { charms: {} } }
    return this.datos
  }

  /** Guarda lo que mandó un charm y dice cuántas muestras tiene ahora. */
  guardar(charm: string, version: string, nuevas: MuestraBateria[]): number {
    const d = this.leer(), ahoraS = Math.floor(this.ahora() / 1000)
    const antes = d.charms[charm]?.muestras ?? []
    d.charms[charm] = { version: version || d.charms[charm]?.version || '', muestras: juntar(antes, nuevas, ahoraS) }
    // como mucho unos pocos charms: se va el que hace más que no manda nada
    const ids = Object.keys(d.charms).sort((a, b) => (d.charms[b]?.muestras.at(-1)?.t ?? 0) - (d.charms[a]?.muestras.at(-1)?.t ?? 0))
    for (const id of ids.slice(maxCharms)) delete d.charms[id]
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true })
    fs.writeFileSync(this.archivo + '.tmp', JSON.stringify(d))
    fs.renameSync(this.archivo + '.tmp', this.archivo)
    return d.charms[charm].muestras.length
  }

  /** Para Ajustes: las muestras de las últimas `horas` y el resumen de la semana, el charm que mandó lo último primero. */
  ver(horas: number): Obj {
    const d = this.leer(), desde = Math.floor(this.ahora() / 1000) - horas * 3600
    const charms = Object.entries(d.charms).map(([id, c]) => {
      const ultima = c.muestras.at(-1)
      return { id, version: c.version, ultima: ultima ? paraVer(ultima) : null, muestras: c.muestras.filter((m) => m.t >= desde).map(paraVer), resumen: resumenBateria(c.muestras) }
    }).sort((a, b) => ((b.ultima?.t as number) ?? 0) - ((a.ultima?.t as number) ?? 0))
    return { charms }
  }
}
