// Rutas del núcleo para el chat (Router.swift): historial, chat, actividad, avisos y costos.
import { tasasEnUso } from './tasas.js'
import type { GanchosCharla } from './delegar.js'
import { SkillsPropias } from './skills-propias.js'
import { Adjuntos, type Adjunto } from './adjuntos.js'
import type { Avisos } from './avisos.js'
import { TextoAviso, avisoJSON } from './avisos.js'
import { Cancelacion, ClaudeError, type ClaudeRunner } from './claude-runner.js'
import { ErrorAPI } from './errores.js'
import type { Config } from './config.js'
import { ArchivosEntrega, TextoEntrega, type Entregas } from './entregas.js'
import { esObjeto, maxBody, objeto, type Obj } from './json.js'
import type { HQLog } from './log.js'
import type { Oficinas } from './oficinas.js'
import type { PermisosVivos } from './permisos-vivos.js'
import { pedidoJSON, decisionesPermiso, type DecisionPermiso } from './permisos-vivos.js'
import { contexto, type FuenteCatalogo } from './permisos.js'
import type { Motor } from './motor.js'
import type { IdentidadMCP } from './mcp-protocolo.js'
import { aplicarEleccion, eleccionCharla, type EleccionCharla } from './agentes.js'
import { no405, type Resp, type RutaNucleo } from './router.js'
import type { InfoClaude } from './rutas-oficinas.js'
import type { Store } from './store.js'
import type { Trabajos } from './trabajos.js'
import path from 'node:path'
import { CajaArchivos, CajaContexto, CajaCosto, CajaVivo, type PasoVivo } from './stream.js'
import { parsearContexto } from './contexto.js'
import { enCarpetaTrabajo } from './trabajo.js'
import type { Oficina } from './oficina.js'
import { largo, uuidValido } from './validar.js'
import { lineaAhora } from './hora.js'
import { TemaCharla } from './tema-charla.js'
import { txt } from './sqlite.js'
import { BorrarCharla } from './borrar-charla.js'
import { instruccionSugerencias, recordarSugerencias, separarSugerencias, sugerenciasDe } from './sugerencias-charla.js'
import { instruccionTemporizador, separarTemporizador, temporizadores } from './temporizador-charm.js'

export const maxMensaje = 100_000

/** Servidor MCP propio (consultas entre agentes): lo enchufa ese módulo. Sin él, el chat corre sin consultas. */
export interface MCPChat {
  url(): Promise<string | undefined>
  emitir(p: { oficina: string; agente: string; sid: string; perfil: string; interactivo?: boolean; pedido?: 'persona' | 'automatico' }): string
  revocar(token: string): void
  /** Rechaza los pedidos de permiso pendientes de ese token. */
  cancelarPermisos?(token: string): void
  /** Pedidos de permiso pendientes de una oficina. */
  permisos?: PermisosVivos
  /** Quién es el dueño de un token (el motor OpenCode lo usa para la tarjeta de permiso). */
  identidad?(token: string): IdentidadMCP | undefined
}

/** Pedidos de permiso de las corridas sin la persona (tareas): los pone el módulo de tareas (permisos-tareas.ts). */
export interface PermisosTareasChat {
  pendientes(oficina: string): Obj[]
  /** undefined si no existe o ya se respondió. Lanza ErrorAPI si «siempre» no se puede guardar. */
  responder(oficina: string, id: string, decision: DecisionPermiso): { reglas?: string[]; retoma?: boolean } | undefined
}

export type DepsChat = {
  config: Config
  /** Trabajos de fondo para /api/actividad (opcional: las pruebas que arman las rutas a mano no lo necesitan). */
  trabajos?: Trabajos
  store: Store
  /** Lo propio de Claude Code (skills y MCP instalados, sesión iniciada). */
  runner: ClaudeRunner
  motor: Motor
  oficinas: Oficinas
  avisos: Avisos
  entregas: Entregas
  log: HQLog
  mcp?: () => MCPChat | undefined
  permisosTareas?: () => PermisosTareasChat | undefined
  catalogo?: FuenteCatalogo
  /** Qué es una corrida que no es una tarea de `oficina.json` (id con prefijo: paso de flujo, encargo…), para la lista
   *  de conversaciones de tareas: su nombre, el tipo y, si es un paso de flujo, la corrida. */
  describirCorrida?: (oficina: string, tarea: string) => { nombre: string; tipo: string; corrida?: number }
  /** Resumen de corridas de flujos para /api/actividad (motor de flujos). */
  corridas?: (oficina: string) => Obj[]
  /** Versión del Creador para /api/actividad. */
  creadorVersion?: (oficina: string) => number
  /** Delegar y preguntar en la charla (delegar.ts): instrucciones, cuándo existen las herramientas y lo que espera a la persona. */
  charla?: () => GanchosCharla | undefined
  /** Lo que arma la familia para la vista simple (cuidado.ts): una línea más para la secretaría ahí, y las charlas de la
   *  vista simple que no van en la lista (si la persona no dejó que se vean). */
  cuidado?: () => { instruccion(oficina: string): string; privadas(oficina: string): Set<string> } | undefined
}

/** `claude auth status` cacheado unos segundos (la UI de onboarding consulta /api/estado seguido). */
export class AuthCache {
  private valorCache?: boolean
  private cuando = 0
  private enCurso?: Promise<boolean | undefined>
  constructor(private readonly runner: ClaudeRunner, private readonly ttl = 5000) {}
  /** Olvida lo cacheado: la próxima consulta vuelve a preguntarle a claude (p. ej. justo después de iniciar sesión). */
  invalidar() { this.cuando = 0; this.enCurso = undefined }
  async valor(): Promise<boolean | undefined> {
    if (Date.now() - this.cuando < this.ttl) return this.valorCache
    if (this.enCurso) return this.enCurso
    this.enCurso = this.runner.authStatus(8)
    const v = await this.enCurso
    this.enCurso = undefined
    this.valorCache = v
    this.cuando = Date.now()
    return v
  }
}

const cachesAuth = new WeakMap<ClaudeRunner, AuthCache>()
const cacheDe = (runner: ClaudeRunner) => { let c = cachesAuth.get(runner); if (!c) cachesAuth.set(runner, c = new AuthCache(runner)); return c }
/** Que el próximo `auth` de `infoClaude` consulte de nuevo (login desde la web, login-claude.ts). */
export const invalidarAuth = (runner: ClaudeRunner) => cachesAuth.get(runner)?.invalidar()

export function infoClaude(runner: ClaudeRunner): InfoClaude {
  const cache = cacheDe(runner)
  return { claudePath: () => runner.claudePath, auth: () => cache.valor() }
}

/** Para el modo conversación por voz (oficina/ui/conversacion.js): cada texto que escribe se lee en voz alta apenas aparece,
 *  también los de entre herramientas. Así no queda callada mientras trabaja y la respuesta se escucha bien. */
export const instruccionVoz = [
  'Esta charla es por voz: todo lo que escribís se lee en voz alta apenas lo escribís, también lo que ponés entre una herramienta y otra.',
  'Si vas a usar herramientas, antes escribí una frase corta y natural que diga qué vas a hacer (por ejemplo: «Dale, me fijo en tu agenda.»). Si tarda, podés contar en una frase lo que vas encontrando.',
  'Respondé breve y conversado, como hablando: sin listas, tablas, títulos, código ni enlaces. Si hay mucho, contá lo importante y ofrecé el resto.',
].join(' ')

/** Para lo que llega desde el charm (charm.ts): solo el aviso de dónde viene. Cómo responder ahí lo dice la persona con las
 *  reglas de la oficina (Ajustes), no el código. Vale solo en ese turno: si la charla sigue en la web, no va. */
export const instruccionCharm = [
  'Este mensaje llega desde el charm: el aparatito de bolsillo de la persona, donde tu respuesta se lee en una pantalla chiquita (o en voz alta).',
  'Si las reglas de la oficina dicen cómo responder en el charm, seguilas.',
].join(' ')

/** La vista simple de la app (oficina/ui/simple.js): la usa alguien que prefiere lo simple (una persona mayor, por ejemplo),
 *  con letra grande y la respuesta leída en voz alta. */
export const instruccionSimple = [
  'Este mensaje llega desde la vista simple de la app: la persona lee tu respuesta en letra grande o la escucha en voz alta.',
  'Contestá corto y claro, con palabras de todos los días y sin términos técnicos: frases cortas, una idea por vez, sin listas largas ni Markdown.',
  'Si necesitás que elija, hacé una sola pregunta, de sí o no o con pocas opciones.',
  'Si las reglas de la oficina dicen cómo hablarle a esta persona, seguilas.',
].join(' ')

/** Un paso en vivo para el front: los archivos van relativos a la oficina (`rel`), absolutos si caen en una carpeta de
 *  trabajo (trabajo.ts; el front los pide igual) o, si caen afuera, con su nombre y su `ruta` absoluta (sin `rel`).
 *  Las notas internas (`ArchivosEntrega.ignorados`, como las notas del propio agente) no van: undefined. */
export function pasoJSON(p: PasoVivo, carpeta: string, oficina?: Oficina): Obj | undefined {
  if (p.t !== 'archivo') return { ...p }
  const rel = ArchivosEntrega.relativos([p.ruta], carpeta, true)[0]
  if (rel !== undefined && ArchivosEntrega.esIgnorado(rel)) return undefined
  if (rel !== undefined) return { t: 'archivo', rel, nombre: path.posix.basename(rel) }
  const t = path.isAbsolute(p.ruta) ? enCarpetaTrabajo(oficina, p.ruta) : undefined
  if (t && t.partes.length > 0) return { t: 'archivo', rel: path.join(t.base, ...t.partes).split(path.sep).join('/'), nombre: t.partes[t.partes.length - 1]! }
  // afuera: va su ruta absoluta para que el front ofrezca sumar su carpeta como de trabajo
  const abs = path.isAbsolute(p.ruta) ? { ruta: p.ruta.replace(/\\/g, '/') } : {}
  return { t: 'archivo', nombre: path.basename(p.ruta.replace(/\\/g, '/')), ...abs }
}

/** Una línea de hasta 90 caracteres para nombrar un trabajo en el desglose de costos. */
function recortarTitulo(t: string): string {
  const l = t.replace(/^\s*#{1,6}\s+/, '').replace(/\s+/g, ' ').trim()
  return l.length > 90 ? l.slice(0, 89).trimEnd() + '…' : l
}

export function rutasChat(d: DepsChat): RutaNucleo {
  const { config, store, runner, motor, oficinas, avisos, entregas, log } = d
  /** La entrega a la que contesta la charla `sid`: la que viene en su primer mensaje (se guarda) o la ya guardada. Devuelve
   *  la instrucción para el agente, o '' si no hay (o no es de este agente y esta oficina). */
  function entregaCampo(sid: string): { entrega?: number } {
    const id = Number(store.meta('entrega:' + sid) ?? NaN)
    return Number.isInteger(id) ? { entrega: id } : {}
  }
  function entregaDeCharla(carpeta: string, agente: string, sid: string, pedida: unknown): string {
    const clave = 'entrega:' + sid
    const nueva = typeof pedida === 'number' && Number.isInteger(pedida) && pedida > 0 ? pedida : undefined
    const id = nueva ?? Number(store.meta(clave) ?? NaN)
    if (!Number.isInteger(id)) return ''
    const e = entregas.una(carpeta, id)
    if (!e || e.agente !== agente) return ''
    if (nueva !== undefined) {
      store.fijarMeta(clave, String(id))
      if (TemaCharla.titulo(store, sid) === undefined) TemaCharla.ponerTitulo(store, sid, `Sobre «${e.titulo}»`)
    }
    const texto = e.texto.length > 4000 ? e.texto.slice(0, 4000) + '…' : e.texto
    return [`Esta charla empezó cuando la persona te contestó sobre algo que entregaste: «${e.titulo}».`,
      'Lo que entregaste:', texto, e.archivos.length ? 'Archivos: ' + e.archivos.join(', ') : ''].filter((x) => x).join('\n')
  }
  const invalido: Resp = [400, { error: 'pedido inválido' }]
  /** Chats en curso (oficina + agente): lo que el agente va escribiendo y haciendo, para `GET /api/chat/vivo`. */
  const vivos = new Map<string, { sid: string; caja: CajaVivo; cancelacion: Cancelacion }>()
  const borrador = new BorrarCharla(store)
  const claveVivo = (oficina: string, agente: string) => oficina + '\u001f' + agente

  /** `GET /api/chat/vivo?agent=<id>`: la respuesta que se está escribiendo. `{activo:false}` si no hay chat en curso.
   *  Con `&session=<sid>`: lo que va haciendo la corrida de esa conversación, sea un chat, una tarea o un encargo
   *  (así se mira una tarea mientras corre). */
  function vivo(q: Record<string, string>): Resp {
    const act = oficinas.requerirActiva()
    const agente = q.agent
    if (agente === undefined || !act.oficina.agentes.some((a) => a.id === agente)) return invalido
    if (q.session !== undefined && q.session !== '') {
      const c = motor.actividad.porSesion(act.carpeta, q.session)
      if (!c || c.agente !== agente || !c.estado.vivo) return [200, { activo: false }]
      const caja = c.estado.vivo
      return [200, { activo: true, session: q.session, origen: c.estado.origen, version: caja.version,
        pasos: caja.valor.flatMap((p) => pasoJSON(p, act.carpeta, act.oficina) ?? []) }]
    }
    const v = vivos.get(claveVivo(act.carpeta, agente))
    if (!v) return [200, { activo: false }]
    return [200, { activo: true, session: v.sid, version: v.caja.version, pasos: v.caja.valor.flatMap((p) => pasoJSON(p, act.carpeta, act.oficina) ?? []) }]
  }

  /** `POST /api/chat/cancelar` `{agent}`: corta lo que el agente está haciendo en su chat (termina el proceso de claude y,
   *  con él, las herramientas que lanzó). El `POST /api/chat` que estaba esperando responde `{cancelado:true, reply, pasos}`.
   *  409 si no hay un chat en curso con ese agente (por ejemplo, terminó justo antes). */
  function cancelar(body?: Buffer): Resp {
    const act = oficinas.requerirActiva()
    const b = objeto(body)
    if (typeof b.agent !== 'string' || !act.oficina.agentes.some((a) => a.id === b.agent)) return invalido
    const v = vivos.get(claveVivo(act.carpeta, b.agent))
    if (!v) return [409, { error: 'Ese agente no está respondiendo ahora.' }]
    v.cancelacion.cancelar()
    log.info(`chat cancelado agente=${b.agent} sid=${v.sid.slice(0, 8)}`)
    return [200, { ok: true }]
  }

  function historial(q: Record<string, string>): Resp {
    const act = oficinas.requerirActiva()
    const agente = q.agent
    if (agente === undefined || !act.oficina.agentes.some((a) => a.id === agente)) return invalido
    const lista = (ms: { r: string; t: string; e: boolean }[]) => ms.map((m) => (m.e ? { r: m.r, t: m.t, e: true } : { r: m.r, t: m.t }))
    const sidRaw = q.session
    if (sidRaw === undefined) {
      const ult = store.ultimaSesion(agente, act.carpeta)
      const c = ult ? store.contexto(ult) : undefined
      const sug0 = ult ? sugerenciasDe(ult, store.cuentaMensajes(ult)) : []
      return [200, { session: ult ?? null, msgs: lista(ult ? store.mensajes(ult) : []), ...(c ? { contexto: c } : {}), ...(sug0.length > 0 ? { sugerencias: sug0 } : {}) }]
    }
    if (!uuidValido(sidRaw)) return invalido
    const sid = sidRaw.toLowerCase()
    const dueno = store.agenteDe(sid)
    if (dueno !== undefined && dueno !== agente) return [200, { msgs: [] }]
    const of = store.oficinaDe(sid)
    if (of !== undefined && of !== act.carpeta) return [200, { msgs: [] }]
    const c = store.contexto(sid)
    const sug = sugerenciasDe(sid, store.cuentaMensajes(sid))
    return [200, { msgs: lista(store.mensajes(sid)), ...(c ? { contexto: c } : {}), ...(sug.length > 0 ? { sugerencias: sug } : {}) }]
  }

  /** `GET /api/sesiones?agent=`: las charlas guardadas de la oficina (todas o las de un agente), la más reciente
   *  primero: `{sesiones:[{session, agente, titulo, ultimo, de:'u'|'a', ts, n}]}`. `titulo` es el primer mensaje del
   *  usuario y `ultimo` el último mensaje, recortados. Los agentes que ya no están en la oficina no aparecen. */
  function sesiones(q: Record<string, string>): Resp {
    const act = oficinas.requerirActiva()
    const agente = q.agent
    if (agente !== undefined && !act.oficina.agentes.some((a) => a.id === agente)) return invalido
    const ids = new Set(act.oficina.agentes.map((a) => a.id))
    const recortar = (t: string, n: number) => { const s = t.replace(/\s+/g, ' ').trim(); return largo(s) > n ? Array.from(s).slice(0, n).join('') + '…' : s }
    // ?tareas=1: las conversaciones de las corridas sin la persona (no son charlas, pero se pueden retomar), con el nombre
    // de su tarea; las de una tarea borrada siguen, como «Tarea borrada». Los pasos de flujo, encargos y demás traen
    // además `tipo` (y `corrida` si es un paso de flujo), para llegar de la conversación a su corrida
    if (q.tareas === '1') {
      const nombres = new Map((act.oficina.tareas ?? []).map((t) => [t.id, t.nombre]))
      const tareaDe = (id: string): Obj => {
        if (!id.includes(':')) return { id, nombre: nombres.get(id) ?? 'Tarea borrada', existe: nombres.has(id) }
        const x = d.describirCorrida?.(act.carpeta, id)
        return { id, nombre: x?.nombre || 'Corrida', existe: false, tipo: x?.tipo ?? 'otra', ...(x?.corrida !== undefined ? { corrida: x.corrida } : {}) }
      }
      return [200, {
        sesiones: store.sesionesDeTareas(act.carpeta, agente).filter((s) => ids.has(s.agente) && s.n > 0).map((s) => ({
          session: s.sid, agente: s.agente, titulo: recortar(s.ultimo, 400), ultimo: recortar(s.ultimo, 400), de: s.rol, ts: s.ts, n: s.n,
          tarea: tareaDe(s.tarea), estado: s.estado,
        })),
      }]
    }
    // las de la vista simple, si la persona no dejó que se vean (cuidado.ts), no van en la lista
    let privadas: Set<string> = new Set()
    try { privadas = d.cuidado?.()?.privadas(act.carpeta) ?? privadas } catch {}
    return [200, {
      sesiones: store.sesiones(act.carpeta, agente).filter((s) => ids.has(s.agente) && !privadas.has(s.sid)).map((s) => ({
        // el título que le puso el modelo al tema de «Hablar» (tema-charla.ts), si tiene; si no, lo que la empezó: lo que
        // dijo el agente si la empezó él (un aviso, una pregunta), o lo primero que dijiste
        session: s.sid, agente: s.agente, titulo: TemaCharla.titulo(store, s.sid) ?? recortar(s.abreRol === 'a' && s.abre ? s.abre : s.primero, 400), ultimo: recortar(s.ultimo, 400), de: s.rol, ts: s.ts, n: s.n,
        // para Hablar como canal: cuándo empezó y su primer mensaje (de quien sea), que hace de mensaje del canal
        inicio: s.inicio ?? s.ts, abre: recortar(s.abre ?? s.primero, 600), abreDe: s.abreRol === 'u' ? 'u' : 'a',
        // la que empezó contestándole a una entrega: cuál (entregaDeCharla)
        ...entregaCampo(s.sid),
      })),
    }]
  }

  /** Las charlas que están trabajando ahora (un turno en vivo o una corrida en marcha o esperando permiso): no se borran. */
  function trabajando(carpeta: string): Set<string> {
    const r = new Set([...vivos.values()].map((v) => v.sid))
    if (store.db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ejecuciones'").length > 0) {
      for (const f of store.db.query("SELECT sid FROM ejecuciones WHERE oficina=? AND sid<>'' AND estado IN ('corriendo','esperando_permiso')", [carpeta])) r.add(txt(f.sid))
    }
    return r
  }

  /** La charla `sidRaw` de la oficina activa, si se puede borrar ahora. */
  function charlaABorrar(sidRaw: string): { sid: string } | Resp {
    const act = oficinas.requerirActiva()
    if (!uuidValido(sidRaw)) return invalido
    const sid = sidRaw.toLowerCase()
    if (!borrador.existe(act.carpeta, sid)) return [404, { error: 'Esa charla ya no está.' }]
    if (trabajando(act.carpeta).has(sid)) return [409, { error: 'Esa charla está trabajando ahora: esperá a que termine para borrarla.' }]
    return { sid }
  }

  /** `GET /api/sesiones/<sid>/borrar`: qué se borraría (`{mensajes, entregas, archivos, adjuntos, adjuntosDeTareas, tareas, tocados}`; ver PlanBorrado). */
  function planBorrar(sidRaw: string): Resp {
    const c = charlaABorrar(sidRaw)
    if (Array.isArray(c)) return c
    const act = oficinas.requerirActiva()
    return [200, borrador.plan(act.carpeta, act.oficina, c.sid)]
  }

  /** `DELETE /api/sesiones/<sid>?tareas=1&entregas=0`: borra la charla y lo que dejó; con `tareas=1`, también las tareas que
   *  creó; con `entregas=0`, sus entregas (y sus archivos) quedan. */
  function borrarCharla(sidRaw: string, q: Record<string, string>): Resp {
    const c = charlaABorrar(sidRaw)
    if (Array.isArray(c)) return c
    const act = oficinas.requerirActiva()
    const r = borrador.borrar(act.carpeta, act.oficina, c.sid, {
      tareas: q.tareas === '1',
      entregas: q.entregas !== '0',
      quitarTareas: (ids) => { oficinas.modificar((o) => { o.tareas = (o.tareas ?? []).filter((t) => !ids.includes(t.id)) }) },
    })
    log.info(`charla borrada sid=${c.sid.slice(0, 8)} mensajes=${r.mensajes} entregas=${r.entregas.length} archivos=${r.archivos.length} tareas=${r.tareas.length}`)
    return [200, { ok: true, ...r }]
  }

  /** Las charlas viejas que «Limpiar charlas viejas» se llevaría: sin mensajes hace más de `dias` días (de `agente`, o de
   *  todos), salvo las que trabajan ahora o tienen algo que espera a la persona (esas se cuentan aparte). */
  function viejas(dias: unknown, agente: unknown): { sids: { sid: string; agente: string; n: number }[]; esperan: number; trabajan: number } | Resp {
    const act = oficinas.requerirActiva()
    const dd = typeof dias === 'string' ? Number(dias) : dias
    if (typeof dd !== 'number' || !Number.isInteger(dd) || dd < 1 || dd > 3650) return invalido
    if (agente !== undefined && (typeof agente !== 'string' || !act.oficina.agentes.some((a) => a.id === agente))) return invalido
    const ids = new Set(act.oficina.agentes.map((a) => a.id))
    const todas = store.sesionesAntesDe(act.carpeta, Date.now() / 1000 - dd * 86400, agente as string | undefined).filter((s) => ids.has(s.agente))
    const esperanEn = d.charla?.()?.charlasQueEsperan?.(act.carpeta) ?? new Set<string>()
    const corren = trabajando(act.carpeta)
    const esperan = todas.filter((s) => esperanEn.has(s.sid)).length
    const trabajan = todas.filter((s) => !esperanEn.has(s.sid) && corren.has(s.sid)).length
    return { sids: todas.filter((s) => !esperanEn.has(s.sid) && !corren.has(s.sid)), esperan, trabajan }
  }

  /** `GET /api/sesiones/viejas?dias=&agent=`: qué se llevaría limpiar (`{charlas, mensajes, entregas, porAgente, esperan, trabajan}`). */
  function planViejas(q: Record<string, string>): Resp {
    const v = viejas(q.dias, q.agent)
    if (Array.isArray(v)) return v
    const act = oficinas.requerirActiva()
    const porAgente: Record<string, number> = {}
    let mensajes = 0, entregas = 0
    for (const s of v.sids) {
      porAgente[s.agente] = (porAgente[s.agente] ?? 0) + 1
      mensajes += s.n
      entregas += borrador.plan(act.carpeta, act.oficina, s.sid).entregas.length
    }
    return [200, { charlas: v.sids.length, mensajes, entregas, porAgente, esperan: v.esperan, trabajan: v.trabajan }]
  }

  /** `POST /api/sesiones/limpiar` `{dias, agent?, entregas?}`: borra las charlas viejas como «Borrar charla», una por una.
   *  Las tareas que salieron de ellas quedan siempre; sus entregas también, salvo `entregas: true`. */
  function limpiar(body?: Buffer): Resp {
    let b: unknown
    try { b = body ? JSON.parse(body.toString('utf8')) : undefined } catch { b = undefined }
    if (!esObjeto(b) || (b.entregas !== undefined && typeof b.entregas !== 'boolean')) return invalido
    const v = viejas(b.dias, b.agent)
    if (Array.isArray(v)) return v
    const act = oficinas.requerirActiva()
    const borradas: string[] = []
    let mensajes = 0, entregas = 0, archivos = 0
    for (const s of v.sids) {
      try {
        const r = borrador.borrar(act.carpeta, act.oficina, s.sid, { tareas: false, entregas: b.entregas === true })
        borradas.push(s.sid)
        mensajes += r.mensajes; entregas += r.entregas.length; archivos += r.archivos.length + r.adjuntos.length
      } catch (e) {
        log.warn(`limpiar: no se pudo borrar sid=${s.sid.slice(0, 8)}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    log.info(`charlas viejas borradas=${borradas.length} dias=${String(b.dias)} agente=${typeof b.agent === 'string' ? b.agent : 'todos'} mensajes=${mensajes} entregas=${entregas}`)
    return [200, { ok: true, charlas: borradas.length, sesiones: borradas, mensajes, entregas, archivos, esperan: v.esperan, trabajan: v.trabajan }]
  }

  async function chat(body?: Buffer): Promise<Resp> {
    const act = oficinas.requerirActiva()
    if (!body) return invalido
    // con archivos adjuntos el cuerpo puede ser grande (base64); sin ellos, el tope de siempre
    if (body.length > Adjuntos.maxBody) return [413, { error: 'pedido demasiado grande' }]
    let b: unknown
    try {
      b = JSON.parse(body.toString('utf8'))
    } catch {
      b = undefined
    }
    if (body.length > maxBody && (!esObjeto(b) || b.archivos === undefined)) return [413, { error: 'pedido demasiado grande' }]
    if (!esObjeto(b) || typeof b.agent !== 'string' || typeof b.message !== 'string' || typeof b.session !== 'string') return invalido
    let adjuntos: Adjunto[]
    try {
      adjuntos = Adjuntos.leer(b.archivos)
    } catch (e) {
      if (e instanceof ErrorAPI) return [e.status, { error: e.mensaje }]
      throw e
    }
    const agente = b.agent
    const escrito = b.message.trim()
    // solo archivos, sin texto: se los pasa igual
    const msg = escrito === '' && adjuntos.length > 0 ? 'Te paso estos archivos.' : escrito
    const def = act.oficina.agentes.find((a) => a.id === agente)
    if (!def || msg === '' || largo(msg) > maxMensaje || !uuidValido(b.session)) return invalido
    const sid = b.session.toLowerCase()
    // modelo y esfuerzo elegidos en la charla (pisan los del agente solo en este mensaje)
    let eleccion: EleccionCharla
    try {
      eleccion = eleccionCharla(b)
    } catch (e) {
      if (e instanceof ErrorAPI) return [e.status, { error: e.mensaje }]
      throw e
    }

    try {
      // el motor elegido (con OpenCode no hace falta tener Claude Code)
      motor.verificar(act.carpeta)
    } catch (e) {
      if (e instanceof ClaudeError) {
        log.error(`chat agente=${agente} tipo=${e.tipo}`)
        return [500, { error: e.mensaje }]
      }
      return [500, { error: 'error interno' }]
    }

    const dueno = store.agenteDe(sid)
    if (dueno !== undefined && dueno !== agente) return invalido
    const of = store.oficinaDe(sid)
    if (of !== undefined && of !== act.carpeta) return invalido
    // los adjuntos se guardan en la oficina y el agente recibe sus rutas al final del mensaje
    let mensaje: string
    try {
      mensaje = msg + Adjuntos.texto(Adjuntos.guardar(act, `chat/${agente}`, adjuntos))
    } catch (e) {
      if (e instanceof ErrorAPI) return [e.status, { error: e.mensaje }]
      throw e
    }
    const t0 = Date.now()
    const carpeta = act.carpeta
    const caja = new CajaCosto()
    const escritos = new CajaArchivos()
    const enVivo = new CajaVivo()
    const uso = new CajaContexto()
    const cancelacion = new Cancelacion()
    const ctx = contexto(act, def, { dirsExtra: config.oficinaDirsExtra, catalogo: d.catalogo?.(), config })
    // consultas a colegas: el token vive lo que dura este chat. Si el servidor MCP no arrancó, el chat sale igual.
    const mcp = d.mcp?.()
    const mcpUrl = mcp ? await mcp.url() : undefined
    if (mcpUrl !== undefined) ctx.mcpUrl = mcpUrl
    // la persona está en el chat: lo que el agente no tiene permitido se le pregunta (tarjeta en la oficina)
    ctx.preguntar = true
    aplicarEleccion(ctx, eleccion)
    // pasar trabajo a un colega y preguntarle a la persona: instrucciones como mensaje de sistema, con las demás
    const ganchos = d.charla?.()
    // modo conversación (`voz: true`): lo que escriba se lee en voz alta mientras trabaja; desde el charm (`charm: true`): el aviso, y las reglas de la oficina dicen cómo
    // una charla que empezó contestándole a una entrega (`entrega`, en su primer mensaje): queda atada a ella y, en cada
    // mensaje, el agente sabe de qué entrega se habla; su título es «Sobre «…»» (lienzo «Una sola puerta»)
    const sobre = entregaDeCharla(act.carpeta, agente, sid, dueno === undefined ? b.entrega : undefined)
    const extra = [ganchos?.instrucciones(act.oficina, def, act.carpeta, sid), sobre, instruccionSugerencias, b.voz === true ? instruccionVoz : '', b.charm === true ? instruccionCharm + '\n\n' + instruccionTemporizador : '', b.simple === true && b.charm !== true ? [instruccionSimple, d.cuidado?.()?.instruccion(act.carpeta) ?? ''].filter((x) => x).join(' ') : ''].filter((x) => x).join('\n\n')
    if (extra) ctx.instrucciones = ctx.instrucciones ? `${ctx.instrucciones}\n\n${extra}` : extra

    let resultado: Resp
    try {
      resultado = await motor.conCarrilDe(carpeta, agente, async (): Promise<Resp> => {
        vivos.set(claveVivo(carpeta, agente), { sid, caja: enVivo, cancelacion })
        const tokenMCP = mcpUrl !== undefined && mcp ? mcp.emitir({ oficina: carpeta, agente, sid, perfil: ctx.perfilMCP, interactivo: true }) : undefined
        try {
          store.asegurarSesion(sid, agente, carpeta)
          store.agregar(sid, 'u', mensaje)
          ganchos?.empezar(carpeta, agente, sid)
          const activa = store.estaActiva(sid)
          // el cartel: fijo arriba («Respondiéndote») y abajo lo que va haciendo en vivo (sin IA)
          let texto = await motor.actividad.seguir({ oficina: carpeta, agente, origen: 'chat', tarea: 'Respondiéndote', sid, vivo: enVivo, extra: caja.observador(escritos.observador(uso.observador(enVivo.observador()))) },
            // la fecha y la hora van delante de lo que lee el agente (no en lo guardado): así no las averigua con una herramienta
            async (obs) => (await motor.chat({ agente, mensaje: `${lineaAhora(new Date(), config.formatoHora)}\n\n${mensaje}`, sid, activa, carpeta, obs, ctx, tokenMCP, cancelacion })).texto)
          store.marcarActiva(sid)
          // la línea «[[siguiente: …]]» del final es para la pantalla: no se guarda con la respuesta ni va en los avisos
          // del charm, la línea «[[temporizador: …]]» tampoco: se la lleva el charm
          const tempo = b.charm === true ? separarTemporizador(texto) : { texto }
          texto = tempo.texto
          const sug = separarSugerencias(texto)
          texto = sug.texto
          // las citas ([wa:N] → el mensaje real) y lo que sumen otros módulos, antes de guardar y mostrar
          if (ganchos?.respuesta && texto !== '') texto = ganchos.respuesta(act.oficina, def, texto)
          const guardado = texto === '' ? '(sin respuesta)' : texto
          store.agregar(sid, 'a', guardado)
          recordarSugerencias(sid, store.cuentaMensajes(sid), sug.opciones)
          const av = avisos.crear({ oficina: carpeta, tipo: 'respuesta', agente, texto: TextoAviso.respuesta(guardado), ref: sid })
          if (av) avisos.emitir(av, def.nombre)
          // un chat que dejó archivos en archivos/entregables/ cuenta como entrega para revisar
          const archivos = ArchivosEntrega.enEntregables(ArchivosEntrega.relativos(escritos.valor, carpeta))
          const r: Obj = { reply: texto }
          if (sug.opciones.length > 0 && texto !== '') r.sugerencias = sug.opciones
          if (tempo.temporizador) { r.temporizador = tempo.temporizador; temporizadores.agregar(tempo.temporizador) }
          // cuánto ocupa ahora la charla (el chip de contexto); si claude no dijo la ventana, queda la que ya se sabía
          if (uso.valor) {
            try { store.fijarContexto(sid, uso.valor) } catch {}
            const c = store.contexto(sid)
            if (c) r.contexto = c
          }
          // los pasos (textos intermedios, herramientas y archivos) para mostrarlos plegados arriba de la respuesta; los
          // textos después de la última herramienta son la respuesta misma (reply), así que no se repiten
          const todos = enVivo.valor
          let fin = todos.length
          while (fin > 0 && todos[fin - 1]!.t === 'texto') fin--
          const pasos = todos.slice(0, fin).flatMap((p) => pasoJSON(p, carpeta, act.oficina) ?? [])
          if (pasos.length > 0) r.pasos = pasos
          if (archivos.length > 0) {
            const e = entregas.registrar({ oficina: carpeta, agente, nombre: def.nombre, origen: 'chat', ref: sid, titulo: TextoEntrega.titulo(msg),
              texto, sid, archivos, costo: caja.valor })
            if (e) r.entrega = String(e.id)
          }
          return [200, r]
        } catch (e) {
          if (e instanceof ClaudeError && e.tipo === 'cancelado') {
            // la persona lo cortó: queda dicho en la charla (sin error ni aviso) y lo que alcanzó a hacer, para mostrarlo
            try { store.agregar(sid, 'a', e.mensaje) } catch {}
            const todos = enVivo.valor
            let fin = todos.length
            while (fin > 0 && todos[fin - 1]!.t === 'texto') fin--
            const r: Obj = { cancelado: true, reply: e.mensaje }
            const pasos = todos.slice(0, fin).flatMap((p) => pasoJSON(p, carpeta, act.oficina) ?? [])
            if (pasos.length > 0) r.pasos = pasos
            return [200, r]
          }
          if (e instanceof ClaudeError) {
            try { store.agregar(sid, 'a', 'No pude responder: ' + e.mensaje, true) } catch {}
            const av = avisos.crear({ oficina: carpeta, tipo: 'error', agente, texto: 'No pudo responder: ' + e.mensaje, ref: sid })
            if (av) avisos.emitir(av, def.nombre)
            return [e.status, { error: e.mensaje }]
          }
          const t = 'No pude guardar la conversación.'
          try { store.agregar(sid, 'a', 'No pude responder: ' + t, true) } catch {}
          return [500, { error: t }]
        } finally {
          // lo que escribió en este turno (aunque lo hayan cortado): al borrar la charla se avisa que esos cambios quedan
          borrador.anotarEscritos(carpeta, sid, escritos.valor)
          ganchos?.terminar(carpeta, agente, sid)
          const k = claveVivo(carpeta, agente)
          if (vivos.get(k)?.caja === enVivo) vivos.delete(k)
          if (tokenMCP !== undefined) { mcp?.revocar(tokenMCP); mcp?.cancelarPermisos?.(tokenMCP) }
        }
      })
    } finally {
      store.registrarCosto({ oficina: carpeta, agente, origen: 'chat', ref: sid, costo: caja.valor, tokens: caja.tokens, modelo: ctx.modelo ?? ctx.modeloAgente })
    }
    log.info(`chat agente=${agente} sid=${sid.slice(0, 8)} estado=${resultado[0]} seg=${((Date.now() - t0) / 1000).toFixed(1)}`
      + (ctx.modelo !== undefined ? ` modelo=${ctx.modelo}` : '') + (ctx.esfuerzo !== undefined ? ` esfuerzo=${ctx.esfuerzo}` : '') + caja.tokensLog())
    return resultado
  }

  /** `POST /api/chat/contexto` `{agent, session, modelo?, esfuerzo?, …}` (lo mismo que se elige en la charla): el
   *  desglose de `/context` de esa charla → `{modelo, usados, ventana, grupos:{mensajes, herramientas, instrucciones,
   *  skills, otros}, libre, reserva}`. Corre claude con los argumentos del chat pero sin llamar a la API (~1 s). */
  async function desgloseContexto(body?: Buffer): Promise<Resp> {
    const act = oficinas.requerirActiva()
    const b = objeto(body)
    if (typeof b.agent !== 'string' || typeof b.session !== 'string' || !uuidValido(b.session)) return invalido
    const agente = b.agent
    const def = act.oficina.agentes.find((a) => a.id === agente)
    if (!def) return invalido
    const sid = b.session.toLowerCase()
    if (store.agenteDe(sid) !== agente || store.oficinaDe(sid) !== act.carpeta) return [404, { error: 'Esa charla no está.' }]
    if (!store.estaActiva(sid)) return [409, { error: 'La charla todavía no empezó.' }]
    let eleccion: EleccionCharla
    try {
      eleccion = eleccionCharla(b)
    } catch (e) {
      if (e instanceof ErrorAPI) return [e.status, { error: e.mensaje }]
      throw e
    }
    const carpeta = act.carpeta
    const ctx = contexto(act, def, { dirsExtra: config.oficinaDirsExtra, catalogo: d.catalogo?.(), config })
    const mcp = d.mcp?.()
    const mcpUrl = mcp ? await mcp.url() : undefined
    if (mcpUrl !== undefined) ctx.mcpUrl = mcpUrl
    ctx.preguntar = true
    aplicarEleccion(ctx, eleccion)
    if (!motor.contexto) return [501, { error: 'El motor de agentes de esta instalación no informa el contexto de las charlas.' }]
    const tokenMCP = mcpUrl !== undefined && mcp ? mcp.emitir({ oficina: carpeta, agente, sid, perfil: ctx.perfilMCP, interactivo: true }) : undefined
    try {
      const md = await motor.contexto({ agente, sid, carpeta, ctx, tokenMCP })
      const r = parsearContexto(md)
      if (!r) {
        log.warn(`contexto agente=${agente} sid=${sid.slice(0, 8)}: no se pudo leer el informe`)
        return [502, { error: 'Claude Code no devolvió el uso del contexto.' }]
      }
      return [200, r]
    } catch (e) {
      if (e instanceof ClaudeError) return [e.status, { error: e.mensaje }]
      throw e
    } finally {
      if (tokenMCP !== undefined) mcp?.revocar(tokenMCP)
    }
  }

  /** `POST /api/permisos/<id>` `{decision: una_vez|siempre|rechazar}`: responde un pedido de permiso de un chat o de una
   *  tarea que espera.
   *  «siempre» guarda las reglas del pedido en el agente (oficina.json) antes de dejarlo pasar. */
  function responderPermiso(id: string, body?: Buffer): Resp {
    const act = oficinas.requerirActiva()
    const b = objeto(body)
    const dec = typeof b.decision === 'string' && (decisionesPermiso as string[]).includes(b.decision) ? (b.decision as DecisionPermiso) : undefined
    if (dec === undefined) return [400, { error: '«decision» tiene que ser una_vez, siempre o rechazar.' }]
    const vivos = d.mcp?.()?.permisos
    const p = vivos?.pedido(act.carpeta, id.toLowerCase())
    if (!vivos || !p) {
      // ¿un pedido de una tarea que espera? (esos no vencen: la tarea retoma cuando se responden todos)
      const t = d.permisosTareas?.()?.responder(act.carpeta, id.toLowerCase(), dec)
      if (!t) return [404, { error: 'Ese pedido de permiso ya no está (venció o el chat terminó).' }]
      const r: Obj = { ok: true }
      if (t.reglas) r.reglas = t.reglas
      if (t.retoma) r.retoma = true
      return [200, r]
    }
    let reglas: string[] | undefined
    if (dec === 'siempre') {
      if (p.reglas.length === 0) return [400, { error: 'Esto solo se puede permitir una vez.' }]
      if (!vivos.guardarPropio(act.carpeta, p.id)) reglas = oficinas.agregarReglas(p.agente, p.reglas)
    }
    if (!vivos.responder(act.carpeta, p.id, dec)) return [404, { error: 'Ese pedido de permiso ya no está (venció o el chat terminó).' }]
    log.info(`permiso agente=${p.agente} herramienta=${p.herramienta} respuesta=${dec}`)
    const r: Obj = { ok: true }
    if (reglas) r.reglas = reglas
    return [200, r]
  }

  return async ({ method, partes, query, body }) => {
    const [, seccion, a2] = partes
    const n = partes.length
    if (seccion === 'historial' && n === 2) return method === 'GET' ? historial(query) : no405
    if (seccion === 'sesiones' && n === 2) return method === 'GET' ? sesiones(query) : no405
    if (seccion === 'sesiones' && n === 3 && a2 === 'viejas') return method === 'GET' ? planViejas(query) : no405
    if (seccion === 'sesiones' && n === 3 && a2 === 'limpiar') return method === 'POST' ? limpiar(body) : no405
    if (seccion === 'sesiones' && n === 3) return method === 'DELETE' ? borrarCharla(a2!, query) : no405
    if (seccion === 'sesiones' && n === 4 && partes[3] === 'borrar') return method === 'GET' ? planBorrar(a2!) : no405
    if (seccion === 'chat' && n === 2) return method === 'POST' ? chat(body) : no405
    if (seccion === 'chat' && n === 3 && a2 === 'vivo') return method === 'GET' ? vivo(query) : no405
    if (seccion === 'chat' && n === 3 && a2 === 'cancelar') return method === 'POST' ? cancelar(body) : no405
    if (seccion === 'chat' && n === 3 && a2 === 'contexto') return method === 'POST' ? desgloseContexto(body) : no405
    if (seccion === 'actividad' && n === 2) {
      if (method !== 'GET') return no405
      const act = oficinas.activa()
      // los trabajos de fondo viajan aunque no haya oficina (la mudanza se trae desde la pantalla de inicio)
      const trabajos = d.trabajos?.json() ?? []
      if (!act) return [200, { agentes: {}, version: 0, avisos: [], entregasSinRevisar: 0, corridas: [], creadorVersion: 0, permisos: [], trabajos }]
      const r = runner.actividad.json(act.carpeta)
      r.trabajos = trabajos
      r.avisos = avisos.pendientes(act.carpeta).map(avisoJSON)
      r.entregasSinRevisar = entregas.sinRevisar(act.carpeta)
      const clase = entregas.porClase(act.carpeta)
      r.entregasPiden = clase.piden
      r.entregasParaLeer = clase.paraLeer
      r.corridas = d.corridas?.(act.carpeta) ?? []
      r.creadorVersion = d.creadorVersion?.(act.carpeta) ?? 0
      r.teEsperan = d.charla?.()?.teEsperan(act.carpeta) ?? 0
      r.permisos = [...(d.mcp?.()?.permisos?.pendientes(act.carpeta) ?? []).map(pedidoJSON), ...(d.permisosTareas?.()?.pendientes(act.carpeta) ?? [])]
      return [200, r]
    }
    if (seccion === 'skills' && n === 2) {
      if (method !== 'GET') return no405
      // `GET /api/skills?actualizar=1` → {skills, mcp}: las skills instaladas (las que vio la última corrida); sin datos o con actualizar,
      // corre un claude mínimo para averiguarlas
      const act = oficinas.activa()
      let lista = runner.skills.lista
      if (lista === undefined || query.actualizar === '1') {
        try { lista = await runner.sondearSkills(act?.carpeta) } catch (e) {
          if (e instanceof ClaudeError) return [e.status, { error: e.mensaje }]
          throw e
        }
      }
      // los servidores MCP de Claude Code salen del mismo sondeo (y de cualquier corrida sin --strict-mcp-config)
      // las skills propias de los agentes (skills-propias.ts) no se eligen acá: van solas con su agente
      const propias = new Set(act ? SkillsPropias.listar(act.carpeta).map((x) => x.nombre) : [])
      return [200, { skills: (lista ?? []).filter((x) => !propias.has(x)), mcp: runner.mcpLocales.lista ?? [] }]
    }
    if (seccion === 'permisos' && n === 3) return method === 'POST' ? responderPermiso(a2!, body) : no405
    if (seccion === 'avisos' && n === 2) {
      if (method !== 'GET') return no405
      const act = oficinas.requerirActiva()
      return [200, { avisos: avisos.pendientes(act.carpeta).map(avisoJSON) }]
    }
    if (seccion === 'avisos' && n === 3 && a2 === 'visto') {
      if (method !== 'POST') return no405
      const act = oficinas.requerirActiva()
      const b = objeto(body)
      const id = typeof b.id === 'string' ? b.id : undefined
      const agente = b.todos === true ? undefined : typeof b.agente === 'string' ? b.agente : undefined
      // las respuestas que se dan por leídas: sus entregas de charla (archivos que dejó el chat) quedan revisadas, porque se
      // ven en la charla y no en la Bandeja (entregas.ts EntregaClase)
      const leidas = new Set(avisos.pendientes(act.carpeta)
        .filter((a) => a.tipo === 'respuesta' && (id !== undefined ? a.id === id : agente === undefined || a.agente === agente))
        .map((a) => a.ref))
      const n2 = avisos.vistos(act.carpeta, { id, agente })
      if (leidas.size > 0) {
        for (const e of entregas.lista(act.carpeta, { estado: 'sin_revisar', origen: 'chat', limite: 200 })) {
          if (leidas.has(e.sid) || leidas.has(e.ref)) entregas.marcar(act.carpeta, e.id, 'revisada')
        }
      }
      return [200, { vistos: n2 }]
    }
    if (seccion === 'costos' && n === 2) {
      if (method !== 'GET') return no405
      const act = oficinas.requerirActiva()
      const desde = Number(query.desde)
      const t = tasasEnUso(store, config.puntosPorUsd)
      return [200, { ...store.costos(act.carpeta, Number.isFinite(desde) ? desde : 0, t.de), tasas: t.general }]
    }
    /** `GET /api/costos/detalle?desde=&agente=&origen=`: en qué se fue lo gastado por un agente (o en un tipo de trabajo):
     *  por tipo, por modelo y los trabajos que más gastaron, cada uno con un título legible. */
    if (seccion === 'costos' && n === 3 && a2 === 'detalle') {
      if (method !== 'GET') return no405
      const act = oficinas.requerirActiva()
      const desde = Number(query.desde)
      const filtro = { ...(query.agente !== undefined ? { agente: query.agente } : {}), ...(query.origen !== undefined ? { origen: query.origen } : {}) }
      const t = tasasEnUso(store, config.puntosPorUsd)
      const r = store.costosDetalle(act.carpeta, Number.isFinite(desde) ? desde : 0, filtro, 15, t.de)
      const tareas = act.oficina.tareas ?? []
      const trabajos = r.trabajos.map((t) => {
        const tarea = tareas.find((x) => x.id === t.ref)
        const titulo = tarea ? tarea.nombre : store.tituloDeRef(act.carpeta, t.ref)
        return { ...t, ...(titulo !== undefined ? { titulo: recortarTitulo(titulo) } : {}) }
      })
      return [200, { ...r, trabajos, tasas: t.general }]
    }
    return null
  }
}
