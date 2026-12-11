// Mudanza a otra compu: todo lo de esta instalación en un archivo cifrado con contraseña, para abrirlo en la compu nueva.
//
//   POST /api/mudanza/exportar {clave, destino?} → {archivo, nombre, tam, oficinas, avisos, bajada} (bajadas.ts)
//   POST /api/mudanza/importar {archivo, clave}  → {oficinas:[{nombre, carpeta}], carpeta?, oficina?, respaldo, avisos}
//
// Hay una sola oficina por app: exportar lleva esa (`oficinas` sigue siendo una lista, de un elemento, para que el formato
// no cambie) e importar solo se puede en una app sin oficina, y trae la que estaba abierta en la otra compu (en una
// mudanza vieja con varias, la activa o la primera; las demás no se traen y se avisa).
//
// A diferencia de «Exportar oficina» (paquete.ts), que sirve para compartir una oficina y deja afuera lo privado, la
// mudanza es solo para la misma persona y lleva:
//   - la oficina, entera;
//   - `hq.db` entera: conversaciones, reuniones, entregas, costos, tareas, la secretaría y los chats y mensajes de WhatsApp;
//   - la memoria de la secretaría (`<datosDir>/secretaria/`, solo sus carpetas de memoria) y la agenda de la Bandeja;
//   - las preferencias de Ajustes (permisos, conectores, formato de hora, zona horaria, modelos, IA, motor, voz) y la calibración del
//     consumo (`puntos_por_usd`);
//   - los conectores MCP agregados (`conectores-mcp.json`) con sus claves y sesiones: acá están cifrados con el llavero de
//     esta compu, así que viajan en claro DENTRO del archivo (que va cifrado entero) y al importar se vuelven a cifrar con
//     el llavero de la compu nueva (conectores-mcp.ts, `paraMudanza` / `traerDeMudanza`).
// No lleva lo que está atado a esta compu o equivale a una sesión iniciada: la sesión vinculada de WhatsApp (sus llaves) y
// sus audios e imágenes (cifrados con el llavero), los secretos y la sesión de Instagram (cifrados con el llavero), los
// dispositivos vinculados (son accesos a ESTA compu: en la nueva se vuelven a emparejar), las rutas propias de esta compu
// en config.json (las carpetas extra de los agentes se avisan), los modelos descargados ni los registros.
//
// Seguridad:
//   - El archivo va cifrado entero (AES-256-GCM en trozos de 1 MB, cada uno autenticado y numerado, el último marcado; la
//     clave sale de la contraseña con scrypt). Sin la contraseña no se lee, y uno armado o tocado por otro no se importa.
//   - Lo descifrado se arma dentro de la carpeta de datos de la app (vedada a los agentes, datos-vedados.ts), nunca en el
//     temporal del sistema, y cada cosa vuelve a su lugar: la base a hq.db y la memoria de la secretaría a su carpeta.
//   - Importar REEMPLAZA lo que hay en hq.db (los ids de las filas no se pueden mezclar); antes deja una copia
//     (`hq.antes-de-mudanza-<fecha>.db`) en la carpeta de datos.
import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCb, type ScryptOptions } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Config } from './config.js'
import { ErrorAPI } from './errores.js'
import { iso } from './entregas.js'
import { dentro, esDirectorio } from './explorador.js'
import { codificar, esObjeto, type Obj } from './json.js'
import { jsonSwift } from './json-swift.js'
import { OficinaStore } from './oficina.js'
import { Oficinas } from './oficinas.js'
import { carpetaDestino, cuerpo, moverCarpeta, nombreInvalido, recorrer, reemplazarEnTextos } from './paquete.js'
import type { RespuestaAPI, SubRouter } from './router.js'
import { sobreOficina } from './rutas-oficinas.js'
import { carpetaSecretaria, clasesMemoria } from './secretaria-memoria.js'
import { mcpAgregadosDe } from './conectores-mcp.js'
import { escribirAtomico } from './oficina.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { bajadasDe } from './bajadas.js'
import { SQLiteDB, txt, type SQLValor } from './sqlite.js'
import { conAvance, tamTrabajo } from './trabajos.js'
import { Validar } from './validar.js'
import { aplicarZonaHoraria } from './hora.js'

export const extensionMudanza = '.oficina-mudanza'
export const minClave = 8
/** Preferencias de config.json que viajan (el resto son rutas o datos de esta compu). */
export const preferencias = ['modo_permisos', 'conectores_agentes', 'formato_hora', 'zona_horaria', 'modelos', 'ia', 'motor', 'voz', 'puntos_por_usd'] as const
/** Lo que no viaja y se avisa al exportar y al importar. */
export const avisoNoViaja = 'La sesión de WhatsApp, los secretos, la sesión de Instagram y los dispositivos vinculados (celular, charm, navegadores, apps conectadas) no viajan: en la compu nueva volvé a vincularlos.'
export const avisoApagarVieja = 'Cuando la oficina nueva ande, apagá la de la compu anterior: si las dos quedan prendidas, las dos corren las tareas programadas y la secretaría, y los conectores que entran con sesión pueden quedar sin sesión en una de ellas.'
/** Claves de `wa_estado` que describen la sesión vinculada: no viajan (en la compu nueva se vuelve a escanear el QR). */
export const estadoSesionWA = ['activo', 'numero', 'revocado', 'telefonoVisto']
const maxTotal = 64 * 1024 * 1024 * 1024
const maxEntradas = 500_000

// MARK: - cifrado (puro, con unit tests)

const magia = Buffer.from('OFICINA-MUDANZA\0', 'latin1') // 16 bytes
const versionFormato = 1
const largoEncabezado = 16 + 4 + 16 + 8
const trozo = 1 << 20
const largoTag = 16

export class ErrorMudanza extends Error {
  constructor(readonly causa: 'formato' | 'clave' | 'danado' | 'truncado' | 'tam', m: string) {
    super(m)
    this.name = 'ErrorMudanza'
  }
}

type Parametros = { logN: number; r: number; p: number }
const porDefecto: Parametros = { logN: 17, r: 8, p: 1 }

function derivar(clave: string, sal: Buffer, { logN, r, p }: Parametros): Promise<Buffer> {
  const N = 2 ** logN
  const op: ScryptOptions = { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }
  return new Promise((ok, mal) => scryptCb(clave.normalize('NFC'), sal, 32, op, (e, k) => (e ? mal(e) : ok(k))))
}

function nonce(prefijo: Buffer, n: number): Buffer {
  const b = Buffer.alloc(12)
  prefijo.copy(b, 0)
  b.writeUInt32BE(n, 8)
  return b
}

/** Escribe un archivo cifrado de a trozos. `cerrar()` escribe el último trozo (marcado) y cierra. */
export class EscritorCifrado {
  private pendiente: Buffer[] = []
  private largo = 0
  private n = 0
  private constructor(private readonly fd: fs.promises.FileHandle, private readonly clave: Buffer, private readonly encabezado: Buffer) {}

  static async crear(ruta: string, contrasena: string, param: Parametros = porDefecto): Promise<EscritorCifrado> {
    const sal = randomBytes(16)
    const prefijo = randomBytes(8)
    const enc = Buffer.concat([magia, Buffer.from([versionFormato, param.logN, param.r, param.p]), sal, prefijo])
    const clave = await derivar(contrasena, sal, param)
    const fd = await fs.promises.open(ruta, 'wx', 0o600)
    try {
      await fd.write(enc)
    } catch (e) {
      await fd.close()
      throw e
    }
    return new EscritorCifrado(fd, clave, enc)
  }

  private async sellar(datos: Buffer, ultimo: boolean) {
    if (this.n >= 0xffffffff) throw new ErrorMudanza('tam', 'demasiados trozos')
    const c = createCipheriv('aes-256-gcm', this.clave, nonce(this.encabezado.subarray(36, 44), this.n++))
    c.setAAD(Buffer.concat([this.encabezado, Buffer.from([ultimo ? 1 : 0])]))
    const ct = Buffer.concat([c.update(datos), c.final()])
    const largo = Buffer.alloc(4)
    largo.writeUInt32BE(datos.length)
    await this.fd.write(Buffer.concat([largo, ct, c.getAuthTag()]))
  }

  async escribir(b: Buffer) {
    if (b.length === 0) return
    this.pendiente.push(b)
    this.largo += b.length
    // el último trozo se guarda para `cerrar` (tiene que salir marcado aunque sea justo de 1 MB)
    while (this.largo > trozo) {
      const todo = Buffer.concat(this.pendiente)
      await this.sellar(todo.subarray(0, trozo), false)
      const resto = todo.subarray(trozo)
      this.pendiente = [resto]
      this.largo = resto.length
    }
  }

  async cerrar() {
    try {
      await this.sellar(Buffer.concat(this.pendiente), true)
      this.pendiente = []
    } finally {
      await this.fd.close()
    }
  }

  /** Cierra sin terminar (al fallar): el archivo queda incompleto y lo borra quien llama. */
  async abortar() { try { await this.fd.close() } catch {} }
}

/** Lee un archivo hecho con `EscritorCifrado`. Cada trozo se verifica antes de entregar un solo byte. */
export class LectorCifrado {
  private actual = Buffer.alloc(0)
  private pos = 0 // dentro del archivo
  private n = 0
  private terminado = false
  private constructor(private readonly fd: fs.promises.FileHandle, private readonly tam: number, private readonly clave: Buffer, private readonly encabezado: Buffer) {}

  static async abrir(ruta: string, contrasena: string): Promise<LectorCifrado> {
    const fd = await fs.promises.open(ruta, 'r')
    try {
      const tam = (await fd.stat()).size
      const enc = Buffer.alloc(largoEncabezado)
      const { bytesRead } = await fd.read(enc, 0, largoEncabezado, 0)
      if (bytesRead < largoEncabezado || !enc.subarray(0, 16).equals(magia)) throw new ErrorMudanza('formato', 'no es un archivo de mudanza')
      if (enc[16] !== versionFormato) throw new ErrorMudanza('formato', 'versión desconocida')
      const param = { logN: enc[17]!, r: enc[18]!, p: enc[19]! }
      // topes: que un archivo armado no pida memoria o tiempo sin límite
      if (param.logN < 10 || param.logN > 20 || param.r < 1 || param.r > 16 || param.p < 1 || param.p > 4) throw new ErrorMudanza('formato', 'parámetros inválidos')
      const clave = await derivar(contrasena, enc.subarray(20, 36), param)
      const l = new LectorCifrado(fd, tam, clave, enc)
      l.pos = largoEncabezado
      // el primer trozo dice si la contraseña es la correcta
      try {
        await l.siguiente()
      } catch (e) {
        if (e instanceof ErrorMudanza && e.causa === 'danado' && l.n === 1) throw new ErrorMudanza('clave', 'contraseña incorrecta')
        throw e
      }
      return l
    } catch (e) {
      await fd.close()
      throw e
    }
  }

  async cerrar() { try { await this.fd.close() } catch {} }

  /** Cuánto del archivo se leyó, de 0 a 1. */
  get avance(): number { return this.tam > 0 ? Math.min(1, this.pos / this.tam) : 0 }

  private async leerCrudo(n: number): Promise<Buffer> {
    if (this.pos + n > this.tam) throw new ErrorMudanza('truncado', 'el archivo está cortado')
    const b = Buffer.alloc(n)
    let leido = 0
    while (leido < n) {
      const { bytesRead } = await this.fd.read(b, leido, n - leido, this.pos + leido)
      if (bytesRead === 0) throw new ErrorMudanza('truncado', 'el archivo está cortado')
      leido += bytesRead
    }
    this.pos += n
    return b
  }

  /** Descifra el próximo trozo en `actual`. Devuelve false si ya no hay más. */
  private async siguiente(): Promise<boolean> {
    if (this.terminado) return false
    const largo = (await this.leerCrudo(4)).readUInt32BE(0)
    if (largo > trozo) throw new ErrorMudanza('danado', 'trozo inválido')
    const ct = await this.leerCrudo(largo)
    const tag = await this.leerCrudo(largoTag)
    const ultimo = this.pos === this.tam
    const d = createDecipheriv('aes-256-gcm', this.clave, nonce(this.encabezado.subarray(36, 44), this.n++))
    d.setAAD(Buffer.concat([this.encabezado, Buffer.from([ultimo ? 1 : 0])]))
    d.setAuthTag(tag)
    try {
      this.actual = Buffer.concat([this.actual, d.update(ct), d.final()])
    } catch {
      // también cae acá un archivo cortado justo entre trozos: el que quedó último no estaba marcado como último
      throw new ErrorMudanza('danado', 'el archivo está dañado')
    }
    if (ultimo) this.terminado = true
    return true
  }

  /** Exactamente `n` bytes. */
  async leer(n: number): Promise<Buffer> {
    while (this.actual.length < n) {
      if (!(await this.siguiente())) throw new ErrorMudanza('truncado', 'el archivo está cortado')
    }
    const b = this.actual.subarray(0, n)
    this.actual = this.actual.subarray(n)
    return b
  }

  /** Entre 1 y `n` bytes (lo que haya del trozo actual). */
  async leerHasta(n: number): Promise<Buffer> {
    if (this.actual.length === 0 && !(await this.siguiente())) throw new ErrorMudanza('truncado', 'el archivo está cortado')
    if (this.actual.length === 0) return this.leerHasta(n)
    const b = this.actual.subarray(0, Math.min(n, this.actual.length))
    this.actual = this.actual.subarray(b.length)
    return b
  }

  /** Después del registro final no puede quedar nada. */
  async verificarFin() {
    if (this.actual.length > 0) throw new ErrorMudanza('danado', 'sobran datos')
    if (await this.siguiente()) {
      if (this.actual.length > 0) throw new ErrorMudanza('danado', 'sobran datos')
    }
    if (!this.terminado || this.pos !== this.tam) throw new ErrorMudanza('danado', 'sobran datos')
  }
}

// MARK: - contenido: una lista de carpetas y archivos (como un tar mínimo)

const tipoFin = 0
const tipoDir = 1
const tipoArchivo = 2

export class EscritorPaquete {
  entradas = 0
  /** Bytes de contenido escritos hasta ahora (para el avance de la mudanza). */
  bytes = 0
  constructor(private readonly c: EscritorCifrado) {}

  private async cabecera(tipo: number, nombre: string, extra?: Buffer) {
    const n = Buffer.from(nombre, 'utf8')
    if (n.length > 0xffff) throw new ErrorAPI(500, 'Hay un nombre de archivo demasiado largo.')
    const h = Buffer.alloc(3)
    h.writeUInt8(tipo, 0)
    h.writeUInt16BE(n.length, 1)
    await this.c.escribir(Buffer.concat([h, n, ...(extra ? [extra] : [])]))
    this.entradas++
  }

  async carpeta(nombre: string) { await this.cabecera(tipoDir, nombre) }

  async datos(nombre: string, b: Buffer) {
    const tam = Buffer.alloc(8)
    tam.writeBigUInt64BE(BigInt(b.length))
    await this.cabecera(tipoArchivo, nombre, tam)
    await this.c.escribir(b)
    this.bytes += b.length
  }

  /** Un archivo del disco, de a pedazos. Si cambia de tamaño mientras se lee, lleva lo que medía al empezar. */
  async archivo(nombre: string, ruta: string) {
    const fd = await fs.promises.open(ruta, 'r')
    try {
      const tamano = (await fd.stat()).size
      const tam = Buffer.alloc(8)
      tam.writeBigUInt64BE(BigInt(tamano))
      await this.cabecera(tipoArchivo, nombre, tam)
      let falta = tamano
      const buf = Buffer.alloc(trozo)
      while (falta > 0) {
        const { bytesRead } = await fd.read(buf, 0, Math.min(falta, buf.length), null)
        if (bytesRead === 0) {
          // se achicó mientras lo leía: completa con ceros para no romper el formato
          await this.c.escribir(Buffer.alloc(falta))
          break
        }
        await this.c.escribir(Buffer.from(buf.subarray(0, bytesRead)))
        falta -= bytesRead
        this.bytes += bytesRead
      }
    } finally {
      await fd.close()
    }
  }

  async fin() {
    await this.c.escribir(Buffer.from([tipoFin]))
  }
}

/** Nombre aceptable dentro del paquete: relativo, sin `..`, y en uno de los lugares conocidos. */
export function nombrePaqueteValido(n: string): boolean {
  if (n === '' || nombreInvalido(n) || n.includes('\\') || n.endsWith('/')) return false
  if (n === 'mudanza.json' || n === 'hq.db' || n === 'conectores-mcp.json') return true
  return /^(oficinas|secretaria)\/o\d{1,4}(\/.+)?$/.test(n) && !n.split('/').some((x) => x === '' || x === '.')
}

/** Extrae el paquete en `destino` (que existe y está vacía). */
export async function extraerPaquete(l: LectorCifrado, destino: string) {
  let total = 0
  for (let i = 0; ; i++) {
    if (i > maxEntradas) throw new ErrorMudanza('tam', 'demasiadas entradas')
    const tipo = (await l.leer(1))[0]
    if (tipo === tipoFin) break
    if (tipo !== tipoDir && tipo !== tipoArchivo) throw new ErrorMudanza('danado', 'entrada inválida')
    const largo = (await l.leer(2)).readUInt16BE(0)
    const nombre = (await l.leer(largo)).toString('utf8')
    if (!nombrePaqueteValido(nombre)) throw new ErrorMudanza('danado', 'nombre inválido')
    const p = path.resolve(destino, ...nombre.split('/'))
    if (!dentro(destino, p) || p === destino) throw new ErrorMudanza('danado', 'nombre inválido')
    if (tipo === tipoDir) {
      fs.mkdirSync(p, { recursive: true })
      continue
    }
    const tam = Number((await l.leer(8)).readBigUInt64BE(0))
    total += tam
    if (!Number.isSafeInteger(tam) || total > maxTotal) throw new ErrorMudanza('tam', 'demasiado grande')
    fs.mkdirSync(path.dirname(p), { recursive: true })
    const sal = await fs.promises.open(p, 'wx', 0o600)
    try {
      let falta = tam
      while (falta > 0) {
        const b = await l.leerHasta(Math.min(falta, trozo))
        await sal.write(b)
        falta -= b.length
      }
    } finally {
      await sal.close()
    }
  }
  await l.verificarFin()
}

// MARK: - base de datos

const comillas = (n: string) => `"${n.replace(/"/g, '""')}"`

type InfoTabla = { nombre: string; virtual: boolean; sql: string }

/** Tablas de un esquema (`main` o uno adjunto), sin las internas de SQLite ni las «sombra» de FTS5. */
export function tablas(db: SQLiteDB, esquema = 'main'): InfoTabla[] {
  const filas = db.query(`SELECT name, sql FROM ${comillas(esquema)}.sqlite_master WHERE type='table'`)
  const todas = filas.map((f) => ({ nombre: txt(f.name), sql: txt(f.sql), virtual: txt(f.sql).trim().toUpperCase().startsWith('CREATE VIRTUAL') }))
  const virtuales = todas.filter((t) => t.virtual).map((t) => t.nombre)
  return todas.filter((t) => !t.nombre.startsWith('sqlite_') && !virtuales.some((v) => t.nombre.startsWith(v + '_')))
}

function columnas(db: SQLiteDB, esquema: string, tabla: string): { nombre: string; tipo: string }[] {
  return db.query(`PRAGMA ${comillas(esquema)}.table_info(${comillas(tabla)})`).map((f) => ({ nombre: txt(f.name), tipo: txt(f.type).toUpperCase() }))
}

/** Expresión SQL que cambia en `col` cada ruta vieja por la nueva. En dos pasos (vieja → marca → nueva) y de la más larga a
 *  la más corta, para que «…/Ventas» no toque a «…/Ventas 2» ni una ruta nueva vuelva a reemplazarse. */
export function expresionRutas(col: string, pares: [string, string][]): { expr: string; params: SQLValor[]; donde: string; paramsDonde: SQLValor[] } {
  const orden = pares.map(([v, n], i) => ({ v, n, marca: `\uE000mudanza${i}\uE001` })).sort((a, b) => b.v.length - a.v.length)
  let expr = col
  const params: SQLValor[] = []
  for (const o of orden) { expr = `REPLACE(${expr}, ?, ?)`; params.push(o.v, o.marca) }
  for (const o of orden) { expr = `REPLACE(${expr}, ?, ?)`; params.push(o.marca, o.n) }
  return { expr, params, donde: orden.map(() => `instr(${col}, ?) > 0`).join(' OR '), paramsDonde: orden.map((o) => o.v) }
}

/** Cambia las rutas viejas por las nuevas en todas las columnas de texto de todas las tablas (la columna `oficina`, las
 *  claves de `meta` como `parte:<carpeta>`, rutas dentro de JSON y de los mensajes). */
export function cambiarRutas(db: SQLiteDB, pares: [string, string][]) {
  const utiles = pares.filter(([v, n]) => v !== '' && v !== n)
  if (utiles.length === 0) return
  for (const t of tablas(db)) {
    for (const c of columnas(db, 'main', t.nombre)) {
      if (!(c.tipo === '' || c.tipo.includes('TEXT') || c.tipo.includes('CHAR') || c.tipo.includes('CLOB'))) continue
      const col = comillas(c.nombre)
      const { expr, params, donde, paramsDonde } = expresionRutas(col, utiles)
      db.run(`UPDATE OR REPLACE ${comillas(t.nombre)} SET ${col} = ${expr} WHERE ${donde}`, [...params, ...paramsDonde])
    }
  }
}

/** Reemplaza el contenido de `db` por el de la base en `ruta` (misma conexión: lo que el backend tiene abierto sigue
 *  andando). Las tablas que solo existen acá quedan vacías; las que solo existen allá se crean. `meta` se mezcla. */
export function reemplazarBase(db: SQLiteDB, ruta: string, pares: [string, string][]) {
  db.run('ATTACH DATABASE ? AS mudanza', [ruta])
  try {
    const propias = tablas(db)
    const llegadas = tablas(db, 'mudanza')
    db.transaccion(() => {
      db.exec('PRAGMA defer_foreign_keys=ON')
      for (const t of propias) if (t.nombre !== 'meta') db.exec(`DELETE FROM main.${comillas(t.nombre)}`)
      for (const t of llegadas) {
        let destino = propias.find((p) => p.nombre === t.nombre)
        if (!destino) {
          // una tabla de una versión más nueva: se crea igual (solo tablas comunes; las virtuales las arma su módulo)
          if (t.virtual || !/^CREATE TABLE /i.test(t.sql.trim())) continue
          db.exec(t.sql.trim().replace(/^CREATE TABLE (IF NOT EXISTS )?/i, 'CREATE TABLE IF NOT EXISTS main.'))
          destino = t
        }
        const mias = new Set(columnas(db, 'main', t.nombre).map((c) => c.nombre))
        const cols = columnas(db, 'mudanza', t.nombre).map((c) => c.nombre).filter((c) => mias.has(c))
        if (cols.length === 0) continue
        const lista = cols.map(comillas).join(', ')
        const verbo = t.nombre === 'meta' ? 'INSERT OR REPLACE' : 'INSERT'
        db.exec(`${verbo} INTO main.${comillas(t.nombre)} (${lista}) SELECT ${lista} FROM mudanza.${comillas(t.nombre)}`)
      }
      cambiarRutas(db, pares)
      if (propias.some((t) => t.nombre === 'wa_estado') || llegadas.some((t) => t.nombre === 'wa_estado')) {
        db.run(`DELETE FROM main.wa_estado WHERE clave IN (${estadoSesionWA.map(() => '?').join(',')})`, estadoSesionWA)
      }
    })
  } finally {
    db.exec('DETACH DATABASE mudanza')
  }
}

// MARK: - rutas

const sello = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)

export class MudanzaRouter implements SubRouter {
  private ocupado = false
  constructor(private readonly s: Servicios) {}

  static esRuta(p: string) { return p === '/api/mudanza/exportar' || p === '/api/mudanza/importar' }

  async handle(method: string, p: string, _q: Record<string, string>, body?: Buffer): Promise<RespuestaAPI | null> {
    if (!MudanzaRouter.esRuta(p)) return null
    if (method !== 'POST') return { status: 405, json: codificar({ error: 'método no permitido' }) }
    if (this.ocupado) return { status: 409, json: codificar({ error: 'Ya hay una mudanza en curso.' }) }
    this.ocupado = true
    try {
      const obj = p === '/api/mudanza/exportar' ? await this.exportar(body) : await this.importar(body)
      return { status: 200, json: codificar(obj) }
    } catch (e) {
      if (e instanceof ErrorAPI) return { status: e.status, json: codificar({ error: e.mensaje }) }
      this.s.log.error(`mudanza: ${e instanceof Error ? e.message : e}`)
      return { status: 500, json: codificar({ error: 'No pude completar la mudanza.' }) }
    } finally {
      this.ocupado = false
    }
  }

  private leerConfig(): Obj {
    try {
      const o: unknown = JSON.parse(fs.readFileSync(this.s.oficinas.estadoPath, 'utf8'))
      return esObjeto(o) ? o : {}
    } catch {
      return {}
    }
  }


  /** Carpeta temporal dentro de la carpeta de datos (vedada a los agentes), nunca en el temporal del sistema. */
  private temporal(): string {
    fs.mkdirSync(this.s.config.datosDir, { recursive: true, mode: 0o700 })
    return fs.mkdtempSync(path.join(this.s.config.datosDir, '.mudanza-'))
  }

  // MARK: exportar

  async exportar(body?: Buffer): Promise<Obj> {
    const d = cuerpo(body, false)
    const clave = typeof d.clave === 'string' ? d.clave : ''
    if ([...clave].length < minClave) throw new ErrorAPI(400, `La contraseña tiene que tener al menos ${minClave} caracteres.`)
    if (clave.length > 1024) throw new ErrorAPI(400, 'La contraseña es demasiado larga.')
    const destino = carpetaDestino(this.s.config, Validar.texto(d.destino, 'destino', 1024, false))
    const cfg = this.leerConfig()
    const activa = this.s.oficinas.activa()?.carpeta
    if (!activa) throw new ErrorAPI(409, 'No hay una oficina para llevar.')
    const carpetas = [activa]

    const prefs: Obj = {}
    for (const k of preferencias) if (cfg[k] !== undefined && cfg[k] !== null) prefs[k] = cfg[k]
    const oficinas = carpetas.map((c, i) => {
      let nombre = path.basename(c)
      try { nombre = OficinaStore.leer(c).nombre } catch {}
      return { id: `o${i + 1}`, carpeta: c, nombre }
    })
    const man = {
      formato: versionFormato, app: 'oficina', tipo: 'mudanza', version: this.s.config.version, exportada: iso(Date.now() / 1000),
      origen: { plataforma: process.platform }, oficinas, activa, preferencias: prefs,
    }

    const fecha = new Date().toISOString().slice(0, 10)
    let archivo = path.join(destino, `Mudanza de Oficina ${fecha}${extensionMudanza}`)
    for (let n = 2; fs.existsSync(archivo); n++) archivo = path.join(destino, `Mudanza de Oficina ${fecha} ${n}${extensionMudanza}`)

    const tmp = this.temporal()
    let esc: EscritorCifrado | undefined
    const av = this.s.trabajos?.empezar({ id: 'mudanza', tipo: 'mudanza', titulo: 'Armando la mudanza', sub: 'Copiando la base' })
    try {
      const base = path.join(tmp, 'hq.db')
      this.s.store.db.run('VACUUM INTO ?', [base])
      esc = await EscritorCifrado.crear(archivo, clave)
      const paq = new EscritorPaquete(esc)
      const carpetasPaq: [string, string][] = []
      const sueltos: [string, string][] = []
      for (const o of oficinas) {
        carpetasPaq.push([o.carpeta, `oficinas/${o.id}`])
        // solo las carpetas de la memoria: lo demás de `secretaria/` (restos del lugar viejo) no viaja
        const sec = carpetaSecretaria(this.s.config.datosDir, o.carpeta)
        for (const c of clasesMemoria) if (esDirectorio(path.join(sec, c))) carpetasPaq.push([path.join(sec, c), `secretaria/${o.id}/${c}`])
        const agenda = path.join(sec, 'agenda.json')
        try { if (fs.statSync(agenda).isFile()) sueltos.push([agenda, `secretaria/${o.id}/agenda.json`]) } catch {}
      }
      const mcp = mcpAgregadosDe(this.s)?.paraMudanza() ?? []
      let total = 0
      try { total = fs.statSync(base).size } catch {}
      for (const [c] of carpetasPaq) for (const [, st] of recorrer(c)) if (st.isFile()) total += st.size
      const correr = async () => {
        await paq.datos('mudanza.json', Buffer.from(jsonSwift(man), 'utf8'))
        await paq.archivo('hq.db', base)
        fs.rmSync(base, { force: true })
        if (mcp.length > 0) await paq.datos('conectores-mcp.json', Buffer.from(JSON.stringify({ version: 1, servidores: mcp }), 'utf8'))
        for (const [c, pref] of carpetasPaq) await this.empacarCarpeta(paq, c, pref)
        for (const [ruta, nombre] of sueltos) await paq.archivo(nombre, ruta)
        await paq.fin()
      }
      const medir = () => ({ sub: `${tamTrabajo(paq.bytes)} de ${tamTrabajo(total)}`, pct: total > 0 ? Math.min(0.99, paq.bytes / total) : undefined })
      if (av) await conAvance(av, medir, correr)
      else await correr()
      await esc.cerrar()
      esc = undefined
      av?.terminar()
    } catch (e) {
      av?.fallar()
      await esc?.abortar()
      fs.rmSync(archivo, { force: true })
      if (e instanceof ErrorAPI) throw e
      this.s.log.error(`mudanza: no pude exportar: ${e instanceof Error ? e.message : e}`)
      throw new ErrorAPI(500, 'No pude armar el archivo de la mudanza.')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
    let tam = 0
    try { tam = fs.statSync(archivo).size } catch {}
    this.s.log.info(`mudanza exportada oficinas=${oficinas.length} tam=${tam}`)
    const avisos: string[] = []
    if (oficinas.length > 0) avisos.push(avisoNoViaja, avisoApagarVieja)
    const extra = Array.isArray(cfg.oficina_dirs_extra) ? cfg.oficina_dirs_extra.filter((x): x is string => typeof x === 'string') : []
    if (extra.length > 0) avisos.push(`Las carpetas extra de los agentes son de esta compu y no viajan (${extra.join(', ')}): en la nueva agregalas en config.json si las necesitás.`)
    const bajada = bajadasDe(this.s)?.anotar(archivo)
    return { archivo, nombre: path.basename(archivo), tam, oficinas: oficinas.map((o) => ({ nombre: o.nombre, carpeta: o.carpeta })), avisos, ...(bajada ? { bajada } : {}) }
  }

  private async empacarCarpeta(paq: EscritorPaquete, origen: string, prefijo: string) {
    await paq.carpeta(prefijo)
    for (const [rel, st] of recorrer(origen)) {
      const nombre = rel.slice(rel.lastIndexOf('/') + 1)
      if (nombre === '.DS_Store' || st.isSymbolicLink()) continue
      if (st.isDirectory()) await paq.carpeta(`${prefijo}/${rel}`)
      else if (st.isFile()) await paq.archivo(`${prefijo}/${rel}`, path.join(origen, ...rel.split('/')))
    }
  }

  // MARK: importar

  async importar(body?: Buffer): Promise<Obj> {
    const d = cuerpo(body, false)
    const pedido = (Validar.texto(d.archivo, 'archivo', 1024) ?? '').trim()
    if (!(path.isAbsolute(pedido) || pedido.startsWith('~/') || pedido.startsWith('~\\'))) throw new ErrorAPI(400, 'El archivo tiene que ser una ruta absoluta.')
    const clave = typeof d.clave === 'string' ? d.clave : ''
    if (clave === '') throw new ErrorAPI(400, 'Falta la contraseña.')
    if (clave.length > 1024) throw new ErrorAPI(400, 'La contraseña es demasiado larga.')
    this.s.oficinas.exigirSinOficina()
    const archivo = Config.ruta(pedido, this.s.config.home)
    let st: fs.Stats | undefined
    try { st = fs.statSync(archivo) } catch {}
    if (!st || !st.isFile()) throw new ErrorAPI(404, 'No encuentro ese archivo.')

    const tmp = this.temporal()
    const av = this.s.trabajos?.empezar({ id: 'mudanza', tipo: 'mudanza', titulo: 'Trayendo la mudanza', sub: 'Abriendo el archivo' })
    try {
      let l: LectorCifrado
      try {
        l = await LectorCifrado.abrir(archivo, clave)
      } catch (e) {
        throw this.errorLectura(e)
      }
      try {
        const lec = l
        const extraer = () => extraerPaquete(lec, tmp)
        const medir = () => ({ sub: `${tamTrabajo(lec.avance * st!.size)} de ${tamTrabajo(st!.size)}`, pct: lec.avance * 0.9 })
        if (av) await conAvance(av, medir, extraer)
        else await extraer()
      } catch (e) {
        throw this.errorLectura(e)
      } finally {
        await l.cerrar()
      }
      av?.avanzar({ sub: 'Acomodando los datos', pct: 0.95 })
      const r = this.instalar(tmp)
      av?.terminar()
      return r
    } catch (e) {
      av?.fallar()
      throw e
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }

  private errorLectura(e: unknown): ErrorAPI {
    if (e instanceof ErrorAPI) return e
    if (e instanceof ErrorMudanza) {
      if (e.causa === 'clave') return new ErrorAPI(400, 'La contraseña no es correcta.')
      if (e.causa === 'formato') return new ErrorAPI(400, 'Ese archivo no es una mudanza de Oficina.')
      if (e.causa === 'tam') return new ErrorAPI(413, 'El archivo es demasiado grande.')
      return new ErrorAPI(400, 'El archivo está dañado o incompleto.')
    }
    this.s.log.warn(`mudanza: no pude leer: ${e instanceof Error ? e.message : e}`)
    if ((e as NodeJS.ErrnoException)?.code === 'ENOSPC') return new ErrorAPI(507, 'No hay lugar en el disco.')
    return new ErrorAPI(400, 'No pude leer ese archivo.')
  }

  /** Con el paquete ya descifrado en `tmp`: oficinas a su carpeta, base a hq.db, memoria de la secretaría, preferencias. */
  private instalar(tmp: string): Obj {
    const { config, oficinas: ofs, store, log } = this.s
    let man: unknown
    try { man = JSON.parse(fs.readFileSync(path.join(tmp, 'mudanza.json'), 'utf8')) } catch {}
    if (!esObjeto(man) || man.tipo !== 'mudanza' || man.formato !== versionFormato || !Array.isArray(man.oficinas)) throw new ErrorAPI(400, 'Ese archivo no es una mudanza de Oficina.')
    // una sola oficina por app: la que estaba abierta (o la primera, si una mudanza vieja trae varias)
    const validas = man.oficinas.filter((o): o is Obj => esObjeto(o) && typeof o.id === 'string' && /^o\d{1,4}$/.test(o.id) && typeof o.carpeta === 'string' && o.carpeta !== '')
    const elegida = validas.find((o) => o.carpeta === man.activa) ?? validas[0]
    const base = path.join(tmp, 'hq.db')
    try {
      const prueba = new SQLiteDB(base, { soloLectura: true })
      try {
        if (txt(prueba.query('PRAGMA quick_check')[0]?.quick_check) !== 'ok') throw new Error('quick_check')
      } finally {
        prueba.close()
      }
    } catch {
      throw new ErrorAPI(400, 'La base que trae la mudanza está dañada.')
    }

    // copia de lo que había en esta compu, por las dudas
    const respaldo = path.join(config.datosDir, `hq.antes-de-mudanza-${sello()}.db`)
    try {
      store.db.run('VACUUM INTO ?', [respaldo])
    } catch {
      throw new ErrorAPI(500, 'No pude respaldar los datos de esta compu; no sigo.')
    }

    const avisos: string[] = []
    if (validas.length > 1) {
      const otras = validas.filter((o) => o !== elegida).map((o) => `«${typeof o.nombre === 'string' ? o.nombre : o.id}»`)
      avisos.push(`La mudanza trae varias oficinas y esta app tiene una sola: no traje ${otras.join(', ')}.`)
    }
    const pares: [string, string][] = []
    const llegadas: { nombre: string; carpeta: string; vieja: string }[] = []
    fs.mkdirSync(config.oficinasDir, { recursive: true })
    for (const o of elegida ? [elegida] : []) {
      if (typeof o.id !== 'string' || typeof o.carpeta !== 'string') continue
      const src = path.join(tmp, 'oficinas', o.id)
      if (!OficinaStore.existe(src)) {
        avisos.push(`No vino la carpeta de «${typeof o.nombre === 'string' ? o.nombre : o.id}».`)
        continue
      }
      const vieja = o.carpeta
      const base = vieja.replaceAll('\\', '/').split('/').filter((x) => x !== '').pop() ?? ''
      let nombre = typeof o.nombre === 'string' ? o.nombre : base
      try { nombre = OficinaStore.leer(src).nombre } catch {}
      const dest = Oficinas.carpetaLibre(config.oficinasDir, base || nombre)
      try {
        moverCarpeta(src, dest)
      } catch {
        throw new ErrorAPI(500, `No pude crear la carpeta de «${nombre}».`)
      }
      const reemplazos: [string, string][] = [[vieja, dest]]
      if (vieja.includes('\\')) reemplazos.push([vieja.replaceAll('\\', '/'), dest])
      reemplazarEnTextos(dest, reemplazos)
      pares.push(...reemplazos)
      llegadas.push({ nombre, carpeta: dest, vieja })

      const sec = path.join(tmp, 'secretaria', o.id)
      if (esDirectorio(sec)) {
        // una oficina por app: la memoria va a `secretaria/`; si ya había una, queda al lado como `secretaria.antes-de-mudanza-…`
        const destSec = path.join(config.datosDir, 'secretaria')
        try {
          if (fs.existsSync(destSec)) fs.renameSync(destSec, `${destSec}.antes-de-mudanza-${sello()}`)
          fs.mkdirSync(path.dirname(destSec), { recursive: true, mode: 0o700 })
          moverCarpeta(sec, destSec)
        } catch {
          avisos.push(`No pude traer la memoria de la secretaría de «${nombre}».`)
        }
      }
    }
    if (llegadas.length === 0) throw new ErrorAPI(400, 'La mudanza no trae ninguna oficina.')

    try {
      reemplazarBase(store.db, base, pares)
    } catch (e) {
      log.error(`mudanza: no pude cargar la base: ${e instanceof Error ? e.message : e}`)
      throw new ErrorAPI(500, `La oficina quedó en ${config.oficinasDir}, pero no pude cargar las conversaciones y el historial.`)
    }
    // lo que la base trae de las oficinas que no vinieron (mudanza vieja con varias) no le sirve a nadie
    for (const o of validas) if (o !== elegida && typeof o.carpeta === 'string' && !llegadas.some((x) => x.carpeta === o.carpeta)) ofs.olvidarDatos(o.carpeta)

    // preferencias (solo las de la lista); se guardan en config.json al abrir la oficina
    const prefs: Obj = {}
    if (esObjeto(man.preferencias)) for (const k of preferencias) if (man.preferencias[k] !== undefined) prefs[k] = man.preferencias[k]
    config.aplicar(JSON.stringify(prefs), config.home)
    if (config.zonaHoraria !== undefined) aplicarZonaHoraria(config.zonaHoraria)
    // las que `Oficinas` no vuelve a escribir al guardar su estado (la calibración) van a config.json acá
    if (prefs.puntos_por_usd !== undefined) {
      try {
        let o: Obj = {}
        if (fs.existsSync(ofs.estadoPath)) { const l: unknown = JSON.parse(fs.readFileSync(ofs.estadoPath, 'utf8')); if (esObjeto(l)) o = l }
        o.puntos_por_usd = prefs.puntos_por_usd
        fs.mkdirSync(config.datosDir, { recursive: true })
        escribirAtomico(jsonSwift(o), ofs.estadoPath)
      } catch { log.warn('mudanza: no pude guardar la calibración del consumo en config.json') }
    }

    // conectores MCP agregados (mudanzas viejas no los traen)
    const archMcp = path.join(tmp, 'conectores-mcp.json')
    if (fs.existsSync(archMcp)) {
      try {
        const sv = mcpAgregadosDe(this.s)
        if (!sv) avisos.push('La mudanza trae conectores MCP, pero esta app no los puede usar.')
        else {
          sv.traerDeMudanza(JSON.parse(fs.readFileSync(archMcp, 'utf8')) as unknown)
          const faltan = sv.lista().filter((x) => x.estado === 'error' || x.estado === 'sin_sesion').map((x) => x.nombre)
          if (faltan.length > 0) avisos.push(`Revisá en Ajustes › Conectores: ${faltan.join(', ')} necesita${faltan.length > 1 ? 'n' : ''} la clave o volver a iniciar sesión.`)
        }
      } catch (e) {
        log.warn(`mudanza: no pude traer los conectores MCP: ${e instanceof Error ? e.message : e}`)
        avisos.push('No pude traer los conectores MCP agregados: volvé a agregarlos en Ajustes › Conectores.')
      }
    }

    for (const x of llegadas) {
      try {
        const of = OficinaStore.leer(x.carpeta)
        const faltan = [...(of.vinculos ?? []).map((v) => v.ruta), ...(of.carpetasTrabajo ?? [])].filter((r) => typeof r === 'string' && !fs.existsSync(r))
        if (faltan.length > 0) avisos.push(`«${x.nombre}» usa carpetas que no están en esta compu (por ejemplo ${faltan[0]}). Volvé a elegirlas desde la oficina.`)
      } catch {}
    }
    avisos.push('Volvé a vincular WhatsApp (Ajustes › Conectores › WhatsApp), a cargar los secretos y a emparejar el celular, el charm y los navegadores: por seguridad no viajan.')
    avisos.push(avisoApagarVieja)

    let abierta: Obj = {}
    try {
      abierta = sobreOficina(ofs.abrir(llegadas[0]!.carpeta))
    } catch {}
    log.info(`mudanza importada oficinas=${llegadas.length} avisos=${avisos.length}`)
    return { ...abierta, oficinas: llegadas.map((x) => ({ nombre: x.nombre, carpeta: x.carpeta })), respaldo, avisos }
  }
}

registrarModulo('mudanza', 81, (s) => {
  s.router.registrarExtra(new MudanzaRouter(s))
})
