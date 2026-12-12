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

  test('GET /api/costos/detalle: por agente, en qué trabajos gastó, con el primer mensaje de la charla como título', async () => {
    const f = await fix()
    expect((await f.post('/api/chat', { agent: 'sofia', session: U1, message: 'armame el presupuesto del viaje', modelo: 'potente' })).status).toBe(200)
    const r = (await f.get('/api/costos/detalle?agente=sofia')).obj
    expect(r.total).toBeGreaterThan(0)
    expect(r.corridas).toBeGreaterThanOrEqual(1)
    expect((r.origenes as Record<string, number>).chat).toBeGreaterThan(0)
    const t = (r.trabajos as { origen: string; ref: string; titulo?: string; veces: number }[]).find((x) => x.ref === U1)
    expect(t?.origen).toBe('chat')
    expect(t?.titulo).toBe('armame el presupuesto del viaje')
    expect(t?.veces).toBe(1)
    const otro = (await f.get('/api/costos/detalle?agente=nadie')).obj
    expect(otro.total).toBe(0)
    expect(otro.trabajos).toEqual([])
  })
})
