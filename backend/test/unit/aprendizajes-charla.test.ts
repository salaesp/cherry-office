// Lo aprendido en las charlas (aprendizajes-charla.ts): una charla quieta se lee sola, lo propuesto queda como sugerencia
// (en la charla y en «Para la memoria») y entra a la memoria solo si la persona lo suma.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { Aprendizajes, AprendizajesCharla, aprendizajesDe, destinoDe } from '../../src/aprendizajes-charla.js'
import { proyectosDe } from '../../src/proyectos.js'
import { proyectosCharlaDe } from '../../src/charla-proyectos.js'
import { memoriaDe, proyectoDelTema } from '../../src/memoria.js'
import { mcpDe } from '../../src/consultas.js'
import { OficinaStore } from '../../src/oficina.js'
import { Sandbox } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

async function preparar() {
  const b = arrancar(new Sandbox())
  const carpeta = await oficina(b, ['marce'])
  const of = OficinaStore.leer(carpeta)
  if ((of.memoria?.version ?? 1) < 2) OficinaStore.escribir({ ...of, memoria: { version: 2 } }, carpeta)
  const st = b.servicios.store
  const charla = (textos: string[], agente = 'marce') => {
    const sid = randomUUID()
    st.asegurarSesion(sid, agente, carpeta)
    textos.forEach((t, i) => st.agregar(sid, i % 2 === 0 ? 'u' : 'a', t))
    return sid
  }
  // un reloj una hora adelante: las charlas recién escritas ya están «quietas»
  const ap = new AprendizajesCharla(b.servicios, () => Date.now() / 1000 + 3600)
  const pedidos: string[] = []
  let respuesta = '{"aprendizajes": [{"tema": "Luis", "hecho": "Luis prefiere WhatsApp a la mañana."}, {"tema": "", "hecho": "El taller cierra el 24."}]}'
  ap.leer = async (p) => { pedidos.push(p); return respuesta }
  return { b, carpeta, ap, charla, pedidos, responder: (t: string) => { respuesta = t } }
}

const cuatro = ['¿Cómo le escribo a Luis?', 'Por WhatsApp, a la mañana.', 'Ok, y el taller cuándo cierra?', 'El 24.']

describe('parsear', () => {
  test('toma hechos válidos, saltea repetidos y vacíos, recorta el tema', () => {
    const r = Aprendizajes.parsear('bla {"aprendizajes": [{"tema": "' + 'x'.repeat(200) + '", "hecho": " Uno. "}, {"hecho": "uno."}, {"hecho": ""}, {"tema": 3, "hecho": "Dos."}]} bla')
    expect(r).toEqual([{ tema: 'x'.repeat(80), hecho: 'Uno.' }, { tema: '', hecho: 'Dos.' }])
    expect(Aprendizajes.parsear('nada')).toBeUndefined()
    expect(Aprendizajes.parsear('{"aprendizajes": []}')).toEqual([])
  })
})

describe('lectura automática', () => {
  test('lee una charla quieta una sola vez y propone sin escribir la memoria', async () => {
    const { b, carpeta, ap, charla, pedidos } = await preparar()
    const sid = charla(cuatro)
    charla(['hola', 'hola'])   // muy corta: no se lee
    expect(ap.candidatas(carpeta, OficinaStore.leer(carpeta)).map((x) => x.sid)).toEqual([sid])
    expect(await ap.revisar()).toBe(2)
    expect(pedidos[0]).toContain('Por WhatsApp, a la mañana.')
    expect(fs.existsSync(path.join(carpeta, 'conocimiento', 'temas', 'luis.md'))).toBe(false)
    // ya leída: no se vuelve a leer hasta que haya mensajes nuevos
    expect(await ap.revisar()).toBe(0)
    expect(pedidos).toHaveLength(1)
    const tj = (await llamar(b, 'GET', '/api/charlas/tarjetas', undefined, { session: sid })).obj
    expect(tj.aprendizajes).toHaveLength(2)
    expect(tj.aprendizajes[0]).toMatchObject({ hecho: 'Luis prefiere WhatsApp a la mañana.', tema: 'Luis', turno: 3, estado: 'pendiente', nombre: 'Marce' })
    const pend = (await llamar(b, 'GET', '/api/charlas/pendientes')).obj
    expect(pend.deCharlas).toHaveLength(2)
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(1)
  })

  test('con mensajes nuevos lee solo lo nuevo, con lo de antes como contexto', async () => {
    const { b, ap, charla, pedidos, responder } = await preparar()
    const sid = charla(cuatro)
    await ap.revisar()
    for (const [r, t] of [['u', 'Otra cosa: el proveedor nuevo es Envases del Sur'], ['a', 'Anotado.'], ['u', 'Paga a 30 días'], ['a', 'Perfecto.']] as const) b.servicios.store.agregar(sid, r, t)
    responder('{"aprendizajes": []}')
    expect(await ap.revisar()).toBe(0)
    expect(pedidos).toHaveLength(2)
    expect(pedidos[1]).toMatch(/Charla nueva:\n[\s\S]*Envases del Sur/)
    expect(pedidos[1]!.split('Charla nueva:')[1]).not.toContain('¿Cómo le escribo a Luis?')
    expect(pedidos[1]).toContain('Ya propuesto de esta charla')
  })

  test('si el modelo falla no la marca como leída', async () => {
    const { ap, charla } = await preparar()
    charla(cuatro)
    ap.leer = async () => { throw new Error('caído') }
    expect(await ap.revisar()).toBe(0)
    ap.leer = async () => '{"aprendizajes": [{"tema": "", "hecho": "Algo."}]}'
    expect(await ap.revisar()).toBe(1)
  })
})

describe('sumar y descartar', () => {
  test('sumar escribe en el tema con autor; sin tema va al diario; descartar no escribe', async () => {
    const { b, carpeta, ap, charla } = await preparar()
    const sid = charla(cuatro)
    await ap.revisar()
    // el módulo instalado comparte la misma tabla: las rutas ven lo que propuso el de la prueba
    expect(aprendizajesDe(b.servicios)).toBeDefined()
    const xs = (await llamar(b, 'GET', '/api/aprendizajes')).obj.aprendizajes as { id: number; tema: string }[]
    const luis = xs.find((x) => x.tema === 'Luis')!, otro = xs.find((x) => x.tema === '')!
    const r = await llamar(b, 'POST', `/api/aprendizajes/${luis.id}/sumar`, {})
    expect(r.obj).toMatchObject({ ok: true, tema: 'luis' })
    const tema = fs.readFileSync(path.join(carpeta, 'conocimiento', 'temas', 'luis.md'), 'utf8')
    expect(tema).toContain('Luis prefiere WhatsApp a la mañana.')
    expect(tema).toContain('(charla con Marce)')
    expect((await llamar(b, 'POST', `/api/aprendizajes/${luis.id}/sumar`, {})).status).toBe(404)
    expect((await llamar(b, 'POST', `/api/aprendizajes/${otro.id}/descartar`, {})).status).toBe(200)
    expect((await llamar(b, 'GET', '/api/aprendizajes')).obj.aprendizajes).toEqual([])
    // la tarjeta de la charla los sigue mostrando, resueltos
    const tj = (await llamar(b, 'GET', '/api/aprendizajes', undefined, { session: sid })).obj.aprendizajes as { estado: string }[]
    expect(tj.map((x) => x.estado).sort()).toEqual(['descartada', 'sumada'])
  })

  test('lote suma varias de una vez', async () => {
    const { b, ap, charla } = await preparar()
    charla(cuatro)
    await ap.revisar()
    const ids = ((await llamar(b, 'GET', '/api/aprendizajes')).obj.aprendizajes as { id: number }[]).map((x) => x.id)
    expect((await llamar(b, 'POST', '/api/aprendizajes/lote', { accion: 'sumar', ids })).obj).toMatchObject({ ok: true, hechas: 2 })
    expect((await llamar(b, 'POST', '/api/aprendizajes/lote', { accion: 'otra', ids })).status).toBe(400)
  })
})

describe('WhatsApp traído con «Traer anteriores»', () => {
  const MAMA = '5491100000002@s.whatsapp.net'

  async function conWhatsApp() {
    const b = arrancar(new Sandbox(), { HQ_WHATSAPP: '0' })
    const carpeta = await oficina(b, ['marce'])
    const of = OficinaStore.leer(carpeta)
    if ((of.memoria?.version ?? 1) < 2) OficinaStore.escribir({ ...of, memoria: { version: 2 } }, carpeta)
    const { whatsappDe } = await import('../../src/whatsapp.js')
    const wa = whatsappDe(b.servicios)!
    wa.store.elegir(MAMA, 'Envases del Sur', undefined)
    const ap = new AprendizajesCharla(b.servicios)
    const pedidos: string[] = []
    ap.leer = async (p) => { pedidos.push(p); return '{"aprendizajes": [{"tema": "Proveedores", "hecho": "Envases del Sur cobra a 30 días (marzo 2026)."}]}' }
    return { b, carpeta, wa, ap, pedidos }
  }

  test('lee solo lo traído, una vez, y lo propone como de la secretaría con la fuente', async () => {
    const { b, carpeta, wa, ap, pedidos } = await conWhatsApp()
    wa.store.guardar({ id: 'n1', chat: MAMA, de: MAMA, propio: false, ts: 1_770_000_000, tipo: 'texto', texto: 'mensaje nuevo de hoy' })
    expect(await ap.revisarWhatsApp()).toBe(0)   // sin traídos no hay nada que leer
    wa.store.guardar({ id: 'v1', chat: MAMA, de: MAMA, propio: false, ts: 1_760_000_000, tipo: 'texto', texto: 'les cobramos a 30 días', anterior: true })
    wa.store.guardar({ id: 'v2', chat: MAMA, de: 'yo', propio: true, ts: 1_760_000_100, tipo: 'texto', texto: 'perfecto', anterior: true })
    expect(ap.chatsWA().map((c) => c.jid)).toEqual([MAMA])
    expect(await ap.revisarWhatsApp()).toBe(1)
    expect(pedidos).toHaveLength(1)
    expect(pedidos[0]).toContain('les cobramos a 30 días')
    expect(pedidos[0]).not.toContain('mensaje nuevo de hoy')
    expect(ap.waEstado.get(MAMA)).toMatchObject({ estado: 'listo', propuestos: 1 })
    // ya leído: no se vuelve a leer; lo nuevo que se traiga, sí (y lo repetido no se propone dos veces)
    expect(await ap.revisarWhatsApp()).toBe(0)
    wa.store.guardar({ id: 'v3', chat: MAMA, de: MAMA, propio: false, ts: 1_759_000_000, tipo: 'texto', texto: 'lo de siempre', anterior: true })
    expect(await ap.revisarWhatsApp()).toBe(0)
    expect(pedidos).toHaveLength(2)
    expect(pedidos[1]).not.toContain('les cobramos')
    const pend = (await llamar(b, 'GET', '/api/aprendizajes')).obj.aprendizajes as Record<string, unknown>[]
    expect(pend).toHaveLength(1)
    expect(pend[0]).toMatchObject({ origen: 'secretaria', fuente: 'WhatsApp · Envases del Sur', tema: 'Proveedores' })
    // sumado: queda en el tema con la fuente; nada entró antes de sumarlo
    expect(fs.existsSync(path.join(carpeta, 'conocimiento', 'temas', 'proveedores.md'))).toBe(false)
    await llamar(b, 'POST', `/api/aprendizajes/${pend[0]!.id}/sumar`, {})
    expect(fs.readFileSync(path.join(carpeta, 'conocimiento', 'temas', 'proveedores.md'), 'utf8')).toContain('Secretaría (WhatsApp · Envases del Sur)')
  })

  test('si el modelo falla no avanza y la fila del chat lo muestra', async () => {
    const { b, wa, ap } = await conWhatsApp()
    wa.store.guardar({ id: 'v1', chat: MAMA, de: MAMA, propio: false, ts: 1_760_000_000, tipo: 'texto', texto: 'algo', anterior: true })
    ap.leer = async () => { throw new Error('caído') }
    expect(await ap.revisarWhatsApp()).toBe(0)
    expect(ap.chatsWA()).toHaveLength(1)
    // el módulo instalado engancha la fila (este de la prueba no): se ve con el suyo
    const inst = aprendizajesDe(b.servicios)!
    inst.waEstado.set(MAMA, { estado: 'leyendo', propuestos: 2, cuando: Date.now() })
    const chats = (await llamar(b, 'GET', '/api/whatsapp')).obj.chats as Record<string, unknown>[]
    expect(chats.find((c) => c.jid === MAMA)).toMatchObject({ memoria: { estado: 'leyendo', propuestos: 2 } })
  })
})

describe('lo de un proyecto va al proyecto (etapa 6 de proyectos)', () => {
  test('el modelo marca el proyecto (o se reconoce sin IA); al sumar va a la bitácora, o a la memoria si la persona elige', async () => {
    const { b, carpeta, ap, charla, pedidos, responder } = await preparar()
    const g = proyectosDe(b.servicios)!
    g.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Tienda online', objetivo: 'Vender por la web', palabras: ['tienda', 'online', 'vender'] })
    responder('{"aprendizajes": [{"tema": "Tienda", "hecho": "Se eligió Tiendanube para la tienda.", "proyecto": "tienda-online"}, {"tema": "Luis", "hecho": "Luis prefiere WhatsApp.", "proyecto": "no-existe"}, {"tema": "", "hecho": "La tienda online va a vender remeras primero."}, {"tema": "Pagos", "hecho": "Los clientes de la tienda online pagan por transferencia.", "proyecto": ""}, {"tema": "", "hecho": "La landing sale el 20.", "proyecto": "Tienda Online"}]}')
    const sid = charla(cuatro)
    expect(await ap.revisar()).toBe(5)
    expect(pedidos[0]).toContain('- tienda-online: Tienda online')
    const ps = ap.datos.deCharla(carpeta, sid)
    // vacío = memoria a propósito (aunque nombre el proyecto); el título en vez del slug también vale
    expect(ps.map((x) => x.proyecto)).toEqual(['tienda-online', '', 'tienda-online', '', 'tienda-online'])
    expect(ap.json(ps[0]!)).toMatchObject({ proyecto: 'tienda-online', proyectoTitulo: 'Tienda online' })
    // sumar: el primero a la bitácora; el tercero, la persona lo manda a la memoria
    expect(ap.sumar(carpeta, ps[0]!.id)).toMatchObject({ proyecto: 'tienda-online' })
    expect(g.leer(carpeta, 'tienda-online')!.bitacora.map((e) => e.texto)).toContain('Se eligió Tiendanube para la tienda.')
    expect(ap.sumar(carpeta, ps[2]!.id, true, true)).toMatchObject({ diario: true })
    expect(g.leer(carpeta, 'tienda-online')!.bitacora.map((e) => e.texto)).not.toContain('La tienda online va a vender remeras primero.')
    expect(ap.datos.deCharla(carpeta, sid)[2]!.proyecto).toBe('')   // quedó registrado que fue a la memoria
    // el proyecto se cerró mientras esperaba: se ve y se suma como de la memoria, avisando
    g.cambiar(carpeta, OficinaStore.leer(carpeta), 'tienda-online', { estado: 'terminado' })
    expect(ap.json(ap.datos.deCharla(carpeta, sid)[4]!).proyecto).toBeUndefined()
    expect(ap.sumar(carpeta, ps[4]!.id)).toMatchObject({ ok: true, aviso: expect.stringContaining('fue a la memoria') })
  })

  test('destino sin IA: solo si nombra claramente uno; la secretaría puede mandar «proyecto»', async () => {
    const ps = [{ slug: 'tienda-online', titulo: 'Tienda online', objetivo: '', palabras: ['tienda', 'online'] }, { slug: 'mudanza', titulo: 'Mudanza del local', objetivo: '', palabras: ['mudanza', 'local'] }]
    expect(destinoDe('Hablamos de la tienda online', undefined, ps)).toBe('tienda-online')
    expect(destinoDe('Hablamos de la tienda online', '', ps)).toBe('')
    expect(destinoDe('Luis prefiere WhatsApp', undefined, ps)).toBe('')
    expect(destinoDe('x', 'otro', ps)).toBe('')
    const { b, carpeta, ap } = await preparar()
    proyectosDe(b.servicios)!.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Tienda online' })
    expect(ap.proponerDeFuente({ oficina: carpeta, sid: randomUUID(), agente: 'marce', hecho: 'El proveedor entrega el 10.', tema: '', fuente: 'Gmail', proyecto: 'tienda online' })).toBeUndefined()
    expect(ap.datos.pendientes(carpeta)[0]!.proyecto).toBe('tienda-online')
    expect(ap.proponerDeFuente({ oficina: carpeta, sid: randomUUID(), agente: 'marce', hecho: 'Otra cosa.', tema: '', fuente: 'Gmail', proyecto: 'nada que ver' })).toContain('No hay un proyecto')
  })

  test('proyecto nuevo sugerido: se crea recién al sumar, una sola vez; si se parece a uno que existe, va a ese', async () => {
    const { b, carpeta, ap, charla, pedidos, responder } = await preparar()
    const g = proyectosDe(b.servicios)!
    const o = () => OficinaStore.leer(carpeta)
    g.crear(carpeta, o(), { titulo: 'Mudanza del local' })
    responder('{"aprendizajes": [{"tema": "Tasks", "hecho": "Google tiene un servidor MCP de Tasks.", "proyecto_nuevo": "Integrar Google Tasks"}, {"tema": "Tasks", "hecho": "La API guarda la fecha pero no la hora.", "proyecto_nuevo": "Integrar Google Tasks"}, {"tema": "", "hecho": "El camión llega el 3.", "proyecto_nuevo": "Mudanza local"}, {"tema": "Luis", "hecho": "Luis prefiere WhatsApp.", "proyecto_nuevo": ""}]}')
    const sid = charla(cuatro)
    expect(await ap.revisar()).toBe(4)
    expect(pedidos[0]).toContain('Proyecto nuevo:')
    expect(pedidos[0]).toContain('"proyecto_nuevo"')
    const ps = ap.datos.deCharla(carpeta, sid)
    // el tercero se parece a un proyecto que ya existe: va a ese, no a uno nuevo
    expect(ps.map((x) => [x.proyecto, x.proyectoNuevo])).toEqual([['', 'Integrar Google Tasks'], ['', 'Integrar Google Tasks'], ['mudanza-del-local', ''], ['', '']])
    expect(ap.json(ps[0]!)).toMatchObject({ proyectoNuevo: 'Integrar Google Tasks' })
    expect(ap.json(ps[0]!).proyecto).toBeUndefined()
    // todavía no existe: nada se crea hasta que la persona suma
    expect(g.leer(carpeta, 'integrar-google-tasks')).toBeUndefined()
    expect(ap.lote(carpeta, 'sumar', [ps[0]!.id, ps[1]!.id])).toMatchObject({ ok: true, hechas: 2 })
    expect(g.todos(carpeta).filter((x) => x.titulo === 'Integrar Google Tasks')).toHaveLength(1)
    expect(g.leer(carpeta, 'integrar-google-tasks')!.bitacora.map((e) => e.texto)).toEqual(expect.arrayContaining(['Google tiene un servidor MCP de Tasks.', 'La API guarda la fecha pero no la hora.']))
    expect(ap.datos.deCharla(carpeta, sid)[0]).toMatchObject({ estado: 'sumada', proyecto: 'integrar-google-tasks', proyectoNuevo: '' })
    // otra del mismo tema que llega cuando el proyecto ya existe: se ve (y se suma) como de ese proyecto, sin crear otro
    const sid2 = charla(cuatro)
    responder('{"aprendizajes": [{"tema": "Tasks", "hecho": "El permiso es tasks.readonly o tasks.", "proyecto_nuevo": "integrar google tasks"}]}')
    expect(await ap.revisar()).toBe(1)
    const tardia = ap.datos.deCharla(carpeta, sid2)[0]!
    expect(ap.json(tardia)).toMatchObject({ proyecto: 'integrar-google-tasks', proyectoTitulo: 'Integrar Google Tasks' })
    expect(ap.json(tardia).proyectoNuevo).toBeUndefined()
    expect(ap.sumar(carpeta, tardia.id)).toMatchObject({ proyecto: 'integrar-google-tasks' })
    expect(g.todos(carpeta).filter((x) => x.titulo.toLowerCase() === 'integrar google tasks')).toHaveLength(1)
  })

  test('proyecto nuevo con otro nombre en otra vuelta: va al que ya esperaba; al crearlo, las demás que lo esperaban pasan a ese', async () => {
    const { b, carpeta, ap, charla, pedidos, responder } = await preparar()
    const g = proyectosDe(b.servicios)!
    const sid = charla(cuatro)
    responder('{"aprendizajes": [{"tema": "", "hecho": "Uno.", "proyecto_nuevo": "Integrar Google Tasks"}, {"tema": "", "hecho": "Dos.", "proyecto_nuevo": "Mudanza al centro"}]}')
    expect(await ap.revisar()).toBe(2)
    // en una misma lectura, dos títulos distintos son dos proyectos
    expect(ap.datos.deCharla(carpeta, sid).map((x) => x.proyectoNuevo)).toEqual(['Integrar Google Tasks', 'Mudanza al centro'])
    // otra vuelta de la misma charla, con otro nombre: el que ya esperaba de ella (y el lector ve los que esperan)
    ap.datos.marcarLeidos(carpeta, sid, 0)
    responder('{"aprendizajes": [{"tema": "", "hecho": "Tres.", "proyecto_nuevo": "Integración con Google Tasks"}]}')
    expect(await ap.revisar()).toBe(1)
    expect(pedidos[1]).toContain('Proyectos nuevos ya sugeridos')
    expect(pedidos[1]).toContain('- Integrar Google Tasks')
    const tres = ap.datos.deCharla(carpeta, sid)[2]!
    expect(tres.proyectoNuevo).toBe('Integrar Google Tasks')
    // de otra charla, un título parecido: el que ya esperaba
    const s2 = charla(cuatro)
    responder('{"aprendizajes": [{"tema": "", "hecho": "Cuatro.", "proyecto_nuevo": "Integrar Google Task"}]}')
    expect(await ap.revisar()).toBe(1)
    expect(ap.datos.deCharla(carpeta, s2)[0]!.proyectoNuevo).toBe('Integrar Google Tasks')
    // la persona lleva una a un proyecto con otro nombre: las otras que esperaban «Integrar Google Tasks» van a ese, sin crear otro
    const uno = ap.datos.deCharla(carpeta, sid)[0]!
    expect(ap.sumar(carpeta, uno.id, true, false, { nuevo: 'Tasks en la oficina' })).toMatchObject({ proyecto: 'tasks-en-la-oficina', creado: true })
    const cuatroP = ap.datos.deCharla(carpeta, s2)[0]!
    expect(cuatroP).toMatchObject({ estado: 'pendiente', proyecto: 'tasks-en-la-oficina', proyectoNuevo: '' })
    expect(ap.json(cuatroP)).toMatchObject({ proyecto: 'tasks-en-la-oficina', proyectoTitulo: 'Tasks en la oficina' })
    expect(ap.datos.deCharla(carpeta, sid)[1]!.proyectoNuevo).toBe('Mudanza al centro')
    ap.sumar(carpeta, cuatroP.id)
    expect(g.todos(carpeta).map((x) => x.slug)).toEqual(['tasks-en-la-oficina'])
  })

  test('la persona corrige el destino: memoria → proyecto, proyecto → otro, proyecto nuevo → uno que existe, o uno nuevo con otro título', async () => {
    const { b, carpeta, ap, charla, responder } = await preparar()
    const g = proyectosDe(b.servicios)!
    const o = () => OficinaStore.leer(carpeta)
    g.crear(carpeta, o(), { titulo: 'Tienda online', palabras: ['tienda', 'online'] })
    g.crear(carpeta, o(), { titulo: 'Mudanza del local' })
    responder('{"aprendizajes": [{"tema": "Luis", "hecho": "Uno de memoria."}, {"tema": "", "hecho": "Dos de la tienda online.", "proyecto": "tienda-online"}, {"tema": "", "hecho": "Tres sugiere nuevo.", "proyecto_nuevo": "Algo nuevo"}, {"tema": "", "hecho": "Cuatro sugiere nuevo."}]}')
    const sid = charla(cuatro)
    await ap.revisar()
    const [m, t, n, c] = ap.datos.deCharla(carpeta, sid)
    // de la memoria a un proyecto
    expect(ap.sumar(carpeta, m!.id, true, false, { proyecto: 'mudanza-del-local' })).toMatchObject({ ok: true, proyecto: 'mudanza-del-local' })
    expect(g.leer(carpeta, 'mudanza-del-local')!.bitacora.map((e) => e.texto)).toContain('Uno de memoria.')
    // de un proyecto a otro
    expect(ap.sumar(carpeta, t!.id, true, false, { proyecto: 'mudanza-del-local' })).toMatchObject({ proyecto: 'mudanza-del-local' })
    expect(g.leer(carpeta, 'tienda-online')!.bitacora.map((e) => e.texto)).not.toContain('Dos de la tienda online.')
    expect(ap.datos.deCharla(carpeta, sid)[1]).toMatchObject({ estado: 'sumada', proyecto: 'mudanza-del-local' })
    // de «proyecto nuevo» a uno que existe: no se crea el nuevo
    expect(ap.sumar(carpeta, n!.id, true, false, { proyecto: 'tienda-online' })).toMatchObject({ proyecto: 'tienda-online' })
    expect(g.leer(carpeta, 'algo-nuevo')).toBeUndefined()
    // sin sugerencia, pero la persona pide uno nuevo con su título
    expect(ap.sumar(carpeta, c!.id, true, false, { nuevo: 'Otro proyecto' })).toMatchObject({ ok: true, proyecto: 'otro-proyecto', creado: true })
    expect(g.leer(carpeta, 'otro-proyecto')!.bitacora.map((e) => e.texto)).toContain('Cuatro sugiere nuevo.')
  })

  test('lo elegido no se desvía: un proyecto cerrado o borrado falla (y lo propuesto sigue pendiente); «memoria» manda sobre el proyecto nuevo sugerido', async () => {
    const { b, carpeta, ap, charla, responder } = await preparar()
    const g = proyectosDe(b.servicios)!
    const o = () => OficinaStore.leer(carpeta)
    g.crear(carpeta, o(), { titulo: 'Tienda online' })
    responder('{"aprendizajes": [{"tema": "", "hecho": "Uno.", "proyecto_nuevo": "Algo nuevo"}, {"tema": "", "hecho": "Dos."}]}')
    const sid = charla(cuatro)
    await ap.revisar()
    const [a1, a2] = ap.datos.deCharla(carpeta, sid)
    g.cambiar(carpeta, o(), 'tienda-online', { estado: 'terminado' })
    expect(() => ap.sumar(carpeta, a2!.id, true, false, { proyecto: 'tienda-online' })).toThrow(/ya está terminado/)
    expect(() => ap.sumar(carpeta, a2!.id, true, false, { proyecto: 'no-existe' })).toThrow(/ya no existe/)
    expect(ap.datos.pendiente(carpeta, a2!.id)).toBeTruthy()
    // la memoria manda sobre el proyecto nuevo sugerido, y no se crea
    expect(ap.sumar(carpeta, a1!.id, true, true)).toMatchObject({ ok: true, diario: true })
    expect(g.leer(carpeta, 'algo-nuevo')).toBeUndefined()
    expect(ap.datos.deCharla(carpeta, sid)[0]).toMatchObject({ estado: 'sumada', proyecto: '', proyectoNuevo: '' })
  })

  test('con proponer_proyecto en la misma charla: una propuesta que espera presta su título; un «no» de la persona no se insiste; lo creado queda vinculado', async () => {
    const { b, carpeta, ap, charla, responder } = await preparar()
    const g = proyectosDe(b.servicios)!
    const pc = proyectosCharlaDe(b.servicios)!
    const o = () => OficinaStore.leer(carpeta)
    const marce = () => o().agentes.find((x) => x.id === 'marce')!
    responder('{"aprendizajes": [{"tema": "", "hecho": "Uno.", "proyecto_nuevo": "Integración con Tasks"}]}')
    // 1) el agente ya propuso «Integrar Google Tasks» y espera: el lector usa ese título
    const s1 = charla(cuatro)
    const t1 = pc.proponer(carpeta, o(), marce(), s1, { nuevo: { titulo: 'Integrar Google Tasks', objetivo: '', responsable: 'persona' }, notas: [], hitos: [], porQue: 'x' })
    expect(typeof t1).not.toBe('string')
    await ap.revisar()
    expect(ap.datos.deCharla(carpeta, s1)[0]!.proyectoNuevo).toBe('Integrar Google Tasks')
    // al sumarlo se crea y la charla queda vinculada
    expect(ap.sumar(carpeta, ap.datos.deCharla(carpeta, s1)[0]!.id)).toMatchObject({ proyecto: 'integrar-google-tasks', creado: true })
    expect(g.deVinculo(carpeta, 'charla', `${s1}:marce`).map((p) => p.slug)).toEqual(['integrar-google-tasks'])
    // 2) en otra charla la persona dijo que no a un proyecto: el lector no propone otro ahí (va como de la memoria)
    const s2 = charla(cuatro)
    const t2 = pc.proponer(carpeta, o(), marce(), s2, { nuevo: { titulo: 'Viaje a Mendoza', objetivo: '', responsable: 'persona' }, notas: [], hitos: [], porQue: 'x' })
    await pc.decidir(b.servicios.oficinas.requerirActiva(), t2 as any, 'descartar', {})
    responder('{"aprendizajes": [{"tema": "", "hecho": "Dos.", "proyecto_nuevo": "Viaje a Mendoza"}]}')
    await ap.revisar()
    expect(ap.datos.deCharla(carpeta, s2)[0]).toMatchObject({ proyecto: '', proyectoNuevo: '' })
  })

  test('por la API: sumar con «proyecto» o «nuevo», y en lote', async () => {
    const { b, carpeta, ap, charla, responder } = await preparar()
    const g = proyectosDe(b.servicios)!
    g.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Mudanza del local' })
    responder('{"aprendizajes": [{"tema": "", "hecho": "Uno."}, {"tema": "", "hecho": "Dos."}, {"tema": "", "hecho": "Tres."}]}')
    const sid = charla(cuatro)
    await ap.revisar()
    const [a1, a2, a3] = ap.datos.deCharla(carpeta, sid)
    expect((await llamar(b, 'POST', `/api/aprendizajes/${a1!.id}/sumar`, { proyecto: 'mudanza-del-local' })).obj).toMatchObject({ ok: true, proyecto: 'mudanza-del-local' })
    expect((await llamar(b, 'POST', `/api/aprendizajes/lote`, { accion: 'sumar', ids: [a2!.id, a3!.id], nuevo: 'Viaje a Mendoza' })).obj).toMatchObject({ ok: true, hechas: 2 })
    expect(g.leer(carpeta, 'viaje-a-mendoza')!.bitacora.map((e) => e.texto)).toEqual(expect.arrayContaining(['Dos.', 'Tres.']))
  })

  test('anotar con el tema de un proyecto lo manda al proyecto; con memoria: true, a la memoria', async () => {
    const { b, carpeta } = await preparar()
    proyectosDe(b.servicios)!.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Tienda online' })
    expect(proyectoDelTema(b.servicios, carpeta, 'Tienda online')).toMatchObject({ slug: 'tienda-online' })
    expect(proyectoDelTema(b.servicios, carpeta, 'Luis')).toBeUndefined()
    // por la herramienta: quien no participa deja una sugerencia para el proyecto; con memoria: true, a la memoria
    const mem = memoriaDe(b.servicios)!
    const id = { oficina: carpeta, agente: 'marce', sid: randomUUID(), perfil: 'agente' }
    const tk = mcpDe(b.servicios)!.tokens.emitir(id)
    const r = mem.anotarMCP(tk, id, { tema: 'Tienda online', hecho: 'Se eligió Tiendanube.' })
    expect(String((r as any).texto)).toContain('quedó como sugerencia')
    expect(aprendizajesDe(b.servicios)!.datos.pendientes(carpeta).map((x) => [x.origen, x.proyecto])).toEqual([['agente', 'tienda-online']])
    const r2 = mem.anotarMCP(tk, id, { tema: 'Tienda online', hecho: 'Los clientes pagan por transferencia.', memoria: true })
    expect((r2 as any).esError).toBeFalsy()
    expect(fs.existsSync(path.join(carpeta, 'conocimiento', 'temas', 'tienda-online.md'))).toBe(true)
    // un tema que ya existe en la memoria no se frena
    expect((mem.anotarMCP(tk, id, { tema: 'Tienda online', hecho: 'Otro dato.' }) as any).esError).toBeFalsy()
  })
})
