// Configuración del backend (Config.swift): defaults del contrato, config.json opcional y variables de entorno.
// Las claves del JSON son las de `oficina/config.ejemplo.json` más `legacy_dirs`, `oficinas_dir` y `oficina_dirs_extra`.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { esObjeto } from './json.js'
import { Validar, esIdValido } from './validar.js'
import { modoSkillsDe, type ModoSkills } from './skills.js'
import { esZonaHoraria } from './hora.js'

export const agentesPorDefecto = ['betty', 'don-armando', 'marce', 'catalina', 'patricia', 'sofia', 'mario', 'nicolas']
export const herramientasBase = 'Read,Glob,Grep,Skill,WebFetch,WebSearch'
export const escrituraPorDefecto: Record<string, string[]> = {
  '*': ['_equipo/agentes/{id}.md'],
  betty: ['_betty/estado-actual.md', '_equipo/decisiones.md'],
}

/** Carpeta de datos por defecto de la app según el sistema. */
export function datosDirPorDefecto(home: string, plataforma: NodeJS.Platform = process.platform): string {
  if (plataforma === 'darwin') return path.join(home, 'Library/Application Support/Próspera HQ')
  if (plataforma === 'win32') return path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'Próspera HQ')
  return path.join(process.env.XDG_DATA_HOME ?? path.join(home, '.local', 'share'), 'Próspera HQ')
}

export type ModoPermisos = 'auto' | 'preguntar'
export const esModoPermisos = (v: unknown): v is ModoPermisos => v === 'auto' || v === 'preguntar'
export type ConectoresAgentes = 'todos' | 'por_agente'
export const esConectoresAgentes = (v: unknown): v is ConectoresAgentes => v === 'todos' || v === 'por_agente'
/** Cómo se muestran las horas en la interfaz (clave `formato_hora`, toda la app): `24` (20:30) o `12` (8:30 p. m.). */
export type FormatoHora = '24' | '12'
export const esFormatoHora = (v: unknown): v is FormatoHora => v === '24' || v === '12'

/** Los modelos de la app son NIVELES, no nombres de un proveedor: `rapido`, `equilibrado`, `potente` y `defecto` (el que
 *  tenga el motor por su cuenta). Cada motor tiene su tabla (Ajustes › Motor de agentes): con Claude Code, por defecto,
 *  rápido = haiku, equilibrado = sonnet y potente = opus (`motor.claude`); con OpenCode, un modelo del proveedor por nivel
 *  (`motor.modelos`). Así se guarda lo mismo con los dos motores y cambiar de motor no rompe ningún agente.
 *  Hasta el 30/11/2026 se guardaban los nombres de Claude (haiku, sonnet, opus, inherit): se siguen leyendo. */
export type NivelModelo = 'rapido' | 'equilibrado' | 'potente'
export type ModeloApp = NivelModelo | 'defecto'
export const nivelesModelo: NivelModelo[] = ['rapido', 'equilibrado', 'potente']
const nombresViejos: Record<string, ModeloApp> = { haiku: 'rapido', sonnet: 'equilibrado', opus: 'potente', inherit: 'defecto' }
/** Un modelo de la app (nivel, `defecto` o un nombre viejo de Claude) → nivel o `defecto`; undefined si no es ninguno. */
export function normalizarModelo(v: unknown): ModeloApp | undefined {
  if (typeof v !== 'string') return undefined
  const m = v.trim().toLowerCase()
  if (m === 'rapido' || m === 'equilibrado' || m === 'potente' || m === 'defecto') return m
  return nombresViejos[m]
}
/** El nivel de un modelo de la app (`defecto`, desconocido o undefined → equilibrado). Un id completo de Claude
 *  (`claude-haiku-…`) cae en su nivel por el nombre. */
export function nivelDe(modelo?: string): NivelModelo {
  const n = normalizarModelo(modelo)
  if (n && n !== 'defecto') return n
  const m = (modelo ?? '').toLowerCase()
  return m.includes('haiku') ? 'rapido' : m.includes('opus') ? 'potente' : 'equilibrado'
}

/** Modelos de los procesos que no son un agente de la oficina (clave `modelos` de config.json, toda la app).
 *  `creador`: el Creador de la recepción; `internos`: borradores de agente, fichas e imágenes de la biblioteca y síntesis
 *  de reuniones. (Hasta la 1.4 había `resumenes`, para los carteles: ya no usan IA.) */
export type ClaveModelo = 'creador' | 'internos'
export const modelosPorDefecto: Record<ClaveModelo, ModeloApp> = { creador: 'equilibrado', internos: 'equilibrado' }
export const clavesModelo = Object.keys(modelosPorDefecto) as ClaveModelo[]
export const modelosValidos = Validar.modelos

/** Cómo usan la memoria de la oficina los agentes: `completa` = la leen al empezar cada charla, tarea o consulta
 *  (oficina.md, indice.md, decisiones.md y sus notas: con tope, el resto se busca); `liviana` = solo si lo que les piden lo necesita. */
export type MemoriaIA = 'completa' | 'liviana'
export const esMemoriaIA = (v: unknown): v is MemoriaIA => v === 'completa' || v === 'liviana'
/** Consumo de IA por defecto de toda la app (clave `ia` de config.json). Los pisan el agente (esfuerzo) y cada charla o
 *  reunión nueva. `esfuerzo` '' = el de Claude Code; `skills` = cómo ven las skills de la persona (skills.ts); `colegas` =
 *  consultar y pedirle cosas a otros agentes; `mcpLocales` = los servidores MCP del Claude Code de la persona (apagado:
 *  `--strict-mcp-config`, solo el de la oficina). */
export type PreferenciasIA = { esfuerzo: string; skills: ModoSkills; memoria: MemoriaIA; colegas: boolean; mcpLocales: boolean }
export const iaPorDefecto: PreferenciasIA = { esfuerzo: '', skills: 'resumidas', memoria: 'completa', colegas: true, mcpLocales: true }

/** Quién corre los agentes (clave `motor` de config.json, toda la app; docs/plan-motores.md). `claude-code` = la
 *  suscripción de la persona; `opencode` = OpenCode con la clave de un proveedor (`secreto`: el nombre del secreto de
 *  Ajustes › Secretos que la tiene). Cada motor, un modelo por nivel: `claude` (alias o id de Claude) y `modelos` (ids
 *  del proveedor de OpenCode). */
export type TipoMotor = 'claude-code' | 'opencode'
export type ProveedorMotor = 'openrouter' | 'openai'
export type PreferenciasMotor = { tipo: TipoMotor; proveedor: ProveedorMotor; url: string; modelos: Record<NivelModelo, string>; claude: Record<NivelModelo, string>; secreto: string; bin: string }
/** Lo que se guarda (solo lo que la persona cambió); las tablas por nivel, también parciales. */
export type MotorGuardado = Partial<Omit<PreferenciasMotor, 'modelos' | 'claude'>> & { modelos?: Partial<Record<NivelModelo, string>>; claude?: Partial<Record<NivelModelo, string>> }
export const motorPorDefecto: PreferenciasMotor = {
  tipo: 'claude-code', proveedor: 'openrouter', url: 'https://api.openai.com/v1', secreto: 'openrouter', bin: '',
  // precios parecidos a los de Haiku, Sonnet y Opus (por millón de tokens: 0,10/0,50 · 2/10 · 8/40)
  modelos: { rapido: 'openai/gpt-6-luna', equilibrado: 'openai/gpt-6.2-sol', potente: 'openai/gpt-6.2-astra' },
  claude: { rapido: 'haiku', equilibrado: 'sonnet', potente: 'opus' },
}
/** Une lo guardado de un motor con lo nuevo (las tablas por nivel se completan, no se pisan enteras). */
export function unirMotor(base: MotorGuardado, m: MotorGuardado): MotorGuardado {
  return { ...base, ...m, ...(m.modelos ? { modelos: { ...base.modelos, ...m.modelos } } : {}), ...(m.claude ? { claude: { ...base.claude, ...m.claude } } : {}) }
}
export const tiposMotor: TipoMotor[] = ['claude-code', 'opencode']
export const proveedoresMotor: ProveedorMotor[] = ['openrouter', 'openai']

/** La voz (clave `voz` de config.json, toda la app; Ajustes › Voz). Cada voz se elige POR SEPARADO, con su motor, su modelo y su
 *  clave, así una puede correr en la compu y la otra en OpenAI:
 *  - `transcripcion` (voz → texto): `local` (Whisper en esta compu), `openai` (api.openai.com) o `servidor` (uno propio con la API de
 *    OpenAI: whisper.cpp, LM Studio, faster-whisper-server…).
 *  - `habla` (texto → voz, para el modo conversación): `apagada`, `openai` o `servidor` (Kokoro-FastAPI, LocalAI… con
 *    `/v1/audio/speech`). `voz`: el nombre de la voz (alloy, coral… en OpenAI; la que tenga el servidor).
 *  `secreto`: el nombre del secreto de Ajustes › Secretos que tiene la clave (el primer campo); vacío = sin clave. */
export type MotorVoz = 'local' | 'openai' | 'gemini' | 'servidor'
export const motoresVoz: MotorVoz[] = ['local', 'openai', 'gemini', 'servidor']
export type MotorHabla = 'apagada' | 'openai' | 'gemini' | 'servidor'
export const motoresHabla: MotorHabla[] = ['apagada', 'openai', 'gemini', 'servidor']
export type PreferenciasVozServicio = { motor: MotorVoz; url: string; modelo: string; secreto: string }
/** `instrucciones`: cómo habla (acento, tono). Solo con OpenAI y modelos que las aceptan (gpt-4o-mini-tts…). */
export type PreferenciasHabla = { motor: MotorHabla; url: string; modelo: string; voz: string; instrucciones: string; secreto: string }
/** `vivo`: la conversación en vivo (OpenAI Realtime) como oído y boca de la secretaría; `apagada` = el ida y vuelta de siempre. */
/** `openai`: Realtime (por turnos). `live`: GPT-Live (escucha y habla a la vez; el trabajo se lo delega a la secretaria).
 *  `gemini`: Gemini Live (audio nativo, por WebSocket; el trabajo va a la secretaria con la herramienta, sin cortar la charla). */
export type MotorVivo = 'apagada' | 'openai' | 'live' | 'gemini'
export const motoresVivo: MotorVivo[] = ['apagada', 'openai', 'live', 'gemini']
/** `instrucciones`: cómo habla en la llamada (acento, tono); vacío = el de la app para la llamada (instruccionesVivoOpenAI). */
export type PreferenciasVivo = { motor: MotorVivo; modelo: string; voz: string; instrucciones: string; secreto: string }
export type PreferenciasVoz = { transcripcion: PreferenciasVozServicio; habla: PreferenciasHabla; vivo: PreferenciasVivo }
export type VozGuardada = { transcripcion?: Partial<PreferenciasVozServicio>; habla?: Partial<PreferenciasHabla>; vivo?: Partial<PreferenciasVivo> }
export const vozPorDefecto: PreferenciasVoz = {
  transcripcion: { motor: 'local', url: '', modelo: '', secreto: 'openai' },
  habla: { motor: 'apagada', url: '', modelo: '', voz: '', instrucciones: '', secreto: 'openai' },
  vivo: { motor: 'apagada', modelo: '', voz: '', instrucciones: '', secreto: 'openai' },
}
/** La API de OpenAI y los modelos que se usan si la persona no elige otros. */
export const urlOpenAI = 'https://api.openai.com/v1'
export const modeloTranscripcionOpenAI = 'gpt-4o-mini-transcribe'
export const modeloHablaOpenAI = 'gpt-4o-mini-tts'
export const vozHablaOpenAI = 'coral'
/** Cómo habla con OpenAI si la persona no escribe otra cosa: que no suene a España. */
export const instruccionesHablaOpenAI = 'Hablá en español de Argentina, con acento rioplatense y voseo. Tono cálido, natural y cercano, como una secretaria de confianza.'
/** Cómo habla la llamada en vivo si no se elige otra cosa: como el de la voz hablada, más lo de una charla común (ahí la voz y el
 *  texto salen juntos del modelo, y una pausa suena natural; leídos por la voz hablada, no). */
export const instruccionesVivoOpenAI = instruccionesHablaOpenAI + ' Como en una charla común: de vez en cuando una pausa cuando pensás, o retomar una frase a mitad de camino, sin abusar.'
/** GPT-Live: modelos (el primero, por defecto; gpt-live-1 quedó obsoleto y se sacó: si estaba guardado, se usa el primero) y voces (primero las de habla hispana; `calandria`, argentina, por defecto). */
export const modelosLiveOpenAI = ['gpt-live-1.1']
export const vocesLiveOpenAI = ['calandria', 'hornero', 'compas', 'luciernaga', 'destello', 'marin', 'cedar', 'alloy', 'ash', 'ballad', 'beacon', 'bossa', 'brise', 'cinder', 'coral', 'delta', 'echo',
  'flitz', 'gleam', 'halo', 'harema', 'juni', 'meridian', 'nira', 'noeul', 'nuri', 'pearl', 'quartz', 'ripple', 'sage', 'shida', 'shimmer', 'sillage', 'stone', 'tempo', 'verse', 'vesper', 'willow']
/** Las voces de OpenAI para la voz hablada (las de gpt-4o-mini-tts). */
/** La conversación en vivo: modelos de Realtime (el primero, por defecto) y sus voces (marin y cedar son las más naturales). */
export const modelosVivoOpenAI = ['gpt-realtime-2.1-mini', 'gpt-realtime-2.1']
export const vocesVivoOpenAI = ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse']
/** Gemini (Google AI Studio): una sola clave para las tres voces, guardada siempre como el secreto «gemini» (Ajustes › Voz).
 *  Los modelos van en listas (el primero, por defecto): son preview y Google les cambia el nombre seguido. */
export const secretoGemini = 'gemini'
export const urlGemini = 'https://generativelanguage.googleapis.com'
export const modeloTranscripcionGemini = 'gemini-3.5-flash-lite'
export const modelosHablaGemini = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']
export const modelosVivoGemini = ['gemini-4-live', 'gemini-3.8-live']
/** Las voces prediseñadas de Gemini (las mismas para la voz hablada y la llamada; hablan español aunque el nombre no lo diga). */
export const vocesGemini = ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Orus', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus',
  'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima',
  'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat']
export const vocesOpenAI = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse']
/** Une lo guardado de la voz con lo nuevo (cada servicio se completa, no se pisa entero). */
export function unirVoz(base: VozGuardada, v: VozGuardada): VozGuardada {
  return {
    ...base,
    ...(v.transcripcion ? { transcripcion: { ...base.transcripcion, ...v.transcripcion } } : {}),
    ...(v.habla ? { habla: { ...base.habla, ...v.habla } } : {}),
    ...(v.vivo ? { vivo: { ...base.vivo, ...v.vivo } } : {}),
  }
}

export class Config {
  proyecto: string
  dirsExtra: string[]
  agentes: string[]
  herramientas: string
  herramientasAgente: Record<string, string>
  escritura: Record<string, string[]>
  /** Segundos. */
  timeout: number
  /** Binario de claude forzado (config/tests). CLAUDE_BIN del entorno tiene prioridad en el locator. */
  claudeBin?: string
  /** Carpeta de datos (hq.db, hq.log, config.json). */
  datosDir: string
  /** Carpetas candidatas con datos del server Python (`.sesiones.json`, `.datos/hq.db`). */
  legacyDirs: string[]
  home: string
  version: string
  /** Carpeta donde se crean las oficinas nuevas (default ~/Oficinas). */
  oficinasDir: string
  /** `--add-dir` extra para los agentes de una oficina (clave `oficina_dirs_extra`). */
  oficinaDirsExtra: string[]
  /** Cómo piden permiso los agentes (clave `modo_permisos`, toda la app): `auto` = un clasificador de Claude Code decide
   *  y solo se pregunta lo dudoso; `preguntar` = lo que no está permitido se pregunta o se rechaza. undefined = la
   *  persona todavía no eligió (la app muestra el aviso al abrir) y se comporta como `preguntar`. */
  modoPermisos?: ModoPermisos
  /** `HQ_SOLO_LECTURA=1`: ningún agente puede escribir ni correr comandos (se vetan Edit, Write, NotebookEdit y Bash en
   *  todas sus corridas, aunque tengan rutas o reglas permitidas). Para pruebas, como la calibración del consumo. */
  soloLectura = false
  /** Cuántos PUNTOS del plan de Claude se lleva cada dólar (a precio de API) que gasta la oficina, por ventana (clave
   *  `puntos_por_usd` de config.json). Salen de una medición con Opus (`tools/calibrar-uso`): es una estimación, y la app
   *  la muestra siempre con «≈». */
  puntosPorUsd: { cinco_horas: number; semana: number } = { cinco_horas: 1.28, semana: 0.11 }
  /** Qué conectores de claude.ai usan los agentes (clave `conectores_agentes`, toda la app): `todos` = cada agente lee con
   *  todos los conectores conectados y lo que actúa (enviar, publicar...) se pide como cualquier permiso; `por_agente` = solo
   *  los asignados a cada agente (Ajustes › Conectores). undefined se comporta como `por_agente`. */
  conectoresAgentes?: ConectoresAgentes
  /** Cómo se muestran las horas (clave `formato_hora`). undefined se comporta como `24`. */
  formatoHora?: FormatoHora
  /** Zona horaria elegida (clave `zona_horaria`, id IANA). undefined = la de la compu o del contenedor (TZ). */
  zonaHoraria?: string
  /** Solo lo que la persona cambió; lo demás sale de `modelosPorDefecto` (ver `modelo()`). */
  modelos: Partial<Record<ClaveModelo, string>> = {}
  /** Solo lo que la persona cambió; lo demás sale de `iaPorDefecto`. */
  ia: Partial<PreferenciasIA> = {}
  get iaEfectiva(): PreferenciasIA { return { ...iaPorDefecto, ...this.ia } }
  /** Solo lo que la persona cambió; lo demás sale de `motorPorDefecto`. */
  motor: MotorGuardado = {}
  /** Solo lo que la persona cambió; lo demás sale de `vozPorDefecto`. */
  voz: VozGuardada = {}
  get vozEfectiva(): PreferenciasVoz {
    return { transcripcion: { ...vozPorDefecto.transcripcion, ...this.voz.transcripcion }, habla: { ...vozPorDefecto.habla, ...this.voz.habla }, vivo: { ...vozPorDefecto.vivo, ...this.voz.vivo } }
  }
  get motorEfectivo(): PreferenciasMotor {
    return { ...motorPorDefecto, ...this.motor, modelos: { ...motorPorDefecto.modelos, ...this.motor.modelos }, claude: { ...motorPorDefecto.claude, ...this.motor.claude } }
  }
  /** `--model` de Claude Code para un modelo de la app: el de su nivel en `motor.claude`; undefined con `defecto` (no se
   *  pasa: queda el que tenga Claude Code). Un id que no es un nivel (de tests o config vieja) pasa tal cual. */
  modeloClaude(modelo?: string): string | undefined {
    if (modelo === undefined || modelo === '') return undefined
    const n = normalizarModelo(modelo)
    if (n === 'defecto') return undefined
    if (n) return this.motorEfectivo.claude[n]
    return modelo
  }
  /** Skills instaladas que vio la última corrida (las pone el runner): para apagar las que un agente no eligió. */
  skillsInstaladas: () => string[] | undefined = () => undefined
  /** Servidores MCP del Claude Code de la persona que vio la última corrida sin `--strict-mcp-config` (los pone el runner). */
  mcpInstalados: () => string[] | undefined = () => undefined

  /** Modelo elegido para `clave`, o el de por defecto. */
  modelo(clave: ClaveModelo): string { return normalizarModelo(this.modelos[clave]) ?? modelosPorDefecto[clave] }
  /** Todos los modelos, con los de por defecto completados. */
  get modelosEfectivos(): Record<ClaveModelo, string> {
    return Object.fromEntries(clavesModelo.map((k) => [k, this.modelo(k)])) as Record<ClaveModelo, string>
  }

  constructor(home: string = os.homedir()) {
    this.home = home
    this.proyecto = Config.ruta('~/Próspera', home)
    this.dirsExtra = [Config.ruta('~/.claude/betty', home)]
    this.agentes = [...agentesPorDefecto]
    this.herramientas = herramientasBase
    this.herramientasAgente = {}
    this.escritura = structuredClone(escrituraPorDefecto)
    this.timeout = 600
    this.datosDir = datosDirPorDefecto(home)
    this.legacyDirs = [path.join(home, 'Próspera HQ', 'oficina')]
    this.version = '1.0.0'
    this.oficinasDir = Config.ruta('~/Oficinas', home)
    this.oficinaDirsExtra = []
  }

  /** Defaults + config.json + variables de entorno (HQ_PROYECTO, HQ_DIR_EXTRA, HQ_AGENTES, HQ_TIMEOUT, HQ_DATA_DIR,
   *  HQ_LEGACY_DIR, HQ_CONFIG, HQ_OFICINAS_DIR). */
  static load(home: string = os.homedir(), env: NodeJS.ProcessEnv = process.env): Config {
    const c = new Config(home)
    const no = (v: string | undefined): v is string => v !== undefined && v !== ''
    if (no(env.HQ_DATA_DIR)) c.datosDir = Config.ruta(env.HQ_DATA_DIR, home)
    const archivo = no(env.HQ_CONFIG) ? Config.ruta(env.HQ_CONFIG, home) : path.join(c.datosDir, 'config.json')
    try {
      c.aplicar(fs.readFileSync(archivo, 'utf8'), home)
    } catch {}
    if (no(env.HQ_PROYECTO)) c.proyecto = Config.ruta(env.HQ_PROYECTO, home)
    if (env.HQ_DIR_EXTRA !== undefined) {
      c.dirsExtra = env.HQ_DIR_EXTRA.split(path.delimiter).filter((s) => s !== '').map((s) => Config.ruta(s, home))
    }
    const ag = env.HQ_AGENTES?.trim()
    if (ag) {
      c.agentes = ag === 'auto' ? Config.descubrirAgentes(home) : ag.split(',').map((s) => s.trim()).filter((s) => s !== '')
    }
    if (no(env.HQ_OFICINAS_DIR)) c.oficinasDir = Config.ruta(env.HQ_OFICINAS_DIR, home)
    const t = Number(env.HQ_TIMEOUT)
    if (env.HQ_TIMEOUT && Number.isFinite(t) && t > 0) c.timeout = t
    if (env.HQ_SOLO_LECTURA === '1') c.soloLectura = true
    if (no(env.HQ_DATA_DIR)) c.datosDir = Config.ruta(env.HQ_DATA_DIR, home)
    if (no(env.HQ_LEGACY_DIR)) c.legacyDirs.unshift(Config.ruta(env.HQ_LEGACY_DIR, home))
    c.agentes = c.agentes.filter(esIdValido)
    return c
  }

  /** Pisa campos con un JSON (tolerante: claves desconocidas, `_comentarios` y null se ignoran). */
  aplicar(texto: string, home: string) {
    let o: unknown
    try {
      o = JSON.parse(texto)
    } catch {
      return
    }
    if (!esObjeto(o)) return
    const s = (v: unknown): v is string => typeof v === 'string' && v !== ''
    const lista = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
    if (s(o.proyecto)) this.proyecto = Config.ruta(o.proyecto, home)
    if (typeof o.dirs_extra === 'string') this.dirsExtra = [Config.ruta(o.dirs_extra, home)]
    else if (lista(o.dirs_extra)) this.dirsExtra = o.dirs_extra.map((d) => Config.ruta(d, home))
    if (o.agentes === 'auto') this.agentes = Config.descubrirAgentes(home)
    else if (lista(o.agentes)) this.agentes = o.agentes.filter(esIdValido)
    if (s(o.herramientas)) this.herramientas = o.herramientas
    if (esObjeto(o.herramientas_agente) && Object.values(o.herramientas_agente).every((v) => typeof v === 'string')) {
      this.herramientasAgente = o.herramientas_agente as Record<string, string>
    }
    if (esObjeto(o.escritura) && Object.values(o.escritura).every(lista)) this.escritura = o.escritura as Record<string, string[]>
    const t = typeof o.timeout === 'number' ? o.timeout : typeof o.timeout === 'string' ? Number(o.timeout) : NaN
    if (Number.isFinite(t) && t > 0) this.timeout = t
    if (s(o.claude_bin)) this.claudeBin = Config.ruta(o.claude_bin, home)
    if (s(o.datos_dir)) this.datosDir = Config.ruta(o.datos_dir, home)
    if (s(o.oficinas_dir)) this.oficinasDir = Config.ruta(o.oficinas_dir, home)
    if (lista(o.oficina_dirs_extra)) this.oficinaDirsExtra = o.oficina_dirs_extra.map((d) => Config.ruta(d, home))
    if (esModoPermisos(o.modo_permisos)) this.modoPermisos = o.modo_permisos
    if (esObjeto(o.puntos_por_usd)) {
      const p = o.puntos_por_usd, ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
      this.puntosPorUsd = { cinco_horas: ok(p.cinco_horas) ? p.cinco_horas : this.puntosPorUsd.cinco_horas, semana: ok(p.semana) ? p.semana : this.puntosPorUsd.semana }
    }
    if (esConectoresAgentes(o.conectores_agentes)) this.conectoresAgentes = o.conectores_agentes
    if (esFormatoHora(o.formato_hora)) this.formatoHora = o.formato_hora
    if (esZonaHoraria(o.zona_horaria)) this.zonaHoraria = o.zona_horaria
    if (esObjeto(o.modelos)) {
      for (const k of clavesModelo) {
        const v = o.modelos[k]
        const n = normalizarModelo(v)
        if (n) this.modelos[k] = n
      }
    }
    if (esObjeto(o.ia)) {
      const v = o.ia
      if (typeof v.esfuerzo === 'string' && (v.esfuerzo === '' || Validar.esfuerzos.has(v.esfuerzo))) this.ia.esfuerzo = v.esfuerzo
      const sk = modoSkillsDe(v.skills)
      if (sk) this.ia.skills = sk
      if (typeof v.mcpLocales === 'boolean') this.ia.mcpLocales = v.mcpLocales
      if (esMemoriaIA(v.memoria)) this.ia.memoria = v.memoria
      if (typeof v.colegas === 'boolean') this.ia.colegas = v.colegas
    }
    if (esObjeto(o.motor)) {
      this.motor = unirMotor(this.motor, motorPedido(o.motor))
    }
    if (esObjeto(o.voz)) {
      this.voz = unirVoz(this.voz, vozPedida(o.voz))
    }
    if (lista(o.legacy_dirs)) this.legacyDirs = [...o.legacy_dirs.map((d) => Config.ruta(d, home)), ...this.legacyDirs]
  }

  /** `~` y `~/…` relativos al home; relativas a la carpeta actual; normalizada (sin `.` ni `..`). */
  static ruta(p: string, home: string): string {
    let s = p
    if (s === '~') s = home
    else if (s.startsWith('~/') || s.startsWith('~\\')) s = path.join(home, s.slice(2))
    return path.resolve(s)
  }

  /** Ids de ~/.claude/agents/*.md (modo "auto"). */
  static descubrirAgentes(home: string): string[] {
    let archivos: string[] = []
    try {
      archivos = fs.readdirSync(path.join(home, '.claude', 'agents'))
    } catch {}
    return archivos.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort().filter(esIdValido)
  }
}

/** Lo válido de un `motor` (de config.json o de `PUT /api/preferencias`); lo que no vale se ignora. */
export function motorPedido(o: Record<string, unknown>): MotorGuardado {
  const r: MotorGuardado = {}
  const txt = (v: unknown, max: number) => typeof v === 'string' && v.trim().length <= max ? v.trim() : undefined
  if (tiposMotor.includes(o.tipo as TipoMotor)) r.tipo = o.tipo as TipoMotor
  if (proveedoresMotor.includes(o.proveedor as ProveedorMotor)) r.proveedor = o.proveedor as ProveedorMotor
  const url = txt(o.url, 300)
  if (url !== undefined && /^https?:\/\/[^\s]+$/.test(url)) r.url = url.replace(/\/+$/, '')
  const idModelo = (v: unknown) => { const t = txt(v, 120); return t && /^[A-Za-z0-9._:/@-]+$/.test(t) ? t : undefined }
  // una tabla por nivel; las claves viejas (haiku, sonnet, opus) son las de su nivel
  const tabla = (v: unknown): Partial<Record<NivelModelo, string>> | undefined => {
    if (!esObjeto(v)) return undefined
    const ms: Partial<Record<NivelModelo, string>> = {}
    for (const [k, x] of Object.entries(v)) {
      const n = normalizarModelo(k)
      const id = idModelo(x)
      if (n && n !== 'defecto' && id && (ms[n] === undefined || nivelesModelo.includes(k as NivelModelo))) ms[n] = id
    }
    return Object.keys(ms).length > 0 ? ms : undefined
  }
  const ms = tabla(o.modelos)
  if (ms) r.modelos = ms
  const cl = tabla(o.claude)
  if (cl) r.claude = cl
  // la versión anterior tenía un solo `modelo`: es el del nivel equilibrado
  const uno = idModelo(o.modelo)
  if (uno && !r.modelos?.equilibrado) r.modelos = { ...r.modelos, equilibrado: uno }
  const secreto = txt(o.secreto, 40)
  if (secreto && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(secreto)) r.secreto = secreto
  const bin = txt(o.bin, 1024)
  if (bin !== undefined) r.bin = bin
  return r
}

/** Lo válido de un `voz` (de config.json o de `PUT /api/preferencias`); lo que no vale se ignora. */
export function vozPedida(o: Record<string, unknown>): VozGuardada {
  const r: VozGuardada = {}
  const txt = (v: unknown, max: number) => typeof v === 'string' && v.trim().length <= max ? v.trim() : undefined
  /** url, modelo y secreto: lo mismo para las dos voces ('' borra) */
  const comunes = (x: Record<string, unknown>) => {
    const c: { url?: string; modelo?: string; secreto?: string } = {}
    const url = txt(x.url, 300)
    if (url !== undefined && (url === '' || /^https?:\/\/[^\s]+$/.test(url))) c.url = url.replace(/\/+$/, '')
    const modelo = txt(x.modelo, 120)
    if (modelo !== undefined && (modelo === '' || /^[A-Za-z0-9._:/@-]+$/.test(modelo))) c.modelo = modelo
    const secreto = txt(x.secreto, 40)
    if (secreto !== undefined && (secreto === '' || /^[a-z0-9][a-z0-9_-]{0,39}$/.test(secreto))) c.secreto = secreto
    return c
  }
  if (esObjeto(o.transcripcion)) {
    const x = o.transcripcion
    const t: Partial<PreferenciasVozServicio> = comunes(x)
    if (motoresVoz.includes(x.motor as MotorVoz)) t.motor = x.motor as MotorVoz
    if (Object.keys(t).length > 0) r.transcripcion = t
  }
  if (esObjeto(o.habla)) {
    const x = o.habla
    const t: Partial<PreferenciasHabla> = comunes(x)
    if (motoresHabla.includes(x.motor as MotorHabla)) t.motor = x.motor as MotorHabla
    const ins = typeof x.instrucciones === 'string' && x.instrucciones.trim().length <= 500 ? x.instrucciones.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : undefined
    if (ins !== undefined) t.instrucciones = ins
    const voz = txt(x.voz, 60)
    if (voz !== undefined && (voz === '' || /^[A-Za-z0-9._+-]+$/.test(voz))) t.voz = voz
    if (Object.keys(t).length > 0) r.habla = t
  }
  if (esObjeto(o.vivo)) {
    const x = o.vivo
    const c = comunes(x)
    const t: Partial<PreferenciasVivo> = {}
    if (c.modelo !== undefined) t.modelo = c.modelo
    if (c.secreto !== undefined) t.secreto = c.secreto
    if (motoresVivo.includes(x.motor as MotorVivo)) t.motor = x.motor as MotorVivo
    const ins = typeof x.instrucciones === 'string' && x.instrucciones.trim().length <= 500 ? x.instrucciones.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : undefined
    if (ins !== undefined) t.instrucciones = ins
    const voz = txt(x.voz, 60)
    if (voz !== undefined && (voz === '' || /^[A-Za-z0-9._+-]+$/.test(voz))) t.voz = voz
    if (Object.keys(t).length > 0) r.vivo = t
  }
  return r
}
