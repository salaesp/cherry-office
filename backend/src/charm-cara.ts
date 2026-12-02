// La cara de la secretaría para la pantalla del charm (docs/charm.md), armada en la propia oficina, sin navegador: se corre el mismo código
// que dibuja a los personajes en la interfaz (oficina/ui/pixel/personajes.js y avatar.js; solo usan fillStyle y fillRect, así que
// corren en un lienzo mínimo en memoria) y se pasa a blanco y negro para el e-paper.
//   · el dibujo es el busto de 20 × 20, el mismo de `App.Pixel.retrato(avatar, semilla, 20)`;
//   · el contraste se estira entre lo más oscuro y lo más claro del dibujo, así un pelo rubio no se confunde con la piel;
//   · cada punto se agranda K veces y se trama (tramado ordenado 4 × 4): los tonos medios se ven como texturas;
//   · un contorno negro de un punto del dibujo alrededor de la silueta.
// Formato de salida: ancho × alto (66 × 66), filas de ceil(ancho/8) bytes, el bit más alto a la izquierda, 1 = negro, en hexadecimal.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import type { Obj } from './json.js'

const K = 3
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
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
}

/** De un dibujo RGBA con transparencia al blanco y negro del e-paper (ver el principio del archivo). */
export function aBits(rgba: Uint8Array, w: number, h: number): { ancho: number; alto: number; bits: string } {
  const W = w + 2, H = h + 2                                   // un punto de más a cada lado, para el contorno
  const hay = (x: number, y: number) => { x -= 1; y -= 1; return x >= 0 && y >= 0 && x < w && y < h && rgba[(y * w + x) * 4 + 3]! > 128 }
  const lum = (x: number, y: number) => { const o = ((y - 1) * w + (x - 1)) * 4; return (0.299 * rgba[o]! + 0.587 * rgba[o + 1]! + 0.114 * rgba[o + 2]!) / 255 }
  let lo = 1, hi = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (hay(x, y)) { const v = lum(x, y); if (v < lo) lo = v; if (v > hi) hi = v }
  const rango = hi > lo ? hi - lo : 1
  const BW = W * K, BH = H * K, fila = Math.ceil(BW / 8)
  const bytes = new Uint8Array(fila * BH)
  const negro = (X: number, Y: number) => { bytes[Y * fila + (X >> 3)]! |= 0x80 >> (X & 7) }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dentro = hay(x, y)
      const contorno = !dentro && (hay(x + 1, y) || hay(x - 1, y) || hay(x, y + 1) || hay(x, y - 1))
      const n = dentro ? (lum(x, y) - lo) / rango : 1
      for (let dy = 0; dy < K; dy++) {
        for (let dx = 0; dx < K; dx++) {
          const X = x * K + dx, Y = y * K + dy
          if (contorno || (dentro && !(n * 16 > BAYER[Y % 4]![X % 4]! + 0.5))) negro(X, Y)
        }
      }
    }
  }
  return { ancho: BW, alto: BH, bits: Buffer.from(bytes).toString('hex') }
}

/** La caché de las caras ya armadas: la firma es la secretaría y su apariencia. */
export function firmaDe(id: string, avatar: Obj | undefined): string { return id + '|' + JSON.stringify(avatar ?? {}) }
