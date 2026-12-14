// «Tu chat con la oficina» (issue 45): escribir solo en el chat propio, leer lo que la persona escribe ahí, avisos por
// WhatsApp, la charla con quien contesta y `responder_aviso`. Con una captura doble (sin red ni Baileys).
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import type { Mensaje } from '../../src/push.js'
import { whatsappDe, type ProcesoCaptura } from '../../src/whatsapp.js'
import { MiChat, prefijoMiChat, type ACaptura, type DeCaptura } from '../../src/whatsapp-mapeo.js'
import { aWhatsApp, accionesAviso, leerConfig, miChatDe, quiereAviso, textoAviso } from '../../src/whatsapp-mi-chat.js'
import { configMiChatPorDefecto } from '../../src/whatsapp.js'
import { cuidadoDe } from '../../src/cuidado.js'
import { Sandbox, esperar } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const YO = '5491100000001@s.whatsapp.net'
const YO_LID = '111222333444@lid'
const MAMA = '5491155551234@s.whatsapp.net'
const ahora = () => Math.floor(Date.now() / 1000)

describe('captura: tu chat', () => {
  const nuevo = () => { const c = new MiChat(); c.activo = true; c.ponerPropios(YO.replace('@', ':12@'), YO_LID); return c }
  const msj = (key: Record<string, unknown>, message: unknown, ts = ahora()) => ({ key: { fromMe: true, id: 'M1', remoteJid: YO, ...key }, messageTimestamp: ts, message })

  test('lo que escribís en tu chat pasa; con el número o con el @lid', () => {
    const c = nuevo()
    expect(c.leer(msj({}, { conversation: '  anotá 3000 de café ' }))).toMatchObject({ id: 'M1', tipo: 'texto', texto: 'anotá 3000 de café' })
    expect(c.leer(msj({ remoteJid: YO_LID, id: 'M2' }, { conversation: 'hola' }))?.texto).toBe('hola')
    expect(c.leer(msj({ id: 'A' }, { audioMessage: { ptt: true, seconds: 6 } }))).toMatchObject({ tipo: 'nota_de_voz' })
  })

  test('no se lee a sí misma, ni otros chats, ni lo viejo, ni apagado', () => {
    const c = nuevo()
    c.anotarEnviado('OF1')
    expect(c.leer(msj({ id: 'OF1' }, { conversation: 'algo' }))).toBeUndefined()
    expect(c.leer(msj({ id: 'X' }, { conversation: prefijoMiChat + 'Martín quiere cargar 2 gastos' }))).toBeUndefined()
    expect(c.leer(msj({ remoteJid: MAMA, id: 'X2' }, { conversation: 'hola' }))).toBeUndefined()
    expect(c.leer(msj({ id: 'X3', fromMe: false }, { conversation: 'hola' }))).toBeUndefined()
    expect(c.leer(msj({ id: 'X4' }, { conversation: 'de ayer' }, ahora() - 3600))).toBeUndefined()
    expect(c.leer(msj({ id: 'X5' }, { stickerMessage: {} }))).toBeUndefined()
    c.activo = false
    expect(c.leer(msj({ id: 'X6' }, { conversation: 'hola' }))).toBeUndefined()
  })

  test('el único envío de la captura va al número de la propia sesión, y el pedido no trae destino', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url))
    const src = fs.readFileSync(path.join(dir, '../../src/whatsapp-captura.ts'), 'utf8')
    const usos = src.match(/\.sendMessage\(/g) ?? []
    expect(usos).toHaveLength(1)
    expect(src).toMatch(/const yo = normalizarJid\(s\?\.user\?\.id\)/)
    expect(src).toMatch(/\.sendMessage\(yo, \{ text: cuerpo \}\)/)
    // nada más que escriba, marque leído o muestre presencia
    for (const x of ['readMessages(', 'sendPresenceUpdate(', 'chatModify(', 'relayMessage(', 'sendReceipt(']) expect(src).not.toContain(x)
    // el tipo del pedido no tiene campo de destino
    const mapeo = fs.readFileSync(path.join(dir, '../../src/whatsapp-mapeo.ts'), 'utf8')
    expect(mapeo).toMatch(/\{ tipo: 'a_mi_chat'; ref: number; texto: string \}/)
  })
})

describe('texto de los avisos', () => {
  const permiso: Mensaje = { titulo: 'Martín necesita tu permiso', texto: 'Cargar gastos', detalle: 'add_expenses', url: '/', tag: 'permiso-7', canal: 'necesitan',
    botones: [{ id: 'una_vez', titulo: 'Una vez', fuerte: true }, { id: 'siempre', titulo: 'Siempre' }, { id: 'rechazar', titulo: 'No' }] }

  test('título en negrita, detalle y cómo contestar', () => {
    const t = textoAviso(permiso, true)
    expect(t.split('\n')[0]).toBe('*Martín necesita tu permiso*')
    expect(t).toContain('```add_expenses```')
    expect(t).toContain('_Contestame «una vez», «siempre» o «no»._')
    expect(textoAviso(permiso, false)).not.toContain('Contestame')
  })

  test('una propuesta se aprueba o se descarta (no «marcar como visto»)', () => {
    const p: Mensaje = { titulo: 'Martín dejó «Propuesta: cargar 2 gastos»', texto: '', url: '/', tag: 'entrega-40', canal: 'entregas', propuesta: true,
      botones: [{ id: 'visto', titulo: 'Marcar como visto' }] }
    expect(accionesAviso(p).map((a) => a.id)).toEqual(['aprobar', 'descartar', 'cambios'])
  })

  test('qué avisos van según lo elegido', () => {
    const c = configMiChatPorDefecto
    expect(quiereAviso(c, permiso)).toBe(true)
    expect(quiereAviso(c, { ...permiso, canal: 'entregas' })).toBe(true)
    expect(quiereAviso(c, { ...permiso, canal: 'respuestas' })).toBe(false)
    expect(quiereAviso({ ...c, avisos: { ...c.avisos, respuestas: true } }, { ...permiso, canal: 'avance' })).toBe(true)
  })

  test('markdown → WhatsApp', () => {
    expect(aWhatsApp('## Mañana\n**Acme** a las 10\n- café\n\n\n[ver](https://x.com)')).toBe('*Mañana*\n*Acme* a las 10\n• café\n\nver (https://x.com)')
  })

  test('configuración: valida y solo cambia lo que viene', () => {
    const c = leerConfig(configMiChatPorDefecto, { activo: true, avisos: { respuestas: true }, resumen: '20:00' })
    expect(c).toMatchObject({ activo: true, contestar: true, avisos: { espera: true, entregas: true, respuestas: true }, resumen: '20:00' })
    expect(() => leerConfig(c, { resumen: '25:00' })).toThrow()
    expect(() => leerConfig(c, { activo: 'sí' })).toThrow()
    expect(leerConfig(c, { resumen: null }).resumen).toBeNull()
  })
})

/** Captura doble: guarda lo que le manda el backend; a cada `a_mi_chat` contesta que salió (o no, con `fallar`). */
class CapturaDoble extends EventEmitter implements ProcesoCaptura {
  recibidos: ACaptura[] = []
  fallar = false
  vivo = true
  send(m: ACaptura) {
    this.recibidos.push(m)
    if (m.tipo === 'a_mi_chat') setTimeout(() => this.emitir({ tipo: 'enviado', ref: m.ref, ok: !this.fallar, ...(this.fallar ? { error: 'sin red' } : {}) }), 2)
    if (m.tipo === 'salir') setTimeout(() => this.salir(0), 5)
    return true
  }
  kill() { this.salir(1); return true }
  emitir(m: DeCaptura) { this.emit('message', m) }
  salir(codigo: number) { if (!this.vivo) return; this.vivo = false; this.emit('exit', codigo) }
  enviados() { return this.recibidos.filter((m): m is Extract<ACaptura, { tipo: 'a_mi_chat' }> => m.tipo === 'a_mi_chat').map((m) => m.texto) }
}

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, [{ id: 'clara', permisos: ['coordinador'] }, 'martin'])
  const capturas: CapturaDoble[] = []
  b.servicios.huecos.whatsappHost = { lanzar: () => { const c = new CapturaDoble(); capturas.push(c); return c } }
  const wa = whatsappDe(b.servicios)!
  await llamar(b, 'POST', '/api/whatsapp/vincular', { aceptoRiesgo: true })
  const c = capturas[0]!
  return { sb, b, carpeta, c, wa, mc: miChatDe(b.servicios)! }
}

describe('rutas y charla', () => {
  test('apagado por defecto; prender pide WhatsApp conectado y se lo dice a la captura', async () => {
    const { b, c } = await preparar()
    expect((await llamar(b, 'GET', '/api/mi-chat')).obj).toMatchObject({ activo: false, conectado: false, contesta: { id: 'clara', nombre: 'Clara' } })
    expect((await llamar(b, 'POST', '/api/mi-chat/prueba', {})).status).toBe(409)
    expect((await llamar(b, 'PUT', '/api/mi-chat', { activo: true })).status).toBe(409)
    c.emitir({ tipo: 'estado', estado: 'conectado', numero: YO })
    const r = await llamar(b, 'PUT', '/api/mi-chat', { activo: true, resumen: '20:00' })
    expect(r.obj).toMatchObject({ activo: true, conectado: true, resumen: '20:00' })
    expect(c.recibidos.filter((m) => m.tipo === 'mi_chat').at(-1)).toEqual({ tipo: 'mi_chat', activo: true })
    // el pedido de envío es solo {tipo, ref, texto}: no hay destino que se pueda cambiar
    expect((await llamar(b, 'POST', '/api/mi-chat/prueba', {})).status).toBe(200)
    const pedido = c.recibidos.find((m) => m.tipo === 'a_mi_chat')!
    expect(Object.keys(pedido).sort()).toEqual(['ref', 'texto', 'tipo'])
    expect(c.enviados()[0]).toContain('Así te va a escribir la oficina')
    c.fallar = true
    const mal = await llamar(b, 'POST', '/api/mi-chat/prueba', {})
    expect(mal.status).toBe(502)
    expect(mal.obj.error).toContain('sin red')
    await llamar(b, 'PUT', '/api/mi-chat', { activo: false })
    expect(c.recibidos.filter((m) => m.tipo === 'mi_chat').at(-1)).toEqual({ tipo: 'mi_chat', activo: false })
  })

  test('lo que escribís en tu chat le llega a quien contesta y la respuesta vuelve al chat (una sola vez)', async () => {
    const { b, c, mc, carpeta } = await preparar()
    c.emitir({ tipo: 'estado', estado: 'conectado', numero: YO })
    await llamar(b, 'PUT', '/api/mi-chat', { activo: true })
    const m = { id: 'W1', ts: ahora(), tipo: 'texto' as const, texto: 'RESPONDER: **Listo**, anotado el café.' }
    c.emitir({ tipo: 'mi_chat', m })
    c.emitir({ tipo: 'mi_chat', m })
    await esperar(() => c.enviados().length >= 1, 8)
    await mc.recibir({ texto: '', audio: false }).catch(() => {})
    expect(c.enviados()).toEqual(['*Clara*\n*Listo*, anotado el café.'])
    // quedó como una charla de Clara, y no suena además como «te respondió»
    const sid = mc.sesionActual()!.sid
    expect(b.servicios.store.agenteDe(sid)).toBe('clara')
    expect(b.servicios.avisos.pendientes(carpeta).filter((a) => a.tipo === 'respuesta')).toEqual([])
    // lo escrito antes de prenderlo no se contesta
    c.emitir({ tipo: 'mi_chat', m: { id: 'W0', ts: ahora() - 600, tipo: 'texto', texto: 'viejo' } })
    await new Promise((r) => setTimeout(r, 50))
    expect(c.enviados()).toHaveLength(1)
  })

  test('con «contestarme ahí» apagado no se contesta; las instrucciones solo valen en la charla de tu chat', async () => {
    const { b, c, mc } = await preparar()
    c.emitir({ tipo: 'estado', estado: 'conectado', numero: YO })
    await llamar(b, 'PUT', '/api/mi-chat', { activo: true, contestar: false })
    c.emitir({ tipo: 'mi_chat', m: { id: 'W1', ts: ahora(), tipo: 'texto', texto: 'hola' } })
    await new Promise((r) => setTimeout(r, 50))
    expect(c.enviados()).toEqual([])
    const o = b.servicios.oficinas.activa()!.oficina
    const clara = o.agentes.find((a) => a.id === 'clara')!
    const sid = mc.sesion('clara')
    expect(mc.instrucciones(o, clara, sid)).toContain('## Charla por WhatsApp')
    expect(mc.instrucciones(o, clara, 'otra')).toBeUndefined()
    expect(mc.herramientas({ oficina: 'x', agente: 'clara', sid, perfil: 'agente' })?.definiciones[0]?.name).toBe('responder_aviso')
    expect(mc.herramientas({ oficina: 'x', agente: 'clara', sid: 'otra', perfil: 'agente' })).toBeUndefined()
  })

  test('avisos por WhatsApp y responder_aviso: solo sobre lo que llegó por ahí, con sus acciones', async () => {
    const { b, c, mc, carpeta } = await preparar()
    c.emitir({ tipo: 'estado', estado: 'conectado', numero: YO })
    await llamar(b, 'PUT', '/api/mi-chat', { activo: true })
    const e = b.servicios.entregas.registrar({ oficina: carpeta, agente: 'martin', nombre: 'Martín', origen: 'chat', ref: '', titulo: 'Resumen semanal', texto: 'Listo.' })!
    const aviso: Mensaje = { titulo: 'Martín dejó «Resumen semanal»', texto: 'Listo.', url: '/', tag: `entrega-${e.id}`, canal: 'entregas',
      botones: [{ id: 'visto', titulo: 'Marcar como visto' }, { id: 'cambios', titulo: 'Pedir cambios', escribir: '¿Qué cambiarías?' }] }
    await mc.enviar([aviso])
    expect(c.enviados()[0]).toContain('*Martín dejó «Resumen semanal»*')
    const sid = mc.sesion('clara')
    const h = mc.herramientas({ oficina: carpeta, agente: 'clara', sid, perfil: 'agente' })!
    expect((await h.llamar('responder_aviso', { aviso: 'permiso-99', accion: 'una_vez' }))?.esError).toBe(true)
    expect((await h.llamar('responder_aviso', { aviso: aviso.tag, accion: 'aprobar' }))?.texto).toContain('visto')
    expect((await h.llamar('responder_aviso', { aviso: aviso.tag, accion: 'cambios' }))?.texto).toContain('texto')
    const ok = await h.llamar('responder_aviso', { aviso: aviso.tag, accion: 'visto' })
    expect(ok).toMatchObject({ esError: false })
    expect(b.servicios.entregas.una(carpeta, e.id)?.estado).toBe('revisada')
    // ya contestado: no se puede volver a usar
    expect((await h.llamar('responder_aviso', { aviso: aviso.tag, accion: 'visto' }))?.esError).toBe(true)
  })

  test('resumen del día: a la hora elegida, una vez por día', async () => {
    const { b, c, mc, carpeta } = await preparar()
    c.emitir({ tipo: 'estado', estado: 'conectado', numero: YO })
    await llamar(b, 'PUT', '/api/mi-chat', { activo: true, resumen: '20:00' })
    b.servicios.entregas.registrar({ oficina: carpeta, agente: 'martin', nombre: 'Martín', origen: 'chat', ref: '', titulo: 'Propuesta Acme', texto: 'x' })
    const hoy = new Date()
    const a = (h: number, m: number) => new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), h, m)
    expect(await mc.mirarResumen(a(19, 59))).toBe(false)
    expect(await mc.mirarResumen(a(20, 1))).toBe(true)
    expect(await mc.mirarResumen(a(21, 0))).toBe(false)
    const t = c.enviados()[0]!
    expect(t).toContain('*Resumen del día*')
    expect(t).toContain('Martin: Propuesta Acme')
  })
})

describe('cuidado: WhatsApp que parece una estafa', () => {
  test('con «Revisar sus WhatsApp» prendido, la captura avisa el motivo (sin texto); de alguien de la agenda, «apuro» no alcanza', async () => {
    const { b, c } = await preparar()
    await esperar(() => !!cuidadoDe(b.servicios)?.whatsapp, 4)
    await llamar(b, 'PUT', '/api/cuidado', { activo: true, persona: 'Marta', tutor: 'Laura', manana: { activa: false } })
    expect(c.recibidos.filter((m) => m.tipo === 'estafas').at(-1)).toEqual({ tipo: 'estafas', activo: false })
    await llamar(b, 'PUT', '/api/cuidado', { revisarWhatsApp: true })
    expect(c.recibidos.filter((m) => m.tipo === 'estafas').at(-1)).toEqual({ tipo: 'estafas', activo: true })
    c.emitir({ tipo: 'chats', chats: [{ jid: MAMA, grupo: false, agenda: 'Sofi' }] })
    c.emitir({ tipo: 'sospecha', chat: MAMA, motivo: 'apuro', aunConocido: false, ts: ahora() })
    c.emitir({ tipo: 'sospecha', chat: '5491166667777@s.whatsapp.net', motivo: 'familia', aunConocido: false, ts: ahora(), nombre: 'Nico' })
    const fam = (await llamar(b, 'GET', '/api/cuidado')).obj
    expect(fam.alertas).toHaveLength(1)
    expect(fam.alertas[0]).toMatchObject({ origen: 'whatsapp', motivo: 'familia', quien: '+5491166667777 («Nico»)' })
    const s = (await llamar(b, 'GET', '/api/cuidado/simple')).obj
    expect(s.tarjetas[0]).toMatchObject({ tipo: 'alerta', rotulo: 'Mensaje de +5491166667777 («Nico»)' })
    await llamar(b, 'PUT', '/api/cuidado', { revisarWhatsApp: false })
    expect(c.recibidos.filter((m) => m.tipo === 'estafas').at(-1)).toEqual({ tipo: 'estafas', activo: false })
  })
})
