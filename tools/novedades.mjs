// Arma novedades.json: lo que entró a la oficina, para las instalaciones que no tienen el clon con git (Docker y la app de
// escritorio). Lo leen backend/src/novedades.ts (GET /api/novedades) y, de ahí, el corcho y la hoja de Novedades.
// Es el mismo pedido a git que hace el backend en la versión web (fuenteDeGit): si cambia uno, cambiar el otro.
//
//   node tools/novedades.mjs [destino]     (por defecto, oficina/novedades.json)
//
// Lo corren el panel antes de preparar la imagen de Docker (panel/lib/panel.mjs) y el build de la app
// (desktop/scripts/build.mjs --recursos). Sin git o sin historia, no escribe nada y avisa.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_CAMBIOS = 300
const MAX_GRAFO = 2000
const AFUERA = [':(exclude)docs', ':(exclude)bocetos', ':(exclude,glob)**/*.md']

/** La fuente de novedades del clon en `repo`: {commit, cambios: [{commit, fecha, titulo}], grafo: {commit: [padres]}}. */
export function fuenteDeGit(repo) {
  const git = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_PAGER: 'cat' } }).trim()
  const commit = git(['rev-parse', 'HEAD'])
  const log = git(['log', '--no-merges', `-n${MAX_CAMBIOS}`, '--format=%H%x09%cI%x09%s', 'HEAD', '--', '.', ...AFUERA])
  const cambios = log === '' ? [] : log.split('\n').map((l) => {
    const [c, fecha, ...t] = l.split('\t')
    return { commit: c, fecha, titulo: t.join('\t') }
  })
  const grafo = {}
  for (const l of git(['log', `-n${MAX_GRAFO}`, '--format=%H %P', 'HEAD']).split('\n')) {
    const [c, ...padres] = l.trim().split(' ')
    if (c) grafo[c] = padres.filter((p) => p !== '')
  }
  return { commit, cambios, grafo }
}

/** Escribe novedades.json en `destino`. Devuelve true si pudo (false sin git: la oficina no muestra Novedades). */
export function escribirNovedades(repo, destino) {
  try {
    const f = fuenteDeGit(repo)
    fs.mkdirSync(path.dirname(destino), { recursive: true })
    fs.writeFileSync(destino, JSON.stringify(f))
    return true
  } catch (e) {
    console.warn(`novedades: no pude leer los cambios con git (${e.message?.split('\n')[0] ?? e}); la oficina no va a mostrar Novedades.`)
    return false
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const destino = path.resolve(process.argv[2] ?? path.join(repo, 'oficina/novedades.json'))
  if (escribirNovedades(repo, destino)) console.log(`novedades: ${destino}`)
}
