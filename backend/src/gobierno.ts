// Rutas de reglas, conectores y acciones (GobiernoRouter.swift):
//   GET  /api/reglas · PUT /api/reglas                        → {reglas}
//   GET  /api/conectores · POST /api/conectores/actualizar    → {detectado, detectando, servidores}
//   GET  /api/acciones?entrega= | ?id= | ?sid= | ?estado=     → {accion} | {acciones}
//   POST /api/entregas/:id/ejecutar {como?, mail?} | /descartar-accion {motivo?} → {ejecucion} | {accion}
//        (con un mail ya escrito: `mail` {para?, asunto?, texto?} es lo que la persona cambió y `como` «borrador» lo guarda
//        como borrador en vez de mandarlo)
//   POST /api/acciones/:id/motivo {motivo}                   → {accion} (por qué se descartó, después de descartarla)
//   GET  /api/acciones/:id/cambios                            → {cambios}: los cambios de un toque de una propuesta pendiente
//        (cambios-propuesta.ts; se piensan la primera vez y quedan guardados; 502 si el modelo no pudo)
//   POST /api/acciones/:id/deshacer                           → 202 {ejecucion, accion}: deshace una acción hecha (409 si no lo está)
// Es un router «extra»: atiende antes que el de entregas (que sigue siendo dueño del resto de /api/entregas/*).
import { Acciones, accionJSON, accionesDe, AccionesStore, estadosAccion, herramientasAcciones, motivosDescarte } from './acciones.js'
import { CambiosPropuesta, type Cambio } from './cambios-propuesta.js'
import { CatalogoConectores, Conectores } from './conectores.js'
import { mcpAgregadosDe } from './conectores-mcp.js'
import { tipoDe } from './permisos.js'
import { mcpDe } from './consultas.js'
import { decisionesDe } from './decisiones.js'
import { ClaudeError } from './claude-runner.js'
import { ErrorAPI } from './errores.js'
import type { OficinaActiva } from './oficinas.js'
import { esObjeto, objeto, type Obj } from './json.js'
import { ValidarReglas, reglaDesde, reglaJSON, type Regla } from './modelo-flujos.js'
import { ejecucionJSON } from './programador.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { Programacion } from './tareas.js'

export const maxBody = 200_000

/** Como `Int64(String)` de Swift: signo opcional y solo dígitos. */
function entero(t: string): number | undefined {
  if (!/^[+-]?\d+$/.test(t)) return undefined
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}

/** El motivo de un descarte (`{motivo}`): una clave de `motivosDescarte`; null o vacío lo borra (undefined). Otro texto, 400. */
function motivoDe(b: Obj): string | undefined {
  if (b.motivo === undefined || b.motivo === null || b.motivo === '') return undefined
  if (typeof b.motivo !== 'string' || !(b.motivo in motivosDescarte)) throw new ErrorAPI(400, `«motivo» tiene que ser ${Object.keys(motivosDescarte).join(', ')}.`)
  return b.motivo
}

export class GobiernoRouter implements SubRouter {
  constructor(private readonly s: Servicios, private readonly catalogo: CatalogoConectores) {}

  async handle(method: string, path: string, query: Query, body?: Buffer) {
    const partes = path.split('/').slice(1)
    if (partes.length < 2 || partes[0] !== 'api' || partes.includes('')) return null
    return atrapar(async (): Promise<Resp | null> => {
      switch (partes[1]) {
        case 'reglas': return partes.length === 2 ? this.reglas(method, body) : null
        case 'conectores':
          if (partes.length === 2) return this.conectores(method)
          if (partes.length === 3 && partes[2] === 'actualizar') return this.actualizar(method)
          return null
        case 'acciones':
          if (partes.length === 2) return this.acciones(method, query)
          if (partes.length === 4 && partes[3] === 'motivo') {
            if (method !== 'POST') return no405
            const id = entero(partes[2]!)
            if (id === undefined || id <= 0) return [404, { error: 'No existe esa acción.' }]
            const a = this.s.oficinas.requerirActiva(), store = accionesDe(this.s)
            const ac = store.una(a.carpeta, id)
            if (!ac) throw new ErrorAPI(404, 'No existe esa acción.')
            if (ac.estado !== 'descartada') throw new ErrorAPI(409, 'Solo se dice por qué de una propuesta descartada.')
            store.ponerMotivo(id, motivoDe(objeto(body)) ?? null)
            return [200, { accion: accionJSON(store.una(a.carpeta, id)!) }]
          }
          if (partes.length === 4 && partes[3] === 'cambios') {
            if (method !== 'GET') return no405
            const id = entero(partes[2]!)
            if (id === undefined || id <= 0) return [404, { error: 'No existe esa acción.' }]
            try { return [200, { cambios: await this.cambios(this.s.oficinas.requerirActiva(), id) }] } catch (e) {
              if (e instanceof ErrorAPI) throw e
              throw new ErrorAPI(502, e instanceof Error ? e.message : 'No se pudieron pensar cambios.')
            }
          }
          if (partes.length === 4 && partes[3] === 'deshacer') {
            if (method !== 'POST') return no405
            const id = entero(partes[2]!)
            if (id === undefined || id <= 0) return [404, { error: 'No existe esa acción.' }]
            const a = this.s.oficinas.requerirActiva()
            const ej = await Acciones.deshacer(this.s, a, id)
            const ac = accionesDe(this.s).una(a.carpeta, id)
            return [202, { ejecucion: ejecucionJSON(ej), accion: ac ? accionJSON(ac) : null }]
          }
          return null
        case 'entregas': {
          if (partes.length !== 4 || (partes[3] !== 'ejecutar' && partes[3] !== 'descartar-accion')) return null
          const id = entero(partes[2]!)
          if (id === undefined || id <= 0) return [404, { error: 'no' }]
          return this.entregaAccion(method, id, partes[3], body)
        }
        default: return null
      }
    })
  }

  // MARK: cambios de un toque

  private readonly pensando = new Map<number, Promise<Cambio[]>>()

  /** Los cambios de un toque de una propuesta (cambios-propuesta.ts): los guardados, o se piensan una vez si sigue pendiente. */
  private async cambios(act: OficinaActiva, id: number): Promise<Cambio[]> {
    const store = accionesDe(this.s)
    const ac = store.una(act.carpeta, id)
    if (!ac) throw new ErrorAPI(404, 'No existe esa acción.')
    const ya = CambiosPropuesta.guardados(ac.cambios)
    if (ya !== undefined) return ya
    if (ac.estado !== 'pendiente') return []
    const enCurso = this.pensando.get(id)
    if (enCurso) return enCurso
    const de = act.oficina.agentes.find((a) => a.id === ac.agente)
    const mensajes = this.s.store.mensajes(ac.sid, 30).filter((m) => !m.e && m.t.trim() !== '').map((m) => ({ r: m.r, t: m.t }))
    const conectores = [...new Set((de?.conectores ?? []).map((c) => c.servidor))]
    const p = CambiosPropuesta.pedir(this.s, act.carpeta, ac.agente, `accion:${id}`, {
      duenio: act.oficina.duenio, agente: de?.nombre ?? ac.agente, ...(de?.rol ? { rol: de.rol } : {}),
      herramienta: ac.herramienta, resumen: ac.resumen, detalle: ac.detalle, ...(ac.nota ? { nota: ac.nota } : {}), conectores, mensajes,
    })
      .then((r) => { store.ponerCambios(id, JSON.stringify(r)); return r })
      .finally(() => { this.pensando.delete(id) })
    this.pensando.set(id, p)
    return p
  }

  // MARK: reglas

  private reglas(method: string, body?: Buffer): Resp {
    const { oficinas } = this.s
    switch (method) {
      case 'GET': {
        const a = oficinas.requerirActiva()
        return [200, { reglas: (a.oficina.reglas ?? []).map(reglaJSON) }]
      }
      case 'PUT': {
        const d = objeto(body, maxBody)
        if (!Array.isArray(d.reglas)) throw new ErrorAPI(400, '«reglas» tiene que ser una lista.')
        if (d.reglas.length > ValidarReglas.maxReglas) throw new ErrorAPI(400, `Máximo ${ValidarReglas.maxReglas} reglas.`)
        const nuevas = GobiernoRouter.armar(d.reglas)
        const [, a] = oficinas.modificar((o) => {
          if (nuevas.length === 0) delete o.reglas
          else o.reglas = nuevas
        })
        return [200, { reglas: (a.oficina.reglas ?? []).map(reglaJSON) }]
      }
      default:
        return no405
    }
  }

  /** Reglas desde el JSON: primero las que traen id (para que un id automático no choque con uno pedido más abajo),
   *  después las demás. */
  static armar(crudas: unknown[]): Regla[] {
    const dicts: Obj[] = []
    for (const x of crudas) {
      if (!esObjeto(x)) throw new ErrorAPI(400, 'Cada regla tiene que ser un objeto con «texto».')
      dicts.push(x)
    }
    const resultado: (Regla | undefined)[] = dicts.map(() => undefined)
    const usados = new Set<string>()
    dicts.forEach((d, i) => {
      if (typeof d.id === 'string' && d.id.trim() !== '') {
        const r = reglaDesde(d, usados)
        usados.add(r.id)
        resultado[i] = r
      }
    })
    dicts.forEach((d, i) => {
      if (resultado[i] === undefined) {
        const r = reglaDesde(d, usados)
        usados.add(r.id)
        resultado[i] = r
      }
    })
    return resultado.filter((r): r is Regla => r !== undefined)
  }

  // MARK: conectores

  /** Los de claude.ai (`origen: "claude"`, de la última detección) y los MCP agregados (`origen: "mcp"`, conectores-mcp.ts). */
  private vistaConectores(error?: string): Obj {
    const deClaude = (this.catalogo.servidores() ?? []).map((s) => ({ ...s, origen: 'claude' as const }))
    const agregados = mcpAgregadosDe(this.s)?.catalogo() ?? []
    const det = this.catalogo.detectado()
    const o: Obj = {
      detectado: det ? Programacion.iso(det) : null,
      detectando: this.catalogo.detectando,
      servidores: [...deClaude, ...agregados].map((s) => ({
        nombre: s.nombre, ...(s.titulo ? { titulo: s.titulo } : {}), origen: s.origen ?? 'claude', prefijo: s.prefijo, estado: s.estado, disponible: s.estado === 'connected',
        herramientas: s.herramientas.map((h) => ({ nombre: h, corto: Conectores.corto(h), tipo: tipoDe(s, h) })),
      })),
    }
    if (error !== undefined) o.error = error
    return o
  }

  private conectores(method: string): Resp {
    if (method !== 'GET') return no405
    // la primera vez que alguien mira, se detecta una vez en segundo plano (nunca al arrancar el backend)
    if (this.catalogo.pedirDeteccionInicial()) {
      const c = this.catalogo
      void Conectores.detectar(this.s, c).catch(() => {}).finally(() => c.terminarDeteccion())
    }
    return [200, this.vistaConectores()]
  }

  private async actualizar(method: string): Promise<Resp> {
    if (method !== 'POST') return no405
    if (!this.catalogo.empezarDeteccion()) return [200, this.vistaConectores()]
    let fallo: string | undefined
    try {
      // «Actualizar» es pedirlo a propósito: que claude vuelva a probar también los que tenía anotados sin autorizar
      await Conectores.olvidarFaltaAutorizar(Conectores.dirConfigClaude(this.s.config.home))
      await Conectores.detectar(this.s, this.catalogo)
    } catch (e) {
      fallo = e instanceof ClaudeError ? e.mensaje : 'No pude detectar los conectores.'
    }
    this.catalogo.terminarDeteccion()
    return [200, this.vistaConectores(fallo)]
  }

  // MARK: acciones

  private acciones(method: string, q: Query): Resp {
    if (method !== 'GET') return no405
    const a = this.s.oficinas.requerirActiva()
    const store = accionesDe(this.s)
    if (q.entrega !== undefined && q.entrega !== '') {
      const id = entero(q.entrega)
      if (id === undefined || id <= 0) throw new ErrorAPI(400, '«entrega» tiene que ser un número.')
      const ac = store.porEntrega(a.carpeta, id)
      return [200, { accion: ac ? accionJSON(ac) : null }]
    }
    if (q.id !== undefined && q.id !== '') {
      const id = entero(q.id)
      if (id === undefined || id <= 0) throw new ErrorAPI(400, '«id» tiene que ser un número.')
      const ac = store.una(a.carpeta, id)
      return [200, { accion: ac ? accionJSON(ac) : null }]
    }
    if (q.sid !== undefined && q.sid !== '') return [200, { acciones: store.porSid(a.carpeta, q.sid).map(accionJSON) }]
    let estados: string[] | undefined
    if (q.estado !== undefined && q.estado !== '' && q.estado !== 'todas') {
      const l = q.estado.split(',').filter((x) => x !== '').map((x) => x.trim())
      if (l.length === 0 || !l.every((x) => estadosAccion.includes(x))) throw new ErrorAPI(400, `«estado» tiene que ser ${estadosAccion.join(', ')}.`)
      estados = l
    }
    return [200, { acciones: store.lista(a.carpeta, estados).map(accionJSON) }]
  }

  // MARK: ejecutar y descartar

  private async entregaAccion(method: string, id: number, que: string, body?: Buffer): Promise<Resp> {
    if (method !== 'POST') return no405
    const a = this.s.oficinas.requerirActiva()
    const e = this.s.entregas.una(a.carpeta, id)
    if (!e) throw new ErrorAPI(404, 'No existe esa entrega.')
    if (que === 'ejecutar') {
      // el juez ya la dejó pasar mientras la persona la miraba: aprobarla no es un error
      const previa = accionesDe(this.s).porEntrega(a.carpeta, id)
      if (previa && previa.estado !== 'pendiente' && decisionesDe(this.s)?.dePor(a.carpeta, 'accion', previa.id)?.auto) return [200, { accion: accionJSON(previa) }]
      const b = body && body.length ? objeto(body) : {}
      const ej = await Acciones.ejecutar(this.s, a, e, { como: b.como, mail: b.mail })
      return [202, { ejecucion: ejecucionJSON(ej) }]
    }
    const store = accionesDe(this.s)
    const ac = store.porEntrega(a.carpeta, id)
    if (!ac) throw new ErrorAPI(404, 'Esa entrega no tiene una acción.')
    if (ac.estado !== 'pendiente') throw new ErrorAPI(409, 'Esa acción ya no está pendiente.')
    store.actualizar(ac.id, 'descartada')
    const motivo = body && body.length ? motivoDe(objeto(body)) : undefined
    if (motivo) store.ponerMotivo(ac.id, motivo)
    decisionesDe(this.s)?.resolver(a.carpeta, ac.id, 'descartada')
    this.s.entregas.marcar(a.carpeta, id, 'revisada')
    const n = store.una(a.carpeta, ac.id)
    if (!n) throw new ErrorAPI(500, 'No pude guardar.')
    return [200, { accion: accionJSON(n) }]
  }
}

// MARK: - módulo

export function instalar(s: Servicios) {
  const catalogo = new CatalogoConectores()
  s.huecos.catalogo = catalogo
  s.catalogo = () => {
    // en modo «todos los conectores» la primera corrida que lo necesita dispara la detección (en segundo plano)
    if (s.config.conectoresAgentes === 'todos' && catalogo.pedirDeteccionInicial()) {
      void Conectores.detectar(s, catalogo).catch(() => {}).finally(() => catalogo.terminarDeteccion())
    }
    return catalogo.servidores()
  }
  const store = new AccionesStore(s.store)
  s.huecos.acciones = store
  Acciones.instalar(s, store)
  mcpDe(s)?.registrarHerramientas(herramientasAcciones)
  s.router.registrarExtra(new GobiernoRouter(s, catalogo))
}

registrarModulo('gobierno', 72, instalar)
