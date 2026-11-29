// El motor que eligió la persona (Ajustes › Motor de agentes, `motor.tipo` de config.json): cada pedido va al motor
// elegido en ese momento, así cambiarlo vale desde la próxima corrida sin reiniciar. Los dos comparten la oficina en
// vivo y los carriles (los del runner de Claude Code).
import { ErrorAPI } from './errores.js'
import type { Config } from './config.js'
import type { Capacidades, IdMotor, Motor, OpcionesSinAgente, PedidoChat, PedidoLectura, PedidoSoloLectura, RespuestaChat } from './motor.js'
import type { MotorClaude } from './motor-claude.js'
import type { MotorOpenCode } from './motor-opencode.js'

export class MotorElegible implements Motor {
  constructor(private readonly config: Config, readonly claude: MotorClaude, readonly opencode: MotorOpenCode) {}

  get actual(): Motor { return this.config.motorEfectivo.tipo === 'opencode' ? this.opencode : this.claude }
  get id(): IdMotor { return this.actual.id }
  get capacidades(): Capacidades { return this.actual.capacidades }
  get actividad() { return this.claude.actividad }

  verificar(carpeta?: string) { this.actual.verificar(carpeta) }
  conCarrilDe<T>(oficina: string, agente: string, body: () => Promise<T>): Promise<T> { return this.claude.conCarrilDe(oficina, agente, body) }
  sinAgente(prompt: string, op?: OpcionesSinAgente): Promise<string> { return this.actual.sinAgente(prompt, op) }
  conLectura(p: PedidoLectura): Promise<string> { return this.actual.conLectura(p) }
  chat(p: PedidoChat): Promise<RespuestaChat> { return this.actual.chat(p) }
  turnoSoloLectura(p: PedidoSoloLectura): Promise<string> { return this.actual.turnoSoloLectura(p) }

  contexto(p: Omit<PedidoChat, 'mensaje' | 'activa' | 'obs' | 'cancelacion'>): Promise<string> {
    const m = this.actual
    if (!m.contexto) throw new ErrorAPI(501, 'Con OpenCode no está el informe del contexto de la charla (es de Claude Code).')
    return m.contexto(p)
  }

  async shutdown() { await Promise.all([this.claude.shutdown(), this.opencode.shutdown()]) }
}
