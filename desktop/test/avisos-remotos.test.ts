// El bucle de avisos de una oficina remota (src/avisos-remotos.ts) contra una oficina falsa.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { AvisosRemotos, type AvisoRemoto } from '../src/avisos-remotos.js'
import type { OficinaRemota } from '../src/remoto.js'

type Pedido = { metodo: string; ruta: string; cuerpo?: string }
const resp = (status: number, o: unknown) => ({ status, cuerpo: Buffer.from(JSON.stringify(o)) })

/** Una oficina que contesta en orden lo que le damos; al terminarse, 401 (la app deja de llamar). */
function oficina(respuestas: ((p: Pedido) => { status: number; cuerpo: Buffer })[]) {
  const pedidos: Pedido[] = []
  const o = { pedir: async (metodo: string, ruta: string, cuerpo?: Buffer) => {
    const p = { metodo, ruta, cuerpo: cuerpo?.toString('utf8') }
    pedidos.push(p)
    const r = respuestas.shift()
    return r ? r(p) : resp(401, { acceso: 'requiere-vinculo' })
  } }
  return { o: o as unknown as OficinaRemota, pedidos }
}

const carpeta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'avisos-'))
const terminar = async (a: AvisosRemotos, pedidos: Pedido[], n: number) => { for (let i = 0; i < 200 && pedidos.length < n; i++) await new Promise((r) => setTimeout(r, 5)); a.parar() }

test('se anota, sincroniza sin mostrar lo viejo, muestra lo nuevo y se vuelve a anotar si la oficina la olvida', async () => {
  const vistos: AvisoRemoto[] = []
  const { o, pedidos } = oficina([
    () => resp(200, { ok: true }),                                                          // suscribir
    () => resp(200, { epoca: 'e1', ultimo: 3, mensajes: [{ titulo: 'viejo' }] }),           // primera: ms=0, no se muestra
    () => resp(200, { epoca: 'e1', ultimo: 4, mensajes: [{ titulo: 'nuevo', tag: 'permiso-1' }] }),
    () => resp(404, { error: 'no anotado' }),                                               // la borraron de la lista
    () => resp(200, { ok: true }),                                                          // se anota de nuevo
    () => resp(200, { epoca: 'e1', ultimo: 4, mensajes: [] }),
  ])
  const a = new AvisosRemotos(carpeta(), o, (m) => vistos.push(m), async () => {})
  a.iniciar()
  await terminar(a, pedidos, 7)
  assert.deepEqual(vistos.map((m) => m.titulo), ['nuevo'])
  assert.equal(pedidos[0]!.ruta, '/api/push/suscribir')
  assert.match(pedidos[0]!.cuerpo!, /"nativo":\{"id":"escritorio-/)
  assert.match(pedidos[1]!.ruta, /ms=0/)
  assert.match(pedidos[2]!.ruta, /ms=45000/)
  assert.match(pedidos[2]!.ruta, /desde=3/)
  assert.match(pedidos[2]!.ruta, /epoca=e1/)
  assert.equal(pedidos[4]!.ruta, '/api/push/suscribir')
})

test('el id se guarda (la misma app sigue siendo la misma en la oficina); la cola no', () => {
  const dir = carpeta()
  const a = new AvisosRemotos(dir, oficina([]).o, () => {})
  const b = new AvisosRemotos(dir, oficina([]).o, () => {})
  assert.equal(a.endpoint, b.endpoint)
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'avisos.json'), 'utf8'))), ['id'])
})

test('sin red espera y reintenta; con 401 deja de llamar', async () => {
  const pausas: number[] = []
  const { o, pedidos } = oficina([
    () => resp(502, { error: 'no llego', red: true }),                                     // suscribir falla
    () => resp(502, { error: 'no llego', red: true }),
    () => resp(200, { ok: true }),
  ])
  const a = new AvisosRemotos(carpeta(), o, () => {}, async (ms) => { pausas.push(ms) })
  a.iniciar()
  await terminar(a, pedidos, 4)
  assert.deepEqual(pausas, [5000, 10000])
  assert.equal(pedidos.length, 4) // el cuarto da 401 y el bucle termina
})

test('borrar se desanota en la oficina y olvida el id', async () => {
  const dir = carpeta()
  const { o, pedidos } = oficina([() => resp(200, { ok: true })])
  const a = new AvisosRemotos(dir, o, () => {})
  await a.borrar()
  assert.equal(pedidos[0]!.ruta, '/api/push/desuscribir')
  assert.equal(JSON.parse(pedidos[0]!.cuerpo!).endpoint, a.endpoint)
  assert.equal(fs.existsSync(path.join(dir, 'avisos.json')), false)
})
