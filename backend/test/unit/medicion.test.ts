// Modo medición: la tasa sale de cuánto sube el % del plan contra lo que gasta la oficina; avisa el uso de afuera, se
// cierra sola por tiempo o reinicio, y al usarla queda guardada (por nivel si corrió en uno solo) para pasar a puntos.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { Store } from '../../src/store.js'
import { Medidor, huboAfuera, tasaEntre } from '../../src/medicion.js'
import { tasasEnUso } from '../../src/tasas.js'
import { vivoMedicion } from '../../src/en-curso.js'
import type { Uso } from '../../src/uso-claude.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'medicion-')); dirs.push(d); return path.join(d, 'hq.db') }
const FAB = { cinco_horas: 1.28, semana: 0.11 }

function armar() {
  const store = new Store(tmp())
  let ahora = 1_800_000_000_000
  const uso = { p5: 10, ps: 30 }
  const terminadas: unknown[] = []
  const med = new Medidor({
    store, fabrica: FAB, ahora: () => ahora,
    leerUso: async (): Promise<Uso> => ({ disponible: true, fuente: 'cuenta', cinco_horas: { pct: uso.p5 }, semana: { pct: uso.ps } }),
    alTerminar: (m) => terminadas.push(m),
  })
  const gastar = (usd: number, modelo = 'potente', agente = 'clara') => {
    store.db.run('INSERT INTO costos(oficina,agente,origen,ref,costo,ts,modelo) VALUES(?,?,?,?,?,?,?)', ['/of', agente, 'chat', 's', usd, ahora / 1000, modelo])
  }
  const pasar = (min: number) => { ahora += min * 60_000 }
  return { store, med, uso, gastar, pasar, terminadas }
}

describe('medición', () => {
  test('tasaEntre: con menos de 1 % no dice nada; la semanal sale de la de 5 horas si casi no subió', () => {
    const b = { t: 0, p5: 10, ps: 30, usd: 0 }
    expect(tasaEntre(b, { t: 1, p5: 10.5, ps: 30, usd: 1 }, 0.1).cinco_horas).toBeNull()
    const t = tasaEntre(b, { t: 1, p5: 14, ps: 30.2, usd: 3 }, 0.1)
    expect(t.cinco_horas).toBeCloseTo(4 / 3)
    expect(t.semana).toBeCloseTo(4 / 3 * 0.1)
    expect(t.semanaDirecta).toBe(false)
    expect(tasaEntre(b, { t: 1, p5: 30, ps: 32, usd: 10 }, 0.1).semana).toBeCloseTo(0.2)
  })

  test('huboAfuera: el % sube mucho más de lo que explica lo gastado', () => {
    expect(huboAfuera({ t: 0, p5: 10, ps: 0, usd: 0 }, { t: 1, p5: 12, ps: 0, usd: 0.1 }, 1.28)).toBe(true)
    expect(huboAfuera({ t: 0, p5: 10, ps: 0, usd: 0 }, { t: 1, p5: 12, ps: 0, usd: 1.6 }, 1.28)).toBe(false)
  })

  test('mide, termina, y al usarla guarda la tasa del nivel en que corrió todo', async () => {
    const { store, med, uso, gastar, pasar } = armar()
    await med.empezar(60, 'nivel')
    pasar(2); gastar(2); uso.p5 = 12.7; uso.ps = 30.2
    await med.tomar(true)
    pasar(2); gastar(1); uso.p5 = 14; uso.ps = 30.3
    await med.tomar(true)
    const e = med.estado()!
    expect(e.estado).toBe('midiendo')
    expect((e.tasa as { cinco_horas: number }).cinco_horas).toBeCloseTo(4 / 3)
    expect(e.nivel).toBe('potente')
    const vivo = vivoMedicion(e, 1_800_000_000_000 + 4 * 60_000)!
    expect(vivo.chip).toBe('+4,0 %')
    expect(vivo.progreso).toEqual({ valor: 4 * 60_000, max: 60 * 60_000 })
    await med.terminar()
    expect(med.estado()!.estado).toBe('lista')
    med.usar()
    const t = tasasEnUso(store, FAB)
    expect(t.general).toEqual(FAB)
    expect(t.de('potente').cinco_horas).toBeCloseTo(4 / 3)
    expect(t.de('rapido')).toEqual(FAB)
    // /api/costos pasa cada costo a puntos con la tasa de su nivel
    const c = store.costos('/of', 0, t.de)
    expect('puntos' in c && c.puntos.cinco_horas.total).toBeCloseTo(3 * 4 / 3)
  })

  test('con el modo general, o si corrió en varios niveles, se guarda como la general', async () => {
    const { store, med, uso, gastar, pasar } = armar()
    await med.empezar(30, 'nivel')
    pasar(2); gastar(1, 'potente'); gastar(1, 'rapido'); uso.p5 = 12
    await med.tomar(true)
    await med.terminar()
    expect(med.estado()!.nivel).toBeUndefined()
    med.usar()
    expect(tasasEnUso(store, FAB).general.cinco_horas).toBeCloseTo(1)
  })

  test('uso de afuera: se marca, y «antes» termina con lo medido hasta ahí', async () => {
    const { med, uso, gastar, pasar } = armar()
    await med.empezar(60, 'general')
    pasar(2); gastar(1.5); uso.p5 = 12
    await med.tomar(true)
    pasar(2); gastar(0.05); uso.p5 = 15
    await med.tomar(true)
    const e = med.estado()!
    expect(e.afuera).toBeTruthy()
    expect((e.tasa as { cinco_horas: number }).cinco_horas).toBeCloseTo(2 / 1.5)
    expect(vivoMedicion(e, Date.now())!.titulo).toMatch(/afuera/)
    await med.afuera('antes')
    const f = med.estado()!
    expect(f.estado).toBe('lista')
    expect((f.tasa as { cinco_horas: number }).cinco_horas).toBeCloseTo(2 / 1.5)
  })

  test('se cierra sola al cumplirse el tiempo, y si la ventana de 5 horas se reinicia', async () => {
    const a = armar()
    await a.med.empezar(30, 'general')
    a.pasar(31); a.gastar(1); a.uso.p5 = 12
    await a.med.tomar(true)
    expect(a.med.estado()!.estado).toBe('lista')
    expect(a.terminadas).toHaveLength(1)
    const b = armar()
    await b.med.empezar(0, 'general')
    b.pasar(2); b.uso.p5 = 2
    await b.med.tomar(true)
    expect(b.med.estado()!.estado).toBe('lista')
    expect(b.med.estado()!.nota).toBe('reinicio')
    a.med.detener(); b.med.detener()
  })

  test('sin la cuenta no empieza', async () => {
    const store = new Store(tmp())
    const med = new Medidor({ store, fabrica: FAB, leerUso: async () => ({ disponible: true, fuente: 'corridas', cinco_horas: { pct: 3 } }) })
    await expect(med.empezar(30, 'general')).rejects.toThrow(/cuenta/)
  })
})
