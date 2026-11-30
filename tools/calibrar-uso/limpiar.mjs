#!/usr/bin/env node
// Borra las charlas que dejó `calibrar.mjs` (y los avisos «respondió» que generaron) de la base de la oficina.
//
// La app no tiene todavía una forma de borrar charlas, así que esto va directo a `hq.db`. Reconoce las charlas de la
// calibración por su primer mensaje (el texto fijo de calibrar.mjs): no toca ninguna otra.
//
// Por defecto NO borra: solo cuenta y muestra qué borraría. Para borrar de verdad:
//   node tools/calibrar-uso/limpiar.mjs --borrar
// Antes de borrar hace una copia de la base al lado (hq.db.copia-<fecha>), por si algo sale mal.
// Conviene cerrar la oficina antes de borrar, así la pantalla no queda mostrando charlas que ya no existen.
//
// Opciones:
//   --db <ruta>        la base (por defecto: HQ_DATA_DIR, o la carpeta de datos de la app en tu sistema)
//   --prefijo <texto>  el comienzo del primer mensaje que identifica a las charlas a borrar (si usaste --mensaje en calibrar)
//
// No borra los costos (tabla `costos`): son gasto real y entran en el desglose de la app. Tampoco las notificaciones que
// ya se enviaron al celular ni las sesiones que Claude Code guarda en ~/.claude/projects (no molestan en la app).
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const args = process.argv.slice(2)
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d }
const BORRAR = args.includes('--borrar')
// por defecto, los dos mensajes de calibrar.mjs (normal y --pesado); con --prefijo, solo el que se pase
const PREFIJOS = opt('prefijo') !== undefined ? [opt('prefijo')]
  : [500, 2000].map((n) => `Escribí un informe de unas ${n} palabras, en español, sobre cómo organizar el trabajo de un equipo chico`)
const sale = (m) => { console.error('✗ ' + m); process.exit(1) }

function rutaBase() {
  const dado = opt('db')
  if (dado) return path.resolve(dado.replace(/^~(?=$|\/)/, os.homedir()))
  const env = process.env.HQ_DATA_DIR?.trim()
  if (env) return path.join(path.resolve(env.replace(/^~(?=$|\/)/, os.homedir())), 'hq.db')
  const home = os.homedir()
  const dir = process.platform === 'darwin' ? path.join(home, 'Library/Application Support/Próspera HQ')
    : process.platform === 'win32' ? path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'Próspera HQ')
    : path.join(process.env.XDG_DATA_HOME ?? path.join(home, '.local', 'share'), 'Próspera HQ')
  return path.join(dir, 'hq.db')
}

const ruta = rutaBase()
if (!fs.existsSync(ruta)) sale(`No encuentro la base en ${ruta}. Pasala con --db <ruta> (o definí HQ_DATA_DIR).`)
const db = new DatabaseSync(ruta, { timeout: 10000 })
const hay = (t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t) !== undefined

// la charla de calibración: su PRIMER mensaje del usuario empieza con el texto fijo, y no es una corrida de tarea
const likes = PREFIJOS.map((p) => p.replace(/[\\%_]/g, (c) => '\\' + c) + '%')
const sesiones = db.prepare(`
  SELECT s.id, s.agente, s.creada,
         (SELECT COUNT(*) FROM mensajes m WHERE m.sid = s.id) AS n
  FROM sesiones s
  WHERE s.tarea = 0
    AND (${likes.map(() => "(SELECT m.texto FROM mensajes m WHERE m.sid = s.id AND m.rol = 'u' ORDER BY m.id LIMIT 1) LIKE ? ESCAPE '\\'").join(' OR ')})
  ORDER BY s.creada`).all(...likes)

if (!sesiones.length) { console.log(`No hay charlas de la calibración en ${ruta}. Nada que borrar.`); process.exit(0) }

const ids = sesiones.map((s) => s.id)
const marcas = ids.map(() => '?').join(',')
const cuenta = (sql) => Number(db.prepare(sql).get(...ids)?.n ?? 0)
const nMensajes = sesiones.reduce((a, s) => a + Number(s.n), 0)
const nAvisos = hay('avisos') ? cuenta(`SELECT COUNT(*) AS n FROM avisos WHERE ref IN (${marcas})`) : 0
const nEntregas = hay('entregas') ? cuenta(`SELECT COUNT(*) AS n FROM entregas WHERE sid IN (${marcas})`) : 0

const porAgente = {}
for (const s of sesiones) porAgente[s.agente] = (porAgente[s.agente] ?? 0) + 1
const fecha = (t) => new Date(Number(t) * 1000).toLocaleString()
console.log(`Base: ${ruta}`)
console.log(`Charlas de la calibración: ${sesiones.length} (${Object.entries(porAgente).map(([a, n]) => `${a} ${n}`).join(', ')})`)
console.log(`  de ${fecha(sesiones[0].creada)} a ${fecha(sesiones.at(-1).creada)} · ${nMensajes} mensajes · ${nAvisos} avisos`)
if (nEntregas) console.log(`  ⚠ ${nEntregas} entrega(s) ligadas a esas charlas: NO se borran, revisalas a mano en la app.`)

if (!BORRAR) {
  console.log('\nNo se borró nada (modo de prueba). Si es lo que esperabas, corré de nuevo con --borrar.')
  process.exit(0)
}

const copia = `${ruta}.copia-${new Date().toISOString().replace(/[:.]/g, '-')}`
db.exec(`VACUUM INTO '${copia.replace(/'/g, "''")}'`)
console.log(`\nCopia de seguridad: ${copia}`)

db.exec('BEGIN')
try {
  db.prepare(`DELETE FROM mensajes WHERE sid IN (${marcas})`).run(...ids)
  if (hay('avisos')) db.prepare(`DELETE FROM avisos WHERE ref IN (${marcas})`).run(...ids)
  db.prepare(`DELETE FROM sesiones WHERE id IN (${marcas})`).run(...ids)
  db.exec('COMMIT')
} catch (e) {
  db.exec('ROLLBACK')
  sale(`No pude borrar (se deshizo todo): ${e.message}`)
}
console.log(`✓ Borradas ${sesiones.length} charlas, ${nMensajes} mensajes y ${nAvisos} avisos.`)
console.log('  Refrescá la app (o reabrila) para que desaparezcan de la lista.')
