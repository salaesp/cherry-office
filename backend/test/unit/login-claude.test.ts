// Login de Claude desde la web: la URL sale al navegador, el código vuelve al proceso y el estado sigue a `claude auth status`.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { createBackend, type Backend } from '../../src/backend.js'
import { Config } from '../../src/config.js'
import { urlDe } from '../../src/login-claude.js'
import { VERSION_API } from '../../src/version.js'

const guion = `
const fs = require('node:fs'), a = process.argv.slice(2), marca = process.env.FAKE_SESION
if (a[0] === 'auth' && a[1] === 'status') process.exit(fs.existsSync(marca) ? 0 : 1)
if (a[0] === 'auth' && a[1] === 'login') {
  process.stdout.write('Opening browser to sign in…\\nIf the browser didn\\'t open, visit:\\nhttps://claude.ai/oauth/authorize?x=1\\nPaste code here if prompted > ')
  let buf = ''
  process.stdin.on('data', (d) => { buf += d; if (buf.includes('\\n')) { if (buf.trim() === 'CODIGO#bueno') { fs.writeFileSync(marca, '1'); process.exit(0) } process.stderr.write('Invalid code'); process.exit(1) } })
  setTimeout(() => process.exit(1), 30000)
} else process.exit(0)
`

let dir: string | undefined
let b: Backend | undefined
const setDir = (d: string) => { dir = d }
afterEach(async () => { await b?.shutdown(); b = undefined; if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = undefined; delete process.env.FAKE_SESION })

function arrancar(docker = true): Backend {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-claude-'))
  setDir(dir)
  const bin = path.join(dir, 'claude.cjs')
  fs.writeFileSync(bin, guion)
  const env = { ...process.env, HOME: dir, HQ_HOME: dir, HQ_DATA_DIR: path.join(dir, 'datos'), HQ_OFICINAS_DIR: path.join(dir, 'of'), HQ_PROGRAMADOR: '0', HQ_MEMORIA: '0', FAKE_SESION: path.join(dir, 'sesion'), ...(docker ? { HQ_DOCKER: '1' } : {}) } as NodeJS.ProcessEnv
  process.env.FAKE_SESION = path.join(dir, 'sesion') // authStatus lanza claude con process.env
  fs.mkdirSync(path.join(dir, 'datos'), { recursive: true })
  b = createBackend({ config: Config.load(dir, env), claudePath: bin, env })
  return b
}
const llamar = async (m: string, p: string, body?: unknown) => {
  const r = await b!.router.handle(m, p, {}, body === undefined ? undefined : Buffer.from(JSON.stringify(body)))
  return { status: r.status, obj: JSON.parse(r.json.toString('utf8')) as Record<string, any> }
}
const hasta = async (fase: string) => {
  for (let i = 0; i < 100; i++) { const r = await llamar('GET', '/api/claude/login'); if (r.obj.fase === fase) return r.obj; await new Promise((x) => setTimeout(x, 50)) }
  throw new Error('no llegó a ' + fase + ': ' + JSON.stringify((await llamar('GET', '/api/claude/login')).obj))
}

describe('login de Claude desde la web', () => {
  test('urlDe saca la URL de lo que imprime claude', () => {
    expect(urlDe('Opening…\nhttps://claude.ai/oauth/authorize?z=1\nPaste code here > ')).toBe('https://claude.ai/oauth/authorize?z=1')
    expect(urlDe('nada')).toBeUndefined()
  })

  test('flujo completo: URL, código, sesión iniciada', async () => {
    arrancar()
    expect((await llamar('GET', '/api/claude/login')).obj.fase).toBe('inactivo')
    expect((await llamar('GET', '/api/estado')).obj.auth).toBe(false)
    await llamar('POST', '/api/claude/login')
    const e = await hasta('esperando_codigo')
    expect(e.url).toBe('https://claude.ai/oauth/authorize?x=1')
    expect((await llamar('POST', '/api/claude/login/codigo', { codigo: 'CODIGO#bueno' })).status).toBe(200)
    await hasta('ok')
    expect((await llamar('GET', '/api/estado')).obj.auth).toBe(true) // sin esperar el caché de 5 s
  })

  test('un código malo da error y se puede reintentar', async () => {
    arrancar()
    await llamar('POST', '/api/claude/login')
    await hasta('esperando_codigo')
    await llamar('POST', '/api/claude/login/codigo', { codigo: 'CODIGO#malo' })
    const e = await hasta('error')
    expect(e.error).toMatch(/no aceptó el código/)
    await llamar('POST', '/api/claude/login')
    await hasta('esperando_codigo')
  })

  test('fuera de Docker también (servidor con node, para entrar desde el celular)', async () => {
    arrancar(false)
    expect((await llamar('GET', '/api/estado')).obj.login_web).toBe(true)
    await llamar('POST', '/api/claude/login')
    expect((await hasta('esperando_codigo')).url).toBe('https://claude.ai/oauth/authorize?x=1')
    // el número de API que compara la app de escritorio conectada a una oficina remota
    expect((await llamar('GET', '/api/estado')).obj.api).toBe(VERSION_API)
  })

  test('en Docker la interfaz se entera con login_web', async () => {
    arrancar()
    expect((await llamar('GET', '/api/estado')).obj.login_web).toBe(true)
  })

  test('valida el código y que haya un login esperando', async () => {
    arrancar()
    expect((await llamar('POST', '/api/claude/login/codigo', { codigo: 'CODIGO#bueno' })).status).toBe(409)
    await llamar('POST', '/api/claude/login')
    await hasta('esperando_codigo')
    expect((await llamar('POST', '/api/claude/login/codigo', { codigo: 'a b' })).status).toBe(400)
    expect((await llamar('POST', '/api/claude/login/codigo', {})).status).toBe(400)
    expect((await llamar('DELETE', '/api/claude/login')).obj.fase).toBe('inactivo')
  })
})
