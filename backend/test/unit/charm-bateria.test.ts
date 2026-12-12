// El registro de batería del charm (src/charm-bateria.ts) y sus caminos en la API (src/charm.ts).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { BAT_CARGANDO, BAT_WIFI, compactar, estadosBateria, juntar, juntarEventos, muestrasDe, RegistroBateria, resumenBateria, type MuestraBateria } from '../../src/charm-bateria.js'
import { Charm } from '../../src/charm.js'

const T0 = 1_765_400_000
const m = (t: number, pct: number, o: Partial<MuestraBateria> = {}): MuestraBateria => ({ t, pct, marcas: BAT_WIFI, brillo: 50, prendida: 0, hablando: 0, dormido: 0, ...o })

describe('registro de batería', () => {
  test('muestrasDe: descarta lo que no se entiende', () => {
    const r = muestrasDe({ charm: 'Charm-AB12', version: '3.0.13', muestras: [[T0, 80, 4, 50, 120, 0, 0], [T0, 101, 4, 50, 0, 0, 0], 'x', [1, 2]] })
    expect(r).toEqual({ charm: 'Charm-AB12', version: '3.0.13', muestras: [m(T0, 80, { prendida: 120 })], eventos: [] })
    expect(() => muestrasDe({ muestras: [] })).toThrow(/charm/)
  })

  test('muestrasDe: los eventos de la 3.0.16, y sin eventos sigue andando', () => {
    const r = muestrasDe({ charm: 'C', muestras: [], eventos: [[T0, 1, 2, 0], [T0 + 9, 9, 0, 0], [T0 + 10, 6, 0, 70000], 'x', [T0 + 20, 2, 1, 30]] })
    expect(r.eventos).toEqual([{ t: T0, tipo: 1, dato: 2, n: 0 }, { t: T0 + 20, tipo: 2, dato: 1, n: 30 }])
    expect(muestrasDe({ charm: 'C', muestras: [] }).eventos).toEqual([])
    expect(() => muestrasDe({ charm: 'C', muestras: [], eventos: Array(201).fill([T0, 1, 0, 0]) })).toThrow(/eventos/)
  })

  test('juntarEventos: sin repetidos y solo el último mes', () => {
    const e = (t: number, tipo = 1) => ({ t, tipo, dato: 0, n: 0 })
    expect(juntarEventos([e(T0), e(T0 - 8 * 86400), e(T0 - 32 * 86400)], [e(T0), e(T0, 2), e(T0 + 5)], T0 + 60).map((x) => [x.t, x.tipo]))
      .toEqual([[T0 - 8 * 86400, 1], [T0, 1], [T0, 2], [T0 + 5, 1]])
  })

  test('estados: reparte cada rato y le da lo que bajó al que más gasta', () => {
    const ms = [
      m(T0, 80),
      m(T0 + 900, 79, { dormido: 880 }),                       // durmió 880 s, 20 despierto: −1 al dormido
      m(T0 + 1800, 75, { prendida: 600, hablando: 120 }),      // 600 pantalla, 120 hablando, 180 despierto: −4 a la pantalla
      m(T0 + 3600, 72),                                        // 30 min despierto con la pantalla apagada: −3
      m(T0 + 3600 + 4 * 3600, 70),                             // hueco de 4 h: no cuenta
      m(T0 + 3600 + 4 * 3600 + 600, 80, { marcas: BAT_CARGANDO | BAT_WIFI }), // cargando: +10
    ]
    const r = estadosBateria(ms, T0)
    expect(r.totales).toEqual({
      dormido: { s: 880, bajo: 1 }, pantalla: { s: 600, bajo: 4 }, hablando: { s: 120, bajo: 0 },
      despierto: { s: 20 + 180 + 1800, bajo: 3 }, cargando: { s: 600, bajo: -10 },
    })
    // la franja de 20 s despierto se suma al dormido; la de despierto de 180 s queda y se junta con la media hora siguiente
    expect(r.tramos.map((t) => [t.estado, t.desde - T0, t.hasta - T0])).toEqual([
      ['dormido', 0, 900], ['pantalla', 900, 1500], ['hablando', 1500, 1620], ['despierto', 1620, 3600], ['cargando', 18000, 18600],
    ])
    expect(r.despiertoMasLargo).toEqual({ desde: T0 + 1620, hasta: T0 + 3600 })
    // desde la mitad: solo lo que cae después
    expect(estadosBateria(ms, T0 + 2700).totales.despierto).toEqual({ s: 900, bajo: 1.5 })
  })

  test('juntar: sin repetidas, en orden, solo el último mes y lo de hace más de una semana compactado', () => {
    const r = juntar([m(T0, 80), m(T0 - 32 * 86400, 95), m(T0 - 8 * 86400, 90), m(T0 - 8 * 86400 + 300, 89)], [m(T0 + 300, 79), m(T0, 80)], T0 + 600)
    expect(r.map((x) => x.t)).toEqual([T0 - 8 * 86400, T0 - 8 * 86400 + 300, T0, T0 + 300])
  })

  test('compactar: de a media hora, sumando lo que hizo, sin cruzar huecos ni tocar lo nuevo', () => {
    const B = 1_765_398_600   // múltiplo de 1800: el comienzo de una media hora
    const ms = [
      m(B, 90),
      m(B + 300, 89, { dormido: 300 }),
      m(B + 600, 88, { prendida: 200, hablando: 50 }),
      m(B + 900, 87, { marcas: BAT_CARGANDO | BAT_WIFI, dormido: 100 }),
      m(B + 2000, 86, { dormido: 1100 }),               // otra media hora
      m(B + 2000 + 4 * 3600, 70),                       // después de un hueco: no se junta con lo de antes
      m(B + 2000 + 4 * 3600 + 60, 69, { prendida: 60 }), // ni lo que le sigue (contaría el hueco)
      m(B + 9 * 3600, 60), m(B + 9 * 3600 + 300, 59),   // después de `hasta`: quedan enteras
    ]
    const r = compactar(ms, B + 9 * 3600)
    expect(r.map((x) => x.t - B)).toEqual([0, 900, 2000, 2000 + 4 * 3600, 2000 + 4 * 3600 + 60, 9 * 3600, 9 * 3600 + 300])
    expect(r[1]).toEqual(m(B + 900, 87, { marcas: BAT_CARGANDO | BAT_WIFI, dormido: 400, prendida: 200, hablando: 50 }))
    // el tiempo en cada estado sale casi igual que con las muestras enteras
    const antes = estadosBateria(ms, B).totales, despues = estadosBateria(r, B).totales
    expect(despues.dormido.s + despues.cargando.s + despues.pantalla.s + despues.hablando.s + despues.despierto.s)
      .toBe(antes.dormido.s + antes.cargando.s + antes.pantalla.s + antes.hablando.s + antes.despierto.s)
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
    expect(j.charms[0].estados.totales.pantalla.s).toBe(300)
    expect(j.charms[0].eventos).toEqual([])
    // la 3.0.16 manda eventos
    await mandar({ charm: 'Charm-AB12', version: '3.0.16', muestras: [], eventos: [[T0 + 400, 1, 1, 0], [T0 + 500, 2, 0, 100]] })
    const j2 = JSON.parse((await charm.handle('GET', '/api/charm-bateria', { horas: '24' }))!.json.toString())
    expect(j2.charms[0]).toMatchObject({ version: '3.0.16', eventos: [{ t: T0 + 400, tipo: 1, dato: 1, n: 0 }, { t: T0 + 500, tipo: 2, dato: 0, n: 100 }] })
    // queda en el archivo
    expect(new RegistroBateria(path.join(dir, 'charm', 'bateria.json'), () => ahora).ver(24)).toMatchObject({ charms: [{ id: 'Charm-AB12' }] })
    expect((await charm.handle('POST', '/api/charm-bateria', {}))!.status).toBe(405)
  })
})
