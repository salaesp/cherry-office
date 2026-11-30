// La columna `costos.modelo` se agrega sola a una base vieja, sin perder lo ya anotado.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, test } from 'vitest'
import { Store } from '../../src/store.js'

describe('Store: costos.modelo', () => {
  test('una base anterior (sin la columna) se migra y conserva los costos viejos', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-costos-'))
    const ruta = path.join(dir, 'hq.db')
    const viejo = new DatabaseSync(ruta)
    viejo.exec(`CREATE TABLE costos (id INTEGER PRIMARY KEY AUTOINCREMENT, oficina TEXT NOT NULL, agente TEXT NOT NULL DEFAULT '',
      origen TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', costo REAL NOT NULL, ts REAL NOT NULL);
      INSERT INTO costos(oficina,agente,origen,ref,costo,ts) VALUES('o','a','chat','',0.5,1000);`)
    viejo.close()
    const s = new Store(ruta)
    s.registrarCosto({ oficina: 'o', agente: 'a', origen: 'chat', costo: 1.5, modelo: 'potente' })
    s.registrarCosto({ oficina: 'o', origen: 'memoria', costo: 0.25 })   // sin modelo: queda ''
    const c = s.costos('o')
    expect(c.total).toBeCloseTo(2.25)
    expect(c.modelos).toEqual({ potente: 1.5 })   // lo viejo y lo sin modelo no se agrupan bajo ningún nombre
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
