// Buscar proyectos (proyectos-buscar.ts), lo que no pasa por el modelo: qué material entra (lo de la secretaría solo si se
// prende), el filtro de lo descartado y lo que ya existe, y la aplicación parcial.
import { describe, expect, test } from 'vitest'
import { OficinaStore } from '../../src/oficina.js'
import { armarMaterial, buscarProyectosDe, parsearCandidatos } from '../../src/proyectos-buscar.js'
import { Sandbox, U } from '../support/sandbox.js'
import { arrancar, oficina } from '../support/en-proceso.js'

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'betty'])
  b.servicios.oficinas.modificar((o) => { o.secretaria = { agente: 'betty' } })
  const s = b.servicios
  s.store.asegurarSesion(U.a, 'marce', carpeta); s.store.agregar(U.a, 'u', 'La tienda online')
  s.store.asegurarSesion(U.b, 'betty', carpeta); s.store.agregar(U.b, 'u', 'Lo del alquiler de Luis')
  s.entregas.crear({ oficina: carpeta, agente: 'betty', origen: 'secretaria', ref: 'x', titulo: 'Urgente: Luis pide el pago del alquiler', texto: 'privado' })
  s.entregas.crear({ oficina: carpeta, agente: 'marce', origen: 'tarea', ref: 'y', titulo: 'Fotos de la tienda', texto: 'ok' })
  return { b, s, carpeta, act: () => s.oficinas.requerirActiva() }
}
const lineas = (m: ReturnType<typeof armarMaterial>) => m.grupos.flatMap((g) => g.items.map((i) => i.linea)).join('\n')

describe('material', () => {
  test('lo de la secretaría (entregas y charlas con quien la atiende) entra solo si se prende', async () => {
    const { s, act } = await preparar()
    const apagado = lineas(armarMaterial(s, act()))
    expect(apagado).toContain('La tienda online')
    expect(apagado).toContain('Fotos de la tienda')
    expect(apagado).not.toContain('alquiler')
    const prendido = lineas(armarMaterial(s, act(), { secretaria: true }))
    expect(prendido).toContain('Urgente: Luis pide el pago del alquiler')
    expect(prendido).toContain('Lo del alquiler de Luis')
  })
})

describe('candidatos', () => {
  test('lo descartado no vuelve aunque el modelo lo repita; suma_a y el título igual marcan el que ya existe', async () => {
    const { s, act } = await preparar()
    const m = armarMaterial(s, act())
    const o = OficinaStore.leer(act().carpeta)
    const t = JSON.stringify({ proyectos: [
      { titulo: 'Tienda on-line', fuentes: ['C1'] },
      { titulo: 'Fotos nuevas', suma_a: 'lanzamiento', fuentes: ['E1'] },
      { titulo: 'Lanzamiento', fuentes: ['C1'] },
      { titulo: 'Algo terminado', estado: 'terminado', fuentes: ['C1'] },
    ] })
    const cs = parsearCandidatos(t, o, m, [{ slug: 'lanzamiento', titulo: 'Lanzamiento' }], ['Tienda online'])!
    expect(cs.map((c) => c.titulo)).toEqual(['Fotos nuevas', 'Lanzamiento', 'Algo terminado'])
    expect(cs[0]).toMatchObject({ parecidoSlug: 'lanzamiento' })
    expect(cs[1]).toMatchObject({ parecidoSlug: 'lanzamiento' })
    expect(cs[2]!.estado).toBe('abierto')   // terminado no se propone
  })

  test('aplicar a medias: lo que salió bien sale de la búsqueda, lo que falló queda para reintentar', async () => {
    const { s, act, carpeta } = await preparar()
    const bp = buscarProyectosDe(s)!
    const g = (await import('../../src/proyectos.js')).proyectosDe(s)!
    g.crear(carpeta, OficinaStore.leer(carpeta), { titulo: 'Ya existe' })
    bp.datos.guardar(carpeta, { estado: 'listo', creada: Date.now() / 1000, cuentas: {}, refs: { C1: { tipo: 'charla', ref: `${U.a}:marce`, titulo: 'x', linea: 'x' } }, candidatos: [
      { titulo: 'Nuevo bien', objetivo: '', estado: 'abierto', responsable: 'marce', participan: [], hitos: [], fuentes: ['C1'], porQue: '' },
      { titulo: 'Ya existe', objetivo: '', estado: 'abierto', responsable: 'marce', participan: [], hitos: [], fuentes: [], porQue: '' },
    ] })
    const r = bp.aplicar(act(), { crear: [{ indice: 0, titulo: 'Nuevo bien', fuentes: ['C1'] }, { indice: 1, titulo: 'Ya existe' }], descartar: [] })
    expect(r).toMatchObject({ creados: ['nuevo-bien'], fallas: [expect.stringContaining('Ya existe')] })
    expect(bp.datos.leer(carpeta)!.candidatos.map((c) => c.titulo)).toEqual(['Ya existe'])
    // sumar dos veces la misma fuente no anota de más
    bp.datos.guardar(carpeta, { ...bp.datos.leer(carpeta)!, candidatos: [] , estado: 'listo' })
    bp.aplicar(act(), { crear: [], sumar: [{ proyecto: 'nuevo-bien', fuentes: ['C1'] }], descartar: [] })
    expect(g.leer(carpeta, 'nuevo-bien')!.bitacora.map((e) => e.texto).join(' ')).not.toContain('Se le sumó')
  })
})
