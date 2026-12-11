// Actualizar una oficina en Docker desde su interfaz (actualizar-docker.ts): le pasa el pedido al panel con su clave.
import { describe, expect, test } from 'vitest'
import { crearActualizadorDocker, ActualizadorDocker } from '../../src/actualizar-docker.js'

const env = { HQ_DOCKER: '1', HQ_PANEL_URL: 'http://host.docker.internal:8799', HQ_OFICINA_ID: 'luis', HQ_CLAVE_ADMIN: 'k' } as NodeJS.ProcessEnv

describe('actualizar en Docker por el panel', () => {
  test('solo en Docker creada por el panel (con su dirección, id y clave)', () => {
    expect(crearActualizadorDocker(env)).toBeInstanceOf(ActualizadorDocker)
    expect(crearActualizadorDocker({ ...env, HQ_DOCKER: undefined })).toBeUndefined()
    expect(crearActualizadorDocker({ ...env, HQ_PANEL_URL: undefined })).toBeUndefined()
    expect(crearActualizadorDocker({ ...env, HQ_CLAVE_ADMIN: undefined })).toBeUndefined()
  })

  test('le pasa el pedido al panel con su id y su clave, y suma los procesos vivos', async () => {
    const pedidos: { url: string; init: RequestInit }[] = []
    const pedir = (async (url: string, init: RequestInit) => {
      pedidos.push({ url, init })
      return new Response(JSON.stringify(init.method === 'GET' ? { actual: { commit: 'abc' }, pendientes: 2 } : { ok: true }), { status: init.method === 'GET' ? 200 : 202 })
    }) as unknown as typeof fetch
    const a = new ActualizadorDocker({ panel: 'http://p:8799/', id: 'luis', clave: 'k', procesosVivos: () => 3, pedir })
    const g = await a.handle('GET', '/api/actualizacion', {})
    expect(g!.status).toBe(200)
    expect(JSON.parse(g!.json.toString())).toEqual({ actual: { commit: 'abc' }, pendientes: 2, procesosVivos: 3 })
    const p = await a.handle('POST', '/api/actualizacion', {})
    expect(p!.status).toBe(202)
    expect(pedidos[0]!.url).toBe('http://p:8799/oficina/actualizacion')
    const h = pedidos[0]!.init.headers as Record<string, string>
    expect(h.Authorization).toBe('Bearer k'); expect(h['X-Oficina']).toBe('luis')
    expect(await a.handle('GET', '/api/otra', {})).toBeNull()
  })

  test('sin el panel abierto: 502 con qué hacer (no 404, que escondería la sección)', async () => {
    const a = new ActualizadorDocker({ panel: 'http://p', id: 'luis', clave: 'k', pedir: (async () => { throw new Error('ECONNREFUSED') }) as unknown as typeof fetch })
    const r = await a.handle('GET', '/api/actualizacion', {})
    expect(r!.status).toBe(502)
    expect(JSON.parse(r!.json.toString()).error).toMatch(/panel/)
  })

  test('un error del panel pasa con su mensaje', async () => {
    const pedir = (async () => new Response(JSON.stringify({ error: 'Ya se está actualizando.' }), { status: 409 })) as unknown as typeof fetch
    const r = await new ActualizadorDocker({ panel: 'http://p', id: 'luis', clave: 'k', pedir }).handle('POST', '/api/actualizacion', {})
    expect(r!.status).toBe(409)
    expect(JSON.parse(r!.json.toString()).error).toBe('Ya se está actualizando.')
  })
})
