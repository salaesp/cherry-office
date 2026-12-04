// Proyectos de la oficina (proyectos.ts): un archivo por proyecto en conocimiento/proyectos/, la API, las herramientas MCP
// (cualquiera anota; estado e hitos, solo quienes participan) y la sección de la charla.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { mcpDe } from '../../src/consultas.js'
import { conocimientoDe } from '../../src/conocimiento.js'
import { delegacionesDe } from '../../src/delegar.js'
import { diaLocal } from '../../src/memoria-estructura.js'
import { OficinaStore } from '../../src/oficina.js'
import { HerramientasMCPAgente } from '../../src/permisos.js'
import { armarProyecto, infoDe, parsearProyecto, proyectosDe } from '../../src/proyectos.js'
import { Sandbox, U } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'sofia', 'betty'])
  const g = proyectosDe(b.servicios)!
  const herramientas = (agente: string, perfil = 'agente') => {
    const mcp = mcpDe(b.servicios)!
    const id = { oficina: carpeta, agente, sid: U.a, perfil }
    return mcp.consultas.herramientas(mcp.tokens.emitir(id), id)
  }
  const texto = (r: any) => String(r?.texto ?? '')
  return { sb, b, carpeta, g, herramientas, texto }
}

describe('formato', () => {
  test('ida y vuelta: campos, hitos, bitácora y vínculos', () => {
    const t = '# Tienda online\nEstado: esperando\nObjetivo: Vender por la web\nResponsable: marce\nParticipan: sofia, betty\nRevisión: semanal\nActualizado: 2026-12-01\n\n## Hitos\n- [ ] 2026-12-20 · Landing\n- [x] Elegir plataforma\n\n## Bitácora\n- 2026-12-02 · [Charla] Se eligió Tiendanube\n\n## Vinculado\n- tarea t-1 · Revisar precios\n\n## Notas mías\nalgo a mano\n'
    const p = parsearProyecto(t, 'tienda-online')
    expect(p).toMatchObject({ titulo: 'Tienda online', estado: 'esperando', objetivo: 'Vender por la web', responsable: 'marce', participan: ['sofia', 'betty'], revision: 'semanal', actualizado: '2026-12-02' })
    expect(p.hitos).toEqual([{ hecho: false, fecha: '2026-12-20', texto: 'Landing' }, { hecho: true, fecha: '', texto: 'Elegir plataforma' }])
    expect(p.vinculos).toEqual([{ tipo: 'tarea', ref: 't-1', titulo: 'Revisar precios' }])
    const vuelta = armarProyecto(p)
    expect(vuelta).toContain('## Notas mías\nalgo a mano')   // lo escrito a mano se conserva
    expect(parsearProyecto(vuelta, 'tienda-online')).toMatchObject({ hitos: p.hitos, vinculos: p.vinculos, participan: p.participan })
  })

  test('trabado: hito vencido o mucho tiempo quieto; pausado nunca', () => {
    const p = parsearProyecto('# X\nEstado: abierto\nActualizado: 2026-12-01\n\n## Hitos\n- [ ] 2026-12-02 · Algo', 'x')
    expect(infoDe(p, new Date('2026-12-03T12:00:00'))).toMatchObject({ trabado: true, motivo: expect.stringContaining('vencido') })
    expect(infoDe(p, new Date('2026-12-30T12:00:00')).motivo).toContain('sin movimiento')
    p.estado = 'pausado'
    expect(infoDe(p, new Date('2026-12-30T12:00:00')).trabado).toBe(false)
  })
})

describe('almacén y API', () => {
  test('crear, listar, cambiar, hitos, bitácora, vínculos y borrar', async () => {
    const { b, carpeta } = await preparar()
    const c = await llamar(b, 'POST', '/api/proyectos', { titulo: 'Tienda online', objetivo: 'Vender por la web antes de marzo', responsable: 'Marce', participan: ['sofia'], hitos: [{ texto: 'Landing', fecha: '2026-12-20' }] })
    expect(c.status).toBe(200)
    expect(c.obj.proyecto).toMatchObject({ slug: 'tienda-online', responsable: 'marce', participan: ['sofia'], estado: 'abierto', responsableNombre: 'Marce' })
    const arch = path.join(carpeta, 'conocimiento', 'proyectos', 'tienda-online.md')
    expect(fs.readFileSync(arch, 'utf8')).toContain('# Tienda online\nEstado: abierto\nObjetivo: Vender por la web antes de marzo\nResponsable: marce\nParticipan: sofia')
    // repetido: no
    expect((await llamar(b, 'POST', '/api/proyectos', { titulo: 'tienda online' })).status).toBe(409)
    // responsable desconocido: no
    expect((await llamar(b, 'POST', '/api/proyectos', { titulo: 'Otro', responsable: 'nadie' })).status).toBe(400)

    const l = await llamar(b, 'GET', '/api/proyectos')
    expect(l.obj.proyectos.map((x: any) => x.slug)).toEqual(['tienda-online'])
    expect(l.obj.proyectos[0].proximoHito).toEqual({ hecho: false, fecha: '2026-12-20', texto: 'Landing' })
    expect(l.obj.proyectos[0].hitosConFecha).toEqual([{ i: 0, fecha: '2026-12-20', texto: 'Landing' }])

    const ch = await llamar(b, 'PATCH', '/api/proyectos/tienda-online', { estado: 'pausado', objetivo: 'Vender por la web' })
    expect(ch.obj.proyecto.estado).toBe('pausado')
    expect(ch.obj.proyecto.bitacora.map((e: any) => e.texto)).toEqual(expect.arrayContaining(['Objetivo: Vender por la web', 'Pasó a «pausado».']))
    expect((await llamar(b, 'POST', '/api/proyectos/tienda-online/hitos', { texto: 'Primer venta', fecha: '2027-01-15' })).obj.proyecto.hitos).toHaveLength(2)
    expect((await llamar(b, 'PATCH', '/api/proyectos/tienda-online/hitos/0', { hecho: true, esperado: 'Landing' })).obj.proyecto.hitos[0].hecho).toBe(true)
    // agregar un hito con el mismo texto agrega otro, no pisa la fecha del que hay
    const dup = await llamar(b, 'POST', '/api/proyectos/tienda-online/hitos', { texto: 'Landing', fecha: '' })
    expect(dup.obj.proyecto.hitos.map((h: any) => h.fecha)).toEqual(['2026-12-20', '2027-01-15', ''])
    // el hito se movió: se encuentra por el texto que vio la interfaz; si no está, 409
    expect((await llamar(b, 'DELETE', '/api/proyectos/tienda-online/hitos/0', undefined, { esperado: 'Primer venta' })).obj.proyecto.hitos.map((h: any) => h.texto)).toEqual(['Landing', 'Landing'])
    expect((await llamar(b, 'PATCH', '/api/proyectos/tienda-online/hitos/0', { hecho: false, esperado: 'Otra cosa' })).status).toBe(409)
    await llamar(b, 'DELETE', '/api/proyectos/tienda-online/hitos/1')
    // hitos que no son lista: 400; ref con formato equivocado: 400
    expect((await llamar(b, 'POST', '/api/proyectos', { titulo: 'Raro', hitos: 'uno' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/proyectos/tienda-online/vinculos', { tipo: 'charla', ref: 'sinagente' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/proyectos/tienda-online/bitacora', { texto: 'Hablé con el diseñador' })).obj.proyecto.bitacora.at(-1)).toMatchObject({ texto: 'Hablé con el diseñador', origen: 'Ana', cuando: diaLocal() })
    expect((await llamar(b, 'POST', '/api/proyectos/tienda-online/vinculos', { tipo: 'tarea', ref: 't-9', titulo: 'Precios' })).obj.proyecto.vinculos).toEqual([{ tipo: 'tarea', ref: 't-9', titulo: 'Precios' }])
    expect((await llamar(b, 'DELETE', '/api/proyectos/tienda-online/vinculos', undefined, { tipo: 'tarea', ref: 't-9' })).obj.proyecto.vinculos).toEqual([])
    // activos incluye pausados; terminado no
    await llamar(b, 'PATCH', '/api/proyectos/tienda-online', { estado: 'terminado' })
    expect((await llamar(b, 'GET', '/api/proyectos')).obj.proyectos).toEqual([])
    expect((await llamar(b, 'GET', '/api/proyectos', undefined, { estado: 'todos' })).obj.proyectos).toHaveLength(1)
    expect((await llamar(b, 'GET', '/api/proyectos/tienda-online/texto')).obj.texto).toContain('# Tienda online')
    expect((await llamar(b, 'DELETE', '/api/proyectos/tienda-online')).status).toBe(200)
    expect(fs.existsSync(arch)).toBe(false)
    expect((await llamar(b, 'GET', '/api/proyectos/tienda-online')).status).toBe(404)
  })

  test('entra en la búsqueda de la oficina', async () => {
    const { b, carpeta, g } = await preparar()
    g.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Curso de cerámica', objetivo: 'Abrir inscripciones de esmaltado en marzo' })
    const c = conocimientoDe(b.servicios)!
    c.datos.sincronizar(carpeta, true)
    expect(c.datos.buscar(carpeta, 'esmaltado').map((x) => x.ruta)).toContain('conocimiento/proyectos/curso-de-ceramica.md')
  })
})

describe('herramientas MCP', () => {
  test('todos las tienen (la secretaría también) menos el Creador; anotar sí, cambiar solo quien participa', async () => {
    const { carpeta, g, herramientas, texto } = await preparar()
    const o = OficinaStore.leer(carpeta)
    expect(HerramientasMCPAgente.lista(o, o.agentes[0]!)).toEqual(expect.arrayContaining(['mcp__hq__proyectos', 'mcp__hq__proyecto_leer', 'mcp__hq__proyecto']))
    expect(herramientas('marce', 'creador').definiciones.map((d: any) => d.name)).not.toContain('proyecto')
    g.crear(carpeta, o, { titulo: 'Tienda online', responsable: 'marce', participan: ['sofia'] })

    const hb = herramientas('betty')
    expect(texto(await hb.llamar('proyectos', {}))).toContain('tienda-online · Tienda online · abierto')
    // betty no participa: no escribe nada
    const r = await hb.llamar('proyecto', { proyecto: 'Tienda online', nota: 'Vi una tienda de la competencia', estado: 'pausado' })
    expect(r!.esError).toBe(true)
    expect(g.leer(carpeta, 'tienda-online')!).toMatchObject({ estado: 'abierto', bitacora: [expect.objectContaining({ texto: 'Se creó el proyecto.' })] })
    // sofia participa: un nombre aproximado no escribe, pregunta
    const hs = herramientas('sofia')
    const aprox = await hs.llamar('proyecto', { proyecto: 'tienda', nota: 'x' })
    expect(aprox!.esError).toBe(true)
    expect(texto(aprox)).toContain('¿Es «Tienda online» (tienda-online)?')
    // terminar o descartar: nunca un agente
    expect((await hs.llamar('proyecto', { proyecto: 'tienda-online', estado: 'terminado' }))!.esError).toBe(true)
    await hs.llamar('proyecto', { proyecto: 'tienda-online', nota: 'Vi una tienda de la competencia' })
    expect(texto(await hs.llamar('proyecto', { proyecto: 'tienda-online', estado: 'esperando', hito: 'Landing', hito_fecha: '2026-12-20' }))).toContain('estado esperando, hito')
    await hs.llamar('proyecto', { proyecto: 'tienda-online', hito: 'landing', hito_hecho: true })
    const p = g.leer(carpeta, 'tienda-online')!
    expect(p).toMatchObject({ estado: 'esperando', hitos: [{ texto: 'Landing', fecha: '2026-12-20', hecho: true }] })
    expect(p.bitacora.find((e) => e.texto === 'Vi una tienda de la competencia')!.origen).toBe('Sofia')
    // un hito con texto parecido es otro hito (no pisa el que hay)
    await hs.llamar('proyecto', { proyecto: 'tienda-online', hito: 'Landing nueva' })
    expect(g.leer(carpeta, 'tienda-online')!.hitos.map((h) => h.texto)).toEqual(['Landing', 'Landing nueva'])
    // un proyecto que no existe no se crea
    expect((await hs.llamar('proyecto', { proyecto: 'Otra cosa', nota: 'x' }))!.esError).toBe(true)
    expect(g.slugs(carpeta)).toEqual(['tienda-online'])
    expect(texto(await hs.llamar('proyecto_leer', { proyecto: 'tienda online' }))).toContain('<proyecto parte="proyecto tienda-online">')
  })

  test('la charla sabe qué proyectos hay, primero los del agente', async () => {
    const { carpeta, g, b } = await preparar()
    const d = delegacionesDe(b.servicios)!
    const o = OficinaStore.leer(carpeta)
    const sofia = o.agentes.find((a) => a.id === 'sofia')!
    expect(d.instrucciones(o, sofia, carpeta, U.a)).toContain('La oficina todavía no tiene proyectos')
    g.crear(carpeta, o, { titulo: 'Ajeno', responsable: 'marce' })
    g.crear(carpeta, o, { titulo: 'Propio', responsable: 'sofia' })
    const t = d.instrucciones(o, sofia, carpeta, U.a)
    expect(t).toContain('## Proyectos de la oficina')
    expect(t.indexOf('propio · Propio')).toBeLessThan(t.indexOf('ajeno · Ajeno'))
  })
})
