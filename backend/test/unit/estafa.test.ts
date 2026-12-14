// «Esto parece una estafa» (estafa.ts): los mensajes de siempre se reconocen y los de todos los días no.
import { describe, expect, test } from 'vitest'
import { revisarEstafa } from '../../src/estafa.js'

describe('revisarEstafa', () => {
  test.each([
    ['Hola ma, cambié de número, agendame este. Necesito que me transfieras 80 mil, es urgente', 'familia'],
    ['Abuela soy yo, se me rompió el celu y este es mi número nuevo. ¿Me podés pasar plata? Hoy te la devuelvo', 'familia'],
    ['abu necesito plata urgente para el auto no le digas a mamá', 'familia'],
    ['Hola! Te llegó un código de 6 dígitos por SMS, pasámelo que fue un error', 'codigo'],
    ['Banco Nación: su cuenta fue suspendida. Para reactivarla ingrese a www.bna-seguro.xyz', 'banco'],
    ['ANSES informa: tenés un bono para cobrar, completá tus datos y DNI acá', 'premio'],
    ['Felicitaciones! Ganaste un sorteo, ingresá a https://premios.site para retirar', 'premio'],
    ['Necesito que deposites ya mismo en este CBU por favor', 'apuro'],
  ])('«%s» → %s', (texto, motivo) => {
    expect(revisarEstafa(texto)).toBe(motivo)
  })

  test.each([
    'Hola ma, ¿cómo andás? El domingo vamos a comer con los chicos',
    '¿Te pagaron la jubilación? Avisame si necesitás que te lleve al banco',
    'Abuela te mando una foto del acto de la escuela',
    'Mañana te llamo, hoy estoy con mucho trabajo',
    'Ojo que el código de la puerta cambió', // sin pedir que lo pase
    '',
  ])('«%s» → nada', (texto) => {
    expect(revisarEstafa(texto)).toBeUndefined()
  })

  test('alguien de la agenda que pide plata con apuro no alcanza; que pida un código sí', () => {
    expect(revisarEstafa('Ma, pasame rápido el alias así te transfiero lo del alquiler', { conocido: true })).toBeUndefined()
    expect(revisarEstafa('Ma, pasame rápido el alias así te transfiero lo del alquiler')).toBe('familia')
    expect(revisarEstafa('Hola! Me mandaste un código por error, ¿me lo pasás?', { conocido: true })).toBe('codigo')
  })
})
