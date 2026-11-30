#!/usr/bin/env node
// Calibra cuántos PUNTOS del plan de Claude (ventana de 5 horas y semanal) equivale un dólar de lo que gasta la oficina.
//
// Cómo: lee el porcentaje de la cuenta, le hace trabajar a algunos agentes (mensajes de chat reales, con tokens reales),
// vuelve a leer el porcentaje y compara con los USD que la oficina registró en ese rato (tabla `costos`).
//   puntos por dólar = (% después − % antes) / USD de la oficina
//
// IMPORTANTE: corrélo en la compu donde corre la oficina y con la cuenta QUIETA: sin Claude Code ni claude.ai en ninguna
// otra compu ni con otro usuario de la misma cuenta, y sin tareas programadas de la oficina corriendo. Si el porcentaje
// se mueve solo antes de empezar, el script se frena. Gasta crédito de verdad (unos pocos puntos).
//
// Uso:
//   node tools/calibrar-uso/calibrar.mjs                      # 3 rondas con los primeros 3 agentes
//   node tools/calibrar-uso/calibrar.mjs --rondas 6 --agentes sofia,marce
//   node tools/calibrar-uso/calibrar.mjs --modelos rapido,equilibrado,potente   # una medición por modelo, una tras otra
//   node tools/calibrar-uso/calibrar.mjs --modelos potente --duracion 60 --paralelo --pesado   # al menos 60 s de trabajo
//   node tools/calibrar-uso/calibrar.mjs --modelos potente --intenso --paralelo --duracion 120   # llamadas largas con lectura de archivos
// (para no dejar charlas en tu base: usá aislado.mjs, que corre esto contra una copia descartable)
//   node tools/calibrar-uso/calibrar.mjs --base http://localhost:8765 --pausa 35
//
// Cada corrida agrega una línea a tools/calibrar-uso/resultados.jsonl; con varias, imprime el promedio.
// Con la semana por encima del 80% no corre salvo con --forzar.
// Con menos de ~3 puntos de subida el resultado no es fiable (el medidor tiene poca resolución): subí --rondas.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const opt = (nombre, def) => { const i = args.indexOf('--' + nombre); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def }
const BASE = opt('base', 'http://localhost:8765').replace(/\/$/, '')
const RONDAS = Math.max(1, parseInt(opt('rondas', '3'), 10) || 3)
const PAUSA = Math.max(0, Number(opt('pausa', '35')))   // el medidor no deja pedir más de una vez cada 30 s
const AGENTES = opt('agentes', '').split(',').map((s) => s.trim()).filter(Boolean)
// niveles de la app: rapido (haiku), equilibrado (sonnet), potente (opus). Sin --modelos cada agente usa el suyo.
const MODELOS = opt('modelos', '').split(',').map((s) => s.trim()).filter(Boolean)
// --duracion: segundos MÍNIMOS de trabajo por modelo (sigue haciendo rondas hasta cumplirlos); --paralelo: los agentes de
// cada ronda a la vez (más tokens por minuto); --pesado: informes de ~2000 palabras en vez de ~500 (más salida por chat).
const DURACION = Math.max(0, Number(opt('duracion', '0')) || 0)
const PARALELO = args.includes('--paralelo')
const MAX_RONDAS = 40   // tope de seguridad: con --duracion no corre indefinidamente
// --intenso: llamadas largas con herramientas (el agente lee varios archivos de su carpeta y los compara): mucho más
// contexto y salida por chat, y de cada uno sale de a varios turnos. Es lo que más mueve el medidor.
const INTENSO = 'Hacé un relevamiento de tu carpeta de trabajo: listá su contenido y leé con atención hasta 6 archivos que sean relevantes para tu rol. ' +
  'Después escribí un informe de unas 1500 palabras, en español, que los compare, señale contradicciones y vacíos, y proponga riesgos y próximos pasos. ' +
  'Solo podés leer: no modifiques, crees ni borres ningún archivo.'
const MENSAJE = opt('mensaje', args.includes('--intenso') ? INTENSO :
  `Escribí un informe de unas ${args.includes('--pesado') ? 2000 : 500} palabras, en español, sobre cómo organizar el trabajo de un equipo chico durante una semana. ` +
  'No uses herramientas ni leas archivos: respondé solo con el texto.')
const SALIDA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'resultados.jsonl')

const dormir = (s) => new Promise((r) => setTimeout(r, s * 1000))
const log = (...a) => console.log(...a)
const sale = (m) => { console.error('\n✗ ' + m); process.exit(1) }

async function api(metodo, ruta, cuerpo) {
  let r
  try {
    // el backend rechaza los pedidos que no son GET sin un Origin conocido (protección del navegador): se manda el propio
    r = await fetch(BASE + ruta, { method: metodo, headers: cuerpo ? { 'Content-Type': 'application/json', Origin: new URL(BASE).origin } : undefined, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  } catch (e) { sale(`No pude conectar con ${BASE} (${e.message}). ¿Está corriendo la oficina?`) }
  const t = await r.text()
  let obj; try { obj = JSON.parse(t) } catch { obj = { texto: t } }
  return { status: r.status, obj }
}

/** {cinco, semana}: los porcentajes de la cuenta. Aborta si no son de la cuenta (los de las corridas no sirven acá). */
async function leerUso() {
  const { status, obj } = await api('GET', '/api/uso-claude?forzar=1')
  if (status !== 200 || !obj.disponible) sale(`El medidor no tiene datos (${obj.motivo ?? 'sin motivo'}). Hace falta Claude Code con la sesión iniciada en esta compu.`)
  if (obj.fuente !== 'cuenta') sale('El medidor solo tiene lo que informaron las corridas, no los porcentajes de la cuenta: no sirve para calibrar.')
  return { cinco: obj.cinco_horas?.pct, semana: obj.semana?.pct, reinicia5: obj.cinco_horas?.reinicia, reiniciaS: obj.semana?.reinicia }
}

const fmt = (n) => (n === undefined ? '—' : (Math.round(n * 10) / 10) + '%')
const dif = (a, b) => (a === undefined || b === undefined ? undefined : Math.round((b - a) * 10) / 10)

async function main() {
  const { obj: of } = await api('GET', '/api/agentes')
  const todos = (of.agentes ?? []).map((a) => a.id).filter((x) => typeof x === 'string')
  if (!todos.length) sale('La oficina activa no tiene agentes (o no hay una oficina abierta).')
  const agentes = AGENTES.length ? AGENTES : todos.slice(0, 3)
  for (const a of agentes) if (!todos.includes(a)) sale(`No existe el agente «${a}». Hay: ${todos.join(', ')}.`)
  for (const m of MODELOS) if (!['rapido', 'equilibrado', 'potente'].includes(m)) sale(`Modelo «${m}» no válido: usá rapido, equilibrado o potente.`)
  const lista = MODELOS.length ? MODELOS : [undefined]
  for (let i = 0; i < lista.length; i++) {
    if (i > 0) { log(`\nEsperando ${PAUSA}s antes del siguiente modelo…`); await dormir(PAUSA) }
    await medir(agentes, lista[i])
  }
  resumen()
}

async function medir(agentes, modelo) {
  // 2. punto de partida, y que esté quieto
  log(`\nOficina en ${BASE} · agentes: ${agentes.join(', ')} · ${RONDAS} ronda(s) · modelo: ${modelo ?? 'el de cada agente'}`)
  const u0 = await leerUso()
  log(`Antes:   5 horas ${fmt(u0.cinco)} · semana ${fmt(u0.semana)}`)
  log(`Esperando ${PAUSA}s para confirmar que nadie más usa la cuenta…`)
  await dormir(PAUSA)
  const u0b = await leerUso()
  if (dif(u0.cinco, u0b.cinco) !== 0 || dif(u0.semana, u0b.semana) !== 0) {
    sale(`El porcentaje se movió solo (5 h ${fmt(u0.cinco)} → ${fmt(u0b.cinco)}, semana ${fmt(u0.semana)} → ${fmt(u0b.semana)}): alguien más está usando la cuenta. Probá de nuevo cuando esté quieta.`)
  }
  if (u0b.cinco !== undefined && u0b.cinco >= 85) sale('La ventana de 5 horas ya va muy llena: esperá a que se reinicie para no chocar con el límite.')
  if (u0b.semana !== undefined && u0b.semana >= 80 && !args.includes('--forzar')) {
    sale(`La semana ya va en ${fmt(u0b.semana)}: esta prueba gasta crédito de verdad y podrías quedarte sin Claude el resto de la semana. Esperá al reinicio (${u0b.reiniciaS ?? 'sin dato'}) o, si querés correrla igual, agregá --forzar.`)
  }

  // 3. el trabajo
  const t0 = Date.now() / 1000 - 1
  let hechos = 0
  const ini0 = Date.now()
  const uno = async (r, agente) => {
    const ini = Date.now()
    const { status, obj } = await api('POST', '/api/chat', { agent: agente, session: randomUUID().toLowerCase(), message: MENSAJE, ...(modelo ? { modelo } : {}) })
    if (status !== 200) { console.error(`  ronda ${r} · ${agente}: falló (${status}) ${obj.error ?? ''}`); return }
    hechos++
    log(`  ronda ${r} · ${agente}: ok (${((Date.now() - ini) / 1000).toFixed(0)} s)`)
  }
  // las rondas pedidas Y, si hay --duracion, las que hagan falta para llegar a ese tiempo
  for (let r = 1; r <= MAX_RONDAS && (r <= RONDAS || (Date.now() - ini0) / 1000 < DURACION); r++) {
    if (PARALELO) await Promise.all(agentes.map((a) => uno(r, a)))
    else for (const a of agentes) await uno(r, a)
  }
  const trabajo = Math.round((Date.now() - ini0) / 1000)
  log(`Trabajo: ${trabajo} s`)
  if (!hechos) sale('Ningún chat salió bien: no hay nada que medir.')

  // 4. lo que se movió (el medidor tarda en reflejarlo: se lee dos veces separadas)
  log(`Esperando ${PAUSA * 2}s a que el medidor refleje el consumo…`)
  await dormir(PAUSA)
  await leerUso()
  await dormir(PAUSA)
  const u1 = await leerUso()
  const { obj: costos } = await api('GET', '/api/costos?desde=' + Math.floor(t0))
  const usd = costos.total ?? 0

  // 5. cuentas
  // el `resets_at` de la cuenta puede variar unos segundos entre lecturas: un reinicio de verdad es un salto grande o un % que baja
  const salto = (a, b) => a !== undefined && b !== undefined && Math.abs(Date.parse(a) - Date.parse(b)) > 10 * 60 * 1000
  const d5 = dif(u0b.cinco, u1.cinco), dS = dif(u0b.semana, u1.semana)
  if (salto(u0b.reinicia5, u1.reinicia5) || (d5 !== undefined && d5 < 0)) {
    sale(`La ventana de 5 horas se reinició durante la prueba (reinicio ${u0b.reinicia5 ?? '—'} → ${u1.reinicia5 ?? '—'}, ${fmt(u0b.cinco)} → ${fmt(u1.cinco)}): los números no sirven. Repetí.`)
  }
  if (salto(u0b.reiniciaS, u1.reiniciaS) || (dS !== undefined && dS < 0)) {
    sale(`La semana se reinició durante la prueba (${fmt(u0b.semana)} → ${fmt(u1.semana)}): los números no sirven. Repetí.`)
  }
  const ppd = (d) => (d !== undefined && usd > 0 ? Math.round((d / usd) * 100) / 100 : undefined)
  const res = { fecha: new Date().toISOString(), modelo: modelo ?? null, chats: hechos, trabajoSeg: trabajo, agentes, usd: Math.round(usd * 1000) / 1000, origenes: costos.origenes,
    subio5h: d5, subioSemana: dS, puntos5hPorUsd: ppd(d5), puntosSemanaPorUsd: ppd(dS) }
  fs.appendFileSync(SALIDA, JSON.stringify(res) + '\n')

  log('\n──────── Resultado ────────')
  log(`Modelo:                  ${modelo ?? 'el de cada agente'}`)
  log(`Chats hechos:            ${hechos} en ${trabajo} s`)
  log(`Gasto de la oficina:     ≈ US$ ${res.usd}   (${Object.entries(costos.origenes ?? {}).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', ')})`)
  log(`Ventana de 5 horas:      ${fmt(u0b.cinco)} → ${fmt(u1.cinco)}   (+${d5 ?? '—'} puntos)`)
  log(`Semana:                  ${fmt(u0b.semana)} → ${fmt(u1.semana)}   (+${dS ?? '—'} puntos)`)
  log(`Puntos por dólar:        5 h ${res.puntos5hPorUsd ?? '—'} · semana ${res.puntosSemanaPorUsd ?? '—'}`)
  if ((d5 ?? 0) < 3) log('\n⚠ Subió menos de 3 puntos: con tan poca diferencia el medidor no alcanza. Repetí con más --rondas.')
  if (d5 === 0 || d5 === undefined) log('⚠ El porcentaje no se movió: puede que el medidor tarde más; mirá el chip de la app y repetí.')

}

/** Promedio de todas las corridas guardadas con subida fiable (≥ 3 puntos), por modelo. */
function resumen() {
  const todas = fs.readFileSync(SALIDA, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => (x.subio5h ?? 0) >= 3)
  const por = new Map()
  for (const x of todas) por.set(x.modelo ?? 'el de cada agente', [...(por.get(x.modelo ?? 'el de cada agente') ?? []), x])
  if (!por.size) return
  log('\n──────── Promedios guardados (solo corridas fiables) ────────')
  for (const [m, xs] of por) {
    const prom = (k) => Math.round(xs.reduce((a, x) => a + (x[k] ?? 0), 0) / xs.length * 100) / 100
    log(`${m.padEnd(20)} ${xs.length} corrida(s): 5 h ${prom('puntos5hPorUsd')} pts/US$ · semana ${prom('puntosSemanaPorUsd')} pts/US$`)
  }
  log(`\nGuardado en ${path.relative(process.cwd(), SALIDA)}`)

}

main().catch((e) => sale(e.message))
