// La cara de la secretaría para la pantalla del charm (docs/charm.md), armada en la propia oficina, sin navegador: se corre el mismo código
// que dibuja a los personajes en la interfaz (oficina/ui/pixel/personajes.js y avatar.js; solo usan fillStyle y fillRect, así que
// corren en un lienzo mínimo en memoria) y se pasa a blanco y negro para el e-paper.
//   · el dibujo es el busto de 20 × 20, el mismo de `App.Pixel.retrato(avatar, semilla, 20)`;
//   · solo dos tonos, blanco y negro: se estira el contraste entre lo más oscuro y lo más claro del dibujo y lo que queda por debajo de la
//     mitad (el pelo oscuro, la ropa oscura) se pinta de negro; lo claro, de blanco. Sin grises ni tramados: se lee de lejos;
//   · una línea donde termina el pelo claro: dos puntos claros pegados, de color bien distinto (el pelo rubio y la piel casi tienen la misma
//     luminosidad pero no el mismo tono), se separan pintando de negro el del pelo; así la cara no se pierde cuando la persona es rubia;
//   · un contorno negro de un punto alrededor de la silueta.
// Formato de salida: ancho × alto (22 × 22, el dibujo más el contorno), filas de ceil(ancho/8) bytes, el bit más alto a la izquierda,
// 1 = negro, en hexadecimal. El charm lo agranda (×7) al dibujarlo.
// Para la pantalla a color (el charm de la placa con LCD) está también `caraColor`: el mismo busto de 20 × 20 con sus colores (aRgba).
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import type { Obj } from './json.js'

/** Lo que queda por debajo de este nivel (0 = lo más oscuro del dibujo, 1 = lo más claro) se pinta de negro. */
const CORTE = 0.55
/** Dos puntos claros pegados con una diferencia de color mayor a esta (de 0 a 1) se separan con una línea negra (la frente, el cuello). */
const UMBRAL_LINEA = 0.11
const LADO = 20

/** Un lienzo en memoria con lo único que usa drawChar: fillStyle (#rrggbb) y fillRect. */
class Lienzo {
  fillStyle = '#000000'
  readonly px = new Uint8Array(LADO * LADO * 4)
  constructor(private readonly dy: number) {}
  fillRect(x: number, y: number, w: number, h: number) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(this.fillStyle)
    if (!m) return
    for (let j = y + this.dy; j < y + this.dy + h; j++) {
      for (let i = x; i < x + w; i++) {
        if (i < 0 || j < 0 || i >= LADO || j >= LADO) continue
        const o = (j * LADO + i) * 4
        this.px[o] = parseInt(m[1]!, 16); this.px[o + 1] = parseInt(m[2]!, 16); this.px[o + 2] = parseInt(m[3]!, 16); this.px[o + 3] = 255
      }
    }
  }
}

type Spec = (av: unknown, semilla: string) => unknown
type DrawChar = ((g: Lienzo, ax: number, ay: number, c: unknown, pose: string, sit: boolean, flip: boolean, t: number, state: string) => void) & { ALTO?: number }

export class CaraPixel {
  private constructor(private readonly spec: Spec, private readonly drawChar: DrawChar) {}

  /** Carga el dibujo de los personajes desde la carpeta `oficina/ui/pixel`; undefined si no está (o no se entiende). */
  static cargar(dirPixel: string): CaraPixel | undefined {
    try {
      const ctx: Record<string, unknown> = {}
      ctx.window = ctx
      vm.createContext(ctx)
      vm.runInContext(fs.readFileSync(path.join(dirPixel, 'personajes.js'), 'utf8'), ctx, { filename: 'personajes.js', timeout: 5000 })
      vm.runInContext(fs.readFileSync(path.join(dirPixel, 'avatar.js'), 'utf8'), ctx, { filename: 'avatar.js', timeout: 5000 })
      const pixel = (ctx.App as { Pixel?: { spec?: Spec } } | undefined)?.Pixel
      const drawChar = ctx.drawChar as DrawChar | undefined
      return pixel?.spec && drawChar ? new CaraPixel(pixel.spec, drawChar) : undefined
    } catch { return undefined }
  }

  /** El busto de 20 × 20 (RGBA), como `App.Pixel.retrato(avatar, semilla, 20)`: el dibujo va un punto más abajo, y lo que sobra se corta. */
  busto(avatar: unknown, semilla: string): Uint8Array {
    const g = new Lienzo(1)
    this.drawChar(g, LADO / 2, (this.drawChar.ALTO ?? 43) + 3, this.spec(avatar, semilla), 'se', false, false, 0, 'quieto')
    return g.px
  }

  /** La cara lista para el e-paper: {ancho, alto, bits}. */
  cara(avatar: unknown, semilla: string): { ancho: number; alto: number; bits: string } {
    return aBits(this.busto(avatar, semilla), LADO, LADO)
  }

  /** La cara a color, para la pantalla LCD: {ancho, alto, rgba} (ver aRgba). */
  caraColor(avatar: unknown, semilla: string): { ancho: number; alto: number; rgba: string } {
    return aRgba(this.busto(avatar, semilla), LADO, LADO)
  }
}

/** El dibujo tal cual, con sus colores: 4 bytes por punto (rojo, verde, azul y opacidad: 0 = transparente, 255 = opaco), por filas de
 *  izquierda a derecha, en hexadecimal. El charm lo agranda y pinta los puntos transparentes con su fondo. */
export function aRgba(rgba: Uint8Array, w: number, h: number): { ancho: number; alto: number; rgba: string } {
  const o = Buffer.alloc(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3]! > 128
    o[i * 4] = a ? rgba[i * 4]! : 0; o[i * 4 + 1] = a ? rgba[i * 4 + 1]! : 0; o[i * 4 + 2] = a ? rgba[i * 4 + 2]! : 0; o[i * 4 + 3] = a ? 255 : 0
  }
  return { ancho: w, alto: h, rgba: o.toString('hex') }
}

/** De un dibujo RGBA con transparencia al blanco y negro del e-paper (ver el principio del archivo). */
export function aBits(rgba: Uint8Array, w: number, h: number): { ancho: number; alto: number; bits: string } {
  const W = w + 2, H = h + 2                                   // un punto de más a cada lado, para el contorno
  const hay = (x: number, y: number) => { x -= 1; y -= 1; return x >= 0 && y >= 0 && x < w && y < h && rgba[(y * w + x) * 4 + 3]! > 128 }
  const lum = (x: number, y: number) => { const o = ((y - 1) * w + (x - 1)) * 4; return (0.299 * rgba[o]! + 0.587 * rgba[o + 1]! + 0.114 * rgba[o + 2]!) / 255 }
  const rgb = (x: number, y: number) => { const o = ((y - 1) * w + (x - 1)) * 4; return [rgba[o]!, rgba[o + 1]!, rgba[o + 2]!] as const }
  const sat = (c: readonly number[]) => { const m = Math.max(c[0]!, c[1]!, c[2]!); return m ? (m - Math.min(c[0]!, c[1]!, c[2]!)) / m : 0 }
  const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) / 441.67
  let lo = 1, hi = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (hay(x, y)) { const v = lum(x, y); if (v < lo) lo = v; if (v > hi) hi = v }
  const rango = hi > lo ? hi - lo : 1
  const claro = (x: number, y: number) => hay(x, y) && (lum(x, y) - lo) / rango > CORTE
  /** ¿Este punto claro es el que se pinta de negro para separarlo de un vecino claro de otro color? El más oscuro; si dan casi lo mismo, el más saturado (el pelo frente a la piel). */
  const linea = (x: number, y: number) => {
    const a = rgb(x, y)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (!claro(x + dx, y + dy)) continue
      const b = rgb(x + dx, y + dy)
      if (dist(a, b) <= UMBRAL_LINEA) continue
      const dl = lum(x + dx, y + dy) - lum(x, y)
      if (dl > 0.05 || (Math.abs(dl) <= 0.05 && sat(a) > sat(b))) return true
    }
    return false
  }
  const fila = Math.ceil(W / 8)
  const bytes = new Uint8Array(fila * H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dentro = hay(x, y)
      const contorno = !dentro && (hay(x + 1, y) || hay(x - 1, y) || hay(x, y + 1) || hay(x, y - 1))
      if (contorno || (dentro && (!claro(x, y) || linea(x, y)))) bytes[y * fila + (x >> 3)]! |= 0x80 >> (x & 7)
    }
  }
  return { ancho: W, alto: H, bits: Buffer.from(bytes).toString('hex') }
}

/** La caché de las caras ya armadas: la firma es la secretaría y su apariencia. */
export function firmaDe(id: string, avatar: Obj | undefined): string { return id + '|' + JSON.stringify(avatar ?? {}) }
