// Actualizar las oficinas cuando lo pide una de ellas (Ajustes › Actualizar en la oficina, también desde el celular): el
// contenedor no tiene el repo ni puede cambiarse la imagen, así que el panel hace lo que haría la persona en la compu:
//   planos       → git pull --ff-only en el repositorio del panel
//   construyendo → prepara la imagen de nuevo (si el commit cambió)
//   reinicio     → rehace las oficinas que corren con la imagen anterior (la que lo pidió incluida)
// El estado tiene la forma del de la versión web (backend/src/actualizar-web.ts), así la interfaz y la obra no cambian.
import { execFile } from 'node:child_process'

export function gitReal(repo) {
  return (args, timeout = 15_000) => new Promise((resolve, reject) => {
    execFile('git', ['-C', repo, ...args], { timeout, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' } },
      (err, stdout, stderr) => err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout).trim()))
  })
}

export class Actualizador {
  /** `construir()`: prepara la imagen y resuelve `{ok, error?}` (Panel.construirImagen). */
  constructor({ git, docker, oficinas, construir }) {
    Object.assign(this, { git, docker, oficinas, construir })
    this.corrida = null   // { etapa, lineas, codigo, terminada }
  }

  get corriendo() { return Boolean(this.corrida && this.corrida.terminada === null) }

  ultima() {
    const c = this.corrida
    if (!c) return null
    return { codigo: c.codigo, ok: c.codigo === 0, terminada: c.terminada, salida: c.lineas.slice(-40).join('\n') }
  }

  /** Lo que ve la oficina `id`: la versión con la que corre ella, los commits nuevos y cómo va una corrida. */
  async estado(id) {
    const c = (await this.oficinas.todas()).find((x) => x.etiquetas['cherry-office.id'] === id)
    if (!c) throw new Error('No encuentro esa oficina.')
    const [suya, preparada] = await Promise.all([c.imagen ? this.docker.imagenInfo(c.imagen) : null, this.docker.imagenInfo()])
    const head = await this.git(['rev-parse', 'HEAD'])
    const enGit = async (x) => { try { await this.git(['cat-file', '-e', `${x}^{commit}`]); return true } catch { return false } }
    // el commit con el que se armó su imagen; las imágenes de antes no lo tienen anotado
    const propio = suya?.commit && (await enGit(suya.commit)) ? suya.commit : ''
    const vieja = Boolean(preparada && c.imagen && c.imagen !== preparada.id)
    const base = propio || head
    const [version, fecha, rama] = await Promise.all([
      propio ? this.git(['describe', '--tags', '--always', base]) : Promise.resolve(vieja ? 'anterior' : await this.git(['describe', '--tags', '--always', base])),
      this.git(['log', '-1', '--format=%cI', base]).catch(() => ''),
      this.git(['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ''),
    ])
    // la obra recarga la página cuando cambia este commit: sin el anotado, el id de la imagen
    const actual = { commit: propio || `imagen-${String(c.imagen).replace(/^sha256:/, '').slice(0, 12)}`, version, fecha, rama }
    const cambiosLocales = (await this.git(['status', '--porcelain', '--untracked-files=no']).catch(() => '')) !== ''
    let nuevos = [], pendientes = 0, error = null, remoto = null
    if (!this.corriendo) try {
      remoto = await this.git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
      const [origen, ...resto] = remoto.split('/')
      await this.git(['fetch', '--quiet', origen, resto.join('/')], 30_000)
      pendientes = Number(await this.git(['rev-list', '--count', `${base}..@{u}`])) || 0
      const log = await this.git(['log', '--no-merges', '--format=%h%x09%cI%x09%s', `${base}..@{u}`])
      nuevos = log === '' ? [] : log.split('\n').map((l) => { const [commit, f, ...t] = l.split('\t'); return { commit, fecha: f, titulo: t.join('\t') } })
    } catch (e) {
      error = remoto ? `No pude buscar cambios: ${e.message}` : `La rama ${rama} del repositorio de la compu no sigue a ninguna rama remota.`
    }
    // ya está todo bajado y preparado, pero esta oficina sigue con la imagen anterior: también hay algo que actualizar
    if (vieja && pendientes === 0) pendientes = 1
    return {
      actual, remoto, nuevos, pendientes, reinicia: true, buscado: Date.now(), error, cambiosLocales, docker: true,
      corriendo: this.corriendo, etapa: this.corriendo ? this.corrida.etapa : null, ultima: this.ultima(),
    }
  }

  /** Arranca una corrida. `false` si ya hay una. */
  arrancar() {
    if (this.corriendo) return false
    this.corrida = { etapa: 'planos', lineas: [`Actualización pedida desde una oficina, ${new Date().toLocaleString('es-AR')}`], codigo: null, terminada: null }
    void this.correr()
    return true
  }

  async correr() {
    const c = this.corrida
    const linea = (t) => { for (const l of String(t).split(/\r?\n/)) if (l.trim()) { c.lineas.push(l); if (c.lineas.length > 200) c.lineas.shift() } }
    const fin = (codigo) => { c.codigo = codigo; c.terminada = Date.now() }
    try {
      linea('Buscando cambios…')
      const locales = await this.git(['status', '--porcelain', '--untracked-files=no'])
      if (locales !== '') { linea('Hay cambios locales en el repositorio de la compu. Guardalos o descartalos antes de actualizar:'); linea(locales); return fin(1) }
      linea(await this.git(['pull', '--ff-only'], 180_000))
      const head = await this.git(['rev-parse', 'HEAD'])
      const img = await this.docker.imagenInfo()
      if (!img || img.commit !== head) {
        c.etapa = 'construyendo'
        linea('Preparando la imagen…')
        const r = await this.construir()
        if (!r.ok) { linea(r.error || 'No se pudo preparar la imagen.'); return fin(1) }
      }
      c.etapa = 'reinicio'
      linea('Rehaciendo las oficinas con la imagen nueva…')
      const ids = await this.oficinas.actualizarTodas()
      linea(ids.length ? `Actualizadas: ${ids.join(', ')}` : 'Las oficinas ya estaban al día.')
      fin(0)
    } catch (e) {
      linea(e instanceof Error ? e.message : String(e))
      fin(1)
    }
  }
}
