// El charm y la Biblioteca, «Mandar al celu» y lo que la secretaría hizo en la charla (src/charm.ts).
import { describe, expect, test } from 'vitest'
import { Charm, fichaDeArchivo, lineaDeArchivo, type DepsCharm } from '../../src/charm.js'

const sesion = '3f2b8c1e-9a4d-4e6b-8c7a-1d2e3f4a5b6c'
const contrato = {
  slug: 'contrato-alquiler', nombre: 'contrato.pdf', titulo: 'Contrato de alquiler', tipo: 'pdf', estado: 'listo',
  creado: '2026-12-01T10:00:00.000Z', actualizado: '2026-12-02T10:00:00.000Z', fichaRuta: 'conocimiento/fuentes/contrato-alquiler.md',
  ficha: { titulo: 'Contrato de alquiler', resumen: 'Alquiler del depto de Palermo por dos años. Ajusta cada seis meses.', datos_clave: ['Monto: $450.000', 'Una frase larga sin nombre corto que no va', 'Vence: 3 de febrero de 2027'], fechas: ['Firma: 1 de febrero de 2025', 'Vence: otra'] },
}
const viejo = { slug: 'factura', nombre: 'factura.png', titulo: 'Factura', tipo: 'png', estado: 'leyendo', creado: '2026-11-01T10:00:00.000Z', actualizado: '2026-11-01T10:00:00.000Z' }
const json = (r: { json: Buffer } | null) => JSON.parse(r!.json.toString('utf8'))

function armar(extra: Partial<DepsCharm> = {}) {
  const chats: unknown[] = []
  const charm = new Charm({
    cara: () => undefined, transcribir: async () => '', secretaria: () => ({ id: 'ana', nombre: 'Ana' }),
    chat: async (c) => { chats.push(c); return { status: 200, json: Buffer.from(JSON.stringify({ reply: 'Vence en febrero.' })) } },
    biblioteca: { lista: async () => [viejo, contrato, { slug: '../malo' }], archivo: async (s) => [contrato, viejo].find((a) => a.slug === s) },
    ...extra,
  })
  return { charm, chats }
}

describe('biblioteca del charm', () => {
  test('la lista: lo más nuevo primero, con su línea y cuándo', async () => {
    const { charm } = armar()
    expect(json(await charm.handle('GET', '/api/charm/biblioteca', {}))).toEqual({ archivos: [
      { id: 'contrato-alquiler', titulo: 'Contrato de alquiler', linea: 'Alquiler del depto de Palermo por dos años.', cuando: Date.parse(contrato.actualizado) / 1000 },
      { id: 'factura', titulo: 'Factura', linea: 'Leyéndolo…', cuando: Date.parse(viejo.actualizado) / 1000 },
    ] })
  })
  test('sin biblioteca, 404 (el charm dice que hay que actualizar la oficina)', async () => {
    const charm = new Charm({ cara: () => undefined, transcribir: async () => '', secretaria: () => undefined, chat: async () => ({ status: 500, json: Buffer.from('{}') }) })
    expect((await charm.handle('GET', '/api/charm/biblioteca', {}))!.status).toBe(404)
  })
  test('la ficha: hasta tres datos con nombre corto, sin repetir', async () => {
    const { charm } = armar()
    expect(json(await charm.handle('GET', '/api/charm/archivo', { id: 'contrato-alquiler' }))).toEqual({
      tipo: 'PDF', cuando: Date.parse(contrato.actualizado) / 1000, titulo: 'Contrato de alquiler',
      resumen: 'Alquiler del depto de Palermo por dos años. Ajusta cada seis meses.',
      datos: [{ nombre: 'Monto', valor: '$450.000' }, { nombre: 'Vence', valor: '3 de febrero de 2027' }, { nombre: 'Firma', valor: '1 de febrero de 2025' }],
    })
    expect((await charm.handle('GET', '/api/charm/archivo', { id: 'no-esta' }))!.status).toBe(404)
    expect((await charm.handle('GET', '/api/charm/archivo', { id: '../x' }))!.status).toBe(400)
    expect(fichaDeArchivo(viejo).resumen).toBe('Todavía lo estoy leyendo.')
    expect(lineaDeArchivo({ estado: 'error' })).toBe('No lo pude leer.')
  })
  test('preguntar sobre un archivo le dice a la secretaría cuál es y dónde está', async () => {
    const { charm, chats } = armar()
    const b = Buffer.from(JSON.stringify({ texto: '¿cuándo vence?', sesion, archivo: 'contrato-alquiler', voz: false }))
    expect(json(await charm.handle('POST', '/api/charm/preguntar', {}, b)).reply).toBe('Vence en febrero.')
    expect((chats[0] as { message: string }).message).toBe('(Te pregunto sobre el archivo «Contrato de alquiler» de la Biblioteca: su ficha está en conocimiento/fuentes/contrato-alquiler.md y su texto en archivos/.texto/contrato-alquiler.md.)\n¿cuándo vence?')
    const mal = Buffer.from(JSON.stringify({ texto: 'x', sesion, archivo: 'no-esta' }))
    expect((await charm.handle('POST', '/api/charm/preguntar', {}, mal))!.status).toBe(404)
  })
  test('mandar al celu: un aviso que abre el archivo; sin celus, 409', async () => {
    const mandados: unknown[] = []
    const { charm } = armar({ alCelu: async (m) => { mandados.push(m); return 2 } })
    expect(json(await charm.handle('POST', '/api/charm/mandar', {}, Buffer.from('{"id":"contrato-alquiler"}')))).toEqual({ ok: true, celus: 2 })
    expect(mandados).toEqual([{ titulo: 'Contrato de alquiler', texto: 'Te lo mandé desde el charm: tocalo para abrirlo.', url: '/?movil=1#/archivos/biblioteca/contrato-alquiler', tag: 'charm-archivo-contrato-alquiler' }])
    const { charm: sin } = armar({ alCelu: async () => 0 })
    expect((await sin.handle('POST', '/api/charm/mandar', {}, Buffer.from('{"id":"contrato-alquiler"}')))!.status).toBe(409)
  })
})

describe('lo que hizo en la charla', () => {
  test('las acciones hechas mientras contestaba vienen con la respuesta y se deshacen', async () => {
    const ahora = Date.parse('2026-12-10T12:00:00.000Z')
    const deshechas: number[] = []
    const { charm } = armar({
      ahora: () => ahora,
      acciones: {
        deCharla: async (s) => s !== sesion ? [] : [
          { id: 1, resumen: 'Una de antes', estado: 'hecha', creada: '2026-12-10T11:00:00.000Z' },
          { id: 2, resumen: 'Reunión con **Juli**: 16:00', estado: 'hecha', creada: '2026-12-10T12:00:01.000Z' },
          { id: 3, resumen: 'Pendiente', estado: 'pendiente', creada: '2026-12-10T12:00:01.000Z' },
        ],
        deshacer: async (id) => { deshechas.push(id) },
      },
    })
    const b = Buffer.from(JSON.stringify({ texto: 'agendá con Juli', sesion }))
    expect(json(await charm.handle('POST', '/api/charm/preguntar', {}, b)).hechos).toEqual([{ id: 2, texto: 'Reunión con Juli: 16:00' }])
    expect(json(await charm.handle('POST', '/api/charm/deshacer', {}, Buffer.from('{"id":2}')))).toEqual({ ok: true })
    expect(deshechas).toEqual([2])
    expect((await charm.handle('POST', '/api/charm/deshacer', {}, Buffer.from('{"id":"x"}')))!.status).toBe(400)
  })
})
