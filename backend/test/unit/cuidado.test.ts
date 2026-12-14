// Cuidado (cuidado.ts): la pregunta de la mañana, los remedios que se confirman, lo que manda la familia y los avisos a la
// familia cuando no hay señales.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { Store } from '../../src/store.js'
import { Cuidado, avisosDebidos, configInicial, instruccionCuidado, tarjetasAhora, validarConfig, type ConfigCuidado, type DiaCuidado } from '../../src/cuidado.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cuidado-')); dirs.push(d); return d }

const a = (h: number, m = 0) => new Date(2026, 11, 14, h, m)
const config = (extra: Partial<ConfigCuidado> = {}): ConfigCuidado => ({
  ...configInicial(), activo: true, persona: 'Marta', tutor: 'Laura',
  remedios: [{ id: 'pres', nombre: 'la pastilla de la presión', hora: '10:00' }], ...extra,
})
const dia = (extra: Partial<DiaCuidado> = {}): DiaCuidado => ({ dia: '2026-12-14', remedios: {}, usos: 0, avisados: [], ...extra })

describe('lo que ve en la vista simple', () => {
  test('a la hora, la pregunta de la mañana; después de contestar, no', () => {
    const d = { config: config(), dias: [], mensajes: [], sesiones: [], alertas: [] }
    expect(tarjetasAhora(d, dia(), a(8, 59))).toEqual([])
    const t = tarjetasAhora(d, dia(), a(9, 5))
    expect(t.map((x) => x.id)).toEqual(['manana'])
    expect(t[0]!.titulo).toBe('¿Cómo amaneciste hoy?')
    expect(t[0]!.detalle).toContain('Laura sabe')
    expect(tarjetasAhora(d, dia({ como: { valor: 'bien', cuando: 1 } }), a(9, 5))).toEqual([])
  })
  test('el remedio a su hora; «todavía no» lo vuelve a preguntar a los 15 minutos', () => {
    const d = { config: config(), dias: [], mensajes: [], sesiones: [], alertas: [] }
    const hecho = { como: { valor: 'bien' as const, cuando: 1 } }
    const t = tarjetasAhora(d, dia(hecho), a(10, 1))
    expect(t.map((x) => x.id)).toEqual(['remedio:pres'])
    expect(t[0]!.titulo).toBe('¿Ya tomaste la pastilla de la presión?')
    expect(t[0]!.rotulo).toBe('La pastilla de la presión · 10:00')
    const todavia = dia({ ...hecho, remedios: { pres: { estado: 'todavia', cuando: a(10, 2).getTime() } } })
    expect(tarjetasAhora(d, todavia, a(10, 10))).toEqual([])
    expect(tarjetasAhora(d, todavia, a(10, 18)).map((x) => x.id)).toEqual(['remedio:pres'])
    expect(tarjetasAhora(d, dia({ ...hecho, remedios: { pres: { estado: 'tomado', cuando: 1 } } }), a(10, 18))).toEqual([])
  })
  test('apagado, no muestra nada', () => {
    expect(tarjetasAhora({ config: config({ activo: false }), dias: [], mensajes: [], sesiones: [], alertas: [] }, dia(), a(10, 5))).toEqual([])
  })
  test('lo que mandó la familia, hasta que lo ve', () => {
    const m = { id: 'abcdabcdabcdabcd', de: 'Sofi', texto: '¡Armamos el arbolito!', foto: 'abcdabcdabcdabcd.jpg', cuando: a(8).getTime() }
    const d = { config: config({ manana: { activa: false, hora: '09:00', avisar: '11:00' }, remedios: [] }), dias: [], mensajes: [m], sesiones: [], alertas: [] }
    const t = tarjetasAhora(d, dia(), a(12))
    expect(t).toHaveLength(1)
    expect(t[0]!.rotulo).toBe('Sofi te mandó una foto')
    expect(t[0]!.foto).toBe('/api/cuidado/foto?id=abcdabcdabcdabcd')
    expect(tarjetasAhora({ ...d, mensajes: [{ ...m, visto: 1 }] }, dia(), a(12))).toEqual([])
  })
})

describe('lo que se le avisa a la familia', () => {
  test('sin señales a la hora de avisar', () => {
    expect(avisosDebidos(config({ remedios: [] }), dia(), a(10, 59))).toEqual([])
    const av = avisosDebidos(config({ remedios: [] }), dia(), a(11), 'Clara')
    expect(av).toEqual([{ ref: 'manana:2026-12-14', texto: 'Marta todavía no dio señales hoy\nClara le preguntó a las 9:00 cómo amaneció y no contestó.' }])
    expect(avisosDebidos(config({ remedios: [] }), dia({ senal: 1 }), a(11))).toEqual([])
    expect(avisosDebidos(config({ remedios: [] }), dia({ avisados: ['manana:2026-12-14'] }), a(11))).toEqual([])
    expect(avisosDebidos(config({ remedios: [] }), dia({ hablo: 1 }), a(11))).toEqual([])
  })
  test('un remedio sin confirmar pasada la espera', () => {
    const d = dia({ senal: 1 })
    expect(avisosDebidos(config(), d, a(10, 29))).toEqual([])
    expect(avisosDebidos(config(), d, a(10, 30))).toEqual([{ ref: 'remedio:pres:2026-12-14', texto: 'Marta no confirmó la pastilla de la presión\nEra a las 10:00.' }])
    expect(avisosDebidos(config(), dia({ senal: 1, remedios: { pres: { estado: 'tomado', cuando: 1 } } }), a(10, 40))).toEqual([])
  })
})

describe('la config', () => {
  test('valida horas, remedios y el código', () => {
    const c = validarConfig({ activo: true, persona: ' Marta ', manana: { hora: '8:30', avisar: '10:00' }, remedios: [{ nombre: 'la de la noche', hora: '21:00' }] }, configInicial())
    expect(c.persona).toBe('Marta')
    expect(c.manana).toEqual({ activa: true, hora: '08:30', avisar: '10:00' })
    expect(c.remedios[0]!.id).toMatch(/^[a-z0-9]{8}$/)
    expect(() => validarConfig({ manana: { hora: '11:00', avisar: '10:00' } }, configInicial())).toThrow(/después/)
    expect(() => validarConfig({ salirConCodigo: true }, configInicial())).toThrow(/código/)
    expect(() => validarConfig({ codigo: '12' }, configInicial())).toThrow(/4 a 6/)
  })
  test('la instrucción no lleva la palabra de la familia', () => {
    const t = instruccionCuidado(config({ palabra: 'girasol' }))
    expect(t).toContain('Quien te habla desde la vista simple es Marta.')
    expect(t).toContain('la palabra de la familia')
    expect(t).not.toContain('girasol')
    expect(instruccionCuidado(config({ activo: false }))).toBe('')
  })
})

describe('el módulo', () => {
  function armar() {
    const dir = tmp()
    const store = new Store(path.join(dir, 'hq.db'))
    let ahora = a(9)
    const avisos: { tipo: string; texto: string; ref: string; visto: boolean }[] = []
    const c = new Cuidado({
      store, oficina: () => '/oficina', dirFotos: path.join(dir, 'fotos'), secretaria: () => 'Clara', ahora: () => ahora,
      avisos: {
        crear: (p) => { avisos.push({ tipo: p.tipo, texto: p.texto, ref: p.ref ?? '', visto: false }); return { id: 'a' + avisos.length, tipo: p.tipo, agente: '', texto: p.texto, ref: p.ref ?? '', creado: 0 } },
        emitir: () => {},
        vistosPorRef: (_o, _t, ref) => { let n = 0; for (const x of avisos) if (x.ref === ref && !x.visto) { x.visto = true; n++ } return n },
      },
    })
    const pedir = async (method: string, ruta: string, cuerpo?: unknown, q: Record<string, string> = {}) => {
      const r = await c.handle(method, ruta, q, cuerpo === undefined ? undefined : Buffer.from(JSON.stringify(cuerpo)))
      return { status: r!.status, json: r!.tipo ? r!.json : JSON.parse(r!.json.toString('utf8')) }
    }
    return { c, avisos, pedir, mover: (d: Date) => { ahora = d } }
  }

  test('sin señales avisa una vez; contestar la apaga', async () => {
    const { avisos, pedir, mover } = armar()
    await pedir('PUT', '/api/cuidado', { activo: true, persona: 'Marta', tutor: 'Laura', remedios: [] })
    mover(a(11, 1))
    const fam = await pedir('GET', '/api/cuidado')
    expect(fam.json.config.palabra).toBe(false)
    expect(avisos).toHaveLength(1)
    expect(avisos[0]!.texto).toMatch(/^Marta todavía no dio señales hoy/)
    await pedir('GET', '/api/cuidado')
    expect(avisos).toHaveLength(1)
    const r = await pedir('POST', '/api/cuidado/simple/responder', { tipo: 'manana', valor: 'mal' })
    expect(r.json.dice).toBe('Uy, lo siento. Le aviso a Laura para que te llame.')
    expect(avisos[0]!.visto).toBe(true)
    expect(avisos[1]!.texto).toMatch(/^Marta dijo que no amaneció muy bien/)
  })

  test('la familia manda una foto; ella contesta y le vuelve como aviso', async () => {
    const { avisos, pedir } = armar()
    await pedir('PUT', '/api/cuidado', { activo: true, persona: 'Marta', tutor: 'Laura', manana: { activa: false }, remedios: [] })
    const png = 'data:image/png;base64,' + Buffer.from('foto').toString('base64')
    const m = await pedir('POST', '/api/cuidado/mensaje', { texto: '¡Abuela!', foto: png, de: 'Sofi' })
    const s = await pedir('GET', '/api/cuidado/simple')
    expect(s.json.tarjetas[0].rotulo).toBe('Sofi te mandó una foto')
    const f = await pedir('GET', '/api/cuidado/foto', undefined, { id: m.json.id })
    expect(f.status).toBe(200)
    const r = await pedir('POST', '/api/cuidado/simple/contestar', { id: m.json.id, texto: 'Qué lindo, mi amor' })
    expect(r.json.dice).toBe('Listo, se lo mandé a Sofi.')
    expect(r.json.tarjetas).toEqual([])
    expect(avisos.at(-1)!.texto).toBe('Marta te contestó\n«Qué lindo, mi amor»')
  })

  test('sus charlas no se listan, salvo que deje verlas; salir pide el código', async () => {
    const { c, pedir } = armar()
    await pedir('PUT', '/api/cuidado', { activo: true, codigo: '2580', salirConCodigo: true })
    const sid = '11111111-2222-4333-8444-555555555555'
    await pedir('POST', '/api/cuidado/simple/uso', { sesion: sid })
    expect(c.privadas('/oficina').has(sid)).toBe(true)
    await pedir('PUT', '/api/cuidado', { verCharlas: true })
    expect(c.privadas('/oficina').size).toBe(0)
    expect((await pedir('POST', '/api/cuidado/simple/salir', { codigo: '1111' })).json.ok).toBe(false)
    expect((await pedir('POST', '/api/cuidado/simple/salir', { codigo: '2580' })).json.ok).toBe(true)
    expect((await pedir('GET', '/api/cuidado')).json.hoy.usos).toBe(1)
  })

  test('lo que le cuenta a la secretaría y parece una estafa: alerta en su Inicio y aviso a la familia, sin el texto', async () => {
    const { avisos, pedir, mover } = armar()
    await pedir('PUT', '/api/cuidado', { activo: true, persona: 'Marta', tutor: 'Laura', palabra: 'girasol', manana: { activa: false }, remedios: [] })
    const sid = '11111111-2222-4333-8444-555555555555'
    const dicho = 'Me escribió mi nieto, cambió de número y necesita que le transfiera plata urgente'
    const r = await pedir('POST', '/api/cuidado/simple/uso', { sesion: sid, texto: dicho })
    expect(r.json.alerta).toBe(true)
    expect(avisos).toHaveLength(1)
    expect(avisos[0]!.texto).toBe('Marta le contó a Clara algo que parece una estafa\nAlguien pide plata diciendo ser de la familia, con un número nuevo. Clara le dijo que no mande nada.')
    const s = await pedir('GET', '/api/cuidado/simple')
    expect(s.json.tarjetas[0]).toMatchObject({ tipo: 'alerta', titulo: 'Ojo: esto parece una estafa', rotulo: 'Lo que me contaste' })
    expect(s.json.tarjetas[0].detalle).toMatch(/Preguntale la palabra de la familia\.$/)
    expect(JSON.stringify(s.json)).not.toContain('girasol')
    const fam = await pedir('GET', '/api/cuidado')
    expect(JSON.stringify(fam.json)).not.toContain('transfiera')
    expect(fam.json.alertas).toHaveLength(1)
    // lo mismo otra vez enseguida no repite el aviso
    await pedir('POST', '/api/cuidado/simple/uso', { sesion: sid, texto: dicho })
    expect(avisos).toHaveLength(1)
    // «Entendido» la saca de su Inicio
    const id = s.json.tarjetas[0].id.slice('alerta:'.length)
    const v = await pedir('POST', '/api/cuidado/simple/responder', { tipo: 'alerta', id })
    expect(v.json.tarjetas).toEqual([])
    mover(a(12))
    expect((await pedir('POST', '/api/cuidado/simple/uso', { texto: '¿Qué tiempo va a hacer mañana?' })).json.alerta).toBeUndefined()
    // «Ya hablé con ella» apaga también el aviso de la estafa
    await pedir('POST', '/api/cuidado/hable')
    expect(avisos[0]!.visto).toBe(true)
  })

  test('un WhatsApp que parece una estafa, solo con «Revisar sus WhatsApp» prendido', async () => {
    const { c, avisos, pedir } = armar()
    const prendido: boolean[] = []
    c.whatsapp = { estado: 'conectado', ponerEstafas: (x: boolean) => { prendido.push(x) } }
    await pedir('PUT', '/api/cuidado', { activo: true, persona: 'Marta', tutor: 'Laura', manana: { activa: false }, remedios: [] })
    expect(prendido.at(-1)).toBe(false)
    const x = { chat: '5491155551234@s.whatsapp.net', quien: '+5491155551234 («Nico»)', motivo: 'familia' as const, ts: 0, conocido: false }
    c.sospechaWhatsApp(x, '/oficina')
    expect(avisos).toHaveLength(0)
    await pedir('PUT', '/api/cuidado', { revisarWhatsApp: true })
    expect(prendido.at(-1)).toBe(true)
    c.sospechaWhatsApp(x, '/oficina')
    c.sospechaWhatsApp(x, '/oficina')
    expect(avisos).toHaveLength(1)
    expect(avisos[0]!.texto).toBe('Marta recibió un mensaje que parece una estafa\n+5491155551234 («Nico») le escribió por WhatsApp: pide plata diciendo ser de la familia, con un número nuevo. En su pantalla le dice que no mande nada.')
    const s = await pedir('GET', '/api/cuidado/simple')
    expect(s.json.tarjetas[0]).toMatchObject({ tipo: 'alerta', rotulo: 'Mensaje de +5491155551234 («Nico»)' })
    expect((await pedir('GET', '/api/cuidado')).json.whatsapp).toBe('conectado')
  })
})

describe('el aviso en el celular de la familia', () => {
  test('la primera línea es el título, suena y no va a la vista simple', async () => {
    const { queAvisar } = await import('../../src/push.js')
    const ms = [...queAvisar({ avisos: [{ id: 'a1', tipo: 'cuidado', agente: '', texto: 'Marta todavía no dio señales hoy\nClara le preguntó a las 9:00 cómo amaneció y no contestó.', ref: 'manana:2026-12-14' }] }, (x) => x).values()]
    expect(ms).toHaveLength(1)
    expect(ms[0]).toMatchObject({ titulo: 'Marta todavía no dio señales hoy', texto: 'Clara le preguntó a las 9:00 cómo amaneció y no contestó.', canal: 'necesitan', familia: true })
  })
})
