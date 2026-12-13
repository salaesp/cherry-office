// Qué está haciendo cada agente ahora mismo (en memoria). Lo alimentan los eventos de stream-json de cada corrida y lo
// lee el front por GET /api/actividad (Actividad.swift).
import { randomUUID } from 'node:crypto'
import type { Obj } from './json.js'
import { CajaVivo, type EventoClaude, type Observador, type PasoPlan } from './stream.js'
import { largo, prefijo } from './validar.js'

export type EstadoAgente = {
  /** pensando | leyendo | escribiendo | buscando | consultando | armando | trabajando */
  estado: string
  herramienta?: string
  objetivo?: string
  /** Qué es la corrida, fijo: «Respondiéndote», el tema de la reunión, el nombre de la tarea… */
  tarea?: string
  /** chat | reunion | biblioteca | tarea | consulta | creador */
  origen: string
  desde: number
  /** La conversación de la corrida (si tiene): el front la abre para mirarla mientras trabaja. */
  sid?: string
  /** Lo que va escribiendo y haciendo, para mirarlo en vivo (GET /api/chat/vivo?session=…). */
  vivo?: CajaVivo
  /** La última lista de pasos que anotó el agente (TodoWrite): en qué paso va, de verdad (las Live Updates de en-curso.ts). */
  plan?: PasoPlan[]
  /** Las herramientas que usó en esta corrida, sin repetir, en el orden en que las usó por última vez (hasta 40): por qué
   *  fuentes ya pasó una revisión. */
  usadas?: string[]
}

/** Lo que se sabe de una corrida al empezar. `ref`: a qué responde (el id de la tarea; `accion:<id>` si es una acción
 *  aprobada). */
export type CorridaVista = { oficina: string; agente: string; origen: string; tarea?: string; sid?: string; ref?: string }

/** Tipos de tarjeta del Creador (TarjetasStore.swift). */
export const tiposTarjeta = ['departamento', 'agente', 'flujo', 'regla', 'conector', 'tarea']

export class ActividadRegistro {
  /** clave (oficina \u001f agente) -> corridas en curso por token (un agente puede consultar mientras chatea). */
  private corridas = new Map<string, Map<string, EstadoAgente>>()
  private orden = new Map<string, string[]>()
  version = 0

  constructor(private readonly reloj: () => number = () => Date.now()) {}

  static clave(oficina: string, agente: string) { return oficina + '\u001f' + agente }

  /** Estado visible según la herramienta. */
  static estado(n: string): string {
    if (['Read', 'Glob', 'Grep', 'LS', 'NotebookRead'].includes(n)) return 'leyendo'
    if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(n)) return 'escribiendo'
    if (n === 'WebSearch' || n === 'WebFetch') return 'buscando'
    if (n.startsWith('mcp__hq__consultar')) return 'consultando'
    return ActividadRegistro.tipoCreador(n) !== undefined || n === 'mcp__hq__marcar_faltante' ? 'armando' : 'trabajando'
  }

  /** El globito de la oficina (y del charm) para una herramienta de un conector, si tiene uno propio: la agenda, un mensaje,
   *  la plata, el teléfono o algo que manda al celu. Por las palabras del nombre (`mcp__<servidor>__<herramienta>`), porque
   *  los conectores son de cada uno; las de la oficina (`mcp__hq__…`) y las de Claude no tienen. undefined: el del estado. */
  static globo(n?: string): string | undefined {
    const m = n === undefined ? null : /^mcp__(.+?)__(.+)$/.exec(n)
    if (!m || m[1] === 'hq') return undefined
    const s = ' ' + (m[1] + ' ' + m[2]).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' '
    const hay = (re: RegExp) => re.test(s)
    if (hay(/ (call|calls|llamar|llamada|llamadas|phone|telefono|dial|twilio)( |$)/)) return 'telefono'
    if (hay(/ (push|notif|notify|ntfy|celu|celular)/)) return 'alcelu'
    if (hay(/ (gmail|mail|email|correo|whatsapp|telegram|slack|message|mensaj|sms|inbox|outlook)/)) return 'mensaje'
    if (hay(/ (calendar|calendario|agenda|event|evento|meeting|cita|turno)/)) return 'agenda'
    if (hay(/ (gast|expense|pago|pagar|payment|banco|bank|finanz|financ|budget|presupuest|mercadopago|invoice|factura|dinero|plata|saldo)/)) return 'plata'
    return undefined
  }

  /** `mcp__hq__proponer_<tipo>` del Creador -> el tipo de tarjeta (`proponer_accion` es de los agentes). */
  static tipoCreador(h: string): string | undefined {
    const pref = 'mcp__hq__proponer_'
    if (!h.startsWith(pref)) return undefined
    const t = h.slice(pref.length)
    return tiposTarjeta.includes(t) ? t : undefined
  }

  /** Recorta un pedido para mostrarlo mientras llega el resumen. */
  static recortar(s: string, max = 48): string {
    const t = s.replace(/\n/g, ' ').replace(/^[ \t]+|[ \t]+$/g, '')
    return largo(t) > max ? prefijo(t, max - 1) + '…' : t
  }

  /** Empieza una corrida. Devuelve un token para `terminar`. */
  empezar(oficina: string, agente: string, origen: string, tarea?: string, sid?: string, vivo?: CajaVivo): string {
    const token = randomUUID()
    const k = ActividadRegistro.clave(oficina, agente)
    if (!this.corridas.has(k)) this.corridas.set(k, new Map())
    const e: EstadoAgente = { estado: 'pensando', tarea: tarea === undefined ? undefined : ActividadRegistro.recortar(tarea), origen, desde: this.reloj() }
    if (sid !== undefined && sid !== '') { e.sid = sid; e.vivo = vivo ?? new CajaVivo() }
    this.corridas.get(k)!.set(token, e)
    this.orden.set(k, [...(this.orden.get(k) ?? []), token])
    this.version++
    return token
  }

  terminar(oficina: string, agente: string, token: string) {
    const k = ActividadRegistro.clave(oficina, agente)
    this.corridas.get(k)?.delete(token)
    this.orden.set(k, (this.orden.get(k) ?? []).filter((t) => t !== token))
    if ((this.corridas.get(k)?.size ?? 0) === 0) {
      this.corridas.delete(k)
      this.orden.delete(k)
    }
    this.version++
  }

  /** Sube la versión sin cambiar nada (p. ej. llegó o se fue un pedido de permiso): el front vuelve a leer todo. */
  tocar() { this.version++ }

  /** Reemplaza el texto de la tarea (cuando llega el resumen). */
  tarea(oficina: string, agente: string, token: string, texto: string) {
    const e = this.corridas.get(ActividadRegistro.clave(oficina, agente))?.get(token)
    if (!e) return
    e.tarea = texto
    this.version++
  }

  aplicar(oficina: string, agente: string, token: string, e: EventoClaude) {
    const est = this.corridas.get(ActividadRegistro.clave(oficina, agente))?.get(token)
    if (!est) return
    if (e.tipo === 'pensando' || e.tipo === 'texto') {
      est.estado = 'pensando'
      delete est.herramienta
      delete est.objetivo
    } else if (e.tipo === 'herramienta') {
      // anotar el plan no es «hacer» algo: el estado sigue siendo el de antes
      if (e.plan) { est.plan = e.plan; this.version++; return }
      if (e.nombre === 'TodoWrite') return
      est.estado = ActividadRegistro.estado(e.nombre)
      est.herramienta = e.nombre
      est.objetivo = ActividadRegistro.tipoCreador(e.nombre) ?? e.objetivo
      est.usadas = [...(est.usadas ?? []).filter((n) => n !== e.nombre), e.nombre].slice(-40)
    } else return
    this.version++
  }

  observador(oficina: string, agente: string, token: string): Observador {
    return (e) => this.aplicar(oficina, agente, token, e)
  }

  /** La corrida en curso de la conversación `sid` (de cualquier agente de la oficina), con lo que va haciendo. */
  porSesion(oficina: string, sid: string): { agente: string; estado: EstadoAgente } | undefined {
    const pref = oficina + '\u001f'
    for (const [k, m] of this.corridas) {
      if (!k.startsWith(pref)) continue
      for (const e of m.values()) if (e.sid === sid) return { agente: k.slice(pref.length), estado: e }
    }
    return undefined
  }

  /** Estado actual de cada agente de una oficina (la corrida más reciente gana). */
  vista(oficina: string): Map<string, EstadoAgente> {
    const out = new Map<string, EstadoAgente>()
    const pref = oficina + '\u001f'
    for (const [k, tokens] of this.orden) {
      if (!k.startsWith(pref)) continue
      const t = tokens[tokens.length - 1]
      const e = t === undefined ? undefined : this.corridas.get(k)?.get(t)
      if (e) out.set(k.slice(pref.length), e)
    }
    return out
  }

  json(oficina: string): Obj {
    const ahora = this.reloj()
    const ags: Obj = {}
    for (const [id, e] of this.vista(oficina)) {
      const d: Obj = { estado: e.estado, origen: e.origen, seg: Math.trunc((ahora - e.desde) / 1000) }
      if (e.herramienta !== undefined) d.herramienta = e.herramienta
      const globo = ActividadRegistro.globo(e.herramienta)
      if (globo !== undefined) d.globo = globo
      if (e.objetivo !== undefined) d.objetivo = e.objetivo
      if (e.tarea !== undefined) d.tarea = e.tarea
      if (e.sid !== undefined) d.sid = e.sid
      ags[id] = d
    }
    return { agentes: ags, version: this.version }
  }

  /** Los que quieren ver los eventos de todas las corridas (el registro de «Lo que hicieron»): cada uno devuelve su
   *  observador para esa corrida, o nada si no le interesa. Un oyente que falla no corta la corrida. */
  readonly oyentes: ((c: CorridaVista) => Observador | undefined)[] = []

  /** Envuelve una corrida: empieza, pasa el observador (más `extra`) y termina pase lo que pase.
   *  Con `sid`, la corrida guarda lo que va haciendo para mirarlo en vivo (en `vivo`, si ya hay una caja; si no, una nueva). */
  async seguir<T>(p: CorridaVista & { extra?: Observador; vivo?: CajaVivo },
    body: (obs: Observador, token: string) => Promise<T>): Promise<T> {
    const token = this.empezar(p.oficina, p.agente, p.origen, p.tarea, p.sid, p.vivo)
    try {
      const est = this.corridas.get(ActividadRegistro.clave(p.oficina, p.agente))?.get(token)
      // la caja que trae el que llama ya la alimenta él (el chat); una nueva, este observador
      const caja = est?.vivo !== undefined && est.vivo !== p.vivo ? est.vivo.observador() : undefined
      const base = this.observador(p.oficina, p.agente, token)
      const mio: Observador = caja ? (e) => { base(e); caja(e) } : base
      const conExtra: Observador = p.extra ? (e) => { mio(e); p.extra!(e) } : mio
      const vista: CorridaVista = { oficina: p.oficina, agente: p.agente, origen: p.origen, tarea: p.tarea, sid: p.sid, ref: p.ref }
      const otros = this.oyentes.map((f) => { try { return f(vista) } catch { return undefined } }).filter((o): o is Observador => o !== undefined)
      const obs: Observador = otros.length === 0 ? conExtra : (e) => { conExtra(e); for (const o of otros) { try { o(e) } catch {} } }
      return await body(obs, token)
    } finally {
      this.terminar(p.oficina, p.agente, token)
    }
  }
}
