import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Descargas, MODELOS, ServidorVoz, buscar, modeloPorId } from '../lib/voz.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'panel-voz-'))
const esperar = async (cond, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return; await new Promise((r) => setTimeout(r, 20)) } throw new Error('no pasó a tiempo') }

test('el catálogo: ids únicos, archivos de whisper.cpp y tamaños', () => {
  assert.equal(new Set(MODELOS.map((m) => m.id)).size, MODELOS.length)
  for (const m of MODELOS) assert.match(m.archivo, /^ggml-.*\.bin$/), assert.ok(m.bytes > 1e7)
  assert.equal(modeloPorId('nada'), undefined)
})

test('buscar: la variable manda; si no, el PATH y los lugares de Homebrew', () => {
  assert.equal(buscar('whisper-server', { env: { WHISPER_SERVER_BIN: '/x/ws' }, variable: 'WHISPER_SERVER_BIN' }), '/x/ws')
  assert.equal(buscar('whisper-server', { env: { PATH: '/a:/b' }, existe: (f) => f === path.join('/b', 'whisper-server'), plataforma: 'linux' }), path.join('/b', 'whisper-server'))
  assert.equal(buscar('whisper-server', { env: { PATH: '' }, existe: (f) => f === '/opt/homebrew/bin/whisper-server', plataforma: 'darwin' }), '/opt/homebrew/bin/whisper-server')
  assert.equal(buscar('nada', { env: { PATH: '/a' }, existe: () => false }), undefined)
})

const m = { id: 't', archivo: 'ggml-t.bin', bytes: 10 }
const respuesta = (cuerpo, ok = true, status = 200) => ({ ok, status, headers: new Headers({ 'content-length': String(cuerpo.length) }), body: new Response(cuerpo).body })

test('descarga: baja a .part, verifica el tamaño y recién ahí queda como listo', async () => {
  const d = new Descargas({ carpeta: tmp(), fetchear: async (url) => { assert.ok(url.endsWith('/ggml-t.bin')); return respuesta(Buffer.alloc(10, 1)) } })
  assert.equal(d.estado(m).estado, 'sin_bajar')
  d.iniciar(m)
  await esperar(() => d.estado(m).estado === 'listo')
  assert.ok(d.descargado(m))
  assert.equal(fs.existsSync(d.ruta(m) + '.part'), false)
})

test('descarga incompleta o con error: no queda como listo y se puede reintentar', async () => {
  let n = 0
  const d = new Descargas({ carpeta: tmp(), fetchear: async () => (++n === 1 ? respuesta(Buffer.alloc(4)) : respuesta('x', false, 503)) })
  d.iniciar(m)
  await esperar(() => d.estado(m).estado === 'error')
  assert.match(d.estado(m).error, /incompleta/)
  assert.equal(d.descargado(m), false)
  assert.equal(fs.existsSync(d.ruta(m) + '.part'), false)
  d.iniciar(m) // reintenta
  await esperar(() => /503/.test(d.estado(m).error ?? ''))
})

test('un .part suelto de una descarga cortada no cuenta como modelo', () => {
  const d = new Descargas({ carpeta: tmp() })
  fs.writeFileSync(d.ruta(m), Buffer.alloc(3))
  assert.equal(d.descargado(m), false)
})

// whisper-server falso: un script de Node que escucha en --port y se cierra con SIGTERM
const falso = (dir, { muereAlArrancar = false } = {}) => {
  const f = path.join(dir, 'ws.mjs')
  fs.writeFileSync(f, `import http from 'node:http'\nconst a = process.argv.slice(2), puerto = Number(a[a.indexOf('--port') + 1])\nconsole.error('args ' + a.join(' '))\n${muereAlArrancar ? 'process.exit(3)' : "http.createServer((q, r) => r.end('ok')).listen(puerto, '127.0.0.1')"}\n`)
  return f
}
const puertoLibre = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)) }) })
import { spawn } from 'node:child_process'
const spawnNode = (script, args, op) => spawn(process.execPath, [script, ...args], op)

test('el servidor de voz arranca con los argumentos de whisper.cpp y responde', async () => {
  const dir = tmp(), puerto = await puertoLibre()
  const s = new ServidorVoz({ binario: 'ws', ffmpeg: true, puerto, host: '127.0.0.1', spawnar: (b, a, o) => spawnNode(falso(dir), a, o), tiempoArranque: 5000 })
  const r = await s.iniciar('base', '/modelos/ggml-base.bin')
  assert.equal(r.estado, 'listo')
  const a = s.argumentos('/modelos/ggml-base.bin').join(' ')
  assert.match(a, /--inference-path \/v1\/audio\/transcriptions/)
  assert.match(a, /--language auto/)
  assert.match(a, /--convert/)
  assert.match(new ServidorVoz({ binario: 'ws', ffmpeg: false, puerto: 1, host: 'h' }).argumentos('m').join(' '), /^((?!--convert).)*$/)
  await s.detener()
  assert.equal(s.info().estado, 'apagado')
  assert.equal((await fetch(`http://127.0.0.1:${puerto}/`).catch(() => null)), null) // ya no escucha
})

test('si whisper-server se cierra al arrancar o no está, queda en error con el motivo', async () => {
  const dir = tmp(), puerto = await puertoLibre()
  const s = new ServidorVoz({ binario: 'ws', puerto, host: '127.0.0.1', spawnar: (b, a, o) => spawnNode(falso(dir, { muereAlArrancar: true }), a, o), tiempoArranque: 3000 })
  const r = await s.iniciar('base', 'm')
  assert.equal(r.estado, 'error')
  assert.match(r.error, /se cerró \(3\)/)
  const sin = await new ServidorVoz({ binario: undefined, puerto, host: 'h' }).iniciar('base', 'm')
  assert.match(sin.error, /Falta whisper\.cpp/)
})

test('cambiar de modelo reinicia el servidor', async () => {
  const dir = tmp(), puerto = await puertoLibre(), modelos = []
  const s = new ServidorVoz({ binario: 'ws', puerto, host: '127.0.0.1', spawnar: (b, a, o) => { modelos.push(a[1]); return spawnNode(falso(dir), a, o) }, tiempoArranque: 5000 })
  await s.iniciar('base', 'A.bin'); await s.iniciar('small', 'B.bin')
  assert.deepEqual(modelos, ['A.bin', 'B.bin'])
  assert.equal(s.info().modelo, 'small')
  await s.detener()
})
