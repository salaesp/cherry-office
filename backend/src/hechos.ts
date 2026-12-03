// «Lo que hicieron»: registro de lo que los agentes EJECUTARON (issue #48). Decisiones (decisiones.ts) guarda lo que se
// propuso y lo que opinó el juez; esto guarda lo que se terminó haciendo, con o sin tarjeta de por medio.
//
// Escucha todas las corridas (ActividadRegistro.oyentes, actividad.ts) y anota cada herramienta que cuenta:
//  - `afuera` (lo que se ve de entrada): comandos (Bash, `comando`), llamadas con secretos (`api`), acciones de conectores
//    (solo pasan en una acción aprobada), MCP de terceros (no se sabe si actúan), y lo que mueve trabajo dentro de la
//    oficina por su cuenta (`delegar`, `arrancar_flujo`),
//  - `lectura`: lo que consulta afuera sin cambiar nada (las herramientas de leer de un conector, páginas web),
//  - `archivo`: lo que escribe en las carpetas (Write, Edit…).
// Las lecturas de archivos propios (Read, Grep…) y las herramientas internas de la oficina no se anotan: son ruido.
// Nunca guarda valores de secretos (los eventos no los traen: `{{secreto.campo}}` y salidas ya redactadas) ni resultados:
// solo si falló y el motivo corto. Se borra lo de más de 30 días.
//
// Rutas: GET /api/hechos?agente=&dias=1|7|30&ver=afuera|todo|errores&limite=  → {hechos}
//        GET /api/hechos/resumen?agente=                                      → {hoy, fallaron}  (lo de afuera, desde las 0 h)
import type { CorridaVista } from './actividad.js'
import { accionesDe } from './acciones.js'
import { iso } from './entregas.js'
import { ErrorAPI } from './errores.js'
import type { Obj } from './json.js'
import { cortoHerramienta } from './permisos.js'
import { Programador } from './programador.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { num, txt, type Fila, type SQLValor } from './sqlite.js'
import type { Store } from './store.js'
import type { EventoClaude, Observador } from './stream.js'
import { largo, prefijo } from './validar.js'

export type ClaseHecho = 'afuera' | 'lectura' | 'archivo'
/** Con qué permiso: `aprobada` (lo aprobó la persona en la tarjeta), `comandos`, `secreto`, `conector` (leer, permitido de
 *  antes), `escritura`, `oficina` (delegar, flujos), `mcp` (un MCP habilitado), `web`. */
export type PermisoHecho = 'aprobada' | 'comandos' | 'secreto' | 'conector' | 'escritura' | 'oficina' | 'mcp' | 'web'
export type EstadoHecho = 'en_curso' | 'ok' | 'error' | 'sin_dato'

export type Hecho = {
  id: number
  oficina: string
  agente: string
  origen: string
  sid?: string
  /** La acción aprobada que lo originó (acciones.ts), si fue eso. */
  accion?: number
  herramienta: string
  clase: ClaseHecho
  permiso: PermisoHecho
  titulo: string
  /** Lo técnico, tal como lo pidió el agente (sin valores de secretos). */
  detalle?: string
  /** El secreto que usó (`nombre` o `nombre.campo`), si usó uno. */
  secreto?: string
  estado: EstadoHecho
  motivo?: string
  creado: number
}

export const HechosLimites = { dias: 30, maxTitulo: 140, maxDetalle: 600 }

const escritoras = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const oficina = new Set(['mcp__hq__delegar', 'mcp__hq__arrancar_flujo'])

/** El nombre del conector de claude.ai (`mcp__claude_ai_Gastienzos__add_expense` → `Gastienzos`), o undefined. */
export function conectorDe(nombre: string): string | undefined {
  const m = /^mcp__claude_ai_(.+?)__/.exec(nombre)
  return m ? m[1]!.replace(/_/g, ' ') : undefined
}

/** El servidor de un MCP cualquiera (`mcp__servidor__herramienta`). */
function servidorDe(nombre: string): string | undefined {
  const m = /^mcp__(.+?)__/.exec(nombre)
  return m ? m[1] : undefined
}

/** Si una herramienta se anota y cómo. `origen` es el de la corrida: en una acción aprobada (`accion`) el conector actúa. */
export function clasificar(nombre: string, origen: string): { clase: ClaseHecho; permiso: PermisoHecho } | undefined {
  if (nombre === 'Bash') return { clase: 'afuera', permiso: 'comandos' }
  if (nombre === 'mcp__hq__comando' || nombre === 'mcp__hq__api') return { clase: 'afuera', permiso: 'secreto' }
  if (oficina.has(nombre)) return { clase: 'afuera', permiso: 'oficina' }
  if (escritoras.has(nombre)) return { clase: 'archivo', permiso: 'escritura' }
  if (nombre === 'WebFetch' || nombre === 'WebSearch') return { clase: 'lectura', permiso: 'web' }
  if (nombre.startsWith('mcp__hq__')) return undefined
  if (conectorDe(nombre) !== undefined) return origen === 'accion' ? { clase: 'afuera', permiso: 'aprobada' } : { clase: 'lectura', permiso: 'conector' }
  if (nombre.startsWith('mcp__')) return { clase: 'afuera', permiso: 'mcp' }
  return undefined
}

/** El secreto que nombra una llamada: el del objetivo de `api` (`nombre · GET …`) o el primer `{{nombre.campo}}`. */
export function secretoDe(nombre: string, objetivo?: string, detalle?: string): string | undefined {
  const m = /\{\{\s*(?:secreto\.)?([a-z0-9_-]+(?:\.[a-z0-9_-]+)?)\s*\}\}/i.exec(`${detalle ?? ''} ${objetivo ?? ''}`)
  if (m) return m[1]
  if (nombre === 'mcp__hq__api' && objetivo && objetivo.includes(' · ')) return objetivo.split(' · ')[0]
  return undefined
}

const corto = (t: string, n: number) => (largo(t) > n ? prefijo(t, n - 1) + '…' : t)
const minuscula = (t: string) => (t === '' ? t : t[0]!.toLowerCase() + t.slice(1))

/** La línea que ve la persona: qué hizo, en castellano. `resumen`: el de la acción aprobada, si hay. */
export function titular(nombre: string, objetivo?: string, resumen?: string): string {
  const o = objetivo?.trim() || undefined
  const con = (t: string) => corto(o ? `${t}: ${o}` : t, HechosLimites.maxTitulo)
  if (resumen) return corto(resumen, HechosLimites.maxTitulo)
  switch (nombre) {
    case 'Bash': return corto(o ? `Ejecutó un comando: ${minuscula(o)}` : 'Ejecutó un comando', HechosLimites.maxTitulo)
    case 'mcp__hq__comando': return 'Ejecutó un comando con un secreto'
    case 'mcp__hq__api': {
      const llamada = o && o.includes(' · ') ? o.slice(o.indexOf(' · ') + 3) : o
      return corto(llamada ? `Llamó a una API: ${llamada}` : 'Llamó a una API', HechosLimites.maxTitulo)
    }
    case 'mcp__hq__delegar': {
      if (!o) return 'Le pasó una tarea a un colega'
      const [quien, ...que] = o.split(' · ')
      return corto(que.length ? `Le pasó a ${quien} «${que.join(' · ')}»` : `Le pasó una tarea a ${quien}`, HechosLimites.maxTitulo)
    }
    case 'mcp__hq__arrancar_flujo': return con('Arrancó un flujo')
    case 'WebFetch': return con('Leyó una página')
    case 'WebSearch': return con('Buscó en internet')
    case 'Write': case 'NotebookEdit': return con('Escribió un archivo')
    case 'Edit': case 'MultiEdit': return con('Editó un archivo')
  }
  const c = conectorDe(nombre)
  if (c) return corto(`${c} › ${cortoHerramienta(nombre)}${o ? ': ' + o : ''}`, HechosLimites.maxTitulo)
  return corto(`${servidorDe(nombre) ?? 'MCP'} › ${cortoHerramienta(nombre)}${o ? ': ' + o : ''}`, HechosLimites.maxTitulo)
}

const columnas = 'id,oficina,agente,origen,sid,accion,herramienta,clase,permiso,titulo,detalle,secreto,estado,motivo,creado'

function deFila(f: Fila): Hecho {
  const h: Hecho = {
    id: num(f.id), oficina: txt(f.oficina), agente: txt(f.agente), origen: txt(f.origen), herramienta: txt(f.herramienta),
    clase: txt(f.clase) as ClaseHecho, permiso: txt(f.permiso) as PermisoHecho, titulo: txt(f.titulo), estado: txt(f.estado) as EstadoHecho,
    creado: num(f.creado),
  }
  if (f.sid !== null && f.sid !== undefined && txt(f.sid) !== '') h.sid = txt(f.sid)
  if (f.accion !== null && f.accion !== undefined) h.accion = num(f.accion)
  if (f.detalle !== null && f.detalle !== undefined && txt(f.detalle) !== '') h.detalle = txt(f.detalle)
  if (f.secreto !== null && f.secreto !== undefined && txt(f.secreto) !== '') h.secreto = txt(f.secreto)
  if (f.motivo !== null && f.motivo !== undefined && txt(f.motivo) !== '') h.motivo = txt(f.motivo)
  return h
}

export function hechoJSON(h: Hecho): Obj {
  return {
    id: h.id, agente: h.agente, origen: h.origen, sid: h.sid ?? null, accion: h.accion ?? null, herramienta: h.herramienta,
    clase: h.clase, permiso: h.permiso, titulo: h.titulo, detalle: h.detalle ?? null, secreto: h.secreto ?? null,
    estado: h.estado, motivo: h.motivo ?? null, creado: iso(h.creado),
  }
}

export class HechosStore {
  private ultimaLimpieza = 0
  constructor(private readonly store: Store, private readonly reloj: () => number = () => Date.now()) { this.preparar() }

  preparar() {
    this.store.db.exec(`
    CREATE TABLE IF NOT EXISTS hechos (
      id INTEGER PRIMARY KEY AUTOINCREMENT, oficina TEXT NOT NULL, agente TEXT NOT NULL, origen TEXT NOT NULL, sid TEXT,
      accion INTEGER, herramienta TEXT NOT NULL, clase TEXT NOT NULL, permiso TEXT NOT NULL, titulo TEXT NOT NULL,
      detalle TEXT, secreto TEXT, estado TEXT NOT NULL DEFAULT 'en_curso', motivo TEXT, creado REAL NOT NULL);
    CREATE INDEX IF NOT EXISTS hechos_oficina ON hechos(oficina, creado);
    CREATE INDEX IF NOT EXISTS hechos_agente ON hechos(oficina, agente, creado);
    `)
  }

  anotar(p: Omit<Hecho, 'id' | 'estado' | 'creado'>): number | undefined {
    try {
      this.limpiarSiToca()
      this.store.db.run(`INSERT INTO hechos(oficina,agente,origen,sid,accion,herramienta,clase,permiso,titulo,detalle,secreto,estado,creado)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,'en_curso',?)`,
      [p.oficina, p.agente, p.origen, p.sid ?? null, p.accion ?? null, p.herramienta, p.clase, p.permiso, p.titulo,
        p.detalle ?? null, p.secreto ?? null, this.reloj() / 1000])
      return num(this.store.db.query('SELECT last_insert_rowid() AS id')[0]?.id)
    } catch {
      return undefined
    }
  }

  terminar(id: number, estado: EstadoHecho, motivo?: string) {
    try {
      this.store.db.run("UPDATE hechos SET estado=?, motivo=? WHERE id=? AND estado='en_curso'", [estado, motivo ?? null, id])
    } catch {}
  }

  /** De lo más nuevo a lo más viejo. `desde`: segundos (epoch). */
  lista(oficina: string, f: { agente?: string; desde?: number; ver?: 'afuera' | 'todo' | 'errores'; limite?: number } = {}): Hecho[] {
    try {
      let sql = `SELECT ${columnas} FROM hechos WHERE oficina=?`
      const p: SQLValor[] = [oficina]
      if (f.agente) { sql += ' AND agente=?'; p.push(f.agente) }
      if (f.desde !== undefined) { sql += ' AND creado>=?'; p.push(f.desde) }
      if (f.ver === 'errores') sql += " AND estado='error'"
      else if (f.ver !== 'todo') sql += " AND clase='afuera'"
      sql += ' ORDER BY id DESC LIMIT ?'
      p.push(Math.max(1, Math.min(f.limite ?? 200, 500)))
      return this.store.db.query(sql, p).map(deFila)
    } catch {
      return []
    }
  }

  /** Lo de afuera desde `desde` (segundos): cuántas cosas y cuántas fallaron. */
  cuenta(oficina: string, desde: number, agente?: string): { total: number; fallaron: number } {
    try {
      const f = this.store.db.query(`SELECT COUNT(*) AS n, SUM(CASE WHEN estado='error' THEN 1 ELSE 0 END) AS e FROM hechos
        WHERE oficina=? AND clase='afuera' AND creado>=?${agente ? ' AND agente=?' : ''}`, agente ? [oficina, desde, agente] : [oficina, desde])[0]
      return { total: num(f?.n), fallaron: f?.e === null || f?.e === undefined ? 0 : num(f.e) }
    } catch {
      return { total: 0, fallaron: 0 }
    }
  }

  /** Borra lo de más de `HechosLimites.dias` (a lo sumo una vez cada 6 horas). */
  limpiarSiToca() {
    const ahora = this.reloj()
    if (ahora - this.ultimaLimpieza < 6 * 3600 * 1000) return
    this.ultimaLimpieza = ahora
    try { this.store.db.run('DELETE FROM hechos WHERE creado<?', [ahora / 1000 - HechosLimites.dias * 86400]) } catch {}
  }

  /** El observador de una corrida: anota cada herramienta que cuenta y, al terminar, si salió bien o falló. */
  observador(c: CorridaVista, resumenAccion?: (id: number) => string | undefined): Observador {
    const abiertos = new Map<string, number>()
    const sinId: number[] = []
    const accion = c.ref?.startsWith(Programador.prefijoAccion) ? Number(c.ref.slice(Programador.prefijoAccion.length)) || undefined : undefined
    return (e: EventoClaude) => {
      if (e.tipo === 'herramienta') {
        const k = clasificar(e.nombre, c.origen)
        if (!k) return
        const esAccion = k.permiso === 'aprobada' && accion !== undefined
        const resumen = esAccion ? resumenAccion?.(accion) : undefined
        const sec = secretoDe(e.nombre, e.objetivo, e.detalle)
        const det = e.detalle ?? e.objetivo
        const id = this.anotar({
          oficina: c.oficina, agente: c.agente, origen: c.origen, herramienta: e.nombre, clase: k.clase, permiso: k.permiso,
          titulo: titular(e.nombre, e.objetivo, resumen),
          ...(c.sid ? { sid: c.sid } : {}), ...(esAccion ? { accion } : {}),
          ...(det ? { detalle: corto(det, HechosLimites.maxDetalle) } : {}), ...(sec ? { secreto: sec } : {}),
        })
        if (id === undefined) return
        if (e.id) abiertos.set(e.id, id)
        else sinId.push(id)
      } else if (e.tipo === 'herramientaFin') {
        const id = abiertos.get(e.id)
        if (id === undefined) return
        abiertos.delete(e.id)
        this.terminar(id, e.error ? 'error' : 'ok', e.error ? e.motivo : undefined)
      } else if (e.tipo === 'resultado') {
        // lo que quedó sin respuesta (otro motor, o la corrida se cortó): no se sabe cómo terminó
        for (const id of [...abiertos.values(), ...sinId]) this.terminar(id, 'sin_dato')
        abiertos.clear()
        sinId.length = 0
      }
    }
  }
}

export const hechosDe = (s: Servicios) => s.huecos.hechos as HechosStore | undefined

/** Las 0 h de hoy, en segundos, en la hora local del servidor. */
function hoy(reloj: () => number): number {
  const d = new Date(reloj())
  d.setHours(0, 0, 0, 0)
  return d.getTime() / 1000
}

export class HechosRouter implements SubRouter {
  constructor(private readonly s: Servicios, private readonly store: HechosStore, private readonly reloj: () => number = () => Date.now()) {}

  async handle(method: string, path: string, query: Query) {
    const partes = path.split('/').slice(1)
    if (partes.length < 2 || partes[0] !== 'api' || partes[1] !== 'hechos' || partes.includes('')) return null
    return atrapar(async (): Promise<Resp | null> => {
      const a = this.s.oficinas.requerirActiva()
      const agente = query.agente !== undefined && query.agente !== '' ? query.agente : undefined
      if (partes.length === 2) {
        if (method !== 'GET') return no405
        const ver = query.ver ?? 'afuera'
        if (!['afuera', 'todo', 'errores'].includes(ver)) throw new ErrorAPI(400, '«ver» tiene que ser afuera, todo o errores.')
        const dias = query.dias ?? '1'
        if (!['1', '7', '30'].includes(dias)) throw new ErrorAPI(400, '«dias» tiene que ser 1, 7 o 30.')
        // 1 = desde las 0 h de hoy; 7 y 30 = los últimos días contando hoy
        const desde = hoy(this.reloj) - (Number(dias) - 1) * 86400
        const lim = query.limite !== undefined && /^\d+$/.test(query.limite) ? Number(query.limite) : undefined
        const l = this.store.lista(a.carpeta, { desde, ver: ver as 'afuera' | 'todo' | 'errores', ...(agente ? { agente } : {}), ...(lim ? { limite: lim } : {}) })
        return [200, { hechos: l.map(hechoJSON) }]
      }
      if (partes.length === 3 && partes[2] === 'resumen') {
        if (method !== 'GET') return no405
        const c = this.store.cuenta(a.carpeta, hoy(this.reloj), agente)
        return [200, { hoy: c.total, fallaron: c.fallaron }]
      }
      return null
    })
  }
}

export function instalar(s: Servicios) {
  const store = new HechosStore(s.store)
  s.huecos.hechos = store
  store.limpiarSiToca()
  s.router.registrarExtra(new HechosRouter(s, store))
  s.motor.actividad.oyentes.push((c) => store.observador(c, (id) => {
    try { return accionesDe(s)?.una(c.oficina, id)?.resumen } catch { return undefined }
  }))
}

registrarModulo('hechos', 74, instalar)
