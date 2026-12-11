// El panel: junta Docker, las oficinas y la voz compartida en un solo estado que muestra la página.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { buscar, Descargas, MODELOS, modeloPorId, ServidorVoz } from './voz.mjs'
import { Oficinas } from './oficinas.mjs'
import { Instalador } from './instalar.mjs'
import { Actualizador, gitReal } from './actualizar.mjs'
import { escribirNovedades } from '../../tools/novedades.mjs'

export class Panel {
  constructor({ config, docker, repo, buscarBin = buscar, descargas, servidor, oficinas, instalador, commitRepo = commitDe, git = gitReal(repo) }) {
    this.commitRepo = () => commitRepo(repo)
    this.config = config
    this.docker = docker
    this.repo = repo
    this.descargas = descargas ?? new Descargas({ carpeta: config.modelos })
    this.buscarBin = buscarBin
    this.ffmpeg = buscarBin('ffmpeg') !== undefined
    this.servidor = servidor ?? new ServidorVoz({ binario: buscarBin('whisper-server', { variable: 'WHISPER_SERVER_BIN' }), ffmpeg: this.ffmpeg, puerto: config.get('vozPuerto'), host: config.get('vozHost') })
    this.instalador = instalador ?? new Instalador({ brew: buscarBin('brew'), alTerminar: (que, ok) => this.despuesDeInstalar(que, ok) })
    this.oficinas = oficinas ?? new Oficinas({ docker, config, imagen: docker.imagen, panelUrl: this.panelUrl() })
    this.imagen = { construyendo: false, lineas: [], error: undefined }
    this.construccion = null
    this.actualizador = new Actualizador({ git, docker, oficinas: this.oficinas, construir: () => this.construirImagen() })
  }

  /** Terminó un `brew install`: se vuelve a buscar el programa y, si ya había un modelo elegido, la voz arranca. */
  despuesDeInstalar(que, ok) {
    if (!ok) return
    this.ffmpeg = this.buscarBin('ffmpeg') !== undefined
    this.servidor.ffmpeg = this.ffmpeg
    const bin = this.buscarBin('whisper-server', { variable: 'WHISPER_SERVER_BIN' })
    if (bin) this.servidor.binario = bin
    if (que === 'whisper-cpp') void this.arrancar()
  }

  instalar(que) { this.instalador.iniciar(que) }

  vozUrl() { return `http://host.docker.internal:${this.config.get('vozPuerto')}` }

  /** Cómo llegan las oficinas al panel desde su contenedor (para pedir que las actualice: lib/actualizar.mjs). */
  panelUrl() { return `http://host.docker.internal:${this.config.get('oficinasPuerto')}` }

  /** Al abrir el panel: si había una voz activa, se levanta de nuevo. */
  async arrancar() {
    const m = modeloPorId(this.config.get('vozModelo'))
    if (m && this.descargas.descargado(m)) void this.servidor.iniciar(m.id, this.descargas.ruta(m))
  }

  async cerrar() { await this.servidor.detener() }

  estadoVoz() {
    const activo = this.config.get('vozModelo')
    return {
      binario: this.servidor.binario ?? null, ffmpeg: this.ffmpeg, instalador: this.instalador.info(), activo,
      servidor: this.servidor.info(), url: this.vozUrl(),
      modelos: MODELOS.map((m) => ({ id: m.id, nombre: m.nombre, nota: m.nota, mb: Math.round(m.bytes / 1e6), activo: m.id === activo, ...this.descargas.estado(m) })),
    }
  }

  async estado() {
    const docker = await this.docker.disponible()
    let imagen = { ...this.imagen, existe: false, lineas: [] }
    if (docker.ok) {
      const info = await this.docker.imagenInfo()
      const repo = this.commitRepo()
      // el repositorio está en otro commit que el de la imagen (p. ej. después de un git pull): conviene prepararla de nuevo
      imagen = { ...this.imagen, lineas: this.imagen.lineas.slice(-3), existe: info !== null, vieja: Boolean(info && repo && info.commit !== repo) }
    }
    const actualizacion = this.actualizador.corrida ? { corriendo: this.actualizador.corriendo, etapa: this.actualizador.corrida.etapa, ultima: this.actualizador.ultima() } : null
    return { docker, imagen, voz: this.estadoVoz(), oficinas: docker.ok ? await this.oficinas.listar() : [], actualizacion }
  }

  /** Prepara la imagen (una sola a la vez). Resuelve `{ok, error?}` cuando termina. */
  construirImagen() {
    if (this.construccion) return this.construccion
    if (!fs.existsSync(`${this.repo}/Dockerfile`)) throw new Error('No encuentro el Dockerfile del repositorio.')
    this.imagen = { construyendo: true, lineas: [], error: undefined }
    // la imagen no lleva .git: lo que entró a la oficina va armado en oficina/novedades.json (el corcho de Novedades)
    if (fs.existsSync(`${this.repo}/.git`)) escribirNovedades(this.repo, `${this.repo}/oficina/novedades.json`)
    this.construccion = this.docker.construirImagen(this.repo, (l) => { this.imagen.lineas.push(l); if (this.imagen.lineas.length > 30) this.imagen.lineas.shift() }, this.commitRepo())
      .then((r) => { this.imagen = { construyendo: false, lineas: this.imagen.lineas, error: r.ok ? undefined : r.error }; this.construccion = null; return r })
    return this.construccion
  }

  descargarModelo(id) {
    const m = modeloPorId(id)
    if (!m) throw new Error('Ese modelo no existe.')
    this.descargas.iniciar(m)
  }

  async activarVoz(id) {
    const m = modeloPorId(id)
    if (!m) throw new Error('Ese modelo no existe.')
    if (!this.descargas.descargado(m)) throw new Error('Primero bajá el modelo.')
    if (!this.servidor.binario) throw new Error('Falta whisper.cpp. Instalalo con: brew install whisper-cpp')
    this.config.poner({ vozModelo: id })
    void this.servidor.iniciar(m.id, this.descargas.ruta(m))
  }

  async apagarVoz() { this.config.poner({ vozModelo: null }); await this.servidor.detener() }

  borrarModelo(id) {
    const m = modeloPorId(id)
    if (!m) throw new Error('Ese modelo no existe.')
    if (this.config.get('vozModelo') === id) throw new Error('Es el modelo activo: apagá la voz o elegí otro antes de borrarlo.')
    this.descargas.borrar(m)
  }

  /** Prueba lo que más puede fallar: que un contenedor llegue a la voz de esta compu (host.docker.internal). */
  async probarVoz() {
    if (this.servidor.estado !== 'listo') return { ok: false, error: 'La voz todavía no está lista.' }
    if (!(await this.docker.imagenExiste())) return { ok: false, error: 'Falta construir la imagen de la oficina.' }
    const url = this.vozUrl()
    const codigo = `fetch(${JSON.stringify(url + '/')}).then(r=>{console.log('respondio '+r.status)}).catch(e=>{console.log('fallo '+((e.cause&&e.cause.code)||e.message));process.exit(1)})`
    const r = await this.docker.ejecutar(['run', '--rm', '--add-host', 'host.docker.internal:host-gateway', '--entrypoint', 'node', this.docker.imagen, '-e', codigo], { timeout: 60_000 })
    if (r.codigo === 0) return { ok: true }
    return { ok: false, error: `Un contenedor no llega a la voz (${r.salida.trim() || r.error.trim() || 'sin respuesta'}). Si la voz escucha solo en 127.0.0.1, probá con vozHost 0.0.0.0 en la configuración del panel.` }
  }

  async crearOficina(pedido) {
    const voz = pedido.voz === true && this.config.get('vozModelo') !== null
    return this.oficinas.crear({ nombre: pedido.nombre, acceso: pedido.acceso, voz, vozUrl: this.vozUrl(), claveAuth: typeof pedido.claveAuth === 'string' ? pedido.claveAuth : '' })
  }
}

/** El commit en el que está el repositorio ('' si no se sabe). */
export function commitDe(repo) {
  try { return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim() } catch { return '' }
}
