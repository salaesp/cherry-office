// Varios GET en un solo pedido (lote.ts): cada respuesta tal cual, sin el lote mismo, las esperas largas ni otros métodos.
import { describe, expect, test } from 'vitest'
import { codificar } from '../../src/json.js'
import { Lote, MAX_LOTE, loteable } from '../../src/lote.js'
import { Router } from '../../src/router.js'

const json = (r: { json: Buffer } | null) => JSON.parse(r!.json.toString('utf8'))
const cuerpo = (o: unknown) => Buffer.from(JSON.stringify(o))

function armar() {
  const router = new Router()
  const vistos: string[] = []
  router.registrarExtra({
    async handle(m, p, q) {
      if (!p.startsWith('/api/eco')) return null
      vistos.push(`${m} ${p} ${JSON.stringify(q)}`)
      if (p === '/api/eco/falla') return { status: 409, json: codificar({ error: 'no hay' }) }
      return { status: 200, json: codificar({ ruta: p, q }) }
    },
  })
  const lote = new Lote(() => router)
  router.registrarExtra(lote)
  return { router, vistos }
}

describe('lote', () => {
  test('resuelve cada GET por el router, en orden, con su status y su JSON como texto', async () => {
    const { router, vistos } = armar()
    const r = await router.handle('POST', '/api/lote', {}, cuerpo({ rutas: ['/api/eco/a?x=1&y=dos%20tres', '/api/eco/falla', '/api/lote', '/api/voz/llamada/esperar', '/api/eventos/abc', 'http://afuera/api/x'] }))
    expect(r.status).toBe(200)
    const res = json(r).respuestas
    expect(res).toHaveLength(6)
    expect(res[0].status).toBe(200)
    expect(JSON.parse(res[0].cuerpo)).toEqual({ ruta: '/api/eco/a', q: { x: '1', y: 'dos tres' } })
    expect(res[1]).toEqual({ status: 409, cuerpo: JSON.stringify({ error: 'no hay' }) })
    for (const x of res.slice(2)) expect(x.status).toBe(400)
    expect(vistos).toEqual(['GET /api/eco/a {"x":"1","y":"dos tres"}', 'GET /api/eco/falla {}'])
  })

  test('solo POST, con una lista de rutas de largo razonable', async () => {
    const { router } = armar()
    expect((await router.handle('GET', '/api/lote', {})).status).toBe(405)
    expect((await router.handle('POST', '/api/lote', {}, cuerpo({ rutas: [] }))).status).toBe(400)
    expect((await router.handle('POST', '/api/lote', {}, cuerpo({ rutas: [1] }))).status).toBe(400)
    expect((await router.handle('POST', '/api/lote', {}, cuerpo({ rutas: Array(MAX_LOTE + 1).fill('/api/eco') }))).status).toBe(400)
    expect(loteable('/api/parte')).toBe(true)
    expect(loteable('/api/../oficina')).toBe(false)
    expect(loteable('/estatico.js')).toBe(false)
    expect(loteable('/api/dispositivos')).toBe(false)
    expect(loteable('/api/dispositivos/codigo')).toBe(false)
  })
})
