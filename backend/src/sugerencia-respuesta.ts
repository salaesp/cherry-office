// La sugerencia de respuesta de la Bandeja: cuando la persona abre una pregunta que le dejó un agente, se le propone qué
// contestar (una frase con el porqué y hasta tres respuestas cortas para mandar de un toque, o cuál de las opciones elegir).
// Es UNA llamada al modelo rápido por pregunta, recién al abrirla (`GET /api/charlas/tarjetas/:id/sugerencia`, delegar.ts);
// lo que sale queda guardado en la tarjeta (`datos.sugerencia`) y no se vuelve a pedir. Si con lo que se ve en la charla no
// alcanza para sugerir (el dato lo tiene solo la persona), no sugiere nada: la interfaz no muestra el bloque.
import { ClaudeError } from './claude-runner.js'
import { esObjeto, type Obj } from './json.js'
import type { Servicios } from './servicios.js'
import { CajaCosto } from './stream.js'

export type Sugerencia = { texto: string; respuestas: string[]; opcion?: number }
type Opcion = { texto: string; detalle?: string }
export type PedidoSugerencia = { duenio: string; agente: string; rol?: string; pregunta: string; opciones: Opcion[]; mensajes: { r: string; t: string }[] }

const recorte = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const limpio = (x: unknown, n: number) => recorte((typeof x === 'string' ? x : '').replace(/\s+/g, ' ').trim(), n)

export const SugerenciaRespuesta = {
  timeout: 45,
  /** Cuántos mensajes de la charla ve el modelo (los últimos) y cuánto de cada uno. */
  mensajes: 8,
  largoMensaje: 1500,

  prompt(p: PedidoSugerencia): string {
    const quien = p.duenio.trim() || 'la persona'
    const charla = p.mensajes.slice(-SugerenciaRespuesta.mensajes)
      .map((m) => `${m.r === 'u' ? quien : p.agente}: ${recorte(m.t.trim(), SugerenciaRespuesta.largoMensaje)}`).join('\n\n')
    const ops = p.opciones.map((o, i) => `${i + 1}. ${o.texto}${o.detalle ? ` (${o.detalle})` : ''}`).join('\n')
    return [
      `Ayudás a ${quien} a contestar rápido una pregunta que le dejó ${p.agente}${p.rol ? ` (${p.rol})` : ''}, un agente de su oficina.`,
      `Con lo que se ve en la charla, sugerile qué contestar. No uses herramientas ni leas archivos: respondé solo con lo de acá.`,
      '',
      '## Lo último de la charla',
      charla || '(sin mensajes)',
      '',
      '## La pregunta',
      p.pregunta,
      ...(ops ? ['', '## Opciones que le dio', ops] : []),
      '',
      '## Qué devolver',
      'Solo un JSON, sin nada más:',
      ops
        ? '{"sugerir": true|false, "opcion": número de la opción que conviene (o null), "texto": "por qué, en una frase corta", "respuestas": []}'
        : '{"sugerir": true|false, "texto": "qué conviene contestar y por qué, en una frase corta", "respuestas": ["hasta 3 respuestas cortas, distintas entre sí, listas para mandar tal cual"]}',
      `- «sugerir» es false cuando la respuesta depende de algo que solo ${quien} sabe o prefiere y la charla no lo dice (un dato, un gusto, una plata): no inventes. Entonces lo demás va vacío.`,
      `- Las respuestas van en primera persona, como las escribiría ${quien}, en español rioplatense, de menos de 60 caracteres. Que haya al menos una para decir que sí y otra para frenar o pedir otra cosa.`,
      '- «texto» habla de vos a vos («Conviene…», «Decile que…»), en menos de 160 caracteres.',
    ].join('\n')
  },

  /** Saca la sugerencia de la respuesta del modelo; `null` si dijo que no hay base (o no sugirió nada útil) y `undefined`
   *  si no se entiende. `opciones`: cuántas tenía la pregunta (para validar «opcion», que llega contando desde 1). */
  parsear(t: string, opciones = 0): Sugerencia | null | undefined {
    const m = /\{[\s\S]*\}/.exec(t)
    if (!m) return undefined
    let o: unknown
    try { o = JSON.parse(m[0]) } catch { return undefined }
    if (!esObjeto(o) || typeof o.sugerir !== 'boolean') return undefined
    if (!o.sugerir) return null
    const texto = limpio(o.texto, 240)
    const vistas = new Set<string>()
    const respuestas = (Array.isArray(o.respuestas) ? o.respuestas : []).map((x) => limpio(x, 120))
      .filter((x) => x !== '' && !vistas.has(x.toLowerCase()) && !!vistas.add(x.toLowerCase())).slice(0, 3)
    const n = typeof o.opcion === 'number' && Number.isInteger(o.opcion) && o.opcion >= 1 && o.opcion <= opciones ? o.opcion - 1 : undefined
    if (opciones > 0 ? n === undefined && texto === '' : respuestas.length === 0 && texto === '') return null
    return { texto, respuestas: opciones > 0 ? [] : respuestas, ...(n !== undefined ? { opcion: n } : {}) }
  },

  /** Lo que quedó guardado en la tarjeta: la sugerencia, `null` si ya se supo que no hay, `undefined` si nunca se pidió. */
  guardada(datos: Obj): Sugerencia | null | undefined {
    const g = datos.sugerencia
    if (g === null || g === false) return null
    if (!esObjeto(g) || typeof g.texto !== 'string') return undefined
    return { texto: g.texto, respuestas: Array.isArray(g.respuestas) ? g.respuestas.filter((x): x is string => typeof x === 'string') : [],
      ...(typeof g.opcion === 'number' ? { opcion: g.opcion } : {}) }
  },

  /** Le pide la sugerencia al modelo rápido. `null` si no hay base; lanza si el modelo no pudo o no se entendió. Lo que
   *  gasta se anota al agente que preguntó, como «sugerencia». */
  async pedir(s: Servicios, oficina: string, agenteId: string, ref: string, p: PedidoSugerencia): Promise<Sugerencia | null> {
    const caja = new CajaCosto()
    let t: string
    try {
      t = await s.motor.sinAgente(SugerenciaRespuesta.prompt(p), { timeout: SugerenciaRespuesta.timeout, cwd: oficina, modelo: 'rapido', obs: caja.observador() })
    } catch (e) {
      throw new Error('No se pudo pensar una sugerencia' + (e instanceof ClaudeError ? ': ' + e.mensaje : '') + '.')
    } finally {
      s.store.registrarCosto({ oficina, agente: agenteId, origen: 'sugerencia', ref, costo: caja.valor, tokens: caja.tokens })
    }
    const r = SugerenciaRespuesta.parsear(t, p.opciones.length)
    if (r === undefined) throw new Error('No se entendió la sugerencia.')
    return r
  },
}
