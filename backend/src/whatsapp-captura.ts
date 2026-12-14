// Captura de WhatsApp (docs/plan-secretaria.md, «Fuente WhatsApp»): proceso hijo que lanza y supervisa `whatsapp.ts`.
// Mantiene la sesión de dispositivo vinculado con Baileys, filtra por los chats elegidos y le pasa al backend, por IPC,
// solo los mensajes de esos chats y los metadatos de los demás para la lista (nunca su texto). En un grupo con filtro de
// personas, los mensajes de quienes quedaron afuera tampoco salen de este proceso (`FiltroElegidos`). Con «leer todos los
// chats individuales» prendido, también salen los de cualquier chat individual desde que la otra persona escribe.
//
// SOLO LECTURA, con una sola excepción: con «Tu chat con la oficina» prendido, escribe en el chat PROPIO de la persona
// («Mensaje a mí mismo») y lee lo que ella escribe ahí (`aMiChat`, abajo). El destino sale de la propia sesión vinculada,
// nunca del pedido (`a_mi_chat` no trae destino): no hay forma de que le escriba a otro número. Fuera de eso, nunca llama a
// sendMessage, readMessages, sendPresenceUpdate ni chatModify: no marca leído y no aparece «en línea».
//
// Entorno: HQ_WA_DIR (carpeta de la sesión), HQ_WA_CLAVE (opcional: 64 hex, cifra la sesión en disco con AES-256-GCM).
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import makeWASocket, {
  Browsers, BufferJSON, DisconnectReason, downloadMediaMessage, fetchLatestWaWebVersion, initAuthCreds, makeCacheableSignalKeyStore, proto,
  type AuthenticationCreds, type AuthenticationState, type SignalDataTypeMap, type WAVersion, type WASocket,
} from 'baileys'
import {
  FiltroElegidos, MiChat, cifrarBytes, contenido, esNumero, mapearMiembros, cifrarSesion, descifrarSesion, esGrupo, maxBytesMedia, maxTextoMiChat, mediaQueSeBaja, nombreMedia, mapearMensaje, metaChat, normalizarJid, prefijoMiChat, seIgnora, segundos,
  type ACaptura, type AnclaWA, type DeCaptura, type MensajeWA, type MetaChatWA,
} from './whatsapp-mapeo.js'
import { revisarEstafa } from './estafa.js'

const DIR = process.env.HQ_WA_DIR ?? ''
const CLAVE = /^[0-9a-f]{64}$/i.test(process.env.HQ_WA_CLAVE ?? '') ? Buffer.from(process.env.HQ_WA_CLAVE!, 'hex') : undefined
if (!DIR || !process.send) {
  console.error('whatsapp-captura: se lanza desde el backend (HQ_WA_DIR y canal IPC)')
  process.exit(1)
}
const AUTH = path.join(DIR, 'auth')
fs.mkdirSync(AUTH, { recursive: true, mode: 0o700 })
const MEDIA = path.join(DIR, 'media')

const enviar = (m: DeCaptura) => { try { process.send?.(m) } catch {} }

// MARK: - log (a un archivo propio; nunca contenido de mensajes)

const LOG = path.join(DIR, 'captura.log')
function escribirLog(nivel: string, a: unknown, b?: unknown) {
  const texto = typeof a === 'string' ? a : typeof b === 'string' ? b : ''
  const err = a && typeof a === 'object' && 'err' in a ? String((a as { err: unknown }).err) : ''
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${nivel} ${texto} ${err}`.trim() + '\n', { mode: 0o600 }) } catch {}
}
type Logger = { level: string; child: () => Logger; trace: () => void; debug: () => void; info: () => void; warn: (a: unknown, b?: unknown) => void; error: (a: unknown, b?: unknown) => void }
const logger: Logger = {
  level: 'warn',
  child: () => logger,
  trace: () => {}, debug: () => {}, info: () => {},
  warn: (a, b) => escribirLog('warn', a, b),
  error: (a, b) => escribirLog('error', a, b),
}

// MARK: - sesión en disco, cifrada si hay clave

const cifrar = (texto: string) => cifrarSesion(texto, CLAVE)
const descifrar = (contenido: string) => descifrarSesion(contenido, CLAVE)
const archivo = (n: string) => path.join(AUTH, n.replace(/\//g, '__').replace(/:/g, '-'))
function leer(n: string): any {
  try { return JSON.parse(descifrar(fs.readFileSync(archivo(n), 'utf8')), BufferJSON.reviver) } catch { return null }
}
function escribir(n: string, v: unknown) {
  const f = archivo(n)
  const tmp = f + '.tmp'
  fs.writeFileSync(tmp, cifrar(JSON.stringify(v, BufferJSON.replacer)), { mode: 0o600 })
  fs.renameSync(tmp, f)
}
function borrar(n: string) { try { fs.unlinkSync(archivo(n)) } catch {} }

function estadoAuth(): { state: AuthenticationState; guardar: () => void } {
  const creds: AuthenticationCreds = leer('creds.json') ?? initAuthCreds()
  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(tipo: T, ids: string[]) => {
          const out: { [id: string]: SignalDataTypeMap[T] } = {}
          for (const id of ids) {
            let v = leer(`${tipo}-${id}.json`)
            if (tipo === 'app-state-sync-key' && v) v = proto.Message.AppStateSyncKeyData.fromObject(v)
            out[id] = v
          }
          return out
        },
        set: async (datos: any) => {
          for (const cat of Object.keys(datos)) {
            for (const id of Object.keys(datos[cat])) {
              const v = datos[cat][id]
              if (v) escribir(`${cat}-${id}.json`, v)
              else borrar(`${cat}-${id}.json`)
            }
          }
        },
      },
    },
    guardar: () => escribir('creds.json', creds),
  }
}

// MARK: - lista de chats (por tandas, sin texto)

let elegidos = new FiltroElegidos()
const pendientes = new Map<string, MetaChatWA>()
let tandaChats: NodeJS.Timeout | undefined
function anotarChat(jid: unknown, datos: Omit<MetaChatWA, 'jid' | 'grupo'> = {}) {
  const m = metaChat(jid, datos)
  if (!m) return
  const previo = pendientes.get(m.jid)
  pendientes.set(m.jid, previo ? { ...previo, ...m, ultimo: Math.max(previo.ultimo ?? 0, m.ultimo ?? 0) || undefined } : m)
  if (!tandaChats) {
    tandaChats = setTimeout(() => {
      tandaChats = undefined
      const chats = [...pendientes.values()]
      pendientes.clear()
      for (let i = 0; i < chats.length; i += 500) enviar({ tipo: 'chats', chats: chats.slice(i, i + 500) })
    }, 1500)
  }
}

// MARK: - actividad del teléfono (por tandas; solo el momento, nunca el contenido)

let telefonoMax = 0
let telefonoEnviado = 0
let tandaTelefono: NodeJS.Timeout | undefined
/** Hubo actividad propia a esta hora (un mensaje propio en cualquier chat): indicio de que el teléfono está conectado. */
function telefonoVisto(ts: number | undefined) {
  const ahora = Math.floor(Date.now() / 1000)
  if (!ts || ts > ahora + 60) return
  telefonoMax = Math.max(telefonoMax, ts)
  if (tandaTelefono || telefonoMax <= telefonoEnviado) return
  tandaTelefono = setTimeout(() => {
    tandaTelefono = undefined
    if (telefonoMax <= telefonoEnviado) return
    telefonoEnviado = telefonoMax
    enviar({ tipo: 'telefono', ts: telefonoEnviado })
  }, 30_000)
}

// MARK: - integrantes de los grupos (sin texto)

function miembros(grupo: unknown, participantes: unknown, modo?: 'sumar' | 'quitar') {
  const g = normalizarJid(grupo)
  if (!g || !esGrupo(g)) return
  const lista = mapearMiembros(participantes)
  for (const m of lista) if (m.pn && m.lid) alias(m.pn, m.lid)
  if (lista.length === 0 && modo) return
  enviar({ tipo: 'miembros', grupo: g, miembros: lista, ...(modo ? { modo } : {}) })
}

const mapeosEnviados = new Set<string>()
function alias(pn: unknown, lid: unknown) {
  const p = normalizarJid(pn), l = normalizarJid(lid)
  if (!p || !l || !p.endsWith('@s.whatsapp.net') || !l.endsWith('@lid')) return
  const chat = elegidos.resolver(p, l)
  if (chat) { elegidos.sumarAlias(chat, p); elegidos.sumarAlias(chat, l) }
  elegidos.sumarPersona(p, l)
  const k = p + '|' + l
  if (mapeosEnviados.has(k)) return
  mapeosEnviados.add(k)
  enviar({ tipo: 'alias', pn: p, lid: l })
}

function contacto(c: { id?: string; lid?: string; phoneNumber?: string; name?: string; notify?: string }) {
  const ids = [c.id, c.phoneNumber, c.lid].map(normalizarJid).filter((x): x is string => !!x)
  const pn = ids.find((x) => x.endsWith('@s.whatsapp.net'))
  const lid = ids.find((x) => x.endsWith('@lid'))
  if (pn && lid) alias(pn, lid)
  const destino = pn ?? ids[0]
  if (destino && (c.name || c.notify)) anotarChat(destino, { agenda: c.name || undefined, pista: c.notify || undefined })
}

// MARK: - anclas para «Traer anteriores» (solo id y hora, nunca el contenido)
// Para pedirle historial al teléfono hace falta un mensaje de ese chat desde el que contar hacia atrás. De cada chat se
// anota el mensaje más viejo que pasó por acá (del historial que llega al vincular o de los que van llegando), con su id
// y su hora. Queda en disco (cifrado, si hay clave) para que sirva después de reiniciar.

const ANCLAS = path.join(DIR, 'anclas.json')
const anclas = new Map<string, AnclaWA>()
try {
  const v = JSON.parse(descifrar(fs.readFileSync(ANCLAS, 'utf8'))) as AnclaWA[]
  for (const a of Array.isArray(v) ? v : []) if (a?.jid && a.id && typeof a.ts === 'number') anclas.set(a.jid, a)
} catch {}
let tandaAnclas: NodeJS.Timeout | undefined
function anotarAncla(k: { remoteJid?: string | null; id?: string | null; fromMe?: boolean | null } | undefined, ts: number | undefined) {
  const jid = normalizarJid(k?.remoteJid)
  if (!jid || !k?.id || !ts || seIgnora(jid)) return
  const previa = anclas.get(jid)
  if (previa && previa.ts <= ts) return
  anclas.set(jid, { jid, id: String(k.id), propio: !!k.fromMe, ts })
  if (!tandaAnclas) tandaAnclas = setTimeout(() => {
    tandaAnclas = undefined
    try { fs.writeFileSync(ANCLAS, cifrar(JSON.stringify([...anclas.values()])), { mode: 0o600 }) } catch {}
  }, 5000)
}

// MARK: - «Traer anteriores»: historial de un chat elegido, pedido al teléfono en tandas
// Es lo que hace WhatsApp Web al subir en una charla: tandas de 50, una después de la otra, hasta llegar a la fecha o
// al tope. Los mensajes salen marcados como `anterior` (contexto, no novedades). Uno por vez.

const porTanda = 50
const esperaTanda = 30_000
type Pedido = { chat: string; jids: Set<string>; hasta: number; tope: number; n: number; desde?: number; ancla: AnclaWA; sinAncla?: boolean; reloj?: NodeJS.Timeout }
/** Cuando no se conoce ningún mensaje del chat: se pide igual, con una referencia inventada y la hora de ahora. No está
 *  documentado si el teléfono lo acepta; si no responde, se dice esto. */
const faltaMensaje = 'Falta que llegue un mensaje de este chat para empezar'
let pedido: Pedido | undefined

function terminarPedido(estado: 'listo' | 'fallo', error?: string) {
  const p = pedido
  if (!p) return
  clearTimeout(p.reloj)
  pedido = undefined
  enviar({ tipo: 'anteriores', chat: p.chat, estado, n: p.n, ...(p.desde ? { desde: p.desde } : {}), ...(error ? { error } : {}) })
}

function pedirTanda() {
  const p = pedido, s = sock
  if (!p) return
  if (!s?.user) return terminarPedido('fallo', 'WhatsApp no está conectado.')
  clearTimeout(p.reloj)
  p.reloj = setTimeout(() => terminarPedido(p.n > 0 ? 'listo' : 'fallo', p.n > 0 ? undefined : p.sinAncla ? faltaMensaje : 'El teléfono no mandó nada: probá con el teléfono prendido y con internet'), esperaTanda)
  s.fetchMessageHistory(porTanda, { remoteJid: p.ancla.jid, id: p.ancla.id, fromMe: p.ancla.propio }, p.ancla.ts * 1000)
    .catch((e) => terminarPedido('fallo', `No pude pedirle los mensajes al teléfono: ${String(e).slice(0, 200)}`))
}

function empezarPedido(msg: Extract<ACaptura, { tipo: 'anteriores' }>) {
  if (pedido) { enviar({ tipo: 'anteriores', chat: msg.chat, estado: 'fallo', n: 0, error: 'Ya estoy trayendo los de otro chat: probá en un rato.' }); return }
  const jids = new Set([msg.chat, ...msg.jids].map((j) => normalizarJid(j)).filter((j): j is string => !!j))
  // el mensaje más viejo que se conozca de ese chat, con cualquiera de sus ids
  let ancla = msg.ancla
  for (const j of jids) { const a = anclas.get(j); if (a && (!ancla || a.ts < ancla.ts)) ancla = a }
  const sinAncla = !ancla
  if (!ancla) ancla = { jid: msg.chat, id: '3EB0' + randomBytes(8).toString('hex').toUpperCase(), propio: false, ts: Math.floor(Date.now() / 1000) }
  if (ancla.ts <= msg.hasta) { enviar({ tipo: 'anteriores', chat: msg.chat, estado: 'listo', n: 0, desde: ancla.ts }); return }
  pedido = { chat: msg.chat, jids, hasta: msg.hasta, tope: msg.tope, n: 0, ancla, ...(sinAncla ? { sinAncla } : {}) }
  enviar({ tipo: 'anteriores', chat: msg.chat, estado: 'trayendo', n: 0 })
  pedirTanda()
}

/** Una tanda de historial pedido: guarda los del chat (desde la fecha pedida) y decide si pedir otra. */
function alHistorialPedido(s: WASocket, mensajes: Parameters<typeof mapearMensaje>[0][]) {
  const p = pedido
  if (!p) return
  let masVieja: AnclaWA | undefined
  let delChat = 0
  for (const wa of mensajes as any[]) {
    const k = wa?.key
    const jid = normalizarJid(k?.remoteJid)
    if (!jid || !p.jids.has(jid) && !p.jids.has(normalizarJid(k?.remoteJidAlt) ?? '')) continue
    delChat++
    const ts = segundos(wa.messageTimestamp)
    if (ts && k.id && (!masVieja || ts < masVieja.ts)) masVieja = { jid, id: String(k.id), propio: !!k.fromMe, ts }
    if (!ts || ts < p.hasta) continue
    const m = mapearMensaje(wa, elegidos)
    if (!m || m.chat !== p.chat || m.editado || m.borrado) continue
    m.anterior = true
    p.n++
    p.desde = Math.min(p.desde ?? ts, ts)
    if (mediaQueSeBaja(m.tipo)) void bajarMedia(s, wa, m).finally(() => enviar({ tipo: 'mensaje', m }))
    else enviar({ tipo: 'mensaje', m })
  }
  if (delChat === 0) return   // una tanda de otra cosa: se sigue esperando la nuestra
  if (masVieja) anotarAncla({ remoteJid: masVieja.jid, id: masVieja.id, fromMe: masVieja.propio }, masVieja.ts)
  const sigue = masVieja && masVieja.ts > p.hasta && masVieja.id !== p.ancla.id && p.n < p.tope && delChat >= porTanda / 2
  if (!sigue) return terminarPedido('listo')
  enviar({ tipo: 'anteriores', chat: p.chat, estado: 'trayendo', n: p.n, ...(p.desde ? { desde: p.desde } : {}) })
  p.ancla = masVieja!
  clearTimeout(p.reloj)
  p.reloj = setTimeout(pedirTanda, 2000)
}

// MARK: - conexión

const esperas = [5, 30, 120, 600]
let fallas = 0
let sock: WASocket | undefined
let saliendo = false
let cerrandoSesion = false

// MARK: - versión de WhatsApp Web
// Baileys trae fija la versión de WhatsApp Web de cuando salió. WhatsApp la da de baja a los pocos meses y desde ahí corta
// la conexión con «405 Connection Failure» antes de mandar el QR (y una sesión ya vinculada no vuelve a abrir). Por eso se
// pregunta la vigente en cada conexión; la última que funcionó queda anotada por si web.whatsapp.com no responde.
const VERSION = path.join(DIR, 'version.json')
function versionAnotada(): WAVersion | undefined {
  try { const v = JSON.parse(fs.readFileSync(VERSION, 'utf8')); return esVersion(v) ? v : undefined } catch { return undefined }
}
const esVersion = (v: unknown): v is WAVersion => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isInteger(n) && n >= 0)
async function versionVigente(): Promise<WAVersion | undefined> {
  try {
    const r = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) })
    if (r.isLatest && esVersion(r.version)) {
      try { fs.writeFileSync(VERSION, JSON.stringify(r.version), { mode: 0o600 }) } catch {}
      return r.version
    }
    logger.warn(`no pude averiguar la versión de WhatsApp Web: ${(r as { error?: unknown }).error ?? 'sin dato'}`)
  } catch (e) { logger.warn(`no pude averiguar la versión de WhatsApp Web: ${e}`) }
  return versionAnotada()
}

async function conectar() {
  const { state, guardar } = estadoAuth()
  const version = await versionVigente()
  if (saliendo) return
  sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger as any) },
    logger: logger as any,
    browser: Browsers.macOS('Desktop'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
  })
  const s = sock
  s.ev.on('creds.update', guardar)

  s.ev.on('connection.update', async (u) => {
    if (u.qr) enviar({ tipo: 'qr', qr: u.qr })
    if (u.connection === 'connecting') enviar({ tipo: 'estado', estado: 'conectando' })
    if (u.connection === 'open') {
      fallas = 0
      miChat.ponerPropios(s.user?.id, s.user?.lid)
      enviar({ tipo: 'estado', estado: 'conectado', numero: normalizarJid(s.user?.id) })
      void alAbrir(s)
    }
    if (u.connection === 'close') {
      if (s !== sock) return
      const codigo = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode
      const motivo = Object.entries(DisconnectReason).find(([, v]) => v === codigo)?.[0] ?? String(codigo)
      if (codigo === DisconnectReason.loggedOut) {
        enviar({ tipo: 'estado', estado: cerrandoSesion ? 'conectando' : 'revocado', motivo })
        fs.rmSync(AUTH, { recursive: true, force: true })
        enviar({ tipo: 'cerrada' })
        setTimeout(() => process.exit(2), 100)
        return
      }
      if (saliendo) return
      // restartRequired llega justo después de escanear el QR: se reconecta enseguida
      const inmediata = codigo === DisconnectReason.restartRequired
      const espera = inmediata ? 0 : esperas[Math.min(fallas, esperas.length - 1)]!
      if (!inmediata) fallas++
      enviar({ tipo: 'estado', estado: 'conectando', motivo })
      setTimeout(() => { conectar().catch((e) => enviar({ tipo: 'error', texto: String(e) })) }, espera * 1000)
    }
  })

  // Al vincular llega un pedazo de historial aunque syncFullHistory sea false. Se lee «desde que se elige»: de acá
  // solo salen los metadatos para la lista (nombres, últimos mensajes, ids). El texto se descarta sin guardarse.
  s.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings, progress, isLatest, syncType }) => {
    for (const wa of messages ?? []) anotarAncla(wa.key, segundos(wa.messageTimestamp))
    // la respuesta a «Traer anteriores»: no es la sincronización de la lista
    if (syncType === proto.HistorySync.HistorySyncType.ON_DEMAND) { alHistorialPedido(s, messages ?? []); return }
    for (const c of contacts ?? []) contacto(c)
    for (const c of chats ?? []) anotarChat(c.id, { agenda: c.name ?? undefined, ultimo: segundos(c.conversationTimestamp) })
    for (const p of lidPnMappings ?? []) alias(p.pn, p.lid)
    enviar({ tipo: 'sincronizando', progreso: typeof progress === 'number' ? progress : null, listo: progress === 100 || !!isLatest && progress == null })
  })
  s.ev.on('contacts.upsert', (cs) => cs.forEach(contacto))
  s.ev.on('contacts.update', (cs) => cs.forEach((c) => contacto(c as any)))
  s.ev.on('chats.upsert', (cs) => cs.forEach((c) => anotarChat(c.id, { agenda: c.name ?? undefined, ultimo: segundos(c.conversationTimestamp) })))
  s.ev.on('groups.upsert', (gs) => gs.forEach((g) => {
    anotarChat(g.id, { agenda: g.subject, participantes: g.participants?.length })
    miembros(g.id, g.participants)
  }))
  s.ev.on('group-participants.update', (u) => {
    if (u.action === 'add') miembros(u.id, u.participants, 'sumar')
    else if (u.action === 'remove') miembros(u.id, u.participants, 'quitar')
  })
  s.ev.on('groups.update', (gs) => gs.forEach((g) => g.id && g.subject && anotarChat(g.id, { agenda: g.subject })))
  s.ev.on('lid-mapping.update', (p) => alias(p.pn, p.lid))

  s.ev.on('messages.upsert', ({ messages, type }) => {
    for (const wa of messages) {
      const k = wa.key ?? {}
      if (seIgnora(k.remoteJid)) continue
      const ts = segundos(wa.messageTimestamp)
      // tu chat («Mensaje a mí mismo»): lo que escribiste o grabaste ahí va a la oficina; lo que escribió ella, no
      if (miChat.activo && miChat.esMio(k.remoteJid, k.remoteJidAlt)) {
        const mc = miChat.leer(wa)
        if (mc && mc.tipo !== 'texto') void bajarMedia(s, wa, { id: mc.id, chat: 'mi-chat', tipo: 'nota_de_voz', de: 'yo', propio: true, ts: mc.ts })
          .then((m) => { if (m.media) mc.media = m.media }).finally(() => enviar({ tipo: 'mi_chat', m: mc }))
        else if (mc) enviar({ tipo: 'mi_chat', m: mc })
        continue
      }
      anotarAncla(k, ts)
      // un mensaje propio, de cualquier chat, muestra que el teléfono estuvo conectado (solo se manda la hora)
      if (k.fromMe) telefonoVisto(ts)
      // cuidado: lo que llega nuevo de alguien (no de un grupo) se mira por estafas acá; afuera sale solo el motivo
      if (estafas && type === 'notify' && !k.fromMe && !esGrupo(k.remoteJid)) sospecha(wa, k, ts)
      // el número y el @lid de quien escribe (para no repetir a nadie en la lista)
      if (!esGrupo(k.remoteJid)) alias(k.remoteJidAlt ?? k.remoteJid, k.remoteJid)
      else if (k.participant && k.participantAlt) alias(k.participantAlt, k.participant)
      const m = mapearMensaje(wa, elegidos)
      if (!m) {
        const jid = !esGrupo(k.remoteJid) && k.remoteJidAlt?.endsWith('@s.whatsapp.net') ? k.remoteJidAlt : k.remoteJid
        anotarChat(jid, { ultimo: ts, ...(!k.fromMe && !esGrupo(k.remoteJid) && wa.pushName ? { pista: wa.pushName } : {}) })
        continue
      }
      for (const otro of [k.remoteJid, k.remoteJidAlt]) if (elegidos.sumarAlias(m.chat, otro) && otro) {
        const o = normalizarJid(otro)!
        if (o.endsWith('@lid')) alias(m.chat, o)
      }
      anotarChat(m.chat, { ultimo: ts })
      if (mediaQueSeBaja(m.tipo)) void bajarMedia(s, wa, m).finally(() => enviar({ tipo: 'mensaje', m }))
      else enviar({ tipo: 'mensaje', m })
    }
  })
}

/** Baja el audio o la imagen de un mensaje de un chat elegido y lo guarda cifrado. Si no se puede, el mensaje va igual
 *  (sin `media`). */
async function bajarMedia(s: WASocket, wa: Parameters<typeof downloadMediaMessage>[0], m: MensajeWA): Promise<MensajeWA> {
  try {
    const cont = wa.message?.audioMessage ?? wa.message?.imageMessage
      ?? wa.message?.ephemeralMessage?.message?.audioMessage ?? wa.message?.ephemeralMessage?.message?.imageMessage
      ?? wa.message?.viewOnceMessageV2?.message?.imageMessage ?? wa.message?.viewOnceMessage?.message?.imageMessage
    const tope = m.tipo === 'imagen' ? maxBytesMedia.imagen : maxBytesMedia.audio
    const largo = Number(cont?.fileLength ?? 0)
    if (largo > tope) return m
    const datos = await downloadMediaMessage(wa, 'buffer', {}, { logger: logger as any, reuploadRequest: s.updateMediaMessage })
    if (datos.length > tope) return m
    fs.mkdirSync(MEDIA, { recursive: true, mode: 0o700 })
    const archivo = nombreMedia(m.chat, m.id)
    fs.writeFileSync(path.join(MEDIA, archivo), cifrarBytes(datos, CLAVE), { mode: 0o600 })
    m.media = { archivo, mime: String(cont?.mimetype ?? (m.tipo === 'imagen' ? 'image/jpeg' : 'audio/ogg')).split(';')[0]!.trim(), bytes: datos.length }
  } catch (e) {
    logger.warn(String(e), 'media')
  }
  return m
}

// MARK: - tu chat («Mensaje a mí mismo»)
// LO ÚNICO QUE ESCRIBE en WhatsApp. El destino es el número de la propia sesión vinculada: el pedido no trae destino, así
// que no hay forma de que esto le escriba a otra persona. Lo enviado lleva `prefijoMiChat` y su id queda anotado para no
// leerlo como si lo hubiera escrito la persona.

const miChat = new MiChat()

async function aMiChat(ref: number, texto: string) {
  const s = sock
  const yo = normalizarJid(s?.user?.id)
  if (!s?.user || !yo || !esNumero(yo)) { enviar({ tipo: 'enviado', ref, ok: false, error: 'WhatsApp no está conectado.' }); return }
  const t = String(texto ?? '').trim()
  if (t === '') { enviar({ tipo: 'enviado', ref, ok: false, error: 'No hay nada para mandar.' }); return }
  const cuerpo = (t.startsWith(prefijoMiChat.trim()) ? t : prefijoMiChat + t).slice(0, maxTextoMiChat)
  try {
    const r = await s.sendMessage(yo, { text: cuerpo })
    miChat.anotarEnviado(r?.key?.id)
    enviar({ tipo: 'enviado', ref, ok: true })
  } catch (e) {
    enviar({ tipo: 'enviado', ref, ok: false, error: String(e).slice(0, 200) })
  }
}

async function alAbrir(s: WASocket) {
  try {
    const grupos = await s.groupFetchAllParticipating()
    for (const g of Object.values(grupos)) {
      anotarChat(g.id, { agenda: g.subject, participantes: g.participants?.length })
      miembros(g.id, g.participants)
    }
  } catch (e) { logger.warn(String(e), 'grupos') }
  await resolverLids(s)
}

/** Para los números elegidos, averigua su @lid ahora: así se reconoce el primer mensaje que llegue con ese id. */
async function resolverLids(s: WASocket) {
  for (const id of elegidosNumeros) {
    try {
      const lid = await s.signalRepository.lidMapping.getLIDForPN(id)
      if (lid) alias(id, lid)
    } catch (e) { logger.warn(String(e), 'lid') }
  }
}
let elegidosNumeros: string[] = []

/** «Revisar sus WhatsApp» del cuidado: mirar si lo que llega parece una estafa (estafa.ts). */
let estafas = false
function sospecha(wa: { message?: unknown; pushName?: string | null }, k: { remoteJid?: string | null; remoteJidAlt?: string | null }, ts: number | undefined) {
  if (ts && ts < Date.now() / 1000 - 6 * 3600) return
  const t = contenido(wa.message).texto
  const motivo = t ? revisarEstafa(t) : undefined
  if (!motivo) return
  const chat = normalizarJid(k.remoteJidAlt?.endsWith('@s.whatsapp.net') ? k.remoteJidAlt : k.remoteJid)
  if (!chat) return
  enviar({ tipo: 'sospecha', chat, motivo, aunConocido: revisarEstafa(t!, { conocido: true }) !== undefined, ts: ts ?? Math.floor(Date.now() / 1000),
    ...(wa.pushName ? { nombre: String(wa.pushName).slice(0, 60) } : {}) })
}

process.on('message', (msg: ACaptura) => {
  if (msg?.tipo === 'elegidos') {
    elegidos = new FiltroElegidos(msg.chats, msg.todos)
    elegidosNumeros = msg.chats.map((c) => c.jid).filter((j) => j.endsWith('@s.whatsapp.net'))
    if (sock?.user) void resolverLids(sock)
  } else if (msg?.tipo === 'anteriores') {
    empezarPedido(msg)
  } else if (msg?.tipo === 'mi_chat') {
    miChat.activo = msg.activo === true
  } else if (msg?.tipo === 'estafas') {
    estafas = msg.activo === true
  } else if (msg?.tipo === 'a_mi_chat') {
    if (miChat.activo && Number.isInteger(msg.ref)) void aMiChat(msg.ref, msg.texto)
    else enviar({ tipo: 'enviado', ref: Number(msg.ref) || 0, ok: false, error: 'Tu chat con la oficina está apagado.' })
  } else if (msg?.tipo === 'cerrar_sesion') {
    cerrandoSesion = true
    const s = sock
    if (!s?.user) { fs.rmSync(AUTH, { recursive: true, force: true }); enviar({ tipo: 'cerrada' }); setTimeout(() => process.exit(0), 100); return }
    s.logout().catch(() => {}).finally(() => {
      fs.rmSync(AUTH, { recursive: true, force: true })
      enviar({ tipo: 'cerrada' })
      setTimeout(() => process.exit(0), 100)
    })
  } else if (msg?.tipo === 'salir') {
    saliendo = true
    try { sock?.end(undefined) } catch {}
    setTimeout(() => process.exit(0), 200)
  }
})
process.on('disconnect', () => { saliendo = true; try { sock?.end(undefined) } catch {} ; process.exit(0) })
process.on('uncaughtException', (e) => { escribirLog('error', String(e?.stack ?? e)); enviar({ tipo: 'error', texto: String(e) }) })
process.on('unhandledRejection', (e) => { escribirLog('error', String(e)) })

conectar().catch((e) => { enviar({ tipo: 'error', texto: String(e) }); process.exit(1) })
