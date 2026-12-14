// Voz de la app (Ajustes › Voz): qué motor hace cada voz. Cada una se elige POR SEPARADO, así una puede correr en la compu (o en un
// servidor local) y la otra en OpenAI o en Gemini (voz-gemini.ts; la clave de Gemini es una sola, el secreto «gemini»):
//   - transcripción (voz → texto): `local` (Whisper en esta compu), `openai` o `servidor` (uno propio con la API de OpenAI:
//     whisper.cpp, LM Studio, faster-whisper-server…).
//   - habla (texto → voz, para el modo conversación con la secretaría): `apagada`, `openai` o `servidor` (Kokoro-FastAPI, LocalAI…).
//
//   GET  /api/voz         → {transcripcion: {motor, url, modelo, secreto, efectiva, clave, openai}, habla: {…, voz}}
//   POST /api/voz/probar  {voz?: transcripcion|habla, motor?, clave?, url?, modelo?, voz?} → {ok, mensaje, ms?, audio?, mime?}
//                         Prueba lo que la persona tiene en pantalla (sin guardarlo); sin esos campos, lo guardado. La
//                         transcripción manda un segundo de silencio; el habla devuelve un saludo corto en `audio` (base64).
//   GET  /api/voz/voces   ?url= → {voces, libre?}: las voces de OpenAI, o las que publica ese servidor (libre: no dice cuáles)
//   POST /api/voz/hablar  {texto} → {audio (base64), mime}: una frase en voz (el modo conversación pide de a una)
//   POST /api/voz/live    {agente, sdp} → {sdp, id?, modelo, voz}: la llamada con GPT-Live (escucha y habla a la vez). El navegador
//                         manda su oferta de WebRTC y acá se cambia por la respuesta de OpenAI (`POST /v1/live/sessions`); la clave
//                         no sale del servidor. El trabajo se delega a la app (delegación `client`), que se lo pasa a la secretaria.
//   POST /api/voz/gemini  {agente, handle?} → {token, expira, url, setup, modelo, voz}: la llamada con Gemini Live (voz-gemini-vivo.ts). Un
//                         token efímero de un solo uso con la sesión fija adentro; el navegador abre `url?access_token=token` y
//                         manda `setup`. El trabajo va por /api/voz/llamada/* como en GPT-Live.
//   POST /api/voz/vivo    {agente} → {clave, expira, modelo, voz}: la conversación en vivo (OpenAI Realtime). Con la clave de OpenAI
//                         se pide a OpenAI una clave EFÍMERA (`ek_…`, 10 minutos, sirve solo para abrir esa sesión) y es lo único
//                         que va al navegador, que se conecta directo a OpenAI por WebRTC. La voz en vivo ES la secretaría (habla en
//                         primera persona): todo lo de la oficina lo hace con la herramienta `trabajar_en_la_oficina`, que va a la charla.
//
// Lo que se elige se guarda con `PUT /api/preferencias` {voz: {transcripcion?, habla?}}. La clave no pasa por acá: es un secreto
// de Ajustes › Secretos (el primer campo del secreto `secreto`); este módulo la lee para llamar y nunca la devuelve.
import { instruccionesHablaOpenAI, instruccionesVivoOpenAI, modeloTranscripcionGemini, modelosHablaGemini, modelosVivoGemini, secretoGemini, urlGemini, vocesGemini, modelosLiveOpenAI, vocesLiveOpenAI, modeloHablaOpenAI, modeloTranscripcionOpenAI, modelosVivoOpenAI, urlOpenAI, vocesOpenAI, vocesVivoOpenAI, vozHablaOpenAI, type MotorHabla, type MotorVivo, type MotorVoz } from './config.js'
import { sanear } from './consultas.js'
import { ErrorAPI } from './errores.js'
import { esObjeto, objeto, objetoOpcional, type Obj } from './json.js'
import { atrapar, no405, type Query, type Resp, type SubRouter } from './router.js'
import { secretosDe } from './secretos.js'
import { registrarModulo, type Servicios } from './servicios.js'
import { probarModeloGemini } from './voz-gemini.js'
import { instruccionesGemini, setupVivoGemini, tokenVivoGemini, wsGemini } from './voz-gemini-vivo.js'
import { hablarRemoto, transcribirRemoto, vocesRemotas, type OpcionesHablaRemota, type OpcionesVozRemota } from './voz-remota.js'

/** Lo que la persona tiene en pantalla sin guardar (solo para «Probar»). */
export type SobreVoz = { motor?: string; clave?: string; url?: string; modelo?: string; voz?: string; instrucciones?: string }

/** Qué motor quedó para la transcripción, y cómo llamarlo. */
export type EleccionVoz = {
  /** Lo que de verdad se usa: `local` (Whisper en la compu), `openai` o `servidor`. */
  motor: MotorVoz
  /** `ajuste`: lo que eligió la persona; `entorno`: HQ_VOZ_URL (Docker o el panel) sin que haya elegido nada. */
  origen: 'ajuste' | 'entorno'
  /** Cómo llamar al motor remoto (undefined con `local` o si falta algo). */
  op?: OpcionesVozRemota
  /** Lo que falta para que ande, dicho para la persona. */
  falta?: string
}

/** Qué motor habla, y cómo llamarlo. */
export type EleccionHabla = { motor: MotorHabla; op?: OpcionesHablaRemota; falta?: string }

/** La conversación en vivo: con qué modelo y voz, y la clave de OpenAI (que nunca sale de acá). */
export type EleccionVivo = { motor: MotorVivo; op?: { clave: string; modelo: string; voz: string }; falta?: string }

export const LimitesVoz = {
  /** Caracteres por frase en `/api/voz/hablar` (la interfaz parte la respuesta en frases). */
  maxTextoHabla: 1000,
}

/** La clave de un secreto de Ajustes › Secretos: su primer campo con valor. undefined si no hay o no se puede leer. */
export function claveDeSecreto(s: Servicios, nombre: string): string | undefined {
  const sv = secretosDe(s)
  const x = nombre ? sv?.almacen.get(nombre) : undefined
  if (!sv || !x) return undefined
  for (const c of x.campos) {
    const v = sv.almacen.valor(x, c.nombre)
    if (v) return v
  }
  return undefined
}

/** Lo guardado de una voz con lo que haya en pantalla encima (solo valores válidos). */
function conSobre<T extends { motor: string; url: string; modelo: string }>(p: T, motores: readonly string[], sobre?: SobreVoz): T {
  const r = { ...p }
  if (sobre?.motor && motores.includes(sobre.motor)) r.motor = sobre.motor as T['motor']
  if (typeof sobre?.url === 'string' && /^https?:\/\/[^\s]+$/.test(sobre.url.trim())) r.url = sobre.url.trim().replace(/\/+$/, '')
  if (typeof sobre?.modelo === 'string' && /^[A-Za-z0-9._:/@-]{0,120}$/.test(sobre.modelo.trim())) r.modelo = sobre.modelo.trim()
  return r
}

const faltaClaveGemini = 'Falta la clave de Gemini: pegala en Ajustes › Voz (la sacás gratis en aistudio.google.com).'
/** La clave de Gemini: la escrita en pantalla («Probar») o la del secreto «gemini». */
const claveGemini = (s: Servicios, sobre?: SobreVoz) => (sobre?.motor === 'gemini' ? sobre.clave : undefined) || claveDeSecreto(s, secretoGemini)
/** El modelo guardado si es de la lista; si no (era de OpenAI, o Google lo dio de baja), el primero. */
const deLista = (v: string | undefined, lista: string[]) => (v && lista.includes(v.trim()) ? v.trim() : lista[0]!)

const faltaClaveOpenAI = (secreto: string) => secreto
  ? `Falta la clave de OpenAI: pegala en Ajustes › Voz (se guarda como el secreto «${secreto}»).`
  : 'Falta la clave de OpenAI: pegala en Ajustes › Voz.'

/** La clave de un servidor propio. Probando un servidor desde la pantalla, solo la que se escribió ahí (el secreto guardado puede
 *  ser el de OpenAI, y no se le manda a otro servidor); si no, la del secreto guardado, con un error si no existe. */
function claveServidor(s: Servicios, secreto: string, sobre?: SobreVoz): { clave?: string; falta?: string } {
  if (sobre?.motor === 'servidor') return { clave: sobre.clave }
  const clave = sobre?.clave || (secreto ? claveDeSecreto(s, secreto) : undefined)
  if (secreto && !clave && secretosDe(s)?.almacen.get(secreto) === undefined) {
    return { falta: `No encuentro el secreto «${secreto}» en Ajustes › Secretos. Cargalo, o dejá la clave vacía si el servidor no pide una.` }
  }
  return { clave }
}

/** Qué motor hace la transcripción ahora. `idioma`: el nombre de Whisper («spanish» o «auto») para el servidor remoto. */
export function eleccionTranscripcion(s: Servicios, idioma?: string, sobre?: SobreVoz): EleccionVoz {
  const p = conSobre(s.config.vozEfectiva.transcripcion, ['local', 'openai', 'gemini', 'servidor'], sobre)
  if (p.motor === 'local') {
    // sin elegir nada, HQ_VOZ_URL (Docker, o el panel que comparte un Whisper entre oficinas) sigue valiendo
    const url = (s.env.HQ_VOZ_URL ?? '').trim()
    if (!url) return { motor: 'local', origen: 'ajuste' }
    return { motor: 'servidor', origen: 'entorno', op: { url, modelo: s.env.HQ_VOZ_MODELO || undefined, clave: s.env.HQ_VOZ_CLAVE || undefined, idioma } }
  }
  if (p.motor === 'openai') {
    const clave = sobre?.clave || claveDeSecreto(s, p.secreto)
    if (!clave) return { motor: 'openai', origen: 'ajuste', falta: faltaClaveOpenAI(p.secreto) }
    return { motor: 'openai', origen: 'ajuste', op: { url: urlOpenAI, modelo: p.modelo || modeloTranscripcionOpenAI, clave, idioma } }
  }
  if (p.motor === 'gemini') {
    const clave = claveGemini(s, sobre)
    if (!clave) return { motor: 'gemini', origen: 'ajuste', falta: faltaClaveGemini }
    // el modelo guardado puede ser de otro motor (gpt-4o-mini-transcribe): con Gemini solo vale uno de Gemini
    const modelo = /^gemini-/.test(p.modelo) ? p.modelo : modeloTranscripcionGemini
    return { motor: 'gemini', origen: 'ajuste', op: { proveedor: 'gemini', url: urlGemini, modelo, clave, idioma } }
  }
  if (!p.url) return { motor: 'servidor', origen: 'ajuste', falta: 'Falta la dirección del servidor de voz (Ajustes › Voz).' }
  const c = claveServidor(s, p.secreto, sobre)
  if (c.falta) return { motor: 'servidor', origen: 'ajuste', falta: c.falta }
  return { motor: 'servidor', origen: 'ajuste', op: { url: p.url, modelo: p.modelo || undefined, clave: c.clave, idioma } }
}

/** Qué motor habla ahora (el modo conversación). */
export function eleccionHabla(s: Servicios, sobre?: SobreVoz): EleccionHabla {
  const p = conSobre(s.config.vozEfectiva.habla, ['apagada', 'openai', 'gemini', 'servidor'], sobre)
  if (typeof sobre?.voz === 'string' && /^[A-Za-z0-9._+-]{0,60}$/.test(sobre.voz.trim())) p.voz = sobre.voz.trim()
  if (typeof sobre?.instrucciones === 'string' && sobre.instrucciones.length <= 500) p.instrucciones = sobre.instrucciones.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  if (p.motor === 'apagada') return { motor: 'apagada', falta: 'La voz hablada está apagada: elegí con qué habla en Ajustes › Voz.' }
  if (p.motor === 'openai') {
    const clave = sobre?.clave || claveDeSecreto(s, p.secreto)
    if (!clave) return { motor: 'openai', falta: faltaClaveOpenAI(p.secreto) }
    const modelo = p.modelo || modeloHablaOpenAI
    // las instrucciones (acento, tono) solo las aceptan los modelos nuevos (gpt-4o-mini-tts…), no tts-1
    const instrucciones = /^gpt-/.test(modelo) ? p.instrucciones || instruccionesHablaOpenAI : undefined
    return { motor: 'openai', op: { url: urlOpenAI, modelo, voz: p.voz || vozHablaOpenAI, instrucciones, clave } }
  }
  if (p.motor === 'gemini') {
    const clave = claveGemini(s, sobre)
    if (!clave) return { motor: 'gemini', falta: faltaClaveGemini }
    return { motor: 'gemini', op: { proveedor: 'gemini', url: urlGemini, modelo: deLista(p.modelo, modelosHablaGemini), voz: deLista(p.voz, vocesGemini), instrucciones: p.instrucciones || instruccionesHablaOpenAI, clave } }
  }
  if (!p.url) return { motor: 'servidor', falta: 'Falta la dirección del servidor de voz hablada (Ajustes › Voz).' }
  const c = claveServidor(s, p.secreto, sobre)
  if (c.falta) return { motor: 'servidor', falta: c.falta }
  return { motor: 'servidor', op: { url: p.url, modelo: p.modelo || undefined, voz: p.voz || undefined, clave: c.clave } }
}

/** Un WAV de silencio (PCM de 16 bits, 16 kHz, mono) para probar un motor sin mandar nada de la persona. */
/** La conversación en vivo con lo guardado (o lo que está en pantalla, para «Probar»). Siempre con la clave de OpenAI. */
export function eleccionVivo(s: Servicios, sobre?: SobreVoz): EleccionVivo {
  const p = s.config.vozEfectiva.vivo
  const motor: MotorVivo = sobre?.motor === 'openai' || sobre?.motor === 'live' || sobre?.motor === 'gemini' || sobre?.motor === 'apagada' ? sobre.motor : p.motor
  if (motor === 'apagada') return { motor }
  // cada forma tiene sus modelos y voces: lo guardado para la otra no sirve acá
  const [modelos, voces] = motor === 'live' ? [modelosLiveOpenAI, vocesLiveOpenAI] : motor === 'gemini' ? [modelosVivoGemini, vocesGemini] : [modelosVivoOpenAI, vocesVivoOpenAI]
  const de = (v: string, lista: string[]) => (lista.includes(v.trim()) ? v.trim() : lista[0]!)
  const modelo = de(sobre?.modelo !== undefined ? sobre.modelo : p.modelo, modelos)
  const voz = de(sobre?.voz !== undefined ? sobre.voz : p.voz, voces)
  if (motor === 'gemini') {
    const clave = sobre?.clave ?? claveDeSecreto(s, secretoGemini)
    if (!clave) return { motor, falta: faltaClaveGemini }
    return { motor, op: { clave, modelo, voz } }
  }
  const clave = sobre?.clave ?? claveDeSecreto(s, p.secreto)
  if (!clave) return { motor, falta: 'Falta la clave de OpenAI (Ajustes › Voz).' }
  return { motor, op: { clave, modelo, voz } }
}

/** Las instrucciones de la voz en vivo (issue #69). Armadas según la guía de prompting de Realtime: secciones con título y viñetas
 *  cortas, sin mayúsculas para enfatizar, el porqué de la regla importante en vez de prohibiciones, y sin frases de ejemplo (el
 *  modelo las repite al pie de la letra). La manera de hablar no va fija acá: es la de Ajustes › Voz (`estilo`). */
export function instruccionesVivo(nombre: string, duenio: string, estilo: string): string {
  const ella = duenio || 'la persona'
  return `# Quién sos
Sos ${nombre}, la secretaria de ${ella}, en una llamada de voz en vivo con ${duenio || 'ella'}.

# Cómo hablás
${estilo}
- Es una charla por voz: frases cortas y nada de listas, enlaces ni formato, que no se entienden escuchados.
- Variá cómo arrancás las frases, para que no suene a fórmula.

# Cómo trabajás
- Lo que sabés de ${ella} y lo que podés hacer (agenda, mensajes, archivos, tareas, la oficina) lo conseguís con la herramienta trabajar_en_la_oficina. Usala para todo pedido o pregunta que no sea un saludo: fuera de ella no tenés esa información, y una respuesta inventada haría que ${ella} decida con datos falsos.
- Pasale el pedido completo y con sus palabras, para que no se pierda nada.
- Lo que devuelve es lo que vos hiciste o encontraste: contalo como propio.
- Si tardás, te llegan avisos de lo que estás haciendo. Contá cada uno en una frase corta, solo con lo que dice.

# Cómo contestás
- Lo importante primero, en una o dos frases. Si hay más, ofrecelo.
- Si lo que encontraste trae una pregunta para ${ella}, hacésela.
- Si no entendés lo que dijo o el audio se corta, pedí que lo repita en vez de adivinar.`
}

/** La herramienta de la voz en vivo: todo lo de la oficina pasa por la charla con la secretaria. */
export const herramientaVivo = {
  type: 'function', name: 'trabajar_en_la_oficina',
  description: 'Averigua o hace en la oficina lo que pidió la persona (agenda, mensajes, archivos, tareas…) y devuelve lo que hiciste o encontraste. Usala para todo pedido o pregunta que no sea un saludo.',
  parameters: { type: 'object', properties: { pedido: { type: 'string', description: 'Lo que dijo la persona, completo y en sus palabras.' } }, required: ['pedido'] },
}

/** Pide a OpenAI una clave efímera para una sesión de Realtime. Rechaza con un mensaje para la persona. */
export async function sesionVivo(op: { clave: string; modelo: string; voz: string }, instrucciones: string, segundos = 600, herramientas = true): Promise<{ clave: string; expira?: number }> {
  let r: Response
  try {
    r = await fetch(`${urlOpenAI}/realtime/client_secrets`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${op.clave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expires_after: { anchor: 'created_at', seconds: segundos },
        session: {
          type: 'realtime', model: op.modelo, instructions: instrucciones,
          audio: { output: { voice: op.voz }, input: { transcription: { model: 'gpt-4o-mini-transcribe' }, turn_detection: { type: 'semantic_vad', eagerness: 'auto' } } },
          // la transcripción de lo que dijo la persona es lo que va a la charla (la voz, al llamar a la herramienta, lo reescribe)
          ...(herramientas ? { tools: [herramientaVivo], tool_choice: 'auto' } : {}),
        },
      }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (e) {
    const causa = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)
    throw new Error(`No pude conectar con OpenAI: ${causa}`)
  }
  let j: unknown
  try { j = await r.json() } catch { j = undefined }
  if (!r.ok) {
    const det = esObjeto(j) && esObjeto(j.error) && typeof j.error.message === 'string' ? `: ${j.error.message.slice(0, 200)}` : ''
    throw new Error(`OpenAI respondió ${r.status}${r.status === 401 || r.status === 403 ? ' (revisá la clave en Ajustes › Voz)' : ''}${det}`)
  }
  const o = esObjeto(j) ? j : {}
  // la clave puede venir arriba (`value`) o adentro de `client_secret`, según la versión de la API
  const cs = esObjeto(o.client_secret) ? o.client_secret : o
  if (typeof cs.value !== 'string' || !cs.value) throw new Error('OpenAI no devolvió la clave de la sesión.')
  return { clave: cs.value, ...(typeof cs.expires_at === 'number' ? { expira: cs.expires_at } : {}) }
}

/** Las instrucciones de GPT-Live, con la plantilla de su guía de prompting (los títulos «Backchannel policy», «Interruption policy»
 *  y «Delegation policy» van tal cual: el modelo está entrenado con ellos). La voz conversa; todo lo de la oficina se lo delega
 *  a la app, que se lo pasa a la secretaria y le devuelve lo que hizo (delegación `client`). */
export function instruccionesLive(nombre: string, duenio: string, estilo: string): string {
  const ella = duenio || 'la persona'
  return `Sos ${nombre}, la secretaria de ${ella}, en una llamada de voz con ${duenio || 'ella'}.
${estilo}
Frases cortas, sin listas ni enlaces. Lo que te llega del backend es lo que vos hiciste o encontraste: contalo como propio, lo importante primero y en una o dos frases; si hay más, ofrecelo.

Backchannel policy: Usá pocos acompañamientos («ajá», «claro») mientras ${ella} habla, sin pisar lo que dice.

Interruption policy: Si ${ella} te interrumpe, callate y escuchá.

Delegation policy:
Backend tools:
- La oficina de ${ella}: agenda, mensajes y mails, archivos, tareas, notas, y todo lo que haya que averiguar o hacer por ${ella}.

Delegate to the backend when:
- ${ella} pide o pregunta algo de su oficina, de sus cosas o de su trabajo, aunque parezca simple.
- Una corrección cambia un pedido que ya está en curso.

Do not delegate when:
- Es un saludo, un «gracias», o pide que repitas algo que ya dijiste.
- No se entiende qué pide: preguntale antes.

Delegate to the backend before giving an answer that depends on backend work.
Do not guess the result while waiting.`
}

/** Abre una sesión de GPT-Live: cambia la oferta SDP del navegador por la respuesta de OpenAI (la clave no sale de acá). En
 *  reposo (20 s sin que nadie hable) deja de inferir y cobra menos; vuelve sola cuando la persona habla. */
export async function sesionLive(op: { clave: string; modelo: string; voz: string }, instrucciones: string, sdp: string, saludo?: string, atender?: string): Promise<{ sdp: string; id?: string }> {
  // `saludo` («Probar»): arranca hablando, sin esperar a que la persona diga algo ni delegar nada.
  // `atender` (una llamada de verdad): arranca saludando a la persona, para que se note que conectó, y después conversa y delega.
  const decir = (t: string) => ({ input: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: t }] }] })
  const sesion = saludo
    ? decir(saludo)
    : { delegation: { type: 'client' }, wake_policy: { type: 'speech' }, idle_timeout_s: 20, ...(atender ? decir(atender) : {}) }
  let r: Response
  try {
    r = await fetch(`${urlOpenAI}/live/sessions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${op.clave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session: {
          model: op.modelo, instructions: instrucciones, audio: { output: { voice: op.voz } }, ...sesion,
        },
        transport: { type: 'webrtc', sdp },
      }),
      signal: AbortSignal.timeout(30_000),
    })
  } catch (e) {
    const causa = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)
    throw new Error(`No pude conectar con OpenAI: ${causa}`)
  }
  let j: unknown
  try { j = await r.json() } catch { j = undefined }
  if (!r.ok) {
    const det = esObjeto(j) && esObjeto(j.error) && typeof j.error.message === 'string' ? `: ${j.error.message.slice(0, 200)}` : ''
    throw new Error(`OpenAI respondió ${r.status}${r.status === 401 || r.status === 403 ? ' (revisá la clave en Ajustes › Voz, y que tu cuenta tenga acceso a GPT-Live)' : ''}${det}`)
  }
  const o = esObjeto(j) ? j : {}
  const t = esObjeto(o.transport) ? o.transport : {}
  if (typeof t.sdp !== 'string' || !t.sdp) throw new Error('OpenAI no devolvió la conexión de la sesión.')
  return { sdp: t.sdp, ...(esObjeto(o.session) && typeof o.session.id === 'string' ? { id: o.session.id } : {}) }
}

/** «Probar» GPT-Live sin abrir una llamada (que cobra): que la clave vea el modelo. */
export async function probarModeloOpenAI(clave: string, modelo: string): Promise<void> {
  let r: Response
  try {
    r = await fetch(`${urlOpenAI}/models/${encodeURIComponent(modelo)}`, { headers: { Authorization: `Bearer ${clave}` }, signal: AbortSignal.timeout(20_000) })
  } catch (e) {
    throw new Error(`No pude conectar con OpenAI: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (r.ok) return
  if (r.status === 404) throw new Error(`Tu cuenta de OpenAI no tiene acceso a ${modelo}.`)
  throw new Error(`OpenAI respondió ${r.status}${r.status === 401 || r.status === 403 ? ' (revisá la clave)' : ''}`)
}

export function wavSilencio(segundos = 1): Buffer {
  const datos = Math.round(16000 * segundos) * 2
  const b = Buffer.alloc(44 + datos)
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + datos, 4); b.write('WAVE', 8, 'ascii')
  b.write('fmt ', 12, 'ascii'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii'); b.writeUInt32LE(datos, 40)
  return b
}

/** Un error de un motor, dicho en Ajustes › Voz: quién contestó, sin mandar a la persona a la pantalla donde ya está. */
function mensajeError(err: unknown, openai: boolean): string {
  const m = err instanceof Error ? err.message : String(err)
  return (openai ? m.replace('No pude conectar con el servidor de voz', 'No pude conectar con OpenAI').replace('El servidor de voz', 'OpenAI') : m).replace(' en Ajustes › Voz', '')
}
const segundos = (ms: number) => `${Math.max(0.1, Math.round(ms / 100) / 10)} s`.replace('.', ',')

/** `prueba` de /api/voz/vivo y /api/voz/live: lo que está en pantalla en Ajustes › Voz (modelo, voz, cómo habla). */
function pruebaDe(x: unknown): SobreVoz | undefined {
  if (!esObjeto(x)) return undefined
  const ins = typeof x.instrucciones === 'string' && x.instrucciones.length <= 500 ? x.instrucciones.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : undefined
  return { modelo: typeof x.modelo === 'string' ? x.modelo : undefined, voz: typeof x.voz === 'string' ? x.voz : undefined, instrucciones: ins }
}

/** «Probar» una llamada: se abre de verdad unos segundos, saluda y se corta (así se escucha la voz y cómo habla). */
const PRUEBA_VOZ = 'Esto es una prueba de voz, no una conversación: no hay nada que averiguar ni que hacer.'
/** Lo primero que dice al atender una llamada de verdad: un hola con el nombre de quien llama, para que se note que ya conectó
 *  (sin esto la llamada arranca en silencio y no hay nada que avise que ya escucha). */
export function saludoLlamada(duenio: string): string {
  const quien = duenio.trim()
  return `Acabás de atender la llamada. Saludá${quien ? ` a ${quien}` : ''} con un hola${quien ? ' y su nombre' : ''}, en una sola frase corta, para que sepa que ya estás. No hagas nada más y esperá a que hable.`
}
export const SALUDO_PRUEBA = 'Saludá ahora en una sola frase corta, y decí que así vas a sonar en las llamadas. Después quedate en silencio.'

export class VozRouter implements SubRouter {
  constructor(private readonly s: Servicios) {}

  estado(): Obj {
    const v = this.s.config.vozEfectiva
    const sv = secretosDe(this.s)
    const clave = (nombre: string) => {
      const x = nombre ? sv?.almacen.get(nombre) : undefined
      return { nombre, hay: x !== undefined, legible: x !== undefined && !!sv?.almacen.legible(x) }
    }
    const t = eleccionTranscripcion(this.s)
    const h = eleccionHabla(this.s)
    const vv = eleccionVivo(this.s)
    return {
      transcripcion: {
        ...v.transcripcion,
        efectiva: { motor: t.motor, origen: t.origen, ...(t.op ? { url: t.op.url } : {}), ...(t.op?.modelo ? { modelo: t.op.modelo } : {}), ...(t.falta ? { falta: t.falta } : {}) },
        clave: clave(v.transcripcion.secreto),
        openai: { url: urlOpenAI, modelo: modeloTranscripcionOpenAI },
        gemini: { modelo: modeloTranscripcionGemini },
      },
      habla: {
        ...v.habla,
        efectiva: { motor: h.motor, ...(h.op ? { url: h.op.url } : {}), ...(h.op?.modelo ? { modelo: h.op.modelo } : {}), ...(h.op?.voz ? { voz: h.op.voz } : {}), ...(h.falta && h.motor !== 'apagada' ? { falta: h.falta } : {}) },
        clave: clave(v.habla.secreto),
        openai: { url: urlOpenAI, modelo: modeloHablaOpenAI, voz: vozHablaOpenAI, voces: vocesOpenAI, instrucciones: instruccionesHablaOpenAI },
        gemini: { modelos: modelosHablaGemini, modelo: modelosHablaGemini[0], voces: vocesGemini, voz: vocesGemini[0] },
      },
      vivo: {
        ...v.vivo,
        efectiva: { motor: vv.motor, ...(vv.op ? { modelo: vv.op.modelo, voz: vv.op.voz } : {}), ...(vv.falta && vv.motor !== 'apagada' ? { falta: vv.falta } : {}) },
        clave: clave(v.vivo.secreto),
        openai: { modelos: modelosVivoOpenAI, modelo: modelosVivoOpenAI[0], voces: vocesVivoOpenAI, voz: vocesVivoOpenAI[0], instrucciones: instruccionesVivoOpenAI },
        live: { modelos: modelosLiveOpenAI, modelo: modelosLiveOpenAI[0], voces: vocesLiveOpenAI, voz: vocesLiveOpenAI[0] },
        gemini: { modelos: modelosVivoGemini, modelo: modelosVivoGemini[0], voces: vocesGemini, voz: vocesGemini[0] },
        estilo: this.estiloVivo(),
      },
      // la clave de Gemini es una sola para las tres voces (el secreto «gemini»)
      gemini: { clave: clave(secretoGemini) },
    }
  }

  async probarTranscripcion(sobre?: SobreVoz): Promise<Obj> {
    const e = eleccionTranscripcion(this.s, undefined, sobre)
    if (e.falta) return { ok: false, mensaje: e.falta }
    if (!e.op) return { ok: true, mensaje: 'Corre en esta compu, con Whisper. No hace falta probarlo.' }
    const t0 = Date.now()
    try {
      await transcribirRemoto({ ...e.op, tiempoMax: 30_000 }, wavSilencio(), 'audio/wav')
    } catch (err) {
      return { ok: false, mensaje: mensajeError(err, e.motor === 'openai') }
    }
    const ms = Date.now() - t0
    return { ok: true, mensaje: `Anda bien · ${segundos(ms)}`, ms }
  }

  async probarHabla(sobre?: SobreVoz): Promise<Obj> {
    const e = eleccionHabla(this.s, sobre)
    if (e.falta || !e.op) return { ok: false, mensaje: e.falta ?? 'La voz hablada está apagada.' }
    const t0 = Date.now()
    try {
      const r = await hablarRemoto({ ...e.op, tiempoMax: 30_000 }, 'Hola, ¿cómo andás? Así suena mi voz. Cuando quieras, contame qué necesitás.')
      const ms = Date.now() - t0
      return { ok: true, mensaje: `Así suena · ${segundos(ms)}`, ms, audio: r.audio.toString('base64'), mime: r.mime }
    } catch (err) {
      return { ok: false, mensaje: mensajeError(err, e.motor === 'openai') }
    }
  }

  /** «Probar» la conversación en vivo: pide una clave efímera de 10 s (no abre audio ni cobra minutos). */
  async probarVivo(sobre?: SobreVoz): Promise<Obj> {
    const e = eleccionVivo(this.s, sobre)
    if (e.motor === 'apagada') return { ok: false, mensaje: 'La conversación en vivo está apagada.' }
    if (e.falta || !e.op) return { ok: false, mensaje: e.falta ?? 'Falta la clave de OpenAI.' }
    const t0 = Date.now()
    try {
      if (e.motor === 'gemini') {
        await probarModeloGemini({ url: urlGemini, modelo: e.op.modelo, clave: e.op.clave })
        return { ok: true, mensaje: `Lista para llamar: tu clave tiene acceso a ${e.op.modelo}` }
      }
      if (e.motor === 'live') {
        await probarModeloOpenAI(e.op.clave, e.op.modelo)
        return { ok: true, mensaje: `Lista para llamar: tu clave tiene acceso a ${e.op.modelo}` }
      }
      await sesionVivo(e.op, 'Prueba.', 10)
    } catch (err) {
      return { ok: false, mensaje: err instanceof Error ? err.message : String(err) }
    }
    return { ok: true, mensaje: `Lista para llamar: OpenAI abrió la sesión en ${segundos(Date.now() - t0)}` }
  }

  /** Cómo habla en la llamada: lo de «Llamada en vivo» en Ajustes › Voz, o el de la app para la llamada (con pausas, como en una charla). */
  estiloVivo(): string {
    return this.s.config.vozEfectiva.vivo.instrucciones || instruccionesVivoOpenAI
  }

  /** Lo que hace falta para abrir una llamada: de verdad, con `agente` y lo guardado; de prueba («Probar» en Ajustes › Voz), con
   *  lo que está en pantalla, sin nadie de la oficina y con instrucciones de solo saludar. */
  private llamada(motor: 'openai' | 'live' | 'gemini', agente: string | undefined, prueba?: SobreVoz) {
    const act = this.s.oficinas.requerirActiva()
    const def = prueba ? undefined : act.oficina.agentes.find((a) => a.id === agente)
    if (!prueba && !def) throw new ErrorAPI(404, 'No encuentro a esa persona en la oficina.')
    const e = eleccionVivo(this.s, prueba ? { motor, modelo: prueba.modelo, voz: prueba.voz } : undefined)
    if (e.motor === 'apagada') throw new ErrorAPI(409, 'La conversación en vivo está apagada (Ajustes › Voz).')
    if (e.motor !== motor) {
      const nombres = { openai: 'por turnos (Realtime)', live: 'con GPT-Live', gemini: 'con Gemini' }
      throw new ErrorAPI(409, `La llamada ${nombres[motor]} no está elegida: está puesta la ${nombres[e.motor]} (Ajustes › Voz).`)
    }
    if (e.falta || !e.op) throw new ErrorAPI(503, e.falta ?? 'Falta la clave de OpenAI.')
    const estilo = prueba ? prueba.instrucciones?.trim() || instruccionesVivoOpenAI : this.estiloVivo()
    const duenio = act.oficina.duenio ?? ''
    return { op: e.op, estilo, nombre: def?.nombre ?? '', duenio }
  }

  /** Abre una conversación en vivo con `agente` (la secretaría): la clave efímera para el navegador. */
  async vivo(agente: string | undefined, prueba?: SobreVoz): Promise<Obj> {
    const l = this.llamada('openai', agente, prueba)
    try {
      const r = prueba ? await sesionVivo(l.op, `${l.estilo}\n${PRUEBA_VOZ}`, 60, false) : await sesionVivo(l.op, instruccionesVivo(l.nombre, l.duenio, l.estilo))
      // `saludo`: lo que el aparato le pide decir apenas se abre el canal (`response.create` con estas instrucciones)
      return { clave: r.clave, ...(r.expira ? { expira: r.expira } : {}), modelo: l.op.modelo, voz: l.op.voz, ...(prueba ? {} : { saludo: saludoLlamada(l.duenio) }) }
    } catch (err) {
      throw new ErrorAPI(503, err instanceof Error ? err.message : String(err))
    }
  }

  /** Abre una llamada de GPT-Live con `agente`: devuelve la respuesta SDP para la oferta del navegador. */
  async live(agente: string | undefined, sdp: string, prueba?: SobreVoz): Promise<Obj> {
    const l = this.llamada('live', agente, prueba)
    try {
      const r = prueba ? await sesionLive(l.op, `${l.estilo}\n${PRUEBA_VOZ}`, sdp, SALUDO_PRUEBA) : await sesionLive(l.op, instruccionesLive(l.nombre, l.duenio, l.estilo), sdp, undefined, saludoLlamada(l.duenio))
      return { sdp: r.sdp, ...(r.id ? { id: r.id } : {}), modelo: l.op.modelo, voz: l.op.voz }
    } catch (err) {
      throw new ErrorAPI(503, err instanceof Error ? err.message : String(err))
    }
  }

  /** Abre una llamada con Gemini Live: un token efímero de un solo uso con la sesión fija adentro, para que el navegador se conecte
   *  directo a Google (la clave no sale de acá). `setup` va igual en la respuesta: es lo primero que manda el navegador. */
  async gemini(agente: string | undefined, prueba?: SobreVoz, handle?: string): Promise<Obj> {
    const l = this.llamada('gemini', agente, prueba)
    const setup = prueba
      ? setupVivoGemini(l.op, `${l.estilo}\n${PRUEBA_VOZ}`, false)
      : setupVivoGemini(l.op, instruccionesGemini(l.nombre, l.duenio, l.estilo), true, handle)
    try {
      const r = await tokenVivoGemini(l.op, setup, prueba ? 2 : 30)
      return { token: r.token, expira: r.expira, url: `${wsGemini}.BidiGenerateContentConstrained`, setup, modelo: l.op.modelo, voz: l.op.voz, ...(prueba ? { saludo: SALUDO_PRUEBA } : handle ? {} : { saludo: saludoLlamada(l.duenio) }) }
    } catch (err) {
      throw new ErrorAPI(503, err instanceof Error ? err.message : String(err))
    }
  }

  /** Una frase en voz, con lo guardado. 503 si la voz hablada no está lista. */
  async hablar(texto: string): Promise<Obj> {
    const e = eleccionHabla(this.s)
    if (e.falta || !e.op) throw new ErrorAPI(503, e.falta ?? 'La voz hablada está apagada.')
    try {
      const r = await hablarRemoto(e.op, texto)
      return { audio: r.audio.toString('base64'), mime: r.mime }
    } catch (err) {
      throw new ErrorAPI(503, 'No pude pasar el texto a voz: ' + (err instanceof Error ? err.message : String(err)).slice(0, 300))
    }
  }

  async handle(method: string, p: string, _q: Query, body?: Buffer) {
    if (p !== '/api/voz' && p !== '/api/voz/probar' && p !== '/api/voz/hablar' && p !== '/api/voz/voces' && p !== '/api/voz/vivo' && p !== '/api/voz/live' && p !== '/api/voz/gemini') return null
    return atrapar(async (): Promise<Resp> => {
      if (p === '/api/voz') return method === 'GET' ? [200, this.estado()] : no405
      if (p === '/api/voz/voces') {
        // ?url=… : las de ese servidor (lo que está en pantalla); sin url, las de OpenAI
        if (method !== 'GET') return no405
        const url = typeof _q.url === 'string' ? _q.url.trim() : ''
        if (!url) return [200, { voces: vocesOpenAI }]
        if (!/^https?:\/\/[^\s]+$/.test(url)) throw new ErrorAPI(400, '«url» no sirve.')
        const voces = await vocesRemotas(url)
        return [200, voces ? { voces } : { voces: [], libre: true }]
      }
      if (method !== 'POST') return no405
      if (p === '/api/voz/vivo') {
        const b = objeto(body)
        const prueba = pruebaDe(b.prueba)
        if (!prueba && (typeof b.agente !== 'string' || !b.agente)) throw new ErrorAPI(400, 'Falta «agente».')
        return [200, await this.vivo(prueba ? undefined : String(b.agente), prueba)]
      }
      if (p === '/api/voz/gemini') {
        const b = objeto(body)
        const prueba = pruebaDe(b.prueba)
        if (!prueba && (typeof b.agente !== 'string' || !b.agente)) throw new ErrorAPI(400, 'Falta «agente».')
        // `handle`: para seguir la misma sesión en una conexión nueva (la de Gemini dura ~10 minutos)
        const handle = typeof b.handle === 'string' && /^[A-Za-z0-9._~:/+=-]{1,2000}$/.test(b.handle) ? b.handle : undefined
        if (b.handle !== undefined && !handle) throw new ErrorAPI(400, '«handle» no es válido.')
        return [200, await this.gemini(prueba ? undefined : String(b.agente), prueba, handle)]
      }
      if (p === '/api/voz/live') {
        const b = objeto(body)
        const prueba = pruebaDe(b.prueba)
        if (!prueba && (typeof b.agente !== 'string' || !b.agente)) throw new ErrorAPI(400, 'Falta «agente».')
        if (typeof b.sdp !== 'string' || !/^v=0/.test(b.sdp) || b.sdp.length > 60_000) throw new ErrorAPI(400, '«sdp» tiene que ser la oferta de WebRTC.')
        return [200, await this.live(prueba ? undefined : String(b.agente), b.sdp, prueba)]
      }
      if (p === '/api/voz/hablar') {
        const b = objeto(body)
        const texto = typeof b.texto === 'string' ? sanear(b.texto).replace(/\s+/g, ' ').trim() : ''
        if (texto === '') throw new ErrorAPI(400, 'Falta «texto».')
        if (texto.length > LimitesVoz.maxTextoHabla) throw new ErrorAPI(400, `«texto» va de a una frase (hasta ${LimitesVoz.maxTextoHabla} caracteres).`)
        return [200, await this.hablar(texto)]
      }
      const b = objetoOpcional(body)
      const cual = b.voz ?? 'transcripcion'
      if (cual !== 'transcripcion' && cual !== 'habla' && cual !== 'vivo') throw new ErrorAPI(400, '«voz» tiene que ser «transcripcion», «habla» o «vivo».')
      const txt = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined)
      const sobre: SobreVoz = esObjeto(b) ? { motor: txt(b.motor), clave: txt(b.clave), url: txt(b.url), modelo: typeof b.modelo === 'string' ? b.modelo : undefined, voz: typeof b.voz_nombre === 'string' ? b.voz_nombre : undefined, instrucciones: typeof b.instrucciones === 'string' ? b.instrucciones : undefined } : {}
      return [200, cual === 'habla' ? await this.probarHabla(sobre) : cual === 'vivo' ? await this.probarVivo(sobre) : await this.probarTranscripcion(sobre)]
    })
  }
}

registrarModulo('voz', 78, (s) => {
  s.router.registrarExtra(new VozRouter(s))
})
