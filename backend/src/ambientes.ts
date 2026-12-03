// Ambiente de cada departamento: cómo se decora su sala en la oficina pixel (comercial, tecnología, creativo…).
// Los departamentos los crea cada persona con el nombre que quiere, así que un modelo chico (`modelo: 'rapido'`) lee el
// nombre y la misión y elige uno de la lista (AMBIENTES en oficina.ts). Se guarda en oficina.json y no se vuelve a preguntar.
// - Cuándo: al abrir la oficina (así se completan las oficinas que ya existían) y después de crear o editar un
//   departamento (rutas-departamentos.ts llama a `pedir`). Todos los pendientes van en una sola consulta.
// - Uno elegido a mano (`ambienteManual`) nunca se toca. Si el modelo falla, quedan sin ambiente y la oficina los
//   decora por palabras clave del nombre (oficina/ui/pixel/oficina-pixel.js, `ambientePorPalabras`); se reintenta al
//   rato o la próxima vez que se abra.
// - `HQ_AMBIENTES=0` lo apaga (los tests).
import { ClaudeError } from './claude-runner.js'
import { esObjeto } from './json.js'
import { esAmbiente, type Ambiente, type Departamento } from './oficina.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { CajaCosto } from './stream.js'

const firma = (d: Departamento) => `${d.id}\n${d.nombre}\n${d.mision ?? ''}`

export const Ambientes = {
  timeout: 90,
  /** Tras un fallo, cuánto esperar antes de volver a preguntar por el mismo departamento (segundos). */
  reintento: 600,

  pendientes(deps: Departamento[]): Departamento[] { return deps.filter((d) => !d.ambiente && !d.ambienteManual) },

  prompt(deps: Departamento[]): string {
    return [
      'Elegí el ambiente de cada departamento de una oficina. El ambiente decide cómo se decora su sala en un dibujo de la oficina.',
      '',
      'Ambientes posibles (usá exactamente estas palabras):',
      '- comercial: ventas, comercial, negocios, cuentas, desarrollo de negocios',
      '- tecnologia: desarrollo de software, sistemas, IT, producto digital, ingeniería',
      '- creativo: diseño, marketing, contenido, comunicación, redes, publicidad, arte',
      '- finanzas: administración, contabilidad, finanzas, cobranzas, impuestos, tesorería',
      '- legal: legales, abogados, contratos, compliance',
      '- atencion: soporte, atención al cliente, mesa de ayuda, posventa',
      '- operaciones: operaciones, logística, compras, depósito, producción, proveedores',
      '- personas: recursos humanos, cultura, búsquedas, capacitación',
      '- datos: análisis, datos, métricas, investigación, estadística',
      '- general: dirección, gestión, proyectos o cualquier cosa que no encaje claro en otro',
      '',
      'Departamentos (id: nombre — misión):',
      ...deps.map((d) => `- ${d.id}: ${d.nombre}${d.mision ? ' — ' + d.mision.replace(/\s+/g, ' ').slice(0, 300) : ''}`),
      '',
      'Respondé solo un JSON con cada id y su ambiente, por ejemplo {"ventas":"comercial","equipo-web":"tecnologia"}.',
    ].join('\n')
  },

  /** {id: ambiente} con solo los ids pedidos y ambientes válidos (lo demás se ignora). */
  parsear(t: string, ids: string[]): Record<string, Ambiente> {
    const m = /\{[\s\S]*\}/.exec(t)
    if (!m) return {}
    let o: unknown
    try { o = JSON.parse(m[0]) } catch { return {} }
    if (!esObjeto(o)) return {}
    const r: Record<string, Ambiente> = {}
    for (const id of ids) {
      const v = typeof o[id] === 'string' ? (o[id] as string).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') : ''
      if (esAmbiente(v)) r[id] = v
    }
    return r
  },
}

export class Clasificador {
  private corriendo = false
  private otraVez = false
  private timer: NodeJS.Timeout | undefined
  /** firma del departamento → cuándo falló (ms), para no insistir en cada edición */
  private fallos = new Map<string, number>()

  /** Con `HQ_AMBIENTES=0` no clasifica solo (los tests lo apagan para no sumar llamadas al claude falso). */
  readonly automatico: boolean
  constructor(private s: Servicios) { this.automatico = s.env.HQ_AMBIENTES !== '0' }

  /** Pide clasificar los pendientes de la oficina activa (se juntan los pedidos de un par de segundos). */
  pedir(espera = 1500) {
    if (!this.automatico) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = undefined; void this.correr() }, espera)
    this.timer.unref?.()
  }

  async correr(): Promise<void> {
    if (this.corriendo) { this.otraVez = true; return }
    this.corriendo = true
    try { await this.unaVez() } catch (e) { this.s.log.info(`ambientes: ${e instanceof Error ? e.message : String(e)}`) } finally {
      this.corriendo = false
      if (this.otraVez) { this.otraVez = false; this.pedir(0) }
    }
  }

  private async unaVez() {
    const a = this.s.oficinas.activa()
    if (!a) return
    const ahora = Date.now()
    const deps = Ambientes.pendientes(a.oficina.departamentos).filter((d) => ahora - (this.fallos.get(firma(d)) ?? 0) > Ambientes.reintento * 1000)
    if (deps.length === 0) return
    const caja = new CajaCosto()
    let t: string
    try {
      t = await this.s.motor.sinAgente(Ambientes.prompt(deps), { timeout: Ambientes.timeout, cwd: a.carpeta, modelo: 'rapido', esfuerzo: 'low', obs: caja.observador() })
    } catch (e) {
      for (const d of deps) this.fallos.set(firma(d), ahora)
      this.s.log.info(`ambientes: no se pudieron clasificar los departamentos${e instanceof ClaudeError ? ': ' + e.mensaje : ''}`)
      return
    } finally {
      this.s.store.registrarCosto({ oficina: a.carpeta, origen: 'ambientes', costo: caja.valor, tokens: caja.tokens })
    }
    const r = Ambientes.parsear(t, deps.map((d) => d.id))
    for (const d of deps) if (!r[d.id]) this.fallos.set(firma(d), ahora)
    const firmas = new Map(deps.map((d) => [d.id, firma(d)]))
    // la oficina pudo cambiar mientras tanto (otra oficina abierta, un departamento renombrado o elegido a mano)
    const act = this.s.oficinas.activa()
    if (!act || act.carpeta !== a.carpeta) return
    if (!act.oficina.departamentos.some((d) => r[d.id] && !d.ambiente && !d.ambienteManual && firma(d) === firmas.get(d.id))) return
    this.s.oficinas.modificar((o) => {
      for (const d of o.departamentos) if (r[d.id] && !d.ambiente && !d.ambienteManual && firma(d) === firmas.get(d.id)) d.ambiente = r[d.id]
    })
  }
}

export function instalar(s: Servicios) {
  const c = new Clasificador(s)
  s.huecos.ambientes = c
  s.alAbrir.push(async () => { c.pedir() })
}

registrarModulo('ambientes', 74, instalar)
