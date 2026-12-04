// Conectores MCP agregados (conectores-mcp.ts): se prueban contra un servidor MCP de verdad (HTTP en esta compu), la clave
// queda cifrada y nunca sale, entran al catálogo como los de claude.ai y cada motor los carga solo cuando el agente tiene
// alguna herramienta permitida (Claude Code: --mcp-config con la clave por variable; OpenCode: `mcp` con {env:VAR}).
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createBackend, type Backend } from '../../src/backend.js'
import { Config } from '../../src/config.js'
import { MCPAgregadosPuro, listarHerramientas, mcpAgregadosDe } from '../../src/conectores-mcp.js'
import { configMCPOpenCode, leerArgumentos, nombreClaude, permisoDe, traducirPermisos } from '../../src/motor-opencode.js'
import { argumentos, contexto, entorno } from '../../src/permisos.js'
import { Sandbox } from '../support/sandbox.js'
import { llamar, oficina } from '../support/en-proceso.js'

const TOKEN = 'tok_SECRETO_123456'
const LLAVERO = 'ab'.repeat(32)

/** Un servidor MCP mínimo: pide la clave, da sesión, contesta initialize en JSON y tools/list por SSE. */
let servidor: http.Server
let url = ''
const vistos: { metodo: string; sesion?: string; auth?: string }[] = []
beforeAll(async () => {
  servidor = http.createServer((req, res) => {
    let cuerpo = ''
    req.on('data', (d) => { cuerpo += d })
    req.on('end', () => {
      const m = JSON.parse(cuerpo || '{}') as { id?: number; method?: string }
      vistos.push({ metodo: String(m.method), sesion: req.headers['mcp-session-id'] as string | undefined, auth: req.headers.authorization })
      if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401).end('{}'); return }
      if (m.method === 'initialize') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'ses-1' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'falso' } } }))
        return
      }
      if (m.method === 'notifications/initialized') { res.writeHead(202).end(); return }
      if (m.method === 'tools/list') {
        const tools = [
          { name: 'search_pages', description: 'Busca páginas', annotations: { readOnlyHint: true } },
          { name: 'create_page', description: 'Crea una página' },
          { name: 'archivar', annotations: { destructiveHint: true } },
          { name: 'get_raro', annotations: { readOnlyHint: false } },
          { name: 'nombre raro!' },
        ]
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools } })}\n\n`)
        return
      }
      res.writeHead(404).end()
    })
  })
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/mcp`
})
afterAll(() => new Promise<void>((r) => servidor.close(() => r())))

async function preparar() {
  const sb = new Sandbox()
  const env = { ...process.env, HOME: sb.home, HQ_HOME: sb.home, HQ_DATA_DIR: sb.datos, HQ_OFICINAS_DIR: sb.oficinasDir, HQ_PROGRAMADOR: '0', HQ_MEMORIA: '0', HQ_WHATSAPP: '0' } as NodeJS.ProcessEnv
  fs.mkdirSync(sb.datos, { recursive: true })
  const b: Backend = createBackend({ config: Config.load(sb.home, env), claudePath: sb.bin, env, secretos: { clave: () => LLAVERO } })
  sb.antesDeBorrar(() => b.shutdown())
  await oficina(b, ['ana', 'tomas'])
  return { sb, b }
}

describe('lógica pura', () => {
  test('id, dirección, tipo y mensajes SSE', () => {
    expect(MCPAgregadosPuro.id('Mi Notión', new Set())).toBe('minotion')
    expect(MCPAgregadosPuro.id('Mi Notión', new Set(['minotion']))).toBe('minotion2')
    expect(MCPAgregadosPuro.urlValida('https://mcp.ejemplo.com/mcp')).toBe(true)
    expect(MCPAgregadosPuro.urlValida('http://localhost:3000/mcp')).toBe(true)
    expect(MCPAgregadosPuro.urlValida('http://ejemplo.com/mcp')).toBe(false)
    expect(MCPAgregadosPuro.urlValida('https://u:p@ejemplo.com')).toBe(false)
    expect(MCPAgregadosPuro.tipo({ name: 'send', annotations: { readOnlyHint: true } })).toBe('leer')
    expect(MCPAgregadosPuro.tipo({ name: 'get_x', annotations: { readOnlyHint: false } })).toBe('actuar')
    expect(MCPAgregadosPuro.tipo({ name: 'list_items' })).toBe('leer')
    expect(MCPAgregadosPuro.tipo({ name: 'update_item' })).toBe('actuar')
    expect(MCPAgregadosPuro.mensajes('event: message\ndata: {"id":1}\n\ndata: {"id":2}\n', 'text/event-stream').map((x) => x.id)).toEqual([1, 2])
    expect(MCPAgregadosPuro.mensajes('{"id":3}', 'application/json').map((x) => x.id)).toEqual([3])
  })

  test('el cliente lista herramientas con sesión, y una clave mala se reconoce', async () => {
    const ok = await listarHerramientas(url, { Authorization: `Bearer ${TOKEN}` })
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    expect(ok.herramientas.map((t) => [t.nombre, t.tipo])).toEqual([['search_pages', 'leer'], ['create_page', 'actuar'], ['archivar', 'actuar'], ['get_raro', 'actuar']])
    expect(vistos.find((v) => v.metodo === 'tools/list')?.sesion).toBe('ses-1')
    const mal = await listarHerramientas(url, { Authorization: 'Bearer otra' })
    expect(mal.ok).toBe(false)
    if (!mal.ok) expect(mal.estado).toBe(401)
  })

  test('OpenCode: nombres, permisos y configuración', () => {
    expect(permisoDe('mcp__ofi_notion__search_pages')).toBe('ofi_notion_search_pages')
    expect(permisoDe('mcp__ofi_notion')).toBe('ofi_notion_*')
    expect(nombreClaude('ofi_notion_search_pages')).toBe('mcp__ofi_notion__search_pages')
    const extra = [{ nombre: 'ofi_notion', url: 'https://x/mcp', encabezado: 'Authorization', variable: 'HQ_MCP_OFI_NOTION', valor: `Bearer ${TOKEN}` }]
    const c = configMCPOpenCode({ url: 'http://127.0.0.1:1/mcp' }, extra)
    expect(c.ofi_notion).toEqual({ type: 'remote', url: 'https://x/mcp', headers: { Authorization: '{env:HQ_MCP_OFI_NOTION}' }, oauth: false })
    expect(JSON.stringify(c)).not.toContain(TOKEN)
    const p = traducirPermisos({ herramientas: ['Read'], permitidas: ['Read', 'mcp__ofi_notion__search_pages'], vedadas: ['mcp__ofi_notion__create_page'], dirs: [], skillsApagadas: [], carpeta: '/tmp/o', raiz: '/' })
    expect(p.ofi_notion_search_pages).toBe('allow')
    expect(p.ofi_notion_create_page).toBe('deny')
  })
})

describe('de punta a punta', () => {
  test('agregar, el catálogo, la corrida de cada motor y sacarlo', async () => {
    const { sb, b } = await preparar()
    // clave mala: no se guarda
    const mal = await llamar(b, 'POST', '/api/conectores/mcp', { nombre: 'Notion', url, clave: 'otra' })
    expect(mal.status).toBe(400)
    const r = await llamar(b, 'POST', '/api/conectores/mcp', { nombre: 'Notion', url, clave: `Bearer ${TOKEN}` })
    expect(r.status).toBe(200)
    expect(r.obj.servidor).toMatchObject({ id: 'notion', servidor: 'ofi_notion', estado: 'ok', conClave: true, cifrada: true })
    expect(JSON.stringify(r.obj)).not.toContain(TOKEN)
    expect(fs.readFileSync(mcpAgregadosDe(b.servicios)!.archivo, 'utf8')).not.toContain(TOKEN)

    // aparece con los de claude.ai, con el tipo de cada herramienta según sus anotaciones
    const c = await llamar(b, 'GET', '/api/conectores')
    const s = (c.obj.servidores as { nombre: string; origen: string; titulo: string; disponible: boolean; herramientas: { nombre: string; tipo: string }[] }[]).find((x) => x.nombre === 'ofi_notion')!
    expect(s).toMatchObject({ origen: 'mcp', titulo: 'Notion', disponible: true })
    expect(s.herramientas.find((t) => t.nombre === 'mcp__ofi_notion__search_pages')?.tipo).toBe('leer')

    // ana lee y puede actuar con create_page; tomas no tiene nada
    const p = await llamar(b, 'PATCH', '/api/agentes/ana', { conectores: [{ servidor: 'ofi_notion', leer: ['mcp__ofi_notion__search_pages'], actuar: ['mcp__ofi_notion__create_page'] }] })
    expect(p.status).toBe(200)
    const act = b.servicios.oficinas.requerirActiva()
    const def = (id: string) => act.oficina.agentes.find((a) => a.id === id)!
    const config = b.servicios.config
    const ctx = contexto(act, def('ana'), { catalogo: b.servicios.catalogo?.(), config })
    expect(ctx.permitidas).toContain('mcp__ofi_notion__search_pages')
    expect(ctx.instrucciones).toContain('Podés leer con: Notion (servidor ofi_notion: search_pages)')
    expect(ctx.vedadas).toEqual(expect.arrayContaining(['mcp__ofi_notion__create_page', 'mcp__ofi_notion__archivar']))
    expect(ctx.mcpExtra).toEqual([{ nombre: 'ofi_notion', url, encabezado: 'Authorization', variable: 'HQ_MCP_OFI_NOTION', valor: `Bearer ${TOKEN}` }])
    const args = argumentos(config, { ...ctx, mcpUrl: 'http://127.0.0.1:9/mcp' }, { agente: 'ana', mensaje: 'hola', sid: 's', flag: '--session-id' })
    const mc = JSON.parse(args[args.indexOf('--mcp-config') + 1]!) as { mcpServers: Record<string, { url: string; headers?: Record<string, string> }> }
    expect(Object.keys(mc.mcpServers).sort()).toEqual(['hq', 'ofi_notion'])
    expect(mc.mcpServers.ofi_notion).toEqual({ type: 'http', url, headers: { Authorization: '${HQ_MCP_OFI_NOTION}' } })
    expect(args.join(' ')).not.toContain(TOKEN)
    expect(entorno(ctx)).toMatchObject({ HQ_MCP_OFI_NOTION: `Bearer ${TOKEN}`, MCP_CONNECTION_NONBLOCKING: 'false' })
    expect(leerArgumentos(args).permitidas).toContain('mcp__ofi_notion__search_pages')
    // aprobada la acción: esa herramienta pasa en esa corrida
    expect(contexto(act, def('ana'), { catalogo: b.servicios.catalogo?.(), config, actuar: ['mcp__ofi_notion__create_page'] }).permitidas).toContain('mcp__ofi_notion__create_page')
    // sin asignación no se carga
    expect(contexto(act, def('tomas'), { catalogo: b.servicios.catalogo?.(), config }).mcpExtra).toBeUndefined()

    // sacarlo: se le saca a los agentes y deja de estar en el catálogo
    const d = await llamar(b, 'DELETE', '/api/conectores/mcp/notion')
    expect(d.status).toBe(200)
    expect(b.servicios.oficinas.requerirActiva().oficina.agentes.find((a) => a.id === 'ana')?.conectores).toBeUndefined()
    expect((b.servicios.catalogo?.() ?? []).some((x) => x.nombre === 'ofi_notion')).toBe(false)
    void sb
  })

  test('sin clave y con otro encabezado', async () => {
    const { b } = await preparar()
    const r = await llamar(b, 'POST', '/api/conectores/mcp', { nombre: 'Sin clave', url })
    // el servidor falso pide clave: sin ella responde 401 y no se guarda
    expect(r.status).toBe(400)
    const malo = await llamar(b, 'POST', '/api/conectores/mcp', { nombre: 'X', url: 'http://ejemplo.com/mcp' })
    expect(malo.status).toBe(400)
    const enc = await llamar(b, 'POST', '/api/conectores/mcp', { nombre: 'Otro', url, clave: 'abc', encabezado: 'X-Api-Key' })
    // con otra cabecera el falso responde 401 (pide Authorization): no se guarda
    expect(enc.status).toBe(400)
    expect((await llamar(b, 'GET', '/api/conectores/mcp')).obj.servidores).toEqual([])
  })
})
