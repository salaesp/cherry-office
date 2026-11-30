#!/usr/bin/env node
// Corre la calibración contra una COPIA de tu base, en una segunda instancia de la oficina, y la tira al terminar:
// no queda ninguna charla, aviso ni costo de la prueba en tu base real.
//
//   node tools/calibrar-uso/aislado.mjs --modelos potente --intenso --paralelo --duracion 120 --forzar
//
// Todo lo que le pases se reenvía a calibrar.mjs (ver sus opciones). Además:
//   --puerto <n>       puerto de la copia (por defecto 8766; la oficina real sigue en 8765)
//   --real <url>       dónde está tu oficina real, para comprobar que no esté trabajando (por defecto http://localhost:8765)
//   --db <ruta>        la base a copiar (por defecto la de tu sistema, igual que limpiar.mjs)
//
// Qué hace:
//   1. Se niega si tu oficina real tiene agentes trabajando (la copia heredaría su trabajo a medias).
//   2. Copia SOLO hq.db (consistente, con VACUUM INTO) y config.json a una carpeta temporal. No copia la sesión de WhatsApp
//      ni las suscripciones push, así que la copia no escribe a nadie ni manda notificaciones.
//   3. Levanta el backend con esa carpeta: sin el programador/secretaría automáticos, sin WhatsApp, sin autoactualización
//      y en solo lectura (ningún agente escribe ni corre comandos).
//   4. Corre calibrar.mjs contra la copia y, pase lo que pase, apaga la copia y borra la carpeta temporal.
//
// Los archivos de la oficina quedan a salvo: la copia corre con HQ_SOLO_LECTURA=1, que veta Edit, Write, NotebookEdit y Bash
// en todas las corridas de los agentes (un veto le gana a cualquier ruta o regla que el agente tenga permitida).
// Qué NO aísla: la cuenta de Claude es la misma: no uses Claude en otro lado mientras corre. Linux y macOS.
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d }
const aqui = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(aqui, '../..')
const PUERTO = Number(opt('puerto', '8766'))
const REAL = opt('real', 'http://localhost:8765').replace(/\/$/, '')
const sale = (m, c = 1) => { console.error('\n✗ ' + m); process.exit(c) }
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

if (process.platform === 'win32') sale('Por ahora solo Linux y macOS.')

function carpetaDatos() {
  const dado = opt('db')
  if (dado) return path.dirname(path.resolve(dado.replace(/^~(?=$|\/)/, os.homedir())))
  const env = process.env.HQ_DATA_DIR?.trim()
  if (env) return path.resolve(env.replace(/^~(?=$|\/)/, os.homedir()))
  const home = os.homedir()
  return process.platform === 'darwin' ? path.join(home, 'Library/Application Support/Próspera HQ')
    : path.join(process.env.XDG_DATA_HOME ?? path.join(home, '.local', 'share'), 'Próspera HQ')
}

// 1. la oficina real tiene que estar quieta
try {
  const r = await fetch(REAL + '/api/actividad', { signal: AbortSignal.timeout(5000) })
  const j = await r.json()
  const activos = Object.keys(j.agentes ?? {})
  if (activos.length) sale(`Tu oficina real tiene agentes trabajando (${activos.join(', ')}). Esperá a que terminen para que la copia no herede trabajo a medias.`)
} catch {
  console.log(`(No pude consultar tu oficina real en ${REAL}: sigo sin esa comprobación.)`)
}

// 2. la copia
const origen = carpetaDatos()
const dbOrigen = opt('db') ? path.resolve(opt('db').replace(/^~(?=$|\/)/, os.homedir())) : path.join(origen, 'hq.db')
if (!fs.existsSync(dbOrigen)) sale(`No encuentro la base en ${dbOrigen}. Pasala con --db <ruta>.`)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calibracion-'))
let servidor
let murio = false
let limpiando
/** Apaga la copia, espera a que cierre la base y borra la carpeta temporal. */
function limpiar() {
  limpiando ??= (async () => {
    if (servidor?.pid && !murio) {
      try { process.kill(-servidor.pid, 'SIGTERM') } catch {}
      for (let i = 0; i < 50 && !murio; i++) await dormir(100)
      if (!murio) { try { process.kill(-servidor.pid, 'SIGKILL') } catch {} await dormir(300) }
    }
    try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  })()
  return limpiando
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { limpiar().then(() => process.exit(130)) })

try {
  const o = new DatabaseSync(dbOrigen, { readOnly: true, timeout: 10000 })
  o.exec(`VACUUM INTO '${path.join(tmp, 'hq.db').replace(/'/g, "''")}'`)
  o.close()
  const cfg = path.join(origen, 'config.json')
  if (fs.existsSync(cfg)) fs.copyFileSync(cfg, path.join(tmp, 'config.json'))
  console.log(`Copia de la base en ${tmp} (se borra al terminar)`)

  // 3. el backend sobre la copia
  const env = { ...process.env, HQ_DATA_DIR: tmp, PORT: String(PUERTO), HQ_PROGRAMADOR: '0', HQ_WHATSAPP: '0', HQ_SIN_ACTUALIZACIONES: '1', HQ_SOLO_LECTURA: '1' }
  const cmd = opt('servidor', 'npm run dev --prefix backend')   // --servidor: solo para probar este script con un servidor falso
  servidor = spawn('sh', ['-c', cmd], { cwd: repo, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let salida = ''
  servidor.stdout.on('data', (d) => { salida += d })
  servidor.stderr.on('data', (d) => { salida += d })
  servidor.on('exit', () => { murio = true })

  const base = `http://localhost:${PUERTO}`
  process.stdout.write(`Levantando la copia en ${base} (compila el backend, puede tardar)…`)
  const hasta = Date.now() + 180_000
  let listo = false
  while (Date.now() < hasta && !murio) {
    try { const r = await fetch(base + '/api/agentes', { signal: AbortSignal.timeout(3000) }); if (r.status === 200) { listo = true; break } } catch {}
    await dormir(1000)
  }
  console.log(listo ? ' lista.' : '')
  if (!listo) sale(`La copia no arrancó${murio ? ' (el proceso terminó)' : ' a tiempo'}. Lo último que dijo:\n${salida.split('\n').slice(-15).join('\n')}`)

  // 4. la calibración
  const pasar = []
  for (let i = 0; i < args.length; i++) {
    if (['--puerto', '--real', '--db', '--servidor'].includes(args[i])) { i++; continue }
    pasar.push(args[i])
  }
  const hijo = spawn(process.execPath, [path.join(aqui, 'calibrar.mjs'), '--base', base, ...pasar], { stdio: 'inherit' })
  const codigo = await new Promise((r) => hijo.on('exit', (c) => r(c ?? 1)))
  await limpiar()
  console.log('\nLa copia se apagó y se borró: tu base real no tiene nada de esta prueba.')
  process.exitCode = codigo
} catch (e) {
  await limpiar()
  sale(e.message)
}
