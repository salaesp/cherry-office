// Docker falso: recuerda los contenedores que le piden (con sus etiquetas, variables y estado) y anota cada comando.
export class DockerFalso {
  constructor() { this.imagen = 'cherry-office:local'; this.cs = new Map(); this.redes = new Set(); this.volumenes = new Set(); this.llamadas = []; this.status = {}; this.logs = {}; this.hayImagen = true; this.imagenId = 'sha256:uno'; this.imagenCommit = ''; this.fallaEn = null }
  nota(...a) { this.llamadas.push(a.join(' ')) }
  async disponible() { return { ok: true, version: '29' } }
  async imagenExiste() { return this.hayImagen }
  async imagenInfo() { return this.hayImagen ? { id: this.imagenId, commit: this.imagenCommit } : null }
  async contenedores() { return [...this.cs.values()].map((c) => ({ nombre: c.nombre, estado: c.estado, imagen: c.imagen, etiquetas: c.etiquetas, env: c.env })) }
  async correr(args) {
    if (this.fallaEn && args.join(' ').includes(this.fallaEn)) throw new Error('falló ' + this.fallaEn)
    const get = (flag) => { const r = []; args.forEach((a, i) => { if (a === flag) r.push(args[i + 1]) }); return r }
    const nombre = get('--name')[0]
    const etiquetas = Object.fromEntries(get('--label').map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)] }))
    const env = Object.fromEntries(get('-e').map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)] }))
    this.nota('run', ...args)
    this.cs.set(nombre, { nombre, estado: 'running', etiquetas, env, args, imagen: args.at(-1) === this.imagen ? this.imagenId : args.at(-1) })
    return 'id'
  }
  async parar(n) { this.nota('stop', n); this.cs.get(n).estado = 'exited' }
  async arrancar(n) { this.nota('start', n); this.cs.get(n).estado = 'running' }
  async reiniciar(n) { this.nota('restart', n) }
  async quitar(n) { this.nota('rm', n); this.cs.delete(n); return { codigo: 0 } }
  async crearRed(n) { this.nota('network create', n); this.redes.add(n) }
  async quitarRed(n) { this.nota('network rm', n); this.redes.delete(n); return { codigo: 0 } }
  async quitarVolumen(n) { this.nota('volume rm', n); return { codigo: 0 } }
  async registro(n) { return this.logs[n] ?? '' }
  async dentro(n) { return { codigo: 0, salida: this.status[n] ?? '{}', error: '' } }
  async ejecutar(args) { this.nota(...args); return { codigo: 0, salida: '', error: '' } }
}
