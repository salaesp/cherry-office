// Flujos desde la charla (docs/plan-recados.md, R1b): cuando la persona le escribe a un agente, este puede arrancar un flujo
// de la oficina (`arrancar_flujo`) en vez de inventar una delegación suelta, seguir lo que está en curso (`en_curso`) y,
// solo por pedido de la persona, aprobar, pedir cambios o dar por hecho el paso de un flujo que la espera.
//
// - Directo o propuesta: `modo: "directo"` solo vale si el último mensaje de la persona nombra el flujo (nombre o id) o usa
//   una de sus frases (`disparadores`); si no, queda como propuesta que ella confirma. Lo directo espera
//   `Delegaciones.ventana` segundos (para «Deshacer») y, con `cuando`, queda programado para esa fecha.
// - Sin un dato obligatorio (`FlujoDef.datos`), no arranca: el agente recibe el error y se lo pregunta.
// - La corrida queda atada a su tarjeta (`datos.corrida`): cuando llega a un paso con aprobación o a un paso de la persona, la
//   tarjeta lo muestra con sus botones, sale un aviso (con notificación) y el agente se entera en el próximo mensaje
//   (`novedad`). Al terminar o trabarse, lo mismo.
// - `aprobar_paso`, `pedir_cambios` y `paso_hecho` solo existen en la charla con la persona (nunca en revisiones de fuentes
//   ni corriendo solos) y solo actúan si hay una sola corrida que encaja; si hay más, devuelven la lista para preguntar.
// - Cadena de una vez (`armar_cadena`): cuando el pedido necesita a varios, uno detrás del otro, y ningún flujo encaja, el
//   agente propone los pasos ahí mismo. Es siempre una propuesta; al confirmarla corre con el motor de flujos (la definición
//   viaja en la tarjeta y en la corrida, con id de flujo `cadena`) y no queda guardada en la oficina. Guardarla como flujo
//   es un cambio de la oficina: lo propone la secretaría (ver_oficina le muestra las cadenas que corrieron).
// - Con proyecto: una cadena o un flujo puede arrancar dentro de un proyecto de la oficina. El agente lo dice con `proyecto`
//   (uno en curso) o `proyecto_nuevo` (título y objetivo: se crea recién al arrancar); si no dice nada y la charla ya es de
//   un proyecto, es ese. La tarjeta lo muestra y la persona puede cambiarlo o sacarlo al confirmar (`proyecto`, `nuevo` o
//   `sinProyecto` en el cuerpo). Al arrancar, la corrida y la charla quedan vinculadas al proyecto (vínculo `corrida`) y
//   proyectos-solos.ts anota en su bitácora cada entrega de paso, cuándo le toca a la persona y cómo terminó.
import { normalizar, mcpDe, sanear } from './consultas.js'
import { corridasAbiertas, idCadena, resumenPaso, type Corrida } from './corridas-store.js'
import { Delegaciones, delegacionesDe, esRevisionSecretaria, leerCuando, type Tarjeta } from './delegar.js'
import { ErrorAPI } from './errores.js'
import { motorDe } from './flujos.js'
import { esObjeto, type Obj } from './json.js'
import { MCPResultados, type IdentidadMCP, type MCPHerramientas, type MCPResultado } from './mcp-protocolo.js'
import { ValidarFlujos, decodificarFlujo, esCondicion, pasoSinAgente, flujoDesde, flujoJSON, type FlujoDef } from './modelo-flujos.js'
import { MotorFlujos } from './motor-flujos.js'
import type { AgenteDef, Oficina } from './oficina.js'
import type { OficinaActiva } from './oficinas.js'
import { entregasRouterDe } from './rutas-entregas.js'
import { ErrorProyecto, activos as proyectosActivos, destinoDeCuerpo, proyectosDe, type Proyecto } from './proyectos.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { largo, plegar, prefijo } from './validar.js'
import { formatearHora } from './hora.js'

export const LimitesFlujosCharla = {
  maxArranques: 2,
  maxAcciones: 2,
  maxPorQue: 300,
  maxDato: 500,
  maxCadenas: 1,
  minPasosCadena: 2,
  maxPasosCadena: 6,
  /** Como en delegar: quien hace el paso no vio la charla. */
  minConsignaPaso: 40,
}
const L = LimitesFlujosCharla

/** Estados de la tarjeta de flujo que esperan a la persona. */
// una corrida que te espera (te_espera) no va: ya está su aviso «te necesita» / «espera tu aprobación» y la fila del flujo
// en la Bandeja (parte.js); contarla también la haría aparecer dos veces
export const esperanPersonaFlujo = ['propuesta']

/** Nombre del «flujo» de una cadena de una vez (lo que se ve donde las demás corridas muestran su flujo). */
export const nombreCadena = 'Cadena de una vez'

// MARK: - lógica pura

/** ¿El texto de la persona nombra este flujo? Por nombre, id o una de sus frases, sin mayúsculas ni acentos. */
export function nombraFlujo(texto: string, f: FlujoDef): boolean {
  const t = ` ${plegar(texto).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
  const frases = [f.nombre, f.id.replace(/-/g, ' '), ...(f.disparadores ?? [])]
  return frases.some((x) => {
    const n = plegar(x).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    return n.length >= 3 && t.includes(` ${n} `)
  })
}

/** Los datos obligatorios del flujo que faltan (o vienen vacíos). */
export function datosFaltantes(f: FlujoDef, datos: Record<string, string>): string[] {
  const dados = new Map(Object.entries(datos).map(([k, v]) => [plegar(k).trim(), v.trim()]))
  return (f.datos ?? []).filter((d) => d.obligatorio && !(dados.get(plegar(d.nombre).trim()) ?? '')).map((d) => d.nombre)
}

/** El contexto con el que arranca la corrida: lo que pidió la persona (escrito por el agente) y los datos. */
export function contextoCorrida(contexto: string, datos: Record<string, string>): string {
  let s = contexto.trim()
  const filas = Object.entries(datos).filter(([, v]) => v.trim() !== '').map(([k, v]) => `- ${k}: ${v.trim()}`)
  if (filas.length > 0) s += `${s === '' ? '' : '\n\n'}Datos:\n${filas.join('\n')}`
  return s
}

/** El catálogo de flujos para las instrucciones de la charla. */
export function instruccionesFlujos(o: Oficina, a: AgenteDef): string | undefined {
  const activos = (o.flujos ?? []).filter((f) => f.activo && f.pasos.length > 0)
  const persona = o.duenio.trim() === '' ? 'la persona que dirige la oficina' : o.duenio.trim()
  const nombre = (id: string) => (id === 'persona' ? persona : o.agentes.find((x) => x.id === id)?.nombre ?? id)
  const l = [
    '## Flujos de la oficina',
    'Para seguir lo que está en marcha (delegaciones y flujos: en qué paso está, quién lo tiene, desde cuándo) usá en_curso.',
  ]
  if (activos.length === 0) {
    l.push('No hay flujos activos: no podés arrancar ninguno.')
  } else {
    l.push(
      `Un flujo es un proceso que ${persona} ya definió (pasos, quién hace cada uno, dónde aprueba). Si lo que pide encaja con uno, arrancalo con arrancar_flujo en vez de delegar suelto; ante la duda entre un flujo y una delegación, gana el flujo.`,
      `- modo "directo" solo si ${persona} nombró el flujo o usó una de sus frases; si lo deducís vos, "propuesta" (lo confirma). Para más adelante, usá cuando.`,
      '- El contexto lo lee el primer paso, que NO vio la charla: qué se pide, para qué y con qué datos. Si falta un dato obligatorio (marcado con *), preguntalo antes de arrancar.',
      `- aprobar_paso, pedir_cambios y paso_hecho solo cuando ${persona} te lo pide en este mensaje («aprobale el boceto a Sofía»). Si hay más de una corrida que encaja, preguntale cuál.`,
      '- Si el pedido es de un proyecto de la oficina, pasá «proyecto» (su identificador): la corrida queda en el proyecto y lo que entregue cada paso entra solo a su bitácora. Si esta charla ya es de un proyecto, queda en ese sin que lo digas.',
      '', 'Flujos:',
    )
    for (const f of activos) {
      const datos = (f.datos ?? []).map((d) => d.nombre + (d.obligatorio ? '*' : '')).join(', ')
      l.push(`- ${f.nombre} (id ${f.id})${f.descripcion ? `: ${f.descripcion}` : ''}`)
      l.push(`  Pasos: ${f.pasos.map((p) => esCondicion(p) ? `¿${p.nombre.replace(/^¿|\?$/g, '')}? (condición: ${(p.respuestas ?? []).map((r) => r.texto).join(' / ')})` : `${p.nombre} (${nombre(p.quien)}${p.aprobacion ? ', con aprobación' : ''})`).join(' → ')}`)
      if (f.disparadores?.length) l.push(`  Se nombra: ${f.disparadores.join(', ')}`)
      if (datos) l.push(`  Necesita: ${datos}`)
    }
  }
  if (o.agentes.some((x) => x.id !== a.id)) {
    l.push(
      '', '### Cadena de una vez',
      `Si lo que pide ${persona} necesita a varios, uno detrás del otro (uno valida, otro saca los costos, otro arma el plan), y ningún flujo encaja: no le devuelvas la pelota («¿se lo paso a…?», «eso le toca a…») ni delegues un pedazo suelto. Proponé la cadena completa con armar_cadena.`,
      `- ${persona} la confirma una sola vez y corre sola: cada paso recibe lo que entregó el anterior y lo último vuelve a esta charla.`,
      '- Cualquier paso puede cortarla («no tiene sentido seguir») o devolverla al anterior. Por eso, poné primero el paso que puede decir que no: validar antes de trabajar.',
      `- Vos podés ser uno de los pasos. ${persona} también («persona»), si hay algo que solo puede hacer o decidir.`,
      '- Cada consigna tiene que entenderse sola: quien hace el paso no vio esta charla, solo el contexto y lo que entregó el paso anterior.',
      '- Es de una vez: no queda guardada como flujo de la oficina.',
      `- Proyecto: si la cadena es el arranque de algo que va a seguir (semanas, varias etapas, un paso de ${persona}, algo que se retoma) y no es de ningún proyecto de la lista, mandá «proyecto_nuevo» (título y objetivo): al confirmarla queda armado el proyecto con la cadena y esta charla adentro, y lo que entregue cada paso va a su bitácora en vez de perderse. Si es de un proyecto que ya existe, «proyecto». Un mandado de una vez no lleva proyecto. No llames además a proponer_proyecto por lo mismo.`,
    )
  }
  return l.join('\n')
}

// MARK: - servicio

const ahoraSeg = () => Date.now() / 1000

export class FlujosCharla {
  /** El temporizador más largo (los programados a varios días se vuelven a revisar). */
  static readonly maxEspera = 6 * 3600
  private readonly timers = new Map<number, NodeJS.Timeout>()
  private cerrando = false

  constructor(private readonly s: Servicios, private readonly d: Delegaciones) {}

  /** Al cerrar la app: no lanza nada más (lo programado se retoma al volver a abrir). */
  detener() {
    this.cerrando = true
    for (const h of this.timers.values()) clearTimeout(h)
    this.timers.clear()
  }

  private get motor(): MotorFlujos {
    const m = motorDe(this.s)
    if (!m) throw new ErrorAPI(500, 'Los flujos no están disponibles.')
    return m
  }

  /** Registra el arranque: directo (espera la ventana o `cuando`) o propuesta. */
  arrancar(act: OficinaActiva, de: AgenteDef, sid: string, p: { flujo: FlujoDef; nombre: string; contexto: string; datos: Record<string, string>; porQue: string; directo: boolean; cuando?: { fecha: string; hora: string }; citas?: { texto: string; compartido: Obj[] }; cadena?: boolean; proyecto?: Obj }): Tarjeta {
    const datos: Obj = {
      flujo: p.flujo.id, flujoNombre: p.flujo.nombre, nombre: p.nombre, contexto: p.contexto, datos: p.datos, por_que: p.porQue,
      pasos: p.flujo.pasos.map((x) => x.nombre), ...(p.cuando ? { cuando: p.cuando } : {}), ...(p.citas ? { citado: p.citas.texto, compartido: p.citas.compartido } : {}),
      // una cadena de una vez lleva su definición (no está en la oficina) y quién hace cada paso, para mostrarlo
      ...(p.cadena ? { cadena: true, def: flujoJSON(p.flujo), quienes: p.flujo.pasos.map((x) => x.quien) } : {}),
      // el proyecto en el que corre: `proyecto` + `proyectoTitulo` (uno en curso) o `proyectoNuevo` {titulo, objetivo} (se crea al arrancar)
      ...(p.proyecto ?? {}),
    }
    const base = { oficina: act.carpeta, agente: de.id, sid, turno: this.d.turno(sid), tipo: 'flujo' as const }
    if (!p.directo) return this.d.store.crear({ ...base, estado: 'propuesta', datos })
    let empieza = ahoraSeg() + Delegaciones.ventana
    if (p.cuando) {
      const [a, m, dd] = p.cuando.fecha.split('-').map(Number) as [number, number, number]
      const [h, mi] = p.cuando.hora.split(':').map(Number) as [number, number]
      empieza = new Date(a, m - 1, dd, h, mi).getTime() / 1000
    }
    const t = this.d.store.crear({ ...base, estado: p.cuando ? 'programada' : 'esperando', datos: { ...datos, empieza } })
    this.agendar(t)
    return this.d.store.una(t.id)!
  }

  private agendar(t: Tarjeta) {
    if (this.cerrando) return
    clearTimeout(this.timers.get(t.id))
    const empieza = typeof t.datos.empieza === 'number' ? t.datos.empieza : 0
    const falta = Math.max(0, empieza - ahoraSeg())
    const h = setTimeout(() => {
      this.timers.delete(t.id)
      if (this.cerrando) return
      let x: Tarjeta | undefined
      try { x = this.d.store.una(t.id) } catch { return }   // la base ya se cerró
      if (!x) return
      if (falta > FlujosCharla.maxEspera) this.agendar(x)
      else this.lanzar(t.id).catch((e) => { if (!this.cerrando) this.s.log.error(`charla-flujos: no pude arrancar la tarjeta ${t.id}: ${e instanceof Error ? e.message : String(e)}`) })
    }, Math.min(falta, FlujosCharla.maxEspera) * 1000)
    h.unref?.()
    this.timers.set(t.id, h)
  }

  /** Arranca la corrida de una tarjeta que espera (o programada que ya llegó). */
  async lanzar(id: number): Promise<Tarjeta | undefined> {
    const t = this.d.store.una(id)
    if (!t || t.tipo !== 'flujo' || (t.estado !== 'esperando' && t.estado !== 'programada')) return t
    const act = this.s.oficinas.activa()
    if (!act || act.carpeta !== t.oficina) return t   // al abrir la oficina se retoma
    const falla = (error: string) => { this.d.store.poner(id, { estado: 'fallida', datos: { ...t.datos, error } }); return this.d.store.una(id) }
    let f: FlujoDef | undefined
    if (t.datos.cadena === true) {
      try { f = decodificarFlujo(t.datos.def); ValidarFlujos.validarFlujo(f) } catch { return falla('No pude leer los pasos de la cadena.') }
      const falta = f.pasos.find((x) => pasoSinAgente(x, act.oficina))
      if (falta) return falla(`${falta.quien} ya no está en la oficina.`)
    } else {
      f = act.oficina.flujos?.find((x) => x.id === t.datos.flujo)
      if (!f) return falla('Ese flujo ya no existe.')
      if (!f.activo) return falla('Ese flujo está pausado.')
    }
    const datos = esObjeto(t.datos.datos) ? Object.fromEntries(Object.entries(t.datos.datos).map(([k, v]) => [k, String(v)])) : {}
    const citado = typeof t.datos.citado === 'string' ? `\n\n${t.datos.citado}` : ''
    // el proyecto en el que corre (se crea ahora si es nuevo): los pasos lo saben por el contexto
    const pr = this.resolverProyecto(act, t)
    const deProyecto = pr ? `\n\nEs parte del proyecto «${pr.proyecto.titulo}» de la oficina (${pr.proyecto.slug}): con proyecto_leer ves su objetivo y lo que ya se sabe.` : ''
    const contexto = prefijo(contextoCorrida(String(t.datos.contexto ?? ''), datos) + citado, MotorFlujos.maxContexto - largo(deProyecto)) + deProyecto
    try {
      // la tarjeta queda atada antes de iniciar: el primer paso ya puede cambiar la corrida (y avisar a esta tarjeta)
      this.d.store.poner(id, { estado: 'en_curso' })
      const c = await this.motor.iniciar(act, f, prefijo(String(t.datos.nombre), MotorFlujos.maxNombre), contexto)
      const x = this.d.store.una(id)!
      const dp: Obj = { ...x.datos, corrida: c.id }
      delete dp.proyectoNuevo
      if (pr) Object.assign(dp, { proyecto: pr.proyecto.slug, proyectoTitulo: pr.proyecto.titulo })
      else { delete dp.proyecto; delete dp.proyectoTitulo }
      this.d.store.poner(id, { datos: dp })
      if (pr) this.vincularProyecto(act, this.d.store.una(id)!, c, f, pr.proyecto)
      this.alCambiar(this.motor.store.corrida(act.carpeta, c.id) ?? c)
    } catch (e) {
      // no arrancó: un proyecto que se creó solo para esto no queda vacío
      if (pr?.creado) { try { proyectosDe(this.s)?.borrar(act.carpeta, pr.proyecto.slug) } catch {} }
      return falla(e instanceof ErrorAPI ? e.mensaje : 'No pude arrancarlo.')
    }
    return this.d.store.una(id)
  }

  // MARK: proyecto

  /** El proyecto con el que el agente arranca una cadena o un flujo: el que nombra (`proyecto`, uno en curso), uno nuevo
   *  (`proyecto_nuevo`: si se parece a uno que ya existe en curso, ese) o, si no dice nada, el de la charla cuando ya está
   *  vinculada a uno. Devuelve lo que va en la tarjeta, o un texto para contestarle con error. */
  proyectoPara(carpeta: string, sid: string, agente: string, a: Obj): Obj | string {
    const g = proyectosDe(this.s)
    if (!g) return {}
    const de = (p: Proyecto) => ({ proyecto: p.slug, proyectoTitulo: p.titulo })
    const dicho = texto(a.proyecto).replace(/\s+/g, ' ')
    if (dicho !== '') {
      const slug = g.buscar(carpeta, dicho, false)
      const p = slug ? g.leer(carpeta, slug) : undefined
      if (!p) {
        const cerca = g.buscar(carpeta, dicho, true)
        return cerca ? `No hay un proyecto «${prefijo(dicho, 80)}». ¿Es «${g.leer(carpeta, cerca)?.titulo ?? cerca}» (${cerca})? Volvé a llamar con ese identificador.` : 'No hay un proyecto así. Si es nuevo, mandá «proyecto_nuevo» con su título.'
      }
      if (!proyectosActivos.includes(p.estado)) return `«${p.titulo}» está ${p.estado}: no se le suma trabajo. Arrancalo sin proyecto o preguntale a la persona.`
      return de(p)
    }
    const n = esObjeto(a.proyecto_nuevo) ? a.proyecto_nuevo : undefined
    const titulo = prefijo(texto(n?.titulo).replace(/\s+/g, ' '), 80)
    if (titulo !== '') {
      const objetivo = prefijo(texto(n?.objetivo).replace(/\s+/g, ' '), 300)
      const igual = g.buscar(carpeta, titulo, false)
      const ya = igual ? g.leer(carpeta, igual) : g.parecido(carpeta, titulo, 0.6, objetivo)
      if (ya) return proyectosActivos.includes(ya.estado) ? de(ya) : `Ya hay un proyecto «${ya.titulo}» y está ${ya.estado}: usá otro título o arrancalo sin proyecto.`
      return { proyectoNuevo: { titulo, objetivo } }
    }
    const suyos = sid ? g.deVinculo(carpeta, 'charla', `${sid}:${agente}`).filter((p) => proyectosActivos.includes(p.estado)) : []
    return suyos.length > 0 ? de(suyos[0]!) : {}
  }

  /** El proyecto de una tarjeta que arranca: el que existe, o el nuevo (se crea acá). Si ya no se puede (se cerró, se borró,
   *  no entra otro), la corrida arranca igual, sin proyecto. */
  private resolverProyecto(act: OficinaActiva, t: Tarjeta): { proyecto: Proyecto; creado: boolean } | undefined {
    const g = proyectosDe(this.s)
    if (!g) return undefined
    const de = act.oficina.agentes.find((x) => x.id === t.agente)
    try {
      if (typeof t.datos.proyecto === 'string' && t.datos.proyecto !== '') return g.destinoElegido(act.carpeta, act.oficina, { proyecto: t.datos.proyecto })
      const n = esObjeto(t.datos.proyectoNuevo) ? t.datos.proyectoNuevo : undefined
      const titulo = typeof n?.titulo === 'string' ? n.titulo.trim() : ''
      if (titulo === '') return undefined
      return g.destinoElegido(act.carpeta, act.oficina, { nuevo: titulo }, {
        objetivo: typeof n?.objetivo === 'string' ? n.objetivo : '', ...(de ? { responsable: de.id } : {}),
        nota: `Nació con ${t.datos.cadena === true ? 'una cadena' : 'un flujo'} que armó ${de?.nombre ?? t.agente} en una charla.`, origen: `Charla con ${de?.nombre ?? t.agente}`,
      })
    } catch (e) {
      this.s.log.info(`charla-flujos: la tarjeta ${t.id} arranca sin proyecto (${e instanceof ErrorProyecto ? e.message : String(e)})`)
      return undefined
    }
  }

  /** La corrida y la charla quedan en el proyecto, con una línea en la bitácora que dice qué arrancó y quién hace cada paso. */
  private vincularProyecto(act: OficinaActiva, t: Tarjeta, c: Corrida, f: FlujoDef, p: Proyecto) {
    const g = proyectosDe(this.s)
    if (!g) return
    const o = act.oficina
    const persona = o.duenio.trim() || 'vos'
    const quien = (id: string) => (id === 'persona' ? persona : o.agentes.find((x) => x.id === id)?.nombre ?? id)
    const de = quien(t.agente)
    const pasos = f.pasos.filter((x) => !esCondicion(x)).map((x) => `${x.nombre} (${quien(x.quien)})`).join(' → ')
    const que = t.datos.cadena === true ? 'la cadena' : `el flujo «${f.nombre}»:`
    try {
      g.vincular(act.carpeta, p.slug, { tipo: 'corrida', ref: String(c.id), titulo: c.nombre }, { texto: prefijo(`Arrancó ${que} «${c.nombre}». Pasos: ${pasos}.`, 600), origen: `Charla con ${de}` })
      if (t.sid) g.vincular(act.carpeta, p.slug, { tipo: 'charla', ref: `${t.sid}:${t.agente}`, titulo: `${prefijo(c.nombre, 80)} (${de})` })
    } catch (e) {
      this.s.log.info(`charla-flujos: no pude vincular la corrida ${c.id} a ${p.slug} (${String(e)})`)
    }
  }

  /** Lo que la persona eligió al confirmar: otro proyecto, uno nuevo o ninguno. Deja la tarjeta con eso. */
  private elegirProyecto(act: OficinaActiva, t: Tarjeta, cuerpo: Obj): Obj {
    const datos = { ...t.datos }
    const d = destinoDeCuerpo(cuerpo)
    if (cuerpo.sinProyecto !== true && !d) return datos
    delete datos.proyecto; delete datos.proyectoTitulo; delete datos.proyectoNuevo
    if (cuerpo.sinProyecto === true || !d) return datos
    if (d.proyecto) {
      const p = proyectosDe(this.s)?.leer(act.carpeta, d.proyecto)
      if (!p) throw new ErrorAPI(404, 'Ese proyecto ya no existe.')
      if (!proyectosActivos.includes(p.estado)) throw new ErrorAPI(409, `«${p.titulo}» ya está ${p.estado}: elegí otro.`)
      return { ...datos, proyecto: p.slug, proyectoTitulo: p.titulo }
    }
    return { ...datos, proyectoNuevo: { titulo: d.nuevo!, objetivo: '' } }
  }

  /** Al abrir la oficina o arrancar: lo que esperaba se vuelve a programar. */
  reanudar(carpeta: string) {
    for (const t of this.d.store.enEstado(carpeta, 'flujo', ['esperando', 'programada'])) this.agendar(t)
  }

  /** La corrida de una tarjeta cambió: la tarjeta lo refleja y, si hace falta, avisa. */
  alCambiar(c: Corrida) {
    const t = this.d.store.porCorrida(c.oficina, c.id)
    if (!t) return
    const p = this.motor.store.pasoVigente(c.id)
    const r = resumenPaso(c)
    const act = this.s.oficinas.activa()
    const o = act?.carpeta === c.oficina ? act.oficina : undefined
    const persona = o?.duenio.trim() || 'vos'
    const quien = (id: string) => (id === 'persona' ? persona : o?.agentes.find((x) => x.id === id)?.nombre ?? id)
    const base: Obj = { ...t.datos, corrida: c.id, paso: c.paso, pasoNombre: r.nombre, quien: r.quien, desde: c.actualizada }
    delete base.espera
    delete base.entrega
    const nombre = String(t.datos.nombre)
    switch (c.estado) {
      case 'en_curso':
        if (t.estado !== 'en_curso' || t.datos.paso !== c.paso) this.d.store.poner(t.id, { estado: 'en_curso', datos: base })
        return
      case 'esperando_aprobacion': {
        if (t.estado === 'te_espera' && t.datos.espera === 'aprobacion' && t.datos.entrega === p?.entrega) return
        this.d.store.poner(t.id, { estado: 'te_espera', datos: { ...base, espera: 'aprobacion', ...(p?.entrega !== undefined ? { entrega: p.entrega } : {}) } })
        this.d.novedad(this.d.store.una(t.id)!, `«${nombre}»: ${quien(r.quien)} terminó «${r.nombre}» y espera la aprobación de ${persona}.`, false)
        const av = this.s.avisos.crear({ oficina: c.oficina, tipo: 'flujo', texto: `«${nombre}» espera tu aprobación: ${r.nombre}`, ref: String(c.id) })
        if (av) this.s.avisos.emitir(av, String(t.datos.flujoNombre ?? 'Flujo'))
        return
      }
      case 'esperando_persona': {
        if (t.estado === 'te_espera' && t.datos.espera === 'persona') return
        this.d.store.poner(t.id, { estado: 'te_espera', datos: { ...base, espera: 'persona' } })
        this.d.novedad(this.d.store.una(t.id)!, `«${nombre}» llegó a «${r.nombre}», que le toca a ${persona}.`, false)
        // el aviso «te necesita» ya lo calcula el módulo de flujos: acá solo la notificación
        this.s.avisos.emitir({ id: `flujo:${c.id}`, tipo: 'flujo', agente: '', texto: `«${nombre}» te necesita: ${r.nombre}`, ref: String(c.id), creado: ahoraSeg() }, String(t.datos.flujoNombre ?? 'Flujo'))
        return
      }
      case 'terminada':
        if (t.estado === 'hecha') return
        this.d.store.poner(t.id, { estado: 'hecha', datos: base })
        // el motor ya avisa que terminó
        this.d.novedad(this.d.store.una(t.id)!, `«${nombre}» (flujo ${String(t.datos.flujoNombre)}) terminó: lo último está en la bandeja.`, false)
        return
      case 'cortada': {
        if (t.estado === 'cortada') return
        const motivo = p?.resultado?.motivo ?? ''
        this.d.store.poner(t.id, { estado: 'cortada', datos: { ...base, motivo: prefijo(motivo, 600) } })
        // el motor ya avisa que se cortó
        this.d.novedad(this.d.store.una(t.id)!, `«${nombre}» se cortó en «${r.nombre}»: ${quien(r.quien)} decidió no seguir${motivo ? ` (${prefijo(motivo, 300)})` : ''}. Los pasos que faltaban no se hicieron.`, false)
        return
      }
      case 'trabada': {
        if (t.estado === 'trabada') return
        const motivo = p?.nota ?? 'un paso falló'
        this.d.store.poner(t.id, { estado: 'trabada', datos: { ...base, error: prefijo(motivo, 300) } })
        this.d.novedad(this.d.store.una(t.id)!, `«${nombre}» quedó trabada en «${r.nombre}»: ${prefijo(motivo, 200)}`)
        return
      }
      case 'cancelada':
        if (t.estado !== 'cancelada') this.d.store.poner(t.id, { estado: 'cancelada', datos: base })
        return
    }
  }

  // MARK: acciones

  private corridaDe(act: OficinaActiva, t: Tarjeta): Corrida {
    const id = typeof t.datos.corrida === 'number' ? t.datos.corrida : undefined
    const c = id === undefined ? undefined : this.motor.store.corrida(act.carpeta, id)
    if (!c) throw new ErrorAPI(409, 'Ese flujo todavía no arrancó.')
    return c
  }

  /** Aprueba la entrega vigente del paso que espera aprobación (como «Listo» en la bandeja). */
  async aprobar(act: OficinaActiva, c: Corrida, eleccion?: string) {
    const p = this.motor.store.pasoVigente(c.id)
    if (c.estado !== 'esperando_aprobacion' || !p || p.estado !== 'esperando_aprobacion' || p.entrega === undefined) throw new ErrorAPI(409, 'Esa corrida no espera una aprobación.')
    const e = this.s.entregas.una(act.carpeta, p.entrega)
    if (!e) throw new ErrorAPI(409, 'No encuentro la entrega de ese paso.')
    if (e.estado === 'cambios') throw new ErrorAPI(409, 'Esa entrega ya tiene una versión nueva.')
    const n = this.s.entregas.marcar(act.carpeta, e.id, 'revisada')
    if (!n) throw new ErrorAPI(500, 'No pude guardar.')
    for (const f of entregasRouterDe(this.s).alRevisar) await f(n, act, eleccion)
  }

  /** Pide cambios en el paso que espera aprobación: vuelve a correr con la nota. */
  async cambios(act: OficinaActiva, c: Corrida, nota: string) {
    if (c.estado !== 'esperando_aprobacion') throw new ErrorAPI(409, 'Esa corrida no espera una aprobación.')
    if (nota.trim() === '') throw new ErrorAPI(400, 'Decí qué cambiar.')
    await this.motor.volver(act, c.id, c.paso, nota)
  }

  async hecho(act: OficinaActiva, c: Corrida, nota: string) {
    if (c.estado !== 'esperando_persona') throw new ErrorAPI(409, 'Esa corrida no espera un paso tuyo.')
    await this.motor.hecho(act, c.id, nota.trim() === '' ? undefined : nota, [])
  }

  /** Lo que la persona hace con una tarjeta de flujo. */
  async decidir(act: OficinaActiva, t: Tarjeta, accion: string, cuerpo: Obj): Promise<{ mensaje?: string }> {
    const nota = typeof cuerpo.nota === 'string' ? sanear(cuerpo.nota).trim() : ''
    if (largo(nota) > MotorFlujos.maxNota) throw new ErrorAPI(400, `La nota es demasiado larga (máximo ${MotorFlujos.maxNota} caracteres).`)
    switch (accion) {
      case 'cancelar':
        if (t.estado !== 'esperando' && t.estado !== 'programada') throw new ErrorAPI(409, t.estado === 'propuesta' ? 'Es una propuesta: descartala.' : 'Ya arrancó: cancelá la corrida desde Flujos.')
        clearTimeout(this.timers.get(t.id)); this.timers.delete(t.id)
        this.d.store.poner(t.id, { estado: 'cancelada' })
        return {}
      case 'descartar':
        if (t.estado !== 'propuesta') throw new ErrorAPI(409, 'Ese flujo ya no es una propuesta.')
        this.d.store.poner(t.id, { estado: 'cancelada' })
        return {}
      case 'confirmar':
      case 'ya': {
        if (accion === 'confirmar' && t.estado !== 'propuesta') throw new ErrorAPI(409, 'Ese flujo ya no es una propuesta.')
        if (accion === 'ya' && t.estado !== 'esperando' && t.estado !== 'programada') throw new ErrorAPI(409, 'Ese flujo no está esperando.')
        // al confirmar una propuesta, la persona puede cambiar el proyecto o sacarlo
        const datos = accion === 'confirmar' ? this.elegirProyecto(act, t, cuerpo) : { ...t.datos }
        clearTimeout(this.timers.get(t.id)); this.timers.delete(t.id)
        this.d.store.poner(t.id, { estado: 'esperando', datos: { ...datos, empieza: ahoraSeg() } })
        await this.lanzar(t.id)
        return {}
      }
      case 'aprobar': {
        const eleccion = typeof cuerpo.eleccion === 'string' ? sanear(cuerpo.eleccion).trim() : ''
        if (largo(eleccion) > MotorFlujos.maxEleccion) throw new ErrorAPI(400, `La elección es demasiado larga (máximo ${MotorFlujos.maxEleccion} caracteres).`)
        await this.aprobar(act, this.corridaDe(act, t), eleccion === '' ? undefined : eleccion)
        return {}
      }
      case 'cambios': await this.cambios(act, this.corridaDe(act, t), nota); return {}
      case 'hecho': await this.hecho(act, this.corridaDe(act, t), nota); return {}
      default: throw new ErrorAPI(400, 'Esa acción no corresponde a esta tarjeta.')
    }
  }
}

export const flujosCharlaDe = (s: Servicios) => s.huecos.flujosCharla as FlujosCharla | undefined

// MARK: - herramientas MCP

const texto = (v: unknown) => sanear(typeof v === 'string' ? v : '').trim()
const fecha = (seg: number) => {
  const d = new Date(seg * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export class HerramientasFlujosCharla implements MCPHerramientas {
  /** `revision`: una revisión de la secretaría (la persona no está): solo en_curso y arrancar_flujo, siempre como propuesta. */
  constructor(private readonly s: Servicios, private readonly fc: FlujosCharla, private readonly d: Delegaciones, private readonly token: string, private readonly identidad: IdentidadMCP,
    private readonly revision = false) {}

  get definiciones(): Obj[] {
    if (!this.revision) return this.todas
    return this.todas.filter((x) => x.name === 'en_curso' || x.name === 'arrancar_flujo').map((x) => {
      if (x.name !== 'arrancar_flujo') return x
      const schema = x.inputSchema as Obj
      const { modo: _m, ...props } = schema.properties as Obj
      return {
        ...x,
        description: `Propone arrancar un flujo de la oficina con algo que viste en lo nuevo (un mail, un mensaje). Queda como propuesta que la persona confirma o descarta. Si falta un dato obligatorio, no la deja: contalo en «Para hacer». Máximo ${L.maxArranques} por revisión.`,
        inputSchema: { ...schema, properties: props, required: ['flujo', 'nombre', 'contexto'] },
      }
    })
  }

  private readonly todas: Obj[] = [
    {
      name: 'en_curso',
      description: 'Lo que está en marcha en la oficina: delegaciones que esperan o corren y corridas de flujos abiertas (en qué paso, quién lo tiene, desde cuándo). Para contestar «¿cómo va…?».',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'arrancar_flujo',
      description: `Arranca un flujo de la oficina con lo que pidió la persona. modo "directo" (solo si ella nombró el flujo o usó una de sus frases) se lanza en ${Delegaciones.ventana} segundos o en «cuando»; "propuesta" queda para que ella lo confirme. Si falta un dato obligatorio, no arranca: preguntáselo. Máximo ${L.maxArranques} por mensaje.`,
      inputSchema: {
        type: 'object',
        properties: {
          flujo: { type: 'string', description: 'id o nombre del flujo' },
          nombre: { type: 'string', description: `nombre de la corrida, corto (máximo ${MotorFlujos.maxNombre} caracteres), p. ej. «Nivel nuevo de Julio»` },
          modo: { type: 'string', enum: ['directo', 'propuesta'] },
          por_que: { type: 'string', description: 'en una línea, por qué este flujo (lo ve la persona en la tarjeta)' },
          contexto: { type: 'string', description: 'qué se pide, para qué y con qué datos: lo lee el primer paso, que no vio la charla' },
          datos: { type: 'object', description: 'los datos que pide el flujo, nombre → valor', additionalProperties: { type: 'string' } },
          cuando: { type: 'string', description: 'opcional: para más adelante, «AAAA-MM-DDTHH:MM» (hora local)' },
          proyecto: { type: 'string', description: 'opcional: el proyecto de la oficina del que es esto, por su identificador (queda vinculado y sus entregas van a la bitácora)' },
          citas: { type: 'array', items: { type: 'number' }, description: `opcional: mensajes de WhatsApp que el flujo necesita, por su N de [wa:N] (hasta ${Delegaciones.maxCitas}). Va solo eso, no el chat` },
        },
        required: ['flujo', 'nombre', 'modo', 'contexto'],
      },
    },
    {
      name: 'armar_cadena',
      description: `Propone una cadena de una vez: varios pasos, cada uno a cargo de alguien del equipo (o de la persona), que corren uno detrás del otro; cada paso recibe lo que entregó el anterior y cualquiera puede cortarla o devolverla. Para pedidos que necesitan a varios y no encajan en ningún flujo. Queda como propuesta: la persona la confirma una vez. De ${L.minPasosCadena} a ${L.maxPasosCadena} pasos; máximo ${L.maxCadenas} por mensaje.`,
      inputSchema: {
        type: 'object',
        properties: {
          nombre: { type: 'string', description: `nombre corto de la cadena (máximo ${MotorFlujos.maxNombre} caracteres), p. ej. «Bot de WhatsApp para el negocio»` },
          por_que: { type: 'string', description: 'en una línea, por qué hacen falta estos pasos y en este orden (lo ve la persona en la tarjeta)' },
          contexto: { type: 'string', description: 'qué se pide, para qué y con qué datos: lo leen todos los pasos, que no vieron la charla' },
          pasos: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                quien: { type: 'string', description: 'id o nombre de quien lo hace (podés ser vos), o "persona"' },
                nombre: { type: 'string', description: 'nombre corto del paso, p. ej. «Validar si suma»' },
                consigna: { type: 'string', description: 'qué tiene que hacer, completa: no vio la charla. Si es un paso que valida, decí con qué criterio corta' },
                entrega: { type: 'string', description: 'qué deja este paso para el siguiente, en una línea' },
                aprobacion: { type: 'boolean', description: 'true si la persona tiene que aprobar lo que entrega este paso antes de seguir (por defecto, no)' },
              },
              required: ['quien', 'nombre', 'consigna', 'entrega'],
            },
          },
          proyecto: { type: 'string', description: 'opcional: el proyecto de la oficina del que es esto, por su identificador (queda vinculado y sus entregas van a la bitácora)' },
          proyecto_nuevo: {
            type: 'object', description: 'opcional, en lugar de «proyecto»: si la cadena arranca algo que va a seguir y no es de ningún proyecto. Se crea cuando la persona confirma la cadena',
            properties: { titulo: { type: 'string', description: '3 a 7 palabras' }, objetivo: { type: 'string', description: 'una oración: a qué resultado se quiere llegar' } },
            required: ['titulo'],
          },
          citas: { type: 'array', items: { type: 'number' }, description: `opcional: mensajes de WhatsApp que la cadena necesita, por su N de [wa:N] (hasta ${Delegaciones.maxCitas})` },
        },
        required: ['nombre', 'contexto', 'pasos'],
      },
    },
    {
      name: 'aprobar_paso',
      description: 'Aprueba lo que entregó el paso de un flujo que espera la aprobación de la persona. Solo si ella te lo pide en este mensaje. Si la entrega da a elegir entre opciones y la persona eligió una («aprobá la segunda»), pasala en «eleccion»: el flujo sigue con esa (no uses pedir_cambios para eso).',
      inputSchema: { type: 'object', properties: {
        corrida: { type: 'number', description: 'n.º de corrida (opcional si hay una sola esperando)' },
        eleccion: { type: 'string', description: 'opcional: la opción que eligió la persona, con su número y su texto tal como está en la entrega («2. …»)' },
      } },
    },
    {
      name: 'pedir_cambios',
      description: 'Devuelve el paso de un flujo que espera aprobación, con lo que la persona quiere cambiar. Solo si ella te lo pide en este mensaje.',
      inputSchema: {
        type: 'object',
        properties: { corrida: { type: 'number', description: 'n.º de corrida (opcional si hay una sola esperando)' }, nota: { type: 'string', description: 'qué cambiar, con sus palabras' } },
        required: ['nota'],
      },
    },
    {
      name: 'paso_hecho',
      description: 'Da por hecho el paso de un flujo que le toca a la persona («ya firmé el contrato»). Solo si ella te lo dice en este mensaje.',
      inputSchema: {
        type: 'object',
        properties: { corrida: { type: 'number', description: 'n.º de corrida (opcional si hay una sola esperando)' }, nota: { type: 'string', description: 'lo que contó, si dijo algo más' } },
      },
    },
  ]

  async llamar(nombre: string, a: Obj): Promise<MCPResultado | undefined> {
    if (this.revision && nombre !== 'en_curso' && nombre !== 'arrancar_flujo') return undefined
    switch (nombre) {
      case 'en_curso': return this.enCurso()
      case 'arrancar_flujo': return this.arrancar(a)
      case 'armar_cadena': return this.cadena(a)
      case 'aprobar_paso': return this.accion('aprobar', a)
      case 'pedir_cambios': return this.accion('cambios', a)
      case 'paso_hecho': return this.accion('hecho', a)
      default: return undefined
    }
  }

  private activa(): OficinaActiva | undefined {
    const act = this.s.oficinas.activa()
    return act && act.carpeta === this.identidad.oficina ? act : undefined
  }

  private enCurso(): MCPResultado {
    const act = this.activa()
    if (!act) return MCPResultados.error('La oficina ya no está abierta.')
    const o = act.oficina
    const persona = o.duenio.trim() || 'la persona'
    const nombre = (id: string) => (id === 'persona' ? persona : o.agentes.find((x) => x.id === id)?.nombre ?? id)
    const EST: Record<string, string> = { propuesta: 'propuesta, sin confirmar', esperando: 'por empezar', corriendo: 'trabajando', programada: 'programada' }
    const deleg = this.d.store.enEstado(act.carpeta, 'delegacion', Object.keys(EST))
      .map((t) => `- «${String(t.datos.nombre)}»: ${nombre(t.agente)} se la pasó a ${nombre(String(t.datos.para))}; ${EST[t.estado]}${t.estado === 'programada' && esObjeto(t.datos.cuando) ? ` para el ${String(t.datos.cuando.fecha)} ${formatearHora(String(t.datos.cuando.hora), this.s.config.formatoHora)}` : ''} (desde ${fecha(t.actualizado)}).`)
    const pend = this.d.store.enEstado(act.carpeta, 'flujo', ['propuesta', 'esperando', 'programada'])
      .map((t) => `- «${String(t.datos.nombre)}» (flujo ${String(t.datos.flujoNombre)}): ${t.estado === 'propuesta' ? 'propuesta, sin confirmar' : t.estado === 'programada' ? 'programada' : 'por arrancar'}.`)
    const ESTC: Record<string, string> = { en_curso: 'en curso', esperando_aprobacion: `espera la aprobación de ${persona}`, esperando_persona: `le toca a ${persona}`, trabada: 'trabada' }
    const motor = motorDe(this.s)
    const corridas = (motor?.store.corridas(act.carpeta, { estados: corridasAbiertas, limite: 30 }) ?? []).map((c) => {
      const r = resumenPaso(c)
      const p = motor!.store.pasoVigente(c.id)
      const total = (() => { try { return (JSON.parse(c.definicion) as { pasos?: unknown[] }).pasos?.length ?? 0 } catch { return 0 } })()
      const extra = c.estado === 'trabada' && p?.nota ? `: ${prefijo(p.nota, 160)}` : ''
      return `- Corrida n.º ${c.id} «${c.nombre}»: paso ${c.paso + 1} de ${total}, «${r.nombre}» (${nombre(r.quien)}); ${ESTC[c.estado] ?? c.estado}${extra} (desde ${fecha(c.actualizada)}).`
    })
    const l: string[] = []
    if (deleg.length) l.push('Delegaciones:', ...deleg)
    if (pend.length) l.push('Flujos por arrancar:', ...pend)
    if (corridas.length) l.push('Corridas de flujos abiertas:', ...corridas)
    return MCPResultados.ok(l.length ? l.join('\n') : 'No hay nada en marcha: ni delegaciones abiertas ni corridas de flujos.')
  }

  /** El último mensaje de la persona en esta charla (para decidir si nombró el flujo). */
  private ultimoMensaje(): string {
    const ms = this.s.store.mensajes(this.identidad.sid, 20)
    for (let i = ms.length - 1; i >= 0; i--) if (ms[i]!.r === 'u') return ms[i]!.t
    return ''
  }

  private async arrancar(a: Obj): Promise<MCPResultado> {
    const act = this.activa()
    if (!act) return MCPResultados.error('La oficina ya no está abierta.')
    const de = act.oficina.agentes.find((x) => x.id === this.identidad.agente)
    if (!de) return MCPResultados.error('No te encuentro en la oficina.')
    const q = normalizar(texto(a.flujo))
    const activos = (act.oficina.flujos ?? []).filter((f) => f.activo)
    const f = (act.oficina.flujos ?? []).find((x) => x.id === texto(a.flujo)) ?? (act.oficina.flujos ?? []).find((x) => normalizar(x.nombre) === q)
    if (!f) return MCPResultados.error(`No hay un flujo «${texto(a.flujo)}». Flujos activos: ${activos.map((x) => `${x.id} (${x.nombre})`).join(', ') || 'ninguno'}.`)
    if (!f.activo) return MCPResultados.error(`El flujo «${f.nombre}» está pausado: contale a la persona y no lo arranques.`)
    const nombre = texto(a.nombre).replace(/\s+/g, ' ')
    const contexto = texto(a.contexto)
    if (nombre === '' || contexto === '') return MCPResultados.error('Faltan «nombre» y «contexto».')
    if (!this.revision && a.modo !== 'directo' && a.modo !== 'propuesta') return MCPResultados.error('«modo» tiene que ser "directo" o "propuesta".')
    const datos: Record<string, string> = {}
    if (esObjeto(a.datos)) for (const [k, v] of Object.entries(a.datos)) {
      const kk = sanear(k).trim(), vv = texto(typeof v === 'number' ? String(v) : v)
      if (kk !== '' && vv !== '') datos[prefijo(kk, 60)] = prefijo(vv, L.maxDato)
    }
    const faltan = datosFaltantes(f, datos)
    if (faltan.length > 0) return MCPResultados.error(this.revision
      ? `Para arrancar «${f.nombre}» falta: ${faltan.join(', ')}. No lo propongas: contalo en «Para hacer» con lo que falta.`
      : `Para arrancar «${f.nombre}» falta: ${faltan.join(', ')}. Preguntáselo a la persona (con preguntar) y no lo arranques todavía.`)
    let cuando: { fecha: string; hora: string } | undefined
    if (typeof a.cuando === 'string' && a.cuando.trim() !== '') {
      cuando = leerCuando(a.cuando)
      if (!cuando) return MCPResultados.error('«cuando» tiene que ser una fecha futura con la forma AAAA-MM-DDTHH:MM.')
    }
    const citas = this.d.citas(act.oficina, de, a.citas)
    if (typeof citas === 'string') return MCPResultados.error(citas)
    if (largo(contextoCorrida(contexto, datos) + (citas ? `\n\n${citas.texto}` : '')) > MotorFlujos.maxContexto) return MCPResultados.error(`El contexto con los datos es demasiado largo (máximo ${MotorFlujos.maxContexto} caracteres).`)
    const proyecto = this.fc.proyectoPara(act.carpeta, this.identidad.sid, de.id, { proyecto: a.proyecto })
    if (typeof proyecto === 'string') return MCPResultados.error(proyecto)
    const tokens = mcpDe(this.s)?.tokens
    if (!tokens || !tokens.tomar(this.token, 'arrancar_flujo', L.maxArranques)) return MCPResultados.error(`Ya arrancaste ${L.maxArranques} flujos en este mensaje.`)
    // «directo» solo si la persona nombró el flujo: si no, la tarjeta sale como propuesta; en una revisión, siempre propuesta
    const directo = !this.revision && a.modo === 'directo' && nombraFlujo(this.ultimoMensaje(), f)
    const t = this.fc.arrancar(act, de, this.identidad.sid, {
      flujo: f, nombre: prefijo(nombre, MotorFlujos.maxNombre), contexto, datos, porQue: prefijo(texto(a.por_que), L.maxPorQue), directo, ...(cuando ? { cuando } : {}), ...(citas ? { citas } : {}), proyecto,
    })
    const jefe = act.oficina.duenio.trim() || 'la persona'
    const aviso = this.revision
      ? `Quedó como propuesta: ${jefe} la ve en su Bandeja y la confirma o la descarta. En tus notas no la repitas ni la pongas en «Para hacer».`
      : t.estado === 'propuesta'
      ? (a.modo === 'directo' ? `Quedó como propuesta porque ${jefe} no nombró el flujo: lo confirma o lo descarta.` : `Quedó como propuesta: ${jefe} la confirma o la descarta.`)
      : cuando ? `Queda programado para el ${cuando.fecha.split('-').reverse().join('/')} a las ${formatearHora(cuando.hora, this.s.config.formatoHora)}.` : `Arranca en ${Delegaciones.ventana} segundos (se puede deshacer hasta entonces).`
    return MCPResultados.ok(JSON.stringify({ ok: true, tarjeta: t.id, flujo: f.id, estado: t.estado, aviso }))
  }

  /** armar_cadena: valida los pasos y deja la propuesta. */
  private cadena(a: Obj): MCPResultado {
    const act = this.activa()
    if (!act) return MCPResultados.error('La oficina ya no está abierta.')
    const o = act.oficina
    const de = o.agentes.find((x) => x.id === this.identidad.agente)
    if (!de) return MCPResultados.error('No te encuentro en la oficina.')
    const nombre = texto(a.nombre).replace(/\s+/g, ' ')
    const contexto = texto(a.contexto)
    if (nombre === '' || contexto === '') return MCPResultados.error('Faltan «nombre» y «contexto».')
    if (largo(nombre) > MotorFlujos.maxNombre) return MCPResultados.error(`El nombre es demasiado largo (máximo ${MotorFlujos.maxNombre} caracteres).`)
    const crudos = Array.isArray(a.pasos) ? a.pasos : []
    if (crudos.length < L.minPasosCadena || crudos.length > L.maxPasosCadena) {
      return MCPResultados.error(`Una cadena tiene de ${L.minPasosCadena} a ${L.maxPasosCadena} pasos. Si es un solo paso para un colega, usá delegar.`)
    }
    const equipo = o.agentes.map((x) => `${x.id} (${x.nombre})`).join(', ')
    const duenio = normalizar(o.duenio)
    const pasos: Obj[] = []
    for (const [i, x] of crudos.entries()) {
      if (!esObjeto(x)) return MCPResultados.error('Cada paso tiene que ser un objeto.')
      const q = texto(x.quien)
      const n = normalizar(q)
      const ag = o.agentes.find((y) => y.id === q) ?? o.agentes.find((y) => normalizar(y.nombre) === n)
      const quien = ag ? ag.id : n === 'persona' || (duenio !== '' && n === duenio) ? 'persona' : undefined
      if (quien === undefined) return MCPResultados.error(`Paso ${i + 1}: no hay nadie «${q}» en la oficina. Equipo: ${equipo}; o "persona".`)
      const consigna = texto(x.consigna)
      if (quien !== 'persona' && largo(consigna) < L.minConsignaPaso) return MCPResultados.error(`Paso ${i + 1}: la consigna es muy corta. Quien lo hace no vio la charla: decile qué hacer y con qué criterio.`)
      pasos.push({ quien, nombre: texto(x.nombre).replace(/\s+/g, ' '), consigna, entrega: texto(x.entrega), aprobacion: x.aprobacion === true })
    }
    if (pasos.every((x) => x.quien === pasos[0]!.quien)) return MCPResultados.error('Todos los pasos son de la misma persona: eso no es una cadena. Hacelo vos o usá delegar.')
    let def: FlujoDef
    try {
      def = flujoDesde({ id: idCadena, nombre: nombreCadena, pasos }, new Set())
    } catch (e) {
      return MCPResultados.error(e instanceof ErrorAPI ? e.mensaje : 'Los pasos no son válidos.')
    }
    const citas = this.d.citas(o, de, a.citas)
    if (typeof citas === 'string') return MCPResultados.error(citas)
    if (largo(contexto + (citas ? `\n\n${citas.texto}` : '')) > MotorFlujos.maxContexto) return MCPResultados.error(`El contexto es demasiado largo (máximo ${MotorFlujos.maxContexto} caracteres).`)
    const proyecto = this.fc.proyectoPara(act.carpeta, this.identidad.sid, de.id, a)
    if (typeof proyecto === 'string') return MCPResultados.error(proyecto)
    const tokens = mcpDe(this.s)?.tokens
    if (!tokens || !tokens.tomar(this.token, 'armar_cadena', L.maxCadenas)) return MCPResultados.error('Ya propusiste una cadena en este mensaje.')
    const t = this.fc.arrancar(act, de, this.identidad.sid, {
      flujo: def, nombre, contexto, datos: {}, porQue: prefijo(texto(a.por_que), L.maxPorQue), directo: false, cadena: true, ...(citas ? { citas } : {}), proyecto,
    })
    const jefe = o.duenio.trim() || 'la persona'
    return MCPResultados.ok(JSON.stringify({ ok: true, tarjeta: t.id, estado: t.estado, aviso: `Quedó como propuesta: ${jefe} la confirma o la descarta. En tu respuesta contale en una línea qué pasos son y quién hace cada uno; no hagas vos ningún paso todavía.` }))
  }

  /** aprobar_paso / pedir_cambios / paso_hecho: sobre la única corrida que encaja (o la indicada). */
  private async accion(cual: 'aprobar' | 'cambios' | 'hecho', a: Obj): Promise<MCPResultado> {
    const act = this.activa()
    if (!act) return MCPResultados.error('La oficina ya no está abierta.')
    const motor = motorDe(this.s)
    if (!motor) return MCPResultados.error('Los flujos no están disponibles.')
    const estado = cual === 'hecho' ? 'esperando_persona' : 'esperando_aprobacion'
    const nota = texto(a.nota)
    if (cual === 'cambios' && nota === '') return MCPResultados.error('Falta «nota»: qué quiere cambiar la persona.')
    const eleccion = cual === 'aprobar' ? texto(a.eleccion) : ''
    if (largo(eleccion) > MotorFlujos.maxEleccion) return MCPResultados.error(`La elección es demasiado larga (máximo ${MotorFlujos.maxEleccion} caracteres).`)
    if (largo(nota) > MotorFlujos.maxNota) return MCPResultados.error(`La nota es demasiado larga (máximo ${MotorFlujos.maxNota} caracteres).`)
    const candidatas = motor.store.corridas(act.carpeta, { estados: [estado], limite: 50 })
    let c: Corrida | undefined
    if (typeof a.corrida === 'number') {
      c = candidatas.find((x) => x.id === a.corrida)
      if (!c) return MCPResultados.error(`La corrida n.º ${a.corrida} no está ${cual === 'hecho' ? 'esperando un paso de la persona' : 'esperando aprobación'}.`)
    } else if (candidatas.length === 1) {
      c = candidatas[0]
    } else {
      if (candidatas.length === 0) return MCPResultados.error(cual === 'hecho' ? 'No hay ningún flujo esperando un paso de la persona.' : 'No hay ningún flujo esperando aprobación.')
      return MCPResultados.error(`Hay ${candidatas.length} que encajan: ${candidatas.map((x) => `n.º ${x.id} «${x.nombre}» (${resumenPaso(x).nombre})`).join('; ')}. Preguntale a la persona cuál (con preguntar).`)
    }
    const tokens = mcpDe(this.s)?.tokens
    if (!tokens || !tokens.tomar(this.token, 'acciones_flujo', L.maxAcciones)) return MCPResultados.error(`Ya hiciste ${L.maxAcciones} cosas sobre flujos en este mensaje.`)
    try {
      if (cual === 'aprobar') await this.fc.aprobar(act, c!, eleccion === '' ? undefined : eleccion)
      else if (cual === 'cambios') await this.fc.cambios(act, c!, nota)
      else await this.fc.hecho(act, c!, nota)
    } catch (e) {
      return MCPResultados.error(e instanceof ErrorAPI ? e.mensaje : 'No pude hacerlo.')
    }
    const paso = resumenPaso(c!).nombre
    const hecho = cual === 'aprobar' ? `Aprobado «${paso}» de «${c!.nombre}»${eleccion ? ' con la opción elegida' : ''}: el flujo sigue.` : cual === 'cambios' ? `«${paso}» de «${c!.nombre}» vuelve con la nota.` : `«${paso}» de «${c!.nombre}» quedó hecho: el flujo sigue.`
    return MCPResultados.ok(JSON.stringify({ ok: true, corrida: c!.id, aviso: hecho }))
  }
}

/** En una charla con la persona, mientras corre su mensaje. En una revisión de la secretaría, solo para proponer un flujo
 *  con algo que vio (un mail de una compra, por ejemplo): la persona lo confirma. */
export function herramientasFlujosCharla(s: Servicios, token: string, identidad: IdentidadMCP): MCPHerramientas | undefined {
  const d = delegacionesDe(s)
  const fc = flujosCharlaDe(s)
  if (!d || !fc || identidad.perfil === 'creador') return undefined
  if (d.enCharla(identidad.oficina, identidad.agente, identidad.sid)) return new HerramientasFlujosCharla(s, fc, d, token, identidad)
  if (!identidad.interactivo && esRevisionSecretaria(s, identidad)) return new HerramientasFlujosCharla(s, fc, d, token, identidad, true)
  return undefined
}

// MARK: - instalación

export function instalar(s: Servicios) {
  const d = delegacionesDe(s)
  const motor = motorDe(s)
  if (!d || !motor) return
  const fc = new FlujosCharla(s, d)
  s.huecos.flujosCharla = fc
  d.extras.push((o, a) => instruccionesFlujos(o, a))
  d.manejadores.set('flujo', (act, t, accion, cuerpo) => fc.decidir(act, t, accion, cuerpo))
  d.esperanPersona.set('flujo', esperanPersonaFlujo)
  motor.alCambiar.push((c) => fc.alCambiar(c))
  mcpDe(s)?.registrarHerramientas(herramientasFlujosCharla)
  s.alArrancar.push(() => { const c = s.oficinas.activa()?.carpeta; if (c) fc.reanudar(c) })
  s.alAbrir.push(async (a) => fc.reanudar(a.carpeta))
  s.alCerrar.unshift(() => fc.detener())
}

registrarModulo('charla-flujos', 81, instalar)
