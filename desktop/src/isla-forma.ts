// La isla (isla.ts) sin Electron: dónde va la ventana, si la pantalla tiene notch y lo que se guarda en isla.json.
// Aparte para probarlo con node --test (test/isla-forma.test.ts).

export type Rect = { x: number; y: number; width: number; height: number }
/** Lo que hace falta de un `Electron.Display`. */
export type Pantalla = { id?: number; bounds: Rect; workArea: Rect; internal?: boolean }

/** notch: pegada al notch de la MacBook (negra, del alto de la barra de menú, sin redondear arriba). barra: una pastilla
 *  negra en el centro de la barra de menú (Mac sin notch o monitor externo). panel: Windows, sin isla cerrada: el panel
 *  abre desde el ícono de la bandeja o con Alt + Espacio. */
export type Forma = 'notch' | 'barra' | 'panel'

/** Lo que la página de la isla necesita saber de la pantalla donde está. */
export type Lugar = {
  forma: Forma
  /** alto de la barra de menú (o del notch), en puntos */
  alto: number
  /** false: la barra de menú no se ve (pantalla completa o «ocultar la barra de menú»): la isla cerrada se esconde si no
   *  hay nada que te espere */
  barra: boolean
}

/** El tamaño de la ventana: el de la isla abierta. Cerrada se ve solo la pastilla y el resto deja pasar los clics. */
export const ANCHO = 460
export const ALTO = 640
/** El panel de Windows (sin pastilla arriba) */
export const ANCHO_PANEL = 400
export const ALTO_PANEL = 560

/** Barra de menú más alta que esto en la pantalla de la compu (no en un monitor) = hay notch (las MacBook con notch tienen
 *  la barra de 32 a 38 puntos; sin notch, 24). */
const ALTO_CON_NOTCH = 30

/** Cómo va la isla en esta pantalla. `antes`: lo que se supo la última vez que la barra se veía (con la barra escondida no
 *  se puede medir: se sigue con lo de antes). */
export function lugarEn(p: Pantalla, esMac: boolean, antes?: Lugar): Lugar {
  if (!esMac) return { forma: 'panel', alto: 0, barra: true }
  const alto = Math.max(0, p.workArea.y - p.bounds.y)
  if (alto < 18) {
    // la barra de menú no se ve: si ya se sabía cómo era, se sigue igual; si no, se supone por el tipo de pantalla
    if (antes && antes.forma !== 'panel') return { ...antes, barra: false }
    return { forma: p.internal ? 'notch' : 'barra', alto: p.internal ? 37 : 24, barra: false }
  }
  return { forma: p.internal && alto >= ALTO_CON_NOTCH ? 'notch' : 'barra', alto, barra: true }
}

/** La ventana de la isla: arriba de todo, en el centro de la pantalla (encima de la barra de menú). */
export function rectIsla(p: Pantalla): Rect {
  return { x: Math.round(p.bounds.x + (p.bounds.width - ANCHO) / 2), y: p.bounds.y, width: ANCHO, height: ALTO }
}

/** El panel de Windows. Con `bandeja` (el ícono de la bandeja, `Tray.getBounds()`), arriba de él, sin salirse del área de
 *  trabajo; sin ella (Alt + Espacio), en el centro, un poco más arriba que la mitad. */
export function rectPanel(area: Rect, bandeja?: Rect): Rect {
  const w = ANCHO_PANEL, h = Math.min(ALTO_PANEL, area.height - 24)
  if (!bandeja || bandeja.width <= 0) {
    return { x: Math.round(area.x + (area.width - w) / 2), y: Math.round(area.y + Math.max(12, (area.height - h) * 0.35)), width: w, height: h }
  }
  const margen = 12
  const centro = bandeja.x + bandeja.width / 2
  const x = Math.round(Math.min(area.x + area.width - w - margen, Math.max(area.x + margen, centro - w / 2)))
  // la barra de tareas suele ir abajo; si el ícono está arriba (barra arriba), el panel va debajo
  const abajo = bandeja.y > area.y + area.height / 2
  const y = abajo ? area.y + area.height - h - margen : area.y + margen
  return { x, y: Math.round(y), width: w, height: h }
}

/** En qué pantalla va: la principal o la que tiene el mouse. */
export type DondeIsla = 'principal' | 'mouse'
export type ConfigIsla = { prendida: boolean; pantalla: DondeIsla }

export const CONFIG_ISLA: ConfigIsla = { prendida: true, pantalla: 'principal' }

/** isla.json → la config, con lo que falte o no se entienda como viene de fábrica. */
export function leerConfigIsla(x: unknown): ConfigIsla {
  const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {}
  return {
    prendida: typeof o.prendida === 'boolean' ? o.prendida : CONFIG_ISLA.prendida,
    pantalla: o.pantalla === 'mouse' || o.pantalla === 'principal' ? o.pantalla : CONFIG_ISLA.pantalla,
  }
}

/** Un cambio pedido desde Ajustes, encima de lo que hay (lo que no se entiende no cambia nada). */
export function cambiarConfigIsla(c: ConfigIsla, cambio: unknown): ConfigIsla {
  const o = cambio && typeof cambio === 'object' ? (cambio as Record<string, unknown>) : {}
  return leerConfigIsla({ ...c, ...('prendida' in o ? { prendida: o.prendida } : {}), ...('pantalla' in o ? { pantalla: o.pantalla } : {}) })
}

/** Lo que la isla pide abrir en la ventana grande: solo rutas de la app (`#/…`), como en los avisos. */
export function hashValido(h: unknown): h is string {
  return typeof h === 'string' && h.length < 300 && /^#\/[\w\-./%]*$/.test(h)
}

/** Lo que la isla le pide a la ventana grande (oficina/ui/isla-puente.js), ya revisado: solo esas órdenes, con un texto acotado. */
export type OrdenIsla =
  | { hacer: 'mandar'; texto: string }
  | { hacer: 'llamar' | 'terminar' | 'interrumpir' | 'estado' }
  | { hacer: 'mirar'; si: boolean }
  | { hacer: 'clic'; id: string }

export function ordenValida(o: unknown): OrdenIsla | null {
  if (!o || typeof o !== 'object') return null
  const m = o as Record<string, unknown>
  switch (m.hacer) {
    case 'mandar':
      return typeof m.texto === 'string' && m.texto.trim() && m.texto.length <= 8000 ? { hacer: 'mandar', texto: m.texto } : null
    case 'llamar': case 'terminar': case 'interrumpir': case 'estado':
      return { hacer: m.hacer }
    case 'mirar':
      return { hacer: 'mirar', si: !!m.si }
    case 'clic':
      return typeof m.id === 'string' && /^\d{1,9}$/.test(m.id) ? { hacer: 'clic', id: m.id } : null
    default:
      return null
  }
}

/** Lo que la ventana grande le cuenta a la isla (la llamada y la copia de la charla de Hablar): se pasa tal cual, con tope. */
export function paraIsla(m: unknown): Record<string, unknown> | null {
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  if (o.tipo === 'espejo') return typeof o.html === 'string' && o.html.length <= 500_000 ? { tipo: 'espejo', html: o.html } : null
  if (o.tipo === 'llamada') {
    const r: Record<string, unknown> = { tipo: 'llamada' }
    if (typeof o.estado === 'string' && /^(escuchando|pensando|hablando|pausa|fin|error)$/.test(o.estado)) r.estado = o.estado
    if (typeof o.texto === 'string') r.texto = o.texto.slice(0, 500)
    if (typeof o.nivel === 'number' && Number.isFinite(o.nivel)) r.nivel = Math.max(0, Math.min(1, o.nivel))
    if (typeof o.habla === 'boolean') r.habla = o.habla
    if (typeof o.interrumpible === 'boolean') r.interrumpible = o.interrumpible
    return r
  }
  return null
}
