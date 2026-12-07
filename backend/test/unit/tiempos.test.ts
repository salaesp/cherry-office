// Tiempos de arranque de la interfaz (tiempos.ts): se limpian, se guardan los últimos 20 y sobreviven al reinicio.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { MAX_ARRANQUES, Tiempos, limpiarArranque } from '../../src/tiempos.js'

const json = (r: { json: Buffer } | null) => JSON.parse(r!.json.toString('utf8'))
const cuerpo = (o: unknown) => Buffer.from(JSON.stringify(o))

describe('tiempos de arranque', () => {
  test('limpia lo que manda la interfaz: solo números razonables, rutas de la API y textos cortos', () => {
    const a = limpiarArranque({
      donde: 'android', total: 3210.6,
      etapas: { red: 1800.2, interfaz: 400, datos: 700, armar: 310, otra: 5, malo: -1 },
      pedidos: [{ ruta: '/api/estado', ms: 650, desde: 2200 }, { ruta: 'http://afuera', ms: 1 }, { ruta: '/api/oficina', ms: 'x' }, { ruta: '/api/x', ms: 9, error: true }],
      contexto: { conexion: '4g', visible: true, scripts: 65, scriptsRed: 2, kbRed: 12.34, raro: { a: 1 }, version: 'x'.repeat(200) },
    }, new Date('2026-12-07T10:00:00Z'))
    expect(a).toEqual({
      fecha: '2026-12-07T10:00:00.000Z', donde: 'android', total: 3211,
      etapas: { red: 1800, interfaz: 400, datos: 700, armar: 310 },
      pedidos: [{ ruta: '/api/estado', ms: 650, desde: 2200 }, { ruta: '/api/x', ms: 9, error: true }],
      contexto: { conexion: '4g', visible: true, scripts: 65, scriptsRed: 2, kbRed: 12.3, version: 'x'.repeat(40) },
    })
    expect(limpiarArranque({ total: 5, donde: 'marte' }).donde).toBe('compu')
    expect(() => limpiarArranque({ total: -3 })).toThrow()
  })

  test('guarda los últimos 20, el más nuevo primero, y los lee de nuevo al reiniciar; DELETE los borra', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiempos-'))
    const archivo = path.join(dir, 'sub', 'tiempos-arranque.json')
    const t = new Tiempos(archivo)
    expect(json(await t.handle('GET', '/api/tiempos', {}))).toEqual({ arranques: [] })
    for (let i = 1; i <= MAX_ARRANQUES + 3; i++) {
      expect((await t.handle('POST', '/api/tiempos', {}, cuerpo({ total: i })))!.status).toBe(200)
    }
    const otra = new Tiempos(archivo)
    const lista = json(await otra.handle('GET', '/api/tiempos', {})).arranques
    expect(lista).toHaveLength(MAX_ARRANQUES)
    expect(lista[0].total).toBe(MAX_ARRANQUES + 3)
    expect((await otra.handle('POST', '/api/tiempos', {}, cuerpo({ nada: 1 })))!.status).toBe(400)
    expect((await otra.handle('PUT', '/api/tiempos', {}))!.status).toBe(405)
    expect(await otra.handle('GET', '/api/tiempos/x', {})).toBeNull()
    await otra.handle('DELETE', '/api/tiempos', {})
    expect(json(await new Tiempos(archivo).handle('GET', '/api/tiempos', {})).arranques).toEqual([])
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
