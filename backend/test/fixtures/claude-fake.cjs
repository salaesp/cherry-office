// `claude` falso para la suite de paridad (port de fixtures/claude-fake.sh, que a su vez es el script de
// app/Tests/BackendTests/TestSupport.swift). En Node para que corra igual en macOS, Linux y Windows.
// El sandbox lo copia a `bin/claude` con un shebang al node actual (macOS/Linux: lo puede lanzar Swift) y a
// `bin/claude.cjs` (Windows: el runner TS lo lanza con node).
//
// Responde según una palabra clave del mensaje (último argumento, o la entrada estándar si no hay `--`): ver la
// documentación de `Sandbox` en test/support/sandbox.ts y en TestSupport.swift. Registra en `args.log` los argumentos
// de cada llamada (si el mensaje vino por stdin, se registra como `-- <mensaje>` al final, igual que por argumento),
// en `cwd.log` la carpeta de trabajo y en `events.log` el orden S/E por agente.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { spawn } = require('node:child_process')

const D = path.dirname(fs.realpathSync(process.argv[1]))
const p = (f) => path.join(D, f)
const args = process.argv.slice(2)
const dormirSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
// --json-schema (las tareas comunes): como el claude real, el `result` bueno pasa a ser el JSON y viene `structured_output`
// con la respuesta y los booleanos. Con NADA_PARA_AVISAR en el mensaje, novedades y pendientes van en false.
let mensajeFake = ''
const conEsquema = (s) => {
  if (!args.includes('--json-schema')) return s
  let o
  try { o = JSON.parse(s) } catch { return s }
  if (!o || o.type !== 'result' || o.is_error === true || typeof o.result !== 'string') return s
  // la revisión de una tarea que espera (esquema con «ocurrio»): con FAKE_LLEGO en lo que espera, pasó
  const esquema = args[args.indexOf('--json-schema') + 1] ?? ''
  if (esquema.includes('"ocurrio"')) {
    const llego = mensajeFake.includes('FAKE_LLEGO')
    const sv = { ocurrio: llego, evidencia: llego ? 'Llegó el mail de Bringit: guía ESP-123.' : 'Revisé el correo: nada todavía.' }
    return JSON.stringify({ ...o, result: JSON.stringify(sv), structured_output: sv })
  }
  // una delegación «solo confirmar» (esquema con «hecho»): ok sin nota; con FAKE_SUGERENCIA en la consigna trae una nota, y
  // con FAKE_NO_PUDO, hecho en false
  if (esquema.includes('"hecho"')) {
    const sv = { hecho: !mensajeFake.includes('FAKE_NO_PUDO'), nota: mensajeFake.includes('FAKE_SUGERENCIA') ? 'Te sugiero seguir anotando a las 20:00.' : mensajeFake.includes('FAKE_NO_PUDO') ? 'No encontré el registro.' : '' }
    return JSON.stringify({ ...o, result: JSON.stringify(sv), structured_output: sv })
  }
  const nada = mensajeFake.includes('NADA_PARA_AVISAR')
  const so = { respuesta: o.result, novedades: !nada, pendientes: false }
  return JSON.stringify({ ...o, result: JSON.stringify(so), structured_output: so })
}
const salida = (s) => process.stdout.write(conEsquema(s) + '\n')

async function main() {
  if (args[0] === 'auth') {
    fs.appendFileSync(p('events.log'), 'AUTH\n')
    if (fs.existsSync(p('noauth'))) { salida('{"loggedIn":false}'); return 1 }
    salida('{"loggedIn":true}')
    return 0
  }
  let agent = ''
  for (let i = 1; i < args.length; i++) if (args[i - 1] === '--agent') agent = args[i]
  // el mensaje: último argumento después de `--`, o la entrada estándar (Windows: la línea de comandos tiene tope)
  let registrados = args
  let msg = args[args.length - 1] ?? ''
  if (!args.includes('--')) {
    // (si un script envoltorio ya leyó la entrada estándar, la deja en globalThis.__hqMensajeStdin)
    msg = globalThis.__hqMensajeStdin ?? fs.readFileSync(0, 'utf8')
    registrados = [...args, '--', msg]
  }
  const rec = registrados.map((a) => a + '\u001f').join('')
  // corridas paralelas no se mezclan
  for (let n = 0; n <= 500; n++) {
    try { fs.mkdirSync(p('args.lock')); break } catch { dormirSync(10) }
  }
  fs.appendFileSync(p('args.log'), rec + '\u001e')
  try { fs.rmdirSync(p('args.lock')) } catch {}
  fs.appendFileSync(p('events.log'), `S ${agent}\n`)
  const fin = () => fs.appendFileSync(p('events.log'), `E ${agent}\n`)
  fs.appendFileSync(p('cwd.log'), process.cwd() + '\n')
  const tiene = (flag) => args.includes(flag)
  const m = msg.normalize('NFC')
  mensajeFake = m
  // un Claude Code sin --json-schema (versión vieja): lo rechaza como opción desconocida
  if (m.includes('CLAUDE_VIEJO') && tiene('--json-schema')) { process.stderr.write("error: unknown option '--json-schema'\n"); fin(); return 1 }
  // skills instaladas (el system/init del claude real las trae): el sondeo de /api/skills y los mensajes con SKILLS
  if (m.includes('SKILLS') || (m === 'Respondé solo: ok' && args[args.indexOf('--tools') + 1] === 'Skill')) salida(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', skills: ['docx', 'pdf', 'xlsx'], mcp_servers: [{ name: 'context7', status: 'connected' }, { name: 'plugin:pw:playwright', status: 'pending' }, { name: 'claude.ai Gmail', status: 'connected', source: 'claudeai' }, { name: 'hq', status: 'connected' }] }))

  let kind = ''
  if (agent === '') {
    // primero las de la memoria: su material puede traer cualquier texto (actas, notas…)
    if (m.includes('Buscás proyectos en lo que la oficina ya tiene')) kind = 'proyectosbuscar'
    if (m.includes('Revisás un proyecto de la oficina')) kind = 'proyectorevision'
    else if (m.includes('Ordenás la memoria de la oficina')) kind = 'memoria'
    else if (m.includes('Limpiás la memoria de la oficina')) kind = 'limpieza'
    else if (m.includes('Te consultan sobre la memoria de la oficina')) kind = 'preguntale'
    else if (m.includes('ador de equipos')) kind = 'borrador'
    else if (m.includes('Sos quien arma flujos de trabajo')) kind = 'borradorflujo'
    else if (m.includes('secretario de actas')) kind = 'acta'
    else if (m.includes('Sos quien ordena el trabajo')) kind = 'tareaschat'
    else if (m.includes('Sos quien convierte una charla en una skill')) kind = 'chatskill'
    else if (m.includes('Sos el bibliotecario')) kind = 'ficha'
    else if (m.includes('imagen que est')) kind = 'imagen'
  } else {
    if (m.includes('en una reuni') || m.startsWith('Sigue la reuni')) kind = 'turno'
    else if (m.includes('documento a la biblioteca')) kind = 'lectura'
    else if (m.includes('consulta de un colega')) kind = 'consulta'
  }
  let modo = ''
  if (agent !== '' && fs.existsSync(p(`modo.${agent}`))) modo = fs.readFileSync(p(`modo.${agent}`), 'utf8')
  else if (kind !== '' && fs.existsSync(p(`modo.${kind}`))) modo = fs.readFileSync(p(`modo.${kind}`), 'utf8')

  const lento = async () => {
    const h = spawn(process.execPath, ['-e', 'setTimeout(()=>{},300000)'], { stdio: 'ignore' })
    fs.writeFileSync(p('child.pid'), String(h.pid) + '\n')
    await new Promise((r) => h.once('exit', r))
    fin()
    return 0
  }
  switch (modo) {
    case 'lento': return lento()
    case 'error': salida('{"type":"result","result":"fallo raro","is_error":true}'); fin(); return 0
    case 'vacio': salida('{"type":"result","result":"","is_error":false}'); fin(); return 0
    case 'nojson': salida('esto no es json'); fin(); return 0
    case 'puerta': for (let n = 0; !fs.existsSync(p('go')) && n < 300; n++) await dormir(50); break
  }
  if (m.includes('LENTO')) return lento()
  if (m.includes('DORMIR')) await dormir(1000)
  if (m.includes('USADA') && tiene('--session-id')) {
    salida('{"type":"result","result":"Error: Session ID is already in use","is_error":true}'); fin(); return 1
  }
  if (m.includes('NOCONV') && tiene('--resume')) {
    salida('{"type":"result","result":"No conversation found with session ID","is_error":true}'); fin(); return 1
  }
  // como sale de verdad con stream-json (2.1.x): sin `result`, el motivo en `errors` y en stderr
  if (m.includes('SINRESUME') && tiene('--resume')) {
    process.stderr.write('No conversation found with session ID: x\n')
    salida('{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["No conversation found with session ID: x"],"startup_failure_reason":"resume_target_not_found"}'); fin(); return 1
  }
  if (m.includes('NOTFOUND') && tiene('--resume')) {
    salida('{"type":"result","result":"Error: session not found","is_error":true}'); fin(); return 1
  }
  if (m.includes('LOGINERR')) { salida('{"type":"result","result":"Please run /login","is_error":true}'); fin(); return 1 }
  if (m.includes('NOJSON')) { salida('esto no es json'); fin(); return 0 }
  if (m.includes('SALE3')) { process.stderr.write('boom\n'); fin(); return 3 }
  if (m.includes('ISERR')) { salida('{"type":"result","result":"fallo raro","is_error":true}'); fin(); return 0 }
  if (m.includes('VACIO')) { salida('{"type":"result","result":"","is_error":false}'); fin(); return 0 }
  // la secretaría sin nada para contar (secretaria.test.ts)
  // el juez de decisiones (decisiones.ts): responde lo de resp.juez.json si existe; si no, «no preguntar»
  if (m.includes('Sos el juez de una oficina')) {
    if (fs.existsSync(p('resp.juez.json'))) { process.stdout.write(fs.readFileSync(p('resp.juez.json'))); fin(); return 0 }
    salida(JSON.stringify({ type: 'result', result: '{"preguntar":false,"razon":"Reversible y con el dato completo."}', is_error: false })); fin(); return 0
  }
  // la sugerencia de respuesta de la Bandeja (sugerencia-respuesta.ts): lo de resp.sugerencia.json si existe
  if (m.includes('a contestar rápido una pregunta')) {
    if (fs.existsSync(p('resp.sugerencia.json'))) { process.stdout.write(fs.readFileSync(p('resp.sugerencia.json'))); fin(); return 0 }
    salida(JSON.stringify({ type: 'result', result: '{"sugerir":true,"texto":"Conviene el mail: es más rápido.","respuestas":["Sí, dale","No, esperá"]}', is_error: false, total_cost_usd: 0.002 })); fin(); return 0
  }
  // el tema de «Hablar» (tema-charla.ts): lo de resp.tema.json si existe; si no, «otro tema» si el mensaje dice PAN
  if (m.includes('Decidí si el mensaje nuevo sigue con lo que venían hablando')) {
    if (fs.existsSync(p('resp.tema.json'))) { process.stdout.write(fs.readFileSync(p('resp.tema.json'))); fin(); return 0 }
    const otro = /## El mensaje nuevo\n[^\n]*PAN/.test(m)
    salida(JSON.stringify({ type: 'result', result: otro ? '{"sigue":false,"titulo":"«Comprar pan»."}' : '{"sigue":true,"titulo":""}', is_error: false, total_cost_usd: 0.001 })); fin(); return 0
  }
  // los cambios de un toque de una propuesta (cambios-propuesta.ts): lo de resp.cambios.json si existe
  if (m.includes('qué cambios cortos podría querer pedirle')) {
    if (fs.existsSync(p('resp.cambios.json'))) { process.stdout.write(fs.readFileSync(p('resp.cambios.json'))); fin(); return 0 }
    salida(JSON.stringify({ type: 'result', result: '{"cambios":[{"texto":"Pasalo a las 22","nota":null},{"texto":"Mejor como tarea","nota":"Te va a avisar igual"}]}', is_error: false, total_cost_usd: 0.002 })); fin(); return 0
  }
  // ejecutar una acción (acciones.ts): usa la herramienta y devuelve lo que creó; deshacerla: resp.deshacer.json si existe
  {
    const ac = /^Acción aprobada \(([^)]+)\):/m.exec(m)
    if (ac && m.includes('ACCION_SALIDA')) {
      salida(JSON.stringify({ type: 'system', subtype: 'init', session_id: `s-${agent}` }))
      salida(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'ta1', name: ac[1], input: {} }] } }))
      salida(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'ta1', is_error: false, content: [{ type: 'text', text: '{"id":777,"ok":true}' }] }] } }))
      salida(JSON.stringify({ type: 'result', subtype: 'success', result: 'Cargué el gasto (id 777).', is_error: false, total_cost_usd: 0.01 }))
      fin(); return 0
    }
    if (/^Acción a deshacer \(/m.test(m)) {
      if (fs.existsSync(p('resp.deshacer.json'))) { process.stdout.write(fs.readFileSync(p('resp.deshacer.json'))); fin(); return 0 }
      salida(JSON.stringify({ type: 'result', subtype: 'success', result: 'Borré el gasto 777.', is_error: false, total_cost_usd: 0.01 })); fin(); return 0
    }
  }
  // los ambientes de los departamentos (ambientes.ts): resp.ambientes.json si existe; si no, todos «general»
  if (m.includes('Elegí el ambiente de cada departamento')) {
    if (fs.existsSync(p('resp.ambientes.json'))) { process.stdout.write(fs.readFileSync(p('resp.ambientes.json'))); fin(); return 0 }
    const ids = [...m.matchAll(/^- ([a-z0-9-]+): /gm)].map((x) => x[1]).filter((x) => !['comercial', 'tecnologia', 'creativo', 'finanzas', 'legal', 'atencion', 'operaciones', 'personas', 'datos', 'general'].includes(x))
    salida(JSON.stringify({ type: 'result', result: JSON.stringify(Object.fromEntries(ids.map((i) => [i, 'general']))), is_error: false })); fin(); return 0
  }
  // una respuesta que cierra con la línea de sugerencias de la charla (sugerencias-charla.ts)
  if (m.includes('FAKE_SIGUE')) { salida(JSON.stringify({ type: 'result', result: 'Este es el plan.\n\n[[siguiente: Guardarlo como documento | Armar las tareas]]', is_error: false })); fin(); return 0 }
  // la secretaría encuentra lo que espera una tarea: «LLEGÓ <id>: …» con el id de la lista de su consigna
  if (m.includes('FAKE_LLEGO_SEC')) {
    const id = (/- \[([a-z0-9-]+)\] /.exec(args.join('\n')) ?? [])[1] ?? 'nada'
    salida(JSON.stringify({ type: 'result', result: `LLEGÓ ${id}: Bringit avisó por mail que salió el envío, guía ESP-123.\n## Para saber\n- **Bringit** · Gmail · 10:00 — Salió el envío.`, is_error: false })); fin(); return 0
  }
  // el resumen de la mañana (secretaría): con un evento «… FAKE_RESUMEN», un resumen con su nota en «Tu día»
  if (m.includes('FAKE_RESUMEN')) { salida(JSON.stringify({ type: 'result', result: 'Un día tranquilo.\n## Empezá por\n- Llevar la orden al dentista.\n## Tu día\n- 10:30 — Dentista FAKE_RESUMEN — Llevá la orden.', is_error: false })); fin(); return 0 }
  if (m.includes('FAKE_SIN_NOVEDADES')) { salida('{"type":"result","result":"Sin novedades.","is_error":false}'); fin(); return 0 }
  // una revisión con algo urgente (avisa en el momento) o con notas para el reporte (el reporte: su mensaje empieza así;
  // las instrucciones van como mensaje de sistema)
  const esReporte = m.startsWith('Reporte desde ')
  if (m.includes('FAKE_URGENTE') && !esReporte) {
    salida(JSON.stringify({ type: 'result', result: 'URGENTE: Mamá tiene turno mañana a las 8.\n## Para saber\n- **Mamá** · WhatsApp · 10:00 — Turno mañana a las 8.', is_error: false })); fin(); return 0
  }
  if (esReporte && m.includes('REPORTE_FALLA')) { salida('{"type":"result","result":"fallo raro","is_error":true}'); fin(); return 0 }
  if (esReporte) {
    salida(JSON.stringify({ type: 'result', result: 'Día tranquilo.\n## Para saber\n- **Mamá** · WhatsApp · 10:00 — Pidió turno.', is_error: false })); fin(); return 0
  }

  // PERMISO: también en los turnos de reunión (va en el tema): se atiende abajo, como en el chat
  if (kind !== '' && !(kind === 'turno' && m.includes('PERMISO:'))) {
    const propia = p(`resp.${kind}.${agent}.json`)
    if (agent !== '' && fs.existsSync(propia)) { process.stdout.write(fs.readFileSync(propia)); fin(); return 0 }
    if (fs.existsSync(p(`resp.${kind}.json`))) { process.stdout.write(fs.readFileSync(p(`resp.${kind}.json`))); fin(); return 0 }
    switch (kind) {
      case 'borrador': salida(String.raw`{"type":"result","result":"Acá va el borrador:\n` + '```' + String.raw`json\n{\"id\":\"valentina\",\"nombre\":\"Valentina\",\"rol\":\"Analista de datos\",\"description\":\"Analista de datos. Usala cuando haga falta medir resultados.\",\"prompt\":\"Sos Valentina, analista de datos.\",\"chips\":[\"¿Cómo vamos?\",\"Armame un informe\",\"¿Qué medimos?\"],\"modelo\":\"sonnet\"}\n` + '```' + '","is_error":false}'); break
      case 'borradorflujo': {
        // «Proponer pasos»: usa los agentes que vienen en el prompt («- Nombre (id: x), rol»); el 2.º pide aprobación
        const ids = [...m.matchAll(/^- .+? \(id: ([a-z0-9-]+)\)/gm)].map((x) => x[1])
        const q = (i) => ids.length === 0 ? 'persona' : ids[i % ids.length]
        const flujo = {
          nombre: 'Presupuesto', disparadores: ['presupuesto', 'cotización'],
          datos: [{ nombre: 'cliente', obligatorio: true }, { nombre: 'pedido', obligatorio: true }, { nombre: 'plazo' }],
          pasos: [
            { nombre: 'Juntar los datos', quien: q(0), consigna: 'Juntá los datos del cliente y del pedido.', recibe: 'El pedido', entrega: 'Ficha del pedido', aprobacion: false },
            { nombre: 'Calcular costos', quien: q(1), consigna: 'Calculá los costos del pedido.', entrega: 'Presupuesto con costos', aprobacion: true },
            { nombre: 'Escribirle al cliente', quien: q(2), consigna: 'Escribile al cliente con el presupuesto aprobado.', entrega: 'Mensaje para el cliente', aprobacion: false },
          ],
        }
        salida(JSON.stringify({ type: 'result', result: 'Acá va el flujo:\n```json\n' + JSON.stringify(flujo) + '\n```', is_error: false, total_cost_usd: 0.02 }))
        break
      }
      case 'acta': salida(String.raw`{"type":"result","result":"{\"resumen\":\"Se acordó avanzar con el plan.\",\"decisiones\":[\"Lanzar en diciembre\",\"Priorizar los reels\"],\"pendientes\":[{\"quien\":\"Marce\",\"que\":\"Armar el calendario\"}]}","is_error":false}`); break
      case 'memoria': salida(String.raw`{"type":"result","result":"{\"temas\":[],\"no_vigentes\":[],\"agentes\":[],\"choques\":[],\"oficina\":null,\"resumen\":\"Nada para ordenar.\"}","is_error":false,"total_cost_usd":0.05}`); break
      case 'limpieza': salida(String.raw`{"type":"result","result":"{\"quitar\":[{\"n\":1,\"motivo\":\"se puede volver a consultar\"}],\"resumen\":\"Una cosa sobra.\"}","is_error":false,"total_cost_usd":0.03}`); break
      case 'preguntale': salida(String.raw`{"type":"result","result":"{\"respuesta\":\"Según lo escrito, no hay más datos. [1]\",\"citas\":[1]}","is_error":false,"total_cost_usd":0.04}`); break
      case 'tareaschat': salida(String.raw`{"type":"result","result":"{\"pendientes\":[{\"quien\":\"Marce\",\"nombre\":\"Calendario de diciembre\",\"consigna\":\"Armá el calendario de publicaciones de diciembre con los reels acordados.\",\"depende_de\":[]},{\"quien\":\"\",\"consigna\":\"Aprobar el presupuesto con el cliente\",\"necesita_usuario\":true,\"depende_de\":[1]}]}","is_error":false,"total_cost_usd":0.01}`); break
      case 'proyectorevision': salida(String.raw`{"type":"result","result":"{\"como_viene\":\"lento\",\"resumen\":\"Poco movimiento.\",\"proximo_paso\":\"\",\"hitos\":[]}","is_error":false,"total_cost_usd":0.02}`); break
      case 'proyectosbuscar': salida(String.raw`{"type":"result","result":"{\"proyectos\":[]}","is_error":false,"total_cost_usd":0.03}`); break
      case 'chatskill': salida(String.raw`{"type":"result","result":"{\"nombre\":\"Calendario Mensual\",\"descripcion\":\"Usala cuando te pidan armar el calendario de publicaciones de un mes.\",\"contenido\":\"# Calendario mensual\\n\\n1. Listá las fechas clave.\\n2. Repartí los reels.\"}","is_error":false,"total_cost_usd":0.01}`); break
      case 'ficha': salida(String.raw`{"type":"result","result":"{\"titulo\":\"Ficha de prueba\",\"resumen\":\"Resumen de prueba del documento.\",\"datos_clave\":[\"dato uno\"],\"temas\":[\"pruebas\"],\"util_para\":[\"direccion\"],\"fechas\":[],\"contradicciones\":[]}","is_error":false}`); break
      case 'imagen': salida('{"type":"result","result":"Una imagen de prueba con el texto HOLA MUNDO.","is_error":false}'); break
      case 'turno': salida(JSON.stringify({ type: 'result', result: `Opinión de ${agent} sobre el tema.`, is_error: false, total_cost_usd: 0.02 })); break
      case 'lectura':
        fs.mkdirSync('conocimiento/agentes', { recursive: true })
        fs.appendFileSync(path.join('conocimiento/agentes', `${agent}.md`), '- leyó el documento (prueba)\n')
        salida('{"type":"result","result":"listo","is_error":false}')
        break
      case 'consulta': salida(JSON.stringify({ type: 'result', result: `Mi mirada de ${agent} sobre la consulta.`, is_error: false, total_cost_usd: 0.03 })); break
    }
    fin()
    return 0
  }

  const mcp = () => {
    const cfg = args[args.indexOf('--mcp-config') + 1] ?? ''
    const url = (cfg.match(/http:\/\/127[^"]*/) ?? [''])[0]
    const token = process.env.HQ_MCP_TOKEN ?? ''
    fs.appendFileSync(p('token.log'), token + '\n')
    fs.appendFileSync(p('url.log'), url + '\n')
    return { url, token }
  }
  const post = (url, token, body, espera = 20000) => new Promise((resolve) => {
    let u
    try { u = new URL(url) } catch { return resolve('') }
    const datos = Buffer.from(body)
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', timeout: espera,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': datos.length } }, (res) => {
      const partes = []
      res.on('data', (c) => partes.push(c))
      res.on('end', () => resolve(Buffer.concat(partes).toString('utf8')))
    })
    req.on('error', () => resolve(''))
    req.on('timeout', () => { req.destroy(); resolve('') })
    req.end(datos)
  })

  if (m.includes('MCP_LLAMAR') && fs.existsSync(p(`llamadas.${agent}`))) {
    // hace las llamadas de llamadas.<agente> (una línea JSON de `params` de tools/call por línea) con el token del
    // entorno, guarda las respuestas en mcp.<agente>.out y renombra el archivo a .usado (la v2 no las repite). Después
    // sigue con el resto del mensaje (por ejemplo, un ENTREGA:).
    const { url, token } = mcp()
    const lineas = fs.readFileSync(p(`llamadas.${agent}`), 'utf8').split('\n').filter((x) => x !== '')
    fs.renameSync(p(`llamadas.${agent}`), p(`llamadas.${agent}.usado`))
    let i = 0
    for (const linea of lineas) {
      i++
      const body = `{"jsonrpc":"2.0","id":${i},"method":"tools/call","params":${linea}}`
      fs.appendFileSync(p(`mcp.${agent}.out`), (await post(url, token, body)) + '\n')
    }
  }
  if (m.includes('CONSULTAR:')) {
    // llama a `consultar` del servidor MCP con el token del entorno, como haría claude (x4: cuatro veces)
    const colega = m.slice(m.indexOf('CONSULTAR:') + 'CONSULTAR:'.length).split(' ')[0]
    const veces = m.includes('x4') ? 4 : 1
    const { url, token } = mcp()
    for (let i = 1; i <= veces; i++) {
      const body = JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'consultar', arguments: { colega, pregunta: 'Como vamos con lo tuyo?' } } })
      fs.appendFileSync(p(`mcp.${agent}.out`), (await post(url, token, body)) + '\n')
    }
    salida('{"type":"result","result":"consulte","is_error":false,"total_cost_usd":0.01}')
    fin()
    return 0
  }
  if (m.includes('DENEGAR:') || m.includes('respondió los permisos que te faltaron')) {
    // como claude en dontAsk: la primera vuelta (sesión nueva) no tiene permiso para el comando y lo informa en
    // permission_denials; al retomar (--resume) lo hace y termina
    if (!tiene('--resume')) {
      const cmd = m.slice(m.indexOf('DENEGAR:') + 'DENEGAR:'.length).split('\n')[0]
      salida(JSON.stringify({ type: 'result', result: 'No pude correr el comando.', is_error: false, total_cost_usd: 0.01,
        permission_denials: [{ tool_name: 'Bash', tool_use_id: 'toolu_1', tool_input: { command: cmd, description: 'Prueba' } },
          { tool_name: 'Bash', tool_use_id: 'toolu_2', tool_input: { command: cmd } },
          { tool_name: 'mcp__claude_ai_Gmail__send', tool_use_id: 'toolu_3', tool_input: {} }] }))
    } else salida(JSON.stringify({ type: 'result', result: 'Listo: corrí el comando y terminé.', is_error: false, total_cost_usd: 0.02 }))
    fin()
    return 0
  }
  if (m.includes('PERMISO:')) {
    // como claude con --permission-prompt-tool: llama a `pedir_permiso` (Bash con el comando que sigue a PERMISO:) y espera
    const cmd = m.slice(m.indexOf('PERMISO:') + 'PERMISO:'.length)
    const { url, token } = mcp()
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pedir_permiso', arguments: { tool_name: 'Bash', input: { command: cmd, description: 'Prueba' }, tool_use_id: 'toolu_1' } } })
    fs.appendFileSync(p(`mcp.${agent}.out`), (await post(url, token, body, 30000)) + '\n')
    salida('{"type":"result","result":"permiso pedido","is_error":false,"total_cost_usd":0.01}')
    fin()
    return 0
  }
  if (m.includes('CREADOR_LLAMAR')) {
    // hace las llamadas de creador.calls al servidor MCP con el token del entorno, como haría el Creador de verdad
    const { url, token } = mcp()
    let i = 0
    if (fs.existsSync(p('creador.calls'))) {
      for (const linea of fs.readFileSync(p('creador.calls'), 'utf8').split('\n')) {
        if (linea === '') continue
        i++
        const body = `{"jsonrpc":"2.0","id":${i},"method":"tools/call","params":${linea}}`
        fs.appendFileSync(p('creador.out'), (await post(url, token, body)) + '\n')
      }
    }
    salida('{"type":"result","result":"Listo, armé las tarjetas.","is_error":false,"total_cost_usd":0.02}')
    fin()
    return 0
  }
  if (m.includes('ENTREGA:')) {
    // escribe el archivo pedido (relativo a la carpeta de trabajo) y lo informa como un Write de claude
    const rel = m.slice(m.indexOf('ENTREGA:') + 'ENTREGA:'.length).split(' ')[0]
    const destino = path.join(process.cwd(), rel)
    try {
      fs.mkdirSync(path.dirname(destino), { recursive: true })
      fs.writeFileSync(destino, `entregado por ${agent}\n`)
    } catch {} // en Windows un nombre con salto de línea no se puede crear
    // la línea se arma pegando texto, como el script de bash: si la ruta trae un salto de línea o comillas, la línea
    // deja de ser JSON y el backend la ignora (los tests cuentan con eso). Solo se escapan las `\` de Windows.
    const ruta = (process.cwd() + '/' + rel).replace(/\\/g, '\\\\')
    salida(`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"${ruta}","content":"x"}}]}}`)
    salida('{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"/fuera/de/la/oficina.md"}}]}}')
    salida(JSON.stringify({ type: 'result', result: `Listo, dejé ${rel}`, is_error: false, total_cost_usd: 0.03 }))
    fin()
    return 0
  }
  // `/context` de Claude Code: comando local, devuelve el informe en markdown (como el claude real)
  if (m === '/context') {
    const md = '## Context Usage\n\n**Model:** claude-opus-5-5  \n**Tokens:** 150.2k / 1m (15%)\n\n### Estimated usage by category\n\n'
      + '| Category | Tokens | Percentage |\n|----------|--------|------------|\n| System prompt | 10.5k | 1.1% |\n| System tools | 17.3k | 1.7% |\n'
      + '| MCP tools | 18.8k | 1.9% |\n| MCP server instructions | 5.1k | 0.5% |\n| MCP tools (deferred) | 79.3k | 7.9% |\n| Custom agents | 217 | 0.0% |\n'
      + '| Memory files | 428 | 0.0% |\n| Skills | 10k | 1.0% |\n| Messages | 87.9k | 8.8% |\n| Cosa nueva | 1.2k | 0.1% |\n| Free space | 816.8k | 81.7% |\n'
      + '| Autocompact buffer | 33k | 3.3% |\n\n### MCP Tools\n\n| Tool | Server | Tokens |\n|------|--------|--------|\n| mcp__x__y | x | 1.6k |\n'
    salida(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: md, local_command: 'context', total_cost_usd: 0, num_turns: 0 }))
    fin()
    return 0
  }
  // tamaño del contexto: `usage` en cada mensaje del agente (el último manda); los de subagentes no cuentan
  if (m.includes('CTX')) {
    const u = (n) => ({ input_tokens: 3, cache_read_input_tokens: n, cache_creation_input_tokens: 1000, output_tokens: 50 })
    salida(JSON.stringify({ type: 'system', subtype: 'init', session_id: `s-${agent}` }))
    salida(JSON.stringify({ type: 'assistant', parent_tool_use_id: null, message: { model: 'claude-opus-5-5', usage: u(20000), content: [{ type: 'tool_use', name: 'Task', input: { description: 'x' } }] } }))
    salida(JSON.stringify({ type: 'assistant', parent_tool_use_id: 'toolu_1', message: { model: 'claude-haiku-5-5', usage: u(90000), content: [{ type: 'text', text: 'sub' }] } }))
    salida(JSON.stringify({ type: 'assistant', parent_tool_use_id: null, message: { model: 'claude-opus-5-5', usage: u(41000), content: [{ type: 'text', text: 'listo' }] } }))
    salida(JSON.stringify({ type: 'result', subtype: 'success', result: `ctx ${agent}`, is_error: false, total_cost_usd: 0.05,
      usage: u(151000), modelUsage: { 'claude-opus-5-5': { contextWindow: 1000000 }, 'claude-haiku-5-5': { contextWindow: 200000 } } }))
    fin()
    return 0
  }
  // «Lo que hicieron» (hechos.ts): herramientas con id y su resultado (un comando que falla, una lectura, un archivo)
  if (m.includes('HECHOS')) {
    const usa = (id, name, input) => salida(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } }))
    const res = (id, err, content) => salida(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: err, content }] } }))
    salida(JSON.stringify({ type: 'system', subtype: 'init', session_id: `s-${agent}` }))
    usa('t1', 'Bash', { command: 'curl -H "x: {{secreto.clientes.clave}}" https://api.ejemplo.com', description: 'Trae los clientes' })
    res('t1', true, '<tool_use_error>Error: 401 no autorizado</tool_use_error>\nmás texto')
    usa('t2', 'mcp__claude_ai_Gastienzos__list_cards', {})
    res('t2', false, [{ type: 'text', text: 'tarjetas…' }])
    usa('t3', 'Read', { file_path: '/x/a.md' })
    res('t3', false, 'contenido')
    usa('t4', 'Write', { file_path: '/x/informe.md', content: 'x' })
    res('t4', false, 'ok')
    salida(JSON.stringify({ type: 'result', subtype: 'success', result: `hechos ${agent}`, is_error: false, total_cost_usd: 0.01 }))
    fin()
    return 0
  }
  if (m.includes('STREAM')) {
    salida('{"type":"system","subtype":"hook_started","hook_name":"x"}')
    salida(JSON.stringify({ type: 'system', subtype: 'init', session_id: `s-${agent}` }))
    salida('{"type":"assistant","message":{"content":[{"type":"thinking","thinking":""}]}}')
    salida('{"type":"assistant","message":{"content":[{"type":"text","text":"Voy a mirar el plan."}]}}')
    salida('{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"/x/conocimiento/oficina.md"}}]}}')
    if (m.includes('PAUSA')) for (let n = 0; !fs.existsSync(p('go')) && n < 300; n++) await dormir(50)
    salida('{"type":"user","message":{"content":[{"type":"tool_result","content":"secreto"}]}}')
    salida(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', resetsAt: Math.floor(Date.now() / 1000) + 86400, utilization: 0.83 } }))
    salida('{"type":"assistant","message":{"content":[{"type":"text","text":"listo"}]}}')
    salida(JSON.stringify({ type: 'result', subtype: 'success', result: `stream ${agent}`, is_error: false, total_cost_usd: 0.25 }))
    fin()
    return 0
  }
  // RESPONDER: <texto>: contesta eso (lo que sigue, hasta el fin de la línea)
  if (m.includes('RESPONDER:')) {
    salida(JSON.stringify({ type: 'result', result: m.slice(m.indexOf('RESPONDER:') + 'RESPONDER:'.length).split('\n')[0].trim(), is_error: false, total_cost_usd: 0.01 }))
    fin()
    return 0
  }
  salida(JSON.stringify({ type: 'result', result: `hola ${agent}`, is_error: false, total_cost_usd: 0.01 }))
  fin()
  return 0
}

main().then((rc) => { process.exitCode = rc }, (e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exitCode = 99 })
