// App de escritorio de la Oficina (Mac y Windows): la carcasa Electron alrededor del backend TypeScript.
// Reemplazó a la app Swift de Mac (hasta la 0.7):
// - La página se sirve por el esquema hq://app/ (estáticos en lista blanca y /api/* al router, en proceso: sin puerto).
// - El front habla con la app por `window.webkit.messageHandlers.hq.postMessage` (lo expone el preload).
// - Cerrar la ventana no cierra la app: queda en la bandeja (Windows) o en el Dock y la barra de menú (Mac; se puede
//   dejar en uno solo: Ajustes › General, iconos.ts).
// - Dos modos (se elige la primera vez, __conectar.html): la oficina corre acá (backend en proceso) o la app se conecta a
//   una oficina remota y reenvía /api/* con el token del dispositivo (remoto.ts, docs/plan-oficina-remota.md).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, protocol, shell, Tray,
  type IpcMainInvokeEvent, type MenuItemConstructorOptions,
} from 'electron'
import { createBackend, type Backend } from '../../backend/src/backend.js'
import { crearNovedades } from '../../backend/src/novedades.js'
import { formatearHora } from '../../backend/src/hora.js'
import { Config } from '../../backend/src/config.js'
import { ejecutable, resolver } from './abrir.js'
import * as actualizaciones from './actualizaciones.js'
import { AccesoCelular } from './celular.js'
import { archivo, mime, raices } from './estaticos.js'
import { hostWhatsApp } from './whatsapp.js'
import { hostSecretos } from './secretos.js'
import { leerEnlace } from './enlace.js'
import { AvisosRemotos, type AvisoRemoto } from './avisos-remotos.js'
import { Isla } from './isla.js'
import { hashValido } from './isla-forma.js'
import { cargarDondeIcono, conBarra, conDock, guardarDondeIcono, leerDondeIcono, type DondeIcono } from './iconos.js'
import { borrarToken, guardarModo, leerModo, leerToken, OficinaRemota, vincular, type Modo, type Problema } from './remoto.js'
import onboardingHTML from './onboarding.html'
import conectarHTML from './conectar.html'

const esMac = process.platform === 'darwin'
const esWindows = process.platform === 'win32'
const ORIGEN = 'hq://app'

protocol.registerSchemesAsPrivileged([
  { scheme: 'hq', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: false } },
])
app.setName('Oficina')
if (esWindows) app.setAppUserModelId('com.oficina.app') // notificaciones con el nombre y el ícono de la app

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => mostrar())
  void app.whenReady().then(arrancar)
}

/** La oficina de esta compu (modo local); en los otros modos no se crea. */
let backend: Backend | undefined
/** La oficina remota (modo remoto, ya vinculada). */
let remota: OficinaRemota | undefined
let modo: Modo = 'local'
/** Lo guardado del modo remoto (la dirección y el id del dispositivo, aunque falte el token). */
let guardadoRemoto: { url?: string; dispositivo?: string } = {}
/** Los avisos de la oficina remota (en local salen de `backend.avisos`). */
let avisosRemotos: AvisosRemotos | undefined
/** Por qué no se puede usar la oficina remota (lo muestra __conectar.html). */
let problema: { problema: Problema; detalle?: string } | undefined
let ventana: BrowserWindow | undefined
let bandeja: Tray | undefined
/** Mac: el ícono en el Dock, en la barra de menú o en los dos (Ajustes › General; iconos.ts) */
let dondeIcono: DondeIcono = 'ambos'
let saliendo = false
let refrescarBandeja: (() => Promise<void>) | undefined
let celular: AccesoCelular | undefined
/** La isla de arriba (Mac) o el panel de la bandeja (Windows): isla.ts */
let isla: Isla | undefined

// MARK: - arranque

async function arrancar() {
  const env = process.env
  const config = Config.load(os.homedir(), env)
  config.version = app.getVersion()
  const g = leerModo(app.getPath('userData'), () => hayDatosLocales(config))
  modo = g.modo
  if (g.modo === 'local') {
    backend = createBackend({ config, env, whatsapp: hostWhatsApp(config.datosDir, __dirname, app.isPackaged, process.resourcesPath), secretos: hostSecretos(config.datosDir) })
  } else if (g.modo === 'remoto') {
    guardadoRemoto = { url: g.url, dispositivo: g.dispositivo }
    const token = leerToken(app.getPath('userData'))
    if (token) remota = new OficinaRemota(g.url!, token, perdioVinculo)
    else problema = { problema: 'sin-vinculo' }
  }
  const r = raices(app.isPackaged, process.resourcesPath, path.resolve(__dirname, '../..'))
  // lo que entró a la oficina (el corcho de Novedades): empaquetada, de oficina/novedades.json que armó el build; sin
  // empaquetar, del clon git
  if (backend) {
    const novedades = crearNovedades({ ...(app.isPackaged ? {} : { repo: path.resolve(__dirname, '../..') }), ui: r.ui, datosDir: config.datosDir })
    if (novedades) backend.servicios.router.registrarExtra(novedades)
  }

  protocol.handle('hq', async (req) => {
    const url = new URL(req.url)
    if (url.host !== 'app') return new Response('', { status: 404 })
    let ruta: string
    try { ruta = decodeURIComponent(url.pathname) } catch { return new Response('', { status: 400 }) }
    if (ruta === '/api' || ruta.startsWith('/api/')) {
      const cuerpo = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.from(await req.arrayBuffer())
      const cab = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      if (remota) {
        // la ruta y la query tal como vinieron (claves repetidas incluidas)
        const res = await remota.pedir(req.method, url.pathname + url.search, cuerpo, req.headers.get('content-type'))
        return new Response([204, 205, 304].includes(res.status) ? null : new Uint8Array(res.cuerpo), { status: res.status, headers: cab })
      }
      if (!backend) return new Response(JSON.stringify({ error: 'La oficina no está conectada.' }), { status: 503, headers: cab })
      const query: Record<string, string> = {}
      for (const [k, v] of url.searchParams) query[k] = v
      const res = await backend.router.handle(req.method, ruta, query, cuerpo)
      return new Response(new Uint8Array(res.json), { status: res.status, headers: cab })
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('', { status: 405 })
    if (ruta === '/__onboarding.html') return new Response(onboardingHTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    if (ruta === '/__conectar.html') return new Response(conectarHTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    const f = archivo(r, ruta)
    if (!f) return new Response('', { status: 404 })
    return new Response(req.method === 'HEAD' ? null : new Uint8Array(fs.readFileSync(f)), {
      headers: { 'Content-Type': mime(f), 'Cache-Control': 'no-cache' },
    })
  })

  ipcMain.handle('hq', mensaje)
  if (backend) {
    // acceso desde el celular (Ajustes › Celular): si quedó prendido, se vuelve a levantar
    celular = new AccesoCelular({
      router: backend.router, raices: r, carpeta: app.getPath('userData'),
      alCambiar: () => ejecutarEnPagina('window.App && App.Celular && App.Celular.refrescar && App.Celular.refrescar()'),
    })
    celular.iniciar()
    backend.avisos.on('aviso', notificar)
  }
  armarMenu()
  if (esMac) dondeIcono = cargarDondeIcono(app.getPath('userData'))
  if (esMac && !conDock(dondeIcono)) app.dock?.hide()
  if (modo !== 'elegir' && (!esMac || conBarra(dondeIcono))) armarBandeja()
  await crearVentana()
  if (modo !== 'elegir') {
    isla = new Isla({
      carpeta: app.getPath('userData'), preload: path.join(__dirname, 'preload.cjs'), origen: ORIGEN,
      abrirApp: (hash) => {
        mostrar()
        if (hash) ejecutarEnPagina(`location.hash = ${JSON.stringify(hash)}`)
      },
      bandeja: () => bandeja?.getBounds(),
      // Hablar vive en la ventana grande (aunque esté escondida): oficina/ui/isla-puente.js
      orden: (o) => {
        // la llamada corre en esta ventana aunque esté escondida: mientras dure, sin frenar sus relojes ni su audio
        if (o.hacer === 'llamar') ventana?.webContents.setBackgroundThrottling(false)
        ejecutarEnPagina(`window.App && App.IslaPuente && App.IslaPuente.orden(${JSON.stringify(o)})`)
      },
    })
    isla.iniciar()
  }
  actualizaciones.iniciar({
    ventana: () => ventana,
    alCambiar: () => {
      armarMenu()
      void refrescarBandeja?.()
      // la bajada también se ve en «Trabajando ahora» de la página (oficina/ui/trabajos.js)
      ejecutarEnPagina(`window.App && App.Trabajos && App.Trabajos.escritorio(${JSON.stringify(actualizaciones.estadoActual())})`)
    },
    alAvisar: (texto) => ejecutarEnPagina(`window.App && App.aviso && App.aviso(${JSON.stringify(texto)})`),
  })

  app.on('activate', () => mostrar()) // clic en el Dock
  app.on('window-all-closed', () => { /* la app sigue viva en la bandeja / el Dock */ })
  app.on('before-quit', (e) => {
    if (saliendo) return
    e.preventDefault()
    saliendo = true
    avisosRemotos?.parar()
    isla?.parar()
    globalShortcut.unregisterAll()
    void Promise.resolve(celular?.cerrar()).catch(() => {}).then(() => backend?.shutdown()).finally(() => {
      // con una actualización bajada, electron-updater lanza el instalador y cierra la app; por las dudas, salida forzada
      if (actualizaciones.instalarAlSalir()) setTimeout(() => app.exit(0), 5_000)
      else app.exit(0)
    })
  })
}

/** ¿Esta compu ya usaba la oficina local? (quien actualiza desde una versión anterior no tiene que elegir el modo) */
function hayDatosLocales(config: Config): boolean {
  if (['hq.db', 'config.json'].some((f) => fs.existsSync(path.join(config.datosDir, f)))) return true
  try { return fs.readdirSync(config.oficinasDir).some((f) => !f.startsWith('.')) } catch { return false }
}

/** Un pedido a la oficina (local o remota) desde la carcasa: la bandeja, abrir/borrar, el arranque. */
async function pedirApi(metodo: string, ruta: string, cuerpo?: Buffer): Promise<{ status: number; datos: Record<string, any> }> {
  let status = 503
  let b: Buffer = Buffer.alloc(0)
  try {
    if (remota) ({ status, cuerpo: b } = await remota.pedir(metodo, ruta, cuerpo))
    else if (backend) ({ status, json: b } = await backend.router.handle(metodo, ruta, {}, cuerpo))
  } catch { /* queda 503 */ }
  let datos: Record<string, any> = {}
  try { datos = JSON.parse(b.toString('utf8')) } catch { /* */ }
  return { status, datos }
}

async function api(ruta: string): Promise<Record<string, any>> {
  const r = await pedirApi('GET', ruta)
  return r.status >= 200 && r.status < 300 ? r.datos : {}
}

/** Reinicia la app (al cambiar de modo: se arranca de cero con el modo nuevo). */
function reiniciar() {
  app.relaunch()
  app.quit()
}

/** La oficina remota respondió que esta app ya no está vinculada (la revocaron): se vuelve a la pantalla de vincular. */
function perdioVinculo() {
  avisosRemotos?.parar()
  if (!ventana || !ventana.webContents.getURL().startsWith(ORIGEN + '/index.html')) return
  problema = { problema: 'sin-vinculo' }
  void ventana.loadURL(`${ORIGEN}/__conectar.html`)
}

// MARK: - ventana

const archivoVentana = () => path.join(app.getPath('userData'), 'ventana.json')

function boundsGuardados(): Electron.Rectangle | undefined {
  try {
    const b = JSON.parse(fs.readFileSync(archivoVentana(), 'utf8'))
    if ([b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n))) return b
  } catch {}
  return undefined
}

async function crearVentana() {
  const b = boundsGuardados()
  const w = new BrowserWindow({
    width: b?.width ?? 1280, height: b?.height ?? 820, x: b?.x, y: b?.y,
    minWidth: 900, minHeight: 600, title: 'Oficina', show: false,
    backgroundColor: '#f6f1ea', autoHideMenuBar: esWindows,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false,
      // visor de PDF de Chromium para la vista previa de entregas (revisar.js)
      plugins: true,
      // el preload le cuenta a la página que la oficina es remota (window.oficinaApp.remoto)
      // y su dirección (la vuelta del inicio de sesión de un conector MCP, conectores-mcp-oauth.ts, va a la oficina)
      additionalArguments: modo === 'remoto' ? ['--oficina-remoto', ...origenRemoto(remota?.url ?? guardadoRemoto.url)] : [] },
  })
  ventana = w
  const guardar = () => { try { if (!w.isMinimized() && !w.isMaximized()) fs.writeFileSync(archivoVentana(), JSON.stringify(w.getBounds())) } catch {} }
  w.on('resize', guardar)
  w.on('move', guardar)
  w.on('close', (e) => {
    if (saliendo) return
    e.preventDefault()
    w.hide()
  })
  w.on('focus', () => { if (esWindows) w.flashFrame(false) })

  // Solo hq:// adentro; http(s) y mailto se abren en el navegador; lo demás no.
  w.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(ORIGEN + '/')) return
    e.preventDefault()
    abrirAfuera(url)
  })
  // Los artefactos del chat corren en iframes sandbox (chat-rico.js): ningún iframe puede cargar la app (hq://) adentro.
  w.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && e.url.startsWith(ORIGEN)) e.preventDefault()
  })
  w.webContents.setWindowOpenHandler(({ url }) => {
    abrirAfuera(url)
    return { action: 'deny' }
  })
  w.once('ready-to-show', () => w.show())

  await cargarPagina()
}

/** Qué página va: elegir el modo / vincular / el problema de la conexión, el onboarding de Claude Code o la oficina. */
async function paginaInicial(): Promise<string> {
  if (modo === 'elegir') return '__conectar.html'
  if (modo === 'remoto') {
    if (!remota) return '__conectar.html'
    const r = await remota.revisar()
    if ('problema' in r) { problema = r; return '__conectar.html' }
    // la sesión de Claude es la de la oficina: si falta, la interfaz ofrece iniciarla desde la web (login-claude.js, Docker)
    problema = undefined
    avisosRemotos ??= new AvisosRemotos(app.getPath('userData'), remota, notificarRemoto)
    avisosRemotos.iniciar()
    return 'index.html'
  }
  const e = await api('/api/estado')
  // con OpenCode (Ajustes › Motor de agentes) no hace falta Claude Code ni su sesión
  const listo = (e.claude === true && e.auth !== false) || e.motor?.tipo === 'opencode'
  return listo ? 'index.html' : '__onboarding.html'
}

async function cargarPagina() {
  if (ventana) await ventana.loadURL(`${ORIGEN}/${await paginaInicial()}`)
}

/** `--oficina-url=<origen>` de la oficina remota, si la dirección es válida. */
function origenRemoto(url: string | undefined): string[] {
  try { return url ? [`--oficina-url=${new URL(url).origin}`] : [] } catch { return [] }
}

function abrirAfuera(url: string) {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
}

function mostrar() {
  if (!ventana) return
  if (ventana.isMinimized()) ventana.restore()
  ventana.show()
  // sin ícono en el Dock la app no pasa sola al frente
  if (esMac && !conDock(dondeIcono)) app.focus({ steal: true })
  ventana.focus()
}

/** Mac: saca o pone el ícono del Dock y el de la barra de menú; la ventana abierta queda abierta y al frente. */
async function ponerDondeIcono(d: DondeIcono) {
  dondeIcono = d
  guardarDondeIcono(app.getPath('userData'), d)
  const abierta = !!ventana?.isVisible()
  if (conDock(d)) await app.dock?.show()
  else app.dock?.hide()
  if (conBarra(d)) { if (modo !== 'elegir') armarBandeja() }
  else { bandeja?.destroy(); bandeja = undefined }
  if (abierta) mostrar()
}

function ejecutarEnPagina(js: string) {
  void ventana?.webContents.executeJavaScript(js).catch(() => {})
}

// MARK: - mensajes del front

async function mensaje(ev: IpcMainInvokeEvent, m: unknown): Promise<unknown> {
  // solo la página de la oficina (frame principal, origen hq://app)
  if (!ventana || ev.sender !== ventana.webContents || ev.senderFrame !== ventana.webContents.mainFrame) return null
  if (!ev.senderFrame?.url.startsWith(ORIGEN + '/')) return null
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  const accion = typeof o.accion === 'string' ? o.accion : typeof o.action === 'string' ? o.action : ''
  // las de la pantalla de conexión, solo desde esa pantalla
  if (['conexion', 'elegirLocal', 'vincular', 'reintentar'].includes(accion) && !ev.senderFrame.url.startsWith(ORIGEN + '/__conectar.html')) return null
  // en modo remoto, lo que actúa sobre el disco de esta compu no tiene sentido: la oficina está en otra máquina
  if (!backend && ['abrir', 'revelar', 'login', 'elegirCarpeta', 'elegirArchivo'].includes(accion)) return null
  switch (accion) {
    case 'conexion':
      return { modo, url: remota?.url ?? guardadoRemoto.url ?? '', ...(problema ?? {}) }
    case 'elegirLocal':
      guardarModo(app.getPath('userData'), { modo: 'local' })
      borrarToken(app.getPath('userData'))
      reiniciar()
      return null
    case 'vincular': {
      const e = leerEnlace(typeof o.enlace === 'string' ? o.enlace : '', typeof o.codigo === 'string' ? o.codigo : '')
      if ('error' in e) return e
      const r = await vincular(app.getPath('userData'), e.url, e.codigo)
      if ('error' in r) return r
      reiniciar()
      return { ok: true }
    }
    case 'reintentar':
      await cargarPagina()
      return null
    case 'abrir':
    case 'revelar':
      await abrirRuta(accion, typeof o.ruta === 'string' ? o.ruta : undefined)
      return null
    case 'acerca':
      acercaDe()
      return null
    case 'borrarOficina':
      return borrarOficina(typeof o.carpeta === 'string' ? o.carpeta : undefined)
    case 'copiar':
      if (typeof o.texto !== 'string' || o.texto.length > 20_000_000) return false
      clipboard.writeText(o.texto)
      return true
    case 'isla':
      // Ajustes › General: la isla de arriba (Mac) o el panel de la bandeja (Windows)
      if (!isla) return null
      // la ventana grande le cuenta a la isla cómo va la llamada de voz y lo que se ve en Hablar (isla-puente.js)
      if (o.hacer === 'aIsla') {
        const m = o.m as Record<string, unknown> | undefined
        if (m?.tipo === 'llamada' && (m.estado === 'fin' || m.estado === 'error')) ventana.webContents.setBackgroundThrottling(true)
        else if (m?.tipo === 'llamada' && typeof m.estado === 'string') ventana.webContents.setBackgroundThrottling(false)
        isla.aPagina(m)
        return true
      }
      return { ...(o.hacer === 'guardar' ? isla.cambiar(o.cambio) : isla.config()), plataforma: process.platform }
    case 'iconos':
      // Ajustes › General (solo Mac): el ícono en el Dock, en la barra de menú o en los dos
      if (!esMac) return null
      if (o.hacer === 'guardar') await ponerDondeIcono(leerDondeIcono({ donde: o.donde }))
      return { donde: dondeIcono }
    case 'insignia':
      insignia(typeof o.n === 'number' ? Math.max(0, Math.floor(o.n)) : 0)
      return null
    case 'open':
      if (typeof o.url === 'string' && /^https:\/\//i.test(o.url)) void shell.openExternal(o.url)
      return null
    case 'login':
      await login()
      return null
    case 'celular':
      if (!celular) return null
      if (o.hacer === 'prender') return celular.prender()
      if (o.hacer === 'apagar') return celular.apagar()
      if (o.hacer === 'probar') return celular.probar()
      return celular.estado()
    case 'elegirCarpeta': {
      const r = await dialog.showOpenDialog(ventana, {
        title: typeof o.titulo === 'string' ? o.titulo : 'Elegí una carpeta',
        defaultPath: typeof o.inicio === 'string' && path.isAbsolute(o.inicio) ? o.inicio : undefined,
        properties: ['openDirectory', ...(o.crear ? (['createDirectory', 'promptToCreate'] as const) : [])],
        buttonLabel: 'Elegir',
      })
      return r.canceled ? null : r.filePaths[0] ?? null
    }
    case 'elegirArchivo': {
      const r = await dialog.showOpenDialog(ventana, {
        title: typeof o.titulo === 'string' ? o.titulo : 'Elegí un archivo',
        properties: ['openFile'], filters: o.tipo === 'mudanza' ? [{ name: 'Mudanza de Oficina', extensions: ['oficina-mudanza'] }] : [{ name: 'Oficina exportada', extensions: ['zip'] }],
      })
      return r.canceled ? null : r.filePaths[0] ?? null
    }
    default:
      return null
  }
}

/** Borra la oficina abierta (solo si es la que pidió el front): el backend la cierra, olvida lo guardado en hq.db y
 *  borra su carpeta del disco (permanente). */
async function borrarOficina(carpeta?: string): Promise<Record<string, unknown>> {
  // decidido: desde la app conectada a una oficina remota no se borra la oficina
  if (!backend) return { error: 'La oficina está en otra máquina: desde esta app no se puede borrar.' }
  const estado = await api('/api/estado')
  const activa: string | undefined = estado.oficina?.carpeta
  if (!carpeta || carpeta !== activa) return { error: 'Esa oficina no es la que está abierta.' }
  const r = await pedirApi('DELETE', '/api/oficina')
  if (r.status !== 200) return { error: typeof r.datos.error === 'string' ? r.datos.error : 'No pude borrar la oficina.' }
  return { ok: true }
}

/** Abrir (con su aplicación) o mostrar en el Finder/Explorador, solo dentro de la oficina, de una carpeta vinculada o de
 *  una carpeta de trabajo (y, para mostrar, la carpeta de la memoria de la secretaría). */
async function abrirRuta(accion: 'abrir' | 'revelar', ruta?: string) {
  if (!backend) return shell.beep()
  const estado = await api('/api/estado')
  const carpeta: string | undefined = estado.oficina?.carpeta
  const vinculos = await api('/api/vinculos')
  const trabajo = await api('/api/carpetas-trabajo')
  // la memoria privada de la secretaría vive fuera de la oficina (datosDir/secretaria/<id>): solo se puede mostrar
  const memoria = accion === 'revelar' && ruta !== undefined ? (await api('/api/secretaria/memoria/carpeta')).ruta : undefined
  const bases = [carpeta, ...((vinculos.vinculos ?? []) as { ruta?: string }[]).map((v) => v.ruta),
    ...((trabajo.carpetas ?? []) as { ruta?: string }[]).map((c) => c.ruta), memoria].filter((x): x is string => typeof x === 'string')
  const pedida = ruta ?? carpeta
  if (!pedida) return shell.beep()
  // un .oficina.zip exportado o una .oficina-mudanza pueden quedar fuera de la oficina (Descargas): se pueden mostrar, no abrir
  const esExport = accion === 'revelar' && /\.(oficina\.zip|oficina-mudanza)$/i.test(pedida) && path.isAbsolute(pedida) && fs.existsSync(pedida)
  const r = esExport ? pedida : resolver(pedida, bases)
  if (!r) return shell.beep()
  let carpetaReal = false
  try { carpetaReal = fs.statSync(r).isDirectory() } catch { return shell.beep() }
  if (accion === 'revelar' && !carpetaReal) return shell.showItemInFolder(r)
  if (ejecutable(r)) return accion === 'revelar' ? shell.showItemInFolder(r) : shell.beep()
  const error = await shell.openPath(r)
  if (error) shell.beep()
}

function acercaDe() {
  const creditos = [
    'Tu oficina de agentes de IA.',
    '',
    'Poppins: SIL Open Font License 1.1.',
  ].join('\n')
  if (esMac) {
    app.setAboutPanelOptions({ applicationName: 'Oficina', applicationVersion: app.getVersion(), version: '', credits: creditos })
    app.showAboutPanel()
    return
  }
  void dialog.showMessageBox(ventana!, {
    type: 'none', title: 'Acerca de Oficina', message: `Oficina ${app.getVersion()}`, detail: creditos, buttons: ['Aceptar'],
    icon: icono(),
  })
}

function insignia(n: number) {
  if (esMac) app.setBadgeCount(n)
  else if (esWindows && ventana) {
    ventana.setOverlayIcon(n > 0 ? superposicion(n) : null, n > 0 ? `${n} avisos sin leer` : '')
  }
  bandeja?.setToolTip(n > 0 ? `Oficina · ${n} avisos` : 'Oficina')
}

/** Puntito rosa para el ícono de la barra de tareas de Windows (16×16). */
function superposicion(n: number): Electron.NativeImage {
  const txt = n > 9 ? '9+' : String(n)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="15" fill="#ee6da6"/><text x="16" y="22" font-family="Segoe UI,Arial" font-size="${txt.length > 1 ? 15 : 19}" font-weight="700" fill="#fff" text-anchor="middle">${txt}</text></svg>`
  return nativeImage.createFromDataURL('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'))
}

/** `claude auth login` en una terminal nueva (como el .command de la app Mac). */
async function login() {
  if (!backend) return
  const claude = backend.runner.claudePath ?? 'claude'
  if (esWindows) {
    // cmd /k deja la ventana abierta para ver el resultado; start abre una consola nueva
    const comando = /\.(c|m)?js$/i.test(claude) ? `"${process.execPath}" "${claude}" auth login` : `"${claude}" auth login`
    spawn('cmd.exe', ['/c', 'start', '"Oficina: iniciar sesión en Claude"', 'cmd.exe', '/k', comando], {
      detached: true, stdio: 'ignore', windowsHide: false, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
    }).unref()
  } else if (esMac) {
    const f = path.join(app.getPath('temp'), `oficina-login-${Date.now()}.command`)
    fs.writeFileSync(f, `#!/bin/zsh -l\n${JSON.stringify(claude)} auth login\n`, { mode: 0o700 })
    spawn('open', ['-a', 'Terminal', f], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('x-terminal-emulator', ['-e', claude, 'auth', 'login'], { detached: true, stdio: 'ignore' }).unref()
  }
}

// MARK: - notificaciones

type Aviso = { id: string; tipo: string; agente?: string; texto?: string }

function notificar({ aviso, nombre }: { aviso: Aviso; nombre: string }) {
  if (ventana?.isVisible() && ventana.isFocused()) return
  if (!Notification.isSupported()) return
  const titulo = aviso.tipo === 'respuesta' ? `${nombre} te respondió`
    : aviso.tipo === 'error' ? `${nombre} no pudo responder`
    : aviso.tipo === 'tarea' ? `${nombre} terminó una tarea`
    : aviso.tipo === 'entrega' ? (aviso.agente ? `${nombre} te entregó algo` : 'Nueva entrega para revisar')
    : 'Oficina'
  const n = new Notification({ title: titulo, body: aviso.texto ?? '', icon: esWindows ? icono() : undefined })
  n.on('click', () => {
    mostrar()
    ejecutarEnPagina(`window.App && App.Avisos && App.Avisos.abrir(${JSON.stringify(aviso.id)})`)
  })
  n.show()
  if (esWindows) ventana?.flashFrame(true)
}

/** Un aviso de la oficina remota (avisos-remotos.ts), armado allá: título, texto, a dónde lleva y, en Mac, sus botones. */
function notificarRemoto(a: AvisoRemoto) {
  void refrescarBandeja?.()
  if (ventana?.isVisible() && ventana.isFocused()) return
  if (!Notification.isSupported()) return
  // los botones van solo en Mac (en Windows harían falta plantillas de toast) y solo los que no piden escribir
  const botones = esMac ? (a.botones ?? []).filter((b) => !b.escribir).slice(0, 3) : []
  const n = new Notification({
    title: a.titulo || 'Oficina', body: [a.texto, a.detalle].filter(Boolean).join('\n'), icon: esWindows ? icono() : undefined,
    ...(botones.length ? { actions: botones.map((b) => ({ type: 'button' as const, text: b.titulo })) } : {}),
  })
  n.on('click', () => {
    mostrar()
    // la url viene armada para la web (`/?movil=1#/bandeja/hoy`): adentro de la app alcanza con la parte de después del #
    const i = (a.url ?? '').indexOf('#')
    const hash = i >= 0 ? a.url!.slice(i) : ''
    if (hashValido(hash)) ejecutarEnPagina(`location.hash = ${JSON.stringify(hash)}`)
  })
  n.on('action', (_e, indice) => {
    const b = botones[indice]
    if (b && a.tag) void avisosRemotos?.accion(a.tag, b.id).then(() => refrescarBandeja?.())
  })
  n.show()
  if (esWindows) ventana?.flashFrame(true)
}

// MARK: - menú, bandeja

function icono(tam?: number): Electron.NativeImage {
  const f = app.isPackaged ? path.join(process.resourcesPath, 'icono.png') : path.resolve(__dirname, '../build/icon.png')
  const img = nativeImage.createFromPath(f)
  return tam && !img.isEmpty() ? img.resize({ width: tam, height: tam }) : img
}

/** «Buscar actualizaciones…» o «Reiniciar para actualizar a X» (solo en la app empaquetada). */
function itemActualizacion(): MenuItemConstructorOptions[] {
  if (!actualizaciones.disponible()) return []
  const e = actualizaciones.estadoActual()
  if (e.tipo === 'lista') return [{ label: `Reiniciar para actualizar a ${e.version}`, click: () => actualizaciones.reiniciar() }]
  if (e.tipo === 'bajando') return [{ label: `Bajando la versión ${e.version}… ${e.pct} %`, enabled: false }]
  if (e.tipo === 'buscando') return [{ label: 'Buscando actualizaciones…', enabled: false }]
  if (e.tipo === 'manual') return [{ label: `Bajar la versión ${e.version}…`, click: () => void shell.openExternal(e.url) }]
  return [{ label: 'Buscar actualizaciones…', click: () => void actualizaciones.buscar(true) }]
}

/** Cambiar de modo: conectarse a una oficina remota (desde la local) o desconectarse (desde la remota). */
async function cambiarConexion() {
  if (!ventana) return
  const carpeta = app.getPath('userData')
  if (modo === 'remoto') {
    const r = await dialog.showMessageBox(ventana, {
      type: 'question', buttons: ['Desconectar', 'Cancelar'], defaultId: 0, cancelId: 1, message: '¿Desconectar la app de la oficina?',
      detail: `La app deja de usar ${remota?.url ?? guardadoRemoto.url ?? 'la oficina'}, se reinicia y te pregunta de nuevo dónde está tu oficina. Su acceso se revoca en la oficina.`,
    })
    if (r.response !== 0) return
    // el acceso de esta app en la oficina: que no quede vivo si ya no se usa (si no llega, se puede revocar desde la oficina)
    await avisosRemotos?.borrar()
    if (remota && guardadoRemoto.dispositivo) await remota.pedir('DELETE', `/api/dispositivos/${encodeURIComponent(guardadoRemoto.dispositivo)}`).catch(() => {})
    borrarToken(carpeta)
  } else {
    const r = await dialog.showMessageBox(ventana, {
      type: 'question', buttons: ['Reiniciar y elegir', 'Cancelar'], defaultId: 0, cancelId: 1, message: '¿Conectarte a una oficina remota?',
      detail: 'La app se reinicia y te pregunta dónde está tu oficina. La oficina de esta compu queda guardada como está: para volver, elegí «Usar en esta compu».',
    })
    if (r.response !== 0) return
  }
  guardarModo(carpeta, { modo: 'elegir' })
  reiniciar()
}

function armarMenu() {
  // la carpeta de la oficina solo existe en esta compu en modo local; el cambio de modo, en los dos (en «elegir» ya se está eligiendo)
  const revelar: MenuItemConstructorOptions[] = backend ? [{
    label: 'Abrir carpeta de la oficina', accelerator: 'CmdOrCtrl+Shift+O',
    click: () => void abrirRuta('revelar'),
  }] : []
  const conexion: MenuItemConstructorOptions[] = modo === 'elegir' ? [] : [{
    label: modo === 'remoto' ? 'Desconectarme de la oficina…' : 'Conectarme a una oficina remota…', click: () => void cambiarConexion(),
  }]
  const deOficina = [...revelar, ...conexion]
  const plantilla: MenuItemConstructorOptions[] = esMac
    ? [
        { label: 'Oficina', submenu: [
          { label: 'Acerca de Oficina', click: acercaDe }, ...itemActualizacion(), { type: 'separator' },
          ...(deOficina.length ? [...deOficina, { type: 'separator' } as const] : []),
          { role: 'hide', label: 'Ocultar Oficina' }, { role: 'hideOthers', label: 'Ocultar otros' }, { role: 'unhide', label: 'Mostrar todo' },
          { type: 'separator' }, { role: 'quit', label: 'Salir de Oficina' },
        ] },
        { label: 'Edición', submenu: [
          { role: 'undo', label: 'Deshacer' }, { role: 'redo', label: 'Rehacer' }, { type: 'separator' },
          { role: 'cut', label: 'Cortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Pegar' }, { role: 'selectAll', label: 'Seleccionar todo' },
        ] },
        { label: 'Visualización', submenu: [{ role: 'togglefullscreen', label: 'Pantalla completa' }, ...devTools()] },
        { label: 'Ventana', submenu: [
          { role: 'minimize', label: 'Minimizar' }, { role: 'zoom', label: 'Zoom' }, { role: 'close', label: 'Cerrar' },
        ] },
      ]
    : [
        { label: 'Archivo', submenu: [...(deOficina.length ? [...deOficina, { type: 'separator' } as const] : []), { label: 'Salir', accelerator: 'Ctrl+Q', click: () => app.quit() }] },
        { label: 'Edición', submenu: [
          { role: 'undo', label: 'Deshacer' }, { role: 'redo', label: 'Rehacer' }, { type: 'separator' },
          { role: 'cut', label: 'Cortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Pegar' }, { role: 'selectAll', label: 'Seleccionar todo' },
        ] },
        { label: 'Ver', submenu: [{ role: 'togglefullscreen', label: 'Pantalla completa' }, ...devTools()] },
        { label: 'Ayuda', submenu: [...itemActualizacion(), { label: 'Acerca de Oficina', click: acercaDe }] },
      ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(plantilla))
}

function devTools(): MenuItemConstructorOptions[] {
  return app.isPackaged ? [] : [{ type: 'separator' }, { role: 'reload', label: 'Recargar' }, { role: 'toggleDevTools', label: 'Herramientas de desarrollo' }]
}

/** El edificio de 16×16 dibujado para la bandeja (con @2x para retina); el ícono grande achicado queda borroso. */
function iconoBandeja(): Electron.NativeImage {
  const nombre = esMac ? 'bandeja-mac.png' : 'bandeja.png'
  const f = app.isPackaged ? path.join(process.resourcesPath, 'bandeja', nombre) : path.resolve(__dirname, '../build', nombre)
  const img = nativeImage.createFromPath(f)
  return img.isEmpty() ? icono(esMac ? 18 : 16) : img
}

let bandejaAlDia = false
function armarBandeja() {
  if (bandeja) return
  const img = iconoBandeja()
  if (img.isEmpty()) return
  if (esMac) img.setTemplateImage(false)
  bandeja = new Tray(img)
  bandeja.setToolTip('Oficina')
  // con la isla prendida, el clic abre su panel (lo de ahora y pedirle algo); si no, la ventana grande
  if (esWindows) bandeja.on('click', () => { if (isla?.activa()) isla.alternar(true); else mostrar() })
  // el menú se arma al abrirlo, con las entregas y las próximas tareas al día
  const actualizar = async () => bandeja?.setContextMenu(await menuBandeja())
  refrescarBandeja = actualizar
  void actualizar()
  // se arma una vez aunque la bandeja se saque y se vuelva a poner (Ajustes › General en Mac)
  if (bandejaAlDia) return
  bandejaAlDia = true
  setInterval(() => void actualizar(), 60_000)
  backend?.avisos.on('aviso', () => void actualizar())
}

async function menuBandeja(): Promise<Menu> {
  const actividad = await api('/api/actividad')
  const sinRevisar = Number(actividad.entregasSinRevisar) || 0
  const tareas = ((await api('/api/tareas')).tareas ?? []) as { activa?: boolean; proxima?: string; agente?: string; nombre?: string }[]
  const agentes = ((await api('/api/agentes')).agentes ?? []) as { id?: string; nombre?: string }[]
  const nombre = (id?: string) => agentes.find((a) => a.id === id)?.nombre ?? id ?? ''
  const proximas = tareas
    .filter((t) => t.activa && t.proxima && !Number.isNaN(Date.parse(t.proxima)))
    .sort((a, b) => Date.parse(a.proxima!) - Date.parse(b.proxima!))
    .slice(0, 5)
  const items: MenuItemConstructorOptions[] = [{ label: 'Abrir Oficina', click: () => mostrar() }]
  if (sinRevisar > 0) {
    items.push({ label: `${sinRevisar} ${sinRevisar === 1 ? 'entrega' : 'entregas'} sin revisar`, click: () => {
      mostrar()
      ejecutarEnPagina('window.App && App.Entregables && App.Entregables.abrir()')
    } })
  }
  const sec = await api('/api/secretaria')
  if (sec.config && sec.agente) {
    items.push({ label: `Hablarle a ${sec.agente.nombre}…`, click: () => {
      mostrar()
      ejecutarEnPagina('window.App && App.Microfono && App.Microfono.grabar()')
    } })
    items.push({ label: sec.corriendo ? `${sec.agente.nombre} está revisando…` : `Revisar ahora (${sec.agente.nombre})`, enabled: !sec.corriendo, click: () => {
      void pedirApi('POST', '/api/secretaria/revisar', Buffer.from('{}')).then((r) => {
        const motivo = r.datos.motivo ?? r.datos.error ?? ''
        if (motivo && Notification.isSupported()) new Notification({ title: 'Secretaría', body: motivo }).show()
        void refrescarBandeja?.()
      })
    } })
  }
  items.push({ type: 'separator' }, {
    label: 'Próximas tareas',
    submenu: proximas.length
      ? proximas.map((t) => ({ label: `${cuando(new Date(t.proxima!))} · ${nombre(t.agente)}: ${t.nombre ?? ''}`, enabled: false }))
      : [{ label: 'Sin tareas programadas', enabled: false }],
  })
  const act = itemActualizacion()
  items.push(
    { type: 'separator' },
    ...(act.length && ['lista', 'manual', 'bajando'].includes(actualizaciones.estadoActual().tipo) ? act : []),
    { label: 'Abrir al iniciar sesión', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (it) => app.setLoginItemSettings({ openAtLogin: it.checked }) },
    { label: 'Salir de Oficina', click: () => app.quit() },
  )
  return Menu.buildFromTemplate(items)
}

function cuando(d: Date): string {
  const hora = formatearHora(d, backend?.config.formatoHora ?? remota?.estado.formato_hora)   // Ajustes › Fecha y hora, como en la interfaz
  const hoy = new Date()
  const manana = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1)
  const mismoDia = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  if (mismoDia(d, hoy)) return `hoy ${hora}`
  if (mismoDia(d, manana)) return `mañana ${hora}`
  return `${d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' })} ${hora}`
}

