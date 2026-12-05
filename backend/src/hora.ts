// Cómo se escriben las horas que ve la persona (Ajustes › Fecha y hora, `formato_hora` en config.json): «24» (20:30, por
// defecto) o «12» (8:30 p. m.). Lo usan los textos que arma el backend para la persona o para el agente que se los cuenta, y
// la bandeja del sistema de la app de escritorio. La interfaz tiene lo mismo en `App.hora` (oficina/ui/base.js).
// Lo que se guarda o se parsea (tareas, diario de la memoria, ítems del reporte) sigue siempre en HH:MM de 24 h.
import type { FormatoHora } from './config.js'

const dos = (n: number) => (n < 10 ? '0' : '') + n

/** Horas y minutos (0–23, 0–59) en el formato elegido. */
export function textoHora(hh: number, mm: number, formato: FormatoHora | undefined): string {
  if (formato !== '12') return `${dos(hh)}:${dos(mm)}`
  return `${hh % 12 || 12}:${dos(mm)} ${hh < 12 ? 'a. m.' : 'p. m.'}`
}

/** Un «HH:MM» guardado o un instante (en la zona de esta compu, o en `zona` si se da) en el formato elegido. */
export function formatearHora(x: string | Date, formato: FormatoHora | undefined, zona?: string): string {
  if (typeof x === 'string') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(x)
    return m ? textoHora(Number(m[1]) % 24, Number(m[2]), formato) : x
  }
  if (Number.isNaN(x.getTime())) return ''
  if (zona) {
    try {
      const [h, mi] = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zona }).format(x).split(':')
      return textoHora(Number(h) % 24, Number(mi), formato)
    } catch { /* zona rara: la de esta compu */ }
  }
  return textoHora(x.getHours(), x.getMinutes(), formato)
}

/** «sábado 29 de noviembre de 2026, 20:30» (o «8:30 p. m.»): `op` elige qué partes de la fecha van, sin la hora. */
export function fechaConHora(d: Date, formato: FormatoHora | undefined, op: Intl.DateTimeFormatOptions): string {
  return `${d.toLocaleDateString('es-AR', op)}, ${formatearHora(d, formato)}`
}

/** Una línea para las instrucciones de quien le escribe a la persona: cómo escribir las horas. */
export function instruccionHora(formato: FormatoHora | undefined): string {
  return formato === '12'
    ? 'Escribí las horas en formato de 12 horas, con a. m. o p. m. (por ejemplo 8:30 p. m.): así las ve la persona en la app.'
    : 'Escribí las horas en formato de 24 horas (por ejemplo 20:30): así las ve la persona en la app.'
}

/** Una línea con el momento actual para el principio del mensaje que recibe el agente en el chat, así no gasta una
 *  herramienta (ni segundos) en averiguar la fecha o la hora. Va en el mensaje y no en las instrucciones: la hora cambia en
 *  cada mensaje y unas instrucciones distintas cada vez le romperían la caché del modelo a la charla entera. */
export function lineaAhora(d: Date, formato: FormatoHora | undefined, zona = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  let fecha: string
  try { fecha = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: zona }) } catch {
    fecha = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    zona = ''
  }
  return `[Ahora es ${fecha}, ${formatearHora(d, formato, zona || undefined)}${zona ? ` (hora de ${zona})` : ''}. Esta línea la agrega la app, no la persona.]`
}
