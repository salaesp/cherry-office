// Apartados de las fichas (seguimiento-formato.ts) y «Ordenar la ficha» (secretaria-ficha-orden.ts): partir, juntar,
// quedarse con lo vigente, validar lo que devuelve el modelo, sumar lo que se anotó mientras tanto y deshacer.
import { describe, expect, test } from 'vitest'
import { aplicarOrdenFicha, consignaOrdenFicha, necesitaOrden, ordenFichaDe } from '../../src/secretaria-ficha-orden.js'
import { memoriaSecretariaDe } from '../../src/secretaria-memoria.js'
import { armarFicha, parsearFicha, type Ficha } from '../../src/seguimiento-formato.js'
import { Sandbox, esperar } from '../support/sandbox.js'
import { arrancar, llamar, oficina } from '../support/en-proceso.js'

const ficha = (lineas: string[]) => parsearFicha(['# Marina (Mamá)', 'Tipo: persona', '', '## Datos', ...lineas].join('\n'), 'x')

describe('apartados en el .md', () => {
  test('### agrupa; lo de antes queda sin apartado; se arma en el orden de la lista', () => {
    const f = ficha([
      '- 2026-11-27 · [Importado] Tiene una mascota, Nala.',
      '### Plata',
      '- 2026-12-05 · [Gmail · Banco] Cobra jubilación IPS.',
      '',
      '### Quién es',
      '- 2026-12-09 · Mamá de Luis.',
    ])
    expect(f.datos.map((d) => d.apartado ?? '')).toEqual(['', 'Plata', 'Quién es'])
    const t = armarFicha(f)
    expect(t).toContain('## Datos\n- 2026-11-27 · [Importado] Tiene una mascota, Nala.\n\n### Quién es\n- 2026-12-09 · Mamá de Luis.\n\n### Plata\n')
    expect(parsearFicha(t, 'x').datos.map((d) => d.apartado ?? '')).toEqual(['', 'Quién es', 'Plata'])
  })

  test('sin apartados la ficha queda como siempre', () => {
    const f = ficha(['- 2026-11-27 · Uno', '- 2026-11-28 · Dos'])
    expect(armarFicha(f)).toContain('## Datos\n- 2026-11-27 · Uno\n- 2026-11-28 · Dos\n')
  })
})

describe('ordenar: lo que devuelve el modelo', () => {
  const f = ficha([
    '- 2026-11-27 · [Importado] Medicación (ago-sep 2026): Mirtazapina 30mg, Valsartán 160mg (copago $2.000).',
    '- 2026-11-27 · [Importado] Medicación diaria (nov 2026): Mirtazapina 30mg 0,5; Valsartán 160mg 1.',
    '- 2026-11-27 · [Importado] Temor a perderse. Tiene una mascota, Nala. Cobra IPS.',
    '- 2026-12-11 · [WhatsApp · María Paz] Consulta con el psiquiatra: $30.000.',
  ])

  test('parte, junta, deja lo vigente y cuenta los cambios', () => {
    const r = aplicarOrdenFicha(f, 'Listo:\n' + JSON.stringify({
      datos: [
        { apartado: 'remedios y recetas', texto: 'Medicación diaria (nov 2026): Mirtazapina 30mg 0,5; Valsartán 160mg 1 (copago $2.000).', de: [2, 1] },
        { apartado: 'Cómo es y qué le gusta', texto: 'Tiene temor a perderse.', de: [3] },
        { apartado: 'Familia y gente cercana', texto: 'Tiene una mascota, Nala.', de: [3] },
        { apartado: 'Plata', texto: 'Cobra jubilación IPS.', de: [3] },
        { apartado: 'Salud', texto: 'Consulta con el psiquiatra: $30.000.', de: [4] },
        { apartado: 'Salud', texto: 'Esto lo inventé', de: [] },
      ],
      superados: [],
    }), '2026-12-12')!
    expect(r.datos.map((d) => d.apartado)).toEqual(['Remedios y recetas', 'Cómo es y qué le gusta', 'Familia y gente cercana', 'Plata', 'Salud'])
    expect(r.datos.find((d) => d.apartado === 'Salud')).toMatchObject({ cuando: '2026-12-11', origen: 'WhatsApp · María Paz' })
    expect(r.cambios).toMatchObject({ antes: 4, despues: 5, sinCubrir: 0, superados: [] })
    expect(r.cambios.juntados).toHaveLength(1)
    expect(r.cambios.partidos[0]!.en).toHaveLength(3)
    expect(r.datos.some((d) => d.texto === 'Esto lo inventé')).toBe(false)
  })

  test('superados con el dato que los reemplaza; lo que no cubrió vuelve tal cual; apartado raro va a Otros', () => {
    const r = aplicarOrdenFicha(f, JSON.stringify({
      datos: [{ apartado: 'Remedios y recetas', texto: 'Medicación diaria (nov 2026): Mirtazapina 30mg 0,5; Valsartán 160mg 1.', de: [2] },
        { apartado: 'Cualquiera', texto: 'Consulta con el psiquiatra: $30.000.', de: [4] }],
      superados: [{ n: 1, por: 0, motivo: 'la de nov es la vigente' }, { n: 3, por: 9, motivo: 'sin destino' }],
    }), '2026-12-12')!
    expect(r.cambios.superados).toEqual([{ texto: f.datos[0]!.texto, por: f.datos[1]!.texto, motivo: 'la de nov es la vigente' }])
    expect(r.cambios.sinCubrir).toBe(1)
    expect(r.datos.map((d) => d.texto)).toContain(f.datos[2]!.texto)
    // el que quedó igual conserva fecha y origen
    expect(r.datos.find((d) => d.texto === f.datos[1]!.texto)).toMatchObject({ cuando: '2026-11-27', origen: 'Importado', apartado: 'Remedios y recetas' })
    expect(r.datos.find((d) => d.texto.startsWith('Consulta'))!.apartado).toBe('Otros')
  })

  test('sin JSON o sin datos no aplica nada', () => {
    expect(aplicarOrdenFicha(f, 'no sé', '2026-12-12')).toBeUndefined()
    expect(aplicarOrdenFicha(f, '{"datos": []}', '2026-12-12')).toBeUndefined()
  })

  test('la consigna numera los datos y lista los apartados de su tipo', () => {
    const c = consignaOrdenFicha({ persona: 'Luis', hoy: '2026-12-12', ficha: f })
    expect(c).toContain('[3] (anotado 2026-11-27 · Importado) Temor a perderse.')
    expect(c).toContain('«Con vos»')
    expect(c).toContain('superados')
    expect(c).not.toContain('«Uso y cuidado»')
  })

  test('cuándo se ordena sola', () => {
    const con = (n: number, ap?: string): Ficha => ({ ...f, datos: Array.from({ length: n }, (_, i) => ({ cuando: `2026-12-${String(i + 1).padStart(2, '0')}`, origen: '', texto: `d${i}`, ...(ap ? { apartado: ap } : {}) })) })
    expect(necesitaOrden(con(1))).toBe(true)
    expect(necesitaOrden(con(2, 'Plata'))).toBe(false)
    expect(necesitaOrden(con(3, 'Plata'))).toBe(true)
    expect(necesitaOrden(con(5, 'Plata'), { dia: '2026-12-03', deshecha: false })).toBe(false)
    expect(necesitaOrden(con(6, 'Plata'), { dia: '2026-12-03', deshecha: false })).toBe(true)
    expect(necesitaOrden(con(4), { dia: '2026-12-03', deshecha: true })).toBe(false)
    // con lo que había al ordenar: cuentan los del mismo día que no estaban, y los reemplazados
    const hoy = (n: number): Ficha => ({ ...f, datos: Array.from({ length: n }, (_, i) => ({ cuando: '2026-12-12', origen: '', texto: `d${i}`, apartado: 'Plata' })) })
    expect(necesitaOrden(hoy(4), { dia: '2026-12-12', deshecha: false, vistos: ['d0', 'd1'] })).toBe(false)
    expect(necesitaOrden(hoy(5), { dia: '2026-12-12', deshecha: false, vistos: ['d0', 'd1'] })).toBe(true)
    expect(necesitaOrden(hoy(5), { dia: '2026-12-12', deshecha: true, vistos: ['d0', 'd1', 'd2'] })).toBe(false)
  })
})

describe('ordenar la ficha', () => {
  test('la ordena, suma lo anotado mientras tanto, se ve en la ficha y se deshace', async () => {
    const sb = new Sandbox()
    const b = arrancar(sb)
    const carpeta = await oficina(b, ['marce', 'sofia'])
    expect((await llamar(b, 'PUT', '/api/secretaria', { agente: 'sofia', fuentes: [] })).status).toBe(200)
    const mem = memoriaSecretariaDe(b.servicios)!
    mem.guardarFicha(carpeta, { nombre: 'Juli', tipo: 'persona', hecho: 'Apellido: De Franco.' })
    mem.guardarFicha(carpeta, { nombre: 'Juli', hecho: 'Es la pareja de Luis; se llama Julieta De Franco. Hace aritos de arcilla.' })
    expect(() => mem.guardarFicha(carpeta, { nombre: 'Juli', hecho: 'x', apartado: 'Uso y cuidado' })).toThrow(/Quién es/)
    let soltar!: () => void
    const espera = new Promise<void>((r) => { soltar = r })
    b.servicios.motor.sinAgente = async () => {
      await espera
      return JSON.stringify({
        datos: [{ apartado: 'Quién es', texto: 'Es la pareja de Luis; se llama Julieta De Franco.', de: [1, 2] },
          { apartado: 'Cómo es y qué le gusta', texto: 'Hace aritos de arcilla.', de: [2] }],
        superados: [],
      })
    }
    expect((await llamar(b, 'POST', '/api/secretaria/memoria/ordenar-ficha/juli', {})).status).toBe(202)
    expect((await llamar(b, 'GET', '/api/secretaria/memoria/gente/juli')).obj.orden).toMatchObject({ corriendo: true })
    mem.guardarFicha(carpeta, { nombre: 'Juli', hecho: 'Cumple el 1/12.', apartado: 'quien es' })
    soltar()
    const o = ordenFichaDe(b.servicios)!
    expect(await esperar(() => !o.corriendo(carpeta, 'juli'), 20)).toBe(true)
    const p = (await llamar(b, 'GET', '/api/secretaria/memoria/gente/juli')).obj
    expect(p.datos.map((d: { texto: string; apartado: string }) => `${d.apartado}: ${d.texto}`).sort()).toEqual([
      'Cómo es y qué le gusta: Hace aritos de arcilla.',
      'Quién es: Cumple el 1/12.',
      'Quién es: Es la pareja de Luis; se llama Julieta De Franco.',
    ])
    expect(p.apartados[0]).toBe('Quién es')
    expect(p.orden.ultima).toMatchObject({ puedeDeshacer: true, cambios: { antes: 2, despues: 2 } })
    expect(p.orden.ultima.cambios.juntados).toHaveLength(1)
    // lo anotado mientras pensaba no quedó como visto: cuenta como nuevo para la próxima vez
    expect(o.store.una(carpeta, 'juli')!.vistos).toHaveLength(2)
    expect((await llamar(b, 'POST', '/api/secretaria/memoria/ordenar-ficha/juli/deshacer', {})).status).toBe(200)
    const q = (await llamar(b, 'GET', '/api/secretaria/memoria/gente/juli')).obj
    expect(q.datos.map((d: { texto: string }) => d.texto).sort()).toEqual(['Apellido: De Franco.', 'Cumple el 1/12.', 'Es la pareja de Luis; se llama Julieta De Franco. Hace aritos de arcilla.'])
    expect(q.orden.ultima.puedeDeshacer).toBe(false)
    expect(o.store.una(carpeta, 'juli')!.vistos).toHaveLength(3)
    expect((await llamar(b, 'POST', '/api/secretaria/memoria/ordenar-ficha/juli/deshacer', {})).status).toBe(409)
    // si el modelo devuelve cualquier cosa, no toca nada y la ficha muestra el error una vez
    b.servicios.motor.sinAgente = async () => 'perdón, no entendí'
    expect((await llamar(b, 'POST', '/api/secretaria/memoria/ordenar-ficha/juli', {})).status).toBe(202)
    expect(await esperar(() => !o.corriendo(carpeta, 'juli'), 20)).toBe(true)
    expect((await llamar(b, 'GET', '/api/secretaria/memoria/gente/juli')).obj.orden.error).toMatch(/no cambié nada/)
    expect((await llamar(b, 'GET', '/api/secretaria/memoria/gente/juli')).obj.orden.error).toBeUndefined()
    expect(mem.leerFicha(carpeta, 'juli')!.datos).toHaveLength(3)
  })
})
