// Cuidado (issue #77): lo que arma la familia para quien usa la vista simple (oficina/ui/simple.js) y lo que pasa en su día.
// - La pregunta de la mañana («¿Cómo amaneciste?»). Contestarla, o hacer cualquier cosa en la vista simple, es «dio señales».
//   Si a la hora de avisar no dio señales, la Bandeja de la familia lo dice: un aviso de tipo 'cuidado', que suena en el
//   celular (push.ts).
// - Remedios con hora: a esa hora le pregunta si lo tomó. Si no lo confirma en `esperaMin`, avisa a la familia.
// - Lo que manda la familia (texto y una foto) aparece en su Inicio. Lo que contesta, hablando, vuelve como aviso.
// - La palabra de la familia: la secretaría, en la vista simple, le dice que la pida si alguien pide plata diciendo ser de
//   la familia. La palabra no se le pasa a la secretaría: la sabe la persona.
// - «Esto parece una estafa» (estafa.ts): lo que le cuenta a la secretaría y, con «Revisar sus WhatsApp», los mensajes que
//   le llegan. Si uno se parece a una estafa, su Inicio lo dice primero con qué hacer, y la familia recibe un aviso. No se
//   guarda el texto: quién, cuándo y el motivo.
// - La familia ve la actividad (señales, remedios, mensajes, cuántas veces habló con la secretaría), no lo que habló. Las
//   charlas de la vista simple salen de la lista de charlas salvo que la persona lo permita (`verCharlas`). Es una cortesía
//   de la app, no un candado: quien maneja la oficina puede leer sus datos.
// API: GET/PUT /api/cuidado · POST /api/cuidado/mensaje · GET /api/cuidado/foto?id= · POST /api/cuidado/hable
//      GET /api/cuidado/simple · POST /api/cuidado/simple/responder · POST /api/cuidado/simple/contestar
//      POST /api/cuidado/simple/uso · POST /api/cuidado/simple/salir
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Avisos } from './avisos.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, objeto, type Obj } from './json.js'
import { atrapar, no404, no405, type Query, type RespuestaAPI, type SubRouter } from './router.js'
import { queHacer, queSePide, revisarEstafa, type MotivoEstafa } from './estafa.js'
import { registrarModulo, type Servicios } from './servicios.js'
import type { Store } from './store.js'
import { uuidValido } from './validar.js'
import type { ServicioWhatsApp, SospechaWA } from './whatsapp.js'

export type Remedio = { id: string; nombre: string; hora: string }
export type ConfigCuidado = {
  /** prendido por la familia: sin esto la vista simple sigue como antes */
  activo: boolean
  /** quién usa la vista simple y quién la acompaña (para los textos: «Marta», «Laura») */
  persona: string
  tutor: string
  /** su teléfono, para «Llamarla» desde el celular de la familia */
  telefono: string
  manana: { activa: boolean; hora: string; avisar: string }
  remedios: Remedio[]
  /** cuántos minutos se espera que confirme un remedio antes de avisar */
  esperaMin: number
  palabra: string
  /** salir de la vista simple pide el código de la familia */
  salirConCodigo: boolean
  codigo: string
  /** la persona deja que la familia vea sus charlas con la secretaría */
  verCharlas: boolean
  /** mirar los WhatsApp que le llegan por si parecen una estafa (solo el motivo sale de la captura) */
  revisarWhatsApp: boolean
}
export type Como = 'bien' | 'masomenos' | 'mal'
export type DiaCuidado = {
  dia: string
  /** lo que contestó a la pregunta de la mañana */
  como?: { valor: Como; cuando: number }
  /** la última vez que hizo algo en la vista simple (contestar, hablar, confirmar): «dio señales» */
  senal?: number
  remedios: Record<string, { estado: 'tomado' | 'todavia'; cuando: number }>
  /** cuántas veces le preguntó algo a la secretaría */
  usos: number
  /** lo que ya se le avisó a la familia ese día (para no repetirlo) */
  avisados: string[]
  /** «Ya hablé con ella»: la familia ya se ocupó */
  hablo?: number
}
export type MensajeFamilia = { id: string; de: string; texto: string; foto?: string; cuando: number; visto?: number; respuesta?: { texto: string; cuando: number } }
/** Algo que pareció una estafa. `quien`: de quién era el mensaje (WhatsApp); en una charla, nadie: lo contó ella. */
export type AlertaEstafa = { id: string; origen: 'whatsapp' | 'charla'; motivo: MotivoEstafa; quien?: string; chat?: string; cuando: number; visto?: number }
export type DatosCuidado = { config: ConfigCuidado; dias: DiaCuidado[]; mensajes: MensajeFamilia[]; sesiones: string[]; alertas: AlertaEstafa[] }

export const configInicial = (): ConfigCuidado => ({
  activo: false, persona: '', tutor: '', telefono: '', manana: { activa: true, hora: '09:00', avisar: '11:00' }, remedios: [], esperaMin: 30,
  palabra: '', salirConCodigo: false, codigo: '', verCharlas: false, revisarWhatsApp: false,
})

/** Lo que se guarda: dos semanas de días, los últimos mensajes y las charlas de la vista simple. */
const maxDias = 14, maxMensajes = 30, maxSesiones = 200, maxRemedios = 12, maxAlertas = 30
/** Una alerta se muestra dos días; la misma (mismo chat y motivo) no se repite en 12 horas, ni en una charla en 30 minutos. */
const vidaAlertaMs = 2 * 86_400_000, repetirWhatsAppMs = 12 * 3_600_000, repetirCharlaMs = 30 * 60_000
/** Un remedio sin confirmar deja de preguntarse a las 6 horas (al día siguiente vuelve). «Todavía no»: se vuelve a preguntar a los 15 minutos. */
const vidaRemedioMin = 6 * 60, repreguntarMin = 15
/** La pregunta de la mañana deja de hacerse a esta hora. */
const finMananaMin = 20 * 60
/** Los mensajes de la familia se muestran una semana. */
const vidaMensajeMs = 7 * 86_400_000
const maxFoto = 6 * 1024 * 1024

const dos = (n: number) => String(n).padStart(2, '0')
/** El día en la hora de la compu de la oficina: «2026-12-14». */
export const diaDe = (d: Date) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`
export function minutosDe(h: unknown): number | undefined {
  const m = typeof h === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(h) : null
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined
  return Number(m[1]) * 60 + Number(m[2])
}
const minutosAhora = (d: Date) => d.getHours() * 60 + d.getMinutes()
const horaLinda = (h: string) => h.replace(/^0(\d)/, '$1')
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const texto = (x: unknown, max: number) => typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** La config que llega del front, validada y completada con lo que ya había. */
export function validarConfig(b: Obj, antes: ConfigCuidado): ConfigCuidado {
  const c: ConfigCuidado = { ...antes, manana: { ...antes.manana }, remedios: [...antes.remedios] }
  if (b.activo !== undefined) c.activo = b.activo === true
  if (b.persona !== undefined) c.persona = texto(b.persona, 40)
  if (b.tutor !== undefined) c.tutor = texto(b.tutor, 40)
  if (b.telefono !== undefined) {
    const t = texto(b.telefono, 24)
    if (t && !/^\+?[\d\s()-]{6,22}$/.test(t)) throw new ErrorAPI(400, 'El teléfono va con números (puede llevar +, espacios y guiones).')
    c.telefono = t
  }
  if (b.manana !== undefined) {
    if (!esObjeto(b.manana)) throw new ErrorAPI(400, '«manana» tiene que ser {activa, hora, avisar}.')
    if (b.manana.activa !== undefined) c.manana.activa = b.manana.activa === true
    for (const k of ['hora', 'avisar'] as const) {
      if (b.manana[k] === undefined) continue
      if (minutosDe(b.manana[k]) === undefined) throw new ErrorAPI(400, `«manana.${k}» tiene que ser una hora (HH:MM).`)
      c.manana[k] = String(b.manana[k]).padStart(5, '0')
    }
    if ((minutosDe(c.manana.avisar) ?? 0) <= (minutosDe(c.manana.hora) ?? 0)) throw new ErrorAPI(400, 'La hora de avisar tiene que ser después de la de preguntar.')
  }
  if (b.remedios !== undefined) {
    if (!Array.isArray(b.remedios) || b.remedios.length > maxRemedios) throw new ErrorAPI(400, `«remedios» tiene que ser una lista (hasta ${maxRemedios}).`)
    c.remedios = b.remedios.map((r) => {
      if (!esObjeto(r)) throw new ErrorAPI(400, 'Cada remedio es {nombre, hora}.')
      const nombre = texto(r.nombre, 60)
      if (!nombre) throw new ErrorAPI(400, 'A un remedio le falta el nombre.')
      if (minutosDe(r.hora) === undefined) throw new ErrorAPI(400, `«${nombre}»: la hora tiene que ser HH:MM.`)
      const id = typeof r.id === 'string' && /^[a-z0-9]{4,16}$/.test(r.id) ? r.id : randomBytes(4).toString('hex')
      return { id, nombre, hora: String(r.hora).padStart(5, '0') }
    })
  }
  if (b.esperaMin !== undefined) {
    const n = Number(b.esperaMin)
    if (!Number.isInteger(n) || n < 5 || n > 240) throw new ErrorAPI(400, '«esperaMin» va de 5 a 240 minutos.')
    c.esperaMin = n
  }
  if (b.palabra !== undefined) c.palabra = texto(b.palabra, 40)
  if (b.codigo !== undefined) {
    const k = String(b.codigo ?? '')
    if (k !== '' && !/^\d{4,6}$/.test(k)) throw new ErrorAPI(400, 'El código son 4 a 6 números.')
    c.codigo = k
  }
  if (b.salirConCodigo !== undefined) c.salirConCodigo = b.salirConCodigo === true
  if (c.salirConCodigo && !c.codigo) throw new ErrorAPI(400, 'Para pedir un código al salir, elegí el código.')
  if (b.verCharlas !== undefined) c.verCharlas = b.verCharlas === true
  if (b.revisarWhatsApp !== undefined) c.revisarWhatsApp = b.revisarWhatsApp === true
  return c
}

/** Una tarjeta del Inicio de la vista simple. `dice`: lo que dice la secretaría en su globo. */
export type TarjetaCuidado = {
  id: string; tipo: 'alerta' | 'manana' | 'remedio' | 'mensaje'; rotulo: string; titulo: string; detalle?: string; dice?: string
  botones: { id: string; titulo: string; fuerte?: boolean }[]
  foto?: string; de?: string
}

/** Quién acompaña, para los textos («Laura» o «tu familia»). */
const tutorDe = (c: ConfigCuidado) => c.tutor || 'tu familia'
const personaDe = (c: ConfigCuidado) => c.persona || 'La persona'

/** Lo que la vista simple muestra ahora, lo más urgente primero: una posible estafa, la pregunta de la mañana, los remedios
 *  y lo que mandó la familia. */
export function tarjetasAhora(d: DatosCuidado, dia: DiaCuidado, ahora: Date): TarjetaCuidado[] {
  const c = d.config
  if (!c.activo) return []
  const out: TarjetaCuidado[] = []
  for (const a of [...(d.alertas ?? [])].reverse()) {
    if (a.visto || ahora.getTime() - a.cuando > vidaAlertaMs) continue
    const familia = a.motivo === 'familia' || a.motivo === 'apuro'
    out.push({ id: 'alerta:' + a.id, tipo: 'alerta',
      rotulo: a.origen === 'whatsapp' ? `Mensaje de ${a.quien ?? 'un número'}` : 'Lo que me contaste',
      titulo: 'Ojo: esto parece una estafa',
      detalle: queHacer[a.motivo] + (familia && c.palabra ? ' Preguntale la palabra de la familia.' : ''),
      dice: `No mandes plata ni códigos. Ya le avisé a ${tutorDe(c)}.`,
      botones: [{ id: 'visto', titulo: 'Entendido, no hago nada', fuerte: true }] })
  }
  const m = minutosAhora(ahora)
  const hora = minutosDe(c.manana.hora) ?? 540
  if (c.manana.activa && !dia.como && m >= hora && m < finMananaMin) {
    out.push({ id: 'manana', tipo: 'manana', rotulo: m < 13 * 60 ? 'Buen día' : 'Hoy', titulo: m < 13 * 60 ? '¿Cómo amaneciste hoy?' : '¿Cómo estás hoy?',
      detalle: `Cuando me contestás, ${tutorDe(c)} sabe que estás bien.`,
      botones: [{ id: 'bien', titulo: 'Bien', fuerte: true }, { id: 'masomenos', titulo: 'Más o menos' }, { id: 'mal', titulo: 'No muy bien' }] })
  }
  for (const r of [...c.remedios].sort((a, b) => (minutosDe(a.hora) ?? 0) - (minutosDe(b.hora) ?? 0))) {
    const h = minutosDe(r.hora) ?? 0
    const e = dia.remedios[r.id]
    if (m < h || m >= h + vidaRemedioMin || e?.estado === 'tomado') continue
    if (e?.estado === 'todavia' && ahora.getTime() - e.cuando < repreguntarMin * 60_000) continue
    out.push({ id: 'remedio:' + r.id, tipo: 'remedio', rotulo: `${mayuscula(r.nombre)} · ${horaLinda(r.hora)}`, titulo: `¿Ya tomaste ${r.nombre}?`,
      detalle: `Si no me contestás en ${c.esperaMin === 60 ? 'una hora' : c.esperaMin + ' minutos'}, le aviso a ${tutorDe(c)}.`,
      dice: e?.estado === 'todavia' ? 'Te lo vuelvo a preguntar.' : `Ya son las ${horaLinda(r.hora)}.`,
      botones: [{ id: 'tomado', titulo: 'Sí, ya está', fuerte: true }, { id: 'todavia', titulo: 'Todavía no' }] })
  }
  for (const x of [...d.mensajes].reverse()) {
    if (x.visto || ahora.getTime() - x.cuando > vidaMensajeMs) continue
    out.push({ id: 'mensaje:' + x.id, tipo: 'mensaje', rotulo: `${x.de || tutorDe(c)} te mandó ${x.foto ? 'una foto' : 'un mensaje'}`, titulo: x.texto,
      ...(x.foto ? { foto: '/api/cuidado/foto?id=' + x.id } : {}), de: x.de,
      botones: [{ id: 'contestar', titulo: 'Contestarle hablando', fuerte: true }, { id: 'escuchar', titulo: 'Escuchar el mensaje' }, { id: 'visto', titulo: 'Listo, ya lo vi' }] })
  }
  return out
}

/** Lo que hay que avisarle a la familia ahora (que no se haya avisado ya): {ref, texto}. La primera línea del texto es el título. */
export function avisosDebidos(c: ConfigCuidado, dia: DiaCuidado, ahora: Date, secretaria = 'La secretaría'): { ref: string; texto: string }[] {
  if (!c.activo || dia.hablo) return []
  const out: { ref: string; texto: string }[] = []
  const m = minutosAhora(ahora)
  const ref = (k: string) => `${k}:${dia.dia}`
  const quien = personaDe(c)
  if (c.manana.activa && !dia.senal && m >= (minutosDe(c.manana.avisar) ?? 660) && !dia.avisados.includes(ref('manana'))) {
    out.push({ ref: ref('manana'), texto: `${quien} todavía no dio señales hoy\n${secretaria} le preguntó a las ${horaLinda(c.manana.hora)} cómo amaneció y no contestó.` })
  }
  for (const r of c.remedios) {
    const h = minutosDe(r.hora) ?? 0
    if (dia.remedios[r.id]?.estado === 'tomado' || m < h + c.esperaMin || m >= h + vidaRemedioMin) continue
    const k = ref('remedio:' + r.id)
    if (dia.avisados.includes(k)) continue
    out.push({ ref: k, texto: `${quien} no confirmó ${r.nombre}\nEra a las ${horaLinda(r.hora)}.${dia.remedios[r.id]?.estado === 'todavia' ? ' Dijo «todavía no».' : ''}` })
  }
  return out
}

/** Una línea para la instrucción de la secretaría en la vista simple (rutas-chat.ts). */
export function instruccionCuidado(c: ConfigCuidado): string {
  if (!c.activo) return ''
  const l: string[] = []
  if (c.persona) l.push(`Quien te habla desde la vista simple es ${c.persona}.${c.tutor ? ` ${c.tutor} es de su familia y la acompaña con la app.` : ''}`)
  if (c.palabra) {
    l.push(`La familia tiene una palabra para reconocerse. Si ${c.persona || 'la persona'} te cuenta que alguien le pide plata, datos o códigos diciendo ser de la familia, de un banco o de un organismo, decile que no mande nada, que le pregunte «la palabra de la familia» y que llame a esa persona a su número de siempre. Vos no sabés la palabra: no la inventes ni se la preguntes.`)
  } else {
    l.push(`Si ${c.persona || 'la persona'} te cuenta que alguien le pide plata, datos o códigos diciendo ser de la familia, de un banco o de un organismo, decile que no mande nada y que llame a esa persona a su número de siempre.`)
  }
  return l.join(' ')
}

export type DepsCuidado = {
  store: Store
  avisos: Pick<Avisos, 'crear' | 'emitir' | 'vistosPorRef'>
  /** la carpeta de la oficina abierta (las cosas se guardan por oficina) */
  oficina: () => string
  dirFotos: string
  /** el nombre de la secretaría, para los textos */
  secretaria?: () => string | undefined
  ahora?: () => Date
}

const crearTabla = 'CREATE TABLE IF NOT EXISTS cuidado (oficina TEXT PRIMARY KEY, datos TEXT NOT NULL)'

export class Cuidado implements SubRouter {
  constructor(private readonly d: DepsCuidado) { d.store.db.exec(crearTabla) }

  private ahora() { return this.d.ahora?.() ?? new Date() }

  leer(oficina = this.d.oficina()): DatosCuidado {
    let j: unknown
    try { j = JSON.parse(String(this.d.store.db.query('SELECT datos FROM cuidado WHERE oficina=?', [oficina])[0]?.datos ?? 'null')) } catch { j = null }
    const o = esObjeto(j) ? j : {}
    const config = { ...configInicial(), ...(esObjeto(o.config) ? o.config as Partial<ConfigCuidado> : {}) }
    config.manana = { ...configInicial().manana, ...(esObjeto(o.config) && esObjeto(o.config.manana) ? o.config.manana as Partial<ConfigCuidado['manana']> : {}) }
    return {
      config,
      dias: Array.isArray(o.dias) ? o.dias as DiaCuidado[] : [],
      mensajes: Array.isArray(o.mensajes) ? o.mensajes as MensajeFamilia[] : [],
      sesiones: Array.isArray(o.sesiones) ? (o.sesiones as unknown[]).filter((x): x is string => typeof x === 'string') : [],
      alertas: Array.isArray(o.alertas) ? o.alertas as AlertaEstafa[] : [],
    }
  }
  private guardar(d: DatosCuidado, oficina = this.d.oficina()) {
    d.dias = d.dias.slice(-maxDias); d.mensajes = d.mensajes.slice(-maxMensajes); d.sesiones = d.sesiones.slice(-maxSesiones); d.alertas = d.alertas.slice(-maxAlertas)
    this.d.store.db.run('INSERT INTO cuidado(oficina,datos) VALUES(?,?) ON CONFLICT(oficina) DO UPDATE SET datos=excluded.datos', [oficina, JSON.stringify(d)])
  }
  /** El día de hoy (lo crea si no está). */
  private hoy(d: DatosCuidado): DiaCuidado {
    const dia = diaDe(this.ahora())
    let x = d.dias.find((y) => y.dia === dia)
    if (!x) { x = { dia, remedios: {}, usos: 0, avisados: [] }; d.dias.push(x) }
    x.remedios ??= {}; x.avisados ??= []; x.usos ??= 0
    return x
  }

  /** Mira si hay que avisarle algo a la familia y lo avisa (cada minuto y en cada pedido). */
  vigilar(oficina = this.oficinaOpcional()) {
    if (!oficina) return
    const d = this.leer(oficina)
    if (!d.config.activo) return
    const dia = this.hoy(d)
    const debidos = avisosDebidos(d.config, dia, this.ahora(), this.d.secretaria?.() ?? 'La secretaría')
    if (debidos.length === 0) return
    for (const a of debidos) {
      dia.avisados.push(a.ref)
      this.avisar(oficina, a.ref, a.texto)
    }
    this.guardar(d, oficina)
  }
  private oficinaOpcional(): string | undefined { try { return this.d.oficina() } catch { return undefined } }
  private avisar(oficina: string, ref: string, texto: string) {
    const av = this.d.avisos.crear({ oficina, tipo: 'cuidado', texto, ref })
    if (av) this.d.avisos.emitir(av, texto.split('\n')[0] ?? 'Cuidado')
  }
  private resolver(oficina: string, ref: string) { this.d.avisos.vistosPorRef(oficina, 'cuidado', ref) }

  /** Las charlas de la vista simple que no se muestran en la lista (si la persona no dejó verlas). */
  privadas(oficina: string): Set<string> {
    const d = this.leer(oficina)
    return d.config.verCharlas ? new Set() : new Set(d.sesiones)
  }
  instruccion(oficina: string): string { return instruccionCuidado(this.leer(oficina).config) }

  /** Con quién se habla para «Revisar sus WhatsApp» (lo pone el módulo; en las pruebas, un doble). */
  whatsapp?: Pick<ServicioWhatsApp, 'ponerEstafas'> & { estado: string }
  /** Le dice a la captura si mirar por estafas, según la config de la oficina abierta. */
  sincronizarWhatsApp(oficina = this.oficinaOpcional()) {
    const c = oficina ? this.leer(oficina).config : undefined
    this.whatsapp?.ponerEstafas(!!c?.activo && !!c.revisarWhatsApp)
  }

  /** Un WhatsApp que parece una estafa: alerta en su Inicio y aviso a la familia. */
  sospechaWhatsApp(x: SospechaWA, oficina = this.oficinaOpcional()) {
    if (!oficina) return
    const c = this.leer(oficina).config
    if (!c.activo || !c.revisarWhatsApp) return
    this.alertar(oficina, { origen: 'whatsapp', motivo: x.motivo, quien: x.quien, chat: x.chat })
  }

  /** Anota la alerta (si no es la misma de hace un rato) y le avisa a la familia, sin el texto. */
  private alertar(oficina: string, a: Omit<AlertaEstafa, 'id' | 'cuando'>): AlertaEstafa | undefined {
    const d = this.leer(oficina)
    const ahora = this.ahora().getTime()
    const ventana = a.origen === 'whatsapp' ? repetirWhatsAppMs : repetirCharlaMs
    if (d.alertas.some((y) => y.origen === a.origen && y.motivo === a.motivo && y.chat === a.chat && ahora - y.cuando < ventana)) return undefined
    const x: AlertaEstafa = { ...a, id: randomBytes(8).toString('hex'), cuando: ahora }
    d.alertas.push(x)
    this.guardar(d, oficina)
    const quien = personaDe(d.config), sec = this.d.secretaria?.() ?? 'La secretaría'
    const texto = a.origen === 'whatsapp'
      ? `${quien} recibió un mensaje que parece una estafa
${a.quien ?? 'Alguien'} le escribió por WhatsApp: ${queSePide[a.motivo]}. En su pantalla le dice que no mande nada.`
      : `${quien} le contó a ${sec} algo que parece una estafa
Alguien ${queSePide[a.motivo]}. ${sec} le dijo que no mande nada.`
    this.avisar(oficina, 'estafa:' + x.id, texto)
    return x
  }

  async handle(method: string, p: string, q: Query, body?: Buffer): Promise<RespuestaAPI | null> {
    if (p === '/api/cuidado/foto') return this.foto(method, q)
    if (p !== '/api/cuidado' && !p.startsWith('/api/cuidado/')) return null
    return atrapar(async () => {
      const oficina = this.d.oficina()
      this.vigilar(oficina)
      if (p === '/api/cuidado') {
        if (method === 'GET') return [200, this.paraFamilia(oficina)]
        if (method !== 'PUT') return no405
        const d = this.leer(oficina)
        d.config = validarConfig(objeto(body), d.config)
        this.guardar(d, oficina)
        this.vigilar(oficina)
        this.sincronizarWhatsApp(oficina)
        return [200, this.paraFamilia(oficina)]
      }
      if (p === '/api/cuidado/mensaje') return method === 'POST' ? [200, this.mandar(oficina, objeto(body, maxFoto * 1.4))] : no405
      if (p === '/api/cuidado/hable') return method === 'POST' ? [200, this.hable(oficina)] : no405
      if (p === '/api/cuidado/simple') return method === 'GET' ? [200, this.paraSimple(oficina)] : no405
      if (p === '/api/cuidado/simple/responder') return method === 'POST' ? [200, this.responder(oficina, objeto(body))] : no405
      if (p === '/api/cuidado/simple/contestar') return method === 'POST' ? [200, this.contestar(oficina, objeto(body))] : no405
      if (p === '/api/cuidado/simple/uso') return method === 'POST' ? [200, this.uso(oficina, objeto(body))] : no405
      if (p === '/api/cuidado/simple/salir') {
        if (method !== 'POST') return no405
        const c = this.leer(oficina).config
        const b = objeto(body)
        return [200, { ok: !(c.activo && c.salirConCodigo) || String(b.codigo ?? '') === c.codigo }]
      }
      return no404
    })
  }

  /** Lo que ve la familia: la config (la palabra y el código, solo si están puestos), hoy, la semana y los mensajes. */
  paraFamilia(oficina: string): Obj {
    const d = this.leer(oficina)
    const hoy = this.hoy(d)
    const { palabra, codigo, ...resto } = d.config
    const semana = d.dias.filter((x) => x.dia !== hoy.dia).slice(-6)
    return {
      config: { ...resto, palabra: palabra ? true : false, codigo: codigo ? true : false },
      hoy, semana, ahora: Math.floor(this.ahora().getTime() / 1000),
      alertas: d.alertas.slice(-10).reverse(),
      whatsapp: this.whatsapp?.estado ?? 'apagado',
      mensajes: d.mensajes.slice(-10).reverse().map((m) => ({ ...m, foto: m.foto ? '/api/cuidado/foto?id=' + m.id : undefined })),
    }
  }

  paraSimple(oficina: string): Obj {
    const d = this.leer(oficina)
    const dia = this.hoy(d)
    return { activo: d.config.activo, persona: d.config.persona, tutor: d.config.tutor, codigo: d.config.activo && d.config.salirConCodigo,
      tarjetas: tarjetasAhora(d, dia, this.ahora()) }
  }

  /** Dio señales: lo que haga en la vista simple. Lo que se le avisó a la familia por eso se apaga. */
  private senal(oficina: string, dia: DiaCuidado) {
    dia.senal = this.ahora().getTime()
    this.resolver(oficina, 'manana:' + dia.dia)
  }

  private responder(oficina: string, b: Obj): Obj {
    const d = this.leer(oficina)
    const dia = this.hoy(d)
    const c = d.config
    const tipo = b.tipo, valor = b.valor
    let dice = 'Listo.'
    if (tipo === 'manana') {
      if (valor !== 'bien' && valor !== 'masomenos' && valor !== 'mal') throw new ErrorAPI(400, '«valor» es bien, masomenos o mal.')
      dia.como = { valor, cuando: this.ahora().getTime() }
      if (valor === 'bien') dice = '¡Qué bueno! Cualquier cosa, acá estoy.'
      else if (valor === 'masomenos') dice = 'Bueno. Si querés contarme algo, tocá «Hablar».'
      else {
        dice = c.tutor ? `Uy, lo siento. Le aviso a ${c.tutor} para que te llame.` : 'Uy, lo siento. Le aviso a tu familia para que te llame.'
        const ref = 'mal:' + dia.dia
        if (!dia.avisados.includes(ref)) { dia.avisados.push(ref); this.avisar(oficina, ref, `${personaDe(c)} dijo que no amaneció muy bien\nContestó «No muy bien» a la pregunta de la mañana.`) }
      }
    } else if (tipo === 'remedio') {
      const r = c.remedios.find((x) => x.id === b.id)
      if (!r) throw new ErrorAPI(404, 'Ese remedio ya no está.')
      if (valor !== 'tomado' && valor !== 'todavia') throw new ErrorAPI(400, '«valor» es tomado o todavia.')
      dia.remedios[r.id] = { estado: valor, cuando: this.ahora().getTime() }
      if (valor === 'tomado') { dice = 'Listo, anotado.'; this.resolver(oficina, `remedio:${r.id}:${dia.dia}`) }
      else dice = 'Bueno, te lo vuelvo a preguntar en un rato.'
    } else if (tipo === 'alerta') {
      const a = d.alertas.find((x) => x.id === b.id)
      if (!a) throw new ErrorAPI(404, 'Esa alerta ya no está.')
      a.visto ??= this.ahora().getTime()
      dice = `Muy bien. Si te vuelven a escribir, no contestes y avisale a ${tutorDe(c)}.`
    } else if (tipo === 'mensaje') {
      const m = d.mensajes.find((x) => x.id === b.id)
      if (!m) throw new ErrorAPI(404, 'Ese mensaje ya no está.')
      m.visto ??= this.ahora().getTime()
      dice = ''
    } else throw new ErrorAPI(400, '«tipo» es manana, remedio, alerta o mensaje.')
    this.senal(oficina, dia)
    this.guardar(d, oficina)
    return { ok: true, dice, ...this.paraSimple(oficina) }
  }

  /** Lo que contestó (hablando) a un mensaje de la familia: le vuelve como aviso. */
  private contestar(oficina: string, b: Obj): Obj {
    const d = this.leer(oficina)
    const m = d.mensajes.find((x) => x.id === b.id)
    if (!m) throw new ErrorAPI(404, 'Ese mensaje ya no está.')
    const t = typeof b.texto === 'string' ? b.texto.trim().slice(0, 1000) : ''
    if (!t) throw new ErrorAPI(400, 'Falta «texto».')
    const dia = this.hoy(d)
    m.respuesta = { texto: t, cuando: this.ahora().getTime() }
    m.visto ??= this.ahora().getTime()
    this.avisar(oficina, 'respuesta:' + m.id, `${personaDe(d.config)} te contestó\n«${t}»`)
    this.senal(oficina, dia)
    this.guardar(d, oficina)
    return { ok: true, dice: `Listo, se lo mandé a ${m.de || tutorDe(d.config)}.`, ...this.paraSimple(oficina) }
  }

  /** Le preguntó algo a la secretaría: cuenta como señal, y su charla queda anotada como suya. Lo que dijo (`texto`) se mira
   *  por estafas y no se guarda. */
  private uso(oficina: string, b: Obj): Obj {
    const d = this.leer(oficina)
    const dia = this.hoy(d)
    dia.usos += 1
    if (typeof b.sesion === 'string' && uuidValido(b.sesion)) {
      const s = b.sesion.toLowerCase()
      if (!d.sesiones.includes(s)) d.sesiones.push(s)
    }
    this.senal(oficina, dia)
    this.guardar(d, oficina)
    const motivo = d.config.activo && typeof b.texto === 'string' ? revisarEstafa(b.texto) : undefined
    const alerta = motivo ? this.alertar(oficina, { origen: 'charla', motivo }) : undefined
    return { ok: true, ...(alerta ? { alerta: true } : {}) }
  }

  private hable(oficina: string): Obj {
    const d = this.leer(oficina)
    const dia = this.hoy(d)
    dia.hablo = this.ahora().getTime()
    for (const ref of dia.avisados) this.resolver(oficina, ref)
    this.resolver(oficina, 'manana:' + dia.dia)
    for (const a of d.alertas) this.resolver(oficina, 'estafa:' + a.id)
    this.guardar(d, oficina)
    return { ok: true, ...this.paraFamilia(oficina) }
  }

  private mandar(oficina: string, b: Obj): Obj {
    const t = typeof b.texto === 'string' ? b.texto.trim().slice(0, 600) : ''
    let foto: { datos: Buffer; ext: string } | undefined
    if (typeof b.foto === 'string' && b.foto) {
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(b.foto)
      if (!m) throw new ErrorAPI(400, 'La foto tiene que ser JPEG, PNG o WebP.')
      const datos = Buffer.from(m[2]!, 'base64')
      if (datos.length > maxFoto) throw new ErrorAPI(413, 'La foto es demasiado grande.')
      foto = { datos, ext: m[1] === 'jpeg' ? 'jpg' : m[1]! }
    }
    if (!t && !foto) throw new ErrorAPI(400, 'Escribí algo o elegí una foto.')
    const d = this.leer(oficina)
    const id = randomBytes(8).toString('hex')
    if (foto) {
      fs.mkdirSync(this.d.dirFotos, { recursive: true })
      fs.writeFileSync(path.join(this.d.dirFotos, `${id}.${foto.ext}`), foto.datos)
    }
    const quitados = d.mensajes.length >= maxMensajes ? d.mensajes.slice(0, d.mensajes.length - maxMensajes + 1) : []
    for (const q of quitados) if (q.foto) { try { fs.rmSync(path.join(this.d.dirFotos, q.foto)) } catch {} }
    d.mensajes.push({ id, de: texto(b.de, 40) || d.config.tutor, texto: t, ...(foto ? { foto: `${id}.${foto.ext}` } : {}), cuando: this.ahora().getTime() })
    this.guardar(d, oficina)
    return { ok: true, id }
  }

  private async foto(method: string, q: Query): Promise<RespuestaAPI | null> {
    if (method !== 'GET') return atrapar(async () => no405)
    const id = q.id ?? ''
    if (!/^[a-f0-9]{16}$/.test(id)) return atrapar(async () => [400, { error: 'Falta «id».' }])
    let m: MensajeFamilia | undefined
    try { m = this.leer().mensajes.find((x) => x.id === id) } catch { m = undefined }
    if (!m?.foto) return atrapar(async () => [404, { error: 'Esa foto ya no está.' }])
    try {
      const datos = fs.readFileSync(path.join(this.d.dirFotos, m.foto))
      const ext = path.extname(m.foto).slice(1)
      return { status: 200, json: datos, tipo: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` }
    } catch { return atrapar(async () => [404, { error: 'Esa foto ya no está.' }]) }
  }
}

/** El módulo, para quien lo necesita (rutas-chat.ts: la instrucción y las charlas que no se listan). */
export const cuidadoDe = (s: Servicios) => s.huecos.cuidado as Cuidado | undefined

registrarModulo('cuidado', 84, (s) => {
  const cuidado = new Cuidado({
    store: s.store, avisos: s.avisos, oficina: () => s.oficinas.requerirActiva().carpeta,
    dirFotos: path.join(s.config.datosDir, 'cuidado-fotos'),
    secretaria: () => {
      const o = s.oficinas.activa()?.oficina
      const id = o?.secretaria?.agente
      return id ? o?.agentes.find((a) => a.id === id)?.nombre : undefined
    },
  })
  s.huecos.cuidado = cuidado
  s.router.registrarExtra(cuidado)
  let timer: NodeJS.Timeout | undefined
  s.alArrancar.push(() => {
    // «Revisar sus WhatsApp»: la captura mira lo que llega y avisa acá (whatsapp.ts se instala antes)
    const wa = s.huecos.whatsapp as ServicioWhatsApp | undefined
    if (wa) {
      cuidado.whatsapp = wa
      wa.alSospecha.push((x) => cuidado.sospechaWhatsApp(x))
      cuidado.sincronizarWhatsApp()
    }
    timer = setInterval(() => { try { cuidado.vigilar() } catch {} }, 60_000); timer.unref?.()
  })
  s.alCerrar.push(() => { if (timer) clearInterval(timer) })
})
