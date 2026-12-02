import { describe, expect, test } from 'vitest'
import { Trabajos, conAvance, tamTrabajo } from '../../src/trabajos.js'

describe('Trabajos de fondo', () => {
  test('empezar, avanzar y terminar: lo terminado se queda un rato y después se va', () => {
    let ahora = 1_000_000
    const t = new Trabajos(() => ahora)
    const a = t.empezar({ id: 'mudanza', tipo: 'mudanza', titulo: 'Armando la mudanza' })
    expect(t.json()).toEqual([{ id: 'mudanza', tipo: 'mudanza', titulo: 'Armando la mudanza', estado: 'activo' }])
    a.avanzar({ sub: '10 MB de 40 MB', pct: 0.25 })
    a.avanzar({ pct: 7 })            // se recorta a 1
    expect(t.json()[0]).toMatchObject({ sub: '10 MB de 40 MB', pct: 1 })
    a.terminar('Lista', 'ajustes:general')
    a.avanzar({ pct: 0.1 })          // terminado, ya no cambia
    expect(t.json()[0]).toMatchObject({ estado: 'listo', pct: 1, fin: 'Lista', abrir: 'ajustes:general' })
    ahora += Trabajos.retencion + 1
    expect(t.json()).toEqual([])
  })

  test('fallar sin texto termina sin tostada; uno nuevo con el mismo id reemplaza al viejo', () => {
    const t = new Trabajos()
    const viejo = t.empezar({ id: 'x', tipo: 'oficina', titulo: 'Exportando la oficina' })
    viejo.fallar()
    expect(t.json()[0]).toEqual({ id: 'x', tipo: 'oficina', titulo: 'Exportando la oficina', estado: 'fallo' })
    const nuevo = t.empezar({ id: 'x', tipo: 'oficina', titulo: 'Importando la oficina' })
    viejo.terminar('no debería')
    expect(t.json()).toHaveLength(1)
    expect(t.json()[0]).toMatchObject({ titulo: 'Importando la oficina', estado: 'activo' })
    nuevo.fallar('No pude')
    expect(t.json()[0]).toMatchObject({ estado: 'fallo', fin: 'No pude' })
  })

  test('las fuentes se suman; una que falla no tapa a las demás; lo viejo de una fuente se filtra', () => {
    let ahora = 5_000_000
    const t = new Trabajos(() => ahora)
    t.fuentes.push(() => { throw new Error('rota') })
    t.fuentes.push(() => [
      { id: 'a', tipo: 'voz', titulo: 'A', estado: 'activo', cuando: 0 },
      { id: 'b', tipo: 'voz', titulo: 'B', estado: 'pausa', cuando: 0 },
      { id: 'c', tipo: 'voz', titulo: 'C', estado: 'listo', cuando: ahora - 1000 },
      { id: 'd', tipo: 'voz', titulo: 'D', estado: 'listo', cuando: ahora - Trabajos.retencion - 1 },
    ])
    expect(t.lista().map((x) => x.id)).toEqual(['a', 'b', 'c'])
    ahora += 1
  })

  test('tamaños y avance que se mide solo', async () => {
    expect(tamTrabajo(800)).toBe('1 KB')
    expect(tamTrabajo(120_400_000)).toBe('120 MB')
    expect(tamTrabajo(3_420_000_000)).toBe('3,4 GB')
    const t = new Trabajos()
    const a = t.empezar({ id: 'm', tipo: 'mudanza', titulo: 'M' })
    let n = 0
    const r = await conAvance(a, () => ({ pct: ++n / 10 }), () => new Promise<string>((res) => setTimeout(() => res('ok'), 1200)))
    expect(r).toBe('ok')
    expect(n).toBeGreaterThanOrEqual(2)
    expect(t.json()[0]!.pct).toBeGreaterThan(0)
  })
})
