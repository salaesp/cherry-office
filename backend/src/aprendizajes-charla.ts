// Lo aprendido en las charlas (docs/plan-memoria.md, M4): cuando una charla con cualquier agente queda quieta un rato, un
// modelo rápido la lee y propone hechos sueltos para la memoria de la oficina («Luis prefiere WhatsApp a la mañana»).
// No entra nada solo: cada propuesta es una sugerencia que la persona suma o descarta, en la charla (una tarjeta debajo
// de la última respuesta) o en la Bandeja («Para la memoria»). Nunca se guarda la charla entera.
//
// - Se dispara solo: un bucle cada `intervalo` mira las charlas de la oficina abierta (no las corridas de tareas) que
//   llevan `pausa` sin mensajes, tienen al menos `minNuevos` mensajes sin leer y se movieron en los últimos `dias`. Lee
//   solo lo nuevo desde la última vez (`charla_aprendizajes_leidas.hasta` = cuántos mensajes había) con un poco de
//   contexto antes. Una charla a la vez y hasta `maxPorHora` lecturas por hora, para no gastar de más.
// - La extracción va aparte (`Motor.sinAgente`, como «Sacar tareas»): no usa ni ensucia la sesión del agente.
// - Sumar llama a `anotarEnTema` (o al diario si no hay tema): queda como aporte sin consolidar y el bibliotecario lo ordena.
// - HQ_APRENDIZAJES=off lo apaga (lo que ya estaba propuesto se sigue pudiendo sumar o descartar).
// - La secretaría también propone acá lo que ve en sus fuentes (WhatsApp, Gmail, el calendario) con `memoria_para_oficina`
//   (secretaria-memoria.ts): `origen` «secretaria» y `fuente` («WhatsApp · Luis»). Mismo circuito: nada entra sin aprobación.
import { ClaudeError } from './claude-runner.js'
import { conocimientoDe } from './conocimiento.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, type Obj } from './json.js'
import { ErrorMemoria, LimitesMemoria, anotarEnDiario, anotarEnTema, listarTemas } from './memoria-estructura.js'
import { OficinaStore, type AgenteDef, type Oficina } from './oficina.js'
import { no404, no405, type Resp } from './router.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { num, txt, type Fila, type SQLiteDB } from './sqlite.js'
import type { Mensaje, ResumenSesion } from './store.js'
import { CajaCosto } from './stream.js'
import { largo, prefijo, uuidValido } from './validar.js'

export const LimitesAprendizajes = {
  /** Cuántos hechos propone como mucho por lectura. */
  maxPorLectura: 5,
  /** Mensajes nuevos (de los dos lados) para que valga la pena leer. */
  minNuevos: 4,
  /** Mensajes de antes que se le pasan como contexto (ya leídos). */
  contexto: 4,
  maxTranscripcion: 24_000,
  maxHecho: LimitesMemoria.maxHecho,
  maxTema: LimitesMemoria.maxTema,
  maxPorHora: 6,
  /** Pendientes por oficina: pasado eso no se lee más hasta que se resuelvan. */
  maxPendientes: 200,
}

export type Aprendizaje = {
  id: number; oficina: string; sid: string; agente: string; turno: number; tema: string; hecho: string; estado: string; creada: number
  /** «charla» (lo leyó el bucle) o «secretaria» (lo propuso la secretaría desde una fuente). */
  origen: string
  /** De dónde salió, si lo propuso la secretaría: «WhatsApp · Luis», «Gmail · Colegio». */
  fuente: string
}

const deFila = (f: Fila): Aprendizaje => ({
  id: num(f.id), oficina: txt(f.oficina), sid: txt(f.sid), agente: txt(f.agente), turno: num(f.turno), tema: txt(f.tema), hecho: txt(f.hecho),
  estado: txt(f.estado), creada: num(f.creada), origen: txt(f.origen) || 'charla', fuente: txt(f.fuente),
})
const cols = 'id, oficina, sid, agente, turno, tema, hecho, estado, creada, origen, fuente'
const unaLinea = (t: string) => t.replace(/\s+/g, ' ').trim()

export class DatosAprendizajes {
  constructor(private readonly db: SQLiteDB, private readonly reloj: () => number = () => Date.now() / 1000) {}

  ahora() { return this.reloj() }

  preparar() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS charla_aprendizajes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          oficina TEXT NOT NULL,
          sid TEXT NOT NULL,
          agente TEXT NOT NULL,
          turno INTEGER NOT NULL,
          tema TEXT NOT NULL DEFAULT '',
          hecho TEXT NOT NULL,
          estado TEXT NOT NULL DEFAULT 'pendiente',
          creada REAL NOT NULL,
          resuelta REAL
      );
      CREATE INDEX IF NOT EXISTS charla_aprendizajes_oficina ON charla_aprendizajes(oficina, estado);
      CREATE INDEX IF NOT EXISTS charla_aprendizajes_sid ON charla_aprendizajes(sid);
      CREATE TABLE IF NOT EXISTS charla_aprendizajes_leidas (
          oficina TEXT NOT NULL,
          sid TEXT NOT NULL,
          hasta INTEGER NOT NULL,
          ts REAL NOT NULL,
          PRIMARY KEY (oficina, sid)
      );
    `)
    const cs = this.db.query('PRAGMA table_info(charla_aprendizajes)').map((f) => txt(f.name))
    if (!cs.includes('origen')) this.db.exec("ALTER TABLE charla_aprendizajes ADD COLUMN origen TEXT NOT NULL DEFAULT 'charla'")
    if (!cs.includes('fuente')) this.db.exec("ALTER TABLE charla_aprendizajes ADD COLUMN fuente TEXT NOT NULL DEFAULT ''")
  }

  agregar(a: Omit<Aprendizaje, 'id' | 'estado' | 'creada' | 'origen' | 'fuente'> & { origen?: string; fuente?: string }): number {
    this.db.run('INSERT INTO charla_aprendizajes(oficina,sid,agente,turno,tema,hecho,creada,origen,fuente) VALUES(?,?,?,?,?,?,?,?,?)',
      [a.oficina, a.sid, a.agente, a.turno, a.tema, a.hecho, this.ahora(), a.origen ?? 'charla', a.fuente ?? ''])
    return num(this.db.query('SELECT last_insert_rowid() AS id')[0]?.id)
  }

  pendientes(oficina: string): Aprendizaje[] {
    return this.db.query(`SELECT ${cols} FROM charla_aprendizajes WHERE oficina=? AND estado='pendiente' ORDER BY creada DESC, id`, [oficina]).map(deFila)
  }

  /** Todos los de una charla (también los resueltos: la tarjeta muestra cómo quedaron). */
  deCharla(oficina: string, sid: string): Aprendizaje[] {
    return this.db.query(`SELECT ${cols} FROM charla_aprendizajes WHERE oficina=? AND sid=? ORDER BY id`, [oficina, sid]).map(deFila)
  }

  pendiente(oficina: string, id: number): Aprendizaje | undefined {
    const f = this.db.query(`SELECT ${cols} FROM charla_aprendizajes WHERE oficina=? AND id=? AND estado='pendiente'`, [oficina, id])[0]
    return f ? deFila(f) : undefined
  }

  resolver(id: number, estado: 'sumada' | 'descartada') {
    this.db.run('UPDATE charla_aprendizajes SET estado=?, resuelta=? WHERE id=?', [estado, this.ahora(), id])
  }

  leidos(oficina: string, sid: string): number {
    return num(this.db.query('SELECT hasta FROM charla_aprendizajes_leidas WHERE oficina=? AND sid=?', [oficina, sid])[0]?.hasta)
  }

  marcarLeidos(oficina: string, sid: string, hasta: number) {
    this.db.run('INSERT OR REPLACE INTO charla_aprendizajes_leidas(oficina,sid,hasta,ts) VALUES(?,?,?,?)', [oficina, sid, hasta, this.ahora()])
  }
}

export const Aprendizajes = {
  marca: 'Sos quien cuida la memoria de la oficina',

  prompt(p: { oficina: Oficina; agente: AgenteDef; contexto: Mensaje[]; nuevos: Mensaje[]; temas: string[]; ya: string[] }): string {
    const of = p.oficina, a = p.agente
    const persona = of.duenio === '' ? 'Persona' : of.duenio
    const linea = (m: Mensaje) => `${m.r === 'u' ? persona : a.nombre}: ${m.t}`
    let charla = p.nuevos.filter((m) => !m.e).map(linea).join('\n\n')
    if (largo(charla) > LimitesAprendizajes.maxTranscripcion) charla = '[…]\n' + Array.from(charla).slice(-LimitesAprendizajes.maxTranscripcion).join('')
    const antes = p.contexto.filter((m) => !m.e).map((m) => prefijo(linea(m), 600)).join('\n\n')
    return `${Aprendizajes.marca} «${of.nombre}». ${persona} charló con ${a.nombre} (${a.rol}). Leé la charla y proponé lo que la oficina tendría que recordar.

${antes === '' ? '' : `Antes (ya revisado, solo para entender):\n${antes}\n\n`}Charla nueva:
${charla}

Temas que la memoria ya tiene (si un hecho va en uno, usá ese título exacto):
${p.temas.length === 0 ? '(todavía ninguno)' : p.temas.map((t) => `- ${t}`).join('\n')}
${p.ya.length === 0 ? '' : `\nYa propuesto de esta charla (no lo repitas):\n${p.ya.map((t) => `- ${t}`).join('\n')}\n`}
Devolvé SOLO un objeto JSON estricto (sin texto antes ni después, sin bloques de código) con esta forma:
{"aprendizajes": [{"tema": "a qué tema va, en pocas palabras", "hecho": "lo que hay que recordar"}]}
Reglas:
- Solo hechos que sigan valiendo después de esta charla y le sirvan a cualquiera de la oficina: preferencias o datos de personas, clientes y proveedores; precios, fechas y cifras; decisiones tomadas; cómo se hace algo acá.
- NO: tareas o pendientes, lo que el agente va a hacer, saludos, dudas sin resolver, opiniones del momento, ni lo que ya está en la memoria.
- "hecho": una o dos oraciones que se entiendan sin haber leído la charla (con nombres, fechas y cifras). Máximo ${LimitesAprendizajes.maxHecho} caracteres.
- "tema": hasta ${LimitesAprendizajes.maxTema} caracteres; vacío si no tiene un tema claro.
- Como mucho ${LimitesAprendizajes.maxPorLectura}. Si no hay nada que valga la pena, lista vacía: es lo más común.`
  },

  /** Respuesta del modelo → hechos válidos. undefined si no se puede leer. */
  parsear(t: string): { tema: string; hecho: string }[] | undefined {
    const a = t.indexOf('{'), b = t.lastIndexOf('}')
    if (a < 0 || b <= a) return undefined
    let o: unknown
    try { o = JSON.parse(t.slice(a, b + 1)) } catch { return undefined }
    if (!esObjeto(o) || !Array.isArray(o.aprendizajes)) return undefined
    const out: { tema: string; hecho: string }[] = []
    const vistos = new Set<string>()
    for (const x of o.aprendizajes) {
      if (!esObjeto(x) || typeof x.hecho !== 'string') continue
      const hecho = unaLinea(x.hecho)
      if (hecho === '' || largo(hecho) > LimitesAprendizajes.maxHecho || vistos.has(hecho.toLowerCase())) continue
      vistos.add(hecho.toLowerCase())
      out.push({ hecho, tema: prefijo(unaLinea(typeof x.tema === 'string' ? x.tema : ''), LimitesAprendizajes.maxTema) })
      if (out.length >= LimitesAprendizajes.maxPorLectura) break
    }
    return out
  },
}

export class AprendizajesCharla {
  readonly datos: DatosAprendizajes
  /** Segundos sin mensajes para leer una charla (HQ_APRENDIZAJES_PAUSA, 20 min). */
  readonly pausa: number
  /** Cada cuánto se mira (HQ_APRENDIZAJES_INTERVALO, 5 min). */
  readonly intervalo: number
  /** Hasta cuántos días atrás se miran charlas (no se leen las viejas al prender esto). */
  readonly dias = 2
  readonly activo: boolean
  /** Quién lee la charla (se puede cambiar en los tests). */
  leer: (prompt: string, cwd: string, caja: CajaCosto) => Promise<string>
  private lecturas: number[] = []
  private corriendo = false
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly s: Servicios, reloj?: () => number) {
    this.datos = new DatosAprendizajes(s.store.db, reloj)
    this.datos.preparar()
    const n = (v: string | undefined, def: number) => { const x = Number(v); return v !== undefined && v !== '' && Number.isFinite(x) && x >= 0 ? x : def }
    this.pausa = n(s.env.HQ_APRENDIZAJES_PAUSA, 20 * 60)
    this.intervalo = n(s.env.HQ_APRENDIZAJES_INTERVALO, 5 * 60)
    this.activo = (s.env.HQ_APRENDIZAJES ?? '').trim().toLowerCase() !== 'off'
    this.leer = (prompt, cwd, caja) => s.motor.sinAgente(prompt, { timeout: 120, cwd, obs: caja.observador() })
  }

  iniciar() {
    if (!this.activo || this.timer || this.intervalo <= 0) return
    this.timer = setInterval(() => { void this.revisar() }, this.intervalo * 1000)
    this.timer.unref?.()
  }

  detener() { if (this.timer) clearInterval(this.timer); this.timer = undefined }

  /** Las charlas de la oficina que tocan leer ahora. */
  candidatas(carpeta: string, oficina: Oficina): ResumenSesion[] {
    const ahora = this.datos.ahora()
    return this.s.store.sesiones(carpeta, undefined, 100).filter((x) =>
      x.ts > 0 && ahora - x.ts >= this.pausa && ahora - x.ts <= this.dias * 86400 && x.rol === 'a'
      && x.n - this.datos.leidos(carpeta, x.sid) >= LimitesAprendizajes.minNuevos
      && oficina.agentes.some((a) => a.id === x.agente))
  }

  /** Una vuelta: lee hasta una charla (respetando el tope por hora). Devuelve cuántos hechos propuso. */
  async revisar(): Promise<number> {
    if (this.corriendo) return 0
    const act = this.s.oficinas.activa()
    if (!act) return 0
    const hora = this.datos.ahora() - 3600
    this.lecturas = this.lecturas.filter((t) => t > hora)
    if (this.lecturas.length >= LimitesAprendizajes.maxPorHora) return 0
    if (this.datos.pendientes(act.carpeta).length >= LimitesAprendizajes.maxPendientes) return 0
    let oficina: Oficina
    try { oficina = OficinaStore.leer(act.carpeta) } catch { return 0 }
    const x = this.candidatas(act.carpeta, oficina)[0]
    if (!x) return 0
    this.corriendo = true
    try { return await this.leerCharla(act.carpeta, oficina, x.sid) } finally { this.corriendo = false }
  }

  /** Lee lo nuevo de una charla y guarda lo que proponga. */
  async leerCharla(carpeta: string, oficina: Oficina, sid: string): Promise<number> {
    const agente = oficina.agentes.find((a) => a.id === this.s.store.agenteDe(sid))
    if (!agente) return 0
    const total = this.s.store.cuentaMensajes(sid)
    const msgs = this.s.store.mensajes(sid, 500)
    const offset = total - msgs.length
    const desde = Math.max(0, this.datos.leidos(carpeta, sid) - offset)
    const nuevos = msgs.slice(desde)
    if (!nuevos.some((m) => m.r === 'u' && !m.e)) { this.datos.marcarLeidos(carpeta, sid, total); return 0 }
    const temas = listarTemas(carpeta).slice(0, 80).map((t) => t.titulo)
    const ya = this.datos.deCharla(carpeta, sid).map((a) => a.hecho).slice(-20)
    const prompt = Aprendizajes.prompt({ oficina, agente, contexto: msgs.slice(Math.max(0, desde - LimitesAprendizajes.contexto), desde), nuevos, temas, ya })
    this.lecturas.push(this.datos.ahora())
    const caja = new CajaCosto()
    let t: string
    try {
      t = await this.leer(prompt, carpeta, caja)
    } catch (e) {
      // sin marcar como leída: se vuelve a intentar en otra vuelta (el tope por hora evita insistir de más)
      this.s.log.warn(`aprendizajes: no pude leer la charla ${sid.slice(0, 8)}: ${e instanceof ClaudeError ? e.mensaje : e}`)
      return 0
    } finally {
      this.s.store.registrarCosto({ oficina: carpeta, agente: agente.id, origen: 'aprendizajes', ref: sid, costo: caja.valor })
    }
    const hechos = Aprendizajes.parsear(t) ?? []
    const turno = total - 1   // debajo de la última respuesta
    for (const h of hechos) this.datos.agregar({ oficina: carpeta, sid, agente: agente.id, turno, tema: h.tema, hecho: h.hecho })
    this.datos.marcarLeidos(carpeta, sid, total)
    this.s.log.info(`aprendizajes: charla ${sid.slice(0, 8)} con ${agente.id}: ${hechos.length} propuestos`)
    return hechos.length
  }

  /** Lo que la secretaría propone desde una fuente (herramienta `memoria_para_oficina`). Devuelve un error para el modelo, o
   *  undefined si quedó propuesto. `sid` es su corrida (una revisión) o la charla con la persona: ahí se ve como tarjeta. */
  proponerDeFuente(p: { oficina: string; sid: string; agente: string; hecho: string; tema: string; fuente: string }): string | undefined {
    const hecho = unaLinea(p.hecho), tema = unaLinea(p.tema), fuente = prefijo(unaLinea(p.fuente), 80)
    if (hecho === '') return 'Falta «hecho».'
    if (largo(hecho) > LimitesAprendizajes.maxHecho) return `El hecho puede tener hasta ${LimitesAprendizajes.maxHecho} caracteres: resumilo.`
    if (largo(tema) > LimitesAprendizajes.maxTema) return `El tema puede tener hasta ${LimitesAprendizajes.maxTema} caracteres.`
    const pend = this.datos.pendientes(p.oficina)
    if (pend.length >= LimitesAprendizajes.maxPendientes) return 'Hay muchas cosas esperando que la persona las revise: dejalo para más adelante.'
    if (pend.some((x) => x.hecho.toLowerCase() === hecho.toLowerCase())) return 'Eso ya está propuesto y espera que la persona lo revise.'
    this.datos.agregar({ oficina: p.oficina, sid: p.sid, agente: p.agente, turno: this.s.store.cuentaMensajes(p.sid), tema, hecho, origen: 'secretaria', fuente })
    return undefined
  }

  // MARK: resolver

  json(a: Aprendizaje, oficina?: Oficina): Obj {
    const nombre = oficina?.agentes.find((x) => x.id === a.agente)?.nombre ?? a.agente
    return { id: a.id, sid: a.sid, agente: a.agente, nombre, turno: a.turno, tema: a.tema, hecho: a.hecho, estado: a.estado, creada: a.creada, origen: a.origen, fuente: a.fuente }
  }

  private oficina(carpeta: string): Oficina | undefined { try { return OficinaStore.leer(carpeta) } catch { return undefined } }

  pendientesJSON(carpeta: string): Obj[] {
    const of = this.oficina(carpeta)
    return this.datos.pendientes(carpeta).map((a) => this.json(a, of))
  }

  deCharlaJSON(carpeta: string, sid: string): Obj[] {
    const of = this.oficina(carpeta)
    return this.datos.deCharla(carpeta, sid).map((a) => this.json(a, of))
  }

  sumar(carpeta: string, id: number, reindexar = true): Obj {
    const a = this.datos.pendiente(carpeta, id)
    if (!a) throw new ErrorAPI(404, 'Eso ya no está pendiente.')
    const of = this.oficina(carpeta)
    if (!of) throw new ErrorAPI(500, 'No pude leer la oficina.')
    if ((of.memoria?.version ?? 1) < 2) throw new ErrorAPI(409, 'La memoria de esta oficina todavía no se migró.')
    const nombre = of.agentes.find((x) => x.id === a.agente)?.nombre ?? a.agente
    const autor = a.origen === 'secretaria' ? `${nombre} (secretaría${a.fuente === '' ? '' : `, ${a.fuente}`})` : `${of.duenio === '' ? 'Vos' : of.duenio} (charla con ${nombre})`
    let destino: Obj
    try {
      if (a.tema === '') { anotarEnDiario(carpeta, { texto: a.hecho, autor }); destino = { diario: true } }
      else { const r = anotarEnTema(carpeta, { tema: a.tema, hecho: a.hecho, autor }); destino = { tema: r.slug, titulo: r.titulo } }
    } catch (e) {
      if (e instanceof ErrorMemoria) throw new ErrorAPI(409, e.message)
      throw e
    }
    this.datos.resolver(id, 'sumada')
    if (reindexar) conocimientoDe(this.s)?.datos.sincronizar(carpeta, true)
    return { ok: true, ...destino }
  }

  descartar(carpeta: string, id: number): Obj {
    if (!this.datos.pendiente(carpeta, id)) throw new ErrorAPI(404, 'Eso ya no está pendiente.')
    this.datos.resolver(id, 'descartada')
    return { ok: true }
  }

  lote(carpeta: string, accion: 'sumar' | 'descartar', ids: number[]): Obj {
    let hechas = 0
    const errores: string[] = []
    for (const id of ids) {
      try {
        if (accion === 'sumar') this.sumar(carpeta, id, false)
        else this.descartar(carpeta, id)
        hechas++
      } catch (e) {
        if (!(e instanceof ErrorAPI)) throw e
        if (e.status !== 404) errores.push(e.message)
      }
    }
    if (accion === 'sumar' && hechas > 0) conocimientoDe(this.s)?.datos.sincronizar(carpeta, true)
    return { ok: errores.length === 0, hechas, ...(errores.length > 0 ? { error: errores[0] } : {}) }
  }

  /** `/api/aprendizajes`: GET (pendientes; `?session=` los de esa charla, también resueltos) · POST `/:id/sumar` ·
   *  POST `/:id/descartar` · POST `/lote` {accion, ids}. */
  async atender(method: string, p: string[], query: Record<string, string | undefined>, body?: Buffer): Promise<Resp | null> {
    const carpeta = this.s.oficinas.requerirActiva().carpeta
    if (p.length === 2) {
      if (method !== 'GET') return no405
      const sid = (query.session ?? '').toLowerCase()
      if (sid !== '') {
        if (!uuidValido(sid)) return [400, { error: 'pedido inválido' }]
        return [200, { aprendizajes: this.deCharlaJSON(carpeta, sid) }]
      }
      return [200, { aprendizajes: this.pendientesJSON(carpeta) }]
    }
    if (method !== 'POST') return no405
    let b: unknown = {}
    if (body && body.length > 0) { try { b = JSON.parse(body.toString('utf8')) } catch { throw new ErrorAPI(400, 'JSON no válido.') } }
    if (p.length === 3 && p[2] === 'lote') {
      if (!esObjeto(b) || (b.accion !== 'sumar' && b.accion !== 'descartar')) throw new ErrorAPI(400, '«accion» tiene que ser «sumar» o «descartar».')
      const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is number => Number.isInteger(x) && (x as number) > 0) : []
      if (ids.length === 0 || ids.length > LimitesAprendizajes.maxPendientes) throw new ErrorAPI(400, `Mandá entre 1 y ${LimitesAprendizajes.maxPendientes} en «ids».`)
      return [200, this.lote(carpeta, b.accion, [...new Set(ids)])]
    }
    const id = Number(p[2])
    if (p.length !== 4 || !Number.isInteger(id) || id <= 0) return no404
    if (p[3] === 'sumar') return [200, this.sumar(carpeta, id)]
    if (p[3] === 'descartar') return [200, this.descartar(carpeta, id)]
    return no404
  }
}

/** El servicio (undefined hasta que se instala su módulo). */
export const aprendizajesDe = (s: Servicios) => s.huecos.aprendizajes as AprendizajesCharla | undefined

export function instalar(s: Servicios) {
  const m = new AprendizajesCharla(s)
  s.huecos.aprendizajes = m
  s.router.nucleo.push(async ({ method, partes, query, body }) => {
    if (partes[1] !== 'aprendizajes') return null
    return m.atender(method, partes, query as Record<string, string | undefined>, body)
  })
  s.alArrancar.push(() => m.iniciar())
  s.alCerrar.unshift(() => m.detener())
}

registrarModulo('aprendizajes', 68, instalar)
