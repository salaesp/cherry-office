// Tasas para pasar los dólares que informa Claude (a precio de API) a puntos del plan: cuánto de la ventana de 5 horas y
// de la semana se lleva cada dólar. La de fábrica sale de la configuración (`puntos_por_usd`, medida una vez con Opus); el
// modo medición (medicion.ts) guarda otras medidas en `meta`: una general y, si la medición corrió en un solo nivel, una
// por nivel (potente, equilibrado, rapido). Cada costo se pasa a puntos con la tasa de su nivel, o con la general.
import type { Obj } from './json.js'
import type { Store } from './store.js'

export type Tasa = { cinco_horas: number; semana: number }
export type TasaGuardada = Tasa & { medida: number }
export type TasasMedidas = { general?: TasaGuardada; niveles?: Record<string, TasaGuardada> }

const CLAVE = 'tasas_medidas'
export const nivelesTasa = ['potente', 'equilibrado', 'rapido'] as const

const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
function tasaDe(o: unknown): TasaGuardada | undefined {
  const x = o as Obj | undefined
  return x && ok(x.cinco_horas) && ok(x.semana) ? { cinco_horas: x.cinco_horas, semana: x.semana, medida: typeof x.medida === 'number' ? x.medida : 0 } : undefined
}

export function leerTasas(store: Store): TasasMedidas {
  try {
    const o = JSON.parse(store.meta(CLAVE) ?? '{}') as Obj
    const general = tasaDe(o.general)
    const niveles: Record<string, TasaGuardada> = {}
    const ns = (o.niveles ?? {}) as Obj
    for (const n of nivelesTasa) { const t = tasaDe(ns[n]); if (t) niveles[n] = t }
    return { ...(general ? { general } : {}), ...(Object.keys(niveles).length ? { niveles } : {}) }
  } catch {
    return {}
  }
}

export function guardarTasa(store: Store, nivel: string | undefined, t: Tasa) {
  const m = leerTasas(store)
  const g: TasaGuardada = { cinco_horas: t.cinco_horas, semana: t.semana, medida: Date.now() / 1000 }
  if (nivel && (nivelesTasa as readonly string[]).includes(nivel)) m.niveles = { ...(m.niveles ?? {}), [nivel]: g }
  else m.general = g
  store.fijarMeta(CLAVE, JSON.stringify(m))
}

/** Las tasas en uso: la general (medida o la de fábrica) y una función que da la de cada nivel. */
export function tasasEnUso(store: Store, fabrica: Tasa) {
  const m = leerTasas(store)
  const general: Tasa = m.general ? { cinco_horas: m.general.cinco_horas, semana: m.general.semana } : fabrica
  const de = (modelo: string): Tasa => { const n = m.niveles?.[modelo]; return n ? { cinco_horas: n.cinco_horas, semana: n.semana } : general }
  return { general, de, medidas: m }
}
