// La cara del charm se arma en la oficina con el mismo dibujo de la interfaz (src/charm-cara.ts). El resultado coincide punto por
// punto con el que da el navegador (se comprobó con `App.Pixel.retrato` en 9 apariencias al escribirlo).
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { aBits, CaraPixel, firmaDe } from '../../src/charm-cara.js'
import { dirPixel } from '../../src/charm.js'

const pixel = CaraPixel.cargar(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../oficina/ui/pixel'))
const negros = (bits: string) => [...bits].reduce((n, c) => n + parseInt(c, 16).toString(2).replace(/0/g, '').length, 0)
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16)

describe('cara del charm', () => {
  test('la carpeta del dibujo que usa el módulo existe y se puede cargar (ahí se había equivocado la ruta)', () => {
    expect(CaraPixel.cargar(dirPixel({}))).toBeDefined()
    expect(CaraPixel.cargar(dirPixel({ HQ_UI_DIR: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../oficina') }))).toBeDefined()
    expect(CaraPixel.cargar('/no/existe')).toBeUndefined()
  })

  test('el dibujo de los personajes se carga y da 66 × 66 con algo dibujado', () => {
    expect(pixel).toBeDefined()
    const c = pixel!.cara({}, 'Ana')
    expect([c.ancho, c.alto]).toEqual([66, 66])
    expect(c.bits).toHaveLength(Math.ceil(66 / 8) * 66 * 2)
    expect(negros(c.bits)).toBeGreaterThan(300)
    expect(negros(c.bits)).toBeLessThan(66 * 66 * 0.8)   // no es una mancha
  })

  test('es siempre la misma para la misma apariencia, y cambia con ella', () => {
    const a = pixel!.cara({}, 'Ana').bits
    expect(pixel!.cara({}, 'Ana').bits).toBe(a)
    expect(pixel!.cara({}, 'Beto').bits).not.toBe(a)
    expect(pixel!.cara({ pxPelo: 'rapado', colorPelo: '#1c1c22', colorPiel: '#ffe1c4' }, 'x').bits).not.toBe(pixel!.cara({ pxPelo: 'largo', colorPelo: '#ecca6e', colorPiel: '#ffe1c4' }, 'x').bits)
  })

  test('el resultado coincide con el que da el navegador (valor medido en un navegador)', () => {
    const av = { pxPelo: 'rodete', pxArriba: 'traje', pxAbajo: 'pollera', pxAccesorio: 'gorra', colorPiel: '#8a5a3c', colorPelo: '#ecca6e', colorTorso: '#2c3f78', colorPiernas: '#2a2a30', colorAccesorio: '#e2574c' }
    expect(sha(pixel!.cara(av, 'x').bits)).toBe(GOLDEN_X)
  })

  test('aBits: lo oscuro es negro, lo claro blanco, lo transparente blanco, y hay contorno por afuera de la silueta', () => {
    // 2 × 1: un punto oscuro y uno claro, con el lienzo agrandado ×3 y un punto de contorno alrededor (4 × 3 puntos → 12 × 9)
    const c = aBits(new Uint8Array([50, 50, 50, 255, 250, 250, 250, 255]), 2, 1)
    expect([c.ancho, c.alto]).toEqual([12, 9])
    const fila = 2 // ceil(12 / 8)
    const bit = (x: number, y: number) => (parseInt(c.bits.slice((y * fila + (x >> 3)) * 2, (y * fila + (x >> 3)) * 2 + 2), 16) >> (7 - (x & 7))) & 1
    expect(bit(0, 0)).toBe(0)        // la esquina del lienzo: ni dibujo ni vecina del dibujo
    expect(bit(4, 4)).toBe(1)        // el punto oscuro (en el lienzo, columna 1, fila 1)
    expect(bit(7, 4)).toBe(0)        // el punto claro: blanco
    expect(bit(7, 1)).toBe(1)        // el contorno, arriba del punto claro
    expect(bit(1, 4)).toBe(1)        // el contorno, a la izquierda del punto oscuro
  })

  test('la firma depende de la secretaría y de su apariencia', () => {
    expect(firmaDe('a', { x: 1 })).toBe(firmaDe('a', { x: 1 }))
    expect(firmaDe('a', { x: 1 })).not.toBe(firmaDe('a', { x: 2 }))
    expect(firmaDe('a', undefined)).not.toBe(firmaDe('b', undefined))
  })
})

const GOLDEN_X = 'afbeba60892b41c3'
