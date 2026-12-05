// Horas que arma el backend para la persona (Ajustes › Fecha y hora).
import { describe, expect, test } from 'vitest'
import { formatearHora, instruccionHora, lineaAhora } from '../../src/hora.js'

describe('formatearHora', () => {
  test('24 h por defecto y 12 h con a. m. / p. m.', () => {
    expect(formatearHora('20:30', undefined)).toBe('20:30')
    expect(formatearHora('08:05', '24')).toBe('08:05')
    expect(formatearHora('20:30', '12')).toBe('8:30 p. m.')
    expect(formatearHora('00:15', '12')).toBe('12:15 a. m.')
    expect(formatearHora('12:00', '12')).toBe('12:00 p. m.')
    expect(formatearHora('mañana', '12')).toBe('mañana')
  })
  test('un instante, en una zona', () => {
    const d = new Date('2026-11-30T23:30:00Z')
    expect(formatearHora(d, '24', 'America/Argentina/Buenos_Aires')).toBe('20:30')
    expect(formatearHora(d, '12', 'America/Argentina/Buenos_Aires')).toBe('8:30 p. m.')
  })
  test('la instrucción para el agente sigue el formato', () => {
    expect(instruccionHora('12')).toMatch(/12 horas/)
    expect(instruccionHora(undefined)).toMatch(/24 horas/)
  })
})

describe('lineaAhora', () => {
  const d = new Date('2026-12-05T17:32:00Z')
  test('fecha, hora y zona, en el formato elegido', () => {
    const l = lineaAhora(d, undefined, 'America/Argentina/Buenos_Aires')
    expect(l).toMatch(/^\[Ahora es sábado, 5 de diciembre de 2026, 14:32 \(hora de America\/Argentina\/Buenos_Aires\)\./)
    expect(lineaAhora(d, '12', 'America/Argentina/Buenos_Aires')).toContain('2:32\u00a0p.\u00a0m.')
  })
  test('con una zona que no existe, usa la de la compu sin nombrarla', () => {
    expect(lineaAhora(d, undefined, 'Nada/Nada')).not.toContain('hora de')
  })
})
