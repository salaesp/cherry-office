// Registro de decisiones y juez en modo observador (decisiones.ts): cada propuesta de acción deja una fila; lo irreversible
// lo decide el piso duro (sin consultar al modelo); lo reversible lo mira el juez, que NO cambia nada: la acción sigue
// pendiente hasta que la persona la aprueba o la descarta.
import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { Fix, chat, dict, esperar, lista, str, type Obj } from '../support/sandbox.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DecisionesStore, Juez, avisaAOtros, clasificarAccion, coincide, motivoPiso, resumenDe, type Decision } from '../../src/decisiones.js'
import { Store } from '../../src/store.js'
import { pedidoDe } from '../../src/mcp-protocolo.js'

const gasto = 'mcp__claude_ai_Gastienzos__add_expense'
const leerGasto = 'mcp__claude_ai_Gastienzos__list_cards'
const crearCal = 'mcp__claude_ai_Google_Calendar__create_event'

const fix = () => Fix.crear({ deps: ['Dirección'], agentes: [{ id: 'marce', depto: 'direccion', rol: 'Directora' }], env: { HQ_PROGRAMADOR: '0' } })

async function proponer(f: Fix, herramienta: string, resumen: string, detalle: Obj = {}) {
  f.sb.llamadasCreador([{ name: 'proponer_accion', arguments: { herramienta, resumen, detalle } }])
  const r = await chat(f.b, { agent: 'marce', message: 'CREADOR_LLAMAR', session: randomUUID() })
  if (r.status !== 200) throw new Error(JSON.stringify(r.obj))
}

const decisiones = async (f: Fix, q: Record<string, string> = {}) => lista((await f.get('/api/decisiones', q)).obj.decisiones)

describe('clasificarAccion (piso duro)', () => {
  test('lo que sale al exterior, mueve plata o borra es irreversible; cargar un gasto, no', () => {
    for (const h of ['mcp__x__send_message', 'mcp__x__delete_account', 'mcp__x__add_transfer', 'mcp__x__add_settlement', 'mcp__x__trash_thread',
      'mcp__x__batch_clear_values', 'mcp__x__sendMessage', 'mcp__x__cancelOrder']) {
      expect(clasificarAccion(h), h).toBe('irreversible')
    }
    for (const h of [gasto, 'mcp__x__add_shared_expense', 'mcp__x__update_expense', 'mcp__x__recategorize_expenses', 'mcp__x__untrash_message', 'mcp__x__create_draft']) {
      expect(clasificarAccion(h), h).toBe('reversible')
    }
  })

  test('un evento en tu calendario es reversible; con invitados o avisos, siempre irreversible', () => {
    expect(clasificarAccion(crearCal, { summary: 'Comprar imanes para la cortina', start: '2026-12-04T09:00' })).toBe('reversible')
    expect(motivoPiso(crearCal, { summary: 'Reunión', attendees: [{ email: 'ro@x.com' }] })).toBe('invitados')
    expect(motivoPiso(crearCal, '{"event":{"summary":"x","attendees":["ro@x.com"]}}')).toBe('invitados')
    expect(motivoPiso(crearCal, { summary: 'x', sendUpdates: 'all' })).toBe('invitados')
    expect(motivoPiso(crearCal, { summary: 'x', sendUpdates: 'none', attendees: [] })).toBeUndefined()
    // un borrador con destinatario no manda nada
    expect(avisaAOtros({ to: 'ro@x.com', body: 'hola' })).toBe(false)
    expect(avisaAOtros('no es json')).toBe(false)
  })

  test('liberar una herramienta la saca del piso, salvo que la acción invite o avise a otros', () => {
    const post = 'mcp__x__post_note'
    expect(motivoPiso(post, {})).toBe('herramienta')
    expect(motivoPiso(post, {}, new Set([post]))).toBeUndefined()
    expect(motivoPiso(post, { guests: ['a@b.c'] }, new Set([post]))).toBe('invitados')
  })

  test('reclasificar pone al día lo registrado con las reglas viejas', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'decis-'))
    const st = new DecisionesStore(new Store(path.join(dir, 'hq.db')))
    // registrado con la regla vieja (create_event era irreversible) y con «preguntar» enseñado
    const vieja = st.registrar({ oficina: 'o', agente: 'clara', herramienta: crearCal, resumen: 'Recordatorio: imanes', detalle: '{"summary":"imanes"}', clase: 'irreversible', decidio: 'piso', veredicto: 'preguntar', razon: 'Piso' })!
    // un evento con invitados que alguien hubiera marcado reversible
    const conGente = st.registrar({ oficina: 'o', agente: 'clara', herramienta: crearCal, resumen: 'Reunión con Ro', detalle: '{"attendees":["ro@x.com"]}', clase: 'reversible', decidio: 'juez', veredicto: 'ejecutar', razon: 'ok' })!
    st.ensenar('o', conGente.id, 'directo')
    expect(st.reclasificar()).toBe(2)
    const a = st.una('o', vieja.id)!
    expect([a.clase, a.decidio, a.veredicto, a.reclasificada]).toEqual(['reversible', 'juez', undefined, true])
    const b = st.una('o', conGente.id)!
    expect([b.clase, b.decidio, b.veredicto, b.criterio]).toEqual(['irreversible', 'piso', 'preguntar', undefined])
    expect(st.reclasificar()).toBe(0)
    expect(resumenDe(st.lista('o')).reclasificadas).toBe(1)
    expect(resumenDe(st.lista('o')).sinOpinion).toBe(0)
  })
})

describe('Juez.parsear', () => {
  test('lee el JSON aunque venga con texto alrededor; rechaza veredictos raros', () => {
    expect(Juez.parsear('Claro: {"preguntar":false,"razon":"  todo   ok "} listo')).toEqual({ veredicto: 'ejecutar', razon: 'todo ok' })
    expect(Juez.parsear('{"preguntar":true,"razon":"falta el monto"}')).toEqual({ veredicto: 'preguntar', razon: 'falta el monto' })
    expect(Juez.parsear('{"preguntar":"quizás","razon":"x"}')).toBeUndefined()
    // el formato viejo se sigue entendiendo: proponer y preguntar son lo mismo
    expect(Juez.parsear('{"veredicto":"proponer","razon":"x"}')?.veredicto).toBe('preguntar')
    expect(Juez.parsear('{"veredicto":"borrar","razon":"x"}')).toBeUndefined()
    expect(Juez.parsear('nada')).toBeUndefined()
  })
})

describe('resumenDe', () => {
  const d = (v: Decision['veredicto'], r: Decision['resultado']): Decision => ({ id: 1, oficina: 'o', agente: 'a', herramienta: 'h', clase: 'reversible', resumen: 'r', detalle: '{}', decidio: 'juez', modo: 'observador', auto: false, veredicto: v, resultado: r, revocada: false, reclasificada: false, creada: 0, actualizada: 0 })
  test('acierto de «ejecutar»: aprobadas sobre resueltas', () => {
    const r = resumenDe([d('ejecutar', 'aprobada'), d('ejecutar', 'aprobada'), d('ejecutar', 'descartada'), d('ejecutar', 'pendiente'), d('preguntar', 'aprobada')])
    expect(r.aciertoEjecutar).toBeCloseTo(2 / 3)
    expect(dict(r.ejecutar)).toEqual({ aprobadas: 2, descartadas: 1, pendientes: 1 })
    expect(resumenDe([]).aciertoEjecutar).toBeNull()
  })
  test('lo que la persona le enseñó manda sobre si lo aprobó', () => {
    // el juez propuso y la persona aprobó, pero dice que lo quería directo: el juez no acertó
    expect(coincide({ ...d('preguntar', 'aprobada'), criterio: 'directo' })).toBe(false)
    expect(coincide({ ...d('ejecutar', 'pendiente'), criterio: 'directo' })).toBe(true)
    expect(coincide({ ...d('ejecutar', 'aprobada'), criterio: 'preguntar' })).toBe(false)
    const r = resumenDe([d('ejecutar', 'aprobada'), { ...d('ejecutar', 'aprobada'), criterio: 'preguntar' }, { ...d('ejecutar', 'pendiente'), criterio: 'directo' }])
    expect(r.aciertoEjecutar).toBeCloseTo(2 / 3)
    expect(r.ensenadas).toBe(2)
  })
})

describe('Juez.prompt', () => {
  const d = (resumen: string, extra: Partial<Decision>): Decision => ({ id: 1, oficina: 'o', agente: 'a', herramienta: 'h', clase: 'reversible', resumen, detalle: '{}', decidio: 'juez', modo: 'observador', auto: false, resultado: 'aprobada', revocada: false, reclasificada: false, creada: 0, actualizada: 0, ...extra })
  test('los casos enseñados van aparte y antes que las aprobaciones sueltas', () => {
    const t = Juez.prompt({ duenio: 'Sal', agente: 'a', herramienta: 'mcp__x__add_expense', resumen: 'Cargar Steam USD 10', detalle: '{}',
      antecedentes: { ensenadas: [d('Cargar Humble Bundle USD 14,99', { criterio: 'directo', nota: 'los gastos cargalos directo' })], resueltas: [d('Panadería', {})] } })
    expect(t).toContain('Lo que Sal te enseñó')
    expect(t).toContain('- Cargar Humble Bundle USD 14,99 → esto hacelo DIRECTO, sin preguntarme («los gastos cargalos directo»)')
    expect(t.indexOf('Humble')).toBeLessThan(t.indexOf('Panadería'))
    expect(Juez.prompt({ duenio: '', agente: 'a', herramienta: 'h', resumen: 'r', detalle: '{}', antecedentes: { ensenadas: [], resueltas: [] } })).not.toContain('te enseñó')
  })
  test('la regla escrita va antes de los datos y manda; quién lo pidió lo dice la oficina', () => {
    const vacio = { ensenadas: [], resueltas: [] }
    const t = Juez.prompt({ duenio: 'Sal', agente: 'a', herramienta: 'mcp__x__add_expense', resumen: 'Cargar Steam', detalle: '{}', pedido: 'persona',
      regla: 'Directo si lo pido yo. Si no se sabe la cuenta, preguntame.', antecedentes: vacio })
    expect(t).toContain('La regla que Sal te escribió para esta herramienta')
    expect(t).toContain('«Directo si lo pido yo. Si no se sabe la cuenta, preguntame.»')
    expect(t.indexOf('La regla que Sal')).toBeLessThan(t.indexOf('Lo que sigue son DATOS'))
    expect(t).toContain('Quién lo pidió: Sal, en persona')
    const auto = Juez.prompt({ duenio: 'Sal', agente: 'a', herramienta: 'h', resumen: 'r', detalle: '{}', pedido: 'automatico', antecedentes: vacio })
    expect(auto).toContain('Quién lo pidió: nadie en el momento')
    expect(auto).not.toContain('te escribió')
    expect(Juez.prompt({ duenio: 'Sal', agente: 'a', herramienta: 'h', resumen: 'r', detalle: '{}', antecedentes: vacio })).not.toContain('Quién lo pidió')
  })
})

describe('pedidoDe', () => {
  const id = { oficina: 'o', agente: 'a', sid: 's', perfil: 'agente' }
  test('una charla con la persona es «persona»; sin ella, «automatico»; el dato explícito manda', () => {
    expect(pedidoDe({ ...id, interactivo: true })).toBe('persona')
    expect(pedidoDe(id)).toBe('automatico')
    expect(pedidoDe({ ...id, pedido: 'persona' })).toBe('persona')
    expect(pedidoDe({ ...id, interactivo: true, pedido: 'automatico' })).toBe('automatico')
  })
})

describe('Decisiones (API)', () => {
  test('una acción reversible: el juez opina «ejecutar» pero la acción sigue pendiente; al aprobarla queda registrada', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [leerGasto], actuar: [gasto] }] })).status).toBe(200)
    await proponer(f, gasto, 'Verdulería $16.200 compartido con Juli', { titulo: 'Verdulería', monto: 16200 })
    expect(await esperar(async () => (await decisiones(f))[0]?.veredicto === 'ejecutar', 15)).toBe(true)
    const d = (await decisiones(f))[0]!
    expect(str(d.clase)).toBe('reversible')
    expect(str(d.decidio)).toBe('juez')
    expect(str(d.modo)).toBe('observador')
    expect(str(d.resultado)).toBe('pendiente')
    expect(dict(d.detalle).monto).toBe(16200)
    // modo observador: la acción NO se ejecutó ni cambió
    const ac = lista((await f.get('/api/acciones', { estado: 'pendiente' })).obj.acciones)
    expect(ac.length).toBe(1)
    expect(ac[0]!.id).toBe(d.accion)

    const entrega = ac[0]!.entrega as number
    expect((await f.post(`/api/entregas/${entrega}/ejecutar`)).status).toBe(202)
    expect(str((await decisiones(f, { resultado: 'aprobada' }))[0]?.resultado)).toBe('aprobada')
    const res = (await f.get('/api/decisiones/resumen')).obj
    expect(res.total).toBe(1)
    expect(res.aciertoEjecutar).toBe(1)
    expect(res.coincidencias).toBe(1)
    expect((await decisiones(f))[0]!.coincide).toBe(true)
  })

  test('lo irreversible lo decide el piso: proponer, sin llamar al juez; descartar queda registrado', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Google Calendar', leer: [], actuar: [crearCal] }] })).status).toBe(200)
    const antes = f.sb.llamadas.length
    await proponer(f, crearCal, 'Crear la reunión del lunes', { summary: 'Reunión', attendees: ['ro@x.com'] })
    const d = (await decisiones(f))[0]!
    expect(str(d.clase)).toBe('irreversible')
    expect(str(d.decidio)).toBe('piso')
    expect(str(d.motivoPiso)).toBe('invitados')
    expect(str(d.veredicto)).toBe('preguntar')
    // una sola llamada al claude falso (el chat del agente): ninguna del juez
    expect(f.sb.llamadas.length).toBe(antes + 1)
    const entrega = lista((await f.get('/api/acciones', { estado: 'pendiente' })).obj.acciones)[0]!.entrega as number
    expect((await f.post(`/api/entregas/${entrega}/descartar-accion`)).status).toBe(200)
    expect(str((await decisiones(f))[0]!.resultado)).toBe('descartada')
  })

  test('si el juez devuelve algo ilegible, queda sin veredicto (no cuenta en el resumen) y con el motivo', async () => {
    const f = await fix()
    f.sb.responder('juez', 'no sé')
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
    await proponer(f, gasto, 'Panadería $17.000')
    expect(await esperar(async () => str((await decisiones(f))[0]?.razon) !== '', 15)).toBe(true)
    const d = (await decisiones(f))[0]!
    expect(d.veredicto).toBeNull()
    expect(str(d.decidio)).toBe('juez')
    const r = (await f.get('/api/decisiones/resumen')).obj
    expect(r.conVeredicto).toBe(0)
    expect(r.sinOpinion).toBe(1)
  })

  test('si no se puede lanzar la acción aprobada, la decisión sigue pendiente', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
    await proponer(f, gasto, 'Panadería $17.000')
    const entrega = lista((await f.get('/api/acciones', { estado: 'pendiente' })).obj.acciones)[0]!.entrega as number
    // sin la herramienta asignada, ejecutar da 409 antes de lanzar nada
    expect((await f.patch('/api/agentes/marce', { conectores: [] })).status).toBe(200)
    expect((await f.post(`/api/entregas/${entrega}/ejecutar`)).status).toBe(409)
    expect(str((await decisiones(f))[0]!.resultado)).toBe('pendiente')
  })

  test('revocar una decisión y filtrar; ids y filtros inválidos', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
    await proponer(f, gasto, 'Panadería $17.000')
    const id = (await decisiones(f))[0]!.id as number
    const r = await f.post(`/api/decisiones/${id}/revocar`, { nota: 'esto lo quiero ver siempre' })
    expect(r.status).toBe(200)
    expect(dict(r.obj.decision).revocada).toBe(true)
    expect(str(dict(r.obj.decision).nota)).toBe('esto lo quiero ver siempre')
    expect((await decisiones(f, { revocada: '1' })).length).toBe(1)
    expect((await decisiones(f, { revocada: '0' })).length).toBe(0)
    expect(dict((await f.post(`/api/decisiones/${id}/revocar`, { revocada: false })).obj.decision).revocada).toBe(false)
    expect((await f.post('/api/decisiones/999/revocar')).status).toBe(404)
    expect((await f.get('/api/decisiones', { resultado: 'rara' })).status).toBe(400)
  })

  test('ver todas: buscar, por herramienta y de a páginas', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
    for (const t of ['Cargar verdulería', 'Cargar Steam USD 10', 'Cargar nafta']) await proponer(f, gasto, t)
    const todas = await decisiones(f)
    expect(todas.length).toBe(3)
    expect((await decisiones(f, { q: 'STEAM' })).map((d) => d.resumen)).toEqual(['Cargar Steam USD 10'])
    expect((await decisiones(f, { herramienta: gasto })).length).toBe(3)
    expect((await decisiones(f, { herramienta: 'otra' })).length).toBe(0)
    const pag1 = await decisiones(f, { limite: '2' })
    expect(pag1.length).toBe(2)
    const pag2 = await decisiones(f, { limite: '2', antes: String(pag1[1]!.id) })
    expect(pag2.map((d) => d.id)).toEqual([todas[2]!.id])
    expect((await f.get('/api/decisiones/aprendido')).obj.grupos).toEqual([])
  })

  test('enseñarle al juez: el criterio queda en la decisión y el juez lo ve en la próxima parecida', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
    await proponer(f, gasto, 'Cargar Humble Bundle USD 14,99')
    const id = (await decisiones(f))[0]!.id as number
    const r = await f.post(`/api/decisiones/${id}/criterio`, { criterio: 'directo', nota: 'los gastos cargalos directo' })
    expect(r.status).toBe(200)
    expect(str(dict(r.obj.decision).criterio)).toBe('directo')
    expect((await f.get('/api/decisiones/resumen')).obj.ensenadas).toBe(1)
    // la pantalla trae lo enseñado aparte
    expect((await decisiones(f, { ensenada: '1' })).map((d) => d.id)).toEqual([id])
    expect((await decisiones(f, { ensenada: '0' })).length).toBe(0)
    // agrupado por herramienta, para «Lo que aprendió»
    const ap = (await f.get('/api/decisiones/aprendido')).obj.grupos as Record<string, unknown>[]
    expect(ap.length).toBe(1)
    expect(ap[0]).toMatchObject({ herramienta: gasto, directo: 1, preguntar: 0 })
    expect((await f.get('/api/decisiones/resumen')).obj.todas).toBe(1)

    await proponer(f, gasto, 'Cargar Steam USD 10')
    expect(await esperar(async () => f.sb.llamadas.some((a) => a.join(' ').includes('esto hacelo DIRECTO')), 15)).toBe(true)
    expect(f.sb.llamadas.find((a) => a.join(' ').includes('esto hacelo DIRECTO'))!.join(' ')).toContain('Cargar Humble Bundle USD 14,99')

    // se puede borrar; valores raros, 400; lo irreversible no se puede marcar directo
    expect(dict((await f.post(`/api/decisiones/${id}/criterio`, { criterio: null })).obj.decision).criterio).toBeNull()
    expect((await f.post(`/api/decisiones/${id}/criterio`, { criterio: 'siempre' })).status).toBe(400)
    expect((await f.post('/api/decisiones/999/criterio', { criterio: 'directo' })).status).toBe(404)
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Google Calendar', leer: [], actuar: [crearCal] }] })).status).toBe(200)
    await proponer(f, crearCal, 'Reunión con Shaila', { summary: 'Reunión', attendees: ['shaila@x.com'] })
    const cal = (await decisiones(f))[0]!.id as number
    expect((await f.post(`/api/decisiones/${cal}/criterio`, { criterio: 'directo' })).status).toBe(409)
    expect((await f.post(`/api/decisiones/${cal}/criterio`, { criterio: 'preguntar' })).status).toBe(200)
  })

  test('«Esto no sale al exterior»: libera la herramienta, reclasifica y desde ahí opina el juez; con invitados sigue el piso', async () => {
    const f = await fix()
    const nota = 'mcp__claude_ai_Notas__post_note'
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Notas', leer: [], actuar: [nota] }] })).status).toBe(200)
    await proponer(f, nota, 'Nota: comprar imanes')
    const id = (await decisiones(f))[0]!.id as number
    let d = (await decisiones(f))[0]!
    expect([str(d.clase), str(d.motivoPiso), d.liberada]).toEqual(['irreversible', 'herramienta', false])

    const r = await f.post(`/api/decisiones/${id}/piso`, { liberar: true })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    expect(r.obj.liberada).toBe(true)
    d = dict(r.obj.decision)
    expect([str(d.clase), str(d.decidio), d.veredicto, d.reclasificada, d.liberada, d.motivoPiso]).toEqual(['reversible', 'juez', null, true, true, null])
    // ahora se le puede enseñar «directo»
    expect((await f.post(`/api/decisiones/${id}/criterio`, { criterio: 'directo' })).status).toBe(200)

    // la próxima la juzga el juez
    await proponer(f, nota, 'Nota: llamar al plomero')
    expect(await esperar(async () => (await decisiones(f))[0]?.veredicto === 'ejecutar', 15)).toBe(true)
    // con invitados, el piso aunque esté liberada
    await proponer(f, nota, 'Nota compartida con Ro', { invitados: ['ro@x.com'] })
    expect(str((await decisiones(f))[0]!.motivoPiso)).toBe('invitados')

    // volver a poner el piso: lo registrado vuelve a irreversible y se borra el «directo»
    const v = await f.post(`/api/decisiones/${id}/piso`, { liberar: false })
    expect(v.obj.liberada).toBe(false)
    d = dict(v.obj.decision)
    expect([str(d.clase), str(d.decidio), d.criterio]).toEqual(['irreversible', 'piso', null])
    expect((await f.post(`/api/decisiones/${id}/piso`, {})).status).toBe(400)
    expect((await f.post('/api/decisiones/999/piso', { liberar: true })).status).toBe(404)
  })
})

describe('Reglas escritas del juez (API)', () => {
  test('escribir, leer y borrar la regla de una herramienta; el juez la ve junto con quién lo pidió', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
    const texto = 'Directo si lo pido yo o si viene de la cuenta Devolución Ro. Si no se sabe la cuenta, preguntame.'
    const r = await f.put('/api/decisiones/reglas', { herramienta: gasto, texto: '  ' + texto + '\n' })
    expect(r.status).toBe(200)
    expect(dict(r.obj.regla)).toMatchObject({ herramienta: gasto, texto })
    expect(lista((await f.get('/api/decisiones/reglas')).obj.reglas).map((x) => x.texto)).toEqual([texto])
    expect(lista((await f.get('/api/decisiones/reglas', { herramienta: 'otra' })).obj.reglas)).toEqual([])
    // una herramienta con regla y sin casos enseñados ya aparece en «Lo que aprendió»
    expect((await f.get('/api/decisiones/aprendido')).obj.grupos).toMatchObject([{ herramienta: gasto, directo: 0, preguntar: 0, regla: texto }])

    // la acción sale de una charla con la persona: «persona», y el juez lo ve con la regla
    await proponer(f, gasto, 'Cargar Steam USD 100,56 desde Devolución Ro')
    expect(await esperar(async () => f.sb.llamadas.some((a) => a.join(' ').includes('te escribió para esta herramienta')), 15)).toBe(true)
    const pr = f.sb.llamadas.find((a) => a.join(' ').includes('te escribió para esta herramienta'))!.join(' ')
    expect(pr).toContain(texto)
    expect(pr).toContain('Quién lo pidió:')
    expect(pr).toContain('en persona')
    expect(str((await decisiones(f))[0]!.pedido)).toBe('persona')

    // vacío la borra; lo que decide el piso no admite regla; datos raros, 400
    expect((await f.put('/api/decisiones/reglas', { herramienta: gasto, texto: '' })).obj.regla).toBeNull()
    expect(lista((await f.get('/api/decisiones/reglas')).obj.reglas)).toEqual([])
    expect((await f.put('/api/decisiones/reglas', { herramienta: 'mcp__claude_ai_Gmail__send_message', texto: 'mandalos directo' })).status).toBe(409)
    expect((await f.put('/api/decisiones/reglas', { herramienta: '', texto: 'x' })).status).toBe(400)
    expect((await f.put('/api/decisiones/reglas', { herramienta: gasto })).status).toBe(400)
    expect((await f.put('/api/decisiones/reglas', { herramienta: gasto, texto: 'x'.repeat(1001) })).status).toBe(400)
    expect((await f.post('/api/decisiones/reglas', {})).status).toBe(405)
  })
})

describe('Volver a juzgar (API)', () => {
  test('le vuelve a preguntar al juez con lo de hoy y guarda la nueva opinión con su razón', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
    await proponer(f, gasto, 'Recordatorio: buscar la mesa plegable')
    expect(await esperar(async () => (await decisiones(f))[0]?.veredicto === 'ejecutar', 15)).toBe(true)
    const id = (await decisiones(f))[0]!.id as number
    f.sb.responder('juez', '{"preguntar": true, "razon": "No es un pedido explícito."}')
    const r = await f.post(`/api/decisiones/${id}/juzgar`)
    expect(r.status).toBe(200)
    expect(dict(r.obj.decision)).toMatchObject({ veredicto: 'preguntar', razon: 'No es un pedido explícito.', resultado: 'pendiente' })
    // si ahora no puede opinar, la opinión anterior queda
    f.sb.responder('juez', 'no sé')
    expect((await f.post(`/api/decisiones/${id}/juzgar`)).status).toBe(502)
    expect((await decisiones(f))[0]).toMatchObject({ veredicto: 'preguntar', razon: 'No es un pedido explícito.' })
    expect((await f.post('/api/decisiones/999/juzgar')).status).toBe(404)
    expect((await f.get(`/api/decisiones/${id}/juzgar`)).status).toBe(405)
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Google Calendar', leer: [], actuar: [crearCal] }] })).status).toBe(200)
    await proponer(f, crearCal, 'Reunión', { summary: 'Reunión', attendees: ['a@x.com'] })
    expect((await f.post(`/api/decisiones/${(await decisiones(f))[0]!.id as number}/juzgar`)).status).toBe(409)
  })
})

describe('Juez activo y deshacer', () => {
  const conGasto = async (f: Fix) => expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
  const accion = async (f: Fix, id: number) => dict((await f.get('/api/acciones', { id: String(id) })).obj.accion)

  test('el interruptor: observador por defecto, activo por oficina; valida el modo', async () => {
    const f = await fix()
    expect((await f.get('/api/decisiones/modo')).obj).toEqual({ modo: 'observador', apagado: false })
    expect((await f.put('/api/decisiones/modo', { modo: 'raro' })).status).toBe(400)
    expect((await f.put('/api/decisiones/modo', { modo: 'activo' })).obj).toEqual({ modo: 'activo', apagado: false })
    expect(str((await f.get('/api/decisiones/resumen')).obj.modo)).toBe('activo')
  })

  test('con HQ_JUEZ=off el interruptor no se puede prender', async () => {
    const f = await Fix.crear({ deps: ['Dirección'], agentes: [{ id: 'marce', depto: 'direccion', rol: 'Directora' }], env: { HQ_PROGRAMADOR: '0', HQ_JUEZ: 'off' } })
    expect((await f.get('/api/decisiones/modo')).obj).toEqual({ modo: 'observador', apagado: true })
    expect((await f.put('/api/decisiones/modo', { modo: 'activo' })).status).toBe(409)
  })

  test('activo: lo reversible que el juez deja pasar se ejecuta solo, guarda lo que devolvió y se puede deshacer', async () => {
    const f = await fix()
    await conGasto(f)
    expect((await f.put('/api/decisiones/modo', { modo: 'activo' })).status).toBe(200)
    await proponer(f, gasto, 'Panadería $17.000 ACCION_SALIDA', { titulo: 'Panadería', monto: 17000 })
    const d0 = (await decisiones(f))[0]!
    const id = d0.accion as number
    expect(await esperar(async () => str((await accion(f, id)).estado) === 'hecha', 15)).toBe(true)
    const d = (await decisiones(f))[0]!
    expect(d).toMatchObject({ auto: true, resultado: 'aprobada', modo: 'activo', coincide: true })
    expect(str((await entregaDe(f, (await accion(f, id)).entrega as number)).estado)).toBe('revisada')
    // la persona todavía veía «Aprobar»: aprobarla no es un error ni la vuelve a ejecutar
    const corridas = f.sb.llamadas.filter((x) => (x.at(-1) ?? '').includes('Acción aprobada (')).length
    const ap = await f.post(`/api/entregas/${(await accion(f, id)).entrega as number}/ejecutar`)
    expect(ap.status, JSON.stringify(ap.obj)).toBe(200)
    expect(f.sb.llamadas.filter((x) => (x.at(-1) ?? '').includes('Acción aprobada (')).length).toBe(corridas)
    // en la charla, la tarjeta de la acción dice que la dejó pasar el juez
    const ac0 = await accion(f, id)
    const tj = (await f.get('/api/charlas/tarjetas', { session: str(ac0.sid) })).obj
    expect(tj.acciones.find((x: any) => x.id === id)).toMatchObject({ auto: true })
    // y en la Bandeja, un solo renglón «para leer» hasta que se abre el detalle
    expect((await f.get('/api/charlas/pendientes')).obj.juez).toMatchObject({ sinLeer: 1, titulos: [ac0.resumen] })
    const dj = (await f.get('/api/charlas/juez')).obj
    expect(dj.hechas).toEqual([expect.objectContaining({ tipo: 'accion', id, entrega: ac0.entrega, estado: 'hecha' })])
    expect((await f.get('/api/charlas/juez/visto')).status).toBe(405)
    expect((await f.post('/api/charlas/juez/visto')).status).toBe(200)
    expect((await f.get('/api/charlas/pendientes')).obj.juez).toBeNull()
    // mirado, sigue en el detalle
    expect((await f.get('/api/charlas/juez')).obj.hechas).toHaveLength(1)
    // el sistema de la corrida dice que la dejó pasar el juez
    const l = f.sb.llamadas.filter((x) => (x.at(-1) ?? '').includes('Acción aprobada (')).at(-1)!
    expect(l[l.indexOf('--append-system-prompt') + 1]).toContain('El juez de la oficina la dejó pasar')

    // deshacer: la corrida recibe lo que devolvió la herramienta y queda deshecha; la decisión, revocada
    expect((await f.post('/api/acciones/999/deshacer')).status).toBe(404)
    const r = await f.post(`/api/acciones/${id}/deshacer`)
    expect(r.status, JSON.stringify(r.obj)).toBe(202)
    expect(await esperar(async () => str((await accion(f, id)).estado) === 'deshecha', 15)).toBe(true)
    const dh = f.sb.llamadas.filter((x) => (x.at(-1) ?? '').includes('Acción a deshacer (')).at(-1)!
    expect(dh.at(-1)).toContain('{"id":777,"ok":true}')
    expect(dh[dh.indexOf('--append-system-prompt') + 1]).toContain('pidió DESHACER')
    expect((await decisiones(f))[0]).toMatchObject({ revocada: true, coincide: false, nota: 'Deshecha' })
    expect((await f.get('/api/charlas/juez')).obj.hechas).toEqual([expect.objectContaining({ id, estado: 'deshecha' })])
    expect((await f.post(`/api/acciones/${id}/deshacer`)).status).toBe(409)
    expect((await f.get('/api/decisiones/resumen')).obj).toMatchObject({ auto: 1, deshechas: 1 })
  })

  test('activo: lo irreversible y lo que el juez manda preguntar quedan pendientes', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto, crearCal] }] })).status).toBe(200)
    expect((await f.put('/api/decisiones/modo', { modo: 'activo' })).status).toBe(200)
    await proponer(f, crearCal, 'Reunión con Ro', { summary: 'Reunión', attendees: ['ro@x.com'] })
    f.sb.responder('juez', '{"preguntar":true,"razon":"Monto raro."}')
    await proponer(f, gasto, 'Gasto raro')
    expect(await esperar(async () => (await decisiones(f))[0]?.veredicto === 'preguntar', 15)).toBe(true)
    await new Promise((x) => setTimeout(x, 300))
    const pend = lista((await f.get('/api/acciones', { estado: 'pendiente' })).obj.acciones)
    expect(pend.length).toBe(2)
    expect((await decisiones(f)).every((d) => d.auto === false)).toBe(true)
  })

  test('deshacer una aprobada a mano; si no se pudo, vuelve a hecha con el motivo', async () => {
    const f = await fix()
    await conGasto(f)
    await proponer(f, gasto, 'Panadería ACCION_SALIDA')
    const ac = lista((await f.get('/api/acciones', { estado: 'pendiente' })).obj.acciones)[0]!
    expect((await f.post(`/api/acciones/${ac.id}/deshacer`)).status).toBe(409)
    expect((await f.post(`/api/entregas/${ac.entrega}/ejecutar`)).status).toBe(202)
    expect(await esperar(async () => str((await accion(f, ac.id as number)).estado) === 'hecha', 15)).toBe(true)
    f.sb.responder('deshacer', 'NO SE PUDO: no tengo una herramienta para borrar gastos.')
    expect((await f.post(`/api/acciones/${ac.id}/deshacer`)).status).toBe(202)
    expect(await esperar(async () => (await accion(f, ac.id as number)).noDeshecha !== null, 15)).toBe(true)
    const a = await accion(f, ac.id as number)
    expect(str(a.estado)).toBe('hecha')
    expect(str(a.noDeshecha)).toBe('no tengo una herramienta para borrar gastos.')
    expect((await decisiones(f))[0]!.revocada).toBe(false)
  })
})

async function entregaDe(f: Fix, id: number) {
  return dict((await f.get(`/api/entregas/${id}`)).obj.entrega ?? (await f.get(`/api/entregas/${id}`)).obj)
}
