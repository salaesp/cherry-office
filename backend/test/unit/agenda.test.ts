// Tu agenda (agenda.ts): la secretaría guarda los eventos del calendario y las tareas que leyó; la Bandeja los muestra.
import fs from 'node:fs'
import { describe, expect, test } from 'vitest'
import { agendaDe, revisaCalendario } from '../../src/agenda.js'
import { mcpDe } from '../../src/consultas.js'
import { diaLocal } from '../../src/memoria-estructura.js'
import { AgendaSecretaria, HerramientasMCPAgente } from '../../src/permisos.js'
import type { Oficina } from '../../src/oficina.js'
import { Sandbox, U, esperar } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const dia = (n: number) => diaLocal(new Date(Date.now() + n * 86400000))

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'sofia'])
  const herramientas = (agente: string, perfil = 'agente') => {
    const mcp = mcpDe(b.servicios)!
    const id = { oficina: carpeta, agente, sid: U.a, perfil }
    return mcp.consultas.herramientas(mcp.tokens.emitir(id), id)
  }
  const configurar = () => llamar(b, 'PUT', '/api/secretaria', { agente: 'sofia', fuentes: [{ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' }, chats: [] }] })
  return { sb, b, carpeta, herramientas, configurar }
}
const nombres = (h: { definiciones: any[] }) => h.definiciones.map((d) => d.name)

describe('agenda_guardar', () => {
  test('solo la tiene quien atiende la secretaría', async () => {
    const { b, herramientas, configurar } = await preparar()
    expect(nombres(herramientas('sofia'))).not.toContain('agenda_guardar')
    await configurar()
    const o = b.servicios.oficinas.activa()!.oficina
    expect(nombres(herramientas('sofia'))).toContain('agenda_guardar')
    expect(nombres(herramientas('marce'))).not.toContain('agenda_guardar')
    expect(nombres(herramientas('sofia', 'creador'))).not.toContain('agenda_guardar')
    expect(await herramientas('marce').llamar('agenda_guardar', { desde: dia(0), hasta: dia(0), eventos: [] })).toBeUndefined()
    expect(HerramientasMCPAgente.lista(o, o.agentes.find((a) => a.id === 'sofia')!)).toEqual(expect.arrayContaining(AgendaSecretaria.nombresMCP.map((n) => 'mcp__hq__' + n)))
    expect(HerramientasMCPAgente.lista(o, o.agentes.find((a) => a.id === 'marce')!).filter((n) => n.includes('agenda_'))).toEqual([])
  })

  test('guarda, reemplaza los días que revisó y lo muestra en GET /api/agenda', async () => {
    const { b, carpeta, herramientas, configurar } = await preparar()
    await configurar()
    const t = herramientas('sofia')
    const ok = async (a: Record<string, unknown>) => { const r = (await t.llamar('agenda_guardar', a))!; expect(r.esError, r.texto).toBe(false); return r.texto }
    const mal = async (a: Record<string, unknown>) => { const r = (await t.llamar('agenda_guardar', a))!; expect(r.esError).toBe(true); return r.texto }

    expect(await ok({ desde: dia(0), hasta: dia(6), eventos: [
      { dia: dia(1), hora: '13:00', hasta: '14:30', titulo: 'Almuerzo con Marina', lugar: 'Palermo' },
      { dia: dia(0), titulo: 'Cumple de Sofi' },
      { dia: dia(0), hora: '22:30', titulo: '  Cine   con Juli ' },
    ], tareas: [{ titulo: 'Comprar pilas' }, { titulo: 'Renovar la VTV', dia: dia(4), hora: '07:45:00', id: 'aryT_nBH-1' }, { titulo: 'Sin día', hora: '10:00' }] })).toBe('Agenda guardada: 3 eventos y 3 tareas.')
    let r = (await llamar(b, 'GET', '/api/agenda')).obj
    expect(r.eventos.map((e: any) => e.titulo)).toEqual(['Cumple de Sofi', 'Cine con Juli', 'Almuerzo con Marina'])
    expect(r.eventos[2]).toEqual({ dia: dia(1), hora: '13:00', hasta: '14:30', titulo: 'Almuerzo con Marina', lugar: 'Palermo' })
    expect(r.tareas).toEqual([{ titulo: 'Comprar pilas' }, { titulo: 'Renovar la VTV', dia: dia(4), hora: '07:45', id: 'aryT_nBH-1' }, { titulo: 'Sin día' }])
    expect(r.actualizado).toBeGreaterThan(0)
    expect(r.secretaria).toEqual({ id: 'sofia', nombre: expect.any(String) })
    expect(r.calendario).toBe(false)   // revisa WhatsApp, no el calendario

    // una revisión de hoy solo: reemplaza lo de hoy, deja lo de mañana y las tareas (no las mandó)
    expect(await ok({ desde: dia(0), hasta: dia(0), eventos: [{ dia: dia(0), hora: '09:00', titulo: 'Dentista' }] })).toBe('Agenda guardada: 1 evento.')
    r = (await llamar(b, 'GET', '/api/agenda')).obj
    expect(r.eventos.map((e: any) => e.titulo)).toEqual(['Dentista', 'Almuerzo con Marina'])
    expect(r.tareas).toHaveLength(3)

    // errores que la secretaría puede corregir
    expect(await mal({ desde: 'mañana', hasta: dia(0), eventos: [] })).toContain('AAAA-MM-DD')
    expect(await mal({ desde: dia(0), hasta: dia(20), eventos: [] })).toContain('14 días')
    expect(await mal({ desde: dia(0), hasta: dia(0), eventos: [{ dia: dia(3), titulo: 'x' }] })).toContain('fuera de los días')
    expect(await mal({ desde: dia(0), hasta: dia(0), eventos: [{ dia: dia(0), hora: '25:00', titulo: 'x' }] })).toContain('HH:MM')
    expect(await mal({ desde: dia(0), hasta: dia(0) })).toContain('eventos')
    expect(await mal({ desde: dia(0), hasta: dia(0), eventos: [], tareas: [{ titulo: 'x', dia: dia(0), hora: '9' }] })).toContain('HH:MM')
    // lo de días pasados no se guarda ni se muestra
    await ok({ desde: dia(-2), hasta: dia(0), eventos: [{ dia: dia(-1), titulo: 'Ayer' }, { dia: dia(0), titulo: 'Hoy' }] })
    expect((await llamar(b, 'GET', '/api/agenda')).obj.eventos.map((e: any) => e.titulo)).toEqual(['Hoy', 'Almuerzo con Marina'])
    // vive con la memoria de la secretaría, fuera de la carpeta de la oficina, y se borra con la oficina
    const ruta = agendaDe(b.servicios)!.ruta(carpeta)
    expect(ruta.startsWith(carpeta)).toBe(false)
    expect(fs.existsSync(ruta)).toBe(true)
  })

  test('sin nada guardado responde vacío', async () => {
    const { b } = await preparar()
    expect((await llamar(b, 'GET', '/api/agenda')).obj).toMatchObject({ calendario: false, secretaria: null, actualizado: null, eventos: [], tareas: [] })
  })
})

describe('marcar hecha una tarea de Google Tasks (POST /api/agenda/tareas/hecha)', () => {
  const listar = 'mcp__claude_ai_Google_Tasks__list_tasks', completar = 'mcp__claude_ai_Google_Tasks__complete_task', borrar = 'mcp__claude_ai_Google_Tasks__delete_task'
  const catalogo = [{ nombre: 'Google Tasks', prefijo: 'mcp__claude_ai_Google_Tasks', estado: 'connected', herramientas: [listar, completar, borrar] }]
  const tareas = async (b: Parameters<typeof llamar>[0]) => (await llamar(b, 'GET', '/api/agenda')).obj.tareas as any[]
  const hecha = (b: Parameters<typeof llamar>[0], id: unknown) => llamar(b, 'POST', '/api/agenda/tareas/hecha', { id })
  async function conTareas() {
    const p = await preparar()
    await p.configurar()
    const r = (await p.herramientas('sofia').llamar('agenda_guardar', { desde: dia(0), hasta: dia(0), eventos: [], tareas: [{ titulo: 'Tomar el magnesio', dia: dia(0), hora: '12:00', id: 'mag-1' }, { titulo: 'Pagar la luz', id: 'luz-2' }] }))!
    expect(r.esError, r.texto).toBe(false)
    return p
  }
  const conectar = async (b: Parameters<typeof llamar>[0]) => { const { catalogoDe } = await import('../../src/conectores.js'); catalogoDe((b as any).servicios)!.fijar(catalogo) }

  test('la completa la secretaría con solo esa herramienta, y la tarea sale de la agenda', async () => {
    const { sb, b, carpeta, herramientas } = await conTareas()
    expect((await hecha(b, 'mag-1')).status).toBe(409)   // sin el conector de tareas conectado
    await conectar(b)
    expect((await hecha(b, '')).status).toBe(400)
    expect((await hecha(b, 'no-esta')).status).toBe(404)
    const antes = sb.llamadas.length
    const r = await hecha(b, 'mag-1')
    expect(r.status, JSON.stringify(r.obj)).toBe(202)
    expect(r.obj.tarea).toMatchObject({ titulo: 'Tomar el magnesio', id: 'mag-1', cerrando: true })
    // se le asignó completar (solo eso) para actuar, con las de leer
    const sofia = JSON.parse(fs.readFileSync(carpeta + '/oficina.json', 'utf8')).agentes.find((a: any) => a.id === 'sofia')
    expect(sofia.conectores).toEqual([{ servidor: 'Google Tasks', leer: [listar], actuar: [completar] }])
    // mientras corre se ve cerrándose; al terminar bien ya no está
    expect(await esperar(async () => (await tareas(b)).every((t) => t.id !== 'mag-1'), 15)).toBe(true)
    expect((await tareas(b)).map((t) => t.titulo)).toEqual(['Pagar la luz'])
    const args = sb.llamadas.slice(antes).find((a) => a[a.length - 1]!.includes('"taskId":"mag-1"'))!
    expect(args, 'la corrida de la secretaría').toBeDefined()
    expect(args[args.length - 1]).toContain('Tomar el magnesio')
    const desde = args.indexOf('--allowedTools') + 1, hasta = args.findIndex((x, i) => i >= desde && x.startsWith('--'))
    const permitidas = args.slice(desde, hasta < 0 ? undefined : hasta)
    expect(permitidas).toContain(completar)
    expect(permitidas).not.toContain(borrar)
    expect(args.join('\n')).toContain('# Tarea hecha')
    // no deja entrega en la bandeja
    expect((await llamar(b, 'GET', '/api/entregas')).obj.entregas ?? []).toEqual([])
    // una revisión que la había leído antes de completarla no la trae de vuelta
    await herramientas('sofia').llamar('agenda_guardar', { desde: dia(0), hasta: dia(0), eventos: [], tareas: [{ titulo: 'Tomar el magnesio', id: 'mag-1' }, { titulo: 'Pagar la luz', id: 'luz-2' }] })
    expect((await tareas(b)).map((t) => t.id)).toEqual(['luz-2'])
    expect((await hecha(b, 'mag-1')).status).toBe(404)
  })

  test('si la corrida falla, la tarea vuelve a estar pendiente', async () => {
    const { sb, b } = await conTareas()
    await conectar(b)
    sb.modo('sofia', 'error')
    expect((await hecha(b, 'luz-2')).status).toBe(202)
    expect((await tareas(b)).find((t) => t.id === 'luz-2')?.cerrando).toBe(true)
    expect(await esperar(async () => (await tareas(b)).find((t) => t.id === 'luz-2')?.cerrando !== true, 15)).toBe(true)
    expect((await tareas(b)).map((t) => t.id)).toEqual(['mag-1', 'luz-2'])
  })

  test('sin secretaría no se puede', async () => {
    const { b } = await preparar()
    await conectar(b)
    expect((await hecha(b, 'mag-1')).status).toBe(409)
  })
})

test('revisaCalendario: contratada, prendida y con la fuente Calendario', () => {
  const o = (sec: unknown) => ({ agentes: [{ id: 'sofia' }], secretaria: sec }) as unknown as Oficina
  expect(revisaCalendario(o(undefined))).toBe(false)
  expect(revisaCalendario(o({ agente: 'sofia', fuentes: [{ id: 'gmail' }] }))).toBe(false)
  expect(revisaCalendario(o({ agente: 'sofia', fuentes: [{ id: 'calendario' }] }))).toBe(true)
  expect(revisaCalendario(o({ agente: 'sofia', activa: false, fuentes: [{ id: 'calendario' }] }))).toBe(false)
  expect(revisaCalendario(o({ agente: 'otro', fuentes: [{ id: 'calendario' }] }))).toBe(false)
})
