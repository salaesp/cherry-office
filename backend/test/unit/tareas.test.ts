// Lógica interna de tareas programadas (sin servidor HTTP): Programacion (horarios, zonas, DST), validación y formato del
// modelo, tabla `ejecuciones` y el Programador con reloj inyectable. Reescribe los tests `interno` de TareasTests.swift.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, onTestFinished, test, vi } from 'vitest'
import { createBackend, type Backend } from '../../src/backend.js'
import { Config } from '../../src/config.js'
import { ErrorAPI } from '../../src/errores.js'
import { OficinaStore, type Oficina } from '../../src/oficina.js'
import { Ejecuciones, Programador, nombreCorrida, programadorDe } from '../../src/programador.js'
import { Store } from '../../src/store.js'
import { Programacion, ValidarTareas, reglaPorHoras, decodificarTarea, esperasDeSecretaria, finEspera, hastaEnDias, hayQueAvisar, leerAviso, leerVigia, reglaSinNovedades, tareaJSON, vigiaEfectivo, type TareaProgramada } from '../../src/tareas.js'
import { llegadas, secretariaDe } from '../../src/secretaria.js'
import { Sandbox, esperar } from '../support/sandbox.js'

const BA = 'America/Argentina/Buenos_Aires'
const NY = 'America/New_York'
const f = (s: string) => new Date(s)

/** La tarea de prueba de Swift: L-V 08:00 en Buenos Aires. 2026-11-13 es viernes (el 15 domingo, el 16 lunes). */
const tarea = (extra: Partial<TareaProgramada> = {}): TareaProgramada => ({
  id: 'informe', agente: 'marce', nombre: 'Informe', consigna: 'Armá el informe', dias: [1, 2, 3, 4, 5], hora: '08:00', zona: BA, activa: true, ...extra,
})
const iso = (d: Date | undefined) => (d ? d.toISOString() : undefined)

describe('Programacion: lógica pura de horarios', () => {
  test('próxima: horario de su zona, en los días marcados, estrictamente posterior', () => {
    const t = tarea()
    expect(iso(Programacion.proxima(t, f('2026-11-13T07:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-13T08:00:00-03:00')))
    expect(iso(Programacion.proxima(t, f('2026-11-13T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-16T08:00:00-03:00')))
    expect(iso(Programacion.proxima(t, f('2026-11-14T09:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-16T08:00:00-03:00')))
    expect(iso(Programacion.proxima(t, f('2026-11-13T00:00:00Z'), 'UTC'))).toBe(iso(f('2026-11-13T11:00:00Z')))
  })

  test('días ISO: 1 = lunes … 7 = domingo', () => {
    const desde = f('2026-11-13T07:00:00-03:00')
    const p = (dias: number[]) => iso(Programacion.proxima(tarea({ dias }), desde, 'UTC'))
    expect(p([7])).toBe(iso(f('2026-11-15T08:00:00-03:00')))
    expect(p([1])).toBe(iso(f('2026-11-16T08:00:00-03:00')))
    expect(p([6, 7])).toBe(iso(f('2026-11-14T08:00:00-03:00')))
    expect(p([])).toBeUndefined()
  })

  test('días del mes: el 1 y el 15; un día que el mes no tiene cae el último, una sola vez', () => {
    const t = tarea({ dias: [], diasMes: [1, 15] })
    expect(iso(Programacion.proxima(t, f('2026-11-13T07:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-15T08:00:00-03:00')))
    expect(iso(Programacion.proxima(t, f('2026-11-15T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-12-01T08:00:00-03:00')))
    expect(iso(Programacion.anterior(t, f('2026-11-14T09:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-01T08:00:00-03:00')))
    const fin = tarea({ dias: [], diasMes: [30, 31] })
    expect(iso(Programacion.proxima(fin, f('2027-02-01T00:00:00-03:00'), 'UTC'))).toBe(iso(f('2027-02-28T08:00:00-03:00')))
    expect(iso(Programacion.proxima(fin, f('2027-02-28T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2027-03-30T08:00:00-03:00')))
    expect(iso(Programacion.proxima(fin, f('2027-03-30T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2027-03-31T08:00:00-03:00')))
    expect(iso(Programacion.proxima(fin, f('2027-03-31T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2027-04-30T08:00:00-03:00')))
    expect(iso(Programacion.proxima(fin, f('2027-04-30T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2027-05-30T08:00:00-03:00')))
    // corre ese día aunque no sea uno de los días de la semana de `dias`
    const p = Programacion.debeCorrer(t, f('2026-11-15T08:05:00-03:00'), undefined, 'UTC')
    expect(iso(p)).toBe(iso(f('2026-11-15T08:00:00-03:00')))
  })

  test('trimestral: días del mes solo en ciertos meses (y el último día si el mes no lo tiene)', () => {
    const t = tarea({ dias: [], diasMes: [1], meses: [1, 4, 7, 10] })
    expect(iso(Programacion.proxima(t, f('2026-11-29T10:00:00-03:00'), 'UTC'))).toBe(iso(f('2027-01-01T08:00:00-03:00')))
    expect(iso(Programacion.proxima(t, f('2027-01-01T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2027-04-01T08:00:00-03:00')))
    expect(iso(Programacion.anterior(t, f('2026-11-29T10:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-10-01T08:00:00-03:00')))
    const anual = tarea({ dias: [], diasMes: [31], meses: [2] })
    expect(iso(Programacion.proxima(anual, f('2026-11-29T10:00:00-03:00'), 'UTC'))).toBe(iso(f('2027-02-28T08:00:00-03:00')))
    expect(iso(Programacion.proxima(anual, f('2027-02-28T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2028-02-29T08:00:00-03:00')))
  })

  test('sin zona usa la del sistema', () => {
    const t = tarea({ zona: undefined })
    const desde = f('2026-11-13T00:00:00Z')
    expect(iso(Programacion.proxima(t, desde, NY))).toBe(iso(f('2026-11-13T08:00:00-05:00')))
    expect(iso(Programacion.proxima(t, desde, 'UTC'))).toBe(iso(f('2026-11-13T08:00:00Z')))
  })

  test('DST (Nueva York): sigue siendo la misma hora de pared al cambiar el horario', () => {
    const t = tarea({ dias: [1, 2, 3, 4, 5, 6, 7], hora: '09:00', zona: NY })
    const primavera = Programacion.proxima(t, f('2026-03-07T09:00:00-05:00'), 'UTC')!
    expect(iso(primavera)).toBe(iso(f('2026-03-08T09:00:00-04:00')))
    expect((primavera.getTime() - f('2026-03-07T09:00:00-05:00').getTime()) / 1000).toBe(23 * 3600)
    const otono = Programacion.proxima(t, f('2026-10-31T09:00:00-04:00'), 'UTC')!
    expect(iso(otono)).toBe(iso(f('2026-11-01T09:00:00-05:00')))
    expect((otono.getTime() - f('2026-10-31T09:00:00-04:00').getTime()) / 1000).toBe(25 * 3600)
  })

  test('DST: una hora que no existe ese día corre una sola vez, corrida hacia adelante', () => {
    const t = tarea({ dias: [1, 2, 3, 4, 5, 6, 7], hora: '02:30', zona: NY })
    const a = Programacion.proxima(t, f('2026-03-08T00:00:00-05:00'), 'UTC')!
    expect(iso(a)).toBe(iso(f('2026-03-08T03:30:00-04:00')))
    expect(iso(Programacion.proxima(t, a, 'UTC'))).toBe(iso(f('2026-03-09T02:30:00-04:00')))
  })

  test('DST: una hora que existe dos veces toma la primera', () => {
    const t = tarea({ dias: [1, 2, 3, 4, 5, 6, 7], hora: '01:30', zona: NY })
    expect(iso(Programacion.proxima(t, f('2026-11-01T00:00:00-04:00'), 'UTC'))).toBe(iso(f('2026-11-01T01:30:00-04:00')))
  })

  test('debeCorrer: en su horario, una vez, y solo en días marcados', () => {
    const t = tarea()
    const vie8 = f('2026-11-13T08:00:00-03:00')
    const d = (ahora: string, ultima?: Date, tt = t) => iso(Programacion.debeCorrer(tt, f(ahora), ultima, 'UTC'))
    expect(d('2026-11-13T07:59:00-03:00')).toBeUndefined()
    expect(d('2026-11-13T08:00:10-03:00')).toBe(iso(vie8))
    expect(d('2026-11-13T08:00:40-03:00', vie8)).toBeUndefined()
    expect(d('2026-11-13T15:00:00-03:00', vie8)).toBeUndefined()
    expect(d('2026-11-14T09:00:00-03:00', vie8)).toBeUndefined()
    expect(d('2026-11-15T09:00:00-03:00')).toBeUndefined()
    expect(d('2026-11-13T08:00:10-03:00', undefined, tarea({ activa: false }))).toBeUndefined()
  })

  test('puesta al día: una vez si pasaron menos de 12 h; más, no', () => {
    const t = tarea()
    const vie8 = f('2026-11-13T08:00:00-03:00')
    const jue8 = f('2026-11-12T08:00:00-03:00')
    const mie8 = f('2026-11-11T08:00:00-03:00')
    expect(iso(Programacion.debeCorrer(t, f('2026-11-13T19:59:00-03:00'), jue8, 'UTC'))).toBe(iso(vie8))
    expect(Programacion.debeCorrer(t, f('2026-11-13T20:00:00-03:00'), jue8, 'UTC')).toBeUndefined()
    expect(Programacion.debeCorrer(t, f('2026-11-13T20:01:00-03:00'), jue8, 'UTC')).toBeUndefined()
    expect(iso(Programacion.debeCorrer(t, f('2026-11-13T09:00:00-03:00'), mie8, 'UTC'))).toBe(iso(vie8))
    const noche = tarea({ dias: [1, 2, 3, 4, 5, 6, 7], hora: '23:00' })
    expect(iso(Programacion.debeCorrer(noche, f('2026-11-14T05:00:00-03:00'), undefined, 'UTC'))).toBe(iso(f('2026-11-13T23:00:00-03:00')))
  })

  test('una tarea nueva o movida no se pone al día con un horario anterior a su creación', () => {
    const ahora = f('2026-11-13T10:00:00-03:00')
    const d = (extra: Partial<TareaProgramada>) => Programacion.debeCorrer(tarea(extra), ahora, undefined, 'UTC')
    expect(iso(d({}))).toBe(iso(f('2026-11-13T08:00:00-03:00')))
    expect(d({ creada: '2026-11-13T12:50:00Z' })).toBeUndefined()
    expect(d({ creada: '2026-11-01T00:00:00Z', desde: '2026-11-13T12:50:00Z' })).toBeUndefined()
    expect(d({ creada: '2026-11-12T00:00:00Z' })).toBeDefined()
  })

  test('simulación minuto a minuto: una sola corrida por horario (cada 30 s, con DST y todo)', () => {
    for (const [zona, dia] of [[BA, '2026-11-13'], [NY, '2026-03-08'], [NY, '2026-11-01']] as const) {
      const t = tarea({ dias: [1, 2, 3, 4, 5, 6, 7], hora: '09:00', zona })
      const corridas: number[] = []
      let ultima: Date | undefined
      let cuando = f(`${dia}T00:00:00Z`).getTime() - 12 * 3600_000
      const fin = cuando + 3 * 86_400_000
      for (; cuando < fin; cuando += 30_000) {
        const p = Programacion.debeCorrer(t, new Date(cuando), ultima, 'UTC')
        if (p) {
          corridas.push(p.getTime())
          ultima = p
        }
      }
      expect([3, 4], `${zona} ${dia}: ${corridas.length}`).toContain(corridas.length)
      expect(new Set(corridas).size).toBe(corridas.length)
    }
  })

  test('una sola vez: corre una vez cuando llega su fecha y hora, aunque sea tarde; no si está hecha, en pausa o ya corrió', () => {
    const t = tarea({ dias: [], hora: '10:30', fecha: '2026-11-20' })
    const i = f('2026-11-20T10:30:00-03:00')
    expect(iso(Programacion.instanteUnica(t, 'UTC'))).toBe(iso(i))
    expect(iso(Programacion.proxima(t, f('2026-11-13T09:00:00-03:00'), 'UTC'))).toBe(iso(i))
    expect(Programacion.proxima(t, i, 'UTC')).toBeUndefined()
    expect(Programacion.debeCorrer(t, f('2026-11-20T10:29:00-03:00'), undefined, 'UTC')).toBeUndefined()
    expect(iso(Programacion.debeCorrer(t, f('2026-11-20T10:30:05-03:00'), undefined, 'UTC'))).toBe(iso(i))
    expect(iso(Programacion.debeCorrer(t, f('2026-11-23T10:30:00-03:00'), undefined, 'UTC'))).toBe(iso(i))
    const creada = tarea({ dias: [], hora: '10:30', fecha: '2026-11-20', creada: '2026-11-21T00:00:00Z' })
    expect(iso(Programacion.debeCorrer(creada, f('2026-11-21T09:00:00-03:00'), undefined, 'UTC'))).toBe(iso(i))
    expect(Programacion.debeCorrer(creada, f('2026-11-21T09:00:00-03:00'), i, 'UTC')).toBeUndefined()
    const hecha = tarea({ dias: [], hora: '10:30', fecha: '2026-11-20', hecha: '2026-11-20T13:31:00Z' })
    expect(Programacion.debeCorrer(hecha, f('2026-11-21T09:00:00-03:00'), undefined, 'UTC')).toBeUndefined()
    expect(Programacion.proxima(hecha, f('2026-11-13T09:00:00-03:00'), 'UTC')).toBeUndefined()
    const pausa = tarea({ dias: [], hora: '10:30', fecha: '2026-11-20', activa: false })
    expect(Programacion.debeCorrer(pausa, f('2026-11-21T09:00:00-03:00'), undefined, 'UTC')).toBeUndefined()

    expect(Programacion.diaCalendario('2026-02-28')).toEqual([2026, 2, 28])
    expect(Programacion.diaCalendario('2028-02-29')).toBeDefined()
    for (const malo of ['2026-02-29', '2026-13-01', '2026-1-01', '26-01-01', '2026/01/01', '2026-01-32', 'abcd-ef-gh', '']) {
      expect(Programacion.diaCalendario(malo), malo).toBeUndefined()
    }
  })

  test('fechas ISO: iso() sin fracción, fecha() acepta Z, desfase y fracción; textoDia/textoHora', () => {
    expect(Programacion.iso(f('2026-11-13T11:00:00.789Z'))).toBe('2026-11-13T11:00:00Z')
    expect(iso(Programacion.fecha('2026-11-13T11:00:00Z'))).toBe('2026-11-13T11:00:00.000Z')
    expect(iso(Programacion.fecha('2026-11-13T08:00:00-03:00'))).toBe('2026-11-13T11:00:00.000Z')
    expect(iso(Programacion.fecha('2026-11-13T11:00:00.5Z'))).toBe('2026-11-13T11:00:00.500Z')
    for (const malo of ['ayer', '2026-11-13', '2026-02-30T00:00:00Z', '2026-11-13 11:00:00Z', '']) expect(Programacion.fecha(malo), malo).toBeUndefined()
    expect(Programacion.textoDia(f('2026-11-13T01:30:00Z'), BA)).toBe('2026-11-12')
    expect(Programacion.textoHora(f('2026-11-13T01:30:00Z'), BA)).toBe('22:30')
    expect(Programacion.textoHora(f('2026-11-13T05:00:00Z'), 'UTC')).toBe('05:00')
  })

  test('horaMinuto es estricta', () => {
    expect(Programacion.horaMinuto('08:00')).toEqual([8, 0])
    expect(Programacion.horaMinuto('23:59')).toEqual([23, 59])
    for (const malo of ['8:00', '24:00', '08:60', '0800', '08:0', '08:000', 'aa:bb', '', '٠٨:٠٠']) expect(Programacion.horaMinuto(malo), malo).toBeUndefined()
  })
})

describe('Programacion: por horas', () => {
  // cada 2 h de 08:00 a 22:00, L-V, en Buenos Aires (2026-11-13 viernes, 14 sábado, 16 lunes)
  const ph = (extra: Partial<TareaProgramada> = {}) => tarea({ cadaHoras: 2, horaFin: '22:00', ...extra })

  test('horas del día: desde la hora, cada tantas, hasta la de fin incluida (o el final del día)', () => {
    expect(Programacion.horasDelDia(ph()).map(([h]) => h)).toEqual([8, 10, 12, 14, 16, 18, 20, 22])
    expect(Programacion.horasDelDia(ph({ horaFin: undefined, hora: '00:30', cadaHoras: 6 }))).toEqual([[0, 30], [6, 30], [12, 30], [18, 30]])
    expect(Programacion.horasDelDia(ph({ horaFin: '21:59' })).map(([h]) => h).pop()).toBe(20)
    expect(Programacion.horasDelDia(tarea())).toEqual([[8, 0]])
  })

  test('próxima y anterior: dentro del día, y al terminar la franja salta al próximo día marcado', () => {
    const t = ph()
    expect(iso(Programacion.proxima(t, f('2026-11-13T09:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-13T10:00:00-03:00')))
    expect(iso(Programacion.proxima(t, f('2026-11-13T22:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-16T08:00:00-03:00')))
    expect(iso(Programacion.proxima(t, f('2026-11-13T06:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-13T08:00:00-03:00')))
    expect(iso(Programacion.anterior(t, f('2026-11-13T11:30:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-13T10:00:00-03:00')))
    expect(iso(Programacion.anterior(t, f('2026-11-16T07:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-13T22:00:00-03:00')))
  })

  test('debeCorrer: cada horario una vez; la perdida se pone al día solo si no pasó el intervalo', () => {
    const t = ph({ creada: '2026-11-01T00:00:00Z' })
    expect(iso(Programacion.debeCorrer(t, f('2026-11-13T10:00:30-03:00'), f('2026-11-13T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-13T10:00:00-03:00')))
    expect(Programacion.debeCorrer(t, f('2026-11-13T10:05:00-03:00'), f('2026-11-13T10:00:00-03:00'), 'UTC')).toBeUndefined()
    // la app estuvo dormida: la de las 10 se corre a las 11:30, pero la de las 22 de anoche no a las 7 de la mañana
    expect(iso(Programacion.debeCorrer(t, f('2026-11-13T11:30:00-03:00'), f('2026-11-13T08:00:00-03:00'), 'UTC'))).toBe(iso(f('2026-11-13T10:00:00-03:00')))
    expect(Programacion.debeCorrer(t, f('2026-11-16T07:00:00-03:00'), undefined, 'UTC')).toBeUndefined()
    // sin `cadaHoras` sigue igual: una vez por día
    expect(iso(Programacion.debeCorrer(tarea({ creada: '2026-11-01T00:00:00Z' }), f('2026-11-13T15:00:00-03:00'), undefined, 'UTC'))).toBe(iso(f('2026-11-13T08:00:00-03:00')))
  })

  test('validación, formato y la regla de avisar solo si encontró algo', () => {
    const o = (t: TareaProgramada): Oficina => ({ agentes: [{ id: 'marce' }], tareas: [t] }) as unknown as Oficina
    expect(() => ValidarTareas.validar(o(ph()))).not.toThrow()
    expect(() => ValidarTareas.validar(o(ph({ cadaHoras: 5 })))).toThrow(ErrorAPI)
    expect(() => ValidarTareas.validar(o(ph({ horaFin: '07:00' })))).toThrow(ErrorAPI)
    expect(() => ValidarTareas.validar(o(tarea({ horaFin: '20:00' })))).toThrow(ErrorAPI)
    expect(() => ValidarTareas.validar(o(ph({ dias: [], diasMes: [1] })))).toThrow(ErrorAPI)
    const t = decodificarTarea(JSON.parse(JSON.stringify(ph())))
    expect(t.cadaHoras).toBe(2)
    expect(t.horaFin).toBe('22:00')
    const j = tareaJSON(t, 'UTC')
    expect(j.cadaHoras).toBe(2)
    expect(j.horaFin).toBe('22:00')
    expect(tareaJSON(tarea(), 'UTC').cadaHoras).toBeUndefined()
    expect(reglaPorHoras(t)).toContain('cada 2 horas')
  })
})

describe('Tareas: validación y formato del modelo', () => {
  const oficina = (tareas: TareaProgramada[]): Oficina => ({
    version: 1, nombre: 'O', duenio: '', departamentos: [{ id: 'd', nombre: 'D', color: '#aabbcc' }],
    agentes: [{ id: 'marce', nombre: 'Marce', rol: 'r', departamento: 'd' }], tareas,
  })
  const valida = (...ts: TareaProgramada[]) => { try { ValidarTareas.validar(oficina(ts)); return true } catch (e) { if (e instanceof ErrorAPI) return false; throw e } }

  test('validación del modelo: hora, días, zona, consigna, id, agente y máximo', () => {
    expect(valida(tarea())).toBe(true)
    expect(valida()).toBe(true)
    for (const hora of ['8:00', '24:00', '08:60']) expect(valida(tarea({ hora })), hora).toBe(false)
    for (const dias of [[], [0], [8], [1, 1]]) expect(valida(tarea({ dias })), JSON.stringify(dias)).toBe(false)
    expect(valida(tarea({ zona: 'Marte/Base' }))).toBe(false)
    expect(valida(tarea({ consigna: '  ' }))).toBe(false)
    expect(valida(tarea({ consigna: 'x'.repeat(4001) }))).toBe(false)
    expect(valida(tarea({ id: 'Mal Id' }))).toBe(false)
    expect(valida(tarea({ agente: 'nadie' }))).toBe(false)
    expect(valida(tarea(), tarea())).toBe(false)
    const muchas = (n: number) => Array.from({ length: n }, (_, i) => tarea({ id: `t${i}` }))
    expect(valida(...muchas(50))).toBe(true)
    expect(valida(...muchas(51))).toBe(false)
    // las únicas hechas no cuentan para las 50 por hacer, pero sí para el total guardado (500)
    const hechas = (n: number) => Array.from({ length: n }, (_, i) => tarea({ id: `h${i}`, dias: [], fecha: '2026-11-20', hecha: '2026-11-20T11:00:00Z', activa: false }))
    expect(valida(...muchas(50), ...hechas(100))).toBe(true)
    expect(valida(...muchas(50), ...hechas(450))).toBe(true)
    expect(valida(...muchas(50), ...hechas(451))).toBe(false)
    expect(valida(...muchas(10), ...hechas(491))).toBe(false)
    // una tarea desactivada de un agente que ya no está se conserva (así se guardan al despedir)
    expect(valida(tarea({ agente: 'nadie', activa: false }))).toBe(true)
    // días del mes
    expect(valida(tarea({ dias: [], diasMes: [1, 15] }))).toBe(true)
    for (const diasMes of [[0], [32], [1, 1]]) expect(valida(tarea({ dias: [], diasMes })), JSON.stringify(diasMes)).toBe(false)
    expect(valida(tarea({ dias: [1], diasMes: [1] })), 'semana y mes a la vez').toBe(false)
    expect(valida(tarea({ dias: [], diasMes: [1], meses: [1, 4, 7, 10] }))).toBe(true)
    for (const meses of [[], [0], [13], [4, 4]]) expect(valida(tarea({ dias: [], diasMes: [1], meses })), JSON.stringify(meses)).toBe(false)
    expect(valida(tarea({ meses: [1] })), 'meses con días de la semana').toBe(false)
    expect(valida(tarea({ dias: [], diasMes: [1], fecha: '2026-11-20' })), 'única con días del mes').toBe(false)
    // una sola vez
    expect(valida(tarea({ dias: [], fecha: '2026-11-20' }))).toBe(true)
    expect(valida(tarea({ dias: [], fecha: '2026-11-20', hecha: '2026-11-20T11:00:00Z' }))).toBe(true)
    expect(valida(tarea({ dias: [], fecha: '2026-11-20', hecha: 'ayer' }))).toBe(false)
    expect(valida(tarea({ dias: [], fecha: '2026-02-30' }))).toBe(false)
    expect(valida(tarea({ hecha: '2026-11-20T11:00:00Z' }))).toBe(false)
  })

  test('oficina.json sin `tareas` se lee igual y no la escribe; con `tareas` va y vuelve (y el formato es el de Swift)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tareas-modelo-'))
    try {
      const base = { version: 1, nombre: 'O', duenio: '', departamentos: [], agentes: [] }
      fs.writeFileSync(path.join(dir, 'oficina.json'), JSON.stringify(base))
      const sin = OficinaStore.leer(dir)
      expect(sin.tareas).toBeUndefined()
      expect(OficinaStore.codificar(sin)).not.toContain('"tareas"')

      const conAgente = {
        ...base, departamentos: [{ id: 'd', nombre: 'D', color: '#aabbcc' }], agentes: [{ id: 'x', nombre: 'X', rol: 'r', departamento: 'd' }],
        tareas: [{ id: 'a', agente: 'x', nombre: 'N', consigna: 'C', dias: [1], hora: '08:00', desconocida: 1 }],
      }
      fs.writeFileSync(path.join(dir, 'oficina.json'), JSON.stringify(conAgente))
      const con = OficinaStore.leer(dir)
      expect(con.tareas![0]!.activa).toBe(true)
      expect(con.tareas![0]!.zona).toBeUndefined()
      const texto = OficinaStore.codificar(con)
      expect(texto).toContain('"tareas"')
      expect(texto).not.toContain('desconocida')
      expect(texto).not.toContain('zona')
      expect(texto).toContain('"activa" : true')
      // ida y vuelta idéntica
      fs.writeFileSync(path.join(dir, 'oficina.json'), texto)
      expect(OficinaStore.codificar(OficinaStore.leer(dir))).toBe(texto)

      // tipos equivocados = oficina.json inválido (como Codable)
      for (const malo of [{ id: 'a', agente: 'x', dias: 'lunes' }, { id: 1, agente: 'x' }, { id: 'a', agente: 'x', activa: 'si' }, { id: 'a', agente: 'x', origen: { reunion: 'r' } }]) {
        fs.writeFileSync(path.join(dir, 'oficina.json'), JSON.stringify({ ...conAgente, tareas: [malo] }))
        expect(() => OficinaStore.leer(dir), JSON.stringify(malo)).toThrow(ErrorAPI)
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Programador: ids y prefijos', () => {
  test('encargo, flujo, origen y nombre de corrida', () => {
    expect(Programador.idEncargo('abc', 3)).toBe('encargo:abc:3')
    expect(Programador.deEncargo('encargo:abc:3')).toEqual(['abc', 3])
    expect(Programador.deEncargo('encargo:abc')).toBeUndefined()
    expect(Programador.deEncargo('encargo:a:b')).toBeUndefined()
    expect(Programador.deEncargo('flujo:1:2:3')).toBeUndefined()
    expect(Programador.idFlujo({ corrida: 7, paso: 2, intento: 1 })).toBe('flujo:7:2:1')
    expect(Programador.deFlujo('flujo:7:2:1')).toEqual([7, 2, 1])
    expect(Programador.deFlujo('flujo:7:2')).toBeUndefined()
    expect(Programador.deFlujo('flujo:x:2:1')).toBeUndefined()
    expect(Programador.origenEntrega('encargo:a:1')).toBe('encargo')
    expect(Programador.origenEntrega('coord:x')).toBe('encargo')
    expect(Programador.origenEntrega('flujo:1:0:1')).toBe('flujo')
    expect(Programador.origenEntrega('accion:5')).toBe('accion')
    expect(Programador.origenEntrega('parte:2026-11-13')).toBe('parte')
    expect(Programador.origenEntrega('informe')).toBe('tarea')
    expect(nombreCorrida('encargo:a:1')).toBe('Pendiente de reunión')
    expect(nombreCorrida('flujo:1:0:1')).toBe('Paso de flujo')
    expect(nombreCorrida('accion:5')).toBe('Acción aprobada')
    expect(nombreCorrida('coord:x')).toBe('Encargo del coordinador')
    expect(nombreCorrida('parte:x')).toBe('Parte del día')
    expect(nombreCorrida('informe')).toBe('informe')
  })
})

describe('Ejecuciones (tabla)', () => {
  test('el resultado se recorta a 2000 caracteres (grafemas, no bytes)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tareas-ejec-'))
    const store = new Store(path.join(dir, 'hq.db'))
    try {
      const ej = new Ejecuciones(store.db)
      ej.preparar()
      const id = ej.nueva({ oficina: '/o', tarea: 'informe-diario', agente: 'marce', programada: 1, inicio: 1, sid: '11111111-1111-4111-8111-111111111111', manual: true })
      ej.terminar(id, 'ok', 'ñ'.repeat(5000), undefined, undefined)
      const r = ej.una(id)!
      expect([...r.resultado].length).toBe(2000)
      expect(r.estado).toBe('ok')
      expect(r.manual).toBe(true)
      expect(r.fin).toBeDefined()
      expect(r.error).toBeUndefined()
      // lo que quedó «corriendo» pasa a «error» al preparar de nuevo
      const id2 = ej.nueva({ oficina: '/o', tarea: 'informe-diario', agente: 'marce', programada: 1, inicio: 2, sid: '', manual: false })
      ej.preparar()
      const r2 = ej.una(id2)!
      expect(r2.estado).toBe('error')
      expect(r2.error).toContain('Interrumpida')
      expect(r2.fin).toBeDefined()
      expect(ej.ultimaProgramada('/o', 'informe-diario')).toBe(1)
      expect(ej.ultimaProgramadaDesde('/o', 'informe-diario', 3)).toBeUndefined()
      expect(ej.ultimaProgramadaDesde('/o', 'informe-diario', 2)).toBe(1)
    } finally {
      store.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

// MARK: - Programador con backend en proceso, reloj inyectado y claude falso

type Resp = { status: number; obj: Record<string, any> }

function arrancar(sb: Sandbox, env: Record<string, string> = {}): Backend {
  const e = {
    ...process.env, HOME: sb.home, HQ_HOME: sb.home, HQ_DATA_DIR: sb.datos, HQ_OFICINAS_DIR: sb.oficinasDir, HQ_PROGRAMADOR: '0', ...env,
  } as NodeJS.ProcessEnv
  if (e.HQ_PROGRAMADOR_INTERVALO !== undefined) delete e.HQ_PROGRAMADOR
  fs.mkdirSync(sb.datos, { recursive: true })
  return createBackend({ config: Config.load(sb.home, e), claudePath: sb.bin, env: e })
}

async function llamar(b: Backend, metodo: string, ruta: string, body?: unknown): Promise<Resp> {
  const r = await b.router.handle(metodo, ruta, {}, body === undefined ? undefined : Buffer.from(JSON.stringify(body)))
  return { status: r.status, obj: JSON.parse(r.json.toString('utf8')) }
}

async function oficina(b: Backend, agentes = ['marce', 'nico']) {
  const r = await llamar(b, 'POST', '/api/oficinas', { nombre: 'Taller', duenio: 'Ana', departamentos: ['Dirección'] })
  if (r.status !== 200) throw new Error(JSON.stringify(r.obj))
  for (const id of agentes) {
    const c = await llamar(b, 'POST', '/api/agentes', { id, nombre: id, rol: `Rol de ${id}`, prompt: `Sos ${id}.`, departamento: 'direccion' })
    if (c.status !== 200) throw new Error(JSON.stringify(c.obj))
  }
  return String(r.obj.carpeta)
}

describe('Programador: reloj inyectable y revisar()', () => {
  const nueva = (b: Backend, extra: Record<string, unknown> = {}) =>
    llamar(b, 'POST', '/api/tareas', { agente: 'marce', nombre: 'Informe diario', consigna: 'Armá el informe de ayer', dias: [1, 2, 3, 4, 5, 6, 7], hora: '08:00', zona: BA, ...extra })
  const tareaDe = (b: Backend, id: string) => b.oficinas.activa()!.oficina.tareas!.find((t) => t.id === id)!
  const ejecs = (b: Backend, carpeta: string, id: string) => programadorDe(b.servicios)!.ejecuciones.lista(carpeta, id)
  async function terminadas(b: Backend, carpeta: string, id: string, n: number) {
    const ok = await esperar(() => { const e = ejecs(b, carpeta, id); return e.length >= n && e.every((x) => x.estado !== 'corriendo') }, 15)
    expect(ok, 'las ejecuciones terminan').toBe(true)
    return ejecs(b, carpeta, id)
  }

  test('corre lo que toca, una sola vez por horario, y se pone al día una vez si pasaron menos de 12 h', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    const prog = programadorDe(b.servicios)!
    let terminadasHook = 0
    prog.alTerminar((e) => { if (e.estado === 'ok' && e.tarea === 'informe-diario') terminadasHook++ })
    expect((await nueva(b)).status).toBe(200)
    const t = tareaDe(b, 'informe-diario')
    const sis = prog.sistema
    const p1 = Programacion.proxima(t, new Date(Date.now() + 2 * 86_400_000), sis)!
    prog.fijarReloj(() => new Date(p1.getTime() - 30_000))
    await prog.revisar()
    expect(ejecs(b, carpeta, 'informe-diario').length, 'todavía no es la hora').toBe(0)

    prog.fijarReloj(() => new Date(p1.getTime() + 5000))
    await prog.revisar()
    let es = await terminadas(b, carpeta, 'informe-diario', 1)
    expect(es.length).toBe(1)
    expect(es[0]!.manual).toBe(false)
    expect(es[0]!.estado).toBe('ok')
    expect(es[0]!.programada).toBe(p1.getTime() / 1000)
    prog.fijarReloj(() => new Date(p1.getTime() + 35_000))
    await prog.revisar()
    es = await terminadas(b, carpeta, 'informe-diario', 1)
    expect(es.length, 'nunca dos veces la misma').toBe(1)
    expect(sb.llamadas.length).toBe(1)
    expect(await esperar(() => terminadasHook === 1)).toBe(true)

    const p2 = Programacion.proxima(t, p1, sis)!
    prog.fijarReloj(() => new Date(p2.getTime() + 10_000))
    await prog.revisar()
    expect((await terminadas(b, carpeta, 'informe-diario', 2)).length).toBe(2)

    // app cerrada dos días: se pone al día solo la última, una vez
    const p4 = Programacion.proxima(t, new Date(p2.getTime() + 2 * 86_400_000), sis)!
    prog.fijarReloj(() => new Date(p4.getTime() + 11 * 3600_000))
    await prog.revisar()
    es = await terminadas(b, carpeta, 'informe-diario', 3)
    expect(es.length).toBe(3)
    expect(es[0]!.programada).toBe(p4.getTime() / 1000)
    await prog.revisar()
    expect((await terminadas(b, carpeta, 'informe-diario', 3)).length).toBe(3)

    // más de 12 h tarde se pierde
    const p5 = Programacion.proxima(t, p4, sis)!
    prog.fijarReloj(() => new Date(p5.getTime() + 13 * 3600_000))
    await prog.revisar()
    expect((await terminadas(b, carpeta, 'informe-diario', 3)).length).toBe(3)
  })

  test('no corre tareas en pausa, de agentes que no están, ni de una tarea recién creada con la hora ya pasada', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    const prog = programadorDe(b.servicios)!
    expect((await nueva(b, { activa: false })).status).toBe(200)
    expect((await nueva(b, { agente: 'nico', nombre: 'De Nico' })).status).toBe(200)
    expect((await llamar(b, 'DELETE', '/api/agentes/nico')).status).toBe(200)
    expect((await nueva(b, { nombre: 'Nueva' })).status).toBe(200)
    const p = Programacion.anterior(tarea({ dias: [1, 2, 3, 4, 5, 6, 7] }), new Date(), prog.sistema)!
    prog.fijarReloj(() => new Date(p.getTime() + 3600_000))
    await prog.revisar()
    expect(sb.llamadas.length).toBe(0)
    for (const id of ['informe-diario', 'de-nico', 'nueva']) expect(ejecs(b, carpeta, id), id).toEqual([])
  })

  test('una sola vez: el programador la corre al llegar su hora (o días después) una sola vez; si falla no se reintenta sola', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    const prog = programadorDe(b.servicios)!
    const unica = (extra: Record<string, unknown>) => llamar(b, 'POST', '/api/tareas', { agente: 'marce', nombre: 'Propuesta', consigna: 'Armá la propuesta', tipo: 'unica', fecha: '2099-03-10', hora: '09:00', zona: BA, ...extra })
    expect((await unica({})).status).toBe(200)
    const i = Programacion.instanteUnica(tareaDe(b, 'propuesta'), prog.sistema)!
    expect(iso(i)).toBe(iso(f('2099-03-10T09:00:00-03:00')))

    prog.fijarReloj(() => new Date(i.getTime() - 60_000))
    await prog.revisar()
    expect(ejecs(b, carpeta, 'propuesta').length).toBe(0)

    prog.fijarReloj(() => new Date(i.getTime() + 3 * 86_400_000))
    await prog.revisar()
    const es = await terminadas(b, carpeta, 'propuesta', 1)
    expect(es[0]!.estado).toBe('ok')
    expect(es[0]!.programada).toBe(i.getTime() / 1000)
    expect(await esperar(() => typeof tareaDe(b, 'propuesta').hecha === 'string')).toBe(true)
    expect(tareaDe(b, 'propuesta').activa).toBe(false)
    await prog.revisar()
    expect((await terminadas(b, carpeta, 'propuesta', 1)).length).toBe(1)

    // una que falla no se reintenta sola
    expect((await unica({ nombre: 'Mala', consigna: 'ISERR esto' })).status).toBe(200)
    await prog.revisar()
    expect((await terminadas(b, carpeta, 'mala', 1))[0]!.estado).toBe('error')
    await prog.revisar()
    expect((await terminadas(b, carpeta, 'mala', 1)).length).toBe(1)
    expect(tareaDe(b, 'mala').hecha).toBeUndefined()
    expect(tareaDe(b, 'mala').activa).toBe(true)

    // cambiarle el horario la vuelve a habilitar (el «desde» va en segundos)
    await new Promise((r) => setTimeout(r, 1100))
    expect((await llamar(b, 'PATCH', '/api/tareas/mala', { hora: '09:05', consigna: 'ahora sí' })).status).toBe(200)
    prog.fijarReloj(() => new Date(i.getTime() + 3 * 86_400_000 + 60_000))
    await prog.revisar()
    const dos = await terminadas(b, carpeta, 'mala', 2)
    expect(dos.length).toBe(2)
    expect(dos[0]!.estado).toBe('ok')
  })

  test('reinicio: lo que quedó «corriendo» pasa a «error» (interrumpida)', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    const carpeta = await oficina(b)
    expect((await nueva(b)).status).toBe(200)
    programadorDe(b.servicios)!.ejecuciones.nueva({ oficina: carpeta, tarea: 'informe-diario', agente: 'marce', programada: 1, inicio: 2, sid: '11111111-1111-4111-8111-111111111111', manual: false })
    await b.shutdown()
    const b2 = arrancar(sb)
    onTestFinished(() => b2.shutdown())
    const r = await llamar(b2, 'GET', '/api/tareas/informe-diario/ejecuciones')
    expect(r.status).toBe(200)
    const e = r.obj.ejecuciones[0]
    expect(e.estado).toBe('error')
    expect(e.error).toContain('Interrumpida')
    expect(e.fin).not.toBeNull()
  })

  test('el bucle automático arranca solo y corre lo que toca (intervalo corto)', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb, { HQ_PROGRAMADOR_INTERVALO: '0.1' })
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    const prog = programadorDe(b.servicios)!
    expect((await nueva(b)).status).toBe(200)
    const p = Programacion.proxima(tareaDe(b, 'informe-diario'), new Date(Date.now() + 86_400_000), prog.sistema)!
    prog.fijarReloj(() => new Date(p.getTime() + 1000))
    expect(await esperar(() => ejecs(b, carpeta, 'informe-diario').length >= 1, 15)).toBe(true)
    expect((await terminadas(b, carpeta, 'informe-diario', 1))[0]!.estado).toBe('ok')
  })
})

// MARK: - sin novedades

describe('Sin novedades: lógica pura', () => {
  test('se avisa salvo que el agente marque explícitamente que no hay novedades ni pendientes', () => {
    expect(hayQueAvisar(leerAviso({ respuesta: 'Sin novedades', novedades: false, pendientes: false }))).toBe(false)
    expect(hayQueAvisar(leerAviso({ respuesta: 'No hay novedades.', novedades: true, pendientes: false }))).toBe(true)
    expect(hayQueAvisar(leerAviso({ respuesta: 'Sin novedades, pero confirmá el turno', novedades: false, pendientes: true }))).toBe(true)
    // sin la forma esperada (otro motor, un Claude Code viejo): se avisa como siempre
    for (const o of [undefined, null, 'Sin novedades', {}, { respuesta: 'x', novedades: 'no', pendientes: false }, { novedades: false, pendientes: false }]) {
      expect(leerAviso(o), JSON.stringify(o)).toBeUndefined()
      expect(hayQueAvisar(leerAviso(o))).toBe(true)
    }
  })
})

describe('Programador: tareas sin novedades', () => {
  const callada = 'NADA_PARA_AVISAR RESPONDER: Sin novedades.'

  async function preparar() {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    const prog = programadorDe(b.servicios)!
    const avisos = vi.spyOn(b.servicios.avisos, 'emitir')
    let terminadas = 0
    prog.alTerminar(() => { terminadas++ })
    const nueva = async (extra: Record<string, unknown> = {}) => {
      const r = await llamar(b, 'POST', '/api/tareas', { agente: 'marce', nombre: 'Turnos', consigna: callada, dias: [1, 2, 3, 4, 5, 6, 7], hora: '08:00', zona: BA, ...extra })
      expect(r.status, JSON.stringify(r.obj)).toBe(200)
      return String(r.obj.tarea.id)
    }
    const tareaDe = (id: string) => b.oficinas.activa()!.oficina.tareas!.find((t) => t.id === id)!
    const lista = (id: string) => programadorDe(b.servicios)!.ejecuciones.lista(carpeta, id)
    /** Espera a que la corrida número `n` termine del todo (ganchos incluidos). */
    const esperarFin = async (id: string, n: number) => {
      expect(await esperar(() => lista(id).length >= n && !prog.estaCorriendo(carpeta, id), 15), 'la corrida termina').toBe(true)
      return lista(id)[0]!
    }
    let reloj = Date.now() + 86_400_000
    /** Adelanta el reloj al próximo horario de la tarea y deja que el programador la corra sola. */
    const programada = async (id: string) => {
      const n = lista(id).length + 1
      const p = Programacion.proxima(tareaDe(id), new Date(reloj), prog.sistema)!
      reloj = p.getTime() + 5000
      prog.fijarReloj(() => new Date(reloj))
      await prog.revisar()
      return esperarFin(id, n)
    }
    const entregas = async () => (await llamar(b, 'GET', '/api/entregas')).obj.entregas as Record<string, any>[]
    const ejecucionJSON = async (id: string) => (await llamar(b, 'GET', `/api/tareas/${id}/ejecuciones`)).obj.ejecuciones[0]
    const sistemaDe = (n: number) => Sandbox.valor(sb.llamadas[n]!, '--append-system-prompt') ?? ''
    return { sb, b, carpeta, prog, avisos, nueva, tareaDe, esperarFin, programada, entregas, ejecucionJSON, sistemaDe, terminadas: () => terminadas }
  }

  test('corrida automática: nada en la bandeja ni notificación; queda en el historial', async () => {
    const x = await preparar()
    const id = await x.nueva()
    const e = await x.programada(id)
    expect(e.estado).toBe('ok')
    expect(e.resultado).toBe('Sin novedades.')
    expect(await x.ejecucionJSON(id)).toMatchObject({ estado: 'ok', manual: false, resultado: 'Sin novedades.', sinNovedades: true })
    expect(await x.entregas()).toEqual([])
    expect((await llamar(x.b, 'GET', '/api/avisos')).obj.avisos).toEqual([])
    expect(x.avisos).not.toHaveBeenCalled()
    expect(x.terminadas()).toBe(1)
    expect(x.sistemaDe(0)).toContain(reglaSinNovedades)
    expect(JSON.parse(Sandbox.valor(x.sb.llamadas[0]!, '--json-schema')!).required).toEqual(['respuesta', 'novedades', 'pendientes'])
    // en la charla queda la respuesta, no el JSON
    expect(x.b.store.mensajes(e.sid).filter((m) => m.r === 'a').map((m) => m.t)).toEqual(['Sin novedades.'])
  })

  test('decide la marca, no la frase: «Sin novedades» marcado con novedades sí avisa', async () => {
    const x = await preparar()
    const id = await x.nueva({ consigna: 'RESPONDER: Sin novedades.' })
    await x.programada(id)
    expect(x.b.servicios.entregas.lista(x.carpeta).map((e) => e.texto)).toEqual(['Sin novedades.'])
    expect(x.avisos).toHaveBeenCalledTimes(1)
  })

  test('un Claude Code sin --json-schema: reintenta sin él y avisa como siempre', async () => {
    const x = await preparar()
    const id = await x.nueva({ consigna: 'CLAUDE_VIEJO NADA_PARA_AVISAR RESPONDER: Sin novedades.' })
    const e = await x.programada(id)
    expect(e.estado).toBe('ok')
    expect(x.sb.llamadas.length).toBe(2)
    expect(Sandbox.valor(x.sb.llamadas[1]!, '--json-schema')).toBeUndefined()
    expect(x.b.servicios.entregas.lista(x.carpeta).map((e) => e.texto)).toEqual(['Sin novedades.'])
    expect((await x.ejecucionJSON(id)).sinNovedades).toBe(false)
  })

  test('«Probar ahora» con la misma respuesta sí deja la entrega', async () => {
    const x = await preparar()
    const id = await x.nueva()
    expect((await llamar(x.b, 'POST', `/api/tareas/${id}/correr`)).status).toBe(202)
    await x.esperarFin(id, 1)
    expect((await x.entregas()).map((e) => e.ref)).toEqual([id])
    expect(x.avisos).toHaveBeenCalledTimes(1)
    expect((await x.ejecucionJSON(id)).sinNovedades).toBe(false)
  })

  test('con algo más que contar deja la entrega y notifica', async () => {
    const x = await preparar()
    const id = await x.nueva({ consigna: 'RESPONDER: Hay turno el martes.' })
    await x.programada(id)
    expect(x.b.servicios.entregas.lista(x.carpeta).map((e) => e.texto)).toEqual(['Hay turno el martes.'])
    expect(x.avisos).toHaveBeenCalledTimes(1)
    expect((await x.ejecucionJSON(id)).sinNovedades).toBe(false)
  })

  test('una corrida que falla avisa como siempre', async () => {
    const x = await preparar()
    const id = await x.nueva({ consigna: 'ISERR' })
    expect((await x.programada(id)).estado).toBe('error')
    expect(x.avisos.mock.calls.map((c) => c[0].tipo)).toEqual(['error'])
    expect((await x.ejecucionJSON(id)).sinNovedades).toBe(false)
  })

  test('una propuesta llega igual, sin la entrega final de la corrida', async () => {
    const x = await preparar()
    const crear = 'mcp__claude_ai_Google_Calendar__create_event'
    expect((await llamar(x.b, 'PATCH', '/api/agentes/marce', { conectores: [{ servidor: 'Google Calendar', leer: [], actuar: [crear] }] })).status).toBe(200)
    x.sb.llamadasMCP('marce', [{ name: 'proponer_accion', arguments: { herramienta: crear, resumen: 'Agendar el turno', detalle: { summary: 'Turno' } } }])
    const id = await x.nueva({ consigna: `MCP_LLAMAR ${callada}` })
    expect((await x.programada(id)).resultado).toBe('Sin novedades.')
    expect((await x.entregas()).map((e) => e.titulo)).toEqual(['Propuesta: Agendar el turno'])
  })

  test('una sola vez: queda hecha y en pausa sin entrega', async () => {
    const x = await preparar()
    const id = await x.nueva({ dias: undefined, tipo: 'unica', fecha: '2099-03-10', hora: '09:00' })
    x.prog.fijarReloj(() => new Date('2099-03-10T09:00:05-03:00'))
    await x.prog.revisar()
    await x.esperarFin(id, 1)
    expect(typeof x.tareaDe(id).hecha).toBe('string')
    expect(x.tareaDe(id).activa).toBe(false)
    expect(await x.entregas()).toEqual([])
  })

  test('«la vez anterior» es la última con contenido, aunque después haya varias sin novedades', async () => {
    const x = await preparar()
    const id = await x.nueva({ consigna: 'RESPONDER: Turno el martes con la cardióloga.' })
    await x.programada(id)
    expect((await llamar(x.b, 'PATCH', `/api/tareas/${id}`, { consigna: callada })).status).toBe(200)
    // el cambio de consigna no mueve el horario: las siguientes corren solas
    for (let i = 0; i < 7; i++) expect((await x.programada(id)).resultado).toBe('Sin novedades.')
    const ultimo = x.sistemaDe(x.sb.llamadas.length - 1)
    expect(ultimo).toContain('# La vez anterior')
    expect(ultimo).toContain('Turno el martes con la cardióloga.')
    expect((await x.entregas()).length).toBe(1)
  })

  test('flujos, secretaría y delegaciones programadas no cambian', async () => {
    const x = await preparar()
    const act = x.b.oficinas.activa()!
    const def = act.oficina.agentes.find((a) => a.id === 'marce')!
    for (const [i, id] of ['flujo:999:0:1', 'secretaria:999', 'delegar-999'].entries()) {
      await x.prog.encargarLibre(act, def, { id, nombre: id, consigna: callada })
      await x.esperarFin(id, 1)
      expect(x.sistemaDe(i), id).not.toContain(reglaSinNovedades)
      expect(Sandbox.valor(x.sb.llamadas[i]!, '--json-schema'), id).toBeUndefined()
    }
    const delegada = await x.nueva({ id: 'delegar-1' })
    await x.programada(delegada)
    expect(x.sistemaDe(3)).not.toContain(reglaSinNovedades)
    expect((await x.entregas()).map((e) => e.ref)).toContain('delegar-1')
    expect((await x.ejecucionJSON(delegada)).sinNovedades).toBe(false)
  })
})

describe('Tareas que esperan algo', () => {
  const nueva = (b: Backend, extra: Record<string, unknown> = {}) =>
    llamar(b, 'POST', '/api/tareas', { agente: 'marce', nombre: 'Cargar envío', consigna: 'Cargá el envío en la página del importador', tipo: 'espera', espera: { que: 'Llega el mail de Bringit avisando el despacho', vigila: 'agente' }, zona: BA, ...extra })
  const tareaDe = (b: Backend, id: string) => b.oficinas.activa()!.oficina.tareas!.find((t) => t.id === id)!
  const ejecs = (b: Backend, carpeta: string, id: string) => programadorDe(b.servicios)!.ejecuciones.lista(carpeta, id)
  const quieta = (b: Backend, carpeta: string, ids: string[]) =>
    esperar(() => ids.every((id) => ejecs(b, carpeta, id).every((x) => x.estado !== 'corriendo')) && ids.every((id) => !programadorDe(b.servicios)!.estaCorriendo(carpeta, id)), 15)

  test('lógica pura: leerVigia, finEspera, validación y JSON', () => {
    expect(leerVigia({ ocurrio: true, evidencia: ' guía 1 ' })).toEqual({ ocurrio: true, evidencia: 'guía 1' })
    expect(leerVigia('{"ocurrio":false,"evidencia":"nada"}')).toEqual({ ocurrio: false, evidencia: 'nada' })
    expect(leerVigia('LLEGÓ: el mail de Bringit').ocurrio).toBe(true)
    expect(leerVigia('Todavía no llegó').ocurrio).toBe(false)
    expect(leerVigia(undefined).ocurrio).toBe(false)
    const t = tarea({ dias: [], hora: '', espera: { que: 'x', vigila: 'agente', hasta: '2026-12-31' } })
    expect(iso(finEspera(t, 'UTC'))).toBe('2027-01-01T03:00:00.000Z')
    expect(Programacion.proxima(t, new Date(), 'UTC')).toBeUndefined()
    expect(Programacion.debeCorrer(t, new Date('2030-01-01'), undefined, 'UTC')).toBeUndefined()
    const j = tareaJSON(t, 'UTC')
    expect(j.tipo).toBe('espera')
    expect(j.espera).toMatchObject({ que: 'x', vigila: 'agente', cada: 60, hasta: '2026-12-31', ocurrio: null })
    expect(decodificarTarea(JSON.parse(JSON.stringify(t))).espera).toEqual(t.espera)
    const of = (ts: TareaProgramada[]) => ({ agentes: [{ id: 'marce' }], tareas: ts }) as unknown as Oficina
    expect(() => ValidarTareas.validar(of([t]))).not.toThrow()
    expect(() => ValidarTareas.validar(of([{ ...t, dias: [1] }]))).toThrow(/no lleva días/)
    expect(() => ValidarTareas.validar(of([{ ...t, espera: { ...t.espera!, cada: 2 } }]))).toThrow(/minutos/)
    expect(() => ValidarTareas.validar(of([{ ...t, espera: { ...t.espera!, que: ' ' } }]))).toThrow(/espera/)
    expect(() => ValidarTareas.validar(of([{ ...t, espera: { ...t.espera!, hasta: '31/12' } }]))).toThrow(/AAAA-MM-DD/)
    // las que dejaron de esperar no cuentan para el tope
    expect(ValidarTareas.vivas([t, { ...t, espera: { ...t.espera!, vencio: '2026-12-01T00:00:00Z' } }, { ...t, hecha: '2026-12-01T00:00:00Z' }])).toBe(1)
  })

  test('crear: sin días ni hora, con «hasta» a 30 días; validaciones', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    await oficina(b)
    const r = await nueva(b, { espera: { que: 'Llega el mail de Bringit FAKE', vigila: 'agente', cada: 120 } })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    const t = r.obj.tarea as Record<string, any>
    expect(t.tipo).toBe('espera')
    expect(t.proxima).toBeNull()
    expect(t.vigilaAhora).toBe('agente')
    expect(t.espera.cada).toBe(120)
    expect(t.espera.hasta).toBe(hastaEnDias(new Date(), BA))
    const malo = async (extra: Record<string, unknown>) => {
      const x = await nueva(b, extra)
      expect(x.status, JSON.stringify(extra)).toBe(400)
    }
    await malo({ hora: '08:00' })
    await malo({ dias: [1] })
    await malo({ espera: undefined })
    await malo({ espera: { que: '' } })
    await malo({ espera: { que: 'x', cada: 1 } })
    await malo({ espera: { que: 'x', vigila: 'nadie' } })
    await malo({ espera: { que: 'x', hasta: '2020-01-01' } })
    await malo({ espera: { que: 'x', vigila: 'secretaria' } })   // no hay secretaría
    // sin vigila y sin secretaría: el agente
    const sin = await nueva(b, { nombre: 'Otra', espera: { que: 'algo' } })
    expect((sin.obj.tarea as Record<string, any>).espera.vigila).toBe('agente')
    // no se pasa de tipo
    expect((await llamar(b, 'PATCH', '/api/tareas/cargar-envio', { dias: [1], hora: '08:00' })).status).toBe(400)
    expect((await llamar(b, 'PATCH', '/api/tareas/cargar-envio', { tipo: 'unica', fecha: '2030-01-01' })).status).toBe(400)
  })

  test('la vigila su agente: revisa enseguida y cada tanto, con el modelo rápido y sin entrega; cuando pasa, corre una vez con la evidencia y queda hecha', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    const prog = programadorDe(b.servicios)!
    const entregas = () => b.servicios.entregas.lista(carpeta).length
    const antes = entregas()
    expect((await nueva(b)).status).toBe(200)
    // la primera revisión sale al crearla
    expect(await quieta(b, carpeta, ['vigia:cargar-envio']), 'la revisión termina').toBe(true)
    let revs = ejecs(b, carpeta, 'vigia:cargar-envio')
    expect(revs.length).toBe(1)
    expect(revs[0]!.estado).toBe('ok')
    const args = sb.llamadas[0]!
    expect(args.join(' ')).toContain('--json-schema')
    expect(args.join(' ')).toContain('Lo que se espera: Llega el mail de Bringit')
    expect(ejecs(b, carpeta, 'cargar-envio')).toEqual([])
    expect(entregas(), 'una revisión no deja entrega').toBe(antes)
    // antes de la hora no vuelve a revisar
    prog.fijarReloj(() => new Date(Date.now() + 30 * 60_000))
    await prog.revisar()
    expect(ejecs(b, carpeta, 'vigia:cargar-envio').length).toBe(1)
    // a la hora, sí; y ahora llega
    const r = await llamar(b, 'PATCH', '/api/tareas/cargar-envio', { espera: { que: 'Llega el mail de Bringit FAKE_LLEGO' } })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    prog.fijarReloj(() => new Date(Date.now() + 61 * 60_000))
    await prog.revisar()
    expect(await quieta(b, carpeta, ['vigia:cargar-envio', 'cargar-envio'])).toBe(true)
    expect(await esperar(() => tareaDe(b, 'cargar-envio').hecha !== undefined, 15), 'queda hecha').toBe(true)
    await quieta(b, carpeta, ['cargar-envio'])
    const t = tareaDe(b, 'cargar-envio')
    expect(t.espera!.ocurrio).toBeDefined()
    expect(t.espera!.vio).toBe('agente')
    expect(t.espera!.evidencia).toContain('ESP-123')
    expect(t.activa).toBe(false)
    const corrida = ejecs(b, carpeta, 'cargar-envio')
    expect(corrida.length).toBe(1)
    expect(corrida[0]!.manual).toBe(false)
    const ultima = sb.llamadas[sb.llamadas.length - 1]!.join('\n')
    expect(ultima).toContain('Lo que esperabas ya pasó')
    expect(ultima).toContain('<evidencia>')
    expect(ultima).toContain('ESP-123')
    // no corre de nuevo ni revisa más
    const n = sb.llamadas.length
    prog.fijarReloj(() => new Date(Date.now() + 5 * 3600_000))
    await prog.revisar()
    await quieta(b, carpeta, ['vigia:cargar-envio', 'cargar-envio'])
    expect(sb.llamadas.length).toBe(n)
    revs = ejecs(b, carpeta, 'vigia:cargar-envio')
    expect(revs.length).toBe(2)
  })

  test('«cada vez que pase»: corre con cada caso, vuelve a esperar, cuenta las veces y no vence', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    const prog = programadorDe(b.servicios)!
    const r = await nueva(b, { espera: { que: 'Llega un gasto de Wallbit FAKE_LLEGO', vigila: 'agente', repite: true } })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    expect((r.obj.tarea as Record<string, any>).espera).toMatchObject({ repite: true, hasta: null })
    // primera vez: la revisión lo ve, corre y vuelve a esperar (no queda hecha)
    expect(await esperar(() => ejecs(b, carpeta, 'cargar-envio').length === 1, 15)).toBe(true)
    await quieta(b, carpeta, ['vigia:cargar-envio', 'cargar-envio'])
    expect(await esperar(() => tareaDe(b, 'cargar-envio').espera!.ocurrio === undefined, 15), 'vuelve a esperar').toBe(true)
    let t = tareaDe(b, 'cargar-envio')
    expect(t.hecha).toBeUndefined()
    expect(t.activa).toBe(true)
    expect(t.espera!.veces).toBe(1)
    expect(t.desde).toBeDefined()
    expect(sb.llamadas[sb.llamadas.length - 1]!.join('\n')).toContain('Lo que esperabas ya pasó')
    // a la hora siguiente pasa de nuevo: corre otra vez, con la entrega anterior para no repetir
    prog.fijarReloj(() => new Date(Date.now() + 61 * 60_000))
    await prog.revisar()
    expect(await esperar(() => ejecs(b, carpeta, 'cargar-envio').length === 2, 15)).toBe(true)
    await quieta(b, carpeta, ['vigia:cargar-envio', 'cargar-envio'])
    expect(await esperar(() => tareaDe(b, 'cargar-envio').espera!.ocurrio === undefined, 15)).toBe(true)
    t = tareaDe(b, 'cargar-envio')
    expect(t.espera!.veces).toBe(2)
    // sin «hasta» nunca vence
    prog.fijarReloj(() => new Date(Date.now() + 400 * 86_400_000))
    await prog.revisar()
    await quieta(b, carpeta, ['vigia:cargar-envio', 'cargar-envio'])
    expect(tareaDe(b, 'cargar-envio').espera!.vencio).toBeUndefined()
    // sacarle «repite» sin fecha le pone una
    const p = await llamar(b, 'PATCH', '/api/tareas/cargar-envio', { espera: { repite: false } })
    expect(p.status, JSON.stringify(p.obj)).toBe(200)
    expect(tareaDe(b, 'cargar-envio').espera!.hasta).toBeDefined()
  })

  test('si se pasa del «hasta», deja de esperar, queda en pausa y avisa; cambiarle la fecha la pone a esperar de nuevo', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    const prog = programadorDe(b.servicios)!
    const hoy = Programacion.textoDia(new Date(), BA)
    expect((await nueva(b, { espera: { que: 'algo', vigila: 'agente', hasta: hoy } })).status).toBe(200)
    await quieta(b, carpeta, ['vigia:cargar-envio'])
    prog.fijarReloj(() => new Date(Date.now() + 2 * 86_400_000))
    await prog.revisar()
    const t = tareaDe(b, 'cargar-envio')
    expect(t.espera!.vencio).toBeDefined()
    expect(t.activa).toBe(false)
    expect(b.servicios.avisos.pendientes(carpeta).some((a) => a.texto.includes('dejó de esperar'))).toBe(true)
    // con otra fecha (o reanudándola mientras el día todavía no terminó) vuelve a esperar
    prog.fijarReloj(() => new Date())
    const r = await llamar(b, 'PATCH', '/api/tareas/cargar-envio', { espera: { hasta: hastaEnDias(new Date(), BA, 10) } })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    const t2 = tareaDe(b, 'cargar-envio')
    expect(t2.espera!.vencio).toBeUndefined()
    expect(t2.activa).toBe(true)
  })

  test('la vigila la secretaría: va en la consigna de su revisión y una línea «LLEGÓ <id>» la hace arrancar, sin ir a las notas', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    onTestFinished(() => b.shutdown())
    const carpeta = await oficina(b)
    // una secretaría revisando (la configuración mínima)
    b.oficinas.modificar((o) => { o.secretaria = { agente: 'nico', activa: true, fuentes: [] } })
    const r = await nueva(b, { espera: { que: 'Llega el mail de Bringit' } })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    expect((r.obj.tarea as Record<string, any>).vigilaAhora).toBe('secretaria')
    await quieta(b, carpeta, ['vigia:cargar-envio'])
    expect(ejecs(b, carpeta, 'vigia:cargar-envio'), 'la secretaría no gasta revisiones aparte').toEqual([])
    const of = b.oficinas.activa()!.oficina
    expect(esperasDeSecretaria(of).map((t) => t.id)).toEqual(['cargar-envio'])
    const sec = secretariaDe(b.servicios)!
    const c = sec.consigna(carpeta, of, of.agentes.find((a) => a.id === 'nico')!, [])
    expect(c.sistema).toContain('- [cargar-envio] Llega el mail de Bringit')
    expect(c.sistema).toContain('LLEGÓ <id>:')
    // lo que devuelve la revisión
    const ll = llegadas('LLEGÓ cargar-envio: salió el envío, guía 9\nLLEGÓ otra: x\n## Para saber\n- algo', ['cargar-envio'])
    expect(ll.llegadas).toEqual([{ id: 'cargar-envio', evidencia: 'salió el envío, guía 9' }])
    expect(ll.resto).toBe('LLEGÓ otra: x\n## Para saber\n- algo')
    // la revisión termina con la línea: la tarea corre
    const prog = programadorDe(b.servicios)!
    const rev = sec.store.crear({ oficina: carpeta, fuentes: ['gmail'], hasta: {}, manual: false, parcial: false })
    sec.alTerminar({ id: 1, oficina: carpeta, tarea: `secretaria:${rev.id}`, agente: 'nico', programada: 0, inicio: 0, estado: 'ok', sid: 's', resultado: 'LLEGÓ cargar-envio: guía ESP-9', manual: false })
    expect(await esperar(() => tareaDe(b, 'cargar-envio').hecha !== undefined, 15)).toBe(true)
    await quieta(b, carpeta, ['cargar-envio'])
    const t = tareaDe(b, 'cargar-envio')
    expect(t.espera!.vio).toBe('secretaria')
    expect(t.espera!.evidencia).toBe('guía ESP-9')
    expect(sec.store.una(rev.id)!.estado).toBe('ok')
    expect(sec.store.una(rev.id)!.vacia).toBe(true)
    expect(prog.ejecuciones.lista(carpeta, 'cargar-envio').length).toBe(1)
    // si apagan la secretaría, la vigila el agente
    b.oficinas.modificar((o) => { o.secretaria = { agente: 'nico', activa: false, fuentes: [] } })
    expect(vigiaEfectivo({ ...t, espera: { ...t.espera!, ocurrio: undefined } }, b.oficinas.activa()!.oficina)).toBe('agente')
  })
})
