// La isla: la app siempre a mano sin abrir la ventana grande (los bocetos «App de escritorio: isla y ventana grande»).
// - Mac con notch: una isla negra pegada al notch; al pasar el mouse (o con ⌥ Espacio) baja con lo que te espera, quién
//   está trabajando, lo que sigue hoy y un campo para pedirle algo a la secretaría.
// - Mac sin notch o monitor externo: lo mismo desde una pastilla negra en el centro de la barra de menú.
// - Windows: no hay isla cerrada; el mismo panel abre desde el ícono de la bandeja o con Alt + Espacio.
// La página es oficina/isla.html (con las piezas de la app: ui/base.js, ui/isla.js). La ventana tiene el tamaño de la isla
// abierta y es transparente: cerrada, solo la pastilla recibe el mouse (setIgnoreMouseEvents con forward) y lo demás deja
// pasar los clics a lo que está debajo.
// Con la barra de menú escondida (pantalla completa) la isla cerrada no se ve, salvo que algo te espere.
import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, globalShortcut, ipcMain, screen, type IpcMainEvent } from 'electron'
import {
  cambiarConfigIsla, hashValido, leerConfigIsla, lugarEn, ordenValida, paraIsla, rectIsla, rectPanel,
  type ConfigIsla, type Lugar, type OrdenIsla, type Pantalla, type Rect,
} from './isla-forma.js'

const esMac = process.platform === 'darwin'
const ATAJO = 'Alt+Space'

export type OpcionesIsla = {
  /** userData: ahí va isla.json */
  carpeta: string
  preload: string
  /** hq://app */
  origen: string
  /** abre la ventana grande (en una ruta de la app, si viene) */
  abrirApp: (hash?: string) => void
  /** el ícono de la bandeja (Windows: el panel abre arriba de él) */
  bandeja: () => Rect | undefined
  /** le pasa a la ventana grande lo que se pide desde la isla (Hablar: mandar, la llamada de voz, la copia de la charla) */
  orden: (o: OrdenIsla) => void
}

export class Isla {
  private ventana: BrowserWindow | undefined
  private cfg: ConfigIsla
  private lugar: Lugar | undefined
  private pantallaId: number | undefined
  private reloj: ReturnType<typeof setInterval> | undefined
  /** abierta: el mouse va a toda la ventana; cerrada, solo a la pastilla (lo dice la página) */
  private abierta = false
  /** Windows: tocar el ícono con el panel abierto primero lo cierra (pierde el foco) y después llega el clic: no se reabre */
  private cerradaEn = 0

  constructor(private readonly op: OpcionesIsla) {
    this.cfg = this.leer()
    ipcMain.on('isla', (ev, m) => this.mensaje(ev, m))
  }

  config(): ConfigIsla { return { ...this.cfg } }

  /** Ajustes › General: prender o apagar la isla y en qué pantalla va. */
  cambiar(cambio: unknown): ConfigIsla {
    this.cfg = cambiarConfigIsla(this.cfg, cambio)
    try { fs.writeFileSync(this.archivo(), JSON.stringify(this.cfg)) } catch { /* queda en memoria */ }
    if (this.cfg.prendida) this.iniciar()
    else this.parar()
    if (this.ventana) this.ubicar(true)
    return this.config()
  }

  /** Con la oficina lista: arma la ventana (cerrada) y el atajo. */
  iniciar() {
    if (!this.cfg.prendida || (!esMac && process.platform !== 'win32')) return
    if (!this.ventana) this.crear()
    if (!globalShortcut.isRegistered(ATAJO)) {
      try { globalShortcut.register(ATAJO, () => this.atajo()) } catch { /* otra app ya lo usa: queda el ícono */ }
    }
    if (!this.reloj) {
      // la barra de menú que se esconde (pantalla completa) y, con «donde está el mouse», la pantalla, no avisan: se miran
      this.reloj = setInterval(() => this.ubicar(false), 1500)
      screen.on('display-metrics-changed', this.alCambiarPantallas)
      screen.on('display-added', this.alCambiarPantallas)
      screen.on('display-removed', this.alCambiarPantallas)
    }
  }

  parar() {
    if (globalShortcut.isRegistered(ATAJO)) globalShortcut.unregister(ATAJO)
    if (this.reloj) clearInterval(this.reloj)
    this.reloj = undefined
    screen.off('display-metrics-changed', this.alCambiarPantallas)
    screen.off('display-added', this.alCambiarPantallas)
    screen.off('display-removed', this.alCambiarPantallas)
    const v = this.ventana
    this.ventana = undefined
    this.lugar = undefined
    if (v && !v.isDestroyed()) v.destroy()
  }

  /** ¿Está prendida? (Windows: el clic en el ícono de la bandeja abre el panel en vez de la ventana grande) */
  activa(): boolean { return this.cfg.prendida && !!this.ventana }

  /** ⌥ Espacio: abre o cierra la isla; dos veces seguidas, arranca a hablar con la secretaría (la llamada de voz) */
  private atajo() {
    const ahora = Date.now()
    const doble = ahora - this.ultimoAtajo < 450
    this.ultimoAtajo = doble ? 0 : ahora
    if (doble) { this.alternarA(true); this.enviar({ tipo: 'llamar' }); return }
    this.alternar()
  }
  private ultimoAtajo = 0

  /** Lo que manda la ventana grande para la isla (oficina/ui/isla-puente.js, vía main.ts) */
  aPagina(m: unknown) {
    const o = paraIsla(m)
    if (o) this.enviar(o)
  }

  /** El ícono de la bandeja (Windows) o ⌥ Espacio: abre la isla con el cursor en el campo; si ya está abierta, la cierra. */
  alternar(desdeBandeja = false) { this.alternarA(false, desdeBandeja) }
  private alternarA(abrir: boolean, desdeBandeja = false) {
    const v = this.ventana
    if (!v || v.isDestroyed()) return
    if (!abrir && this.abierta && v.isFocused()) { this.enviar({ tipo: 'cerrar' }); return }
    if (desdeBandeja && Date.now() - this.cerradaEn < 400) return
    if (!esMac) {
      const pant = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      v.setBounds(rectPanel(pant.workArea, desdeBandeja ? this.op.bandeja() : undefined))
    }
    this.abierta = true
    v.setIgnoreMouseEvents(false)
    if (!v.isVisible()) v.showInactive()
    v.focus()
    this.enviar({ tipo: 'abrir', foco: true })
  }

  private archivo() { return path.join(this.op.carpeta, 'isla.json') }

  private leer(): ConfigIsla {
    try { return leerConfigIsla(JSON.parse(fs.readFileSync(this.archivo(), 'utf8'))) } catch { return leerConfigIsla({}) }
  }

  private crear() {
    const forma = esMac ? 'mac' : 'panel'
    const v = new BrowserWindow({
      width: 10, height: 10, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
      alwaysOnTop: true, title: 'Isla',
      // Mac: un panel que flota en todos los escritorios y recibe el teclado sin traer al frente la ventana grande
      ...(esMac ? { type: 'panel', roundedCorners: false, enableLargerThanScreen: true } : { type: 'toolbar' }),
      webPreferences: {
        preload: this.op.preload, contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false,
        additionalArguments: ['--isla'],
      },
    })
    this.ventana = v
    // arriba de la barra de menú (el nivel normal de «siempre arriba» queda debajo de ella)
    v.setAlwaysOnTop(true, esMac ? 'screen-saver' : 'pop-up-menu')
    // en todos los escritorios; sin skipTransformProcessType, el ícono del Dock desaparece un momento
    if (esMac) v.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    v.webContents.on('will-navigate', (e) => e.preventDefault())
    v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    v.on('blur', () => this.enviar({ tipo: 'blur' }))
    v.on('closed', () => { if (this.ventana === v) this.ventana = undefined })
    void v.loadURL(`${this.op.origen}/isla.html?forma=${forma}`)
    v.webContents.once('did-finish-load', () => {
      this.lugar = undefined
      this.ubicar(true)
      if (esMac) {
        v.setIgnoreMouseEvents(true, { forward: true })
        v.showInactive()
      }
    })
  }

  private alCambiarPantallas = () => this.ubicar(true)

  /** Pone la ventana en su pantalla y le cuenta a la página la forma (notch o barra) y si la barra de menú se ve. */
  private ubicar(forzar: boolean) {
    const v = this.ventana
    if (!v || v.isDestroyed() || !esMac) return
    let p: Electron.Display
    try {
      p = this.cfg.pantalla === 'mouse' && !this.abierta ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) : screen.getPrimaryDisplay()
    } catch { return }
    const lugar = lugarEn(p as Pantalla, esMac, this.pantallaId === p.id ? this.lugar : undefined)
    const cambioPantalla = this.pantallaId !== p.id
    const cambio = !this.lugar || lugar.forma !== this.lugar.forma || lugar.alto !== this.lugar.alto || lugar.barra !== this.lugar.barra
    if (forzar || cambioPantalla) v.setBounds(rectIsla(p as Pantalla))
    this.pantallaId = p.id
    if (forzar || cambio || cambioPantalla) {
      this.lugar = lugar
      this.enviar({ tipo: 'lugar', ...lugar })
    }
  }

  private enviar(m: Record<string, unknown>) {
    const v = this.ventana
    if (v && !v.isDestroyed()) v.webContents.send('isla', m)
  }

  /** Lo que dice la página de la isla (solo ella: la ventana grande tiene su propio canal). */
  private mensaje(ev: IpcMainEvent, m: unknown) {
    const v = this.ventana
    if (!v || v.isDestroyed() || ev.sender !== v.webContents || !ev.senderFrame?.url.startsWith(this.op.origen + '/isla.html')) return
    if (!m || typeof m !== 'object') return
    const o = m as Record<string, unknown>
    switch (o.tipo) {
      case 'mouse':
        // cerrada: el mouse llega solo sobre la pastilla; abierta o con el mouse encima, a toda la ventana
        v.setIgnoreMouseEvents(!o.encima, { forward: true })
        break
      case 'abierta':
        this.abierta = !!o.si
        if (!this.abierta) this.cerradaEn = Date.now()
        if (!this.abierta && !esMac) v.hide()
        break
      case 'teclado':
        // tocó el campo de escribir: la isla recibe el teclado (sin traer al frente la ventana grande)
        v.focus()
        break
      case 'orden': {
        const orden = ordenValida(o.orden)
        if (orden) this.op.orden(orden)
        break
      }
      case 'app':
        this.op.abrirApp(hashValido(o.hash) ? o.hash : undefined)
        this.enviar({ tipo: 'cerrar' })
        break
    }
  }
}
