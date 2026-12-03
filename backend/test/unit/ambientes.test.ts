// Ambientes de los departamentos (ambientes.ts): prompt, lectura de la respuesta, clasificación con el claude falso,
// lo elegido a mano y el PATCH/POST de /api/departamentos con `ambiente`.
import { describe, expect, test } from 'vitest'
import { Ambientes, type Clasificador } from '../../src/ambientes.js'
import { Sandbox } from '../support/sandbox.js'
import { arrancar, llamar } from '../support/en-proceso.js'

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const r = await llamar(b, 'POST', '/api/oficinas', { nombre: 'Taller', duenio: 'Ana', departamentos: ['Ventas', 'Equipo Web', { nombre: 'Legales', id: 'leg' }] })
  if (r.status !== 200) throw new Error(JSON.stringify(r.obj))
  const c = b.servicios.huecos.ambientes as Clasificador
  const deps = () => b.oficinas.requerirActiva().oficina.departamentos
  return { sb, b, c, deps }
}

describe('Ambientes', () => {
  test('parsear: solo ids pedidos y ambientes válidos, sin tildes ni mayúsculas', () => {
    const r = Ambientes.parsear('Listo: {"ventas":"Comercial","web":"tecnología","x":"legal","leg":"juzgado"}', ['ventas', 'web', 'leg'])
    expect(r).toEqual({ ventas: 'comercial', web: 'tecnologia' })
    expect(Ambientes.parsear('no sé', ['ventas'])).toEqual({})
  })

  test('prompt: lista los ambientes y cada departamento con su misión', () => {
    const p = Ambientes.prompt([{ id: 'ventas', nombre: 'Ventas', color: '#000000', mision: 'Vender\nmás' }])
    expect(p).toContain('- comercial:')
    expect(p).toContain('- ventas: Ventas — Vender más')
  })

  test('clasifica los pendientes en una sola consulta y no pisa lo elegido a mano', async () => {
    const { sb, b, c, deps } = await preparar()
    const leg = await llamar(b, 'PATCH', '/api/departamentos/leg', { ambiente: 'personas' })
    expect(leg.status).toBe(200)
    expect(leg.obj.departamento).toMatchObject({ ambiente: 'personas', ambienteManual: true })
    sb.responder('ambientes', '{"ventas":"comercial","equipo-web":"tecnologia","leg":"legal"}')
    await c.correr()
    const d = Object.fromEntries(deps().map((x) => [x.id, x]))
    expect(d.ventas!.ambiente).toBe('comercial')
    expect(d['equipo-web']!.ambiente).toBe('tecnologia')
    expect(d.leg).toMatchObject({ ambiente: 'personas', ambienteManual: true })
    const llamadas = sb.llamadasCrudas.filter((a) => a.join(' ').includes('Elegí el ambiente'))
    expect(llamadas.length).toBe(1)
    // ya clasificados: no vuelve a preguntar
    await c.correr()
    expect(sb.llamadasCrudas.filter((a) => a.join(' ').includes('Elegí el ambiente')).length).toBe(1)
  })

  test('renombrar uno automático lo vuelve a clasificar; null vuelve a automático; valor inválido es 400', async () => {
    const { sb, b, c, deps } = await preparar()
    sb.responder('ambientes', '{"ventas":"comercial","equipo-web":"tecnologia","leg":"legal"}')
    await c.correr()
    const r = await llamar(b, 'PATCH', '/api/departamentos/ventas', { nombre: 'Soporte' })
    expect(r.obj.departamento.ambiente).toBeUndefined()
    sb.responder('ambientes', '{"ventas":"atencion"}')
    await c.correr()
    expect(deps().find((x) => x.id === 'ventas')!.ambiente).toBe('atencion')
    await llamar(b, 'PATCH', '/api/departamentos/leg', { ambiente: 'finanzas' })
    const n = await llamar(b, 'PATCH', '/api/departamentos/leg', { ambiente: null })
    expect(n.obj.departamento.ambiente).toBeUndefined()
    expect(n.obj.departamento.ambienteManual).toBeUndefined()
    expect((await llamar(b, 'PATCH', '/api/departamentos/leg', { ambiente: 'biblioteca' })).status).toBe(400)
    const nuevo = await llamar(b, 'POST', '/api/departamentos', { nombre: 'Diseño', ambiente: 'creativo' })
    expect(nuevo.obj.departamento).toMatchObject({ ambiente: 'creativo', ambienteManual: true })
  })

  test('si el modelo falla quedan sin ambiente y no se insiste enseguida', async () => {
    const { sb, c, deps } = await preparar()
    sb.responder('ambientes', 'ISERR')
    await c.correr()
    expect(deps().every((d) => !d.ambiente)).toBe(true)
  })
})
