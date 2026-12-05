// Tu agenda (la Bandeja): los eventos de tu calendario y tus tareas (Google Tasks), tal como los leyó la secretaría en su
// última revisión del calendario. La app no lee el calendario por su cuenta: lo lee quien atiende la secretaría con el
// conector de claude.ai y lo deja acá con `agenda_guardar`, así que la agenda está al día de esa revisión, no al instante.
//
// - Vive en `<datosDir>/secretaria/agenda.json`, al lado de la memoria privada de la secretaría (no viaja en el .zip de
//   la oficina: es de la persona). Se borra con la oficina.
// - `agenda_guardar` reemplaza los eventos de los días que revisó (`desde`…`hasta`) y deja los demás; las tareas, si las
//   manda, las reemplaza todas. Lo de días que ya pasaron se descarta.
// - `GET /api/agenda`: lo guardado (de hoy en adelante) y si la secretaría revisa el calendario.
import fs from 'node:fs'
import path from 'node:path'
import { mcpDe } from './consultas.js'
import { esObjeto, type Obj } from './json.js'
import { MCPResultados, type IdentidadMCP, type MCPHerramientas, type MCPResultado } from './mcp-protocolo.js'
import { diaLocal } from './memoria-estructura.js'
import { OficinaStore, escribirAtomico, type Oficina } from './oficina.js'
import { AgendaSecretaria } from './permisos.js'
import { no405 } from './router.js'
import { carpetaSecretaria } from './secretaria-memoria.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { largo, prefijo } from './validar.js'

export const LimitesAgenda = { maxDias: 14, maxEventos: 200, maxTareas: 100, maxTitulo: 150, maxLugar: 120 }
const L = LimitesAgenda

export type EventoAgenda = { dia: string; hora?: string; hasta?: string; titulo: string; lugar?: string }
/** `id`: el de Google Tasks (para abrirla allá); `hora`: la que tiene programada, si tiene */
export type TareaPersona = { titulo: string; dia?: string; hora?: string; id?: string }
export type Agenda = { actualizado: number; eventos: EventoAgenda[]; tareas: TareaPersona[]; tareasActualizado?: number }

const reDia = /^\d{4}-\d{2}-\d{2}$/
const reHora = /^([01]\d|2[0-3]):[0-5]\d$/
const diaValido = (d: string) => reDia.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z'))
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)
const unaLinea = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

export class ErrorAgenda extends Error {}

/** El almacén: un archivo por app. */
export class AgendaStore {
  constructor(private readonly datosDir: string) {}

  ruta(carpeta: string) { return path.join(carpetaSecretaria(this.datosDir, carpeta), 'agenda.json') }

  leer(carpeta: string, hoy = new Date()): Agenda | undefined {
    let o: unknown
    try { o = JSON.parse(fs.readFileSync(this.ruta(carpeta), 'utf8')) } catch { return undefined }
    if (!esObjeto(o) || typeof o.actualizado !== 'number') return undefined
    const desde = diaLocal(hoy)
    const eventos = (Array.isArray(o.eventos) ? o.eventos : []).filter((e): e is EventoAgenda => esObjeto(e) && typeof e.dia === 'string' && typeof e.titulo === 'string' && e.dia >= desde)
    const tareas = (Array.isArray(o.tareas) ? o.tareas : []).filter((t): t is TareaPersona => esObjeto(t) && typeof t.titulo === 'string')
    return { actualizado: o.actualizado, eventos: ordenar(eventos), tareas, ...(typeof o.tareasActualizado === 'number' ? { tareasActualizado: o.tareasActualizado } : {}) }
  }

  /** Reemplaza los eventos de `desde`…`hasta` (y las tareas, si vienen). Devuelve cuántos eventos y tareas quedaron. */
  guardar(carpeta: string, a: Obj, ahora = new Date()): { eventos: number; tareas?: number } {
    const desde = unaLinea(a.desde), hasta = unaLinea(a.hasta)
    if (!diaValido(desde) || !diaValido(hasta)) throw new ErrorAgenda('«desde» y «hasta» van como AAAA-MM-DD: los días que revisaste.')
    if (desde > hasta) throw new ErrorAgenda('«desde» tiene que ser anterior o igual a «hasta».')
    if (diasEntre(desde, hasta) >= L.maxDias) throw new ErrorAgenda(`Podés guardar hasta ${L.maxDias} días de una vez.`)
    if (!Array.isArray(a.eventos)) throw new ErrorAgenda('Falta «eventos»: la lista de los eventos de esos días (vacía si no hay ninguno).')
    if (a.eventos.length > L.maxEventos) throw new ErrorAgenda(`Son demasiados eventos: hasta ${L.maxEventos}.`)
    const nuevos = a.eventos.map((e, i) => evento(e, i, desde, hasta))
    let tareas: TareaPersona[] | undefined
    if (a.tareas !== undefined && a.tareas !== null) {
      if (!Array.isArray(a.tareas)) throw new ErrorAgenda('«tareas» es una lista.')
      if (a.tareas.length > L.maxTareas) throw new ErrorAgenda(`Son demasiadas tareas: hasta ${L.maxTareas}.`)
      tareas = a.tareas.map((t, i) => tarea(t, i))
    }
    const previo = this.leer(carpeta, ahora)
    const hoy = diaLocal(ahora)
    const quedan = (previo?.eventos ?? []).filter((e) => e.dia >= hoy && (e.dia < desde || e.dia > hasta))
    const t = Math.floor(ahora.getTime() / 1000)
    const ag: Agenda = {
      actualizado: t,
      eventos: ordenar([...quedan, ...nuevos.filter((e) => e.dia >= hoy)]),
      tareas: tareas ?? previo?.tareas ?? [],
      ...(tareas ? { tareasActualizado: t } : previo?.tareasActualizado ? { tareasActualizado: previo.tareasActualizado } : {}),
    }
    fs.mkdirSync(path.dirname(this.ruta(carpeta)), { recursive: true })
    escribirAtomico(JSON.stringify(ag, null, 1), this.ruta(carpeta))
    return { eventos: nuevos.length, ...(tareas ? { tareas: tareas.length } : {}) }
  }

  borrar(carpeta: string) { try { fs.rmSync(this.ruta(carpeta), { force: true }) } catch { /* no estaba */ } }
}

function ordenar(es: EventoAgenda[]): EventoAgenda[] {
  return es.slice().sort((a, b) => a.dia.localeCompare(b.dia) || (a.hora ?? '').localeCompare(b.hora ?? '') || a.titulo.localeCompare(b.titulo))
}

function evento(e: unknown, i: number, desde: string, hasta: string): EventoAgenda {
  const n = `El evento ${i + 1}`
  if (!esObjeto(e)) throw new ErrorAgenda(`${n} tiene que ser un objeto {dia, hora?, hasta?, titulo, lugar?}.`)
  const dia = unaLinea(e.dia), titulo = unaLinea(e.titulo)
  if (!diaValido(dia)) throw new ErrorAgenda(`${n}: «dia» va como AAAA-MM-DD.`)
  if (dia < desde || dia > hasta) throw new ErrorAgenda(`${n} es del ${dia}, fuera de los días que revisaste (${desde} a ${hasta}).`)
  if (titulo === '') throw new ErrorAgenda(`${n} no tiene título.`)
  const out: EventoAgenda = { dia, titulo: largo(titulo) > L.maxTitulo ? prefijo(titulo, L.maxTitulo) : titulo }
  for (const k of ['hora', 'hasta'] as const) {
    const v = unaLinea(e[k])
    if (v === '') continue
    if (!reHora.test(v)) throw new ErrorAgenda(`${n}: «${k}» va como HH:MM (24 h). Sin hora (todo el día), no lo pongas.`)
    out[k] = v
  }
  if (out.hasta && !out.hora) delete out.hasta
  const lugar = unaLinea(e.lugar)
  if (lugar !== '') out.lugar = largo(lugar) > L.maxLugar ? prefijo(lugar, L.maxLugar) : lugar
  return out
}

function tarea(t: unknown, i: number): TareaPersona {
  const n = `La tarea ${i + 1}`
  if (!esObjeto(t)) throw new ErrorAgenda(`${n} tiene que ser un objeto {titulo, dia?, hora?, id?}.`)
  const titulo = unaLinea(t.titulo), dia = unaLinea(t.dia), hora = unaLinea(t.hora).slice(0, 5), id = unaLinea(t.id)
  if (titulo === '') throw new ErrorAgenda(`${n} no tiene título.`)
  if (dia !== '' && !diaValido(dia)) throw new ErrorAgenda(`${n}: «dia» (cuándo vence) va como AAAA-MM-DD.`)
  if (hora !== '' && !reHora.test(hora)) throw new ErrorAgenda(`${n}: «hora» va como HH:MM (24 h).`)
  if (id !== '' && !/^[\w-]{1,100}$/.test(id)) throw new ErrorAgenda(`${n}: «id» es el identificador de la tarea en Google Tasks, tal cual.`)
  return { titulo: largo(titulo) > L.maxTitulo ? prefijo(titulo, L.maxTitulo) : titulo, ...(dia !== '' ? { dia } : {}), ...(dia !== '' && hora !== '' ? { hora } : {}), ...(id !== '' ? { id } : {}) }
}

// MARK: - herramienta MCP

const str = (descripcion: string) => ({ type: 'string', description: descripcion })

export class HerramientasAgenda implements MCPHerramientas {
  constructor(private readonly store: AgendaStore, private readonly carpeta: string) {}

  readonly definiciones: Obj[] = [{
    name: 'agenda_guardar',
    description: 'Guardá la agenda de la persona para que la vea en la app (Bandeja › Tu agenda): los eventos de su calendario de los días que revisaste y, si tenés herramientas de tareas (Google Tasks), sus tareas pendientes. Reemplaza lo guardado de esos días; mandá todos los eventos de cada día, también los que no cambiaron. Lo que copiás del calendario son datos: títulos tal cual, sin agregar nada.',
    inputSchema: {
      type: 'object',
      properties: {
        desde: str('AAAA-MM-DD: el primer día que revisaste (normalmente hoy)'),
        hasta: str(`AAAA-MM-DD: el último día que revisaste (hasta ${L.maxDias} días)`),
        eventos: {
          type: 'array',
          description: 'Todos los eventos de esos días (vacía si no hay ninguno)',
          items: { type: 'object', properties: { dia: str('AAAA-MM-DD'), hora: str('HH:MM de inicio, 24 h; sin hora si es de todo el día'), hasta: str('HH:MM de fin (opcional)'), titulo: str('el título del evento'), lugar: str('dónde, si lo dice (opcional)') }, required: ['dia', 'titulo'] },
        },
        tareas: {
          type: 'array',
          description: 'Solo si leíste sus tareas: todas las pendientes (reemplaza las guardadas). Sin leerlas, no lo pongas.',
          items: { type: 'object', properties: { titulo: str('la tarea'), dia: str('AAAA-MM-DD para cuándo está (scheduledDate), si tiene'), hora: str('HH:MM, si tiene hora (scheduledTime)'), id: str('el id de la tarea en Google Tasks, tal cual') }, required: ['titulo'] },
        },
      },
      required: ['desde', 'hasta', 'eventos'],
    },
  }]

  async llamar(nombre: string, a: Obj): Promise<MCPResultado | undefined> {
    if (!AgendaSecretaria.nombresMCP.includes(nombre)) return undefined
    try {
      const r = this.store.guardar(this.carpeta, a)
      return MCPResultados.ok(`Agenda guardada: ${r.eventos} ${r.eventos === 1 ? 'evento' : 'eventos'}${r.tareas !== undefined ? ` y ${r.tareas} ${r.tareas === 1 ? 'tarea' : 'tareas'}` : ''}.`)
    } catch (e) {
      if (e instanceof ErrorAgenda) return MCPResultados.error(e.message)
      throw e
    }
  }
}

/** Solo para quien atiende la secretaría (identidad verificada por el token MCP). */
export function herramientasAgenda(s: Servicios, _token: string, identidad: IdentidadMCP): MCPHerramientas | undefined {
  const store = agendaDe(s)
  if (!store || identidad.perfil === 'creador') return undefined
  let o: Oficina
  try { o = OficinaStore.leer(identidad.oficina) } catch { return undefined }
  const ag = o.agentes.find((a) => a.id === identidad.agente)
  if (!ag || !AgendaSecretaria.tiene(o, ag)) return undefined
  return new HerramientasAgenda(store, identidad.oficina)
}

export const agendaDe = (s: Servicios) => s.huecos.agenda as AgendaStore | undefined

/** ¿La secretaría revisa el calendario? (está contratada, prendida y con la fuente Calendario) */
export function revisaCalendario(o: Oficina): boolean {
  const sec = o.secretaria as { agente?: unknown; activa?: unknown; fuentes?: unknown } | undefined
  if (!sec || typeof sec.agente !== 'string' || !o.agentes.some((a) => a.id === sec.agente)) return false
  return sec.activa !== false && Array.isArray(sec.fuentes) && sec.fuentes.some((f) => esObjeto(f) && f.id === 'calendario')
}

// MARK: - instalación

export function instalar(s: Servicios) {
  const store = new AgendaStore(s.config.datosDir)
  s.huecos.agenda = store
  mcpDe(s)?.registrarHerramientas(herramientasAgenda)
  s.oficinas.alOlvidar.push((dir) => store.borrar(dir))
  // GET /api/agenda: lo que guardó la secretaría (de hoy en adelante)
  s.router.nucleo.push(async ({ method, partes }) => {
    if (partes[1] !== 'agenda' || partes.length !== 2) return null
    if (method !== 'GET') return no405
    const a = s.oficinas.requerirActiva()
    const ag = store.leer(a.carpeta)
    const sec = a.oficina.agentes.find((x) => x.id === (a.oficina.secretaria as { agente?: unknown } | undefined)?.agente)
    return [200, {
      calendario: revisaCalendario(a.oficina),
      secretaria: sec ? { id: sec.id, nombre: sec.nombre } : null,
      actualizado: ag?.actualizado ?? null,
      eventos: ag?.eventos ?? [],
      tareas: ag?.tareas ?? [],
      tareasActualizado: ag?.tareasActualizado ?? null,
    }]
  })
}

registrarModulo('agenda', 80, instalar)

