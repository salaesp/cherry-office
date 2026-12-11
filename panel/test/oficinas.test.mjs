import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Config } from '../lib/config.mjs'
import { Oficinas, argsApp, claveAdminDe, argsTailscale, configServe, hostsDe, idLibre, interpretarTailscale, slug, zonaLocal } from '../lib/oficinas.mjs'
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
  await assert.rejects(o.crear({ nombre: 'Ana', acceso: 'otro' }), /Acceso/)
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

test('la oficina corre con la zona horaria de la compu (TZ), no en UTC', async () => {
  const { docker, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'local' })
  assert.equal(docker.cs.get('oficina-ana').env.TZ, zonaLocal())
  assert.equal(argsApp({ id: 'x', nombre: 'X', puerto: 1, acceso: 'local', imagen: 'i', zona: 'America/Argentina/Buenos_Aires' }).includes('TZ=America/Argentina/Buenos_Aires'), true)
})

test('toda oficina nueva nace protegida: HQ_AUTH, su clave de administración (distinta en cada una) y la etiqueta', async () => {
  const { docker, config, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'local' })
  await o.crear({ nombre: 'Beto', acceso: 'local' })
  const a = docker.cs.get('oficina-ana'), b = docker.cs.get('oficina-beto')
  assert.equal(a.env.HQ_AUTH, '1')
  assert.equal(a.etiquetas['cherry-office.auth'], '1')
  assert.equal(a.env.HQ_CLAVE_ADMIN, claveAdminDe(config.secreto(), 'ana'))
  assert.notEqual(a.env.HQ_CLAVE_ADMIN, b.env.HQ_CLAVE_ADMIN)
  assert.match(a.env.HQ_CLAVE_ADMIN, /^[0-9a-f]{64}$/)
  assert.equal(a.env.HQ_URL_PUBLICA, undefined) // sin dirección pública todavía
  assert.equal(new Config(config.carpeta).secreto(), config.secreto()) // el secreto se guarda: las claves no cambian al reabrir el panel
})

test('internet: Tailscale con Funnel; con tailscale a secas, no', async () => {
  const { docker, config, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'internet' })
  await o.crear({ nombre: 'Beto', acceso: 'tailscale' })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(config.ts, 'ana', 'serve.json'), 'utf8')).AllowFunnel, { '${TS_CERT_DOMAIN}:443': true })
  assert.equal(JSON.parse(fs.readFileSync(path.join(config.ts, 'beto', 'serve.json'), 'utf8')).AllowFunnel, undefined)
  assert.ok(docker.cs.has('oficina-ana-ts'))
  assert.equal((await o.listar())[0].acceso, 'internet')
})

test('al saber su nombre en Tailscale, la oficina se rehace con HQ_URL_PUBLICA y conserva la protección', async () => {
  const { docker, config, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'internet' })
  docker.status['oficina-ana-ts'] = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'oficina-ana.tail9.ts.net.' } })
  await o.listar()
  const app = docker.cs.get('oficina-ana')
  assert.equal(app.env.HQ_URL_PUBLICA, 'https://oficina-ana.tail9.ts.net')
  assert.equal(app.env.HQ_AUTH, '1')
  assert.equal(app.env.HQ_CLAVE_ADMIN, claveAdminDe(config.secreto(), 'ana'))
})

test('Funnel apagado en su red: el estado dice cuál es el enlace para habilitarlo', () => {
  const run = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'oficina-ana.tail1.ts.net.' } })
  const e = interpretarTailscale(run, 'Funnel not enabled. Enable it at https://login.tailscale.com/f/funnel?node=abc123')
  assert.deepEqual(e, { estado: 'falta-funnel', dns: 'oficina-ana.tail1.ts.net', url: 'https://login.tailscale.com/f/funnel?node=abc123' })
})

test('el estado de Claude se pide con la clave de administración de esa oficina', async () => {
  const pedidos = []
  const { config, o } = montar({ hacerEstado: async (puerto, clave) => { pedidos.push([puerto, clave]); return true } })
  await o.crear({ nombre: 'Ana', acceso: 'local' })
  await o.listar()
  assert.deepEqual(pedidos, [[8765, claveAdminDe(config.secreto(), 'ana')]])
})

test('vincular: pide el código a la oficina con su clave y arma el enlace según desde dónde se entra', async () => {
  const llamadas = []
  const { docker, config, o } = montar({ llamar: async (puerto, clave, m, ruta, cuerpo) => {
    llamadas.push([puerto, clave, m, ruta, cuerpo])
    return ruta === '/api/dispositivos' ? { dispositivos: [{ id: 'x1', nombre: 'Pixel' }] } : { codigo: 'COD123', ruta: '/entrar/COD123', expira: 5 }
  } })
  await o.crear({ nombre: 'Ana', acceso: 'internet' })
  const clave = claveAdminDe(config.secreto(), 'ana')
  await assert.rejects(o.codigo('ana', 'navegador'), /Tailscale/) // todavía sin dirección pública
  docker.cs.get('oficina-ana').etiquetas['cherry-office.dns'] = 'oficina-ana.tail9.ts.net'
  const afuera = await o.codigo('ana', 'navegador', 'afuera')
  assert.equal(afuera.url, 'https://oficina-ana.tail9.ts.net/entrar/COD123')
  assert.equal((await o.codigo('ana', 'navegador', 'aqui')).url, 'http://localhost:8765/entrar/COD123')
  const cel = await o.codigo('ana', 'celular')
  assert.deepEqual([cel.codigo, cel.direccion, cel.url], ['COD123', 'https://oficina-ana.tail9.ts.net', undefined])
  assert.deepEqual(llamadas[0], [8765, clave, 'POST', '/api/dispositivos/codigo', { tipo: 'navegador', base: 'https://oficina-ana.tail9.ts.net' }])
  assert.equal((await o.dispositivos('ana'))[0].nombre, 'Pixel')
  await o.renombrar('ana', 'x1', 'Celu de Sol')
  assert.deepEqual(llamadas.at(-1).slice(2), ['PATCH', '/api/dispositivos/x1', { nombre: 'Celu de Sol' }])
  await o.revocar('ana', 'x1')
  assert.deepEqual(llamadas.at(-1).slice(2, 4), ['DELETE', '/api/dispositivos/x1'])
  await assert.rejects(o.codigo('ana', 'ticket'), /Tipo/)
  await assert.rejects(o.codigo('nada', 'navegador'), /No encuentro/)
})

test('una oficina vieja (sin protección) no tiene nada que vincular, y no se le manda clave', async () => {
  const { docker, o } = montar({ llamar: async () => { throw new Error('no debería llamar') } })
  await o.crear({ nombre: 'Ana', acceso: 'local' })
  docker.cs.get('oficina-ana').etiquetas['cherry-office.auth'] = ''
  await assert.rejects(o.codigo('ana', 'navegador'), /sin protección/)
  const pedidos = []
  const m = montar({ hacerEstado: async (...a) => { pedidos.push(a); return true } })
  await m.o.crear({ nombre: 'Vieja', acceso: 'local' })
  m.docker.cs.get('oficina-vieja').etiquetas['cherry-office.auth'] = ''
  await m.o.listar()
  assert.deepEqual(pedidos, [[8765, '']])
})

test('actualizar: después de preparar otra imagen, la oficina figura con la versión anterior y se rehace con todo lo suyo', async () => {
  const { docker, o } = montar()
  await o.crear({ nombre: 'Ana', acceso: 'tailscale', voz: true, vozUrl: 'http://host.docker.internal:8178' })
  docker.status['oficina-ana-ts'] = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'oficina-ana.tail9.ts.net.' } })
  await o.listar() // toma el nombre de Tailscale
  assert.equal((await o.listar())[0].desactualizada, false)
  const antes = docker.cs.get('oficina-ana')
  docker.imagenId = 'sha256:dos' // «Preparar imagen» con el repo nuevo
  assert.equal((await o.listar())[0].desactualizada, true)
  await o.reiniciar('ana') // reiniciar no cambia la imagen del contenedor
  assert.equal((await o.listar())[0].desactualizada, true)
  await o.actualizar('ana')
  const despues = docker.cs.get('oficina-ana')
  assert.equal(despues.imagen, 'sha256:dos')
  assert.equal((await o.listar())[0].desactualizada, false)
  for (const k of ['HQ_HOSTS', 'HQ_VOZ_URL', 'HQ_AUTH', 'HQ_CLAVE_ADMIN', 'HQ_URL_PUBLICA']) assert.equal(despues.env[k], antes.env[k], k)
  assert.deepEqual(despues.etiquetas, antes.etiquetas)
  assert.ok(despues.args.join(' ').includes('oficina-ana-datos:/datos'))
  assert.ok(docker.cs.has('oficina-ana-ts')) // el Tailscale no se toca
  await assert.rejects(o.actualizar('nada'), /No encuentro/)
})

test('actualizar todas: solo las que corren con la imagen anterior', async () => {
  const { docker, o } = montar()
  await o.crear({ nombre: 'Ana' }); await o.crear({ nombre: 'Beto' }); await o.crear({ nombre: 'Caro' })
  docker.imagenId = 'sha256:dos'
  await o.actualizar('beto') // ya al día
  await o.parar('caro')
  assert.deepEqual(await o.actualizarTodas(), ['ana'])
  assert.equal(docker.cs.get('oficina-caro').imagen, 'sha256:uno')
  docker.hayImagen = false
  await assert.rejects(o.actualizarTodas(), /preparar la imagen/)
})
