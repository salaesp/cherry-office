// Lo que está pasando ahora y vale tener a la vista en el celular mientras dura (las Live Updates de Android 16): una
// delegación en sus segundos para «Deshacer», un encargo que corre, una respuesta que tarda y una revisión de la
// secretaría que pediste. No suena ni se guarda: es una foto de este momento, y lo que ya no está en la foto se saca.
//
// GET /api/en-curso → {vivos: Vivo[]}. Los avisos (push.ts) la miran en cada vuelta y se la mandan a la app de Android
// (AvisosNativos.kt › EnCurso.kt) por el mismo pedido abierto de los avisos. Los botones vuelven por POST /api/push/accion
// con el `tag` del vivo como `aviso`.
import type { Obj } from './json.js'
import type { Boton } from './push.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { atrapar, no405, type SubRouter } from './router.js'

export type Vivo = {
  /** identifica el vivo mientras dure (cambia su texto en el lugar): `vivo-delegacion-<id>`, `vivo-charla-<agente>`, `vivo-revision-<id>` */
  tag: string
  tipo: 'delegacion' | 'encargo' | 'charla' | 'revision' | 'medicion'
  titulo: string
  texto: string
  url: string
  /** el texto corto de la pastilla de la barra de arriba; sin él, la pastilla muestra el reloj */
  chip?: string
  /** ms: el reloj cuenta desde acá (lo que lleva) */
  desde?: number
  /** ms: el reloj cuenta para atrás hasta acá (lo que falta para que arranque) */
  hasta?: number
  /** barra de avance sin fin: está trabajando y no se sabe cuánto le falta */
  indeterminado?: boolean
  /** barra de avance con fin: cuánto lleva de cuánto (el modo medición, con el tiempo elegido) */
  progreso?: { valor: number; max: number }
  agente?: { nombre: string; color?: string }
  botones?: Boton[]
}

/** Lo que hace falta saber para armar los vivos (así se prueba sin la oficina). */
export type DatosEnCurso = {
  ahora: number
  agentes: { id: string; nombre: string; color?: string }[]
  /** lo que hace cada agente ahora (la corrida más reciente): ActividadRegistro.vista */
  actividad: Map<string, { estado: string; origen: string; desde: number; sid?: string; herramienta?: string }>
  /** delegaciones esperando o corriendo (TarjetasStore) */
  delegaciones: { id: number; agente: string; sid: string; estado: string; datos: Obj; creado: number }[]
  /** la revisión de la secretaría que corre ahora, si hay */
  revision?: { id: number; fuentes: string[]; manual: boolean; creada: number }
  secretaria?: string
  nombreFuente?: (id: string) => string
  /** la medición en curso (medicion.ts › Medidor.estado), si hay */
  medicion?: Obj | null
}

/** Desde cuándo una respuesta en la charla merece estar a la vista (lo rápido no). */
export const charlaLargaMs = 30_000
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

export function enCurso(d: DatosEnCurso): Vivo[] {
  const ag = new Map(d.agentes.map((a) => [a.id, a]))
  const nombre = (id: string) => ag.get(id)?.nombre ?? id
  const agente = (id: string) => { const a = ag.get(id); return a ? { nombre: a.nombre, ...(a.color ? { color: a.color } : {}) } : undefined }
  const charla = (id: string, sid: string) => `${base}/equipo/${encodeURIComponent(id)}${sid ? '/' + encodeURIComponent(sid) : ''}`
  const out: Vivo[] = []
  const ocupados = new Set<string>()
  for (const t of d.delegaciones) {
    const para = String(t.datos.para ?? ''), tarea = String(t.datos.nombre ?? 'un encargo')
    if (t.estado === 'esperando') {
      // la que se programó para más tarde no espera los segundos de «Deshacer»
      if (t.datos.cuando || typeof t.datos.empieza !== 'number') continue
      const hasta = Math.round(t.datos.empieza * 1000)
      if (hasta < d.ahora - 10_000) continue
      out.push({
        tag: `vivo-delegacion-${t.id}`, tipo: 'delegacion', titulo: `${nombre(t.agente)} le pasa a ${nombre(para)}: ${tarea}`,
        texto: 'Si no lo frenás, arranca solo.', url: charla(t.agente, t.sid), hasta, ...(agente(t.agente) ? { agente: agente(t.agente) } : {}),
        botones: [{ id: 'cancelar', titulo: 'Deshacer', fuerte: true }, { id: 'ya', titulo: 'Arrancar ya' }],
      })
    } else if (t.estado === 'corriendo' && !t.datos.sinPersona) {
      // el mismo tag que mientras esperaba: el aviso pasa de la cuenta para atrás a «trabajando» sin irse
      const a = d.actividad.get(para)
      ocupados.add(para)
      out.push({
        tag: `vivo-delegacion-${t.id}`, tipo: 'encargo', titulo: `${nombre(para)}: ${tarea}`, texto: queHace(a?.estado), url: charla(t.agente, t.sid),
        desde: typeof t.datos.empieza === 'number' ? Math.round(t.datos.empieza * 1000) : Math.round(t.creado * 1000), indeterminado: true,
        ...(agente(para) ? { agente: agente(para) } : {}),
      })
    }
  }
  if (d.revision?.manual) {
    const r = d.revision
    const a = d.secretaria ? d.actividad.get(d.secretaria) : undefined
    if (d.secretaria) ocupados.add(d.secretaria)
    const fuentes = r.fuentes.map((f) => d.nombreFuente?.(f) ?? f)
    const lista = fuentes.length > 1 ? `${fuentes.slice(0, -1).join(', ')} y ${fuentes[fuentes.length - 1]}` : fuentes[0] ?? ''
    out.push({
      tag: `vivo-revision-${r.id}`, tipo: 'revision', titulo: `${d.secretaria ? nombre(d.secretaria) : 'La secretaría'} está revisando`,
      texto: [lista, a ? queHace(a.estado) : ''].filter(Boolean).join(' · '), url: `${base}/bandeja/hoy`, chip: 'Revisa',
      desde: Math.round(r.creada * 1000), indeterminado: true, ...(d.secretaria && agente(d.secretaria) ? { agente: agente(d.secretaria) } : {}),
    })
  }
  for (const [id, a] of d.actividad) {
    if (a.origen !== 'chat' || ocupados.has(id) || d.ahora - a.desde < charlaLargaMs) continue
    out.push({
      tag: `vivo-charla-${id}`, tipo: 'charla', titulo: `${nombre(id)} te está respondiendo`, texto: queHace(a.estado), url: charla(id, a.sid ?? ''),
      desde: a.desde, indeterminado: true, ...(agente(id) ? { agente: agente(id) } : {}),
    })
  }
  const med = vivoMedicion(d.medicion, d.ahora)
  // Android muestra pocos a la vez: lo que espera tu decisión va primero (la medición, que dura, al final pero siempre)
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
    ...(fin > 0 ? { progreso: { valor: Math.round(Math.min(fin - inicio, Math.max(0, ahora - inicio))), max: fin - inicio } } : { indeterminado: true }),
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
    if (ruta !== '/api/en-curso') return null
    return atrapar(async () => method === 'GET' ? [200, { vivos: vivosDe(this.s) }] : no405)
  }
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
    medicion: (() => { try { return (s.huecos.medicion as { estado(): Obj | null } | undefined)?.estado() ?? null } catch { return null } })(),
  })
}

registrarModulo('en-curso', 89, (s: Servicios) => {
  s.router.registrarExtra(new EnCursoRouter(s))
})
