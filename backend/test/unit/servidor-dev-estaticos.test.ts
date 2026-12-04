// La interfaz desde el celular (detrás de `tailscale serve`): index.html pone ?v=<hash> en cada .js/.css de ui/, esos se guardan
// un año en el navegador, lo demás se revalida con ETag y todo lo de texto va comprimido.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { ServidorDev } from '../../src/servidor-dev.js'

const router = { handle: async () => ({ status: 200, json: Buffer.from('{}') }) }

function armar() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'))
  fs.mkdirSync(path.join(raiz, 'ui'))
  fs.writeFileSync(path.join(raiz, 'index.html'), '<link rel="stylesheet" href="ui/a.css">\n<script src="ui/b.js"></script>\n<script src="ui/no-esta.js"></script>')
  fs.writeFileSync(path.join(raiz, 'ui', 'a.css'), 'body{}')
  fs.writeFileSync(path.join(raiz, 'ui', 'b.js'), '// ' + 'x'.repeat(5000))
  const s = new ServidorDev({ router, raizUI: raiz, raizVendor: raiz, puerto: 8765 })
  const get = (url: string, extra: Record<string, string> = {}) => s.manejar('GET', url, { host: 'localhost:8765', ...extra }, Buffer.alloc(0))
  return { raiz, get }
}

describe('estáticos', () => {
  test('index.html versiona los archivos de ui/ y el versionado se guarda un año', async () => {
    const { raiz, get } = armar()
    const idx = (await get('/')).cuerpo.toString()
    const v = /ui\/b\.js\?v=([0-9a-f]{12})"/.exec(idx)?.[1]
    expect(v).toBeDefined()
    expect(idx).toMatch(/ui\/a\.css\?v=[0-9a-f]{12}"/)
    expect(idx).toContain('src="ui/no-esta.js"')
    const r = await get(`/ui/b.js?v=${v}`)
    expect(r.cabeceras!['Cache-Control']).toContain('immutable')
    // un ?v viejo no se guarda como fijo
    expect((await get('/ui/b.js?v=000000000000')).cabeceras!['Cache-Control']).toBe('no-cache')
    // al cambiar el archivo cambia la dirección
    fs.writeFileSync(path.join(raiz, 'ui', 'b.js'), '// otro')
    fs.utimesSync(path.join(raiz, 'ui', 'b.js'), new Date(), new Date(Date.now() + 5000))
    expect((await get('/')).cuerpo.toString()).not.toContain(`v=${v}`)
  })

  test('ETag: lo que no cambió contesta 304 sin cuerpo', async () => {
    const { get } = armar()
    const r = await get('/ui/a.css')
    expect(r.status).toBe(200)
    const r2 = await get('/ui/a.css', { 'if-none-match': r.cabeceras!.ETag! })
    expect(r2.status).toBe(304)
    expect(r2.cuerpo.length).toBe(0)
  })

  test('comprime si el navegador acepta gzip', async () => {
    const { get } = armar()
    const r = await get('/ui/b.js', { 'accept-encoding': 'gzip, br' })
    expect(r.cabeceras!['Content-Encoding']).toBe('gzip')
    expect(zlib.gunzipSync(r.cuerpo).toString()).toMatch(/^\/\/ x+$/)
    expect((await get('/ui/b.js')).cabeceras!['Content-Encoding']).toBeUndefined()
  })
})
