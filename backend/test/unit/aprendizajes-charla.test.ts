// Lo aprendido en las charlas (aprendizajes-charla.ts): una charla quieta se lee sola, lo propuesto queda como sugerencia
// (en la charla y en «Para la memoria») y entra a la memoria solo si la persona lo suma.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { Aprendizajes, AprendizajesCharla, aprendizajesDe } from '../../src/aprendizajes-charla.js'
import { OficinaStore } from '../../src/oficina.js'
import { Sandbox } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

async function preparar() {
  const b = arrancar(new Sandbox())
  const carpeta = await oficina(b, ['marce'])
  const of = OficinaStore.leer(carpeta)
  if ((of.memoria?.version ?? 1) < 2) OficinaStore.escribir({ ...of, memoria: { version: 2 } }, carpeta)
  const st = b.servicios.store
  const charla = (textos: string[], agente = 'marce') => {
    const sid = randomUUID()
    st.asegurarSesion(sid, agente, carpeta)
    textos.forEach((t, i) => st.agregar(sid, i % 2 === 0 ? 'u' : 'a', t))
    return sid
  }
  // un reloj una hora adelante: las charlas recién escritas ya están «quietas»
  const ap = new AprendizajesCharla(b.servicios, () => Date.now() / 1000 + 3600)
  const pedidos: string[] = []
  let respuesta = '{"aprendizajes": [{"tema": "Luis", "hecho": "Luis prefiere WhatsApp a la mañana."}, {"tema": "", "hecho": "El taller cierra el 24."}]}'
  ap.leer = async (p) => { pedidos.push(p); return respuesta }
  return { b, carpeta, ap, charla, pedidos, responder: (t: string) => { respuesta = t } }
}

const cuatro = ['¿Cómo le escribo a Luis?', 'Por WhatsApp, a la mañana.', 'Ok, y el taller cuándo cierra?', 'El 24.']

describe('parsear', () => {
  test('toma hechos válidos, saltea repetidos y vacíos, recorta el tema', () => {
    const r = Aprendizajes.parsear('bla {"aprendizajes": [{"tema": "' + 'x'.repeat(200) + '", "hecho": " Uno. "}, {"hecho": "uno."}, {"hecho": ""}, {"tema": 3, "hecho": "Dos."}]} bla')
    expect(r).toEqual([{ tema: 'x'.repeat(80), hecho: 'Uno.' }, { tema: '', hecho: 'Dos.' }])
    expect(Aprendizajes.parsear('nada')).toBeUndefined()
    expect(Aprendizajes.parsear('{"aprendizajes": []}')).toEqual([])
  })
})

describe('lectura automática', () => {
  test('lee una charla quieta una sola vez y propone sin escribir la memoria', async () => {
    const { b, carpeta, ap, charla, pedidos } = await preparar()
    const sid = charla(cuatro)
    charla(['hola', 'hola'])   // muy corta: no se lee
    expect(ap.candidatas(carpeta, OficinaStore.leer(carpeta)).map((x) => x.sid)).toEqual([sid])
    expect(await ap.revisar()).toBe(2)
    expect(pedidos[0]).toContain('Por WhatsApp, a la mañana.')
    expect(fs.existsSync(path.join(carpeta, 'conocimiento', 'temas', 'luis.md'))).toBe(false)
    // ya leída: no se vuelve a leer hasta que haya mensajes nuevos
    expect(await ap.revisar()).toBe(0)
    expect(pedidos).toHaveLength(1)
    const tj = (await llamar(b, 'GET', '/api/charlas/tarjetas', undefined, { session: sid })).obj
    expect(tj.aprendizajes).toHaveLength(2)
    expect(tj.aprendizajes[0]).toMatchObject({ hecho: 'Luis prefiere WhatsApp a la mañana.', tema: 'Luis', turno: 3, estado: 'pendiente', nombre: 'Marce' })
    const pend = (await llamar(b, 'GET', '/api/charlas/pendientes')).obj
    expect(pend.deCharlas).toHaveLength(2)
    expect((await llamar(b, 'GET', '/api/actividad')).obj.teEsperan).toBe(1)
  })

  test('con mensajes nuevos lee solo lo nuevo, con lo de antes como contexto', async () => {
    const { b, ap, charla, pedidos, responder } = await preparar()
    const sid = charla(cuatro)
    await ap.revisar()
    for (const [r, t] of [['u', 'Otra cosa: el proveedor nuevo es Envases del Sur'], ['a', 'Anotado.'], ['u', 'Paga a 30 días'], ['a', 'Perfecto.']] as const) b.servicios.store.agregar(sid, r, t)
    responder('{"aprendizajes": []}')
    expect(await ap.revisar()).toBe(0)
    expect(pedidos).toHaveLength(2)
    expect(pedidos[1]).toMatch(/Charla nueva:\n[\s\S]*Envases del Sur/)
    expect(pedidos[1]!.split('Charla nueva:')[1]).not.toContain('¿Cómo le escribo a Luis?')
    expect(pedidos[1]).toContain('Ya propuesto de esta charla')
  })

  test('si el modelo falla no la marca como leída', async () => {
    const { ap, charla } = await preparar()
    charla(cuatro)
    ap.leer = async () => { throw new Error('caído') }
    expect(await ap.revisar()).toBe(0)
    ap.leer = async () => '{"aprendizajes": [{"tema": "", "hecho": "Algo."}]}'
    expect(await ap.revisar()).toBe(1)
  })
})

describe('sumar y descartar', () => {
  test('sumar escribe en el tema con autor; sin tema va al diario; descartar no escribe', async () => {
    const { b, carpeta, ap, charla } = await preparar()
    const sid = charla(cuatro)
    await ap.revisar()
    // el módulo instalado comparte la misma tabla: las rutas ven lo que propuso el de la prueba
    expect(aprendizajesDe(b.servicios)).toBeDefined()
    const xs = (await llamar(b, 'GET', '/api/aprendizajes')).obj.aprendizajes as { id: number; tema: string }[]
    const luis = xs.find((x) => x.tema === 'Luis')!, otro = xs.find((x) => x.tema === '')!
    const r = await llamar(b, 'POST', `/api/aprendizajes/${luis.id}/sumar`, {})
    expect(r.obj).toMatchObject({ ok: true, tema: 'luis' })
    const tema = fs.readFileSync(path.join(carpeta, 'conocimiento', 'temas', 'luis.md'), 'utf8')
    expect(tema).toContain('Luis prefiere WhatsApp a la mañana.')
    expect(tema).toContain('(charla con Marce)')
    expect((await llamar(b, 'POST', `/api/aprendizajes/${luis.id}/sumar`, {})).status).toBe(404)
    expect((await llamar(b, 'POST', `/api/aprendizajes/${otro.id}/descartar`, {})).status).toBe(200)
    expect((await llamar(b, 'GET', '/api/aprendizajes')).obj.aprendizajes).toEqual([])
    // la tarjeta de la charla los sigue mostrando, resueltos
    const tj = (await llamar(b, 'GET', '/api/aprendizajes', undefined, { session: sid })).obj.aprendizajes as { estado: string }[]
    expect(tj.map((x) => x.estado).sort()).toEqual(['descartada', 'sumada'])
  })

  test('lote suma varias de una vez', async () => {
    const { b, ap, charla } = await preparar()
    charla(cuatro)
    await ap.revisar()
    const ids = ((await llamar(b, 'GET', '/api/aprendizajes')).obj.aprendizajes as { id: number }[]).map((x) => x.id)
    expect((await llamar(b, 'POST', '/api/aprendizajes/lote', { accion: 'sumar', ids })).obj).toMatchObject({ ok: true, hechas: 2 })
    expect((await llamar(b, 'POST', '/api/aprendizajes/lote', { accion: 'otra', ids })).status).toBe(400)
  })
})
