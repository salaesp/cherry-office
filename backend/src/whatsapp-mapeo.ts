// WhatsApp, lógica pura (docs/plan-secretaria.md, «Fuente WhatsApp»): ids, filtros y mapeo de los mensajes de Baileys
// al formato de la oficina. Sin red ni Baileys: lo usan la captura (proceso hijo) y el módulo `whatsapp.ts`.
// Viene del spike (`tools/whatsapp-spike/mapeo.mjs`), probado con un WhatsApp real.
import type { MotivoEstafa } from './estafa.js'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/** Un mensaje guardado de un chat elegido. `de` = JID de quien lo mandó (en un chat individual, el del chat). */
export type MensajeWA = {
  id: string
  chat: string
  de: string
  propio: boolean
  ts: number
  tipo: string
  texto?: string
  cita?: { id: string; texto?: string }
  segundos?: number
  /** Edición de otro mensaje: id del editado (el texto nuevo va en `texto`). */
  editado?: string
  /** Borrado para todos: id del borrado. */
  borrado?: string
  /** Audio o imagen bajado por la captura (cifrado en `<carpeta de WhatsApp>/media/<archivo>`). */
  media?: MediaWA
  /** Vino de «Traer anteriores» (historial pedido al teléfono): es contexto, no un mensaje nuevo. */
  anterior?: boolean
}

/** Un mensaje desde el que pedir historial: el teléfono manda los que son más viejos que este. */
export type AnclaWA = { jid: string; id: string; propio: boolean; ts: number }

export type MediaWA = { archivo: string; mime: string; bytes: number }

/** Lo que la captura baja: notas de voz, audios e imágenes de los chats elegidos, hasta estos tamaños. */
export const mediaQueSeBaja = (tipo: string) => tipo === 'nota_de_voz' || tipo === 'audio' || tipo === 'imagen'
export const maxBytesMedia = { audio: 16 * 1024 * 1024, imagen: 10 * 1024 * 1024 }
/** Nombre del archivo de un medio: sin datos del chat ni del mensaje a la vista. */
export const nombreMedia = (chat: string, id: string) => createHash('sha256').update(chat + '\u0000' + id).digest('hex').slice(0, 32) + '.bin'

/** Metadatos de un chat para la lista (nunca texto). */
export type MetaChatWA = {
  jid: string
  grupo: boolean
  /** Nombre en la agenda de la persona (el `name` de WhatsApp). */
  agenda?: string
  /** Nombre que eligió el otro para sí (`pushName`/`notify`): solo como pista en la lista. */
  pista?: string
  participantes?: number
  ultimo?: number
}

/** «+54 9 11 5555-1234» -> «5491155551234@s.whatsapp.net». undefined si no parece un número. */
export function jidDeNumero(numero: unknown): string | undefined {
  const d = String(numero ?? '').replace(/[^\d]/g, '')
  if (d.length < 8 || d.length > 15) return undefined
  return d + '@s.whatsapp.net'
}

/** Saca el sufijo de dispositivo («549…:12@s.whatsapp.net» -> «549…@s.whatsapp.net»). */
export function normalizarJid(jid: unknown): string | undefined {
  if (typeof jid !== 'string' || jid === '') return undefined
  const i = jid.indexOf('@')
  if (i <= 0 || i === jid.length - 1) return undefined
  const usuario = jid.slice(0, i).split(':')[0]
  return usuario + '@' + jid.slice(i + 1)
}

export const esGrupo = (jid: unknown): jid is string => typeof jid === 'string' && jid.endsWith('@g.us')
export const esLid = (jid: unknown): jid is string => typeof jid === 'string' && jid.endsWith('@lid')
export const esNumero = (jid: unknown): jid is string => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net')

/** Estados, canales, listas de difusión y cualquier cosa que no sea persona o grupo: nunca se leen. */
export function seIgnora(jid: unknown): boolean {
  if (typeof jid !== 'string') return true
  if (jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return true
  return !(esGrupo(jid) || esNumero(jid) || esLid(jid))
}

/** «+5491155551234» para mostrar un JID de número; undefined si no es de número. */
export const numeroVisible = (jid: string) => (esNumero(jid) ? '+' + jid.slice(0, jid.indexOf('@')) : undefined)

/** Un chat elegido para la captura: sus `@lid` conocidos y, en un grupo, `solo` = las únicas personas (número o `@lid`) cuyos
 *  mensajes se leen (más los propios). Sin `solo`, se lee a todos. */
export type ElegidoCaptura = { jid: string; lids?: string[]; solo?: string[] }

/** Un integrante de un grupo, con el número y/o el `@lid` con el que WhatsApp lo da. */
export type MiembroWA = { pn?: string; lid?: string }

/** Los integrantes de un grupo (`participants` de Baileys) sin datos de más: solo el número y el `@lid`, normalizados. */
export function mapearMiembros(participantes: unknown): MiembroWA[] {
  if (!Array.isArray(participantes)) return []
  const out: MiembroWA[] = []
  for (const p of participantes) {
    const x = (typeof p === 'string' ? { id: p } : p) as Record<string, unknown> | null
    if (!x || typeof x !== 'object') continue
    const ids = [x.id, x.phoneNumber, x.lid].map(normalizarJid).filter((j): j is string => !!j)
    const pn = ids.find(esNumero), lid = ids.find(esLid)
    if (pn || lid) out.push({ ...(pn ? { pn } : {}), ...(lid ? { lid } : {}) })
  }
  return out
}

/** Chats elegidos con los ids alternativos con los que pueden aparecer (sus `@lid`). */
export class FiltroElegidos {
  /** alias (número o lid) -> id canónico */
  private readonly alias = new Map<string, string>()
  /** grupo -> ids (números y @lid) de las personas que se leen; sin entrada, se lee a todos */
  private readonly solo = new Map<string, Set<string>>()
  /** Modo «leer todos los chats individuales»: los ids (número o @lid) de los chats que la persona sacó igual. */
  private readonly ignorados: Set<string> | undefined

  /** `todos`: además de los elegidos, se lee cualquier chat individual (no grupos) que escriba, salvo los de `ignorar`. */
  constructor(lista: ElegidoCaptura[] = [], todos?: { ignorar?: string[] }) {
    this.ignorados = todos ? new Set((todos.ignorar ?? []).map(normalizarJid).filter((j): j is string => !!j)) : undefined
    for (const c of lista) {
      const id = normalizarJid(c.jid)
      if (!id || seIgnora(id)) continue
      this.alias.set(id, id)
      for (const l of c.lids ?? []) { const n = normalizarJid(l); if (n) this.alias.set(n, id) }
      if (esGrupo(id) && Array.isArray(c.solo)) {
        this.solo.set(id, new Set(c.solo.map(normalizarJid).filter((j): j is string => !!j)))
      }
    }
  }

  /** Si es un grupo con filtro de personas. */
  filtraPersonas(chat: string) { return this.solo.has(chat) }

  /** ¿Se lee a esta persona en este grupo? Sin filtro, a todos; con filtro, solo a quienes están en la lista (por número o
   *  por @lid). Sin saber quién es, no. */
  leeA(chat: string, ...jids: unknown[]): boolean {
    const s = this.solo.get(chat)
    if (!s) return true
    return jids.some((j) => { const n = normalizarJid(j); return !!n && s.has(n) })
  }

  /** Aprendió que este número y este @lid son la misma persona: el filtro de los grupos la reconoce por cualquiera. */
  sumarPersona(pn: unknown, lid: unknown) {
    const p = normalizarJid(pn), l = normalizarJid(lid)
    if (!p || !l) return
    for (const s of this.solo.values()) {
      if (s.has(p)) s.add(l)
      else if (s.has(l)) s.add(p)
    }
  }

  get vacio() { return this.alias.size === 0 }
  tiene(id: string) { return this.alias.get(id) === id }

  /** Suma un id alternativo a un elegido. true si es nuevo. */
  sumarAlias(canonico: string, otro: unknown): boolean {
    const o = normalizarJid(otro)
    if (!o || !this.tiene(canonico) || this.alias.get(o) === canonico) return false
    this.alias.set(o, canonico)
    return true
  }

  get leeTodos() { return !!this.ignorados }

  /** En el modo «todos», un chat individual que todavía no está elegido: su id canónico (el número si se sabe; si no, el
   *  @lid), y queda anotado para reconocer los mensajes que siguen (también los propios). Un mensaje propio no abre un chat
   *  nuevo: se lee desde que la otra persona escribe. undefined si no corresponde. */
  individualNuevo(remoteJid: unknown, alt: unknown, propio: boolean): string | undefined {
    if (!this.ignorados || propio || esGrupo(remoteJid)) return undefined
    const ids = [remoteJid, alt].map(normalizarJid).filter((j): j is string => !!j && !seIgnora(j) && !esGrupo(j))
    if (!ids.length || ids.some((j) => this.ignorados!.has(j))) return undefined
    const id = ids.find(esNumero) ?? ids[0]!
    for (const j of ids) this.alias.set(j, id)
    return id
  }

  /** El id canónico del elegido que corresponde a alguno de estos jids. */
  resolver(...jids: unknown[]): string | undefined {
    for (const j of jids) {
      const n = normalizarJid(j)
      if (n && this.alias.has(n)) return this.alias.get(n)
    }
    return undefined
  }
}

type Cualquiera = Record<string, any>

/** Desenvuelve los contenedores (efímeros, ver una vez, documento con texto…) hasta el mensaje real. */
function desenvolver(m: Cualquiera | null | undefined): Cualquiera | null | undefined {
  let x = m
  for (let i = 0; i < 5 && x; i++) {
    const dentro = x.ephemeralMessage?.message ?? x.viewOnceMessage?.message ?? x.viewOnceMessageV2?.message
      ?? x.viewOnceMessageV2Extension?.message ?? x.documentWithCaptionMessage?.message ?? x.editedMessage?.message
    if (!dentro) break
    x = dentro
  }
  return x
}

export function segundos(t: unknown): number | undefined {
  if (t === null || t === undefined) return undefined
  if (typeof t === 'number') return Number.isFinite(t) ? t : undefined
  if (typeof t === 'object' && typeof (t as { toNumber?: unknown }).toNumber === 'function') return (t as { toNumber: () => number }).toNumber()
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}

type Contenido = {
  tipo: string; texto?: string; cita?: { id: string; texto?: string }; segundos?: number; de?: string; reaccionA?: string
}

/** Texto, tipo y cita de un `message` de Baileys. */
export function contenido(message: unknown): Contenido {
  const m = desenvolver((message ?? {}) as Cualquiera)
  if (!m || typeof m !== 'object') return { tipo: 'vacio' }
  const cita = (x: Cualquiera | undefined) => {
    const c = x?.contextInfo
    if (!c?.stanzaId) return undefined
    const q = c.quotedMessage ? contenido(c.quotedMessage).texto : undefined
    return { id: String(c.stanzaId), ...(q ? { texto: q.slice(0, 200) } : {}) }
  }
  const sinVacio = (s: unknown) => (typeof s === 'string' && s !== '' ? s : undefined)
  if (typeof m.conversation === 'string') return { tipo: 'texto', texto: m.conversation }
  if (m.extendedTextMessage) return { tipo: 'texto', texto: m.extendedTextMessage.text ?? '', cita: cita(m.extendedTextMessage) }
  if (m.imageMessage) return { tipo: 'imagen', texto: sinVacio(m.imageMessage.caption), cita: cita(m.imageMessage) }
  if (m.videoMessage) return { tipo: 'video', texto: sinVacio(m.videoMessage.caption), cita: cita(m.videoMessage) }
  if (m.audioMessage) return { tipo: m.audioMessage.ptt ? 'nota_de_voz' : 'audio', segundos: segundos(m.audioMessage.seconds), cita: cita(m.audioMessage) }
  if (m.documentMessage) return { tipo: 'documento', texto: sinVacio(m.documentMessage.caption) ?? sinVacio(m.documentMessage.fileName) }
  if (m.stickerMessage) return { tipo: 'sticker' }
  if (m.locationMessage) return { tipo: 'ubicacion', texto: sinVacio([m.locationMessage.name, m.locationMessage.address].filter(Boolean).join(', ')) }
  if (m.contactMessage) return { tipo: 'contacto', texto: sinVacio(m.contactMessage.displayName) }
  if (m.pollCreationMessage || m.pollCreationMessageV3) {
    const p = m.pollCreationMessage ?? m.pollCreationMessageV3
    return { tipo: 'encuesta', texto: [p.name, ...((p.options ?? []) as Cualquiera[]).map((o) => '- ' + o.optionName)].join('\n') }
  }
  if (m.reactionMessage) return { tipo: 'reaccion', texto: sinVacio(m.reactionMessage.text), reaccionA: m.reactionMessage.key?.id }
  if (m.protocolMessage) {
    const p = m.protocolMessage
    // 0 = REVOKE (borrado para todos), 14 = MESSAGE_EDIT
    if (p.type === 0 || p.type === 'REVOKE') return { tipo: 'borrado', de: p.key?.id }
    if (p.type === 14 || p.type === 'MESSAGE_EDIT') return { tipo: 'edicion', de: p.key?.id, texto: contenido(p.editedMessage).texto }
    return { tipo: 'protocolo' }
  }
  return { tipo: 'otro' }
}

/**
 * Un WAMessage de Baileys -> el mensaje de la oficina, si es de un chat elegido. undefined si no corresponde guardarlo:
 * chat no elegido o ignorado, mensaje de protocolo o reacción.
 */
export function mapearMensaje(wa: unknown, elegidos: FiltroElegidos): MensajeWA | undefined {
  const w = wa as Cualquiera | undefined
  const k = w?.key as Cualquiera | undefined
  if (!k?.remoteJid || !k.id || seIgnora(k.remoteJid)) return undefined
  const c = contenido(w!.message)
  if (c.tipo === 'vacio' || c.tipo === 'protocolo' || c.tipo === 'reaccion') return undefined
  const chat = elegidos.resolver(k.remoteJid, k.remoteJidAlt)
    ?? (c.tipo === 'edicion' || c.tipo === 'borrado' ? undefined : elegidos.individualNuevo(k.remoteJid, k.remoteJidAlt, !!k.fromMe))
  if (!chat) return undefined
  const grupo = esGrupo(chat)
  // el filtro de personas de un grupo se aplica acá, antes de que nada salga del proceso
  if (grupo && !k.fromMe && !elegidos.leeA(chat, k.participantAlt, k.participant)) return undefined
  const de = k.fromMe ? 'yo' : grupo ? normalizarJid(k.participantAlt) ?? normalizarJid(k.participant) ?? '' : chat
  const out: MensajeWA = { id: String(k.id), chat, de, propio: !!k.fromMe, ts: segundos(w!.messageTimestamp) ?? Math.floor(Date.now() / 1000), tipo: c.tipo }
  if (c.texto !== undefined) out.texto = c.texto
  if (c.cita) out.cita = c.cita
  if (c.segundos !== undefined) out.segundos = c.segundos
  if (c.tipo === 'edicion') { out.editado = c.de; out.tipo = 'texto' }
  if (c.tipo === 'borrado') out.borrado = c.de
  return out
}

/** Metadatos de un chat para la lista. undefined si es algo que no se lee. */
export function metaChat(jid: unknown, datos: Omit<MetaChatWA, 'jid' | 'grupo'> = {}): MetaChatWA | undefined {
  const id = normalizarJid(jid)
  if (!id || seIgnora(id)) return undefined
  const m: MetaChatWA = { jid: id, grupo: esGrupo(id) }
  if (datos.agenda) m.agenda = datos.agenda
  if (datos.pista) m.pista = datos.pista
  if (datos.participantes !== undefined) m.participantes = datos.participantes
  if (datos.ultimo !== undefined) m.ultimo = datos.ultimo
  return m
}

// MARK: - tu chat («Mensaje a mí mismo»)
// Con «Tu chat con la oficina» prendido, la oficina escribe en el chat propio de la persona (y en ningún otro) y lee lo que
// ella escribe ahí. Todo lo que escribe la oficina empieza con `prefijoMiChat` y además se anota su id: así no se lee a sí
// misma (en ese chat todos los mensajes son «propios»).

/** Con esto empieza todo lo que la oficina escribe en tu chat. */
export const prefijoMiChat = '🏢 '
/** El texto más largo que se manda de una vez (WhatsApp acepta más, pero en el chat se lee mal). */
export const maxTextoMiChat = 3500
/** Lo que llega con más atraso que esto (mensajes que esperaban mientras la oficina estaba apagada) no se contesta. */
export const segundosFrescoMiChat = 15 * 60

/** Lo que la persona escribió o grabó en su chat. */
export type MensajeMiChat = { id: string; ts: number; tipo: 'texto' | 'nota_de_voz' | 'audio'; texto?: string; media?: MediaWA }

/** El chat propio en la captura: los ids con los que aparece (número y @lid de la sesión) y lo que mandó la oficina. */
export class MiChat {
  activo = false
  private readonly propios = new Set<string>()
  private readonly enviados: string[] = []
  static readonly recordarEnviados = 200

  /** Los ids de la sesión vinculada (`user.id`, `user.lid`): el chat propio aparece con cualquiera. */
  ponerPropios(...jids: unknown[]) {
    for (const j of jids) { const n = normalizarJid(j); if (n && (esNumero(n) || esLid(n))) this.propios.add(n) }
  }

  esMio(...jids: unknown[]): boolean {
    return jids.some((j) => { const n = normalizarJid(j); return !!n && this.propios.has(n) })
  }

  anotarEnviado(id: unknown) {
    if (typeof id !== 'string' || id === '') return
    this.enviados.push(id)
    if (this.enviados.length > MiChat.recordarEnviados) this.enviados.splice(0, this.enviados.length - MiChat.recordarEnviados)
  }

  fueEnviado(id: string) { return this.enviados.includes(id) }

  /** Un mensaje de Baileys → lo que la persona escribió en su chat, si corresponde pasarlo: prendido, en el chat propio,
   *  escrito por ella (no por la oficina), texto o audio, y reciente. undefined si no. */
  leer(wa: unknown, ahora = Math.floor(Date.now() / 1000)): MensajeMiChat | undefined {
    const w = wa as Cualquiera | undefined
    const k = w?.key as Cualquiera | undefined
    if (!this.activo || !k?.id || !k.fromMe || !this.esMio(k.remoteJid, k.remoteJidAlt)) return undefined
    const id = String(k.id)
    if (this.fueEnviado(id)) return undefined
    const ts = segundos(w!.messageTimestamp) ?? ahora
    if (ts < ahora - segundosFrescoMiChat) return undefined
    const c = contenido(w!.message)
    if (c.tipo === 'texto') {
      const texto = (c.texto ?? '').trim()
      if (texto === '' || texto.startsWith(prefijoMiChat.trim())) return undefined
      return { id, ts, tipo: 'texto', texto }
    }
    if (c.tipo === 'nota_de_voz' || c.tipo === 'audio') return { id, ts, tipo: c.tipo }
    return undefined
  }
}

/** Mensajes entre la captura (proceso hijo) y el backend, por IPC. */
export type DeCaptura =
  | { tipo: 'qr'; qr: string }
  | { tipo: 'estado'; estado: 'conectando' | 'conectado' | 'revocado'; numero?: string; motivo?: string }
  | { tipo: 'sincronizando'; progreso: number | null; listo: boolean }
  | { tipo: 'mensaje'; m: MensajeWA }
  | { tipo: 'chats'; chats: MetaChatWA[] }
  | { tipo: 'alias'; pn: string; lid: string }
  /** Los integrantes de un grupo (solo número y @lid). `modo`: reemplaza la lista (por defecto), suma o quita. */
  | { tipo: 'miembros'; grupo: string; miembros: MiembroWA[]; modo?: 'reemplazar' | 'sumar' | 'quitar' }
  /** Último momento en que se vio actividad del teléfono (un mensaje propio en cualquier chat, sin su contenido). */
  | { tipo: 'telefono'; ts: number }
  /** Cómo va un pedido de «Traer anteriores»: `n` mensajes guardados hasta ahora, `desde` el más viejo. */
  | { tipo: 'anteriores'; chat: string; estado: 'trayendo' | 'listo' | 'fallo'; n: number; desde?: number; error?: string }
  /** Lo que la persona escribió o grabó en su chat («Tu chat con la oficina» prendido). */
  | { tipo: 'mi_chat'; m: MensajeMiChat }
  /** Cómo terminó un `a_mi_chat`. */
  | { tipo: 'enviado'; ref: number; ok: boolean; error?: string }
  /** Un mensaje que parece una estafa (estafa.ts, con «Revisar sus WhatsApp» del cuidado prendido). Sin el texto: el chat,
   *  el nombre que puso quien escribe, el motivo y si vale aunque sea alguien de la agenda (`aunConocido`). */
  | { tipo: 'sospecha'; chat: string; motivo: MotivoEstafa; aunConocido: boolean; ts: number; nombre?: string }
  | { tipo: 'cerrada' }
  | { tipo: 'error'; texto: string }

export type ACaptura =
  /** `todos`: leer también cualquier chat individual que escriba, salvo los de `ignorar` (con sus @lid). */
  | { tipo: 'elegidos'; chats: (ElegidoCaptura & { lids: string[] })[]; todos?: { ignorar: string[] } }
  /** Pedir al teléfono los mensajes de `chat` (con sus otros ids, `jids`) hasta la fecha `hasta` (segundos), en tandas,
   *  con un tope de `tope` mensajes. `ancla`: el mensaje guardado más viejo, si hay. */
  | { tipo: 'anteriores'; chat: string; jids: string[]; hasta: number; tope: number; ancla?: AnclaWA }
  /** Prende o apaga «Tu chat con la oficina» en la captura (leer lo que la persona escribe en su chat). */
  | { tipo: 'mi_chat'; activo: boolean }
  /** Escribir en el chat propio de la persona. NO lleva destino: la captura lo saca de su propia sesión, así que no hay forma
   *  de pedirle que le escriba a otro número. */
  | { tipo: 'a_mi_chat'; ref: number; texto: string }
  /** Prende o apaga la revisión de estafas en los mensajes que llegan (cuidado.ts). */
  | { tipo: 'estafas'; activo: boolean }
  | { tipo: 'cerrar_sesion' }
  | { tipo: 'salir' }

// MARK: - sesión cifrada en disco

/** Con clave: «v1:» + base64(iv 12 | tag 16 | datos), AES-256-GCM. Sin clave, el texto tal cual. */
export function cifrarSesion(texto: string, clave: Buffer | undefined): string {
  if (!clave) return texto
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', clave, iv)
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()])
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), datos]).toString('base64')
}

/** Lanza si el archivo no corresponde a la clave (cifrado sin clave, en claro con clave, o adulterado). */
export function descifrarSesion(contenido: string, clave: Buffer | undefined): string {
  if (!contenido.startsWith('v1:')) {
    if (clave) throw new Error('sesión sin cifrar con clave configurada')
    return contenido
  }
  if (!clave) throw new Error('sesión cifrada sin clave')
  const b = Buffer.from(contenido.slice(3), 'base64')
  const d = createDecipheriv('aes-256-gcm', clave, b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

/** Lo mismo para archivos (audios, imágenes): con clave, «WAM1» + iv 12 | tag 16 | datos; sin clave, los bytes tal cual. */
const marcaBytes = Buffer.from('WAM1')
export function cifrarBytes(datos: Buffer, clave: Buffer | undefined): Buffer {
  if (!clave) return datos
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', clave, iv)
  const cuerpo = Buffer.concat([c.update(datos), c.final()])
  return Buffer.concat([marcaBytes, iv, c.getAuthTag(), cuerpo])
}
export function descifrarBytes(b: Buffer, clave: Buffer | undefined): Buffer {
  const cifrado = b.subarray(0, 4).equals(marcaBytes)
  if (!cifrado) {
    if (clave) throw new Error('archivo sin cifrar con clave configurada')
    return b
  }
  if (!clave) throw new Error('archivo cifrado sin clave')
  const d = createDecipheriv('aes-256-gcm', clave, b.subarray(4, 16))
  d.setAuthTag(b.subarray(16, 32))
  return Buffer.concat([d.update(b.subarray(32)), d.final()])
}

/** Mensajes entre el transcriptor (proceso hijo) y el backend. */
export type ATranscriptor = { tipo: 'transcribir'; chat: string; id: string; archivo: string; mime: string } | { tipo: 'salir' }
export type DeTranscriptor =
  | { tipo: 'listo' }
  | { tipo: 'sin_motor'; error: string }
  | { tipo: 'cargando'; progreso: number | null }
  | { tipo: 'texto'; chat: string; id: string; texto: string }
  | { tipo: 'fallo'; chat: string; id: string; error: string }
