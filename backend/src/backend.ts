// Backend de la Oficina: arma las piezas y expone el contrato que usan los transportes.
// Etapa 2 (Electron) usa `createBackend` igual que el servidor dev: sin process.exit ni estado global acá adentro.
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { Avisos } from './avisos.js'
import { ClaudePathResolver } from './claude-locator.js'
import { ClaudeRunner } from './claude-runner.js'
import { Config } from './config.js'
import type { Motor } from './motor.js'
import { MotorClaude } from './motor-claude.js'
import { MotorElegible } from './motor-elegible.js'
import { MotorOpenCode } from './motor-opencode.js'
import { claveProveedor } from './rutas-motor.js'
import { Entregas } from './entregas.js'
import { ExploradorRouter } from './explorador.js'
import { TrabajoRouter } from './trabajo.js'
import { HQLog } from './log.js'
import './modulos.js'
import { validacionesExtra } from './oficina.js'
import { Oficinas } from './oficinas.js'
import { Router, type APIHandler } from './router.js'
import { infoClaude, rutasChat } from './rutas-chat.js'
import { Trabajos } from './trabajos.js'
import { rutasOficinas } from './rutas-oficinas.js'
import { rutasDepartamentos } from './rutas-departamentos.js'
import { modulosRegistrados, type Servicios } from './servicios.js'
import { Store } from './store.js'
import { Programador, nombreCorrida } from './programador.js'
import { nombrePaso, type CorridasStore } from './corridas-store.js'
import type { HostWhatsApp } from './whatsapp.js'
import type { HostSecretos } from './secretos.js'

export type OpcionesBackend = {
  config: Config
  /** Binario de claude fijo (sin búsqueda). */
  claudePath?: string
  /** Entorno para los procesos hijos y las variables HQ_*. */
  env?: NodeJS.ProcessEnv
  /** Lo que pone la carcasa para WhatsApp: dónde está la captura empaquetada y la clave del llavero (whatsapp.ts). */
  whatsapp?: HostWhatsApp
  /** Lo que pone la carcasa para los secretos: la clave del llavero (secretos.ts). */
  secretos?: HostSecretos
}

export interface Backend {
  readonly config: Config
  readonly log: HQLog
  readonly store: Store
  readonly oficinas: Oficinas
  readonly runner: ClaudeRunner
  readonly motor: Motor
  readonly servicios: Servicios
  readonly router: APIHandler
  /** Avisos nuevos (`'aviso'`, {aviso, nombre}): notificaciones nativas e insignia en la etapa 2. */
  readonly avisos: EventEmitter
  /** Mata los claude en curso y cierra la base. */
  shutdown(): Promise<void>
}

export function createBackend({ config, claudePath, env = process.env, whatsapp, secretos }: OpcionesBackend): Backend {
  const log = new HQLog(config.datosDir)
  const store = new Store(path.join(config.datosDir, 'hq.db'))
  const oficinas = new Oficinas(config, log)
  oficinas.alOlvidar.push((dir) => store.olvidarOficina(dir))
  const canal = new EventEmitter()
  const resolver = new ClaudePathResolver({ fijo: claudePath, explicito: config.claudeBin, env, home: config.home })
  const runner = new ClaudeRunner(config, resolver, log, { env })
  // los dos motores conviven: Ajustes › Motor de agentes elige cuál corre (motor-elegible.ts)
  let sv: Servicios | undefined
  const opencode = new MotorOpenCode({
    config, log, runner, env,
    clave: () => (env.HQ_CLAVE_PROVEEDOR ?? '') !== '' ? env.HQ_CLAVE_PROVEEDOR : sv ? claveProveedor(sv) : undefined,
    permisos: () => { const m = sv?.mcp?.(); return m ? { vivos: m.permisos, identidad: (t) => m.identidad?.(t) } : undefined },
  })
  const motor = new MotorElegible(config, new MotorClaude(runner), opencode)
  const avisos = new Avisos(store, canal)
  const entregas = new Entregas(store, avisos)
  const trabajos = new Trabajos()

  const s: Servicios = {
    config, store, motor, runner, oficinas, avisos, entregas, log, env, canal, trabajos,
    router: undefined as unknown as Router,
    huecos: { ...(whatsapp ? { whatsappHost: whatsapp } : {}), ...(secretos ? { secretosHost: secretos } : {}) }, alAbrir: [], alCrear: [], validaciones: [], alCerrar: [], despuesDeProcesos: [], alArrancar: [],
  }
  sv = s
  const router = new Router(() => s.listo?.() ?? Promise.resolve())
  ;(s as { router: Router }).router = router

  router.explorador = new ExploradorRouter(config, oficinas, log)
  router.registrarExtra(new TrabajoRouter(oficinas, log))
  router.nucleo.push(rutasOficinas({ config, oficinas, claude: infoClaude(runner), loginWeb: true, alAbrir: s.alAbrir, alCrear: s.alCrear, ocupada: (c) => motor.actividad.vista(c).size > 0 }))
  router.nucleo.push(rutasDepartamentos({ oficinas, alCambiar: () => (s.huecos.ambientes as { pedir?: () => void } | undefined)?.pedir?.() }))
  router.nucleo.push(rutasChat({
    config, store, runner, motor, oficinas, avisos, entregas, log, trabajos,
    mcp: () => s.mcp?.(), permisosTareas: () => s.permisosTareas?.(), catalogo: () => s.catalogo?.(),
    describirCorrida: (o, id) => describirCorrida(s, o, id),
    corridas: (o) => s.corridas?.(o) ?? [], creadorVersion: (o) => s.creadorVersion?.(o) ?? 0,
    charla: () => s.charla?.(),
    cuidado: () => s.huecos.cuidado as { instruccion(oficina: string): string; privadas(oficina: string): Set<string> } | undefined,
  }))

  for (const m of modulosRegistrados()) m.instalar(s)
  // las validaciones de los módulos aplican a toda lectura/escritura de oficina.json
  validacionesExtra.length = 0
  validacionesExtra.push(...s.validaciones)

  s.alArrancar.unshift(() => oficinas.prepararActiva())
  log.info(`arranque oficinasDir=${config.oficinasDir} claude=${runner.claudePath ?? 'no'}`)
  void (async () => {
    for (const f of s.alArrancar) {
      try {
        await f()
      } catch (e) {
        log.error(`arranque: ${e instanceof Error ? e.message : e}`)
      }
    }
  })()
  // chequeo de arranque, sin bloquear
  void runner.authStatus(30)

  let cerrado = false
  return {
    config, log, store, oficinas, runner, motor, servicios: s, router, avisos: canal,
    async shutdown() {
      if (cerrado) return
      cerrado = true
      for (const f of s.alCerrar) await f()
      await motor.shutdown()
      for (const f of s.despuesDeProcesos) await f()
      store.close()
      log.info('shutdown')
    },
  }
}

/** Qué es una corrida con prefijo (para la lista de conversaciones de tareas): un paso de flujo, con el nombre de su
 *  corrida y del paso; lo demás, con el nombre de su tipo («Pendiente de reunión», «Pedido de un colega»…). */
function describirCorrida(s: Servicios, oficina: string, id: string): { nombre: string; tipo: string; corrida?: number } {
  const fl = Programador.deFlujo(id)
  if (fl === undefined) return { nombre: nombreCorrida(id), tipo: Programador.origenEntrega(id) }
  const c = (s.huecos.corridasStore as CorridasStore | undefined)?.corrida(oficina, fl[0])
  if (c === undefined) return { nombre: 'Paso de flujo', tipo: 'flujo', corrida: fl[0] }
  const paso = nombrePaso(c, fl[1])
  return { nombre: c.nombre + (paso ? ' · ' + paso : ''), tipo: 'flujo', corrida: c.id }
}
