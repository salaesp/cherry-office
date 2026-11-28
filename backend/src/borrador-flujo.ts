// «Proponer pasos» del editor de flujos: la persona cuenta el proceso con sus palabras y Claude (aparte, sin agente ni
// herramientas, como el borrador de un agente en Contratar) arma nombre, frases, datos y pasos con quién hace cada uno.
// `POST /api/flujos/borrador {descripcion}` → `{borrador: FlujoDef}` validado con `flujoDesde`; no guarda nada.
// La aprobación usa lo que ya tienen los pasos: `aprobacion: true` en el paso cuyo resultado la persona quiere revisar
// (la corrida se frena hasta que lo aprueba en la Bandeja); `quien: "persona"` solo si la persona tiene que hacer algo.
import { Borrador } from './agentes.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, type Obj } from './json.js'
import { ValidarFlujos, flujoDesde, flujoJSON } from './modelo-flujos.js'
import type { Oficina } from './oficina.js'
import { largo, plegar, prefijo } from './validar.js'

/** Tope del texto con el que se cuenta el proceso (el campo «Descripción» del flujo guarda hasta 600). */
export const maxDescripcionProceso = 2000

/** Palabras con las que Claude puede nombrar a la persona en `quien`. */
const persona = new Set(['persona', 'vos', 'yo', 'usuario', 'usuaria', 'duenio', 'duena', 'dueno'])

export const BorradorFlujo = {
  /** Valida la descripción y arma el meta-prompt. No ejecuta nada. */
  preparar(oficina: Oficina, descripcion: unknown): [string, string] {
    const desc = (typeof descripcion === 'string' ? descripcion : '').trim()
    if (desc === '') throw new ErrorAPI(400, 'Contá con tus palabras cómo es el proceso.')
    if (largo(desc) > maxDescripcionProceso) throw new ErrorAPI(400, `La descripción es demasiado larga (máximo ${maxDescripcionProceso} caracteres).`)
    return [desc, BorradorFlujo.metaPrompt(oficina, desc)]
  },

  metaPrompt(oficina: Oficina, descripcion: string): string {
    const agentes = oficina.agentes.length === 0 ? '(todavía no hay agentes: todos los pasos los hace la persona)'
      : oficina.agentes.map((a) => `- ${a.nombre} (id: ${a.id}), ${a.rol}`).join('\n')
    const flujos = (oficina.flujos ?? []).map((f) => f.nombre)
    return `Sos quien arma flujos de trabajo para una oficina de agentes de Claude Code. Un flujo pasa un trabajo de un agente a otro, paso por paso, con la aprobación de la persona donde haga falta.

CONTEXTO
- Oficina: ${oficina.nombre}${oficina.duenio === '' ? '' : ` (dueño/a: ${oficina.duenio}, «la persona»)`}
- Agentes de la oficina (solo estos pueden hacer pasos):
${agentes}${flujos.length === 0 ? '' : `\n- Flujos que ya existen (no repitas sus nombres): ${flujos.join(', ')}`}

EL PROCESO, CONTADO POR LA PERSONA
${descripcion}

TU TAREA
Convertí ese proceso en un flujo y devolvé SOLO un objeto JSON válido, sin texto antes ni después, sin bloque de código, con exactamente estas claves:
{
  "nombre": "Nombre corto del flujo",
  "disparadores": ["...", "..."],
  "datos": [{"nombre": "...", "obligatorio": true}],
  "pasos": [
    {"nombre": "...", "quien": "id-del-agente", "consigna": "...", "recibe": "...", "entrega": "...", "aprobacion": false}
  ]
}

REGLAS DE CADA CLAVE
- nombre: hasta 5 palabras, como lo diría la persona (por ejemplo "Presupuesto", "Producción de una clase").
- disparadores: de 1 a 4 palabras o frases cortas (máximo 60 caracteres) con las que la persona pediría este flujo en una charla.
- datos: lo que hace falta saber para arrancar (de 0 a 6, nombres de hasta 4 palabras, en minúsculas). "obligatorio": true si sin eso no se puede empezar.
- pasos: de 1 a 10, en el orden en que se hacen. Cada paso:
  - nombre: hasta 5 palabras, empezando con un verbo ("Juntar los datos", "Calcular costos").
  - quien: el id de UNO de los agentes de la lista, el que mejor encaja por su rol o porque la persona lo nombró. Usá "persona" solo si el paso lo tiene que hacer la persona misma (por ejemplo grabar, firmar o llamar). No inventes agentes.
  - consigna: qué tiene que hacer quien hace el paso, en segunda persona y en una o dos oraciones.
  - recibe: con qué arranca, en pocas palabras.
  - entrega: qué deja listo, en pocas palabras (siempre presente).
  - aprobacion: true si la persona dijo que quiere revisar o aprobar lo que sale de ese paso antes de seguir (la corrida se frena hasta que lo apruebe). No agregues un paso aparte para aprobar: marcá aprobacion en el paso que se aprueba.
- Escribí en el mismo idioma que la persona (español rioplatense por defecto). No inventes datos, cifras ni promesas.

Devolvé únicamente el JSON.`
  },

  /** Extrae y valida el borrador del texto de `result`. undefined si no hay un JSON usable. */
  parsear(texto: string, oficina: Oficina, descripcion: string, usados: Set<string>): Obj | undefined {
    for (const cand of Borrador.candidatos(texto)) {
      let o: unknown
      try { o = JSON.parse(cand) } catch { continue }
      if (!esObjeto(o) || !Array.isArray(o.pasos)) continue
      const nombre = texto1(o.nombre)
      const pasos: Obj[] = []
      const vacios: number[] = []
      for (const x of o.pasos) {
        if (!esObjeto(x) || pasos.length >= ValidarFlujos.maxPasos) continue
        const n = texto1(x.nombre)
        if (n === '') continue
        const quien = resolverQuien(texto1(x.quien), oficina)
        if (quien === '') vacios.push(pasos.length)
        const p: Obj = {
          nombre: prefijo(n, ValidarFlujos.maxNombre),
          // sin quién: se valida como de la persona y después se deja vacío, para que la persona lo elija en el editor
          quien: quien === '' ? 'persona' : quien,
          entrega: prefijo(texto1(x.entrega) || 'El resultado de este paso', ValidarFlujos.maxCorto),
          aprobacion: quien !== 'persona' && x.aprobacion === true,
        }
        const consigna = texto1(x.consigna), recibe = texto1(x.recibe)
        if (consigna !== '') p.consigna = prefijo(consigna, ValidarFlujos.maxConsigna)
        if (recibe !== '') p.recibe = prefijo(recibe, ValidarFlujos.maxCorto)
        pasos.push(p)
      }
      if (nombre === '' || pasos.length === 0) continue
      let f
      try {
        f = flujoDesde({
          nombre: prefijo(nombre, ValidarFlujos.maxNombre),
          descripcion: prefijo(descripcion, ValidarFlujos.maxCorto),
          pasos, disparadores: frases(o.disparadores), datos: datos(o.datos),
        }, usados)
      } catch {
        continue
      }
      const j = flujoJSON(f)
      const ps = j.pasos as Obj[]
      for (const i of vacios) ps[i]!.quien = ''
      return j
    }
    return undefined
  },
}

const texto1 = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

/** Id de agente de la oficina (por id o por nombre), `persona`, o '' si no se sabe quién. */
function resolverQuien(q: string, o: Oficina): string {
  if (q === '') return ''
  const p = plegar(q)
  if (persona.has(p.replace(/[^a-z]/g, ''))) return 'persona'
  const a = o.agentes.find((x) => x.id === q) ?? o.agentes.find((x) => plegar(x.nombre) === p || plegar(x.id) === p)
  return a ? a.id : ''
}

/** Frases que nombran el flujo: sin repetidas (sin acentos ni mayúsculas), hasta 60 caracteres y hasta 12. */
function frases(v: unknown): string[] {
  const out: string[] = []
  for (const x of Array.isArray(v) ? v : []) {
    const t = texto1(x)
    if (t === '' || largo(t) > ValidarFlujos.maxFrase || out.some((y) => plegar(y) === plegar(t))) continue
    if (out.length < ValidarFlujos.maxDisparadores) out.push(t)
  }
  return out
}

/** Datos para arrancar: `{nombre, obligatorio}` o textos («cliente*» es obligatorio); sin repetidos y hasta 12. */
function datos(v: unknown): Obj[] {
  const out: Obj[] = []
  for (const x of Array.isArray(v) ? v : []) {
    let n = '', ob = false
    if (typeof x === 'string') { n = texto1(x); if (n.endsWith('*')) { ob = true; n = n.slice(0, -1).trim() } }
    else if (esObjeto(x)) { n = texto1(x.nombre); ob = x.obligatorio === true }
    if (n === '' || largo(n) > ValidarFlujos.maxFrase || out.some((y) => plegar(String(y.nombre)) === plegar(n))) continue
    if (out.length < ValidarFlujos.maxDatos) out.push(ob ? { nombre: n, obligatorio: true } : { nombre: n })
  }
  return out
}
