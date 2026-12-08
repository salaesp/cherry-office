// Iniciar sesión en Claude Code desde la web: en Docker (sin terminal ni navegador en el servidor) y desde el celular o un navegador
// de otra máquina (el servidor está en otra parte: la persona no tiene a mano su terminal).
// `claude auth login` sin terminal imprime la URL de autorización y espera por stdin el código que muestra Anthropic:
// el servidor lanza el proceso, le pasa la URL al navegador de la persona (que aprueba con SU cuenta) y le reenvía el código.
//   GET    /api/claude/login        → {fase, url?, error?}
//   POST   /api/claude/login        → empieza (o sigue) el login; mismo cuerpo que el GET
//   POST   /api/claude/login/codigo {codigo} → le pasa el código al proceso
//   DELETE /api/claude/login        → cancela
// fase: inactivo | preparando | esperando_codigo | verificando | ok | error
import { spawn, type ChildProcess } from 'node:child_process'
import { resolverEjecutable, type ClaudeRunner } from './claude-runner.js'
import { childEnvironment } from './claude-locator.js'
import { ErrorAPI } from './errores.js'
import type { Obj } from './json.js'
import type { HQLog } from './log.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { invalidarAuth } from './rutas-chat.js'
import { registrarModulo } from './servicios.js'

export type FaseLogin = 'inactivo' | 'preparando' | 'esperando_codigo' | 'verificando' | 'ok' | 'error'
export type EstadoLogin = { fase: FaseLogin; url?: string; error?: string }

const tiempoMaximo = 10 * 60 * 1000

/** Lo que imprime `claude auth login`: la URL de autorización y, después, el aviso para pegar el código. */
export function urlDe(salida: string): string | undefined {
  return /https:\/\/[^\s"'<>]+/.exec(salida)?.[0]
}

export class LoginClaude {
  private hijo?: ChildProcess
  private salida = ''
  private temporizador?: NodeJS.Timeout
  private est: EstadoLogin = { fase: 'inactivo' }

  constructor(private readonly runner: ClaudeRunner, private readonly log: HQLog, private readonly env: NodeJS.ProcessEnv, private readonly home: string) {}

  estado(): EstadoLogin { return { ...this.est } }

  /** Empieza el login; si ya hay uno en curso, lo sigue. */
  iniciar(): EstadoLogin {
    if (this.hijo) return this.estado()
    const exe = this.runner.claudePath
    if (exe === undefined) throw new ErrorAPI(409, 'No encontré Claude Code en este equipo.')
    this.salida = ''
    this.est = { fase: 'preparando' }
    const [bin, pre] = resolverEjecutable(exe)
    let h: ChildProcess
    try {
      h = spawn(bin, [...pre, 'auth', 'login'], { env: childEnvironment(exe, this.env, this.home), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch (e) {
      this.est = { fase: 'error', error: 'No pude lanzar Claude Code.' }
      this.log.error(`login claude: no se pudo lanzar (${e instanceof Error ? e.message : e})`)
      return this.estado()
    }
    this.hijo = h
    h.stdin!.on('error', () => {})
    const alDato = (d: Buffer) => {
      if (this.hijo !== h) return
      this.salida = (this.salida + d.toString('utf8')).slice(-4000)
      const url = urlDe(this.salida)
      if (url && this.est.fase === 'preparando') this.est = { fase: 'esperando_codigo', url }
    }
    h.stdout!.on('data', alDato)
    h.stderr!.on('data', alDato)
    h.once('error', (e) => this.terminar(h, null, e.message))
    h.once('close', (rc) => void this.terminar(h, rc))
    this.temporizador = setTimeout(() => this.cancelar('Se agotó el tiempo para iniciar sesión. Probá de nuevo.'), tiempoMaximo)
    this.temporizador.unref()
    this.log.info('login claude: iniciado')
    return this.estado()
  }

  /** Le pasa a `claude auth login` el código que mostró Anthropic al aprobar. */
  enviarCodigo(codigo: string): EstadoLogin {
    const c = codigo.trim()
    if (!/^\S{6,1000}$/.test(c)) throw new ErrorAPI(400, 'Pegá el código tal cual lo muestra Claude, sin espacios.')
    if (!this.hijo || this.est.fase !== 'esperando_codigo') throw new ErrorAPI(409, 'No hay un inicio de sesión esperando el código. Empezá de nuevo.')
    this.est = { fase: 'verificando', url: this.est.url }
    this.hijo.stdin!.write(c + '\n')
    return this.estado()
  }

  cancelar(motivo?: string) {
    const h = this.hijo
    if (!h) { if (motivo === undefined) this.est = { fase: 'inactivo' }; return this.estado() }
    this.hijo = undefined
    this.limpiar()
    try { h.kill('SIGTERM') } catch {}
    this.est = motivo === undefined ? { fase: 'inactivo' } : { fase: 'error', error: motivo }
    return this.estado()
  }

  private limpiar() {
    if (this.temporizador) clearTimeout(this.temporizador)
    this.temporizador = undefined
  }

  private async terminar(h: ChildProcess, rc: number | null, fallo?: string) {
    if (this.hijo !== h) return // cancelado
    this.hijo = undefined
    this.limpiar()
    invalidarAuth(this.runner)
    const sesion = rc === 0 ? await this.runner.authStatus(15) : false
    if (sesion === true) {
      this.est = { fase: 'ok' }
      this.log.info('login claude: sesión iniciada')
      return
    }
    // el código se rechazó, venció o se cerró el proceso: sin el texto de claude (puede traer la URL con su estado)
    this.est = { fase: 'error', error: fallo ? 'No pude iniciar sesión.' : this.est.fase === 'verificando' ? 'Claude no aceptó el código. Empezá de nuevo y pegá el código completo.' : 'Se cortó el inicio de sesión. Probá de nuevo.' }
    this.log.warn(`login claude: no quedó la sesión (rc=${rc})`)
  }
}

export class LoginRouter implements SubRouter {
  constructor(private readonly login: LoginClaude) {}

  async handle(method: string, p: string, _q: Query, body?: Buffer) {
    if (p !== '/api/claude/login' && p !== '/api/claude/login/codigo') return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/claude/login/codigo') {
        if (method !== 'POST') return no405
        let d: Obj = {}
        try { d = JSON.parse(body?.toString('utf8') || '{}') as Obj } catch {}
        if (typeof d.codigo !== 'string') throw new ErrorAPI(400, 'Falta el código.')
        return [200, { ...this.login.enviarCodigo(d.codigo) }]
      }
      if (method === 'GET') return [200, { ...this.login.estado() }]
      if (method === 'POST') return [200, { ...this.login.iniciar() }]
      if (method === 'DELETE') return [200, { ...this.login.cancelar() }]
      return no405
    })
  }
}

/** Siempre: la interfaz decide cuándo ofrecerlo (login-claude.js). En la ventana de la app de escritorio sigue el inicio de sesión de
 *  siempre; desde el celular, un navegador o Docker se usa este. */
registrarModulo('login-claude', 76, (s) => {
  const login = new LoginClaude(s.runner, s.log, s.env, s.config.home)
  s.alCerrar.push(async () => { login.cancelar() })
  s.router.registrarExtra(new LoginRouter(login))
})
