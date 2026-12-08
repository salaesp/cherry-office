// «Lo que hicieron» (hechos.ts, issue #48): lo que los agentes ejecutaron, con el permiso y si salió bien. De entrada solo
// lo de afuera (comandos, secretos, conectores que actúan); las lecturas y los archivos con ver=todo.
import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { Fix, chat, lista } from '../support/sandbox.js'
import { clasificar, conectorDe, secretoDe, titular } from '../../src/hechos.js'
import { parsearEvento } from '../../src/stream.js'

describe('clasificar', () => {
  test('comandos y secretos son de afuera; leer un conector es lectura, salvo en una acción aprobada', () => {
    expect(clasificar('Bash', 'chat')).toEqual({ clase: 'afuera', permiso: 'comandos' })
    expect(clasificar('mcp__hq__api', 'tarea')).toEqual({ clase: 'afuera', permiso: 'secreto' })
    expect(clasificar('mcp__hq__delegar', 'chat')).toEqual({ clase: 'afuera', permiso: 'oficina' })
    expect(clasificar('mcp__claude_ai_Gastienzos__list_cards', 'chat')).toEqual({ clase: 'lectura', permiso: 'conector' })
    expect(clasificar('mcp__claude_ai_Gastienzos__add_expense', 'accion')).toEqual({ clase: 'afuera', permiso: 'aprobada' })
    expect(clasificar('mcp__context7__query', 'chat')).toEqual({ clase: 'afuera', permiso: 'mcp' })
    expect(clasificar('Write', 'chat')).toEqual({ clase: 'archivo', permiso: 'escritura' })
    for (const h of ['Read', 'Grep', 'Glob', 'Task', 'mcp__hq__anotar', 'mcp__hq__proponer_accion']) expect(clasificar(h, 'chat'), h).toBeUndefined()
  })

  test('títulos en castellano, sin secretos', () => {
    expect(titular('Bash', 'Trae los clientes')).toBe('Ejecutó un comando: trae los clientes')
    expect(titular('mcp__hq__api', 'clientes · GET /v1/clientes')).toBe('Llamó a una API: GET /v1/clientes')
    expect(titular('mcp__hq__delegar', 'martin · Anotar los gastos')).toBe('Le pasó a martin «Anotar los gastos»')
    expect(titular('mcp__claude_ai_Google_Calendar__list_events')).toBe('Google Calendar › list_events')
    expect(titular('mcp__claude_ai_Gastienzos__add_expense', undefined, 'Cargar Verdulería $12.000')).toBe('Cargar Verdulería $12.000')
    expect(conectorDe('mcp__claude_ai_Gastienzos__x')).toBe('Gastienzos')
    expect(secretoDe('Bash', undefined, 'curl -H "{{secreto.clientes.clave}}"')).toBe('clientes.clave')
    expect(secretoDe('mcp__hq__api', 'cloudflare · GET /zones')).toBe('cloudflare')
  })

  test('el parser trae el id de la herramienta y, del resultado, el motivo si falló o el comienzo de lo que devolvió', () => {
    const [u] = parsearEvento(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Bash', input: { command: 'ls' } }] } }))
    expect(u).toMatchObject({ tipo: 'herramienta', id: 'a1' })
    const r = (is_error: boolean, content: unknown) => parsearEvento(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a1', is_error, content }] } }))
    expect(r(false, 'lo que devolvió')).toEqual([{ tipo: 'herramientaFin', id: 'a1', error: false, salida: 'lo que devolvió' }])
    expect(r(false, [{ type: 'text', text: '{"id":7}' }])).toEqual([{ tipo: 'herramientaFin', id: 'a1', error: false, salida: '{"id":7}' }])
    expect(r(false, '')).toEqual([{ tipo: 'herramientaFin', id: 'a1', error: false }])
    expect(String((r(false, 'x'.repeat(5000))[0] as { salida: string }).salida).length).toBe(2000)
    expect(r(true, '<tool_use_error>Exit code 1</tool_use_error>\nresto')).toEqual([{ tipo: 'herramientaFin', id: 'a1', error: true, motivo: 'Exit code 1' }])
  })
})

describe('/api/hechos', () => {
  const fix = () => Fix.crear({ deps: ['Dirección'], agentes: [{ id: 'marce', depto: 'direccion', rol: 'Directora' }], env: { HQ_PROGRAMADOR: '0' } })

  test('anota lo que hizo en un chat, con el resultado; de entrada solo lo de afuera', async () => {
    const f = await fix()
    const r = await chat(f.b, { agent: 'marce', message: 'HECHOS', session: randomUUID() })
    expect(r.status).toBe(200)

    const afuera = lista((await f.get('/api/hechos')).obj.hechos)
    expect(afuera).toHaveLength(1)
    expect(afuera[0]).toMatchObject({ agente: 'marce', origen: 'chat', herramienta: 'Bash', clase: 'afuera', permiso: 'comandos',
      titulo: 'Ejecutó un comando: trae los clientes', estado: 'error', motivo: 'Error: 401 no autorizado', secreto: 'clientes.clave' })
    expect(typeof afuera[0]!.sid).toBe('string')

    const todo = lista((await f.get('/api/hechos', { ver: 'todo' })).obj.hechos)
    expect(todo.map((h) => h.herramienta)).toEqual(['Write', 'mcp__claude_ai_Gastienzos__list_cards', 'Bash'])
    expect(todo.slice(0, 2).every((h) => h.estado === 'ok')).toBe(true)

    expect(lista((await f.get('/api/hechos', { ver: 'errores' })).obj.hechos)).toHaveLength(1)
    expect(lista((await f.get('/api/hechos', { agente: 'otro' })).obj.hechos)).toHaveLength(0)
    expect((await f.get('/api/hechos/resumen')).obj).toEqual({ hoy: 1, fallaron: 1 })
    expect((await f.get('/api/hechos/resumen', { agente: 'otro' })).obj).toEqual({ hoy: 0, fallaron: 0 })
    expect((await f.get('/api/hechos', { dias: '3' })).status).toBe(400)
  })
})
