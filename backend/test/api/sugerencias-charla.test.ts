// «Qué hacer después» de punta a punta: la línea que cierra la respuesta del agente va aparte y no queda en la charla.
import { expect, test } from 'vitest'
import { Sandbox, U, chat, historial } from '../support/sandbox.js'

test('la línea [[siguiente: …]] sale de la respuesta y de lo guardado, y viaja como sugerencias', async () => {
  const sb = new Sandbox()
  const b = await sb.backend()
  const r = await chat(b, { message: 'FAKE_SIGUE armame un plan' })
  expect(r.status).toBe(200)
  expect(r.obj.reply).toBe('Este es el plan.')
  expect(r.obj.sugerencias).toEqual(['Guardarlo como documento', 'Armar las tareas'])
  // el agente recibió la instrucción de cerrar con esa línea
  expect(sb.llamadas[0]!.join(' ')).toContain('[[siguiente:')
  // lo guardado no la trae, y el historial devuelve las sugerencias mientras sea la última respuesta
  const h = await historial(b, { session: U.a })
  expect(h.obj.msgs.at(-1)).toEqual({ r: 'a', t: 'Este es el plan.' })
  expect(h.obj.sugerencias).toEqual(['Guardarlo como documento', 'Armar las tareas'])
  // si la charla sigue, las anteriores se van
  await chat(b, { message: 'gracias' })
  const h2 = await historial(b, { session: U.a })
  expect(h2.obj.sugerencias).toBeUndefined()
})

test('en modo conversación (voz: true) el agente recibe la instrucción de hablar; sin eso, no', async () => {
  const sb = new Sandbox()
  const b = await sb.backend()
  await chat(b, { message: 'hola', voz: true })
  expect(sb.llamadas[0]!.join(' ')).toContain('Esta charla es por voz')
  await chat(b, { message: 'chau' })
  expect(sb.llamadas[1]!.join(' ')).not.toContain('Esta charla es por voz')
})
