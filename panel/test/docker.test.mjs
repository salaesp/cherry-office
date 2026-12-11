import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { dirsDocker, entornoDocker } from '../lib/docker.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'panel-docker-'))
const casa = (cfg, extra = []) => {
  const home = tmp()
  fs.mkdirSync(path.join(home, '.docker', 'contexts'), { recursive: true })
  for (const f of extra) fs.mkdirSync(path.join(home, f), { recursive: true })
  if (cfg) fs.writeFileSync(path.join(home, '.docker', 'config.json'), JSON.stringify(cfg))
  return home
}

test('el PATH suma los lugares de Docker Desktop y Homebrew sin repetir', () => {
  const home = casa(null)
  const e = entornoDocker({ env: { PATH: '/usr/bin:/bin' }, home, plataforma: 'darwin', carpetaTmp: path.join(tmp(), 'cfg') })
  const dirs = e.PATH.split(':')
  assert.ok(dirs.includes('/Applications/Docker.app/Contents/Resources/bin'))
  assert.ok(dirs.includes(path.join(home, '.docker', 'bin')))
  assert.ok(dirs.includes('/opt/homebrew/bin'))
  assert.equal(dirs.filter((d) => d === '/usr/bin').length, 1)
  assert.equal(e.DOCKER_CONFIG, undefined)
  assert.deepEqual(dirsDocker({ plataforma: 'win32' }), [])
})

test('si el ayudante del llavero está, la configuración queda como está', () => {
  const home = casa({ credsStore: 'osxkeychain' })
  const bin = path.join(home, '.docker', 'bin'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'docker-credential-osxkeychain'), '')
  const e = entornoDocker({ env: { PATH: '' }, home, plataforma: 'darwin', carpetaTmp: path.join(tmp(), 'cfg') })
  assert.equal(e.DOCKER_CONFIG, undefined)
})

test('si falta el ayudante (docker-credential-osxkeychain), usa una copia sin credsStore y conserva contextos y auths', () => {
  const home = casa({ credsStore: 'osxkeychain', currentContext: 'colima', auths: { 'ghcr.io': {} }, credHelpers: { 'gcr.io': 'gcloud' } })
  const carpetaTmp = path.join(tmp(), 'cfg')
  const e = entornoDocker({ env: { PATH: '/nada' }, home, plataforma: 'darwin', carpetaTmp, existe: (f) => !f.includes('docker-credential-') && fs.existsSync(f) })
  assert.equal(e.DOCKER_CONFIG, carpetaTmp)
  const cfg = JSON.parse(fs.readFileSync(path.join(carpetaTmp, 'config.json'), 'utf8'))
  assert.equal(cfg.credsStore, undefined)
  assert.deepEqual(cfg.credHelpers, {})
  assert.equal(cfg.currentContext, 'colima')
  assert.deepEqual(cfg.auths, { 'ghcr.io': {} })
  assert.equal(fs.realpathSync(path.join(carpetaTmp, 'contexts')), fs.realpathSync(path.join(home, '.docker', 'contexts')))
})

test('sin config.json o con uno roto no inventa nada', () => {
  const home = casa(null)
  fs.writeFileSync(path.join(home, '.docker', 'config.json'), '{roto')
  assert.equal(entornoDocker({ env: { PATH: '' }, home, plataforma: 'darwin', carpetaTmp: path.join(tmp(), 'cfg') }).DOCKER_CONFIG, undefined)
})
