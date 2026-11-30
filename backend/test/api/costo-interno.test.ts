// Las corridas internas que no pasan por un agente (el sondeo de skills, `/context`) también quedan en la tabla `costos`,
// para que el desglose de consumo de la oficina no las deje afuera.
import { describe, expect, test } from 'vitest'
import { Fix } from '../support/sandbox.js'

const fix = () => Fix.crear({ deps: ['Dirección'], agentes: [{ id: 'sofia', depto: 'direccion', rol: 'Directora' }], env: { HQ_PROGRAMADOR: '0' } })
const origenes = async (f: Fix) => (await f.get('/api/costos')).obj.origenes as Record<string, number>

describe('Costo de las corridas internas', () => {
  test('el sondeo de skills registra su costo con origen sondeo-skills', async () => {
    const f = await fix()
    expect((await f.get('/api/skills')).status).toBe(200)
    expect((await origenes(f))['sondeo-skills']).toBeGreaterThan(0)
  })
})
