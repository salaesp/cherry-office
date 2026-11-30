// Las sugerencias de «qué hacer después»: la línea final del agente se separa del texto y va aparte.
import { expect, test } from 'vitest'
import { instruccionSugerencias, maxSugerencias, recordarSugerencias, separarSugerencias, sugerenciasDe } from '../../src/sugerencias-charla.js'

test('separa la línea final y deja el texto limpio', () => {
  const r = separarSugerencias('Acá está el plan.\n\n[[siguiente: Guardarlo como documento | Armar las tareas]]')
  expect(r.texto).toBe('Acá está el plan.')
  expect(r.opciones).toEqual(['Guardarlo como documento', 'Armar las tareas'])
})

test('sin línea (o con la línea en el medio) el texto queda como vino', () => {
  expect(separarSugerencias('Listo.')).toEqual({ texto: 'Listo.', opciones: [] })
  const medio = 'Antes [[siguiente: A | B]] y después.'
  expect(separarSugerencias(medio)).toEqual({ texto: medio, opciones: [] })
})

test('limpia, no repite, recorta el largo y respeta el máximo', () => {
  const larga = 'x'.repeat(80)
  const r = separarSugerencias(`Ok\n[[Siguiente:  Uno | uno | ${larga} |  | Dos | Tres | Cuatro ]]  `)
  expect(r.opciones).toEqual(['Uno', 'Dos', 'Tres'])
  expect(r.opciones.length).toBeLessThanOrEqual(maxSugerencias)
  expect(r.texto).toBe('Ok')
})

test('si el agente solo escribió la línea, el texto queda vacío', () => {
  expect(separarSugerencias('[[siguiente: Resumilo]]')).toEqual({ texto: '', opciones: ['Resumilo'] })
})

test('valen solo para la última respuesta de la charla', () => {
  recordarSugerencias('sid-1', 4, ['Resumilo'])
  expect(sugerenciasDe('sid-1', 4)).toEqual(['Resumilo'])
  expect(sugerenciasDe('sid-1', 6)).toEqual([])
  recordarSugerencias('sid-1', 6, [])
  expect(sugerenciasDe('sid-1', 4)).toEqual([])
})

test('la instrucción muestra el formato exacto', () => {
  expect(instruccionSugerencias).toContain('[[siguiente:')
})
