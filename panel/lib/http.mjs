// La API local del panel. Controla Docker, así que se defiende como el servidor de la oficina: solo escucha en 127.0.0.1 y rechaza
// un `Host` que no sea de la propia compu (contra DNS rebinding), un `Origin` ajeno y escrituras que no sean JSON (contra un
// formulario de otra página).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }
const estaticos = { '/': 'index.html', '/index.html': 'index.html', '/panel.js': 'panel.js', '/panel.css': 'panel.css' }
const json = (status, obj) => ({ status, tipo: 'application/json; charset=utf-8', cuerpo: Buffer.from(JSON.stringify(obj)) })

export function crearManejador({ panel, puerto, raizUI }) {
  const hosts = new Set([`localhost:${puerto}`, `127.0.0.1:${puerto}`])
  const origenes = new Set([...hosts].map((h) => `http://${h}`))

  async function ruta(m, p, q, cuerpo) {
    const d = () => { try { return JSON.parse(cuerpo.toString('utf8') || '{}') } catch { throw new Error('El pedido no es JSON.') } }
    let r
    if (m === 'GET' && p === '/api/panel') return [200, await panel.estado()]
    if (m === 'POST' && p === '/api/imagen/construir') { void panel.construirImagen(); return [200, { ok: true }] }
    if (m === 'POST' && p === '/api/voz/descargar') { panel.descargarModelo(d().id); return [200, { ok: true }] }
    if (m === 'POST' && p === '/api/voz/activar') { await panel.activarVoz(d().id); return [200, { ok: true }] }
    if (m === 'POST' && p === '/api/voz/apagar') { await panel.apagarVoz(); return [200, { ok: true }] }
    if (m === 'POST' && p === '/api/voz/borrar') { panel.borrarModelo(d().id); return [200, { ok: true }] }
    if (m === 'POST' && p === '/api/voz/instalar') { panel.instalar(d().que); return [200, { ok: true }] }
    if (m === 'POST' && p === '/api/voz/probar') return [200, await panel.probarVoz()]
    if (m === 'POST' && p === '/api/oficinas') return [200, await panel.crearOficina(d())]
    if (m === 'POST' && p === '/api/oficinas/actualizar') return [200, { actualizadas: await panel.oficinas.actualizarTodas() }]
    if ((r = /^\/api\/oficinas\/([a-z0-9-]+)\/(parar|arrancar|reiniciar|actualizar)$/.exec(p)) && m === 'POST') { await panel.oficinas[r[2]](r[1]); return [200, { ok: true }] }
    if ((r = /^\/api\/oficinas\/([a-z0-9-]+)\/codigo$/.exec(p)) && m === 'POST') { const b = d(); return [200, await panel.oficinas.codigo(r[1], b.tipo, b.donde)] }
    if ((r = /^\/api\/oficinas\/([a-z0-9-]+)\/dispositivos$/.exec(p)) && m === 'GET') return [200, { dispositivos: await panel.oficinas.dispositivos(r[1]) }]
    if ((r = /^\/api\/oficinas\/([a-z0-9-]+)\/dispositivos\/([A-Za-z0-9_-]+)$/.exec(p)) && m === 'PATCH') return [200, { dispositivo: await panel.oficinas.renombrar(r[1], r[2], d().nombre) }]
    if ((r = /^\/api\/oficinas\/([a-z0-9-]+)\/dispositivos\/([A-Za-z0-9_-]+)$/.exec(p)) && m === 'DELETE') { await panel.oficinas.revocar(r[1], r[2]); return [200, { ok: true }] }
    if ((r = /^\/api\/oficinas\/([a-z0-9-]+)$/.exec(p)) && m === 'DELETE') { await panel.oficinas.borrar(r[1], { datos: q.get('datos') === '1' }); return [200, { ok: true }] }
    return [404, { error: 'no' }]
  }

  return async function manejar(method, url, headers = {}, cuerpo = Buffer.alloc(0)) {
    const m = method.toUpperCase()
    if (!hosts.has(String(headers.host ?? '').toLowerCase())) return json(403, { error: 'host no permitido' })
    const u = new URL(url, 'http://x')
    if (m === 'GET' || m === 'HEAD') {
      const f = estaticos[u.pathname]
      if (f) {
        try { return { status: 200, tipo: tipos[path.extname(f)], cuerpo: fs.readFileSync(path.join(raizUI, f)) } } catch { return json(404, { error: 'no' }) }
      }
    } else {
      if (!origenes.has(String(headers.origin ?? ''))) return json(403, { error: 'origen no permitido' })
      if (!/^application\/json\b/i.test(String(headers['content-type'] ?? ''))) return json(415, { error: 'se espera application/json' })
    }
    if (!u.pathname.startsWith('/api/')) return json(404, { error: 'no' })
    try {
      const [status, obj] = await ruta(m, u.pathname, u.searchParams, cuerpo)
      return json(status, obj)
    } catch (e) {
      return json(400, { error: e instanceof Error ? e.message : String(e) })
    }
  }
}

/** La puerta de las oficinas (otro puerto, lo que ven desde su contenedor por host.docker.internal): solo
 *  /oficina/actualizacion, y solo para una oficina del panel que se presenta con su clave de administración. */
export function crearManejadorOficinas({ panel }) {
  return async function manejar(method, url, headers = {}) {
    const m = method.toUpperCase()
    const u = new URL(url, 'http://x')
    if (u.pathname !== '/oficina/actualizacion') return json(404, { error: 'no' })
    const id = String(headers['x-oficina'] ?? '')
    const clave = /^Bearer (.+)$/.exec(String(headers.authorization ?? ''))?.[1] ?? ''
    if (!/^[a-z0-9-]{1,60}$/.test(id) || !iguales(clave, panel.oficinas.claveDe(id))) return json(401, { error: 'no autorizado' })
    try {
      if (m === 'GET') return json(200, await panel.actualizador.estado(id))
      if (m === 'POST') return panel.actualizador.arrancar() ? json(202, { ok: true }) : json(409, { error: 'Ya se está actualizando.' })
      return json(405, { error: 'método no permitido' })
    } catch (e) {
      return json(400, { error: e instanceof Error ? e.message : String(e) })
    }
  }
}

function iguales(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}
