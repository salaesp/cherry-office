import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Config } from '../lib/config.mjs'
import { crearManejadorOficinas } from '../lib/http.mjs'
import { Panel } from '../lib/panel.mjs'
import { gitReal } from '../lib/actualizar.mjs'
import { DockerFalso } from './falso.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'panel-a-'))
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** Un remoto, el clon del panel (con Dockerfile) y otro clon para empujar commits nuevos. */
function armar() {
  const raiz = tmp(), remoto = path.join(raiz, 'r.git'), repo = path.join(raiz, 'repo'), otro = path.join(raiz, 'otro')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remoto])
  git(raiz, 'clone', '-q', remoto, repo); git(repo, 'checkout', '-q', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'Dockerfile'), 'FROM x\n')
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'inicio'); git(repo, 'push', '-q', '-u', 'origin', 'main')
  git(raiz, 'clone', '-q', remoto, otro)
  const docker = new DockerFalso(), config = new Config(tmp())
  docker.imagenCommit = git(repo, 'rev-parse', 'HEAD')
  const imagenes = new Map([[docker.imagenId, docker.imagenCommit]])
  docker.imagenInfo = async (img) => { const id = img && img !== docker.imagen ? img : docker.imagenId; return imagenes.has(id) ? { id, commit: imagenes.get(id) } : null }
  docker.construirImagen = async (ctx, alLinea, commit) => { docker.imagenId = `sha256:${commit.slice(0, 8)}`; imagenes.set(docker.imagenId, commit); return { ok: true } }
  const servidor = { binario: null, estado: 'apagado', info() { return { estado: this.estado } }, async iniciar() {}, async detener() {} }
  const panel = new Panel({ config, docker, repo, buscarBin: () => undefined, servidor, git: gitReal(repo) })
  panel.oficinas.hacerEstado = async () => true
  return { repo, otro, docker, panel, manejar: crearManejadorOficinas({ panel }) }
}
const pedir = async (manejar, m, id, clave) => { const r = await manejar(m, '/oficina/actualizacion', { 'x-oficina': id, authorization: `Bearer ${clave}` }); return { status: r.status, json: JSON.parse(r.cuerpo.toString()) } }
const esperar = async (f) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 30)) } throw new Error('no terminó') }

test('la oficina se crea sabiendo cómo pedirle al panel que la actualice', async () => {
  const { docker, panel } = armar()
  await panel.oficinas.crear({ nombre: 'Luis' })
  const env = docker.cs.get('oficina-luis').env
  assert.equal(env.HQ_PANEL_URL, 'http://host.docker.internal:8799')
  assert.equal(env.HQ_OFICINA_ID, 'luis')
  assert.equal(env.HQ_CLAVE_ADMIN, panel.oficinas.claveDe('luis'))
})

test('puerta de las oficinas: solo con la clave de esa oficina y solo esa ruta', async () => {
  const { panel, manejar } = armar()
  await panel.oficinas.crear({ nombre: 'Luis' })
  assert.equal((await pedir(manejar, 'GET', 'luis', 'otra')).status, 401)
  assert.equal((await pedir(manejar, 'GET', 'ana', panel.oficinas.claveDe('luis'))).status, 401)
  assert.equal((await manejar('GET', '/api/panel', {})).status, 404)
  assert.equal((await pedir(manejar, 'GET', 'nadie', panel.oficinas.claveDe('nadie'))).status, 400) // clave bien, pero no existe
  assert.equal((await pedir(manejar, 'GET', 'luis', panel.oficinas.claveDe('luis'))).status, 200)
})

test('desde la oficina: ve los commits nuevos, pide actualizar y el panel trae, prepara la imagen y rehace todas', async () => {
  const { repo, otro, docker, panel, manejar } = armar()
  await panel.oficinas.crear({ nombre: 'Luis' }); await panel.oficinas.crear({ nombre: 'Ana' })
  const clave = panel.oficinas.claveDe('luis')
  let e = (await pedir(manejar, 'GET', 'luis', clave)).json
  assert.equal(e.pendientes, 0); assert.equal(e.docker, true); assert.equal(e.actual.commit, git(repo, 'rev-parse', 'HEAD'))
  fs.writeFileSync(path.join(otro, 'nuevo.txt'), 'x'); git(otro, 'add', '.'); git(otro, 'commit', '-qm', 'Algo nuevo'); git(otro, 'push', '-q')
  e = (await pedir(manejar, 'GET', 'luis', clave)).json
  assert.deepEqual(e.nuevos.map((c) => c.titulo), ['Algo nuevo'])
  const antes = e.actual.commit
  assert.equal((await pedir(manejar, 'POST', 'luis', clave)).status, 202)
  await esperar(async () => !panel.actualizador.corriendo)
  assert.equal(panel.actualizador.ultima().ok, true, panel.actualizador.ultima().salida)
  const nuevo = git(otro, 'rev-parse', 'HEAD')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), nuevo)
  for (const n of ['oficina-luis', 'oficina-ana']) assert.equal(docker.cs.get(n).imagen, `sha256:${nuevo.slice(0, 8)}`)
  e = (await pedir(manejar, 'GET', 'luis', clave)).json
  assert.notEqual(e.actual.commit, antes) // la obra de la oficina recarga la página
  assert.equal(e.actual.commit, nuevo); assert.equal(e.pendientes, 0); assert.equal(e.ultima.ok, true)
})

test('con cambios locales en el repo de la compu no actualiza y la oficina lo ve', async () => {
  const { repo, panel, manejar } = armar()
  await panel.oficinas.crear({ nombre: 'Luis' })
  const clave = panel.oficinas.claveDe('luis')
  fs.writeFileSync(path.join(repo, 'Dockerfile'), 'FROM y\n')
  assert.equal((await pedir(manejar, 'GET', 'luis', clave)).json.cambiosLocales, true)
  await pedir(manejar, 'POST', 'luis', clave)
  await esperar(async () => !panel.actualizador.corriendo)
  const u = (await pedir(manejar, 'GET', 'luis', clave)).json.ultima
  assert.equal(u.ok, false); assert.match(u.salida, /cambios locales/)
})

test('una oficina con la imagen anterior (ya bajado y preparado) también tiene algo que actualizar', async () => {
  const { docker, panel, manejar } = armar()
  await panel.oficinas.crear({ nombre: 'Luis' })
  docker.cs.get('oficina-luis').imagen = 'sha256:vieja' // imagen de antes, sin el commit anotado
  const e = (await pedir(manejar, 'GET', 'luis', panel.oficinas.claveDe('luis'))).json
  assert.equal(e.pendientes, 1); assert.match(e.actual.commit, /^imagen-vieja/)
})
