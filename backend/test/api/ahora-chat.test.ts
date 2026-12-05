// La fecha y la hora van delante del mensaje que recibe el agente en el chat (así no las averigua con una herramienta),
// pero no quedan en la charla guardada ni en las instrucciones (que cambiarían a cada minuto y romperían la caché).
import { describe, expect, test } from 'vitest'
import { Sandbox, U, chat, historial, msgs } from '../support/sandbox.js'

describe('Fecha y hora en el chat', () => {
  test('el agente recibe «[Ahora es …]» antes del mensaje; la charla guarda solo lo que escribió la persona', async () => {
    const sb = new Sandbox()
    const b = await sb.backend()
    const r = await chat(b, { message: 'qué tengo hoy' })
    expect(r.status).toBe(200)
    const l = sb.llamadasCrudas.at(-1)!
    const anio = String(new Date().getFullYear())
    expect(l.at(-1)).toMatch(new RegExp(`^\\[Ahora es [^\\n]*${anio}, [^\\n]*\\]\\n\\nqué tengo hoy$`))
    const sis = l[l.indexOf('--append-system-prompt') + 1] ?? ''
    expect(sis).not.toContain('Ahora es')
    expect(msgs(await historial(b, { session: U.a }))[0]?.t).toBe('qué tengo hoy')
  })
})
