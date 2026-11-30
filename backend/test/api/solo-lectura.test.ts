// HQ_SOLO_LECTURA=1: ningún agente escribe ni corre comandos (para pruebas como la calibración del consumo en una copia).
import { describe, expect, test } from 'vitest'
import { Fix, Sandbox } from '../support/sandbox.js'

const U1 = '11111111-1111-4111-8111-111111111111'
const fix = (env: Record<string, string>) => Fix.crear({ deps: ['Dirección'], agentes: [{ id: 'sofia', depto: 'direccion', rol: 'Directora' }], env: { HQ_PROGRAMADOR: '0', ...env } })
/** Las herramientas vedadas (`--disallowedTools`) de la última corrida de sofia. */
const vedadas = (f: Fix) => {
  const a = f.sb.llamadas.filter((x) => Sandbox.valor(x, '--agent') === 'sofia').at(-1)!
  const i = a.indexOf('--disallowedTools')
  if (i < 0) return []
  const out: string[] = []
  for (let j = i + 1; j < a.length && !a[j]!.startsWith('--'); j++) out.push(a[j]!)
  return out
}

describe('Solo lectura', () => {
  test('con HQ_SOLO_LECTURA=1 se vedan Edit, Write, NotebookEdit y Bash', async () => {
    const f = await fix({ HQ_SOLO_LECTURA: '1' })
    expect((await f.post('/api/chat', { agent: 'sofia', session: U1, message: 'hola' })).status).toBe(200)
    expect(vedadas(f)).toEqual(expect.arrayContaining(['Edit', 'Write', 'NotebookEdit', 'Bash']))
  })

  test('sin la variable no se vetan (el comportamiento de siempre)', async () => {
    const f = await fix({})
    expect((await f.post('/api/chat', { agent: 'sofia', session: U1, message: 'hola' })).status).toBe(200)
    const v = vedadas(f)
    for (const h of ['Edit', 'Write', 'NotebookEdit']) expect(v).not.toContain(h)
  })
})
