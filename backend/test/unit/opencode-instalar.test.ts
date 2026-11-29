// Instalar OpenCode desde la app: baja el paquete, verifica la huella y saca el binario del tar (sin red: fetch falso).
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { describe, expect, test, onTestFinished } from 'vitest'
import { InstaladorOpenCode, binarioInstalado, versionOpenCode } from '../../src/opencode-instalar.js'

/** Un tar de verdad (ustar) con las entradas dadas. */
function tar(entradas: [string, Buffer][]): Buffer {
  const partes: Buffer[] = []
  for (const [nombre, datos] of entradas) {
    const h = Buffer.alloc(512)
    h.write(nombre, 0, 'utf8')
    h.write('0000755\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116)
    h.write(datos.length.toString(8).padStart(11, '0') + '\0', 124)
    h.write('00000000000\0', 136)
    h.write('        ', 148); h[156] = '0'.charCodeAt(0); h.write('ustar\0', 257); h.write('00', 263)
    let suma = 0
    for (const b of h) suma += b
    h.write(suma.toString(8).padStart(6, '0') + '\0 ', 148)
    partes.push(h, datos, Buffer.alloc((512 - (datos.length % 512)) % 512))
  }
  partes.push(Buffer.alloc(1024))
  return Buffer.concat(partes)
}

const plataforma = `${process.platform}-${process.arch}`
const nombre = process.platform === 'win32' ? 'opencode.exe' : 'opencode'

function preparar(tgz: Buffer, integrity: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-inst-'))
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }))
  const pedidos: string[] = []
  const fetchFalso = async (url: string) => {
    pedidos.push(url)
    return { ok: true, status: 200, headers: { get: (n: string) => (n === 'content-length' ? String(tgz.length) : null) }, body: new Blob([new Uint8Array(tgz)]).stream() as ReadableStream<Uint8Array> }
  }
  const inst = new InstaladorOpenCode(dir, fetchFalso, 'https://registro.test', { [plataforma]: { paquete: 'opencode-prueba', integrity } })
  return { dir, inst, pedidos }
}

describe('InstaladorOpenCode', () => {
  // un binario de más de un bloque y que no cae justo en 512, más un archivo antes, para ejercitar el lector de tar
  const binario = Buffer.from('#!/bin/sh\necho opencode\n'.repeat(400))
  const tgz = zlib.gzipSync(tar([['package/package.json', Buffer.from('{"name":"opencode-prueba"}')], [`package/bin/${nombre}`, binario]]))
  const huella = 'sha512-' + createHash('sha512').update(tgz).digest('base64')

  test('baja la versión fija, verifica la huella e instala el binario ejecutable', async () => {
    const { dir, inst, pedidos } = preparar(tgz, huella)
    expect(inst.estado()).toMatchObject({ version: versionOpenCode, soportada: true, instalado: false, instalando: false })
    await inst.instalar()
    expect(inst.estado()).toMatchObject({ instalado: true, instalando: false })
    expect(inst.estado().error).toBeUndefined()
    expect(pedidos).toEqual([`https://registro.test/opencode-prueba/-/opencode-prueba-${versionOpenCode}.tgz`])
    const b = binarioInstalado(dir)
    expect(fs.readFileSync(b).equals(binario)).toBe(true)
    if (process.platform !== 'win32') expect(fs.statSync(b).mode & 0o111).not.toBe(0)
    // no quedan descargas a medias
    expect(fs.readdirSync(path.dirname(b))).toEqual([nombre])
  })

  test('si la huella no coincide no instala nada y lo dice', async () => {
    const { dir, inst } = preparar(tgz, 'sha512-' + Buffer.alloc(64).toString('base64'))
    await inst.instalar()
    expect(inst.estado()).toMatchObject({ instalado: false, instalando: false })
    expect(inst.estado().error).toMatch(/huella/)
    expect(fs.readdirSync(path.dirname(binarioInstalado(dir)))).toEqual([])
  })
})
