// Mudanza a otra compu (mudanza.ts): se arma en un sandbox y se trae en otro (otra carpeta personal, otra hq.db).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { Fix, Sandbox, U, dict, escribir, existe, leerTexto, lista, llamar, str, ruta } from '../support/sandbox.js'

describe('Mudanza a otra compu', () => {
  test('lleva oficinas, conversaciones, memoria de la secretaría y preferencias; sin la sesión de WhatsApp', async () => {
    const f = await Fix.crear({ nombre: 'Taller', agentes: [{ id: 'betty', depto: 'direccion' }] })
    const c = await f.post('/api/chat', { agent: 'betty', message: 'hola desde la compu vieja', session: U.a })
    expect(c.status, JSON.stringify(c.obj)).toBe(200)
    escribir(`Notas. Ver ${f.carpeta}/conocimiento/oficina.md\n`, f.ruta('conocimiento/agentes/betty.md'))
    // memoria de la secretaría y una sesión de WhatsApp de esta compu
    escribir('# Juli\nPrefiere audios.\n', path.join(f.sb.datos, 'secretaria', 'fichas', 'juli.md'))
    escribir('resto viejo', path.join(f.sb.datos, 'secretaria', '0123456789abcdef', 'temas', 'x.md'))
    escribir('llaves', path.join(f.sb.datos, 'whatsapp', 'auth', 'creds.json'))
    escribir('{"x":1}', path.join(f.sb.datos, 'secretos.json'))
    expect((await f.put('/api/preferencias', { formato_hora: '12' })).status).toBe(200)
    // agenda de la Bandeja, un conector MCP agregado (sin llavero en el sandbox: queda `claro:`), dispositivos vinculados,
    // la calibración del consumo y carpetas extra de los agentes
    escribir('{"eventos":[],"tareas":[{"id":"t1","titulo":"Pagar el gas"}]}', path.join(f.sb.datos, 'secretaria', 'agenda.json'))
    escribir(JSON.stringify({ version: 1, servidores: [{ id: 'notion', nombre: 'Notion', url: 'https://mcp.notion.com/mcp', encabezado: 'Authorization',
      clave: 'claro:' + Buffer.from('tok_NOTION_VIEJO').toString('base64'), herramientas: [{ nombre: 'buscar', tipo: 'leer' }], estado: 'ok', creado: 1 }] }),
    path.join(f.sb.datos, 'conectores-mcp.json'))
    escribir('{"dispositivos":[]}', path.join(f.sb.datos, 'dispositivos.json'))
    const cfgViejo = JSON.parse(leerTexto(path.join(f.sb.datos, 'config.json')))
    escribir(JSON.stringify({ ...cfgViejo, puntos_por_usd: { cinco_horas: 2.5, semana: 0.2 }, oficina_dirs_extra: ['/srv/fotos'] }), path.join(f.sb.datos, 'config.json'))

    const corta = await f.post('/api/mudanza/exportar', { clave: 'corta' })
    expect(corta.status).toBe(400)
    const dir = f.sb.root + '/llevar'
    fs.mkdirSync(dir)
    const r = await f.post('/api/mudanza/exportar', { clave: 'mi clave secreta', destino: dir })
    expect(r.status, JSON.stringify(r.obj)).toBe(200)
    const archivo = str(r.obj.archivo)
    expect(path.dirname(archivo)).toBe(ruta(dir))
    expect(archivo.endsWith('.oficina-mudanza')).toBe(true)
    expect(lista(r.obj.oficinas).map((o) => str(o.nombre))).toEqual(['Taller'])
    const avisosEx = JSON.stringify(r.obj.avisos)
    expect(avisosEx).toContain('dispositivos vinculados')
    expect(avisosEx).toContain('/srv/fotos')
    const bytes = fs.readFileSync(archivo)
    expect(bytes.includes(Buffer.from('tok_NOTION_VIEJO'))).toBe(false)
    expect(bytes.includes(Buffer.from('Pagar el gas'))).toBe(false)
    expect(bytes.includes(Buffer.from('hola desde la compu vieja'))).toBe(false)
    expect(bytes.includes(Buffer.from('Prefiere audios'))).toBe(false)
    // no quedó nada temporal en la carpeta de datos
    expect(fs.readdirSync(f.sb.datos).filter((n) => n.startsWith('.mudanza-'))).toEqual([])
    // en «Trabajando ahora» quedó terminada, sin tostada propia (la pantalla que la pidió muestra el resultado)
    const tr = lista((await f.get('/api/actividad')).obj.trabajos).find((t) => t.id === 'mudanza')
    expect(tr).toMatchObject({ tipo: 'mudanza', titulo: 'Armando la mudanza', estado: 'listo', pct: 1 })
    expect(tr?.fin).toBeUndefined()

    // la compu nueva
    const sb2 = new Sandbox()
    const b2 = await sb2.backend({ oficina: false })
    const mal = await llamar(b2, 'POST', '/api/mudanza/importar', { body: { archivo, clave: 'otra clave' } })
    expect(mal.status).toBe(400)
    expect(str(mal.obj.error)).toContain('contraseña')
    // sin oficina abierta, /api/actividad igual trae los trabajos (la mudanza se trae desde la pantalla de inicio)
    expect(lista((await llamar(b2, 'GET', '/api/actividad')).obj.trabajos).find((t) => t.id === 'mudanza')).toMatchObject({ titulo: 'Trayendo la mudanza', estado: 'fallo' })

    const i = await llamar(b2, 'POST', '/api/mudanza/importar', { body: { archivo, clave: 'mi clave secreta' } })
    expect(i.status, JSON.stringify(i.obj)).toBe(200)
    const carpeta = ruta(sb2.oficinasDir, 'Taller')
    expect(str(i.obj.carpeta)).toBe(carpeta)
    expect(existe(str(i.obj.respaldo))).toBe(true)
    expect(leerTexto(carpeta + '/conocimiento/agentes/betty.md')).toBe(`Notas. Ver ${carpeta}/conocimiento/oficina.md\n`)

    // queda abierta, con su conversación
    expect(dict((await llamar(b2, 'GET', '/api/estado')).obj.oficina).carpeta).toBe(carpeta)
    const ses = await llamar(b2, 'GET', '/api/sesiones', { query: { agent: 'betty' } })
    expect(lista(ses.obj.sesiones).map((s) => str(s.session))).toContain(U.a)
    const h = await llamar(b2, 'GET', '/api/historial', { query: { agent: 'betty', session: U.a } })
    expect(JSON.stringify(h.obj.msgs)).toContain('hola desde la compu vieja')

    // memoria de la secretaría en su lugar (carpeta de datos), no dentro de la oficina
    expect(leerTexto(path.join(sb2.datos, 'secretaria', 'fichas', 'juli.md'))).toContain('Prefiere audios')
    // lo que no es de la memoria (restos del lugar viejo) no viaja
    expect(existe(path.join(sb2.datos, 'secretaria', '0123456789abcdef'))).toBe(false)
    // lo atado a la compu vieja no viajó
    expect(existe(path.join(sb2.datos, 'whatsapp'))).toBe(false)
    expect(existe(path.join(sb2.datos, 'secretos.json'))).toBe(false)
    expect(existe(path.join(sb2.datos, 'dispositivos.json'))).toBe(false)
    // la agenda y el conector MCP sí, con su clave
    expect(leerTexto(path.join(sb2.datos, 'secretaria', 'agenda.json'))).toContain('Pagar el gas')
    const mcp = JSON.parse(leerTexto(path.join(sb2.datos, 'conectores-mcp.json')))
    expect(mcp.servidores.map((x: { id: string }) => x.id)).toEqual(['notion'])
    expect(Buffer.from(String(mcp.servidores[0].clave).replace(/^claro:/, ''), 'base64').toString()).toBe('tok_NOTION_VIEJO')
    const avisosIm = JSON.stringify(i.obj.avisos)
    expect(avisosIm).toContain('emparejar')
    expect(avisosIm).toContain('apagá la de la compu anterior')
    expect(fs.readdirSync(sb2.datos).filter((n) => n.startsWith('.mudanza-'))).toEqual([])
    // preferencias, y la oficina que llegó es la de la app
    const cfg = JSON.parse(leerTexto(path.join(sb2.datos, 'config.json')))
    expect(cfg.formato_hora).toBe('12')
    expect(cfg.puntos_por_usd).toEqual({ cinco_horas: 2.5, semana: 0.2 })
    expect('oficina_dirs_extra' in cfg).toBe(false)
    expect(dict((await llamar(b2, 'GET', '/api/preferencias')).obj).formato_hora).toBe('12')
    expect(cfg.oficina_activa).toBe(carpeta)
    expect('oficinas_recientes' in cfg).toBe(false)
    // una sola oficina por app: con una ya abierta, no se trae otra mudanza encima
    const otra = await llamar(b2, 'POST', '/api/mudanza/importar', { body: { archivo, clave: 'mi clave secreta' } })
    expect(otra.status).toBe(409)
  }, 90_000)
})
