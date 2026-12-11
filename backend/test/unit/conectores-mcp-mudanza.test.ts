// Conectores MCP agregados en la mudanza (conectores-mcp.ts `paraMudanza` / `traerDeMudanza`): salen de una compu con su
// llavero, viajan en claro dentro del archivo cifrado de la mudanza y llegan cifrados con el llavero de la compu nueva.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ServicioMCPAgregados } from '../../src/conectores-mcp.js'
import { SecretosPuros } from '../../src/secretos.js'
import type { Servicios } from '../../src/servicios.js'

const VIEJA = 'ab'.repeat(32)
const NUEVA = 'cd'.repeat(32)

function servicio(clave: string | undefined) {
  const datosDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-mudanza-'))
  const sv = new ServicioMCPAgregados({ config: { datosDir } } as unknown as Servicios, { clave: () => clave })
  return { sv, datosDir }
}

describe('conectores MCP en la mudanza', () => {
  test('la clave y la sesión pasan del llavero viejo al nuevo; lo que no se puede leer se saca', () => {
    const vieja = servicio(VIEJA)
    const c = (v: string) => SecretosPuros.cifrar(v, VIEJA)
    const servidores = [
      { id: 'notion', nombre: 'Notion', url: 'https://mcp.notion.com/mcp', encabezado: 'Authorization', clave: c('tok_NOTION'), herramientas: [{ nombre: 'buscar', tipo: 'leer' }], estado: 'ok', creado: 1 },
      { id: 'linear', nombre: 'Linear', url: 'https://mcp.linear.app/mcp', encabezado: 'Authorization', herramientas: [], auth: 'oauth', estado: 'ok', creado: 2,
        oauth: { cliente: { id: 'cli', secreto: c('sec_CLIENTE'), metodo: 'client_secret_post', redireccion: 'http://127.0.0.1:1/vuelta' }, acceso: c('acc_LINEAR'), renovar: c('ren_LINEAR'), vence: 99 } },
      // cifrada con otra clave: no se puede leer
      { id: 'roto', nombre: 'Roto', url: 'https://roto.ejemplo.com/mcp', encabezado: 'X-Api-Key', clave: SecretosPuros.cifrar('x', 'ef'.repeat(32)), herramientas: [], estado: 'ok', creado: 3 },
    ]
    fs.writeFileSync(vieja.sv.archivo, JSON.stringify({ version: 1, servidores }))

    const llevar = vieja.sv.paraMudanza()
    const texto = JSON.stringify(llevar)
    expect(texto).not.toContain('v1:')
    expect(llevar.find((x) => x.id === 'notion')?.clave).toBe(SecretosPuros.cifrar('tok_NOTION', undefined))
    expect(llevar.find((x) => x.id === 'roto')).toMatchObject({ estado: 'error' })
    expect(llevar.find((x) => x.id === 'roto')?.clave).toBeUndefined()
    // lo de esta compu no cambió
    expect(JSON.parse(fs.readFileSync(vieja.sv.archivo, 'utf8')).servidores[0].clave).toBe(servidores[0]!.clave)

    const nueva = servicio(NUEVA)
    // uno que ya estaba en la compu nueva con otro id queda; uno con el mismo id se reemplaza
    fs.writeFileSync(nueva.sv.archivo, JSON.stringify({ version: 1, servidores: [
      { id: 'propio', nombre: 'Propio', url: 'https://propio.ejemplo.com/mcp', encabezado: 'Authorization', herramientas: [], estado: 'sin_probar', creado: 0 },
      { id: 'notion', nombre: 'Notion viejo', url: 'https://viejo.ejemplo.com/mcp', encabezado: 'Authorization', herramientas: [], estado: 'sin_probar', creado: 0 },
    ] }))
    expect(nueva.sv.traerDeMudanza(JSON.parse(JSON.stringify({ version: 1, servidores: llevar })))).toBe(3)
    const l = nueva.sv.lista()
    expect(l.map((x) => x.id).sort()).toEqual(['linear', 'notion', 'propio', 'roto'])
    const guardado = fs.readFileSync(nueva.sv.archivo, 'utf8')
    expect(guardado).not.toContain('claro:')
    const notion = l.find((x) => x.id === 'notion')!
    expect(notion.nombre).toBe('Notion')
    expect(SecretosPuros.descifrar(notion.clave!, NUEVA)).toBe('tok_NOTION')
    const linear = l.find((x) => x.id === 'linear')!
    expect(SecretosPuros.descifrar(linear.oauth!.acceso!, NUEVA)).toBe('acc_LINEAR')
    expect(SecretosPuros.descifrar(linear.oauth!.renovar!, NUEVA)).toBe('ren_LINEAR')
    expect(SecretosPuros.descifrar(linear.oauth!.cliente!.secreto!, NUEVA)).toBe('sec_CLIENTE')
    expect(linear.oauth!.vence).toBe(99)
  })

  test('un archivo armado con secretos cifrados (no en claro) no los cuela: llegan sin clave ni sesión', () => {
    const nueva = servicio(NUEVA)
    const c = SecretosPuros.cifrar('x', NUEVA)
    nueva.sv.traerDeMudanza({ servidores: [
      { id: 'a', nombre: 'A', url: 'https://a.ejemplo.com/mcp', encabezado: 'Authorization', clave: c, herramientas: [], estado: 'ok', creado: 0 },
      { id: 'b', nombre: 'B', url: 'https://b.ejemplo.com/mcp', encabezado: 'Authorization', herramientas: [], auth: 'oauth', oauth: { acceso: c, renovar: c, vence: 5 }, estado: 'ok', creado: 0 },
    ] })
    const l = nueva.sv.lista()
    expect(l.find((x) => x.id === 'a')).toMatchObject({ estado: 'error' })
    expect(l.find((x) => x.id === 'a')?.clave).toBeUndefined()
    const b = l.find((x) => x.id === 'b')!
    expect(b.estado).toBe('sin_sesion')
    expect(b.oauth?.acceso).toBeUndefined()
    expect(b.oauth?.renovar).toBeUndefined()
  })

  test('sin nada válido no toca el archivo', () => {
    const nueva = servicio(NUEVA)
    expect(nueva.sv.traerDeMudanza({ servidores: [{ id: 'MAL ID' }] })).toBe(0)
    expect(nueva.sv.traerDeMudanza('basura')).toBe(0)
    expect(fs.existsSync(nueva.sv.archivo)).toBe(false)
  })
})
