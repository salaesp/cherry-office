// Mudanza (mudanza.ts): cifrado por trozos, contenido del paquete y la copia de la base con rutas cambiadas.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { EscritorCifrado, EscritorPaquete, ErrorMudanza, LectorCifrado, cambiarRutas, extraerPaquete, nombrePaqueteValido, reemplazarBase } from '../../src/mudanza.js'
import { SQLiteDB } from '../../src/sqlite.js'

const rapido = { logN: 10, r: 8, p: 1 }
const dirs: string[] = []
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mudanza-test-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

async function cifrar(ruta: string, clave: string, partes: Buffer[]) {
  const e = await EscritorCifrado.crear(ruta, clave, rapido)
  for (const p of partes) await e.escribir(p)
  await e.cerrar()
}

async function descifrarTodo(ruta: string, clave: string): Promise<Buffer> {
  const l = await LectorCifrado.abrir(ruta, clave)
  const out: Buffer[] = []
  try {
    for (;;) {
      try { out.push(Buffer.from(await l.leerHasta(1 << 20))) } catch (e) { if (e instanceof ErrorMudanza && e.causa === 'truncado') break; throw e }
    }
  } finally { await l.cerrar() }
  return Buffer.concat(out)
}

describe('cifrado', () => {
  test('ida y vuelta, también con justo 1 MB y con varios trozos', async () => {
    for (const largo of [0, 5, 1 << 20, (1 << 20) + 1, 3 * (1 << 20) + 17]) {
      const d = tmp()
      const datos = Buffer.alloc(largo, 7).map((_, i) => i % 251)
      await cifrar(path.join(d, 'm'), 'una clave larga', [Buffer.from(datos)])
      expect((await descifrarTodo(path.join(d, 'm'), 'una clave larga')).equals(Buffer.from(datos)), `largo ${largo}`).toBe(true)
      // no queda nada en claro
      if (largo > 100) expect(fs.readFileSync(path.join(d, 'm')).includes(Buffer.from(datos.subarray(0, 64)))).toBe(false)
    }
  })

  test('contraseña incorrecta, archivo tocado, cortado o que no es una mudanza', async () => {
    const d = tmp()
    const m = path.join(d, 'm')
    await cifrar(m, 'correcta123', [Buffer.alloc(3 * (1 << 20), 1)])
    await expect(LectorCifrado.abrir(m, 'otra12345')).rejects.toMatchObject({ causa: 'clave' })

    const b = fs.readFileSync(m)
    const tocado = Buffer.from(b)
    tocado[tocado.length - 100]! ^= 1
    fs.writeFileSync(path.join(d, 't'), tocado)
    await expect(descifrarTodo(path.join(d, 't'), 'correcta123')).rejects.toMatchObject({ causa: 'danado' })

    // cortado justo después del segundo trozo: el que queda último no estaba marcado
    const corte = 44 + 2 * (4 + (1 << 20) + 16)
    fs.writeFileSync(path.join(d, 'c'), b.subarray(0, corte))
    await expect(descifrarTodo(path.join(d, 'c'), 'correcta123')).rejects.toBeInstanceOf(ErrorMudanza)

    fs.writeFileSync(path.join(d, 'z'), 'PK\u0003\u0004 no soy una mudanza, soy un zip cualquiera')
    await expect(LectorCifrado.abrir(path.join(d, 'z'), 'correcta123')).rejects.toMatchObject({ causa: 'formato' })
  })
})

describe('paquete', () => {
  test('nombres permitidos', () => {
    for (const n of ['mudanza.json', 'hq.db', 'oficinas/o1', 'oficinas/o1/oficina.json', 'secretaria/o12/temas/x.md']) expect(nombrePaqueteValido(n), n).toBe(true)
    for (const n of ['', '../x', '/etc/passwd', 'oficinas/o1/../../x', 'otra/cosa', 'oficinas/x1/a', 'C:/x', 'oficinas/o1/a\\b', 'oficinas/o1//a']) expect(nombrePaqueteValido(n), n).toBe(false)
  })

  test('extrae carpetas y archivos, y rechaza nombres peligrosos', async () => {
    const d = tmp()
    const origen = path.join(d, 'archivo.txt')
    fs.writeFileSync(origen, 'hola'.repeat(1000))
    const m = path.join(d, 'm')
    const e = await EscritorCifrado.crear(m, 'clave12345', rapido)
    const p = new EscritorPaquete(e)
    await p.datos('mudanza.json', Buffer.from('{}'))
    await p.carpeta('oficinas/o1')
    await p.archivo('oficinas/o1/sub/archivo.txt', origen)
    await p.fin()
    await e.cerrar()
    const dest = path.join(d, 'dest')
    fs.mkdirSync(dest)
    const l = await LectorCifrado.abrir(m, 'clave12345')
    await extraerPaquete(l, dest)
    await l.cerrar()
    expect(fs.readFileSync(path.join(dest, 'oficinas/o1/sub/archivo.txt'), 'utf8')).toBe('hola'.repeat(1000))
    expect(fs.readFileSync(path.join(dest, 'mudanza.json'), 'utf8')).toBe('{}')

    const m2 = path.join(d, 'm2')
    const e2 = await EscritorCifrado.crear(m2, 'clave12345', rapido)
    const p2 = new EscritorPaquete(e2)
    await p2.datos('oficinas/o1/../../../fuera.txt', Buffer.from('x'))
    await p2.fin()
    await e2.cerrar()
    const dest2 = path.join(d, 'dest2')
    fs.mkdirSync(dest2)
    const l2 = await LectorCifrado.abrir(m2, 'clave12345')
    await expect(extraerPaquete(l2, dest2)).rejects.toMatchObject({ causa: 'danado' })
    await l2.cerrar()
    expect(fs.existsSync(path.join(d, 'fuera.txt'))).toBe(false)
  })
})

describe('base', () => {
  test('cambiarRutas no confunde una oficina con otra que empieza igual', () => {
    const db = new SQLiteDB(':memory:')
    db.exec('CREATE TABLE t (oficina TEXT, n INTEGER, j TEXT)')
    db.run('INSERT INTO t VALUES (?,?,?)', ['/viejo/Ventas', 1, '{"r":"/viejo/Ventas 2/a.md"}'])
    db.run('INSERT INTO t VALUES (?,?,?)', ['/viejo/Ventas 2', 2, 'nada'])
    cambiarRutas(db, [['/viejo/Ventas', '/nuevo/Ventas'], ['/viejo/Ventas 2', '/nuevo/Ventas_2']])
    expect(db.query('SELECT oficina, j FROM t ORDER BY n')).toEqual([
      { oficina: '/nuevo/Ventas', j: '{"r":"/nuevo/Ventas_2/a.md"}' },
      { oficina: '/nuevo/Ventas_2', j: 'nada' },
    ])
  })

  test('reemplazarBase: reemplaza filas, mezcla meta, crea tablas nuevas y quita la sesión de WhatsApp', () => {
    const d = tmp()
    const vieja = new SQLiteDB(path.join(d, 'vieja.db'))
    vieja.exec(`CREATE TABLE sesiones (id TEXT PRIMARY KEY, oficina TEXT); CREATE TABLE mensajes (id INTEGER PRIMARY KEY, sid TEXT REFERENCES sesiones(id), texto TEXT);
      CREATE TABLE meta (clave TEXT PRIMARY KEY, valor TEXT); CREATE TABLE wa_estado (clave TEXT PRIMARY KEY, valor TEXT); CREATE TABLE nueva (x TEXT);`)
    vieja.run("INSERT INTO sesiones VALUES ('s1', '/Users/ana/Oficinas/Taller')")
    vieja.run("INSERT INTO mensajes VALUES (1, 's1', 'mirá /Users/ana/Oficinas/Taller/notas.md')")
    vieja.run("INSERT INTO meta VALUES ('parte:/Users/ana/Oficinas/Taller', '1')")
    vieja.run("INSERT INTO wa_estado VALUES ('activo', '1'), ('numero', '549'), ('transcribir', '1')")
    vieja.run("INSERT INTO nueva VALUES ('y')")
    vieja.close()

    const db = new SQLiteDB(path.join(d, 'hq.db'))
    db.exec('PRAGMA foreign_keys=ON')
    db.exec(`CREATE TABLE sesiones (id TEXT PRIMARY KEY, oficina TEXT, extra INTEGER NOT NULL DEFAULT 0); CREATE TABLE mensajes (id INTEGER PRIMARY KEY, sid TEXT REFERENCES sesiones(id), texto TEXT);
      CREATE TABLE meta (clave TEXT PRIMARY KEY, valor TEXT); CREATE TABLE wa_estado (clave TEXT PRIMARY KEY, valor TEXT); CREATE TABLE solo_aca (x TEXT);`)
    db.run("INSERT INTO sesiones VALUES ('local', '/home/b/Oficinas/Otra', 0)")
    db.run("INSERT INTO mensajes VALUES (9, 'local', 'local')")
    db.run("INSERT INTO meta VALUES ('esquema_v6', '1')")
    db.run("INSERT INTO solo_aca VALUES ('z')")
    reemplazarBase(db, path.join(d, 'vieja.db'), [['/Users/ana/Oficinas/Taller', '/home/b/Oficinas/Taller']])
    expect(db.query('SELECT id, oficina FROM sesiones')).toEqual([{ id: 's1', oficina: '/home/b/Oficinas/Taller' }])
    expect(db.query('SELECT texto FROM mensajes')).toEqual([{ texto: 'mirá /home/b/Oficinas/Taller/notas.md' }])
    expect(db.query('SELECT clave FROM meta ORDER BY clave')).toEqual([{ clave: 'esquema_v6' }, { clave: 'parte:/home/b/Oficinas/Taller' }])
    expect(db.query('SELECT clave FROM wa_estado')).toEqual([{ clave: 'transcribir' }])
    expect(db.query('SELECT x FROM nueva')).toEqual([{ x: 'y' }])
    expect(db.query('SELECT x FROM solo_aca')).toEqual([])
    db.close()
  })
})
