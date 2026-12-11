// Actualizar una oficina en Docker desde su propia interfaz (Ajustes › Actualizar, el celular incluido). El contenedor no
// tiene un clon del repo ni puede cambiarse la imagen solo: se lo pide al panel de oficinas (panel/server.mjs), que corre en
// la compu con Docker y git. El panel hace `git pull`, prepara la imagen y rehace las oficinas que quedaron con la anterior
// (esta incluida: se corta unos segundos y vuelve con la versión nueva).
//
// Mismo contrato que la versión web (actualizar-web.ts), así la interfaz y la obra no cambian:
//   GET  /api/actualizacion → lo que contesta el panel (versión de esta oficina, commits nuevos, etapa…) + procesosVivos
//   POST /api/actualizacion → el panel arranca la actualización (202)
//
// Lo arma el panel al crear la oficina: HQ_PANEL_URL (cómo llegar al panel desde el contenedor), HQ_OFICINA_ID y
// HQ_CLAVE_ADMIN (la clave con la que el panel administra esta oficina; acá sirve para que el panel sepa que es ella).
import { atrapar, no405, type Query, type RespuestaAPI, type SubRouter } from './router.js'

export type OpcionesActualizadorDocker = {
  panel: string
  id: string
  clave: string
  procesosVivos?: () => number
  pedir?: typeof fetch
}

/** El actualizador por el panel, o undefined si esta oficina no corre en Docker creada por el panel. */
export function crearActualizadorDocker(env: NodeJS.ProcessEnv, procesosVivos?: () => number): ActualizadorDocker | undefined {
  if (env.HQ_DOCKER !== '1' || !env.HQ_PANEL_URL || !env.HQ_OFICINA_ID || !env.HQ_CLAVE_ADMIN) return undefined
  return new ActualizadorDocker({ panel: env.HQ_PANEL_URL, id: env.HQ_OFICINA_ID, clave: env.HQ_CLAVE_ADMIN, ...(procesosVivos ? { procesosVivos } : {}) })
}

const SIN_PANEL = 'No encuentro el panel de oficinas en la compu donde corre Docker. Abrilo (node panel/server.mjs) y probá de nuevo.'

export class ActualizadorDocker implements SubRouter {
  constructor(private readonly op: OpcionesActualizadorDocker) {}

  async handle(method: string, p: string, _query: Query, _body?: Buffer): Promise<RespuestaAPI | null> {
    if (p !== '/api/actualizacion') return null
    return atrapar(async () => {
      if (method !== 'GET' && method !== 'POST') return no405
      const r = await this.panel(method)
      if (!r) return [502, { error: SIN_PANEL }]   // 502 y no 404: la interfaz no tiene que esconder la sección
      if (method === 'GET' && r.status === 200) return [200, { ...r.json, procesosVivos: this.op.procesosVivos?.() ?? 0 }]
      return [r.status, r.json]
    })
  }

  private async panel(method: string): Promise<{ status: number; json: Record<string, unknown> } | null> {
    try {
      const r = await (this.op.pedir ?? fetch)(`${this.op.panel.replace(/\/+$/, '')}/oficina/actualizacion`, {
        method, signal: AbortSignal.timeout(method === 'GET' ? 40_000 : 15_000),
        headers: { Authorization: `Bearer ${this.op.clave}`, 'X-Oficina': this.op.id, 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: '{}' } : {}),
      })
      const json = await r.json().catch(() => ({})) as Record<string, unknown>
      return { status: r.status, json: r.ok ? json : { error: typeof json.error === 'string' ? json.error : `El panel respondió ${r.status}.` } }
    } catch {
      return null
    }
  }
}
