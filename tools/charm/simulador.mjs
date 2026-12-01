#!/usr/bin/env node
// Simula al charm contra una oficina real, sin la placa: se vincula con un código, comprueba la conexión y le habla a la secretaría
// con un WAV (16 kHz, mono, 16 bits). Sirve para probar el servidor antes de tener el hardware (docs/charm.md).
//   node tools/charm/simulador.mjs <dirección> <código> [audio.wav]
//   (la dirección: https://mi-maquina.tu-red.ts.net o http://localhost:8765; el código sale de Ajustes › Dispositivos o del panel)
// Guarda su token y su sesión en ~/.cherry-charm-simulado.json: las siguientes veces no hace falta el código ni vincular de nuevo.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const [direccion, codigo, wavArg] = process.argv.slice(2)
if (!direccion || (!codigo && !fs.existsSync(guardado()))) { console.error('Uso: node tools/charm/simulador.mjs <dirección> <código> [audio.wav]'); process.exit(2) }
const base = direccion.replace(/\/+$/, '')
function guardado() { return path.join(os.homedir(), '.cherry-charm-simulado.json') }
let est = {}
try { est = JSON.parse(fs.readFileSync(guardado(), 'utf8')) } catch {}
if (est.base !== base) est = { base }

async function pedir(metodo, ruta, cuerpo, token) {
  // el WAV va tal cual (Buffer); lo demás, JSON
  const crudo = Buffer.isBuffer(cuerpo)
  const r = await fetch(base + ruta, { method: metodo, headers: { ...(cuerpo ? { 'Content-Type': crudo ? 'audio/wav' : 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(cuerpo ? { body: crudo ? cuerpo : JSON.stringify(cuerpo) } : {}), signal: AbortSignal.timeout(180_000) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`${metodo} ${ruta} → ${r.status}: ${j.error ?? '(sin mensaje)'}`)
  return j
}

if (!est.token) {
  const r = await pedir('POST', '/api/dispositivos/canjear', { codigo, nombre: 'Charm simulado' })
  est = { base, token: r.token, sesion: crypto.randomUUID() }
  fs.writeFileSync(guardado(), JSON.stringify(est), { mode: 0o600 })
  console.log('Vinculado (alcance:', r.alcance + ')')
}
const e = await pedir('GET', '/api/charm/estado', undefined, est.token)
console.log('Conectado. Secretaría:', e.secretaria ?? '(ninguna)')

// con otra ruta el token del charm no debería servir: la oficina lo rechaza
await pedir('GET', '/api/estado', undefined, est.token).then(() => console.log('¡Ojo! el token del charm abrió /api/estado'), (x) => console.log('Bien: el token del charm no abre el resto (' + x.message.split(': ')[0] + ')'))

if (wavArg) {
  const wav = fs.readFileSync(wavArg)
  console.log(`Mandando ${(wav.length / 32000).toFixed(1)} s de audio…`)
  const r = await pedir('POST', '/api/charm/voz?sesion=' + est.sesion, wav, est.token)
  console.log('Entendió:', r.texto)
  console.log('Respuesta:', r.reply)
}
