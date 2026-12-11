// Docker por línea de comandos (`docker`), sin tocar el socket: el panel corre nativo en la compu. `ejecutar` es inyectable
// (los tests le ponen un doble que anota los comandos).
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Dónde instalan sus ejecutables Docker Desktop, OrbStack, Colima y Homebrew. Si el panel se abrió con un PATH corto (desde
 *  una app, un acceso directo o un shell sin el perfil), `docker` puede andar y sus ayudantes no: el `docker build` falla al
 *  bajar la imagen base con «docker-credential-osxkeychain: executable file not found in $PATH». */
export function dirsDocker({ home = os.homedir(), plataforma = process.platform } = {}) {
  if (plataforma === 'win32') return []
  return [
    path.join(home, '.docker', 'bin'), // Docker Desktop instalado «por usuario»
    ...(plataforma === 'darwin' ? ['/Applications/Docker.app/Contents/Resources/bin', path.join(home, '.orbstack', 'bin')] : []),
    '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin',
  ]
}

/** El entorno para el comando `docker`: el PATH ampliado con los lugares de Docker y, si `~/.docker/config.json` pide un
 *  ayudante de credenciales (`credsStore`) que no está en ningún lado (quedó de un Docker Desktop viejo, o se pasó a Colima),
 *  una copia de esa configuración sin él en `carpetaTmp`. Así una imagen pública (`node:22-bookworm-slim`) se baja igual; los
 *  contextos y los plugins (buildx) se siguen leyendo de la carpeta original. */
export function entornoDocker({ env = process.env, home = os.homedir(), plataforma = process.platform, existe = fs.existsSync, leer = (f) => fs.readFileSync(f, 'utf8'), carpetaTmp = path.join(os.tmpdir(), 'cherry-office-docker') } = {}) {
  const dirs = [...(env.PATH ?? '').split(path.delimiter), ...dirsDocker({ home, plataforma })].filter(Boolean)
  const out = { ...env, PATH: [...new Set(dirs)].join(path.delimiter) }
  if (plataforma === 'win32') return out
  const carpeta = env.DOCKER_CONFIG || path.join(home, '.docker')
  let cfg
  try { cfg = JSON.parse(leer(path.join(carpeta, 'config.json'))) } catch { return out }
  if (!cfg || typeof cfg !== 'object') return out
  const hay = (ayudante) => dirs.some((d) => existe(path.join(d, `docker-credential-${ayudante}`)))
  const faltan = typeof cfg.credsStore === 'string' && cfg.credsStore !== '' && !hay(cfg.credsStore)
  const helpers = Object.fromEntries(Object.entries(cfg.credHelpers ?? {}).filter(([, a]) => typeof a === 'string' && hay(a)))
  const faltanHelpers = Object.keys(helpers).length !== Object.keys(cfg.credHelpers ?? {}).length
  if (!faltan && !faltanHelpers) return out
  try {
    fs.mkdirSync(carpetaTmp, { recursive: true, mode: 0o700 })
    const limpia = { ...cfg }
    if (faltan) delete limpia.credsStore
    if (faltanHelpers) limpia.credHelpers = helpers
    fs.writeFileSync(path.join(carpetaTmp, 'config.json'), JSON.stringify(limpia, null, 2), { mode: 0o600 })
    for (const sub of ['contexts', 'cli-plugins', 'buildx']) {
      const orig = path.join(carpeta, sub), link = path.join(carpetaTmp, sub)
      if (!existe(orig)) continue
      try { fs.rmSync(link, { recursive: true, force: true }); fs.symlinkSync(orig, link) } catch { /* sin ese enlace, docker usa lo de siempre */ }
    }
    out.DOCKER_CONFIG = carpetaTmp
  } catch { /* si no se puede escribir, queda el PATH ampliado */ }
  return out
}

let entornoCache
const entorno = () => (entornoCache ??= entornoDocker())

export function ejecutarReal(args, { timeout = 120_000 } = {}) {
  return new Promise((resolve) => {
    execFile('docker', args, { timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: entorno() }, (err, stdout, stderr) => {
      const codigo = err ? (typeof err.code === 'number' ? err.code : 1) : 0
      resolve({ codigo, salida: String(stdout ?? ''), error: String(stderr ?? '') || (err && codigo !== 0 && typeof err.code !== 'number' ? String(err.message) : '') })
    })
  })
}

export class Docker {
  constructor({ ejecutar = ejecutarReal, spawnar = spawn, imagen = 'cherry-office:local', env } = {}) {
    this.ejecutar = ejecutar
    this.spawnar = spawnar
    this.env = env
    this.imagen = imagen
  }

  /** `{ok:true}` si el daemon responde; si no, qué hacer. */
  async disponible() {
    const r = await this.ejecutar(['version', '--format', '{{.Server.Version}}'], { timeout: 10_000 })
    if (r.codigo === 0 && r.salida.trim() !== '') return { ok: true, version: r.salida.trim() }
    // sin el comando `docker` (ENOENT) vs. el comando está pero el daemon no responde (Docker Desktop cerrado)
    const sin = /ENOENT|command not found/i.test(r.error)
    return { ok: false, error: sin ? 'No encuentro Docker. Instalá Docker Desktop y abrilo.' : 'Docker no responde. ¿Está abierto Docker Desktop?' }
  }

  async imagenExiste(imagen = this.imagen) {
    return (await this.ejecutar(['image', 'inspect', imagen], { timeout: 15_000 })).codigo === 0
  }

  /** La imagen de la oficina: su id (para saber qué contenedores corren con una anterior) y el commit del repo con el que se
   *  armó. `null` si no existe. */
  async imagenInfo(imagen = this.imagen) {
    const r = await this.ejecutar(['image', 'inspect', '-f', '{{.Id}} {{index .Config.Labels "cherry-office.commit"}}', imagen], { timeout: 15_000 })
    if (r.codigo !== 0) return null
    const [id = '', commit = ''] = r.salida.trim().split(/\s+/)
    return id ? { id, commit: /^[0-9a-f]{7,40}$/.test(commit) ? commit : '' } : null
  }

  /** `docker build` con la salida línea a línea (con `commit`, queda anotado en la imagen). Resuelve `{ok, error?}`. */
  construirImagen(contexto, alLinea = () => {}, commit = '') {
    return new Promise((resolve) => {
      let h
      try { h = this.spawnar('docker', ['build', '-t', this.imagen, ...(commit ? ['--label', `cherry-office.commit=${commit}`] : []), contexto], { windowsHide: true, env: this.env ?? (entornoCache = entornoDocker()) }) } catch (e) { return resolve({ ok: false, error: String(e.message ?? e) }) }
      const ult = []
      const linea = (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => { ult.push(l); if (ult.length > 20) ult.shift(); alLinea(l) })
      h.stdout?.on('data', linea)
      h.stderr?.on('data', linea)
      h.on('error', (e) => resolve({ ok: false, error: String(e.message ?? e) }))
      h.on('close', (c) => resolve(c === 0 ? { ok: true } : { ok: false, error: ult.slice(-5).join('\n') || `docker build terminó con ${c}` }))
    })
  }

  /** Todos los contenedores de las oficinas (la app y su Tailscale), con sus etiquetas, estado y variables. */
  async contenedores() {
    const ls = await this.ejecutar(['ps', '-a', '-q', '--filter', 'label=cherry-office=1'], { timeout: 20_000 })
    const ids = ls.salida.split(/\s+/).filter(Boolean)
    if (ls.codigo !== 0 || ids.length === 0) return []
    const r = await this.ejecutar(['inspect', ...ids], { timeout: 20_000 })
    if (r.codigo !== 0) return []
    try {
      return JSON.parse(r.salida).map((c) => ({
        nombre: String(c.Name ?? '').replace(/^\//, ''), estado: c.State?.Status ?? 'desconocido', imagen: String(c.Image ?? ''),
        etiquetas: c.Config?.Labels ?? {}, env: Object.fromEntries((c.Config?.Env ?? []).map((e) => { const i = e.indexOf('='); return [e.slice(0, i), e.slice(i + 1)] })),
      }))
    } catch { return [] }
  }

  async correr(args) { return this.pedir(['run', '-d', ...args]) }
  async parar(nombre) { return this.pedir(['stop', nombre]) }
  async arrancar(nombre) { return this.pedir(['start', nombre]) }
  async reiniciar(nombre) { return this.pedir(['restart', nombre]) }
  async quitar(nombre) { return this.ejecutar(['rm', '-f', nombre], { timeout: 60_000 }) }
  async crearRed(nombre) { await this.ejecutar(['network', 'create', nombre], { timeout: 20_000 }) }
  async quitarRed(nombre) { return this.ejecutar(['network', 'rm', nombre], { timeout: 20_000 }) }
  async quitarVolumen(nombre) { return this.ejecutar(['volume', 'rm', '-f', nombre], { timeout: 30_000 }) }
  async registro(nombre, lineas = 80) { const r = await this.ejecutar(['logs', '--tail', String(lineas), nombre], { timeout: 15_000 }); return `${r.salida}\n${r.error}` }
  async dentro(nombre, comando) { return this.ejecutar(['exec', nombre, ...comando], { timeout: 15_000 }) }

  async pedir(args) {
    const r = await this.ejecutar(args, { timeout: 120_000 })
    if (r.codigo !== 0) throw new Error(limpiar(r.error) || `docker ${args[0]} falló`)
    return r.salida.trim()
  }
}

/** El mensaje de error de docker sin ruido (la primera línea útil). */
export const limpiar = (t) => String(t).split(/\r?\n/).map((l) => l.replace(/^Error response from daemon:\s*/i, '').trim()).filter(Boolean)[0] ?? ''
