// Dónde va la isla y cómo (src/isla-forma.ts). Correr: npm test
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { ALTO, ANCHO, cambiarConfigIsla, hashValido, leerConfigIsla, lugarEn, rectIsla, rectPanel } from '../src/isla-forma.js'

const macbook = { id: 1, internal: true, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 37, width: 1512, height: 945 } }
const monitor = { id: 2, internal: false, bounds: { x: 1512, y: -200, width: 2560, height: 1440 }, workArea: { x: 1512, y: -176, width: 2560, height: 1416 } }
const sinNotch = { id: 3, internal: true, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 24, width: 1440, height: 876 } }

describe('isla', () => {
  test('la MacBook con notch va pegada al notch; un monitor o una Mac sin notch, en la barra de menú', () => {
    assert.deepEqual(lugarEn(macbook, true), { forma: 'notch', alto: 37, barra: true })
    assert.deepEqual(lugarEn(monitor, true), { forma: 'barra', alto: 24, barra: true })
    assert.deepEqual(lugarEn(sinNotch, true), { forma: 'barra', alto: 24, barra: true })
  })

  test('con la barra de menú escondida (pantalla completa) sigue con lo que sabía, sin barra', () => {
    const lleno = { ...macbook, workArea: { ...macbook.bounds } }
    const antes = lugarEn(macbook, true)
    assert.deepEqual(lugarEn(lleno, true, antes), { forma: 'notch', alto: 37, barra: false })
    // sin saber nada: la pantalla de la compu se supone con notch; un monitor, con barra común
    assert.equal(lugarEn(lleno, true).forma, 'notch')
    assert.deepEqual(lugarEn({ ...monitor, workArea: { ...monitor.bounds } }, true), { forma: 'barra', alto: 24, barra: false })
  })

  test('en Windows no hay isla: es un panel', () => {
    assert.equal(lugarEn(macbook, false).forma, 'panel')
  })

  test('la ventana va arriba, en el centro de su pantalla (también si está corrida o más arriba)', () => {
    assert.deepEqual(rectIsla(macbook), { x: (1512 - ANCHO) / 2, y: 0, width: ANCHO, height: ALTO })
    assert.deepEqual(rectIsla(monitor), { x: 1512 + (2560 - ANCHO) / 2, y: -200, width: ANCHO, height: ALTO })
  })

  test('el panel de Windows abre arriba del ícono de la bandeja, sin salirse; con el atajo, en el centro', () => {
    const area = { x: 0, y: 0, width: 1920, height: 1032 }
    const p = rectPanel(area, { x: 1880, y: 1040, width: 24, height: 24 })
    assert.equal(p.x + p.width <= 1920 - 12, true)
    assert.equal(p.y + p.height, 1032 - 12)
    const c = rectPanel(area)
    assert.equal(c.x, (1920 - c.width) / 2)
    // la barra de tareas arriba: el panel va debajo
    assert.equal(rectPanel({ x: 0, y: 48, width: 1920, height: 1032 }, { x: 1880, y: 10, width: 24, height: 24 }).y, 60)
  })

  test('la config: prendida y en la pantalla principal de fábrica; lo que no se entiende no cambia nada', () => {
    assert.deepEqual(leerConfigIsla(undefined), { prendida: true, pantalla: 'principal' })
    assert.deepEqual(leerConfigIsla({ prendida: false, pantalla: 'mouse' }), { prendida: false, pantalla: 'mouse' })
    assert.deepEqual(leerConfigIsla({ prendida: 'no', pantalla: 'todas' }), { prendida: true, pantalla: 'principal' })
    const c = leerConfigIsla({})
    assert.deepEqual(cambiarConfigIsla(c, { prendida: false }), { prendida: false, pantalla: 'principal' })
    assert.deepEqual(cambiarConfigIsla(c, { pantalla: 'mouse', otra: 1 }), { prendida: true, pantalla: 'mouse' })
    assert.deepEqual(cambiarConfigIsla(c, null), c)
  })

  test('solo abre rutas de la app', () => {
    assert.equal(hashValido('#/equipo/clara/3f2a'), true)
    assert.equal(hashValido('#/bandeja/hoy'), true)
    assert.equal(hashValido('javascript:alert(1)'), false)
    assert.equal(hashValido('#/x"); alert(1)'), false)
    assert.equal(hashValido(undefined), false)
  })
})
