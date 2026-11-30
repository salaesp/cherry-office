// Voz compartida: los modelos de whisper.cpp (se bajan de Hugging Face) y el servidor `whisper-server` que corre nativo en la
// compu (con su GPU) y atiende a todas las oficinas con la API de OpenAI (`/v1/audio/transcriptions`).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const base = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/'
/** Modelos multilingües de whisper.cpp. `bytes`: tamaño real del archivo (para el progreso y para saber si está completo). */
export const MODELOS = [
  { id: 'tiny', archivo: 'ggml-tiny.bin', nombre: 'Rápido', nota: 'El más liviano; entiende lo justo.', bytes: 77691713 },
  { id: 'base', archivo: 'ggml-base.bin', nombre: 'Normal', nota: 'Bueno para notas de voz claras.', bytes: 147951465 },
  { id: 'small', archivo: 'ggml-small.bin', nombre: 'Mejor', nota: 'Más preciso con acentos y ruido.', bytes: 487601967 },
  { id: 'medium-q5', archivo: 'ggml-medium-q5_0.bin', nombre: 'Muy bueno', nota: 'Comprimido: casi como el medium completo.', bytes: 539212467 },
  { id: 'turbo-q5', archivo: 'ggml-large-v3-turbo-q5_0.bin', nombre: 'Excelente', nota: 'El mejor equilibrio entre calidad y velocidad.', bytes: 574041195 },
  { id: 'turbo', archivo: 'ggml-large-v3-turbo.bin', nombre: 'Máximo', nota: 'Sin comprimir; pide más memoria.', bytes: 1624555275 },
]
export const modeloPorId = (id) => MODELOS.find((m) => m.id === id)

/** Dónde está un ejecutable: variable de entorno, el PATH y los lugares de Homebrew. */
export function buscar(nombre, { env = process.env, existe = fs.existsSync, plataforma = process.platform, variable } = {}) {
  if (variable && env[variable]) return env[variable]
  const ext = plataforma === 'win32' ? '.exe' : ''
  const dirs = [...(env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].filter(Boolean)
  for (const d of dirs) { const f = path.join(d, nombre + ext); if (existe(f)) return f }
  return undefined
}

/** Los modelos bajados y el progreso de los que se están bajando. */
export class Descargas {
  constructor({ carpeta, fetchear = fetch } = {}) {
    this.carpeta = carpeta
    this.fetchear = fetchear
    this.en = new Map() // id -> {bajado, total, error?}
  }

  ruta(m) { return path.join(this.carpeta, m.archivo) }

  /** Completo = el archivo final existe con el tamaño esperado (un .part no cuenta). */
  descargado(m) { try { return fs.statSync(this.ruta(m)).size === m.bytes } catch { return false } }

  estado(m) {
    const d = this.en.get(m.id)
    if (d && !d.error) return { estado: 'descargando', bajado: d.bajado, total: d.total }
    if (this.descargado(m)) return { estado: 'listo' }
    return d?.error ? { estado: 'error', error: d.error } : { estado: 'sin_bajar' }
  }

  /** Empieza a bajar (en segundo plano). Si ya se está bajando o está completo, no hace nada. */
  iniciar(m) {
    if (this.descargado(m) || (this.en.has(m.id) && !this.en.get(m.id).error)) return
    const d = { bajado: 0, total: m.bytes }
    this.en.set(m.id, d)
    fs.mkdirSync(this.carpeta, { recursive: true })
    const parte = this.ruta(m) + '.part'
    void (async () => {
      try {
        const r = await this.fetchear(base + m.archivo, { redirect: 'follow' })
        if (!r.ok || !r.body) throw new Error(`Hugging Face respondió ${r.status}`)
        d.total = Number(r.headers.get('content-length')) || m.bytes
        const origen = Readable.fromWeb(r.body)
        origen.on('data', (c) => { d.bajado += c.length })
        await pipeline(origen, fs.createWriteStream(parte))
        if (fs.statSync(parte).size !== m.bytes) throw new Error('La descarga quedó incompleta. Probá de nuevo.')
        fs.renameSync(parte, this.ruta(m))
        this.en.delete(m.id)
      } catch (e) {
        try { fs.rmSync(parte, { force: true }) } catch {}
        this.en.set(m.id, { ...d, error: e instanceof Error ? e.message : String(e) })
      }
    })()
  }

  borrar(m) { try { fs.rmSync(this.ruta(m), { force: true }) } catch {}; this.en.delete(m.id) }
}

/** `whisper-server` supervisado: arranca con un modelo, espera a que responda y lo mata al salir. */
export class ServidorVoz {
  constructor({ binario, ffmpeg, puerto, host, spawnar = spawn, sondear = sondearHttp, tiempoArranque = 180_000 }) {
    Object.assign(this, { binario, ffmpeg, puerto, host, spawnar, sondear, tiempoArranque })
    this.estado = 'apagado' // apagado | arrancando | listo | error
    this.error = undefined
    this.modelo = undefined
    this.proc = undefined
    this.cola = []
  }

  get url() { return `http://127.0.0.1:${this.puerto}` }

  argumentos(archivoModelo) {
    // --language auto: cada oficina manda `language` cuando lo sabe; sin él, que lo detecte. --convert: pasa lo que no es WAV
    // (las notas de voz de WhatsApp son OGG/Opus) por ffmpeg, si está.
    return ['--model', archivoModelo, '--host', this.host, '--port', String(this.puerto), '--inference-path', '/v1/audio/transcriptions', '--language', 'auto', ...(this.ffmpeg ? ['--convert'] : [])]
  }

  /** Arranca (o cambia de modelo). Resuelve cuando responde o falla; no rechaza. */
  async iniciar(modelo, archivoModelo) {
    await this.detener()
    if (!this.binario) { this.estado = 'error'; this.error = 'Falta whisper.cpp (el programa whisper-server).'; return this.info() }
    this.estado = 'arrancando'; this.error = undefined; this.modelo = modelo; this.cola = []
    let p
    try {
      p = this.spawnar(this.binario, this.argumentos(archivoModelo), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (e) { this.estado = 'error'; this.error = String(e.message ?? e); return this.info() }
    this.proc = p
    const anotar = (d) => { this.cola.push(...String(d).split(/\r?\n/).filter(Boolean)); this.cola = this.cola.slice(-15) }
    p.stdout?.on('data', anotar)
    p.stderr?.on('data', anotar)
    p.on('error', (e) => { if (this.proc === p) { this.estado = 'error'; this.error = String(e.message ?? e); this.proc = undefined } })
    p.on('exit', (c) => {
      if (this.proc !== p) return
      this.proc = undefined
      if (this.estado !== 'apagado') { this.estado = 'error'; this.error = `whisper-server se cerró (${c}). ${this.cola.slice(-3).join(' ')}`.trim() }
    })
    const hasta = Date.now() + this.tiempoArranque
    while (this.proc === p && Date.now() < hasta) {
      if (await this.sondear(this.url)) { this.estado = 'listo'; return this.info() }
      await new Promise((r) => setTimeout(r, 400))
    }
    if (this.proc === p) { this.estado = 'error'; this.error = 'whisper-server no respondió a tiempo.'; await this.detener(true) }
    return this.info()
  }

  async detener(conservarError = false) {
    const p = this.proc
    this.proc = undefined
    if (!conservarError) { this.estado = 'apagado'; this.error = undefined }
    if (!p || p.exitCode !== null) return
    await new Promise((resolve) => {
      const t = setTimeout(() => { try { p.kill('SIGKILL') } catch {}; resolve() }, 3000)
      p.once('exit', () => { clearTimeout(t); resolve() })
      try { p.kill('SIGTERM') } catch { clearTimeout(t); resolve() }
    })
  }

  info() { return { estado: this.estado, ...(this.error ? { error: this.error } : {}), modelo: this.modelo ?? null, puerto: this.puerto } }
}

/** ¿Responde algo en esa URL? (cualquier respuesta HTTP sirve: el servidor ya está escuchando). */
export async function sondearHttp(url) {
  try { await fetch(url, { signal: AbortSignal.timeout(1500) }); return true } catch { return false }
}
