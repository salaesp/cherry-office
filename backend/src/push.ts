// Avisos push al celular (docs/plan-celular.md, fase 3): con la oficina instalada en el teléfono, avisa con el teléfono
// bloqueado cuando algo te espera (un permiso, una pregunta, te toca en un flujo, una entrega, una respuesta).
// - Web Push estándar: el navegador del celular da una suscripción (endpoint + claves) y acá se le manda el aviso cifrado
//   (RFC 8291, aes128gcm) y firmado con las claves VAPID de esta instalación (RFC 8292). Todo con node:crypto.
// - Qué avisar sale de lo mismo que mira la app (`GET /api/actividad`): cada pocos segundos, si hay suscripciones, se
//   compara con lo anterior y se manda solo lo nuevo. La primera mirada no avisa (lo que ya estaba, ya estaba).
// - Para no llenar el teléfono: lo que te necesita sale ya; lo demás espera a que la actividad se calme y sale junto. Lo de una
//   corrida de flujo va en un solo aviso (las entregas de sus pasos no suenan hasta que el flujo te necesita o termina), y un
//   resumen que cuenta («Te esperan en la Bandeja») no vuelve a sonar por pasar por 0 y volver (ver mirar, porFlujo, cambios).
// - Las claves y las suscripciones quedan en la carpeta de datos (push.json, push-suscripciones.json).
// - La app de Android no usa Web Push (Chrome no la reconoce como dueña de la dirección de Tailscale y los avisos salían
//   como de Chrome): se anota como `nativo:<id>` y espera los avisos con GET /api/push/nativo/esperar, que queda abierto
//   hasta que hay algo o pasan ~45 s (android/…/AvisosNativos.kt). El resto (no molestar, prueba, borrar) es igual.
// - Cada aviso viene armado de acá (título, texto, detalle, agente, lista, botones): la app de Android y el service worker
//   lo dibujan sin saber de qué se trata, y un botón vuelve con POST /api/push/accion {aviso, accion, texto?}, que acá se
//   traduce a lo que ya existe (permitir, marcar una entrega como vista, pedir cambios, responder una pregunta). Así un aviso
//   o un botón nuevo se agrega solo acá (bocetos/avisos-android/index.html, «Un solo formato»).
// API: GET /api/push · POST /api/push/suscribir · POST /api/push/desuscribir · POST /api/push/probar · PUT /api/push/silencio
//      GET /api/push/nativo/esperar?id=&desde=&epoca=&ms= · POST /api/push/accion
//      POST /api/push/nativo/ir {id, ruta} · GET /api/push/nativo/ir?id=&ms= (tocar un aviso con la oficina ya abierta en la app)
import { createCipheriv, createECDH, createHash, createHmac, createPrivateKey, randomBytes, sign, type ECDH, type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { EntregaClase } from './entregas.js'
import { ErrorAPI } from './errores.js'
import type { Obj } from './json.js'
import { atrapar, no404, no405, type APIHandler, type Query, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { firmaVivos, type Vivo } from './en-curso.js'

const b64u = (b: Buffer) => b.toString('base64url')
const desdeB64u = (s: string) => Buffer.from(s, 'base64url')

/** HKDF-SHA256 de un solo bloque (alcanza para 32 bytes o menos). */
function hkdf(sal: Buffer, ikm: Buffer, info: Buffer, largo: number): Buffer {
  const prk = createHmac('sha256', sal).update(ikm).digest()
  return createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, largo)
}

export type Suscripcion = { endpoint: string; p256dh: string; auth: string }

/** Cifra un aviso para una suscripción (RFC 8291, «aes128gcm»): devuelve el cuerpo listo para mandar. */
export function cifrar(texto: Buffer, sus: Suscripcion, efimera?: ECDH, sal = randomBytes(16)): Buffer {
  const uaPublica = desdeB64u(sus.p256dh)
  const auth = desdeB64u(sus.auth)
  if (uaPublica.length !== 65 || auth.length < 16) throw new Error('suscripción inválida')
  if (!efimera) { efimera = createECDH('prime256v1'); efimera.generateKeys() }
  const asPublica = efimera.getPublicKey()
  const secreto = efimera.computeSecret(uaPublica)
  const ikm = hkdf(auth, secreto, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublica, asPublica]), 32)
  const cek = hkdf(sal, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(sal, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)
  const c = createCipheriv('aes-128-gcm', cek, nonce)
  const cifrado = Buffer.concat([c.update(Buffer.concat([texto, Buffer.from([2])])), c.final(), c.getAuthTag()])
  const rs = Buffer.alloc(4)
  rs.writeUInt32BE(4096)
  return Buffer.concat([sal, rs, Buffer.from([asPublica.length]), asPublica, cifrado])
}

/** Claves VAPID de esta instalación (P-256): la pública va al navegador; con la privada se firma cada envío. */
export class ClavesVapid {
  readonly publica: Buffer
  private readonly privada: KeyObject

  constructor(d: Buffer, publica: Buffer) {
    this.publica = publica
    this.privada = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(publica.subarray(1, 33)), y: b64u(publica.subarray(33, 65)) } })
  }

  static nuevas(): { d: Buffer; publica: Buffer } {
    const e = createECDH('prime256v1')
    e.generateKeys()
    return { d: e.getPrivateKey(), publica: e.getPublicKey() }
  }

  /** `Authorization: vapid t=<jwt>, k=<clave>` para el servicio de push del endpoint. */
  autorizacion(endpoint: string, sujeto: string, ahora = Date.now()): string {
    const aud = new URL(endpoint).origin
    const cab = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
    const cuerpo = b64u(Buffer.from(JSON.stringify({ aud, exp: Math.floor(ahora / 1000) + 12 * 3600, sub: sujeto })))
    const firma = sign('sha256', Buffer.from(`${cab}.${cuerpo}`), { key: this.privada, dsaEncoding: 'ieee-p1363' })
    return `vapid t=${cab}.${cuerpo}.${b64u(firma)}, k=${b64u(this.publica)}`
  }
}

/** Un botón del aviso. `escribir`: en vez de mandar el toque solo, abre un campo para escribir (con ese texto de ayuda) y lo
 *  escrito va como `texto`. Donde no se puede escribir en el aviso (la web), ese botón abre `url`. */
export type Boton = { id: string; titulo: string; fuerte?: boolean; escribir?: string }
/** Lo que se le manda al celular, ya armado: la app y el service worker lo dibujan tal cual.
 *  `tag` identifica el aviso (y es el `aviso` de POST /api/push/accion). `permiso`/`acciones` quedan por los service workers
 *  viejos, que dibujaban sus propios botones de permiso. */
export type Mensaje = {
  titulo: string; texto: string; url: string; tag: string
  /** algo para mostrar aparte, en letra de código (el comando de un permiso) */
  detalle?: string
  agente?: { nombre: string; color?: string }
  /** varias cosas juntas: un renglón por cada una */
  lista?: { quien: string; que: string }[]
  botones?: Boton[]
  permiso?: string; acciones?: boolean
  /** de qué clase es: la app de Android lo pone en ese canal, que se filtra desde los ajustes del teléfono */
  canal?: Canal
  /** un canal más fino (los de la secretaría: `canalesSecretaria`). La app que lo conoce lo usa; la vieja sigue con `canal`. */
  canalPropio?: CanalSecretaria
  /** lo mismo que ya se avisó (mismo `tag`), cambiado: se reemplaza sin volver a sonar */
  actualiza?: boolean
  /** cuántas cosas cuenta un resumen («3 entregas para revisar»): si baja, no se vuelve a avisar. No se manda. */
  cuenta?: number
  /** la corrida de flujo de la que sale (sus avisos y las entregas de sus pasos se juntan en uno). No se manda. */
  corrida?: number
  /** es la entrega de un paso de esa corrida (no un aviso del flujo en sí). No se manda. */
  paso?: boolean
  /** es una propuesta de acción (se aprueba o se descarta; en WhatsApp se ofrece así). No se manda. */
  propuesta?: boolean
  /** es para leer (no pide nada): espera a la próxima tanda del día (`horasLeer`). No se manda. */
  paraLeer?: boolean
  /** es para la familia de quien usa la vista simple (cuidado.ts): esa vista no lo muestra. No se manda. */
  familia?: boolean
}

/** Otro canal por el que salen los mismos avisos (el chat de WhatsApp de la persona): recibe lo que suena, ya juntado, y
 *  elige qué quiere. No tiene horario de silencio propio. */
export type CanalExtra = {
  activo(): boolean
  quiere(m: Mensaje): boolean
  enviar(ms: Mensaje[]): Promise<void>
}
/** Los canales de avisos de la app de Android (AvisosNativos.kt), de más a menos urgente. */
export const canales = ['necesitan', 'entregas', 'respuestas', 'avance'] as const
export type Canal = typeof canales[number]
/** Los canales propios de la secretaría (AvisosNativos.kt): sus urgentes, sus reportes y sus propuestas. */
export const canalesSecretaria = ['sec_urgente', 'sec_reporte', 'sec_propuesta'] as const
export type CanalSecretaria = typeof canalesSecretaria[number]
/** El tag de los reportes de la secretaría: uno nuevo reemplaza al anterior en la cortina (trae lo de antes igual). */
export const tagReporte = 'secretaria-reporte'
/** El canal de cada tipo de aviso guardado o calculado (avisos.ts). */
const canalDe: Record<string, Canal> = {
  respuesta: 'respuestas', error: 'respuestas', tarea: 'avance', reunion: 'necesitan', flujo: 'necesitan',
  skill: 'avance', propuestas: 'avance', pendiente: 'avance', cuidado: 'necesitan',
}
/** Lo que hace falta además de la actividad para armar avisos de a uno. */
export type Extras = { entregas?: Obj[]; preguntas?: Obj[]; color?: (id: string) => string | undefined; secretaria?: AvisosSecretaria
  /** los cambios en la oficina sin aprobar de /api/charlas/pendientes (uno por charla, con su `session`) */
  cambios?: Obj[]
  /** charlas que ya sonaron como «te respondió» hace poco: lo que esa respuesta dejó para contestar no suena otra vez */
  respondidas?: Iterable<string>
  /** el uso del plan de Claude (GET /api/uso-claude): si una ventana llegó al límite, cuándo vuelve */
  uso?: Obj
  /** para decir la hora en que vuelve (por defecto, ahora) */
  ahora?: Date }

const diasSemana = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
/** «a las 15:40», «mañana a las 9:05» o «el jueves a las 9:05», en la hora de la compu de la oficina. */
export function cuandoVuelve(t: Date, ahora: Date): string {
  const h = `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`
  const dia = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const dias = Math.round((dia(t) - dia(ahora)) / 86_400_000)
  return dias <= 0 ? `a las ${h}` : dias === 1 ? `mañana a las ${h}` : `el ${diasSemana[t.getDay()]} a las ${h}`
}

/** El aviso de que se llegó al límite del plan de Claude: uno por ventana (la clave lleva cuándo se reinicia). */
export function avisosLimite(uso: Obj | undefined, ahora: Date): [string, Omit<Mensaje, 'tag'> & { tag: string }][] {
  const out: [string, Omit<Mensaje, 'tag'> & { tag: string }][] = []
  const ventanas: [string, string][] = [['cinco_horas', 'de las 5 horas'], ['semana', 'semanal'], ['semana_opus', 'semanal de Opus']]
  for (const [k, cual] of ventanas) {
    const v = uso && typeof uso[k] === 'object' && uso[k] !== null ? uso[k] as Obj : undefined
    if (!v || !(v.estado === 'limite' || (typeof v.pct === 'number' && v.pct >= 100))) continue
    const reinicia = typeof v.reinicia === 'string' ? new Date(v.reinicia) : undefined
    const vale = reinicia && !Number.isNaN(reinicia.getTime()) && reinicia.getTime() > ahora.getTime() ? reinicia : undefined
    out.push([`limite:${k}:${vale ? vale.toISOString() : ''}`, {
      titulo: 'Llegaste al límite de Claude',
      texto: vale ? `Se llenó el uso ${cual}. Los agentes vuelven a trabajar ${cuandoVuelve(vale, ahora)}.` : `Se llenó el uso ${cual}: los agentes no pueden trabajar hasta que se reinicie.`,
      url: '/?movil=1#/bandeja/hoy', tag: `limite-${k}`, canal: 'avance',
    }])
  }
  return out
}
/** Lo de la secretaría que cambia sus avisos (GET /api/secretaria/avisos): quién la atiende, si sus propuestas esperan al
 *  reporte y las entregas de reportes que no suenan (solo de fuentes «Sin aviso»). */
export type AvisosSecretaria = { agente: string | null; propuestas: string; silenciosas: number[]
  /** las horas del reporte (HH:MM): lo para leer sale a esas horas */
  horas?: string[]
  /** cuántas propuestas suyas suenan por día (0: sin tope); pasado eso esperan a la tanda de lo para leer */
  tope?: number
  /** el buen día se ve también en Hablar: su aviso abre la charla (y la isla lleva ahí) */
  enHablar?: boolean }

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>

type Guardada = Suscripcion & { nombre: string; creada: number; silencio?: { desde: number; hasta: number } }

/** Prefijo del endpoint de la app de Android (no es una URL: no hay servicio de push en el medio). */
export const NATIVO = 'nativo:'
const idNativo = (x: unknown) => typeof x === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(x) ? x : undefined
/** Lo que se guarda para un teléfono con la app mientras no lo viene a buscar (se pierde al reiniciar la oficina). */
type Cola = { mensajes: { n: number; ts: number; m: Mensaje }[]; esperando: Set<() => void> }
const maxCola = 20
const vidaCola = 24 * 3600_000
/** cuánto se recuerda la cuenta de un resumen después de que desaparece */
const recuerdoMs = 30 * 60_000
/** cuánto se retiene como mucho la entrega de un paso de un flujo que sigue andando */
const retenerMs = 30 * 60_000

/** cuánto vale la última señal de la app en uso (POST /api/push/presencia): mientras tanto el celular no suena */
export const presenciaMs = 2 * 60_000
/** a qué horas sale lo para leer si la secretaría no dice las de su reporte (tres veces por día rinde más que de a uno) */
export const horasLeerDefault = ['09:00', '13:00', '19:00']
/** ¿Pasó alguna de esas horas (HH:MM, hora local) entre `desde` (sin incluir) y `hasta`? */
export function pasoHora(desde: number, hasta: number, horas: string[]): boolean {
  if (hasta <= desde) return false
  const dia = new Date(desde)
  dia.setHours(0, 0, 0, 0)
  for (let d = dia.getTime(); d <= hasta; d = new Date(new Date(d).setDate(new Date(d).getDate() + 1)).getTime()) {
    for (const h of horas) {
      const m = minutos(h)
      if (m === undefined) continue
      const t = new Date(d)
      t.setHours(Math.floor(m / 60), m % 60, 0, 0)
      if (t.getTime() > desde && t.getTime() <= hasta) return true
    }
  }
  return false
}

const hhmm = (h: number) => `${String(Math.floor(h / 60)).padStart(2, '0')}:${String(h % 60).padStart(2, '0')}`
const minutos = (s: unknown): number | undefined => {
  const m = typeof s === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(s) : null
  if (!m || +m[1]! > 23 || +m[2]! > 59) return undefined
  return +m[1]! * 60 + +m[2]!
}
/** ¿Está en su horario de no molestar? (puede cruzar la medianoche: 23:00 → 08:00) */
export function enSilencio(s: { desde: number; hasta: number } | undefined, ahora: Date): boolean {
  if (!s || s.desde === s.hasta) return false
  const m = ahora.getHours() * 60 + ahora.getMinutes()
  return s.desde < s.hasta ? m >= s.desde && m < s.hasta : m >= s.desde || m < s.hasta
}

/** Juntar varias cosas (paso 4): si ahora estás en un evento con hora del calendario (de los que guardó la secretaría en
 *  la agenda), hasta cuándo (ms). Lo que no es de hoy, los de todo el día y los ya terminados no cuentan. */
export function reunionAhora(agenda: Obj | undefined, ahora: Date): number | undefined {
  const pad = (n: number) => String(n).padStart(2, '0')
  const hoy = `${ahora.getFullYear()}-${pad(ahora.getMonth() + 1)}-${pad(ahora.getDate())}`
  const m = ahora.getHours() * 60 + ahora.getMinutes()
  let hasta: number | undefined
  for (const e of (Array.isArray(agenda?.eventos) ? agenda.eventos : []) as Obj[]) {
    if (e.dia !== hoy) continue
    const d = minutos(e.hora), h = minutos(e.hasta)
    if (d === undefined || h === undefined || h <= d || m < d || m >= h) continue
    const fin = new Date(ahora); fin.setHours(Math.floor(h / 60), h % 60, 0, 0)
    hasta = Math.max(hasta ?? 0, fin.getTime())
  }
  return hasta
}

const corridaDe = (x: unknown): number | undefined => typeof x === 'string' && /^\d+$/.test(x) ? Number(x) : typeof x === 'number' && Number.isInteger(x) ? x : undefined

/** Actividad (lo que devuelve /api/actividad) → lo que merece aviso, con una clave estable para no repetirlo. */
export function queAvisar(act: Obj, nombre: (id: string) => string, ex: Extras = {}): Map<string, Mensaje> {
  const out = new Map<string, Mensaje>()
  const base = '/?movil=1#'
  const agente = (id: string) => id ? { nombre: nombre(id), ...(ex.color?.(id) ? { color: ex.color(id) } : {}) } : undefined
  for (const a of (Array.isArray(act.avisos) ? act.avisos : []) as Obj[]) {
    const id = String(a.id ?? ''), tipo = String(a.tipo ?? ''), ag = String(a.agente ?? ''), texto = String(a.texto ?? '').slice(0, 300)
    const quien = ag ? nombre(ag) : 'Un agente'
    let m: Omit<Mensaje, 'tag'> | undefined
    // «te respondió» trae lo que entregó esa charla (esas entregas no suenan aparte): se contesta o se marca leída desde el aviso
    // la charla que respondió, como hilo: con «Hablar en hilos» se abre en Hablar; si no, la interfaz lleva a su charla (nav.js)
    if (tipo === 'respuesta') m = { titulo: `${quien} te respondió`, texto, url: ag && a.ref ? `${base}/hablar/hilo/${encodeURIComponent(ag)}/${encodeURIComponent(String(a.ref))}` : `${base}/equipo/${encodeURIComponent(ag)}`,
      ...(ag && a.ref ? { botones: [{ id: 'leida', titulo: 'Marcar como leída' }, { id: 'contestar', titulo: 'Contestar', escribir: 'Tu respuesta' }] } : {}) }
    else if (tipo === 'error') m = { titulo: `${quien} no pudo responder`, texto, url: `${base}/equipo/${encodeURIComponent(ag)}` }
    else if (tipo === 'tarea') m = { titulo: `${quien} terminó una tarea`, texto, url: `${base}/trabajo/tareas` }
    else if (tipo === 'reunion') m = { titulo: 'Una reunión te espera', texto, url: `${base}/reuniones/${encodeURIComponent(String(a.ref ?? ''))}` }
    else if (tipo === 'flujo') m = { titulo: /terminó$/.test(texto) ? 'Terminó un flujo' : 'Te toca en un flujo', texto, url: `${base}/bandeja/hoy` }
    else if (tipo === 'skill') m = { titulo: `${quien} propone una skill`, texto, url: `${base}/bandeja/hoy` }
    else if (tipo === 'propuestas' || tipo === 'pendiente') m = { titulo: 'Pendientes para vos', texto, url: `${base}/bandeja/hoy` }
    // lo de la persona que cuida la familia (cuidado.ts): la primera línea es el título; no va a su propia vista simple
    else if (tipo === 'cuidado') { const [t, ...r] = texto.split('\n'); m = { titulo: t ?? 'Cuidado', texto: r.join(' '), url: `${base}/bandeja/hoy`, familia: true } }
    // «espera» (entre agentes) no se avisa al celular: no te toca a vos
    // un aviso calculado que cuenta («Hay 3 propuestas…») lleva la cuenta, para no volver a sonar cuando baja
    const n = tipo === 'propuestas' ? /\d+/.exec(texto) : null
    const corrida = tipo === 'flujo' ? corridaDe(a.ref) ?? corridaDe(id.replace(/^flujo:/, '')) : undefined
    if (m) out.set(`aviso:${id}:${texto}`, { ...m, tag: `aviso-${id}`, canal: canalDe[tipo] ?? 'avance', ...(n ? { cuenta: Number(n[0]) } : {}),
      ...(ag ? { agente: agente(ag) } : {}), ...(corrida !== undefined ? { corrida } : {}) })
  }
  for (const p of (Array.isArray(act.permisos) ? act.permisos : []) as Obj[]) {
    const id = String(p.id ?? '')
    if (!id) continue
    const ag = String(p.agente ?? '')
    const str = (x: unknown) => typeof x === 'string' ? x.trim() : ''
    const detalle = str(p.detalle).slice(0, 300)
    // en palabras lo que quiere hacer; el comando o la ruta, aparte
    const texto = (str(p.descripcion) || str(p.herramienta)).slice(0, 300)
    out.set(`permiso:${id}`, { titulo: `${ag ? nombre(ag) : 'Un agente'} necesita tu permiso`, texto, ...(detalle ? { detalle } : {}),
      url: `${base}/bandeja/hoy`, tag: `permiso-${id}`, canal: 'necesitan', ...(ag ? { agente: agente(ag) } : {}),
      botones: [{ id: 'una_vez', titulo: 'Una vez', fuerte: true }, { id: 'siempre', titulo: 'Siempre' }, { id: 'rechazar', titulo: 'No' }],
      permiso: id, acciones: true })
  }
  // preguntas con opciones, de a una: se contestan desde el aviso
  const preguntas = (ex.preguntas ?? []).filter((t) => t.tipo === 'pregunta' && t.estado === 'abierta')
  for (const t of preguntas) {
    const ag = String(t.agente ?? ''), ops = (Array.isArray(t.opciones) ? t.opciones : []) as Obj[]
    // hasta tres botones (lo que deja Android); con más opciones, las primeras dos y el resto tocando el aviso
    const visibles = ops.length <= 3 ? ops : ops.slice(0, 2)
    // si queda lugar, «Contestar» escribiendo (como en la app: le llega en esa charla)
    const contestar: Boton[] = visibles.length < 3 && typeof t.session === 'string' && t.session && ag ? [{ id: 'contestar', titulo: 'Contestar', escribir: 'Tu respuesta' }] : []
    out.set(`pregunta:${t.id}`, { titulo: `${ag ? nombre(ag) : 'Un agente'} te pregunta`, texto: String(t.texto ?? '').slice(0, 300),
      url: ag ? (typeof t.session === 'string' && t.session ? `${base}/hablar/hilo/${encodeURIComponent(ag)}/${encodeURIComponent(t.session)}` : `${base}/equipo/${encodeURIComponent(ag)}`) : `${base}/bandeja/hoy`, tag: `pregunta-${t.id}`, canal: 'necesitan', ...(ag ? { agente: agente(ag) } : {}),
      botones: [...visibles.map((o, i) => ({ id: `opcion-${i}`, titulo: String(o.texto ?? '').slice(0, 40) })), ...contestar] })
  }
  // lo que dejó una respuesta que ya avisa «X te respondió» (una tarjeta, un cambio para aprobar) no vuelve a sonar como
  // «Te esperan en la Bandeja»: es la misma charla y la respuesta ya lo cuenta («Te dejé la tarjeta para…»)
  const respondidas = new Set([...(ex.respondidas ?? []),
    ...((Array.isArray(act.avisos) ? act.avisos : []) as Obj[]).filter((a) => a.tipo === 'respuesta' && a.ref).map((a) => String(a.ref))])
  const deRespondidas = (x: Obj) => typeof x.session === 'string' && respondidas.has(x.session)
  const cubiertas = (ex.preguntas ?? []).filter((t) => !(t.tipo === 'pregunta' && t.estado === 'abierta') && deRespondidas(t)).length
    + (ex.cambios ?? []).filter(deRespondidas).length
  const esperan = (Number(act.teEsperan) || 0) - preguntas.length - cubiertas
  if (esperan > 0) out.set(`esperan:${esperan}`, { titulo: 'Te esperan en la Bandeja', texto: esperan === 1 ? 'Una pregunta o propuesta para contestar.' : `${esperan} preguntas o propuestas para contestar.`, url: `${base}/bandeja/hoy`, tag: 'esperan', canal: 'necesitan', cuenta: esperan })
  // entregas de a una: el principio, «Marcar como visto» y «Contestar» escribiendo (en su charla, como en la app); con
  // archivos o si es un paso de flujo, «Pedir cambios» (una versión nueva). Como en la Bandeja (EntregaClase): lo de una
  // charla no suena aparte (lo trae «te respondió»), y lo que es para leer va al canal sin sonido y no se cuenta
  const clase = (e: Obj) => EntregaClase.de(String(e.origen ?? ''), String(e.titulo ?? ''))
  const lista = (ex.entregas ?? []).filter((e) => e.estado === 'sin_revisar' && clase(e) !== 'charla')
  const sec = ex.secretaria
  // una corrida que dejó una propuesta suele cerrar con un informe que la repite («dejé la propuesta #24…»): suena la propuesta, que es la que se contesta
  const sidsConPropuesta = new Set(lista.filter((e) => e.origen === 'propuesta' && e.sid).map((e) => String(e.sid)))
  for (const e of lista) {
    if (e.origen !== 'propuesta' && e.sid && sidsConPropuesta.has(String(e.sid))) continue
    const ag = String(e.agente ?? ''), ref = String(e.ref ?? '')
    // lo de la secretaría: su urgente (secretaria:<n>), su reporte (secretaria:r<n>), su resumen de la mañana
    // (secretaria:m<n>), el aviso de antes de un evento (secretaria:a<n>) y sus propuestas. El resumen y el aviso de
    // antes salen a su hora, como el reporte: no esperan a la tanda de lo para leer
    const urgente = e.origen === 'secretaria' && /^secretaria:\d+$/.test(ref)
    const reporte = e.origen === 'secretaria' && /^secretaria:r\d+$/.test(ref)
    const aSuHora = e.origen === 'secretaria' && /^secretaria:[ma]\d+$/.test(ref)
    // el buen día, con «Buen día también en Hablar» prendido, abre Hablar: ahí está, con sus botones
    const aHablar = !!sec?.enHablar && e.origen === 'secretaria' && /^secretaria:m\d+$/.test(ref)
    const propuesta = e.origen === 'propuesta' && !!sec?.agente && ag === sec.agente
    if (propuesta && sec?.propuestas === 'reporte') continue   // la ves en el reporte
    if (reporte && sec?.silenciosas.includes(Number(e.id))) continue   // solo de fuentes «Sin aviso»
    // la entrega de un paso de flujo lleva en ref el id de la ejecución: flujo:<corrida>:<paso>:<intento>
    const paso = /^flujo:(\d+):/.exec(ref)
    const soloTexto = !(Array.isArray(e.archivos) && e.archivos.length) && !paso && !!ag && typeof e.sid === 'string' && !!e.sid
    const botones: Boton[] = urgente
      ? [{ id: 'no_urgente', titulo: 'No era urgente' }, { id: 'visto', titulo: 'Marcar como visto' }]
      : [{ id: 'visto', titulo: 'Marcar como visto' }, soloTexto ? { id: 'contestar', titulo: 'Contestar', escribir: 'Tu respuesta' }
        : { id: 'cambios', titulo: 'Pedir cambios', escribir: '¿Qué cambiarías?' }]
    const canalPropio: CanalSecretaria | undefined = urgente ? 'sec_urgente' : reporte || aSuHora ? 'sec_reporte' : propuesta ? 'sec_propuesta' : undefined
    out.set(`entrega:${e.id}`, {
      ...(paso ? { corrida: Number(paso[1]), paso: true } : {}), ...(e.origen === 'propuesta' ? { propuesta: true } : {}), titulo: urgente || reporte || aSuHora ? String(e.titulo ?? 'Reporte de la secretaría').slice(0, 100) : `${ag ? nombre(ag) : 'La oficina'} dejó «${String(e.titulo ?? 'una entrega').slice(0, 80)}»`,
      texto: String(e.resumen ?? '').slice(0, 300), url: aHablar ? `${base}/hablar` : `${base}/bandeja/hoy`, tag: reporte ? tagReporte : `entrega-${e.id}`,
      // lo urgente de la secretaría sale ya, como un permiso (no espera a que se calme la actividad)
      canal: urgente ? 'necesitan' : clase(e) === 'piden' ? 'entregas' : 'avance', ...(canalPropio ? { canalPropio } : {}),
      // lo que es para leer (no un reporte, que tiene su hora, ni un paso de flujo, que va con su flujo) espera a la tanda
      ...(clase(e) === 'leer' && !reporte && !aSuHora && !paso ? { paraLeer: true } : {}),
      ...(ag ? { agente: agente(ag) } : {}), botones })
  }
  // las que no vinieron de a una y esperan tu decisión (las para leer no suman, como el número de la Bandeja)
  const entregas = (Number(act.entregasPiden) || 0) - lista.filter((e) => clase(e) === 'piden').length
  if (entregas > 0) out.set(`entregas:${entregas}`, { titulo: entregas === 1 ? 'Una entrega te espera' : `${entregas} entregas te esperan`, texto: 'Tocá para verla en la Bandeja.', url: `${base}/bandeja/hoy`, tag: 'entregas', canal: 'entregas', cuenta: entregas })
  for (const [k, m] of avisosLimite(ex.uso, ex.ahora ?? new Date())) out.set(k, m)
  return out
}

export class AvisosPush {
  private claves?: ClavesVapid
  private subs: Guardada[] = []
  private visto?: Map<string, Mensaje>
  private timer?: NodeJS.Timeout
  private timerVivos?: NodeJS.Timeout
  private mirando = false
  private colas = new Map<string, Cola>()
  private seq = 0
  /** la última cuenta de cada resumen que cuenta y cuándo se vio: si vuelve después de pasar por 0, no suena de nuevo */
  private recuerdo = new Map<string, { cuenta: number; ts: number }>()
  /** el último uso del plan de Claude que se miró y cuándo (para el aviso del límite) */
  private uso?: Obj
  private usoLeido = 0
  /** lo nuevo que espera a que se calme la actividad para salir junto (por tag: lo más nuevo de cada uno) */
  private tanda = new Map<string, Mensaje>()
  /** charlas que sonaron como «te respondió» y cuándo se vio el aviso por última vez (ver queAvisar, respondidas) */
  private respondidas = new Map<string, number>()
  private tandaDesde = 0
  private tandaUltimo = 0
  /** entregas de pasos de flujos que siguen andando: se guardan hasta que el flujo te necesite o termine */
  private retenidas = new Map<number, Map<string, { m: Mensaje; ts: number }>>()
  /** lo para leer que espera la próxima tanda del día (por tag) y hasta cuándo se miró si tocaba */
  private leer = new Map<string, Mensaje>()
  private leerMirado = 0
  /** las horas de las tandas de lo para leer (las del reporte de la secretaría, si hay) */
  private horasLeer: string[] = horasLeerDefault
  /** cuántas propuestas de la secretaría suenan por día (0: sin tope) y las que ya sonaron hoy (por tag) */
  private tope = 0
  private sonaronHoy = { dia: '', tags: new Set<string>() }
  /** lo que llegó a cada teléfono durante su no molestar: sale junto al terminar (por endpoint, por tag) */
  private enSilencioGuardado = new Map<string, Map<string, Mensaje>>()
  /** Juntar varias cosas (Ajustes › Secretaría, paso 4): mientras dura la reunión del calendario que tenés ahora, lo que
   *  llega se guarda como en el no molestar y sale junto al terminar. Se mira cada minuto. */
  private reunionHasta = 0
  private reunionMirada = 0
  /** la última vez que la app dijo que la estás usando (cualquier pantalla: compu o celular) */
  private presencia = 0
  /** Lo que está pasando ahora (en-curso.ts) y su versión: la app de Android lo muestra como Live Updates. */
  private vivos: Vivo[] = []
  private vivosFirma = '[]'
  private vivosN = 0
  /** Cambia en cada arranque: si la app trae otra, su `desde` es de antes y no vale. */
  readonly epoca = randomBytes(6).toString('base64url')
  /** Sujeto del JWT (lo piden los servicios de push, Apple incluido: tiene que ser mailto: o https:). Es el del proyecto, no
   *  el de la persona; HQ_PUSH_SUJETO lo cambia. */
  sujeto = 'https://github.com/salaesp/cherry-office'
  /** Canales que reciben los mismos avisos (WhatsApp): con alguno activo se mira la actividad aunque no haya teléfonos. */
  readonly canalesExtra: CanalExtra[] = []
  private hayExtras() { return this.canalesExtra.some((c) => { try { return c.activo() } catch { return false } }) }

  constructor(private readonly op: {
    dir: string
    router: () => APIHandler
    nombre: (id: string) => string
    /** color del agente (el de su ropa), para la cara en el aviso */
    color?: (id: string) => string | undefined
    log?: { info(m: string): void; error(m: string): void }
    fetch?: Fetch
    cadaMs?: number
    /** cada cuánto se mira lo que está pasando ahora (default 3 s) */
    vivosMs?: number
    /** cuánto sin novedades antes de mandar lo que no es urgente (default 40 s) */
    calmaMs?: number
    /** lo más que espera lo que no es urgente aunque siga llegando algo (default 2 min) */
    maxEsperaMs?: number
    reloj?: () => number
  }) {
    this.subs = this.leerSubs()
  }

  clavePublica(): string { return b64u(this.vapid().publica) }
  suscripciones(): { endpoint: string; nombre: string; creada: number; silencio?: { desde: string; hasta: string } }[] {
    return this.subs.map((s) => ({ endpoint: s.endpoint, nombre: s.nombre, creada: s.creada, ...(s.silencio ? { silencio: { desde: hhmm(s.silencio.desde), hasta: hhmm(s.silencio.hasta) } } : {}) }))
  }

  suscribir(b: Obj): Obj {
    const nativo = b.nativo && typeof b.nativo === 'object' ? idNativo((b.nativo as Obj).id) : undefined
    if (b.nativo !== undefined && !nativo) throw new ErrorAPI(400, 'El id de la app no es válido.')
    if (nativo) return this.anotar(NATIVO + nativo, '', '', b.nombre)
    const s = (b.suscripcion && typeof b.suscripcion === 'object' ? b.suscripcion : {}) as Obj
    const keys = (s.keys && typeof s.keys === 'object' ? s.keys : {}) as Obj
    const endpoint = typeof s.endpoint === 'string' ? s.endpoint : ''
    let url: URL
    try { url = new URL(endpoint) } catch { throw new ErrorAPI(400, 'Falta la suscripción del navegador (endpoint).') }
    if (url.protocol !== 'https:') throw new ErrorAPI(400, 'El endpoint de push tiene que ser https.')
    const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh : '', auth = typeof keys.auth === 'string' ? keys.auth : ''
    if (desdeB64u(p256dh).length !== 65 || desdeB64u(auth).length < 16) throw new ErrorAPI(400, 'Las claves de la suscripción no son válidas.')
    return this.anotar(endpoint, p256dh, auth, b.nombre)
  }

  private anotar(endpoint: string, p256dh: string, auth: string, nombreDado: unknown): Obj {
    const nombre = typeof nombreDado === 'string' && nombreDado.trim() ? nombreDado.trim().slice(0, 60) : 'Celular'
    const previa = this.subs.find((x) => x.endpoint === endpoint)
    this.subs = this.subs.filter((x) => x.endpoint !== endpoint)
    this.subs.push({ endpoint, p256dh, auth, nombre, creada: previa?.creada ?? Date.now(), ...(previa?.silencio ? { silencio: previa.silencio } : {}) })
    this.guardarSubs()
    this.vigilar()
    return { ok: true }
  }

  desuscribir(endpoint: unknown): Obj {
    const antes = this.subs.length
    this.subs = this.subs.filter((x) => x.endpoint !== endpoint)
    if (this.subs.length !== antes) this.guardarSubs()
    // la app que estaba esperando se entera ya de que la borraron (le toca un 404) y deja de buscar
    if (typeof endpoint === 'string' && endpoint.startsWith(NATIVO)) this.despertar(endpoint.slice(NATIVO.length), true)
    if (!this.subs.length && !this.hayExtras()) this.parar()
    return { ok: true }
  }

  silencio(b: Obj): Obj {
    const s = this.subs.find((x) => x.endpoint === b.endpoint)
    if (!s) throw new ErrorAPI(404, 'Este teléfono no está anotado para avisos.')
    if (b.desde === null || b.desde === undefined) delete s.silencio
    else {
      const desde = minutos(b.desde), hasta = minutos(b.hasta)
      if (desde === undefined || hasta === undefined) throw new ErrorAPI(400, '«desde» y «hasta» van como HH:MM.')
      s.silencio = { desde, hasta }
    }
    this.guardarSubs()
    return { ok: true }
  }

  async probar(endpoint: unknown): Promise<Obj> {
    const s = this.subs.find((x) => x.endpoint === endpoint)
    if (!s) throw new ErrorAPI(404, 'Este teléfono no está anotado para avisos.')
    const r = await this.enviar(s, { titulo: 'Avisos prendidos', texto: 'Así te va a avisar la Oficina cuando algo te espere.', url: '/?movil=1#/bandeja/hoy', tag: 'prueba', canal: 'necesitan' })
    if (r !== true) throw new ErrorAPI(502, `El servicio de avisos del teléfono no lo aceptó (${r}).`)
    return { ok: true }
  }

  /** Un aviso suelto a todos los teléfonos, ya (lo pidió la persona, por ejemplo «Mandar al celu» del charm): no espera tanda
   *  ni mira el no molestar. Devuelve a cuántos llegó. */
  async mandarATodos(m: Mensaje): Promise<number> {
    let n = 0
    for (const s of [...this.subs]) {
      try { if ((await this.enviar(s, m)) === true) n++ } catch (e) { this.op.log?.error(`push: ${e instanceof Error ? e.message : e}`) }
    }
    return n
  }

  /** La app avisa que la estás usando (a la vista y con algo tocado hace poco): mientras dure, el celular no suena. */
  anotarPresencia(): Obj {
    this.presencia = this.op.reloj?.() ?? Date.now()
    return { ok: true }
  }
  presente(ahora = this.op.reloj?.() ?? Date.now()): boolean { return ahora - this.presencia < presenciaMs }

  /** Arranca a mirar la actividad si hay a quién avisar. */
  vigilar() {
    if (this.timer || (!this.subs.length && !this.hayExtras())) return
    this.timer = setInterval(() => void this.mirar(), this.op.cadaMs ?? 8000)
    this.timer.unref?.()
    // lo que está pasando ahora (las Live Updates) va aparte y más seguido: es una foto barata y no suena
    this.timerVivos = setInterval(() => void this.mirarVivos(), this.op.vivosMs ?? 3000)
    this.timerVivos.unref?.()
    void this.mirar()
  }

  parar() {
    if (this.timer) clearInterval(this.timer)
    if (this.timerVivos) clearInterval(this.timerVivos)
    this.timer = undefined
    this.timerVivos = undefined
    this.visto = undefined
    this.tanda.clear()
    this.retenidas.clear()
    this.leer.clear()
    this.enSilencioGuardado.clear()
  }

  /**
   * Una mirada: lo nuevo desde la anterior se junta en una tanda. Lo que te necesita (permisos, preguntas, un flujo que espera)
   * sale ya, y se lleva con él lo que estaba juntado; lo demás espera a que la actividad se calme (`calmaMs` sin novedades, o
   * `maxEsperaMs` como mucho), así una ráfaga de un flujo llega como uno o dos avisos y no como diez. Cada suscripción lo recibe
   * salvo en su horario de no molestar. Devuelve cuántas novedades vio (no cuántos avisos mandó).
   */
  async mirar(): Promise<number> {
    if (this.mirando || (!this.subs.length && !this.hayExtras())) return 0
    this.mirando = true
    try {
      const r = await this.op.router().handle('GET', '/api/actividad', {})
      if (r.status !== 200) return 0
      const act = JSON.parse(r.json.toString('utf8')) as Obj
      const ahora = this.op.reloj?.() ?? Date.now()
      // las charlas que avisaron «te respondió»: se recuerdan un día, así lo que dejaron no suena cuando abrís la charla
      for (const a of (Array.isArray(act.avisos) ? act.avisos : []) as Obj[]) if (a.tipo === 'respuesta' && a.ref) this.respondidas.set(String(a.ref), ahora)
      for (const [sid, ts] of this.respondidas) if (ahora - ts > vidaCola) this.respondidas.delete(sid)
      const items = queAvisar(act, this.op.nombre, { ...(await this.extras(act)), color: this.op.color, respondidas: this.respondidas.keys() })
      const antes = this.visto
      this.visto = items
      const nuevos = antes ? cambios(antes, items, this.recuerdo, ahora) : []
      this.recordar(items, ahora)
      if (!antes) return 0
      for (const m of nuevos) {
        const previo = this.tanda.get(m.tag)
        // si lo juntado iba a sonar, lo cambiado también suena
        this.tanda.set(m.tag, previo && !previo.actualiza ? { ...m, actualiza: undefined } : m)
        if (this.tanda.size === 1 && !previo) this.tandaDesde = ahora
        this.tandaUltimo = ahora
      }
      const urgente = nuevos.some((m) => !m.actualiza && m.canal === 'necesitan')
      const calmo = this.tanda.size > 0 && (ahora - this.tandaUltimo >= (this.op.calmaMs ?? 40_000) || ahora - this.tandaDesde >= (this.op.maxEsperaMs ?? 120_000))
      // las retenidas de un flujo que ya no anda (o que esperan hace mucho) salen solas
      const sueltas = this.soltarRetenidas(act, items, ahora)
      const vigentes = new Set([...items.values()].map((m) => m.tag))
      let armado: Mensaje[] = []
      if (urgente || calmo || sueltas.length) {
        const juntado = urgente || calmo ? [...this.tanda.values()] : []
        if (urgente || calmo) this.tanda.clear()
        // lo que se resolvió mientras esperaba (una entrega ya vista, un permiso ya contestado) no se manda
        armado = this.porFlujo([...juntado.filter((m) => vigentes.has(m.tag)), ...sueltas], act, ahora)
      }
      // pasado el tope del día, las propuestas de la secretaría que no son urgentes esperan a la tanda, como lo para leer
      this.toparPropuestas(armado, ahora)
      // lo para leer no suena solo: espera a la próxima hora de tanda (las del reporte) y sale junto, si sigue sin ver
      const ya: Mensaje[] = []
      for (const m of armado) {
        if (!m.paraLeer) { ya.push(m); continue }
        const previo = this.leer.get(m.tag)
        this.leer.set(m.tag, previo && !previo.actualiza ? { ...m, actualiza: undefined } : m)
      }
      for (const tag of [...this.leer.keys()]) if (!vigentes.has(tag)) this.leer.delete(tag)
      if (this.leer.size && pasoHora(this.leerMirado || ahora, ahora, this.horasLeer)) { ya.push(...this.leer.values()); this.leer.clear() }
      this.leerMirado = ahora
      await this.repartir(ya, vigentes, ahora)
      return nuevos.length
    } catch (e) {
      this.op.log?.error(`push: ${e instanceof Error ? e.message : e}`)
      return 0
    } finally {
      this.mirando = false
    }
  }

  /** Lo que está pasando ahora (GET /api/en-curso): si cambió, despierta a las apps de Android que esperan, que lo reciben
   *  entero en `vivos`. Solo para la app nativa: no suena, no pasa por el no molestar ni por WhatsApp. */
  private mirandoVivos = false
  async mirarVivos() {
    if (this.mirandoVivos || !this.subs.some((x) => x.endpoint.startsWith(NATIVO))) return
    this.mirandoVivos = true
    try {
      const r = await this.op.router().handle('GET', '/api/en-curso', {})
      if (r.status !== 200) return
      const vs = ((JSON.parse(r.json.toString('utf8')) as Obj).vivos ?? []) as Vivo[]
      const firma = firmaVivos(vs)
      if (firma === this.vivosFirma) return
      this.vivos = vs
      this.vivosFirma = firma
      this.vivosN++
      for (const id of this.colas.keys()) this.despertar(id)
    } catch (e) {
      this.op.log?.error(`push: en curso: ${e instanceof Error ? e.message : e}`)
    } finally {
      this.mirandoVivos = false
    }
  }

  /** La versión de lo que está pasando ahora: la app la manda de vuelta y recibe `vivos` cuando cambia. */
  versionVivos() { return `${this.epoca}.${this.vivosN}` }

  /** El tope de preguntas por día (Ajustes › Secretaría, docs/plan-proactiva.md, etapa 5): las propuestas de la secretaría
   *  (canal `sec_propuesta`) suenan hasta `tope` por día local; las siguientes pasan a lo para leer. Lo cambiado de una que
   *  ya sonó no cuenta de nuevo. */
  private toparPropuestas(armado: Mensaje[], ahora: number) {
    const d = new Date(ahora)
    const dia = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
    if (this.sonaronHoy.dia !== dia) this.sonaronHoy = { dia, tags: new Set() }
    for (const m of armado) {
      if (m.canalPropio !== 'sec_propuesta' || m.actualiza || this.sonaronHoy.tags.has(m.tag)) continue
      if (this.tope > 0 && this.sonaronHoy.tags.size >= this.tope) m.paraLeer = true
      else this.sonaronHoy.tags.add(m.tag)
    }
  }

  /**
   * Manda lo que toca a cada teléfono. En su no molestar se guarda (no se pierde) y sale junto al terminar, si sigue
   * pendiente. Con la app en uso (`presente`) no suena nada: lo ves ahí. Más de tres cosas van en un solo aviso.
   */
  private async repartir(lista: Mensaje[], vigentes: Set<string>, ahora: number) {
    const presente = this.presente(ahora), fecha = new Date(ahora)
    const juntar = (en: Map<string, Mensaje>, m: Mensaje) => {
      const previo = en.get(m.tag)
      en.set(m.tag, previo && !previo.actualiza ? { ...m, actualiza: undefined } : m)
    }
    for (const s of [...this.subs]) {
      const guardado = this.enSilencioGuardado.get(s.endpoint)
      if (enSilencio(s.silencio, fecha) || this.reunionHasta > ahora) {
        if (!lista.length) continue
        const g = guardado ?? new Map<string, Mensaje>()
        for (const m of lista) juntar(g, m)
        this.enSilencioGuardado.set(s.endpoint, g)
        continue
      }
      const salen = new Map<string, Mensaje>()
      if (guardado) {
        for (const m of guardado.values()) if (vigentes.has(m.tag)) salen.set(m.tag, m)
        this.enSilencioGuardado.delete(s.endpoint)
      }
      for (const m of lista) juntar(salen, m)
      if (!salen.size || presente) continue
      const todos = [...salen.values()], suenan = todos.filter((m) => !m.actualiza), callados = todos.filter((m) => m.actualiza)
      const salida = [...(suenan.length > 3 ? [varios(suenan)] : suenan), ...callados]
        .map(({ cuenta: _c, corrida: _r, paso: _p, propuesta: _q, paraLeer: _l, familia: _f, ...m }) => m)
      for (const m of salida) await this.enviar(s, m)
    }
    if (!lista.length || presente) return
    // los otros canales (WhatsApp): solo lo que suena (lo cambiado no se repite), y lo que cada uno quiere
    const suenan = lista.filter((m) => !m.actualiza)
    for (const c of this.canalesExtra) {
      try {
        if (!c.activo()) continue
        const suyos = suenan.filter((m) => c.quiere(m))
        if (suyos.length) await c.enviar(suyos.length > 3 ? [varios(suyos)] : suyos)
      } catch (e) { this.op.log?.error(`push: ${e instanceof Error ? e.message : e}`) }
    }
  }

  /** Lo que avisaría ahora (lo mismo que mira `mirar`), sin mandar nada ni tocar lo que ya se avisó: el charm lo muestra como
   *  tarjetas (charm.ts) y las resuelve con `accion`. */
  async actuales(): Promise<Mensaje[]> {
    const r = await this.op.router().handle('GET', '/api/actividad', {})
    if (r.status !== 200) return []
    const act = JSON.parse(r.json.toString('utf8')) as Obj
    return [...queAvisar(act, this.op.nombre, { ...(await this.extras(act)), color: this.op.color, respondidas: this.respondidas.keys() }).values()]
  }

  /** Anota la cuenta actual de cada resumen que cuenta; olvida lo que no se vio en media hora. */
  private recordar(items: Map<string, Mensaje>, ahora: number) {
    for (const m of items.values()) if (m.cuenta !== undefined) this.recuerdo.set(m.tag, { cuenta: m.cuenta, ts: ahora })
    for (const [k, v] of this.recuerdo) if (ahora - v.ts > recuerdoMs) this.recuerdo.delete(k)
  }

  /**
   * Junta lo de cada corrida de flujo en un solo aviso. Las entregas de pasos de una corrida que sigue andando y que no te
   * necesita se retienen (no suenan) hasta que el flujo te necesite o termine; ahí salen con su aviso.
   */
  private porFlujo(ms: Mensaje[], act: Obj, ahora: number): Mensaje[] {
    const abiertas = new Set(((Array.isArray(act.corridas) ? act.corridas : []) as Obj[]).map((c) => Number(c.id)))
    const grupos = new Map<number, Mensaje[]>()
    const out: Mensaje[] = []
    for (const m of ms) {
      if (m.corrida === undefined) { out.push(m); continue }
      grupos.set(m.corrida, [...(grupos.get(m.corrida) ?? []), m])
    }
    for (const [corrida, grupo] of grupos) {
      const avisos = grupo.filter((m) => !m.paso)
      if (!avisos.length && abiertas.has(corrida)) {
        const ret = this.retenidas.get(corrida) ?? new Map<string, { m: Mensaje; ts: number }>()
        for (const m of grupo) ret.set(m.tag, { m, ts: ret.get(m.tag)?.ts ?? ahora })
        this.retenidas.set(corrida, ret)
        continue
      }
      const ret = [...(this.retenidas.get(corrida)?.values() ?? [])].map((x) => x.m)
      this.retenidas.delete(corrida)
      const pasos = [...new Map([...ret, ...grupo.filter((m) => m.paso)].map((m) => [m.tag, m])).values()]
      out.push(avisos.length ? deFlujo(avisos, pasos) : pasos.length > 1 ? { ...varios(pasos), tag: `flujo-${corrida}`, canal: 'entregas' } : pasos[0]!)
    }
    return out
  }

  /** Retenidas que ya no tienen por qué esperar: su entrega se resolvió (se descartan), la corrida ya no está abierta o
   *  pasó demasiado (salen). */
  private soltarRetenidas(act: Obj, items: Map<string, Mensaje>, ahora: number): Mensaje[] {
    const abiertas = new Set(((Array.isArray(act.corridas) ? act.corridas : []) as Obj[]).map((c) => Number(c.id)))
    const vigentes = new Set([...items.values()].map((m) => m.tag))
    const out: Mensaje[] = []
    for (const [corrida, ret] of this.retenidas) {
      for (const [tag] of ret) if (!vigentes.has(tag)) ret.delete(tag)
      const viejas = [...ret.values()].some((x) => ahora - x.ts > retenerMs)
      // si la corrida ya no está abierta, su aviso (terminó / te necesita) puede venir en la tanda: que se junte ahí
      const avisoEnTanda = [...this.tanda.values()].some((m) => m.corrida === corrida && !m.paso)
      if (!ret.size) this.retenidas.delete(corrida)
      else if (viejas || (!abiertas.has(corrida) && !avisoEnTanda)) {
        out.push(...[...ret.values()].map((x) => ({ ...x.m, corrida: undefined })))
        this.retenidas.delete(corrida)
      }
    }
    return out
  }

  /** Entregas sin revisar y preguntas abiertas, solo si la actividad dice que hay (para no pedirlas cada 8 s de balde). */
  private async extras(act: Obj): Promise<Extras> {
    const leer = async (ruta: string, q: Record<string, string> = {}) => {
      const r = await this.op.router().handle('GET', ruta, q)
      return r.status === 200 ? JSON.parse(r.json.toString('utf8')) as Obj : {}
    }
    const ex: Extras = {}
    // el uso del plan, cada un par de minutos (avisar del límite no apura, y así no se le pregunta de más a la cuenta)
    // (se lee aparte, sin esperarlo: la vuelta sigue con lo último que se supo)
    if (Date.now() - this.usoLeido > 120_000) {
      this.usoLeido = Date.now()
      void leer('/api/uso-claude').then((u) => { this.uso = u.disponible ? u : undefined }, () => {})
    }
    if (this.uso) ex.uso = this.uso
    // juntar varias cosas: ¿estás en una reunión del calendario? (aparte, sin esperarlo, como el uso del plan)
    if (Date.now() - this.reunionMirada > 60_000) {
      this.reunionMirada = Date.now()
      void (async () => {
        const a = await leer('/api/secretaria/avisos')
        this.reunionHasta = a.tanda === true ? reunionAhora(await leer('/api/agenda'), new Date(this.op.reloj?.() ?? Date.now())) ?? 0 : 0
      })().catch(() => {})
    }
    if ((Number(act.entregasSinRevisar) || 0) > 0) ex.entregas = ((await leer('/api/entregas', { estado: 'sin_revisar', limite: '10' })).entregas ?? []) as Obj[]
    if ((Number(act.teEsperan) || 0) > 0) {
      const p = await leer('/api/charlas/pendientes')
      ex.preguntas = ((p.tarjetas ?? []) as Obj[]).filter((t) => !t.pospuesta)   // «Ahora no»: no suena hasta mañana
      ex.cambios = (Array.isArray(p.cambios) ? p.cambios : []) as Obj[]
    }
    // con entregas, lo de la secretaría: sus avisos y las horas de su reporte (las de las tandas de lo para leer)
    if ((ex.entregas ?? []).length) {
      const a = await leer('/api/secretaria/avisos'); if (process.env.DBG) console.log('AVISOS', JSON.stringify(a), Date.now())
      const horas = Array.isArray(a.horas) ? a.horas.filter((h): h is string => minutos(h) !== undefined) : []
      ex.secretaria = { agente: typeof a.agente === 'string' ? a.agente : null, propuestas: typeof a.propuestas === 'string' ? a.propuestas : 'momento',
        silenciosas: Array.isArray(a.silenciosas) ? a.silenciosas.map(Number) : [], horas, tope: Number(a.tope) || 0, ...(a.enHablar === true ? { enHablar: true } : {}) }
      this.horasLeer = horas.length ? horas : horasLeerDefault
      this.tope = Number(a.tope) || 0
    }
    return ex
  }

  /** Un botón tocado en un aviso: `aviso` es su tag (permiso-…, entrega-…, pregunta-…). Lo hace por la misma API que la
   *  interfaz, así que valen las mismas reglas y errores. */
  async accion(b: Obj): Promise<Obj> {
    const aviso = typeof b.aviso === 'string' ? b.aviso : '', accion = typeof b.accion === 'string' ? b.accion : ''
    const texto = typeof b.texto === 'string' ? b.texto.trim().slice(0, 4000) : ''
    const m = /^(permiso|entrega|pregunta|nourgente|aviso|vivo)-(.+)$/.exec(aviso)
    if (!m || !accion) throw new ErrorAPI(400, 'Ese aviso no tiene acciones.')
    const [, tipo, id] = m as unknown as [string, string, string]
    const r = this.op.router()
    const pedir = async (ruta: string, cuerpo: Obj) => {
      const x = await r.handle('POST', ruta, {}, Buffer.from(JSON.stringify(cuerpo)))
      const j = JSON.parse(x.json.toString('utf8') || '{}') as Obj
      if (x.status >= 400) throw new ErrorAPI(x.status, typeof j.error === 'string' ? j.error : 'No se pudo.')
      return j
    }
    const leer = async (ruta: string, q: Record<string, string> = {}) => {
      const x = await r.handle('GET', ruta, q)
      return x.status === 200 ? JSON.parse(x.json.toString('utf8')) as Obj : {}
    }
    // «Contestar»: lo escrito le llega al agente en esa charla, como en la app (App.Contestar); sin esperar su respuesta
    const escribirEnCharla = (agent: unknown, session: unknown, message: string) => {
      if (typeof agent !== 'string' || !agent || typeof session !== 'string' || !session) throw new ErrorAPI(409, 'No encontré la charla para contestarle.')
      void r.handle('POST', '/api/chat', {}, Buffer.from(JSON.stringify({ agent, session, message })))
        .then((x) => { if (x.status >= 400) this.op.log?.error(`push: no pude mandar la respuesta en la charla (${x.status})`) })
        .catch((e) => this.op.log?.error(`push: ${e instanceof Error ? e.message : e}`))
    }
    if (tipo === 'vivo') {
      // una delegación en sus segundos para «Deshacer» (en-curso.ts): frenarla o que arranque ya, como en la tarjeta
      // o la medición (medicion.ts): terminarla o cancelarla
      // o un temporizador del charm: sacarlo del celular
      const d = /^delegacion-(\d+)$/.exec(id), tm = /^temporizador-(\d+)$/.exec(id)
      if (id === 'medicion' && ['terminar', 'cancelar'].includes(accion)) await pedir(`/api/medicion/${accion}`, {})
      else if (tm && accion === 'quitar') await pedir(`/api/en-curso/temporizador/${tm[1]}/quitar`, {})
      else if (!d || !['cancelar', 'ya'].includes(accion)) throw new ErrorAPI(400, 'Esa acción no existe.')
      else await pedir(`/api/charlas/tarjetas/${d[1]}`, { accion })
      await this.mirarVivos()
    } else if (tipo === 'permiso') {
      if (!['una_vez', 'siempre', 'rechazar'].includes(accion)) throw new ErrorAPI(400, 'Esa respuesta no existe.')
      await pedir(`/api/permisos/${encodeURIComponent(id)}`, { decision: accion })
    } else if (tipo === 'entrega') {
      if (!/^\d+$/.test(id)) throw new ErrorAPI(400, 'Ese aviso no tiene acciones.')
      if (accion === 'visto') await pedir(`/api/entregas/${id}/revisada`, {})
      // una propuesta de acción: aprobar la ejecuta y descartar la descarta (como «Aprobar y ejecutar» en la app)
      else if (accion === 'aprobar') await pedir(`/api/entregas/${id}/ejecutar`, {})
      else if (accion === 'descartar') await pedir(`/api/entregas/${id}/descartar-accion`, {})
      else if (accion === 'no_urgente') {
        // queda revisado y el mismo celular recibe la pregunta de qué no era urgente (callada: lo acabás de tocar)
        const j = await pedir('/api/secretaria/no-urgente', { entrega: Number(id), como: 'marcar' })
        const chat = j.chat && typeof j.chat === 'object' ? j.chat as Obj : undefined
        const sigue: Mensaje = { titulo: 'Anotado. ¿Qué no era urgente?', texto: 'Para no avisarte de algo así otra vez.', url: '/?movil=1#/bandeja/hoy',
          tag: `nourgente-${id}`, canal: 'avance',
          botones: [...(chat ? [{ id: 'chat', titulo: `Nada de ${String(chat.nombre ?? 'ese chat').slice(0, 24)}` }] : []),
            { id: 'tema', titulo: 'Ese tema' }, { id: 'texto', titulo: 'Escribir…', escribir: '¿Qué no era urgente?' }] }
        for (const s of [...this.subs]) await this.enviar(s, sigue)
      } else if (accion === 'contestar') {
        if (!texto) throw new ErrorAPI(400, 'Escribí tu respuesta.')
        const e = ((await leer(`/api/entregas/${id}`)).entrega ?? {}) as Obj
        escribirEnCharla(e.agente, e.sid, texto)
      } else if (accion === 'cambios') {
        if (!texto) throw new ErrorAPI(400, 'Escribí qué cambiarías.')
        await pedir(`/api/entregas/${id}/cambios`, { texto })
      } else throw new ErrorAPI(400, 'Esa acción no existe.')
    } else if (tipo === 'aviso') {
      // «te respondió»: contestar le escribe en esa charla; las dos cosas la dejan leída (y con ella lo que entregó)
      if (accion !== 'leida' && accion !== 'contestar') throw new ErrorAPI(400, 'Esa acción no existe.')
      if (accion === 'contestar') {
        if (!texto) throw new ErrorAPI(400, 'Escribí tu respuesta.')
        const a = (((await leer('/api/actividad')).avisos ?? []) as Obj[]).find((x) => String(x.id) === id && x.tipo === 'respuesta')
        if (!a) throw new ErrorAPI(409, 'No encontré la charla para contestarle.')
        escribirEnCharla(a.agente, a.ref, texto)
      }
      await pedir('/api/avisos/visto', { id })
    } else if (tipo === 'nourgente') {
      if (!/^\d+$/.test(id) || !['chat', 'tema', 'texto'].includes(accion)) throw new ErrorAPI(400, 'Esa respuesta no existe.')
      if (accion === 'texto' && !texto) throw new ErrorAPI(400, 'Escribí qué no era urgente.')
      await pedir('/api/secretaria/no-urgente', { entrega: Number(id), como: accion, ...(texto ? { texto } : {}) })
    } else if (accion === 'contestar') {
      if (!/^\d+$/.test(id)) throw new ErrorAPI(400, 'Esa pregunta no existe.')
      if (!texto) throw new ErrorAPI(400, 'Escribí tu respuesta.')
      const t = (((await leer('/api/charlas/pendientes')).tarjetas ?? []) as Obj[]).find((x) => String(x.id) === id)
      if (!t) throw new ErrorAPI(409, 'Esa pregunta ya tuvo respuesta.')
      escribirEnCharla(t.agente, t.session, texto)
    } else {
      const o = /^opcion-(\d+)$/.exec(accion)
      if (!o || !/^\d+$/.test(id)) throw new ErrorAPI(400, 'Esa opción no existe.')
      const j = await pedir(`/api/charlas/tarjetas/${id}`, { accion: 'responder', opcion: Number(o[1]) })
      const msj = (j.mensaje && typeof j.mensaje === 'object' ? j.mensaje : {}) as Obj
      // como la interfaz: la elección se le escribe al agente en esa charla. Se manda sin esperar la respuesta del agente
      if (typeof msj.agente === 'string' && typeof msj.session === 'string' && typeof msj.texto === 'string') {
        void r.handle('POST', '/api/chat', {}, Buffer.from(JSON.stringify({ agent: msj.agente, session: msj.session, message: msj.texto })))
          .then((x) => { if (x.status >= 400) this.op.log?.error(`push: no pude mandar la respuesta en la charla (${x.status})`) })
          .catch((e) => this.op.log?.error(`push: ${e instanceof Error ? e.message : e}`))
      }
    }
    return { ok: true }
  }

  /** La pantalla a la que tiene que ir la oficina ya abierta en un teléfono (tocó un aviso con la app detrás), por id. */
  private irPendiente = new Map<string, { ruta: string; ts: number }>()
  private esperandoIr = new Map<string, Set<() => void>>()

  /** La app de Android tocó un aviso con la oficina ya abierta: anota a qué pantalla ir. La web la pide al volver a verse. */
  pedirIr(id: unknown, ruta: unknown): Obj {
    const nid = idNativo(id)
    if (!nid) throw new ErrorAPI(400, 'El id de la app no es válido.')
    if (typeof ruta !== 'string' || !/^#\/[^\s]{0,300}$/.test(ruta)) throw new ErrorAPI(400, 'La pantalla no es válida.')
    this.irPendiente.set(nid, { ruta, ts: Date.now() })
    for (const avisar of this.esperandoIr.get(nid) ?? []) avisar()
    return { ok: true }
  }

  /** La pantalla anotada para este teléfono, una sola vez y si es de hace menos de un minuto; si no, null. Con `ms`, si
   *  todavía no hay, espera hasta ese tanto a que la app la anote (la oficina puede volver a verse antes de que llegue). */
  async tomarIr(id: unknown, ms = 0): Promise<Obj> {
    const nid = idNativo(id)
    if (!nid) return { ruta: null }
    if (!this.irPendiente.has(nid) && ms > 0) {
      const espera = this.esperandoIr.get(nid) ?? new Set<() => void>()
      this.esperandoIr.set(nid, espera)
      await new Promise<void>((listo) => {
        const fin = () => { clearTimeout(t); espera.delete(fin); if (!espera.size) this.esperandoIr.delete(nid); listo() }
        const t = setTimeout(fin, ms)
        espera.add(fin)
      })
    }
    const p = this.irPendiente.get(nid)
    this.irPendiente.delete(nid)
    return { ruta: p && Date.now() - p.ts < 60_000 ? p.ruta : null }
  }

  /** La app de Android espera lo nuevo después de `desde` (de esta `epoca`) hasta `ms`; 404 si no está anotada. */
  async esperar(id: unknown, desde: unknown, epoca: unknown, ms = 45_000, vivos?: unknown): Promise<Obj> {
    const nid = idNativo(id)
    if (!nid || !this.subs.some((x) => x.endpoint === NATIVO + nid)) throw new ErrorAPI(404, 'Este teléfono no está anotado para avisos.')
    const d = epoca === this.epoca && typeof desde === 'string' && /^\d+$/.test(desde) ? Number(desde) : 0
    const cola = this.cola(nid)
    const nuevos = () => cola.mensajes.filter((x) => x.n > d)
    // la app que entiende las Live Updates manda la versión que tiene de lo que está pasando; la vieja no la manda y no las recibe
    const conVivos = typeof vivos === 'string'
    const vivosNuevos = () => conVivos && vivos !== this.versionVivos()
    if (!nuevos().length && !vivosNuevos() && ms > 0) {
      let listo!: () => void
      const espera = new Promise<void>((r) => { listo = r })
      cola.esperando.add(listo)
      const t = setTimeout(listo, ms)
      try { await espera } finally { clearTimeout(t); cola.esperando.delete(listo) }
      if (!this.subs.some((x) => x.endpoint === NATIVO + nid)) throw new ErrorAPI(404, 'Este teléfono no está anotado para avisos.')
    }
    return { epoca: this.epoca, ultimo: this.seq, mensajes: nuevos().map((x) => x.m), ...(conVivos ? { vivos: this.vivos, vivosVersion: this.versionVivos() } : {}) }
  }

  private cola(id: string): Cola {
    let c = this.colas.get(id)
    if (!c) this.colas.set(id, (c = { mensajes: [], esperando: new Set() }))
    return c
  }

  private despertar(id: string, borrar = false) {
    const c = this.colas.get(id)
    if (!c) return
    for (const f of [...c.esperando]) f()
    if (borrar) this.colas.delete(id)
  }

  /** true si el servicio lo aceptó; si no, el estado HTTP (404/410: la suscripción ya no existe y se borra). */
  async enviar(s: Guardada, m: Mensaje): Promise<true | number | string> {
    if (s.endpoint.startsWith(NATIVO)) {
      const id = s.endpoint.slice(NATIVO.length), c = this.cola(id), ahora = Date.now()
      c.mensajes = [...c.mensajes.filter((x) => ahora - x.ts < vidaCola), { n: ++this.seq, ts: ahora, m }].slice(-maxCola)
      this.despertar(id)
      return true
    }
    const cuerpo = cifrar(Buffer.from(JSON.stringify(m).slice(0, 3500)), s)
    const f = this.op.fetch ?? (globalThis.fetch as unknown as Fetch)
    try {
      const r = await f(s.endpoint, {
        method: 'POST', body: new Uint8Array(cuerpo), signal: AbortSignal.timeout(15_000),
        headers: {
          'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400',
          Urgency: m.permiso || m.canalPropio === 'sec_urgente' ? 'high' : 'normal', Topic: createHash('sha256').update(m.tag).digest('base64url').slice(0, 32),
          Authorization: this.vapid().autorizacion(s.endpoint, this.sujeto),
        },
      })
      if (r.status >= 200 && r.status < 300) return true
      if (r.status === 404 || r.status === 410) this.desuscribir(s.endpoint)
      this.op.log?.info(`push: ${new URL(s.endpoint).host} respondió ${r.status}`)
      return r.status
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }

  private vapid(): ClavesVapid {
    if (this.claves) return this.claves
    const f = path.join(this.op.dir, 'push.json')
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { d?: string; publica?: string }
      if (j.d && j.publica) return (this.claves = new ClavesVapid(desdeB64u(j.d), desdeB64u(j.publica)))
    } catch {}
    const n = ClavesVapid.nuevas()
    fs.mkdirSync(this.op.dir, { recursive: true })
    fs.writeFileSync(f, JSON.stringify({ d: b64u(n.d), publica: b64u(n.publica) }), { mode: 0o600 })
    return (this.claves = new ClavesVapid(n.d, n.publica))
  }

  private archivoSubs() { return path.join(this.op.dir, 'push-suscripciones.json') }
  private leerSubs(): Guardada[] {
    try {
      const j = JSON.parse(fs.readFileSync(this.archivoSubs(), 'utf8'))
      return Array.isArray(j) ? j.filter((x) => x && typeof x.endpoint === 'string') : []
    } catch { return [] }
  }
  private guardarSubs() {
    fs.mkdirSync(this.op.dir, { recursive: true })
    const tmp = this.archivoSubs() + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(this.subs, null, 1), { mode: 0o600 })
    fs.renameSync(tmp, this.archivoSubs())
  }
}

/**
 * Lo que hay que mandar entre una mirada y la siguiente. Lo nuevo suena. Lo que ya se había avisado y cambió (mismo `tag`)
 * se reemplaza sin sonar; un resumen que cuenta («Te esperan en la Bandeja», «3 entregas para revisar») suena solo si la
 * cuenta sube, y si baja no se manda (antes cada cambio de número era un aviso nuevo que volvía a sonar).
 */
export function cambios(antes: Map<string, Mensaje>, ahora: Map<string, Mensaje>,
  recuerdo?: Map<string, { cuenta: number; ts: number }>, ms = Date.now()): Mensaje[] {
  const porTag = new Map([...antes.values()].map((m) => [m.tag, m]))
  const out: Mensaje[] = []
  for (const [k, m] of ahora) {
    if (antes.has(k)) continue
    const previo = porTag.get(m.tag)
    // un resumen que se había ido (pasó por 0) y vuelve sin superar lo último que se vio hace poco: se reemplaza callado
    const visto = !previo && m.cuenta !== undefined ? recuerdo?.get(m.tag) : undefined
    if (visto && ms - visto.ts <= recuerdoMs && m.cuenta! <= visto.cuenta) out.push({ ...m, actualiza: true })
    else if (!previo) out.push(m)
    else if (m.cuenta !== undefined && previo.cuenta !== undefined) { if (m.cuenta > previo.cuenta) out.push(m) }
    else out.push({ ...m, actualiza: true })
  }
  return out
}

/**
 * Lo de una corrida de flujo en un solo aviso. Si el flujo te necesita y hay una entrega de sus pasos, el aviso es esa entrega
 * (con sus botones: marcarla como vista es aprobarla) titulada con lo que espera el flujo; si terminó, el aviso del flujo con
 * un renglón por cada entrega que dejó.
 */
export function deFlujo(avisos: Mensaje[], pasos: Mensaje[]): Mensaje {
  const necesita = avisos.find((m) => !m.actualiza && m.titulo === 'Te toca en un flujo') ?? avisos.find((m) => m.titulo === 'Te toca en un flujo')
  const base = necesita ?? avisos.find((m) => !m.actualiza) ?? avisos[avisos.length - 1]!
  const suena = avisos.some((m) => !m.actualiza) || pasos.some((m) => !m.actualiza)
  const renglones = pasos.map((m) => {
    const quien = m.agente?.nombre ?? ''
    return { quien, que: quien && m.titulo.startsWith(quien + ' ') ? m.titulo.slice(quien.length + 1) : m.titulo }
  })
  const ultima = pasos[pasos.length - 1]
  if (necesita && ultima) {
    return { ...ultima, titulo: necesita.texto.slice(0, 120), texto: `${ultima.titulo}${ultima.texto ? ': ' + ultima.texto : ''}`.slice(0, 300),
      canal: 'necesitan', actualiza: suena ? undefined : true }
  }
  return { ...base, ...(renglones.length ? { lista: renglones.slice(0, 6) } : {}), actualiza: suena ? undefined : true }
}

/** Más de tres cosas juntas: un solo aviso, con un renglón por cada una (quién y qué). */
export function varios(ms: Mensaje[]): Mensaje {
  const lista = ms.slice(0, 6).map((m) => {
    const quien = m.agente?.nombre ?? ''
    const que = quien && m.titulo.startsWith(quien + ' ') ? m.titulo.slice(quien.length + 1) : m.titulo
    return { quien, que }
  })
  // en el canal del más urgente de los que junta
  const canal = canales.find((c) => ms.some((m) => (m.canal ?? 'necesitan') === c)) ?? 'necesitan'
  return { titulo: `${ms.length} cosas te esperan`, texto: ms.map((m) => m.titulo).slice(0, 4).join(' · '), lista,
    url: '/?movil=1#/bandeja/hoy', tag: 'varios', canal, botones: [] }
}

export class PushRouter implements SubRouter {
  constructor(private readonly push: AvisosPush) {}

  async handle(method: string, ruta: string, q: Query, body?: Buffer) {
    if (ruta !== '/api/push' && !ruta.startsWith('/api/push/')) return null
    return atrapar(async () => {
      const b = body && body.length ? (JSON.parse(body.toString('utf8')) as Obj) : {}
      if (ruta === '/api/push') return method === 'GET' ? [200, { clave: this.push.clavePublica(), suscripciones: this.push.suscripciones() }] : no405
      if (ruta === '/api/push/suscribir') return method === 'POST' ? [200, this.push.suscribir(b)] : no405
      if (ruta === '/api/push/desuscribir') return method === 'POST' ? [200, this.push.desuscribir(b.endpoint)] : no405
      if (ruta === '/api/push/probar') return method === 'POST' ? [200, await this.push.probar(b.endpoint)] : no405
      if (ruta === '/api/push/silencio') return method === 'PUT' ? [200, this.push.silencio(b)] : no405
      if (ruta === '/api/push/presencia') return method === 'POST' ? [200, this.push.anotarPresencia()] : no405
      if (ruta === '/api/push/accion') return method === 'POST' ? [200, await this.push.accion(b)] : no405
      if (ruta === '/api/push/nativo/ir') {
        if (method === 'POST') return [200, this.push.pedirIr(b.id, b.ruta)]
        const ms = /^\d+$/.test(q.ms ?? '') ? Math.min(Number(q.ms), 5_000) : 0
        return method === 'GET' ? [200, await this.push.tomarIr(q.id, ms)] : no405
      }
      if (ruta === '/api/push/nativo/esperar') {
        // ms: cuánto esperar como mucho (0 = contestar ya; la app lo usa para confirmar que llega a la oficina)
        const ms = /^\d+$/.test(q.ms ?? '') ? Math.min(Number(q.ms), 45_000) : 45_000
        return method === 'GET' ? [200, await this.push.esperar(q.id, q.desde, q.epoca, ms, q.vivos)] : no405
      }
      return no404
    })
  }
}

registrarModulo('push', 90, (s: Servicios) => {
  const push = new AvisosPush({
    dir: s.config.datosDir, router: () => s.router, log: s.log,
    nombre: (id) => s.oficinas.activa()?.oficina.agentes.find((a) => a.id === id)?.nombre ?? id,
    color: (id) => {
      const c = s.oficinas.activa()?.oficina.agentes.find((a) => a.id === id)?.avatar?.colorTorso
      return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined
    },
  })
  if (s.env.HQ_PUSH_SUJETO) push.sujeto = s.env.HQ_PUSH_SUJETO
  s.huecos.push = push
  s.router.registrarExtra(new PushRouter(push))
  s.alArrancar.push(() => push.vigilar())
  s.alCerrar.push(() => push.parar())
})
