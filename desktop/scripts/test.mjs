// Tests de la carcasa que no necesitan Electron (test/*.test.ts): esbuild los arma a un .mjs y corren con node --test.
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oficina-desktop-test-'))
const tests = fs.readdirSync(path.join(raiz, 'test')).filter((f) => f.endsWith('.test.ts'))
const salidas = []
for (const f of tests) {
  const out = path.join(tmp, f.replace(/\.ts$/, '.mjs'))
  await build({ entryPoints: [path.join(raiz, 'test', f)], outfile: out, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning', external: ['electron'] })
  salidas.push(out)
}
const r = spawnSync(process.execPath, ['--test', ...salidas], { stdio: 'inherit' })
fs.rmSync(tmp, { recursive: true, force: true })
process.exit(r.status ?? 1)
