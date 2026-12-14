// Dónde va el ícono en Mac (src/iconos.ts). Correr: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { conBarra, conDock, leerDondeIcono } from '../src/iconos.js'

test('lo que no se entiende queda en los dos; nunca queda sin ninguno', () => {
  assert.equal(leerDondeIcono(undefined), 'ambos')
  assert.equal(leerDondeIcono({ donde: 'ninguno' }), 'ambos')
  assert.equal(leerDondeIcono({ donde: 'barra' }), 'barra')
  assert.equal(leerDondeIcono({ donde: 'dock' }), 'dock')
  for (const d of ['ambos', 'barra', 'dock'] as const) assert.ok(conDock(d) || conBarra(d))
  assert.deepEqual([conDock('barra'), conBarra('barra')], [false, true])
  assert.deepEqual([conDock('dock'), conBarra('dock')], [true, false])
})
