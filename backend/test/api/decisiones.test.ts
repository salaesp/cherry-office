// Registro de decisiones y juez en modo observador (decisiones.ts): cada propuesta de acción deja una fila; lo irreversible
// lo decide el piso duro (sin consultar al modelo); lo reversible lo mira el juez, que NO cambia nada: la acción sigue
// pendiente hasta que la persona la aprueba o la descarta.
import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { Fix, chat, dict, esperar, lista, str, type Obj } from '../support/sandbox.js'
import { Juez, clasificarAccion, coincide, resumenDe, type Decision } from '../../src/decisiones.js'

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
    for (const h of [crearCal, 'mcp__x__send_message', 'mcp__x__delete_account', 'mcp__x__add_transfer', 'mcp__x__add_settlement', 'mcp__x__trash_thread',
      'mcp__x__batch_clear_values', 'mcp__x__sendMessage', 'mcp__x__cancelOrder']) {
      expect(clasificarAccion(h), h).toBe('irreversible')
    }
    for (const h of [gasto, 'mcp__x__add_shared_expense', 'mcp__x__update_expense', 'mcp__x__recategorize_expenses', 'mcp__x__untrash_message', 'mcp__x__create_draft']) {
      expect(clasificarAccion(h), h).toBe('reversible')
    }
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
  const d = (v: Decision['veredicto'], r: Decision['resultado']): Decision => ({ id: 1, oficina: 'o', agente: 'a', herramienta: 'h', clase: 'reversible', resumen: 'r', detalle: '{}', decidio: 'juez', modo: 'observador', veredicto: v, resultado: r, revocada: false, creada: 0, actualizada: 0 })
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
  const d = (resumen: string, extra: Partial<Decision>): Decision => ({ id: 1, oficina: 'o', agente: 'a', herramienta: 'h', clase: 'reversible', resumen, detalle: '{}', decidio: 'juez', modo: 'observador', resultado: 'aprobada', revocada: false, creada: 0, actualizada: 0, ...extra })
  test('los casos enseñados van aparte y antes que las aprobaciones sueltas', () => {
    const t = Juez.prompt({ duenio: 'Sal', agente: 'a', herramienta: 'mcp__x__add_expense', resumen: 'Cargar Steam USD 10', detalle: '{}',
      antecedentes: { ensenadas: [d('Cargar Humble Bundle USD 14,99', { criterio: 'directo', nota: 'los gastos cargalos directo' })], resueltas: [d('Panadería', {})] } })
    expect(t).toContain('Lo que Sal te enseñó')
    expect(t).toContain('- Cargar Humble Bundle USD 14,99 → esto hacelo DIRECTO, sin preguntarme («los gastos cargalos directo»)')
    expect(t.indexOf('Humble')).toBeLessThan(t.indexOf('Panadería'))
    expect(Juez.prompt({ duenio: '', agente: 'a', herramienta: 'h', resumen: 'r', detalle: '{}', antecedentes: { ensenadas: [], resueltas: [] } })).not.toContain('te enseñó')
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
    await proponer(f, crearCal, 'Crear la reunión del lunes')
    const d = (await decisiones(f))[0]!
    expect(str(d.clase)).toBe('irreversible')
    expect(str(d.decidio)).toBe('piso')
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

  test('enseñarle al juez: el criterio queda en la decisión y el juez lo ve en la próxima parecida', async () => {
    const f = await fix()
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Gastienzos', leer: [], actuar: [gasto] }] })).status).toBe(200)
    await proponer(f, gasto, 'Cargar Humble Bundle USD 14,99')
    const id = (await decisiones(f))[0]!.id as number
    const r = await f.post(`/api/decisiones/${id}/criterio`, { criterio: 'directo', nota: 'los gastos cargalos directo' })
    expect(r.status).toBe(200)
    expect(str(dict(r.obj.decision).criterio)).toBe('directo')
    expect((await f.get('/api/decisiones/resumen')).obj.ensenadas).toBe(1)

    await proponer(f, gasto, 'Cargar Steam USD 10')
    expect(await esperar(async () => f.sb.llamadas.some((a) => a.join(' ').includes('esto hacelo DIRECTO')), 15)).toBe(true)
    expect(f.sb.llamadas.find((a) => a.join(' ').includes('esto hacelo DIRECTO'))!.join(' ')).toContain('Cargar Humble Bundle USD 14,99')

    // se puede borrar; valores raros, 400; lo irreversible no se puede marcar directo
    expect(dict((await f.post(`/api/decisiones/${id}/criterio`, { criterio: null })).obj.decision).criterio).toBeNull()
    expect((await f.post(`/api/decisiones/${id}/criterio`, { criterio: 'siempre' })).status).toBe(400)
    expect((await f.post('/api/decisiones/999/criterio', { criterio: 'directo' })).status).toBe(404)
    expect((await f.patch('/api/agentes/marce', { conectores: [{ servidor: 'Google Calendar', leer: [], actuar: [crearCal] }] })).status).toBe(200)
    await proponer(f, crearCal, 'Recordatorio: escribirle a Shaila')
    const cal = (await decisiones(f))[0]!.id as number
    expect((await f.post(`/api/decisiones/${cal}/criterio`, { criterio: 'directo' })).status).toBe(409)
    expect((await f.post(`/api/decisiones/${cal}/criterio`, { criterio: 'preguntar' })).status).toBe(200)
  })
})
