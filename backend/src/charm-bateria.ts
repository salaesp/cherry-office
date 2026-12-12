// El registro de batería del charm (docs/charm.md, «Batería»): el charm anota cada tanto el porcentaje y qué hizo desde la muestra
// anterior (pantalla prendida, escuchando o hablando, durmiendo del todo) y lo manda de a tandas. Acá se guarda (un mes por
// charm: la última semana entera y lo anterior juntado de a media hora) y se calcula cuánto dura guardado y cuánto usándolo,
// para el gráfico de Ajustes › Dispositivos › Batería del charm.
// Desde la 3.0.16 también manda eventos (se despertó y por qué, se durmió, algo no lo dejó dormir, wifi, enchufe, charla, reinicio),
// para ver en el día qué estuvo haciendo; con muestras solas igual se calcula el tiempo en cada estado.
//   POST /api/charm/bateria {charm, version, muestras: [[t, pct, marcas, brillo, prendida, hablando, dormido], …], eventos?: [[t, tipo, dato, n], …]}
//   GET  /api/charm-bateria?horas=<n> (hasta 744, un mes)  → {charms: [{id, version, ultima, muestras, resumen, estados, eventos}]} (Ajustes; fuera de /api/charm/)
import fs from 'node:fs'
import path from 'node:path'
import { ErrorAPI } from './errores.js'
import { esObjeto, type Obj } from './json.js'

/** Las marcas de una muestra (las mismas que firmware/charm/logica.h). */
export const BAT_CARGANDO = 1, BAT_ENCHUFADO = 2, BAT_WIFI = 4, BAT_CELU = 8

/** Una muestra: `t` en segundos; `prendida`, `hablando` y `dormido`: segundos desde la anterior. */
export type MuestraBateria = { t: number; pct: number; marcas: number; brillo: number; prendida: number; hablando: number; dormido: number }

/** Un evento (los tipos de firmware/charm/logica.h, `TipoEvento`): `dato` y `n` dependen del tipo. */
export type EventoBateria = { t: number; tipo: number; dato: number; n: number }
export const EV_DESPERTO = 1, EV_DURMIO = 2, EV_NO_DUERME = 3, EV_WIFI = 4, EV_ENCHUFE = 5, EV_CHARLA = 6, EV_REINICIO = 7

/** Lo que se guarda de cada charm: un mes, como mucho `maxMuestras` y `maxEventos`. La última semana va entera (una muestra cada
 *  5 minutos despierto); lo anterior se junta de a `tramoViejo` para que el mes no pese (ver `compactar`). */
const vidaMuestras = 31 * 24 * 3600, vidaDetalle = 7 * 24 * 3600, tramoViejo = 1800
const maxMuestras = 8000, maxEventos = 8000, maxCharms = 8, maxPorTanda = 200
/** Entre dos muestras más separadas que esto no se sabe qué pasó (se apagó, se quedó sin batería): no cuenta para el resumen. */
const huecoMax = 3 * 3600

const entero = (x: unknown, min: number, max: number): number | undefined =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max ? x : undefined

/** Lo que manda el charm, revisado: las muestras que no se entienden se descartan. */
export function muestrasDe(b: Obj): { charm: string; version: string; muestras: MuestraBateria[]; eventos: EventoBateria[] } {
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
  const eventos: EventoBateria[] = []
  if (Array.isArray(b.eventos)) {
    if (b.eventos.length > maxPorTanda) throw new ErrorAPI(413, 'Demasiados eventos de una vez.')
    for (const e of b.eventos) {
      if (!Array.isArray(e)) continue
      const [t, tipo, dato, n] = [entero(e[0], 1_600_000_000, 4_000_000_000), entero(e[1], 1, 7), entero(e[2], 0, 255), entero(e[3], 0, 65535)]
      if (t === undefined || tipo === undefined || dato === undefined || n === undefined) continue
      eventos.push({ t, tipo, dato, n })
    }
  }
  return { charm, version, muestras, eventos }
}

/** Lo mismo con los eventos: sin repetidos (misma hora, tipo y dato), en orden y solo el último mes. */
export function juntarEventos(antes: EventoBateria[], nuevos: EventoBateria[], ahoraS: number): EventoBateria[] {
  const porClave = new Map<string, EventoBateria>()
  for (const e of [...antes, ...nuevos]) porClave.set(`${e.t}.${e.tipo}.${e.dato}`, e)
  return [...porClave.values()].filter((e) => e.t > ahoraS - vidaMuestras && e.t <= ahoraS + 600)
    .sort((a, b) => a.t - b.t || a.tipo - b.tipo).slice(-maxEventos)
}

/** Junta lo nuevo con lo que había: sin repetidas (la misma hora), en orden, solo lo del último mes y lo de antes de la última
 *  semana compactado. */
export function juntar(antes: MuestraBateria[], nuevas: MuestraBateria[], ahoraS: number): MuestraBateria[] {
  const porT = new Map<number, MuestraBateria>()
  for (const m of [...antes, ...nuevas]) porT.set(m.t, m)
  const todas = [...porT.values()].filter((m) => m.t > ahoraS - vidaMuestras && m.t <= ahoraS + 600).sort((a, b) => a.t - b.t)
  return compactar(todas, ahoraS - vidaDetalle).slice(-maxMuestras)
}

/** Las muestras de antes de `hasta` se juntan de a media hora: cada una dice qué hizo desde la anterior, así que juntar varias
 *  seguidas es quedarse con la última (hora y porcentaje) y sumar lo que hizo. Las marcas se suman (si cargó en esa media hora,
 *  cuenta como cargando). No se junta a través de un hueco (`huecoMax`), para que el gráfico siga cortando ahí. */
export function compactar(ms: MuestraBateria[], hasta: number): MuestraBateria[] {
  const r: MuestraBateria[] = []
  for (const m of ms) {
    const u = r.at(-1), previa = r.at(-2)
    if (m.t < hasta && u && Math.floor(u.t / tramoViejo) === Math.floor(m.t / tramoViejo) && m.t - u.t <= huecoMax
      && previa && u.t - previa.t <= huecoMax) {   // sin una anterior (la primera, o después de un hueco) se perdería lo que hizo m
      r[r.length - 1] = { t: m.t, pct: m.pct, marcas: u.marcas | m.marcas, brillo: m.brillo, prendida: Math.min(65535, u.prendida + m.prendida),
        hablando: Math.min(65535, u.hablando + m.hablando), dormido: Math.min(65535, u.dormido + m.dormido) }
    } else r.push(m)
  }
  return r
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

/** Los estados del gráfico: durmiendo del todo, despierto con la pantalla apagada, con la pantalla prendida, hablando (o escuchando)
 *  y cargando (enchufado). */
export type Estado = 'dormido' | 'despierto' | 'pantalla' | 'hablando' | 'cargando'
export const ESTADOS: Estado[] = ['dormido', 'despierto', 'pantalla', 'hablando', 'cargando']
export type Tramo = { desde: number; hasta: number; estado: Estado }
export type Estados = {
  /** Segundos en cada estado y cuántos puntos bajó en él (negativo: subió, cargando). */
  totales: Record<Estado, { s: number; bajo: number }>
  /** El día en franjas, de corrido; donde no hay datos (más de `huecoMax` sin muestras) no hay franja. */
  tramos: Tramo[]
  /** El rato más largo despierto con la pantalla apagada (lo que más gasta sin que se note), si pasó de 15 minutos. */
  despiertoMasLargo?: { desde: number; hasta: number }
}

/** Una franja más corta que esto se junta con la anterior (no se ve en el gráfico y parte los ratos largos). */
const tramoMin = 90

/** Cuánto estuvo en cada estado desde `desde`, con las muestras: cada una dice qué hizo desde la anterior. Dentro de ese rato el
 *  orden es el más probable: si durmió, primero durmió (se despierta y anota), después la pantalla y la charla, y al final lo que
 *  estuvo despierto sin hacer nada (los minutos antes de volver a dormirse). Lo que bajó la batería va al estado que más gasta de
 *  ese rato (el mismo criterio que el resumen). */
export function estadosBateria(ms: MuestraBateria[], desde: number): Estados {
  const totales = Object.fromEntries(ESTADOS.map((e) => [e, { s: 0, bajo: 0 }])) as Estados['totales']
  const crudos: Tramo[] = []
  for (let i = 1; i < ms.length; i++) {
    const a = ms[i - 1]!, b = ms[i]!, dt = b.t - a.t
    if (dt <= 0 || dt > huecoMax || b.t <= desde) continue
    const inicio = Math.max(a.t, desde), parte = (b.t - inicio) / dt, bajo = (a.pct - b.pct) * parte
    if (b.marcas & (BAT_CARGANDO | BAT_ENCHUFADO)) {
      totales.cargando.s += b.t - inicio; totales.cargando.bajo += bajo
      crudos.push({ desde: inicio, hasta: b.t, estado: 'cargando' })
      continue
    }
    const dormido = Math.min(b.dormido, dt), pantalla = Math.min(b.prendida, dt - dormido), hablando = Math.min(b.hablando, dt - dormido - pantalla)
    const partes: [Estado, number][] = [['dormido', dormido], ['pantalla', pantalla], ['hablando', hablando], ['despierto', dt - dormido - pantalla - hablando]]
    let t = a.t
    for (const [estado, s] of partes) {
      const de = Math.max(t, inicio), a2 = t + s
      if (a2 > de) { totales[estado].s += a2 - de; crudos.push({ desde: de, hasta: a2, estado }) }
      t = a2
    }
    if (bajo > 0) {   // si subió sin cargar, el chip recalculó: no se lo achaca a nada
      const q = queHizo(b, dt)
      totales[q === 'guardado' ? 'dormido' : q === 'uso' ? (hablando > pantalla ? 'hablando' : 'pantalla') : 'despierto'].bajo += bajo
    }
  }
  for (const e of ESTADOS) { totales[e].s = Math.round(totales[e].s); totales[e].bajo = Math.round(totales[e].bajo * 10) / 10 }
  // las franjas chicas se suman a la anterior; después, las seguidas del mismo estado se juntan
  const tramos: Tramo[] = []
  for (const c of crudos) {
    const u = tramos.at(-1)
    if (u && u.hasta === c.desde && (u.estado === c.estado || c.hasta - c.desde < tramoMin)) { u.hasta = c.hasta; continue }
    if (u && u.hasta === c.desde && u.hasta - u.desde < tramoMin) { u.hasta = c.hasta; u.estado = c.estado; continue }
    tramos.push({ ...c })
  }
  const juntos: Tramo[] = []
  for (const t of tramos) {
    const u = juntos.at(-1)
    if (u && u.hasta === t.desde && u.estado === t.estado) u.hasta = t.hasta
    else juntos.push(t)
  }
  let largo: Tramo | undefined
  for (const t of juntos) if (t.estado === 'despierto' && t.hasta - t.desde > (largo ? largo.hasta - largo.desde : 15 * 60)) largo = t
  return { totales, tramos: juntos, ...(largo ? { despiertoMasLargo: { desde: largo.desde, hasta: largo.hasta } } : {}) }
}

/** Una muestra para la pantalla (nombres claros). */
const paraVer = (m: MuestraBateria): Obj => ({
  t: m.t, pct: m.pct, brillo: m.brillo, prendida: m.prendida, hablando: m.hablando, dormido: m.dormido,
  cargando: (m.marcas & BAT_CARGANDO) !== 0, enchufado: (m.marcas & BAT_ENCHUFADO) !== 0,
  camino: m.marcas & BAT_WIFI ? 'wifi' : m.marcas & BAT_CELU ? 'celu' : null,
})

type Guardado = { charms: Record<string, { version: string; muestras: MuestraBateria[]; eventos?: EventoBateria[] }> }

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

  /** Guarda lo que mandó un charm (las muestras y, desde la 3.0.16, los eventos) y dice cuántas muestras tiene ahora. */
  guardar(charm: string, version: string, nuevas: MuestraBateria[], eventos: EventoBateria[] = []): number {
    const d = this.leer(), ahoraS = Math.floor(this.ahora() / 1000), c = d.charms[charm]
    const ev = juntarEventos(c?.eventos ?? [], eventos, ahoraS)
    d.charms[charm] = { version: version || c?.version || '', muestras: juntar(c?.muestras ?? [], nuevas, ahoraS), ...(ev.length ? { eventos: ev } : {}) }
    // como mucho unos pocos charms: se va el que hace más que no manda nada
    const ids = Object.keys(d.charms).sort((a, b) => (d.charms[b]?.muestras.at(-1)?.t ?? 0) - (d.charms[a]?.muestras.at(-1)?.t ?? 0))
    for (const id of ids.slice(maxCharms)) delete d.charms[id]
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true })
    fs.writeFileSync(this.archivo + '.tmp', JSON.stringify(d))
    fs.renameSync(this.archivo + '.tmp', this.archivo)
    return d.charms[charm].muestras.length
  }

  /** Para Ajustes: las muestras, el tiempo en cada estado y los eventos de las últimas `horas` (hasta un mes), y el resumen de la
   *  última semana (cuánto dura se mide con cómo anda ahora, no con versiones viejas del firmware); el charm
   *  que mandó lo último primero. */
  ver(horas: number): Obj {
    const d = this.leer(), ahoraS = Math.floor(this.ahora() / 1000), desde = ahoraS - horas * 3600
    const charms = Object.entries(d.charms).map(([id, c]) => {
      const ultima = c.muestras.at(-1)
      return {
        id, version: c.version, ultima: ultima ? paraVer(ultima) : null, muestras: c.muestras.filter((m) => m.t >= desde).map(paraVer),
        resumen: resumenBateria(c.muestras.filter((m) => m.t >= ahoraS - vidaDetalle)), estados: estadosBateria(c.muestras, desde), eventos: (c.eventos ?? []).filter((e) => e.t >= desde),
      }
    }).sort((a, b) => ((b.ultima?.t as number) ?? 0) - ((a.ultima?.t as number) ?? 0))
    return { charms }
  }
}
