// Ajustes › Motor de agentes: qué motor corre los agentes (Claude Code u OpenCode) y si OpenCode está listo.
// Lo que se elige se guarda con `PUT /api/preferencias` {motor}; acá solo el estado y la prueba.
//   GET  /api/motor          → {motor, actual, capacidades, niveles, opencode: {binario?, clave, listo, falta?}, claude: {instalado}}
//                              `niveles`: [{nivel: rapido|equilibrado|potente, modelo, precio?: {entrada, salida} (US$ por millón), contexto?}]
//   GET  /api/motor/modelos  → {modelos: [{id, nombre?, precio?: {entrada, salida, cacheLeida?, cacheEscrita?}, contexto?}]}: los de OpenRouter que usan herramientas
//                              (?todos=1: todos los de OpenRouter, aunque el proveedor elegido sea otro)
//   POST /api/motor/probar   → {ok, niveles: [{nivel, modelo, ok, ms?, error?}]}: una corrida mínima con cada modelo
//   POST /api/motor/instalar → el estado: baja e instala la versión probada de OpenCode en segundo plano
//                              (`instalacion: {version, soportada, instalado, instalando, progreso?, error?}`)
import { ClaudeError } from './claude-runner.js'
import { nivelesModelo } from './config.js'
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

  async estado(): Promise<Obj> {
    const m = this.elegible
    return {
      motor: this.s.config.motorEfectivo, actual: this.s.motor.id, capacidades: this.s.motor.capacidades,
      niveles: m ? await m.opencode.niveles() : [],
      opencode: m ? { ...m.opencode.estado(), instalacion: m.opencode.instalador.estado() } : { clave: false, listo: false, falta: 'OpenCode no está disponible en esta instalación.' },
      claude: { instalado: this.s.runner.claudePath !== undefined },
    }
  }

  async handle(method: string, p: string, q: Query) {
    if (p !== '/api/motor' && p !== '/api/motor/probar' && p !== '/api/motor/instalar' && p !== '/api/motor/modelos') return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/motor') return method === 'GET' ? [200, await this.estado()] : no405
      if (p === '/api/motor/modelos') {
        if (method !== 'GET') return no405
        // ?todos=1 (la calculadora de Uso): la lista entera de OpenRouter, también los que no usan herramientas y
        // aunque el proveedor elegido sea otro; sin él, los que sirven para correr agentes con el proveedor elegido
        const todos = q.todos === '1'
        const op = this.elegible?.opencode
        const cat = todos ? await op?.catalogoOpenRouter() : await op?.catalogoModelos()
        const modelos = [...(cat ?? new Map()).entries()].filter(([, i]) => todos || i.herramientas).sort((a, b) => (b[1].creado ?? 0) - (a[1].creado ?? 0))
          .map(([id, i]) => ({ id, ...(i.nombre ? { nombre: i.nombre } : {}), ...(i.costo ? { precio: { entrada: i.costo.input, salida: i.costo.output, ...(i.costo.cache_read !== undefined ? { cacheLeida: i.costo.cache_read } : {}), ...(i.costo.cache_write !== undefined ? { cacheEscrita: i.costo.cache_write } : {}) } } : {}), ...(i.contexto ? { contexto: i.contexto } : {}) }))
        return [200, { modelos }]
      }
      if (p === '/api/motor/instalar') {
        if (method !== 'POST') return no405
        const m = this.elegible
        if (!m) return [409, { error: 'OpenCode no está disponible en esta instalación.' }]
        if (!m.opencode.instalador.estado().soportada) return [409, { error: 'OpenCode no tiene versión para esta compu.' }]
        void m.opencode.instalador.instalar().then(() => {
          const e = m.opencode.instalador.estado()
          this.s.log.info(e.error ? `opencode: no se instaló (${e.error})` : `opencode: instalado ${e.version}`)
        })
        return [200, await this.estado()]
      }
      if (method !== 'POST') return no405
      const m = this.elegible
      if (!m) return [200, { ok: false, error: 'OpenCode no está disponible en esta instalación.' }]
      // cada modelo distinto, de a uno (el mismo modelo en dos niveles se prueba una vez)
      const pref = this.s.config.motorEfectivo
      const vistos = new Map<string, Obj>()
      const niveles: Obj[] = []
      for (const nivel of nivelesModelo) {
        const modelo = pref.modelos[nivel]
        let r = vistos.get(modelo)
        if (!r) {
          const t0 = Date.now()
          try {
            const texto = await m.opencode.sinAgente('Respondé solo: ok', { timeout: 90, modelo: nivel })
            r = { ok: true, texto: texto.slice(0, 200), ms: Date.now() - t0 }
          } catch (e) {
            r = { ok: false, error: e instanceof ClaudeError ? e.mensaje : e instanceof Error ? e.message : String(e) }
          }
          vistos.set(modelo, r)
        }
        niveles.push({ nivel, modelo, ...r })
      }
      return [200, { ok: niveles.every((x) => x.ok === true), niveles }]
    })
  }
}

registrarModulo('motor', 76, (s) => {
  s.router.registrarExtra(new MotorRouter(s))
  s.trabajos?.fuentes.push(() => (s.motor instanceof MotorElegible ? s.motor.opencode.instalador.trabajos() : []))
})
