// Configuración del panel: ~/.cherry-office-panel/config.json (PANEL_HOME la cambia; los tests). Los modelos de voz y las
// configuraciones de Tailscale viven en la misma carpeta. Las oficinas no se guardan acá: se leen de Docker (etiquetas).
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const porDefecto = {
  /** Modelo de voz activo (id del catálogo) o null: sin voz compartida. */
  vozModelo: null,
  vozPuerto: 8178,
  /** Dónde escucha el servidor de voz. Mac/Windows: solo esta compu (Docker Desktop llega por host.docker.internal). Linux: todas. */
  vozHost: process.platform === 'linux' ? '0.0.0.0' : '127.0.0.1',
  /** Por dónde las oficinas le piden al panel que las actualice (desde su contenedor, por host.docker.internal). Las pide con
   *  su clave de administración. Mac/Windows: solo esta compu; Linux: todas (el contenedor llega por la IP del puente). */
  oficinasPuerto: 8799,
  oficinasHost: process.platform === 'linux' ? '0.0.0.0' : '127.0.0.1',
  /** Nombres extra por los que se entra a las oficinas (HQ_HOSTS), separados por comas. */
  hostsExtra: '',
}

export class Config {
  constructor(carpeta = process.env.PANEL_HOME || path.join(os.homedir(), '.cherry-office-panel')) {
    this.carpeta = carpeta
    this.archivo = path.join(carpeta, 'config.json')
    this.modelos = path.join(carpeta, 'modelos')
    this.ts = path.join(carpeta, 'ts')
    this.valores = { ...porDefecto }
    try { Object.assign(this.valores, JSON.parse(fs.readFileSync(this.archivo, 'utf8'))) } catch {}
  }

  get(k) { return this.valores[k] }

  /** El secreto del panel (se crea la primera vez): de él salen las claves con las que administra cada oficina. No sale de esta compu. */
  secreto() {
    if (!this.valores.secreto) this.poner({ secreto: crypto.randomBytes(32).toString('hex') })
    return this.valores.secreto
  }

  poner(cambios) {
    Object.assign(this.valores, cambios)
    fs.mkdirSync(this.carpeta, { recursive: true })
    const tmp = this.archivo + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(this.valores, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, this.archivo)
  }
}
