// Los cambios de un toque de una propuesta de acción (la Bandeja): cuando la persona abre una acción que un agente le dejó
// para aprobar (un evento, un mail, una fila de planilla), se le proponen hasta tres correcciones cortas que tendría sentido
// pedirle («Pasalo a las 22», «Avisame 15 min antes», «Mejor como tarea»), cada una con una nota si conviene avisar algo.
// Es UNA llamada al modelo rápido por acción, recién al abrirla (`GET /api/acciones/:id/cambios`, gobierno.ts); lo que sale
// queda guardado en la acción (columna `cambios`) y no se vuelve a pedir. Tocar uno le manda el pedido al agente en la misma
// charla, como «Corregir». Si con lo que se ve no hay nada razonable para proponer, no propone nada.
import { ClaudeError } from './claude-runner.js'
import { esObjeto } from './json.js'
import type { Servicios } from './servicios.js'
import { CajaCosto } from './stream.js'

export type Cambio = { texto: string; nota?: string }
export type PedidoCambios = {
  duenio: string; agente: string; rol?: string
  herramienta: string; resumen: string; detalle: string; nota?: string
  /** Los conectores que tiene el agente (para no proponer pasarlo a algo que no puede usar). */
  conectores: string[]
  mensajes: { r: string; t: string }[]
}

const recorte = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const limpio = (x: unknown, n: number) => recorte((typeof x === 'string' ? x : '').replace(/\s+/g, ' ').trim(), n)

export const CambiosPropuesta = {
  timeout: 45,
  mensajes: 6,
  largoMensaje: 1200,
  max: 3,

  prompt(p: PedidoCambios): string {
    const quien = p.duenio.trim() || 'la persona'
    const charla = p.mensajes.slice(-CambiosPropuesta.mensajes)
      .map((m) => `${m.r === 'u' ? quien : p.agente}: ${recorte(m.t.trim(), CambiosPropuesta.largoMensaje)}`).join('\n\n')
    return [
      `${p.agente}${p.rol ? ` (${p.rol})` : ''}, un agente de la oficina de ${quien}, le propone una acción para que la apruebe.`,
      `Pensá qué cambios cortos podría querer pedirle ${quien} antes de aprobarla, para que los mande de un toque.`,
      'No uses herramientas ni leas archivos: respondé solo con lo de acá.',
      '',
      '## La propuesta',
      `Herramienta: ${p.herramienta}`,
      `Resumen: ${p.resumen}`,
      `Detalle: ${recorte(p.detalle, 3000)}`,
      ...(p.nota ? [`Lo que ya comprobó el agente: ${p.nota}`] : []),
      '',
      '## Conectores que puede usar el agente',
      p.conectores.length ? p.conectores.join(', ') : '(ninguno más)',
      '',
      '## Lo último de la charla',
      charla || '(sin mensajes)',
      '',
      '## Qué devolver',
      'Solo un JSON, sin nada más:',
      '{"cambios": [{"texto": "el pedido, corto", "nota": "un aviso si hace falta, o null"}]}',
      `- Hasta ${CambiosPropuesta.max} cambios, distintos entre sí, de los que más probablemente quiera pedir: la hora, un recordatorio, a quién va, el tono, hacerlo de otra forma.`,
      `- «texto» va en imperativo, como se lo diría ${quien} al agente, en español rioplatense, de menos de 40 caracteres («Pasalo a las 22», «Avisame 15 min antes»).`,
      '- «nota» solo si el cambio tiene una consecuencia que conviene saber antes (por ejemplo, que el otro conector no está o que va a llegar a otra persona), en menos de 70 caracteres.',
      '- No propongas lo que ya dice la propuesta, ni algo que use un conector que no tiene. Si no se te ocurre nada razonable, devolvé {"cambios": []}.',
    ].join('\n')
  },

  /** Los cambios de la respuesta del modelo (vacío si no propuso nada) o `undefined` si no se entiende. */
  parsear(t: string): Cambio[] | undefined {
    const m = /\{[\s\S]*\}/.exec(t)
    if (!m) return undefined
    let o: unknown
    try { o = JSON.parse(m[0]) } catch { return undefined }
    if (!esObjeto(o) || !Array.isArray(o.cambios)) return undefined
    const vistos = new Set<string>()
    const r: Cambio[] = []
    for (const c of o.cambios) {
      const texto = limpio(esObjeto(c) ? c.texto : c, 80)
      if (texto === '' || vistos.has(texto.toLowerCase())) continue
      vistos.add(texto.toLowerCase())
      const nota = esObjeto(c) ? limpio(c.nota, 140) : ''
      r.push({ texto, ...(nota ? { nota } : {}) })
      if (r.length >= CambiosPropuesta.max) break
    }
    return r
  },

  /** Lo guardado en la acción (texto JSON): la lista, o `undefined` si nunca se pidió (o no se entiende). */
  guardados(t: string | undefined): Cambio[] | undefined {
    if (!t) return undefined
    try {
      const o = JSON.parse(t)
      if (!Array.isArray(o)) return undefined
      return o.filter(esObjeto).filter((c) => typeof c.texto === 'string')
        .map((c) => ({ texto: c.texto as string, ...(typeof c.nota === 'string' && c.nota ? { nota: c.nota } : {}) }))
    } catch { return undefined }
  },

  /** Le pide los cambios al modelo rápido; lanza si no pudo o no se entendió. Lo que gasta se anota al agente, como
   *  «sugerencia». */
  async pedir(s: Servicios, oficina: string, agenteId: string, ref: string, p: PedidoCambios): Promise<Cambio[]> {
    const caja = new CajaCosto()
    let t: string
    try {
      t = await s.motor.sinAgente(CambiosPropuesta.prompt(p), { timeout: CambiosPropuesta.timeout, cwd: oficina, modelo: 'rapido', obs: caja.observador() })
    } catch (e) {
      throw new Error('No se pudieron pensar cambios' + (e instanceof ClaudeError ? ': ' + e.mensaje : '') + '.')
    } finally {
      s.store.registrarCosto({ oficina, agente: agenteId, origen: 'sugerencia', ref, costo: caja.valor, tokens: caja.tokens })
    }
    const r = CambiosPropuesta.parsear(t)
    if (r === undefined) throw new Error('No se entendieron los cambios.')
    return r
  },
}
