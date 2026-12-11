// Una tarea programada que necesita datos de la persona le deja una pregunta (delegar.ts, `preguntar` en una corrida):
// le llega a la Bandeja en vez de una entrega, se contesta en la charla de la corrida (que sigue) y, si no contesta, la
// corrida siguiente de la misma tarea la vence. Sin red: el claude falso hace las llamadas MCP que se le dejan.
import { onTestFinished, describe, expect, test } from 'vitest'
import { herramientasDelegar } from '../../src/delegar.js'
import { programadorDe } from '../../src/programador.js'
import { Sandbox, esperar } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const puntos = '¿Cómo estuvo el resto del día (0-10)?\n  ¿Qué entrenaste?  \n\n¿Algo distinto?'

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  onTestFinished(() => b.shutdown())
  const carpeta = await oficina(b, ['marce', 'nico', { id: 'coordi', permisos: ['coordinador'] }])
  const prog = programadorDe(b.servicios)!
  const nueva = async (consigna: string) => {
    const r = await llamar(b, 'POST', '/api/tareas', { agente: 'marce', nombre: 'Traqueo', consigna, dias: [1, 2, 3, 4, 5, 6, 7], hora: '20:00', zona: 'America/Argentina/Buenos_Aires' })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    return String(r.obj.tarea.id)
  }
  const correr = async (id: string) => {
    const n = prog.ejecuciones.lista(carpeta, id).length + 1
    expect((await llamar(b, 'POST', `/api/tareas/${id}/correr`)).status).toBe(202)
    expect(await esperar(() => prog.ejecuciones.lista(carpeta, id).length >= n && !prog.estaCorriendo(carpeta, id), 15)).toBe(true)
    return prog.ejecuciones.lista(carpeta, id)[0]!
  }
  const pendientes = async () => (await llamar(b, 'GET', '/api/charlas/pendientes')).obj.tarjetas as Record<string, any>[]
  const tarjetas = async (session: string) => (await llamar(b, 'GET', '/api/charlas/tarjetas', undefined, { session })).obj.tarjetas as Record<string, any>[]
  const entregas = async () => (await llamar(b, 'GET', '/api/entregas')).obj.entregas as Record<string, any>[]
  return { sb, b, carpeta, prog, nueva, correr, pendientes, tarjetas, entregas }
}

describe('una tarea le pregunta a la persona', () => {
  test('la pregunta llega a la Bandeja en vez de la entrega, con sus renglones y la charla de la corrida', async () => {
    const x = await preparar()
    x.sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: puntos } }])
    const id = await x.nueva('MCP_LLAMAR RESPONDER: Te dejé las preguntas del traqueo.')
    const ej = await x.correr(id)
    expect(ej.estado).toBe('ok')
    expect((x.sb.salidasMCP('marce') as any[])[0].result.isError).toBeFalsy()
    const [t] = await x.pendientes()
    expect(t).toMatchObject({ tipo: 'pregunta', estado: 'abierta', agente: 'marce', session: ej.sid, tarea: id,
      texto: '¿Cómo estuvo el resto del día (0-10)?\n¿Qué entrenaste?\n¿Algo distinto?' })
    expect(await x.entregas()).toEqual([])
    expect((await llamar(x.b, 'GET', '/api/actividad')).obj.teEsperan).toBe(1)
  })

  test('contestar en la charla de la corrida la cierra y el agente sigue esa conversación', async () => {
    const x = await preparar()
    x.sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: puntos } }])
    const id = await x.nueva('MCP_LLAMAR RESPONDER: Te dejé las preguntas.')
    const ej = await x.correr(id)
    const antes = x.sb.llamadas.length
    const r = await llamar(x.b, 'POST', '/api/chat', { agent: 'marce', session: ej.sid, message: 'Todo el día 3, entrené piernas, manejé 2 horas' })
    expect(r.status).toBe(200)
    // retoma la misma sesión de claude (la de la corrida)
    expect(Sandbox.valor(x.sb.llamadas[antes]!, '--resume')).toBe(ej.sid)
    expect((await x.tarjetas(ej.sid))[0]).toMatchObject({ tipo: 'pregunta', estado: 'respondida' })
    expect(await x.pendientes()).toEqual([])
  })

  test('una por corrida; la corrida siguiente vence la que nadie contestó', async () => {
    const x = await preparar()
    x.sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: 'a' } }, { name: 'preguntar', arguments: { texto: 'b' } }])
    const id = await x.nueva('MCP_LLAMAR RESPONDER: Listo.')
    const primera = await x.correr(id)
    expect((x.sb.salidasMCP('marce') as any[])[1].result.isError).toBe(true)
    expect(await x.tarjetas(primera.sid)).toHaveLength(1)
    // la segunda no pregunta: deja su entrega y la de ayer queda sin respuesta
    x.sb.llamadasMCP('marce', [])
    await x.correr(id)
    expect((await x.tarjetas(primera.sid))[0]?.estado).toBe('vencida')
    expect(await x.pendientes()).toEqual([])
    expect((await x.entregas()).map((e) => e.ref)).toEqual([id])
  })

  test('las herramientas: la corrida de una tarea pregunta (sin delegar); fuera de la corrida o en un flujo, no', async () => {
    const x = await preparar()
    const s = x.b.servicios
    // se mira mientras corre: la identidad del token de la corrida
    const id = await x.nueva('RESPONDER: Listo.')
    const act = x.b.oficinas.activa()!
    const def = act.oficina.agentes.find((a) => a.id === 'marce')!
    const t = act.oficina.tareas!.find((tt) => tt.id === id)!
    const ej = await x.prog.correrAhora(act, t, def)
    const identidad = { oficina: x.carpeta, agente: 'marce', sid: ej.sid, perfil: 'agente', interactivo: false }
    expect(herramientasDelegar(s, 'tk', identidad)?.definiciones.map((d) => d.name)).toEqual(['preguntar'])
    expect(herramientasDelegar(s, 'tk', { ...identidad, agente: 'nico' } as any)).toBeUndefined()
    expect(herramientasDelegar(s, 'tk', { ...identidad, interactivo: true } as any)).toBeUndefined()
    await esperar(() => !x.prog.estaCorriendo(x.carpeta, id), 15)
    // terminada la corrida, ya no
    expect(herramientasDelegar(s, 'tk', identidad)).toBeUndefined()
    // un paso de flujo no pregunta así
    const f = await x.prog.encargarLibre(act, def, { id: 'flujo:9:0:1', nombre: 'Paso', consigna: 'RESPONDER: ok' })
    expect(herramientasDelegar(s, 'tk', { ...identidad, sid: f.sid } as any)).toBeUndefined()
    await esperar(() => !x.prog.estaCorriendo(x.carpeta, 'flujo:9:0:1'), 15)
  })
})

describe('el reporte de la secretaría le pregunta a la persona', () => {
  /** Corre un reporte (`secretaria:r<n>`) de marce como encargo libre y espera a que termine. */
  async function reporte(x: Awaited<ReturnType<typeof preparar>>, n: number, consigna: string) {
    const act = x.b.oficinas.activa()!
    const def = act.oficina.agentes.find((a) => a.id === 'marce')!
    const id = `secretaria:r${n}`
    const ej = await x.prog.encargarLibre(act, def, { id, nombre: 'Reporte de la secretaría', consigna })
    expect(await esperar(() => !x.prog.estaCorriendo(x.carpeta, id), 15)).toBe(true)
    return { id, ej: x.prog.ejecuciones.una(ej.id)! }
  }

  test('tiene preguntar; la pregunta queda abierta y el reporte se entrega igual; el siguiente reporte la vence', async () => {
    const x = await preparar()
    const s = x.b.servicios
    x.sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: '¿Ya tiene fecha el turno siguiente?', opciones: [{ texto: 'Sí' }, { texto: 'Todavía no' }] } }])
    const r1 = await reporte(x, 1, 'MCP_LLAMAR RESPONDER: Tramo tranquilo.')
    const salida = (x.sb.salidasMCP('marce') as any[])[0].result
    expect(salida.isError).toBeFalsy()
    expect(JSON.stringify(salida)).toContain('terminá el reporte completo')
    expect((await x.tarjetas(r1.ej.sid))[0]).toMatchObject({ tipo: 'pregunta', estado: 'abierta', tarea: r1.id })
    expect((await x.entregas()).map((e) => e.ref)).toEqual([r1.id])
    // el reporte siguiente no pregunta: la del anterior queda sin respuesta
    x.sb.llamadasMCP('marce', [])
    await reporte(x, 2, 'RESPONDER: Otro tramo.')
    expect((await x.tarjetas(r1.ej.sid))[0]?.estado).toBe('vencida')
    // las revisiones de la secretaría (`secretaria:<n>`) siguen sin preguntar: solo pueden proponer pasarle algo a un colega
    const act = x.b.oficinas.activa()!
    const def = act.oficina.agentes.find((a) => a.id === 'marce')!
    const rev = await x.prog.encargarLibre(act, def, { id: 'secretaria:7', nombre: 'Revisión', consigna: 'RESPONDER: ok' })
    const enRev = herramientasDelegar(s, 'tk', { oficina: x.carpeta, agente: 'marce', sid: rev.sid, perfil: 'agente', interactivo: false } as any)
    expect(enRev?.definiciones.map((d) => d.name)).toEqual(['delegar'])
    expect(String(enRev?.definiciones[0]?.description)).toContain('Propone pasarle')
    await esperar(() => !x.prog.estaCorriendo(x.carpeta, 'secretaria:7'), 15)
  })
})
