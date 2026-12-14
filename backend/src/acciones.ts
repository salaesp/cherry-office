// Acciones hacia afuera con aprobación de la persona (Acciones.swift + AccionesStore.swift): un agente PROPONE usar una
// herramienta de actuar de un conector (mandar un mail, crear un evento) y recién cuando la persona la aprueba se ejecuta,
// con el Programador y SOLO esa herramienta habilitada. Con el juez en modo activo (decisiones.ts), lo reversible que el
// juez deja pasar se ejecuta solo. Una acción hecha se puede DESHACER: se guarda el comienzo de lo que devolvió la
// herramienta (`salida`, con el id de lo creado) y una corrida del mismo agente la revierte con sus herramientas de actuar.
// `Acciones.actuar/herramientasMCP` (nombres) están en permisos.ts.
import { mcpDe, sanear } from './consultas.js'
import { iso } from './entregas.js'
import { ErrorAPI } from './errores.js'
import { Juez, decisionesDe, type AlDejarPasar } from './decisiones.js'
import { jsonCompacto } from './json-swift.js'
import { esObjeto, type Obj } from './json.js'
import { MCPResultados, pedidoDe, type IdentidadMCP, type MCPHerramientas, type MCPResultado } from './mcp-protocolo.js'
import { OficinaStore, type AgenteDef, type Oficina } from './oficina.js'
import type { OficinaActiva } from './oficinas.js'
import { Acciones as AccionesPermisos, TodosConectores, cortoHerramienta } from './permisos.js'
import { Programador, type Ejecucion } from './programador.js'
import type { Entrega } from './entregas.js'
import type { Servicios } from './servicios.js'
import { CambiosPropuesta } from './cambios-propuesta.js'
import { num, txt, type Fila, type SQLValor } from './sqlite.js'
import type { Store } from './store.js'
import { largo, prefijo } from './validar.js'

// MARK: - store

export type AccionPropuesta = {
  id: number
  oficina: string
  agente: string
  sid: string
  entrega?: number
  herramienta: string
  resumen: string
  /** Objeto JSON como texto. */
  detalle: string
  estado: string
  resultado?: string
  ejecucion?: number
  /** De dónde salió (objeto JSON como texto: de, por, cuando, cita), si el agente lo contó. */
  origen?: string
  /** Lo que ya comprobó el agente («miré tu calendario: ese horario está libre»), si lo contó. */
  nota?: string
  /** Cómo leer un cambio en una planilla (objeto JSON como texto: nombre, hoja, fila, columnas, antes), si el agente lo contó. */
  planilla?: string
  /** El comienzo de lo que devolvió la herramienta al ejecutarse (para deshacerla: ahí viene el id de lo creado). */
  salida?: string
  /** Por qué no se pudo deshacer, si se intentó y falló. */
  noDeshecha?: string
  /** Por qué la descartó la persona, si lo dijo (una clave de `motivosDescarte`). */
  motivo?: string
  /** Los cambios de un toque que se le proponen a la persona (cambios-propuesta.ts, lista JSON como texto), si ya se pensaron. */
  cambios?: string
  /** Una respuesta o un mail ya escrito (objeto JSON como texto: para, asunto, texto, cc?, estilo?, como?): la persona lo
   *  lee y lo cambia en la tarjeta, y elige mandarlo o guardarlo como borrador (docs/plan-proactiva.md, etapa 3). */
  mail?: string
  creada: number
  actualizada: number
}

/** `deshaciendo` → `deshecha` (o vuelve a `hecha` con `noDeshecha` si no se pudo). */
export const estadosAccion = ['pendiente', 'ejecutando', 'hecha', 'error', 'descartada', 'deshaciendo', 'deshecha']

/** Por qué se descartó una propuesta (un toque, opcional): lo ve quien la propuso la próxima vez, para proponer mejor. */
export const motivosDescarte: Record<string, string> = {
  hecho: 'ya estaba hecho', no_es: 'no le corresponde', no_interesa: 'no le interesa', menos: 'quiere menos propuestas como esta',
}
/** «descartada (no le interesa)» para las consignas de quien propone. */
export const textoDescarte = (a: Pick<AccionPropuesta, 'motivo'>) => a.motivo && motivosDescarte[a.motivo] ? `: ${motivosDescarte[a.motivo]}` : ''

/** El mail ya escrito de una acción: {para, asunto, texto, cc?, estilo?, como?}. */
export type MailAccion = { para: string; asunto: string; texto: string; cc?: string; estilo?: boolean; como?: 'mandar' | 'borrador' }

export function mailDe(a: Pick<AccionPropuesta, 'mail'>): MailAccion | undefined {
  try { const m = a.mail ? JSON.parse(a.mail) : undefined; return esObjeto(m) && typeof m.texto === 'string' ? m as MailAccion : undefined } catch { return undefined }
}

/** Lo que nunca va en un mail que escribe un agente: números de tarjeta (con su dígito verificador) y claves. Devuelve qué
 *  es, o undefined si no hay nada de eso. */
export function datoVedado(texto: string): string | undefined {
  for (const m of texto.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const d = m[0].replace(/\D/g, '')
    if (d.length < 13 || d.length > 19) continue
    let suma = 0
    for (let i = 0; i < d.length; i++) { let x = Number(d[d.length - 1 - i]); if (i % 2) { x *= 2; if (x > 9) x -= 9 }; suma += x }
    if (suma % 10 === 0) return 'un número de tarjeta'
  }
  if (/\b(contrase[ñn]a|clave|password|pin|token|cvv|cvc)\b\s*(es|:|=)\s*\S{3,}/i.test(texto)) return 'una clave'
  return undefined
}

export function accionJSON(a: AccionPropuesta): Obj {
  let detalle: unknown = {}
  try { const d = JSON.parse(a.detalle); if (esObjeto(d)) detalle = d } catch {}
  let origen: unknown = null
  try { const d = a.origen ? JSON.parse(a.origen) : null; if (esObjeto(d)) origen = d } catch {}
  let planilla: unknown = null
  try { const d = a.planilla ? JSON.parse(a.planilla) : null; if (esObjeto(d)) planilla = d } catch {}
  return {
    id: a.id, agente: a.agente, sid: a.sid, herramienta: a.herramienta, resumen: a.resumen, detalle, estado: a.estado,
    creada: iso(a.creada), actualizada: iso(a.actualizada),
    entrega: a.entrega ?? null, resultado: a.resultado ?? null, ejecucion: a.ejecucion ?? null,
    origen, nota: a.nota ?? null, planilla, noDeshecha: a.noDeshecha ?? null, motivo: a.motivo ?? null, mail: mailDe(a) ?? null,
    cambios: CambiosPropuesta.guardados(a.cambios) ?? null,
  }
}

const columnas = 'id,oficina,agente,sid,entrega,herramienta,resumen,detalle,estado,resultado,ejecucion,origen,nota,planilla,salida,nodeshecha,motivo,mail,cambios,creada,actualizada'

function deFila(f: Fila): AccionPropuesta {
  const a: AccionPropuesta = {
    id: num(f.id), oficina: txt(f.oficina), agente: txt(f.agente), sid: txt(f.sid), herramienta: txt(f.herramienta),
    resumen: txt(f.resumen), detalle: txt(f.detalle), estado: txt(f.estado), creada: num(f.creada), actualizada: num(f.actualizada),
  }
  if (f.entrega !== null && f.entrega !== undefined) a.entrega = num(f.entrega)
  if (f.resultado !== null && f.resultado !== undefined) a.resultado = txt(f.resultado)
  if (f.ejecucion !== null && f.ejecucion !== undefined) a.ejecucion = num(f.ejecucion)
  if (f.origen !== null && f.origen !== undefined && txt(f.origen) !== '') a.origen = txt(f.origen)
  if (f.nota !== null && f.nota !== undefined && txt(f.nota) !== '') a.nota = txt(f.nota)
  if (f.planilla !== null && f.planilla !== undefined && txt(f.planilla) !== '') a.planilla = txt(f.planilla)
  if (f.salida !== null && f.salida !== undefined && txt(f.salida) !== '') a.salida = txt(f.salida)
  if (f.nodeshecha !== null && f.nodeshecha !== undefined && txt(f.nodeshecha) !== '') a.noDeshecha = txt(f.nodeshecha)
  if (f.motivo !== null && f.motivo !== undefined && txt(f.motivo) !== '') a.motivo = txt(f.motivo)
  if (f.mail !== null && f.mail !== undefined && txt(f.mail) !== '') a.mail = txt(f.mail)
  if (f.cambios !== null && f.cambios !== undefined && txt(f.cambios) !== '') a.cambios = txt(f.cambios)
  return a
}

/** Tabla `acciones` (extensión de Store en Swift). */
export class AccionesStore {
  /** Acciones que se están aprobando ahora (evita que dos pedidos aprueben la misma). */
  readonly tomadas = new Set<string>()

  private columnasListas = false

  constructor(private readonly store: Store) { this.preparar() }

  preparar() {
    this.store.db.exec(`
    CREATE TABLE IF NOT EXISTS acciones (
      id INTEGER PRIMARY KEY AUTOINCREMENT, oficina TEXT NOT NULL, agente TEXT NOT NULL, sid TEXT NOT NULL,
      entrega INTEGER, herramienta TEXT NOT NULL, resumen TEXT NOT NULL, detalle TEXT NOT NULL DEFAULT '{}',
      estado TEXT NOT NULL,
      resultado TEXT, ejecucion INTEGER, creada REAL NOT NULL, actualizada REAL NOT NULL);
    CREATE INDEX IF NOT EXISTS acciones_entrega ON acciones(entrega);
    `)
    if (this.columnasListas) return
    // origen, nota y planilla llegaron después: las bases viejas no las tienen
    const cols = this.store.db.query("SELECT name FROM pragma_table_info('acciones')").map((f) => txt(f.name))
    for (const c of ['origen', 'nota', 'planilla', 'salida', 'nodeshecha', 'motivo', 'mail', 'cambios']) if (!cols.includes(c)) this.store.db.exec(`ALTER TABLE acciones ADD COLUMN ${c} TEXT`)
    this.columnasListas = true
  }

  crear(p: { oficina: string; agente: string; sid: string; herramienta: string; resumen: string; detalle: string; entrega?: number; origen?: string; nota?: string; planilla?: string; mail?: string }): AccionPropuesta | undefined {
    try {
      this.preparar()
      const ahora = Date.now() / 1000
      this.store.db.run(`
        INSERT INTO acciones(oficina,agente,sid,entrega,herramienta,resumen,detalle,estado,origen,nota,planilla,mail,creada,actualizada)
        VALUES(?,?,?,?,?,?,?,'pendiente',?,?,?,?,?,?)`,
      [p.oficina, p.agente, p.sid, p.entrega ?? null, p.herramienta, p.resumen, p.detalle, p.origen ?? null, p.nota ?? null, p.planilla ?? null, p.mail ?? null, ahora, ahora])
      const id = num(this.store.db.query('SELECT last_insert_rowid() AS id')[0]?.id)
      return this.una(p.oficina, id)
    } catch {
      return undefined
    }
  }

  /** Ata la acción a la entrega que la propone. */
  vincular(id: number, entrega: number) {
    try {
      this.preparar()
      this.store.db.run('UPDATE acciones SET entrega=?, actualizada=? WHERE id=?', [entrega, Date.now() / 1000, id])
    } catch {}
  }

  una(oficina: string, id: number): AccionPropuesta | undefined {
    try {
      this.preparar()
      const f = this.store.db.query(`SELECT ${columnas} FROM acciones WHERE oficina=? AND id=?`, [oficina, id])[0]
      return f ? deFila(f) : undefined
    } catch {
      return undefined
    }
  }

  porEntrega(oficina: string, entrega: number): AccionPropuesta | undefined {
    try {
      this.preparar()
      const f = this.store.db.query(`SELECT ${columnas} FROM acciones WHERE oficina=? AND entrega=? ORDER BY id DESC LIMIT 1`, [oficina, entrega])[0]
      return f ? deFila(f) : undefined
    } catch {
      return undefined
    }
  }

  /** Las que propuso una sesión (por ejemplo, una revisión de la secretaría), en el orden en que las propuso. */
  porSid(oficina: string, sid: string): AccionPropuesta[] {
    try {
      this.preparar()
      return this.store.db.query(`SELECT ${columnas} FROM acciones WHERE oficina=? AND sid=? ORDER BY id`, [oficina, sid]).map(deFila)
    } catch {
      return []
    }
  }

  /** De la más nueva a la más vieja. */
  lista(oficina: string, estados?: string[]): AccionPropuesta[] {
    try {
      this.preparar()
      let sql = `SELECT ${columnas} FROM acciones WHERE oficina=?`
      const p: SQLValor[] = [oficina]
      if (estados) {
        if (estados.length === 0) return []
        sql += ` AND estado IN (${estados.map(() => '?').join(',')})`
        p.push(...estados)
      }
      sql += ' ORDER BY id DESC'
      return this.store.db.query(sql, p).map(deFila)
    } catch {
      return []
    }
  }

  /** Lo que devolvió la herramienta al ejecutar la acción. */
  guardarSalida(id: number, salida: string) {
    try {
      this.preparar()
      this.store.db.run('UPDATE acciones SET salida=? WHERE id=?', [salida, id])
    } catch {}
  }

  /** Por qué no se pudo deshacer (undefined lo borra). */
  marcarNoDeshecha(id: number, motivo?: string) {
    try {
      this.preparar()
      this.store.db.run('UPDATE acciones SET nodeshecha=?, actualizada=? WHERE id=?', [motivo ?? null, Date.now() / 1000, id])
    } catch {}
  }

  /** El mail como quedó (la persona lo cambió o eligió guardarlo como borrador). */
  ponerMail(id: number, mail: MailAccion) {
    try {
      this.preparar()
      this.store.db.run('UPDATE acciones SET mail=?, actualizada=? WHERE id=?', [jsonCompacto(mail as unknown as Obj), Date.now() / 1000, id])
    } catch {}
  }

  /** Por qué la descartó (una clave de `motivosDescarte`, o null para borrarlo). */
  ponerCambios(id: number, cambios: string) {
    try {
      this.preparar()
      this.store.db.run('UPDATE acciones SET cambios=? WHERE id=?', [cambios, id])
    } catch {}
  }

  ponerMotivo(id: number, motivo: string | null) {
    try {
      this.preparar()
      this.store.db.run('UPDATE acciones SET motivo=? WHERE id=?', [motivo, id])
    } catch {}
  }

  actualizar(id: number, estado: string, resultado?: string, ejecucion?: number) {
    try {
      this.preparar()
      this.store.db.run('UPDATE acciones SET estado=?, resultado=COALESCE(?,resultado), ejecucion=COALESCE(?,ejecucion), actualizada=? WHERE id=?',
        [estado, resultado ?? null, ejecucion ?? null, Date.now() / 1000, id])
    } catch {}
  }
}

export const accionesDe = (s: Servicios) => s.huecos.acciones as AccionesStore

// MARK: - lógica

export const Acciones = {
  ...AccionesPermisos,
  /** Propuestas por corrida. */
  maxPorCorrida: 5,
  maxResumen: 300,
  maxDetalle: 8000,
  maxCita: 400,
  maxNota: 200,
  maxMail: 6000,
  claveCupo: 'accion',

  /** El origen que cuenta el agente ({de, por, cuando, cita}) como JSON compacto, solo con los campos de texto que
   *  vinieron; undefined si no vino ninguno. */
  origenJSON(v: unknown): string | undefined {
    if (!esObjeto(v)) return undefined
    const o: Obj = {}
    for (const [k, max] of [['de', 80], ['por', 40], ['cuando', 40], ['cita', Acciones.maxCita]] as const) {
      const x = typeof v[k] === 'string' ? sanear(v[k]).trim().replace(/\s+/g, ' ') : ''
      if (x !== '') o[k] = largo(x) > max ? prefijo(x, max) : x
    }
    return Object.keys(o).length ? jsonCompacto(o) : undefined
  },

  /** Cómo leer un cambio en una planilla ({nombre, hoja, fila, columnas, antes}) como JSON compacto, solo con lo que
   *  vino bien (textos cortos; columnas y antes, listas de hasta 26 textos); undefined si no vino nada. */
  planillaJSON(v: unknown): string | undefined {
    if (!esObjeto(v)) return undefined
    const corto = (x: unknown, max: number) => {
      const t = typeof x === 'number' && Number.isFinite(x) ? String(x) : typeof x === 'string' ? sanear(x).trim().replace(/\s+/g, ' ') : ''
      return largo(t) > max ? prefijo(t, max) : t
    }
    const o: Obj = {}
    for (const [k, max] of [['nombre', 80], ['hoja', 60], ['fila', 80]] as const) {
      const x = corto(v[k], max)
      if (x !== '') o[k] = x
    }
    for (const k of ['columnas', 'antes'] as const) {
      const l = v[k]
      if (Array.isArray(l) && l.length > 0) o[k] = l.slice(0, 26).map((x) => corto(x, 80))
    }
    return Object.keys(o).length ? jsonCompacto(o) : undefined
  },

  /** `reemplaza` de proponer_accion: descarta las propuestas viejas que rehace la nueva (`nueva`), solo las del mismo
   *  agente que siguen pendientes (como el botón Descartar: queda en el registro de decisiones y la entrega, revisada).
   *  Devuelve los números que descartó. */
  reemplazar(s: Servicios, oficina: string, agente: string, nueva: number, v: unknown): number[] {
    if (!Array.isArray(v)) return []
    const store = accionesDe(s)
    const hechas: number[] = []
    for (const x of v.slice(0, 10)) {
      const id = typeof x === 'number' ? x : typeof x === 'string' && /^#?\d+$/.test(x.trim()) ? Number(x.trim().replace('#', '')) : NaN
      if (!Number.isInteger(id) || id === nueva || hechas.includes(id)) continue
      const ac = store.una(oficina, id)
      if (!ac || ac.agente !== agente || ac.estado !== 'pendiente') continue
      store.actualizar(ac.id, 'descartada')
      decisionesDe(s)?.resolver(oficina, ac.id, 'descartada')
      if (ac.entrega !== undefined) s.entregas.marcar(oficina, ac.entrega, 'revisada')
      hechas.push(ac.id)
    }
    return hechas
  },

  /** `accion:<id>` -> id. */
  deAccion(tarea: string): number | undefined {
    if (!tarea.startsWith(Programador.prefijoAccion)) return undefined
    const t = tarea.slice(Programador.prefijoAccion.length)
    return /^[+-]?\d+$/.test(t) ? Number(t) : undefined
  },

  /** Id de tarea de la corrida que deshace una acción: `accion:d<id>` (cuenta como acción: sin entrega aparte). */
  idDeshacer: (id: number) => `${Programador.prefijoAccion}d${id}`,

  /** `accion:d<id>` -> id. */
  deDeshacer(tarea: string): number | undefined {
    const m = new RegExp(`^${Programador.prefijoAccion}d(\\d+)$`).exec(tarea)
    return m ? Number(m[1]) : undefined
  },

  /** Engancha la ejecución de las acciones aprobadas al programador: al terminar bien, la acción queda hecha con su
   *  resultado; si falla, pasa a error. No deja una entrega aparte: la persona ya la pidió al aprobar, y el resultado se
   *  ve en la propia propuesta (y si falla, el programador deja su aviso). */
  instalar(s: Servicios, store: AccionesStore) {
    const prog = s.huecos.programador as Programador | undefined
    prog?.sinEntregar((tarea) => tarea.startsWith(Programador.prefijoAccion))
    // el juez en modo activo deja pasar una acción reversible: se ejecuta sola
    if (!Juez.alDejarPasar.includes(dejarPasarAccion)) Juez.alDejarPasar.push(dejarPasarAccion)
    // lo que devuelve la herramienta de una acción (para poder deshacerla): solo en las corridas `accion:<id>`
    s.motor.actividad.oyentes.push((c) => {
      const id = c.ref === undefined ? undefined : Acciones.deAccion(c.ref)
      if (id === undefined) return undefined
      const ac = store.una(c.oficina, id)
      if (!ac) return undefined
      const suyas = new Set<string>()
      return (e) => {
        if (e.tipo === 'herramienta' && e.nombre === ac.herramienta && e.id) suyas.add(e.id)
        else if (e.tipo === 'herramientaFin' && suyas.has(e.id) && !e.error && e.salida) store.guardarSalida(id, e.salida)
      }
    })
    prog?.alTerminar((ej) => {
      const dh = Acciones.deDeshacer(ej.tarea)
      if (dh !== undefined) {
        const ac = store.una(ej.oficina, dh)
        if (!ac || ac.estado !== 'deshaciendo' || ej.estado === 'corriendo' || ej.estado === 'esperando_permiso') return
        // la corrida avisa si no pudo: empieza con «NO SE PUDO» (lo pide el sistema de la corrida)
        const texto = (ej.resultado ?? '').trim()
        const noPudo = ej.estado !== 'ok' || /^no se pudo\b/i.test(texto)
        if (noPudo) {
          store.actualizar(dh, 'hecha')
          store.marcarNoDeshecha(dh, prefijo((ej.estado !== 'ok' ? ej.error : texto.replace(/^no se pudo\b[:.\s-]*/i, '')) || 'No se pudo deshacer.', 300))
        } else {
          store.actualizar(dh, 'deshecha')
          store.marcarNoDeshecha(dh)
          // el juez aprende: esto no tenía que pasar (si lo había dejado pasar él, cuenta como un error suyo)
          const dec = decisionesDe(s)
          const d = dec?.dePor(ej.oficina, 'accion', dh)
          if (d) dec?.revocar(ej.oficina, d.id, true, 'Deshecha')
        }
        return
      }
      const id = Acciones.deAccion(ej.tarea)
      const ac = id === undefined ? undefined : store.una(ej.oficina, id)
      if (id === undefined || !ac) return
      if (ej.estado === 'ok') {
        if (ac.estado === 'ejecutando') store.actualizar(id, 'hecha', ej.resultado, ej.id)
      } else if (ac.estado === 'ejecutando' || ac.estado === 'hecha') {
        store.actualizar(id, 'error', ej.error ?? 'error', ej.id)
      }
    })
  },

  /** El mail ya escrito que manda un agente o que la persona cambió en la tarjeta ({para, asunto, texto, cc?}), limpio;
   *  undefined si no vino; un texto con el problema si vino mal. */
  mailDeArgs(v: unknown, previo?: MailAccion): MailAccion | string | undefined {
    if (v === undefined || v === null) return undefined
    if (!esObjeto(v)) return '«mail» va como {para, asunto, texto}.'
    const linea = (x: unknown, max: number) => { const t = typeof x === 'string' ? sanear(x).replace(/\s+/g, ' ').trim() : ''; return largo(t) > max ? prefijo(t, max) : t }
    const para = v.para === undefined ? previo?.para ?? '' : linea(v.para, 300)
    const asunto = v.asunto === undefined ? previo?.asunto ?? '' : linea(v.asunto, 200)
    const cc = v.cc === undefined ? previo?.cc ?? '' : linea(v.cc, 300)
    const texto = v.texto === undefined ? previo?.texto ?? '' : (typeof v.texto === 'string' ? sanear(v.texto).replace(/\r\n?/g, '\n').trim() : '')
    if (texto === '') return 'El mail no tiene texto.'
    if (largo(texto) > Acciones.maxMail) return `El mail puede tener hasta ${Acciones.maxMail} caracteres.`
    if (para === '') return 'Falta a quién va el mail («para»).'
    const vedado = datoVedado(texto)
    if (vedado) return `El mail lleva ${vedado}: eso no se escribe en un mail.`
    return { para, asunto, texto, ...(cc ? { cc } : {}), ...(previo?.estilo ? { estilo: true } : {}) }
  },

  /** La herramienta de guardar borradores del mismo conector que la de mandar (create_draft), si el agente la tiene. */
  borradorDe(actuar: string[], herramienta: string): string | undefined {
    const srv = herramienta.slice(0, herramienta.lastIndexOf('__') + 2)
    return actuar.find((h) => h.startsWith(srv) && /^create_?draft$/i.test(cortoHerramienta(h)))
      ?? actuar.find((h) => h.startsWith(srv) && /draft/i.test(cortoHerramienta(h)) && !/delete|remove|send/i.test(cortoHerramienta(h)))
  },

  /** «Aprobar y ejecutar»: marca la entrega como revisada y la acción como ejecutando, y lanza el encargo con
   *  SOLO esa herramienta de actuar habilitada. Con un mail ya escrito, `op.mail` trae lo que la persona cambió y `op.como`
   *  «borrador» lo guarda como borrador en vez de mandarlo (con la herramienta de borradores del mismo conector). */
  async ejecutar(s: Servicios, act: OficinaActiva, entrega: Entrega, op: { como?: unknown; mail?: unknown } = {}): Promise<Ejecucion> {
    const store = accionesDe(s)
    const ac = store.porEntrega(act.carpeta, entrega.id)
    if (!ac) throw new ErrorAPI(404, 'Esa entrega no tiene una acción para aprobar.')
    if (op.como !== undefined && op.como !== 'mandar' && op.como !== 'borrador') throw new ErrorAPI(400, '«como» va «mandar» o «borrador».')
    const previo = mailDe(ac)
    let herramienta: string | undefined
    if (op.como !== undefined || op.mail !== undefined) {
      if (!previo) throw new ErrorAPI(400, 'Esta propuesta no trae un mail escrito.')
      const m = Acciones.mailDeArgs(op.mail ?? {}, previo)
      if (typeof m === 'string') throw new ErrorAPI(400, m)
      if (op.como === 'borrador') {
        const def = act.oficina.agentes.find((a) => a.id === ac.agente)
        herramienta = def ? Acciones.borradorDe(actuarDe(s, act.oficina, def), ac.herramienta) : undefined
        if (!herramienta) throw new ErrorAPI(409, 'No hay cómo guardar borradores con ese conector: asignale la herramienta de borradores a quien lo propuso.')
      }
      if (ac.estado === 'pendiente') store.ponerMail(ac.id, { ...m!, como: op.como === 'borrador' ? 'borrador' : 'mandar' })
    }
    const clave = act.carpeta + '\u001f' + ac.id
    if (store.tomadas.has(clave)) throw new ErrorAPI(409, 'Esa acción ya se está ejecutando.')
    store.tomadas.add(clave)
    try {
      return await Acciones.ejecutarReservada(s, store, act, entrega, ac.id, false, herramienta ? { herramienta } : {})
    } finally {
      store.tomadas.delete(clave)
    }
  },

  /** El juez la dejó pasar (modo activo): se ejecuta como si la persona la hubiera aprobado. true si se lanzó. */
  async ejecutarAuto(s: Servicios, oficina: string, id: number): Promise<boolean> {
    const act = s.oficinas.activa()
    if (!act || act.carpeta !== oficina) return false
    const store = accionesDe(s)
    const ac = store.una(oficina, id)
    if (!ac || ac.estado !== 'pendiente' || ac.entrega === undefined) return false
    const entrega = s.entregas.una(oficina, ac.entrega)
    if (!entrega) return false
    const clave = oficina + '\u001f' + id
    if (store.tomadas.has(clave)) return false
    store.tomadas.add(clave)
    try {
      await Acciones.ejecutarReservada(s, store, act, entrega, id, true)
      return true
    } catch {
      return false
    } finally {
      store.tomadas.delete(clave)
    }
  },

  /** «Deshacer» de una acción hecha: una corrida del agente que la hizo, con sus herramientas de actuar, la revierte con lo
   *  que se sabe (argumentos, lo que devolvió la herramienta, cómo estaba la planilla). Es un pedido de la persona: no pasa
   *  por una propuesta. Al terminar queda `deshecha`, o vuelve a `hecha` con el motivo si no se pudo. */
  async deshacer(s: Servicios, act: OficinaActiva, id: number): Promise<Ejecucion> {
    const store = accionesDe(s)
    const ac = store.una(act.carpeta, id)
    if (!ac) throw new ErrorAPI(404, 'No existe esa acción.')
    if (ac.estado !== 'hecha') throw new ErrorAPI(409, ac.estado === 'deshaciendo' ? 'Ya se está deshaciendo.' : ac.estado === 'deshecha' ? 'Ya está deshecha.' : 'Solo se puede deshacer una acción hecha.')
    const def = act.oficina.agentes.find((a) => a.id === ac.agente)
    if (!def) throw new ErrorAPI(409, 'El agente que la hizo ya no está en la oficina.')
    const actuar = actuarDe(s, act.oficina, def)
    if (actuar.length === 0) throw new ErrorAPI(409, 'El agente ya no tiene herramientas para actuar.')
    const prog = s.huecos.programador as Programador | undefined
    if (!prog) throw new ErrorAPI(500, 'No pude deshacer la acción.')
    const clave = act.carpeta + '\u001f' + id
    if (store.tomadas.has(clave)) throw new ErrorAPI(409, 'Esa acción ya se está moviendo.')
    store.tomadas.add(clave)
    const jefe = act.oficina.duenio.trim()
    const pide = jefe === '' ? 'La persona' : jefe
    const sistema = `# Deshacer una acción
${pide} pidió DESHACER la acción del mensaje, que ya se hizo. Revertí exactamente eso con las herramientas que tenés para actuar: si creó algo, borralo; si cambió algo, volvelo a como estaba. Buscá primero lo que haga falta (por ejemplo el id de lo creado, en lo que devolvió la herramienta o buscándolo) y no toques nada más. Si no se puede deshacer (no hay una herramienta para eso, o ya no está), no hagas nada y empezá tu respuesta con «NO SE PUDO:» y el motivo en una frase. Si lo deshiciste, contá en una frase qué hiciste.`
    let planilla = ''
    try { const p = ac.planilla ? JSON.parse(ac.planilla) : undefined; if (esObjeto(p)) planilla = `\nPlanilla (cómo estaba antes): ${jsonCompacto(p)}` } catch {}
    const consigna = `Acción a deshacer (${ac.herramienta}):

Resumen: ${ac.resumen}
Argumentos con los que se hizo (JSON): ${ac.detalle}
Lo que devolvió la herramienta: ${ac.salida ?? '(no se guardó)'}
Lo que contó el agente al hacerla: ${ac.resultado ?? '(nada)'}${planilla}`
    store.actualizar(id, 'deshaciendo')
    store.marcarNoDeshecha(id)
    try {
      return await prog.encargarLibre(act, def, { id: Acciones.idDeshacer(id), nombre: 'Deshacer: ' + ac.resumen, consigna, sistema, actuar })
    } catch (e) {
      store.actualizar(id, 'hecha')
      throw e
    } finally {
      store.tomadas.delete(clave)
    }
  },

  async ejecutarReservada(s: Servicios, store: AccionesStore, act: OficinaActiva, entrega: Entrega, id: number, auto = false, op: { herramienta?: string } = {}): Promise<Ejecucion> {
    const ac = store.una(act.carpeta, id)
    if (!ac || ac.estado !== 'pendiente') throw new ErrorAPI(409, 'Esa acción ya no está pendiente.')
    const def = act.oficina.agentes.find((a) => a.id === ac.agente)
    if (!def) throw new ErrorAPI(409, 'El agente que la propuso ya no está en la oficina.')
    const herramienta = op.herramienta ?? ac.herramienta
    if (!actuarDe(s, act.oficina, def).includes(herramienta)) throw new ErrorAPI(409, 'El agente ya no tiene asignada esa herramienta para actuar.')
    const jefe = act.oficina.duenio.trim()
    const aprueba = jefe === '' ? 'La persona' : jefe
    const mail = mailDe(ac)
    const borrador = herramienta !== ac.herramienta
    // las reglas van como mensaje de sistema; en la charla queda solo la acción aprobada
    const sistema = borrador
      ? `# Acción aprobada
${aprueba} eligió GUARDAR COMO BORRADOR el mail del mensaje, sin mandarlo. Creá el borrador con la herramienta ${herramienta}, con exactamente el destinatario, el asunto y el texto del mail aprobado (si es la respuesta a un mail, en ese mismo hilo: los argumentos de abajo dicen cuál). No lo mandes ni hagas nada más. Cuando termine, contá en una frase qué hizo la herramienta.`
      : `# Acción aprobada
${auto ? `El juez de la oficina la dejó pasar sin preguntarle a ${jefe === '' ? 'la persona' : jefe}` : `${aprueba} aprobó la acción del mensaje`}. Ejecutá exactamente eso con la herramienta ${herramienta} y esos argumentos, y no hagas nada más.${mail ? ' El mail ya está escrito y aprobado: el destinatario, el asunto y el texto son los de «Mail aprobado»; si difieren de los argumentos, mandan los del mail aprobado.' : ''} Cuando termine, contá en una o dos frases qué hizo la herramienta.`
    const consigna = `Acción aprobada (${herramienta}):

Resumen: ${ac.resumen}
Argumentos (JSON): ${ac.detalle}${mail ? `

Mail aprobado:
Para: ${mail.para}${mail.cc ? `\nCon copia: ${mail.cc}` : ''}
Asunto: ${mail.asunto}
Texto:
${mail.texto}` : ''}`
    const prog = s.huecos.programador as Programador | undefined
    if (!prog) throw new ErrorAPI(500, 'No pude ejecutar la acción.')
    s.entregas.marcar(act.carpeta, entrega.id, 'revisada')
    store.actualizar(id, 'ejecutando')
    try {
      const ej = await prog.encargarLibre(act, def, { id: Programador.prefijoAccion + String(id), nombre: (auto ? 'Acción del juez: ' : borrador ? 'Borrador: ' : 'Acción aprobada: ') + ac.resumen, consigna, sistema, actuar: [herramienta] })
      // recién acá cuenta como aprobada: si no se pudo lanzar, la acción vuelve a pendiente y la persona puede descartarla
      decisionesDe(s)?.resolver(act.carpeta, id, 'aprobada')
      return ej
    } catch (e) {
      store.actualizar(id, 'pendiente')
      s.entregas.marcar(act.carpeta, entrega.id, 'sin_revisar')
      throw e
    }
  },

  /** Objeto JSON como texto (o `{}` si no vino); undefined si no es un objeto o es demasiado grande. */
  detalleJSON(v: unknown): string | undefined {
    if (v === undefined || v === null) return '{}'
    let obj = v
    if (typeof v === 'string') {
      try { obj = JSON.parse(v) } catch { return undefined }
    }
    if (!esObjeto(obj)) return undefined
    const t = jsonCompacto(obj)
    return largo(t) <= Acciones.maxDetalle ? t : undefined
  },

  /** Una línea `clave: valor` por argumento, para leer en la entrega. */
  legible(detalle: string): string {
    let d: unknown
    try { d = JSON.parse(detalle) } catch { d = undefined }
    if (!esObjeto(d) || Object.keys(d).length === 0) return 'Sin argumentos.'
    return Object.keys(d).sort().map((k) => {
      const v = d[k]
      return typeof v === 'string' ? `${k}: ${v}` : `${k}: ${jsonCompacto(v)}`
    }).join('\n')
  },
}

/** El juez dejó pasar una acción (se instala una sola vez por proceso). */
const dejarPasarAccion: AlDejarPasar = (s, d) => (d.accion === undefined ? false : Acciones.ejecutarAuto(s, d.oficina, d.accion))

// MARK: - herramienta MCP

/** `proponer_accion` atada a un token. */
export class HerramientasAcciones implements MCPHerramientas {
  constructor(private readonly s: Servicios, private readonly token: string, private readonly identidad: IdentidadMCP) {}

  get definiciones(): Obj[] {
    return [{
      name: 'proponer_accion',
      description: `Propone una acción que sale de la oficina (mandar un mail, crear un evento...) con una herramienta de conector que tenés asignada para actuar. NO la ejecuta en el momento: la persona la revisa y, si la aprueba, recién ahí se ejecuta (si el juez de la oficina está activo y ve que no hace falta preguntar, se ejecuta sola, y la persona la puede deshacer). Es la ÚNICA forma de usar una herramienta de actuar (no las llames directo): también cuando el pedido es explícito o dice que no hace falta reconfirmar. Si una acción necesita el resultado de otra que todavía no se hizo (un id que no existe), proponé la primera y avisá qué falta. Máximo ${Acciones.maxPorCorrida} propuestas por mensaje.`,
      inputSchema: {
        type: 'object',
        properties: {
          herramienta: { type: 'string', description: 'nombre completo de la herramienta (mcp__claude_ai_... o, de un MCP agregado, mcp__ofi_...)' },
          resumen: { type: 'string', description: 'qué querés hacer, en una frase corta (hasta unos 70 caracteres): es el título que ve la persona en su bandeja; los detalles van en «detalle» y «nota»' },
          detalle: { type: 'object', description: 'los argumentos exactos con los que se llamaría a la herramienta' },
          origen: {
            type: 'object',
            description: 'de dónde sale la propuesta, si viene de un mensaje: se muestra citado para que la persona entienda por qué',
            properties: {
              de: { type: 'string', description: 'quién lo dijo o lo mandó («Mamá», «Federico Ríos»)' },
              por: { type: 'string', description: 'por dónde llegó («WhatsApp», «mail»)' },
              cuando: { type: 'string', description: 'cuándo, corto («hoy 9:41», «ayer 18:02»)' },
              cita: { type: 'string', description: 'la frase textual que lo motiva, corta' },
            },
          },
          nota: { type: 'string', description: 'lo que ya comprobaste, en una frase corta (por ejemplo «Miré tu calendario: ese horario está libre.»)' },
          mail: {
            type: 'object',
            description: 'si la acción manda un mail o responde uno (una respuesta ya escrita para que la persona la lea): el mail tal como lo leería, en palabras. La persona lo puede cambiar en la tarjeta y elige mandarlo o guardarlo como borrador. Los argumentos de «detalle» siguen siendo los de la herramienta',
            properties: {
              para: { type: 'string', description: 'a quién va (nombre y dirección)' },
              asunto: { type: 'string', description: 'el asunto («Re: …» si es una respuesta)' },
              texto: { type: 'string', description: 'el texto completo del mail, listo para mandar' },
              cc: { type: 'string', description: 'con copia, si va' },
            },
            required: ['para', 'texto'],
          },
          reemplaza: { type: 'array', items: { type: 'number' }, description: 'si esta propuesta rehace otra tuya que la persona corrigió o que ya no vale (por ejemplo un gasto que te pidió dividir en dos), los números de esas propuestas viejas (los de «Propuesta #N guardada»): se descartan solas al guardar esta. Si la corrección da varias propuestas nuevas, ponelo en todas' },
          planilla: {
            type: 'object',
            description: 'si la acción escribe en una planilla (Google Sheets): cómo leer el cambio, para que la persona lo revise sin ver rangos ni ids. Las fechas, como se leen (29/11/2026), no como número de serie',
            properties: {
              nombre: { type: 'string', description: 'el nombre de la planilla («Pastillas mamá»)' },
              hoja: { type: 'string', description: 'la pestaña («Estado»)' },
              fila: { type: 'string', description: 'qué fila es, en palabras («fila 7 · Atorvastatina» o «fila nueva»)' },
              columnas: { type: 'array', items: { type: 'string' }, description: 'el título de cada columna que se escribe, en el orden de los valores' },
              antes: { type: 'array', items: { type: 'string' }, description: 'lo que dice hoy cada una de esas celdas, si lo leíste (vacío si es una fila nueva)' },
            },
          },
        },
        required: ['herramienta', 'resumen'],
      },
    }]
  }

  async llamar(nombre: string, argumentos: Obj): Promise<MCPResultado | undefined> {
    if (nombre !== 'proponer_accion') return undefined
    return this.proponer(argumentos)
  }

  private proponer(args: Obj): MCPResultado {
    const s = this.s
    let o
    try { o = OficinaStore.leer(this.identidad.oficina) } catch { return MCPResultados.error('No pude leer la oficina.') }
    const ag = o.agentes.find((a) => a.id === this.identidad.agente)
    if (!ag) return MCPResultados.error('No pude leer la oficina.')
    const h = (typeof args.herramienta === 'string' ? args.herramienta : '').trim()
    const asignadas = actuarDe(s, o, ag)
    if (h === '' || !asignadas.includes(h)) {
      return MCPResultados.error(`No tenés esa herramienta asignada para actuar. Las que podés proponer son: ${asignadas.join(', ')}.`)
    }
    let resumen = sanear(typeof args.resumen === 'string' ? args.resumen : '').trim()
    if (resumen === '') return MCPResultados.error('Falta «resumen»: contá en una frase qué querés hacer.')
    if (largo(resumen) > Acciones.maxResumen) resumen = prefijo(resumen, Acciones.maxResumen)
    const detalle = Acciones.detalleJSON(args.detalle)
    if (detalle === undefined) {
      return MCPResultados.error(`«detalle» tiene que ser un objeto con los argumentos de la herramienta (hasta ${Acciones.maxDetalle} caracteres).`)
    }
    const tokens = mcpDe(s)?.tokens
    if (tokens && !tokens.tomar(this.token, Acciones.claveCupo, Acciones.maxPorCorrida)) {
      return MCPResultados.error(`Ya propusiste ${Acciones.maxPorCorrida} acciones en este mensaje y no podés proponer más.`)
    }
    const origen = Acciones.origenJSON(args.origen)
    let nota = typeof args.nota === 'string' ? sanear(args.nota).trim() : ''
    if (largo(nota) > Acciones.maxNota) nota = prefijo(nota, Acciones.maxNota)
    const planilla = Acciones.planillaJSON(args.planilla)
    const m = Acciones.mailDeArgs(args.mail)
    if (typeof m === 'string') return MCPResultados.error(m)
    // escrita como escribe la persona: la secretaría con «Tu forma de escribir» prendido (secretaria.ts, `estilo`)
    const sec = esObjeto(o.secretaria) ? o.secretaria : undefined
    const mail = m ? { ...m, ...(sec?.agente === ag.id && sec.estilo !== false ? { estilo: true } : {}) } : undefined
    const jefe = o.duenio.trim()
    const texto = resumen + (mail ? `\n\nPara: ${mail.para}\nAsunto: ${mail.asunto}\n\n${mail.texto}\n` : '') + `\n\nHerramienta: ${cortoHerramienta(h)}\n` + Acciones.legible(detalle)
    const e = s.entregas.registrar({
      oficina: this.identidad.oficina, agente: ag.id, nombre: ag.nombre, origen: 'propuesta', ref: this.identidad.sid,
      titulo: 'Propuesta: ' + resumen, texto, sid: this.identidad.sid,
    })
    if (!e) return MCPResultados.error('No pude guardar la propuesta.')
    const ac = accionesDe(s).crear({ oficina: this.identidad.oficina, agente: ag.id, sid: this.identidad.sid, herramienta: h, resumen, detalle, entrega: e.id, ...(origen ? { origen } : {}), ...(nota ? { nota } : {}), ...(planilla ? { planilla } : {}), ...(mail ? { mail: jsonCompacto(mail as unknown as Obj) } : {}) })
    if (!ac) return MCPResultados.error('No pude guardar la acción.')
    // registro de decisiones y juez: en observador no cambia nada; en activo, si el juez la deja pasar, se ejecuta sola
    const manda = (() => { const d = decisionesDe(s); return d ? Juez.manda(d, this.identidad.oficina) : false })()
    Juez.observar(s, { oficina: this.identidad.oficina, agente: ag.id, accion: ac.id, herramienta: h, resumen, detalle, ...(origen ? { origen } : {}), pedido: pedidoDe(this.identidad) })
    const descartadas = Acciones.reemplazar(s, this.identidad.oficina, ag.id, ac.id, args.reemplaza)
    const aviso = descartadas.length ? ` Descarté ${descartadas.length === 1 ? 'la propuesta vieja' : 'las propuestas viejas'} ${descartadas.map((n) => '#' + n).join(', ')}.` : ''
    const quien = jefe === '' ? 'la persona' : jefe
    return MCPResultados.ok(manda
      ? `Propuesta #${ac.id} guardada. Todavía no se hizo: si el juez de la oficina ve que no hace falta preguntar, se ejecuta sola en un momento; si no, ${quien} la revisa. No digas que ya está hecha.${aviso}`
      : `Propuesta #${ac.id} guardada: ${quien} la revisa y, si la aprueba, se ejecuta. Todavía no se hizo nada.${aviso}`)
  }
}

/** Herramientas de actuar de un agente: las asignadas, o las de todos los conectores en modo «todos»; solo de los
 *  conectores que habilita la oficina. */
const actuarDe = (s: Servicios, o: Oficina, a: AgenteDef) => AccionesPermisos.actuar(TodosConectores.agente(s.config, a, s.catalogo?.(), o))

/** Solo si el agente del token tiene herramientas de actuar asignadas. */
export function herramientasAcciones(s: Servicios, token: string, identidad: IdentidadMCP): MCPHerramientas | undefined {
  let o
  try { o = OficinaStore.leer(identidad.oficina) } catch { return undefined }
  const a: AgenteDef | undefined = o.agentes.find((x) => x.id === identidad.agente)
  if (!a || actuarDe(s, o, a).length === 0) return undefined
  return new HerramientasAcciones(s, token, identidad)
}
