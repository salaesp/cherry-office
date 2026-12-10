// Varios GET en un solo pedido (oficina/ui/base.js los junta): desde el celular cada pedido por Tailscale cuesta medio
// segundo de ida y vuelta, y el navegador abre pocas conexiones a la vez, así que una tanda de 13 pedidos se encola. Con
// esto cada tanda es una sola ida y vuelta. Lo mostraron los tiempos de arranque (tiempos.ts) de la app de Android.
//   POST /api/lote {rutas: ["/api/parte", "/api/tareas?estado=x", …]} → {respuestas: [{status, cuerpo}]}
// `cuerpo` es el JSON de cada respuesta tal cual, como texto (la interfaz lo lee igual que si lo hubiera pedido solo).
// Solo GET de la API, sin repetir el lote ni las esperas largas; pasa por el mismo Router que cualquier pedido, así que la
// puerta del servidor (sesión, alcance del dispositivo) ya se aplicó al lote entero: un dispositivo que solo puede usar
// /api/charm no llega hasta acá.
import { objeto } from './json.js'
import { atrapar, no405, type Router, type RespuestaAPI, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'

export const MAX_LOTE = 40

/** ¿Se puede pedir dentro de un lote? Solo la API, sin el lote mismo, las esperas largas ni los avisos de otros sistemas.
 *  Tampoco /api/dispositivos: lo atiende la puerta del servidor (servidor-dev.ts), no el Router, y acá daría un 404 engañoso. */
export function loteable(ruta: string): boolean {
  const p = ruta.split('?')[0]!
  return p.startsWith('/api/') && !p.startsWith('/api/lote') && !p.startsWith('/api/eventos/') && !/\/esperar$/.test(p) && !p.includes('..') &&
    p !== '/api/dispositivos' && !p.startsWith('/api/dispositivos/')
}

function partir(ruta: string): [string, Record<string, string>] {
  const i = ruta.indexOf('?')
  if (i < 0) return [ruta, {}]
  const query: Record<string, string> = {}
  for (const [k, v] of new URLSearchParams(ruta.slice(i + 1))) query[k] = v
  return [ruta.slice(0, i), query]
}

export class Lote implements SubRouter {
  constructor(private readonly router: () => Router) {}

  async handle(method: string, p: string, _q: unknown, body?: Buffer): Promise<RespuestaAPI | null> {
    if (p !== '/api/lote') return null
    return atrapar(async () => {
      if (method !== 'POST') return no405
      const d = objeto(body, 50_000)
      const rutas = Array.isArray(d.rutas) ? d.rutas : null
      if (!rutas || rutas.length === 0 || rutas.length > MAX_LOTE || !rutas.every((r) => typeof r === 'string' && r.length <= 2000)) {
        return [400, { error: 'pedido inválido' }]
      }
      const respuestas = await Promise.all((rutas as string[]).map(async (r) => {
        if (!loteable(r)) return { status: 400, cuerpo: JSON.stringify({ error: 'no se puede pedir en un lote' }) }
        let ruta: string, query: Record<string, string>
        try { [ruta, query] = partir(r); ruta = decodeURIComponent(ruta) } catch { return { status: 400, cuerpo: JSON.stringify({ error: 'pedido inválido' }) } }
        if (!loteable(ruta)) return { status: 400, cuerpo: JSON.stringify({ error: 'no se puede pedir en un lote' }) }
        const res = await this.router().handle('GET', ruta, query)
        return { status: res.status, cuerpo: res.json.toString('utf8') }
      }))
      return [200, { respuestas }]
    })
  }
}

registrarModulo('lote', 79, (s: Servicios) => {
  s.router.registrarExtra(new Lote(() => s.router))
})
