// Motor OpenCode: la traducción de los argumentos de `claude` (permisos.ts) a los permisos de OpenCode, lógica pura.
// Que OpenCode los aplique se probó con el binario real en tools/opencode-spike/ (docs/plan-motores.md).
import { describe, expect, test } from 'vitest'
import { comandosDeLectura, leerArgumentos, nombreClaude, patronRuta, pedidoClaude, permisoDe, reglaOC, traducirPermisos } from '../../src/motor-opencode.js'

describe('leerArgumentos', () => {
  test('lee los argumentos de un chat de oficina', () => {
    const a = leerArgumentos(['-p', '--agent', 'ana', '--resume', 'sid-1', '--output-format', 'stream-json', '--verbose',
      '--tools', 'Read,Glob,Edit,Write,mcp__hq__colegas', '--permission-mode', 'default', '--permission-prompt-tool', 'mcp__hq__pedir_permiso',
      '--mcp-config', '{"mcpServers":{"hq":{"type":"http","url":"http://127.0.0.1:9/mcp"}}}', '--add-dir', '/vinc',
      '--allowedTools', 'Read', 'Glob', 'Edit(//of/conocimiento/agentes/ana.md)', 'mcp__hq__colegas',
      '--disallowedTools', 'Read(//datos/**)', 'mcp__claude_ai_*',
      '--settings', '{"skillOverrides":{"ajena":"off","propia":"on"}}', '--append-system-prompt', 'INSTR', '--effort', 'low', '--', 'hola', 'che'])
    expect(a).toMatchObject({
      agente: 'ana', sesion: { sid: 'sid-1', retomar: true }, herramientas: ['Read', 'Glob', 'Edit', 'Write', 'mcp__hq__colegas'], preguntar: true,
      mcpUrl: 'http://127.0.0.1:9/mcp', dirs: ['/vinc'], permitidas: ['Read', 'Glob', 'Edit(//of/conocimiento/agentes/ana.md)', 'mcp__hq__colegas'],
      vedadas: ['Read(//datos/**)', 'mcp__claude_ai_*'], skillsApagadas: ['ajena'], instrucciones: 'INSTR', esfuerzo: 'low', mensaje: 'hola che',
    })
  })
})

describe('reglas', () => {
  test('herramientas de Claude Code ↔ OpenCode', () => {
    expect(permisoDe('Write')).toBe('edit')
    expect(permisoDe('mcp__hq__consultar')).toBe('hq_consultar')
    expect(permisoDe('mcp__claude_ai_Gmail__send')).toBeUndefined()
    expect(nombreClaude('apply_patch')).toBe('Edit')
    expect(nombreClaude('hq_colegas')).toBe('mcp__hq__colegas')
  })

  test('las rutas van relativas a la raíz del proyecto (sin git, /)', () => {
    expect(patronRuta('/', '/home/a/of/notas.md', false)).toBe('home/a/of/notas.md')
    expect(patronRuta('/home/a', '/home/a/of/ent', true)).toBe('of/ent/*')
    expect(reglaOC('Edit(//home/a/of/ent/**)', '/')).toEqual({ permiso: 'edit', patron: 'home/a/of/ent/*', dir: '/home/a/of/ent' })
    expect(reglaOC('Bash(git status:*)', '/')).toEqual({ permiso: 'bash', patron: 'git status*' })
    expect(reglaOC('Bash(npm test)', '/')).toEqual({ permiso: 'bash', patron: 'npm test' })
    expect(reglaOC('Read', '/')).toEqual({ permiso: 'read' })
    expect(reglaOC('mcp__claude_ai_*', '/')).toBeUndefined()
  })

  test('traducirPermisos: lo que no está se niega, lo permitido pasa, lo demás se pregunta y lo vedado gana', () => {
    const p = traducirPermisos({
      herramientas: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'Skill', 'mcp__hq__colegas'],
      permitidas: ['Read', 'Glob', 'Grep', 'Skill', 'Edit(//of/conocimiento/agentes/ana.md)', 'Write(//of/conocimiento/agentes/ana.md)', 'Edit(//trabajo/repo/**)', 'Bash(git status:*)', 'mcp__hq__colegas'],
      vedadas: ['Read(//datos/**)', 'Edit(//datos/**)', 'Bash(*/datos*)'],
      dirs: ['/vinc'], skillsApagadas: ['ajena'], carpeta: '/of', raiz: '/',
    })
    expect(p['*']).toBe('deny')
    expect(p.read).toEqual({ '*': 'allow', 'datos/*': 'deny' })
    expect(p.list).toBe('allow')
    expect(p.glob).toBe('allow')
    expect(p.edit).toEqual({ '*': 'ask', 'of/conocimiento/agentes/ana.md': 'allow', 'trabajo/repo/*': 'allow', 'datos/*': 'deny' })
    const lectura = Object.fromEntries(comandosDeLectura.filter((c) => c !== 'git status*').map((c) => [c, 'allow']))
    expect(p.bash).toEqual({ '*': 'ask', 'git status*': 'allow', ...lectura, '*>*': 'ask', '*/datos*': 'deny' })
    expect(p.skill).toEqual({ '*': 'allow', ajena: 'deny' })
    expect(p.hq_colegas).toBe('allow')
    // la carpeta de trabajo (fuera de la oficina) y la vinculada se habilitan como directorios externos
    expect(p.external_directory).toEqual({ '*': 'deny', '/trabajo/repo/*': 'allow', '/vinc/*': 'allow' })
    expect(p.webfetch).toBeUndefined()
  })

  test('una corrida sin la persona con solo lectura: Bash ni aparece', () => {
    const p = traducirPermisos({ herramientas: ['Read', 'Glob', 'Grep'], permitidas: ['Read', 'Glob', 'Grep'], vedadas: [], dirs: [], skillsApagadas: [], carpeta: '/of', raiz: '/' })
    expect(p).toEqual({ '*': 'deny', read: 'allow', glob: 'allow', grep: 'allow', list: 'allow', external_directory: 'deny' })
  })
  test('una consulta con conectores de leer: pasa la del MCP agregado; las de claude.ai no existen en OpenCode', () => {
    const p = traducirPermisos({ herramientas: ['Read', 'Glob', 'Grep'], permitidas: ['Read', 'Glob', 'Grep', 'mcp__ofi_gastos__search_expenses', 'mcp__claude_ai_Gastienzos__search_expenses'], vedadas: [], dirs: [], skillsApagadas: [], carpeta: '/of', raiz: '/' })
    expect(p).toEqual({ '*': 'deny', read: 'allow', glob: 'allow', grep: 'allow', list: 'allow', ofi_gastos_search_expenses: 'allow', external_directory: 'deny' })
  })
})

describe('pedidoClaude', () => {
  test('un pedido de OpenCode se muestra y se guarda como uno de Claude Code (tarjeta y «Siempre»)', () => {
    expect(pedidoClaude({ permission: 'bash', patterns: ['touch a'], metadata: { command: 'touch a', description: 'Crea' } }, '/of', '/'))
      .toEqual({ herramienta: 'Bash', input: { command: 'touch a', description: 'Crea' } })
    expect(pedidoClaude({ permission: 'edit', patterns: ['of/x.md'], metadata: {} }, '/of', '/')).toEqual({ herramienta: 'Edit', input: { file_path: '/of/x.md' } })
  })
})

describe('niveles de modelo', () => {
  test('rápido, equilibrado y potente; los nombres viejos (haiku, sonnet, opus o un id de Claude) caen en su nivel; defecto y lo desconocido, el equilibrado', async () => {
    const { nivelDe, normalizarModelo } = await import('../../src/config.js')
    expect(nivelDe('rapido')).toBe('rapido')
    expect(nivelDe('haiku')).toBe('rapido')
    expect(nivelDe('claude-opus-5-5')).toBe('potente')
    expect(nivelDe('inherit')).toBe('equilibrado')
    expect(nivelDe('defecto')).toBe('equilibrado')
    expect(nivelDe(undefined)).toBe('equilibrado')
    expect(normalizarModelo('Sonnet')).toBe('equilibrado')
    expect(normalizarModelo('inherit')).toBe('defecto')
    expect(normalizarModelo('gpt')).toBeUndefined()
  })

  test('Claude Code: cada nivel es el modelo de su tabla (por defecto haiku, sonnet, opus), editable; defecto no pasa --model', async () => {
    const { Config, motorPedido } = await import('../../src/config.js')
    const { modeloDeClaude } = await import('../../src/motor-claude.js')
    const c = new Config('/tmp/nadie')
    expect(c.modeloClaude('rapido')).toBe('haiku')
    expect(c.modeloClaude('sonnet')).toBe('sonnet')
    expect(c.modeloClaude('defecto')).toBeUndefined()
    expect(c.modeloClaude('inherit')).toBeUndefined()
    c.aplicar(JSON.stringify({ motor: { claude: { potente: 'claude-fable-5-2', opus: 'pisado' } } }), '/tmp/nadie')
    expect(c.modeloClaude('potente')).toBe('claude-fable-5-2')   // la clave nueva gana a la vieja
    expect(c.modeloClaude('opus')).toBe('claude-fable-5-2')
    expect(c.modeloClaude('equilibrado')).toBe('sonnet')
    expect(motorPedido({ claude: { haiku: 'claude-haiku-5-5', nada: 'x' } })).toEqual({ claude: { rapido: 'claude-haiku-5-5' } })
    expect(modeloDeClaude(c, ['-p', '--model', 'potente', '--', 'hola --model x'])).toEqual(['-p', '--model', 'claude-fable-5-2', '--', 'hola --model x'])
    expect(modeloDeClaude(c, ['-p', '--model', 'defecto', '--effort', 'low', '--', 'm'])).toEqual(['-p', '--effort', 'low', '--', 'm'])
    expect(modeloDeClaude(c, ['-p', '--', '--model'])).toEqual(['-p', '--', '--model'])
  })

  test('motor: modelos por nivel, parciales; el `modelo` de antes es el equilibrado', async () => {
    const { Config, motorPedido, motorPorDefecto } = await import('../../src/config.js')
    expect(motorPedido({ modelos: { opus: 'anthropic/claude-opus-5.5', otro: 'x', haiku: 'mal espacio' } })).toEqual({ modelos: { potente: 'anthropic/claude-opus-5.5' } })
    expect(motorPedido({ modelos: { rapido: 'a/b' } })).toEqual({ modelos: { rapido: 'a/b' } })
    expect(motorPedido({ modelo: 'openai/gpt-6-luna' })).toEqual({ modelos: { equilibrado: 'openai/gpt-6-luna' } })
    const c = new Config('/tmp/nadie')
    c.aplicar(JSON.stringify({ motor: { tipo: 'opencode', modelo: 'openai/gpt-6-luna' } }), '/tmp/nadie')
    expect(c.motorEfectivo.modelos).toEqual({ ...motorPorDefecto.modelos, equilibrado: 'openai/gpt-6-luna' })
    expect(c.motorEfectivo.tipo).toBe('opencode')
  })
})

describe('definicionAgente', () => {
  test('el prompt sin frontmatter y su model:', async () => {
    const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path')
    const { definicionAgente } = await import('../../src/motor-opencode.js')
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-def-'))
    fs.mkdirSync(path.join(d, '.claude/agents'), { recursive: true })
    fs.writeFileSync(path.join(d, '.claude/agents/ana.md'), '---\nname: ana\nmodel: opus\ntools: Read\n---\nSos Ana.\n')
    expect(definicionAgente(d, 'ana')).toEqual({ prompt: 'Sos Ana.', modelo: 'opus' })
    expect(definicionAgente(d, 'nadie')).toBeUndefined()
    fs.rmSync(d, { recursive: true, force: true })
  })
})
