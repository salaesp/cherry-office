// Novedades (novedades.ts): lo que entró a la oficina, del clon git o de novedades.json (Docker y la app), con lo que no
// se vio y la última actualización que llegó.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { crearNovedades, fuenteDeGit, limpiar, nuevosDesde } from '../../src/novedades.js'

const tmps: string[] = []
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'novedades-')); tmps.push(d); return d }

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
function commit(repo: string, archivo: string, msg: string) {
  fs.mkdirSync(path.dirname(path.join(repo, archivo)), { recursive: true })
  fs.appendFileSync(path.join(repo, archivo), msg + '\n')
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', msg)
  return git(repo, 'rev-parse', 'HEAD')
}
const pedir = async (n: NonNullable<ReturnType<typeof crearNovedades>>, m = 'GET', p = '/api/novedades') => {
  const r = await n.handle(m, p, {})
  return { status: r!.status, json: JSON.parse(r!.json.toString()) }
}

describe('limpiar', () => {
  test('separa el área y saca los paréntesis técnicos', () => {
    expect(limpiar('Bandeja: «Corregir» una propuesta de acción sin ir a la charla')).toEqual({ area: 'Bandeja', texto: '«Corregir» una propuesta de acción sin ir a la charla' })
    expect(limpiar('Compromisos como asuntos con insignia «Le debés» / «Te deben» (issue #73, opción A)')).toEqual({ area: '', texto: 'Compromisos como asuntos con insignia «Le debés» / «Te deben»' })
    expect(limpiar('Zona horaria elegible en Ajustes › Sistema (zona_horaria): manda sobre la del contenedor').texto).toBe('Zona horaria elegible en Ajustes › Sistema: manda sobre la del contenedor')
    expect(limpiar('Charm 3.0.17: actualizar avisa si la descarga se corta').area).toBe('Charm')
    expect(limpiar('docker: incluir git en la imagen')).toEqual({ area: 'Docker', texto: 'Incluir git en la imagen' })
    expect(limpiar('Secretaría: proponer tareas «por horas» (cadaHoras y horaFin en las tarjetas de tarea)').texto).toBe('Proponer tareas «por horas»')
  })
  test('deja los paréntesis que se leen bien', () => {
    expect(limpiar('Bandeja: resolver sin saltar (lista + detalle al lado, sugerencia al abrir)').texto).toBe('Resolver sin saltar (lista + detalle al lado, sugerencia al abrir)')
  })
})

describe('del clon git', () => {
  function armar() {
    const raiz = tmp(), repo = path.join(raiz, 'repo'), datos = path.join(raiz, 'datos')
    fs.mkdirSync(repo); git(repo, 'init', '-q', '-b', 'main')
    commit(repo, 'oficina/a.js', 'Bandeja: primero')
    return { raiz, repo, datos, ui: path.join(repo, 'oficina') }
  }

  test('sin merges ni lo que solo toca docs o .md; la primera vez todo queda visto', async () => {
    const { repo, datos, ui } = armar()
    commit(repo, 'docs/plan.md', 'Plan: algo')
    commit(repo, 'README.md', 'Notas sueltas')
    commit(repo, 'backend/src/x.ts', 'Memoria: segundo (memoria.ts)')
    const n = crearNovedades({ repo, ui, datosDir: datos })!
    const r = await pedir(n)
    expect(r.status).toBe(200)
    expect(r.json.cambios.map((c: { texto: string }) => c.texto)).toEqual(['Segundo', 'Primero'])
    expect(r.json.cambios[0].area).toBe('Memoria')
    expect(r.json.sinVer).toBe(0)
    expect(r.json.tanda).toBeNull()
  })

  test('lo que llega después es nuevo hasta verlo, y se anota la tanda', async () => {
    const { repo, datos, ui } = armar()
    let ahora = 1000
    const n = crearNovedades({ repo, ui, datosDir: datos, ahora: () => ahora })!
    await pedir(n)
    const antes = git(repo, 'rev-parse', 'HEAD')
    // una rama con un commit viejo que entra por un merge: también es nuevo
    git(repo, 'checkout', '-q', '-b', 'otra', 'HEAD')
    commit(repo, 'oficina/b.js', 'Charm: desde la rama')
    git(repo, 'checkout', '-q', 'main')
    commit(repo, 'oficina/c.js', 'Equipo: en main')
    git(repo, 'merge', '-q', '--no-edit', 'otra')
    ahora = 5000
    const r = await pedir(n)
    expect(r.json.sinVer).toBe(2)
    expect(r.json.cambios.filter((c: { nuevo: boolean }) => c.nuevo).map((c: { area: string }) => c.area).sort()).toEqual(['Charm', 'Equipo'])
    expect(r.json.tanda).toMatchObject({ fecha: 5000, desde: antes, n: 2 })
    expect((await pedir(n, 'POST', '/api/novedades/visto')).json).toEqual({ sinVer: 0 })
    const r2 = await pedir(n)
    expect(r2.json.sinVer).toBe(0)
    expect(r2.json.tanda.n).toBe(2)   // la tanda sigue (el aviso de después de actualizar la usa)
  })
})

describe('de novedades.json (Docker y la app)', () => {
  test('lee el archivo armado y sin fuente no hay novedades', async () => {
    const raiz = tmp(), repo = path.join(raiz, 'repo'), ui = path.join(raiz, 'ui'), datos = path.join(raiz, 'datos')
    expect(crearNovedades({ ui, datosDir: datos })).toBeUndefined()
    fs.mkdirSync(repo); git(repo, 'init', '-q', '-b', 'main')
    const c1 = commit(repo, 'a.js', 'Bandeja: uno')
    fs.mkdirSync(ui); fs.writeFileSync(path.join(ui, 'novedades.json'), JSON.stringify(fuenteDeGit(repo)))
    const n = crearNovedades({ ui, datosDir: datos })!
    expect((await pedir(n)).json.commit).toBe(c1)
    commit(repo, 'b.js', 'Bandeja: dos')
    const f = fuenteDeGit(repo)
    expect([...nuevosDesde(f, c1)]).toEqual([f.commit])
    fs.writeFileSync(path.join(ui, 'novedades.json'), JSON.stringify(f))
    fs.utimesSync(path.join(ui, 'novedades.json'), new Date(), new Date(Date.now() + 5000))
    const r = await pedir(n)
    expect(r.json.sinVer).toBe(1)
    expect(r.json.tanda.n).toBe(1)
  })
})
