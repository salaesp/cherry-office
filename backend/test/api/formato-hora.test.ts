// Formato de hora de la interfaz (`formato_hora` en config.json, toda la app): «24» (por defecto) o «12».
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { Sandbox, llamar } from '../support/sandbox.js'

describe('Formato de hora', () => {
  test('por defecto 24, valida, se guarda y sobrevive al reinicio', async () => {
    const sb = new Sandbox()
    const b = await sb.backend()
    expect((await llamar(b, 'GET', '/api/estado')).obj.formato_hora).toBe('24')
    expect((await llamar(b, 'GET', '/api/preferencias')).obj.formato_hora).toBe('24')
    expect((await llamar(b, 'PUT', '/api/preferencias', { body: { formato_hora: 12 } })).status).toBe(400)
    const r = await llamar(b, 'PUT', '/api/preferencias', { body: { formato_hora: '12' } })
    expect(r.status).toBe(200)
    expect(r.obj.formato_hora).toBe('12')
    expect(JSON.parse(fs.readFileSync(path.join(sb.datos, 'config.json'), 'utf8')).formato_hora).toBe('12')
    await b.cerrar()
    const b2 = await sb.backend({ oficina: false })
    expect((await llamar(b2, 'GET', '/api/estado')).obj.formato_hora).toBe('12')
  })
})
