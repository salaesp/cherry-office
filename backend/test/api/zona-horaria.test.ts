// Zona horaria elegida (`zona_horaria` en config.json, Ajustes › Fecha y hora): sin ella, la del contenedor o la compu (TZ).
// Con ella, el proceso entero pasa a esa zona: las horas de los mensajes que leen los agentes salen en la hora de la persona.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { aplicarZonaHoraria } from '../../src/hora.js'
import { Sandbox, llamar } from '../support/sandbox.js'

describe('Zona horaria', () => {
  afterEach(() => aplicarZonaHoraria(undefined))

  test('se elige, cambia la hora del proceso, se guarda, sobrevive al reinicio y vuelve a la automática', async () => {
    const sb = new Sandbox()
    const b = await sb.backend()
    expect((await llamar(b, 'GET', '/api/preferencias')).obj.zona_horaria).toBe(null)
    expect((await llamar(b, 'PUT', '/api/preferencias', { body: { zona_horaria: 'Marte/Olimpo' } })).status).toBe(400)
    const r = await llamar(b, 'PUT', '/api/preferencias', { body: { zona_horaria: 'America/Montevideo' } })
    expect(r.status).toBe(200)
    expect(r.obj.zona_horaria).toBe('America/Montevideo')
    expect(r.obj.zona_actual).toBe('America/Montevideo')
    expect(JSON.parse(fs.readFileSync(path.join(sb.datos, 'config.json'), 'utf8')).zona_horaria).toBe('America/Montevideo')
    await b.cerrar()
    const b2 = await sb.backend({ oficina: false })
    expect((await llamar(b2, 'GET', '/api/estado')).obj.zona_horaria).toBe('America/Montevideo')
    expect((await llamar(b2, 'GET', '/api/estado')).obj.zona_actual).toBe('America/Montevideo')
    const r2 = await llamar(b2, 'PUT', '/api/preferencias', { body: { zona_horaria: null } })
    expect(r2.obj.zona_horaria).toBe(null)
    expect(r2.obj.zona_actual).not.toBe('America/Montevideo')
    expect(JSON.parse(fs.readFileSync(path.join(sb.datos, 'config.json'), 'utf8')).zona_horaria).toBeUndefined()
  })
})
