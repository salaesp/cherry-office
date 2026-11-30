import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Config } from '../lib/config.mjs'
import { Oficinas, argsApp, argsTailscale, configServe, hostsDe, idLibre, interpretarTailscale, slug } from '../lib/oficinas.mjs'
import { DockerFalso } from './falso.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'panel-'))
const montar = (extra = {}) => {
  const docker = new DockerFalso(), config = new Config(tmp())
  const o = new Oficinas({ docker, config, imagen: docker.imagen, hacerEstado: async () => false, ip: () => '192.168.1.20', puertoLibreFn: async (usados) => { let p = 8765; while (usados.has(p)) p++; return p }, ...extra })
  return { docker, config, o }
}

test('slug e id: sin tildes ni símbolos, y no se repite', () => {
  assert.equal(slug('Oficina de Ana ñandú!'), 'oficina-de-ana-nandu')
  assert.equal(slug('¡¡¡'), 'oficina')
  assert.equal(idLibre('Ana', new Set(['ana', 'ana-2'])), 'ana-3')
})

test('HQ_HOSTS: el puerto publicado (no el de adentro), el nombre del contenedor y el de Tailscale', () => {
  const h = hostsDe({ id: 'ana', puerto: 8766, dns: 'oficina-ana.tail1.ts.net', extra: 'Casa.local' }).split(',')
  for (const x of ['localhost:8766', '127.0.0.1:8766', 'oficina-ana', 'oficina-ana:8765', 'oficina-ana.tail1.ts.net', 'casa.local']) assert.ok(h.includes(x), x)
})

test('la oficina local se publica solo en 127.0.0.1; la de red, en todas las interfaces', () => {
  const base = { id: 'ana', nombre: 'Ana', puerto: 8766, voz: '', dns: '', imagen: 'img' }
  assert.ok(argsApp({ ...base, acceso: 'local' }).join(' ').includes('-p 127.0.0.1:8766:8765'))
  assert.ok(argsApp({ ...base, acceso: 'red', ip: '10.0.0.5' }).join(' ').includes('-p 0.0.0.0:8766:8765'))
  const conVoz = argsApp({ ...base, acceso: 'local', voz: 'http://host.docker.internal:8178' }).join(' ')
  assert.ok(conVoz.includes('HQ_VOZ_URL=http://host.docker.internal:8178'))
  assert.ok(!argsApp({ ...base, acceso: 'local' }).join(' ').includes('HQ_VOZ_URL'))
})

test('Tailscale: el serve apunta a la oficina por su nombre y la clave solo va si se dio', () => {
  const j = JSON.parse(configServe('ana'))
  assert.equal(j.Web['${TS_CERT_DOMAIN}:443'].Handlers['/'].Proxy, 'http://oficina-ana:8765')
  assert.ok(!argsTailscale({ id: 'ana', nombre: 'Ana', carpetaConfig: '/c' }).join(' ').includes('TS_AUTHKEY'))
  assert.ok(argsTailscale({ id: 'ana', nombre: 'Ana', carpetaConfig: '/c', claveAuth: 'tskey-x' }).join(' ').includes('TS_AUTHKEY=tskey-x'))
})

test('estado de Tailscale: autorizar, conectando, listo y falta HTTPS', () => {
  assert.deepEqual(interpretarTailscale(JSON.stringify({ BackendState: 'NeedsLogin', AuthURL: 'https://login.tailscale.com/a/abc' })), { estado: 'autorizar', url: 'https://login.tailscale.com/a/abc' })
  assert.equal(interpretarTailscale('basura').estado, 'iniciando')
  assert.equal(interpretarTailscale(JSON.stringify({ BackendState: 'Starting' })).estado, 'iniciando')
  const run = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'Oficina-Ana.tail1.ts.net.' } })
  assert.deepEqual(interpretarTailscale(run), { estado: 'listo', dns: 'oficina-ana.tail1.ts.net', direccion: 'https://oficina-ana.tail1.ts.net' })
  assert.equal(interpretarTailscale(run, 'serve: HTTPS not enabled, visit https://login.tailscale.com/f/serve?node=1').estado, 'falta-https')
  assert.equal(interpretarTailscale(JSON.stringify({ BackendState: 'Running', Self: { DNSName: '' } })).estado, 'sin-nombre')
})

test('crear: una oficina local lleva red, volumen, etiquetas y su puerto; la segunda toma otro puerto', async () => {
  const { docker, o } = montar()
  const a = await o.crear({ nombre: 'Oficina de Ana', acceso: 'local' })
  const b = await o.crear({ nombre: 'Oficina de Ana', acceso: 'local' })
  assert.deepEqual([a.id, a.puerto, b.id, b.puerto], ['oficina-de-ana', 8765, 'oficina-de-ana-2', 8766])
  assert.ok(docker.redes.has('oficina-oficina-de-ana-red'))
  const c = docker.cs.get('oficina-oficina-de-ana')
  assert.equal(c.etiquetas['cherry-office.nombre'], 'Oficina de Ana')
  assert.ok(c.args.join(' ').includes('oficina-oficina-de-ana-datos:/datos'))
  assert.equal(docker.cs.size, 2) // sin Tailscale no hay contenedor extra
})

test('crear con Tailscale: levanta el contenedor de Tailscale primero y escribe su serve.json', async () => {
  const { docker, config, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'tailscale' })
  assert.deepEqual([...docker.cs.keys()], ['oficina-ana-ts', 'oficina-ana'])
  assert.ok(fs.existsSync(path.join(config.ts, 'ana', 'serve.json')))
  const corridas = docker.llamadas.filter((l) => l.startsWith('run'))
  assert.ok(corridas[0].includes('tailscale/tailscale'))
  assert.ok(!corridas[0].includes('TS_AUTHKEY'))
})

test('crear: valida el nombre y el acceso, y si algo falla no deja restos', async () => {
  const { docker, o } = montar()
  await assert.rejects(o.crear({ nombre: '  ' }), /nombre/)
  await assert.rejects(o.crear({ nombre: 'Ana', acceso: 'internet' }), /Acceso/)
  docker.fallaEn = 'cherry-office:local'
  await assert.rejects(o.crear({ nombre: 'Ana', acceso: 'tailscale' }), /falló/)
  assert.equal(docker.cs.size, 0)
  assert.equal(docker.redes.size, 0)
})

test('listar: estado, sesión de Claude y el acceso de cada una', async () => {
  const { o } = montar({ hacerEstado: async (p) => p === 8765 })
  await o.crear({ nombre: 'Ana', acceso: 'local' })
  await o.crear({ nombre: 'Beto', acceso: 'red' })
  const l = await o.listar()
  assert.deepEqual(l.map((x) => [x.id, x.sesionClaude, x.acceso]), [['ana', true, 'local'], ['beto', false, 'red']])
  assert.equal(l[1].urlRed, 'http://192.168.1.20:8766')
})

test('cuando la persona autoriza Tailscale, la oficina se rehace con su nombre en HQ_HOSTS (y conserva el volumen)', async () => {
  const { docker, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'tailscale' })
  assert.equal((await o.listar())[0].tailscale.estado, 'iniciando') // nada en el status todavía
  docker.status['oficina-ana-ts'] = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'oficina-ana.tail9.ts.net.' } })
  const l = await o.listar()
  assert.equal(l[0].tailscale.direccion, 'https://oficina-ana.tail9.ts.net')
  const app = docker.cs.get('oficina-ana')
  assert.ok(app.env.HQ_HOSTS.split(',').includes('oficina-ana.tail9.ts.net'))
  assert.ok(app.args.join(' ').includes('oficina-ana-datos:/datos'))
  const antes = docker.llamadas.length
  await o.listar() // ya está al día: no se vuelve a rehacer
  assert.equal(docker.llamadas.slice(antes).filter((x) => x.startsWith('run')).length, 0)
})

test('parar y arrancar mueven los dos contenedores si hay Tailscale; borrar con datos saca los volúmenes', async () => {
  const { docker, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'tailscale' })
  await o.parar('ana')
  assert.deepEqual(docker.llamadas.filter((l) => l.startsWith('stop')), ['stop oficina-ana', 'stop oficina-ana-ts'])
  await o.arrancar('ana')
  assert.deepEqual(docker.llamadas.filter((l) => l.startsWith('start')), ['start oficina-ana-ts', 'start oficina-ana'])
  await o.borrar('ana', { datos: false })
  assert.equal(docker.llamadas.filter((l) => l.startsWith('volume rm')).length, 0)
  assert.equal(docker.cs.size, 0)
  await assert.rejects(o.parar('nada'), /No encuentro/)
})

test('borrar con datos saca el volumen de datos y el de Tailscale', async () => {
  const { docker, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'tailscale' })
  await o.borrar('ana', { datos: true })
  assert.deepEqual(docker.llamadas.filter((l) => l.startsWith('volume rm')), ['volume rm oficina-ana-datos', 'volume rm oficina-ana-ts-estado'])
})
