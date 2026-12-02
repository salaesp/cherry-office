// Bajar por partes lo que la oficina arma en su disco (bajadas.ts): solo ids anotados, nunca rutas.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { Bajadas, PARTE_BAJADA } from '../../src/bajadas.js'

const json = (r: { json: Buffer } | null) => JSON.parse(r!.json.toString('utf8'))

describe('bajadas', () => {
  test('un archivo más grande que una parte se baja en dos y queda igual', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baj-'))
    const f = path.join(dir, 'Mi oficina.oficina.zip')
    const datos = crypto.randomBytes(PARTE_BAJADA + 1234)
    fs.writeFileSync(f, datos)
    const b = new Bajadas()
    const id = b.anotar(f)
    const p1 = json(await b.handle('GET', `/api/bajadas/${id}`, {}))
    expect(p1).toMatchObject({ nombre: 'Mi oficina.oficina.zip', tam: datos.length, desde: 0, fin: false })
    const p2 = json(await b.handle('GET', `/api/bajadas/${id}`, { desde: String(PARTE_BAJADA) }))
    expect(p2.fin).toBe(true)
    expect(Buffer.concat([Buffer.from(p1.base64, 'base64'), Buffer.from(p2.base64, 'base64')]).equals(datos)).toBe(true)
  })

  test('ids desconocidos, rutas y otros métodos no pasan; se guardan solo los últimos 20', async () => {
    const b = new Bajadas()
    expect((await b.handle('GET', '/api/bajadas/noexiste123', {}))!.status).toBe(404)
    expect(await b.handle('GET', '/api/bajadas/../../etc/passwd', {})).toBeNull()
    expect(await b.handle('GET', '/api/otra', {})).toBeNull()
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'baj-')), 'a.zip')
    fs.writeFileSync(f, 'x')
    const primero = b.anotar(f)
    expect((await b.handle('POST', `/api/bajadas/${primero}`, {}))!.status).toBe(405)
    for (let i = 0; i < 20; i++) b.anotar(f)
    expect((await b.handle('GET', `/api/bajadas/${primero}`, {}))!.status).toBe(404)
  })
})
