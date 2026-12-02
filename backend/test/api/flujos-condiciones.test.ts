// Pasos con condición en los flujos (issue #42): un modelo rápido contesta una pregunta con una de las respuestas y la
// corrida sigue por esa rama (o termina). Con el claude falso: «RESPONDER: …» en lo que entregó el paso anterior hace que
// conteste eso. HQ_PROGRAMADOR=0.
import { describe, expect, test } from 'vitest'
import { Fix, dict, esperar, lista, str, type Obj } from '../support/sandbox.js'
import { CondicionTexto, Ramas } from '../../src/motor-flujos.js'
import { decodificarFlujo, type FlujoDef } from '../../src/modelo-flujos.js'

const fix = () => Fix.crear({
  deps: ['Ventas'],
  agentes: [{ id: 'sofia', depto: 'ventas', rol: 'Ventas' }, { id: 'armando', depto: 'ventas', rol: 'Resúmenes' }, { id: 'marce', depto: 'ventas', rol: 'Mails' }],
  env: { HQ_PROGRAMADOR: '0' },
})

const responder = (n: number, razon = 'Eso dice lo que llegó.') => `RESPONDER: {"respuesta": ${n}, "razon": "${razon}"}`

/** revisar (la persona) → ¿Hay clientes nuevos? → Sí: propuesta (Sofía) → resumen (Armando) · No: avisar y terminar. */
const clientes: Obj[] = [
  { id: 'revisar', nombre: 'Revisar los mails', quien: 'persona', entrega: 'Lista de consultas' },
  { id: 'hay', tipo: 'condicion', nombre: '¿Hay clientes nuevos?', consigna: 'Cuenta como nuevo si no estaba en la lista.', respuestas: [
    { texto: 'Sí', paso: 'propuesta' }, { texto: 'No', fin: 'avisar', aviso: 'Hoy no hubo clientes nuevos.' }] },
  { id: 'propuesta', nombre: 'Armar la propuesta', quien: 'sofia', entrega: 'La propuesta' },
  { id: 'resumen', nombre: 'Mandar el resumen', quien: 'armando', entrega: 'Un resumen' },
]

async function definir(f: Fix, pasos: Obj[], nombre = 'Clientes nuevos') {
  const r = await f.post('/api/flujos', { nombre, pasos })
  expect(r.status, JSON.stringify(r.obj)).toBe(200)
  return str(dict(r.obj.flujo).id)
}
async function correr(f: Fix, flujo: string): Promise<number> {
  const r = await f.post(`/api/flujos/${flujo}/correr`, { nombre: 'Hoy' })
  expect(r.status, JSON.stringify(r.obj)).toBe(200)
  return Number(dict(r.obj.corrida).id)
}
const detalle = async (f: Fix, id: number) => (await f.get(`/api/flujos/corridas/${id}`)).obj
const estado = async (f: Fix, id: number) => str(dict((await detalle(f, id)).corrida).estado)
const esperaEstado = (f: Fix, id: number, e: string) => esperar(async () => (await estado(f, id)) === e)
const intentos = async (f: Fix, id: number, paso: number): Promise<Obj[]> => lista(lista((await detalle(f, id)).pasos)[paso]!.intentos)
const hecho = (f: Fix, id: number, nota: string) => f.post(`/api/flujos/corridas/${id}/hecho`, { nota })
/** Pasos de agente que se lanzaron (por el «Paso N: nombre» de su consigna). */
const lanzados = (f: Fix) => f.sb.prompts.map((p) => p.normalize('NFC')).map((p) => /^Paso \d+: ([^\n.]+)/m.exec(p)?.[1]).filter(Boolean)

describe('Flujos: pasos con condición (#42)', () => {
  test('se guarda con sus respuestas; las ramas mal armadas dan 400', async () => {
    const f = await fix()
    const id = await definir(f, clientes)
    const def = dict((await f.get(`/api/flujos/${id}`)).obj.flujo)
    const cond = lista(def.pasos)[1]!
    expect(cond.tipo).toBe('condicion')
    expect(lista(cond.respuestas).map((r) => str(r.texto))).toEqual(['Sí', 'No'])

    const mal = async (pasos: Obj[], msj: RegExp) => {
      const r = await f.post('/api/flujos', { nombre: 'Mal', pasos })
      expect(r.status, JSON.stringify(r.obj)).toBe(400)
      expect(str(r.obj.error)).toMatch(msj)
    }
    const a = (id: string) => ({ id, nombre: id, quien: 'sofia', entrega: 'algo' })
    const c = (respuestas: Obj[]) => ({ id: 'c', tipo: 'condicion', nombre: '¿Sigue?', respuestas })
    await mal([a('x'), c([{ texto: 'Sí', paso: 'y' }])], /entre 2 y 4 respuestas/)
    await mal([a('x'), c([{ texto: 'Sí', paso: 'z' }, { texto: 'No', fin: 'terminar' }]), a('y'), a('z')], /justo después/)
    await mal([a('x'), c([{ texto: 'Sí', paso: 'x' }, { texto: 'No', fin: 'terminar' }]), a('y')], /posterior/)
    await mal([a('x'), c([{ texto: 'Sí', fin: 'avisar' }, { texto: 'No', fin: 'terminar' }]), a('y')], /nunca se harían/)
    await mal([a('x'), c([{ texto: 'Sí', paso: 'y' }, { texto: 'sí', fin: 'terminar' }]), a('y')], /dos veces/)
    await mal([a('x'), c([{ texto: 'Sí', paso: 'y', fin: 'terminar' }, { texto: 'No', fin: 'terminar' }]), a('y')], /una de las dos/)
    // una condición adentro de una rama no puede saltar a otra rama
    await mal([a('x'), c([{ texto: 'A', paso: 'y' }, { texto: 'B', paso: 'w' }]), a('y'),
      { id: 'c2', tipo: 'condicion', nombre: '¿Otra?', respuestas: [{ texto: 'Sí', paso: 'z' }, { texto: 'No', paso: 'w' }] }, a('z'), a('w')], /otra rama/)
    // recibir de una condición no tiene sentido: no entrega nada
    await mal([a('x'), c([{ texto: 'Sí', paso: 'y' }, { texto: 'No', fin: 'terminar' }]), { ...a('y'), recibeDe: ['c'] }], /es una condición/)
  })

  test('«No»: avisa con su texto y termina sin hacer los pasos de la otra rama', async () => {
    const f = await fix()
    const c = await correr(f, await definir(f, clientes))
    expect(await esperaEstado(f, c, 'esperando_persona')).toBe(true)
    expect((await hecho(f, c, 'Solo respuestas de clientes de siempre.\n' + responder(2, 'Todos estaban en la lista.'))).status).toBe(200)
    expect(await esperaEstado(f, c, 'terminada')).toBe(true)
    const i = (await intentos(f, c, 1))[0]!
    expect(i.estado).toBe('listo')
    expect(i.eleccion).toBe('No')
    expect(dict(i.resultado)).toMatchObject({ tipo: 'condicion', respuesta: 1, motivo: 'Todos estaban en la lista.' })
    expect(lanzados(f)).toEqual([])
    // la pregunta, el criterio y lo que entregó la persona llegan al modelo
    const p = f.sb.prompts.map((x) => x.normalize('NFC')).find((x) => x.includes('Pregunta: ¿Hay clientes nuevos?'))!
    expect(p).toContain('Cuenta como nuevo si no estaba en la lista.')
    expect(p).toContain('1. Sí\n2. No')
    expect(p).toContain('Solo respuestas de clientes de siempre.')
    const av = lista((await f.get('/api/avisos')).obj.avisos).find((x) => str(x.tipo) === 'flujo' && str(x.texto).includes('Hoy no hubo clientes nuevos.'))
    expect(av).toBeTruthy()
  })

  test('«Sí»: sigue con su rama, que recibe lo del paso de antes de la condición', async () => {
    const f = await fix()
    const c = await correr(f, await definir(f, clientes))
    expect(await esperaEstado(f, c, 'esperando_persona')).toBe(true)
    await hecho(f, c, 'Escribió Acme por primera vez.\n' + responder(1))
    expect(await esperaEstado(f, c, 'terminada')).toBe(true)
    expect(lanzados(f)).toEqual(['Armar la propuesta', 'Mandar el resumen'])
    const pSofia = f.sb.prompts.map((x) => x.normalize('NFC')).find((x) => x.startsWith('Paso 3: Armar la propuesta'))!
    expect(pSofia).toContain('Escribió Acme por primera vez.')
  })

  test('una rama termina donde arranca la de otra respuesta: no se juntan', async () => {
    const f = await fix()
    const flujo = await definir(f, [
      { id: 'leer', nombre: 'Leer', quien: 'persona', entrega: 'Qué llegó' },
      { id: 'tipo', tipo: 'condicion', nombre: '¿Qué tan urgente es?', respuestas: [
        { texto: 'Urgente', paso: 'llamar' }, { texto: 'Normal', paso: 'mail' }, { texto: 'Nada', fin: 'terminar' }] },
      { id: 'llamar', nombre: 'Preparar la llamada', quien: 'sofia', entrega: 'Guion' },
      { id: 'agenda', nombre: 'Agendar', quien: 'armando', entrega: 'Turno' },
      { id: 'mail', nombre: 'Contestar el mail', quien: 'marce', entrega: 'Respuesta' },
    ], 'Consultas')
    const c = await correr(f, flujo)
    expect(await esperaEstado(f, c, 'esperando_persona')).toBe(true)
    await hecho(f, c, 'Se cortó la luz en la fábrica.\n' + responder(1))
    expect(await esperaEstado(f, c, 'terminada')).toBe(true)
    expect(lanzados(f)).toEqual(['Preparar la llamada', 'Agendar'])
    // «Agendar» recibe de «Preparar la llamada» (el de antes en su rama)
    // y una que termina sin avisar no deja aviso de la condición
    const c2 = await correr(f, flujo)
    expect(await esperaEstado(f, c2, 'esperando_persona')).toBe(true)
    await hecho(f, c2, 'Nada importante.\n' + responder(3))
    expect(await esperaEstado(f, c2, 'terminada')).toBe(true)
    expect(lista((await f.get('/api/avisos')).obj.avisos).some((x) => str(x.texto).includes('¿Qué tan urgente es?'))).toBe(false)
  })

  test('si no se entiende la respuesta se traba; la persona la elige y sigue; no se salta', async () => {
    const f = await fix()
    const c = await correr(f, await definir(f, clientes))
    expect(await esperaEstado(f, c, 'esperando_persona')).toBe(true)
    await hecho(f, c, 'RESPONDER: no sé')
    expect(await esperaEstado(f, c, 'trabada')).toBe(true)
    expect(str((await intentos(f, c, 1))[0]!.nota)).toContain('elegí la respuesta')
    expect((await f.post(`/api/flujos/corridas/${c}/saltar`)).status).toBe(409)
    expect((await f.post(`/api/flujos/corridas/${c}/elegir`, { respuesta: 5 })).status).toBe(400)
    const r = await f.post(`/api/flujos/corridas/${c}/elegir`, { respuesta: 0 })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    expect(await esperaEstado(f, c, 'terminada')).toBe(true)
    expect(lanzados(f)).toEqual(['Armar la propuesta', 'Mandar el resumen'])
    const i = await intentos(f, c, 1)
    expect(dict(i.at(-1)!.resultado)).toMatchObject({ tipo: 'condicion', respuesta: 0, persona: true })
    // ya no está en la condición
    expect((await f.post(`/api/flujos/corridas/${c}/elegir`, { respuesta: 0 })).status).toBe(409)
  })
})

describe('Ramas y respuesta de la condición (puro)', () => {
  const def: FlujoDef = decodificarFlujo({ id: 'f', nombre: 'F', pasos: [
    { id: 'a', nombre: 'A', quien: 'x', entrega: '' },
    { id: 'c', tipo: 'condicion', nombre: '¿?', respuestas: [{ texto: 'Uno', paso: 'b' }, { texto: 'Dos', paso: 'd' }, { texto: 'Fin', fin: 'terminar' }] },
    { id: 'b', nombre: 'B', quien: 'x', entrega: '' },
    { id: 'b2', nombre: 'B2', quien: 'x', entrega: '' },
    { id: 'd', nombre: 'D', quien: 'x', entrega: '' },
  ] })

  test('tramos, pasos fuera de la rama y el anterior dentro de la rama', () => {
    expect(Ramas.tramo(def, 1, 0)).toEqual({ desde: 2, hasta: 4 })
    expect(Ramas.tramo(def, 1, 1)).toEqual({ desde: 4, hasta: Infinity })
    expect(Ramas.tramo(def, 1, 2)).toBeUndefined()
    const uno = new Map([[1, 0]]), dos = new Map([[1, 1]])
    expect([2, 3, 4].map((i) => Ramas.fuera(def, uno, i))).toEqual([false, false, true])
    expect([2, 3, 4].map((i) => Ramas.fuera(def, dos, i))).toEqual([true, true, false])
    expect(Ramas.anterior(def, dos, 4)).toBe(0)
    expect(Ramas.anterior(def, uno, 3)).toBe(2)
    expect(Ramas.anterior(def, uno, 2)).toBe(0)
  })

  test('parsear: número, texto exacto o nada', () => {
    const rs = def.pasos[1]!.respuestas!
    expect(CondicionTexto.parsear('{"respuesta": 2, "razon": "porque sí"}', rs)).toEqual({ indice: 1, razon: 'porque sí' })
    expect(CondicionTexto.parsear('Listo: {"respuesta": "fin"}', rs)).toEqual({ indice: 2, razon: '' })
    expect(CondicionTexto.parsear('{"respuesta": 7}', rs)).toBeUndefined()
    expect(CondicionTexto.parsear('no sé', rs)).toBeUndefined()
  })
})
