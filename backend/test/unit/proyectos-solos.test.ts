// Los proyectos se mueven solos (proyectos-solos.ts): lo vinculado entra a la bitácora (tareas, corridas de flujos,
// entregas) y la revisión periódica llega a la Bandeja sin cambiar el plan.
import { describe, expect, test } from 'vitest'
import { OficinaStore } from '../../src/oficina.js'
import { infoDe, proyectosDe } from '../../src/proyectos.js'
import { BitacoraSola, LimitesSolos, bloqueosProyectos, parsearRevision, revisionProyectosDe, textoRevision } from '../../src/proyectos-solos.js'
import { Sandbox, U } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'sofia'])
  const s = b.servicios
  const g = proyectosDe(s)!
  const p = g.crear(carpeta, OficinaStore.leer(carpeta), {
    titulo: 'Tienda online', objetivo: 'Vender por la web', responsable: 'sofia', revision: 'semanal',
    vinculos: [{ tipo: 'tarea', ref: 't1', titulo: 'Fotos' }, { tipo: 'flujo', ref: 'f1', titulo: 'Pedidos' }, { tipo: 'charla', ref: `${U.a}:marce`, titulo: 'Charla' }],
  })
  const notas = () => g.leer(carpeta, p.slug)!.bitacora.map((e) => e.texto)
  return { sb, b, s, g, carpeta, slug: p.slug, notas }
}

describe('la bitácora sola', () => {
  test('una tarea vinculada que termina o falla deja una línea (una sola por día)', async () => {
    const { s, g, carpeta, notas } = await preparar()
    const bs = new BitacoraSola(s, g)
    const ej = { id: 1, oficina: carpeta, tarea: 't1', agente: 'marce', programada: 0, inicio: 0, estado: 'ok', sid: '', resultado: 'Subí 12 fotos', manual: false }
    bs.alTerminarTarea(ej)
    bs.alTerminarTarea(ej)
    bs.alTerminarTarea({ ...ej, tarea: 'otra' })
    bs.alTerminarTarea({ ...ej, estado: 'corriendo' })
    expect(notas().filter((t) => t.includes('Subí 12 fotos'))).toHaveLength(1)
    bs.alTerminarTarea({ ...ej, estado: 'error' })
    // una línea por tarea y por día: la última novedad, con cuántas van
    expect(notas().filter((t) => t.includes('Fotos') || t.includes('t1') || t.includes('pudo'))).toHaveLength(1)
    expect(notas().at(-1)).toMatch(/no pudo terminar\. \(van 3 hoy\)$/)
  })

  test('una tarea que corre cada hora no inunda la bitácora ni la mueve: puede quedar trabada igual', async () => {
    const { s, g, carpeta, slug } = await preparar()
    const bs = new BitacoraSola(s, g)
    const n0 = g.leer(carpeta, slug)!.bitacora.length
    for (let i = 0; i < 24; i++) bs.alTerminarTarea({ id: i, oficina: carpeta, tarea: 't1', agente: 'marce', programada: 0, inicio: 0, estado: 'ok', sid: '', resultado: `Revisé ${i}`, manual: false })
    expect(g.leer(carpeta, slug)!.bitacora.length).toBe(n0 + 1)
    // lo automático no cuenta como movimiento
    const p = g.leer(carpeta, slug)!
    const en20 = new Date(Date.now() + 20 * 86400_000)
    g.anotarSolo(carpeta, slug, 'Corrió otra vez', 'Tarea Fotos', en20)
    expect(infoDe(g.leer(carpeta, slug)!, en20)).toMatchObject({ trabado: true, motivo: expect.stringContaining('sin movimiento') })
    expect(g.leer(carpeta, slug)!.actualizado).toBe(p.actualizado)
  })

  test('una corrida de un flujo vinculado que termina o se traba; otros estados no', async () => {
    const { s, g, carpeta, notas } = await preparar()
    const bs = new BitacoraSola(s, g)
    bs.alCambiarCorrida({ oficina: carpeta, flujo: 'f1', nombre: 'Pedido 7', estado: 'en_curso' })
    bs.alCambiarCorrida({ oficina: carpeta, flujo: 'f1', nombre: 'Pedido 7', estado: 'trabada' })
    expect(notas()).toContain('La corrida «Pedido 7» se trabó.')
    expect(notas().filter((t) => t.includes('Pedido 7'))).toHaveLength(1)
  })

  test('una entrega de una charla vinculada queda vinculada y anotada; una de la secretaría no', async () => {
    const { s, g, carpeta, slug, notas } = await preparar()
    s.entregas.registrar({ oficina: carpeta, agente: 'marce', nombre: 'Marce', origen: 'chat', ref: '', titulo: 'Catálogo listo', texto: 'x', sid: U.a, silenciosa: true })
    s.entregas.registrar({ oficina: carpeta, agente: 'marce', nombre: 'Marce', origen: 'secretaria', ref: '', titulo: 'Resumen', texto: 'x', sid: U.a, silenciosa: true })
    s.entregas.registrar({ oficina: carpeta, agente: 'marce', nombre: 'Marce', origen: 'chat', ref: '', titulo: 'De otra charla', texto: 'x', sid: U.b, silenciosa: true })
    // la de una tarea vinculada no se vincula (ya queda la línea «Tarea …»)
    s.entregas.registrar({ oficina: carpeta, agente: 'marce', nombre: 'Marce', origen: 'tarea', ref: 't1', titulo: 'Fotos del día', texto: 'x', silenciosa: true })
    expect(notas()).toContain('Entrega: Catálogo listo')
    const ents = g.leer(carpeta, slug)!.vinculos.filter((v) => v.tipo === 'entrega')
    expect(ents.map((v) => v.titulo)).toEqual(['Catálogo listo'])
  })
})

describe('la revisión', () => {
  test('parsea la respuesta y arma el texto (los hitos van como sugerencia)', () => {
    const r = parsearRevision('bla {"como_viene":"trabado","resumen":"Falta el proveedor.","proximo_paso":"Llamar","hitos":[{"texto":"Cerrar proveedor","fecha":"2026-12-10"},{"texto":""}],"para_la_persona":"Decidir precio"} bla')!
    expect(r).toMatchObject({ comoViene: 'trabado', hitos: [{ texto: 'Cerrar proveedor', fecha: '2026-12-10' }] })
    const t = textoRevision({ titulo: 'Tienda online' } as any, r)
    expect(t).toContain('**Está trabado.** Falta el proveedor.')
    expect(t).toContain('Hitos que sugiero')
    expect(parsearRevision('no')).toBeUndefined()
  })

  test('le toca a uno con revisión vencida; a mano llega a la Bandeja y a la bitácora, sin tocar los hitos', async () => {
    const { s, carpeta, slug, notas, b } = await preparar()
    const rv = revisionProyectosDe(s)!
    expect(rv.tocan(carpeta)).toEqual([])   // recién: empieza a contar
    expect((await llamar(b, 'GET', `/api/proyectos/${slug}/revision`)).obj).toEqual({ corriendo: false })   // visto no es revisado
    expect(rv.tocan(carpeta, Date.now() + (LimitesSolos.dias.semanal! + 1) * 86400_000)).toEqual([slug])
    const r = await llamar(b, 'POST', `/api/proyectos/${slug}/revision`, {})
    expect(r.status).toBe(200)
    expect((await llamar(b, 'POST', `/api/proyectos/${slug}/revision`, {})).status).toBe(409)
    for (let i = 0; i < 100 && rv.estado(carpeta, slug).corriendo; i++) await new Promise((ok) => setTimeout(ok, 50))
    expect(proyectosDe(s)!.leer(carpeta, slug)!.bitacora.some((e) => e.origen === 'Sofia' && e.texto.startsWith('Revisión: Poco movimiento.'))).toBe(true)
    expect(notas).toBeTruthy()
    const e = s.entregas.lista(carpeta).find((x) => x.origen === 'proyecto')
    expect(e).toMatchObject({ ref: slug, titulo: 'Revisión de «Tienda online»' })
    // la entrega de la revisión no se vuelve a vincular sola
    expect(s.store && proyectosDe(s)!.leer(carpeta, slug)!.vinculos.some((v) => v.tipo === 'entrega')).toBe(false)
    expect((await llamar(b, 'GET', `/api/proyectos/${slug}/revision`)).obj).toMatchObject({ corriendo: false, ultima: expect.any(String) })
  })

  test('vinculados: qué proyecto tiene cada tarea', async () => {
    const { b, slug } = await preparar()
    const r = await llamar(b, 'GET', '/api/proyectos/vinculados', undefined, { tipo: 'tarea' })
    expect(r.obj.vinculados).toEqual({ t1: [{ slug, titulo: 'Tienda online' }] })
  })
})

describe('los trabados (etapa 5)', () => {
  test('un hito vencido sale en los bloqueos del parte (y en Hoy); uno pausado no', async () => {
    const { b, s, g, carpeta } = await preparar()
    const o = OficinaStore.leer(carpeta)
    g.crear(carpeta, o, { titulo: 'Habilitación', hitos: [{ texto: 'Presentar papeles', fecha: '2020-01-10' }] })
    g.crear(carpeta, o, { titulo: 'Quieto a propósito', estado: 'pausado', hitos: [{ texto: 'Algo', fecha: '2020-01-10' }] })
    const r = await llamar(b, 'GET', '/api/parte')
    const ps = (r.obj.bloqueos as any[]).filter((x) => x.tipo === 'proyecto')
    expect(ps).toEqual([expect.objectContaining({ ref: 'habilitacion', texto: 'El proyecto «Habilitación» está trabado: el hito «Presentar papeles» está vencido.' })])
    expect(ps[0]).toMatchObject({ titulo: 'Habilitación', motivo: expect.stringMatching(/^Hito «Presentar papeles» vencido hace \d+ días$/) })
    expect(ps[0].dias).toBeGreaterThan(300)
    expect(s).toBeTruthy()
  })

  test('quieto: a los 14 días (esperando, al doble); lo automático no reinicia el reloj; pocos a la vez y después de lo operativo', async () => {
    const { g, carpeta, slug } = await preparar()
    const o = OficinaStore.leer(carpeta)
    const en20 = new Date(Date.now() + 20 * 86400_000)
    g.anotarSolo(carpeta, slug, 'Corrió', 'Tarea Fotos', en20)
    g.anotarSolo(carpeta, slug, 'Viene bien', 'Revisión', en20)
    g.crear(carpeta, o, { titulo: 'Esperando al banco', estado: 'esperando' })
    let bs = bloqueosProyectos(g, carpeta, en20)
    expect(bs.map((x) => x.ref)).toEqual([slug])
    expect(bs[0]).toMatchObject({ motivo: 'Quieto hace 20 días', dias: 20 })
    expect(bloqueosProyectos(g, carpeta, new Date(Date.now() + 30 * 86400_000)).map((x) => x.ref)).toContain('esperando-al-banco')
    // uno terminado no se avisa; más de 3, un renglón «N más»
    g.crear(carpeta, o, { titulo: 'Cerrado', estado: 'terminado', hitos: [{ texto: 'x', fecha: '2020-01-01' }] })
    for (const t of ['Uno', 'Dos', 'Tres']) g.crear(carpeta, o, { titulo: t, hitos: [{ texto: 'x', fecha: '2020-01-01' }] })
    bs = bloqueosProyectos(g, carpeta, en20)
    expect(bs).toHaveLength(4)
    expect(bs.at(-1)).toMatchObject({ tipo: 'proyectos', titulo: '1 proyecto trabado más' })
    expect(bs.map((x) => x.ref)).not.toContain('cerrado')
  })
})
