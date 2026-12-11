// Novedades: lo último que entró a la oficina. Lo usan el corcho de la recepción (con el globito de lo que no viste), la
// hoja de Novedades, «Lo último que llegó» de Ajustes › Actualizar, «Novedades» del menú Más y el aviso que sale una vez
// después de actualizar (oficina/ui/novedades.js).
//
//   GET  /api/novedades        → {commit, cambios: [{commit, fecha, area, texto, nuevo}], sinVer, tanda|null}
//   POST /api/novedades/visto  → {sinVer: 0}: lo de ahora queda visto
//
// De dónde salen los cambios:
//  - la versión web (un clon git): `git log` del commit que hay en el disco (también cuando `actualizar.sh` trajo solo
//    cambios de la interfaz y no reinició el servidor);
//  - Docker y la app de escritorio, que no tienen `.git`: `novedades.json` al lado de la interfaz, que arman el panel
//    antes de preparar la imagen y el build de la app con el mismo `git log` (tools/novedades.mjs).
// Afuera quedan los merges y los commits que solo tocan docs/, bocetos/ o archivos .md.
//
// En `<datos>/novedades.json` se guarda hasta qué commit se vio (`visto`, para el globito) y la última actualización que
// llegó (`tanda`: cuándo y cuántos cambios trajo), que se anota cuando el commit cambia respecto del de la vez anterior.
// «Nuevo» es lo que no se alcanza desde el commit visto siguiendo los padres: así cuenta bien lo que entró por un merge
// aunque sus commits tengan fecha anterior.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { atrapar, no405, type Query, type RespuestaAPI, type SubRouter } from './router.js'

/** Cuántos cambios se muestran como mucho y cuántos commits del grafo se miran para saber qué es nuevo. */
export const MAX_CAMBIOS = 300
export const MAX_GRAFO = 2000
/** Lo que no es un cambio de la oficina: documentación, bocetos y notas (mismo filtro que tools/novedades.mjs). */
export const AFUERA = [':(exclude)docs', ':(exclude)bocetos', ':(exclude,glob)**/*.md']

/** Lo que guarda novedades.json (el de la interfaz o el que arma tools/novedades.mjs). */
export type Fuente = {
  commit: string
  /** Commits sin merges y sin los que solo tocan lo de AFUERA, del más nuevo al más viejo. */
  cambios: { commit: string; fecha: string; titulo: string }[]
  /** commit → padres, con los merges: para saber qué se alcanza desde un commit. */
  grafo: Record<string, string[]>
}

type Estado = { ultimo?: string; visto?: string; tanda?: { fecha: number; desde: string; hasta: string; n: number } | null }

/** El título de un commit, dicho para leer: «Bandeja: «Corregir» una propuesta (issue #73)» → área «Bandeja» y el texto
 *  sin el paréntesis técnico. Los paréntesis que nombran código (`_`, `#`, rutas, camelCase, issues, archivos) se sacan. */
export function limpiar(titulo: string): { area: string; texto: string } {
  let area = ''
  let texto = titulo.trim()
  const m = /^([^:«»()]{2,32}):\s+(.+)$/.exec(texto)
  // «Charm 3.0.17: …» → «Charm»: el número de versión no ayuda a agrupar
  if (m) { area = m[1]!.trim().replace(/\s+v?\d+(\.\d+)+$/, ''); texto = m[2]!.trim() }
  texto = texto.replace(/\s*\(([^()]*)\)/g, (todo, adentro: string) =>
    /[#_/`]|\b[a-z]+[A-Z]\w*|\.(ts|js|mjs|md|json|sh)\b/.test(adentro) || /\b(issue|plan|etapa)\b/i.test(adentro) ? '' : todo)
  texto = texto.replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim()
  const may = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  return { area: may(area), texto: may(texto) }
}

/** Todo lo que se alcanza desde `desde` siguiendo los padres (incluido él), dentro del grafo conocido. */
export function alcanzables(grafo: Record<string, string[]>, desde: string): Set<string> {
  const vistos = new Set<string>()
  const pila = [desde]
  while (pila.length) {
    const c = pila.pop()!
    if (vistos.has(c) || !(c in grafo)) continue
    vistos.add(c)
    for (const p of grafo[c]!) pila.push(p)
  }
  return vistos
}

/** Los cambios que no estaban en `desde`. Sin `desde` o si no está en el grafo (muy viejo), todos. */
export function nuevosDesde(f: Fuente, desde: string | undefined): Set<string> {
  if (!desde || !(desde in f.grafo)) return new Set(f.cambios.map((c) => c.commit))
  const viejos = alcanzables(f.grafo, desde)
  return new Set(f.cambios.filter((c) => !viejos.has(c.commit)).map((c) => c.commit))
}

/** Lee la fuente de un clon git (el mismo pedido que tools/novedades.mjs). */
export function fuenteDeGit(repo: string): Fuente {
  const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_PAGER: 'cat' } }).trim()
  const commit = git(['rev-parse', 'HEAD'])
  const log = git(['log', '--no-merges', `-n${MAX_CAMBIOS}`, '--format=%H%x09%cI%x09%s', 'HEAD', '--', '.', ...AFUERA])
  const cambios = log === '' ? [] : log.split('\n').map((l) => {
    const [c, fecha, ...t] = l.split('\t')
    return { commit: c!, fecha: fecha!, titulo: t.join('\t') }
  })
  const grafo: Record<string, string[]> = {}
  for (const l of git(['log', `-n${MAX_GRAFO}`, '--format=%H %P', 'HEAD']).split('\n')) {
    const [c, ...padres] = l.trim().split(' ')
    if (c) grafo[c] = padres.filter((p) => p !== '')
  }
  return { commit, cambios, grafo }
}

export type OpcionesNovedades = {
  /** Raíz de un clon git (la versión web y la app sin empaquetar). Sin `.git`, se usa `ui/novedades.json`. */
  repo?: string
  /** La carpeta de la interfaz (ahí está novedades.json en Docker y en la app empaquetada). */
  ui: string
  /** Carpeta de datos: ahí va el estado (visto y la última tanda). */
  datosDir: string
  ahora?: () => number
}

/** Las novedades, o undefined si esta instalación no tiene de dónde sacarlas (sin git ni novedades.json). */
export function crearNovedades(op: OpcionesNovedades): Novedades | undefined {
  const n = new Novedades(op)
  return n.fuente() ? n : undefined
}

export class Novedades implements SubRouter {
  private readonly archivoEstado: string
  private cache: { clave: string; fuente: Fuente } | null = null

  constructor(private readonly op: OpcionesNovedades) {
    this.archivoEstado = path.join(op.datosDir, 'novedades.json')
  }

  private ahora() { return (this.op.ahora ?? Date.now)() }

  /** La fuente de ahora: del clon si hay git (se relee solo si cambió HEAD), si no la de novedades.json. */
  fuente(): Fuente | null {
    const repo = this.op.repo
    if (repo && fs.existsSync(path.join(repo, '.git'))) {
      try {
        const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
        if (this.cache?.clave !== 'git:' + head) this.cache = { clave: 'git:' + head, fuente: fuenteDeGit(repo) }
        return this.cache.fuente
      } catch { /* git no está: se prueba con el archivo */ }
    }
    const archivo = path.join(this.op.ui, 'novedades.json')
    try {
      const st = fs.statSync(archivo)
      const clave = 'archivo:' + st.mtimeMs
      if (this.cache?.clave !== clave) {
        const f = JSON.parse(fs.readFileSync(archivo, 'utf8')) as Fuente
        if (typeof f?.commit !== 'string' || !Array.isArray(f.cambios) || typeof f.grafo !== 'object') return null
        this.cache = { clave, fuente: f }
      }
      return this.cache.fuente
    } catch {
      return null
    }
  }

  private leerEstado(): Estado {
    try { return JSON.parse(fs.readFileSync(this.archivoEstado, 'utf8')) as Estado } catch { return {} }
  }
  private guardarEstado(e: Estado) {
    fs.mkdirSync(path.dirname(this.archivoEstado), { recursive: true })
    fs.writeFileSync(this.archivoEstado, JSON.stringify(e, null, 1))
  }

  /** La primera vez queda todo visto (no hay un globito con 300); cuando el commit cambia, se anota la tanda. */
  private alDia(f: Fuente): Estado {
    const e = this.leerEstado()
    if (e.ultimo === f.commit) return e
    if (!e.ultimo) { e.visto = f.commit; e.tanda = null }
    else e.tanda = { fecha: this.ahora(), desde: e.ultimo, hasta: f.commit, n: nuevosDesde(f, e.ultimo).size }
    e.ultimo = f.commit
    this.guardarEstado(e)
    return e
  }

  estado() {
    const f = this.fuente()
    if (!f) return null
    const e = this.alDia(f)
    const nuevos = nuevosDesde(f, e.visto)
    const cambios = f.cambios.map((c) => ({ commit: c.commit, fecha: c.fecha, ...limpiar(c.titulo), nuevo: nuevos.has(c.commit) }))
    return { commit: f.commit, cambios, sinVer: nuevos.size, tanda: e.tanda ?? null }
  }

  visto() {
    const f = this.fuente()
    if (!f) return null
    const e = this.alDia(f)
    e.visto = f.commit
    this.guardarEstado(e)
    return { sinVer: 0 }
  }

  async handle(method: string, p: string, _query: Query, _body?: Buffer): Promise<RespuestaAPI | null> {
    if (p !== '/api/novedades' && p !== '/api/novedades/visto') return null
    return atrapar(async () => {
      if (p === '/api/novedades' && method !== 'GET') return no405
      if (p === '/api/novedades/visto' && method !== 'POST') return no405
      const r = p === '/api/novedades' ? this.estado() : this.visto()
      return r ? [200, r] : [404, { error: 'Esta instalación no sabe qué cambió.' }]
    })
  }
}
