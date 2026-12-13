// Borrar una charla junto con lo que dejó: sus mensajes, las tarjetas y propuestas que salieron de ella, sus avisos, sus
// entregas (y los archivos nuevos de archivos/entregables/ que solo esas entregas usan; la persona puede elegir que queden),
// sus adjuntos y la transcripción que guarda Claude Code. Las tareas que creó (y las delegaciones programadas que todavía no
// corrieron) se borran solo si la persona lo pide; un adjunto que usa una tarea que queda no se borra. Lo que no se toca: los costos (la plata ya se gastó) y el registro del juez (sus filas quedan, sin la
// propuesta). Los archivos que el agente modificó no se pueden devolver a como estaban: el plan los lista para avisarlo.
// No hay cascadas en la base (y la comparte la app Swift): cada tabla se limpia a mano, en una transacción, como
// Store.olvidarOficina. Las tablas de módulos que no estén instalados simplemente no existen y se saltean.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Adjuntos } from './adjuntos.js'
import { ArchivosEntrega } from './entregas.js'
import type { Oficina } from './oficina.js'
import type { Store } from './store.js'
import { num, txt } from './sqlite.js'
import { olvidarSugerencias } from './sugerencias-charla.js'

/** Prefijo de las tareas que programa una delegación con fecha (delegar.ts: `Delegaciones.prefijoTarea`). */
const prefijoDelegacionProgramada = 'delegar-'

export type EntregaABorrar = { id: number; titulo: string; archivos: string[] }
export type TareaDeCharla = { id: string; nombre: string; delegacion: boolean }

/** Lo que se borraría (para la confirmación) y lo que no se puede deshacer. */
export type PlanBorrado = {
  mensajes: number
  entregas: EntregaABorrar[]
  /** Archivos de las entregas que se borran del disco con ellas (relativos a la oficina). */
  archivos: string[]
  /** Adjuntos de la charla que se borran siempre (ninguna tarea que queda los usa). */
  adjuntos: string[]
  /** Adjuntos que solo usan las `tareas` del plan: se borran si se borran ellas. */
  adjuntosDeTareas: string[]
  /** Tareas de oficina.json que nacieron en la charla (se borran solo con `tareas: true`). */
  tareas: TareaDeCharla[]
  /** Archivos que el agente escribió en la charla y que quedan como están (relativos a la oficina, o absolutos si
   *  están afuera). Solo se sabe desde que se empezó a anotar (charlas viejas: vacío). */
  tocados: string[]
}

export class BorrarCharla {
  constructor(private readonly store: Store) {
    store.db.exec(`
    CREATE TABLE IF NOT EXISTS charla_archivos (
        oficina TEXT NOT NULL,
        sid TEXT NOT NULL,
        ruta TEXT NOT NULL,
        ts REAL NOT NULL,
        PRIMARY KEY (sid, ruta)
    );
    `)
  }

  /** Anota los archivos que escribió el agente en un turno (rutas absolutas, como llegan del motor). Las de adentro de la
   *  oficina quedan relativas; las notas internas del agente (.claude/, conocimiento/agentes/) no se anotan. */
  anotarEscritos(oficina: string, sid: string, rutas: string[]) {
    if (rutas.length === 0) return
    const ahora = Date.now() / 1000
    try {
      for (const r of rutas) {
        const rel = ArchivosEntrega.relativos([r], oficina, true)[0]
        if (rel !== undefined && ArchivosEntrega.esIgnorado(rel)) continue
        this.store.db.run('INSERT OR IGNORE INTO charla_archivos(oficina,sid,ruta,ts) VALUES(?,?,?,?)', [oficina, sid, rel ?? r, ahora])
      }
    } catch {}
  }

  private hay(tabla: string): boolean {
    return this.store.db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [tabla]).length > 0
  }

  /** ¿Es una charla de esta oficina? */
  existe(oficina: string, sid: string): boolean {
    return this.store.db.query('SELECT 1 FROM sesiones WHERE id=? AND oficina=?', [sid, oficina]).length > 0
  }

  private entregas(oficina: string, sid: string): EntregaABorrar[] {
    if (!this.hay('entregas')) return []
    return this.store.db.query(
      "SELECT id, titulo, archivos FROM entregas WHERE oficina=? AND (sid=? OR (origen IN ('chat','propuesta') AND ref=?)) ORDER BY id",
      [oficina, sid, sid],
    ).map((f) => {
      let archivos: string[] = []
      try { const a = JSON.parse(txt(f.archivos)); if (Array.isArray(a)) archivos = a.filter((x): x is string => typeof x === 'string') } catch {}
      return { id: num(f.id), titulo: txt(f.titulo), archivos }
    })
  }

  /** Las carpetas de adjuntos de la charla: salen de los mensajes de la persona (el bloque de rutas que se le pasa al agente). */
  private carpetasAdjuntos(sid: string): string[] {
    const base = Adjuntos.carpeta + '/chat/'
    const dirs = new Set<string>()
    for (const f of this.store.db.query("SELECT texto FROM mensajes WHERE sid=? AND rol='u'", [sid])) {
      for (const linea of txt(f.texto).split('\n')) {
        const r = linea.replace(/^- /, '').trim()
        if (!r.startsWith(base) || !Adjuntos.rutaValida(r)) continue
        // archivos/adjuntos/chat/<agente>/<sello>/<archivo>
        const partes = r.split('/')
        if (partes.length >= 6) dirs.add(partes.slice(0, 5).join('/'))
      }
    }
    return [...dirs]
  }

  /** Los archivos de las entregas que se pueden borrar: dentro de archivos/entregables/ y que ninguna otra entrega use. */
  private archivosDeEntregas(oficina: string, es: EntregaABorrar[]): string[] {
    const ids = new Set(es.map((e) => e.id))
    const candidatos = new Set(es.flatMap((e) => ArchivosEntrega.enEntregables(e.archivos)).filter((r) => !r.split('/').includes('..')))
    if (candidatos.size === 0) return []
    for (const f of this.store.db.query('SELECT id, archivos FROM entregas WHERE oficina=?', [oficina])) {
      if (ids.has(num(f.id))) continue
      try { const a = JSON.parse(txt(f.archivos)); if (Array.isArray(a)) for (const x of a) candidatos.delete(x) } catch {}
    }
    return [...candidatos]
  }

  private tareas(oficina: Oficina, carpeta: string, sid: string): TareaDeCharla[] {
    const delegaciones = new Set<string>()
    if (this.hay('charla_res')) {
      for (const f of this.store.db.query("SELECT datos FROM charla_res WHERE oficina=? AND sid=? AND tipo='delegacion'", [carpeta, sid])) {
        try { const d = JSON.parse(txt(f.datos)); if (typeof d?.tarea === 'string') delegaciones.add(d.tarea) } catch {}
      }
    }
    return (oficina.tareas ?? []).flatMap((t) => {
      const deChat = t.origen !== undefined && 'chat' in t.origen && t.origen.chat === sid
      const delegacion = t.id.startsWith(prefijoDelegacionProgramada) && delegaciones.has(t.id)
      return deChat || delegacion ? [{ id: t.id, nombre: t.nombre, delegacion }] : []
    })
  }

  plan(carpeta: string, oficina: Oficina, sid: string): PlanBorrado {
    const db = this.store.db
    const es = this.entregas(carpeta, sid)
    const existe = (r: string) => fs.existsSync(path.join(carpeta, r))
    const tareas = this.tareas(oficina, carpeta, sid)
    // los adjuntos que nombra una tarea: si la tarea queda, el archivo también (si no, la tarea apuntaría a algo que no está)
    const deLasTareas = new Set(tareas.map((t) => t.id))
    const usados = (otras: boolean) => new Set((oficina.tareas ?? []).filter((t) => deLasTareas.has(t.id) !== otras).flatMap((t) => t.archivos ?? []))
    const usadosPorOtras = usados(true), usadosPorEstas = usados(false)
    const todos = this.carpetasAdjuntos(sid).flatMap((d) => listarArchivos(path.join(carpeta, d)).map((a) => `${d}/${a}`)).filter((r) => !usadosPorOtras.has(r))
    const adjuntos = todos.filter((r) => !usadosPorEstas.has(r))
    const adjuntosDeTareas = todos.filter((r) => usadosPorEstas.has(r))
    const archivos = this.archivosDeEntregas(carpeta, es).filter(existe)
    const seBorran = new Set([...archivos, ...todos])
    const tocados = this.hay('charla_archivos')
      ? db.query('SELECT ruta FROM charla_archivos WHERE sid=? ORDER BY ts, ruta', [sid]).map((f) => txt(f.ruta)).filter((r) => !seBorran.has(r))
      : []
    return {
      mensajes: num(db.query('SELECT COUNT(*) AS n FROM mensajes WHERE sid=?', [sid])[0]?.n),
      entregas: es,
      archivos,
      adjuntos,
      adjuntosDeTareas,
      tareas,
      tocados,
    }
  }

  /** Borra la charla. Devuelve lo que borró. Con `entregas: false` sus entregas (y sus archivos, y las acciones que
   *  proponen) quedan, sin la charla. `quitarTareas` saca de oficina.json las tareas del plan (lo hace quien llama, que sabe
   *  escribir la oficina). */
  borrar(carpeta: string, oficina: Oficina, sid: string, { tareas = false, entregas = true, quitarTareas }: { tareas?: boolean; entregas?: boolean; quitarTareas?: (ids: string[]) => void } = {}): PlanBorrado {
    const p = this.plan(carpeta, oficina, sid)
    const db = this.store.db
    const ids = entregas ? p.entregas.map((e) => e.id) : []
    const quedan = entregas ? [] : p.entregas.map((e) => e.id)
    const sinLasQueQuedan = quedan.length > 0 ? ` AND (entrega IS NULL OR entrega NOT IN (${quedan.join(',')}))` : ''
    const enIds = ids.length > 0 ? `(${ids.join(',')})` : '(NULL)'
    // si se quedan las tareas programadas por una delegación, su tarjeta tiene que seguir (la corrida la busca al terminar)
    const delegacionesQueQuedan = tareas ? [] : p.tareas.filter((t) => t.delegacion).map((t) => t.id)
    db.transaccion(() => {
      if (this.hay('acciones')) {
        const cuales = `oficina=? AND (sid=? OR entrega IN ${enIds})${sinLasQueQuedan}`
        if (this.hay('decisiones')) db.run(`UPDATE decisiones SET accion=NULL WHERE accion IN (SELECT id FROM acciones WHERE ${cuales})`, [carpeta, sid])
        db.run(`DELETE FROM acciones WHERE ${cuales}`, [carpeta, sid])
      }
      if (this.hay('entregas')) {
        db.run(`UPDATE entregas SET padre=NULL WHERE oficina=? AND padre IN ${enIds}`, [carpeta])
        db.run(`DELETE FROM entregas WHERE oficina=? AND id IN ${enIds}`, [carpeta])
      }
      if (this.hay('avisos')) db.run('DELETE FROM avisos WHERE oficina=? AND ref=?', [carpeta, sid])
      if (this.hay('consultas')) db.run('DELETE FROM consultas WHERE oficina=? AND sid=?', [carpeta, sid])
      if (this.hay('creador_tarjetas')) db.run('DELETE FROM creador_tarjetas WHERE oficina=? AND sid=?', [carpeta, sid])
      if (this.hay('charla_res')) {
        const quedan = delegacionesQueQuedan.map((t) => Number(t.slice(prefijoDelegacionProgramada.length))).filter(Number.isInteger)
        db.run(`DELETE FROM charla_res WHERE oficina=? AND sid=?${quedan.length > 0 ? ` AND id NOT IN (${quedan.join(',')})` : ''}`, [carpeta, sid])
      }
      // si era la conversación de una corrida (p. ej. la delegación que recibió este agente), la corrida queda sin conversación
      if (this.hay('ejecuciones')) db.run("UPDATE ejecuciones SET sid='' WHERE oficina=? AND sid=?", [carpeta, sid])
      if (this.hay('charla_archivos')) db.run('DELETE FROM charla_archivos WHERE sid=?', [sid])
      db.run('DELETE FROM mensajes WHERE sid=?', [sid])
      db.run('DELETE FROM sesiones WHERE id=? AND oficina=?', [sid, carpeta])
      db.run('DELETE FROM meta WHERE clave=?', ['tema:' + sid])   // el título del tema de «Hablar» (tema-charla.ts)
    })
    olvidarSugerencias(sid)
    if (tareas && p.tareas.length > 0) quitarTareas?.(p.tareas.map((t) => t.id))
    // los archivos, después de la base: si algo falla en el disco, la charla igual quedó borrada
    const hecho: PlanBorrado = {
      ...p,
      entregas: entregas ? p.entregas : [],
      archivos: entregas ? p.archivos : [],
      tareas: tareas ? p.tareas : [],
      adjuntosDeTareas: tareas ? p.adjuntosDeTareas : [],
    }
    const seBorran = [...hecho.archivos, ...hecho.adjuntos, ...hecho.adjuntosDeTareas]
    for (const r of seBorran) { try { fs.rmSync(path.join(carpeta, r), { force: true }) } catch {} }
    for (const d of new Set(seBorran.map((r) => path.posix.dirname(r)))) borrarSiVacia(path.join(carpeta, d), path.join(carpeta, 'archivos'))
    borrarTranscripcion(sid)
    return hecho
  }
}

function listarArchivos(dir: string): string[] {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort() } catch { return [] }
}

/** Borra `dir` y sus padres vacíos, sin pasar de `tope`. */
function borrarSiVacia(dir: string, tope: string) {
  let d = path.resolve(dir)
  const t = path.resolve(tope)
  while (d.startsWith(t + path.sep)) {
    try { if (fs.readdirSync(d).length > 0) return; fs.rmdirSync(d) } catch { return }
    d = path.dirname(d)
  }
}

/** La transcripción que Claude Code guarda de la sesión (`~/.claude/projects/<carpeta>/<sid>.jsonl`, y la carpeta `<sid>/`
 *  con lo que acompaña). Si no está, no pasa nada. */
function borrarTranscripcion(sid: string) {
  const base = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects')
  let proyectos: string[] = []
  try { proyectos = fs.readdirSync(base) } catch { return }
  for (const p of proyectos) {
    try { fs.rmSync(path.join(base, p, `${sid}.jsonl`), { force: true }) } catch {}
    try { fs.rmSync(path.join(base, p, sid), { recursive: true, force: true }) } catch {}
  }
}
