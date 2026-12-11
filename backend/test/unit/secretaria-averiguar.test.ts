// «Averiguar más» sobre una persona (secretaria-averiguar.ts): la consigna, la API y una corrida con el claude falso (que
// hace las llamadas `memoria_*` cuando el mensaje lleva MCP_LLAMAR): lo que sumó sale de comparar la ficha antes y después.
import { describe, expect, test } from 'vitest'
import { programadorDe } from '../../src/programador.js'
import { secretariaDe } from '../../src/secretaria.js'
import { averiguarDe, consignaAveriguar } from '../../src/secretaria-averiguar.js'
import { memoriaSecretariaDe } from '../../src/secretaria-memoria.js'
import { Sandbox, esperar } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const base = '/api/secretaria/memoria/averiguar/'

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'sofia'])
  expect((await llamar(b, 'PUT', '/api/secretaria', { agente: 'sofia', fuentes: [{ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' }, chats: [] }] })).status).toBe(200)
  // sin WhatsApp vinculado en la prueba: la fuente cuenta como disponible
  const wa = secretariaDe(b.servicios)!.fuente('whatsapp')!
  wa.disponible = () => true
  return { sb, b, carpeta, mem: memoriaSecretariaDe(b.servicios)!, av: averiguarDe(b.servicios)! }
}

describe('averiguar más', () => {
  test('la consigna: dónde buscar, desde cuándo, solo datos que duran y solo leer', () => {
    const c = consignaAveriguar({ secretaria: 'Clara', persona: 'Ana', hoy: '2026-12-11', nombre: 'Marina (Mamá)', alias: ['Marina'], fuentes: ['whatsapp', 'gmail'], desde: '2025-12-11', ficha: '# Marina (Mamá)\n' })
    expect(c.sistema).toContain('«Marina (Mamá)», «Marina»')
    expect(c.sistema).toContain('whatsapp_buscar')
    expect(c.sistema).toContain('after:2025/12/11')
    expect(c.sistema).not.toContain('- Google Drive')
    expect(c.sistema).toContain('memoria_ficha {nombre: "Marina (Mamá)"')
    expect(c.sistema).toContain('Solo leer')
    expect(c.mensaje).toContain('<memoria_secretaria parte="ficha">\n# Marina (Mamá)')
    expect(consignaAveriguar({ secretaria: 'C', persona: 'A', hoy: '2026-12-11', nombre: 'X', alias: [], fuentes: ['drive'], desde: '', ficha: '' }).sistema).not.toContain('desde el')
  })

  test('busca en las fuentes prendidas, anota en la ficha y cuenta lo que sumó; deja su entrega', async () => {
    const { sb, b, carpeta, mem, av } = await preparar()
    mem.guardarFicha(carpeta, { nombre: 'Paulo MCP_LLAMAR', tipo: 'persona', hecho: 'Es jardinero' })
    const g = (await llamar(b, 'GET', base + 'paulo-mcp-llamar')).obj
    expect(g).toMatchObject({ fuentes: ['whatsapp'], corriendo: false, ultima: null })
    expect((await llamar(b, 'POST', base + 'paulo-mcp-llamar', { fuentes: ['gmail'], desde: '1a' })).status).toBe(400)
    expect((await llamar(b, 'POST', base + 'paulo-mcp-llamar', { fuentes: ['whatsapp'], desde: 'siempre' })).status).toBe(400)
    expect((await llamar(b, 'POST', base + 'no-esta', { fuentes: ['whatsapp'], desde: '1a' })).status).toBe(404)
    sb.llamadasMCP('sofia', [
      { name: 'memoria_ficha', arguments: { nombre: 'Paulo MCP_LLAMAR', hecho: 'Lava autos a domicilio', origen: 'WhatsApp · Paulo' } },
      { name: 'memoria_ficha', arguments: { nombre: 'Paulo MCP_LLAMAR', hecho: 'Es jardinero' } },
    ])
    const r = await llamar(b, 'POST', base + 'paulo-mcp-llamar', { fuentes: ['whatsapp'], desde: '1a' })
    expect(r.status).toBe(202)
    expect(r.obj.averiguacion).toMatchObject({ estado: 'corriendo', fuentes: ['whatsapp'], desde: '1a' })
    expect((await llamar(b, 'POST', base + 'paulo-mcp-llamar', { fuentes: ['whatsapp'], desde: '1a' })).status).toBe(409)
    expect(await esperar(() => !av.corriendo(carpeta), 20)).toBe(true)
    expect((await llamar(b, 'GET', base + 'paulo-mcp-llamar')).obj.ultima).toMatchObject({ estado: 'ok', sumados: ['Lava autos a domicilio'] })
    const a = sb.llamadas.at(-1) ?? []
    expect(a[a.indexOf('--append-system-prompt') + 1]).toContain('# Averiguar sobre una persona')
    const prog = programadorDe(b.servicios)!
    expect(prog.ejecuciones.ultima(carpeta, 'secretaria-averiguar:1')?.estado).toBe('ok')
  })
})
