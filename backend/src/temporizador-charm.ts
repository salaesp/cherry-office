// El temporizador del charm: cuando la persona le pide uno desde el charm («poné 7 minutos para la pasta»), la secretaría lo
// confirma y cierra su respuesta con una línea «[[temporizador: 420 | Pasta]]». La oficina la saca del texto (no se guarda ni se
// muestra) y se la pasa al charm (`temporizador` en la respuesta de POST /api/chat), que lo lleva solo: cuenta aunque se duerma y
// suena al terminar. Solo en los mensajes que vienen del charm (rutas-chat.ts, `charm: true`).

/** Hasta cuánto (12 horas) y el largo de «para qué». */
export const maxSegundosTemporizador = 12 * 3600, maxTextoTemporizador = 40

export const instruccionTemporizador = [
  'Si desde el charm te piden un temporizador o una alarma para dentro de un rato (hasta 12 horas), el charm lo lleva: confirmalo en una frase',
  'y terminá tu respuesta con una línea aparte «[[temporizador: SEGUNDOS | para qué]]» (por ejemplo «[[temporizador: 420 | Pasta]]»). Esa línea no se ve.',
].join(' ')

const reTemporizador = /(?:^|\n)[ \t]*\[\[\s*temporizador\s*:\s*(\d{1,6})\s*(?:\|([^\]\n]*))?\]\][ \t]*(?=\n|$)/gi

/** Saca las líneas del temporizador del texto; si hay varias, vale la última que tenga sentido. */
export function separarTemporizador(texto: string): { texto: string; temporizador?: { segundos: number; texto: string } } {
  let temporizador: { segundos: number; texto: string } | undefined
  const limpio = texto.replace(reTemporizador, (_m, seg: string, que?: string) => {
    const segundos = Number(seg)
    if (segundos >= 1 && segundos <= maxSegundosTemporizador) {
      const t = (que ?? '').replace(/\s+/g, ' ').trim().replace(/^["«]+|["»]+$/g, '')
      temporizador = { segundos, texto: Array.from(t).slice(0, maxTextoTemporizador).join('') }
    }
    return ''
  })
  return { texto: temporizador || limpio !== texto ? limpio.trimEnd() : texto, ...(temporizador ? { temporizador } : {}) }
}
