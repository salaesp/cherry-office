// «Tu chat con la oficina» (issue 45): avisos y charla en el chat de WhatsApp propio de la persona («Mensaje a mí mismo»).
//
// - Apagado por defecto. Prendido, la oficina escribe SOLO en ese chat: el envío no recibe destino (whatsapp.ts →
//   whatsapp-captura.ts lo saca de la propia sesión). Nunca le escribe a otro número.
// - Avisos: un canal más de `AvisosPush` (push.ts), con lo mismo que suena en el celular, filtrado por lo que la persona
//   eligió (lo que te espera, entregas, respuestas y avances). Más un resumen del día a la hora elegida.
// - Charla: lo que la persona escribe o graba en su chat le llega a quien atiende la secretaría (o al coordinador) como una
//   charla de la oficina (una por día), y la respuesta vuelve al chat. Con `responder_aviso` puede actuar sobre los avisos
//   que le llegaron por WhatsApp («dale, aprobalo»): es el mismo camino que los botones del aviso del celular.
//
// Rutas: GET/PUT /api/mi-chat (la configuración y el estado) · POST /api/mi-chat/prueba (un mensaje de prueba).
import { randomUUID } from 'node:crypto'
import { mcpDe } from './consultas.js'
import { delegacionesDe } from './delegar.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, objeto, type Obj } from './json.js'
import { MCPResultados, type IdentidadMCP, type MCPHerramientas, type MCPResultado } from './mcp-protocolo.js'
import type { AgenteDef, Oficina } from './oficina.js'
import { esCoordinador } from './permisos.js'
import type { AvisosPush, CanalExtra, Mensaje } from './push.js'
import { atrapar, no404, no405, type Query, type Resp, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { largo, prefijo } from './validar.js'
import { whatsappDe, type ConfigMiChat, type ServicioWhatsApp } from './whatsapp.js'

// MARK: - texto para WhatsApp (lógica pura)

/** Lo que se puede hacer con un aviso desde el chat: el id de la acción (el de `AvisosPush.accion`) y cómo decirlo. */
export type AccionAviso = { id: string; texto: string; escribir?: boolean }

/** Las acciones de un aviso: las de sus botones y, en una propuesta, aprobar o descartar (que sí ejecutan). */
export function accionesAviso(m: Mensaje): AccionAviso[] {
  if (m.propuesta) return [{ id: 'aprobar', texto: 'aprobar' }, { id: 'descartar', texto: 'descartar' }, { id: 'cambios', texto: 'pedir cambios', escribir: true }]
  return (m.botones ?? []).map((b) => ({ id: b.id, texto: b.titulo.toLowerCase(), ...(b.escribir ? { escribir: true } : {}) }))
}

/** Un aviso como mensaje de WhatsApp: el título en negrita, el texto, el detalle y, si se puede contestar, cómo. */
export function textoAviso(m: Mensaje, contestar: boolean): string {
  const l = [`*${m.titulo.trim()}*`]
  if (m.texto.trim()) l.push(m.texto.trim())
  if (m.detalle?.trim()) l.push('```' + m.detalle.trim().slice(0, 300) + '```')
  for (const x of m.lista ?? []) l.push(`• ${x.quien ? x.quien + ': ' : ''}${x.que}`)
  const acc = accionesAviso(m)
  if (contestar && acc.length) {
    const ops = acc.map((a) => `«${a.texto}»`)
    l.push(`_Contestame ${ops.length > 1 ? ops.slice(0, -1).join(', ') + ' o ' + ops[ops.length - 1] : ops[0]}._`)
  }
  return l.join('\n')
}

/** Markdown de la respuesta de un agente → lo que WhatsApp entiende: **negrita** → *negrita*, títulos en negrita, sin
 *  links con formato. Lo demás queda igual. */
export function aWhatsApp(md: string): string {
  return md
    .replace(/\r/g, '')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '_$1_')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** ¿Este aviso va por WhatsApp, según lo elegido? Lo que te espera (permisos, preguntas, flujos), entregas, y respuestas y
 *  avances (tareas terminadas, propuestas de la biblioteca). */
export function quiereAviso(c: ConfigMiChat, m: Mensaje): boolean {
  const canal = m.canal ?? 'necesitan'
  if (canal === 'necesitan') return c.avisos.espera
  if (canal === 'entregas') return c.avisos.entregas
  return c.avisos.respuestas
}

const hoyLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const hhmmLocal = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

// MARK: - servicio

type Reciente = { tag: string; titulo: string; acciones: AccionAviso[]; ts: number }

export class MiChatOficina implements CanalExtra {
  /** Los avisos con acciones que le llegaron por WhatsApp (los más nuevos al final): sobre estos actúa `responder_aviso`. */
  readonly recientes: Reciente[] = []
  static readonly maxRecientes = 15
  static readonly vidaReciente = 48 * 3600_000
  private cola: Promise<void> = Promise.resolve()
  private reloj?: NodeJS.Timeout

  constructor(private readonly s: Servicios, private readonly wa: ServicioWhatsApp, private readonly push: () => AvisosPush | undefined) {}

  get config() { return this.wa.miChat }

  // MARK: canal de avisos

  activo() { return this.config.activo }
  quiere(m: Mensaje) { return quiereAviso(this.config, m) }

  async enviar(ms: Mensaje[]): Promise<void> {
    if (!this.wa.puedeMiChat) return
    const contestar = this.config.contestar
    for (const m of ms) {
      const acc = accionesAviso(m)
      if (acc.length && m.tag !== 'varios') this.anotarReciente({ tag: m.tag, titulo: m.titulo, acciones: acc, ts: Date.now() })
      try { await this.wa.aMiChat(textoAviso(m, contestar && acc.length > 0 && m.tag !== 'varios')) } catch (e) {
        this.s.log.info(`mi chat: no pude mandar un aviso: ${e instanceof Error ? e.message : e}`)
      }
    }
  }

  private anotarReciente(r: Reciente) {
    const i = this.recientes.findIndex((x) => x.tag === r.tag)
    if (i >= 0) this.recientes.splice(i, 1)
    this.recientes.push(r)
    const ahora = Date.now()
    while (this.recientes.length > MiChatOficina.maxRecientes || (this.recientes[0] && ahora - this.recientes[0].ts > MiChatOficina.vidaReciente)) this.recientes.shift()
  }

  // MARK: resumen del día

  /** Cada minuto: si es la hora del resumen y hoy no salió, lo manda. */
  arrancar() {
    clearInterval(this.reloj)
    this.reloj = setInterval(() => void this.mirarResumen().catch(() => {}), 60_000)
    this.reloj.unref?.()
    if (this.config.activo) this.push()?.vigilar()
  }
  parar() { clearInterval(this.reloj) }

  async mirarResumen(ahora = new Date()): Promise<boolean> {
    const c = this.config
    if (!c.activo || !c.resumen || !this.wa.puedeMiChat) return false
    const dia = hoyLocal(ahora)
    if (hhmmLocal(ahora) < c.resumen || this.wa.store.estado('miChatResumen') === dia) return false
    this.wa.store.ponerEstado('miChatResumen', dia)
    const texto = await this.resumen(ahora)
    await this.wa.aMiChat(texto)
    return true
  }

  /** El resumen del día: lo que te espera, lo que hay para revisar y lo que se entregó hoy. */
  async resumen(ahora = new Date()): Promise<string> {
    const leer = async (ruta: string, q: Record<string, string> = {}) => {
      const r = await this.s.router.handle('GET', ruta, q)
      return r.status === 200 ? JSON.parse(r.json.toString('utf8')) as Obj : {}
    }
    const act = await leer('/api/actividad')
    const esperan = Number(act.teEsperan) || 0, revisar = Number(act.entregasSinRevisar) || 0
    const dia = hoyLocal(ahora)
    const entregas = ((await leer('/api/entregas', { limite: '40' })).entregas ?? []) as Obj[]
    const deHoy = entregas.filter((e) => typeof e.creada === 'string' && hoyLocal(new Date(e.creada)) === dia)
    const nombre = (id: unknown) => this.s.oficinas.activa()?.oficina.agentes.find((a) => a.id === id)?.nombre ?? 'La oficina'
    const l = ['*Resumen del día*']
    l.push(esperan > 0 ? `• Te ${esperan === 1 ? 'espera 1 cosa' : `esperan ${esperan} cosas`} en la Bandeja` : '• No hay nada esperándote')
    if (revisar > 0) l.push(`• ${revisar === 1 ? '1 entrega' : `${revisar} entregas`} para revisar`)
    if (deHoy.length) {
      l.push('', `Hoy se entregó:`)
      for (const e of deHoy.slice(0, 6)) l.push(`• ${nombre(e.agente)}: ${String(e.titulo ?? 'una entrega').slice(0, 80)}`)
      if (deHoy.length > 6) l.push(`• y ${deHoy.length - 6} más`)
    } else l.push('• Hoy no hubo entregas')
    return l.join('\n')
  }

  // MARK: charla con la oficina

  /** Quién contesta en tu chat: quien atiende la secretaría; si no hay, el coordinador. */
  quienContesta(o: Oficina): AgenteDef | undefined {
    const sec = o.secretaria?.agente
    return o.agentes.find((a) => a.id === sec) ?? o.agentes.find((a) => esCoordinador(a))
  }

  /** La charla de hoy en tu chat (una por día y por quien contesta). */
  sesion(agente: string, ahora = new Date()): string {
    let v: unknown
    try { v = JSON.parse(this.wa.store.estado('miChatSesion') ?? 'null') } catch { v = null }
    const dia = hoyLocal(ahora)
    if (esObjeto(v) && v.dia === dia && v.agente === agente && typeof v.sid === 'string') return v.sid
    const sid = randomUUID()
    this.wa.store.ponerEstado('miChatSesion', JSON.stringify({ sid, dia, agente }))
    return sid
  }

  /** La charla en curso en tu chat (sin crear una nueva): para atar las herramientas y las instrucciones. */
  sesionActual(): { sid: string; agente: string } | undefined {
    try {
      const v = JSON.parse(this.wa.store.estado('miChatSesion') ?? 'null')
      return esObjeto(v) && typeof v.sid === 'string' && typeof v.agente === 'string' ? { sid: v.sid, agente: v.agente } : undefined
    } catch { return undefined }
  }

  /** Lo que la persona escribió en su chat: de a uno, en orden. */
  recibir(m: { texto: string; audio: boolean }): Promise<void> {
    this.cola = this.cola.then(() => this.contestar(m)).catch((e) => this.s.log.error(`mi chat: ${e instanceof Error ? e.message : e}`))
    return this.cola
  }

  private async contestar(m: { texto: string; audio: boolean }) {
    const c = this.config
    if (!c.activo || !c.contestar || m.texto.trim() === '') return
    const act = this.s.oficinas.activa()
    if (!act) return
    const ag = this.quienContesta(act.oficina)
    if (!ag) { await this.wa.aMiChat('Todavía no hay quién te conteste por acá: elegí quién atiende la secretaría en Ajustes › Secretaría.'); return }
    const sid = this.sesion(ag.id)
    const mensaje = (m.audio ? '🎙 ' : '') + m.texto
    const r = await this.s.router.handle('POST', '/api/chat', {}, Buffer.from(JSON.stringify({ agent: ag.id, session: sid, message: mensaje })))
    let j: Obj = {}
    try { j = JSON.parse(r.json.toString('utf8') || '{}') as Obj } catch {}
    // la respuesta ya llega por acá: que no suene también como «te respondió» en el celular
    this.s.avisos.vistosPorRef(act.carpeta, 'respuesta', sid)
    if (r.status >= 400) {
      await this.wa.aMiChat(`${ag.nombre} no pudo responder${typeof j.error === 'string' ? `: ${j.error}` : '.'}`)
      return
    }
    const reply = typeof j.reply === 'string' ? aWhatsApp(j.reply) : ''
    await this.wa.aMiChat(`*${ag.nombre}*\n${reply || '(sin respuesta)'}`)
  }

  /** Lo que sabe quien contesta en la charla de tu chat (va con sus demás instrucciones). */
  instrucciones(o: Oficina, a: AgenteDef, sid: string): string | undefined {
    const cur = this.sesionActual()
    if (!cur || cur.sid !== sid || cur.agente !== a.id) return undefined
    const persona = o.duenio.trim() || 'La persona'
    const l = [
      '## Charla por WhatsApp',
      `${persona} te escribe desde su chat de WhatsApp («Mensaje a mí mismo») y tu respuesta le llega ahí. Contestá corto y en texto simple: sin tablas ni títulos, como un mensaje. Un texto que empieza con 🎙 es un audio pasado a texto: puede tener errores de transcripción.`,
    ]
    const vigentes = this.recientes.filter((r) => Date.now() - r.ts <= MiChatOficina.vidaReciente)
    if (vigentes.length) {
      l.push(`Si te pide aprobar, rechazar, contestar o marcar algo de lo que la oficina le avisó por WhatsApp, hacelo con responder_aviso (el aviso y la acción). Si no queda claro cuál, preguntale. Avisos que le llegaron, del más nuevo al más viejo:`)
      for (const r of [...vigentes].reverse()) l.push(`- [${r.tag}] ${r.titulo} (acciones: ${r.acciones.map((x) => x.id + (x.escribir ? ' + texto' : '')).join(', ')})`)
    }
    return l.join('\n')
  }

  /** `responder_aviso`: solo en la charla de tu chat y solo sobre avisos que llegaron por WhatsApp. */
  herramientas(identidad: IdentidadMCP): MCPHerramientas | undefined {
    const cur = this.sesionActual()
    if (!cur || cur.sid !== identidad.sid || cur.agente !== identidad.agente || !this.config.activo) return undefined
    return new HerramientasMiChat(this)
  }

  async responder(aviso: string, accion: string, texto?: string): Promise<string> {
    const r = this.recientes.find((x) => x.tag === aviso)
    if (!r) throw new ErrorAPI(404, 'Ese aviso no le llegó por WhatsApp (o ya pasó mucho).')
    const acc = r.acciones.find((x) => x.id === accion)
    if (!acc) throw new ErrorAPI(400, `Ese aviso se contesta con: ${r.acciones.map((x) => x.id).join(', ')}.`)
    if (acc.escribir && !texto?.trim()) throw new ErrorAPI(400, 'Esa acción necesita el texto (qué cambiar o qué contestar).')
    const push = this.push()
    if (!push) throw new ErrorAPI(500, 'Los avisos no están disponibles.')
    // el mismo camino que un botón del aviso del celular (las mismas reglas y errores)
    await push.accion({ aviso, accion, ...(texto?.trim() ? { texto: texto.trim() } : {}) })
    this.recientes.splice(this.recientes.indexOf(r), 1)
    return `Listo: «${r.titulo}» → ${acc.texto}.`
  }
}

class HerramientasMiChat implements MCPHerramientas {
  constructor(private readonly mc: MiChatOficina) {}
  readonly definiciones: Obj[] = [{
    name: 'responder_aviso',
    description: 'Actúa sobre un aviso que la persona recibió por WhatsApp, cuando ella te lo pide en esta charla («dale, aprobalo», «decile que no»): aprobar o descartar una propuesta, dar o negar un permiso, marcar una entrega como vista, pedir cambios o elegir una opción. Es lo mismo que tocar el botón del aviso.',
    inputSchema: {
      type: 'object',
      properties: {
        aviso: { type: 'string', description: 'El aviso, como figura entre corchetes en tus instrucciones (por ejemplo permiso-12 o entrega-40).' },
        accion: { type: 'string', description: 'Una de las acciones de ese aviso (por ejemplo aprobar, una_vez, visto, opcion-0).' },
        texto: { type: 'string', description: 'Solo para las acciones que lo piden: qué cambiar o qué contestar.' },
      },
      required: ['aviso', 'accion'],
    },
  }]

  async llamar(nombre: string, a: Obj): Promise<MCPResultado | undefined> {
    if (nombre !== 'responder_aviso') return undefined
    const aviso = typeof a.aviso === 'string' ? a.aviso.trim() : '', accion = typeof a.accion === 'string' ? a.accion.trim() : ''
    if (!aviso || !accion) return MCPResultados.error('Faltan el aviso y la acción.')
    const texto = typeof a.texto === 'string' ? prefijo(a.texto, 4000) : undefined
    try { return MCPResultados.ok(await this.mc.responder(aviso, accion, texto)) } catch (e) {
      return MCPResultados.error(e instanceof ErrorAPI ? e.mensaje : e instanceof Error ? e.message : String(e))
    }
  }
}

// MARK: - rutas

export function configJSON(c: ConfigMiChat): Obj {
  return { activo: c.activo, contestar: c.contestar, avisos: { ...c.avisos }, resumen: c.resumen }
}

/** Lee el cuerpo de PUT /api/mi-chat sobre la configuración actual (solo cambia lo que viene). */
export function leerConfig(actual: ConfigMiChat, b: Obj): ConfigMiChat {
  const bool = (v: unknown, campo: string, previo: boolean) => {
    if (v === undefined) return previo
    if (typeof v !== 'boolean') throw new ErrorAPI(400, `«${campo}» tiene que ser verdadero o falso.`)
    return v
  }
  const c: ConfigMiChat = { ...actual, avisos: { ...actual.avisos } }
  c.activo = bool(b.activo, 'activo', actual.activo)
  c.contestar = bool(b.contestar, 'contestar', actual.contestar)
  if (b.avisos !== undefined) {
    if (!esObjeto(b.avisos)) throw new ErrorAPI(400, '«avisos» tiene que ser un objeto.')
    c.avisos.espera = bool(b.avisos.espera, 'avisos.espera', actual.avisos.espera)
    c.avisos.entregas = bool(b.avisos.entregas, 'avisos.entregas', actual.avisos.entregas)
    c.avisos.respuestas = bool(b.avisos.respuestas, 'avisos.respuestas', actual.avisos.respuestas)
  }
  if (b.resumen !== undefined) {
    if (b.resumen === null || b.resumen === '') c.resumen = null
    else if (typeof b.resumen === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.resumen)) c.resumen = b.resumen
    else throw new ErrorAPI(400, '«resumen» va como HH:MM (o null para no mandarlo).')
  }
  return c
}

export class MiChatRouter implements SubRouter {
  constructor(private readonly s: Servicios, private readonly mc: MiChatOficina, private readonly wa: ServicioWhatsApp) {}

  async handle(method: string, p: string, _q: Query, body?: Buffer) {
    if (p !== '/api/mi-chat' && !p.startsWith('/api/mi-chat/')) return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/mi-chat') {
        if (method === 'GET') return [200, this.estado()]
        if (method !== 'PUT') return no405
        const b = objeto(body)
        const nueva = leerConfig(this.wa.miChat, b)
        if (nueva.activo && !this.wa.miChat.activo && this.wa.estado !== 'conectado') throw new ErrorAPI(409, 'Primero conectá WhatsApp.')
        this.wa.ponerMiChat(nueva)
        if (nueva.activo) this.mc.arrancar()
        return [200, this.estado()]
      }
      if (p === '/api/mi-chat/prueba') {
        if (method !== 'POST') return no405
        if (!this.wa.miChat.activo) throw new ErrorAPI(409, 'Prendé primero «Usar mi chat de WhatsApp».')
        const act = this.s.oficinas.activa()
        const quien = act ? this.mc.quienContesta(act.oficina) : undefined
        await this.wa.aMiChat(`*Así te va a escribir la oficina*\nAcá te llegan los avisos que elegiste.${this.wa.miChat.contestar && quien ? ` Si me escribís o me mandás un audio, te contesta ${quien.nombre}.` : ''}`)
        return [200, { ok: true }]
      }
      return no404
    })
  }

  private estado(): Obj {
    const act = this.s.oficinas.activa()
    const quien = act ? this.mc.quienContesta(act.oficina) : undefined
    return { ...configJSON(this.wa.miChat), conectado: this.wa.estado === 'conectado', numero: this.wa.numero ?? null, contesta: quien ? { id: quien.id, nombre: quien.nombre } : null }
  }
}

export const miChatDe = (s: Servicios) => s.huecos.miChat as MiChatOficina | undefined

// MARK: - instalación

registrarModulo('mi-chat', 91, (s) => {
  const wa = whatsappDe(s)
  if (!wa) return
  const push = () => s.huecos.push as AvisosPush | undefined
  const mc = new MiChatOficina(s, wa, push)
  s.huecos.miChat = mc
  push()?.canalesExtra.push(mc)
  wa.alMiChat.push((m) => mc.recibir(m))
  delegacionesDe(s)?.extras.push((o, a, sid) => mc.instrucciones(o, a, sid ?? ''))
  mcpDe(s)?.registrarHerramientas((_s, _token, identidad) => mc.herramientas(identidad))
  s.router.registrarExtra(new MiChatRouter(s, mc, wa))
  s.alArrancar.push(() => mc.arrancar())
  s.alCerrar.push(() => mc.parar())
})

/** Para las pruebas: el largo del texto de un aviso (no pasa el tope de WhatsApp). */
export const largoAviso = (m: Mensaje) => largo(textoAviso(m, true))
