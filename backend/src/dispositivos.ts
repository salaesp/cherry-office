// Dispositivos que pueden entrar a la oficina cuando está expuesta fuera de la red privada (docs/acceso.md).
// Nada de usuarios ni contraseñas: cada dispositivo (un navegador, el celular, el charm) se empareja UNA vez con un código de
// un solo uso y desde ahí tiene su propio token de larga duración, que se puede revocar sin tocar a los demás.
// `escritorio` es la app de Mac/Windows conectada a esta oficina en vez de correr la suya (docs/plan-oficina-remota.md).
//   código   → 5 minutos, un solo uso (el que va en el QR o en el enlace de acceso)
//   token    → de un dispositivo (celular, charm): sin vencimiento hasta que se revoca; se manda como `Authorization: Bearer`
//   sesión   → la cookie de un navegador: 90 días, se renueva con el uso
//   ticket   → un código de 30 s con el que la app del celular abre la web con su sesión (Chrome no deja agregar headers)
// En el archivo solo van los hashes (sha256) de todo eso: leer la base no permite entrar.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { escribirAtomico } from './oficina.js'

export type TipoDispositivo = 'navegador' | 'celular' | 'escritorio' | 'charm' | 'memoria'
/** `total`: toda la oficina · `charm`: solo `/api/charm/*` · `memoria`: solo `/mcp-memoria` (los Claude de afuera, memoria-externa.ts). */
export type Alcance = 'total' | 'charm' | 'memoria'
export type TipoCodigo = TipoDispositivo | 'ticket'

export type Dispositivo = { id: string; nombre: string; tipo: TipoDispositivo; alcance: Alcance; creado: number; ultimoUso?: number }
type DispositivoGuardado = Dispositivo & { hash: string }
type Sesion = { hash: string; dispositivo: string; expira: number }
type Codigo = { hash: string; tipo: TipoCodigo; nombre?: string; dispositivo?: string; expira: number }
type Datos = { dispositivos: DispositivoGuardado[]; sesiones: Sesion[]; codigos: Codigo[] }

export const VIDA_CODIGO_MS = 5 * 60_000
export const VIDA_TICKET_MS = 30_000
export const VIDA_SESION_MS = 90 * 24 * 3600_000
/** Cada cuánto se anota el último uso y se renueva la sesión (para no escribir el archivo en cada pedido). */
const REFRESCO_MS = 5 * 60_000
const MAX_DISPOSITIVOS = 50

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const azar = (bytes: number) => crypto.randomBytes(bytes).toString('base64url')
const limpio = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '')
export const esTipo = (t: unknown): t is TipoDispositivo => t === 'navegador' || t === 'celular' || t === 'escritorio' || t === 'charm' || t === 'memoria'

export class ErrorDispositivos extends Error {
  constructor(readonly status: number, mensaje: string) { super(mensaje) }
}

export class Dispositivos {
  private cache?: { firma: string; datos: Datos }

  constructor(private readonly archivo: string, private readonly ahora: () => number = Date.now) {}

  // ---- archivo (se relee si cambió: `emparejar` lo escribe desde otro proceso) ----
  private leer(): Datos {
    let firma = 'nada'
    try { const s = fs.statSync(this.archivo); firma = `${s.mtimeMs}:${s.size}` } catch { /* todavía no existe */ }
    if (this.cache && this.cache.firma === firma) return this.cache.datos
    let datos: Datos = { dispositivos: [], sesiones: [], codigos: [] }
    try {
      const j = JSON.parse(fs.readFileSync(this.archivo, 'utf8')) as Partial<Datos>
      datos = { dispositivos: j.dispositivos ?? [], sesiones: j.sesiones ?? [], codigos: j.codigos ?? [] }
    } catch { /* vacío o dañado: sin dispositivos */ }
    this.cache = { firma, datos }
    return datos
  }

  private guardar(d: Datos) {
    const t = this.ahora()
    d.codigos = d.codigos.filter((c) => c.expira > t)
    d.sesiones = d.sesiones.filter((s) => s.expira > t && d.dispositivos.some((x) => x.id === s.dispositivo))
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true })
    escribirAtomico(JSON.stringify(d), this.archivo)
    try { fs.chmodSync(this.archivo, 0o600) } catch { /* en Windows no aplica */ }
    let firma = 'nada'
    try { const s = fs.statSync(this.archivo); firma = `${s.mtimeMs}:${s.size}` } catch { /* */ }
    this.cache = { firma, datos: d }
  }

  /** Sin nada emparejado todavía (sirve para avisar cómo entrar). */
  vacio(): boolean { return this.leer().dispositivos.length === 0 }

  // ---- códigos ----
  /** Un código nuevo. `ticket` (para la app del celular) necesita el dispositivo que lo pide y dura 30 s. */
  crearCodigo(tipo: TipoCodigo, op: { nombre?: string; dispositivo?: string } = {}): { codigo: string; expira: number } {
    const d = this.leer()
    const expira = this.ahora() + (tipo === 'ticket' ? VIDA_TICKET_MS : VIDA_CODIGO_MS)
    const codigo = azar(18)
    const nombre = limpio(op.nombre, 60)
    d.codigos.push({ hash: sha(codigo), tipo, expira, ...(nombre ? { nombre } : {}), ...(op.dispositivo ? { dispositivo: op.dispositivo } : {}) })
    this.guardar(d)
    return { codigo, expira }
  }

  /** Saca el código de la lista (se usa una sola vez); undefined si no existe o venció. */
  private consumir(codigo: string, d: Datos): Codigo | undefined {
    const h = sha(codigo)
    const i = d.codigos.findIndex((c) => c.hash === h)
    if (i < 0) return undefined
    const [c] = d.codigos.splice(i, 1)
    return c!.expira > this.ahora() ? c : undefined
  }

  /** El tipo de un código vigente, sin gastarlo (la página de `/entrar` lo mira antes de que la persona toque «Entrar»). */
  tipoCodigo(codigo: unknown): Codigo['tipo'] | undefined {
    if (typeof codigo !== 'string' || codigo.length < 8 || codigo.length > 200) return undefined
    const h = sha(codigo)
    const c = this.leer().codigos.find((x) => x.hash === h)
    return c && c.expira > this.ahora() ? c.tipo : undefined
  }

  // ---- emparejar ----
  private nuevoDispositivo(d: Datos, tipo: TipoDispositivo, nombre: string): { disp: DispositivoGuardado; token: string } {
    if (d.dispositivos.length >= MAX_DISPOSITIVOS) throw new ErrorDispositivos(409, 'Hay demasiados dispositivos vinculados: revocá alguno.')
    const token = 'hq_' + azar(32)
    const disp: DispositivoGuardado = { id: azar(6), nombre: nombre || 'Dispositivo', tipo, alcance: tipo === 'charm' ? 'charm' : tipo === 'memoria' ? 'memoria' : 'total', creado: this.ahora(), hash: sha(token) }
    d.dispositivos.push(disp)
    return { disp, token }
  }

  /** Crea un dispositivo y devuelve su token sin pasar por un código: solo para `emparejar` (corre en la misma compu que la
   *  oficina, así que ya es de confianza). */
  crearDirecto(tipo: TipoDispositivo, nombre?: unknown): { id: string; token: string; alcance: Alcance } {
    const d = this.leer()
    const { disp, token } = this.nuevoDispositivo(d, tipo, limpio(nombre, 60))
    this.guardar(d)
    return { id: disp.id, token, alcance: disp.alcance }
  }

  /** Canjea un código por el token del dispositivo (se muestra una sola vez). El tipo lo fija el código, no quien lo canjea. */
  canjear(codigo: unknown, nombre?: unknown): { id: string; token: string; tipo: TipoDispositivo; alcance: Alcance } {
    const d = this.leer()
    const c = typeof codigo === 'string' && codigo.length >= 8 && codigo.length <= 200 ? this.consumir(codigo, d) : undefined
    if (!c || c.tipo === 'ticket') { if (c) this.guardar(d); throw new ErrorDispositivos(401, 'El código no sirve: venció o ya se usó.') }
    const { disp, token } = this.nuevoDispositivo(d, c.tipo, limpio(nombre, 60) || c.nombre || '')
    this.guardar(d)
    return { id: disp.id, token, tipo: disp.tipo, alcance: disp.alcance }
  }

  /** Enlace de acceso (`/entrar/<código>`): vale un código de navegador (crea un dispositivo «Navegador») o un ticket de la app.
   *  Devuelve el valor de la cookie de sesión. */
  abrirSesion(codigo: unknown, nombreNavegador = 'Navegador'): string {
    const d = this.leer()
    const c = typeof codigo === 'string' && codigo.length >= 8 && codigo.length <= 200 ? this.consumir(codigo, d) : undefined
    if (!c || (c.tipo !== 'navegador' && c.tipo !== 'ticket')) { if (c) this.guardar(d); throw new ErrorDispositivos(401, 'El enlace venció o ya se usó.') }
    let id = c.dispositivo
    if (c.tipo === 'navegador') id = this.nuevoDispositivo(d, 'navegador', c.nombre || limpio(nombreNavegador, 60)).disp.id
    if (!id || !d.dispositivos.some((x) => x.id === id)) throw new ErrorDispositivos(401, 'El dispositivo ya no está vinculado.')
    const valor = 'hqs_' + azar(32)
    // un ticket (la app del celular lo pide en cada apertura) reemplaza a la sesión anterior de ese dispositivo: no se juntan
    if (c.tipo === 'ticket') d.sesiones = d.sesiones.filter((x) => x.dispositivo !== id)
    d.sesiones.push({ hash: sha(valor), dispositivo: id, expira: this.ahora() + VIDA_SESION_MS })
    this.guardar(d)
    return valor
  }

  // ---- quién es quién ----
  /** El dispositivo de un token (`Authorization: Bearer`) o de una cookie de sesión; undefined si no sirve. */
  autenticar(cred: { token?: string; cookie?: string }): Dispositivo | undefined {
    const d = this.leer()
    const t = this.ahora()
    let disp: DispositivoGuardado | undefined
    let ses: Sesion | undefined
    if (cred.token) { const h = sha(cred.token); disp = d.dispositivos.find((x) => x.hash === h) }
    else if (cred.cookie) {
      const h = sha(cred.cookie)
      ses = d.sesiones.find((s) => s.hash === h && s.expira > t)
      disp = ses && d.dispositivos.find((x) => x.id === ses!.dispositivo)
    }
    if (!disp) return undefined
    if (t - (disp.ultimoUso ?? 0) > REFRESCO_MS) {
      disp.ultimoUso = t
      if (ses) ses.expira = t + VIDA_SESION_MS
      this.guardar(d)
    }
    const { hash: _, ...publico } = disp
    return publico
  }

  listar(): Dispositivo[] { return this.leer().dispositivos.map(({ hash: _, ...x }) => x) }

  /** Le cambia el nombre (el acceso sigue igual). undefined si no existe; error si el nombre queda vacío. */
  renombrar(id: string, nombre: unknown): Dispositivo | undefined {
    const n = limpio(nombre, 60)
    if (!n) throw new ErrorDispositivos(400, 'Poné un nombre.')
    const d = this.leer()
    const disp = d.dispositivos.find((x) => x.id === id)
    if (!disp) return undefined
    disp.nombre = n
    this.guardar(d)
    const { hash: _, ...publico } = disp
    return publico
  }

  /** Saca el dispositivo y sus sesiones: desde el próximo pedido ya no entra. */
  revocar(id: string): boolean {
    const d = this.leer()
    const n = d.dispositivos.length
    d.dispositivos = d.dispositivos.filter((x) => x.id !== id)
    if (d.dispositivos.length === n) return false
    this.guardar(d)
    return true
  }
}

/** Corta a quien prueba códigos o tokens: `max` fallos por clave cada `ventanaMs`. */
export class LimiteIntentos {
  private readonly fallos = new Map<string, number[]>()
  constructor(private readonly max = 10, private readonly ventanaMs = 60_000, private readonly ahora: () => number = Date.now) {}

  bloqueado(clave: string): boolean {
    const t = this.ahora()
    const l = (this.fallos.get(clave) ?? []).filter((x) => t - x < this.ventanaMs)
    if (l.length === 0) this.fallos.delete(clave); else this.fallos.set(clave, l)
    return l.length >= this.max
  }

  falla(clave: string) {
    if (this.fallos.size > 5000) this.fallos.clear()
    this.fallos.set(clave, [...(this.fallos.get(clave) ?? []), this.ahora()])
  }
}

/** ¿Son iguales (sin dar pistas por el tiempo)? Para la clave de administración. */
export function igualesSeguro(a: string, b: string): boolean {
  const x = crypto.createHash('sha256').update(a).digest()
  const y = crypto.createHash('sha256').update(b).digest()
  return crypto.timingSafeEqual(x, y)
}
