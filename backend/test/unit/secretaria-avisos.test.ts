// Avisos de la secretaría (bocetos/secretaria/avisos-por-fuente.html): cómo avisa cada fuente, quién puede interrumpir,
// «No era urgente», reportes que no suenan, propuestas que esperan al reporte y los canales propios en el celular.
import { EventEmitter } from 'node:events'
import { describe, expect, test } from 'vitest'
import type { Oficina } from '../../src/oficina.js'
import { queAvisar, tagReporte } from '../../src/push.js'
import { decodificarSecretaria, puedeInterrumpir, secretariaDe } from '../../src/secretaria.js'
import type { ProcesoCaptura } from '../../src/whatsapp.js'
import type { ACaptura, DeCaptura } from '../../src/whatsapp-mapeo.js'
import { Sandbox, esperar } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const MAMA = '5491155551234@s.whatsapp.net'
const GRUPO = '120363000000000000@g.us'

class CapturaDoble extends EventEmitter implements ProcesoCaptura {
  send(_m: ACaptura) { return true }
  kill() { this.emit('exit', 1); return true }
  emitir(m: DeCaptura) { this.emit('message', m) }
}

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'sofia'])
  const capturas: CapturaDoble[] = []
  b.servicios.huecos.whatsappHost = { lanzar: () => { const c = new CapturaDoble(); capturas.push(c); return c } }
  await llamar(b, 'POST', '/api/whatsapp/vincular', { aceptoRiesgo: true })
  const c = capturas[0]!
  c.emitir({ tipo: 'estado', estado: 'conectado', numero: '5491100000001@s.whatsapp.net' })
  c.emitir({ tipo: 'chats', chats: [{ jid: MAMA, grupo: false, agenda: 'Mamá' }, { jid: GRUPO, grupo: true, agenda: 'Familia' }] })
  await llamar(b, 'PUT', '/api/whatsapp/chats/' + encodeURIComponent(MAMA), { elegido: true })
  await llamar(b, 'PUT', '/api/whatsapp/chats/' + encodeURIComponent(GRUPO), { elegido: true })
  const sec = secretariaDe(b.servicios)!
  let n = 0
  const mensaje = (texto: string, ts: number, chat = MAMA) =>
    c.emitir({ tipo: 'mensaje', m: { id: 'm' + ++n, chat, de: chat === GRUPO ? '5491177777777@s.whatsapp.net' : chat, propio: false, ts, tipo: 'texto', texto } })
  const ultima = () => { const a = sb.llamadas.at(-1) ?? []; const i = a.indexOf('--append-system-prompt'); return (i >= 0 ? a[i + 1] ?? '' : '') + '\n\n' + (a[a.length - 1] ?? '') }
  return { b, carpeta, sec, mensaje, ultima }
}

const ahora = () => Math.floor(Date.now() / 1000)
const enSeg = (seg: number) => new Date(Date.now() + seg * 1000)
const wa = (extra: Record<string, unknown> = {}) => ({ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' }, chats: [MAMA, GRUPO], ...extra })

describe('configuración de los avisos', () => {
  const o: Oficina = { version: 1, nombre: 'O', duenio: 'Ana', departamentos: [], agentes: [{ id: 'sofia', nombre: 'Sofía', rol: 'r', departamento: 'd' }] }
  const base = (f: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ agente: 'sofia', fuentes: [wa(f)], ...extra })

  test('valida cómo avisa, quién interrumpe, lo aprendido y las propuestas', () => {
    const c = decodificarSecretaria(base({ aviso: 'reporte', interrumpen: [MAMA, MAMA], aprendido: [{ texto: ' Lo de la obra no ', creado: 5, chat: GRUPO }] }, { propuestas: 'reporte' }), o, ['whatsapp'])
    expect(c.fuentes[0]).toMatchObject({ aviso: 'reporte', interrumpen: [MAMA], aprendido: [{ texto: 'Lo de la obra no', creado: 5, chat: GRUPO }] })
    expect(c.propuestas).toBe('reporte')
    // sin decir nada queda como antes (al momento, cualquiera interrumpe, las propuestas avisan)
    const d = decodificarSecretaria(base({ interrumpen: [] }, { propuestas: 'momento' }), o, ['whatsapp'])
    expect(d.fuentes[0]).not.toHaveProperty('interrumpen')
    expect(d).not.toHaveProperty('propuestas')
    expect(() => decodificarSecretaria(base({ aviso: 'ya' }), o, ['whatsapp'])).toThrow(/momento/)
    expect(() => decodificarSecretaria(base({ interrumpen: 'x' }), o, ['whatsapp'])).toThrow(/interrumpirte/)
    expect(() => decodificarSecretaria(base({ aprendido: [{ texto: '' }] }), o, ['whatsapp'])).toThrow(/aprendido/)
    expect(() => decodificarSecretaria(base({}, { propuestas: 'nunca' }), o, ['whatsapp'])).toThrow(/propuestas/)
  })

  test('quién puede interrumpir', () => {
    expect(puedeInterrumpir({ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' } }, MAMA)).toBe(true)
    expect(puedeInterrumpir({ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' }, interrumpen: [GRUPO] }, MAMA)).toBe(false)
    expect(puedeInterrumpir({ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' }, aviso: 'reporte' }, MAMA)).toBe(false)
    expect(puedeInterrumpir({ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' }, aprendido: [{ texto: 'x', creado: 1, chat: MAMA }] }, MAMA)).toBe(false)
  })
})

describe('urgentes', () => {
  test('solo interrumpe quien está en la lista; lo demás va al reporte', async () => {
    const { b, carpeta, sec, mensaje, ultima } = await preparar()
    await llamar(b, 'PUT', '/api/secretaria', { agente: 'sofia', fuentes: [wa({ interrumpen: [GRUPO] })] })
    mensaje('mañana turno FAKE_URGENTE', ahora() - 300)
    const r = await sec.revisar()
    await esperar(() => sec.store.una(r!.id)?.estado !== 'corriendo')
    expect(ultima()).toContain('no va la línea URGENTE')
    expect(sec.store.una(r!.id)).toMatchObject({ estado: 'ok', puedeUrgente: false, urgente: false, chats: [MAMA] })
    expect(sec.store.una(r!.id)?.entrega).toBeUndefined()
    expect(sec.store.sinReportar(carpeta)).toHaveLength(1)   // sus notas esperan al reporte

    mensaje('el grupo FAKE_URGENTE', ahora() - 300, GRUPO)
    const r2 = await sec.revisar(enSeg(3601))
    await esperar(() => sec.store.una(r2!.id)?.entrega !== undefined)
    expect(ultima()).toContain('Solo pueden ser URGENTE los mensajes de: Familia')
    expect(sec.store.una(r2!.id)).toMatchObject({ puedeUrgente: true, urgente: true })
  })

  test('una fuente «En el reporte» no avisa nada urgente', async () => {
    const { b, sec, mensaje, ultima } = await preparar()
    await llamar(b, 'PUT', '/api/secretaria', { agente: 'sofia', fuentes: [wa({ aviso: 'reporte' })] })
    mensaje('FAKE_URGENTE', ahora() - 300)
    const r = await sec.revisar()
    await esperar(() => sec.store.una(r!.id)?.estado !== 'corriendo')
    expect(ultima()).toContain('Nada de esta fuente es URGENTE')
    expect(sec.store.una(r!.id)).toMatchObject({ urgente: false })
  })

  test('«No era urgente»: queda revisado, y «Ese chat» lo saca de los que interrumpen', async () => {
    const { b, carpeta, sec, mensaje, ultima } = await preparar()
    await llamar(b, 'PUT', '/api/secretaria', { agente: 'sofia', fuentes: [wa()] })
    mensaje('FAKE_URGENTE', ahora() - 300)
    const r = await sec.revisar()
    await esperar(() => sec.store.una(r!.id)?.entrega !== undefined)
    const entrega = sec.store.una(r!.id)!.entrega!
    const m = await llamar(b, 'POST', '/api/secretaria/no-urgente', { entrega, como: 'marcar' })
    expect(m.obj).toMatchObject({ linea: 'Mamá tiene turno mañana a las 8.', chat: { jid: MAMA, nombre: 'Mamá' } })
    expect(b.servicios.entregas.una(carpeta, entrega)?.estado).toBe('revisada')
    expect((await llamar(b, 'POST', '/api/secretaria/no-urgente', { entrega, como: 'tema' })).obj.aprendido.texto).toBe('No es urgente: «Mamá tiene turno mañana a las 8.»')
    expect((await llamar(b, 'POST', '/api/secretaria/no-urgente', { entrega, como: 'chat' })).status).toBe(200)
    expect((await llamar(b, 'POST', '/api/secretaria/no-urgente', { entrega, como: 'texto' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/secretaria/no-urgente', { entrega: 99999, como: 'marcar' })).status).toBe(404)
    const cfg = (await llamar(b, 'GET', '/api/secretaria')).obj.config
    expect(cfg.fuentes[0].aprendido.map((a: any) => a.chat ?? null)).toEqual([null, MAMA])

    // lo de Mamá ya no interrumpe, y lo aprendido le llega a la próxima revisión
    mensaje('otra vez FAKE_URGENTE', ahora() - 300)
    const r2 = await sec.revisar(enSeg(3601))
    await esperar(() => sec.store.una(r2!.id)?.estado !== 'corriendo')
    expect(ultima()).toContain('Lo de Mamá no es urgente')
    expect(sec.store.una(r2!.id)).toMatchObject({ puedeUrgente: false, urgente: false })
  })
})

describe('reportes y propuestas', () => {
  test('un reporte solo de fuentes «Sin aviso» queda callado', async () => {
    const { b, carpeta, sec, mensaje } = await preparar()
    await llamar(b, 'PUT', '/api/secretaria', { agente: 'sofia', fuentes: [wa({ aviso: 'nada' })], propuestas: 'reporte' })
    await sec.reportar()
    mensaje('turno el martes', ahora() - 300)
    const r = await sec.revisar()
    await esperar(() => sec.store.una(r!.id)?.estado !== 'corriendo')
    const rep = await sec.reportar(enSeg(86400))
    expect(rep).toMatchObject({ silencioso: true })
    await esperar(() => sec.store.reporte(rep!.id)?.entrega !== undefined)
    const a = (await llamar(b, 'GET', '/api/secretaria/avisos')).obj
    expect(a).toEqual({ agente: 'sofia', propuestas: 'reporte', silenciosas: [sec.store.reporte(rep!.id)!.entrega], horas: ['09:00', '19:00'], tope: 5, enHablar: false, tanda: false })
    expect(b.servicios.entregas.una(carpeta, sec.store.reporte(rep!.id)!.entrega!)?.estado).toBe('sin_revisar')   // en la Bandeja igual
  })

  test('cada aviso de la secretaría va en su canal; el reporte reemplaza al anterior', () => {
    const nombre = (id: string) => id === 'sofia' ? 'Sofía' : id
    const entregas = [
      { id: 1, agente: 'sofia', origen: 'secretaria', ref: 'secretaria:7', estado: 'sin_revisar', titulo: 'Urgente: turno', resumen: 'x' },
      { id: 2, agente: 'sofia', origen: 'secretaria', ref: 'secretaria:r3', estado: 'sin_revisar', titulo: 'Reporte de la secretaría', resumen: 'y' },
      { id: 3, agente: 'sofia', origen: 'propuesta', ref: 's', estado: 'sin_revisar', titulo: 'Propuesta: agendar', resumen: 'z' },
      { id: 4, agente: 'sofia', origen: 'secretaria', ref: 'secretaria:r4', estado: 'sin_revisar', titulo: 'Reporte de la secretaría', resumen: 'w' },
      { id: 5, agente: 'marce', origen: 'propuesta', ref: 's', estado: 'sin_revisar', titulo: 'Propuesta: otra', resumen: 'v' },
    ]
    const act = { avisos: [], entregasSinRevisar: entregas.length }
    const m = queAvisar(act, nombre, { entregas, secretaria: { agente: 'sofia', propuestas: 'momento', silenciosas: [4] } })
    expect(m.get('entrega:1')).toMatchObject({ canal: 'necesitan', canalPropio: 'sec_urgente', tag: 'entrega-1', titulo: 'Urgente: turno' })
    expect(m.get('entrega:1')!.botones!.map((x) => x.id)).toEqual(['no_urgente', 'visto'])
    expect(m.get('entrega:2')).toMatchObject({ canalPropio: 'sec_reporte', tag: tagReporte })
    expect(m.get('entrega:3')).toMatchObject({ canalPropio: 'sec_propuesta' })
    expect(m.has('entrega:4')).toBe(false)   // callado
    expect(m.get('entrega:5')).not.toHaveProperty('canalPropio')
    expect(m.has('entregas:0')).toBe(false)
    // con las propuestas en el reporte, la de la secretaría no avisa suelta (la de otro agente sí)
    const r = queAvisar(act, nombre, { entregas, secretaria: { agente: 'sofia', propuestas: 'reporte', silenciosas: [] } })
    expect(r.has('entrega:3')).toBe(false)
    expect(r.has('entrega:5')).toBe(true)
  })
})
