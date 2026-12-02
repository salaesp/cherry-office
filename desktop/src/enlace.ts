// Lo que se puede decidir sin Electron sobre la conexión a una oficina remota (docs/plan-oficina-remota.md): leer el enlace
// que se pega, ver si la oficina es compatible con este front y traducir los errores de red a algo que se entienda.
import { VERSION_API } from '../../backend/src/version.js'

export type Enlace = { url: string; codigo: string }

const CODIGO = /^[A-Za-z0-9_-]{8,200}$/
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

/** La dirección de la oficina (solo el origen) a partir de lo que escribió la persona; https, salvo en esta compu. */
export function direccion(texto: string): string | { error: string } {
  let t = texto.trim()
  if (!t) return { error: 'Falta la dirección de la oficina.' }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = 'https://' + t
  let u: URL
  try { u = new URL(t) } catch { return { error: 'Esa dirección no se entiende.' } }
  if (u.username || u.password) return { error: 'Esa dirección no se entiende.' }
  if (u.protocol === 'https:') return u.origin
  if (u.protocol === 'http:' && LOCAL.has(u.hostname)) return u.origin
  return { error: 'La dirección tiene que empezar con https:// (la de Tailscale, como https://mi-compu.mi-red.ts.net).' }
}

/** El enlace de «Conectar la app de escritorio» (`https://…/#vincular=<código>`), o la dirección y el código por separado. */
export function leerEnlace(texto: string, codigoAparte = ''): Enlace | { error: string } {
  const t = texto.trim()
  const m = /[#&?]vincular=([^&#\s]+)/.exec(t)
  const codigo = (m ? decodeURIComponent(m[1]!) : codigoAparte).trim()
  const url = direccion(m ? t.slice(0, m.index) : t)
  if (typeof url !== 'string') return url
  if (!codigo) return { error: 'Falta el código. Pegá el enlace completo que da la oficina en Ajustes › Dispositivos (o el panel).' }
  if (!CODIGO.test(codigo)) return { error: 'Ese código no se entiende: copialo de nuevo.' }
  return { url, codigo }
}

export type Compatibilidad = 'ok' | 'no-es-oficina' | 'oficina-vieja' | 'app-vieja'

/** `/api/estado` de la oficina contra el número de API de este front (backend/src/version.ts). */
export function compatibilidad(estado: Record<string, unknown>, propia = VERSION_API): Compatibilidad {
  if (estado.app !== 'prospera-hq') return 'no-es-oficina'
  const api = typeof estado.api === 'number' && Number.isInteger(estado.api) ? estado.api : 0 // sin número: anterior a esto
  if (api < propia) return 'oficina-vieja'
  if (api > propia) return 'app-vieja'
  return 'ok'
}

/** Un error de `net.fetch` (Chromium: `net::ERR_…`) en palabras. */
export function mensajeRed(e: unknown): string {
  const m = String((e as Error)?.message ?? e)
  if (/NAME_NOT_RESOLVED|NAME_RESOLUTION|ADDRESS_UNREACHABLE|INTERNET_DISCONNECTED/.test(m)) {
    return 'No encuentro la oficina. ¿Está prendido Tailscale en esta compu?'
  }
  if (/CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE/.test(m)) return 'La oficina no responde: puede estar apagada o reiniciándose.'
  if (/TIMED_OUT|TIMEOUT/.test(m)) return 'La oficina tardó demasiado en responder.'
  if (/CERT|SSL/.test(m)) return 'El certificado de la oficina no es válido. En Tailscale, prendé HTTPS Certificates y usá `tailscale serve`.'
  return 'No llego a la oficina.'
}
