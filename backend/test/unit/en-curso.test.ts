// Lo que está pasando ahora (Live Updates de Android): qué entra, cómo se dice y cómo llega a la app por los avisos.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { enCurso, flujosEnCurso, fuentesVistas, trabajoLargoMs, type DatosEnCurso, type Vivo } from '../../src/en-curso.js'
import { Temporizadores } from '../../src/temporizador-charm.js'
import { planDe } from '../../src/stream.js'
import { ActividadRegistro } from '../../src/actividad.js'
import { AvisosPush } from '../../src/push.js'

const ahora = 1_800_000_000_000
const base = (d: Partial<DatosEnCurso> = {}): DatosEnCurso => ({
  ahora,
  agentes: [{ id: 'clara', nombre: 'Clara', color: '#3f5f86' }, { id: 'martin', nombre: 'Martín' }],
  actividad: new Map(), delegaciones: [], ...d,
})

describe('enCurso', () => {
  test('una delegación en sus segundos para deshacer cuenta para atrás, con Deshacer y Arrancar ya', () => {
    const v = enCurso(base({ delegaciones: [{ id: 7, agente: 'clara', sid: 's1', estado: 'esperando', creado: 0,
      datos: { para: 'martin', nombre: 'anotar 2 gastos', empieza: ahora / 1000 + 45 } }] }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-delegacion-7', tipo: 'delegacion', titulo: 'Clara le pasa a Martín: anotar 2 gastos',
      hasta: ahora + 45_000, url: '/?movil=1#/equipo/clara/s1', agente: { nombre: 'Clara', color: '#3f5f86' } })])
    expect(v[0]!.botones!.map((b) => b.id)).toEqual(['cancelar', 'ya'])
  })

  test('la programada para más tarde y la que ya pasó hace rato no se muestran', () => {
    const v = enCurso(base({ delegaciones: [
      { id: 1, agente: 'clara', sid: '', estado: 'esperando', creado: 0, datos: { para: 'martin', nombre: 'x', empieza: ahora / 1000 + 45, cuando: { fecha: '2027-01-01', hora: '09:00' } } },
      { id: 2, agente: 'clara', sid: '', estado: 'esperando', creado: 0, datos: { para: 'martin', nombre: 'x', empieza: ahora / 1000 - 60 } },
    ] }))
    expect(v).toEqual([])
  })

  test('corriendo: sin la lista de pasos del agente no se muestra (sería un «cargando»); con ella, en qué paso va', () => {
    const delegaciones = [
      { id: 7, agente: 'clara', sid: 's1', estado: 'corriendo', creado: 0, datos: { para: 'martin', nombre: 'el presupuesto', empieza: ahora / 1000 - 30 } },
      { id: 8, agente: 'clara', sid: 's1', estado: 'corriendo', creado: 0, datos: { para: 'martin', nombre: 'otra', sinPersona: true } },
    ]
    expect(enCurso(base({ actividad: new Map([['martin', { estado: 'leyendo', origen: 'tarea', desde: ahora - 5_000 }]]), delegaciones }))).toEqual([])
    const plan = [{ texto: 'Juntar los datos', estado: 'hecho' as const }, { texto: 'Buscando precios', estado: 'haciendo' as const },
      { texto: 'Comparar', estado: 'pendiente' as const }, { texto: 'Escribir el resumen', estado: 'pendiente' as const }]
    const v = enCurso(base({ actividad: new Map([['martin', { estado: 'buscando', origen: 'tarea', desde: ahora - 5_000, plan }]]), delegaciones }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-delegacion-7', tipo: 'encargo', titulo: 'Martín: el presupuesto',
      texto: 'Paso 2 de 4 · Buscando precios', chip: '2/4', pasos: { total: 4, hechos: 1 }, desde: ahora - 30_000 })])
    expect(v[0]).not.toHaveProperty('progreso')
  })

  test('una respuesta en la charla no sale, por más que tarde', () => {
    expect(enCurso(base({ actividad: new Map([['clara', { estado: 'escribiendo', origen: 'chat', desde: ahora - 600_000, sid: 's9' }]]) }))).toEqual([])
  })

  test('la revisión que pediste: un tramo por fuente, WhatsApp ya leído, el resto al pasar por su conector; la automática no', () => {
    const nombreFuente = (id: string) => ({ gmail: 'Gmail', whatsapp: 'WhatsApp', calendario: 'Calendario' })[id] ?? id
    const con = (usadas: string[]) => enCurso(base({ secretaria: 'clara', nombreFuente, actividad: new Map([['clara', { estado: 'leyendo', origen: 'tarea', desde: ahora, usadas }]]),
      revision: { id: 3, fuentes: ['whatsapp', 'gmail', 'calendario'], manual: true, creada: ahora / 1000 - 20 } }))
    expect(con([])).toEqual([expect.objectContaining({ tag: 'vivo-revision-3', titulo: 'Clara está revisando', texto: 'Ya miró WhatsApp', chip: '1/3', pasos: { total: 3, hechos: 1 } })])
    expect(con(['mcp__claude_ai_Gmail__search_threads'])[0]).toMatchObject({ texto: 'Ya miró WhatsApp · ahora Gmail', chip: '1/3' })
    expect(con(['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Google_Calendar__list_events'])[0]).toMatchObject({ texto: 'Ya miró WhatsApp y Gmail · ahora Calendario', chip: '2/3' })
    expect(con(['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Google_Calendar__list_events', 'mcp__hq__memoria_diario_anotar'])[0]).toMatchObject({ texto: 'Ya miró WhatsApp, Gmail y Calendario · anotando', chip: '3/3' })
    expect(enCurso(base({ secretaria: 'clara', revision: { id: 3, fuentes: ['gmail'], manual: false, creada: 0 } }))).toEqual([])
  })

  test('fuentesVistas: la fuente de cada herramienta por su servidor', () => {
    expect(fuentesVistas(['whatsapp', 'drive'], ['mcp__hq__whatsapp_buscar', 'mcp__hq__whatsapp_leer'])).toEqual({ hechas: [], actual: 'whatsapp' })
    expect(fuentesVistas(['whatsapp', 'drive'], ['mcp__hq__whatsapp_leer', 'mcp__claude_ai_Google_Drive__search'])).toEqual({ hechas: ['whatsapp'], actual: 'drive' })
  })

  test('«Averiguar más» sobre una persona: por sus fuentes, como la revisión', () => {
    const v = enCurso(base({ secretaria: 'clara', averiguar: { id: 4, nombre: 'Juli', fuentes: ['gmail', 'drive'], creada: ahora / 1000 },
      actividad: new Map([['clara', { estado: 'leyendo', origen: 'tarea', desde: ahora, usadas: ['mcp__claude_ai_Gmail__get_thread'] }]]) }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-averiguar-4', titulo: 'Clara averigua sobre Juli', texto: 'Ahora Gmail', chip: '0/2' })])
  })

  test('un flujo con un paso corriendo: en qué paso va y quién lo hace; el que arrancó un mail no', () => {
    const corrida = (id: number, extra = {}) => ({ id, oficina: 'o', flujo: 'f', nombre: 'Presupuesto a cliente', contexto: '', paso: 2, estado: 'en_curso', creada: ahora / 1000 - 60, actualizada: 0, vista: false,
      definicion: JSON.stringify({ pasos: [{ nombre: 'Pedido', quien: 'clara' }, { nombre: 'Datos', quien: 'martin' }, { nombre: 'Borrador', quien: 'martin' }, { nombre: 'Revisás', quien: 'persona' }] }), ...extra })
    const st = { corridas: () => [corrida(5), corrida(6, { disparo: { tipo: 'mail', texto: 'x' } }), corrida(7)],
      pasosDe: (c: number) => c === 7 ? [] : [{ id: 1, corrida: c, paso: 2, intento: 1, quien: 'martin', estado: 'corriendo' }] as never }
    const flujos = flujosEnCurso(st, 'o')
    expect(flujos.map((f) => f.id)).toEqual([5])
    expect(enCurso(base({ flujos }))).toEqual([expect.objectContaining({ tag: 'vivo-flujo-5', titulo: 'Presupuesto a cliente', texto: 'Paso 3 de 4 · Martín: Borrador',
      chip: '3/4', pasos: { total: 4, hechos: 2 }, url: '/?movil=1#/trabajo/flujos/5', agente: { nombre: 'Martín' } })])
  })

  test('una reunión por rondas: cuántos opinaron en esta ronda y quién habla', () => {
    const v = enCurso(base({ reuniones: [{ id: 'r1', titulo: 'Precios', ronda: 2, rondas: 3, opinaron: 1, turnos: 2, habla: 'clara' }] }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-reunion-r1', titulo: 'Reunión: Precios', texto: 'Ronda 2 de 3 · opinaron 1 de 2 · habla Clara', chip: '1/2', pasos: { total: 2, hechos: 1 } })])
  })

  test('el temporizador del charm cuenta para atrás hasta que suena; «Quitar» lo saca', () => {
    let t = ahora
    const tm = new Temporizadores(() => t)
    tm.agregar({ segundos: 420, texto: 'Pasta' })
    const v = enCurso(base({ temporizadores: tm.lista() }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-temporizador-1', titulo: 'Pasta', texto: '7 min · suena en el charm', hasta: ahora + 420_000 })])
    expect(v[0]!.botones!.map((b) => b.id)).toEqual(['quitar'])
    t += 421_000
    expect(tm.lista()).toEqual([])
    tm.agregar({ segundos: 60, texto: '' })
    expect(tm.quitar(2)).toBe(true)
    expect(tm.lista()).toEqual([])
  })

  test('un trabajo de fondo sale pasado un rato y solo si sabe cuánto lleva', () => {
    const tr = (id: string, cuando: number, pct?: number) => ({ id, titulo: 'Pasando notas de voz a texto', sub: '5 de 12', estado: 'activo', cuando, ...(pct !== undefined ? { pct } : {}) })
    const v = enCurso(base({ trabajos: [tr('a', ahora - trabajoLargoMs, 0.42), tr('b', ahora - 1_000, 0.5), tr('c', ahora - 60_000)] }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-trabajo-a', texto: '5 de 12', chip: '42 %', progreso: { valor: 42, max: 100 } })])
  })
})

describe('el plan del agente (TodoWrite)', () => {
  test('se lee del evento y queda en la actividad sin cambiar lo que está haciendo', () => {
    const plan = planDe('TodoWrite', { todos: [{ content: 'Buscar precios', status: 'in_progress', activeForm: 'Buscando precios' }, { content: 'Comparar', status: 'pending' }, { content: 'Datos', status: 'completed' }] })
    expect(plan).toEqual([{ texto: 'Buscando precios', estado: 'haciendo' }, { texto: 'Comparar', estado: 'pendiente' }, { texto: 'Datos', estado: 'hecho' }])
    expect(planDe('Read', { todos: [] })).toBeUndefined()
    const act = new ActividadRegistro(() => ahora)
    const tk = act.empezar('o', 'martin', 'tarea')
    act.aplicar('o', 'martin', tk, { tipo: 'herramienta', nombre: 'WebSearch' })
    act.aplicar('o', 'martin', tk, { tipo: 'herramienta', nombre: 'TodoWrite', plan })
    const e = act.vista('o').get('martin')!
    expect(e.estado).toBe('buscando')
    expect(e.plan).toEqual(plan)
    expect(e.usadas).toEqual(['WebSearch'])
  })
})

describe('los vivos en los avisos de Android', () => {
  test('la app nueva los recibe al cambiar; la vieja no; Deshacer frena la delegación', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    let vivos: Vivo[] = []
    const pedidos: [string, string][] = []
    const router = { handle: async (m: string, ruta: string, _q: object, cuerpo?: Buffer) => {
      if (m === 'POST') pedidos.push([ruta, cuerpo ? cuerpo.toString() : ''])
      if (ruta === '/api/en-curso') return { status: 200, json: Buffer.from(JSON.stringify({ vivos })) }
      return { status: 200, json: Buffer.from('{}') }
    } }
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id, cadaMs: 60_000, fetch: async () => { throw new Error('no va por la red') } })
    push.suscribir({ nativo: { id: 'abcd1234-ef' } })
    push.parar()
    const r0 = await push.esperar('abcd1234-ef', '0', push.epoca, 0, '') as { vivos: Vivo[]; vivosVersion: string }
    expect(r0.vivos).toEqual([])
    // sin cambios, la app que ya tiene esta versión queda esperando
    const espera = push.esperar('abcd1234-ef', '0', push.epoca, 5000, r0.vivosVersion) as Promise<{ vivos: Vivo[]; vivosVersion: string }>
    vivos = [{ tag: 'vivo-delegacion-7', tipo: 'delegacion', titulo: 'Clara le pasa a Martín: x', texto: '', url: '/', hasta: 1 }]
    await push.mirarVivos()
    const r1 = await espera
    expect(r1.vivos.map((v) => v.tag)).toEqual(['vivo-delegacion-7'])
    expect(r1.vivosVersion).not.toBe(r0.vivosVersion)
    // la app vieja (sin `vivos`) no los recibe
    expect(await push.esperar('abcd1234-ef', '0', push.epoca, 0)).not.toHaveProperty('vivos')
    vivos = []
    await push.accion({ aviso: 'vivo-delegacion-7', accion: 'cancelar' })
    expect(pedidos).toEqual([['/api/charlas/tarjetas/7', '{"accion":"cancelar"}']])
    expect((await push.esperar('abcd1234-ef', '0', push.epoca, 0, r1.vivosVersion) as { vivos: Vivo[] }).vivos).toEqual([])
    await expect(push.accion({ aviso: 'vivo-delegacion-7', accion: 'borrar' })).rejects.toThrow(/no existe/)
    await expect(push.accion({ aviso: 'vivo-flujo-5', accion: 'cancelar' })).rejects.toThrow(/no existe/)
    push.desuscribir('nativo:abcd1234-ef')
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
