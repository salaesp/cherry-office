// SQLite en `hq.db` (WAL), como Store.swift. Mismo esquema y mismas migraciones: la base es compartida con la app Swift.
// Este archivo tiene el esquema base (sesiones, mensajes, meta, costos); cada módulo agrega sus tablas sobre la misma
// base al portarse (avisos, consultas, entregas, ejecuciones, reuniones, …), igual que en Swift.
// node:sqlite es sincrónico y el proceso tiene un solo hilo: el acceso queda serializado como en el actor de Swift.
import fs from 'node:fs'
import path from 'node:path'
import { SQLiteDB, num, txt, type SQLValor } from './sqlite.js'
import type { Tokens } from './stream.js'

export class Store {
  /** Otras partes del backend agregan sus tablas sobre la misma base. */
  readonly db: SQLiteDB

  constructor(ruta: string) {
    fs.mkdirSync(path.dirname(ruta), { recursive: true })
    this.db = new SQLiteDB(ruta)
    this.db.query('PRAGMA journal_mode=WAL')
    this.db.exec('PRAGMA synchronous=NORMAL')
    this.db.exec('PRAGMA foreign_keys=ON')
    this.db.exec(`
    CREATE TABLE IF NOT EXISTS sesiones (
        id TEXT PRIMARY KEY,
        agente TEXT NOT NULL,
        creada REAL NOT NULL,
        activa INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS mensajes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sid TEXT NOT NULL REFERENCES sesiones(id),
        rol TEXT NOT NULL,
        texto TEXT NOT NULL,
        error INTEGER NOT NULL DEFAULT 0,
        ts REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mensajes_sid ON mensajes(sid, id);
    CREATE INDEX IF NOT EXISTS sesiones_agente ON sesiones(agente);
    CREATE TABLE IF NOT EXISTS meta (
        clave TEXT PRIMARY KEY,
        valor TEXT NOT NULL
    );
    `)
    Store.migrarEsquema(this.db)
  }

  /** v2: `sesiones.oficina` ('' = chats anteriores a las oficinas). v3: `costos`. v4: `sesiones.ctx_usados` y
   *  `ctx_ventana` (cuánto contexto ocupa la charla, del último turno; 0 = no se sabe). v5: `sesiones.tarea` (1 = la
   *  conversación de una corrida de tarea o encargo: no es una charla y no va en la lista de charlas). v6: las delegaciones
   *  entre agentes sí son charlas (del que la recibe): se desmarcan las que v5 había marcado como tarea. */
  private static migrarEsquema(db: SQLiteDB) {
    const cols = db.query('PRAGMA table_info(sesiones)').map((f) => txt(f.name))
    if (!cols.includes('oficina')) db.exec("ALTER TABLE sesiones ADD COLUMN oficina TEXT NOT NULL DEFAULT ''")
    if (!cols.includes('ctx_usados')) db.exec('ALTER TABLE sesiones ADD COLUMN ctx_usados INTEGER NOT NULL DEFAULT 0')
    if (!cols.includes('ctx_ventana')) db.exec('ALTER TABLE sesiones ADD COLUMN ctx_ventana INTEGER NOT NULL DEFAULT 0')
    if (!cols.includes('tarea')) {
      db.exec('ALTER TABLE sesiones ADD COLUMN tarea INTEGER NOT NULL DEFAULT 0')
      // las corridas de antes: su sesión es la que guardó la ejecución (tabla del programador, en esta misma base)
      if (db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ejecuciones'").length > 0)
        db.exec("UPDATE sesiones SET tarea=1 WHERE id IN (SELECT sid FROM ejecuciones WHERE sid<>'')")
    }
    if (db.query("SELECT 1 FROM meta WHERE clave='esquema_v6'").length === 0) {
      if (db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ejecuciones'").length > 0)
        db.exec("UPDATE sesiones SET tarea=0 WHERE id IN (SELECT sid FROM ejecuciones WHERE sid<>'' AND (tarea LIKE 'delegar:%' OR tarea LIKE 'delegar-%'))")
      db.run("INSERT OR REPLACE INTO meta(clave,valor) VALUES('esquema_v6','1')", [])
    }
    db.exec('CREATE INDEX IF NOT EXISTS sesiones_oficina ON sesiones(oficina, agente)')
    db.exec(`
    CREATE TABLE IF NOT EXISTS costos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        oficina TEXT NOT NULL,
        agente TEXT NOT NULL DEFAULT '',
        origen TEXT NOT NULL,
        ref TEXT NOT NULL DEFAULT '',
        costo REAL NOT NULL,
        ts REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS costos_oficina ON costos(oficina, ts);
    `)
    // v7: `costos.modelo` (el nivel con que corrió: '' = no se sabe). Aditivo con valor por defecto: la app Swift, que comparte
    // la base, sigue insertando sin esa columna.
    if (!db.query('PRAGMA table_info(costos)').some((f) => txt(f.name) === 'modelo')) db.exec("ALTER TABLE costos ADD COLUMN modelo TEXT NOT NULL DEFAULT ''")
    // v8: los tokens de la corrida (entrada sin caché, caché leída, caché escrita, salida), para recalcular el costo con el precio de
    // otro modelo. 0 en las filas de antes (y en las de la app Swift): `tok_ok` marca las que sí los traen.
    for (const c of ['tok_entrada', 'tok_cache_leida', 'tok_cache_escrita', 'tok_salida', 'tok_ok'])
      if (!db.query('PRAGMA table_info(costos)').some((f) => txt(f.name) === c)) db.exec(`ALTER TABLE costos ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`)
  }

  // MARK: meta

  meta(clave: string): string | undefined {
    const f = this.db.query('SELECT valor FROM meta WHERE clave=?', [clave])[0]
    return f ? txt(f.valor) : undefined
  }

  fijarMeta(clave: string, valor: string) {
    this.db.run('INSERT INTO meta(clave,valor) VALUES(?,?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor', [clave, valor])
  }

  // MARK: olvidar una oficina

  /** Borra todo lo guardado para la carpeta `carpeta` (chats, Creador, reuniones, tareas, biblioteca, costos…): cualquier
   *  tabla con columna `oficina`, más los hijos que cuelgan por id. Se usa al crear una oficina nueva en una carpeta
   *  que pudo tener otra antes (borraron la carpeta y la recrearon con el mismo nombre): la nueva arranca de cero. */
  olvidarOficina(carpeta: string) {
    if (carpeta === '') return
    const db = this.db
    const tablas = db.query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((f) => txt(f.name))
    const conOficina = tablas.filter((t) => {
      try {
        return db.query(`PRAGMA table_info("${t.replace(/"/g, '""')}")`).some((f) => txt(f.name) === 'oficina')
      } catch {
        return false
      }
    })
    // los hijos con clave foránea van antes que su tabla
    conOficina.sort((a, b) => Number(b === 'turnos') - Number(a === 'turnos'))
    db.transaccion(() => {
      db.run('DELETE FROM mensajes WHERE sid IN (SELECT id FROM sesiones WHERE oficina=?)', [carpeta])
      if (tablas.includes('corrida_pasos') && tablas.includes('corridas')) {
        db.run('DELETE FROM corrida_pasos WHERE corrida IN (SELECT id FROM corridas WHERE oficina=?)', [carpeta])
      }
      for (const t of conOficina) db.run(`DELETE FROM "${t.replace(/"/g, '""')}" WHERE oficina=?`, [carpeta])
    })
  }

  // MARK: costos

  /** Guarda el costo estimado de una corrida. `agente` '' = sin agente; `modelo` = el nivel con que corrió ('' = no se sabe). */
  registrarCosto({ oficina, agente = '', origen, ref = '', costo, modelo = '', tokens }: { oficina: string; agente?: string; origen: string; ref?: string; costo?: number; modelo?: string; tokens?: Tokens }) {
    if (costo === undefined || !(costo > 0) || !Number.isFinite(costo)) return
    const t = tokens, ok = t !== undefined && t.entrada + t.cacheLeida + t.cacheEscrita + t.salida > 0
    try {
      this.db.run('INSERT INTO costos(oficina,agente,origen,ref,costo,ts,modelo,tok_entrada,tok_cache_leida,tok_cache_escrita,tok_salida,tok_ok) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        [oficina, agente, origen, ref, costo, Date.now() / 1000, modelo, ok ? t.entrada : 0, ok ? t.cacheLeida : 0, ok ? t.cacheEscrita : 0, ok ? t.salida : 0, ok ? 1 : 0])
    } catch {}
  }

  /** Totales de una oficina desde `desde` (epoch): total, por agente, por origen y por referencia de reunión. */
  costos(oficina: string, desde = 0, tasa?: (modelo: string) => { cinco_horas: number; semana: number }) {
    const p = [oficina, desde]
    const total = num(this.db.query('SELECT COALESCE(SUM(costo),0) AS t FROM costos WHERE oficina=? AND ts>=?', p)[0]?.t)
    const agrupar = (col: string, extra = '') => {
      const out: Record<string, number> = {}
      for (const f of this.db.query(`SELECT ${col} AS k, SUM(costo) AS s FROM costos WHERE oficina=? AND ts>=? ${extra} GROUP BY ${col}`, p)) {
        const k = txt(f.k)
        if (k !== '') out[k] = (out[k] ?? 0) + num(f.s)
      }
      return out
    }
    // lo que sirve para recalcular con otro modelo: los tokens de las corridas que los traen y lo que costaron (a precio de Claude)
    const tk = this.db.query('SELECT COALESCE(SUM(tok_entrada),0) AS e, COALESCE(SUM(tok_cache_leida),0) AS l, COALESCE(SUM(tok_cache_escrita),0) AS w, COALESCE(SUM(tok_salida),0) AS s, COALESCE(SUM(costo),0) AS c, COUNT(*) AS n FROM costos WHERE oficina=? AND ts>=? AND tok_ok=1', p)[0]
    const tokens = { entrada: num(tk?.e), cacheLeida: num(tk?.l), cacheEscrita: num(tk?.w), salida: num(tk?.s), usd: num(tk?.c), corridas: num(tk?.n) }
    const r = { total, tokens, agentes: agrupar('agente'), origenes: agrupar('origen'), modelos: agrupar('modelo'), reuniones: agrupar('ref', "AND origen IN ('reunion','sintesis')") }
    return tasa ? { ...r, puntos: this.puntosDe(this.db.query('SELECT agente, origen, modelo, SUM(costo) AS s FROM costos WHERE oficina=? AND ts>=? GROUP BY agente, origen, modelo', p), tasa) } : r
  }

  /** Los dólares de unas filas agrupadas (agente, origen, modelo, s) en puntos de cada ventana, con la tasa del nivel de cada una. */
  private puntosDe(filas: Record<string, SQLValor>[], tasa: (modelo: string) => { cinco_horas: number; semana: number }) {
    const vacio = () => ({ total: 0, agentes: {} as Record<string, number>, origenes: {} as Record<string, number>, modelos: {} as Record<string, number> })
    const out = { cinco_horas: vacio(), semana: vacio() }
    for (const f of filas) {
      const modelo = txt(f.modelo), t = tasa(modelo), usd = num(f.s)
      for (const clave of ['cinco_horas', 'semana'] as const) {
        const v = usd * t[clave], o = out[clave]
        o.total += v
        const sumar = (m: Record<string, number>, k: string) => { if (k !== '') m[k] = (m[k] ?? 0) + v }
        sumar(o.agentes, txt(f.agente)); sumar(o.origenes, txt(f.origen)); o.modelos[modelo] = (o.modelos[modelo] ?? 0) + v
      }
    }
    return out
  }

  /** El detalle de lo gastado desde `desde`, filtrado por agente y/o por origen: total, corridas, por origen, por modelo y
   *  los trabajos (origen + ref) que más gastaron, con cuántas veces corrieron y cuándo fue la última. */
  costosDetalle(oficina: string, desde = 0, filtro: { agente?: string; origen?: string } = {}, limite = 15, tasa: (modelo: string) => { cinco_horas: number; semana: number } = () => ({ cinco_horas: 0, semana: 0 })) {
    let donde = 'oficina=? AND ts>=?'
    const p: (string | number)[] = [oficina, desde]
    if (filtro.agente !== undefined) { donde += ' AND agente=?'; p.push(filtro.agente) }
    if (filtro.origen !== undefined) { donde += ' AND origen=?'; p.push(filtro.origen) }
    const tot = this.db.query(`SELECT COALESCE(SUM(costo),0) AS t, COUNT(*) AS n FROM costos WHERE ${donde}`, p)[0]
    const agrupar = (col: string) => {
      const out: Record<string, number> = {}
      for (const f of this.db.query(`SELECT ${col} AS k, SUM(costo) AS s FROM costos WHERE ${donde} GROUP BY ${col}`, p)) out[txt(f.k)] = num(f.s)
      return out
    }
    // por trabajo (origen + ref + agente), con los puntos de la semana según el nivel de cada corrida
    const porTrabajo = new Map<string, { origen: string; ref: string; agente: string; usd: number; pts: number; veces: number; ultimo: number }>()
    for (const f of this.db.query(`SELECT origen, ref, agente, modelo, SUM(costo) AS s, COUNT(*) AS n, MAX(ts) AS u FROM costos WHERE ${donde} GROUP BY origen, ref, agente, modelo`, p)) {
      const k = txt(f.origen) + '\u001f' + txt(f.ref) + '\u001f' + txt(f.agente)
      const t = porTrabajo.get(k) ?? { origen: txt(f.origen), ref: txt(f.ref), agente: txt(f.agente), usd: 0, pts: 0, veces: 0, ultimo: 0 }
      t.usd += num(f.s); t.pts += num(f.s) * tasa(txt(f.modelo)).semana; t.veces += num(f.n); t.ultimo = Math.max(t.ultimo, num(f.u))
      porTrabajo.set(k, t)
    }
    const trabajos = [...porTrabajo.values()].sort((a, b) => b.usd - a.usd).slice(0, limite)
    const puntos = this.puntosDe(this.db.query(`SELECT agente, origen, modelo, SUM(costo) AS s FROM costos WHERE ${donde} GROUP BY agente, origen, modelo`, p), tasa)
    return { total: num(tot?.t), corridas: num(tot?.n), origenes: agrupar('origen'), modelos: agrupar('modelo'), agentes: agrupar('agente'), trabajos, puntos }
  }

  /** Un nombre legible para la `ref` de un costo: el título de su reunión o entrega, o el primer mensaje de su charla (o
   *  de la charla de la corrida de tarea). undefined si no se encuentra. */
  tituloDeRef(oficina: string, ref: string): string | undefined {
    if (ref === '') return undefined
    const hay = (t: string) => this.db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [t]).length > 0
    const primero = (sid: string) => txt(this.db.query("SELECT texto FROM mensajes WHERE sid=? AND rol='u' ORDER BY id LIMIT 1", [sid])[0]?.texto)
    try {
      if (hay('reuniones')) {
        const r = this.db.query('SELECT titulo, tema FROM reuniones WHERE id=? AND oficina=?', [ref, oficina])[0]
        if (r) return txt(r.titulo) || txt(r.tema) || undefined
      }
      if (hay('entregas')) {
        const e = this.db.query('SELECT titulo FROM entregas WHERE oficina=? AND ref=? ORDER BY id DESC LIMIT 1', [oficina, ref])[0]
        if (e && txt(e.titulo) !== '') return txt(e.titulo)
      }
      const m = primero(ref)
      if (m !== '') return m
      if (hay('ejecuciones')) {
        const ej = this.db.query("SELECT sid FROM ejecuciones WHERE oficina=? AND tarea=? AND sid<>'' ORDER BY id DESC LIMIT 1", [oficina, ref])[0]
        if (ej) { const t = primero(txt(ej.sid)); if (t !== '') return t }
      }
    } catch {}
    return undefined
  }

  // MARK: sesiones

  agenteDe(sid: string): string | undefined {
    const f = this.db.query('SELECT agente FROM sesiones WHERE id=?', [sid])[0]
    return f ? txt(f.agente) : undefined
  }

  estaActiva(sid: string): boolean {
    return num(this.db.query('SELECT activa FROM sesiones WHERE id=?', [sid])[0]?.activa) !== 0
  }

  /** Oficina dueña de la sesión ('' = anterior a las oficinas), o undefined si no existe. */
  oficinaDe(sid: string): string | undefined {
    const f = this.db.query('SELECT oficina FROM sesiones WHERE id=?', [sid])[0]
    return f ? txt(f.oficina) : undefined
  }

  /** Crea la sesión si no existe. `tarea`: es la conversación de una corrida (no se lista como charla); si la sesión ya
   *  existía se queda como estaba. */
  asegurarSesion(sid: string, agente: string, oficina = '', tarea = false) {
    this.db.run('INSERT OR IGNORE INTO sesiones(id,agente,creada,activa,oficina,tarea) VALUES(?,?,?,0,?,?)', [sid, agente, Date.now() / 1000, oficina, tarea ? 1 : 0])
  }

  marcarActiva(sid: string) { this.db.run('UPDATE sesiones SET activa=1 WHERE id=?', [sid]) }

  /** Guarda cuánto contexto ocupa la charla tras su último turno. Sin ventana nueva, se queda la anterior. */
  fijarContexto(sid: string, u: { usados: number; ventana?: number }) {
    this.db.run('UPDATE sesiones SET ctx_usados=?, ctx_ventana=COALESCE(NULLIF(?,0),ctx_ventana) WHERE id=?', [Math.round(u.usados), Math.round(u.ventana ?? 0), sid])
  }

  /** Cuánto contexto ocupa la charla (lo del último turno), o undefined si todavía no se sabe. */
  contexto(sid: string): { usados: number; ventana?: number } | undefined {
    const f = this.db.query('SELECT ctx_usados, ctx_ventana FROM sesiones WHERE id=?', [sid])[0]
    const usados = num(f?.ctx_usados)
    if (!(usados > 0)) return undefined
    const ventana = num(f?.ctx_ventana)
    return ventana > 0 ? { usados, ventana } : { usados }
  }

  /** Charla más reciente del agente que tenga mensajes (sin las de tareas), o undefined. */
  ultimaSesion(agente: string, oficina = ''): string | undefined {
    const f = this.db.query(`
      SELECT s.id FROM sesiones s WHERE s.agente=? AND s.oficina=? AND s.tarea=0 AND EXISTS (SELECT 1 FROM mensajes m WHERE m.sid=s.id)
      ORDER BY (SELECT MAX(id) FROM mensajes m WHERE m.sid=s.id) DESC LIMIT 1`, [agente, oficina])[0]
    return f ? txt(f.id) : undefined
  }

  /** Sesiones de la oficina que tienen mensajes, la más reciente primero (por el último mensaje). Para la lista de
   *  charlas: el primer mensaje del usuario hace de título y el último de vista previa. `agente` filtra. Las conversaciones
   *  de tareas y encargos no son charlas: no van. */
  sesiones(oficina: string, agente?: string, limite = 300): ResumenSesion[] {
    const p: (string | number)[] = [oficina]
    if (agente !== undefined) p.push(agente)
    p.push(limite)
    return this.db.query(`
      SELECT s.id, s.agente,
        (SELECT texto FROM mensajes m WHERE m.sid=s.id AND m.rol='u' ORDER BY m.id LIMIT 1) AS primero,
        (SELECT texto FROM mensajes m WHERE m.sid=s.id ORDER BY m.id DESC LIMIT 1) AS ultimo,
        (SELECT rol FROM mensajes m WHERE m.sid=s.id ORDER BY m.id DESC LIMIT 1) AS rol,
        (SELECT MAX(ts) FROM mensajes m WHERE m.sid=s.id) AS ts,
        (SELECT COUNT(*) FROM mensajes m WHERE m.sid=s.id) AS n,
        (SELECT MIN(ts) FROM mensajes m WHERE m.sid=s.id) AS inicio,
        (SELECT texto FROM mensajes m WHERE m.sid=s.id ORDER BY m.id LIMIT 1) AS abre,
        (SELECT rol FROM mensajes m WHERE m.sid=s.id ORDER BY m.id LIMIT 1) AS abre_rol
      FROM sesiones s
      WHERE s.oficina=? AND s.tarea=0 ${agente !== undefined ? 'AND s.agente=?' : ''} AND EXISTS (SELECT 1 FROM mensajes m WHERE m.sid=s.id)
      ORDER BY ts DESC LIMIT ?`, p)
      .map((f) => ({ sid: txt(f.id), agente: txt(f.agente), primero: txt(f.primero), ultimo: txt(f.ultimo), rol: txt(f.rol), ts: num(f.ts), n: num(f.n),
        inicio: num(f.inicio), abre: txt(f.abre), abreRol: txt(f.abre_rol) }))
  }

  /** Charlas de la oficina (las de `sesiones`, sin límite) cuyo último mensaje es anterior a `antes` (segundos epoch): las
   *  que «Limpiar charlas viejas» se llevaría. `agente` filtra. La más vieja primero. */
  sesionesAntesDe(oficina: string, antes: number, agente?: string): { sid: string; agente: string; ts: number; n: number }[] {
    const p: (string | number)[] = [oficina]
    if (agente !== undefined) p.push(agente)
    p.push(antes)
    return this.db.query(`
      SELECT s.id, s.agente, MAX(m.ts) AS ts, COUNT(*) AS n
      FROM sesiones s JOIN mensajes m ON m.sid=s.id
      WHERE s.oficina=? AND s.tarea=0 ${agente !== undefined ? 'AND s.agente=?' : ''}
      GROUP BY s.id HAVING MAX(m.ts) < ?
      ORDER BY ts`, p)
      .map((f) => ({ sid: txt(f.id), agente: txt(f.agente), ts: num(f.ts), n: num(f.n) }))
  }

  /** Conversaciones de las corridas sin la persona (las que `sesiones` deja afuera), la más reciente primero: una por
   *  sesión, con la tarea y cómo terminó su última corrida. Las tareas de `oficina.json` (sin «:» en el id) y también los
   *  pasos de flujo, encargos, pedidos de colegas y demás (llevan prefijo), salvo las delegaciones (ya son charlas) y lo
   *  interno de la memoria de la secretaría. Sin la tabla de ejecuciones (todavía no corrió nada), ninguna. */
  sesionesDeTareas(oficina: string, agente?: string, limite = 200): SesionDeTarea[] {
    const p: (string | number)[] = [oficina]
    if (agente !== undefined) p.push(agente)
    p.push(limite)
    try {
      return this.db.query(`
        SELECT e.sid, e.agente, e.tarea, e.estado, e.inicio,
          (SELECT texto FROM mensajes m WHERE m.sid=e.sid ORDER BY m.id DESC LIMIT 1) AS ultimo,
          (SELECT rol FROM mensajes m WHERE m.sid=e.sid ORDER BY m.id DESC LIMIT 1) AS rol,
          (SELECT MAX(ts) FROM mensajes m WHERE m.sid=e.sid) AS ts,
          (SELECT COUNT(*) FROM mensajes m WHERE m.sid=e.sid) AS n
        FROM ejecuciones e
        WHERE e.id IN (SELECT MAX(id) FROM ejecuciones WHERE oficina=? ${agente !== undefined ? 'AND agente=?' : ''} AND sid<>'' AND (instr(tarea, ':')=0 OR (
          tarea NOT LIKE 'delegar:%' AND tarea NOT LIKE 'secretaria-importar:%' AND tarea NOT LIKE 'secretaria-orden:%'
          AND NOT EXISTS (SELECT 1 FROM sesiones s WHERE s.id=ejecuciones.sid AND s.tarea=0))) GROUP BY sid)
        ORDER BY e.id DESC LIMIT ?`, p)
        .map((f) => ({ sid: txt(f.sid), agente: txt(f.agente), tarea: txt(f.tarea), estado: txt(f.estado), ultimo: txt(f.ultimo), rol: txt(f.rol),
          ts: num(f.ts) || num(f.inicio), n: num(f.n) }))
    } catch {
      return []
    }
  }

  // MARK: mensajes

  agregar(sid: string, rol: 'u' | 'a', texto: string, error = false) {
    this.db.run('INSERT INTO mensajes(sid,rol,texto,error,ts) VALUES(?,?,?,?,?)', [sid, rol, texto, error ? 1 : 0, Date.now() / 1000])
  }

  mensajes(sid: string, limite = 500): Mensaje[] {
    return this.db.query('SELECT rol,texto,error FROM (SELECT id,rol,texto,error FROM mensajes WHERE sid=? ORDER BY id DESC LIMIT ?) ORDER BY id', [sid, limite])
      .map((f) => ({ r: txt(f.rol), t: txt(f.texto), e: num(f.error) !== 0 }))
  }

  /** Cuándo se escribió (segundos epoch) el mensaje número `indice` de la charla (desde 0), o undefined si no hay. */
  tsMensaje(sid: string, indice: number): number | undefined {
    const f = this.db.query('SELECT ts FROM mensajes WHERE sid=? ORDER BY id LIMIT 1 OFFSET ?', [sid, Math.max(0, Math.floor(indice))])[0]
    return f ? num(f.ts) : undefined
  }

  cuentaMensajes(sid: string): number {
    return num(this.db.query('SELECT COUNT(*) AS n FROM mensajes WHERE sid=?', [sid])[0]?.n)
  }

  close() { this.db.close() }
}

export type Mensaje = { r: string; t: string; e: boolean }
export type ResumenSesion = { sid: string; agente: string; primero: string; ultimo: string; rol: string; ts: number; n: number; inicio?: number; abre?: string; abreRol?: string }
export type SesionDeTarea = { sid: string; agente: string; tarea: string; estado: string; ultimo: string; rol: string; ts: number; n: number }
