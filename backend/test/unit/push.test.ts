// Avisos push al celular: cifrado (RFC 8291) descifrado del lado del teléfono, firma VAPID, qué se avisa y cuándo.
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import type { Obj } from '../../src/json.js'
import { AvisosPush, ClavesVapid, cambios, cifrar, enSilencio, pasoHora, queAvisar, reunionAhora, varios, type Mensaje } from '../../src/push.js'

const hkdf = (sal: Buffer, ikm: Buffer, info: Buffer, n: number) =>
  createHmac('sha256', createHmac('sha256', sal).update(ikm).digest()).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, n)

/** Lo que hace el navegador al recibir: descifrar con su clave privada y el secreto «auth». */
function descifrar(cuerpo: Buffer, ua: ReturnType<typeof createECDH>, auth: Buffer): string {
  const sal = cuerpo.subarray(0, 16), largo = cuerpo[20]!, asPub = cuerpo.subarray(21, 21 + largo), datos = cuerpo.subarray(21 + largo)
  const secreto = ua.computeSecret(asPub)
  const ikm = hkdf(auth, secreto, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32)
  const d = createDecipheriv('aes-128-gcm', hkdf(sal, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(sal, ikm, Buffer.from('Content-Encoding: nonce\0'), 12))
  d.setAuthTag(datos.subarray(datos.length - 16))
  const plano = Buffer.concat([d.update(datos.subarray(0, datos.length - 16)), d.final()])
  expect(plano[plano.length - 1]).toBe(2) // delimitador del último registro
  return plano.subarray(0, plano.length - 1).toString('utf8')
}

function telefono() {
  const ua = createECDH('prime256v1'); ua.generateKeys()
  const auth = randomBytes(16)
  return { ua, auth, sus: { endpoint: 'https://push.ejemplo.test/abc', p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } }
}

describe('push', () => {
  test('el teléfono descifra lo que se le manda', () => {
    const t = telefono()
    const cuerpo = cifrar(Buffer.from('{"titulo":"Hola ñandú"}'), t.sus)
    expect(cuerpo.readUInt32BE(16)).toBe(4096)
    expect(descifrar(cuerpo, t.ua, t.auth)).toBe('{"titulo":"Hola ñandú"}')
  })

  test('vector de prueba del RFC 8291 (sección 5 y apéndice A)', () => {
    const as = createECDH('prime256v1')
    as.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'))
    const sus = { endpoint: 'https://push.ejemplo.test/x', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }
    const cuerpo = cifrar(Buffer.from('When I grow up, I want to be a watermelon'), sus, as, Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'))
    expect(cuerpo.toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
  })

  test('VAPID: JWT ES256 firmado con la clave de la instalación, para el origen del endpoint', () => {
    const n = ClavesVapid.nuevas()
    const c = new ClavesVapid(n.d, n.publica)
    const h = c.autorizacion('https://web.push.apple.com/QGv/xyz', 'https://ejemplo.test', 1_700_000_000_000)
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h)!
    expect(m[4]).toBe(n.publica.toString('base64url'))
    const claims = JSON.parse(Buffer.from(m[2]!, 'base64url').toString())
    expect(claims).toEqual({ aud: 'https://web.push.apple.com', exp: 1_700_000_000 + 12 * 3600, sub: 'https://ejemplo.test' })
    const pub = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: n.publica.subarray(1, 33).toString('base64url'), y: n.publica.subarray(33).toString('base64url') } })
    expect(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3]!, 'base64url'))).toBe(true)
  })

  test('qué se avisa: permisos, preguntas, flujos, entregas y respuestas; no las esperas entre agentes', () => {
    const nombre = (id: string) => ({ marce: 'Marce', nico: 'Nicolás' } as Record<string, string>)[id] ?? id
    const m = queAvisar({
      avisos: [{ id: 'a1', tipo: 'respuesta', agente: 'marce', texto: 'Listo' }, { id: 'espera:3', tipo: 'espera', agente: 'nico', texto: 'x' },
        { id: 'flujo:7', tipo: 'flujo', agente: '', texto: 'Alta de cliente' }],
      permisos: [{ id: 'p9', agente: 'nico', herramienta: 'Bash', detalle: 'curl x' }],
      teEsperan: 2, entregasSinRevisar: 0, entregasPiden: 0,
    }, nombre)
    const t = [...m.values()].map((x) => x.titulo)
    expect(t).toEqual(['Marce te respondió', 'Te toca en un flujo', 'Nicolás necesita tu permiso', 'Te esperan en la Bandeja'])
    expect(m.get('permiso:p9')).toMatchObject({ texto: 'Bash', detalle: 'curl x', permiso: 'p9', acciones: true, agente: { nombre: 'Nicolás' } })
    expect(m.get('permiso:p9')!.botones!.map((b) => b.id)).toEqual(['una_vez', 'siempre', 'rechazar'])
    expect(m.get('aviso:a1:Listo')!.url).toBe('/?movil=1#/equipo/marce')
  })

  test('no molestar, cruzando la medianoche', () => {
    const a = (h: number, m = 0) => new Date(2026, 0, 1, h, m)
    const s = { desde: 23 * 60, hasta: 8 * 60 }
    expect(enSilencio(s, a(23, 30))).toBe(true)
    expect(enSilencio(s, a(3))).toBe(true)
    expect(enSilencio(s, a(8))).toBe(false)
    expect(enSilencio({ desde: 13 * 60, hasta: 14 * 60 }, a(13, 10))).toBe(true)
    expect(enSilencio(undefined, a(3))).toBe(false)
  })

  test('juntar varias cosas: la reunión del calendario que tenés ahora, hasta cuándo', () => {
    const ahora = new Date(2026, 11, 14, 16, 40)
    const hoy = '2026-12-14'
    const ag = { eventos: [
      { dia: hoy, hora: '16:30', hasta: '17:15', titulo: 'Weekly' },
      { dia: hoy, hora: '16:00', hasta: '16:45', titulo: 'Otra' },
      { dia: hoy, titulo: 'Todo el día' },
      { dia: '2026-12-15', hora: '16:00', hasta: '18:00', titulo: 'Mañana' },
      { dia: hoy, hora: '17:30', hasta: '18:00', titulo: 'Después' },
    ] }
    expect(reunionAhora(ag, ahora)).toBe(new Date(2026, 11, 14, 17, 15).getTime())
    expect(reunionAhora(ag, new Date(2026, 11, 14, 17, 15))).toBeUndefined()
    expect(reunionAhora({ eventos: [{ dia: hoy, titulo: 'Todo el día' }] }, ahora)).toBeUndefined()
    expect(reunionAhora(undefined, ahora)).toBeUndefined()
  })

  test('mira la actividad: la primera vez no avisa, después solo lo nuevo; un 410 borra la suscripción', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    let act: object = { avisos: [{ id: 'a1', tipo: 'respuesta', agente: 'marce', texto: 'viejo' }], permisos: [] }
    const router = { handle: async () => ({ status: 200, json: Buffer.from(JSON.stringify(act)) }) }
    const enviados: { url: string; headers: Record<string, string>; body: Uint8Array }[] = []
    let estado = 201
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id, cadaMs: 60_000,
      fetch: async (url, init) => { enviados.push({ url, headers: init.headers, body: init.body }); return { status: estado, text: async () => '' } } })
    const t = telefono()
    push.suscribir({ suscripcion: { endpoint: t.sus.endpoint, keys: { p256dh: t.sus.p256dh, auth: t.sus.auth } }, nombre: 'Celu de Ana' })
    push.parar() // sin temporizador: se mira a mano
    expect(await push.mirar()).toBe(0)
    expect(await push.mirar()).toBe(0)
    act = { avisos: [{ id: 'a1', tipo: 'respuesta', agente: 'marce', texto: 'viejo' }], permisos: [{ id: 'p1', agente: 'marce', descripcion: 'Mandar un mail' }] }
    expect(await push.mirar()).toBe(1)
    expect(enviados).toHaveLength(1)
    expect(enviados[0]!.headers['Content-Encoding']).toBe('aes128gcm')
    expect(enviados[0]!.headers.Authorization).toMatch(/^vapid t=/)
    expect(JSON.parse(descifrar(Buffer.from(enviados[0]!.body), t.ua, t.auth))).toMatchObject({ titulo: 'marce necesita tu permiso', texto: 'Mandar un mail', permiso: 'p1' })
    // las claves quedan guardadas: otra instancia usa la misma
    expect(new AvisosPush({ dir, router: () => router, nombre: (id) => id }).clavePublica()).toBe(push.clavePublica())
    expect(push.suscripciones()).toEqual([expect.objectContaining({ nombre: 'Celu de Ana' })])
    estado = 410
    act = { avisos: [], permisos: [], teEsperan: 1 }
    await push.mirar()
    expect(push.suscripciones()).toEqual([])
    fs.rmSync(dir, { recursive: true, force: true })
  })

  test('valida la suscripción', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    const push = new AvisosPush({ dir, router: () => ({ handle: async () => ({ status: 500, json: Buffer.from('{}') }) }), nombre: (id) => id })
    expect(() => push.suscribir({})).toThrow(/endpoint/)
    expect(() => push.suscribir({ suscripcion: { endpoint: 'http://x.test/a', keys: {} } })).toThrow(/https/)
    expect(() => push.suscribir({ suscripcion: { endpoint: 'https://x.test/a', keys: { p256dh: 'corta', auth: 'x' } } })).toThrow(/claves/)
    push.parar()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  test('app de Android: espera abierta hasta que hay algo, no molestar y prueba igual que web, se entera si la borran', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    let act: object = { avisos: [], permisos: [] }
    const router = { handle: async () => ({ status: 200, json: Buffer.from(JSON.stringify(act)) }) }
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id, cadaMs: 60_000, fetch: async () => { throw new Error('no va por la red') } })
    expect(() => push.suscribir({ nativo: { id: 'x' } })).toThrow(/id/)
    push.suscribir({ nativo: { id: 'abcd1234-ef' }, nombre: 'Android (app)' })
    push.parar()
    await expect(push.esperar('otro-id-123', '0', push.epoca, 0)).rejects.toThrow(/anotado/)
    // sin nada: vuelve vacía al vencer
    expect(await push.esperar('abcd1234-ef', '0', push.epoca, 10)).toMatchObject({ mensajes: [], epoca: push.epoca })
    await push.mirar()
    // queda esperando y se despierta con el aviso nuevo
    const espera = push.esperar('abcd1234-ef', '0', push.epoca, 5000)
    act = { avisos: [], permisos: [{ id: 'p1', agente: 'marce', descripcion: 'Mandar un mail' }] }
    expect(await push.mirar()).toBe(1)
    const r = await espera as { ultimo: number; mensajes: { titulo: string; permiso?: string }[] }
    expect(r.mensajes).toEqual([expect.objectContaining({ titulo: 'marce necesita tu permiso', permiso: 'p1' })])
    // lo ya traído no vuelve; con otra época (la oficina se reinició) se trae lo que haya
    expect((await push.esperar('abcd1234-ef', String(r.ultimo), push.epoca, 0) as { mensajes: unknown[] }).mensajes).toEqual([])
    expect((await push.esperar('abcd1234-ef', String(r.ultimo), 'vieja', 0) as { mensajes: unknown[] }).mensajes).toHaveLength(1)
    await push.probar('nativo:abcd1234-ef')
    expect((await push.esperar('abcd1234-ef', String(r.ultimo), push.epoca, 0) as { mensajes: { tag: string }[] }).mensajes.map((m) => m.tag)).toEqual(['prueba'])
    // borrarla corta la espera con 404
    const otra = push.esperar('abcd1234-ef', '999', push.epoca, 5000)
    push.desuscribir('nativo:abcd1234-ef')
    await expect(otra).rejects.toThrow(/anotado/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  test('lo que dejó una respuesta en su charla no suena aparte como «Te esperan en la Bandeja»', () => {
    const nombre = (id: string) => ({ teo: 'Teo' } as Record<string, string>)[id] ?? id
    // Teo respondió en la charla s1 y dejó un cambio para aprobar (modificar una tarea programada): un solo aviso
    const act = { avisos: [{ id: 'a9', tipo: 'respuesta', agente: 'teo', texto: 'Te dejé la tarjeta para modificar…', ref: 's1' }], teEsperan: 1 }
    const m = queAvisar(act, nombre, { preguntas: [], cambios: [{ agente: 'teo', session: 's1', tarjetas: [{}] }] })
    expect([...m.values()].map((x) => x.titulo)).toEqual(['Teo te respondió'])
    // al abrir la charla el «te respondió» se marca visto: lo que queda de esa charla tampoco suena (se recuerda la charla)
    expect([...queAvisar({ avisos: [], teEsperan: 1 }, nombre, { cambios: [{ session: 's1' }], respondidas: ['s1'] }).keys()]).toEqual([])
    // lo de otra charla sí; y una tarjeta (delegación propuesta) de la charla respondida, no
    const otra = queAvisar({ ...act, teEsperan: 3 }, nombre, { preguntas: [{ id: 5, tipo: 'delegacion', estado: 'propuesta', session: 's1' }],
      cambios: [{ session: 's1' }, { session: 's2' }] })
    expect(otra.get('esperan:1')!.titulo).toBe('Te esperan en la Bandeja')
  })
  test('avisos armados: preguntas y entregas de a una, con sus botones; lo que queda, contado', () => {
    const nombre = (id: string) => ({ pato: 'Patricia', sofi: 'Sofía' } as Record<string, string>)[id] ?? id
    const m = queAvisar({ avisos: [], permisos: [], teEsperan: 2, entregasSinRevisar: 3, entregasPiden: 2 }, nombre, {
      color: (id) => id === 'pato' ? '#8a5fbf' : undefined,
      preguntas: [{ id: 42, tipo: 'pregunta', estado: 'abierta', agente: 'pato', texto: '¿Qué tono uso?', opciones: [{ texto: 'Formal' }, { texto: 'Cercano' }, { texto: 'Divertido' }] },
        { id: 43, tipo: 'delegacion', estado: 'propuesta', agente: 'pato' }],
      entregas: [{ id: 17, estado: 'sin_revisar', agente: 'sofi', titulo: 'Informe de gastos', resumen: 'Subieron un 12 %' }],
    })
    expect(m.get('pregunta:42')).toMatchObject({ titulo: 'Patricia te pregunta', tag: 'pregunta-42', agente: { nombre: 'Patricia', color: '#8a5fbf' },
      botones: [{ id: 'opcion-0', titulo: 'Formal' }, { id: 'opcion-1', titulo: 'Cercano' }, { id: 'opcion-2', titulo: 'Divertido' }] })
    expect(m.get('pregunta:42')!.url).toBe('/?movil=1#/equipo/pato')   // sin charla: a la del agente
    expect(m.get('esperan:1')!.titulo).toBe('Te esperan en la Bandeja') // la delegación propuesta
    // con su charla, el aviso lleva a ese hilo (la interfaz lo abre en Hablar o, sin hilos, en su charla)
    const conCharla = queAvisar({ avisos: [], permisos: [], teEsperan: 1 }, nombre, { preguntas: [{ id: 44, tipo: 'pregunta', estado: 'abierta', agente: 'pato', texto: '¿Va?', session: 's9' }] })
    expect(conCharla.get('pregunta:44')!.url).toBe('/?movil=1#/hablar/hilo/pato/s9')
    expect(m.get('entrega:17')).toMatchObject({ titulo: 'Sofía dejó «Informe de gastos»', texto: 'Subieron un 12 %', tag: 'entrega-17' })
    expect(m.get('entrega:17')!.botones).toEqual([{ id: 'visto', titulo: 'Marcar como visto' }, { id: 'cambios', titulo: 'Pedir cambios', escribir: '¿Qué cambiarías?' }])
    // el informe es para leer: va al canal sin sonido y no suma a la cuenta, que son las dos que piden algo
    expect(m.get('entrega:17')!.canal).toBe('avance')
    expect(m.get('entregas:2')!.titulo).toBe('2 entregas te esperan')
    // con su charla y sin archivos: «Contestar» escribiendo (le llega en esa charla); con archivos o en un flujo, «Pedir cambios»
    const c = queAvisar({ entregasSinRevisar: 3, entregasPiden: 3, teEsperan: 1 }, nombre, {
      preguntas: [{ id: 50, tipo: 'pregunta', estado: 'abierta', agente: 'pato', session: 's9', texto: '¿Cuántas horas manejaste?' }],
      entregas: [{ id: 20, estado: 'sin_revisar', agente: 'sofi', sid: 's1', titulo: 'Recordatorio' },
        { id: 21, estado: 'sin_revisar', agente: 'sofi', sid: 's2', titulo: 'Informe', archivos: ['informe.md'] },
        { id: 22, estado: 'sin_revisar', agente: 'sofi', sid: 's3', titulo: 'Paso', ref: 'flujo:4:1:1' }] })
    expect(c.get('entrega:20')!.botones![1]).toEqual({ id: 'contestar', titulo: 'Contestar', escribir: 'Tu respuesta' })
    expect(c.get('entrega:21')!.botones![1]!.id).toBe('cambios')
    expect(c.get('entrega:22')!.botones![1]!.id).toBe('cambios')
    expect(c.get('pregunta:50')!.botones).toEqual([{ id: 'contestar', titulo: 'Contestar', escribir: 'Tu respuesta' }])
    // el informe de una corrida que dejó una propuesta no suena aparte: suena la propuesta
    const dup = queAvisar({ entregasSinRevisar: 2, entregasPiden: 1 }, nombre, { entregas: [
      { id: 1, estado: 'sin_revisar', agente: 'sofi', origen: 'tarea', sid: 's1', titulo: 'Anotar compra', resumen: 'dejé la propuesta #24' },
      { id: 2, estado: 'sin_revisar', agente: 'sofi', origen: 'propuesta', sid: 's1', titulo: 'Propuesta: Cargar', resumen: 'Cargar' }] })
    expect([...dup.keys()]).toEqual(['entrega:2'])
    // sin propuesta en la misma sesión, el informe sigue sonando
    expect(queAvisar({ entregasSinRevisar: 1, entregasPiden: 1 }, nombre, { entregas: [{ id: 3, estado: 'sin_revisar', agente: 'sofi', origen: 'tarea', sid: 's9', titulo: 'X', resumen: 'y' }] }).has('entrega:3')).toBe(true)
    // con más de tres opciones, las primeras dos
    const otra =queAvisar({ teEsperan: 1 }, nombre, { preguntas: [{ id: 1, tipo: 'pregunta', estado: 'abierta', agente: 'pato', texto: '?', opciones: [{ texto: 'a' }, { texto: 'b' }, { texto: 'c' }, { texto: 'd' }] }] })
    expect(otra.get('pregunta:1')!.botones!.map((b) => b.titulo)).toEqual(['a', 'b'])
    expect(otra.has('esperan:0')).toBe(false)
  })

  test('como la Bandeja: lo que entregó una charla no suena aparte, lo trae «te respondió» (que se contesta o se marca leída)', () => {
    const m = queAvisar({ avisos: [{ id: '12', tipo: 'respuesta', agente: 'marce', texto: 'Listo, dejé el archivo', ref: 's1' }], entregasSinRevisar: 2, entregasPiden: 1 }, (id) => id, {
      entregas: [{ id: 5, estado: 'sin_revisar', agente: 'marce', origen: 'chat', sid: 's1', titulo: 'armame el resumen', archivos: ['a.md'] },
        { id: 6, estado: 'sin_revisar', agente: 'lu', origen: 'encargo', titulo: 'Presupuesto' }] })
    expect([...m.keys()]).toEqual(['aviso:12:Listo, dejé el archivo', 'entrega:6'])
    expect(m.get('aviso:12:Listo, dejé el archivo')).toMatchObject({ tag: 'aviso-12', url: '/?movil=1#/hablar/hilo/marce/s1',
      botones: [{ id: 'leida', titulo: 'Marcar como leída' }, { id: 'contestar', titulo: 'Contestar', escribir: 'Tu respuesta' }] })
    expect(m.get('entrega:6')!.canal).toBe('entregas')
  })

  test('cada aviso va en su canal (los de Android): te necesitan, entregas, respuestas, avance', () => {
    const m = queAvisar({
      avisos: [{ id: 'a1', tipo: 'respuesta', agente: 'marce', texto: 'Listo' }, { id: 'a2', tipo: 'tarea', agente: 'marce', texto: 'Hecho' },
        { id: 'propuestas', tipo: 'propuestas', agente: '', texto: 'Hay 3 propuestas de la biblioteca para revisar' }],
      permisos: [{ id: 'p9', agente: 'nico', herramienta: 'Bash' }], teEsperan: 1, entregasSinRevisar: 2, entregasPiden: 2,
    }, (id) => id)
    expect(Object.fromEntries([...m].map(([k, x]) => [k, x.canal]))).toEqual({
      'aviso:a1:Listo': 'respuestas', 'aviso:a2:Hecho': 'avance', 'aviso:propuestas:Hay 3 propuestas de la biblioteca para revisar': 'avance',
      'permiso:p9': 'necesitan', 'esperan:1': 'necesitan', 'entregas:2': 'entregas' })
    expect(m.get('aviso:propuestas:Hay 3 propuestas de la biblioteca para revisar')!.cuenta).toBe(3)
    // varios juntos: en el canal del más urgente
    expect(varios([...m.values()]).canal).toBe('necesitan')
    expect(varios([m.get('aviso:a1:Listo')!, m.get('aviso:a2:Hecho')!]).canal).toBe('respuestas')
  })

  test('un resumen que cuenta suena solo si sube; lo que cambió sin contar se reemplaza callado', () => {
    const msj = (tag: string, extra: Partial<Mensaje> = {}): Mensaje => ({ titulo: tag, texto: '', url: '', tag, ...extra })
    const mapa = (xs: [string, Mensaje][]) => new Map(xs)
    const antes = mapa([['esperan:3', msj('esperan', { cuenta: 3 })], ['aviso:a1:viejo', msj('aviso-a1')]])
    // baja: nada; el texto de a1 cambió: callado; algo nuevo: suena
    expect(cambios(antes, mapa([['esperan:2', msj('esperan', { cuenta: 2 })], ['aviso:a1:nuevo', msj('aviso-a1')], ['permiso:p1', msj('permiso-p1')]])))
      .toEqual([msj('aviso-a1', { actualiza: true }), msj('permiso-p1')])
    // sube: suena
    expect(cambios(antes, mapa([['esperan:4', msj('esperan', { cuenta: 4 })]]))).toEqual([msj('esperan', { cuenta: 4 })])
    // se había ido y vuelve: suena
    expect(cambios(mapa([]), mapa([['esperan:1', msj('esperan', { cuenta: 1 })]]))).toHaveLength(1)
  })

  test('al mirar: la cuenta que baja no se manda, y la cuenta no viaja al teléfono', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    let act: object = { avisos: [], permisos: [], teEsperan: 0 }
    const router = { handle: async () => ({ status: 200, json: Buffer.from(JSON.stringify(act)) }) }
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id, cadaMs: 60_000, calmaMs: 0, fetch: async () => { throw new Error('no va por la red') } })
    push.suscribir({ nativo: { id: 'abcd1234-ef' } })
    push.parar()
    await push.mirar()
    await push.mirar()
    act = { avisos: [], permisos: [], teEsperan: 0, entregasSinRevisar: 2, entregasPiden: 2 }
    expect(await push.mirar()).toBe(1)
    act = { avisos: [], permisos: [], teEsperan: 0, entregasSinRevisar: 1, entregasPiden: 1 }
    expect(await push.mirar()).toBe(0)
    const r = await push.esperar('abcd1234-ef', '0', push.epoca, 0) as { mensajes: Mensaje[] }
    expect(r.mensajes).toHaveLength(1)
    expect(r.mensajes[0]).toMatchObject({ tag: 'entregas', canal: 'entregas' })
    expect(r.mensajes[0]!.cuenta).toBeUndefined()
    push.desuscribir('nativo:abcd1234-ef')
    fs.rmSync(dir, { recursive: true, force: true })
  })

  /** Una oficina de mentira: la actividad se cambia a mano, el reloj también, y lo mandado se lee de la app de Android. */
  function armar(op: { calmaMs?: number } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    const o = { act: { avisos: [], permisos: [] } as Obj, entregas: [] as Obj[], ahora: 1_000_000 }
    const router = { handle: async (_m: string, ruta: string) => ({ status: 200, json: Buffer.from(JSON.stringify(ruta === '/api/entregas' ? { entregas: o.entregas } : o.act)) }) }
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id, cadaMs: 60_000, reloj: () => o.ahora, ...op, fetch: async () => { throw new Error('no va por la red') } })
    push.suscribir({ nativo: { id: 'abcd1234-ef' } })
    push.parar()
    // la mirada que arrancó al suscribir: que termine antes de empezar
    const listo = (async () => { while (await push.mirar() === 0 && (push as unknown as { visto?: unknown }).visto === undefined) await new Promise((r) => setTimeout(r, 1)) })()
    let desde = '0'
    const recibidos = async () => {
      const r = await push.esperar('abcd1234-ef', desde, push.epoca, 0) as { ultimo: number; mensajes: Mensaje[] }
      desde = String(r.ultimo)
      return r.mensajes
    }
    const fin = () => { push.desuscribir('nativo:abcd1234-ef'); fs.rmSync(dir, { recursive: true, force: true }) }
    return { o, push, recibidos, fin, listo }
  }
  // las de un paso de flujo traen origen flujo (piden tu decisión); las demás, de una tarea (para leer)
  const entrega = (id: number, agente: string, titulo: string, ref = '') => ({ id, estado: 'sin_revisar', agente, titulo, resumen: 'r', ref, origen: ref.startsWith('flujo:') ? 'flujo' : 'tarea' })

  test('lo que no es urgente espera a que se calme y sale junto; lo urgente sale ya y se lo lleva', async () => {
    const { o, push, recibidos, fin, listo } = armar()
    await listo
    await push.mirar()
    o.act = { avisos: [{ id: 'a1', tipo: 'respuesta', agente: 'lu', texto: 'uno' }], permisos: [] }
    expect(await push.mirar()).toBe(1)
    expect(await recibidos()).toEqual([])
    o.ahora += 20_000
    o.act = { avisos: [{ id: 'a1', tipo: 'respuesta', agente: 'lu', texto: 'uno' }, { id: 'a2', tipo: 'tarea', agente: 'clara', texto: 'hecho' }], permisos: [] }
    await push.mirar()
    o.ahora += 30_000 // 30 s después de lo último: todavía no
    await push.mirar()
    expect(await recibidos()).toEqual([])
    o.ahora += 15_000
    await push.mirar()
    expect((await recibidos()).map((m) => m.titulo)).toEqual(['lu te respondió', 'clara terminó una tarea'])
    // algo nuevo que no es urgente, y enseguida un permiso: sale todo ya
    o.act = { avisos: [{ id: 'a1', tipo: 'respuesta', agente: 'lu', texto: 'uno' }, { id: 'a3', tipo: 'respuesta', agente: 'marcos', texto: 'dos' }], permisos: [] }
    await push.mirar()
    o.act = { ...o.act, permisos: [{ id: 'p1', agente: 'lu', descripcion: 'Leer un archivo' }] }
    o.ahora += 8_000
    await push.mirar()
    expect((await recibidos()).map((m) => m.titulo)).toEqual(['marcos te respondió', 'lu necesita tu permiso'])
    // lo que se resolvió mientras esperaba no se manda
    o.act = { ...o.act, avisos: [...(o.act.avisos as Obj[]), { id: 'a4', tipo: 'tarea', agente: 'sofi', texto: 'x' }] }
    await push.mirar()
    o.act = { ...o.act, avisos: (o.act.avisos as Obj[]).filter((a) => a.id !== 'a4') }
    o.ahora += 60_000
    await push.mirar()
    expect(await recibidos()).toEqual([])
    fin()
  })

  test('aunque siga llegando algo, lo juntado sale a los 2 minutos', async () => {
    const { o, push, recibidos, fin, listo } = armar()
    await listo
    await push.mirar()
    for (let i = 1; i <= 5; i++) {
      o.act = { avisos: Array.from({ length: i }, (_, j) => ({ id: `a${j}`, tipo: 'tarea', agente: `ag${j}`, texto: 't' })), permisos: [] }
      await push.mirar()
      o.ahora += 30_000
    }
    const r = await recibidos()
    expect(r).toHaveLength(1)
    expect(r[0]!.titulo).toBe('5 cosas te esperan')
    fin()
  })

  test('un flujo: las entregas de sus pasos no suenan mientras anda; cuando te necesita, un solo aviso con la entrega', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    await listo
    o.act = { avisos: [], permisos: [], corridas: [{ id: 7, nombre: 'WhatsApp' }] }
    await push.mirar()
    o.entregas = [entrega(30, 'marcos', 'Investigación', 'flujo:7:0:1')]
    o.act = { ...o.act, entregasSinRevisar: 1, entregasPiden: 1 }
    await push.mirar()
    expect(await recibidos()).toEqual([])
    o.entregas = [...o.entregas, entrega(31, 'sofi', 'Boceto', 'flujo:7:1:1')]
    o.act = { ...o.act, entregasSinRevisar: 2, entregasPiden: 2, teEsperan: 0,
      avisos: [{ id: 'a9', tipo: 'flujo', agente: '', texto: '«WhatsApp» espera tu aprobación: Hacer el boceto', ref: '7' },
        { id: 'flujo:7', tipo: 'flujo', agente: '', texto: '«WhatsApp» te necesita: Hacer el boceto', ref: '7' }] }
    await push.mirar()
    const r = await recibidos()
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ titulo: '«WhatsApp» espera tu aprobación: Hacer el boceto', tag: 'entrega-31', canal: 'necesitan', texto: 'sofi dejó «Boceto»: r' })
    expect(r[0]!.botones!.map((b) => b.id)).toEqual(['visto', 'cambios'])
    expect(r[0]).not.toHaveProperty('corrida')
    fin()
  })

  test('un flujo que termina: un aviso con un renglón por cada entrega de sus pasos', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    await listo
    o.act = { avisos: [], permisos: [], corridas: [{ id: 8, nombre: 'Skills' }] }
    await push.mirar()
    o.entregas = [entrega(40, 'marcos', 'Bajada', 'flujo:8:0:1'), entrega(41, 'sofi', 'Boceto', 'flujo:8:1:1')]
    o.act = { ...o.act, entregasSinRevisar: 2, entregasPiden: 2 }
    await push.mirar()
    expect(await recibidos()).toEqual([])
    o.act = { avisos: [{ id: 'a5', tipo: 'flujo', agente: '', texto: '«Skills» terminó', ref: '8' }], permisos: [], corridas: [], entregasSinRevisar: 2, entregasPiden: 2 }
    await push.mirar()
    const r = await recibidos()
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ titulo: 'Terminó un flujo', texto: '«Skills» terminó',
      lista: [{ quien: 'marcos', que: 'dejó «Bajada»' }, { quien: 'sofi', que: 'dejó «Boceto»' }] })
    fin()
  })

  test('las entregas retenidas de un flujo que se cerró sin avisar salen solas; las ya vistas no', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    await listo
    o.act = { avisos: [], permisos: [], corridas: [{ id: 9, nombre: 'X' }] }
    await push.mirar()
    o.entregas = [entrega(50, 'lu', 'Uno', 'flujo:9:0:1'), entrega(51, 'lu', 'Dos', 'flujo:9:1:1')]
    o.act = { ...o.act, entregasSinRevisar: 2, entregasPiden: 2 }
    await push.mirar()
    o.entregas = [o.entregas[1]!]
    o.act = { avisos: [], permisos: [], corridas: [], entregasSinRevisar: 1, entregasPiden: 1 }
    await push.mirar()
    expect((await recibidos()).map((m) => m.tag)).toEqual(['entrega-51'])
    fin()
  })

  test('«Te esperan en la Bandeja» que pasa por 0 y vuelve sin subir no suena de nuevo', async () => {
    const { o, push, recibidos, fin, listo } = armar()
    await listo
    await push.mirar()
    o.act = { avisos: [], permisos: [], teEsperan: 2 }
    await push.mirar()
    expect((await recibidos()).map((m) => [m.titulo, m.actualiza])).toEqual([['Te esperan en la Bandeja', undefined]])
    o.act = { avisos: [], permisos: [], teEsperan: 0 }
    await push.mirar()
    o.act = { avisos: [], permisos: [], teEsperan: 1 }
    o.ahora += 5 * 60_000
    await push.mirar()
    o.ahora += 60_000
    await push.mirar()
    expect((await recibidos()).map((m) => [m.texto, m.actualiza])).toEqual([['Una pregunta o propuesta para contestar.', true]])
    // si sube por encima de lo último visto, suena
    o.act = { avisos: [], permisos: [], teEsperan: 3 }
    await push.mirar()
    expect((await recibidos()).map((m) => m.actualiza)).toEqual([undefined])
    // pasada la media hora, se olvida
    o.act = { avisos: [], permisos: [], teEsperan: 0 }
    await push.mirar()
    o.ahora += 31 * 60_000
    await push.mirar()
    o.act = { avisos: [], permisos: [], teEsperan: 1 }
    await push.mirar()
    expect((await recibidos()).map((m) => m.actualiza)).toEqual([undefined])
    fin()
  })

  test('varios juntos: un renglón por cada uno, con quién y qué', () => {
    const v = varios([
      { titulo: 'Marce necesita tu permiso', texto: '', url: '', tag: 'a', agente: { nombre: 'Marce' } },
      { titulo: 'Patricia te pregunta', texto: '', url: '', tag: 'b', agente: { nombre: 'Patricia' } },
      { titulo: 'Te esperan en la Bandeja', texto: '', url: '', tag: 'c' },
      { titulo: 'Sofía dejó «X»', texto: '', url: '', tag: 'd', agente: { nombre: 'Sofía' } },
    ])
    expect(v.titulo).toBe('4 cosas te esperan')
    expect(v.lista).toEqual([{ quien: 'Marce', que: 'necesita tu permiso' }, { quien: 'Patricia', que: 'te pregunta' },
      { quien: '', que: 'Te esperan en la Bandeja' }, { quien: 'Sofía', que: 'dejó «X»' }])
  })

  test('los botones de un aviso van por la API de siempre', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    const pedidos: [string, string, string][] = []
    let estado = 200
    const router = { handle: async (metodo: string, ruta: string, _q: object, cuerpo?: Buffer) => {
      pedidos.push([metodo, ruta, cuerpo ? cuerpo.toString() : ''])
      if (ruta.startsWith('/api/charlas/tarjetas/')) return { status: estado, json: Buffer.from(JSON.stringify(estado === 200 ? { mensaje: { agente: 'pato', session: 's1', texto: 'Elijo: Cercano' } } : { error: 'Esa pregunta ya tuvo respuesta.' })) }
      return { status: 200, json: Buffer.from('{}') }
    } }
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id })
    await push.accion({ aviso: 'permiso-p91', accion: 'siempre' })
    await push.accion({ aviso: 'entrega-17', accion: 'visto' })
    await push.accion({ aviso: 'entrega-17', accion: 'cambios', texto: 'Sumá noviembre' })
    await push.accion({ aviso: 'pregunta-42', accion: 'opcion-1' })
    await new Promise((r) => setTimeout(r, 0))
    expect(pedidos).toEqual([
      ['POST', '/api/permisos/p91', '{"decision":"siempre"}'],
      ['POST', '/api/entregas/17/revisada', '{}'],
      ['POST', '/api/entregas/17/cambios', '{"texto":"Sumá noviembre"}'],
      ['POST', '/api/charlas/tarjetas/42', '{"accion":"responder","opcion":1}'],
      ['POST', '/api/chat', '{"agent":"pato","session":"s1","message":"Elijo: Cercano"}'],
    ])
    await expect(push.accion({ aviso: 'entrega-17', accion: 'cambios' })).rejects.toThrow(/Escribí/)
    await expect(push.accion({ aviso: 'permiso-p1', accion: 'borrar_todo' })).rejects.toThrow(/no existe/)
    await expect(push.accion({ aviso: 'varios', accion: 'x' })).rejects.toThrow(/no tiene acciones/)
    estado = 409
    await expect(push.accion({ aviso: 'pregunta-42', accion: 'opcion-0' })).rejects.toThrow(/ya tuvo respuesta/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  test('«No era urgente»: queda revisado y el celular recibe qué no lo era; cada respuesta va a la secretaría', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    const pedidos: [string, string][] = []
    const router = { handle: async (_m: string, ruta: string, _q: object, cuerpo?: Buffer) => {
      pedidos.push([ruta, cuerpo ? cuerpo.toString() : ''])
      if (ruta === '/api/secretaria/no-urgente') return { status: 200, json: Buffer.from(JSON.stringify({ ok: true, chat: { jid: 'x', nombre: 'Obra Palermo' } })) }
      return { status: 200, json: Buffer.from(JSON.stringify({ avisos: [] })) }
    } }
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id, cadaMs: 60_000, fetch: async () => { throw new Error('no va por la red') } })
    push.suscribir({ nativo: { id: 'abcd1234-ef' } })
    push.parar()
    await push.accion({ aviso: 'entrega-17', accion: 'no_urgente' })
    const r = await push.esperar('abcd1234-ef', '0', push.epoca, 0) as { mensajes: Mensaje[] }
    expect(r.mensajes).toEqual([expect.objectContaining({ tag: 'nourgente-17', canal: 'avance', titulo: 'Anotado. ¿Qué no era urgente?' })])
    expect(r.mensajes[0]!.botones!.map((b) => b.titulo)).toEqual(['Nada de Obra Palermo', 'Ese tema', 'Escribir…'])
    await push.accion({ aviso: 'nourgente-17', accion: 'tema' })
    await push.accion({ aviso: 'nourgente-17', accion: 'texto', texto: 'Los horarios de la obra' })
    await expect(push.accion({ aviso: 'nourgente-17', accion: 'texto' })).rejects.toThrow(/Escribí/)
    await expect(push.accion({ aviso: 'nourgente-17', accion: 'borrar' })).rejects.toThrow(/no existe/)
    expect(pedidos.filter(([ruta]) => ruta === '/api/secretaria/no-urgente').map(([, c]) => c)).toEqual([
      '{"entrega":17,"como":"marcar"}', '{"entrega":17,"como":"tema"}', '{"entrega":17,"como":"texto","texto":"Los horarios de la obra"}'])
    fs.rmSync(dir, { recursive: true, force: true })
  })
  test('otros canales (WhatsApp): sin teléfonos igual se mira; reciben solo lo que suena y lo que eligen', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    let act: object = { avisos: [], permisos: [] }
    const router = { handle: async () => ({ status: 200, json: Buffer.from(JSON.stringify(act)) }) }
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id, cadaMs: 60_000, calmaMs: 0, fetch: async () => { throw new Error('no va por la red') } })
    const llegados: string[][] = []
    let prendido = false
    push.canalesExtra.push({ activo: () => prendido, quiere: (m) => m.canal === 'necesitan', enviar: async (ms) => { llegados.push(ms.map((m) => m.titulo)) } })
    expect(await push.mirar()).toBe(0)
    prendido = true
    expect(await push.mirar()).toBe(0)
    act = { avisos: [{ id: 'a1', tipo: 'respuesta', agente: 'marce', texto: 'hola' }], permisos: [{ id: 'p1', agente: 'marce', descripcion: 'Mandar un mail' }] }
    expect(await push.mirar()).toBe(2)
    expect(llegados).toEqual([['marce necesita tu permiso']])
    // lo mismo otra vez no se repite
    await push.mirar()
    expect(llegados).toHaveLength(1)
    push.parar()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  test('tocar un aviso con la oficina abierta: la app anota la pantalla y la web la toma una sola vez', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    const push = new AvisosPush({ dir, router: () => ({ handle: async () => ({ status: 200, json: Buffer.from('{}') }) }), nombre: (id) => id })
    expect(() => push.pedirIr('x', '#/bandeja/hoy')).toThrow(/id/)
    expect(() => push.pedirIr('abcd1234-ef', 'https://otro')).toThrow(/pantalla/)
    expect(await push.tomarIr('abcd1234-ef')).toEqual({ ruta: null })
    push.pedirIr('abcd1234-ef', '#/trabajo/asuntos')
    expect(await push.tomarIr('otro-id-123')).toEqual({ ruta: null })
    expect(await push.tomarIr('abcd1234-ef')).toEqual({ ruta: '#/trabajo/asuntos' })
    expect(await push.tomarIr('abcd1234-ef')).toEqual({ ruta: null })
    // la web pregunta antes de que llegue: espera hasta que la app la anota
    const espera = push.tomarIr('abcd1234-ef', 2000)
    setTimeout(() => push.pedirIr('abcd1234-ef', '#/bandeja/hoy'), 20)
    expect(await espera).toEqual({ ruta: '#/bandeja/hoy' })
    expect(await push.tomarIr('abcd1234-ef', 10)).toEqual({ ruta: null })
  })

  test('lo urgente de la secretaría sale ya, por el canal de lo que te necesita', async () => {
    const { o, push, recibidos, fin, listo } = armar()
    await listo
    await push.mirar()
    o.entregas = [{ id: 60, estado: 'sin_revisar', agente: 'clara', titulo: 'Urgente: el colegio', resumen: 'r', ref: 'secretaria:3', origen: 'secretaria' }]
    o.act = { avisos: [], permisos: [], entregasSinRevisar: 1, entregasPiden: 1 }
    await push.mirar()
    const r = await recibidos()
    expect(r.map((m) => m.tag)).toEqual(['entrega-60'])
    expect(r[0]).toMatchObject({ canal: 'necesitan', canalPropio: 'sec_urgente' })
    fin()
  })

  test('el resumen de la mañana y el aviso de antes suenan con su título, por el canal del reporte', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    o.ahora = new Date(2026, 11, 11, 8, 40).getTime()
    await listo
    await push.mirar()
    o.entregas = [
      { id: 80, estado: 'sin_revisar', agente: 'clara', titulo: 'Resumen de la mañana', resumen: 'r', ref: 'secretaria:m4', origen: 'secretaria' },
      { id: 81, estado: 'sin_revisar', agente: 'clara', titulo: 'A las 10:30: Dentista', resumen: 'r', ref: 'secretaria:a17000000000', origen: 'secretaria' },
    ]
    o.act = { avisos: [], permisos: [], entregasSinRevisar: 2, entregasPiden: 0, agente: 'clara' }
    await push.mirar()
    const r = await recibidos()
    expect(r.map((m) => m.titulo)).toEqual(['Resumen de la mañana', 'A las 10:30: Dentista'])
    expect(r.every((m) => m.canalPropio === 'sec_reporte' && !m.paraLeer)).toBe(true)
    // el buen día es un mensaje del canal: abre Hablar; el aviso de antes, Hoy
    expect(r.map((m) => m.url)).toEqual(['/?movil=1#/hablar', '/?movil=1#/bandeja/hoy'])
    fin()
  })

  test('el aviso del buen día abre Hablar aunque venga el ajuste viejo «enHablar» (el aviso de antes no)', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    o.ahora = new Date(2026, 11, 11, 8, 40).getTime()
    await listo
    await push.mirar()
    o.entregas = [
      { id: 80, estado: 'sin_revisar', agente: 'clara', titulo: 'Resumen de la mañana', resumen: 'r', ref: 'secretaria:m4', origen: 'secretaria' },
      { id: 81, estado: 'sin_revisar', agente: 'clara', titulo: 'A las 10:30: Dentista', resumen: 'r', ref: 'secretaria:a17000000000', origen: 'secretaria' },
    ]
    o.act = { avisos: [], permisos: [], entregasSinRevisar: 2, entregasPiden: 0, agente: 'clara', enHablar: true }
    await push.mirar()
    const r = await recibidos()
    expect(r.map((m) => [m.titulo, m.url])).toEqual([['Resumen de la mañana', '/?movil=1#/hablar'], ['A las 10:30: Dentista', '/?movil=1#/bandeja/hoy']])
    fin()
  })

  test('el tope de preguntas por día: pasado el tope, las propuestas de la secretaría esperan a la tanda', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    o.ahora = new Date(2026, 11, 11, 10, 0).getTime()
    await listo
    await push.mirar()
    const prop = (id: number) => ({ id, estado: 'sin_revisar', agente: 'clara', titulo: 'Propuesta ' + id, resumen: 'r', ref: '', origen: 'propuesta', sid: 's' + id })
    o.entregas = [prop(90), prop(91)]
    o.act = { avisos: [], permisos: [], entregasSinRevisar: 2, entregasPiden: 2, agente: 'clara', tope: 2 }
    await push.mirar()
    expect((await recibidos()).map((m) => m.tag)).toEqual(['entrega-90', 'entrega-91'])
    o.entregas = [prop(90), prop(91), prop(92)]
    o.act = { ...o.act, entregasSinRevisar: 3, entregasPiden: 3 }
    await push.mirar()
    expect(await recibidos()).toEqual([])
    // sale en la tanda de lo para leer (13:00)
    o.ahora = new Date(2026, 11, 11, 13, 0).getTime()
    await push.mirar()
    expect((await recibidos()).map((m) => m.tag)).toEqual(['entrega-92'])
    // al otro día vuelve a contar desde cero
    o.ahora = new Date(2026, 11, 12, 10, 0).getTime()
    o.entregas = [prop(93)]
    o.act = { ...o.act, entregasSinRevisar: 1, entregasPiden: 1 }
    await push.mirar()
    expect((await recibidos()).map((m) => m.tag)).toEqual(['entrega-93'])
    fin()
  })

  test('en el no molestar se guarda y sale al terminar, si sigue pendiente', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    o.ahora = new Date(2026, 11, 11, 23, 0).getTime()
    push.silencio({ endpoint: 'nativo:abcd1234-ef', desde: '22:00', hasta: '07:00' })
    await listo
    await push.mirar()
    o.act = { avisos: [], permisos: [{ id: 'p1', agente: 'lu', descripcion: 'Leer' }, { id: 'p2', agente: 'lu', descripcion: 'Escribir' }] }
    await push.mirar()
    expect(await recibidos()).toEqual([])
    // uno se contestó durante la noche: ese ya no suena
    o.act = { avisos: [], permisos: [{ id: 'p2', agente: 'lu', descripcion: 'Escribir' }] }
    o.ahora = new Date(2026, 11, 12, 6, 0).getTime()
    await push.mirar()
    expect(await recibidos()).toEqual([])
    o.ahora = new Date(2026, 11, 12, 7, 1).getTime()
    await push.mirar()
    expect((await recibidos()).map((m) => m.tag)).toEqual(['permiso-p2'])
    fin()
  })

  test('con la app en uso no suena el celular', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    await listo
    await push.mirar()
    push.anotarPresencia()
    o.act = { avisos: [], permisos: [{ id: 'p1', agente: 'lu', descripcion: 'Leer' }] }
    await push.mirar()
    expect(await recibidos()).toEqual([])
    // después de un rato sin usarla vuelve a sonar lo nuevo (lo que ya viste en la app no se repite)
    o.ahora += 3 * 60_000
    o.act = { avisos: [], permisos: [{ id: 'p1', agente: 'lu', descripcion: 'Leer' }, { id: 'p2', agente: 'lu', descripcion: 'Escribir' }] }
    await push.mirar()
    expect((await recibidos()).map((m) => m.tag)).toEqual(['permiso-p2'])
    fin()
  })

  test('lo para leer espera a la próxima tanda del día y sale junto', async () => {
    const { o, push, recibidos, fin, listo } = armar({ calmaMs: 0 })
    o.ahora = new Date(2026, 11, 11, 10, 0).getTime()
    await listo
    await push.mirar()
    o.entregas = [entrega(70, 'lu', 'Resumen'), entrega(71, 'sofi', 'Notas')]
    o.act = { avisos: [], permisos: [], entregasSinRevisar: 2, entregasPiden: 0 }
    await push.mirar()
    o.ahora = new Date(2026, 11, 11, 12, 59).getTime()
    await push.mirar()
    expect(await recibidos()).toEqual([])
    // una se leyó antes de la tanda: sale solo la otra
    o.entregas = [entrega(71, 'sofi', 'Notas')]
    o.act = { ...o.act, entregasSinRevisar: 1 }
    o.ahora = new Date(2026, 11, 11, 13, 0).getTime()
    await push.mirar()
    expect((await recibidos()).map((m) => m.tag)).toEqual(['entrega-71'])
    fin()
  })

  test('pasoHora: alguna de las horas cayó entre las dos marcas (cruza la medianoche)', () => {
    const t = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
    expect(pasoHora(t(11, 8, 59), t(11, 9, 0), ['09:00'])).toBe(true)
    expect(pasoHora(t(11, 9, 0), t(11, 9, 5), ['09:00'])).toBe(false)
    expect(pasoHora(t(11, 20, 0), t(12, 9, 30), ['09:00', '19:00'])).toBe(true)
    expect(pasoHora(t(11, 20, 0), t(12, 8, 0), ['09:00', '19:00'])).toBe(false)
  })
})

describe('aviso del límite de Claude', () => {
  const ahora = new Date(2026, 11, 13, 10, 0)
  test('una vez por ventana, con la hora en que vuelven a trabajar', () => {
    const uso = { disponible: true, cinco_horas: { pct: 100, estado: 'limite', reinicia: new Date(2026, 11, 13, 15, 40).toISOString() }, semana: { pct: 40 } }
    const m = queAvisar({}, (id) => id, { uso, ahora })
    expect([...m.keys()]).toEqual([`limite:cinco_horas:${new Date(2026, 11, 13, 15, 40).toISOString()}`])
    expect([...m.values()][0]).toMatchObject({ titulo: 'Llegaste al límite de Claude', texto: 'Se llenó el uso de las 5 horas. Los agentes vuelven a trabajar a las 15:40.', tag: 'limite-cinco_horas' })
    expect(queAvisar({}, (id) => id, { uso: { disponible: true, cinco_horas: { pct: 80, estado: 'cerca' } }, ahora }).size).toBe(0)
  })
  test('la semanal dice el día', () => {
    const uso = { semana: { estado: 'limite', reinicia: new Date(2026, 11, 17, 9, 5).toISOString() } }
    expect([...queAvisar({}, (id) => id, { uso, ahora }).values()][0]!.texto).toBe('Se llenó el uso semanal. Los agentes vuelven a trabajar el jueves a las 9:05.')
  })
})
