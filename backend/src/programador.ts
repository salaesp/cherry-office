// Programador de tareas (Programador.swift) y rutas /api/tareas* (TareasRouter.swift).
//
// Cada 30 s mira las tareas de la oficina activa y corre las que tocan, cada una como un chat del agente (carril, permisos
// y costo normales) en una sesión nueva. El estado vive en SQLite (`ejecuciones`). También corre los «encargos» (pendientes
// de reunión, pasos de flujo, acciones, coordinador, parte) y los «pedir cambios» de las entregas.
import { randomUUID } from 'node:crypto'
import { Adjuntos, type Adjunto } from './adjuntos.js'
import { aplicarEleccion, eleccionCharla } from './agentes.js'
import { ClaudeError } from './claude-runner.js'
import { tocaDatos } from './datos-vedados.js'
import { ErrorAPI } from './errores.js'
import { ArchivosEntrega, iso, type Entrega } from './entregas.js'
import { esObjeto, objeto, type Obj } from './json.js'
import type { AgenteDef, Oficina } from './oficina.js'
import type { OficinaActiva } from './oficinas.js'
import { contexto, reglaPlan } from './permisos.js'
import {
  PermisosTareasDB, mensajeContinuar, pedidoTareaJSON, pedidosDe, reglasUnaVez, type EsperaPermiso, type PedidoTarea,
} from './permisos-tareas.js'
import type { PedidoPor } from './mcp-protocolo.js'
import type { DecisionPermiso } from './permisos-vivos.js'
import type { Denegacion } from './claude-runner.js'
import type { ProgramadorEntregas } from './rutas-entregas.js'
import { atrapar, no404, no405, type Query, type Resp, type SubRouter } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { num, txt, type Fila, type SQLiteDB } from './sqlite.js'
import { CajaArchivos, CajaCosto } from './stream.js'
import {
  Programacion, ValidarTareas, esUnica, esEspera, esDeUnaVez, sigueEsperando, vigiaEfectivo, cadaEspera, finEspera, consignaVigia, esquemaVigia, leerVigia, sistemaLlegada, secretariaActiva, esperaRepetida, hastaEnDias, type EsperaTarea, type VigiaEspera, esquemaAviso, hayQueAvisar, leerAviso, esquemaConfirmacion, leerConfirmacion, reglaConfirmacion, esPorHoras, reglaPorHoras, type IATarea, fechaInicio, mensajeTarea, reglaSinNovedades, tareaJSON, zonaDelSistema, type OrigenTarea, type TareaProgramada,
} from './tareas.js'
import { Slug, Validar, largo, prefijo } from './validar.js'

// MARK: - ejecución (una corrida de una tarea)

/** Lo que entregó la ejecución anterior de una tarea repetida, recortado, para las instrucciones de la siguiente. */
export const maxVezAnterior = 1500
export function vezAnterior(e: Ejecucion): string {
  const cuando = new Date((e.fin ?? e.inicio) * 1000).toISOString().slice(0, 16).replace('T', ' ')
  const r = e.resultado.trim()
  return `# La vez anterior\nEsta tarea ya corrió (${cuando} UTC) y respondiste esto${largo(r) > maxVezAnterior ? ' (recortado)' : ''}. Usalo para seguir desde ahí y no repetir; no hace falta rehacer lo que ya estaba:\n${prefijo(r, maxVezAnterior)}`
}

export type Ejecucion = {
  id: number
  oficina: string
  tarea: string
  agente: string
  /** Horario programado que se cumple (epoch en segundos). En una corrida manual es el instante de inicio. */
  programada: number
  inicio: number
  fin?: number
  /** corriendo | esperando_permiso | ok | error */
  estado: string
  /** Sesión de chat donde quedó el pedido y la respuesta. */
  sid: string
  /** Respuesta del agente, recortada. */
  resultado: string
  error?: string
  costo?: number
  /** «Probar ahora»: no cuenta como la corrida programada de ese día. */
  manual: boolean
  /** Lo que marcó el agente en su respuesta estructurada (`novedades || pendientes`); undefined = no lo dijo (corridas
   *  viejas, encargos, flujos, otro motor): se avisa como siempre. */
  avisar?: boolean
}

/** Una tarea común que corrió sola, salió bien y marcó que no hay novedades ni pendientes: no deja entrega ni notifica. */
function terminoSinNovedades(e: Ejecucion, ok: boolean, avisar: boolean | undefined): boolean {
  return ok && !e.manual && Programador.esComun(e.tarea) && avisar === false
}

/** Una corrida en corto, para las listas (las últimas de cada tarea): cómo salió, cuándo, su charla y el comienzo de lo que
 *  respondió (o del error). */
export function ejecucionCorta(e: Ejecucion): Obj {
  const txt = (e.estado === 'error' ? (e.error ?? '') : e.resultado).replace(/[*#`|>_]/g, '').replace(/\s+/g, ' ').trim()
  return { id: e.id, estado: e.estado, inicio: iso(e.inicio), sid: e.sid, manual: e.manual, resumen: largo(txt) > 140 ? Array.from(txt).slice(0, 140).join('') + '…' : txt }
}

export function ejecucionJSON(e: Ejecucion): Obj {
  return {
    id: e.id, tarea: e.tarea, agente: e.agente, programada: iso(e.programada), inicio: iso(e.inicio), estado: e.estado, sid: e.sid,
    resultado: e.resultado, manual: e.manual, fin: e.fin === undefined ? null : iso(e.fin), error: e.error ?? null, costo: e.costo ?? null,
    sinNovedades: terminoSinNovedades(e, e.estado === 'ok', e.avisar), avisar: e.avisar ?? null,
  }
}

// MARK: - SQLite (tabla `ejecuciones`, con clave de oficina)

export const maxResultado = 2000
const columnas = 'id,oficina,tarea,agente,programada,inicio,fin,estado,sid,resultado,error,costo,manual,avisar'

function deFila(f: Fila): Ejecucion {
  const e: Ejecucion = {
    id: num(f.id), oficina: txt(f.oficina), tarea: txt(f.tarea), agente: txt(f.agente), programada: num(f.programada), inicio: num(f.inicio),
    estado: txt(f.estado), sid: txt(f.sid), resultado: txt(f.resultado), manual: num(f.manual) !== 0,
  }
  if (f.fin !== null && f.fin !== undefined) e.fin = num(f.fin)
  if (f.error !== null && f.error !== undefined) e.error = txt(f.error)
  if (f.costo !== null && f.costo !== undefined) e.costo = num(f.costo)
  if (f.avisar !== null && f.avisar !== undefined) e.avisar = num(f.avisar) !== 0
  return e
}

/** Acceso a la tabla `ejecuciones` (extensión de Store en Swift). */
export class Ejecuciones {
  constructor(private readonly db: SQLiteDB) {}

  /** Crea la tabla si falta y pasa a `error` las ejecuciones que quedaron «corriendo» (la app se cerró en el medio). */
  preparar() {
    this.db.exec(`
    CREATE TABLE IF NOT EXISTS ejecuciones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        oficina TEXT NOT NULL,
        tarea TEXT NOT NULL,
        agente TEXT NOT NULL,
        programada REAL NOT NULL,
        inicio REAL NOT NULL,
        fin REAL,
        estado TEXT NOT NULL,
        sid TEXT NOT NULL DEFAULT '',
        resultado TEXT NOT NULL DEFAULT '',
        error TEXT,
        costo REAL,
        manual INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS ejecuciones_tarea ON ejecuciones(oficina, tarea, id);
    CREATE INDEX IF NOT EXISTS ejecuciones_sid ON ejecuciones(sid);
    `)
    // avisar llegó después: las bases viejas no la tienen
    if (!this.db.query("SELECT name FROM pragma_table_info('ejecuciones')").some((f) => txt(f.name) === 'avisar')) {
      this.db.exec('ALTER TABLE ejecuciones ADD COLUMN avisar INTEGER')
    }
    this.db.run("UPDATE ejecuciones SET estado='error', error=?, fin=? WHERE estado='corriendo'",
      ['Interrumpida: la app se cerró mientras corría.', Date.now() / 1000])
  }

  nueva(p: { oficina: string; tarea: string; agente: string; programada: number; inicio: number; sid: string; manual: boolean }): number {
    this.db.run("INSERT INTO ejecuciones(oficina,tarea,agente,programada,inicio,estado,sid,manual) VALUES(?,?,?,?,?,'corriendo',?,?)",
      [p.oficina, p.tarea, p.agente, p.programada, p.inicio, p.sid, p.manual ? 1 : 0])
    return num(this.db.query('SELECT last_insert_rowid() AS id')[0]?.id)
  }

  terminar(id: number, estado: string, resultado: string, error: string | undefined, costo: number | undefined, avisar?: boolean) {
    this.db.run('UPDATE ejecuciones SET estado=?, fin=?, resultado=?, error=?, costo=?, avisar=? WHERE id=?',
      [estado, Date.now() / 1000, prefijo(resultado, maxResultado), error ?? null, costo ?? null, avisar === undefined ? null : avisar ? 1 : 0, id])
  }

  /** La corrida se frenó esperando permisos: guarda lo que respondió hasta ahora y el costo acumulado. */
  esperando(id: number, resultado: string, costo: number) {
    this.db.run("UPDATE ejecuciones SET estado='esperando_permiso', fin=NULL, resultado=?, error=NULL, costo=? WHERE id=?",
      [prefijo(resultado, maxResultado), costo, id])
  }

  /** Retoma una corrida que esperaba permisos. */
  reanudar(id: number) { this.db.run("UPDATE ejecuciones SET estado='corriendo' WHERE id=?", [id]) }

  una(id: number): Ejecucion | undefined {
    try {
      const f = this.db.query(`SELECT ${columnas} FROM ejecuciones WHERE id=?`, [id])[0]
      return f ? deFila(f) : undefined
    } catch {
      return undefined
    }
  }

  /** Últimas `limite` ejecuciones de una tarea, de la más nueva a la más vieja. */
  lista(oficina: string, tarea: string, limite = 20): Ejecucion[] {
    try {
      return this.db.query(`SELECT ${columnas} FROM ejecuciones WHERE oficina=? AND tarea=? ORDER BY id DESC LIMIT ?`, [oficina, tarea, limite]).map(deFila)
    } catch {
      return []
    }
  }

  /** Últimas `limite` ejecuciones de las tareas cuyo id empieza con `prefijo` (p. ej. los reportes de la secretaría). */
  listaPrefijo(oficina: string, prefijo: string, limite = 20): Ejecucion[] {
    try {
      return this.db.query(`SELECT ${columnas} FROM ejecuciones WHERE oficina=? AND substr(tarea,1,?)=? ORDER BY id DESC LIMIT ?`, [oficina, prefijo.length, prefijo, limite]).map(deFila)
    } catch {
      return []
    }
  }

  ultima(oficina: string, tarea: string): Ejecucion | undefined { return this.lista(oficina, tarea, 1)[0] }

  /** Cuántas veces corrió la tarea. */
  cuenta(oficina: string, tarea: string): number {
    try {
      return num(this.db.query('SELECT COUNT(*) AS n FROM ejecuciones WHERE oficina=? AND tarea=?', [oficina, tarea])[0]?.n)
    } catch {
      return 0
    }
  }

  /** La corrida que usa (o usó) esa sesión. */
  porSid(sid: string): Ejecucion | undefined {
    if (sid === '') return undefined
    try {
      const f = this.db.query(`SELECT ${columnas} FROM ejecuciones WHERE sid=? ORDER BY id DESC LIMIT 1`, [sid])[0]
      return f ? deFila(f) : undefined
    } catch {
      return undefined
    }
  }

  /** Última corrida programada (no manual) de la tarea, en cualquier estado: con ella no se repite la misma programada. */
  ultimaProgramada(oficina: string, tarea: string): number | undefined {
    try {
      const v = this.db.query('SELECT MAX(programada) AS m FROM ejecuciones WHERE oficina=? AND tarea=? AND manual=0', [oficina, tarea])[0]?.m
      return v === null || v === undefined ? undefined : num(v)
    } catch {
      return undefined
    }
  }

  /** Última corrida programada (no manual) que arrancó desde `inicio` (epoch): para una tarea única, la que ya tuvo desde
   *  su último cambio de horario. */
  ultimaProgramadaDesde(oficina: string, tarea: string, inicio: number): number | undefined {
    try {
      const v = this.db.query('SELECT MAX(programada) AS m FROM ejecuciones WHERE oficina=? AND tarea=? AND manual=0 AND inicio>=?', [oficina, tarea, inicio])[0]?.m
      return v === null || v === undefined ? undefined : num(v)
    } catch {
      return undefined
    }
  }

  borrar(oficina: string, tarea: string) {
    this.db.run('DELETE FROM ejecuciones WHERE oficina=? AND tarea=?', [oficina, tarea])
  }
}

// MARK: - programador

export type GanchoTerminar = (e: Ejecucion) => Promise<void> | void
export type GanchoEntregar = (e: Entrega, ej: Ejecucion | undefined) => Promise<void> | void

/** Qué retoma `Programador.retomar`: la sesión, el pedido que se le suma, y cómo se llama lo que sale. */
export type ParamsRetomar = {
  sid: string
  /** Mensaje que se le manda al agente. */
  pedido: string
  /** cambios | espera */
  origen: string
  actividad: string
  titulo: string
  /** Ref de la entrega nueva. */
  ref: string
  /** Clave de reserva (evita dos retomadas a la vez de lo mismo). */
  clave: string
}

export type OpcionesProgramador = {
  /** Reloj inyectable (tests). */
  reloj?: () => Date
  /** Zona del sistema (id IANA). */
  sistema?: string
}

export class Programador implements ProgramadorEntregas {
  /** Cada cuánto revisa las tareas (HQ_PROGRAMADOR_INTERVALO en segundos, para pruebas). */
  static readonly intervaloPorDefecto = 30
  /** Las corridas únicas que salen de un pendiente de reunión («Hacelo ahora») usan `encargo:<reunión>:<n>` como tarea. */
  static readonly prefijoEncargo = 'encargo:'
  static readonly prefijoFlujo = 'flujo:'
  static readonly prefijoAccion = 'accion:'
  /** La persona marcó hecha una tarea de Google Tasks en su agenda: la secretaría la completa (agenda.ts), `agenda-hecha:<id>`. */
  static readonly prefijoTareaHecha = 'agenda-hecha:'
  static readonly prefijoCoordinador = 'coord:'
  static readonly prefijoParte = 'parte:'
  static readonly prefijoPedido = 'pedido:'
  static readonly prefijoEspera = 'espera:'
  static readonly prefijoSecretaria = 'secretaria:'
  /** ¿Es la corrida de un reporte de la secretaría (`secretaria:r<n>`)? Puede dejarle una pregunta a la persona sin dejar de entregar. */
  static esReporteSecretaria(tarea: string): boolean { return /^secretaria:r\d+$/.test(tarea) }
  /** Una tanda de la importación de notas a la memoria de la secretaría: `secretaria-importar:<importación>:<tanda>`. */
  static readonly prefijoImportar = 'secretaria-importar:'
  /** La pasada diaria que ordena la memoria de la secretaría (secretaria-orden.ts): `secretaria-orden:<orden>`. */
  static readonly prefijoOrden = 'secretaria-orden:'
  /** «Averiguar más» sobre una persona de la secretaría (secretaria-averiguar.ts): `secretaria-averiguar:<n>`. */
  static readonly prefijoAveriguar = 'secretaria-averiguar:'
  /** Algo que un agente le pasó a un colega desde una charla (o el coordinador en una corrida): `delegar:<tarjeta>` (delegar.ts). */
  static readonly prefijoDelegar = 'delegar:'
  /** Una delegación con fecha («mañana a las 9»): queda como tarea programada `delegar-<tarjeta>` (delegar.ts). */
  static readonly prefijoDelegarProgramada = 'delegar-'
  /** Cada revisión del agente de una tarea que espera algo: `vigia:<tarea>` (sin entrega; si pasó, arranca la tarea). */
  static readonly prefijoVigia = 'vigia:'

  /** ¿La conversación de esta corrida es una charla? Las delegaciones entre agentes sí (se listan en las charlas del que
   *  la recibe); el resto (tareas, encargos, flujos, la secretaría…) no. */
  /** Quién pidió el trabajo de una corrida, por el id de su tarea (lo ve el juez): una delegación que la persona pidió en
   *  una charla (ahora o programada) es `persona`; lo demás (tareas programadas, flujos, pedidos entre colegas, el
   *  coordinador sin la persona) es `automatico`. */
  pedidoDe(oficina: string, tarea: string): PedidoPor {
    const pre = tarea.startsWith(Programador.prefijoDelegar) ? Programador.prefijoDelegar
      : tarea.startsWith(Programador.prefijoDelegarProgramada) ? Programador.prefijoDelegarProgramada : undefined
    if (pre === undefined) return 'automatico'
    const id = Number(tarea.slice(pre.length))
    const d = this.s.huecos.delegaciones as { store: { una(id: number): { oficina: string; datos: Obj } | undefined } } | undefined
    const t = Number.isInteger(id) && id > 0 ? d?.store.una(id) : undefined
    return t && t.oficina === oficina && t.datos.sinPersona !== true ? 'persona' : 'automatico'
  }

  static esCharla(id: string): boolean {
    return id.startsWith(Programador.prefijoDelegar) || id.startsWith(Programador.prefijoDelegarProgramada)
  }

  readonly ejecuciones: Ejecuciones
  /** Pedidos de permiso de las corridas que esperan a la persona (permisos-tareas.ts). */
  readonly permisos: PermisosTareasDB
  private readonly sistemaFijo?: string
  /** La zona del sistema en este momento (cambia si la persona elige otra en Ajustes › Fecha y hora). */
  get sistema(): string { return this.sistemaFijo ?? zonaDelSistema() }
  private reloj: () => Date
  private readonly intervalo: number
  private readonly automatico: boolean
  private readonly ganchosTerminar: GanchoTerminar[] = []
  private readonly ganchosEntregar: GanchoEntregar[] = []
  /** Deciden si la entrega de una corrida va sin notificación (p. ej. una revisión de la secretaría sin novedades). */
  private readonly silenciadores: ((tarea: string, texto: string) => boolean)[] = []
  /** Las corridas cuyo id dice que no dejan entrega (p. ej. las tandas de una importación: la entrega es una sola, al final). */
  private readonly sinEntrega: ((tarea: string) => boolean)[] = []
  private preparado = false
  private cerrado = false
  private revisando = false
  private bucle?: { parar(): void }
  /** `oficina \u001f tarea` de las que corren (o están por correr) ahora: evita dos corridas de la misma tarea a la vez. */
  private readonly reservadas = new Set<string>()
  private readonly corridas = new Map<number, Promise<void>>()
  private contadorRetomadas = 0

  /** `env.HQ_PROGRAMADOR === '0'` deja el bucle apagado (los tests llaman a `revisar()` a mano). */
  constructor(private readonly s: Servicios, op: OpcionesProgramador = {}) {
    this.ejecuciones = new Ejecuciones(s.store.db)
    this.permisos = new PermisosTareasDB(s.store.db)
    this.reloj = op.reloj ?? (() => new Date())
    this.sistemaFijo = op.sistema
    this.automatico = s.env.HQ_PROGRAMADOR !== '0'
    const t = Number((s.env.HQ_PROGRAMADOR_INTERVALO ?? '').trim())
    this.intervalo = (s.env.HQ_PROGRAMADOR_INTERVALO ?? '').trim() !== '' && Number.isFinite(t) && t > 0 ? t : Programador.intervaloPorDefecto
  }

  /** Hook para avisos y notificaciones: se llama cuando una ejecución termina (ok o error), con la fila ya guardada.
   *  Cada llamada AGREGA un gancho. Se llama también para las corridas de «Probar ahora». */
  alTerminar(f: GanchoTerminar) { this.ganchosTerminar.push(f) }

  /** Hook para cuando se crea una entrega: con la ejecución que la produjo (`correr`) o con undefined (cambios). */
  alEntregar(f: GanchoEntregar) { this.ganchosEntregar.push(f) }

  /** La entrega de una corrida va sin notificación si algún silenciador lo dice. */
  silenciar(f: (tarea: string, texto: string) => boolean) { this.silenciadores.push(f) }

  /** Una corrida sin entrega: termina, queda guardada y sale en la actividad y el costo, pero no deja nada en la bandeja. */
  sinEntregar(f: (tarea: string) => boolean) { this.sinEntrega.push(f) }

  /** Reloj inyectable (tests). */
  fijarReloj(r: () => Date) { this.reloj = r }

  /** La hora según el reloj del programador. */
  ahora(): Date { return this.reloj() }

  // MARK: ciclo de vida

  /** Arranca el bucle de revisión. Idempotente. */
  iniciar() {
    if (!this.automatico || this.bucle || this.cerrado) return
    let parar = false
    let timer: NodeJS.Timeout | undefined
    let despertar: (() => void) | undefined
    this.bucle = {
      parar: () => {
        parar = true
        if (timer) clearTimeout(timer)
        despertar?.()
      },
    }
    void (async () => {
      while (!parar) {
        await this.revisar()
        if (parar) break
        await new Promise<void>((r) => {
          despertar = r
          timer = setTimeout(r, this.intervalo * 1000)
          timer.unref()
        })
      }
    })()
  }

  /** Deja de revisar y de aceptar corridas nuevas (las en curso terminan solas; ver `esperar`). */
  detener() {
    this.cerrado = true
    this.bucle?.parar()
    this.bucle = undefined
  }

  /** Espera (hasta `limite` segundos) a que terminen las corridas en curso, para que guarden su estado antes de cerrar la base. */
  async esperar(limite = 5) {
    const en = [...this.corridas.values()]
    if (en.length === 0) return
    let timer: NodeJS.Timeout | undefined
    await Promise.race([Promise.all(en), new Promise<void>((r) => { timer = setTimeout(r, limite * 1000) })])
    clearTimeout(timer)
  }

  /** Crea la tabla y marca las interrumpidas, una sola vez por proceso y antes de cualquier corrida. */
  preparar() {
    if (this.preparado) return
    try {
      this.ejecuciones.preparar()
      this.permisos.preparar()
      // esperas de ejecuciones que ya no esperan (la app se cerró mientras retomaban)
      for (const f of this.s.store.db.query("SELECT ejecucion FROM esperas_permiso WHERE ejecucion NOT IN (SELECT id FROM ejecuciones WHERE estado='esperando_permiso')")) {
        this.permisos.borrar(num(f.ejecucion))
      }
      this.preparado = true
    } catch {
      this.s.log.error('tareas: no pude preparar la tabla de ejecuciones')
    }
  }

  // MARK: revisión

  static clave(oficina: string, tarea: string) { return oficina + '\u001f' + tarea }

  estaCorriendo(oficina: string, tarea: string): boolean { return this.reservadas.has(Programador.clave(oficina, tarea)) }

  /** Una vuelta: corre las tareas activas de la oficina activa que tocan según `Programacion.debeCorrer`. */
  async revisar() {
    if (this.cerrado || this.revisando) return
    this.revisando = true
    try {
      this.preparar()
      const act = this.preparado ? this.s.oficinas.activa() : undefined
      if (!act) return
      const ahora = this.reloj()
      for (const t of act.oficina.tareas ?? []) {
        if (!t.activa) continue
        const def = act.oficina.agentes.find((a) => a.id === t.agente)
        if (!def || this.estaCorriendo(act.carpeta, t.id)) continue
        if (esEspera(t)) { this.revisarEspera(act, t, def, ahora); continue }
        const u = esUnica(t)
          ? this.ejecuciones.ultimaProgramadaDesde(act.carpeta, t.id, (fechaInicio(t)?.getTime() ?? 0) / 1000)
          : this.ejecuciones.ultimaProgramada(act.carpeta, t.id)
        const p = Programacion.debeCorrer(t, ahora, u === undefined ? undefined : new Date(u * 1000), this.sistema)
        if (p === undefined) continue
        try {
          this.lanzar(act, t, def, p, false)
          this.s.log.info(`tarea ${t.id} agente=${def.id} programada=${Programacion.iso(p)}`)
        } catch {}
      }
    } finally {
      this.revisando = false
    }
  }

  // MARK: tareas que esperan

  /** Una tarea que espera, en cada vuelta: si ya pasó lo que esperaba y todavía no corrió, corre (también si la app se
   *  cerró entre que se vio y que arrancó); si se le pasó el «hasta», deja de esperar; si la vigila su agente y le toca,
   *  lanza una revisión. Las que vigila la secretaría las mira ella en sus revisiones (secretaria.ts). */
  private revisarEspera(act: OficinaActiva, t: TareaProgramada & { espera: EsperaTarea }, def: AgenteDef, ahora: Date) {
    if (t.hecha !== undefined || t.espera.vencio !== undefined) return
    const ocurrio = t.espera.ocurrio !== undefined ? Programacion.fecha(t.espera.ocurrio) : undefined
    if (ocurrio) {
      const u = this.ejecuciones.ultimaProgramada(act.carpeta, t.id)
      if (u !== undefined && u >= ocurrio.getTime() / 1000 - 0.001) return
      try {
        this.lanzar(act, t, def, ocurrio, false)
        this.s.log.info(`tarea ${t.id} agente=${def.id} llegó lo que esperaba`)
      } catch {}
      return
    }
    const fin = finEspera(t, this.sistema)
    if (fin && ahora >= fin) { this.vencer(act, t, def); return }
    if (vigiaEfectivo(t, act.oficina) !== 'agente') return
    const id = Programador.prefijoVigia + t.id
    if (this.estaCorriendo(act.carpeta, id)) return
    const u = this.ejecuciones.ultimaProgramada(act.carpeta, id)
    if (u !== undefined && ahora.getTime() / 1000 - u < cadaEspera(t)) return
    try {
      this.vigilar(act, t, def, ahora)
      this.s.log.info(`tarea ${t.id} agente=${def.id} revisa si pasó lo que espera`)
    } catch {}
  }

  /** Una revisión de la tarea que espera: corrida corta con el modelo rápido, sin herramientas de actuar y sin entrega. */
  private vigilar(act: OficinaActiva, t: TareaProgramada & { espera: EsperaTarea }, def: AgenteDef, ahora: Date): Ejecucion {
    const persona = act.oficina.duenio.trim() === '' ? 'La persona que dirige la oficina' : act.oficina.duenio.trim()
    const inicio = fechaInicio(t)
    const { sistema, mensaje } = consignaVigia(t, persona, inicio ? Programacion.iso(inicio) : undefined)
    const v: TareaProgramada = {
      id: Programador.prefijoVigia + t.id, agente: def.id, nombre: `Revisión: ${t.nombre}`, consigna: mensaje, dias: [1], hora: '00:00', activa: false,
      sistema, esquema: esquemaVigia, ia: { ...(t.ia ?? {}), modelo: 'rapido' },
    }
    return this.lanzar(act, v, def, ahora, false)
  }

  /** «Revisar ahora» de una tarea que espera (la vigile quien la vigile): una revisión de su agente ya. */
  async vigilarAhora(act: OficinaActiva, t: TareaProgramada, def: AgenteDef): Promise<Ejecucion> {
    if (!sigueEsperando(t)) throw new ErrorAPI(409, 'Esta tarea ya no está esperando.')
    if (this.estaCorriendo(act.carpeta, t.id)) throw new ErrorAPI(409, 'Esa tarea ya se está corriendo.')
    this.verificar(act.carpeta)
    this.preparar()
    return this.vigilar(act, t as TareaProgramada & { espera: EsperaTarea }, def, this.reloj())
  }

  /** Pasó lo que esperaba la tarea `id` (lo vio su agente o la secretaría): lo anota y la corre ya. false si no existe,
   *  ya no espera o no es de la oficina abierta. */
  cumplirEspera(carpeta: string, id: string, evidencia: string, vio: VigiaEspera): boolean {
    const act = this.s.oficinas.activa()
    if (!act || act.carpeta !== carpeta) return false
    const ahora = Programacion.iso(this.reloj())
    let t: TareaProgramada | undefined
    try {
      [t] = this.s.oficinas.modificar((o) => {
        const x = o.tareas?.find((y) => y.id === id)
        if (!x || !sigueEsperando(x)) return undefined
        x.espera = { ...x.espera!, ocurrio: ahora, vio, evidencia: prefijo(evidencia.trim(), ValidarTareas.maxEvidencia) }
        if (x.espera.repite) { x.espera.veces = (x.espera.veces ?? 0) + 1; x.espera.ultimaVez = ahora }
        return { ...x }
      })
    } catch (e) {
      this.s.log.error(`tarea ${id}: no pude anotar que llegó lo que esperaba: ${e instanceof Error ? e.message : e}`)
      return false
    }
    if (!t) return false
    this.s.log.info(`tarea ${id} llegó lo que esperaba (lo vio ${vio === 'secretaria' ? 'la secretaría' : 'su agente'})`)
    const def = this.s.oficinas.activa()?.oficina.agentes.find((a) => a.id === t!.agente)
    const a2 = this.s.oficinas.activa()
    if (def && a2 && !this.estaCorriendo(carpeta, id)) {
      try { this.lanzar(a2, t, def, Programacion.fecha(ahora)!, false) } catch {}
    }
    this.s.motor.actividad.tocar()
    return true
  }

  /** Una que espera cada vez, después de correr: vuelve a esperar. Solo cuenta lo que pase desde que se vio la última vez
   *  (`desde` = `ocurrio`), así no se dispara dos veces por lo mismo. */
  private rearmar(carpeta: string, t: TareaProgramada) {
    if (this.s.oficinas.activa()?.carpeta !== carpeta) return
    try {
      this.s.oficinas.modificar((o) => {
        const x = o.tareas?.find((y) => y.id === t.id)
        if (!x?.espera || x.espera.ocurrio !== t.espera?.ocurrio) return
        x.desde = x.espera.ocurrio
        const { ocurrio: _o, evidencia: _e, vio: _v, ...resto } = x.espera
        x.espera = resto
      })
      this.s.log.info(`tarea ${t.id} vuelve a esperar`)
    } catch {}
  }

  /** Se le pasó el «hasta» sin que pasara lo que esperaba: queda en pausa, con la marca, y te avisa. */
  private vencer(act: OficinaActiva, t: TareaProgramada, def: AgenteDef) {
    const ahora = Programacion.iso(this.reloj())
    try {
      this.s.oficinas.modificar((o) => {
        const x = o.tareas?.find((y) => y.id === t.id)
        if (!x || !sigueEsperando(x)) return
        x.espera = { ...x.espera!, vencio: ahora }
        x.activa = false
      })
    } catch { return }
    this.s.log.info(`tarea ${t.id} dejó de esperar (llegó al ${t.espera?.hasta})`)
    const texto = `«${t.nombre}» dejó de esperar: hasta el ${(t.espera?.hasta ?? '').split('-').reverse().join('/')} no pasó «${prefijo(t.espera?.que ?? '', 120)}». Si querés que siga, cambiale la fecha.`
    const av = this.s.avisos.crear({ oficina: act.carpeta, tipo: 'error', agente: def.id, texto, ref: t.id })
    if (av) this.s.avisos.emitir(av, def.nombre)
  }

  /** Terminó una revisión de una tarea que espera: si encontró que pasó, la tarea arranca. */
  alTerminarVigia(e: Ejecucion) {
    if (!e.tarea.startsWith(Programador.prefijoVigia) || e.estado !== 'ok') return
    const r = leerVigia(e.resultado)
    if (!r.ocurrio) return
    this.cumplirEspera(e.oficina, e.tarea.slice(Programador.prefijoVigia.length), r.evidencia, 'agente')
  }

  /** «Probar ahora»: crea la ejecución y devuelve enseguida (la corrida sigue en segundo plano). */
  async correrAhora(act: OficinaActiva, t: TareaProgramada, def: AgenteDef, actuar: string[] = [], sid?: string): Promise<Ejecucion> {
    this.verificar(act.carpeta)
    this.preparar()
    return this.lanzar(act, t, def, new Date(), true, actuar, sid)
  }

  /** Una tarea única que se crea «para ahora» (o con la hora ya pasada): corre enseguida como su corrida programada (no
   *  manual), así el programador no la vuelve a lanzar. */
  async correrUnica(act: OficinaActiva, t: TareaProgramada, def: AgenteDef): Promise<Ejecucion> {
    const p = esUnica(t) ? Programacion.instanteUnica(t, this.sistema) : undefined
    if (!p) throw new ErrorAPI(400, 'No es una tarea de una sola vez.')
    this.verificar(act.carpeta)
    this.preparar()
    return this.lanzar(act, t, def, p, false)
  }

  private verificar(carpeta: string) {
    try {
      this.s.motor.verificar(carpeta)
    } catch (e) {
      if (e instanceof ClaudeError) throw new ErrorAPI(500, e.mensaje)
      throw e
    }
  }

  /** Marca hecha (y en pausa) una tarea única que terminó bien, si sigue en la oficina abierta y no le cambiaron la fecha. */
  private marcarHecha(carpeta: string, t: TareaProgramada) {
    if (!esDeUnaVez(t) || this.s.oficinas.activa()?.carpeta !== carpeta) return
    const ahora = Programacion.iso(this.reloj())
    try {
      this.s.oficinas.modificar((o) => {
        const x = o.tareas?.find((y) => y.id === t.id)
        if (!x || x.fecha !== t.fecha || x.hora !== t.hora) return
        // la que espera: solo si no la volvieron a poner a esperar mientras corría
        if (esEspera(t) && (!x.espera || x.espera.ocurrio !== t.espera.ocurrio)) return
        x.hecha = ahora
        x.activa = false
      })
    } catch {}
  }

  /** «Hacelo ahora» de un pendiente de reunión: una corrida única (no queda en `oficina.json`) con id de tarea
   *  `encargo:<reunión>:<n>`. */
  encargar(act: OficinaActiva, def: AgenteDef, p: { reunion: string; pendiente: number; nombre: string; consigna: string }): Promise<Ejecucion> {
    return this.encargarLibre(act, def, { id: Programador.idEncargo(p.reunion, p.pendiente), nombre: p.nombre, consigna: p.consigna, sistema: Programador.sistemaPendiente })
  }

  /** Lo que recibe como mensaje de sistema un pendiente de reunión (el mensaje es el pendiente, `consignaEncargo`). */
  static readonly sistemaPendiente = '# Pendiente de reunión\nEl mensaje es un pendiente que salió de una reunión. Hacelo ahora. Si producís un documento, guardalo en `archivos/entregables/` y decí al final qué archivo dejaste.'

  /** Una corrida única con un id de tarea cualquiera (`encargo:`, `flujo:`, `accion:`, `coord:`, `parte:`): misma maquinaria
   *  que una tarea. `actuar`: herramientas de conectores de actuar que esta corrida puede usar. `sistema`: instrucciones que
   *  van como mensaje de sistema (no quedan en la charla); `consigna` es entonces solo el material. */
  encargarLibre(act: OficinaActiva, def: AgenteDef, p: { id: string; nombre: string; consigna: string; sistema?: string; actuar?: string[]; sid?: string }): Promise<Ejecucion> {
    const t: TareaProgramada = { id: p.id, agente: def.id, nombre: p.nombre, consigna: p.consigna, dias: [1], hora: '00:00', activa: false, ...(p.sistema ? { sistema: p.sistema } : {}) }
    return this.correrAhora(act, t, def, p.actuar ?? [], p.sid)
  }

  // MARK: pedir cambios (E4)

  static claveCambios(entrega: number) { return `cambios:${entrega}` }

  /** «Pedir cambios» sobre una entrega: retoma su conversación en el carril del agente con el pedido de la persona. Al
   *  terminar bien crea la entrega nueva (`padre` = la anterior, origen `cambios`) y la anterior pasa a `cambios`. Si falla,
   *  la anterior queda como estaba y se deja un aviso de error. Devuelve enseguida. */
  async pedirCambios(act: OficinaActiva, def: AgenteDef, e: Entrega, texto: string): Promise<void> {
    const duenio = act.oficina.duenio === '' ? 'la persona' : act.oficina.duenio
    await this.retomarEnSegundoPlano(act, def, e, {
      sid: e.sid, pedido: `Cambios que te pide ${duenio} sobre lo que entregaste («${e.titulo}»):\n\n${texto}`, origen: 'cambios',
      actividad: 'Cambios: ' + e.titulo, titulo: e.titulo, ref: e.sid, clave: Programador.claveCambios(e.id),
    })
  }

  /** Reserva `p.clave` y retoma la sesión en segundo plano (409 si la app se cierra o la clave ya está en uso). */
  async retomarEnSegundoPlano(act: OficinaActiva, def: AgenteDef, e: Entrega | undefined, p: ParamsRetomar, alFin?: (r: { entrega?: Entrega; error?: string }) => void): Promise<void> {
    if (this.cerrado) throw new ErrorAPI(409, 'La app se está cerrando.')
    this.verificar(act.carpeta)
    const clave = Programador.clave(act.carpeta, p.clave)
    if (this.reservadas.has(clave)) throw new ErrorAPI(409, p.origen === 'cambios' ? 'Ya le estás pidiendo cambios a esta entrega.' : 'Ya hay una corrida en curso para esto.')
    this.reservadas.add(clave)
    const id = -(++this.contadorRetomadas) // las corridas retomadas se guardan con id negativo (no chocan con las ejecuciones)
    this.corridas.set(id, this.retomar(act, def, e, p).then(
      (r) => { try { alFin?.(r) } catch {} },
      () => { try { alFin?.({ error: 'No pude retomar la conversación.' }) } catch {} },
    ).finally(() => this.termino(id, clave)))
  }

  /** ¿Hay una retomada en curso con esa clave de reserva (`cambios:<entrega>` o `espera:<id>`)? */
  estaRetomando(oficina: string, clave: string): boolean { return this.reservadas.has(Programador.clave(oficina, clave)) }

  cambiandoEntrega(oficina: string, id: number): boolean { return this.reservadas.has(Programador.clave(oficina, Programador.claveCambios(id))) }

  /** Retoma la conversación `p.sid` (la de la entrega `e`, si hay) con `p.pedido`. Al terminar bien registra la entrega
   *  nueva (`padre` = `e`); si falla deja un aviso de error. */
  async retomar(act: OficinaActiva, def: AgenteDef, e: Entrega | undefined, p: ParamsRetomar): Promise<{ entrega?: Entrega; error?: string }> {
    const { store, motor, config, avisos, entregas } = this.s
    const ctx = contexto(act, def, { dirsExtra: config.oficinaDirsExtra, catalogo: this.s.catalogo?.(), config })
    const mcp = this.s.mcp?.()
    const mcpUrl = mcp ? await mcp.url() : undefined
    if (mcpUrl !== undefined) ctx.mcpUrl = mcpUrl
    const carpeta = act.carpeta, agente = def.id, sid = p.sid
    const caja = new CajaCosto(), escritos = new CajaArchivos()
    const pedido = p.pedido
    const r = await motor.conCarrilDe(carpeta, agente, async (): Promise<{ texto?: string; error?: string }> => {
      // «pedir cambios» lo pide la persona; retomar después de una espera, no
      const tokenMCP = mcpUrl !== undefined && mcp ? mcp.emitir({ oficina: carpeta, agente, sid, perfil: ctx.perfilMCP, pedido: p.origen === 'cambios' ? 'persona' : 'automatico' }) : undefined
      try {
        store.asegurarSesion(sid, agente, carpeta, true)
        store.agregar(sid, 'u', pedido)
        const activa = store.estaActiva(sid)
        const t = await motor.actividad.seguir({ oficina: carpeta, agente, origen: p.origen, tarea: p.actividad, sid, extra: caja.observador(escritos.observador()) },
          async (obs) => (await motor.chat({ agente, mensaje: pedido, sid, activa, carpeta, obs, ctx, tokenMCP })).texto)
        store.marcarActiva(sid)
        const guardado = t === '' ? '(sin respuesta)' : t
        store.agregar(sid, 'a', guardado)
        return { texto: guardado }
      } catch (err) {
        if (err instanceof ClaudeError) {
          try { store.agregar(sid, 'a', 'No pude responder: ' + err.mensaje, true) } catch {}
          return { error: err.mensaje }
        }
        return { error: 'No pude guardar la conversación.' }
      } finally {
        if (tokenMCP !== undefined) mcp?.revocar(tokenMCP)
      }
    })
    store.registrarCosto({ oficina: carpeta, agente, origen: p.origen, ref: p.origen === 'cambios' && e ? String(e.id) : p.ref, costo: caja.valor, tokens: caja.tokens, modelo: ctx.modelo ?? ctx.modeloAgente })
    if (r.texto !== undefined) {
      const nuevos = ArchivosEntrega.relativos(escritos.valor, carpeta)
      const previos = e?.archivos ?? []
      const arch = nuevos.length === 0 ? previos : [...nuevos, ...previos.filter((x) => !nuevos.includes(x))]
      const nueva = entregas.registrar({ oficina: carpeta, agente, nombre: def.nombre, origen: p.origen, ref: p.ref, titulo: p.titulo, texto: r.texto, sid, archivos: arch, padre: e?.id, costo: caja.valor })
      if (nueva) {
        // con «espera», una versión que la persona ya revisó se queda revisada
        if (e && (p.origen === 'cambios' || e.estado === 'sin_revisar')) entregas.marcar(carpeta, e.id, 'cambios')
        for (const g of this.ganchosEntregar) await this.llamar(() => g(nueva, undefined))
      }
      this.s.log.info(`${p.origen} entrega=${e?.id ?? '-'} agente=${agente} estado=ok`)
      return nueva ? { entrega: nueva } : {}
    }
    const error = r.error ?? 'error'
    const que = p.origen === 'cambios' ? 'los cambios' : 'la versión completa'
    const av = avisos.crear({ oficina: carpeta, tipo: 'error', agente, texto: `No pudo hacer ${que} de «${p.titulo}»: ` + error, ref: sid })
    if (av) avisos.emitir(av, def.nombre)
    this.s.log.info(`${p.origen} entrega=${e?.id ?? '-'} agente=${agente} estado=error`)
    return { error }
  }

  // MARK: ids de corridas

  /** Origen de la entrega, la actividad y el costo de una corrida, según el prefijo de su id de tarea. */
  static origenEntrega(id: string): string {
    if (id.startsWith(Programador.prefijoEncargo) || id.startsWith(Programador.prefijoCoordinador) || id.startsWith(Programador.prefijoDelegar)) return 'encargo'
    if (id.startsWith(Programador.prefijoFlujo)) return 'flujo'
    if (id.startsWith(Programador.prefijoAccion) || id.startsWith(Programador.prefijoTareaHecha)) return 'accion'
    if (id.startsWith(Programador.prefijoParte)) return 'parte'
    if (id.startsWith(Programador.prefijoPedido)) return 'pedido'
    if (id.startsWith(Programador.prefijoEspera)) return 'espera'
    if (id.startsWith(Programador.prefijoSecretaria)) return 'secretaria'
    if (id.startsWith(Programador.prefijoImportar)) return 'importacion'
    if (id.startsWith(Programador.prefijoOrden) || id.startsWith(Programador.prefijoAveriguar)) return 'secretaria'
    return 'tarea'
  }

  /** Tarea de las de `oficina.json`: ni un encargo, flujo o corrida interna, ni una delegación programada (esa necesita
   *  su entrega para volver a quien delegó). */
  static esComun(id: string): boolean {
    return Programador.origenEntrega(id) === 'tarea' && !id.startsWith(Programador.prefijoDelegarProgramada) && !id.startsWith(Programador.prefijoVigia)
  }

  /** Id de tarea de un paso de flujo: `flujo:<corrida>:<paso>:<intento>`. */
  static idFlujo(p: { corrida: number; paso: number; intento: number }): string { return `${Programador.prefijoFlujo}${p.corrida}:${p.paso}:${p.intento}` }

  /** (corrida, paso, intento) de un id de paso de flujo; undefined si no lo es. */
  static deFlujo(id: string): [number, number, number] | undefined {
    if (!id.startsWith(Programador.prefijoFlujo)) return undefined
    const p = id.slice(Programador.prefijoFlujo.length).split(':')
    if (p.length !== 3 || !p.every((x) => /^[+-]?\d+$/.test(x))) return undefined
    return [Number(p[0]), Number(p[1]), Number(p[2])]
  }

  static idEncargo(reunion: string, pendiente: number): string { return `${Programador.prefijoEncargo}${reunion}:${pendiente}` }

  /** (reunión, pendiente) de un id de encargo; undefined si no lo es. */
  static deEncargo(id: string): [string, number] | undefined {
    if (!id.startsWith(Programador.prefijoEncargo)) return undefined
    const p = id.slice(Programador.prefijoEncargo.length).split(':').filter((x) => x !== '')
    if (p.length !== 2 || !/^[+-]?\d+$/.test(p[1]!)) return undefined
    return [p[0]!, Number(p[1])]
  }

  // MARK: corrida

  private lanzar(act: OficinaActiva, t: TareaProgramada, def: AgenteDef, programada: Date, manual: boolean, actuar: string[] = [], sidPedido?: string): Ejecucion {
    if (this.cerrado) throw new ErrorAPI(409, 'La app se está cerrando.')
    const clave = Programador.clave(act.carpeta, t.id)
    if (this.reservadas.has(clave)) throw new ErrorAPI(409, 'Esa tarea ya se está corriendo.')
    if (this.preparado && this.ejecuciones.ultima(act.carpeta, t.id)?.estado === 'esperando_permiso') {
      throw new ErrorAPI(409, 'Esa tarea está esperando tu permiso para seguir.')
    }
    this.reservadas.add(clave)
    const sid = sidPedido ?? randomUUID().toLowerCase()
    const inicio = Date.now() / 1000
    let id: number
    try {
      id = this.ejecuciones.nueva({ oficina: act.carpeta, tarea: t.id, agente: def.id, programada: programada.getTime() / 1000, inicio, sid, manual })
    } catch {
      this.reservadas.delete(clave)
      throw new ErrorAPI(500, 'No pude guardar la ejecución.')
    }
    const ej: Ejecucion = { id, oficina: act.carpeta, tarea: t.id, agente: def.id, programada: programada.getTime() / 1000, inicio, estado: 'corriendo', sid, resultado: '', manual }
    this.corridas.set(id, this.correr(ej, act, t, def, actuar).catch((e) => {
      this.s.log.error(`tarea ${t.id}: ${e instanceof Error ? e.message : e}`)
    }).finally(() => this.termino(id, clave)))
    return ej
  }

  private termino(id: number, clave: string) {
    this.corridas.delete(id)
    this.reservadas.delete(clave)
  }

  private async llamar(f: () => Promise<void> | void) {
    try {
      await f()
    } catch (e) {
      this.s.log.error(`programador: gancho: ${e instanceof Error ? e.message : e}`)
    }
  }

  /** Lo mismo que el chat: carril del agente, permisos de la oficina, actividad (origen «tarea») y costo (origen «tarea»,
   *  ref = id de la tarea), en una sesión nueva donde quedan el pedido y la respuesta como un chat más. */
  private async correr(ej: Ejecucion, act: OficinaActiva, t: TareaProgramada, def: AgenteDef, actuar: string[]) {
    // una tarea repetida corre cada horas o días: retomar su conversación saldría más caro (la caché de claude ya venció
    // y habría que reescribir toda la historia). Arranca de cero, con lo que entregó la vez anterior para seguir desde ahí.
    // Va como mensaje de sistema (con la tarea, así lo retoma igual si se frena por permisos): en la charla queda solo la consigna.
    const previa = esDeUnaVez(t) || t.id.startsWith(Programador.prefijoVigia) ? undefined : this.ejecuciones.lista(act.carpeta, t.id, 30)
      .find((x) => x.id !== ej.id && x.estado === 'ok' && x.resultado.trim() !== '' && x.avisar !== false)
    const sistema = [t.sistema, sistemaLlegada(t), this.conAviso(t.id) && reglaSinNovedades, this.conAviso(t.id) && esPorHoras(t) && reglaPorHoras(t), previa && vezAnterior(previa)].filter(Boolean).join('\n\n')
    const tc: TareaProgramada = sistema ? { ...t, sistema } : t
    await this.vuelta(ej, act, tc, def, actuar, { mensaje: mensajeTarea(t), activa: false, reglasExtra: [] })
  }

  /** Tarea común con el motor Claude Code: su respuesta final viene estructurada (`--json-schema`) y dice si hay algo para
   *  avisar. Otro motor no la tiene: ahí se avisa siempre. */
  private conAviso(tarea: string): boolean { return Programador.esComun(tarea) && this.s.motor.id === 'claude-code' }

  /** Una vuelta de una corrida: la primera (la consigna, en una sesión nueva) o la que retoma la conversación después de
   *  que la persona respondió los permisos (`previo`). Si el agente quiso hacer algo que no tiene permitido (Bash, Edit,
   *  Write), la ejecución queda «esperando_permiso» con los pedidos guardados y sin entrega; si no, termina como siempre. */
  private async vuelta(ej: Ejecucion, act: OficinaActiva, t: TareaProgramada, def: AgenteDef, actuar: string[],
    v: { mensaje: string; activa: boolean; reglasExtra: string[]; previo?: EsperaPermiso }) {
    const { store, motor, config, entregas } = this.s
    const ctx = contexto(act, def, { dirsExtra: config.oficinaDirsExtra, actuar, catalogo: this.s.catalogo?.(), config })
    ctx.anotarRechazos = true
    // una delegación que pidió la persona se sigue desde el celular: que anote sus pasos (en-curso.ts)
    if (ej.tarea.startsWith(Programador.prefijoDelegar)) {
      ctx.plan = true
      ctx.instrucciones = ctx.instrucciones ? `${ctx.instrucciones}\n\n${reglaPlan}` : reglaPlan
    }
    // modelo, esfuerzo y ahorro propios de la tarea: pisan los del agente solo en esta corrida
    if (t.ia) aplicarEleccion(ctx, t.ia)
    if (t.sistema) ctx.instrucciones = ctx.instrucciones ? `${ctx.instrucciones}\n\n${t.sistema}` : t.sistema
    // tarea común: la respuesta final viene estructurada, con las marcas de si hay algo para avisar
    // una delegación «solo confirmar»: la respuesta final es un ok (`hecho`) y, si hace falta, una nota; sin nota no hay entrega
    const confirma = this.s.motor.id === 'claude-code' && this.soloConfirma(act.carpeta, ej.tarea)
    if (confirma) {
      ctx.esquema = esquemaConfirmacion
      ctx.instrucciones = ctx.instrucciones ? `${ctx.instrucciones}\n\n${reglaConfirmacion}` : reglaConfirmacion
    } else if (this.conAviso(ej.tarea)) ctx.esquema = esquemaAviso
    else if (t.esquema) ctx.esquema = t.esquema
    for (const r of v.reglasExtra) if (!(ctx.reglas ?? []).includes(r)) ctx.reglas = [...(ctx.reglas ?? []), r]
    // MCP también fuera del chat: token con el perfil del agente, que vive lo que dura la corrida
    const mcp = this.s.mcp?.()
    const mcpUrl = mcp ? await mcp.url() : undefined
    if (mcpUrl !== undefined) ctx.mcpUrl = mcpUrl
    const origen = Programador.origenEntrega(ej.tarea)
    const carpeta = act.carpeta, agente = def.id, sid = ej.sid, nombre = t.nombre
    // lo que preguntaron las corridas anteriores de esta tarea y nadie contestó ya no espera: hoy pregunta de nuevo
    if (v.previo === undefined) this.vencerPreguntas(carpeta, ej)
    const caja = new CajaCosto()
    const escritos = new CajaArchivos()
    const r = await motor.conCarrilDe(carpeta, agente, async (): Promise<{ texto: string; error?: string; denegados: Denegacion[]; avisar?: boolean; soloOk?: boolean }> => {
      const tokenMCP = mcpUrl !== undefined && mcp ? mcp.emitir({ oficina: carpeta, agente, sid, perfil: ctx.perfilMCP, pedido: this.pedidoDe(act.carpeta, ej.tarea) }) : undefined
      try {
        store.asegurarSesion(sid, agente, carpeta, !Programador.esCharla(ej.tarea))
        store.agregar(sid, 'u', v.mensaje)
        const res = await motor.actividad.seguir({ oficina: carpeta, agente, origen, tarea: nombre, sid, ref: ej.tarea, extra: caja.observador(escritos.observador()) },
          (obs) => motor.chat({ agente, mensaje: v.mensaje, sid, activa: v.activa, carpeta, obs, ctx, tokenMCP }))
        store.marcarActiva(sid)
        // con respuesta estructurada, `texto` es el JSON crudo: en la charla y la entrega va solo `respuesta`
        // «solo confirmar»: con el ok y sin nota, en la charla queda un «Hecho.» y no se entrega nada; con nota (algo para
        // sugerir, o no pudo) la nota es la entrega. Sin respuesta estructurada (claude viejo) entrega su texto como siempre
        const conf = confirma ? leerConfirmacion(res.estructurada) : undefined
        if (conf) {
          const soloOk = conf.hecho && conf.nota === ''
          const texto = soloOk ? 'Hecho.' : conf.nota !== '' ? conf.nota : 'No pude hacerlo.'
          store.agregar(sid, 'a', texto)
          return { texto, denegados: res.denegados, soloOk }
        }
        const aviso = t.esquema ? undefined : leerAviso(res.estructurada)
        // con un esquema propio (la revisión de una tarea que espera) queda el JSON, que lee quien la lanzó
        const texto = aviso ? aviso.respuesta.trim() : t.esquema && res.estructurada !== undefined ? JSON.stringify(res.estructurada) : res.texto
        const guardado = texto === '' ? '(sin respuesta)' : texto
        store.agregar(sid, 'a', guardado)
        return aviso ? { texto: guardado, denegados: res.denegados, avisar: hayQueAvisar(aviso) } : { texto: guardado, denegados: res.denegados }
      } catch (e) {
        const m = e instanceof ClaudeError ? e.mensaje : 'No pude guardar la conversación.'
        try { store.agregar(sid, 'a', 'No pude responder: ' + m, true) } catch {}
        return { texto: '', error: m, denegados: [] }
      } finally {
        if (tokenMCP !== undefined) mcp?.revocar(tokenMCP)
      }
    })
    store.registrarCosto({ oficina: carpeta, agente, origen, ref: ej.tarea, costo: caja.valor, tokens: caja.tokens, modelo: ctx.modelo ?? ctx.modeloAgente })
    const costo = v.previo === undefined ? caja.valor : v.previo.costo + (caja.valor ?? 0)
    const archivos = [...(v.previo?.archivos ?? [])]
    for (const a of escritos.valor) if (!archivos.includes(a)) archivos.push(a)

    if (r.error === undefined) {
      // lo vedado (carpeta de datos) o lo ya permitido que volvió a chocar no se pregunta otra vez: la persona aprobaría
      // y el agente chocaría de nuevo, en bucle
      let anteriores: PedidoTarea[] = []
      if (v.previo) { try { anteriores = this.permisos.pedidosDe(ej.id) } catch {} }
      const pedidos = pedidosDe(r.denegados, { ejecucion: ej.id, oficina: carpeta, agente }, {
        anteriores, vedado: (h, input) => tocaDatos(config.datosDir, config.home, h, input),
      })
      if (pedidos.omitidos) this.s.log.info(`tarea ${ej.tarea} agente=${agente} permisos_sin_preguntar=${pedidos.omitidos} (vedados o ya permitidos antes)`)
      if (pedidos.length > 0) {
        this.esperarPermisos({ ejecucion: ej.id, oficina: carpeta, tarea: t, actuar, archivos, costo: costo ?? 0, texto: r.texto }, pedidos, def)
        return
      }
    }
    if (v.previo) { try { this.permisos.borrar(ej.id) } catch {} }
    try {
      this.ejecuciones.terminar(ej.id, r.error === undefined ? 'ok' : 'error', r.texto, r.error, costo, r.avisar)
    } catch {}
    // la que espera cada vez: terminada la corrida (bien o mal), vuelve a esperar la próxima
    if (esperaRepetida(t) && t.espera?.ocurrio !== undefined) this.rearmar(carpeta, t)
    // si le dejó una pregunta a la persona, eso es lo que le llega (en la Bandeja, y sigue en la charla de la corrida):
    // no hay entrega aparte con las mismas preguntas. El reporte de la secretaría es la excepción: la pregunta va junto al
    // reporte, que se entrega igual
    const pregunto = r.error === undefined && !Programador.esReporteSecretaria(ej.tarea) && this.preguntasAbiertas(carpeta, sid) > 0
    const sinNovedades = !pregunto && terminoSinNovedades(ej, r.error === undefined, r.avisar)
    // aviso=si|no: lo que marcó el agente en la respuesta estructurada; sin_marca: no vino (otro motor, claude viejo)
    const marca = !this.conAviso(ej.tarea) ? '' : ` aviso=${r.avisar === undefined ? 'sin_marca' : r.avisar ? 'si' : 'no'}${ej.manual ? ' manual' : ''}`
    this.s.log.info(`tarea ${ej.tarea} agente=${agente} estado=${r.error === undefined ? 'ok' : 'error'}${marca}${sinNovedades ? ' sin_novedades' : ''}${pregunto ? ' pregunto' : ''}`)
    // sin entrega no hay quien la dé por hecha: una de una sola vez se marca acá
    if (sinNovedades || pregunto || r.soloOk) this.marcarHecha(carpeta, t)
    if (r.error === undefined && !sinNovedades && !pregunto && !r.soloOk && !this.sinEntrega.some((f) => { try { return f(ej.tarea) } catch { return false } })) {
      const entrega = entregas.registrar({
        oficina: carpeta, agente, nombre: def.nombre, origen, ref: ej.tarea, titulo: nombre, texto: r.texto, sid,
        archivos: ArchivosEntrega.relativos(archivos, carpeta), costo,
        silenciosa: this.silenciadores.some((f) => { try { return f(ej.tarea, r.texto) } catch { return false } }),
      })
      this.marcarHecha(carpeta, t)
      const fin = this.ejecuciones.una(ej.id)
      if (entrega && fin) for (const g of this.ganchosEntregar) await this.llamar(() => g(entrega, fin))
    }
    const fin = this.ejecuciones.una(ej.id)
    if (fin) for (const g of this.ganchosTerminar) await this.llamar(() => g(fin))
  }

  // MARK: preguntas que dejan las corridas (delegar.ts)

  private preguntas(): { preguntasAbiertas(oficina: string, sid: string): number; vencerPreguntas(oficina: string, sids: string[]): number } | undefined {
    return this.s.huecos.delegaciones as ReturnType<Programador['preguntas']>
  }

  /** ¿La corrida de esta tarea es de una delegación «solo confirmar»? (delegar.ts) */
  private soloConfirma(oficina: string, tarea: string): boolean {
    if (!Programador.esCharla(tarea)) return false
    return (this.s.huecos.delegaciones as { soloConfirma?(oficina: string, tarea: string): boolean } | undefined)?.soloConfirma?.(oficina, tarea) === true
  }

  /** Preguntas sin contestar que dejó la corrida de la charla `sid`. */
  private preguntasAbiertas(oficina: string, sid: string): number {
    return this.preguntas()?.preguntasAbiertas(oficina, sid) ?? 0
  }

  /** Vence las preguntas abiertas de las corridas anteriores de la misma tarea. */
  private vencerPreguntas(oficina: string, ej: Ejecucion) {
    const d = this.preguntas()
    if (!d) return
    try {
      // cada reporte es una tarea distinta (`secretaria:r<n>`): lo que preguntó un reporte anterior vence con el nuevo
      const previas = Programador.esReporteSecretaria(ej.tarea)
        ? this.ejecuciones.listaPrefijo(oficina, Programador.prefijoSecretaria + 'r', 50).filter((x) => Programador.esReporteSecretaria(x.tarea))
        : this.ejecuciones.lista(oficina, ej.tarea, 50)
      const sids = previas.filter((x) => x.id !== ej.id && x.sid !== '').map((x) => x.sid)
      const n = d.vencerPreguntas(oficina, sids)
      if (n > 0) this.s.log.info(`tarea ${ej.tarea} preguntas_vencidas=${n}`)
    } catch {}
  }

  // MARK: permisos pendientes de las corridas (permisos-tareas.ts)

  /** Frena la ejecución: guarda los pedidos, la deja «esperando_permiso» y avisa a la persona. */
  private esperarPermisos(e: EsperaPermiso, pedidos: PedidoTarea[], def: AgenteDef) {
    try {
      this.permisos.guardar(e, pedidos)
      this.ejecuciones.esperando(e.ejecucion, e.texto, e.costo)
    } catch {
      this.s.log.error(`tarea ejecucion=${e.ejecucion}: no pude guardar los pedidos de permiso`)
      try { this.ejecuciones.terminar(e.ejecucion, 'error', e.texto, 'No pude guardar los pedidos de permiso.', e.costo) } catch {}
      return
    }
    this.s.log.info(`tarea ejecucion=${e.ejecucion} agente=${def.id} estado=esperando_permiso pedidos=${pedidos.length}`)
    this.s.motor.actividad.tocar()
    const n = pedidos.length
    const texto = `«${e.tarea.nombre}» necesita tu permiso para seguir (${n === 1 ? '1 pedido' : `${n} pedidos`}).`
    const av = this.s.avisos.crear({ oficina: e.oficina, tipo: 'permiso', agente: def.id, texto, ref: String(e.ejecucion) })
    if (av) this.s.avisos.emitir(av, def.nombre)
  }

  /** Pedidos de permiso sin responder de las corridas de una oficina (JSON de la tarjeta). */
  pendientesPermiso(oficina: string): Obj[] {
    if (!this.preparado) return []
    try {
      const nombres = new Map(this.permisos.esperas(oficina).map((e) => [e.ejecucion, e.tarea.nombre]))
      return this.permisos.pendientes(oficina).map((p) => pedidoTareaJSON(p, nombres.get(p.ejecucion) ?? nombreCorrida('')))
    } catch {
      return []
    }
  }

  /** La persona respondió un pedido de una corrida. undefined si no existe (o ya se respondió). «Siempre» guarda las
   *  reglas en el agente. Cuando ya respondió todos los de esa ejecución, la tarea retoma en segundo plano. */
  responderPermiso(oficina: string, id: string, decision: DecisionPermiso): { reglas?: string[]; retoma?: boolean } | undefined {
    if (!this.preparado) return undefined
    const p = this.permisos.pedido(oficina, id)
    if (!p || p.decision !== undefined) return undefined
    let reglas: string[] | undefined
    if (decision === 'siempre') {
      if (p.reglas.length === 0) throw new ErrorAPI(400, 'Esto solo se puede permitir una vez.')
      reglas = this.s.oficinas.agregarReglas(p.agente, p.reglas)
    }
    this.permisos.decidir(p.id, decision)
    this.s.log.info(`permiso tarea ejecucion=${p.ejecucion} agente=${p.agente} herramienta=${p.herramienta} respuesta=${decision}`)
    this.s.motor.actividad.tocar()
    let retoma = false
    if (this.permisos.pedidosDe(p.ejecucion).every((x) => x.decision !== undefined)) {
      try { retoma = this.continuar(p.ejecucion) } catch (e) { this.s.log.error(`tarea ejecucion=${p.ejecucion}: no pude retomar: ${e instanceof Error ? e.message : e}`) }
    }
    const r: { reglas?: string[]; retoma?: boolean } = {}
    if (reglas) r.reglas = reglas
    if (retoma) r.retoma = true
    return r
  }

  /** Retoma las ejecuciones de `oficina` que ya tienen todos sus pedidos respondidos (se respondieron con otra oficina
   *  abierta, o la app se cerró antes de retomar). */
  retomarRespondidas(oficina: string) {
    if (!this.preparado) return
    try {
      for (const e of this.permisos.esperas(oficina)) {
        const ps = this.permisos.pedidosDe(e.ejecucion)
        if (ps.length > 0 && ps.every((p) => p.decision !== undefined)) this.continuar(e.ejecucion)
      }
    } catch {}
  }

  /** Retoma una ejecución que esperaba permisos: la misma conversación, con lo permitido «una vez» sumado a sus reglas solo
   *  para esta vuelta (lo de «Siempre» ya quedó en el agente). Si la oficina no es la abierta, sigue esperando. */
  private continuar(ejecucion: number): boolean {
    if (this.cerrado) return false
    const e = this.permisos.espera(ejecucion)
    const ej = this.ejecuciones.una(ejecucion)
    if (!e || !ej || ej.estado !== 'esperando_permiso') return false
    const act = this.s.oficinas.activa()
    if (!act || act.carpeta !== e.oficina) return false
    const def = act.oficina.agentes.find((a) => a.id === ej.agente)
    if (!def) {
      this.permisos.borrar(ejecucion)
      this.ejecuciones.terminar(ejecucion, 'error', e.texto, 'El agente ya no está en la oficina.', e.costo)
      return false
    }
    const pedidos = this.permisos.pedidosDe(ejecucion)
    const extra: string[] = []
    for (const p of pedidos) if (p.decision === 'una_vez') for (const r of reglasUnaVez(p)) if (!extra.includes(r)) extra.push(r)
    const clave = Programador.clave(act.carpeta, `permiso:${ejecucion}`)
    if (this.reservadas.has(clave)) return false
    this.reservadas.add(clave)
    this.ejecuciones.reanudar(ejecucion)
    const corriendo: Ejecucion = { ...ej, estado: 'corriendo' }
    const mensaje = mensajeContinuar(pedidos, act.oficina.duenio)
    this.corridas.set(ejecucion, this.vuelta(corriendo, act, e.tarea, def, e.actuar, { mensaje, activa: true, reglasExtra: extra, previo: e })
      .catch((err) => { this.s.log.error(`tarea ${ej.tarea}: ${err instanceof Error ? err.message : err}`) })
      .finally(() => this.termino(ejecucion, clave)))
    return true
  }
}

/** Nombre para el aviso de una corrida que no es una tarea de `oficina.json`, según el prefijo de su id (Backend.nombreCorrida). */
export function nombreCorrida(id: string): string {
  if (Programador.deEncargo(id) !== undefined) return 'Pendiente de reunión'
  if (id.startsWith(Programador.prefijoFlujo)) return 'Paso de flujo'
  if (id.startsWith(Programador.prefijoAccion)) return 'Acción aprobada'
  if (id.startsWith(Programador.prefijoTareaHecha)) return 'Tarea hecha en Google Tasks'
  if (id.startsWith(Programador.prefijoCoordinador)) return 'Encargo del coordinador'
  if (id.startsWith(Programador.prefijoParte)) return 'Parte del día'
  if (id.startsWith(Programador.prefijoVigia)) return 'Revisión de una tarea que espera'
  if (id.startsWith(Programador.prefijoPedido)) return 'Pedido de un colega'
  if (id.startsWith(Programador.prefijoEspera)) return 'Versión completa'
  if (/^secretaria:r\d+$/.test(id)) return 'Reporte de la secretaría'
  if (id.startsWith(Programador.prefijoSecretaria)) return 'Revisión de la secretaría'
  if (id.startsWith(Programador.prefijoImportar)) return 'Importación a la memoria de la secretaría'
  if (id.startsWith(Programador.prefijoOrden)) return 'Orden de la memoria de la secretaría'
  if (id.startsWith(Programador.prefijoAveriguar)) return 'Averiguar sobre una persona'
  if (id.startsWith(Programador.prefijoDelegar)) return 'Encargo desde una charla'
  return id
}

// MARK: - rutas /api/tareas*

const maxBody = 200_000

export class TareasRouter implements SubRouter {
  constructor(private readonly s: Servicios, private readonly programador: Programador, private readonly reloj: () => Date = () => new Date()) {}

  static esRuta = (p: string) => p === '/api/tareas' || p.startsWith('/api/tareas/')

  private get sistema() { return this.programador.sistema }

  async handle(method: string, path: string, _query: Query, body?: Buffer) {
    if (!TareasRouter.esRuta(path)) return null
    return atrapar(async () => this.despachar(method, path, body))
  }

  private async despachar(method: string, path: string, body?: Buffer): Promise<Resp> {
    const partes = path.split('/').slice(1)
    if (partes.length < 2 || partes.length > 4 || partes.includes('')) return no404
    this.programador.preparar()
    if (partes.length === 2) {
      switch (method) {
        case 'GET': return this.listar()
        case 'POST': return this.crear(body)
        default: return no405
      }
    }
    const id = partes[2]!
    if (!Slug.valido(id)) return no404
    if (partes.length === 3) {
      switch (method) {
        case 'GET': return this.ver(id)
        case 'PATCH': return this.editar(id, body)
        case 'DELETE': return this.borrar(id)
        default: return no405
      }
    }
    switch (partes[3]) {
      case 'correr': return method === 'POST' ? this.correr(id) : no405
      case 'revisar': return method === 'POST' ? this.revisarAhora(id) : no405
      case 'ejecuciones': return method === 'GET' ? this.ejecucionesDe(id) : no405
      default: return no404
    }
  }

  // MARK: vistas

  private vista(t: TareaProgramada, a: OficinaActiva, ahora: Date): Obj {
    const o = tareaJSON(t, this.sistema)
    // las últimas 3 corridas (la primera es la última) y cuántas hubo: la fila de la tarea las muestra con su charla
    const recientes = this.programador.ejecuciones.lista(a.carpeta, t.id, 3)
    const ult = recientes[0]
    const sigue = t.activa && a.oficina.agentes.some((x) => x.id === t.agente)
    const prox = sigue ? Programacion.proxima(t, ahora, this.sistema) : undefined
    o.proxima = prox ? Programacion.iso(prox) : null
    o.ultima = ult ? ejecucionJSON(ult) : null
    o.recientes = recientes.map(ejecucionCorta)
    o.corridas = recientes.length < 3 ? recientes.length : this.programador.ejecuciones.cuenta(a.carpeta, t.id)
    o.corriendo = this.programador.estaCorriendo(a.carpeta, t.id)
    // única: el instante en que le toca (aunque ya haya pasado), para mostrarlo en la zona que sea
    if (esUnica(t)) {
      const c = Programacion.instanteUnica(t, this.sistema)
      o.cuando = c ? Programacion.iso(c) : null
    }
    // la que espera: quién la vigila de verdad, hasta cuándo y, si la revisa su agente, la última revisión y la próxima
    if (esEspera(t)) {
      const fin = finEspera(t, this.sistema)
      o.fin = fin ? Programacion.iso(fin) : null
      const vigia = vigiaEfectivo(t, a.oficina)
      o.vigilaAhora = vigia
      const idV = Programador.prefijoVigia + t.id
      const rev = this.programador.ejecuciones.ultima(a.carpeta, idV)
      o.revision = rev ? { inicio: iso(rev.inicio), estado: rev.estado, ...(rev.estado === 'error' && rev.error ? { error: rev.error } : {}) } : null
      o.revisando = this.programador.estaCorriendo(a.carpeta, idV)
      const u = this.programador.ejecuciones.ultimaProgramada(a.carpeta, idV)
      o.proximaRevision = sigue && sigueEsperando(t) && vigia === 'agente' ? Programacion.iso(new Date(Math.max(ahora.getTime(), (u ?? 0) * 1000 + cadaEspera(t) * 1000))) : null
    }
    // salió de una charla: con quién era (para «Salió de un chat con…» y abrir esa charla)
    const de = charlaDe(t, a, this.s.store)
    if (de) o.charla = { agente: de.id, nombre: de.nombre }
    return o
  }

  private buscar(id: string, a: OficinaActiva): TareaProgramada {
    const t = a.oficina.tareas?.find((x) => x.id === id)
    if (!t) throw new ErrorAPI(404, 'No existe esa tarea.')
    return t
  }

  private listar(): Resp {
    const a = this.s.oficinas.requerirActiva()
    const ahora = this.reloj()
    return [200, { tareas: (a.oficina.tareas ?? []).map((t) => this.vista(t, a, ahora)) }]
  }

  private ver(id: string): Resp {
    const a = this.s.oficinas.requerirActiva()
    return [200, { tarea: this.vista(this.buscar(id, a), a, this.reloj()) }]
  }

  // MARK: cuerpo

  private static dias(v: unknown): number[] {
    if (!Array.isArray(v) || v.length === 0) throw new ErrorAPI(400, 'Elegí al menos un día (números del 1, lunes, al 7, domingo).')
    const out: number[] = []
    for (const x of v) {
      if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > 7 || out.includes(x)) {
        throw new ErrorAPI(400, 'Los días tienen que ser números del 1 (lunes) al 7 (domingo), sin repetir.')
      }
      out.push(x)
    }
    return out.sort((a, b) => a - b)
  }

  private static diasMes(v: unknown): number[] {
    if (!Array.isArray(v) || v.length === 0) throw new ErrorAPI(400, 'Elegí al menos un día del mes (números del 1 al 31).')
    const out: number[] = []
    for (const x of v) {
      if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > 31 || out.includes(x)) {
        throw new ErrorAPI(400, 'Los días del mes tienen que ser números del 1 al 31, sin repetir.')
      }
      out.push(x)
    }
    return out.sort((a, b) => a - b)
  }

  /** Meses (1…12) de una tarea por días del mes; null = todos (lo quita). */
  private static meses(v: unknown): number[] | null {
    if (v === null) return null
    if (!Array.isArray(v) || v.length === 0) throw new ErrorAPI(400, 'Elegí al menos un mes (números del 1, enero, al 12, diciembre), o null para todos.')
    const out: number[] = []
    for (const x of v) {
      if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > 12 || out.includes(x)) {
        throw new ErrorAPI(400, 'Los meses tienen que ser números del 1 (enero) al 12 (diciembre), sin repetir.')
      }
      out.push(x)
    }
    return out.sort((a, b) => a - b)
  }

  private static hora(v: unknown): string {
    const h = Validar.texto(v, 'hora', 5)!
    if (ValidarTareas.hora(h) === undefined) throw new ErrorAPI(400, 'La hora tiene que ser HH:MM (por ejemplo 08:00).')
    return h
  }

  /** Cada cuántas horas («por horas»); null = una vez por día (lo quita). */
  private static cadaHoras(v: unknown): number | null {
    if (v === null) return null
    if (typeof v !== 'number' || !ValidarTareas.cadasHoras.includes(v)) throw new ErrorAPI(400, ValidarTareas.mensajeCadaHoras)
    return v
  }

  /** Hasta qué hora corre una tarea por horas; null = hasta el final del día. */
  private static horaFin(v: unknown): string | null {
    if (v === null) return null
    const h = Validar.texto(v, 'horaFin', 5)!
    if (ValidarTareas.hora(h) === undefined) throw new ErrorAPI(400, 'La hora de fin tiene que ser HH:MM (por ejemplo 22:00).')
    return h
  }

  private static zona(v: unknown): string | undefined {
    const z = Validar.texto(v, 'zona', 64, false)
    if (z === undefined) return undefined
    if (!ValidarTareas.zonaValida(z)) throw new ErrorAPI(400, 'No conozco esa zona horaria (usá, por ejemplo, America/Argentina/Buenos_Aires).')
    return z
  }

  /** «ia»: {modelo, esfuerzo, skills, memoria, colegas, mcpLocales} de las corridas de la tarea (como en una charla).
   *  undefined = no vino (no cambia); null o {} = sin elección propia (los del agente). */
  private static ia(v: unknown): IATarea | null | undefined {
    if (v === undefined) return undefined
    if (v === null) return null
    if (!esObjeto(v)) throw new ErrorAPI(400, '«ia» tiene que ser un objeto con modelo, esfuerzo, skills, memoria, colegas o mcpLocales.')
    const e = eleccionCharla(v)
    return Object.keys(e).length > 0 ? e : null
  }

  /** «tipo»: "repetida" | "unica" (undefined si no vino). Devuelve si es única. */
  private static tipo(v: unknown): boolean | undefined {
    if (v === undefined || v === null) return undefined
    if (v === 'unica') return true
    if (v === 'repetida') return false
    throw new ErrorAPI(400, '«tipo» tiene que ser "repetida" o "unica".')
  }

  /** «espera» de una tarea que espera: {que, vigila?, cada?, hasta?} (o solo el texto de lo que espera). `previa`: la que
   *  ya tenía (al editar, lo que no viene queda como estaba). */
  private espera(v: unknown, previa: EsperaTarea | undefined, o: Oficina, zona: string): EsperaTarea {
    const x: Obj = typeof v === 'string' ? { que: v } : esObjeto(v) ? v : (() => { throw new ErrorAPI(400, '«espera» tiene que ser {que, vigila?, cada?, hasta?}.') })()
    const que = x.que === undefined && previa ? previa.que : Validar.texto(x.que, 'espera.que', ValidarTareas.maxQue)!
    let vigila: VigiaEspera
    if (x.vigila === undefined || x.vigila === null) vigila = previa?.vigila ?? (secretariaActiva(o) ? 'secretaria' : 'agente')
    else if (x.vigila === 'secretaria' || x.vigila === 'agente') vigila = x.vigila
    else throw new ErrorAPI(400, '«vigila» tiene que ser "secretaria" o "agente".')
    if (vigila === 'secretaria' && x.vigila === 'secretaria' && !secretariaActiva(o)) {
      throw new ErrorAPI(400, 'Esta oficina no tiene una secretaría revisando: que la vigile el agente de la tarea («vigila": "agente").')
    }
    const e: EsperaTarea = { que, vigila }
    // «cada vez que pase»: vuelve a esperar después de cada corrida; puede no tener fecha límite
    if (x.repite !== undefined && x.repite !== null && typeof x.repite !== 'boolean') throw new ErrorAPI(400, '«repite» tiene que ser verdadero o falso.')
    const repite = typeof x.repite === 'boolean' ? x.repite : previa?.repite === true
    if (repite) e.repite = true
    if (x.cada === null) { /* vuelve al de siempre */ }
    else if (x.cada !== undefined) {
      if (typeof x.cada !== 'number' || !ValidarTareas.cadaValido(x.cada)) throw new ErrorAPI(400, ValidarTareas.mensajeCada)
      e.cada = x.cada
    } else if (previa?.cada !== undefined) e.cada = previa.cada
    if (vigila === 'secretaria') delete e.cada
    const hoy = Programacion.textoDia(this.reloj(), zona)
    if (x.hasta === null && repite) { /* sin fecha límite */ }
    else if (x.hasta === undefined || x.hasta === null) {
      const h = previa ? previa.hasta : repite ? undefined : hastaEnDias(this.reloj(), zona)
      if (h !== undefined) e.hasta = h
      else if (!repite) e.hasta = hastaEnDias(this.reloj(), zona)
    } else {
      e.hasta = Validar.texto(x.hasta, 'hasta', 10)!
      if (Programacion.diaCalendario(e.hasta) === undefined) throw new ErrorAPI(400, 'Hasta cuándo esperar va como AAAA-MM-DD (por ejemplo 2026-12-31).')
    }
    if (e.hasta !== undefined && e.hasta < hoy && (x.hasta !== undefined || !previa)) throw new ErrorAPI(400, 'Hasta cuándo esperar tiene que ser hoy o más adelante.')
    if (e.hasta !== undefined && e.hasta > hastaEnDias(this.reloj(), zona, ValidarTareas.maxDias)) throw new ErrorAPI(400, 'Una tarea puede esperar hasta un año (o, si espera cada vez, sin fecha límite).')
    return e
  }

  private static fecha(v: unknown): string {
    const f = Validar.texto(v, 'fecha', 10)!
    if (Programacion.diaCalendario(f) === undefined) throw new ErrorAPI(400, 'La fecha tiene que ser AAAA-MM-DD (por ejemplo 2026-11-20).')
    return f
  }

  private static booleano(v: unknown, campo: string): boolean | undefined {
    if (v === undefined || v === null) return undefined
    if (typeof v !== 'boolean') throw new ErrorAPI(400, `«${campo}» tiene que ser verdadero o falso.`)
    return v
  }

  /** Opcional: `{reunion, pendiente}` («Convertir en tarea» desde el acta) o `{chat}` («Sacar tareas» de una charla de la
   *  oficina activa). */
  private origen(v: unknown): OrigenTarea | undefined {
    if (v === undefined || v === null) return undefined
    const malo = () => new ErrorAPI(400, '«origen» tiene que ser {reunion, pendiente} o {chat}.')
    if (!esObjeto(v)) throw malo()
    let o: OrigenTarea
    if (v.chat !== undefined) {
      if (typeof v.chat !== 'string') throw malo()
      o = { chat: v.chat.toLowerCase() }
      if (!ValidarTareas.origenValido(o)) throw malo()
      const act = this.s.oficinas.requerirActiva()
      if (this.s.store.oficinaDe(o.chat) !== act.carpeta) throw new ErrorAPI(400, 'Esa charla no es de esta oficina.')
      return o
    }
    if (typeof v.reunion !== 'string' || typeof v.pendiente !== 'number' || !Number.isInteger(v.pendiente)) throw malo()
    o = { reunion: v.reunion.toLowerCase(), pendiente: v.pendiente }
    if (!ValidarTareas.origenValido(o)) throw malo()
    return o
  }

  // MARK: altas, cambios y bajas

  /** Cuerpo de tareas: con archivos adjuntos (base64) puede ser más grande. */
  private cuerpo(body?: Buffer): Obj {
    if (body && body.length > maxBody) {
      // grande solo si trae adjuntos: si no es JSON o no los trae, 413 como siempre
      let d: unknown
      try { d = JSON.parse(body.toString('utf8')) } catch {}
      if (!esObjeto(d) || d.archivos === undefined) throw new ErrorAPI(413, 'pedido demasiado grande')
    }
    return objeto(body, Adjuntos.maxBody)
  }

  /** «quitarArchivos»: rutas de adjuntos que la tarea deja de llevar (los archivos quedan en la carpeta). */
  private static quitar(v: unknown): string[] {
    if (v === undefined || v === null) return []
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new ErrorAPI(400, '«quitarArchivos» tiene que ser una lista de rutas.')
    return v as string[]
  }

  /** Guarda los adjuntos nuevos de una tarea del agente (que tiene que existir en la oficina activa). */
  private guardarAdjuntos(archivos: Adjunto[], agente: string): string[] {
    if (archivos.length === 0) return []
    const a = this.s.oficinas.requerirActiva()
    if (!a.oficina.agentes.some((x) => x.id === agente)) throw new ErrorAPI(404, 'No existe ese agente.')
    return Adjuntos.guardar(a, `tareas/${agente}`, archivos)
  }

  private async crear(body?: Buffer): Promise<Resp> {
    const d = this.cuerpo(body)
    const agente = Validar.texto(d.agente, 'agente', 41)!
    const nombre = Validar.texto(d.nombre, 'nombre', ValidarTareas.maxNombre)!
    const consigna = Validar.texto(d.consigna, 'consigna', ValidarTareas.maxConsigna)!
    // única: {tipo: "unica", fecha, hora} o {tipo: "unica", ahora: true}; repetida (por defecto): {dias, hora} o {diasMes, hora}
    if (d.fecha !== undefined && (d.dias !== undefined || d.diasMes !== undefined)) throw new ErrorAPI(400, 'Elegí días (si se repite) o una fecha (si es una sola vez), no las dos cosas.')
    if (d.dias !== undefined && d.diasMes !== undefined) throw new ErrorAPI(400, 'Elegí días de la semana o días del mes, no las dos cosas.')
    if (d.meses !== undefined && d.meses !== null && d.diasMes === undefined) throw new ErrorAPI(400, 'Los meses van con días del mes (diasMes): por ejemplo el 1 de enero, abril, julio y octubre.')
    const meses = d.meses === undefined ? null : TareasRouter.meses(d.meses)
    // por horas: {dias, hora (la primera), cadaHoras, horaFin?}
    const cadaHoras = d.cadaHoras === undefined ? null : TareasRouter.cadaHoras(d.cadaHoras)
    const horaFin = d.horaFin === undefined ? null : TareasRouter.horaFin(d.horaFin)
    if (horaFin !== null && cadaHoras === null) throw new ErrorAPI(400, 'La hora de fin (horaFin) va con cada cuántas horas (cadaHoras).')
    if (cadaHoras !== null && (d.diasMes !== undefined || d.fecha !== undefined || d.tipo === 'unica' || d.tipo === 'espera' || (d.espera !== undefined && d.espera !== null))) {
      throw new ErrorAPI(400, 'Cada tantas horas va solo en una tarea que se repite por días de la semana.')
    }
    const ahoraPedido = TareasRouter.booleano(d.ahora, 'ahora') ?? false
    // que espera: {tipo: "espera", espera: {que, vigila?, cada?, hasta?}}, sin días, fecha ni hora
    const conEspera = d.tipo === 'espera' || (d.tipo === undefined && d.espera !== undefined && d.espera !== null)
    if (conEspera) {
      if (d.dias !== undefined || d.diasMes !== undefined || d.fecha !== undefined || d.meses !== undefined || d.hora !== undefined || ahoraPedido) {
        throw new ErrorAPI(400, 'Una tarea que espera algo no lleva días, fecha ni hora: arranca cuando pasa lo que espera.')
      }
      if (d.espera === undefined || d.espera === null) throw new ErrorAPI(400, 'Contá qué tiene que pasar para que arranque («espera»).')
    }
    const unica = conEspera ? false : TareasRouter.tipo(d.tipo) ?? (d.fecha !== undefined || ahoraPedido)
    if (ahoraPedido && !unica) throw new ErrorAPI(400, '«ahora» es solo para tareas de una sola vez.')
    const zona = TareasRouter.zona(d.zona) ?? this.sistema
    let dias: number[], hora: string, fecha: string | undefined, diasMes: number[] | undefined
    if (unica) {
      if (d.diasMes !== undefined) throw new ErrorAPI(400, 'Una tarea de una sola vez no lleva días del mes.')
      dias = []
      if (ahoraPedido) {
        fecha = Programacion.textoDia(this.reloj(), zona)
        hora = Programacion.textoHora(this.reloj(), zona)
      } else {
        fecha = TareasRouter.fecha(d.fecha)
        hora = TareasRouter.hora(d.hora)
      }
    } else if (conEspera) {
      dias = []
      hora = ''
    } else if (d.diasMes !== undefined) {
      dias = []
      diasMes = TareasRouter.diasMes(d.diasMes)
      hora = TareasRouter.hora(d.hora)
    } else {
      dias = TareasRouter.dias(d.dias)
      hora = TareasRouter.hora(d.hora)
    }
    const espera = conEspera ? this.espera(d.espera, undefined, this.s.oficinas.requerirActiva().oficina, zona) : undefined
    const activa = TareasRouter.booleano(d.activa, 'activa') ?? true
    const origen = this.origen(d.origen)
    const ia = TareasRouter.ia(d.ia)
    const pedidoId = Validar.texto(d.id, 'id', 41, false)
    if (pedidoId !== undefined && !Slug.valido(pedidoId)) throw new ErrorAPI(400, 'Id de tarea inválido (usá minúsculas, números y guiones).')
    const adjuntos = this.guardarAdjuntos(Adjuntos.leer(d.archivos), agente)
    const ahora = Programacion.iso(this.reloj())
    const [t, a] = this.s.oficinas.modificar((o) => {
      if (!o.agentes.some((x) => x.id === agente)) throw new ErrorAPI(404, 'No existe ese agente.')
      const ts = o.tareas ?? []
      ValidarTareas.hayLugar(ts)
      const usados = new Set(ts.map((x) => x.id))
      if (pedidoId !== undefined && usados.has(pedidoId)) throw new ErrorAPI(409, 'Ya hay una tarea con ese id.')
      const id = pedidoId ?? Slug.unico(nombre, usados, 'tarea')
      const t: TareaProgramada = { id, agente, nombre, consigna, dias, hora, zona, activa, creada: ahora, desde: ahora }
      if (origen) t.origen = origen
      if (fecha !== undefined) t.fecha = fecha
      if (diasMes !== undefined) t.diasMes = diasMes
      if (diasMes !== undefined && meses !== null) t.meses = meses
      if (cadaHoras !== null) t.cadaHoras = cadaHoras
      if (horaFin !== null) t.horaFin = horaFin
      if (adjuntos.length > 0) t.archivos = adjuntos
      if (ia) t.ia = ia
      if (espera) t.espera = espera
      ts.push(t)
      o.tareas = ts
      return t
    })
    // una única cuya hora ya llegó («ahora» o una hora pasada) arranca enseguida, sin esperar la vuelta del programador
    if (esUnica(t) && t.activa) {
      const i = Programacion.instanteUnica(t, this.sistema)
      const def = a.oficina.agentes.find((x) => x.id === t.agente)
      if (i !== undefined && i <= this.reloj() && def) {
        try { await this.programador.correrUnica(a, t, def) } catch {}
      }
    }
    // la que vigila su agente: la primera revisión enseguida (puede que ya haya pasado), sin esperar la vuelta
    if (esEspera(t) && t.activa) await this.programador.revisar()
    return [200, { tarea: this.vista(t, a, this.reloj()) }]
  }

  private editar(id: string, body?: Buffer): Resp {
    const d = this.cuerpo(body)
    const nombre = Validar.texto(d.nombre, 'nombre', ValidarTareas.maxNombre, false)
    const consigna = Validar.texto(d.consigna, 'consigna', ValidarTareas.maxConsigna, false)
    const dias = d.dias === undefined ? undefined : TareasRouter.dias(d.dias)
    const diasMes = d.diasMes === undefined ? undefined : TareasRouter.diasMes(d.diasMes)
    if (dias !== undefined && diasMes !== undefined) throw new ErrorAPI(400, 'Elegí días de la semana o días del mes, no las dos cosas.')
    const meses = d.meses === undefined ? undefined : TareasRouter.meses(d.meses)
    if (meses && dias !== undefined) throw new ErrorAPI(400, 'Los meses van con días del mes, no con días de la semana.')
    const hora = d.hora === undefined ? undefined : TareasRouter.hora(d.hora)
    const cadaHoras = d.cadaHoras === undefined ? undefined : TareasRouter.cadaHoras(d.cadaHoras)
    const horaFin = d.horaFin === undefined ? undefined : TareasRouter.horaFin(d.horaFin)
    if (cadaHoras && (diasMes !== undefined || d.fecha !== undefined)) throw new ErrorAPI(400, 'Cada tantas horas va solo en una tarea que se repite por días de la semana.')
    const zona = TareasRouter.zona(d.zona)
    const activa = TareasRouter.booleano(d.activa, 'activa')
    const tipoPedido = d.tipo === 'espera' ? undefined : TareasRouter.tipo(d.tipo)
    if (d.fecha !== undefined && (dias !== undefined || diasMes !== undefined)) throw new ErrorAPI(400, 'Elegí días (si se repite) o una fecha (si es una sola vez), no las dos cosas.')
    const fecha = d.fecha === undefined ? undefined : TareasRouter.fecha(d.fecha)
    const ia = TareasRouter.ia(d.ia)
    const pideEspera = d.tipo === 'espera'
    const tipo = pideEspera ? undefined : tipoPedido
    const quitar = TareasRouter.quitar(d.quitarArchivos)
    const nuevos = Adjuntos.leer(d.archivos)
    let adjuntos: string[] = []
    if (nuevos.length > 0) {
      const t0 = this.buscar(id, this.s.oficinas.requerirActiva())
      const quedan = (t0.archivos ?? []).filter((r) => !quitar.includes(r)).length
      if (quedan + nuevos.length > Adjuntos.maxArchivos) throw new ErrorAPI(400, `Una tarea puede llevar hasta ${Adjuntos.maxArchivos} archivos.`)
      adjuntos = this.guardarAdjuntos(nuevos, t0.agente)
    }
    const ahora = Programacion.iso(this.reloj())
    const [t, a] = this.s.oficinas.modificar((o) => {
      const i = o.tareas?.findIndex((x) => x.id === id) ?? -1
      if (i < 0) throw new ErrorAPI(404, 'No existe esa tarea.')
      const t: TareaProgramada = { ...o.tareas![i]! }
      let cambioHorario = false
      // de un tipo al otro solo entre repetida y única: la que espera nace así (y se queda así)
      if (pideEspera !== esEspera(t) && (pideEspera || tipoPedido !== undefined)) throw new ErrorAPI(400, 'Una tarea que espera algo no se puede pasar a otro tipo (ni al revés): creá otra.')
      if (esEspera(t) && (dias !== undefined || diasMes !== undefined || meses !== undefined || fecha !== undefined || hora !== undefined || cadaHoras || horaFin)) {
        throw new ErrorAPI(400, 'Una tarea que espera algo no lleva días, fecha ni hora: cambiale lo que espera o hasta cuándo.')
      }
      if (!esEspera(t) && d.espera !== undefined) throw new ErrorAPI(400, '«espera» va solo en una tarea que espera algo.')
      if (quitar.length > 0 || adjuntos.length > 0) {
        const lista = (t.archivos ?? []).filter((r) => !quitar.includes(r)).concat(adjuntos)
        if (lista.length > Adjuntos.maxArchivos) throw new ErrorAPI(400, `Una tarea puede llevar hasta ${Adjuntos.maxArchivos} archivos.`)
        if (lista.length > 0) t.archivos = lista
        else delete t.archivos
      }
      if (nombre !== undefined) t.nombre = nombre
      if (consigna !== undefined) t.consigna = consigna
      if (ia === null) delete t.ia
      else if (ia !== undefined) t.ia = ia
      if (esEspera(t)) {
        // cambiarle lo que espera, quién la vigila o hasta cuándo, o reanudarla, la pone a esperar de nuevo
        const antes = t.espera
        const nueva = d.espera !== undefined ? this.espera(d.espera, antes, o, t.zona ?? this.sistema) : antes
        const cambio = JSON.stringify([nueva.que, nueva.vigila, nueva.cada, nueva.hasta ?? null, !!nueva.repite]) !== JSON.stringify([antes.que, antes.vigila, antes.cada, antes.hasta ?? null, !!antes.repite])
        const reanuda = activa === true && !sigueEsperando(t)
        if (cambio || reanuda) {
          if (activa !== false && !o.agentes.some((x) => x.id === t.agente)) throw new ErrorAPI(409, 'El agente de esta tarea ya no está en la oficina.')
          const hoy = Programacion.textoDia(this.reloj(), t.zona ?? this.sistema)
          if (nueva.hasta !== undefined && nueva.hasta < hoy) throw new ErrorAPI(400, 'Ya pasó el día hasta el que esperaba: elegí otra fecha («espera.hasta»).')
          t.espera = {
            que: nueva.que, vigila: nueva.vigila, ...(nueva.hasta !== undefined ? { hasta: nueva.hasta } : {}), ...(nueva.cada !== undefined ? { cada: nueva.cada } : {}),
            ...(nueva.repite ? { repite: true, ...(antes.veces !== undefined ? { veces: antes.veces } : {}), ...(antes.ultimaVez !== undefined ? { ultimaVez: antes.ultimaVez } : {}) } : {}),
          }
          delete t.hecha
          t.activa = activa ?? true
          t.desde = ahora
        } else if (activa !== undefined) t.activa = activa
        o.tareas![i] = t
        return t
      }
      // pasar de un tipo al otro
      const unica = tipo ?? (fecha !== undefined ? true : dias !== undefined || diasMes !== undefined ? false : esUnica(t))
      if (unica && !esUnica(t)) {
        if (fecha === undefined) throw new ErrorAPI(400, 'Para que se haga una sola vez, elegí la fecha.')
        t.fecha = fecha
        t.dias = []
        delete t.diasMes
        delete t.meses
        delete t.cadaHoras
        delete t.horaFin
        cambioHorario = true
      } else if (!unica && esUnica(t)) {
        if (dias === undefined && diasMes === undefined) throw new ErrorAPI(400, 'Para que se repita, elegí los días.')
        delete t.fecha
        delete t.hecha
        if (diasMes !== undefined) { t.dias = []; t.diasMes = diasMes; if (meses) t.meses = meses } else t.dias = dias!
        cambioHorario = true
      } else if (unica) {
        if (dias !== undefined || diasMes !== undefined || meses) throw new ErrorAPI(400, 'Una tarea de una sola vez no lleva días: cambiale la fecha.')
        if (cadaHoras || horaFin) throw new ErrorAPI(400, 'Una tarea de una sola vez no corre cada tantas horas.')
        if (fecha !== undefined && fecha !== t.fecha) {
          t.fecha = fecha
          cambioHorario = true
        }
      } else {
        if (fecha !== undefined) throw new ErrorAPI(400, 'Una tarea que se repite no lleva fecha: cambiale los días.')
        if (dias !== undefined && (t.diasMes !== undefined || JSON.stringify(dias) !== JSON.stringify(t.dias))) {
          t.dias = dias
          delete t.diasMes
          delete t.meses
          cambioHorario = true
        }
        if (diasMes !== undefined && JSON.stringify(diasMes) !== JSON.stringify(t.diasMes)) {
          t.dias = []
          t.diasMes = diasMes
          cambioHorario = true
        }
        // por días del mes no corre por horas: pasar a mensual lo quita
        if (diasMes !== undefined && t.cadaHoras !== undefined) {
          delete t.cadaHoras
          delete t.horaFin
          cambioHorario = true
        }
        if (meses !== undefined && JSON.stringify(meses ?? undefined) !== JSON.stringify(t.meses)) {
          if (meses && t.diasMes === undefined) throw new ErrorAPI(400, 'Los meses van con días del mes: elegí también los días (diasMes).')
          if (meses) t.meses = meses
          else delete t.meses
          cambioHorario = true
        }
      }
      if (hora !== undefined && hora !== t.hora) {
        t.hora = hora
        cambioHorario = true
      }
      if (!unica && diasMes === undefined) {
        if (cadaHoras !== undefined && (cadaHoras ?? undefined) !== t.cadaHoras) {
          if (cadaHoras !== null && t.diasMes !== undefined) throw new ErrorAPI(400, 'Cada tantas horas va solo en una tarea que se repite por días de la semana.')
          if (cadaHoras === null) { delete t.cadaHoras; delete t.horaFin } else t.cadaHoras = cadaHoras
          cambioHorario = true
        }
        if (horaFin !== undefined && (horaFin ?? undefined) !== t.horaFin) {
          if (horaFin !== null && t.cadaHoras === undefined) throw new ErrorAPI(400, 'La hora de fin (horaFin) va con cada cuántas horas (cadaHoras).')
          if (horaFin === null) delete t.horaFin
          else t.horaFin = horaFin
          cambioHorario = true
        }
      }
      if (zona !== undefined && zona !== t.zona) {
        t.zona = zona
        cambioHorario = true
      }
      // una única hecha a la que le cambian el horario vuelve a estar pendiente (y activa, salvo que la pausen)
      if (esUnica(t) && t.hecha !== undefined && cambioHorario) {
        delete t.hecha
        if (activa === undefined) t.activa = true
      }
      if (activa !== undefined) {
        if (activa && !t.activa) {
          if (!o.agentes.some((x) => x.id === t.agente)) throw new ErrorAPI(409, 'El agente de esta tarea ya no está en la oficina.')
          if (esUnica(t) && t.hecha !== undefined) {
            throw new ErrorAPI(409, 'Esta tarea ya se hizo. Cambiale la fecha o la hora para que se haga de nuevo, o usá «Hacer ahora».')
          }
          cambioHorario = true
        }
        t.activa = activa
      }
      if (esUnica(t) && t.activa && !o.agentes.some((x) => x.id === t.agente)) {
        throw new ErrorAPI(409, 'El agente de esta tarea ya no está en la oficina.')
      }
      // una tarea movida o reactivada no se pone al día con el horario que ya pasó hoy
      if (cambioHorario) t.desde = ahora
      o.tareas![i] = t
      return t
    })
    return [200, { tarea: this.vista(t, a, this.reloj()) }]
  }

  private borrar(id: string): Resp {
    const a = this.s.oficinas.requerirActiva()
    this.buscar(id, a)
    if (this.programador.estaCorriendo(a.carpeta, id)) throw new ErrorAPI(409, 'La tarea está corriendo ahora. Esperá a que termine para borrarla.')
    this.s.oficinas.modificar((o) => {
      if (!o.tareas?.some((x) => x.id === id)) throw new ErrorAPI(404, 'No existe esa tarea.')
      o.tareas = o.tareas.filter((x) => x.id !== id)
      if (o.tareas.length === 0) delete o.tareas
    })
    try { this.programador.ejecuciones.borrar(a.carpeta, id) } catch {}
    return [200, { ok: true }]
  }

  // MARK: corridas

  private async correr(id: string): Promise<Resp> {
    const a = this.s.oficinas.requerirActiva()
    const t = this.buscar(id, a)
    const def = a.oficina.agentes.find((x) => x.id === t.agente)
    if (!def) throw new ErrorAPI(409, 'El agente de esta tarea ya no está en la oficina.')
    const ej = await this.programador.correrAhora(a, t, def)
    return [202, { ejecucion: ejecucionJSON(ej) }]
  }

  private async revisarAhora(id: string): Promise<Resp> {
    const a = this.s.oficinas.requerirActiva()
    const t = this.buscar(id, a)
    if (!esEspera(t)) throw new ErrorAPI(400, 'Solo una tarea que espera algo se revisa.')
    const def = a.oficina.agentes.find((x) => x.id === t.agente)
    if (!def) throw new ErrorAPI(409, 'El agente de esta tarea ya no está en la oficina.')
    const ej = await this.programador.vigilarAhora(a, t, def)
    return [202, { ejecucion: ejecucionJSON(ej) }]
  }

  private ejecucionesDe(id: string): Resp {
    const a = this.s.oficinas.requerirActiva()
    this.buscar(id, a)
    return [200, { ejecuciones: this.programador.ejecuciones.lista(a.carpeta, id, 20).map(ejecucionJSON) }]
  }
}

// MARK: - módulo

/** El programador (undefined hasta que se instala el módulo de tareas). */
export const programadorDe = (s: Servicios) => s.huecos.programador as Programador | undefined

export function instalar(s: Servicios) {
  const prog = new Programador(s)
  prog.preparar()
  s.huecos.programador = prog
  s.permisosTareas = () => ({
    pendientes: (o) => prog.pendientesPermiso(o),
    responder: (o, id, d) => prog.responderPermiso(o, id, d),
  })
  s.router.tareas = new TareasRouter(s, prog)
  s.validaciones.push((o) => ValidarTareas.validar(o))

  // una tarea que falla deja un aviso «te necesita» (y la notificación nativa, vía el canal). Las que terminan bien dejan
  // una entrega (la crea el programador), que la reemplaza en la bandeja; salvo una que corrió sola y marcó que no hay
  // novedades ni pendientes.
  // las revisiones de una tarea que espera no dejan entrega; si encontraron lo que esperaba, la tarea arranca
  prog.sinEntregar((tarea) => tarea.startsWith(Programador.prefijoVigia))
  prog.alTerminar((e) => prog.alTerminarVigia(e))
  prog.alTerminar((e) => {
    if (e.estado === 'ok') return
    // una revisión que falla no avisa cada vez: se ve en la tarea («Última revisión: falló») y se reintenta en la próxima
    if (e.tarea.startsWith(Programador.prefijoVigia)) return
    const of = s.oficinas.activa()?.oficina
    const t = of?.tareas?.find((x) => x.id === e.tarea)
    const tarea = t?.nombre ?? nombreCorrida(e.tarea)
    const act = s.oficinas.activa()
    const de = t && act ? charlaDe(t, act, s.store) : undefined
    const texto = `«${tarea}» falló: ` + (e.error ?? 'error') + (de ? ` (salió de un chat con ${de.nombre})` : '')
    const av = s.avisos.crear({ oficina: e.oficina, tipo: 'error', agente: e.agente, texto, ref: e.sid })
    if (av) s.avisos.emitir(av, of?.agentes.find((a) => a.id === e.agente)?.nombre ?? e.agente)
  })

  s.alAbrir.push(async (a) => { prog.retomarRespondidas(a.carpeta) })
  s.alArrancar.push(() => { prog.iniciar(); const a = s.oficinas.activa(); if (a) prog.retomarRespondidas(a.carpeta) })
  // Swift: programador.detener → mcp.cerrar → runner.shutdown → programador.esperar
  s.alCerrar.unshift(() => prog.detener())
  s.despuesDeProcesos.push(() => prog.esperar())
}

/** Si la tarea salió de una charla de la oficina: el agente de esa charla (si todavía está). */
function charlaDe(t: TareaProgramada, a: OficinaActiva, store: Servicios['store']): AgenteDef | undefined {
  if (!t.origen || !('chat' in t.origen)) return undefined
  const id = store.agenteDe(t.origen.chat)
  return id === undefined ? undefined : a.oficina.agentes.find((x) => x.id === id)
}

registrarModulo('tareas', 40, instalar)
