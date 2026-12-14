// El tema de una charla. En «Hablar» la charla con la secretaría es una sola, partida en temas (una sesión cada uno); con
// los demás agentes (y con ella fuera de Hablar) cada charla es aparte. Cuando la persona vuelve a escribir después de una
// pausa de media hora o más, la interfaz pregunta acá si lo nuevo sigue con lo que venían hablando o es otra cosa
// (`POST /api/charlas/tema`, delegar.ts). Es UNA llamada al modelo rápido por pausa, no por mensaje: lee lo último de la
// charla y el mensaje nuevo, y si es otra cosa le pone un título corto al tema nuevo, que queda guardado (`meta`
// «tema:<sesión>») y la lista de charlas lo usa como título. En Hablar el tema nuevo arranca solo y el título se guarda en
// la misma pregunta; en las demás charlas la interfaz lo propone y el título se guarda recién si la persona elige «Nueva
// charla» (`poner`).
import { ClaudeError } from './claude-runner.js'
import { esObjeto } from './json.js'
import type { Servicios } from './servicios.js'
import type { Store } from './store.js'
import { CajaCosto } from './stream.js'

export type DecisionTema = { sigue: boolean; titulo?: string }
/** `rol`: el del agente, para las charlas que no son con la secretaría en Hablar (sin `rol`, es Hablar). */
export type PedidoTema = { duenio: string; agente: string; rol?: string; mensajes: { r: string; t: string }[]; texto: string }

const recorte = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export const TemaCharla = {
  timeout: 30,
  /** Cuántos mensajes del tema ve el modelo (los últimos) y cuánto de cada uno. */
  mensajes: 8,
  largoMensaje: 600,
  largoTitulo: 48,

  prompt(p: PedidoTema): string {
    const quien = p.duenio.trim() || 'la persona'
    const charla = p.mensajes.slice(-TemaCharla.mensajes)
      .map((m) => `${m.r === 'u' ? quien : p.agente}: ${recorte(m.t.replace(/\s+/g, ' ').trim(), TemaCharla.largoMensaje)}`).join('\n\n')
    return [
      p.rol === undefined
        ? `${quien} charla con ${p.agente}, su secretaria, en una sola conversación que se parte en temas. Pasó un rato sin hablar y ${quien} escribió algo nuevo.`
        : `${quien} charla con ${p.agente}${p.rol.trim() ? ` (${recorte(p.rol.trim(), 80)})` : ''}. Pasó un rato sin hablar y ${quien} escribió algo nuevo: si es otro tema, le vamos a proponer empezar una charla aparte.`,
      'Decidí si el mensaje nuevo sigue con lo que venían hablando o es otro tema. No uses herramientas ni leas archivos.',
      '',
      '## Lo último que venían hablando',
      charla || '(nada)',
      '',
      '## El mensaje nuevo',
      recorte(p.texto.trim(), 1500),
      '',
      '## Qué devolver',
      'Solo un JSON, sin nada más: {"sigue": true|false, "titulo": "título corto del tema nuevo, o vacío si sigue"}',
      '- «sigue» es true si el mensaje nuevo retoma, contesta, corrige o pregunta algo de lo que venían hablando, aunque no lo nombre («¿y al final cuánto era?», «dale», «otra cosa sobre eso»). Ante la duda, true.',
      '- «sigue» es false si pide o cuenta algo que no tiene que ver con lo anterior.',
      `- «titulo», solo si es otro tema: de 2 a 5 palabras, en español rioplatense, sin comillas ni punto final, que diga de qué se trata («Comprar pan», «Turno del dentista»).`,
    ].join('\n')
  },

  /** Saca la decisión de la respuesta del modelo; `undefined` si no se entiende. */
  parsear(t: string): DecisionTema | undefined {
    const m = /\{[\s\S]*\}/.exec(t)
    if (!m) return undefined
    let o: unknown
    try { o = JSON.parse(m[0]) } catch { return undefined }
    if (!esObjeto(o) || typeof o.sigue !== 'boolean') return undefined
    if (o.sigue) return { sigue: true }
    const titulo = recorte((typeof o.titulo === 'string' ? o.titulo : '').replace(/\s+/g, ' ').trim().replace(/^[«"']+|[»"'.]+$/g, '').trim(), TemaCharla.largoTitulo)
    return titulo ? { sigue: false, titulo } : { sigue: false }
  },

  /** El título que le puso el modelo a un tema (si se lo puso). */
  titulo(store: Store, sid: string): string | undefined {
    return store.meta('tema:' + sid) || undefined
  },
  ponerTitulo(store: Store, sid: string, titulo: string) {
    store.fijarMeta('tema:' + sid, recorte(titulo.replace(/\s+/g, ' ').trim(), TemaCharla.largoTitulo))
  },

  /** Le pregunta al modelo rápido. Lanza si no pudo o no se entendió (la interfaz decide sola por el tiempo). Lo que gasta
   *  se anota al agente de la charla, como «tema». */
  async decidir(s: Servicios, oficina: string, agenteId: string, sid: string, p: PedidoTema): Promise<DecisionTema> {
    const caja = new CajaCosto()
    let t: string
    try {
      t = await s.motor.sinAgente(TemaCharla.prompt(p), { timeout: TemaCharla.timeout, cwd: oficina, modelo: 'rapido', esfuerzo: 'low', obs: caja.observador() })
    } catch (e) {
      throw new Error('No se pudo ver el tema' + (e instanceof ClaudeError ? ': ' + e.mensaje : '') + '.')
    } finally {
      s.store.registrarCosto({ oficina, agente: agenteId, origen: 'tema', ref: sid, costo: caja.valor, tokens: caja.tokens })
    }
    const r = TemaCharla.parsear(t)
    if (!r) throw new Error('No se entendió el tema.')
    return r
  },
}
