// Un código de emparejamiento desde la compu donde corre la oficina (la Raspberry, por SSH): el primer dispositivo no puede
// pedírselo a nadie. Escribe en el mismo archivo que usa el servidor, que lo lee en el próximo pedido (no hace falta reiniciar).
//   node dist/src/emparejar.js [navegador|celular|escritorio|charm|memoria] [nombre]
// Con `memoria` crea directo el acceso para un Claude de afuera (memoria-externa.ts) e imprime el comando `claude mcp add`.
// Variables: las mismas de dev.ts (HQ_HOME, HQ_DATA_DIR…) y HQ_URL_PUBLICA para que imprima el enlace completo.
import os from 'node:os'
import path from 'node:path'
import QRCode from 'qrcode'
import { Config } from './config.js'
import { Dispositivos, esTipo } from './dispositivos.js'

const env = process.env
const tipo = process.argv[2] ?? 'navegador'
if (!esTipo(tipo)) {
  process.stderr.write('Uso: node dist/src/emparejar.js [navegador|celular|escritorio|charm|memoria] [nombre]\n')
  process.exit(2)
}
const config = Config.load(env.HQ_HOME || os.homedir(), env)
const disp = new Dispositivos(path.join(config.datosDir, 'dispositivos.json'))
const base = (env.HQ_URL_PUBLICA ?? '').replace(/\/+$/, '')
if (tipo === 'memoria') {
  const { token } = disp.crearDirecto('memoria', process.argv[3] || 'Claude de afuera')
  console.log('\nAcceso a la memoria para un Claude de afuera. En la compu donde usás Claude Code, corré:\n')
  console.log(`  claude mcp add --transport http oficina ${base || '<dirección de la oficina>'}/mcp-memoria --header "Authorization: Bearer ${token}"\n`)
  if (!base) console.log('Reemplazá <dirección de la oficina>, o definí HQ_URL_PUBLICA para que la imprima completa.')
  if (env.HQ_AUTH !== '1' && !env.HQ_CLAVE_ADMIN) console.log('Ojo: la oficina tiene que correr con HQ_AUTH=1, si no /mcp-memoria no responde.')
  console.log('El token se muestra una sola vez. Lo podés revocar desde Ajustes → Dispositivos.\n')
  process.exit(0)
}
const { codigo } = disp.crearCodigo(tipo, { nombre: process.argv[3] })
if (tipo === 'navegador') {
  const enlace = base ? `${base}/entrar/${codigo}` : `/entrar/${codigo}`
  console.log(`\nEnlace de acceso (vale 5 minutos y una sola vez):\n\n  ${enlace}\n`)
  if (!base) console.log('Agregale la dirección de la oficina adelante, o definí HQ_URL_PUBLICA para que la imprima completa.\n')
  else console.log(await QRCode.toString(enlace, { type: 'terminal', small: true, errorCorrectionLevel: 'M' }))
} else {
  const que = tipo === 'charm' ? 'el charm' : tipo === 'escritorio' ? 'la app de escritorio' : 'el celular'
  console.log(`\nCódigo para vincular ${que} (vale 5 minutos y una sola vez):\n\n  ${codigo}\n`)
  if (tipo === 'escritorio' && base) console.log(`O pegá este enlace en la app (trae la dirección y el código):\n\n  ${base}/#vincular=${codigo}\n`)
}
