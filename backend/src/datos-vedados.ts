// Que ningún agente pueda tocar la carpeta de datos de la app (`config.datosDir`): ahí están hq.db (con los mensajes de
// WhatsApp), `whatsapp/` y `secretaria/` (la memoria privada). Las corridas de claude llevan `--allowedTools Read` sin ruta,
// así que una inyección en un mensaje podría pedirle a un agente que lea esos archivos si conoce la ruta. La defensa son
// reglas `--disallowedTools` con la ruta de datos, en TODA corrida que lance claude con herramientas de archivos. Las
// herramientas de la secretaría (`memoria_*`, WhatsApp) son MCP: no necesitan leer esa carpeta.
import fs from 'node:fs'
import path from 'node:path'

/** `Edit(//abs/path)`: la doble barra marca una ruta absoluta para Claude Code. En Windows la ruta va con `/`
 *  (`Edit(//C:/Users/…)`): cómo la interpreta Claude Code queda para el spike de Windows (plan, riesgo 2). */
export function regla(herramienta: string, ruta: string): string {
  return `${herramienta}(//${ruta.replace(/\\/g, '/').replace(/^\/+/, '')})`
}

/** Herramientas de archivos que se vedan sobre la carpeta de datos. */
export const herramientasArchivo = ['Read', 'Glob', 'Grep', 'Edit', 'Write']

let aviso: ((m: string) => void) | undefined
const avisados = new Set<string>()
/** Dónde van los avisos (el log de la app); el ClaudeRunner lo fija al crearse. */
export function fijarAvisoDatos(f: (m: string) => void) { aviso = f }

const sinCase = process.platform === 'win32' || process.platform === 'darwin'
const norm = (p: string) => { const r = path.resolve(p); return sinCase ? r.toLowerCase() : r }
/** `a` es `b` o está adentro de `b` (sin mirar enlaces; ver `real`). */
export function adentro(a: string, b: string): boolean {
  const x = norm(a), y = norm(b)
  return x === y || x.startsWith(y.endsWith(path.sep) ? y : y + path.sep)
}
export function real(p: string): string {
  try { return fs.realpathSync(p) } catch { return path.resolve(p) }
}

/** Rutas con las que hay que vedar la carpeta de datos: la configurada y, si es un enlace, su destino real. */
function rutasDatos(datosDir: string): string[] {
  const out = [path.resolve(datosDir)]
  const r = real(datosDir)
  if (norm(r) !== norm(out[0]!)) out.push(r)
  return out
}

/** Reglas de `--disallowedTools` que vedan leer, buscar y escribir la carpeta de datos (y `Bash` que la nombre, como
 *  mejora de mejor esfuerzo: no es una barrera, ver backend/API.md «Límites conocidos»). `carpetas` son las carpetas donde
 *  corre la corrida (la oficina): si la carpeta de datos las contiene (o es una de ellas) no se veda nada, porque se
 *  vedaría la oficina entera, y se avisa en el log. Si la oficina contiene a la de datos se veda igual esa subcarpeta. */
export function vedadasDatos(datosDir: string, carpetas: string[] = [], conBash = true): string[] {
  if (datosDir.trim() === '') return []
  const rutas = rutasDatos(datosDir)
  for (const c of carpetas) {
    if (c === '') continue
    const cs = [c, real(c)]
    if (rutas.some((d) => cs.some((x) => adentro(x, d)))) {
      const m = `Permisos: la carpeta de datos (${datosDir}) contiene a la de trabajo (${c}) o es la misma: no se veda a los agentes, porque se vedaría la oficina entera. Usá carpetas distintas.`
      if (!avisados.has(m)) { avisados.add(m); aviso?.(m) }
      return []
    }
  }
  const out: string[] = []
  for (const r of rutas) {
    for (const h of herramientasArchivo) out.push(regla(h, r + '/**'))
    if (conBash) {
      const f = r.replace(/\\/g, '/')
      out.push(`Bash(*${f}*)`)
      if (f !== r) out.push(`Bash(*${r}*)`)
    }
  }
  return out
}

/** Si un pedido rechazado apunta a la carpeta de datos: ahí el veto (`vedadasDatos`) le gana a cualquier permiso, así que
 *  preguntarle a la persona no sirve (aprobaría y el agente volvería a chocar, una y otra vez). Mira la ruta del archivo
 *  (Read/Edit/Write…) o el comando de Bash, con `~`, comillas y espacios escapados resueltos. */
export function tocaDatos(datosDir: string, home: string, herramienta: string, input: Record<string, unknown>): boolean {
  if (datosDir.trim() === '') return false
  const rutas = rutasDatos(datosDir)
  const ruta = [input.file_path, input.notebook_path, input.path].find((x): x is string => typeof x === 'string')
  if (ruta !== undefined && herramienta !== 'Bash') {
    const abs = ruta === '~' || ruta.startsWith('~/') ? path.join(home, ruta.slice(1)) : ruta
    return rutas.some((d) => adentro(abs, d) || adentro(real(abs), d))
  }
  if (herramienta !== 'Bash' || typeof input.command !== 'string') return false
  const limpio = (x: string) => x.replace(/\\(.)/g, '$1').replace(/["']/g, '').replace(/\\/g, '/')
  const homeF = home.replace(/\\/g, '/')
  const cmd = limpio(input.command).replace(/(^|[\s=:(])~(?=\/|$)/g, `$1${homeF}`).replace(/\$\{?HOME\}?(?=\/|$)/g, homeF)
  const c = sinCase ? cmd.toLowerCase() : cmd
  const crudo = sinCase ? input.command.toLowerCase() : input.command
  const igual = (x: string) => (sinCase ? x.toLowerCase() : x)
  return rutas.some((d) => c.includes(igual(d.replace(/\\/g, '/'))) || crudo.includes(igual(d)))
}

/** Suma `extra` a `lista` sin repetir. */
export function sumarVedadas(lista: string[], extra: string[]): string[] {
  const out = [...lista]
  for (const v of extra) if (!out.includes(v)) out.push(v)
  return out
}
