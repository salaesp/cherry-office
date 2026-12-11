import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Config } from '../lib/config.mjs'
import { crearManejador } from '../lib/http.mjs'
import { Panel } from '../lib/panel.mjs'
import { MODELOS } from '../lib/voz.mjs'
import { Docker } from '../lib/docker.mjs'
import { DockerFalso } from './falso.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'panel-p-'))
function montar() {
  const docker = new DockerFalso(), config = new Config(tmp())
  const servidor = { binario: '/bin/ws', estado: 'apagado', iniciados: [], info() { return { estado: this.estado, modelo: null, puerto: 8178 } }, async iniciar(id) { this.iniciados.push(id); this.estado = 'listo' }, async detener() { this.estado = 'apagado' } }
  const panel = new Panel({ config, docker, repo: tmp(), buscarBin: () => '/x', servidor })
  const manejar = crearManejador({ panel, puerto: 8800, raizUI: path.resolve(import.meta.dirname, '../ui') })
  return { docker, config, panel, servidor, manejar }
}
const buenos = { host: 'localhost:8800', origin: 'http://localhost:8800', 'content-type': 'application/json' }
const post = (m, ruta, cuerpo, h = buenos) => m('POST', ruta, h, Buffer.from(JSON.stringify(cuerpo ?? {})))
const j = (r) => JSON.parse(r.cuerpo.toString())

test('seguridad: solo el Host de la propia compu, Origin propio y JSON en las escrituras', async () => {
  const { manejar } = montar()
  assert.equal((await manejar('GET', '/api/panel', { host: 'localhost:8800' })).status, 200)
  assert.equal((await manejar('GET', '/api/panel', { host: 'evil.com' })).status, 403) // DNS rebinding
  assert.equal((await manejar('GET', '/api/panel', {})).status, 403)
  assert.equal((await post(manejar, '/api/oficinas', { nombre: 'x' }, { ...buenos, origin: 'http://evil.com' })).status, 403)
  assert.equal((await post(manejar, '/api/oficinas', { nombre: 'x' }, { host: buenos.host, 'content-type': 'application/json' })).status, 403) // sin Origin
  assert.equal((await post(manejar, '/api/oficinas', { nombre: 'x' }, { ...buenos, 'content-type': 'text/plain' })).status, 415)
  assert.equal((await manejar('DELETE', '/api/oficinas/ana', { host: buenos.host, origin: 'http://evil.com', 'content-type': 'application/json' })).status, 403)
})

test('la página se sirve y solo esos archivos', async () => {
  const { manejar } = montar()
  const r = await manejar('GET', '/', { host: 'localhost:8800' })
  assert.equal(r.status, 200); assert.match(r.tipo, /html/)
  assert.equal((await manejar('GET', '/panel.js', { host: 'localhost:8800' })).status, 200)
  assert.equal((await manejar('GET', '/../lib/docker.mjs', { host: 'localhost:8800' })).status, 404)
  assert.equal((await manejar('GET', '/server.mjs', { host: 'localhost:8800' })).status, 404)
})

test('flujo: crear una oficina, verla en el estado y borrarla', async () => {
  const { manejar, docker } = montar()
  const c = await post(manejar, '/api/oficinas', { nombre: 'Ana', acceso: 'local' })
  assert.equal(c.status, 200)
  const e = j(await manejar('GET', '/api/panel', { host: 'localhost:8800' }))
  assert.deepEqual(e.oficinas.map((o) => o.id), ['ana'])
  assert.equal(e.docker.ok, true)
  assert.equal((await manejar('DELETE', '/api/oficinas/ana?datos=1', buenos)).status, 200)
  assert.equal(docker.cs.size, 0)
  assert.equal((await post(manejar, '/api/oficinas', { nombre: '' })).status, 400)
  assert.equal((await manejar('DELETE', '/api/oficinas/NADA', buenos)).status, 404)
})

test('voz: no se activa sin el modelo bajado ni sin whisper; al activar se guarda y arranca; las oficinas nuevas la usan', async () => {
  const { manejar, panel, config, servidor, docker } = montar()
  assert.match(j(await post(manejar, '/api/voz/activar', { id: 'base' })).error, /bajá el modelo/)
  const m = MODELOS.find((x) => x.id === 'base')
  fs.mkdirSync(config.modelos, { recursive: true }); fs.writeFileSync(path.join(config.modelos, m.archivo), Buffer.alloc(m.bytes))
  assert.equal((await post(manejar, '/api/voz/activar', { id: 'base' })).status, 200)
  assert.equal(config.get('vozModelo'), 'base')
  assert.deepEqual(servidor.iniciados, ['base'])
  await post(manejar, '/api/oficinas', { nombre: 'Ana', voz: true })
  assert.equal(docker.cs.get('oficina-ana').env.HQ_VOZ_URL, 'http://host.docker.internal:8178')
  await post(manejar, '/api/oficinas', { nombre: 'Beto', voz: false })
  assert.equal(docker.cs.get('oficina-beto').env.HQ_VOZ_URL, undefined)
  assert.match(j(await post(manejar, '/api/voz/borrar', { id: 'base' })).error, /activo/)
  await post(manejar, '/api/voz/apagar')
  assert.equal(config.get('vozModelo'), null)
  // sin voz activa, pedir «voz» no la pone
  await post(manejar, '/api/oficinas', { nombre: 'Carla', voz: true })
  assert.equal(docker.cs.get('oficina-carla').env.HQ_VOZ_URL, undefined)
  void panel
})

test('probar la voz desde un contenedor: usa la imagen de la oficina y la dirección que ven las oficinas', async () => {
  const { manejar, servidor, docker } = montar()
  assert.equal(j(await post(manejar, '/api/voz/probar')).ok, false)
  servidor.estado = 'listo'
  const r = j(await post(manejar, '/api/voz/probar'))
  assert.equal(r.ok, true)
  const l = docker.llamadas.find((x) => x.startsWith('run --rm'))
  assert.ok(l.includes('host.docker.internal:host-gateway') && l.includes('cherry-office:local') && l.includes('host.docker.internal:8178'))
})

test('el arranque del panel levanta la voz que estaba activa', async () => {
  const { panel, config, servidor } = montar()
  const m = MODELOS.find((x) => x.id === 'tiny')
  fs.mkdirSync(config.modelos, { recursive: true }); fs.writeFileSync(path.join(config.modelos, m.archivo), Buffer.alloc(m.bytes))
  config.poner({ vozModelo: 'tiny' })
  await panel.arrancar()
  assert.deepEqual(servidor.iniciados, ['tiny'])
})

test('Docker: distingue que falte el comando de que el daemon esté apagado', async () => {
  const con = (error) => new Docker({ ejecutar: async () => ({ codigo: 1, salida: '', error }) })
  assert.match((await con('spawn docker ENOENT').disponible()).error, /No encuentro Docker/)
  assert.match((await con('failed to connect to the docker API at unix:///var/run/docker.sock; no such file or directory').disponible()).error, /Docker Desktop/)
  assert.deepEqual(await new Docker({ ejecutar: async () => ({ codigo: 0, salida: '29.1\n', error: '' }) }).disponible(), { ok: true, version: '29.1' })
})

test('vincular por la API del panel: pide el código con la clave de esa oficina y la revoca; solo con Origin propio', async () => {
  const docker = new DockerFalso(), config = new Config(tmp()), llamadas = []
  const { Oficinas } = await import('../lib/oficinas.mjs')
  const oficinas = new Oficinas({ docker, config, imagen: docker.imagen, hacerEstado: async () => true, puertoLibreFn: async () => 8765, ip: () => '',
    llamar: async (puerto, clave, m, ruta, cuerpo) => { llamadas.push([puerto, m, ruta, cuerpo, clave.length]); return ruta === '/api/dispositivos' ? { dispositivos: [] } : { codigo: 'ABC', ruta: '/entrar/ABC', expira: 1 } } })
  const panel = new Panel({ config, docker, repo: tmp(), buscarBin: () => '/x', oficinas })
  const manejar = crearManejador({ panel, puerto: 8800, raizUI: path.resolve(import.meta.dirname, '../ui') })
  await post(manejar, '/api/oficinas', { nombre: 'Ana', acceso: 'local' })
  const r = await post(manejar, '/api/oficinas/ana/codigo', { tipo: 'navegador', donde: 'aqui' })
  assert.equal(j(r).url, 'http://localhost:8765/entrar/ABC')
  assert.deepEqual(llamadas[0], [8765, 'POST', '/api/dispositivos/codigo', { tipo: 'navegador', base: 'http://localhost:8765' }, 64])
  assert.equal((await post(manejar, '/api/oficinas/ana/codigo', { tipo: 'navegador' }, { host: buenos.host, 'content-type': 'application/json', origin: 'http://evil.com' })).status, 403)
  assert.equal((await post(manejar, '/api/oficinas/ana/codigo', { tipo: 'otro' })).status, 400)
  assert.deepEqual(j(await manejar('GET', '/api/oficinas/ana/dispositivos', { host: buenos.host })), { dispositivos: [] })
  assert.equal((await manejar('DELETE', '/api/oficinas/ana/dispositivos/x1', buenos)).status, 200)
  assert.equal(llamadas.at(-1)[1], 'DELETE')
})

test('imagen vieja: el repo en otro commit que la imagen lo avisa; la imagen se arma anotando el commit; actualizar por la API', async () => {
  const docker = new DockerFalso(), config = new Config(tmp())
  const servidor = { binario: null, estado: 'apagado', info() { return { estado: this.estado } }, async iniciar() {}, async detener() {} }
  let commit = 'aaaaaaa1'
  const repo = tmp(); fs.writeFileSync(path.join(repo, 'Dockerfile'), 'FROM x')
  docker.construirImagen = async (ctx, alLinea, c) => { docker.armadaCon = c; return { ok: true } }
  const panel = new Panel({ config, docker, repo, buscarBin: () => undefined, servidor, commitRepo: () => commit })
  const manejar = crearManejador({ panel, puerto: 8800, raizUI: path.resolve(import.meta.dirname, '../ui') })
  docker.imagenCommit = 'aaaaaaa1'
  assert.equal((await panel.estado()).imagen.vieja, false)
  commit = 'bbbbbbb2' // git pull
  assert.equal((await panel.estado()).imagen.vieja, true)
  panel.construirImagen()
  await new Promise((r) => setImmediate(r))
  assert.equal(docker.armadaCon, 'bbbbbbb2')
  await post(manejar, '/api/oficinas', { nombre: 'Ana' })
  docker.imagenId = 'sha256:dos'
  assert.equal(j(await manejar('GET', '/api/panel', { host: 'localhost:8800' })).oficinas[0].desactualizada, true)
  assert.deepEqual(j(await post(manejar, '/api/oficinas/actualizar')).actualizadas, ['ana'])
  assert.equal(j(await manejar('GET', '/api/panel', { host: 'localhost:8800' })).oficinas[0].desactualizada, false)
  assert.equal((await post(manejar, '/api/oficinas/ana/actualizar')).status, 200)
})
