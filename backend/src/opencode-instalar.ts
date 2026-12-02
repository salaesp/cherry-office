// La app instala su propio OpenCode (Ajustes › Motor de agentes › «Instalar OpenCode»): no hace falta npm ni la terminal.
//
// - Versión fija (`versionOpenCode`): la que se probó (tools/opencode-spike, docs/plan-motores.md). Subirla es cambiar la
//   versión y las huellas de abajo, y volver a correr las pruebas.
// - Se baja el paquete oficial de npm de la plataforma (~80 MB) y se verifica su huella sha512 (la `integrity` que publica
//   npm) ANTES de usarlo: si no coincide, no se instala nada.
// - Queda en `<datosDir>/opencode/bin/<versión>/opencode[.exe]` y el motor lo prefiere al de la compu (motor-opencode.ts).
// - Se descomprime en streaming (gunzip + tar): el binario pesa ~200 MB y no pasa entero por la memoria.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'
import type { Trabajo } from './trabajos.js'

export const versionOpenCode = '1.19.6'

/** Paquete de npm y huella por plataforma (`process.platform-process.arch`). */
export const paquetesOpenCode: Record<string, { paquete: string; integrity: string }> = {
  'darwin-arm64': { paquete: 'opencode-darwin-arm64', integrity: 'sha512-GZjEsOTlr/e8fUF+lsFtTJGNIyHfUZcN9+iN6uXAbsH6t1PJABZrWE+5Lu2raX7g/EUXXCCB9NJ9L0AyMcWkKA==' },
  'darwin-x64': { paquete: 'opencode-darwin-x64', integrity: 'sha512-70AIcsjh9ywsh+cuRmSkMziKm/doJ0u9J/5BvU/ZCBpRYPWlKupGNWFRNua3xfjMqSjGuAmbQI2HjFpN+1OPyg==' },
  'win32-x64': { paquete: 'opencode-windows-x64', integrity: 'sha512-qCh34hNhX4yaNmOfXZXjxbai5Y/HXgTgWKaTk/5TfDEAs+0QWr9OFiebJU/J3tvZnCLktjsEMAXJsoYwKI2mxg==' },
  'win32-arm64': { paquete: 'opencode-windows-arm64', integrity: 'sha512-vs0YKh09rQyDcr5bro3WL3MewGVT5EuPr990RtJFMk7o1fmUeGHAMlpMn42m50GsQpBEjRhG6JWbP5QEp7Mpvw==' },
  'linux-x64': { paquete: 'opencode-linux-x64', integrity: 'sha512-SUQS023u46+2+wMUej1Cm8VSFpHUd2c6cO4m2r7suRaCgrdIjR1iXr7ebl31xb/gHzaYS65xnj1fxRqHpzhU1A==' },
  'linux-arm64': { paquete: 'opencode-linux-arm64', integrity: 'sha512-WnlZe6BgxKMeauniWrfiKNSq2tkz4FGwAdsBMeN5WPwsxURVu6Qm2eQuv1SvmJYGEmNKxyVfX3m1worvcP+c9Q==' },
}

const plataforma = () => `${process.platform}-${process.arch}`
const nombreBinario = () => (process.platform === 'win32' ? 'opencode.exe' : 'opencode')

/** Dónde queda el OpenCode de la app (exista o no). */
export function binarioInstalado(datosDir: string): string {
  return path.join(datosDir, 'opencode', 'bin', versionOpenCode, nombreBinario())
}

export type EstadoInstalacion = { version: string; soportada: boolean; instalado: boolean; instalando: boolean; progreso?: number; error?: string }

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; headers: { get(n: string): string | null }; body: ReadableStream<Uint8Array> | null }>

/** Instala (una a la vez) y cuenta cómo va. */
export class InstaladorOpenCode {
  private enCurso?: Promise<void>
  private progreso?: number
  private error?: string
  /** Cuándo terminó la última instalación de esta corrida de la app (para la tostada de «Trabajando ahora»). */
  private terminada?: number

  constructor(private readonly datosDir: string, private readonly fetchFn: Fetch = fetch as unknown as Fetch, private readonly registro = 'https://registry.npmjs.org',
    private readonly paquetes: Record<string, { paquete: string; integrity: string }> = paquetesOpenCode) {}

  estado(): EstadoInstalacion {
    return {
      version: versionOpenCode, soportada: this.paquetes[plataforma()] !== undefined,
      instalado: fs.existsSync(binarioInstalado(this.datosDir)), instalando: this.enCurso !== undefined,
      ...(this.progreso !== undefined && this.enCurso ? { progreso: this.progreso } : {}), ...(this.error ? { error: this.error } : {}),
    }
  }

  /** Para «Trabajando ahora» (trabajos.ts): la instalación en curso o la que terminó recién. */
  trabajos(): Trabajo[] {
    const base = { id: 'opencode', tipo: 'motor', titulo: 'Instalando OpenCode', abrir: 'ajustes:motor' }
    if (this.enCurso) {
      const p = this.progreso ?? 0
      return [{ ...base, sub: p < 0.95 ? `Bajando ${versionOpenCode}` : 'Descomprimiendo', pct: p, estado: 'activo', cuando: Date.now() }]
    }
    if (this.terminada === undefined) return []
    if (this.error) return [{ ...base, estado: 'fallo', fin: `No se instaló OpenCode: ${this.error}`, cuando: this.terminada }]
    return [{ ...base, estado: 'listo', pct: 1, fin: 'OpenCode instalado', cuando: this.terminada }]
  }

  /** Arranca la instalación en segundo plano (si no está corriendo ni instalada). */
  instalar(): Promise<void> {
    if (this.enCurso) return this.enCurso
    this.error = undefined
    this.progreso = 0
    this.terminada = undefined
    this.enCurso = this.correr().catch((e) => { this.error = e instanceof Error ? e.message : String(e) }).finally(() => { this.enCurso = undefined; this.terminada = Date.now() })
    return this.enCurso
  }

  private async correr() {
    const p = this.paquetes[plataforma()]
    if (!p) throw new Error(`OpenCode no tiene versión para esta compu (${plataforma()}).`)
    const destino = binarioInstalado(this.datosDir)
    if (fs.existsSync(destino)) return
    const dir = path.dirname(destino)
    fs.mkdirSync(dir, { recursive: true })
    const tgz = path.join(dir, `.descarga-${process.pid}.tgz`)
    const tmp = destino + `.${process.pid}.parcial`
    try {
      // 1. bajar y calcular la huella mientras llega
      const url = `${this.registro}/${p.paquete}/-/${p.paquete}-${versionOpenCode}.tgz`
      const r = await this.fetchFn(url, { signal: AbortSignal.timeout(15 * 60_000) })
      if (!r.ok || !r.body) throw new Error(`No pude bajar OpenCode (respuesta ${r.status}).`)
      const total = Number(r.headers.get('content-length') ?? 0)
      const hash = createHash('sha512')
      let bajado = 0
      const archivo = fs.createWriteStream(tgz)
      const lector = r.body.getReader()
      for (;;) {
        const { done, value } = await lector.read()
        if (done) break
        hash.update(value)
        bajado += value.length
        if (total > 0) this.progreso = Math.min(0.95, (bajado / total) * 0.95)
        if (!archivo.write(value)) await new Promise<void>((res) => archivo.once('drain', () => res()))
      }
      await new Promise<void>((res, rej) => archivo.end((e?: Error | null) => (e ? rej(e) : res())))
      // 2. verificar antes de abrir nada
      if ('sha512-' + hash.digest('base64') !== p.integrity) throw new Error('La descarga de OpenCode no coincide con la huella publicada: no la instalé.')
      // 3. sacar el binario del tar (package/bin/opencode[.exe])
      const buscado = `package/bin/${nombreBinario()}`
      let encontrado = false
      await pipeline(fs.createReadStream(tgz), zlib.createGunzip(), new ExtractorTar((nombre) => (nombre === buscado ? tmp : undefined), () => { encontrado = true }))
      if (!encontrado) throw new Error('El paquete de OpenCode no trae el programa.')
      if (process.platform !== 'win32') fs.chmodSync(tmp, 0o755)
      fs.renameSync(tmp, destino)
      this.progreso = 1
      // las versiones viejas que haya instalado la app
      for (const v of fs.readdirSync(path.dirname(dir))) if (v !== versionOpenCode) fs.rmSync(path.join(path.dirname(dir), v), { recursive: true, force: true })
    } finally {
      fs.rmSync(tgz, { force: true })
      fs.rmSync(tmp, { force: true })
    }
  }
}

/** Lector de tar en streaming: escribe en disco las entradas que `destinoDe` elige y saltea el resto. */
export class ExtractorTar extends Writable {
  private buf: Buffer = Buffer.alloc(0)
  private restante = 0
  private relleno = 0
  private salida?: fs.WriteStream
  private terminado = false

  constructor(private readonly destinoDe: (nombre: string) => string | undefined, private readonly alExtraer: (nombre: string) => void) { super() }

  override _write(chunk: Buffer, _enc: string, cb: (e?: Error | null) => void) {
    this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk])
    this.procesar().then(() => cb(), cb)
  }

  override _final(cb: (e?: Error | null) => void) {
    const s = this.salida
    if (!s) return cb()
    s.end((e?: Error | null) => cb(e))
  }

  private async procesar() {
    while (!this.terminado) {
      if (this.restante > 0) {
        if (this.buf.length === 0) return
        const n = Math.min(this.restante, this.buf.length)
        const parte = this.buf.subarray(0, n)
        this.buf = this.buf.subarray(n)
        this.restante -= n
        if (this.salida && !this.salida.write(parte)) await new Promise<void>((res) => this.salida!.once('drain', () => res()))
        if (this.restante === 0 && this.salida) {
          const s = this.salida
          this.salida = undefined
          await new Promise<void>((res, rej) => s.end((e?: Error | null) => (e ? rej(e) : res())))
        }
        continue
      }
      if (this.relleno > 0) {
        const n = Math.min(this.relleno, this.buf.length)
        this.buf = this.buf.subarray(n)
        this.relleno -= n
        if (this.relleno > 0) return
        continue
      }
      if (this.buf.length < 512) return
      const h = this.buf.subarray(0, 512)
      this.buf = this.buf.subarray(512)
      if (h.every((b) => b === 0)) { this.terminado = true; return }
      const texto = (a: number, l: number) => h.subarray(a, a + l).toString('utf8').replace(/\0.*$/s, '')
      const tam = parseInt(texto(124, 12).trim() || '0', 8)
      const tipo = String.fromCharCode(h[156]!)
      const prefijo = texto(345, 155)
      const nombre = (prefijo ? prefijo + '/' : '') + texto(0, 100)
      this.restante = tam
      this.relleno = (512 - (tam % 512)) % 512
      if ((tipo === '0' || tipo === '\0') && tam > 0) {
        const d = this.destinoDe(nombre)
        if (d) { this.salida = fs.createWriteStream(d); this.alExtraer(nombre) }
      }
    }
  }
}
