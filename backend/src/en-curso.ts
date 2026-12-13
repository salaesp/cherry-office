// Lo que está pasando ahora y vale tener a la vista en el celular mientras dura (las Live Updates de Android 16). Solo lo
// que tiene un final o pasos de verdad, y aparece apenas arranca: una delegación en sus segundos para «Deshacer», un
// encargo con la lista de pasos de su agente, un flujo, la revisión que pediste y «Averiguar más» (un tramo por fuente),
// una reunión por rondas, un temporizador del charm, un trabajo de fondo largo con su % y la medición. Lo que no avanza
// hacia nada (una respuesta que tarda, un encargo sin plan) no sale: al terminar ya llega su aviso. Lo que es un momento
// («te toca», un permiso) tampoco: es un aviso común, que suena (push.ts).
// No suena ni se guarda: es una foto de este momento, y lo que ya no está en la foto se saca.
//
// GET /api/en-curso → {vivos: Vivo[]}. Los avisos (push.ts) la miran en cada vuelta y se la mandan a la app de Android
// (AvisosNativos.kt › EnCurso.kt) por el mismo pedido abierto de los avisos. Los botones vuelven por POST /api/push/accion
// con el `tag` del vivo como `aviso`.
import type { Obj } from './json.js'
import type { Boton } from './push.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { atrapar, no404, no405, type SubRouter } from './router.js'
import { temporizadores } from './temporizador-charm.js'
import type { Corrida, PasoCorrida } from './corridas-store.js'

export type Vivo = {
  /** identifica el vivo mientras dure (cambia su texto en el lugar): `vivo-delegacion-<id>`, `vivo-flujo-<corrida>`… */
  tag: string
  tipo: 'delegacion' | 'encargo' | 'revision' | 'averiguar' | 'flujo' | 'reunion' | 'temporizador' | 'trabajo' | 'medicion'
  titulo: string
  texto: string
  url: string
  /** el texto corto de la pastilla de la barra de arriba; sin él, la pastilla muestra el reloj */
  chip?: string
  /** ms: el reloj cuenta desde acá (lo que lleva) */
  desde?: number
  /** ms: el reloj cuenta para atrás hasta acá (lo que falta) */
  hasta?: number
  /** barra de avance con fin: cuánto lleva de cuánto (el tiempo de la medición, el % de un trabajo de fondo) */
  progreso?: { valor: number; max: number }
  /** barra en tramos, uno por paso, llena hasta los que ya están hechos (un flujo, el plan de un encargo, las fuentes) */
  pasos?: { total: number; hechos: number }
  agente?: { nombre: string; color?: string }
  botones?: Boton[]
}

/** Un paso del plan de un agente o de un flujo: lo que se dice y si ya está. */
type PasoVisto = { texto: string; estado: 'pendiente' | 'haciendo' | 'hecho' }

/** Lo que hace falta saber para armar los vivos (así se prueba sin la oficina). */
export type DatosEnCurso = {
  ahora: number
  agentes: { id: string; nombre: string; color?: string }[]
  /** lo que hace cada agente ahora (la corrida más reciente): ActividadRegistro.vista */
  actividad: Map<string, { estado: string; origen: string; desde: number; sid?: string; herramienta?: string; plan?: PasoVisto[]; usadas?: string[] }>
  /** delegaciones esperando o corriendo (TarjetasStore) */
  delegaciones: { id: number; agente: string; sid: string; estado: string; datos: Obj; creado: number }[]
  /** la revisión de la secretaría que corre ahora, si hay */
  revision?: { id: number; fuentes: string[]; manual: boolean; creada: number }
  /** «Averiguar más» sobre una persona, si está corriendo */
  averiguar?: { id: number; nombre: string; fuentes: string[]; creada: number }
  secretaria?: string
  nombreFuente?: (id: string) => string
  /** corridas de flujo con un paso corriendo ahora (las que arrancó un evento, un mail o un WhatsApp, no) */
  flujos?: { id: number; nombre: string; paso: number; pasos: { nombre: string; quien: string }[]; desde: number }[]
  /** reuniones con una ronda corriendo (ReunionesRouter.enCurso) */
  reuniones?: { id: string; titulo: string; ronda: number; rondas: number; opinaron: number; turnos: number; habla?: string }[]
  /** temporizadores del charm que todavía no sonaron */
  temporizadores?: { id: number; texto: string; segundos: number; fin: number }[]
  /** trabajos de fondo (trabajos.ts) */
  trabajos?: { id: string; titulo: string; sub?: string; pct?: number; estado: string; cuando: number; abrir?: string }[]
  /** la medición en curso (medicion.ts › Medidor.estado), si hay */
  medicion?: Obj | null
}

/** Un trabajo de fondo sale recién después de esto: lo que termina enseguida no parpadea en la barra. */
export const trabajoLargoMs = 5_000
const base = '/?movil=1#'

/** Lo que está haciendo, dicho corto. */
export function queHace(estado: string | undefined): string {
  switch (estado) {
    case 'leyendo': return 'Leyendo…'
    case 'escribiendo': return 'Escribiendo…'
    case 'buscando': return 'Buscando en internet…'
    case 'consultando': return 'Consultando a un colega…'
    case 'armando': return 'Armando…'
    case 'pensando': return 'Pensando…'
    default: return 'Trabajando…'
  }
}

/** A qué fuente de la secretaría pertenece una herramienta (por su servidor), si a alguna. */
export function fuenteDeHerramienta(h: string): string | undefined {
  if (/^mcp__hq__whatsapp_/.test(h)) return 'whatsapp'
  const m = /^mcp__(.+?)__/.exec(h)
  if (!m || m[1] === 'hq') return undefined
  const srv = m[1]!.toLowerCase()
  if (/gmail/.test(srv)) return 'gmail'
  if (/drive/.test(srv)) return 'drive'
  if (/calendar|calendario|tasks|tareas/.test(srv)) return 'calendario'
  return undefined
}

/** Por qué fuentes ya pasó una corrida: las que ya miró (usó su conector y siguió con otra cosa) y en cuál está ahora.
 *  Las fuentes locales (WhatsApp en la revisión) llegan ya leídas con el pedido: cuentan como miradas desde el principio. */
export function fuentesVistas(fuentes: string[], usadas: string[] = [], locales: string[] = []): { hechas: string[]; actual?: string } {
  const tocadas = new Set(usadas.map(fuenteDeHerramienta).filter((f): f is string => !!f))
  const ultima = usadas.length ? fuenteDeHerramienta(usadas[usadas.length - 1]!) : undefined
  const actual = ultima && fuentes.includes(ultima) ? ultima : undefined
  const hechas = fuentes.filter((f) => f !== actual && (tocadas.has(f) || locales.includes(f)))
  return { hechas, ...(actual ? { actual } : {}) }
}

const nombresCortos: Record<string, string> = { gmail: 'Gmail', whatsapp: 'WhatsApp', drive: 'Drive', calendario: 'Calendario' }
const lista = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : xs[0] ?? ''

/** El plan de un agente en palabras: «Paso 2 de 4 · Buscando precios» y los tramos hechos. */
export function deUnPlan(plan: PasoVisto[]): { texto: string; chip: string; pasos: { total: number; hechos: number } } {
  const total = plan.length, hechos = plan.filter((p) => p.estado === 'hecho').length
  const actual = plan.find((p) => p.estado === 'haciendo') ?? plan.find((p) => p.estado === 'pendiente')
  const n = Math.min(total, hechos + 1)
  return {
    texto: actual ? `Paso ${n} de ${total} · ${actual.texto}` : `Terminando · ${total} de ${total} pasos`,
    chip: `${actual ? n : total}/${total}`, pasos: { total, hechos },
  }
}

export function enCurso(d: DatosEnCurso): Vivo[] {
  const ag = new Map(d.agentes.map((a) => [a.id, a]))
  const nombre = (id: string) => ag.get(id)?.nombre ?? id
  const agente = (id: string) => { const a = ag.get(id); return a ? { nombre: a.nombre, ...(a.color ? { color: a.color } : {}) } : undefined }
  const conAgente = (id: string | undefined) => { const a = id ? agente(id) : undefined; return a ? { agente: a } : {} }
  const charla = (id: string, sid: string) => `${base}/equipo/${encodeURIComponent(id)}${sid ? '/' + encodeURIComponent(sid) : ''}`
  // primero lo que espera tu decisión (la delegación en sus segundos para «Deshacer»)
  const ya: Vivo[] = [], resto: Vivo[] = []
  for (const t of d.delegaciones) {
    const para = String(t.datos.para ?? ''), tarea = String(t.datos.nombre ?? 'un encargo')
    if (t.estado === 'esperando') {
      // la que se programó para más tarde no espera los segundos de «Deshacer»
      if (t.datos.cuando || typeof t.datos.empieza !== 'number') continue
      const hasta = Math.round(t.datos.empieza * 1000)
      if (hasta < d.ahora - 10_000) continue
      ya.push({
        tag: `vivo-delegacion-${t.id}`, tipo: 'delegacion', titulo: `${nombre(t.agente)} le pasa a ${nombre(para)}: ${tarea}`,
        texto: 'Si no lo frenás, arranca solo.', url: charla(t.agente, t.sid), hasta, ...conAgente(t.agente),
        botones: [{ id: 'cancelar', titulo: 'Deshacer', fuerte: true }, { id: 'ya', titulo: 'Arrancar ya' }],
      })
    } else if (t.estado === 'corriendo' && !t.datos.sinPersona) {
      // solo con la lista de pasos del agente: sin pasos sería un «cargando», y al terminar ya llega la entrega.
      // El mismo tag que mientras esperaba: el aviso pasa de la cuenta para atrás a los pasos sin irse
      const plan = d.actividad.get(para)?.plan
      if (!plan?.length) continue
      const p = deUnPlan(plan)
      resto.push({
        tag: `vivo-delegacion-${t.id}`, tipo: 'encargo', titulo: `${nombre(para)}: ${tarea}`, texto: p.texto, chip: p.chip, pasos: p.pasos,
        url: charla(t.agente, t.sid), desde: typeof t.datos.empieza === 'number' ? Math.round(t.datos.empieza * 1000) : Math.round(t.creado * 1000),
        ...conAgente(para),
      })
    }
  }
  for (const f of d.flujos ?? []) {
    const total = f.pasos.length, paso = f.pasos[f.paso]
    if (!paso || total === 0) continue
    const quien = paso.quien && paso.quien !== 'persona' ? paso.quien : undefined
    resto.push({
      tag: `vivo-flujo-${f.id}`, tipo: 'flujo', titulo: f.nombre,
      texto: `Paso ${f.paso + 1} de ${total} · ${quien ? `${nombre(quien)}: ` : ''}${paso.nombre}`, chip: `${f.paso + 1}/${total}`,
      pasos: { total, hechos: f.paso }, url: `${base}/trabajo/flujos/${f.id}`, desde: f.desde, ...conAgente(quien),
    })
  }
  // la revisión que pediste y «Averiguar más»: un tramo por fuente, que se llena cuando ya pasó por ella
  const porFuentes = (tag: string, tipo: 'revision' | 'averiguar', titulo: string, fuentes: string[], locales: string[], url: string, desde: number) => {
    if (fuentes.length === 0) return
    const a = d.secretaria ? d.actividad.get(d.secretaria) : undefined
    const v = fuentesVistas(fuentes, a?.usadas, locales)
    // nombres cortos: en la pastilla y el aviso no entra «Calendario y Google Tasks»
    const nom = (id: string) => nombresCortos[id] ?? d.nombreFuente?.(id) ?? id
    const texto = [v.hechas.length ? `Ya miró ${lista(v.hechas.map(nom))}` : '', v.actual ? `ahora ${nom(v.actual)}` : v.hechas.length === fuentes.length ? 'anotando' : v.hechas.length ? '' : 'Empezando']
      .filter(Boolean).join(' · ')
    resto.push({ tag, tipo, titulo, texto: texto.charAt(0).toUpperCase() + texto.slice(1), url, desde, chip: `${v.hechas.length}/${fuentes.length}`, pasos: { total: fuentes.length, hechos: v.hechas.length }, ...conAgente(d.secretaria) })
  }
  const sec = d.secretaria ? nombre(d.secretaria) : 'La secretaría'
  if (d.revision?.manual) {
    const r = d.revision
    porFuentes(`vivo-revision-${r.id}`, 'revision', `${sec} está revisando`, r.fuentes, r.fuentes.filter((f) => f === 'whatsapp'), `${base}/bandeja/hoy`, Math.round(r.creada * 1000))
  }
  if (d.averiguar) {
    const a = d.averiguar
    porFuentes(`vivo-averiguar-${a.id}`, 'averiguar', `${sec} averigua sobre ${a.nombre}`, a.fuentes, [], `${base}/archivos/gente`, Math.round(a.creada * 1000))
  }
  for (const r of d.reuniones ?? []) {
    if (r.turnos <= 0) continue
    resto.push({
      tag: `vivo-reunion-${r.id}`, tipo: 'reunion', titulo: `Reunión: ${r.titulo}`,
      texto: `Ronda ${r.ronda} de ${Math.max(r.ronda, r.rondas)} · opinaron ${r.opinaron} de ${r.turnos}${r.habla ? ` · habla ${nombre(r.habla)}` : ''}`,
      chip: `${r.opinaron}/${r.turnos}`, pasos: { total: r.turnos, hechos: r.opinaron }, url: `${base}/reuniones/${encodeURIComponent(r.id)}`,
      ...conAgente(r.habla),
    })
  }
  for (const t of d.temporizadores ?? []) {
    if (t.fin <= d.ahora) continue
    const min = Math.round(t.segundos / 60)
    resto.push({
      tag: `vivo-temporizador-${t.id}`, tipo: 'temporizador', titulo: t.texto || 'Temporizador',
      texto: `${t.segundos < 60 ? `${t.segundos} s` : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim()} · suena en el charm`,
      url: `${base}/bandeja/hoy`, hasta: t.fin, botones: [{ id: 'quitar', titulo: 'Quitar' }],
    })
  }
  for (const t of d.trabajos ?? []) {
    // con barra de verdad o nada: un trabajo que no sabe cuánto lleva no sale
    if (t.estado !== 'activo' || typeof t.pct !== 'number' || d.ahora - t.cuando < trabajoLargoMs) continue
    const pc = Math.round(Math.max(0, Math.min(1, t.pct)) * 100)
    resto.push({
      tag: `vivo-trabajo-${t.id}`, tipo: 'trabajo', titulo: t.titulo, texto: t.sub ?? '', chip: `${pc} %`,
      progreso: { valor: pc, max: 100 }, url: `${base}/bandeja/hoy`, desde: t.cuando,
    })
  }
  const med = vivoMedicion(d.medicion, d.ahora)
  // Android muestra pocos a la vez: lo que espera tu decisión va primero (la medición, que dura, al final pero siempre)
  const out = [...ya, ...resto]
  return med ? [...out.slice(0, 3), med] : out.slice(0, 4)
}


const pct = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(1)).replace('.', ',')
const plata = (n: number) => 'US$ ' + n.toFixed(2).replace('.', ',')

/** La medición en curso como Live Update: el % que subió en la pastilla, la tasa en el título y el tiempo en la barra. */
export function vivoMedicion(m: Obj | null | undefined, ahora: number): Vivo | undefined {
  if (!m || m.estado !== 'midiendo') return undefined
  const inicio = Math.round(Number(m.inicio) || ahora), fin = Math.round(Number(m.fin) || 0)
  const subio = Number((m.subio as Obj | undefined)?.cinco_horas) || 0, usd = Number(m.usd) || 0
  const tasa = (m.tasa as Obj | undefined)?.cinco_horas
  const v: Vivo = {
    tag: 'vivo-medicion', tipo: 'medicion', titulo: '', texto: '', url: `${base}/medicion`, desde: inicio,
    ...(fin > 0 ? { progreso: { valor: Math.round(Math.min(fin - inicio, Math.max(0, ahora - inicio))), max: fin - inicio } } : {}),
    botones: [{ id: 'terminar', titulo: 'Terminar', fuerte: true }, { id: 'cancelar', titulo: 'Cancelar' }],
  }
  if (m.afuera) return { ...v, titulo: 'Parece que usaste Claude afuera', texto: 'El uso subió mucho más de lo que gastó la oficina. Abrí la app para elegir cómo seguir.', chip: 'Ojo' }
  if (typeof tasa !== 'number') return { ...v, titulo: 'Midiendo el gasto', texto: `Todavía no se movió el uso · la oficina gastó ${plata(usd)}`, chip: 'Mide' }
  return { ...v, titulo: `Midiendo: ≈ ${tasa.toFixed(2).replace('.', ',')} pts por dólar`, texto: `5 horas +${pct(subio)} % · la oficina gastó ${plata(usd)}`, chip: `+${pct(subio)} %` }
}

/** Lo mismo que se ve en la pantalla, sin lo que cambia solo (el reloj): si esto no cambia, no hace falta mandarlo. */
export function firmaVivos(vs: Vivo[]): string { return JSON.stringify(vs) }

class EnCursoRouter implements SubRouter {
  constructor(private readonly s: Servicios) {}
  async handle(method: string, ruta: string) {
    // «Quitar» de un temporizador: lo saca del celular (el charm lo sigue llevando)
    const q = /^\/api\/en-curso\/temporizador\/(\d+)\/quitar$/.exec(ruta)
    if (q) return atrapar(async () => method !== 'POST' ? no405 : temporizadores.quitar(Number(q[1])) ? [200, { ok: true }] : no404)
    if (ruta !== '/api/en-curso') return null
    return atrapar(async () => method === 'GET' ? [200, { vivos: vivosDe(this.s) }] : no405)
  }
}

type FlujosMin = { corridas(oficina: string, o: { estados?: string[] }): Corrida[]; pasosDe(corrida: number): PasoCorrida[] }
type ReunionesMin = { enCurso(carpeta: string): NonNullable<DatosEnCurso['reuniones']> }
type AveriguarMin = { corriendo(carpeta: string): boolean; store: { enCurso(oficina: string): { id: number; nombre: string; fuentes: string[]; creada: number } | undefined } }

/** Las corridas de flujo con un paso de un agente corriendo ahora. Las que arrancó un evento (un mail, un WhatsApp) no:
 *  no las pediste vos, y cuando te necesitan ya suena el aviso. */
export function flujosEnCurso(st: FlujosMin, oficina: string): NonNullable<DatosEnCurso['flujos']> {
  const out: NonNullable<DatosEnCurso['flujos']> = []
  for (const c of st.corridas(oficina, { estados: ['en_curso'] })) {
    if (c.disparo) continue
    let def: { pasos?: { nombre?: unknown; quien?: unknown }[] }
    try { def = JSON.parse(c.definicion) } catch { continue }
    const pasos = (Array.isArray(def.pasos) ? def.pasos : []).map((p) => ({ nombre: String(p.nombre ?? ''), quien: String(p.quien ?? '') }))
    const corre = st.pasosDe(c.id).filter((p) => p.paso === c.paso && p.estado === 'corriendo')
    if (!corre.length || !pasos[c.paso]) continue
    out.push({ id: c.id, nombre: c.nombre, paso: c.paso, pasos, desde: Math.round(c.creada * 1000) })
  }
  return out
}

type DelegacionesMin = { store: { enEstado(oficina: string, tipo: 'delegacion', estados: string[]): DatosEnCurso['delegaciones'] } }
type SecretariaMin = {
  cfg(o: unknown): { agente: string } | undefined
  fuente(id: string): { nombre: string } | undefined
  store: { corriendo(oficina: string): DatosEnCurso['revision'] }
}

export function vivosDe(s: Servicios, ahora = Date.now()): Vivo[] {
  const act = s.oficinas.activa()
  if (!act) return []
  const del = s.huecos.delegaciones as DelegacionesMin | undefined
  const sec = s.huecos.secretaria as SecretariaMin | undefined
  const color = (c: unknown) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined
  let revision: DatosEnCurso['revision']
  try { revision = sec?.store.corriendo(act.carpeta) } catch {}
  return enCurso({
    ahora,
    agentes: act.oficina.agentes.map((a) => ({ id: a.id, nombre: a.nombre, ...(color(a.avatar?.colorTorso) ? { color: color(a.avatar?.colorTorso) } : {}) })),
    actividad: s.motor.actividad.vista(act.carpeta),
    delegaciones: (() => { try { return del?.store.enEstado(act.carpeta, 'delegacion', ['esperando', 'corriendo']) ?? [] } catch { return [] } })(),
    ...(revision ? { revision } : {}),
    ...(sec?.cfg(act.oficina)?.agente ? { secretaria: sec.cfg(act.oficina)!.agente } : {}),
    nombreFuente: (id) => sec?.fuente(id)?.nombre ?? id,
    flujos: (() => { try { const f = s.huecos.corridasStore as FlujosMin | undefined; return f ? flujosEnCurso(f, act.carpeta) : [] } catch { return [] } })(),
    reuniones: (() => { try { return (s.huecos.reuniones as ReunionesMin | undefined)?.enCurso(act.carpeta) ?? [] } catch { return [] } })(),
    ...(() => { try { const a = s.huecos.secretariaAveriguar as AveriguarMin | undefined; const x = a?.corriendo(act.carpeta) ? a.store.enCurso(act.carpeta) : undefined; return x ? { averiguar: x } : {} } catch { return {} } })(),
    temporizadores: temporizadores.lista(),
    trabajos: (() => { try { return s.trabajos.lista() } catch { return [] } })(),
    medicion: (() => { try { return (s.huecos.medicion as { estado(): Obj | null } | undefined)?.estado() ?? null } catch { return null } })(),
  })
}

registrarModulo('en-curso', 89, (s: Servicios) => {
  s.router.registrarExtra(new EnCursoRouter(s))
})
