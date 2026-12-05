// La llamada en vivo con GPT-Live: los pedidos van a la charla desde la oficina, que devuelve avances y resultado.
import { afterEach, describe, expect, test } from 'vitest'
import { frasesVoz, pasoEnCurso, TiemposLlamada } from '../../src/voz-llamada.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'
import { Sandbox } from '../support/sandbox.js'

const original = { ...TiemposLlamada }
afterEach(() => { Object.assign(TiemposLlamada, original) })

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  await oficina(b, ['clara'])
  return { sb, b }
}

/** Junta lo que manda la llamada hasta que aparece un mensaje que cumple `hasta`. */
async function juntar(b: Awaited<ReturnType<typeof preparar>>['b'], llamada: string, hasta: (m: Record<string, any>) => boolean) {
  const todos: Record<string, any>[] = []
  let desde = 0
  for (let i = 0; i < 40; i++) {
    const r = await llamar(b, 'GET', '/api/voz/llamada/esperar', undefined, { llamada, desde: String(desde), ms: '5000' })
    expect(r.status).toBe(200)
    todos.push(...r.obj.mensajes)
    desde = r.obj.ultimo
    if (todos.some(hasta)) return todos
  }
  throw new Error('no llegó: ' + JSON.stringify(todos))
}

describe('llamada en vivo: lo que hace la oficina', () => {
  test('frases para decir y pasos dichos como lo que está haciendo', () => {
    expect(frasesVoz('## Hola\n- **uno** y [dos](http://x).\n```\ncodigo\n```')).toEqual(['Hola uno y dos.'])
    expect(pasoEnCurso({ t: 'herramienta', nombre: 'Read', objetivo: '/x/conocimiento/oficina.md' })).toBe('Leyendo oficina.md')
    expect(pasoEnCurso({ t: 'herramienta', nombre: 'mcp__claude_ai_Gmail__search_threads', objetivo: 'facturas' })).toBe('Usando Gmail: search threads facturas')
    expect(pasoEnCurso({ t: 'texto', c: 'x' })).toBe('')
  })

  test('pedidos mal armados, y esperar una llamada que no existe', async () => {
    const { b } = await preparar()
    expect((await llamar(b, 'POST', '/api/voz/llamada/pedido', { llamada: 'x', agente: 'clara', delegacion: 'd1', pedido: 'hola' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/voz/llamada/pedido', { llamada: 'llamada-1', agente: 'clara', delegacion: 'd1', pedido: '  ' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/voz/llamada/pedido', { llamada: 'llamada-1', agente: 'clara', delegacion: 'd1', pedido: 'hola', session: 'no' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/voz/llamada/pedido', { llamada: 'llamada-1', agente: 'nadie', delegacion: 'd1', pedido: 'hola' })).status).toBe(404)
    expect((await llamar(b, 'GET', '/api/voz/llamada/esperar', undefined, { llamada: 'llamada-9', ms: '0' })).status).toBe(404)
    expect((await llamar(b, 'GET', '/api/voz/llamada/pedido')).status).toBe(405)
  })

  test('el pedido va a la charla como nota de voz y vuelve el resultado para decir', async () => {
    const { b } = await preparar()
    const r = await llamar(b, 'POST', '/api/voz/llamada/pedido', { llamada: 'llamada-1', agente: 'clara', delegacion: 'd1', pedido: 'RESPONDER: **Listo**, anoté el café.' })
    expect(r.status).toBe(200)
    const sid = r.obj.session as string
    const ms = await juntar(b, 'llamada-1', (m) => m.fin === true)
    expect(ms.find((m) => m.fin)).toMatchObject({ delegacion: 'd1', tipo: 'decir', texto: 'Terminé. Resultado: Listo, anoté el café.' })
    expect(b.servicios.store.agenteDe(sid)).toBe('clara')
    expect(b.servicios.store.mensajes(sid)[0]!.t).toBe('(nota de voz) RESPONDER: **Listo**, anoté el café.')
    // el segundo pedido de la misma llamada va a la misma charla
    const r2 = await llamar(b, 'POST', '/api/voz/llamada/pedido', { llamada: 'llamada-1', delegacion: 'd2', pedido: 'RESPONDER: otra' })
    expect(r2.obj.session).toBe(sid)
    const ms2 = await juntar(b, 'llamada-1', (m) => m.fin === true && m.delegacion === 'd2')
    expect(ms2.find((m) => m.delegacion === 'd2')).toMatchObject({ texto: 'Terminé. Resultado: otra' })
  })

  test('mientras trabaja cuenta por dónde va (en silencio y, si tarda, en voz alta); colgar corta la espera', async () => {
    Object.assign(TiemposLlamada, { primerAviso: 0, avisoCada: 60_000, sondeo: 40 })
    const { sb, b } = await preparar()
    await llamar(b, 'POST', '/api/voz/llamada/pedido', { llamada: 'llamada-2', agente: 'clara', delegacion: 'd1', pedido: 'STREAM PAUSA' })
    const ms = await juntar(b, 'llamada-2', (m) => m.avance === true)
    expect(ms.find((m) => m.tipo === 'saber')!.texto).toMatch(/^Todavía trabajando en el pedido\. Ahora: .*Voy a mirar el plan\./)
    expect(ms.some((m) => m.tipo === 'saber' && /Leyendo oficina\.md/.test(m.texto))).toBe(true)
    expect(ms.find((m) => m.avance)).toMatchObject({ tipo: 'decir', texto: expect.stringMatching(/^Sigo con eso, todavía no terminé\./) })
    sb.abrirPuerta()
    const fin = await juntar(b, 'llamada-2', (m) => m.fin === true)
    expect(fin.find((m) => m.fin)!.texto).toBe('Terminé. Resultado: stream clara')
    // colgar: un esperar abierto vuelve con 404 y la llamada se olvida
    const abierto = llamar(b, 'GET', '/api/voz/llamada/esperar', undefined, { llamada: 'llamada-2', desde: '999', ms: '5000' })
    await new Promise((r) => setTimeout(r, 30))
    expect((await llamar(b, 'POST', '/api/voz/llamada/colgar', { llamada: 'llamada-2' })).status).toBe(200)
    expect((await abierto).status).toBe(404)
    expect((await llamar(b, 'GET', '/api/voz/llamada/esperar', undefined, { llamada: 'llamada-2', ms: '0' })).status).toBe(404)
  })
})
