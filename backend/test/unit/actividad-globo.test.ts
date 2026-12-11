// El globito de la oficina (y del charm) según la herramienta de un conector (ActividadRegistro.globo en src/actividad.ts).
import { describe, expect, test } from 'vitest'
import { ActividadRegistro } from '../../src/actividad.js'

describe('el globo de la herramienta', () => {
  test('los conectores conocidos tienen el suyo', () => {
    const g = ActividadRegistro.globo
    expect(g('mcp__Google_Calendar__list_events')).toBe('agenda')
    expect(g('mcp__claude_ai_Google_Calendar__create_event')).toBe('agenda')
    expect(g('mcp__Gmail__send_message')).toBe('mensaje')
    expect(g('mcp__Gmail__search_threads')).toBe('mensaje')
    expect(g('mcp__whatsapp__enviar')).toBe('mensaje')
    expect(g('mcp__Gastienzos__add_expense')).toBe('plata')
    expect(g('mcp__mercadopago__saldo')).toBe('plata')
    expect(g('mcp__twilio__make_call')).toBe('telefono')
    expect(g('mcp__ntfy__publicar')).toBe('alcelu')
    expect(g('mcp__pushover__send')).toBe('alcelu')
  })
  test('las de la oficina, las de Claude y lo que no se reconoce: ninguno (va el del estado)', () => {
    const g = ActividadRegistro.globo
    expect(g('mcp__hq__consultar')).toBeUndefined()
    expect(g('mcp__hq__agenda')).toBeUndefined()
    expect(g('Read')).toBeUndefined()
    expect(g('WebSearch')).toBeUndefined()
    expect(g(undefined)).toBeUndefined()
    expect(g('mcp__Spotify__search')).toBeUndefined()
    expect(g('mcp__Google_Drive__read_file_content')).toBeUndefined()
    expect(g('mcp__recall__buscar')).toBeUndefined()   // «call» tiene que ser la palabra entera
  })
  test('/api/actividad lo manda junto a la herramienta', () => {
    const r = new ActividadRegistro(() => 0)
    const tk = r.empezar('of', 'ana', 'chat')
    r.observador('of', 'ana', tk)({ tipo: 'herramienta', nombre: 'mcp__Gmail__send_message', objetivo: 'Juli' } as never)
    expect(((r.json('of').agentes as Record<string, Record<string, unknown>>).ana)).toMatchObject({ estado: 'trabajando', herramienta: 'mcp__Gmail__send_message', globo: 'mensaje' })
    r.observador('of', 'ana', tk)({ tipo: 'herramienta', nombre: 'Read', objetivo: 'a.md' } as never)
    expect(((r.json('of').agentes as Record<string, Record<string, unknown>>).ana)?.globo).toBeUndefined()
  })
})
