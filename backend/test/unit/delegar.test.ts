// Pasar trabajo y preguntar desde la charla (delegar.ts) y el audio de la persona (audio.ts): las herramientas solo mientras
// corre un mensaje de la persona (y `delegar` para el coordinador sin la persona), la ventana para deshacer, las propuestas,
// lo programado, las tarjetas de una charla, lo que espera a la persona y la transcripción. Sin red: el claude falso responde
// y, cuando el mensaje lleva MCP_LLAMAR, hace las llamadas que se le dejan.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { accionesDe } from '../../src/acciones.js'
import { audioDe, leerWav } from '../../src/audio.js'
import { mcpDe } from '../../src/consultas.js'
import { Delegaciones, delegacionesDe, herramientasDelegar, instruccionesCharla, leerCuando, TarjetasStore } from '../../src/delegar.js'
import { OficinaStore, type Oficina } from '../../src/oficina.js'
import { SugerenciaRespuesta } from '../../src/sugerencia-respuesta.js'
import { TemaCharla } from '../../src/tema-charla.js'
import { Sandbox, esperar } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const ventanaOriginal = Delegaciones.ventana
afterEach(() => { Delegaciones.ventana = ventanaOriginal })

const consigna = 'Armá el presupuesto para Prospera con 3 licencias y soporte por 12 meses; entregá un PDF con el total y las condiciones.'
const S1 = '11111111-1111-4111-8111-111111111111'
const S2 = '22222222-2222-4222-8222-222222222222'

/** WAV PCM 16 bits mono de `segundos` (un tono). */
function wav(segundos: number, frecuencia = 16000): Buffer {
  const n = Math.round(segundos * frecuencia)
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8, 'ascii')
  b.write('fmt ', 12, 'ascii'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(frecuencia, 24); b.writeUInt32LE(frecuencia * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii'); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 8000), 44 + i * 2)
  return b
}

async function preparar() {
  const sb = new Sandbox()
  const b = arrancar(sb)
  const carpeta = await oficina(b, ['marce', 'nico', { id: 'coordi', permisos: ['coordinador'] }])
  const d = delegacionesDe(b.servicios)!
  /** Un mensaje de la persona a `agente` en la charla `session`. */
  const chat = (message: string, { agent = 'marce', session = S1 } = {}) => llamar(b, 'POST', '/api/chat', { agent, session, message })
  const tarjetas = async (session = S1) => (await llamar(b, 'GET', '/api/charlas/tarjetas', undefined, { session })).obj
  const decidir = (id: number, accion: string, opcion?: number) => llamar(b, 'POST', `/api/charlas/tarjetas/${id}`, { accion, ...(opcion !== undefined ? { opcion } : {}) })
  /** El prompt que recibió nico (el encargo), si hubo. */
  const encargoDeNico = () => sb.llamadas.find((a) => a.includes('nico') && (a[a.length - 1] ?? '').includes(consigna))
  return { sb, b, carpeta, d, chat, tarjetas, decidir, encargoDeNico }
}

describe('lógica pura', () => {
  test('leerCuando: fecha futura AAAA-MM-DDTHH:MM', () => {
    const ahora = new Date(2026, 10, 27, 10, 0)
    expect(leerCuando('2026-11-28T09:00', ahora)).toEqual({ fecha: '2026-11-28', hora: '09:00' })
    expect(leerCuando('2026-11-28 18:30', ahora)).toEqual({ fecha: '2026-11-28', hora: '18:30' })
    expect(leerCuando('2026-11-26T09:00', ahora)).toBeUndefined()
    expect(leerCuando('2026-02-30T09:00', ahora)).toBeUndefined()
    expect(leerCuando('mañana', ahora)).toBeUndefined()
  })

  test('instruccionesCharla: quién escribe, cuándo delegar o preguntar y el equipo (sin el propio agente)', () => {
    const o: Oficina = { version: 1, nombre: 'O', duenio: 'Ana', departamentos: [], agentes: [
      { id: 'marce', nombre: 'Marce', rol: 'Ventas', departamento: 'd' }, { id: 'nico', nombre: 'Nico', rol: 'Diseño', departamento: 'd' }] }
    const t = instruccionesCharla(o, o.agentes[0]!)
    expect(t).toContain('## Pasar trabajo y preguntar')
    expect(t).toContain('te escribe Ana')
    expect(t).toContain('explicito: true solo si Ana pidió')
    expect(t).toContain('- Nico (id nico): Diseño')
    expect(t).not.toContain('(id marce)')
    expect(instruccionesCharla({ ...o, agentes: [o.agentes[0]!] }, o.agentes[0]!)).toContain('no podés pasarle trabajo a nadie')
  })

  test('leerWav: duración de un WAV PCM 16 bits; otra cosa no pasa', () => {
    expect(leerWav(wav(2))?.segundos).toBeCloseTo(2, 2)
    expect(leerWav(wav(1, 48000))).toMatchObject({ frecuencia: 48000, canales: 1 })
    expect(leerWav(Buffer.from('OggS no es un wav'))).toBeUndefined()
    const ochoBits = wav(1); ochoBits.writeUInt16LE(8, 34)
    expect(leerWav(ochoBits)).toBeUndefined()
  })
})

describe('delegar desde la charla', () => {
  test('las instrucciones van como mensaje de sistema en la charla', async () => {
    const { sb, chat } = await preparar()
    expect((await chat('hola')).status).toBe(200)
    const l = sb.llamadas.at(-1)!
    const sis = l[l.indexOf('--append-system-prompt') + 1]!
    expect(sis).toContain('## Pasar trabajo y preguntar')
    expect(sis).toContain('- Nico (id nico)')
    expect(l.at(-1)).toBe('hola')
  })

  test('pedido explícito: espera la ventana, corre como encargo de nico y la tarjeta queda hecha con su entrega, debajo de la respuesta', async () => {
    Delegaciones.ventana = 0
    const { sb, chat, tarjetas, encargoDeNico, b, carpeta } = await preparar()
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'Nico', nombre: 'Presupuesto Prospera', consigna, explicito: true } }])
    const r = await chat('MCP_LLAMAR decile a Nico que arme el presupuesto')
    expect(r.status).toBe(200)
    const out = sb.salidasMCP('marce')[0] as any
    expect(JSON.parse(out.result.content[0].text)).toMatchObject({ ok: true, agente: 'nico', estado: 'esperando' })
    expect(await esperar(async () => (await tarjetas()).tarjetas[0]?.estado === 'hecha', 20)).toBe(true)
    const t = (await tarjetas()).tarjetas[0]
    // turno 1: debajo de la primera respuesta (mensaje 0 de la persona, 1 de marce)
    expect(t).toMatchObject({ tipo: 'delegacion', agente: 'marce', session: S1, turno: 1, para: 'nico', nombre: 'Presupuesto Prospera', consigna })
    expect(t.entrega).toBeGreaterThan(0)
    // el hilo: la charla donde trabajó nico (la tarjeta plegada de Hablar lo abre)
    expect(typeof t.hilo).toBe('string')
    expect(t.hilo).not.toBe(S1)
    expect(t.tePregunta).toBe(false)
    // si nico deja una pregunta abierta en ese hilo, la tarjeta lo dice («Nico te hace una pregunta»)
    new TarjetasStore(b.servicios.store.db).crear({ oficina: carpeta, agente: 'nico', sid: t.hilo, turno: 1, tipo: 'pregunta', estado: 'abierta', datos: { texto: '¿En pesos?' } })
    expect((await tarjetas()).tarjetas[0].tePregunta).toBe(true)
    expect(b.servicios.entregas.lista(carpeta, { origen: 'encargo' })[0]?.agente).toBe('nico')
    const p = encargoDeNico()!.at(-1)!
    expect(p).toContain('Encargo que Ana le pidió a Marce (Rol de marce) en una charla, para vos')
  })

  describe('solo confirmar', () => {
    /** Delega con soloConfirmar y espera a que la tarjeta termine. */
    async function confirmar(extra: string) {
      Delegaciones.ventana = 0
      const x = await preparar()
      x.sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Registro de dolor', consigna: consigna + ' ' + extra, explicito: true, soloConfirmar: true } }])
      await x.chat('MCP_LLAMAR decile a Nico que lo registre')
      expect(await esperar(async () => ['hecha', 'fallida'].includes((await x.tarjetas()).tarjetas[0]?.estado), 20)).toBe(true)
      return { ...x, t: (await x.tarjetas()).tarjetas[0] }
    }

    test('el colega confirma con un ok: la tarjeta queda hecha, sin entrega de texto, y se le pide la salida estructurada', async () => {
      const { sb, t, b, carpeta } = await confirmar('')
      expect(t).toMatchObject({ estado: 'hecha', soloConfirmar: true })
      expect(t.entrega).toBeUndefined()
      expect(b.servicios.entregas.lista(carpeta, { origen: 'encargo' })).toHaveLength(0)
      const l = sb.llamadas.find((a) => a.includes('nico') && (a[a.length - 1] ?? '').includes(consigna))!
      expect(JSON.parse(Sandbox.valor(l, '--json-schema')!).required).toEqual(['hecho', 'nota'])
    })

    test('si ve algo para sugerir, la nota es la entrega (sin repetir la confirmación)', async () => {
      const { t, b, carpeta } = await confirmar('FAKE_SUGERENCIA')
      expect(t.estado).toBe('hecha')
      expect(t.entrega).toBeGreaterThan(0)
      expect(b.servicios.entregas.lista(carpeta, { origen: 'encargo' })[0]?.texto).toBe('Te sugiero seguir anotando a las 20:00.')
    })

    test('si no pudo, la nota explica por qué y queda como entrega', async () => {
      const { t, b, carpeta } = await confirmar('FAKE_NO_PUDO')
      expect(t.entrega).toBeGreaterThan(0)
      expect(b.servicios.entregas.lista(carpeta, { origen: 'encargo' })[0]?.texto).toBe('No encontré el registro.')
    })

    test('sin soloConfirmar todo sigue igual: respuesta de texto y entrega', async () => {
      Delegaciones.ventana = 0
      const { sb, chat, tarjetas } = await preparar()
      sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: true } }])
      await chat('MCP_LLAMAR decile a Nico')
      expect(await esperar(async () => (await tarjetas()).tarjetas[0]?.estado === 'hecha', 20)).toBe(true)
      const t = (await tarjetas()).tarjetas[0]
      expect(t.soloConfirmar).toBeUndefined()
      expect(t.entrega).toBeGreaterThan(0)
    })
  })

  test('dentro de la ventana se puede deshacer y nunca corre; «ya» lo lanza sin esperar', async () => {
    Delegaciones.ventana = 300
    const { sb, chat, tarjetas, decidir, encargoDeNico } = await preparar()
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: true } }])
    await chat('MCP_LLAMAR decile a Nico')
    const t = (await tarjetas()).tarjetas[0]
    expect(t.estado).toBe('esperando')
    expect((await decidir(t.id, 'cancelar')).status).toBe(200)
    expect((await tarjetas()).tarjetas[0].estado).toBe('cancelada')
    expect((await decidir(t.id, 'cancelar')).status).toBe(409)
    expect(encargoDeNico()).toBeUndefined()
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: true } }])
    await chat('MCP_LLAMAR otra vez')
    const t2 = (await tarjetas()).tarjetas[1]
    expect(t2.turno).toBe(3)
    expect((await decidir(t2.id, 'ya')).status).toBe(200)
    expect(await esperar(async () => (await tarjetas()).tarjetas[1].estado === 'hecha', 20)).toBe(true)
  })

  test('deducido: queda como propuesta (y en lo que te espera) hasta que se confirma o se descarta', async () => {
    Delegaciones.ventana = 0
    const { sb, b, chat, tarjetas, decidir, encargoDeNico } = await preparar()
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: false } }])
    await chat('MCP_LLAMAR habría que ver lo del presupuesto')
    const t = (await tarjetas()).tarjetas[0]
    expect(t.estado).toBe('propuesta')
    expect((await llamar(b, 'GET', '/api/charlas/pendientes')).obj.tarjetas.map((x: any) => x.id)).toEqual([t.id])
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(1)
    await new Promise((x) => setTimeout(x, 200))
    expect(encargoDeNico()).toBeUndefined()
    expect((await decidir(t.id, 'confirmar')).status).toBe(200)
    expect(await esperar(async () => (await tarjetas()).tarjetas[0].estado === 'hecha', 20)).toBe(true)
    expect((await decidir(t.id, 'confirmar')).status).toBe(409)
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(0)
  })

  test('deducido con el juez activo: si lo deja pasar sale solo con la ventana de «Deshacer»; deshacerlo le enseña al juez', async () => {
    Delegaciones.ventana = 300
    const { sb, b, chat, tarjetas, decidir, encargoDeNico } = await preparar()
    expect((await llamar(b, 'PUT', '/api/decisiones/modo', { modo: 'activo' })).obj).toEqual({ modo: 'activo', apagado: false })
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: false } }])
    await chat('MCP_LLAMAR habría que ver lo del presupuesto')
    expect(JSON.parse((sb.salidasMCP('marce')[0] as any).result.content[0].text).aviso).toContain('si el juez de la oficina ve que no hace falta preguntar')
    expect(await esperar(async () => (await tarjetas()).tarjetas[0]?.estado === 'esperando', 15)).toBe(true)
    const t = (await tarjetas()).tarjetas[0]
    const dec = async () => (await llamar(b, 'GET', '/api/decisiones')).obj.decisiones[0]
    expect(await dec()).toMatchObject({ herramienta: 'delegar', tarjeta: t.id, auto: true, resultado: 'aprobada', veredicto: 'ejecutar', modo: 'activo' })
    expect((await decidir(t.id, 'cancelar')).status).toBe(200)
    expect(encargoDeNico()).toBeUndefined()
    expect(await dec()).toMatchObject({ revocada: true, coincide: false })
    expect((await llamar(b, 'GET', '/api/decisiones/resumen')).obj).toMatchObject({ auto: 1, deshechas: 1, modo: 'activo' })
  })

  test('mientras el juez mira la propuesta la charla lo sabe (para volver a mirar); cuando la deja pasar, la tarjeta lo dice', async () => {
    Delegaciones.ventana = 300
    const { sb, b, chat, tarjetas } = await preparar()
    expect((await llamar(b, 'PUT', '/api/decisiones/modo', { modo: 'activo' })).status).toBe(200)
    sb.modo('juez', 'puerta')
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: false } }])
    await chat('MCP_LLAMAR habría que ver lo del presupuesto')
    const r = await tarjetas()
    expect(r.juezPensando).toBe(true)
    expect(r.tarjetas[0]).toMatchObject({ estado: 'propuesta', juezMira: true })
    sb.abrirPuerta()
    expect(await esperar(async () => (await tarjetas()).tarjetas[0]?.estado === 'esperando', 15)).toBe(true)
    const r2 = await tarjetas()
    expect(r2.juezPensando).toBe(false)
    expect(r2.tarjetas[0]).toMatchObject({ auto: true })
    expect(r2.tarjetas[0].juezMira).toBeUndefined()
  })

  test('en la Bandeja: mientras el juez mira, la propuesta lo dice; cuando la deja pasar, va al renglón «para leer» del juez hasta que se mira o se deshace', async () => {
    Delegaciones.ventana = 300
    const { sb, b, chat, tarjetas, decidir } = await preparar()
    const pend = async () => (await llamar(b, 'GET', '/api/charlas/pendientes')).obj
    expect((await llamar(b, 'PUT', '/api/decisiones/modo', { modo: 'activo' })).status).toBe(200)
    sb.modo('juez', 'puerta')
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: false } }])
    await chat('MCP_LLAMAR habría que ver lo del presupuesto')
    const p1 = await pend()
    expect(p1.juezPensando).toBe(true)
    expect(p1.tarjetas[0]).toMatchObject({ estado: 'propuesta', juezMira: true })
    expect(p1.juez).toBeNull()
    sb.abrirPuerta()
    expect(await esperar(async () => (await tarjetas()).tarjetas[0]?.estado === 'esperando', 15)).toBe(true)
    const p2 = await pend()
    expect(p2.juezPensando).toBe(false)
    expect(p2.tarjetas).toEqual([])
    const t = (await tarjetas()).tarjetas[0]
    expect(p2.juez).toMatchObject({ sinLeer: 1, titulos: ['Presupuesto'] })
    // el detalle: lo que dejó pasar, con a dónde ir
    const dj = (await llamar(b, 'GET', '/api/charlas/juez')).obj
    expect(dj.hechas).toEqual([expect.objectContaining({ tipo: 'delegacion', id: t.id, agente: 'marce', session: S1, para: 'nico', titulo: 'Presupuesto', estado: 'esperando' })])
    // cancelada: sale del renglón, y en el detalle queda como deshecha
    expect((await decidir(t.id, 'cancelar')).status).toBe(200)
    expect((await pend()).juez).toBeNull()
    expect((await llamar(b, 'GET', '/api/charlas/juez')).obj.hechas).toEqual([expect.objectContaining({ id: t.id, estado: 'deshecha' })])
  })

  test('en observador no hay nada que esperar del juez', async () => {
    const { sb, chat, tarjetas } = await preparar()
    sb.modo('juez', 'puerta')
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: false } }])
    await chat('MCP_LLAMAR habría que ver lo del presupuesto')
    expect((await tarjetas()).juezPensando).toBe(false)
    sb.abrirPuerta()
  })

  test('el juez la dejó pasar mientras la persona veía la propuesta: «Pasárselo» la arranca y «Descartar» la frena, sin error', async () => {
    Delegaciones.ventana = 300
    const { sb, b, chat, tarjetas, decidir, encargoDeNico } = await preparar()
    expect((await llamar(b, 'PUT', '/api/decisiones/modo', { modo: 'activo' })).status).toBe(200)
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: false } }])
    await chat('MCP_LLAMAR habría que ver lo del presupuesto')
    expect(await esperar(async () => (await tarjetas()).tarjetas[0]?.estado === 'esperando', 15)).toBe(true)
    const t = (await tarjetas()).tarjetas[0]
    // la interfaz todavía mostraba «Pasárselo»: sale ya, sin esperar la ventana
    expect((await decidir(t.id, 'confirmar')).status).toBe(200)
    expect(await esperar(async () => (await tarjetas()).tarjetas[0].estado === 'hecha', 20)).toBe(true)
    expect(encargoDeNico()).toBeDefined()
    // ya hecha: confirmar de nuevo tampoco es un error
    expect((await decidir(t.id, 'confirmar')).status).toBe(200)
    // otra que deja pasar: «Descartar» desde la propuesta vieja la frena como «Deshacer»
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Otra', consigna, explicito: false } }])
    await chat('MCP_LLAMAR y lo otro')
    expect(await esperar(async () => (await tarjetas()).tarjetas[1]?.estado === 'esperando', 15)).toBe(true)
    const t2 = (await tarjetas()).tarjetas[1]
    expect((await decidir(t2.id, 'descartar')).status).toBe(200)
    expect((await tarjetas()).tarjetas[1].estado).toBe('cancelada')
    const dec = (await llamar(b, 'GET', '/api/decisiones')).obj.decisiones.find((d: any) => d.tarjeta === t2.id)
    expect(dec).toMatchObject({ auto: true, revocada: true })
  })

  test('deducido con el juez activo que dice preguntar: queda como propuesta; confirmarla resuelve la decisión', async () => {
    Delegaciones.ventana = 0
    const { sb, b, chat, tarjetas, decidir } = await preparar()
    sb.responder('juez', '{"preguntar":true,"razon":"No lo pidió."}')
    expect((await llamar(b, 'PUT', '/api/decisiones/modo', { modo: 'activo' })).status).toBe(200)
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: false } }])
    await chat('MCP_LLAMAR habría que ver lo del presupuesto')
    const dec = async () => (await llamar(b, 'GET', '/api/decisiones')).obj.decisiones[0]
    expect(await esperar(async () => (await dec())?.veredicto === 'preguntar', 15)).toBe(true)
    const t = (await tarjetas()).tarjetas[0]
    expect(t.estado).toBe('propuesta')
    expect((await decidir(t.id, 'confirmar')).status).toBe(200)
    expect(await dec()).toMatchObject({ auto: false, resultado: 'aprobada' })
  })

  test('para más adelante: queda como tarea única en oficina.json; cancelar la saca', async () => {
    const { sb, chat, tarjetas, decidir, carpeta } = await preparar()
    const manana = new Date(Date.now() + 86400_000)
    const dia = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, '0')}-${String(manana.getDate()).padStart(2, '0')}`
    sb.llamadasMCP('marce', [{ name: 'delegar', arguments: { agente: 'nico', nombre: 'Presupuesto', consigna, explicito: true, cuando: `${dia}T09:00` } }])
    await chat('MCP_LLAMAR que Nico lo haga mañana a las 9')
    expect(await esperar(async () => (await tarjetas()).tarjetas[0]?.estado === 'programada', 5)).toBe(true)
    const t = (await tarjetas()).tarjetas[0]
    const tarea = OficinaStore.leer(carpeta).tareas!.find((x) => x.id === t.tarea)!
    expect(tarea).toMatchObject({ agente: 'nico', nombre: 'Presupuesto', fecha: dia, hora: '09:00', activa: true })
    expect(tarea.consigna).toContain(consigna)
    expect((await decidir(t.id, 'cancelar')).status).toBe(200)
    expect(OficinaStore.leer(carpeta).tareas!.some((x) => x.id === t.tarea)).toBe(false)
  })

  test('errores: a sí mismo, alguien que no está, consigna corta, sin «explicito», fecha mala, más de 3', async () => {
    Delegaciones.ventana = 300
    const { sb, chat, tarjetas } = await preparar()
    const d = (args: Record<string, unknown>) => ({ name: 'delegar', arguments: { agente: 'nico', nombre: 'X', consigna, explicito: true, ...args } })
    sb.llamadasMCP('marce', [d({ agente: 'marce' }), d({ agente: 'nadie' }), d({ consigna: 'hacelo' }), d({ explicito: undefined }), d({ cuando: 'mañana' }), d({}), d({}), d({}), d({})])
    await chat('MCP_LLAMAR muchas cosas')
    const s = sb.salidasMCP('marce') as any[]
    const textos = s.map((x) => x.result.content[0].text as string)
    expect(s.slice(0, 5).every((x) => x.result.isError)).toBe(true)
    expect(textos[0]).toContain('No podés delegarte a vos')
    expect(textos[1]).toContain('No hay nadie «nadie»')
    expect(textos[2]).toContain('muy corta')
    expect(textos[3]).toContain('explicito')
    expect(textos[4]).toContain('cuando')
    expect(s.slice(5, 8).every((x) => !x.result.isError)).toBe(true)
    expect(textos[8]).toContain('Ya delegaste 3')
    expect((await tarjetas()).tarjetas).toHaveLength(3)
  })
})

describe('preguntar', () => {
  test('la pregunta queda abierta (y en lo que te espera); responder devuelve el mensaje para la charla, que la cierra', async () => {
    const { sb, b, chat, tarjetas, decidir } = await preparar()
    sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: '¿Presupuesto formal o mail?', opciones: [{ texto: 'Presupuesto formal', detalle: 'Nico lo arma' }, { texto: 'Un mail' }, { texto: '' }] } }])
    await chat('MCP_LLAMAR mandale los precios a Prospera')
    const t = (await tarjetas()).tarjetas[0]
    expect(t).toMatchObject({ tipo: 'pregunta', estado: 'abierta', texto: '¿Presupuesto formal o mail?', opciones: [{ texto: 'Presupuesto formal', detalle: 'Nico lo arma' }, { texto: 'Un mail' }] })
    expect((await llamar(b, 'GET', '/api/charlas/pendientes')).obj.tarjetas).toHaveLength(1)
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(1)
    // «Ahora no»: sigue en la lista, marcada hasta mañana, y no cuenta; «Deshacer» la vuelve a contar
    expect((await llamar(b, 'POST', '/api/charlas/posponer', {})).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/charlas/posponer', { tarjeta: t.id, hasta: new Date(Date.now() - 1000).toISOString() })).status).toBe(400)
    const pos = await llamar(b, 'POST', '/api/charlas/posponer', { tarjeta: t.id })
    expect(pos.status).toBe(200)
    const manana = new Date(pos.obj.hasta)
    expect(manana.getHours()).toBe(9)
    expect(manana.getTime()).toBeGreaterThan(Date.now())
    expect((await llamar(b, 'GET', '/api/charlas/pendientes')).obj.tarjetas[0].pospuesta).toBe(pos.obj.hasta)
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(0)
    expect((await llamar(b, 'POST', '/api/charlas/posponer', { tarjeta: t.id, volver: true })).status).toBe(200)
    expect((await llamar(b, 'GET', '/api/charlas/pendientes')).obj.tarjetas[0].pospuesta).toBeUndefined()
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(1)
    expect((await decidir(t.id, 'responder', 7)).status).toBe(400)
    const r = await decidir(t.id, 'responder', 1)
    expect(r.status).toBe(200)
    expect(r.obj.mensaje).toEqual({ agente: 'marce', session: S1, texto: 'Elijo: Un mail' })
    expect(r.obj.tarjeta).toMatchObject({ estado: 'abierta', elegida: 1 })
    // la interfaz manda ese mensaje en la charla: la pregunta queda respondida
    await chat('Elijo: Un mail')
    expect((await tarjetas()).tarjetas[0]).toMatchObject({ estado: 'respondida', elegida: 1 })
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(0)
    expect((await decidir(t.id, 'responder', 0)).status).toBe(409)
  })

  test('descartar una pregunta la saca de lo que te espera, sin mensaje para el agente; ya no se puede contestar', async () => {
    const { sb, b, chat, tarjetas, decidir } = await preparar()
    sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: '¿Qué parte querés simplificar?', opciones: [{ texto: 'La app' }, { texto: 'Los conceptos' }] } }])
    await chat('MCP_LLAMAR mandale los precios a Prospera')
    const t = (await tarjetas()).tarjetas[0]
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(1)
    const r = await decidir(t.id, 'descartar')
    expect(r.status).toBe(200)
    expect(r.obj.mensaje).toBeUndefined()
    expect((await tarjetas()).tarjetas[0]).toMatchObject({ estado: 'descartada' })
    expect((await llamar(b, 'GET', '/api/charlas/pendientes')).obj.tarjetas).toHaveLength(0)
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(0)
    expect((await decidir(t.id, 'descartar')).status).toBe(409)
    expect((await decidir(t.id, 'responder', 0)).status).toBe(409)
  })

  test('la sugerencia de respuesta: una sola llamada al abrirla, queda en la tarjeta y viaja con lo pendiente', async () => {
    const { sb, b, chat, tarjetas } = await preparar()
    sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: '¿Lo mando hoy?' } }])
    await chat('MCP_LLAMAR mandale los precios a Prospera')
    const t = (await tarjetas()).tarjetas[0]
    const antes = sb.llamadas.length
    const [r1, r2] = await Promise.all([llamar(b, 'GET', `/api/charlas/tarjetas/${t.id}/sugerencia`), llamar(b, 'GET', `/api/charlas/tarjetas/${t.id}/sugerencia`)])
    expect(r1.obj.sugerencia).toEqual({ texto: 'Conviene el mail: es más rápido.', respuestas: ['Sí, dale', 'No, esperá'] })
    expect(r2.obj.sugerencia).toEqual(r1.obj.sugerencia)
    expect((await llamar(b, 'GET', `/api/charlas/tarjetas/${t.id}/sugerencia`)).obj.sugerencia).toEqual(r1.obj.sugerencia)
    expect(sb.llamadas.length).toBe(antes + 1)
    const prompt = sb.llamadas[antes]!.at(-1)!
    expect(prompt).toContain('¿Lo mando hoy?')
    expect(prompt).toContain('mandale los precios a Prospera')
    expect((await llamar(b, 'GET', '/api/charlas/pendientes')).obj.tarjetas[0].sugerencia).toEqual(r1.obj.sugerencia)
    expect((await llamar(b, 'GET', '/api/charlas/tarjetas/9999/sugerencia')).status).toBe(404)
  })

  test('la sugerencia: sin base no sugiere (y no vuelve a preguntar); con opciones dice cuál; si el modelo falla, 502 y se puede reintentar', async () => {
    const { sb, b, chat, tarjetas } = await preparar()
    sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: '¿Cuánto le cobramos?' } }])
    await chat('MCP_LLAMAR mandale los precios a Prospera')
    const t = (await tarjetas()).tarjetas[0]
    sb.responder('sugerencia', 'no sé')
    expect((await llamar(b, 'GET', `/api/charlas/tarjetas/${t.id}/sugerencia`)).status).toBe(502)
    sb.responder('sugerencia', '{"sugerir":false}')
    const antes = sb.llamadas.length
    expect((await llamar(b, 'GET', `/api/charlas/tarjetas/${t.id}/sugerencia`)).obj).toEqual({ sugerencia: null })
    expect((await llamar(b, 'GET', `/api/charlas/tarjetas/${t.id}/sugerencia`)).obj).toEqual({ sugerencia: null })
    expect(sb.llamadas.length).toBe(antes + 1)
    expect(SugerenciaRespuesta.parsear('{"sugerir":true,"opcion":2,"texto":"Es lo que pidió.","respuestas":["x"]}', 2)).toEqual({ texto: 'Es lo que pidió.', respuestas: [], opcion: 1 })
    expect(SugerenciaRespuesta.parsear('{"sugerir":true,"opcion":5,"texto":""}', 2)).toBeNull()
    expect(SugerenciaRespuesta.parsear('{"sugerir":true,"texto":"","respuestas":["Sí","sí","No"," "]}')).toEqual({ texto: '', respuestas: ['Sí', 'No'] })
    expect(SugerenciaRespuesta.parsear('nada')).toBeUndefined()
  })

  test('una sola pregunta por mensaje; un mensaje en otra charla no la cierra', async () => {
    const { sb, chat, tarjetas } = await preparar()
    sb.llamadasMCP('marce', [{ name: 'preguntar', arguments: { texto: 'a' } }, { name: 'preguntar', arguments: { texto: 'b' } }])
    await chat('MCP_LLAMAR algo')
    expect((sb.salidasMCP('marce') as any[])[1].result.isError).toBe(true)
    expect((await tarjetas()).tarjetas).toHaveLength(1)
    await chat('otra cosa', { session: S2 })
    expect((await tarjetas()).tarjetas[0].estado).toBe('abierta')
  })
})

describe('cuándo existen las herramientas', () => {
  test('solo mientras corre un mensaje de la persona en esa charla; el coordinador sin la persona solo delega', async () => {
    const { b, carpeta, d } = await preparar()
    const s = b.servicios
    const id = (agente: string, perfil = 'agente', interactivo = false) => ({ oficina: carpeta, agente, sid: S1, perfil, interactivo })
    expect(herramientasDelegar(s, 't', id('marce'))).toBeUndefined()
    expect(herramientasDelegar(s, 't', id('marce', 'agente', true))).toBeUndefined()   // una reunión: interactivo, pero no es su charla
    expect(herramientasDelegar(s, 't', id('coordi', 'coordinador'))?.definiciones.map((x) => x.name)).toEqual(['delegar'])
    expect(herramientasDelegar(s, 't', id('coordi', 'coordinador', true))).toBeUndefined()
    d.empezarCharla(carpeta, 'marce', S1)
    expect(herramientasDelegar(s, 't', id('marce', 'agente', true))?.definiciones.map((x) => x.name)).toEqual(['delegar', 'preguntar'])
    expect(herramientasDelegar(s, 't', { ...id('marce', 'agente', true), sid: S2 })).toBeUndefined()
    expect(herramientasDelegar(s, 't', id('nico', 'agente', true))).toBeUndefined()
    d.terminarCharla(carpeta, 'marce', S1)
    expect(herramientasDelegar(s, 't', id('marce', 'agente', true))).toBeUndefined()
  })

  test('una tarea programada de un agente común no tiene delegar', async () => {
    const { b, carpeta } = await preparar()
    const mcp = mcpDe(b.servicios)!
    const ident = { oficina: carpeta, agente: 'marce', sid: S1, perfil: 'agente' }
    const h = mcp.consultas.herramientas(mcp.tokens.emitir(ident), ident)
    expect(h.definiciones.map((x) => x.name)).not.toContain('delegar')
    expect(await h.llamar('delegar', { agente: 'nico', nombre: 'X', consigna })).toBeUndefined()
  })
})

describe('tarjetas de una charla', () => {
  test('las propuestas de acción de la charla van con el índice de la respuesta debajo de la que van', async () => {
    const { b, carpeta, chat, tarjetas } = await preparar()
    await chat('primero')
    const ac = accionesDe(b.servicios)!.crear({ oficina: carpeta, agente: 'marce', sid: S1, herramienta: 'mcp__x__create_event', resumen: 'Crear el evento', detalle: '{}', entrega: 1 })!
    await chat('segundo')
    const r = await tarjetas()
    expect(r.acciones.map((a: any) => [a.id, a.turno])).toEqual([[ac.id, 2]])
    expect((await llamar(b, 'GET', '/api/charlas/tarjetas', undefined, { session: 'x' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/charlas/tarjetas/999', { accion: 'cancelar' })).status).toBe(404)
  })
})

describe('audio', () => {
  test('transcribe un WAV con el transcriptor y borra el archivo temporal', async () => {
    const { b } = await preparar()
    const a = audioDe(b.servicios)!
    const vistos: string[] = []
    a.transcribir = async (archivo) => { vistos.push(archivo); expect(fs.existsSync(archivo)).toBe(true); return '  decile a Nico   que revise el contrato ' }
    const r = await llamar(b, 'POST', '/api/audio/transcribir', { wav: wav(1.5).toString('base64') })
    expect(r.status).toBe(200)
    expect(r.obj.texto).toBe('decile a Nico que revise el contrato')
    expect(path.basename(path.dirname(vistos[0]!))).toBe('audio-tmp')
    expect(fs.existsSync(vistos[0]!)).toBe(false)
  })

  test('rechazos: no es WAV, muy corto, sin transcriptor, falla, no se entendió nada', async () => {
    const { b } = await preparar()
    const a = audioDe(b.servicios)!
    const post = (w: Buffer) => llamar(b, 'POST', '/api/audio/transcribir', { wav: w.toString('base64') })
    a.transcribir = async () => 'hola'
    expect((await post(Buffer.from('nada'))).status).toBe(400)
    expect((await post(wav(0.1))).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/audio/transcribir', {})).status).toBe(400)
    expect((await llamar(b, 'GET', '/api/audio/transcribir')).status).toBe(405)
    a.transcribir = undefined
    expect((await post(wav(1))).status).toBe(503)
    a.transcribir = async () => { throw new Error('sin motor') }
    const f = await post(wav(1))
    expect(f.status).toBe(503)
    expect(f.obj.error).toContain('sin motor')
    a.transcribir = async () => '   '
    expect((await post(wav(1))).status).toBe(422)
  })
})

describe('el tema de «Hablar»', () => {
  test('después de una pausa: sigue con el tema o es otro; si es otro, el título queda para la sesión nueva', async () => {
    const { sb, b, chat } = await preparar()
    await chat('¿con qué se pega un rompecabezas?')
    const antes = sb.llamadas.length
    const sigue = await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', session: S1, nueva: S2, texto: '¿y va atrás o adelante?' })
    expect(sigue.obj).toEqual({ sigue: true })
    expect(sb.llamadas.length).toBe(antes + 1)
    const prompt = sb.llamadas[antes]!.at(-1)!
    expect(prompt).toContain('rompecabezas')
    expect(prompt).toContain('¿y va atrás o adelante?')
    const otro = await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', session: S1, nueva: S2, texto: 'acordame de comprar PAN' })
    expect(otro.obj).toEqual({ sigue: false, titulo: 'Comprar pan' })
    await chat('acordame de comprar PAN', { session: S2 })
    const ses = (await llamar(b, 'GET', '/api/sesiones', undefined, { agent: 'marce' })).obj.sesiones
    expect(ses.find((s: any) => s.session === S2).titulo).toBe('Comprar pan')
    expect(ses.find((s: any) => s.session === S1).titulo).toBe('¿con qué se pega un rompecabezas?')
  })

  test('fuera de Hablar: el prompt dice el rol, el título no se guarda solo y se pone con «poner» al elegir «Nueva charla»', async () => {
    const { sb, b, chat } = await preparar()
    await chat('¿con qué se pega un rompecabezas?')
    const antes = sb.llamadas.length
    const otro = await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', session: S1, nueva: S2, texto: 'acordame de comprar PAN', hablar: false })
    expect(otro.obj).toEqual({ sigue: false, titulo: 'Comprar pan' })
    const prompt = sb.llamadas[antes]!.at(-1)!
    expect(prompt).not.toContain('su secretaria')
    expect(prompt).toContain('charla aparte')
    await chat('acordame de comprar PAN', { session: S2 })
    let ses = (await llamar(b, 'GET', '/api/sesiones', undefined, { agent: 'marce' })).obj.sesiones
    expect(ses.find((s: any) => s.session === S2).titulo).toBe('acordame de comprar PAN')
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', poner: true, nueva: S2, titulo: 'Comprar pan' })).obj).toEqual({ ok: true })
    ses = (await llamar(b, 'GET', '/api/sesiones', undefined, { agent: 'marce' })).obj.sesiones
    expect(ses.find((s: any) => s.session === S2).titulo).toBe('Comprar pan')
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', poner: true, nueva: 'x', titulo: 'a' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'nadie', poner: true, nueva: S2, titulo: 'a' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', poner: true, nueva: S2, titulo: ' ' })).status).toBe(400)
  })

  test('un tema vacío sigue sin preguntar; datos de más o de menos, 400; si el modelo no contesta algo que se entienda, 502', async () => {
    const { sb, b, chat } = await preparar()
    const antes = sb.llamadas.length
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', session: S1, texto: 'hola' })).obj).toEqual({ sigue: true })
    expect(sb.llamadas.length).toBe(antes)
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'nadie', session: S1, texto: 'hola' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', session: 'x', texto: 'hola' })).status).toBe(400)
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', session: S1, texto: ' ' })).status).toBe(400)
    expect((await llamar(b, 'GET', '/api/charlas/tema')).status).toBe(405)
    await chat('algo')
    sb.responder('tema', 'no sé')
    expect((await llamar(b, 'POST', '/api/charlas/tema', { agent: 'marce', session: S1, texto: 'otra cosa' })).status).toBe(502)
  })

  test('parsear', () => {
    expect(TemaCharla.parsear('{"sigue":true,"titulo":"x"}')).toEqual({ sigue: true })
    expect(TemaCharla.parsear('Listo: {"sigue":false,"titulo":"  \\"Turno del   dentista.\\" "}')).toEqual({ sigue: false, titulo: 'Turno del dentista' })
    expect(TemaCharla.parsear('{"sigue":false}')).toEqual({ sigue: false })
    expect(TemaCharla.parsear('{"sigue":"no"}')).toBeUndefined()
    expect(TemaCharla.parsear('nada')).toBeUndefined()
  })
})
