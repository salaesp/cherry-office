// La llamada en vivo con GPT-Live: lo que hace la oficina mientras la secretaria trabaja en lo que le pidieron por voz.
// El audio va directo entre el aparato (el navegador o la app de Android) y OpenAI; el aparato solo pasa los pedidos y
// devuelve por el canal de la llamada lo que la oficina le manda. Así la web y Android hacen lo mismo, y el trabajo sigue
// en la oficina aunque el aparato se corte un rato.
//
//   POST /api/voz/llamada/pedido   {llamada, agente, delegacion, pedido, session?, eleccion?} → {ok, session}
//        GPT-Live delegó algo (`session.delegation.created`) y el aparato juntó lo que dijo la persona. Se manda a la charla
//        con el agente (`POST /api/chat {voz: true}`, como nota de voz), de a uno por llamada. `llamada`: un id que arma
//        el aparato; `session`: la charla donde va (sin ella, una nueva para toda la llamada); `eleccion`: modelo y
//        esfuerzo de esa charla, como en `/api/chat`.
//   GET  /api/voz/llamada/esperar  ?llamada=&desde=&ms= → {ultimo, mensajes: [{n, delegacion, tipo, texto, avance?, fin?}]}
//        Queda abierto hasta que haya algo después de `desde` (o `ms`, 45 s como mucho). `tipo`: `decir` (lo dice en voz
//        alta: `session.commentary.append`) o `saber` (lo sabe, por si le preguntan: `session.thinking.append`).
//        `avance`: un «sigo con eso» que el aparato no dice encima de alguien que está hablando (espera a que callen).
//        `fin`: terminó ese pedido. 404 si la llamada no existe o ya terminó.
//   POST /api/voz/llamada/colgar   {llamada} → {ok}. Deja de mandar avances; lo que la secretaria está haciendo sigue en
//        la charla.
import { randomUUID } from 'node:crypto'
import { ErrorAPI } from './errores.js'
import { esObjeto, objeto, type Obj } from './json.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { uuidValido } from './validar.js'

export type MensajeLlamada = { n: number; delegacion: string; tipo: 'decir' | 'saber'; texto: string; avance?: true; fin?: true }

type Llamada = {
  id: string
  agente: string
  sid: string
  seq: number
  mensajes: MensajeLlamada[]
  esperando: Set<() => void>
  cola: Promise<void>
  pendientes: number
  usado: number
  colgada: boolean
}

/** Los tiempos de la llamada (los tests los achican). */
export const TiemposLlamada = {
  /** El primer «sigo con eso» en voz alta, si tarda. */
  primerAviso: 12_000,
  /** Y después, cada cuánto como mucho. */
  avisoCada: 25_000,
  /** Cada cuánto se mira lo que va haciendo el agente. */
  sondeo: 700,
  /** Una llamada sin pedidos en curso ni nadie esperando se olvida a los 10 minutos. */
  vida: 10 * 60_000,
  /** Lo más que queda abierto un `esperar`. */
  esperaMax: 45_000,
}

/** GPT-Live acepta hasta 500 tokens por mensaje: se corta con margen. */
const MAX = 1200
/** Lo que se le manda al agente lleva la misma marca que una nota de voz (oficina/ui/grabadora.js). */
const MARCA = '(nota de voz) '
const maxMensajes = 200
const idValido = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(s)

/** El texto de una respuesta, para decirlo: sin markdown, sin código ni enlaces, partido en frases cortas
 *  (lo mismo que `frases` de oficina/ui/conversacion.js). */
export function frasesVoz(t: string): string[] {
  const s = String(t || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'un enlace')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s*\|?[-:| ]+\|?\s*$/gm, ' ')
    .replace(/\|/g, ', ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, '')
    .replace(/[*_~>]+/g, '')
  const partes = s.split(/\n+|(?<=[.!?…])\s+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
  // juntar las muy cortas y cortar las larguísimas en las comas
  const out: string[] = []
  for (let p of partes) {
    while (p.length > 600) {
      let i = p.lastIndexOf(', ', 600)
      if (i < 200) i = 600
      out.push(p.slice(0, i + 1).trim())
      p = p.slice(i + 1).trim()
    }
    if (out.length && out[out.length - 1]!.length + p.length < 180) out[out.length - 1] += ' ' + p
    else if (p) out.push(p)
  }
  return out
}

const GERUNDIOS: Record<string, string> = {
  Read: 'Leyendo', Write: 'Escribiendo', Edit: 'Editando', MultiEdit: 'Editando', NotebookEdit: 'Editando', Glob: 'Buscando archivos',
  Grep: 'Buscando', Bash: 'Ejecutando un comando', WebFetch: 'Abriendo', WebSearch: 'Buscando en la web', Task: 'Delegando una tarea',
  Agent: 'Delegando una tarea', LS: 'Mirando la carpeta', Skill: 'Usando la skill', mcp__hq__api: 'Usando el secreto', mcp__hq__comando: 'Corriendo con secretos',
}
const DE_ARCHIVO = /^(Read|Write|Edit|MultiEdit|NotebookEdit|LS|Glob)$/
const titulo = (s: string) => { s = s.replace(/[_-]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1) }

/** Un paso de herramienta dicho como «lo que está haciendo ahora» (como `App.ChatRico.pasoEnCurso` en la interfaz). */
export function pasoEnCurso(p: Obj): string {
  if (!p || p.t !== 'herramienta') return ''
  const n = typeof p.nombre === 'string' ? p.nombre : ''
  let o = typeof p.objetivo === 'string' ? p.objetivo : ''
  if (o && (DE_ARCHIVO.test(n) || (/\//.test(o) && !/\s/.test(o)))) o = o.replace(/\/$/, '').split('/').pop() || o
  const m = /^mcp__(.+?)__(.+)$/.exec(n)
  const herramienta = m ? titulo(m[1]!.replace(/^claude_ai_/, '').replace(/^plugin_[^_]+_/, '')) + ': ' + m[2]!.replace(/_/g, ' ') : ''
  const g = GERUNDIOS[n] ?? (m && /consult|colega/i.test(n) ? 'Consultando a un colega' : m ? 'Usando ' + herramienta : 'Trabajando')
  return g + (o ? ' ' + o : '')
}

export class LlamadasVoz {
  private readonly llamadas = new Map<string, Llamada>()
  private cerrado = false

  constructor(private readonly s: Servicios) {}

  private async api(metodo: string, ruta: string, cuerpo?: Obj, q: Query = {}): Promise<{ status: number; obj: Obj }> {
    const r = await this.s.router.handle(metodo, ruta, q, cuerpo === undefined ? undefined : Buffer.from(JSON.stringify(cuerpo)))
    let obj: Obj = {}
    try { const j: unknown = JSON.parse(r.json.toString('utf8') || '{}'); if (esObjeto(j)) obj = j } catch {}
    return { status: r.status, obj }
  }

  private olvidarViejas() {
    const ahora = Date.now()
    for (const [id, l] of this.llamadas) {
      if (l.colgada || (l.pendientes === 0 && l.esperando.size === 0 && ahora - l.usado > TiemposLlamada.vida)) this.llamadas.delete(id)
    }
  }

  private agregar(l: Llamada, m: Omit<MensajeLlamada, 'n'>) {
    if (l.colgada) return
    l.mensajes = [...l.mensajes, { ...m, texto: m.texto.slice(0, MAX), n: ++l.seq }].slice(-maxMensajes)
    for (const f of [...l.esperando]) f()
  }

  /** Un pedido de la llamada `id`: va a la charla, después de los que ya estén en curso en esa llamada. */
  pedido(b: Obj): Obj {
    if (this.cerrado) throw new ErrorAPI(503, 'La oficina se está cerrando.')
    if (!idValido(b.llamada)) throw new ErrorAPI(400, '«llamada» tiene que ser un id (8 a 64 letras, números, - o _).')
    if (typeof b.delegacion !== 'string' || !b.delegacion || b.delegacion.length > 200) throw new ErrorAPI(400, 'Falta «delegacion».')
    const pedido = typeof b.pedido === 'string' ? b.pedido.replace(/\s+/g, ' ').trim() : ''
    if (!pedido) throw new ErrorAPI(400, 'Falta «pedido».')
    if (pedido.length > 20_000) throw new ErrorAPI(400, '«pedido» es demasiado largo.')
    const sesion = typeof b.session === 'string' && uuidValido(b.session) ? b.session.toLowerCase() : undefined
    if (b.session !== undefined && b.session !== null && !sesion) throw new ErrorAPI(400, '«session» tiene que ser un UUID.')
    const act = this.s.oficinas.requerirActiva()
    this.olvidarViejas()
    let l = this.llamadas.get(b.llamada)
    if (!l) {
      if (typeof b.agente !== 'string' || !act.oficina.agentes.some((a) => a.id === b.agente)) throw new ErrorAPI(404, 'No encuentro a esa persona en la oficina.')
      l = { id: b.llamada, agente: b.agente, sid: sesion ?? randomUUID(), seq: 0, mensajes: [], esperando: new Set(), cola: Promise.resolve(), pendientes: 0, usado: Date.now(), colgada: false }
      this.llamadas.set(l.id, l)
    } else if (typeof b.agente === 'string' && b.agente !== l.agente) {
      throw new ErrorAPI(409, 'Esa llamada es con otra persona.')
    }
    if (sesion) l.sid = sesion
    const eleccion: Obj = {}
    if (esObjeto(b.eleccion)) for (const k of ['modelo', 'esfuerzo', 'skills', 'memoria', 'colegas']) if (b.eleccion[k] !== undefined) eleccion[k] = b.eleccion[k]
    const ll = l, sid = l.sid, delegacion = b.delegacion
    ll.pendientes++
    ll.usado = Date.now()
    ll.cola = ll.cola.then(() => this.trabajar(ll, sid, delegacion, pedido, eleccion)).catch((e) => {
      this.s.log.error(`llamada: ${e instanceof Error ? e.message : e}`)
      this.agregar(ll, { delegacion, tipo: 'decir', texto: 'No pude terminar esto. Fijate en la charla, que ahí quedó.', fin: true })
    }).finally(() => { ll.pendientes = Math.max(0, ll.pendientes - 1); ll.usado = Date.now() })
    return { ok: true, session: sid }
  }

  /** Le pasa `pedido` a la charla y, mientras trabaja, va contando por dónde va; al terminar, el resultado. */
  private async trabajar(l: Llamada, sid: string, delegacion: string, pedido: string, eleccion: Obj) {
    if (l.colgada || this.cerrado) return
    const chat = this.api('POST', '/api/chat', { ...eleccion, agent: l.agente, session: sid, message: MARCA + pedido, voz: true })
    const nuevo: string[] = [], vistos = new Set<string>(), inicio = Date.now()
    let visto = 0, ultimo = 0, mirando = false, listo = false
    const mirar = async () => {
      if (mirando || listo || l.colgada) return
      mirando = true
      try {
        const r = await this.api('GET', '/api/chat/vivo', undefined, { agent: l.agente })
        // el agente puede estar terminando otra charla antes que esta (van en fila)
        if (listo || r.status !== 200 || r.obj.activo !== true || r.obj.session !== sid) return
        const pasos: Obj[] = Array.isArray(r.obj.pasos) ? r.obj.pasos.filter(esObjeto) : []
        if (pasos.length < visto) visto = 0
        const frescos: string[] = []
        for (; visto < pasos.length; visto++) {
          const p = pasos[visto]!
          const d = p.t === 'texto' && typeof p.c === 'string' && p.c.trim() ? frasesVoz(p.c).join(' ').slice(0, 300) : pasoEnCurso(p)
          if (d && !vistos.has(d)) { vistos.add(d); nuevo.push(d); frescos.push(d) }
        }
        // en silencio, para que sepa por dónde va si le preguntan
        if (frescos.length) this.agregar(l, { delegacion, tipo: 'saber', texto: 'Todavía trabajando en el pedido. Ahora: ' + frescos.join('; ') + '.' })
        const ahora = Date.now()
        if (ahora - inicio < TiemposLlamada.primerAviso) return
        if (nuevo.length && (!ultimo || ahora - ultimo >= TiemposLlamada.avisoCada)) {
          this.agregar(l, { delegacion, tipo: 'decir', texto: 'Sigo con eso, todavía no terminé. Por ahora: ' + nuevo.slice(-3).join('; ') + '.', avance: true })
          nuevo.length = 0
          ultimo = ahora
        }
      } finally { mirando = false }
    }
    const t = setInterval(() => { void mirar().catch(() => {}) }, TiemposLlamada.sondeo)
    let r: { status: number; obj: Obj }
    try { r = await chat } finally { listo = true; clearInterval(t) }
    const texto = r.status === 200 && typeof r.obj.reply === 'string' && r.obj.cancelado !== true ? frasesVoz(r.obj.reply).join(' ').trim() : ''
    if (!texto) {
      this.agregar(l, { delegacion, tipo: 'decir', texto: 'No pude terminar esto. Fijate en la charla, que ahí quedó.', fin: true })
      return
    }
    // lo primero lo dice; el resto lo sabe, por si le piden más
    this.agregar(l, { delegacion, tipo: 'decir', texto: 'Terminé. Resultado: ' + texto.slice(0, MAX - 30), fin: true })
    for (let i = MAX - 30, n = 0; i < texto.length && n < 4; i += MAX - 40, n++) this.agregar(l, { delegacion, tipo: 'saber', texto: 'Sigue el resultado: ' + texto.slice(i, i + MAX - 40) })
  }

  /** Lo de la llamada `id` después de `desde`; si no hay nada, espera hasta `ms`. */
  async esperar(id: unknown, desde: unknown, ms: number): Promise<Obj> {
    if (!idValido(id)) throw new ErrorAPI(400, '«llamada» no es válida.')
    this.olvidarViejas()
    const l = this.llamadas.get(id)
    if (!l) throw new ErrorAPI(404, 'Esa llamada ya terminó.')
    l.usado = Date.now()
    const d = typeof desde === 'string' && /^\d+$/.test(desde) ? Number(desde) : 0
    const nuevos = () => l.mensajes.filter((m) => m.n > d)
    if (!nuevos().length && ms > 0 && !l.colgada && !this.cerrado) {
      let listo!: () => void
      const espera = new Promise<void>((r) => { listo = r })
      l.esperando.add(listo)
      const t = setTimeout(listo, Math.min(ms, TiemposLlamada.esperaMax))
      try { await espera } finally { clearTimeout(t); l.esperando.delete(listo); l.usado = Date.now() }
      if (l.colgada) throw new ErrorAPI(404, 'Esa llamada ya terminó.')
    }
    return { ultimo: l.seq, mensajes: nuevos() }
  }

  colgar(id: unknown): Obj {
    if (!idValido(id)) throw new ErrorAPI(400, '«llamada» no es válida.')
    const l = this.llamadas.get(id)
    if (l) {
      l.colgada = true
      this.llamadas.delete(id)
      for (const f of [...l.esperando]) f()
    }
    return { ok: true }
  }

  cerrar() {
    this.cerrado = true
    for (const l of this.llamadas.values()) { l.colgada = true; for (const f of [...l.esperando]) f() }
    this.llamadas.clear()
  }
}

class LlamadaRouter implements SubRouter {
  constructor(private readonly ll: LlamadasVoz) {}

  async handle(method: string, p: string, q: Query, body?: Buffer) {
    if (p !== '/api/voz/llamada/pedido' && p !== '/api/voz/llamada/esperar' && p !== '/api/voz/llamada/colgar') return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/voz/llamada/esperar') {
        if (method !== 'GET') return no405
        const ms = q.ms !== undefined && /^\d+$/.test(q.ms) ? Number(q.ms) : TiemposLlamada.esperaMax
        return [200, await this.ll.esperar(q.llamada, q.desde, ms)]
      }
      if (method !== 'POST') return no405
      const b = objeto(body)
      return [200, p === '/api/voz/llamada/pedido' ? this.ll.pedido(b) : this.ll.colgar(b.llamada)]
    })
  }
}

registrarModulo('voz-llamada', 79, (s) => {
  const ll = new LlamadasVoz(s)
  s.huecos.llamadasVoz = ll
  s.alCerrar.push(() => ll.cerrar())
  s.router.registrarExtra(new LlamadaRouter(ll))
})
