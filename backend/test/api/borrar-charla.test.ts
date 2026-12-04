// Borrar una charla con lo que dejó (borrar-charla.ts): mensajes, entregas y sus archivos nuevos, adjuntos, avisos y, si se
// pide, las tareas que nacieron en ella. Lo que el agente escribió fuera de entregables queda, y el plan lo avisa.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { Fix, U, chat, historial, lista, llamar, msgs, str } from '../support/sandbox.js'

const b64 = (s: string) => Buffer.from(s).toString('base64')

describe('Borrar charla (API)', () => {
  test('el plan cuenta lo que se va y lo que queda; al borrar desaparece la charla, su entrega, sus archivos y sus avisos', async () => {
    const f = await Fix.crear({ agentes: [{ id: 'marce', depto: 'direccion' }] })
    // charla A: un adjunto, una entrega y un archivo escrito fuera de entregables
    const adj = await llamar(f.b, 'POST', '/api/chat', { body: { agent: 'marce', message: 'mirá', session: U.a, archivos: [{ nombre: 'nota.txt', base64: b64('hola') }] } })
    expect(adj.status).toBe(200)
    expect((await chat(f.b, { agent: 'marce', message: 'ENTREGA:archivos/entregables/informe.md', session: U.a })).status).toBe(200)
    expect((await chat(f.b, { agent: 'marce', message: 'ENTREGA:archivos/borrador.md', session: U.a })).status).toBe(200)
    // charla B, que no se toca
    expect((await chat(f.b, { agent: 'marce', message: 'ENTREGA:archivos/entregables/otro.md', session: U.b })).status).toBe(200)
    // una tarea que nació en la charla A
    const o = f.oficinaJSON()
    o.tareas = [{ id: 'resumen', agente: 'marce', nombre: 'Resumen semanal', consigna: 'Armá el resumen', dias: [1], hora: '09:00', activa: true, origen: { chat: U.a } }]
    fs.writeFileSync(f.ruta('oficina.json'), JSON.stringify(o, null, 2))

    const plan = await f.get(`/api/sesiones/${U.a}/borrar`)
    expect(plan.status).toBe(200)
    expect(plan.obj.mensajes).toBe(6)
    expect(lista(plan.obj.entregas).length).toBe(1)
    const archivos = [...plan.obj.archivos, ...plan.obj.adjuntos] as string[]
    expect(plan.obj.archivos).toEqual(['archivos/entregables/informe.md'])
    expect(plan.obj.adjuntos.length).toBe(1)
    expect(str(plan.obj.adjuntos[0])).toMatch(/^archivos\/adjuntos\/chat\/marce\/.+\/nota\.txt$/)
    expect(plan.obj.adjuntosDeTareas).toEqual([])
    expect(lista(plan.obj.tareas).map((t) => t.id)).toEqual(['resumen'])
    // el agente falso también informa un Write fuera de la oficina: queda con su ruta absoluta
    expect(plan.obj.tocados).toEqual(['/fuera/de/la/oficina.md', 'archivos/borrador.md'])

    const r = await f.delete(`/api/sesiones/${U.a}`)
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    expect(msgs(await historial(f.b, { agent: 'marce', session: U.a }))).toEqual([])
    expect(f.existe('archivos/entregables/informe.md')).toBe(false)
    expect(archivos.every((a) => !f.existe(a))).toBe(true)
    // lo que el agente tocó fuera de entregables sigue ahí
    expect(f.existe('archivos/borrador.md')).toBe(true)
    // sin tareas=1 la tarea se queda
    expect(lista(f.oficinaJSON().tareas).map((t) => t.id)).toEqual(['resumen'])
    // la charla ya no está en la lista, ni su entrega ni sus avisos; la otra sí
    const ses = lista((await f.get('/api/sesiones')).obj.sesiones).map((s) => str(s.session))
    expect(ses).toEqual([U.b])
    const es = lista((await f.get('/api/entregas')).obj.entregas)
    expect(es.map((e) => str(e.sid))).toEqual([U.b])
    expect(f.existe('archivos/entregables/otro.md')).toBe(true)
    expect(lista((await f.get('/api/avisos')).obj.avisos).some((a) => str(a.ref) === U.a)).toBe(false)
    // ya no existe
    expect((await f.delete(`/api/sesiones/${U.a}`)).status).toBe(404)
  })

  test('con tareas=1 se van también las tareas que creó; un id inválido es 400', async () => {
    const f = await Fix.crear({ agentes: [{ id: 'marce', depto: 'direccion' }] })
    await chat(f.b, { agent: 'marce', message: 'hola', session: U.a })
    const o = f.oficinaJSON()
    o.tareas = [
      { id: 'de-la-charla', agente: 'marce', nombre: 'De la charla', consigna: 'x', dias: [1], hora: '09:00', activa: true, origen: { chat: U.a } },
      { id: 'otra', agente: 'marce', nombre: 'Otra', consigna: 'y', dias: [1], hora: '09:00', activa: true },
    ]
    fs.writeFileSync(f.ruta('oficina.json'), JSON.stringify(o, null, 2))
    const r = await f.delete(`/api/sesiones/${U.a}`, undefined, { tareas: '1' })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    expect(lista(f.oficinaJSON().tareas).map((t) => t.id)).toEqual(['otra'])
    expect((await f.delete('/api/sesiones/no-es-un-id')).status).toBe(400)
  })

  test('con entregas=0 la entrega y su archivo quedan, sin la charla', async () => {
    const f = await Fix.crear({ agentes: [{ id: 'marce', depto: 'direccion' }] })
    await chat(f.b, { agent: 'marce', message: 'ENTREGA:archivos/entregables/informe.md', session: U.a })
    const r = await f.delete(`/api/sesiones/${U.a}`, undefined, { entregas: '0' })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    expect(r.obj.entregas).toEqual([])
    expect(lista((await f.get('/api/sesiones')).obj.sesiones)).toEqual([])
    expect(lista((await f.get('/api/entregas')).obj.entregas).length).toBe(1)
    expect(f.existe('archivos/entregables/informe.md')).toBe(true)
  })

  test('un adjunto que usa una tarea que queda no se borra; si se borra la tarea, se va con ella', async () => {
    for (const conTareas of [false, true]) {
      const f = await Fix.crear({ agentes: [{ id: 'marce', depto: 'direccion' }] })
      await llamar(f.b, 'POST', '/api/chat', { body: { agent: 'marce', message: 'mirá', session: U.a, archivos: [{ nombre: 'a.txt', base64: b64('uno') }, { nombre: 'b.txt', base64: b64('dos') }] } })
      const plan0 = await f.get(`/api/sesiones/${U.a}/borrar`)
      const [a, b] = (plan0.obj.adjuntos as string[]).slice().sort()
      const o = f.oficinaJSON()
      o.tareas = [{ id: 'usa-a', agente: 'marce', nombre: 'Usa a', consigna: 'x', dias: [1], hora: '09:00', activa: true, origen: { chat: U.a }, archivos: [a] }]
      fs.writeFileSync(f.ruta('oficina.json'), JSON.stringify(o, null, 2))
      const plan = await f.get(`/api/sesiones/${U.a}/borrar`)
      expect(plan.obj.adjuntos).toEqual([b])
      expect(plan.obj.adjuntosDeTareas).toEqual([a])
      const r = await f.delete(`/api/sesiones/${U.a}`, undefined, conTareas ? { tareas: '1' } : {})
      expect(r.status, JSON.stringify(r.obj)).toBe(200)
      expect(f.existe(b!)).toBe(false)
      expect(f.existe(a!)).toBe(!conTareas)
      expect(lista(f.oficinaJSON().tareas).length).toBe(conTareas ? 0 : 1)
    }
  })
})

describe('Limpiar charlas viejas (API)', () => {
  /** Corre los mensajes de una charla `dias` días para atrás (en la base del sandbox: la API no deja fechar mensajes). */
  async function envejecer(f: Fix, sid: string, dias: number) {
    const { SQLiteDB } = await import('../../src/sqlite.js')
    const db = new SQLiteDB(path.join(f.sb.datos, 'hq.db'))
    try { db.run('UPDATE mensajes SET ts = ts - ? WHERE sid=?', [dias * 86400, sid]) } finally { db.close() }
  }

  test('el plan cuenta las viejas (por agente) y limpiar borra solo esas; las entregas y las tareas quedan', async () => {
    const f = await Fix.crear({ agentes: [{ id: 'marce', depto: 'direccion' }, { id: 'betty', depto: 'direccion' }] })
    await chat(f.b, { agent: 'marce', message: 'ENTREGA:archivos/entregables/viejo.md', session: U.a })
    await chat(f.b, { agent: 'betty', message: 'hola', session: U.b })
    await chat(f.b, { agent: 'marce', message: 'hola de hoy', session: U.c })
    const o = f.oficinaJSON()
    o.tareas = [{ id: 'resumen', agente: 'marce', nombre: 'Resumen', consigna: 'x', dias: [1], hora: '09:00', activa: true, origen: { chat: U.a } }]
    fs.writeFileSync(f.ruta('oficina.json'), JSON.stringify(o, null, 2))
    expect(fs.existsSync(path.join(f.sb.datos, 'hq.db'))).toBe(true)
    await envejecer(f, U.a, 40)
    await envejecer(f, U.b, 100)

    const p30 = await f.get('/api/sesiones/viejas', { dias: '30' })
    expect(p30.status, JSON.stringify(p30.obj)).toBe(200)
    expect(p30.obj).toMatchObject({ charlas: 2, entregas: 1, porAgente: { marce: 1, betty: 1 }, esperan: 0, trabajan: 0 })
    expect((await f.get('/api/sesiones/viejas', { dias: '60' })).obj).toMatchObject({ charlas: 1, porAgente: { betty: 1 } })
    expect((await f.get('/api/sesiones/viejas', { dias: '30', agent: 'marce' })).obj).toMatchObject({ charlas: 1, porAgente: { marce: 1 } })

    const r = await f.post('/api/sesiones/limpiar', { dias: 30 })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    expect(r.obj.charlas).toBe(2)
    expect([...r.obj.sesiones].sort()).toEqual([U.a, U.b])
    expect(lista((await f.get('/api/sesiones')).obj.sesiones).map((s) => str(s.session))).toEqual([U.c])
    // sin `entregas: true` la entrega y su archivo quedan; la tarea que salió de la charla, siempre
    expect(lista((await f.get('/api/entregas')).obj.entregas).length).toBe(1)
    expect(f.existe('archivos/entregables/viejo.md')).toBe(true)
    expect(lista(f.oficinaJSON().tareas).map((t) => t.id)).toEqual(['resumen'])
    expect((await f.get('/api/sesiones/viejas', { dias: '30' })).obj.charlas).toBe(0)
  })

  test('con entregas: true se van también sus entregas; días inválidos o agente que no existe es 400', async () => {
    const f = await Fix.crear({ agentes: [{ id: 'marce', depto: 'direccion' }] })
    await chat(f.b, { agent: 'marce', message: 'ENTREGA:archivos/entregables/viejo.md', session: U.a })
    await envejecer(f, U.a, 10)
    const r = await f.post('/api/sesiones/limpiar', { dias: 7, entregas: true })
    expect(r.obj).toMatchObject({ charlas: 1, entregas: 1 })
    expect(lista((await f.get('/api/entregas')).obj.entregas)).toEqual([])
    expect(f.existe('archivos/entregables/viejo.md')).toBe(false)
    expect((await f.get('/api/sesiones/viejas', { dias: '0' })).status).toBe(400)
    expect((await f.get('/api/sesiones/viejas', { dias: 'x' })).status).toBe(400)
    expect((await f.post('/api/sesiones/limpiar', { dias: 30, agent: 'nadie' })).status).toBe(400)
    expect((await f.post('/api/sesiones/limpiar', { dias: 30, entregas: 'si' })).status).toBe(400)
  })
})
