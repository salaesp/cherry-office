// El motor de agentes: lo que el resto del backend le pide a «quien corre los agentes», sin saber cuál es.
//
// Hoy hay un solo motor, Claude Code (`motor-claude.ts`, sobre `ClaudeRunner`). La idea (docs/plan-motores.md) es
// sumar OpenCode para la versión web y para quien traiga su propia clave de otro proveedor. Por eso acá no hay
// argumentos de línea de comandos ni variables de entorno: se describe QUÉ correr (agente, mensaje, sesión, permisos del
// contexto de la oficina) y cada motor lo traduce a lo suyo.
//
// Lo propio de Claude Code que no tiene equivalente en otros motores (skills y servidores MCP instalados por la persona,
// conectores de claude.ai, medidor del plan, `/context`) sigue en `Servicios.runner` y se anuncia en `capacidades`.
import type { ActividadRegistro } from './actividad.js'
import type { Cancelacion, ConectoresLectura, Denegacion, TurnoConPermiso } from './claude-runner.js'
import type { ContextoOficina } from './permisos.js'
import type { Observador } from './stream.js'

export type IdMotor = 'claude-code' | 'opencode'

/** Lo que un motor sabe hacer además de lo común. La app esconde lo que el motor activo no tiene. */
export type Capacidades = {
  /** Conectores de la cuenta del proveedor (los de claude.ai). */
  conectoresCuenta: boolean
  /** Skills y servidores MCP que la persona tiene instalados en su compu. */
  instaladosPersona: boolean
  /** Medidor de uso del plan (ventana de 5 horas y semanal). */
  medidorPlan: boolean
  /** Informe del contexto de una charla (`contexto`). */
  informeContexto: boolean
  /** Modo automático de permisos (un clasificador decide lo no permitido). */
  modoAuto: boolean
}

/** Un mensaje de chat de un agente de oficina. `ctx` lleva todo lo que el agente puede y no puede hacer. */
export type PedidoChat = {
  agente: string
  mensaje: string
  /** Sesión de la charla y si ya existe (`activa`) o hay que crearla. */
  sid: string
  activa: boolean
  carpeta?: string
  ctx: ContextoOficina
  /** Token del servidor MCP de la oficina para esta corrida (`MCPTokens.emitir`). Sin él, el agente corre sin `hq`. */
  tokenMCP?: string
  obs?: Observador
  cancelacion?: Cancelacion
}

/** `estructurada`: el `structured_output` si se pidió un esquema (`ctx.esquema`) y el motor lo devolvió; entonces `texto`
 *  es ese mismo JSON en crudo. */
export type RespuestaChat = { texto: string; denegados: Denegacion[]; estructurada?: Record<string, unknown> }

/** Una corrida SIN agente y sin herramientas: borradores, síntesis, resúmenes. */
export type OpcionesSinAgente = { timeout?: number; cwd?: string; modelo?: string; esfuerzo?: string; obs?: Observador }

/** Una corrida sin agente que solo puede leer (`Read`) en `cwd` y `dirs`: describir imágenes. */
export type PedidoLectura = { prompt: string; cwd: string; dirs: string[]; timeout: number; obs?: Observador }

/** Un turno de un agente que solo lee (reuniones, consultas), con o sin sesión con nombre. */
export type PedidoSoloLectura = {
  agente: string
  prompt: string
  cwd: string
  timeout?: number
  dirsExtra?: string[]
  obs?: Observador
  instrucciones?: string
  preguntar?: TurnoConPermiso
  /** Conectores de solo lectura del agente (una consulta de un colega). Sin esto, ningún conector. */
  conectores?: ConectoresLectura
  modelo?: string
  esfuerzo?: string
  sesion?: { sid: string; retomar: boolean }
}

export interface Motor {
  readonly id: IdMotor
  readonly capacidades: Capacidades
  /** Qué agentes están corriendo y qué hacen (la oficina en vivo). */
  readonly actividad: ActividadRegistro
  /** Lanza el error del motor si no puede correr en `carpeta` (no está instalado, la carpeta no existe). */
  verificar(carpeta?: string): void
  /** Serializa lo que corre un agente de una oficina (sus mensajes no se pisan). */
  conCarrilDe<T>(oficina: string, agente: string, body: () => Promise<T>): Promise<T>
  sinAgente(prompt: string, op?: OpcionesSinAgente): Promise<string>
  conLectura(p: PedidoLectura): Promise<string>
  /** Un mensaje de chat, sin tomar el carril (el llamador ya lo tiene). */
  chat(p: PedidoChat): Promise<RespuestaChat>
  turnoSoloLectura(p: PedidoSoloLectura): Promise<string>
  /** Informe en markdown del contexto de una charla. Solo si `capacidades.informeContexto`. */
  contexto?(p: Omit<PedidoChat, 'mensaje' | 'activa' | 'obs' | 'cancelacion'>): Promise<string>
  /** Corta lo que esté corriendo y no acepta más. */
  shutdown(): Promise<void>
}
