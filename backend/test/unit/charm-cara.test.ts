// La cara del charm se arma en la oficina con el mismo dibujo de la interfaz (src/charm-cara.ts): dos tonos, 22 × 22 con contorno.
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { aBits, aRgba, CaraPixel, firmaDe } from '../../src/charm-cara.js'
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

  test('el dibujo de los personajes se carga y da 22 × 22 con algo dibujado', () => {
    expect(pixel).toBeDefined()
    const c = pixel!.cara({}, 'Ana')
    expect([c.ancho, c.alto]).toEqual([22, 22])
    expect(c.bits).toHaveLength(Math.ceil(22 / 8) * 22 * 2)
    expect(negros(c.bits)).toBeGreaterThan(40)
    expect(negros(c.bits)).toBeLessThan(22 * 22 * 0.8)   // no es una mancha
  })

  test('es siempre la misma para la misma apariencia, y cambia con ella', () => {
    const a = pixel!.cara({}, 'Ana').bits
    expect(pixel!.cara({}, 'Ana').bits).toBe(a)
    expect(pixel!.cara({}, 'Beto').bits).not.toBe(a)
    expect(pixel!.cara({ pxPelo: 'rapado', colorPelo: '#1c1c22', colorPiel: '#ffe1c4' }, 'x').bits).not.toBe(pixel!.cara({ pxPelo: 'largo', colorPelo: '#ecca6e', colorPiel: '#ffe1c4' }, 'x').bits)
  })

  test('una apariencia fija da siempre la misma cara (para notar un cambio sin querer)', () => {
    const av = { pxPelo: 'rodete', pxArriba: 'traje', pxAbajo: 'pollera', pxAccesorio: 'gorra', colorPiel: '#8a5a3c', colorPelo: '#ecca6e', colorTorso: '#2c3f78', colorPiernas: '#2a2a30', colorAccesorio: '#e2574c' }
    expect(sha(pixel!.cara(av, 'x').bits)).toBe(GOLDEN_X)
  })

  test('aBits: lo oscuro es negro, lo claro blanco, lo transparente blanco, y hay contorno por afuera de la silueta', () => {
    // 2 × 1: un punto oscuro y uno claro, con un punto de contorno alrededor (4 × 3 puntos)
    const c = aBits(new Uint8Array([50, 50, 50, 255, 250, 250, 250, 255]), 2, 1)
    expect([c.ancho, c.alto]).toEqual([4, 3])
    const bit = (x: number, y: number) => (parseInt(c.bits.slice(y * 2, y * 2 + 2), 16) >> (7 - x)) & 1   // una fila = 1 byte
    expect(bit(0, 0)).toBe(0)        // la esquina: ni dibujo ni vecina del dibujo
    expect(bit(1, 1)).toBe(1)        // el punto oscuro
    expect(bit(2, 1)).toBe(0)        // el punto claro: blanco
    expect(bit(2, 0)).toBe(1)        // el contorno, arriba del punto claro
    expect(bit(0, 1)).toBe(1)        // el contorno, a la izquierda del punto oscuro
  })

  test('aBits: el pelo claro se separa de la piel con una línea negra (pelo rubio y piel clara casi tienen la misma luminosidad)', () => {
    // 3 × 1: un punto oscuro (para estirar el contraste), el pelo rubio y la piel clara, en ese orden
    const c = aBits(new Uint8Array([30, 30, 30, 255, 236, 202, 110, 255, 247, 210, 168, 255]), 3, 1)
    const fila = 1                                                       // 5 puntos de ancho: una fila = 1 byte
    const bit = (x: number, y: number) => (parseInt(c.bits.slice(y * fila * 2, y * fila * 2 + 2), 16) >> (7 - x)) & 1
    expect(bit(1, 1)).toBe(1)        // el punto oscuro
    expect(bit(2, 1)).toBe(1)        // el pelo rubio: queda negro, es la línea del pelo
    expect(bit(3, 1)).toBe(0)        // la piel: blanca
    // dos tonos casi iguales (la misma luz, el mismo color) no se separan
    const d = aBits(new Uint8Array([30, 30, 30, 255, 236, 202, 110, 255, 240, 205, 115, 255]), 3, 1)
    expect((parseInt(d.bits.slice(2, 4), 16) >> (7 - 2)) & 1).toBe(0)
  })

  test('a color: 20 × 20 con los colores del dibujo, opaco donde hay dibujo y transparente donde no', () => {
    const c = pixel!.caraColor({ colorPelo: '#ecca6e' }, 'Ana')
    expect([c.ancho, c.alto]).toEqual([20, 20])
    expect(c.rgba).toHaveLength(20 * 20 * 8)
    const alfas = c.rgba.match(/.{8}/g)!.map((p) => p.slice(6))
    expect(alfas.every((a) => a === '00' || a === 'ff')).toBe(true)
    expect(alfas.filter((a) => a === 'ff').length).toBeGreaterThan(100)
    expect(alfas.filter((a) => a === '00').length).toBeGreaterThan(20)   // los costados, alrededor de la cabeza
    expect(c.rgba).toContain('ecca6eff')                                    // el color del pelo, tal cual
    expect(aRgba(new Uint8Array([1, 2, 3, 255, 9, 9, 9, 10]), 2, 1)).toEqual({ ancho: 2, alto: 1, rgba: '010203ff00000000' })
  })

  test('la firma depende de la secretaría y de su apariencia', () => {
    expect(firmaDe('a', { x: 1 })).toBe(firmaDe('a', { x: 1 }))
    expect(firmaDe('a', { x: 1 })).not.toBe(firmaDe('a', { x: 2 }))
    expect(firmaDe('a', undefined)).not.toBe(firmaDe('b', undefined))
  })
})

const GOLDEN_X = '0cd22bac6997ebfb'
