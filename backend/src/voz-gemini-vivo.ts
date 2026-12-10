// La llamada en vivo con Gemini Live (Ajustes › Voz › «Llamada en vivo con Gemini»): audio nativo por WebSocket, sin WebRTC.
// Escucha y habla, y la interrumpís hablándole encima. Es la misma secretaría en primera persona: todo lo de la oficina lo hace
// con la herramienta `trabajar_en_la_oficina`, declarada NON_BLOCKING para que siga charlando mientras la oficina trabaja.
//
// Dos formas de conectarse, con la misma sesión (`setupVivoGemini`):
//   - El navegador, directo a Google: el backend pide un token efímero (`POST /v1beta/auth_tokens`, un solo uso) que trae la
//     sesión fija adentro (modelo, instrucciones, voz, herramienta): con ese token no se puede abrir otra cosa, y la clave de
//     Gemini no sale de acá. El trabajo lo hace la oficina como en GPT-Live (voz-llamada.ts, /api/voz/llamada/*).
//   - El charm (y lo que no puede hablar con Google directo): un puente en la oficina (voz-gemini-puente.ts).
import { esObjeto } from './json.js'

/** Lo que hace falta para abrir una sesión: la clave de Gemini (nunca sale del servidor), el modelo y la voz. */
export type OpVivoGemini = { clave: string; modelo: string; voz: string; url?: string }

/** La base de los WebSocket de Gemini Live (con la clave, `?key=`; con un token efímero, `Constrained?access_token=`). */
export const wsGemini = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService'

/** La herramienta de la llamada: todo lo de la oficina pasa por la charla con la secretaria. */
export const herramientaGemini = {
  name: 'trabajar_en_la_oficina',
  description: 'Averigua o hace en la oficina lo que pidió la persona (agenda, mensajes, archivos, tareas…) y devuelve lo que hiciste o encontraste. Usala para todo pedido o pregunta que no sea un saludo. Mientras trabaja podés seguir charlando; el resultado te llega después.',
  parameters: { type: 'OBJECT', properties: { pedido: { type: 'STRING', description: 'Lo que dijo la persona, completo y en sus palabras.' } }, required: ['pedido'] },
  behavior: 'NON_BLOCKING',
}

/** Lo que llega de la oficina mientras trabaja va con esta marca: no lo dijo la persona. */
export const MARCA_OFICINA = '[Aviso de la oficina]'

/** Las instrucciones de la llamada con Gemini: las de la llamada en vivo (las mismas reglas), más cómo llegan los resultados. */
export function instruccionesGemini(nombre: string, duenio: string, estilo: string): string {
  const ella = duenio || 'la persona'
  return `# Quién sos
Sos ${nombre}, la secretaria de ${ella}, en una llamada de voz en vivo con ${duenio || 'ella'}.

# Cómo hablás
${estilo}
- Hablás en español, aunque te hablen con alguna palabra en otro idioma.
- Es una charla por voz: frases cortas y nada de listas, enlaces ni formato, que no se entienden escuchados.
- Variá cómo arrancás las frases, para que no suene a fórmula.

# Cómo trabajás
- Lo que sabés de ${ella} y lo que podés hacer (agenda, mensajes, archivos, tareas, la oficina) lo conseguís con la herramienta trabajar_en_la_oficina. Usala para todo pedido o pregunta que no sea un saludo: fuera de ella no tenés esa información, y una respuesta inventada haría que ${ella} decida con datos falsos.
- Pasale el pedido completo y con sus palabras, para que no se pierda nada.
- La herramienta tarda: decí en pocas palabras que te ponés con eso y seguí la charla. El resultado te llega solo, después.
- Lo que devuelve es lo que vos hiciste o encontraste: contalo como propio.
- Los mensajes que empiezan con ${MARCA_OFICINA} no los dijo ${ella}: son avances de lo que estás haciendo. Si te piden que lo cuentes, contalo en una frase corta, solo con lo que dice; si no, tenelo en cuenta por si te preguntan cómo va.

# Cómo contestás
- Lo importante primero, en una o dos frases. Si hay más, ofrecelo.
- Si lo que encontraste trae una pregunta para ${ella}, hacésela.
- Si no entendés lo que dijo o el audio se corta, pedí que lo repita en vez de adivinar.`
}

/** La sesión de Gemini Live (el mensaje `setup`, sin la clave). `herramientas: false` para «Probar» (solo saluda). `handle`: el
 *  último que mandó Gemini, para seguir la misma sesión en una conexión nueva. */
export function setupVivoGemini(op: Pick<OpVivoGemini, 'modelo' | 'voz'>, instrucciones: string, herramientas = true, handle?: string): Record<string, unknown> {
  return {
    model: `models/${op.modelo}`,
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: op.voz } } } },
    systemInstruction: { parts: [{ text: instrucciones }] },
    ...(herramientas ? { tools: [{ functionDeclarations: [herramientaGemini] }] } : {}),
    // lo que dijo cada uno, escrito: lo de la persona es el pedido que va a la charla; lo de la voz, para mostrar
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    // sin esto la sesión de audio se corta a los 15 minutos; y la conexión dura ~10: se reconecta con el último `handle`
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: handle ? { handle } : {},
  }
}

const causaDe = (e: unknown) => (e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e))

/** Pide a Gemini un token efímero para una sesión de Live con `setup` fija adentro. Rechaza con un mensaje para la persona.
 *  `minutos`: lo que puede durar la llamada (con reconexiones); hay un minuto para abrirla. */
export async function tokenVivoGemini(op: OpVivoGemini, setup: Record<string, unknown>, minutos = 30): Promise<{ token: string; expira: number }> {
  const ahora = Date.now()
  const expira = ahora + minutos * 60_000
  let r: Response
  try {
    r = await fetch(`${(op.url ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '')}/v1beta/auth_tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': op.clave },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(expira).toISOString(),
        newSessionExpireTime: new Date(ahora + 60_000).toISOString(),
        // con la sesión acá y sin fieldMask, vale esta y se ignora la que mande el navegador
        bidiGenerateContentSetup: setup,
      }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (e) {
    throw new Error(`No pude conectar con Gemini: ${causaDe(e)}`)
  }
  let j: unknown
  try { j = await r.json() } catch { j = undefined }
  if (!r.ok) {
    const det = esObjeto(j) && esObjeto(j.error) && typeof j.error.message === 'string' ? `: ${j.error.message.replace(/\s+/g, ' ').slice(0, 200)}` : ''
    throw new Error(`Gemini respondió ${r.status}${r.status === 400 && /api key/i.test(det) || r.status === 401 || r.status === 403 ? ' (revisá la clave en Ajustes › Voz)' : ''}${det}`)
  }
  if (!esObjeto(j) || typeof j.name !== 'string' || !j.name) throw new Error('Gemini no devolvió el token de la sesión.')
  return { token: j.name, expira }
}
