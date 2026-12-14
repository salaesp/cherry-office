// La secretaría proactiva (docs/plan-proactiva.md, etapas 2 a 5): compromisos y respuestas ya escritas en la consigna, el
// resumen de la mañana, el aviso de antes, las reglas de la persona y lo que nunca va en un mail.
import { describe, expect, test } from 'vitest'
import { Acciones, datoVedado } from '../../src/acciones.js'
import { agendaDe, type EventoAgenda } from '../../src/agenda.js'
import { motivoPiso } from '../../src/decisiones.js'
import type { Oficina } from '../../src/oficina.js'
import { choquesAgenda, decodificarSecretaria, lineasProactivas, notaPara, notasDelDia, secretariaDe } from '../../src/secretaria.js'
import { Sandbox, esperar } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const o: Oficina = { version: 1, nombre: 'O', duenio: 'Ana', departamentos: [], agentes: [{ id: 'sofia', nombre: 'Sofía', rol: 'r', departamento: 'd' }] }
const base = { agente: 'sofia', fuentes: [{ id: 'whatsapp', cada: { valor: 30, unidad: 'minutos' }, chats: [] }] }

describe('configuración proactiva', () => {
  test('resumen, aviso de antes, forma de escribir, tope y reglas', () => {
    const c = decodificarSecretaria({ ...base, resumen: null, antes: false, estilo: false, tope: 0, reglas: [{ tipo: 'urgente', texto: '  Lo del  colegio de Tomi ' }, { tipo: 'puede', texto: 'Archivar promociones' }] }, o, ['whatsapp'])
    expect(c).toMatchObject({ resumen: null, antes: false, estilo: false, tope: 0, reglas: [{ tipo: 'urgente', texto: 'Lo del colegio de Tomi' }, { tipo: 'puede', texto: 'Archivar promociones' }] })
    expect(decodificarSecretaria({ ...base, resumen: '07:45' }, o, ['whatsapp']).resumen).toBe('07:45')
    expect(decodificarSecretaria({ ...base, reglas: [{ tipo: 'callar', texto: 'El club' }, { tipo: 'callar', texto: 'el  club' }, { tipo: 'urgente', texto: 'El club' }] }, o, ['whatsapp']).reglas)
      .toEqual([{ tipo: 'callar', texto: 'El club' }, { tipo: 'urgente', texto: 'El club' }])
    expect(() => decodificarSecretaria({ ...base, resumen: '7' }, o, ['whatsapp'])).toThrow(/resumen/)
    expect(decodificarSecretaria({ ...base, estiloDe: ['whatsapp', 'gmail', 'whatsapp'] }, o, ['whatsapp']).estiloDe).toEqual(['gmail', 'whatsapp'])
    expect(decodificarSecretaria({ ...base, estiloDe: ['whatsapp'] }, o, ['whatsapp']).estiloDe).toEqual(['whatsapp'])
    expect(() => decodificarSecretaria({ ...base, estiloDe: [] }, o, ['whatsapp'])).toThrow(/al menos/)
    expect(() => decodificarSecretaria({ ...base, estiloDe: ['fax'] }, o, ['whatsapp'])).toThrow(/aprende a escribir/)
    // el buen día en Hablar: apagado de entrada, y solo se guarda prendido
    expect(decodificarSecretaria(base, o, ['whatsapp']).enHablar).toBeUndefined()
    expect(decodificarSecretaria({ ...base, enHablar: false }, o, ['whatsapp'])).not.toHaveProperty('enHablar')
    expect(decodificarSecretaria({ ...base, enHablar: true }, o, ['whatsapp']).enHablar).toBe(true)
    // Hablar en hilos: lo mismo
    expect(decodificarSecretaria(base, o, ['whatsapp'])).not.toHaveProperty('hilos')
    expect(decodificarSecretaria({ ...base, hilos: false }, o, ['whatsapp'])).not.toHaveProperty('hilos')
    expect(decodificarSecretaria({ ...base, hilos: true }, o, ['whatsapp']).hilos).toBe(true)
    // Hablar como canal: lo mismo
    expect(decodificarSecretaria(base, o, ['whatsapp'])).not.toHaveProperty('canal')
    expect(decodificarSecretaria({ ...base, canal: false }, o, ['whatsapp'])).not.toHaveProperty('canal')
    expect(decodificarSecretaria({ ...base, canal: true }, o, ['whatsapp']).canal).toBe(true)
    // los pasos 3 a 5: lo mismo, cada uno por su lado
    for (const k of ['entregas', 'tanda', 'soloEspera'] as const) {
      expect(decodificarSecretaria(base, o, ['whatsapp'])).not.toHaveProperty(k)
      expect(decodificarSecretaria({ ...base, [k]: false }, o, ['whatsapp'])).not.toHaveProperty(k)
      expect(decodificarSecretaria({ ...base, [k]: true }, o, ['whatsapp'])[k]).toBe(true)
    }
    for (const tope of [-1, 51, 2.5, 'x']) expect(() => decodificarSecretaria({ ...base, tope }, o, ['whatsapp'])).toThrow(/por día/)
    for (const reglas of ['x', [{ tipo: 'otra', texto: 'a' }], [{ tipo: 'urgente', texto: '' }], [{ tipo: 'urgente', texto: 'x'.repeat(301) }], Array.from({ length: 31 }, () => ({ tipo: 'callar', texto: 'a' }))]) {
      expect(() => decodificarSecretaria({ ...base, reglas }, o, ['whatsapp'])).toThrow(/regla/i)
    }
  })

  test('la consigna: compromisos siempre; respuestas escritas solo si puede responder; reglas y colegas', () => {
    const cfg = decodificarSecretaria({ ...base, reglas: [{ tipo: 'urgente', texto: 'Lo del colegio' }, { tipo: 'callar', texto: 'El grupo del club' }, { tipo: 'puede', texto: 'Archivar' }] }, o, ['whatsapp'])
    const sin = lineasProactivas({ persona: 'Ana', cfg, responder: false, colegas: [] }).join('\n')
    expect(sin).toContain('«Le debe:»')
    expect(sin).toContain('«Le deben:»')
    expect(sin).toContain('nunca escribas ni propongas mensajes de WhatsApp')
    expect(sin).not.toContain('Respuestas ya escritas')
    expect(sin).not.toContain('delegar')
    expect(sin).toContain('- Lo del colegio')
    expect(sin).toContain('- El grupo del club')
    expect(sin).not.toContain('Archivar')   // lo que puede hacer sola lo lee el juez, no la revisión
    const con = lineasProactivas({ persona: 'Ana', cfg, responder: true, colegas: ['Marce (Finanzas)'] }).join('\n')
    expect(con).toContain('Respuestas ya escritas (Gmail)')
    expect(con).toContain('«Forma de escribir de Ana»')
    expect(con).toContain('Colegas: Marce (Finanzas)')
    expect(con).not.toContain('Sus mensajes de WhatsApp')
    // con chats de WhatsApp en la revisión, también aprende de cómo escribe ahí (solo el estilo, sin copiar mensajes)
    const wa = lineasProactivas({ persona: 'Ana', cfg, responder: false, colegas: [], whatsapp: true }).join('\n')
    expect(wa).toContain('Sus mensajes de WhatsApp (los que tienen su nombre) muestran cómo escribe')
    expect(wa).toContain('nunca copies mensajes')
    expect(lineasProactivas({ persona: 'Ana', cfg: { ...cfg, estilo: false }, responder: false, colegas: [], whatsapp: true }).join('\n')).not.toContain('Sus mensajes de WhatsApp')
    // de dónde aprende: sin los mails no lee los enviados; sin WhatsApp no aprende de los chats
    const soloWa = lineasProactivas({ persona: 'Ana', cfg: { ...cfg, estiloDe: ['whatsapp'] }, responder: true, colegas: [], whatsapp: true }).join('\n')
    expect(soloWa).not.toContain('in:sent')
    expect(soloWa).toContain('no aprendas de sus mails enviados')
    expect(soloWa).toContain('Sus mensajes de WhatsApp (los que tienen su nombre)')
    const soloMails = lineasProactivas({ persona: 'Ana', cfg: { ...cfg, estiloDe: ['gmail'] }, responder: true, colegas: [], whatsapp: true }).join('\n')
    expect(soloMails).toContain('in:sent')
    expect(soloMails).not.toContain('WhatsApp sirve para el tono')
    expect(soloMails).not.toContain('Sus mensajes de WhatsApp (los que tienen su nombre)')
    const neutra = lineasProactivas({ persona: 'Ana', cfg: { ...cfg, estilo: false }, responder: true, colegas: [] }).join('\n')
    expect(neutra).toContain('neutra y cordial')
    expect(neutra).not.toContain('Forma de escribir')
  })
})

describe('el día', () => {
  const ev = (titulo: string, hora?: string, hasta?: string, dia = '2026-12-11'): EventoAgenda => ({ dia, titulo, ...(hora ? { hora } : {}), ...(hasta ? { hasta } : {}) })

  test('choques: se pisan los del mismo día; sin hora de fin cuenta una hora; los de todo el día no', () => {
    const a = ev('Dentista', '10:30'), b = ev('Llamada', '11:00', '11:30'), c = ev('Almuerzo', '11:30'), d = ev('Feriado'), e = ev('Otra', '10:30', undefined, '2026-12-12')
    expect(choquesAgenda([a, b, c, d, e])).toEqual([[a, b]])
  })

  test('las notas de «Tu día» y cuál es de cada evento', () => {
    const t = 'Un día tranquilo.\n## Empezá por\n- 09:00 — Esto no — es de otra sección\n## Tu día\n- 10:30 — Dentista — Llevá la orden.\n- **9.15** – Reunión con Juan – Le debés el presupuesto.\n- 12:00 — Almuerzo\n## Otra\n- 13:00 — No — tampoco'
    const n = notasDelDia(t)
    expect(n).toEqual([{ hora: '10:30', titulo: 'Dentista', nota: 'Llevá la orden.' }, { hora: '09:15', titulo: 'Reunión con Juan', nota: 'Le debés el presupuesto.' }])
    expect(notaPara(n, ev('Dentista (Dra. Paz)', '10:30'))).toBe('Llevá la orden.')
    expect(notaPara(n, ev('Reunión con Juan', '09:15'))).toBe('Le debés el presupuesto.')
    expect(notaPara(n, ev('Dentista', '11:00'))).toBeUndefined()
  })
})

describe('mails ya escritos', () => {
  test('nunca un número de tarjeta ni una clave', () => {
    expect(datoVedado('La tarjeta 4111 1111 1111 1111 vence pronto')).toBe('un número de tarjeta')
    expect(datoVedado('El pedido 4111 1111 1111 1112 salió')).toBeUndefined()   // no pasa el dígito verificador
    expect(datoVedado('La clave es gato123')).toBe('una clave')
    expect(datoVedado('password: hunter22')).toBe('una clave')
    expect(datoVedado('Te paso la clave del wifi mañana')).toBeUndefined()
    expect(datoVedado('Nos vemos el 12/12 a las 10, mi teléfono es 1155551234')).toBeUndefined()
  })

  test('el mail que cambió la persona: valida y conserva lo que no cambió', () => {
    const previo = { para: 'laura@colegio.edu', asunto: 'Re: museo', texto: 'Hola', estilo: true }
    expect(Acciones.mailDeArgs({ texto: '  Hola Laura\r\nSí, va.  ' }, previo)).toEqual({ para: 'laura@colegio.edu', asunto: 'Re: museo', texto: 'Hola Laura\nSí, va.', estilo: true })
    expect(Acciones.mailDeArgs({ texto: '' }, previo)).toMatch(/no tiene texto/)
    expect(Acciones.mailDeArgs({ para: '', texto: 'x' })).toMatch(/para/)
    expect(Acciones.mailDeArgs('x')).toMatch(/para, asunto, texto/)
    expect(Acciones.mailDeArgs(undefined)).toBeUndefined()
  })

  test('el borrador sale del mismo conector; en Gmail siempre se pregunta, aunque esté liberado', () => {
    const actuar = ['mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__create_draft', 'mcp__otro__create_draft']
    expect(Acciones.borradorDe(actuar, 'mcp__claude_ai_Gmail__send_message')).toBe('mcp__claude_ai_Gmail__create_draft')
    expect(Acciones.borradorDe(['mcp__otro__create_draft'], 'mcp__claude_ai_Gmail__send_message')).toBeUndefined()
    expect(motivoPiso('mcp__claude_ai_Gmail__create_draft', {}, new Set(['mcp__claude_ai_Gmail__create_draft']))).toBe('herramienta')
    expect(motivoPiso('mcp__x__create_draft')).toBeUndefined()
  })
})

// MARK: - resumen de la mañana y aviso de antes (con la oficina de verdad y el claude falso)

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'sofia'])
  const sec = secretariaDe(b.servicios)!
  await llamar(b, 'PUT', '/api/secretaria', { agente: 'sofia', fuentes: [{ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' }, chats: [] }] })
  const hoy = new Date()
  const a = (h: number, m = 0) => new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), h, m)
  const dia = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`
  const agenda = (eventos: Record<string, unknown>[], ahora: Date) => agendaDe(b.servicios)!.guardar(carpeta, { desde: dia, hasta: dia, eventos: eventos.map((e) => ({ dia, ...e })) }, ahora)
  const ultima = () => { const x = sb.llamadas.at(-1) ?? []; const i = x.indexOf('--append-system-prompt'); return { mensaje: x[x.length - 1] ?? '', sistema: i >= 0 ? x[i + 1] ?? '' : '' } }
  return { sb, b, carpeta, sec, a, dia, agenda, ultima }
}

describe('resumen de la mañana', () => {
  test('sin nada para decir no gasta; con agenda, una vez por día a su hora, con los choques y la nota para el aviso de antes', async () => {
    const { sb, b, carpeta, sec, a, dia, agenda, ultima } = await preparar()
    // antes de la hora y sin nada: nada
    expect(await sec.resumir(a(8, 0))).toBeUndefined()
    const llamadas = sb.llamadas.length
    const nada = await sec.resumir(a(8, 31))
    expect(nada).toMatchObject({ estado: 'salteado', dia })
    expect(sb.llamadas.length).toBe(llamadas)
    // al otro intento del mismo día, tampoco (ya salteó hoy); a pedido sí
    agenda([{ hora: '10:30', titulo: 'Dentista FAKE_RESUMEN', lugar: 'Consultorio Paz' }, { hora: '11:05', titulo: 'Llamada con Juan', con: ['Juan', 'Marta'] }, { hora: '10:15', titulo: 'Café' }], a(8, 31))
    expect(await sec.resumir(a(8, 40))).toBeUndefined()
    const r = await sec.resumir(a(8, 40), true)
    expect(r).toMatchObject({ estado: 'corriendo', manual: true })
    await esperar(() => sec.store.resumen(r!.id)?.entrega !== undefined)
    const u = ultima()
    expect(u.sistema).toContain('# Resumen de la mañana')
    expect(u.sistema).toContain('## Tu día')
    expect(u.mensaje).toContain('10:30 Dentista FAKE_RESUMEN · en Consultorio Paz')
    expect(u.mensaje).toContain('11:05 Llamada con Juan · con Juan, Marta')
    expect(u.mensaje).toContain('Se pisan:')
    expect(u.mensaje).toContain('«Dentista FAKE_RESUMEN» (10:30) con «Llamada con Juan» (11:05)')
    const res = sec.store.resumen(r!.id)!
    expect(res.estado).toBe('ok')
    expect(res.notas).toEqual([{ hora: '10:30', titulo: 'Dentista FAKE_RESUMEN', nota: 'Llevá la orden.' }])
    const e = b.servicios.entregas.una(carpeta, res.entrega!)!
    expect(e).toMatchObject({ origen: 'secretaria', estado: 'sin_revisar', titulo: 'Resumen de la mañana' })
    expect(e.ref).toBe(`secretaria:m${r!.id}`)
    const api = await llamar(b, 'GET', '/api/secretaria/resumenes/' + e.id)
    expect(api.obj).toMatchObject({ resumen: { id: r!.id, dia, estado: 'ok' }, acciones: [] })
    expect((await llamar(b, 'GET', '/api/secretaria/resumenes/999')).status).toBe(404)

    // el aviso de antes: a las 10:00, el dentista (con lugar) a las 10:30, con la nota del resumen; el café (sin lugar ni gente), no
    expect(sec.avisarAntes(a(9, 0))).toBe(0)   // falta más de una hora
    expect(sec.avisarAntes(a(10, 0))).toBe(1)
    expect(sec.avisarAntes(a(10, 5))).toBe(1)  // la llamada (con gente) entra a las 10:00 + 1 h
    expect(sec.avisarAntes(a(10, 10))).toBe(0) // cada evento, una sola vez
    const avisos = b.servicios.entregas.lista(carpeta, {}).filter((x) => /^secretaria:a\d+$/.test(String(x.ref)))
    const dentista = avisos.find((x) => String(x.titulo).includes('Dentista'))!
    expect(dentista.titulo).toMatch(/^A las .*: Dentista FAKE_RESUMEN$/)
    expect(b.servicios.entregas.una(carpeta, dentista.id)!.texto).toBe('Llevá la orden.\nDónde: Consultorio Paz')
    const llamada = avisos.find((x) => String(x.titulo).includes('Llamada'))!
    expect(llamada.titulo).toBe('En una hora: Llamada con Juan')
    expect(b.servicios.entregas.una(carpeta, llamada.id)!.texto).toBe('Con: Juan, Marta')
    expect(avisos).toHaveLength(2)
  })

  test('a pedido por la API; sin aviso de antes si la persona lo apagó', async () => {
    const { b, sec, a, agenda } = await preparar()
    const vacio = await llamar(b, 'POST', '/api/secretaria/resumir')
    expect(vacio.obj).toMatchObject({ resumen: { estado: 'salteado' }, motivo: 'Hoy no hay nada para el resumen.' })
    expect((await llamar(b, 'GET', '/api/secretaria/resumir')).status).toBe(405)
    await llamar(b, 'PUT', '/api/secretaria', { antes: false })
    agenda([{ hora: '10:30', titulo: 'Dentista', lugar: 'Consultorio' }], a(9, 0))
    expect(sec.avisarAntes(a(10, 0))).toBe(0)
    const est = await llamar(b, 'GET', '/api/secretaria')
    expect(est.obj.config).toMatchObject({ antes: false, resumen: '08:30', tope: 5 })
    expect(est.obj.config.enHablar).toBeUndefined()
    // el buen día en Hablar se prende y queda prendido cuando se cambia otra cosa
    await llamar(b, 'PUT', '/api/secretaria', { enHablar: true })
    await llamar(b, 'PUT', '/api/secretaria', { tope: 3 })
    expect((await llamar(b, 'GET', '/api/secretaria')).obj.config).toMatchObject({ enHablar: true, tope: 3, antes: false })
    await llamar(b, 'PUT', '/api/secretaria', { enHablar: false })
    expect((await llamar(b, 'GET', '/api/secretaria')).obj.config.enHablar).toBeUndefined()
    // Hablar en hilos: igual, y prender uno no toca el otro
    await llamar(b, 'PUT', '/api/secretaria', { hilos: true })
    await llamar(b, 'PUT', '/api/secretaria', { tope: 4 })
    const conHilos = (await llamar(b, 'GET', '/api/secretaria')).obj.config
    expect(conHilos).toMatchObject({ hilos: true, tope: 4 })
    expect(conHilos.enHablar).toBeUndefined()
    await llamar(b, 'PUT', '/api/secretaria', { hilos: false })
    expect((await llamar(b, 'GET', '/api/secretaria')).obj.config.hilos).toBeUndefined()
    // los pasos 3 a 5, y la tanda la ven los avisos
    await llamar(b, 'PUT', '/api/secretaria', { entregas: true, tanda: true })
    await llamar(b, 'PUT', '/api/secretaria', { soloEspera: true })
    expect((await llamar(b, 'GET', '/api/secretaria')).obj.config).toMatchObject({ entregas: true, tanda: true, soloEspera: true })
    expect((await llamar(b, 'GET', '/api/secretaria/avisos')).obj.tanda).toBe(true)
    await llamar(b, 'PUT', '/api/secretaria', { tanda: false })
    expect((await llamar(b, 'GET', '/api/secretaria/avisos')).obj.tanda).toBe(false)
    expect((await llamar(b, 'GET', '/api/secretaria')).obj.config).toMatchObject({ entregas: true, soloEspera: true })
  })
})
