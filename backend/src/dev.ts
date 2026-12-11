// Servidor de desarrollo: la interfaz de la oficina en el navegador con el backend TypeScript.
//
//   cd backend && npm run dev            → http://localhost:8765
//
// Variables: PORT (8765), HQ_HOME (carpeta personal alternativa; tests), HQ_DATA_DIR, HQ_OFICINAS_DIR, CLAUDE_BIN,
// HQ_CONFIG y las demás de Config. HQ_UI_DIR apunta a otra carpeta `oficina/` (por defecto la del repo). HQ_HOSTS: nombres
// extra por los que se entra, separados por comas (p. ej. `alfred.tu-red.ts.net` detrás de `tailscale serve`, que da https y
// así el navegador deja usar el micrófono); por defecto solo localhost. HQ_BIND: dirección donde escucha (por defecto
// 127.0.0.1; en Docker, 0.0.0.0).
// Acceso protegido (docs/acceso.md): HQ_AUTH=1 (o HQ_CLAVE_ADMIN) hace que todo pida un dispositivo emparejado; HQ_CLAVE_ADMIN es la
// clave con la que el panel de Docker administra los dispositivos; HQ_URL_PUBLICA, la dirección desde afuera (para armar enlaces).
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { crearActualizadorDocker } from './actualizar-docker.js'
import { crearActualizador } from './actualizar-web.js'
import { createBackend } from './backend.js'
import { Config } from './config.js'
import { Dispositivos } from './dispositivos.js'
import { memoriaExternaDe } from './memoria-externa.js'
import { crearNovedades } from './novedades.js'
import { ServidorDev } from './servidor-dev.js'
import { versionDelRepo } from './version.js'

const env = process.env
// dist/src/dev.js o src/dev.ts → raíz del repo
const aqui = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(aqui, aqui.includes(`${path.sep}dist${path.sep}`) ? '../../..' : '../..')
const ui = env.HQ_UI_DIR ? path.resolve(env.HQ_UI_DIR) : path.join(repo, 'oficina')
const vendor = path.join(repo, 'oficina/vendor')
const puerto = Number(env.PORT) > 0 ? Number(env.PORT) : 8765
const home = env.HQ_HOME || os.homedir()

let backend: ReturnType<typeof createBackend>
try {
  const config = Config.load(home, env)
  config.version = versionDelRepo(repo) ?? config.version
  backend = createBackend({ config, env })
} catch (e) {
  process.stderr.write(`oficina-dev: no pude arrancar el backend: ${e}\n`)
  process.exit(1)
}

// Solo la versión web (un clon git con actualizar.sh) se actualiza desde la interfaz; la app de escritorio usa las releases.
// En Docker (creada por el panel), la misma sección se lo pide al panel de la compu (actualizar-docker.ts).
const actualizador = crearActualizador({ repo, datosDir: backend.config.datosDir, env, procesosVivos: () => backend.runner.procesosVivos })
  ?? crearActualizadorDocker(env, () => backend.runner.procesosVivos)
if (actualizador) backend.servicios.router.registrarExtra(actualizador)
// Lo que entró a la oficina (el corcho de Novedades): del clon git o, en Docker, de oficina/novedades.json que armó el panel
const novedades = crearNovedades({ repo, ui, datosDir: backend.config.datosDir })
if (novedades) backend.servicios.router.registrarExtra(novedades)

const hostsExtra = (env.HQ_HOSTS ?? '').split(',').map((x) => x.trim()).filter((x) => x !== '')
const protegida = env.HQ_AUTH === '1' || !!env.HQ_CLAVE_ADMIN
const dispositivos = protegida ? new Dispositivos(path.join(backend.config.datosDir, 'dispositivos.json')) : undefined
const servidor = new ServidorDev({
  router: backend.router, raizUI: ui, raizVendor: vendor, puerto, hostsExtra, log: backend.log, ...(env.HQ_BIND ? { escuchar: env.HQ_BIND } : {}),
  ...(dispositivos ? { dispositivos } : {}), ...(env.HQ_CLAVE_ADMIN ? { claveAdmin: env.HQ_CLAVE_ADMIN } : {}), ...(env.HQ_URL_PUBLICA ? { urlPublica: env.HQ_URL_PUBLICA } : {}),
  mcpMemoria: async (cuerpo, quien) => memoriaExternaDe(backend.servicios)?.procesar(cuerpo, quien),
})
try {
  await servidor.arrancar()
} catch (e) {
  process.stderr.write(`oficina-dev: no pude escuchar en el puerto ${puerto}: ${e}\n`)
  await backend.shutdown()
  process.exit(1)
}
console.log(`Oficina (desarrollo) en http://localhost:${puerto}  ·  datos: ${backend.config.datosDir}  ·  Ctrl+C para salir`)
if (dispositivos) console.log(`Acceso protegido: cada dispositivo se vincula con un enlace de un solo uso (${dispositivos.vacio() ? 'todavía no hay ninguno: ' : ''}node dist/src/emparejar.js)`)

// Ctrl+C / kill: mata los claude en curso y cierra la base antes de salir.
let saliendo = false
for (const s of ['SIGINT', 'SIGTERM'] as const) {
  process.on(s, async () => {
    if (saliendo) return
    saliendo = true
    await servidor.cerrar()
    await backend.shutdown()
    process.exit(0)
  })
}
