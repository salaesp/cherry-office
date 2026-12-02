// La versión de las releases para el servidor web y Docker (desktop/package.json) y el número de API (/api/estado).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { VERSION_API, versionDelRepo } from '../../src/version.js'

describe('versión', () => {
  test('sale de desktop/package.json; sin archivo o con algo raro, nada', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-'))
    expect(versionDelRepo(repo)).toBeUndefined()
    fs.mkdirSync(path.join(repo, 'desktop'))
    fs.writeFileSync(path.join(repo, 'desktop/package.json'), JSON.stringify({ version: '1.19.0' }))
    expect(versionDelRepo(repo)).toBe('1.19.0')
    fs.writeFileSync(path.join(repo, 'desktop/package.json'), JSON.stringify({ version: 'x' }))
    expect(versionDelRepo(repo)).toBeUndefined()
  })

  test('el repo de verdad tiene versión y el número de API es un entero positivo', () => {
    expect(versionDelRepo(path.resolve(__dirname, '../../..'))).toMatch(/^\d+\.\d+\.\d+/)
    expect(Number.isInteger(VERSION_API) && VERSION_API > 0).toBe(true)
  })
})
