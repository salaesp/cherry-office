import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Config } from '../lib/config.mjs'
import { crearManejador } from '../lib/http.mjs'
import { Instalador } from '../lib/instalar.mjs'
import { Panel } from '../lib/panel.mjs'
import { MODELOS } from '../lib/voz.mjs'
import { DockerFalso } from './falso.mjs'

/** Un `brew` falso: emite líneas y se cierra con el código dado cuando se lo pide el test. */
function brewFalso() {
  const lanzados = []
  const spawnar = (bin, args) => {
    const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter()
    lanzados.push({ bin, args, p })
    return p
  }
  return { spawnar, lanzados }
}
const cerrar = (l, codigo = 0, lineas = []) => { for (const x of lineas) l.p.stdout.emit('data', x + '\n'); l.p.emit('close', codigo) }

test('solo instala lo de la lista, y solo si hay Homebrew', () => {
  const { spawnar, lanzados } = brewFalso()
  assert.throws(() => new Instalador({ brew: '/opt/homebrew/bin/brew', spawnar }).iniciar('rm -rf'), /no se puede instalar/)
  assert.throws(() => new Instalador({ brew: undefined, spawnar }).iniciar('ffmpeg'), /Falta Homebrew/)
  assert.equal(lanzados.length, 0)
})

test('instala con `brew install <fórmula>`, muestra la última línea y no deja instalar dos a la vez', () => {
  const { spawnar, lanzados } = brewFalso()
  const i = new Instalador({ brew: '/opt/homebrew/bin/brew', spawnar })
  i.iniciar('whisper-cpp')
  assert.deepEqual([lanzados[0].bin, lanzados[0].args], ['/opt/homebrew/bin/brew', ['install', 'whisper-cpp']])
  lanzados[0].p.stdout.emit('data', '==> Downloading whisper-cpp\n==> Pouring whisper-cpp\n')
  assert.deepEqual([i.info().instalando, i.info().linea], ['whisper-cpp', '==> Pouring whisper-cpp'])
  assert.throws(() => i.iniciar('ffmpeg'), /Ya se está instalando/)
  cerrar(lanzados[0])
  assert.equal(i.info().instalando, null)
  assert.equal(i.info().error, undefined)
})

test('si brew falla, el error dice qué programa y por qué', () => {
  const { spawnar, lanzados } = brewFalso()
  const i = new Instalador({ brew: '/b', spawnar })
  i.iniciar('ffmpeg')
  cerrar(lanzados[0], 1, ['Error: No such formula'])
  assert.match(i.info().error, /No pude instalar ffmpeg: Error: No such formula/)
  i.iniciar('ffmpeg') // se puede reintentar y el error viejo se va
  assert.equal(i.info().error, undefined)
})

test('en el panel: al terminar whisper-cpp se vuelve a buscar el programa y arranca la voz que estaba elegida', async () => {
  const { spawnar, lanzados } = brewFalso()
  let hay = false
  const buscarBin = (n) => (n === 'brew' ? '/b' : n === 'whisper-server' && hay ? '/opt/homebrew/bin/whisper-server' : undefined)
  const config = new Config(fs.mkdtempSync(path.join(os.tmpdir(), 'panel-i-')))
  const m = MODELOS.find((x) => x.id === 'tiny'); fs.mkdirSync(config.modelos, { recursive: true }); fs.writeFileSync(path.join(config.modelos, m.archivo), Buffer.alloc(m.bytes))
  config.poner({ vozModelo: 'tiny' })
  const servidor = { binario: undefined, ffmpeg: false, iniciados: [], info() { return { estado: 'apagado' } }, async iniciar(id) { this.iniciados.push(id) }, async detener() {} }
  const panel = new Panel({ config, docker: new DockerFalso(), repo: '/x', buscarBin, servidor, instalador: undefined })
  panel.instalador.spawnar = spawnar
  const manejar = crearManejador({ panel, puerto: 8800, raizUI: '/x' })
  const h = { host: 'localhost:8800', origin: 'http://localhost:8800', 'content-type': 'application/json' }
  assert.equal((await manejar('POST', '/api/voz/instalar', h, Buffer.from('{"que":"whisper-cpp"}'))).status, 200)
  assert.equal(panel.estadoVoz().instalador.instalando, 'whisper-cpp')
  assert.equal((await manejar('POST', '/api/voz/instalar', h, Buffer.from('{"que":"otra-cosa"}'))).status, 400)
  hay = true
  cerrar(lanzados[0])
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(servidor.binario, '/opt/homebrew/bin/whisper-server')
  assert.deepEqual(servidor.iniciados, ['tiny'])
  assert.equal(panel.estadoVoz().binario, '/opt/homebrew/bin/whisper-server')
})
