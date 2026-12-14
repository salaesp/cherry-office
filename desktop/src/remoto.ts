// La app conectada a una oficina que corre en otra máquina (Docker, otra compu) en vez de correr la suya
// (docs/plan-oficina-remota.md). La página sigue saliendo de esta app (hq://app/) y el proceso principal reenvía `/api/*` a
// la oficina con el token del dispositivo: el token nunca llega a la página y no hay CORS de por medio.
//   userData/modo.json          { modo: 'local' | 'remoto' | 'elegir', url?, dispositivo? }  (sin archivo: se elige al arrancar)
//   userData/remoto-token.bin   el token del dispositivo, cifrado con el llavero del sistema (safeStorage)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, net, safeStorage } from 'electron'
import { compatibilidad, mensajeRed, type Compatibilidad } from './enlace.js'

export type Modo = 'local' | 'remoto' | 'elegir'
/** `dispositivo`: el id de esta app en la oficina (para revocarse al desconectar). */
type Guardado = { modo: Modo; url?: string; dispositivo?: string }

/** ¿Hay dónde guardar el token cifrado? En Mac (Llavero) y Windows (DPAPI), siempre. En Linux sin llavero solo para
 *  desarrollar (la app sin empaquetar): ahí se acepta el cifrado básico de Chromium, que no protege de verdad. */
function cifrado(): boolean {
  if (process.platform === 'linux' && !app.isPackaged && safeStorage.getSelectedStorageBackend() === 'basic_text') safeStorage.setUsePlainTextEncryption(true)
  return safeStorage.isEncryptionAvailable()
}

/** Por qué no se pudo vincular sin llavero. En Mac casi siempre es que macOS preguntó por el Llavero y se negó (o el
 *  permiso quedó de una versión anterior: la firma ad-hoc cambia en cada versión), y Chromium no vuelve a preguntar hasta
 *  reabrir la app. */
function sinLlavero(): string {
  if (process.platform === 'darwin') {
    return `No pude usar el Llavero de macOS para guardar el acceso. Cerrá ${app.getName()} del todo (⌘Q), abrila de nuevo y, ` +
      `cuando macOS pregunte por «${app.getName()} Safe Storage», poné la contraseña de tu Mac y tocá «Permitir siempre». ` +
      `Si no pregunta: en Acceso a Llaveros buscá «${app.getName()} Safe Storage» › Control de acceso y agregá ${app.getName()}.`
  }
  return 'Este sistema no ofrece dónde guardar el acceso cifrado (llavero), así que no puedo vincular la app.'
}

const archivoModo = (carpeta: string) => path.join(carpeta, 'modo.json')
const archivoToken = (carpeta: string) => path.join(carpeta, 'remoto-token.bin')

/** El modo guardado. Sin archivo: si esta compu ya tiene datos de la oficina (actualizó desde una versión anterior), local
 *  sin preguntar; si no, se pregunta. */
export function leerModo(carpeta: string, hayDatosLocales: () => boolean): Guardado {
  try {
    const g = JSON.parse(fs.readFileSync(archivoModo(carpeta), 'utf8')) as Partial<Guardado>
    if (g.modo === 'local' || g.modo === 'elegir') return { modo: g.modo }
    if (g.modo === 'remoto' && typeof g.url === 'string') return { modo: 'remoto', url: g.url, ...(typeof g.dispositivo === 'string' ? { dispositivo: g.dispositivo } : {}) }
  } catch { /* no existe o está dañado */ }
  return { modo: hayDatosLocales() ? 'local' : 'elegir' }
}

export function guardarModo(carpeta: string, g: Guardado) {
  fs.mkdirSync(carpeta, { recursive: true })
  fs.writeFileSync(archivoModo(carpeta), JSON.stringify(g))
}

export function leerToken(carpeta: string): string | undefined {
  try {
    if (!cifrado()) return undefined
    const t = safeStorage.decryptString(fs.readFileSync(archivoToken(carpeta)))
    return /^hq_[A-Za-z0-9_-]{20,}$/.test(t) ? t : undefined
  } catch {
    return undefined
  }
}

function guardarToken(carpeta: string, token: string) {
  fs.mkdirSync(carpeta, { recursive: true })
  fs.writeFileSync(archivoToken(carpeta), safeStorage.encryptString(token), { mode: 0o600 })
}

export function borrarToken(carpeta: string) {
  try { fs.rmSync(archivoToken(carpeta), { force: true }) } catch { /* */ }
}

/** Nombre con el que esta compu aparece en Ajustes › Dispositivos de la oficina. */
function nombreDispositivo(): string {
  const h = os.hostname().replace(/\.local$/i, '').replace(/[-_]+/g, ' ').trim()
  return (h ? `App en ${h}` : 'App de escritorio').slice(0, 60)
}

const json = (status: number, o: unknown) => ({ status, cuerpo: Buffer.from(JSON.stringify(o)) })

/** Canjea el código por el token del dispositivo y lo guarda (cifrado) junto con la dirección. */
export async function vincular(carpeta: string, url: string, codigo: string): Promise<{ ok: true } | { error: string }> {
  if (!cifrado()) return { error: sinLlavero() }
  let r: Response
  try {
    r = await net.fetch(`${url}/api/dispositivos/canjear`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo, nombre: nombreDispositivo() }),
    })
  } catch (e) {
    return { error: mensajeRed(e) }
  }
  let d: Record<string, unknown> = {}
  try { d = await r.json() as Record<string, unknown> } catch { /* */ }
  if (r.status === 401) return { error: 'El código no sirve: venció o ya se usó. Pedí uno nuevo.' }
  if (r.status === 403 && d.error === 'host no permitido') return { error: 'La oficina no acepta esa dirección: agregala a HQ_HOSTS (o HQ_URL_PUBLICA) en la oficina.' }
  if (r.status === 404) return { error: 'Esa oficina no pide vincular dispositivos (está sin protección). Para conectarte, tiene que correr con HQ_AUTH=1.' }
  if (!r.ok) return { error: typeof d.error === 'string' ? d.error : `La oficina respondió ${r.status}.` }
  if (typeof d.token !== 'string') return { error: 'La oficina no devolvió un acceso.' }
  if (d.alcance !== 'total') return { error: 'Ese código es para otro tipo de dispositivo. Pedí uno para la app de escritorio.' }
  guardarToken(carpeta, d.token)
  guardarModo(carpeta, { modo: 'remoto', url, ...(typeof d.id === 'string' ? { dispositivo: d.id } : {}) })
  return { ok: true }
}

export type Problema = 'sin-vinculo' | 'red' | Exclude<Compatibilidad, 'ok'>

/** La conexión con la oficina remota: reenvía los pedidos con el token. */
export class OficinaRemota {
  /** El último `/api/estado` que respondió bien (para el formato de la hora de la bandeja, por ejemplo). */
  estado: Record<string, any> = {}

  constructor(readonly url: string, private readonly token: string, private readonly alPerderVinculo: () => void) {}

  /** Un pedido a `/api/*` (la ruta con su query tal cual). Nunca tira: los errores de red vuelven como 502 en JSON. */
  async pedir(metodo: string, ruta: string, cuerpo?: Buffer, tipo?: string | null): Promise<{ status: number; cuerpo: Buffer }> {
    const cab: Record<string, string> = { Authorization: `Bearer ${this.token}`, Accept: 'application/json' }
    // el servidor pide JSON en las escrituras (servidor-dev.ts); el cuerpo va entero, con Content-Length (no acepta chunked)
    if (cuerpo && cuerpo.length > 0) cab['Content-Type'] = tipo || 'application/json'
    let r: Response
    try {
      r = await net.fetch(this.url + ruta, {
        method: metodo, headers: cab, redirect: 'error',
        ...(cuerpo && cuerpo.length > 0 ? { body: new Uint8Array(cuerpo) } : {}),
      })
    } catch (e) {
      return json(502, { error: mensajeRed(e), red: true })
    }
    const b = Buffer.from(await r.arrayBuffer().catch(() => new ArrayBuffer(0)))
    let d: Record<string, unknown> = {}
    if (r.status === 401 || r.status === 413) { try { d = JSON.parse(b.toString('utf8')) } catch { /* */ } }
    if (r.status === 401 && d.acceso === 'requiere-vinculo') this.alPerderVinculo()
    // el tope del servidor HTTP (servidor-dev.ts, antes de leer el cuerpo); los 413 de cada ruta traen su propio mensaje
    if (r.status === 413 && d.error === 'pedido inválido') return json(413, { error: 'Es demasiado grande para mandarlo a la oficina (hasta 40 MB).' })
    return { status: r.status, cuerpo: b }
  }

  /** GET que devuelve el JSON (o {} si falla), para la bandeja y los chequeos de la carcasa. */
  async json(ruta: string): Promise<Record<string, any>> {
    const r = await this.pedir('GET', ruta)
    if (r.status < 200 || r.status >= 300) return {}
    try { return JSON.parse(r.cuerpo.toString('utf8')) } catch { return {} }
  }

  /** ¿Se puede usar? Mira `/api/estado`: red, vínculo y versión. */
  async revisar(): Promise<{ ok: true } | { problema: Problema; detalle?: string }> {
    const r = await this.pedir('GET', '/api/estado')
    let d: Record<string, any> = {}
    try { d = JSON.parse(r.cuerpo.toString('utf8')) } catch { /* */ }
    if (r.status === 502 && d.red) return { problema: 'red', detalle: d.error }
    if (r.status === 401) return { problema: 'sin-vinculo' }
    if (r.status !== 200) return { problema: 'red', detalle: typeof d.error === 'string' ? d.error : `La oficina respondió ${r.status}.` }
    const c = compatibilidad(d)
    if (c !== 'ok') return { problema: c }
    this.estado = d
    return { ok: true }
  }
}
