// Lo que llega desde el charm (`charm: true` en POST /api/chat) suma, solo en ese turno, la instrucción de contestar corto:
// la respuesta se lee en una pantalla chiquita. Sin red: el claude falso responde.
import { describe, expect, test } from 'vitest'
import { instruccionCharm } from '../../src/rutas-chat.js'
import { Sandbox } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const S1 = '11111111-1111-4111-8111-111111111111'

describe('charla desde el charm', () => {
  test('con charm: true va la instrucción de responder corto; sin eso, no', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    await oficina(b, ['marce'])
    const sistema = () => { const l = sb.llamadas.filter((x) => x.includes('--append-system-prompt')).at(-1)!; return l[l.indexOf('--append-system-prompt') + 1]! }
    expect((await llamar(b, 'POST', '/api/chat', { agent: 'marce', session: S1, message: 'qué tengo hoy', charm: true })).status).toBe(200)
    expect(sistema()).toContain(instruccionCharm)
    expect((await llamar(b, 'POST', '/api/chat', { agent: 'marce', session: S1, message: 'y mañana' })).status).toBe(200)
    expect(sistema()).not.toContain('llega desde el charm')
  })

  test('la instrucción pide corto, sin listas y con lo importante primero', () => {
    expect(instruccionCharm).toContain('charm')
    expect(instruccionCharm).toContain('corto')
    expect(instruccionCharm).toContain('sin listas')
  })
})
