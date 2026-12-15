// El recorrido de «Una sola puerta» (lienzo de bocetos): cada entrada a una conversación (el canal de Hablar, el aviso, la
// lupa, Equipo › una persona, Pendiente) abre el MISMO hilo al costado, y «‹» vuelve adonde estabas. Maneja la interfaz de
// verdad (oficina/) con Playwright contra el backend del sandbox, en la compu (1440) y en el celu (390).
// Si Playwright o su Chromium no están (CI sin navegador), se saltea.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterAll, describe, expect, test } from 'vitest'
import { Sandbox, U, chat, llamar, type Backend } from '../support/sandbox.js'

type Pagina = {
  goto(u: string): Promise<unknown>; waitForSelector(s: string, o?: { timeout?: number }): Promise<unknown>; waitForTimeout(ms: number): Promise<void>
  click(s: string): Promise<void>; fill(s: string, v: string): Promise<void>; evaluate<T>(f: (x: string) => T, arg?: string): Promise<T>
  locator(s: string): { count(): Promise<number>; first(): { click(): Promise<void>; textContent(): Promise<string | null> } }
  addInitScript(f: () => void): Promise<void>; on(ev: string, f: (x: { message?: string }) => void): void
}
type Navegador = { newContext(o: object): Promise<{ newPage(): Promise<Pagina> }>; close(): Promise<void> }

async function navegador(): Promise<Navegador | null> {
  try {
    const req = createRequire(import.meta.url)
    const pw = req('playwright') as { chromium: { launch(): Promise<Navegador> } }
    return await pw.chromium.launch()
  } catch { return null }
}
const nav = await navegador()
afterAll(async () => { await nav?.close() })

async function oficina(): Promise<{ b: Backend; sids: Record<string, string> }> {
  const sb = new Sandbox()
  fs.writeFileSync(path.join(sb.proyecto, 'oficina.json'), JSON.stringify({
    version: 1, nombre: 'Prueba', duenio: 'Tester',
    departamentos: [{ id: 'dir', nombre: 'Dirección', color: '#ee6da6' }],
    agentes: [['clara', 'Secretaría'], ['alberto', 'Desarrollo'], ['sofia', 'Agenda']].map(([id, rol]) => ({ id, nombre: id!.charAt(0).toUpperCase() + id!.slice(1), rol, departamento: 'dir' })),
    secretaria: { activa: true, agente: 'clara', canal: true },
  }, null, 2))
  const b = await sb.backend({ oficina: false, config: { oficina_activa: sb.proyecto, modo_permisos: 'auto' } })   // modo elegido: sin «Antes de empezar»
  const sids = { clara: U.a, alberto: U.b, sofia: U.c }
  await chat(b, { agent: 'clara', message: 'qué tengo mañana', session: sids.clara })
  await chat(b, { agent: 'alberto', message: 'corré el release de prueba', session: sids.alberto })
  await chat(b, { agent: 'sofia', message: 'armá la agenda de la semana', session: sids.sofia })
  expect((await llamar(b, 'GET', '/api/sesiones')).obj.sesiones).toHaveLength(3)
  return { b, sids }
}

const ANCHOS = [{ nombre: 'compu', vista: { viewport: { width: 1440, height: 900 } } },
  { nombre: 'celu', vista: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } }]

describe.skipIf(!nav)('Una sola puerta: el recorrido', () => {
  for (const { nombre, vista } of ANCHOS) {
    test(`${nombre}: canal, aviso, lupa, Equipo y Pendiente abren el mismo hilo, y «‹» vuelve`, async () => {
      const { b, sids } = await oficina()
      const ctx = await nav!.newContext(vista)
      const p = await ctx.newPage()
      const errores: string[] = []
      p.on('pageerror', (e) => { if (!/localStorage/.test(e.message ?? '')) errores.push(e.message ?? '') })
      await p.addInitScript(() => { try { localStorage.setItem('oficina.pixel', '0'); localStorage.setItem('hq-canal-entendido', '1') } catch {} })
      const ir = async (ruta: string) => { await p.goto('about:blank'); await p.goto(b.base + '/' + ruta) }
      const boton = () => p.evaluate(() => (window as unknown as { App: { Nav: { botonActual(): string } } }).App.Nav.botonActual())
      const hash = () => p.evaluate(() => location.hash)
      const hiloAbierto = async () => { await p.waitForSelector('.hilo-lado .hilo-chat .msg', { timeout: 10_000 }); return (await p.locator('.hilo-lado .cab-tit').first().textContent())?.trim() }

      // 1. Hablar es el canal; tocar un mensaje abre su hilo al costado (con su título, no «Hilo»)
      await ir('#/hablar')
      await p.waitForSelector(`.canal-msg[data-sid="${sids.alberto}"]`, { timeout: 20_000 })
      expect(await boton()).toBe('hablar')
      await p.click(`.canal-msg[data-sid="${sids.alberto}"] .canal-hilo`)
      expect(await hiloAbierto()).toBe('corré el release de prueba')

      // 2. el aviso (#/hablar/hilo/<agente>/<sesión>) abre ese hilo en Hablar
      await ir(`#/hablar/hilo/sofia/${sids.sofia}`)
      expect(await hiloAbierto()).toBe('armá la agenda de la semana')
      expect(await boton()).toBe('hablar')

      // 3. la lupa busca en todos los hilos (de cualquiera) y «‹ Buscar» vuelve a la búsqueda, con lo buscado
      await ir('#/hablar')
      await p.waitForSelector('.hablar-lupa', { timeout: 15_000 })
      await p.click('.hablar-lupa')
      await p.waitForSelector('.buscar-hilos input')
      expect(await p.locator('.buscar-hilos .hilo-fila').count()).toBe(3)
      await p.fill('.buscar-hilos input', 'release')
      expect(await p.locator('.buscar-hilos .hilo-fila').count()).toBe(1)
      await p.locator('.buscar-hilos .hilo-fila').first().click()
      expect(await hiloAbierto()).toBe('corré el release de prueba')
      expect((await p.locator('.hilo-lado .volver').first().textContent())?.trim()).toBe('Buscar')
      await p.locator('.hilo-lado .volver').first().click()
      await p.waitForSelector('.buscar-hilos input')
      expect(await p.evaluate(() => (document.querySelector('.buscar-hilos input') as HTMLInputElement).value)).toBe('release')

      // 4. Equipo › una persona: la lista de sus hilos, y el que tocás se abre al costado (sigue en Equipo)
      await ir('#/equipo')
      await p.waitForSelector('.persona[data-id="alberto"]', { timeout: 15_000 })
      await p.click('.persona[data-id="alberto"]')
      await p.waitForSelector('.persona-hilos .hilo-fila', { timeout: 10_000 })
      expect(await hash()).toBe('#/equipo/alberto/hilos')
      expect(await boton()).toBe('equipo')
      await p.locator('.persona-hilos .hilo-fila').first().click()
      expect(await hiloAbierto()).toBe('corré el release de prueba')
      expect(await boton()).toBe('equipo')

      // 5. la secretaría en Equipo es una persona más: sus hilos, no el canal
      await ir('#/equipo/clara/hilos')
      await p.waitForSelector('.persona-hilos .hilo-fila', { timeout: 15_000 })
      expect(await boton()).toBe('equipo')
      expect(await p.locator('.canal-msg').count()).toBe(0)

      // 6. desde Pendiente («Ver la charla»): el mismo hilo en Hablar, con «‹ Pendiente» que vuelve a Pendiente
      await ir('#/bandeja/hoy')
      await p.waitForTimeout(800)
      await p.evaluate((sid) => (window as unknown as { App: { Nav: { irVolviendo(r: string, t: string, d: string): void } } }).App.Nav
        .irVolviendo('#/hablar/hilo/alberto/' + sid, 'Pendiente', '#/bandeja/hoy'), sids.alberto)
      expect(await hiloAbierto()).toBe('corré el release de prueba')
      expect((await p.locator('.hilo-lado .volver').first().textContent())?.trim()).toBe('Pendiente')
      await p.locator('.hilo-lado .volver').first().click()
      await p.waitForTimeout(800)
      expect(await hash()).toBe('#/bandeja/hoy')
      expect(await boton()).toBe('bandeja')

      // 7. escribirle a alguien desde su lista empieza un hilo nuevo, que se abre al costado
      await ir('#/equipo/sofia/hilos')
      await p.waitForSelector('.persona-hilos .hilo-fila', { timeout: 15_000 })
      await p.fill('.der-pie textarea', 'hola sofia')
      await p.click('.der-pie .redactar-accion')
      await p.waitForSelector('.hilo-lado .hilo-chat .msg', { timeout: 10_000 })
      await p.waitForTimeout(1500)
      expect(await p.locator('.persona-hilos .hilo-fila').count()).toBe(2)

      expect(errores).toEqual([])
    }, 120_000)
  }
})
