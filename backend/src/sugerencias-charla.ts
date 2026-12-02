// Sugerencias de qué hacer después, debajo de la última respuesta de la charla (como las que ofrece Claude Code:
// «generar un documento», «sacar tareas»…). No es otra llamada a la IA: el agente cierra su respuesta con una línea
// `[[siguiente: Opción | Opción]]` y acá se separa del texto. El texto que se guarda y se muestra queda sin esa línea;
// las opciones van aparte (`sugerencias` en la respuesta de `/api/chat` y en `/api/historial`) y solo valen para el último
// mensaje de la charla: si sigue la conversación, se pierden.

/** Cuántas opciones se muestran como mucho, y cuánto puede medir cada una. */
export const maxSugerencias = 3
export const maxLargoSugerencia = 60

/** Va con las instrucciones de la charla (mensaje de sistema). */
export const instruccionSugerencias = [
  '## Qué se puede hacer después',
  'Cuando tu respuesta deja un paso siguiente evidente (por ejemplo guardarla como documento, armar el plan en tareas, pasársela a un colega, mandarla por mail o profundizar en algo concreto), cerrala con UNA línea final, sola, con este formato exacto:',
  '[[siguiente: Guardarlo como documento | Armar las tareas]]',
  '- De 1 a 3 opciones, cada una de hasta 6 palabras, en voseo y como pedido que la persona te haría a vos («Resumilo en tres líneas», no «¿Querés un resumen?»). Tienen que ser cosas que podés hacer en esta oficina con lo que tenés.',
  '- Solo si suma: en una respuesta corta, una charla casual, una pregunta que le hiciste a la persona o cuando no hay nada natural para proponer, no pongas la línea.',
  '- La línea es para la pantalla y no forma parte de la respuesta: no la menciones ni repitas las opciones en el texto.',
].join('\n')

const reLinea = /(?:^|\n)[ \t]*\[\[\s*siguiente\s*:([^\]\n]*)\]\][ \t]*\s*$/i

/** Saca la línea de sugerencias del final del texto: `{texto, opciones}`. Si no hay (o está mal armada), el texto queda como vino. */
export function separarSugerencias(texto: string): { texto: string; opciones: string[] } {
  const m = reLinea.exec(texto)
  if (!m) return { texto, opciones: [] }
  const vistas = new Set<string>()
  const opciones: string[] = []
  for (const x of (m[1] ?? '').split('|')) {
    const o = x.replace(/\s+/g, ' ').trim().replace(/^[-•*"«]+\s*|["»]+$/g, '').trim()
    const clave = o.toLowerCase()
    if (o === '' || Array.from(o).length > maxLargoSugerencia || vistas.has(clave)) continue
    vistas.add(clave)
    opciones.push(o)
    if (opciones.length >= maxSugerencias) break
  }
  return { texto: texto.slice(0, m.index).trimEnd(), opciones }
}

/** Las opciones del último mensaje de cada charla (en memoria: se pierden al reiniciar, y no importa). `n` es la cantidad de
 *  mensajes de la charla cuando se guardaron: si ahora hay más, ya no son de la última respuesta. */
const guardadas = new Map<string, { n: number; opciones: string[] }>()
const maxCharlas = 200

export function recordarSugerencias(sid: string, n: number, opciones: string[]) {
  guardadas.delete(sid)
  if (opciones.length === 0) return
  guardadas.set(sid, { n, opciones })
  if (guardadas.size > maxCharlas) { const primera = guardadas.keys().next().value; if (primera !== undefined) guardadas.delete(primera) }
}

export function sugerenciasDe(sid: string, n: number): string[] {
  const g = guardadas.get(sid)
  return g && g.n === n ? g.opciones : []
}

/** Al borrar una charla: sus opciones también se van. */
export function olvidarSugerencias(sid: string) { guardadas.delete(sid) }
