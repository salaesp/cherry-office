// Modelo de flujos y reglas de `oficina.json` (ModeloFlujos.swift: PasoFlujo, FlujoDef, Regla, LecturaAPI, ValidarFlujos,
// ValidarReglas). Todas las claves son opcionales menos las obligatorias de cada tipo: una oficina vieja abre igual.
// Lo reutilizan el motor, las rutas de flujos, el Creador y Gobierno.
import crypto from 'node:crypto'
import { ErrorAPI } from './errores.js'
import { esObjeto, type Obj } from './json.js'
import type { Oficina } from './oficina.js'
import { Slug, Validar, largo } from './validar.js'

// MARK: - tipos

/** Un paso de un flujo. `quien` es un id de agente o `"persona"`. Una condición (`tipo: "condicion"`, issue #42) no la hace
 *  nadie: un modelo rápido lee lo que entregó el paso anterior y elige una de sus `respuestas`; `nombre` es la pregunta,
 *  `consigna` (opcional) el criterio, y `quien` y `entrega` van vacíos. */
export type PasoFlujo = {
  id: string
  tipo?: 'condicion'
  respuestas?: RespuestaCondicion[]
  nombre: string
  quien: string
  consigna?: string
  recibe?: string
  /** undefined = el paso inmediato anterior. Si viene, ids de pasos ANTERIORES del mismo flujo. */
  recibeDe?: string[]
  entrega: string
  aprobacion: boolean
  /** Bloqueo si el paso espera más que esto (días). */
  plazoDias?: number
  /** El paso arranca X días después de terminado el anterior. */
  esperaDias?: number
}

export type FlujoDef = {
  id: string
  nombre: string
  descripcion?: string
  pasos: PasoFlujo[]
  activo: boolean
  creado?: string
  origen?: string
  /** Id de otro flujo: al terminar una corrida de este (último paso aprobado), arranca una corrida de ese con la última
   *  entrega como contexto. Se lee de la oficina al momento de arrancar, así que los cambios de ese flujo valen para los dos usos. */
  siguiente?: string
  /** Frases con las que la persona nombra el flujo en una charla («presupuesto», «cotización»): si su mensaje usa una, la
   *  secretaría (o cualquier agente) lo puede arrancar sin pedir ok (charla-flujos.ts). */
  disparadores?: string[]
  /** Lo que necesita para arrancar (`obligatorio`: sin eso no arranca y el agente lo tiene que preguntar). */
  datos?: DatoFlujo[]
  /** Lo que lo arranca solo cuando pasa algo (issue #43): llega un mail, un mensaje en un chat de WhatsApp o un aviso de
   *  otro sistema a su dirección. Lo que llegó es el contexto de la corrida (texto de terceros). Ver flujos-eventos.ts. */
  evento?: EventoFlujo
}

/** `mail`: lo vigila la secretaría en sus revisiones de mails (`de` y/o `asunto`, en palabras). `whatsapp`: los mensajes
 *  nuevos de otros en el chat `chat` (uno elegido en Ajustes › Conectores › WhatsApp), opcionalmente solo los que dicen `contiene`.
 *  `url`: un POST a /api/eventos/<token>. `maxPorHora`: cuántas corridas puede arrancar en una hora (5 si no se dice). */
export type EventoFlujo =
  | { tipo: 'mail'; de?: string; asunto?: string; maxPorHora?: number }
  | { tipo: 'whatsapp'; chat: string; contiene?: string; maxPorHora?: number }
  | { tipo: 'url'; token: string; maxPorHora?: number }

export const nuevoTokenEvento = () => crypto.randomBytes(16).toString('hex')

export type DatoFlujo = { nombre: string; obligatorio?: boolean }

/** Una respuesta de una condición: sigue con el paso `paso` (posterior a la condición) o termina la corrida (`fin`):
 *  `avisar` manda un aviso (con `aviso` o uno armado con la pregunta y la respuesta) y `terminar`, sin avisar. Una rama no
 *  se vuelve a juntar: corre desde su paso hasta donde empieza la rama de otra respuesta (o hasta el final). */
export type RespuestaCondicion = { texto: string; paso?: string; fin?: 'avisar' | 'terminar'; aviso?: string }

export const esCondicion = (p: Pick<PasoFlujo, 'tipo'>): boolean => p.tipo === 'condicion'

/** Un paso que hace un agente que ya no está en la oficina (ni la persona ni una condición). */
export const pasoSinAgente = (p: PasoFlujo, o: Oficina): boolean => !esCondicion(p) && p.quien !== 'persona' && !o.agentes.some((a) => a.id === p.quien)

export type Regla = { id: string; texto: string; origen?: string }

// MARK: - decodificación (como Codable: tipos estrictos, ausente o null = nil)

class ErrorFormato extends Error {}
const falla = (): never => { throw new ErrorFormato() }

const str = (v: unknown): string => (typeof v === 'string' ? v : falla())
const optStr = (v: unknown): string | undefined => (v === undefined || v === null ? undefined : str(v))
const optInt = (v: unknown): number | undefined => (v === undefined || v === null ? undefined : Number.isInteger(v) ? (v as number) : falla())
const optStrs = (v: unknown): string[] | undefined => (v === undefined || v === null ? undefined : Array.isArray(v) ? v.map(str) : falla())
const obj = (v: unknown): Obj => (esObjeto(v) ? v : falla())

function sinUndefined<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]
  return o
}

export function decodificarPaso(v: unknown): PasoFlujo {
  const o = obj(v)
  const cond = o.tipo === 'condicion'
  if (o.tipo !== undefined && o.tipo !== null && !cond) falla()
  return sinUndefined({
    id: str(o.id), ...(cond ? { tipo: 'condicion' as const, respuestas: Array.isArray(o.respuestas) ? o.respuestas.map(decodificarRespuesta) : falla() } : {}),
    nombre: str(o.nombre), quien: cond && (o.quien === undefined || o.quien === null) ? '' : str(o.quien), consigna: optStr(o.consigna), recibe: optStr(o.recibe),
    recibeDe: optStrs(o.recibeDe), entrega: cond && (o.entrega === undefined || o.entrega === null) ? '' : str(o.entrega),
    aprobacion: o.aprobacion === undefined || o.aprobacion === null ? false : typeof o.aprobacion === 'boolean' ? o.aprobacion : falla(),
    plazoDias: optInt(o.plazoDias), esperaDias: optInt(o.esperaDias),
  })
}

/** JSON (ya parseado) → FlujoDef. Lanza Error si no respeta los tipos. */
export function decodificarFlujo(v: unknown): FlujoDef {
  const o = obj(v)
  const pasos = o.pasos === undefined || o.pasos === null ? [] : Array.isArray(o.pasos) ? o.pasos.map(decodificarPaso) : falla()
  return sinUndefined({
    id: str(o.id), nombre: str(o.nombre), descripcion: optStr(o.descripcion), pasos,
    activo: o.activo === undefined || o.activo === null ? true : typeof o.activo === 'boolean' ? o.activo : falla(),
    creado: optStr(o.creado), origen: optStr(o.origen), siguiente: optStr(o.siguiente),
    disparadores: optStrs(o.disparadores), datos: o.datos === undefined || o.datos === null ? undefined : Array.isArray(o.datos) ? o.datos.map(decodificarDato) : falla(),
    evento: o.evento === undefined || o.evento === null ? undefined : decodificarEvento(o.evento),
  })
}

function decodificarEvento(v: unknown): EventoFlujo {
  const o = obj(v)
  const maxPorHora = optInt(o.maxPorHora)
  if (o.tipo === 'mail') return sinUndefined({ tipo: 'mail' as const, de: optStr(o.de), asunto: optStr(o.asunto), maxPorHora })
  if (o.tipo === 'whatsapp') return sinUndefined({ tipo: 'whatsapp' as const, chat: str(o.chat), contiene: optStr(o.contiene), maxPorHora })
  if (o.tipo === 'url') return sinUndefined({ tipo: 'url' as const, token: str(o.token), maxPorHora })
  return falla()
}

function decodificarRespuesta(v: unknown): RespuestaCondicion {
  const o = obj(v)
  const fin = o.fin === undefined || o.fin === null ? undefined : o.fin === 'avisar' || o.fin === 'terminar' ? o.fin : falla()
  return sinUndefined({ texto: str(o.texto), paso: optStr(o.paso), fin, aviso: optStr(o.aviso) })
}

function decodificarDato(v: unknown): DatoFlujo {
  const o = obj(v)
  return sinUndefined({
    nombre: str(o.nombre),
    obligatorio: o.obligatorio === undefined || o.obligatorio === null ? undefined : typeof o.obligatorio === 'boolean' ? o.obligatorio : falla(),
  })
}

export function decodificarRegla(v: unknown): Regla {
  const o = obj(v)
  return sinUndefined({ id: str(o.id), texto: str(o.texto), origen: optStr(o.origen) })
}

/** Copia como diccionario JSON (sin opcionales ausentes): lo que devuelve la API. */
export const aDiccionario = <T>(v: T): Obj => JSON.parse(JSON.stringify(v)) as Obj
export const pasoJSON = (p: PasoFlujo): Obj => aDiccionario(p)
export const flujoJSON = (f: FlujoDef): Obj => aDiccionario(f)
export const reglaJSON = (r: Regla): Obj => aDiccionario(r)

// MARK: - lectura del diccionario de la API

export const LecturaAPI = {
  texto(v: unknown, campo: string, max: number, obligatorio = false): string | undefined {
    return Validar.texto(v, campo, max, obligatorio)
  },

  entero(v: unknown, campo: string): number | undefined {
    if (v === undefined || v === null) return undefined
    if (typeof v !== 'number' || !Number.isInteger(v)) throw new ErrorAPI(400, `«${campo}» tiene que ser un número entero.`)
    return v
  },

  bool(v: unknown, campo: string): boolean | undefined {
    if (v === undefined || v === null) return undefined
    if (typeof v !== 'boolean') throw new ErrorAPI(400, `«${campo}» tiene que ser verdadero o falso.`)
    return v
  },

  lista(v: unknown, campo: string): string[] | undefined {
    if (v === undefined || v === null) return undefined
    if (!Array.isArray(v)) throw new ErrorAPI(400, `«${campo}» tiene que ser una lista de textos.`)
    const out: string[] = []
    for (const x of v) {
      if (typeof x !== 'string') throw new ErrorAPI(400, `«${campo}» tiene que ser una lista de textos.`)
      const t = x.trim()
      if (t !== '') out.push(t)
    }
    return out
  },
}

/** `numero` (1-based) arma el id por defecto (`p1`, `p2`…); `idsUsados` evita choques con ids explícitos. */
export function pasoDesde(d: Obj, numero: number, idsUsados: Set<string>): PasoFlujo {
  const idPedido = LecturaAPI.texto(d.id, 'id del paso', 41)
  if (idPedido !== undefined && !Slug.valido(idPedido)) throw new ErrorAPI(400, `El id del paso «${idPedido}» tiene que ser minúsculas, números y guiones.`)
  const id = idPedido ?? Slug.unico(`p${numero}`, idsUsados, `p${numero}`)
  if (d.tipo !== undefined && d.tipo !== null && d.tipo !== 'condicion') throw new ErrorAPI(400, '«tipo» de un paso solo puede ser "condicion".')
  if (d.tipo === 'condicion') {
    return sinUndefined({
      id, tipo: 'condicion' as const,
      nombre: LecturaAPI.texto(d.nombre ?? d.pregunta, 'pregunta de la condición', ValidarFlujos.maxNombre, true)!,
      quien: '', entrega: '', aprobacion: false,
      consigna: LecturaAPI.texto(d.consigna, 'criterio de la condición', ValidarFlujos.maxConsigna),
      recibeDe: LecturaAPI.lista(d.recibeDe, 'recibeDe'),
      respuestas: respuestasDesde(d.respuestas),
    })
  }
  const nombre = LecturaAPI.texto(d.nombre, 'nombre del paso', ValidarFlujos.maxNombre, true)!
  const quien = LecturaAPI.texto(d.quien, 'quien', 41, true)!
  const entrega = LecturaAPI.texto(d.entrega, 'entrega', ValidarFlujos.maxCorto, true)!
  return sinUndefined({
    id, nombre, quien,
    consigna: LecturaAPI.texto(d.consigna, 'consigna', ValidarFlujos.maxConsigna),
    recibe: LecturaAPI.texto(d.recibe, 'recibe', ValidarFlujos.maxCorto),
    recibeDe: LecturaAPI.lista(d.recibeDe, 'recibeDe'),
    entrega,
    aprobacion: LecturaAPI.bool(d.aprobacion, 'aprobacion') ?? false,
    plazoDias: LecturaAPI.entero(d.plazoDias, 'plazoDias'),
    esperaDias: LecturaAPI.entero(d.esperaDias, 'esperaDias'),
  })
}

/** Las respuestas de una condición desde la API: `{texto, paso?, fin?, aviso?}` (la validación de fondo, en validarFlujo). */
function respuestasDesde(v: unknown): RespuestaCondicion[] {
  if (!Array.isArray(v)) throw new ErrorAPI(400, 'Una condición necesita sus respuestas (una lista).')
  return v.map((x) => {
    if (!esObjeto(x)) throw new ErrorAPI(400, 'Cada respuesta de una condición tiene que ser un objeto.')
    const fin = x.fin === undefined || x.fin === null ? undefined : x.fin
    if (fin !== undefined && fin !== 'avisar' && fin !== 'terminar') throw new ErrorAPI(400, '«fin» de una respuesta tiene que ser "avisar" o "terminar".')
    return sinUndefined({
      texto: LecturaAPI.texto(x.texto, 'texto de la respuesta', ValidarFlujos.maxRespuesta, true)!,
      paso: LecturaAPI.texto(x.paso, 'paso de la respuesta', 41),
      fin: fin as RespuestaCondicion['fin'],
      aviso: LecturaAPI.texto(x.aviso, 'aviso de la respuesta', ValidarFlujos.maxAviso),
    })
  })
}

/** Arma y valida un flujo desde el JSON de la API. Sin `id`, lo arma del nombre (único respecto de `idsUsados`). */
export function flujoDesde(d: Obj, idsUsados: Set<string>): FlujoDef {
  const nombre = LecturaAPI.texto(d.nombre, 'nombre', ValidarFlujos.maxNombre, true)!
  const idPedido = LecturaAPI.texto(d.id, 'id', 41)
  let id: string
  if (idPedido !== undefined) {
    if (!Slug.valido(idPedido)) throw new ErrorAPI(400, 'El id del flujo tiene que ser minúsculas, números y guiones (hasta 41 caracteres).')
    if (idsUsados.has(idPedido)) throw new ErrorAPI(409, 'Ya hay un flujo con ese id.')
    id = idPedido
  } else {
    id = Slug.unico(Slug.de(nombre), idsUsados, 'flujo')
  }
  const crudos = d.pasos
  if (!Array.isArray(crudos) || crudos.length === 0) throw new ErrorAPI(400, 'El flujo necesita al menos un paso.')
  if (crudos.length > ValidarFlujos.maxPasos) throw new ErrorAPI(400, `Un flujo tiene como máximo ${ValidarFlujos.maxPasos} pasos.`)
  const explicitos = new Set<string>()
  for (const x of crudos) if (esObjeto(x) && typeof x.id === 'string') explicitos.add(x.id)
  const pasos: PasoFlujo[] = []
  crudos.forEach((x, i) => {
    if (!esObjeto(x)) throw new ErrorAPI(400, 'Cada paso del flujo tiene que ser un objeto.')
    pasos.push(pasoDesde(x, i + 1, new Set([...explicitos, ...pasos.map((p) => p.id)])))
  })
  const f: FlujoDef = sinUndefined({
    id, nombre,
    descripcion: LecturaAPI.texto(d.descripcion, 'descripcion', ValidarFlujos.maxCorto),
    pasos,
    activo: LecturaAPI.bool(d.activo, 'activo') ?? true,
    creado: LecturaAPI.texto(d.creado, 'creado', 40),
    origen: LecturaAPI.texto(d.origen, 'origen', 600),
    siguiente: LecturaAPI.texto(d.siguiente, 'siguiente', 41),
    disparadores: listaVacia(LecturaAPI.lista(d.disparadores, 'disparadores')),
    datos: listaVacia(datosDesde(d.datos)),
    evento: eventoDesde(d.evento),
  })
  ValidarFlujos.validarFlujo(f)
  return f
}

/** `evento` desde la API (`null` o ausente = no tiene). Una dirección (`url`) sin `token` estrena uno. */
function eventoDesde(v: unknown): EventoFlujo | undefined {
  if (v === undefined || v === null) return undefined
  if (!esObjeto(v)) throw new ErrorAPI(400, '«evento» tiene que ser un objeto.')
  const max = LecturaAPI.entero(v.maxPorHora, 'maxPorHora')
  const t = (x: unknown, campo: string, n: number) => LecturaAPI.texto(x, campo, n)
  if (v.tipo === 'mail') return sinUndefined({ tipo: 'mail' as const, de: t(v.de, 'de', ValidarFlujos.maxFiltro), asunto: t(v.asunto, 'asunto', ValidarFlujos.maxFiltro), maxPorHora: max })
  if (v.tipo === 'whatsapp') return sinUndefined({ tipo: 'whatsapp' as const, chat: LecturaAPI.texto(v.chat, 'chat', 120, true)!, contiene: t(v.contiene, 'contiene', ValidarFlujos.maxFiltro), maxPorHora: max })
  if (v.tipo === 'url') return sinUndefined({ tipo: 'url' as const, token: LecturaAPI.texto(v.token, 'token', 64) ?? nuevoTokenEvento(), maxPorHora: max })
  throw new ErrorAPI(400, '«evento.tipo» tiene que ser "mail", "whatsapp" o "url".')
}

const listaVacia = <T>(l: T[] | undefined): T[] | undefined => (l === undefined || l.length === 0 ? undefined : l)

/** `datos` desde la API: lista de `{nombre, obligatorio?}` (o de textos: «cliente*» es obligatorio). */
function datosDesde(v: unknown): DatoFlujo[] | undefined {
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v)) throw new ErrorAPI(400, '«datos» tiene que ser una lista.')
  const out: DatoFlujo[] = []
  for (const x of v) {
    let nombre: string, obligatorio = false
    if (typeof x === 'string') { nombre = x.trim(); if (nombre.endsWith('*')) { obligatorio = true; nombre = nombre.slice(0, -1).trim() } }
    else if (esObjeto(x) && typeof x.nombre === 'string') { nombre = x.nombre.trim(); obligatorio = x.obligatorio === true }
    else throw new ErrorAPI(400, 'Cada dato del flujo tiene que tener un nombre.')
    if (nombre !== '') out.push(obligatorio ? { nombre, obligatorio } : { nombre })
  }
  return out
}

export function reglaDesde(d: Obj, idsUsados: Set<string>): Regla {
  const texto = LecturaAPI.texto(d.texto, 'texto', ValidarReglas.maxTexto, true)!
  const idPedido = LecturaAPI.texto(d.id, 'id', 41)
  let id: string
  if (idPedido !== undefined) {
    if (!Slug.valido(idPedido)) throw new ErrorAPI(400, 'El id de la regla tiene que ser minúsculas, números y guiones (hasta 41 caracteres).')
    if (idsUsados.has(idPedido)) throw new ErrorAPI(409, 'Ya hay una regla con ese id.')
    id = idPedido
  } else {
    id = Slug.unico(Slug.de(texto), idsUsados, 'regla')
  }
  return sinUndefined({ id, texto, origen: LecturaAPI.texto(d.origen, 'origen', ValidarReglas.maxTexto) })
}

// MARK: - validación

export const ValidarFlujos = {
  maxFlujos: 30,
  maxPasos: 20,
  maxNombre: 80,
  maxConsigna: 4000,
  /** `recibe`, `entrega` y `descripcion`. */
  maxCorto: 600,
  maxDisparadores: 12,
  maxDatos: 12,
  /** Una frase que nombra el flujo o el nombre de un dato. */
  maxFrase: 60,
  /** Respuestas de una condición: entre 2 y 4, de hasta 40 caracteres; el aviso de «avisar y terminar», hasta 200. */
  minRespuestas: 2,
  maxRespuestas: 4,
  maxRespuesta: 40,
  maxAviso: 200,
  /** Un filtro de un evento (de quién, qué asunto, qué dice). */
  maxFiltro: 120,
  /** Corridas que puede arrancar un evento por hora: por defecto y tope. */
  porHoraEvento: 5,
  maxPorHoraEvento: 30,

  /** Un flujo suelto: topes, ids slug únicos, `quien` bien formado y `recibeDe` solo hacia pasos anteriores.
   *  Que el agente de un paso no exista NO es error: la oficina tiene que seguir abriendo después de despedir a alguien. */
  validarFlujo(f: FlujoDef) {
    if (!Slug.valido(f.id)) throw new ErrorAPI(400, `Flujo con id inválido: ${f.id}.`)
    const n = f.nombre.trim()
    if (n === '' || largo(n) > this.maxNombre) throw new ErrorAPI(400, `El flujo ${f.id} necesita un nombre (hasta ${this.maxNombre} caracteres).`)
    if (f.descripcion !== undefined && largo(f.descripcion) > this.maxCorto) {
      throw new ErrorAPI(400, `La descripción del flujo ${f.id} es demasiado larga (máximo ${this.maxCorto} caracteres).`)
    }
    if (f.pasos.length < 1 || f.pasos.length > this.maxPasos) throw new ErrorAPI(400, `El flujo ${f.id} tiene que tener entre 1 y ${this.maxPasos} pasos.`)
    if (f.siguiente !== undefined) {
      if (!Slug.valido(f.siguiente)) throw new ErrorAPI(400, `El flujo ${f.id} sigue con un flujo de id inválido: ${f.siguiente}.`)
      if (f.siguiente === f.id) throw new ErrorAPI(400, `El flujo ${f.id} no puede seguir con él mismo.`)
    }
    if ((f.disparadores?.length ?? 0) > this.maxDisparadores) throw new ErrorAPI(400, `El flujo ${f.id} tiene más de ${this.maxDisparadores} frases que lo nombran.`)
    for (const d of f.disparadores ?? []) {
      if (d.trim() === '' || largo(d) > this.maxFrase) throw new ErrorAPI(400, `Las frases que nombran el flujo ${f.id} tienen que tener entre 1 y ${this.maxFrase} caracteres.`)
    }
    if ((f.datos?.length ?? 0) > this.maxDatos) throw new ErrorAPI(400, `El flujo ${f.id} pide más de ${this.maxDatos} datos para arrancar.`)
    const nombresDatos = new Set<string>()
    for (const d of f.datos ?? []) {
      const n = d.nombre.trim()
      if (n === '' || largo(n) > this.maxFrase) throw new ErrorAPI(400, `Los datos del flujo ${f.id} tienen que tener un nombre de hasta ${this.maxFrase} caracteres.`)
      if (nombresDatos.has(n.toLowerCase())) throw new ErrorAPI(400, `El flujo ${f.id} pide dos veces el dato «${n}».`)
      nombresDatos.add(n.toLowerCase())
    }
    const anteriores = new Set<string>()
    for (const p of f.pasos) {
      const donde = `paso ${p.id} del flujo ${f.id}`
      if (!Slug.valido(p.id)) throw new ErrorAPI(400, `Paso con id inválido en el flujo ${f.id}: ${p.id}.`)
      if (anteriores.has(p.id)) throw new ErrorAPI(400, `Paso repetido en el flujo ${f.id}: ${p.id}.`)
      const pn = p.nombre.trim()
      if (pn === '' || largo(pn) > this.maxNombre) throw new ErrorAPI(400, `El ${donde} necesita un nombre (hasta ${this.maxNombre} caracteres).`)
      if (esCondicion(p)) this.validarCondicion(f, p, donde)
      else if (!(p.quien === 'persona' || Slug.valido(p.quien))) throw new ErrorAPI(400, `El ${donde} tiene un «quien» inválido: ${p.quien}.`)
      if (p.consigna !== undefined && largo(p.consigna) > this.maxConsigna) throw new ErrorAPI(400, `La consigna del ${donde} es demasiado larga (máximo ${this.maxConsigna} caracteres).`)
      if (p.recibe !== undefined && largo(p.recibe) > this.maxCorto) throw new ErrorAPI(400, `«recibe» del ${donde} es demasiado largo (máximo ${this.maxCorto} caracteres).`)
      if (!esCondicion(p) && p.respuestas !== undefined) throw new ErrorAPI(400, `El ${donde} tiene respuestas pero no es una condición.`)
      if (largo(p.entrega) > this.maxCorto) throw new ErrorAPI(400, `«entrega» del ${donde} es demasiado largo (máximo ${this.maxCorto} caracteres).`)
      if (p.plazoDias !== undefined && !(p.plazoDias >= 1 && p.plazoDias <= 60)) throw new ErrorAPI(400, `«plazoDias» del ${donde} tiene que estar entre 1 y 60.`)
      if (p.esperaDias !== undefined && !(p.esperaDias >= 1 && p.esperaDias <= 90)) throw new ErrorAPI(400, `«esperaDias» del ${donde} tiene que estar entre 1 y 90.`)
      for (const r of p.recibeDe ?? []) {
        if (!anteriores.has(r)) throw new ErrorAPI(400, `El ${donde} recibe de «${r}», que no es un paso anterior.`)
        if (f.pasos.some((x) => x.id === r && esCondicion(x))) throw new ErrorAPI(400, `El ${donde} recibe de «${r}», que es una condición: no entrega nada.`)
      }
      anteriores.add(p.id)
    }
    this.validarRamas(f)
    if (f.evento) this.validarEvento(f, f.evento)
  },

  validarEvento(f: FlujoDef, e: EventoFlujo) {
    const d = `El flujo ${f.id}`
    if (e.maxPorHora !== undefined && !(e.maxPorHora >= 1 && e.maxPorHora <= this.maxPorHoraEvento)) throw new ErrorAPI(400, `«maxPorHora» de ${d} tiene que estar entre 1 y ${this.maxPorHoraEvento}.`)
    const corto = (x: string | undefined, campo: string) => {
      if (x !== undefined && (x.trim() === '' || largo(x) > this.maxFiltro)) throw new ErrorAPI(400, `«${campo}» de ${d} tiene que tener entre 1 y ${this.maxFiltro} caracteres.`)
    }
    if (e.tipo === 'mail') {
      corto(e.de, 'de'); corto(e.asunto, 'asunto')
      if (e.de === undefined && e.asunto === undefined) throw new ErrorAPI(400, `${d} arranca con un mail: decí de quién o qué asunto (si no, arrancaría con cada mail).`)
    } else if (e.tipo === 'whatsapp') {
      corto(e.contiene, 'contiene')
      if (!/^[^\s]{3,120}$/.test(e.chat)) throw new ErrorAPI(400, `${d} arranca con un chat de WhatsApp que no es válido.`)
    } else if (!/^[a-f0-9]{32}$/.test(e.token)) throw new ErrorAPI(400, `La dirección de ${d} no es válida.`)
  },

  /** Lo propio de una condición: sin aprobación ni plazos, y de 2 a 4 respuestas distintas, cada una con un paso posterior
   *  o un fin. Que las ramas no se crucen lo mira `validarRamas`. */
  validarCondicion(f: FlujoDef, p: PasoFlujo, donde: string) {
    const d = `La condición «${p.nombre}» del flujo ${f.id}`
    if (p.aprobacion || p.plazoDias !== undefined || p.esperaDias !== undefined) throw new ErrorAPI(400, `${d} no lleva aprobación, plazo ni espera.`)
    if (p.quien !== '' || p.entrega !== '' || p.recibe !== undefined) throw new ErrorAPI(400, `${d} no la hace nadie ni entrega nada (sin «quien», «entrega» ni «recibe»).`)
    const rs = p.respuestas ?? []
    if (rs.length < this.minRespuestas || rs.length > this.maxRespuestas) throw new ErrorAPI(400, `${d} tiene que tener entre ${this.minRespuestas} y ${this.maxRespuestas} respuestas.`)
    const textos = new Set<string>()
    const i = f.pasos.indexOf(p)
    for (const r of rs) {
      const t = r.texto.trim()
      if (t === '' || largo(t) > this.maxRespuesta) throw new ErrorAPI(400, `Las respuestas de ${donde} tienen que tener entre 1 y ${this.maxRespuesta} caracteres.`)
      if (textos.has(t.toLowerCase())) throw new ErrorAPI(400, `${d} tiene dos veces la respuesta «${t}».`)
      textos.add(t.toLowerCase())
      if ((r.paso === undefined) === (r.fin === undefined)) throw new ErrorAPI(400, `La respuesta «${t}» de ${donde} tiene que seguir con un paso o terminar (una de las dos).`)
      if (r.paso !== undefined) {
        const j = f.pasos.findIndex((x) => x.id === r.paso)
        if (j <= i) throw new ErrorAPI(400, `La respuesta «${t}» de ${donde} tiene que seguir con un paso posterior a la condición.`)
      }
      if (r.aviso !== undefined && (r.fin !== 'avisar' || largo(r.aviso) > this.maxAviso)) throw new ErrorAPI(400, `El aviso de la respuesta «${t}» de ${donde} va solo con «avisar y terminar» (hasta ${this.maxAviso} caracteres).`)
    }
  },

  /** Las ramas no se cruzan ni dejan pasos sueltos. Cada condición parte lo que tiene después (hasta el final de la rama donde
   *  está) en tramos: cada respuesta con paso arranca el suyo, que llega hasta donde arranca el de otra. El paso que sigue a la
   *  condición tiene que ser el de alguna respuesta (si no, nunca se haría) y las condiciones de adentro solo pueden apuntar
   *  dentro de su tramo. Si todas las respuestas terminan, después no puede haber pasos en ese tramo. */
  validarRamas(f: FlujoDef) {
    const fin = f.pasos.map(() => f.pasos.length)   // hasta dónde llega el tramo en el que está cada paso
    f.pasos.forEach((p, k) => {
      if (!esCondicion(p)) return
      const limite = fin[k]!
      const destinos = [...new Set((p.respuestas ?? []).filter((r) => r.paso !== undefined).map((r) => f.pasos.findIndex((x) => x.id === r.paso)))].sort((a, b) => a - b)
      const d = `La condición «${p.nombre}» del flujo ${f.id}`
      if (destinos.some((j) => j >= limite)) throw new ErrorAPI(400, `${d} sigue con un paso de otra rama: las ramas no se juntan.`)
      if (destinos.length === 0) {
        if (k + 1 < limite) throw new ErrorAPI(400, `${d} termina en todas sus respuestas, pero después hay pasos que nunca se harían.`)
        return
      }
      if (destinos[0] !== k + 1) throw new ErrorAPI(400, `${d}: ninguna respuesta sigue con el paso que viene justo después («${f.pasos[k + 1]?.nombre ?? ''}»), así que nunca se haría.`)
      destinos.forEach((a, n) => { const b = destinos[n + 1] ?? limite; for (let x = a; x < b; x++) fin[x] = b })
    })
  },

  validar(o: Oficina) {
    const fs = o.flujos ?? []
    if (fs.length > this.maxFlujos) throw new ErrorAPI(400, `Máximo ${this.maxFlujos} flujos.`)
    const ids = new Set<string>()
    for (const f of fs) {
      if (ids.has(f.id)) throw new ErrorAPI(400, `Flujo repetido: ${f.id}.`)
      ids.add(f.id)
      this.validarFlujo(f)
    }
    // `siguiente` hacia un flujo que ya no existe NO es error (la oficina tiene que seguir abriendo): el motor avisa al llegar.
    // Lo que sí no puede haber es un círculo: cada flujo sigue como mucho a uno, así que alcanza con recorrer la cadena.
    const sig = new Map(fs.map((f) => [f.id, f.siguiente]))
    for (const f of fs) {
      const vistos = new Set<string>([f.id])
      for (let s = f.siguiente; s !== undefined; s = sig.get(s)) {
        if (vistos.has(s)) throw new ErrorAPI(400, `Los flujos siguen uno a otro en círculo (${[...vistos, s].join(' → ')}).`)
        vistos.add(s)
      }
    }
  },
}

export const ValidarReglas = {
  maxReglas: 40,
  maxTexto: 600,

  validar(o: Oficina) {
    const rs = o.reglas ?? []
    if (rs.length > this.maxReglas) throw new ErrorAPI(400, `Máximo ${this.maxReglas} reglas.`)
    const ids = new Set<string>()
    for (const r of rs) {
      if (!Slug.valido(r.id) || ids.has(r.id)) throw new ErrorAPI(400, `Regla con id inválido o repetido: ${r.id}.`)
      ids.add(r.id)
      const t = r.texto.trim()
      if (t === '' || largo(t) > this.maxTexto) throw new ErrorAPI(400, `El texto de la regla ${r.id} tiene que tener entre 1 y ${this.maxTexto} caracteres.`)
      if (r.origen !== undefined && largo(r.origen) > this.maxTexto) throw new ErrorAPI(400, `El origen de la regla ${r.id} es demasiado largo.`)
    }
  },
}
