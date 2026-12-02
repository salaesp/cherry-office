// Buscadores de la memoria (docs/plan-memoria-compartida.md, etapa 1).
//
// La memoria verdadera son los archivos de la oficina; un buscador es un índice para encontrar cosas en ellos. Hoy hay uno,
// `BuscadorPalabras` (FTS5 de `conocimiento.ts`). Más adelante se suman otros (ampliar con IA, Hindsight, embeddings) y
// `BuscadorCompuesto` los corre juntos: siempre incluye la búsqueda por palabras, saltea los que fallan o tardan y fusiona
// las listas con RRF (Reciprocal Rank Fusion), que no necesita que los puntajes de cada buscador sean comparables.
import type { ConocimientoDatos, Resultado } from './conocimiento.js'

export type OpcionesBusqueda = { limite: number; tipo?: string; autor?: string }

export type CapacidadesBuscador = {
  /** Encuentra por significado (sinónimos), no solo por las mismas palabras. */
  significado: boolean
  /** Depende de algo fuera de la oficina (otra máquina, un servicio). */
  necesitaRed: boolean
  /** Gasta IA (cupo o dinero) al buscar. */
  gastaIA: boolean
}

export interface Buscador {
  readonly nombre: string
  readonly capacidades: CapacidadesBuscador
  /** Tope de espera en milisegundos: si no contesta antes, se busca sin él. */
  readonly topeMs: number
  disponible(): boolean | Promise<boolean>
  buscar(oficina: string, q: string, op: OpcionesBusqueda): Promise<Resultado[]>
}

export const LimitesBusqueda = { maxResultados: 20, kRRF: 60 }

const recortar = (limite: number) => Math.max(1, Math.min(limite, LimitesBusqueda.maxResultados))

/** Fusiona listas ya ordenadas (la mejor primero). Cada resultado suma `1 / (k + posición)` por lista en la que aparece
 *  (por `ref`); a igual suma gana el que apareció antes en la primera lista. Con una sola lista con resultados, la
 *  devuelve tal cual (mismo orden y puntajes). */
export function fusionarRRF(listas: Resultado[][], limite: number, k = LimitesBusqueda.kRRF): Resultado[] {
  const conDatos = listas.filter((l) => l.length > 0)
  if (conDatos.length === 0) return []
  if (conDatos.length === 1) return conDatos[0]!.slice(0, recortar(limite))
  const acum = new Map<string, { r: Resultado; suma: number; orden: number }>()
  let orden = 0
  for (const lista of conDatos) {
    lista.forEach((r, i) => {
      const previo = acum.get(r.ref)
      if (previo) previo.suma += 1 / (k + i + 1)
      else acum.set(r.ref, { r, suma: 1 / (k + i + 1), orden: orden++ })
    })
  }
  return [...acum.values()]
    .sort((a, b) => b.suma - a.suma || a.orden - b.orden)
    .slice(0, recortar(limite))
    .map((x) => ({ ...x.r, puntaje: x.suma }))
}

/** La búsqueda de siempre: palabras sobre el índice FTS5 (o LIKE si el SQLite no lo trae). */
export class BuscadorPalabras implements Buscador {
  readonly nombre = 'palabras'
  readonly capacidades: CapacidadesBuscador = { significado: false, necesitaRed: false, gastaIA: false }
  readonly topeMs = 10_000

  constructor(private readonly datos: Pick<ConocimientoDatos, 'sincronizar' | 'buscar'>) {}

  disponible() { return true }

  async buscar(oficina: string, q: string, op: OpcionesBusqueda): Promise<Resultado[]> {
    this.datos.sincronizar(oficina)
    return this.datos.buscar(oficina, q, op.limite, { tipo: op.tipo, autor: op.autor })
  }
}

type Aviso = (msg: string) => void

/** Corre los buscadores disponibles en paralelo y fusiona lo que devuelven. El primero tiene que ser el de palabras: si
 *  los demás fallan, tardan o no están, el resultado es el de él. */
export class BuscadorCompuesto {
  private readonly lista: Buscador[]

  constructor(base: Buscador, private readonly avisar: Aviso = () => {}) {
    this.lista = [base]
  }

  get buscadores(): readonly Buscador[] { return this.lista }

  /** Suma un buscador (o reemplaza el que tenga el mismo nombre). El de palabras no se puede reemplazar. */
  agregar(b: Buscador) {
    const i = this.lista.findIndex((x) => x.nombre === b.nombre)
    if (i === 0) return
    if (i > 0) this.lista[i] = b
    else this.lista.push(b)
  }

  quitar(nombre: string) {
    const i = this.lista.findIndex((x) => x.nombre === nombre)
    if (i > 0) this.lista.splice(i, 1)
  }

  async buscar(oficina: string, q: string, op: OpcionesBusqueda): Promise<Resultado[]> {
    const listas = await Promise.all(this.lista.map((b, i) => this.correr(b, oficina, q, op, i === 0)))
    return fusionarRRF(listas, op.limite)
  }

  private async correr(b: Buscador, oficina: string, q: string, op: OpcionesBusqueda, base: boolean): Promise<Resultado[]> {
    try {
      if (!base && !(await b.disponible())) return []
      let timer: ReturnType<typeof setTimeout> | undefined
      const tope = new Promise<'tope'>((resolve) => { timer = setTimeout(() => resolve('tope'), b.topeMs) })
      try {
        const r = await Promise.race([b.buscar(oficina, q, op), tope])
        if (r === 'tope') {
          this.avisar(`buscador ${b.nombre}: no contestó en ${b.topeMs} ms`)
          return []
        }
        return r
      } finally {
        clearTimeout(timer)
      }
    } catch (e) {
      this.avisar(`buscador ${b.nombre}: ${e instanceof Error ? e.message : String(e)}`)
      return []
    }
  }
}
