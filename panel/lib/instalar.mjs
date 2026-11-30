// Instala desde el panel lo que la voz necesita, con Homebrew (`brew install`). Solo una lista cerrada de programas: la API no
// instala cualquier cosa. Si no hay Homebrew no se intenta instalarlo (pide contraseña y una terminal): la página manda a brew.sh.
import { spawn } from 'node:child_process'

export const HERRAMIENTAS = {
  'whisper-cpp': { formula: 'whisper-cpp', nombre: 'whisper.cpp' },
  ffmpeg: { formula: 'ffmpeg', nombre: 'ffmpeg' },
}

export class Instalador {
  constructor({ brew, spawnar = spawn, alTerminar = () => {} }) {
    Object.assign(this, { brew, spawnar, alTerminar })
    this.actual = null // {que, linea}
    this.error = undefined
  }

  info() { return { brew: !!this.brew, instalando: this.actual?.que ?? null, linea: this.actual?.linea ?? '', ...(this.error ? { error: this.error } : {}) } }

  /** Empieza a instalar (en segundo plano). Rechaza si no hay Homebrew, ya hay una instalación o el programa no está en la lista. */
  iniciar(que) {
    const h = HERRAMIENTAS[que]
    if (!h) throw new Error('Ese programa no se puede instalar desde acá.')
    if (!this.brew) throw new Error('Falta Homebrew. Instalalo desde https://brew.sh y volvé.')
    if (this.actual) throw new Error(`Ya se está instalando ${HERRAMIENTAS[this.actual.que].nombre}.`)
    this.error = undefined
    this.actual = { que, linea: 'Empezando…' }
    const ult = []
    let p
    const fin = (ok, motivo) => {
      const a = this.actual
      this.actual = null
      if (!ok) this.error = `No pude instalar ${h.nombre}: ${motivo || ult.slice(-2).join(' ') || 'brew falló'}`
      this.alTerminar(que, ok)
      void a
    }
    try { p = this.spawnar(this.brew, ['install', h.formula], { env: { ...process.env, HOMEBREW_NO_ENV_HINTS: '1', HOMEBREW_NO_INSTALL_CLEANUP: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }) } catch (e) { return fin(false, String(e.message ?? e)) }
    const linea = (d) => String(d).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => { ult.push(l); if (ult.length > 10) ult.shift(); if (this.actual) this.actual.linea = l.slice(0, 160) })
    p.stdout?.on('data', linea)
    p.stderr?.on('data', linea)
    p.on('error', (e) => fin(false, String(e.message ?? e)))
    p.on('close', (c) => fin(c === 0))
  }
}
