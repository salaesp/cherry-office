// /api/costos: trae las tasas para pasar dólares a puntos del plan, y cada costo guarda con qué modelo corrió.
import { describe, expect, test } from 'vitest'
import { Fix } from '../support/sandbox.js'

const U1 = '11111111-1111-4111-8111-111111111111'
const U2 = '22222222-2222-4222-8222-222222222222'
const fix = () => Fix.crear({ deps: ['Dirección'], agentes: [{ id: 'sofia', depto: 'direccion', rol: 'Directora' }], env: { HQ_PROGRAMADOR: '0' } })

describe('Costos en puntos', () => {
  test('GET /api/costos trae las tasas por defecto (medidas con Opus)', async () => {
    const f = await fix()
    const r = (await f.get('/api/costos')).obj
    expect(r.tasas).toEqual({ cinco_horas: 1.28, semana: 0.11 })
  })

  test('cada chat guarda el modelo con que corrió, y /api/costos lo agrupa', async () => {
    const f = await fix()
    expect((await f.post('/api/chat', { agent: 'sofia', session: U1, message: 'hola', modelo: 'potente' })).status).toBe(200)
    expect((await f.post('/api/chat', { agent: 'sofia', session: U2, message: 'hola', modelo: 'rapido' })).status).toBe(200)
    const m = (await f.get('/api/costos')).obj.modelos as Record<string, number>
    expect(m.potente).toBeGreaterThan(0)
    expect(m.rapido).toBeGreaterThan(0)
  })
})
