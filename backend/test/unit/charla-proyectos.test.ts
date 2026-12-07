// Las charlas y los proyectos (charla-proyectos.ts): proponer_proyecto deja una tarjeta (sumar a uno que existe o crear uno
// nuevo), la persona decide, «No es de ahí» se recuerda, una charla vinculada anota directo, y el respaldo sin IA.
import { describe, expect, test } from 'vitest'
import { coincidencia, nombraTitulo, propio } from '../../src/charla-proyectos.js'
import { mcpDe } from '../../src/consultas.js'
import { delegacionesDe } from '../../src/delegar.js'
import { OficinaStore } from '../../src/oficina.js'
import { proyectosDe } from '../../src/proyectos.js'
import { Sandbox, U } from '../support/sandbox.js'
import { arrancar, oficina } from '../support/en-proceso.js'

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'sofia'])
  const s = b.servicios
  const g = proyectosDe(s)!, d = delegacionesDe(s)!
  g.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Tienda online', objetivo: 'Vender por la web', responsable: 'sofia' })
  const charla = (sid: string, agente = 'marce', ...msgs: string[]) => {
    s.store.asegurarSesion(sid, agente, carpeta)
    for (const m of msgs) { s.store.agregar(sid, 'u', m); s.store.agregar(sid, 'a', 'ok') }
    d.empezarCharla(carpeta, agente, sid)
    const mcp = mcpDe(s)!
    const id = { oficina: carpeta, agente, sid, perfil: 'agente' }
    return mcp.consultas.herramientas(mcp.tokens.emitir(id), id)
  }
  const texto = (r: any) => String(r?.texto ?? '')
  const act = () => s.oficinas.requerirActiva()
  const tarjetas = (sid: string) => d.store.deCharla(carpeta, sid).filter((t) => t.tipo === 'proyecto')
  return { s, g, d, carpeta, charla, texto, act, tarjetas }
}

describe('coincidencia', () => {
  test('el título entero o dos palabras clave; una sola no alcanza', () => {
    const p = { titulo: 'Tienda online', palabras: ['tienda', 'online', 'vender'], objetivo: '' }
    expect(coincidencia(['Arranquemos con la tienda online'], p)).toEqual(['Tienda online'])
    expect(coincidencia(['hay que vender en las tiendas'], p)).toEqual(['tienda', 'vender'])
    // en mensajes distintos no cuenta
    expect(coincidencia(['hay que vender', 'y armar las tiendas'], p)).toBeUndefined()
    expect(coincidencia(['una tienda de barrio'], p)).toBeUndefined()
    // un proyecto de una sola palabra clave solo salta con el título entero (que necesita dos palabras)
    expect(coincidencia(['la mudanza de mi vieja'], { titulo: 'Mudanza', palabras: [], objetivo: '' })).toBeUndefined()
  })
})

describe('proponer y decidir', () => {
  test('sumar a uno que existe: tarjeta, sin repetir; al sumar queda vinculada, anota y el agente lo sabe', async () => {
    const { g, d, carpeta, charla, texto, act, tarjetas } = await preparar()
    const h = charla(U.a, 'marce', 'Elegimos Tiendanube para vender')
    // un nombre aproximado pregunta
    expect(texto(await h.llamar('proponer_proyecto', { proyecto: 'tienda', por_que: 'x' }))).toContain('¿Es «Tienda online» (tienda-online)?')
    const r = await h.llamar('proponer_proyecto', { proyecto: 'tienda-online', notas: ['Se eligió Tiendanube', 'Algo de más'], hitos: [{ texto: 'Landing', fecha: '2026-12-20' }], por_que: 'Se habla de la tienda' })
    expect(r!.esError).toBeFalsy()
    expect(texto(await h.llamar('proponer_proyecto', { proyecto: 'tienda-online', por_que: 'otra vez' }))).toContain('Ya hay una propuesta de proyecto')
    const [t] = tarjetas(U.a)
    expect(t).toMatchObject({ estado: 'propuesta', datos: { modo: 'sumar', proyecto: 'tienda-online', nombre: 'Tienda online' } })
    expect((d.pendientesJSON(carpeta).tarjetas as any[]).map((x) => x.tipo)).toContain('proyecto')
    // la persona saca la segunda nota y suma
    d.terminarCharla(carpeta, 'marce', U.a)
    await d.decidir(act(), t!.id, 'sumar', undefined, { notas: [0], hitos: [0] })
    const p = g.leer(carpeta, 'tienda-online')!
    expect(p.vinculos).toEqual([expect.objectContaining({ tipo: 'charla', ref: `${U.a}:marce` })])
    expect(p.bitacora.map((e) => e.texto)).toEqual(expect.arrayContaining(['Se eligió Tiendanube', 'Nuevo hito: Landing (para el 2026-12-20).']))
    expect(p.bitacora.map((e) => e.texto)).not.toContain('Algo de más')
    expect(tarjetas(U.a)[0]!.estado).toBe('hecha')
    // vinculada: las instrucciones lo cuentan y el agente (que no participa) anota notas directo, pero no estado
    const o = OficinaStore.leer(carpeta)
    expect(d.instrucciones(o, o.agentes.find((a) => a.id === 'marce')!, carpeta, U.a)).toContain('### Esta charla es de un proyecto (tienda-online)')
    const h2 = charla(U.a, 'marce')
    expect((await h2.llamar('proyecto', { proyecto: 'tienda-online', nota: 'Primer pedido' }))!.esError).toBeFalsy()
    expect((await h2.llamar('proyecto', { proyecto: 'tienda-online', estado: 'pausado' }))!.esError).toBe(true)
    expect(texto(await h2.llamar('proponer_proyecto', { proyecto: 'tienda-online', por_que: 'x' }))).toContain('ya está vinculada')
    // vinculada: con hitos sí propone (tarjeta «hitos»), y al aprobar se suman sin tocar el vínculo
    expect((await h2.llamar('proponer_proyecto', { proyecto: 'tienda-online', hitos: [{ texto: 'Primer envío' }], por_que: 'salió en la charla' }))!.esError).toBeFalsy()
    const th = tarjetas(U.a).find((x) => x.datos.modo === 'hitos')!
    d.terminarCharla(carpeta, 'marce', U.a)
    await d.decidir(act(), th.id, 'sumar')
    expect(g.leer(carpeta, 'tienda-online')!.hitos.map((x) => x.texto)).toContain('Primer envío')
    expect(g.leer(carpeta, 'tienda-online')!.vinculos).toHaveLength(1)
  })

  test('el proyecto se borró con la tarjeta abierta: al sumar se cierra; uno terminado no se propone', async () => {
    const { g, d, carpeta, charla, texto, act, tarjetas } = await preparar()
    const h = charla(U.a, 'marce', 'Algo')
    await h.llamar('proponer_proyecto', { proyecto: 'tienda-online', por_que: 'x' })
    g.borrar(carpeta, 'tienda-online')
    expect(await d.decidir(act(), tarjetas(U.a)[0]!.id, 'sumar')).toMatchObject({ mensaje: 'Ese proyecto ya no existe.' })
    expect(tarjetas(U.a)[0]!.estado).toBe('descartada')
    g.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Viejo', estado: 'terminado' })
    expect(texto(await charla(U.b, 'marce', 'x').llamar('proponer_proyecto', { proyecto: 'viejo', por_que: 'x' }))).toContain('está terminado')
  })

  test('crear cuando mientras tanto apareció uno con ese nombre: se suma a ese', async () => {
    const { g, d, carpeta, charla, act, tarjetas } = await preparar()
    await charla(U.a, 'marce', 'x').llamar('proponer_proyecto', { nuevo: { titulo: 'Habilitación del local' }, por_que: 'x' })
    g.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Habilitación del local' })
    await d.decidir(act(), tarjetas(U.a)[0]!.id, 'crear')
    expect(tarjetas(U.a)[0]).toMatchObject({ estado: 'hecha', datos: expect.objectContaining({ modo: 'sumar', proyecto: 'habilitacion-del-local' }) })
    expect(g.leer(carpeta, 'habilitacion-del-local')!.vinculos.map((v) => v.ref)).toEqual([`${U.a}:marce`])
  })

  test('«No es de ahí» se recuerda: no hay otra propuesta en esa charla', async () => {
    const { d, carpeta, charla, texto, act, tarjetas } = await preparar()
    const h = charla(U.b, 'marce', 'Algo')
    await h.llamar('proponer_proyecto', { proyecto: 'tienda-online', por_que: 'x' })
    await d.decidir(act(), tarjetas(U.b)[0]!.id, 'descartar')
    expect(tarjetas(U.b)[0]!.estado).toBe('descartada')
    expect(texto(await h.llamar('proponer_proyecto', { proyecto: 'tienda-online', por_que: 'x' }))).toContain('ya dijo que no')
    // tampoco otro proyecto, ni uno nuevo con otro nombre; y las instrucciones dejan de pedir propuestas
    expect(texto(await h.llamar('proponer_proyecto', { nuevo: { titulo: 'Tienda web' }, por_que: 'x' }))).toContain('ya dijo que no')
    const o = OficinaStore.leer(carpeta)
    const ins = d.instrucciones(o, o.agentes.find((a) => a.id === 'marce')!, carpeta, U.b)
    expect(ins).not.toContain('### Proponer un proyecto')
    expect(ins).toContain('no propongas otra')
  })

  test('nuevo: si se parece a uno que existe lo redirige; si no, la persona lo crea (con cambios) y queda vinculada', async () => {
    const { g, d, carpeta, charla, texto, act, tarjetas } = await preparar()
    const h = charla(U.c, 'marce', 'Hay que renovar la habilitación del local')
    expect(texto(await h.llamar('proponer_proyecto', { nuevo: { titulo: 'Tienda online nueva' }, por_que: 'x' }))).toContain('Ya hay un proyecto «Tienda online»')
    await h.llamar('proponer_proyecto', { nuevo: { titulo: 'Habilitación del local', objetivo: 'Renovarla antes de marzo', responsable: 'Sofia' }, hitos: [{ texto: 'Presentar papeles' }], por_que: 'Trámite largo' })
    const [t] = tarjetas(U.c)
    expect(t!.datos).toMatchObject({ modo: 'crear', nuevo: { titulo: 'Habilitación del local', responsable: 'sofia' } })
    await d.decidir(act(), t!.id, 'crear', undefined, { nuevo: { titulo: 'Habilitación municipal' } })
    const p = g.leer(carpeta, 'habilitacion-municipal')!
    expect(p).toMatchObject({ objetivo: 'Renovarla antes de marzo', responsable: 'sofia', hitos: [expect.objectContaining({ texto: 'Presentar papeles' })] })
    expect(p.vinculos.map((v) => v.ref)).toEqual([`${U.c}:marce`])
  })
})

describe('respaldo', () => {
  test('sin propuesta del agente, si la persona nombra claramente un proyecto sale la tarjeta (una sola vez)', async () => {
    const { s, d, carpeta, charla, tarjetas } = await preparar()
    charla(U.d, 'marce', 'Pensaba en la tienda online')
    d.terminarCharla(carpeta, 'marce', U.d)
    expect(tarjetas(U.d)).toHaveLength(0)   // un solo mensaje: todavía no
    charla(U.d, 'marce', 'y cómo vender ahí')
    s.store.agregar(U.d, 'a', 'se cortó', true)
    d.terminarCharla(carpeta, 'marce', U.d)
    expect(tarjetas(U.d)).toHaveLength(0)   // la respuesta falló: no mira
    s.store.agregar(U.d, 'a', 'ok')
    d.terminarCharla(carpeta, 'marce', U.d)
    expect(tarjetas(U.d)).toEqual([expect.objectContaining({ estado: 'propuesta', datos: expect.objectContaining({ proyecto: 'tienda-online', sola: true }) })])
    d.terminarCharla(carpeta, 'marce', U.d)
    expect(tarjetas(U.d)).toHaveLength(1)
  })

  test('dos palabras sueltas en común no alcanzan: hace falta el título entero, en lo que escribió la persona', async () => {
    const { d, carpeta, charla, tarjetas } = await preparar()
    // «tienda» y «vender» (palabras del proyecto) en el mismo mensaje, sin nombrarlo
    charla(U.a, 'marce', 'Hay que vender la tienda de campaña vieja', 'y pasar por la tienda a vender el sillón')
    d.terminarCharla(carpeta, 'marce', U.a)
    expect(tarjetas(U.a)).toHaveLength(0)
    // el título solo dentro de lo citado por la interfaz al contestar un pendiente: tampoco
    charla(U.b, 'marce', 'Te contesto sobre este pendiente de tu reporte:\n> Revisar la tienda online\n\nMové esto para el miércoles\n\n(Actualizá el tema según lo que te digo: si ya está hecho, resuelto.)', 'gracias')
    d.terminarCharla(carpeta, 'marce', U.b)
    expect(tarjetas(U.b)).toHaveLength(0)
  })
})

describe('lo propio de la persona', () => {
  test('sin citas ni el texto de «Contestar»; el título entero de dos palabras o más', () => {
    expect(propio('Te contesto sobre este pendiente de tu reporte (tema: x):\n> Escribirle a Seba\n\nMové esto\n\n(Actualizá el tema según lo que te digo: si ya está hecho, resuelto.)')).toBe('Mové esto')
    expect(nombraTitulo(['Arranquemos con la Tienda Online!'], 'Tienda online')).toBe(true)
    expect(nombraTitulo(['la tienda y lo online'], 'Tienda online')).toBe(false)
    expect(nombraTitulo(['la mudanza'], 'Mudanza')).toBe(false)
  })
})
