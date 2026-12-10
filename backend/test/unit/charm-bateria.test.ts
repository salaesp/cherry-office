// El registro de batería del charm (src/charm-bateria.ts) y sus caminos en la API (src/charm.ts).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { BAT_CARGANDO, BAT_WIFI, juntar, muestrasDe, RegistroBateria, resumenBateria, type MuestraBateria } from '../../src/charm-bateria.js'
import { Charm } from '../../src/charm.js'

const T0 = 1_765_400_000
const m = (t: number, pct: number, o: Partial<MuestraBateria> = {}): MuestraBateria => ({ t, pct, marcas: BAT_WIFI, brillo: 50, prendida: 0, hablando: 0, dormido: 0, ...o })

describe('registro de batería', () => {
  test('muestrasDe: descarta lo que no se entiende', () => {
    const r = muestrasDe({ charm: 'Charm-AB12', version: '3.0.13', muestras: [[T0, 80, 4, 50, 120, 0, 0], [T0, 101, 4, 50, 0, 0, 0], 'x', [1, 2]] })
    expect(r).toEqual({ charm: 'Charm-AB12', version: '3.0.13', muestras: [m(T0, 80, { prendida: 120 })] })
    expect(() => muestrasDe({ muestras: [] })).toThrow(/charm/)
  })

  test('juntar: sin repetidas, en orden y solo la última semana', () => {
    const r = juntar([m(T0, 80), m(T0 - 8 * 86400, 90)], [m(T0 + 300, 79), m(T0, 80)], T0 + 600)
    expect(r.map((x) => x.t)).toEqual([T0, T0 + 300])
  })

  test('resumen: guardado, usándolo y sin contar lo que carga', () => {
    const ms: MuestraBateria[] = []
    let t = T0, pct = 100
    // 4 h guardado: baja 1 punto por hora (dura ~100 h)
    for (let i = 0; i < 16; i++) { t += 900; if (i % 4 === 3) pct--; ms.push(m(t, pct, { dormido: 890 })) }
    // 1 h usándolo: baja 40 puntos (dura 2,5 h)
    for (let i = 0; i < 12; i++) { t += 300; pct -= i % 3 === 2 ? 4 : 3; ms.push(m(t, pct, { prendida: 280 })) }
    // cargando: no cuenta
    for (let i = 0; i < 4; i++) { t += 300; pct += 5; ms.push(m(t, pct, { marcas: BAT_CARGANDO, prendida: 300 })) }
    const r = resumenBateria(ms)
    expect(r.guardado).toEqual({ horas: 3.75, bajo: 4, dura: 93.8 })
    expect(r.uso.horas).toBe(1)
    expect(r.uso.dura).toBeCloseTo(100 / r.uso.bajo, 1)
    expect(r.despierto).toEqual({ horas: 0, bajo: 0 })
  })

  test('resumen: con pocos datos no dice cuánto dura', () => {
    expect(resumenBateria([m(T0, 80), m(T0 + 900, 80, { dormido: 900 })]).guardado.dura).toBeUndefined()
  })

  test('la API: el charm manda y Ajustes ve', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bat-'))
    const ahora = (T0 + 1000) * 1000
    const bateria = new RegistroBateria(path.join(dir, 'charm', 'bateria.json'), () => ahora)
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => undefined, chat: async () => ({ status: 200, json: Buffer.from('{}') }), bateria })
    const mandar = (o: object) => charm.handle('POST', '/api/charm/bateria', {}, Buffer.from(JSON.stringify(o)))
    const r = await mandar({ charm: 'Charm-AB12', version: '3.0.13', muestras: [[T0, 80, 4, 50, 120, 0, 0], [T0 + 300, 79, 4, 50, 300, 0, 0]] })
    expect(JSON.parse(r!.json.toString())).toEqual({ ok: true, guardadas: 2 })
    const v = await charm.handle('GET', '/api/charm-bateria', { horas: '24' })
    const j = JSON.parse(v!.json.toString())
    expect(j.charms[0]).toMatchObject({ id: 'Charm-AB12', version: '3.0.13', ultima: { pct: 79, camino: 'wifi', cargando: false } })
    expect(j.charms[0].muestras).toHaveLength(2)
    // queda en el archivo
    expect(new RegistroBateria(path.join(dir, 'charm', 'bateria.json'), () => ahora).ver(24)).toMatchObject({ charms: [{ id: 'Charm-AB12' }] })
    expect((await charm.handle('POST', '/api/charm-bateria', {}))!.status).toBe(405)
  })
})
