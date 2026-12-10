// Igual que whatsapp-transcriptor.ts (mismo contrato con `whatsapp.ts`), pero en vez de cargar Whisper manda cada audio a un
// servidor de voz compartido (voz-remota.ts). Lo elige whatsapp.ts cuando está HQ_VOZ_URL.
//
// Entorno: HQ_VOZ_URL, HQ_VOZ_MODELO (opcional), HQ_VOZ_CLAVE (opcional), HQ_VOZ_PROVEEDOR (`gemini`, o nada: API de OpenAI), HQ_WA_CLAVE (los audios están cifrados con ella),
// HQ_WA_IDIOMA (spanish | auto).
import fs from 'node:fs'
import process from 'node:process'
import { transcribirRemoto } from './voz-remota.js'
import { descifrarBytes, type ATranscriptor, type DeTranscriptor } from './whatsapp-mapeo.js'

const enviar = (m: DeTranscriptor) => { try { process.send?.(m) } catch {} }
if (!process.send) {
  console.error('whatsapp-transcriptor-remoto: se lanza desde el backend (canal IPC)')
  process.exit(1)
}

const CLAVE = /^[0-9a-f]{64}$/i.test(process.env.HQ_WA_CLAVE ?? '') ? Buffer.from(process.env.HQ_WA_CLAVE!, 'hex') : undefined
const op = { url: process.env.HQ_VOZ_URL ?? '', modelo: process.env.HQ_VOZ_MODELO, clave: process.env.HQ_VOZ_CLAVE, idioma: process.env.HQ_WA_IDIOMA || 'spanish', ...(process.env.HQ_VOZ_PROVEEDOR === 'gemini' ? { proveedor: 'gemini' as const } : {}) }
const maxBytes = 100 * 1024 * 1024

// Los audios van de a uno: el servidor de voz lo comparten otras oficinas.
let cola: Promise<void> = Promise.resolve()
let pendientes = 0, salir = false

function transcribir(t: Extract<ATranscriptor, { tipo: 'transcribir' }>) {
  pendientes++
  cola = cola.then(async () => {
    try {
      if (fs.statSync(t.archivo).size > maxBytes) throw new Error('el audio es demasiado grande')
      const texto = await transcribirRemoto(op, descifrarBytes(fs.readFileSync(t.archivo), CLAVE), t.mime)
      enviar({ tipo: 'texto', chat: t.chat, id: t.id, texto })
    } catch (e) {
      enviar({ tipo: 'fallo', chat: t.chat, id: t.id, error: e instanceof Error ? e.message : String(e) })
    } finally {
      if (--pendientes === 0 && salir) process.exit(0)
    }
  })
}

if (!op.url) enviar({ tipo: 'sin_motor', error: 'Falta HQ_VOZ_URL (el servidor de voz).' })
else enviar({ tipo: 'listo' }) // no hay modelo que cargar acá

process.on('message', (m: ATranscriptor) => {
  if (m?.tipo === 'transcribir') transcribir(m)
  else if (m?.tipo === 'salir') { salir = true; if (pendientes === 0) process.exit(0) }
})
process.on('disconnect', () => process.exit(0))
