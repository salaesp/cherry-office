// Motor Claude Code: traduce los pedidos de `Motor` a la línea de comandos de `claude` (permisos.ts arma los
// argumentos) y los corre con `ClaudeRunner`. Es el único lugar fuera del runner que sabe de flags y del entorno del hijo.
import { ClaudeRunner } from './claude-runner.js'
import type { Capacidades, Motor, OpcionesSinAgente, PedidoChat, PedidoLectura, PedidoSoloLectura, RespuestaChat } from './motor.js'
import { argumentos, entorno, variableTokenMCP } from './permisos.js'
import { vedadasDatos } from './datos-vedados.js'
import type { Config } from './config.js'

/** `--model <nivel>` (lo que arma `permisos.ts`) → el modelo de Claude Code de ese nivel (Ajustes › Motor de agentes,
 *  `motor.claude`); con `defecto` se saca y queda el que tenga Claude Code. Solo antes del `--` del mensaje. */
export function modeloDeClaude(cfg: Config, args: string[]): string[] {
  const fin = args.indexOf('--')
  const i = args.indexOf('--model')
  if (i < 0 || (fin >= 0 && i > fin) || i + 1 >= args.length) return args
  const m = cfg.modeloClaude(args[i + 1])
  return m === undefined ? [...args.slice(0, i), ...args.slice(i + 2)] : [...args.slice(0, i + 1), m, ...args.slice(i + 2)]
}

export class MotorClaude implements Motor {
  readonly id = 'claude-code' as const
  readonly capacidades: Capacidades = { conectoresCuenta: true, instaladosPersona: true, medidorPlan: true, informeContexto: true, modoAuto: true }

  constructor(readonly runner: ClaudeRunner) {}

  get actividad() { return this.runner.actividad }
  verificar(carpeta?: string) { this.runner.verificar(carpeta) }
  conCarrilDe<T>(oficina: string, agente: string, body: () => Promise<T>): Promise<T> { return this.runner.conCarrilDe(oficina, agente, body) }
  sinAgente(prompt: string, op?: OpcionesSinAgente): Promise<string> { return this.runner.correrSinAgente(prompt, op) }
  turnoSoloLectura(p: PedidoSoloLectura): Promise<string> { return this.runner.turnoSoloLectura(p) }
  shutdown(): Promise<void> { return this.runner.shutdown() }

  /** Variables del hijo: las que pide el contexto (espera de conectores y de permisos) y el token del servidor `hq`,
   *  que claude expande en `--mcp-config`. */
  private env(p: Pick<PedidoChat, 'ctx' | 'tokenMCP'>): Record<string, string> {
    const e: Record<string, string> = { ...entorno(p.ctx) }
    if (p.tokenMCP !== undefined) e[variableTokenMCP] = p.tokenMCP
    return e
  }

  chat(p: PedidoChat): Promise<RespuestaChat> {
    const config = this.runner.config
    return this.runner.ejecutarChatDetalle({
      agente: p.agente, mensaje: p.mensaje, sid: p.sid, activa: p.activa, carpeta: p.carpeta, obs: p.obs, cancelacion: p.cancelacion,
      envExtra: this.env(p), armar: (x) => modeloDeClaude(config, argumentos(config, p.ctx, x)),
    })
  }

  contexto(p: Omit<PedidoChat, 'mensaje' | 'activa' | 'obs' | 'cancelacion'>): Promise<string> {
    const config = this.runner.config
    return this.runner.contextoChat({ agente: p.agente, sid: p.sid, carpeta: p.carpeta, envExtra: this.env(p), armar: (x) => modeloDeClaude(config, argumentos(config, p.ctx, x)) })
  }

  /** `claude -p` sin agente con `Read` y carpetas extra (`--add-dir`). */
  conLectura(p: PedidoLectura): Promise<string> {
    const r = this.runner
    r.verificar(p.cwd)
    const a = ['-p', ...ClaudeRunner.formatoSalida, '--tools', 'Read', ...ClaudeRunner.argsModelo(r.config.modeloClaude(r.config.modelo('internos')))]
    for (const d of p.dirs) a.push('--add-dir', d)
    a.push('--allowedTools', 'Read', ...ClaudeRunner.sinConectores, ...vedadasDatos(r.config.datosDir, [p.cwd], false))
    return r.resultado([...a, '--', p.prompt], { timeout: p.timeout, cwd: p.cwd, obs: p.obs })
  }
}
