// Las charlas y los proyectos (docs/plan-proyectos.md, «Las charlas y los proyectos»).
//
// - Cada charla sabe qué proyectos tiene la oficina (una sección corta en sus instrucciones, con delegar.ts como gancho) y,
//   si está vinculada a uno, su objetivo y lo último de su bitácora.
// - «Que se dé cuenta solo»: el agente llama a `proponer_proyecto` cuando nota que lo que se habla es de un proyecto que ya
//   existe (y la charla no está vinculada) o que la charla tiene pinta de proyecto nuevo. La propuesta viene armada (qué
//   anotar, qué hitos; o título, objetivo y responsable si es nuevo) y queda como tarjeta en la charla y en Bandeja › Hoy:
//   «Sumar» (o «Crear») y «No es de ahí». Nada cambia el proyecto sin el toque de la persona.
// - Sin insistir: una propuesta abierta por charla y proyecto; «No es de ahí» se recuerda (charla + proyecto, en hq.db) y la
//   herramienta lo rechaza si vuelve a intentarlo.
// - Respaldo barato: al terminar cada respuesta, si el agente no propuso nada y la charla no está vinculada, se buscan en
//   lo que escribió la persona (sin citas ni el texto que agrega la interfaz) los títulos de los proyectos (sin IA, sin
//   embeddings: la Pi no da). Solo el título entero: dos palabras sueltas en común («whatsapp», «definir») no dicen de qué
//   trata la charla, y eso lo juzga el agente, que sí ve el contexto. Con un solo título nombrado sale la misma tarjeta,
//   sin nada para anotar más que el vínculo.
import { mcpDe } from './consultas.js'
import { Delegaciones, delegacionesDe, type Tarjeta } from './delegar.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, type Obj } from './json.js'
import { MCPResultados, type IdentidadMCP, type MCPHerramientas, type MCPResultado } from './mcp-protocolo.js'
import { OficinaStore, type AgenteDef, type Oficina } from './oficina.js'
import { ProyectosAgente } from './permisos.js'
import type { OficinaActiva } from './oficinas.js'
import { PERSONA, Proyectos, bloqueProyecto, instruccionesProyectos, nombreDe, proyectosDe, type Proyecto } from './proyectos.js'
import { registrarModulo, type Servicios } from './servicios.js'
import type { SQLiteDB } from './sqlite.js'
import { plegar, prefijo } from './validar.js'

export const LimitesProyectosCharla = {
  maxPropuestasPorCorrida: 2,
  maxNotas: 3,
  maxNota: 400,
  maxHitos: 3,
  maxPorQue: 300,
  /** Líneas de bitácora que ve una charla vinculada. */
  bitacoraEnCharla: 4,
  /** Mensajes de la persona que mira el respaldo (los últimos). */
  mensajesRespaldo: 12,
  /** Mínimo de mensajes de la persona antes de que el respaldo mire la charla. */
  minMensajesRespaldo: 2,
}
const L = LimitesProyectosCharla

/** Estados de la tarjeta de proyecto que esperan a la persona. */
export const esperanPersonaProyecto = ['propuesta']

const una = (s: unknown, max: number) => prefijo(String(s ?? '').replace(/\s+/g, ' ').trim(), max)
/** Un título (que puede venir de texto de terceros) dentro de un texto para el agente: una línea, sin marcas de bloque. */
const seguro = (s: unknown, max = 80) => una(s, max).replace(/[<>`#]/g, '')
const activo = (p: Proyecto) => p.estado === 'abierto' || p.estado === 'esperando' || p.estado === 'pausado'
/** Lo que manda la interfaz en nombre de la persona (elegir una opción) no cuenta como hablar del proyecto. */
const esDeLaInterfaz = (t: string) => /^(Elijo|Elegí|Respuesta):/.test(t.trim())
const refCharla = (sid: string, agente: string) => `${sid}:${agente}`
/** Lo que escribió la persona de su puño: sin las líneas citadas («> …») ni lo que agrega la interfaz al «Contestar» un
 *  pendiente del reporte (el encabezado y la indicación entre paréntesis del final). */
export function propio(t: string): string {
  return t.split('\n')
    .filter((l) => !/^\s*>/.test(l) && !/^Te contesto sobre este pendiente de tu reporte\b/.test(l.trim()) && !/^\(Actualizá el tema según lo que te digo\b/.test(l.trim()))
    .join('\n').trim()
}
/** Si alguno de los textos nombra el título entero de un proyecto (de dos palabras o más). */
export function nombraTitulo(textos: string[], titulo: string): boolean {
  const t = plegar(titulo).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (t.split(' ').length < 2) return false
  return textos.some((x) => ` ${plegar(x).replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${t} `))
}

// MARK: - lógica pura

export { coincidencia } from './proyectos.js'

/** La parte de las instrucciones propia de esta charla: el proyecto al que está vinculada y cuándo proponer. */
export function instruccionesCharla(g: Proyectos, carpeta: string, o: Oficina, a: AgenteDef, sid: string, yaPropuso = false): string | undefined {
  const persona = o.duenio.trim() || 'la persona'
  const l: string[] = []
  const vinculados = sid ? g.deVinculo(carpeta, 'charla', refCharla(sid, a.id)) : []
  for (const p of vinculados.slice(0, 2)) {
    const bit = p.bitacora.slice(-L.bitacoraEnCharla).map((e) => `- ${e.cuando} · ${e.origen ? `[${e.origen}] ` : ''}${e.texto}`).join('\n')
    l.push(`### Esta charla es de un proyecto (${p.slug})`)
    l.push(bloqueProyecto(`vinculado ${p.slug}`, `Título: ${p.titulo}\nObjetivo: ${p.objetivo || '(sin objetivo)'}\nEstado: ${p.estado}${p.hitos.length ? `\nHitos: ${p.hitos.map((h) => `${h.hecho ? '[x]' : '[ ]'} ${h.texto}${h.fecha ? ` (${h.fecha})` : ''}`).join(' · ')}` : ''}${bit ? `\nÚltimo en la bitácora:\n${bit}` : ''}`))
    l.push(`- Cuando haya un avance, una decisión o una fecha, anotalo con proyecto("${p.slug}", nota…) sin preguntar si es de ahí.${Proyectos.participa(p, a.id) ? '' : ` Un hito nuevo, proponelo con proponer_proyecto(proyecto: "${p.slug}", hitos…).`}`)
  }
  if (vinculados.length > 0) return l.join('\n')
  if (yaPropuso) { l.push('### Proyectos y esta charla', 'Ya hubo una propuesta de proyecto en esta charla: no propongas otra.'); return l.join('\n') }
  if (g.slugs(carpeta).length === 0 && !sid) return undefined
  l.push('### Proponer un proyecto')
  l.push(`Si te das cuenta de que lo que se habla es de un proyecto de la lista y esta charla no está vinculada a él (${persona} ya lo tenía y empezó a hablarlo acá), o de que la charla tiene pinta de proyecto nuevo (algo de semanas: fechas futuras, varias etapas, algo que se retoma, varios agentes) que no se parece a ninguno, llamá a proponer_proyecto. No preguntes antes: queda como tarjeta y ${persona} la aprueba con un toque.`)
  l.push('- Una sola vez por charla y solo cuando es claro: que el tema de la charla sea ese proyecto, no que aparezca una palabra en común. Un recordatorio, un pendiente del día o un mensaje suelto no son de un proyecto aunque nombren algo que tiene que ver; ante la duda, no propongas.')
  l.push('- Si se parece a uno que ya existe, proponé sumar a ese, no crear otro.')
  l.push('- Traela armada con lo que ya sabés de la charla: qué anotar (avances, decisiones) y qué hitos o fechas; si es nuevo, título, objetivo y responsable.')
  return l.join('\n')
}

// MARK: - lo que no es de ahí (hq.db)

export class NoEsDeAhi {
  constructor(readonly db: SQLiteDB) {
    db.exec('CREATE TABLE IF NOT EXISTS proy_no_es (oficina TEXT NOT NULL, sid TEXT NOT NULL, proyecto TEXT NOT NULL, creado REAL NOT NULL, PRIMARY KEY (oficina, sid, proyecto))')
  }
  anotar(oficina: string, sid: string, proyecto: string) {
    this.db.run('INSERT OR REPLACE INTO proy_no_es(oficina,sid,proyecto,creado) VALUES(?,?,?,?)', [oficina, sid, proyecto, Date.now() / 1000])
  }
  es(oficina: string, sid: string, proyecto: string): boolean {
    return this.db.query('SELECT 1 AS x FROM proy_no_es WHERE oficina=? AND sid=? AND proyecto=?', [oficina, sid, proyecto]).length > 0
  }
  /** Un proyecto nuevo rechazado se anota como «nuevo:<título plegado>». */
  olvidar(oficina: string) { this.db.run('DELETE FROM proy_no_es WHERE oficina=?', [oficina]) }
}

// MARK: - el servicio

type Hito0 = { texto: string; fecha: string }
export type Propuesta = { proyecto?: string; nuevo?: { titulo: string; objetivo: string; responsable: string }; notas: string[]; hitos: Hito0[]; porQue: string; sola?: boolean }

export class ProyectosCharla {
  constructor(private readonly s: Servicios, private readonly d: Delegaciones, private readonly g: Proyectos, readonly noEs: NoEsDeAhi) {}

  /** Las propuestas abiertas de una charla. */
  abiertas(oficina: string, sid: string): Tarjeta[] {
    return this.d.store.deCharla(oficina, sid).filter((t) => t.tipo === 'proyecto' && t.estado === 'propuesta')
  }

  /** Arma la tarjeta. Devuelve un texto si hay que contestarle al agente con error. */
  proponer(oficina: string, o: Oficina, a: AgenteDef, sid: string, p: Propuesta, puede: () => boolean = () => true): Tarjeta | string {
    const ref = refCharla(sid, a.id)
    const previas = this.d.store.deCharla(oficina, sid).filter((t) => t.tipo === 'proyecto')
    // sin insistir: si la persona ya dijo que no a una propuesta en esta charla, no hay otra (ni de otro proyecto ni con otro nombre)
    const vinculada = this.g.deVinculo(oficina, 'charla', ref).length > 0
    if (!vinculada && previas.some((t) => t.estado === 'descartada' && !t.datos.caduca && t.datos.modo !== 'hitos')) return `${nombreDe(o, PERSONA)} ya dijo que no a una propuesta de proyecto en esta charla. No propongas otra.`
    const datos: Obj = { notas: p.notas, hitos: p.hitos, por_que: p.porQue, ...(p.sola ? { sola: true } : {}) }
    if (p.proyecto !== undefined) {
      const slug = this.g.buscar(oficina, p.proyecto, false)
      if (!slug) {
        const cerca = this.g.buscar(oficina, p.proyecto, true)
        return cerca ? `No hay un proyecto «${seguro(p.proyecto)}». ¿Es «${seguro(this.g.leer(oficina, cerca)?.titulo)}» (${cerca})? Volvé a llamar con ese identificador.` : 'No hay un proyecto así. Si es nuevo, mandá «nuevo» en lugar de «proyecto».'
      }
      const pr = this.g.requerir(oficina, slug)
      if (!activo(pr)) return `«${seguro(pr.titulo)}» está ${pr.estado}: no se le suman charlas.`
      const abiertas = this.abiertas(oficina, sid)
      if (pr.vinculos.some((v) => v.tipo === 'charla' && v.ref === ref)) {
        // ya vinculada: solo se proponen hitos (las notas, anotalas directo)
        if (p.hitos.length === 0) return `Esta charla ya está vinculada a «${seguro(pr.titulo)}»: anotá con proyecto("${slug}", nota…). Con proponer_proyecto solo se proponen hitos.`
        if (abiertas.some((t) => t.datos.proyecto === slug)) return 'Ya hay hitos propuestos en esta charla: esperá a que los vea.'
        Object.assign(datos, { modo: 'hitos', proyecto: slug, proyectoTitulo: pr.titulo, nombre: pr.titulo, notas: [] })
      } else {
        if (previas.some((t) => t.estado === 'hecha' || t.estado === 'propuesta')) return 'Ya hay una propuesta de proyecto en esta charla: esperá a que la vea.'
        if (this.noEs.es(oficina, sid, slug)) return `${nombreDe(o, PERSONA)} ya dijo que esta charla no es de «${seguro(pr.titulo)}». No lo vuelvas a proponer.`
        Object.assign(datos, { modo: 'sumar', proyecto: slug, proyectoTitulo: pr.titulo, nombre: pr.titulo })
      }
    } else if (p.nuevo) {
      const igual = this.g.buscar(oficina, p.nuevo.titulo, false), parecido = igual ? undefined : this.g.parecido(oficina, p.nuevo.titulo, 0.6, p.nuevo.objetivo)
      const ya = igual ? this.g.leer(oficina, igual) : parecido
      if (previas.some((t) => t.estado === 'hecha' || t.estado === 'propuesta')) return 'Ya hay una propuesta de proyecto en esta charla: esperá a que la vea.'
      if (ya) return `Ya hay un proyecto «${seguro(ya.titulo)}» (${ya.slug}). Si es eso, proponé sumar a ese («proyecto»: "${ya.slug}"); si es otra cosa, usá un título que no se confunda.`
      const clave = `nuevo:${plegar(p.nuevo.titulo).trim()}`
      if (this.noEs.es(oficina, sid, clave)) return `${nombreDe(o, PERSONA)} ya dijo que no quiere este proyecto. No lo vuelvas a proponer.`
      Object.assign(datos, { modo: 'crear', nuevo: p.nuevo, nombre: p.nuevo.titulo, clave })
    } else return 'Decí a qué proyecto («proyecto») o mandá uno nuevo («nuevo»).'
    // el tope por respuesta se cobra solo cuando de verdad queda una propuesta (un error no gasta)
    if (!puede()) return 'Ya propusiste suficiente en esta respuesta.'
    const t = this.d.store.crear({ oficina, agente: a.id, sid, turno: this.d.turno(sid), tipo: 'proyecto', estado: 'propuesta', datos })
    try { this.s.avisos.emitir({ id: `proyecto:${t.id}`, tipo: 'proyecto', agente: a.id, texto: datos.modo === 'crear' ? `${a.nombre} propone un proyecto: ${String(datos.nombre)}` : datos.modo === 'hitos' ? `${a.nombre} propone hitos para «${String(datos.nombre)}»` : `${a.nombre} propone sumar la charla a «${String(datos.nombre)}»`, ref: sid, creado: Date.now() / 1000 }, a.nombre) } catch {}
    return t
  }

  /** Lo que hace la persona con la tarjeta: sumar | crear (con lo que haya sacado o cambiado) | descartar («No es de ahí»). */
  async decidir(act: OficinaActiva, t: Tarjeta, accion: string, cuerpo: Obj): Promise<{ mensaje?: string }> {
    if (t.estado !== 'propuesta') throw new ErrorAPI(409, 'Esa propuesta ya se resolvió.')
    const o = act.oficina, c = act.carpeta
    const ag = o.agentes.find((x) => x.id === t.agente)
    const origen = `Charla con ${ag?.nombre ?? t.agente}`
    const nombreT = seguro(t.datos.nombre)
    if (accion === 'descartar') {
      if (t.datos.modo !== 'hitos') this.noEs.anotar(c, t.sid, String(t.datos.modo === 'crear' ? t.datos.clave : t.datos.proyecto))
      this.d.store.poner(t.id, { estado: 'descartada' })
      this.d.novedad(t, t.datos.modo === 'crear' ? `${nombreDe(o, PERSONA)} no quiso armar «${nombreT}» como proyecto.` : t.datos.modo === 'hitos' ? `${nombreDe(o, PERSONA)} no quiso sumar esos hitos a «${nombreT}».` : `${nombreDe(o, PERSONA)} dijo que esta charla no es de «${nombreT}».`, false)
      return {}
    }
    if (accion !== 'sumar' && accion !== 'crear') throw new ErrorAPI(400, 'Esa acción no corresponde a esta tarjeta.')
    // lo que la persona dejó (índices) de las notas y los hitos propuestos
    const elegir = <T>(xs: T[], k: string): T[] => Array.isArray(cuerpo[k]) ? (cuerpo[k] as unknown[]).filter((i): i is number => typeof i === 'number').map((i) => xs[i]).filter((x): x is T => x !== undefined) : xs
    const notas = elegir((Array.isArray(t.datos.notas) ? t.datos.notas : []).map(String), 'notas')
    const hitos = elegir((Array.isArray(t.datos.hitos) ? t.datos.hitos : []).filter(esObjeto) as Obj[], 'hitos')
    const titulo = this.tituloCharla(t.sid, ag?.nombre ?? t.agente)
    const vinculo = { tipo: 'charla' as const, ref: refCharla(t.sid, t.agente), titulo }
    const anotarNotas = (sl: string) => { for (const x of notas) { try { this.g.anotar(c, sl, una(x, 600), origen) } catch {} } }
    let slug: string
    let modo = String(t.datos.modo ?? 'sumar')
    if (modo === 'crear') {
      const n = esObjeto(t.datos.nuevo) ? t.datos.nuevo : {}
      const e = esObjeto(cuerpo.nuevo) ? cuerpo.nuevo : {}
      const tituloN = String(e.titulo ?? n.titulo ?? '')
      try {
        slug = this.g.crear(c, o, {
          titulo: tituloN, objetivo: String(e.objetivo ?? n.objetivo ?? ''), responsable: String(e.responsable ?? n.responsable ?? PERSONA),
          hitos: hitos.map((h) => ({ texto: String(h.texto ?? ''), fecha: String(h.fecha ?? '') })),
          vinculos: [vinculo], nota: `Nació en una charla con ${ag?.nombre ?? t.agente}.`, origen,
        }).slug
        anotarNotas(slug)
      } catch (err) {
        // mientras tanto se creó uno con ese nombre (otra charla, a mano): se suma a ese en lugar de fallar para siempre
        const ya = (err as { status?: number })?.status === 409 ? this.g.buscar(c, tituloN, false) : undefined
        if (!ya) throw err
        const otro = this.g.leer(c, ya)
        if (otro && !activo(otro)) throw new ErrorAPI(409, `Ya hay un proyecto «${otro.titulo}» y está ${otro.estado}: abrilo de nuevo o usá otro nombre.`)
        slug = ya; modo = 'sumar'
      }
    } else {
      slug = String(t.datos.proyecto ?? '')
      const pr = this.g.leer(c, slug)
      if (!pr) {
        // lo borraron con la tarjeta abierta: se cierra (no queda «esperándote» para siempre)
        this.d.store.poner(t.id, { estado: 'descartada', datos: { ...t.datos, caduca: true } })
        return { mensaje: 'Ese proyecto ya no existe.' }
      }
      if (!activo(pr)) throw new ErrorAPI(409, `«${pr.titulo}» está ${pr.estado}: abrilo de nuevo para sumarle cosas.`)
    }
    if (modo !== 'crear') {
      if (modo === 'sumar') this.g.vincular(c, slug, vinculo, { texto: `Se sumó una charla con ${ag?.nombre ?? t.agente}.`, origen })
      anotarNotas(slug)
      const ya = this.g.requerir(c, slug).hitos
      for (const h of hitos) {
        const tx = String(h.texto ?? '').trim()
        if (tx && !ya.some((y) => plegar(y.texto) === plegar(tx))) { try { this.g.hito(c, slug, { texto: tx, fecha: String(h.fecha ?? ''), nuevo: true }, origen) } catch {} }
      }
    }
    const p = this.g.requerir(c, slug)
    this.d.store.poner(t.id, { estado: 'hecha', datos: { ...t.datos, modo, proyecto: slug, proyectoTitulo: p.titulo } })
    const tp = seguro(p.titulo)
    this.d.novedad(t, modo === 'crear' ? `${nombreDe(o, PERSONA)} armó el proyecto «${tp}» (${slug}) con esta charla: desde ahora anotá ahí los avances.` : modo === 'hitos' ? `${nombreDe(o, PERSONA)} sumó los hitos a «${tp}» (${slug}).` : `${nombreDe(o, PERSONA)} sumó esta charla a «${tp}» (${slug}): desde ahora anotá ahí los avances.`, false)
    return {}
  }

  private tituloCharla(sid: string, agente: string): string {
    // el primer mensaje de la persona de toda la charla (no de los últimos)
    const ms = this.s.store.db.query("SELECT texto FROM mensajes WHERE sid=? AND rol='u' AND error=0 ORDER BY id LIMIT 5", [sid]).map((f) => ({ t: String(f.texto ?? '') }))
    const m = ms.find((x) => !esDeLaInterfaz(x.t))
    return `${prefijo(una(m?.t ?? 'Charla', 80), 80)} (${agente})`
  }

  /** El respaldo: al terminar una respuesta, si nada se propuso y la charla no está vinculada, busca un proyecto que la
   *  persona nombre claramente. */
  respaldo(oficina: string, agente: string, sid: string) {
    if (!sid) return
    const ref = refCharla(sid, agente)
    const ps = this.g.todos(oficina).filter(activo)
    if (ps.length === 0) return
    // solo después de una respuesta que terminó bien (no de una cortada o con error)
    const ult = this.s.store.mensajes(sid, 1).at(-1)
    if (!ult || ult.r !== 'a' || ult.e) return
    if (ps.some((p) => p.vinculos.some((v) => v.tipo === 'charla' && v.ref === ref))) return
    // ya hubo una propuesta de proyecto en esta charla (abierta o resuelta): no insiste
    if (this.d.store.deCharla(oficina, sid).some((t) => t.tipo === 'proyecto')) return
    const deLaPersona = this.s.store.mensajes(sid, 200).filter((m) => m.r === 'u' && !m.e && !esDeLaInterfaz(m.t)).map((m) => propio(m.t)).filter((t) => t !== '')
    if (deLaPersona.length < L.minMensajesRespaldo) return
    const textos = deLaPersona.slice(-L.mensajesRespaldo)
    const hits = ps.filter((p) => nombraTitulo(textos, p.titulo) && !this.noEs.es(oficina, sid, p.slug))
    if (hits.length !== 1) return   // ninguno, o varios: no está claro
    const p = hits[0]!
    let o: Oficina
    try { o = OficinaStore.leer(oficina) } catch { return }
    const a = o.agentes.find((x) => x.id === agente)
    if (!a) return
    this.proponer(oficina, o, a, sid, { proyecto: p.slug, notas: [], hitos: [], porQue: `En la charla nombraste «${seguro(p.titulo)}».`, sola: true })
  }
}

export const proyectosCharlaDe = (s: Servicios) => s.huecos.proyectosCharla as ProyectosCharla | undefined

// MARK: - herramienta MCP

export const nombresMCPCharla = ProyectosAgente.charlaMCP

class HerramientasProyectosCharla implements MCPHerramientas {
  constructor(private readonly s: Servicios, private readonly pc: ProyectosCharla, private readonly token: string, private readonly id: IdentidadMCP, private readonly o: Oficina, private readonly a: AgenteDef) {}

  readonly definiciones: Obj[] = [{
    name: 'proponer_proyecto',
    description: 'Proponé sumar esta charla a un proyecto que ya existe (con lo que hay que anotar), o armar uno nuevo con ella. Queda como tarjeta: la persona la aprueba con un toque. Una vez por charla y solo cuando es claro.',
    inputSchema: {
      type: 'object',
      properties: {
        proyecto: { type: 'string', description: 'el proyecto que ya existe, por su identificador (si es para sumar)' },
        nuevo: {
          type: 'object', description: 'si es un proyecto nuevo (en lugar de «proyecto»)',
          properties: { titulo: { type: 'string', description: '3 a 7 palabras' }, objetivo: { type: 'string', description: 'una oración: a qué resultado se quiere llegar' }, responsable: { type: 'string', description: 'id del agente que lo llevaría, o persona' } },
          required: ['titulo'],
        },
        notas: { type: 'array', items: { type: 'string' }, description: `hasta ${L.maxNotas} líneas para la bitácora: avances o decisiones de esta charla` },
        hitos: { type: 'array', items: { type: 'object', properties: { texto: { type: 'string' }, fecha: { type: 'string', description: 'AAAA-MM-DD o vacía' } }, required: ['texto'] }, description: `hasta ${L.maxHitos} pasos con fecha que salieron en la charla` },
        por_que: { type: 'string', description: 'una línea: por qué te parece que es de ahí' },
      },
      required: ['por_que'],
    },
  }]

  async llamar(nombre: string, x: Obj): Promise<MCPResultado | undefined> {
    if (!nombresMCPCharla.includes(nombre)) return undefined
    const notas = (Array.isArray(x.notas) ? x.notas : []).map((n) => una(n, L.maxNota)).filter((n) => n !== '').slice(0, L.maxNotas)
    const hitos: Hito0[] = []
    for (const h of (Array.isArray(x.hitos) ? x.hitos : []).filter(esObjeto).slice(0, L.maxHitos)) {
      const texto = una(h.texto, 200), fecha = typeof h.fecha === 'string' ? h.fecha.trim() : ''
      if (texto === '') continue
      if (fecha !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return MCPResultados.error(`La fecha de «${texto}» va como AAAA-MM-DD.`)
      hitos.push({ texto, fecha })
    }
    const porQue = una(x.por_que, L.maxPorQue)
    if (porQue === '') return MCPResultados.error('Falta «por_que».')
    let p: Propuesta
    if (typeof x.proyecto === 'string' && x.proyecto.trim() !== '') p = { proyecto: x.proyecto, notas, hitos, porQue }
    else if (esObjeto(x.nuevo) && una(x.nuevo.titulo, 80) !== '') {
      const r0 = typeof x.nuevo.responsable === 'string' ? x.nuevo.responsable.trim() : ''
      const r = this.o.agentes.find((ag) => ag.id === r0 || plegar(ag.nombre) === plegar(r0))?.id ?? (r0 === '' ? this.a.id : PERSONA)
      p = { nuevo: { titulo: una(x.nuevo.titulo, 80), objetivo: una(x.nuevo.objetivo, 300), responsable: r }, notas, hitos, porQue }
    } else return MCPResultados.error('Mandá «proyecto» (uno que existe) o «nuevo» con su título.')
    const r = this.pc.proponer(this.id.oficina, this.o, this.a, this.id.sid, p, () => mcpDe(this.s)?.tokens.tomar(this.token, 'proponer_proyecto', L.maxPropuestasPorCorrida) ?? false)
    if (typeof r === 'string') return MCPResultados.error(r)
    return MCPResultados.ok(p.nuevo ? `Listo: quedó la propuesta de armar «${p.nuevo.titulo}». La persona la ve como tarjeta; no hace falta que se lo preguntes.` : `Listo: quedó la propuesta de sumar la charla a «${String(r.datos.proyectoTitulo)}». La persona la ve como tarjeta; no hace falta que se lo preguntes.`)
  }
}

export function herramientasProyectosCharla(s: Servicios, token: string, identidad: IdentidadMCP): MCPHerramientas | undefined {
  const d = delegacionesDe(s), pc = proyectosCharlaDe(s)
  if (!d || !pc || identidad.perfil === 'creador') return undefined
  if (!d.enCharla(identidad.oficina, identidad.agente, identidad.sid)) return undefined
  let o: Oficina
  try { o = OficinaStore.leer(identidad.oficina) } catch { return undefined }
  const a = o.agentes.find((x) => x.id === identidad.agente)
  return a ? new HerramientasProyectosCharla(s, pc, token, identidad, o, a) : undefined
}

// MARK: - instalación

export function instalar(s: Servicios) {
  const d = delegacionesDe(s)
  const g = proyectosDe(s)
  if (!d || !g) return
  const pc = new ProyectosCharla(s, d, g, new NoEsDeAhi(s.store.db))
  s.huecos.proyectosCharla = pc
  d.extras.push((o, a, sid) => {
    const carpeta = s.oficinas.activa()?.carpeta
    if (!carpeta) return undefined
    try {
      const base = instruccionesProyectos(g, carpeta, o, a)
      const ya = !!sid && d.store.deCharla(carpeta, sid).some((t) => t.tipo === 'proyecto' && t.datos.modo !== 'hitos')
      const propia = instruccionesCharla(g, carpeta, o, a, sid, ya)
      return propia ? `${base}\n\n${propia}` : base
    } catch { return undefined }
  })
  d.manejadores.set('proyecto', (act, t, accion, cuerpo) => pc.decidir(act, t, accion, cuerpo))
  d.esperanPersona.set('proyecto', esperanPersonaProyecto)
  d.alTerminarCharla.push((oficina, agente, sid) => pc.respaldo(oficina, agente, sid))
  mcpDe(s)?.registrarHerramientas(herramientasProyectosCharla)
  s.oficinas.alOlvidar.push((dir) => pc.noEs.olvidar(dir))
}

registrarModulo('charla-proyectos', 82, instalar)
