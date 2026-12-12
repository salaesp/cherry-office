// Lo que está pasando ahora (Live Updates de Android): qué entra, cómo se dice y cómo llega a la app por los avisos.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { charlaLargaMs, enCurso, type DatosEnCurso, type Vivo } from '../../src/en-curso.js'
import { AvisosPush } from '../../src/push.js'

const ahora = 1_800_000_000_000
const base = (d: Partial<DatosEnCurso> = {}): DatosEnCurso => ({
  ahora,
  agentes: [{ id: 'clara', nombre: 'Clara', color: '#3f5f86' }, { id: 'martin', nombre: 'Martín' }],
  actividad: new Map(), delegaciones: [], ...d,
})

describe('enCurso', () => {
  test('una delegación en sus segundos para deshacer cuenta para atrás, con Deshacer y Arrancar ya', () => {
    const v = enCurso(base({ delegaciones: [{ id: 7, agente: 'clara', sid: 's1', estado: 'esperando', creado: 0,
      datos: { para: 'martin', nombre: 'anotar 2 gastos', empieza: ahora / 1000 + 45 } }] }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-delegacion-7', tipo: 'delegacion', titulo: 'Clara le pasa a Martín: anotar 2 gastos',
      hasta: ahora + 45_000, url: '/?movil=1#/equipo/clara/s1', agente: { nombre: 'Clara', color: '#3f5f86' } })])
    expect(v[0]!.botones!.map((b) => b.id)).toEqual(['cancelar', 'ya'])
  })

  test('la programada para más tarde y la que ya pasó hace rato no se muestran', () => {
    const v = enCurso(base({ delegaciones: [
      { id: 1, agente: 'clara', sid: '', estado: 'esperando', creado: 0, datos: { para: 'martin', nombre: 'x', empieza: ahora / 1000 + 45, cuando: { fecha: '2027-01-01', hora: '09:00' } } },
      { id: 2, agente: 'clara', sid: '', estado: 'esperando', creado: 0, datos: { para: 'martin', nombre: 'x', empieza: ahora / 1000 - 60 } },
    ] }))
    expect(v).toEqual([])
  })

  test('corriendo: mismo tag, ahora con lo que hace el que la recibió; sin persona no se muestra', () => {
    const v = enCurso(base({
      actividad: new Map([['martin', { estado: 'leyendo', origen: 'tarea', desde: ahora - 5_000 }]]),
      delegaciones: [
        { id: 7, agente: 'clara', sid: 's1', estado: 'corriendo', creado: 0, datos: { para: 'martin', nombre: 'el presupuesto', empieza: ahora / 1000 - 30 } },
        { id: 8, agente: 'clara', sid: 's1', estado: 'corriendo', creado: 0, datos: { para: 'martin', nombre: 'otra', sinPersona: true } },
      ],
    }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-delegacion-7', tipo: 'encargo', titulo: 'Martín: el presupuesto', texto: 'Leyendo…',
      desde: ahora - 30_000, indeterminado: true })])
  })

  test('una respuesta en la charla aparece recién pasado un rato (charlaLargaMs)', () => {
    const corta = enCurso(base({ actividad: new Map([['clara', { estado: 'escribiendo', origen: 'chat', desde: ahora - charlaLargaMs + 1_000, sid: 's9' }]]) }))
    expect(corta).toEqual([])
    const larga = enCurso(base({ actividad: new Map([['clara', { estado: 'escribiendo', origen: 'chat', desde: ahora - charlaLargaMs, sid: 's9' }]]) }))
    expect(larga).toEqual([expect.objectContaining({ tag: 'vivo-charla-clara', titulo: 'Clara te está respondiendo', texto: 'Escribiendo…', url: '/?movil=1#/equipo/clara/s9' })])
  })

  test('la revisión que pediste nombra las fuentes; la automática no se muestra', () => {
    const datos = { secretaria: 'clara', nombreFuente: (id: string) => ({ gmail: 'Mails', whatsapp: 'WhatsApp', drive: 'Drive' })[id] ?? id,
      actividad: new Map([['clara', { estado: 'leyendo', origen: 'tarea', desde: ahora }]]) }
    const v = enCurso(base({ ...datos, revision: { id: 3, fuentes: ['gmail', 'whatsapp', 'drive'], manual: true, creada: ahora / 1000 - 20 } }))
    expect(v).toEqual([expect.objectContaining({ tag: 'vivo-revision-3', titulo: 'Clara está revisando', texto: 'Mails, WhatsApp y Drive · Leyendo…', chip: 'Revisa' })])
    expect(enCurso(base({ ...datos, revision: { id: 3, fuentes: ['gmail'], manual: false, creada: 0 } }))).toEqual([])
  })
})

describe('los vivos en los avisos de Android', () => {
  test('la app nueva los recibe al cambiar; la vieja no; Deshacer frena la delegación', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))
    let vivos: Vivo[] = []
    const pedidos: [string, string][] = []
    const router = { handle: async (m: string, ruta: string, _q: object, cuerpo?: Buffer) => {
      if (m === 'POST') pedidos.push([ruta, cuerpo ? cuerpo.toString() : ''])
      if (ruta === '/api/en-curso') return { status: 200, json: Buffer.from(JSON.stringify({ vivos })) }
      return { status: 200, json: Buffer.from('{}') }
    } }
    const push = new AvisosPush({ dir, router: () => router, nombre: (id) => id, cadaMs: 60_000, fetch: async () => { throw new Error('no va por la red') } })
    push.suscribir({ nativo: { id: 'abcd1234-ef' } })
    push.parar()
    const r0 = await push.esperar('abcd1234-ef', '0', push.epoca, 0, '') as { vivos: Vivo[]; vivosVersion: string }
    expect(r0.vivos).toEqual([])
    // sin cambios, la app que ya tiene esta versión queda esperando
    const espera = push.esperar('abcd1234-ef', '0', push.epoca, 5000, r0.vivosVersion) as Promise<{ vivos: Vivo[]; vivosVersion: string }>
    vivos = [{ tag: 'vivo-delegacion-7', tipo: 'delegacion', titulo: 'Clara le pasa a Martín: x', texto: '', url: '/', hasta: 1 }]
    await push.mirarVivos()
    const r1 = await espera
    expect(r1.vivos.map((v) => v.tag)).toEqual(['vivo-delegacion-7'])
    expect(r1.vivosVersion).not.toBe(r0.vivosVersion)
    // la app vieja (sin `vivos`) no los recibe
    expect(await push.esperar('abcd1234-ef', '0', push.epoca, 0)).not.toHaveProperty('vivos')
    vivos = []
    await push.accion({ aviso: 'vivo-delegacion-7', accion: 'cancelar' })
    expect(pedidos).toEqual([['/api/charlas/tarjetas/7', '{"accion":"cancelar"}']])
    expect((await push.esperar('abcd1234-ef', '0', push.epoca, 0, r1.vivosVersion) as { vivos: Vivo[] }).vivos).toEqual([])
    await expect(push.accion({ aviso: 'vivo-delegacion-7', accion: 'borrar' })).rejects.toThrow(/no existe/)
    await expect(push.accion({ aviso: 'vivo-charla-clara', accion: 'cancelar' })).rejects.toThrow(/no existe/)
    push.desuscribir('nativo:abcd1234-ef')
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
