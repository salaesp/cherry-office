// Buscadores de la memoria (docs/plan-memoria-compartida.md, etapa 1): fusión RRF y BuscadorCompuesto.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { BuscadorCompuesto, BuscadorPalabras, fusionarRRF, type Buscador } from '../../src/buscador.js'
import { ConocimientoDatos, type Resultado } from '../../src/conocimiento.js'
import { SQLiteDB } from '../../src/sqlite.js'

const tmps: string[] = []
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'busc-')); tmps.push(d); return d }
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

const r = (ref: string, puntaje = 1): Resultado => ({ ref, ruta: ref.split('#')[0]!, tipo: 'tema', autor: '', titulo: ref, ts: 0, fragmento: '', puntaje })
const refs = (xs: Resultado[]) => xs.map((x) => x.ref)

const falso = (nombre: string, res: Resultado[] | (() => Promise<Resultado[]>), op: Partial<Pick<Buscador, 'topeMs'>> & { disponible?: boolean } = {}): Buscador => ({
  nombre,
  capacidades: { significado: true, necesitaRed: true, gastaIA: false },
  topeMs: op.topeMs ?? 1000,
  disponible: () => op.disponible ?? true,
  buscar: async () => (typeof res === 'function' ? res() : res),
})

describe('fusionarRRF', () => {
  test('una sola lista con resultados: tal cual, con sus puntajes', () => {
    const a = [r('a#0', 0.9), r('b#0', 0.5)]
    expect(fusionarRRF([a, []], 8)).toEqual(a)
    expect(fusionarRRF([[], []], 8)).toEqual([])
  })

  test('lo que aparece en las dos listas sube; a igual suma gana la primera lista', () => {
    const palabras = [r('a#0'), r('b#0'), r('c#0')]
    const otro = [r('c#0'), r('d#0')]
    expect(refs(fusionarRRF([palabras, otro], 8))).toEqual(['c#0', 'a#0', 'b#0', 'd#0'])
  })

  test('empate exacto: el orden de aparición decide', () => {
    expect(refs(fusionarRRF([[r('a#0')], [r('b#0')]], 8))).toEqual(['a#0', 'b#0'])
  })

  test('respeta el límite (entre 1 y 20)', () => {
    const muchos = Array.from({ length: 30 }, (_, i) => r(`x${i}#0`))
    expect(fusionarRRF([muchos, [r('y#0')]], 3)).toHaveLength(3)
    expect(fusionarRRF([muchos, [r('y#0')]], 99)).toHaveLength(20)
    expect(fusionarRRF([muchos, [r('y#0')]], 0)).toHaveLength(1)
  })
})

describe('BuscadorCompuesto', () => {
  test('solo con palabras devuelve lo mismo que ConocimientoDatos.buscar', async () => {
    const c = tmp()
    fs.mkdirSync(path.join(c, 'conocimiento', 'temas'), { recursive: true })
    fs.writeFileSync(path.join(c, 'conocimiento', 'temas', 'precios.md'), '# Precios del curso\n> El curso cuesta 90 dólares.\n')
    fs.writeFileSync(path.join(c, 'conocimiento', 'oficina.md'), '# Oficina\nVendemos cursos de cerámica.\n')
    const datos = new ConocimientoDatos(new SQLiteDB(':memory:'), () => 1_800_000_000)
    datos.preparar()
    const comp = new BuscadorCompuesto(new BuscadorPalabras(datos))
    const res = await comp.buscar(c, 'curso precio', { limite: 8 })
    expect(res.length).toBeGreaterThan(0)
    expect(res).toEqual(datos.buscar(c, 'curso precio', 8))
  })

  test('un buscador que falla, tarda o no está disponible no rompe la búsqueda', async () => {
    const avisos: string[] = []
    const comp = new BuscadorCompuesto(falso('palabras', [r('a#0'), r('b#0')]), (m) => avisos.push(m))
    comp.agregar(falso('roto', async () => { throw new Error('se cayó') }))
    comp.agregar(falso('lento', () => new Promise((res) => setTimeout(() => res([r('z#0')]), 200)), { topeMs: 20 }))
    comp.agregar(falso('apagado', [r('w#0')], { disponible: false }))
    expect(refs(await comp.buscar('/x', 'algo', { limite: 8 }))).toEqual(['a#0', 'b#0'])
    expect(avisos.some((m) => m.includes('roto') && m.includes('se cayó'))).toBe(true)
    expect(avisos.some((m) => m.includes('lento') && m.includes('20 ms'))).toBe(true)
  })

  test('suma lo de otro buscador y fusiona', async () => {
    const comp = new BuscadorCompuesto(falso('palabras', [r('a#0'), r('b#0')]))
    comp.agregar(falso('significado', [r('b#0'), r('c#0')]))
    expect(refs(await comp.buscar('/x', 'algo', { limite: 8 }))).toEqual(['b#0', 'a#0', 'c#0'])
  })

  test('agregar reemplaza por nombre, pero no al de palabras; quitar saca', () => {
    const comp = new BuscadorCompuesto(falso('palabras', []))
    comp.agregar(falso('otro', []))
    comp.agregar(falso('otro', [r('a#0')]))
    comp.agregar(falso('palabras', [r('b#0')]))
    expect(comp.buscadores.map((b) => b.nombre)).toEqual(['palabras', 'otro'])
    comp.quitar('palabras')
    comp.quitar('otro')
    expect(comp.buscadores.map((b) => b.nombre)).toEqual(['palabras'])
  })
})

describe('búsqueda por temas (etapa 2a)', () => {
  test('un tema se encuentra por una de sus palabras clave aunque el texto no la diga', () => {
    const c = tmp()
    fs.mkdirSync(path.join(c, 'conocimiento', 'temas'), { recursive: true })
    fs.writeFileSync(path.join(c, 'conocimiento', 'temas', 'precios.md'), '# Precios del curso\n> El curso cuesta 90 dólares.\n<!-- consolidado: 2026-12-01 · aportes: 3 -->\n<!-- palabras: aumento, tarifa -->\n\nDesde enero subió el precio.\n')
    for (const sinFTS of [false, true]) {
      const datos = new ConocimientoDatos(new SQLiteDB(':memory:'), () => 1_800_000_000)
      datos.preparar(sinFTS)
      datos.sincronizar(c, true)
      expect(datos.buscar(c, 'aumento', 5).map((x) => x.ruta)).toEqual(['conocimiento/temas/precios.md'])
    }
  })
})
