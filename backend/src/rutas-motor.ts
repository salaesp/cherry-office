// Ajustes › Motor de agentes: qué motor corre los agentes (Claude Code u OpenCode) y si OpenCode está listo.
// Lo que se elige se guarda con `PUT /api/preferencias` {motor}; acá solo el estado y la prueba.
//   GET  /api/motor          → {motor, actual, capacidades, opencode: {binario?, clave, listo, falta?}, claude: {instalado}}
//   POST /api/motor/probar   → {ok, texto, ms} | {ok: false, error}: una corrida mínima con OpenCode y la clave elegida
import { ClaudeError } from './claude-runner.js'
import type { Obj } from './json.js'
import { MotorElegible } from './motor-elegible.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { secretosDe } from './secretos.js'
import { registrarModulo, type Servicios } from './servicios.js'

/** La clave del proveedor: el primer campo del secreto elegido (Ajustes › Secretos). Nunca sale en una respuesta. */
export function claveProveedor(s: Servicios): string | undefined {
  const sv = secretosDe(s)
  const x = sv?.almacen.get(s.config.motorEfectivo.secreto)
  if (!sv || !x) return undefined
  for (const c of x.campos) {
    const v = sv.almacen.valor(x, c.nombre)
    if (v) return v
  }
  return undefined
}

export class MotorRouter implements SubRouter {
  constructor(private readonly s: Servicios) {}

  private get elegible(): MotorElegible | undefined { return this.s.motor instanceof MotorElegible ? this.s.motor : undefined }

  estado(): Obj {
    const m = this.elegible
    return {
      motor: this.s.config.motorEfectivo, actual: this.s.motor.id, capacidades: this.s.motor.capacidades,
      opencode: m ? m.opencode.estado() : { clave: false, listo: false, falta: 'OpenCode no está disponible en esta instalación.' },
      claude: { instalado: this.s.runner.claudePath !== undefined },
    }
  }

  async handle(method: string, p: string, _q: Query) {
    if (p !== '/api/motor' && p !== '/api/motor/probar') return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/motor') return method === 'GET' ? [200, this.estado()] : no405
      if (method !== 'POST') return no405
      const m = this.elegible
      if (!m) return [200, { ok: false, error: 'OpenCode no está disponible en esta instalación.' }]
      const t0 = Date.now()
      try {
        const texto = await m.opencode.sinAgente('Respondé solo: ok', { timeout: 90 })
        return [200, { ok: true, texto: texto.slice(0, 200), ms: Date.now() - t0 }]
      } catch (e) {
        return [200, { ok: false, error: e instanceof ClaudeError ? e.mensaje : e instanceof Error ? e.message : String(e) }]
      }
    })
  }
}

registrarModulo('motor', 76, (s) => s.router.registrarExtra(new MotorRouter(s)))
