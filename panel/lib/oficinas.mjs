// Las oficinas: cada una es un contenedor de la imagen de la oficina con su volumen y su puerto. Lo que hace falta para
// reconstruirla (nombre, puerto, acceso) va en etiquetas del contenedor: el panel no guarda estado propio.
// Acceso:
//   local     → solo esta compu (127.0.0.1:<puerto>)
//   red       → también la red local (0.0.0.0:<puerto>), http
//   tailscale → además, un contenedor de Tailscale propio de la oficina la publica con https en la red de QUIEN LO AUTORICE
//               (la de la persona dueña de esa oficina, no la de quien administra el panel)
//   internet  → lo mismo, pero con Tailscale Funnel: la dirección https queda pública (cualquiera la puede abrir)
// Todas las oficinas nuevas nacen protegidas (HQ_AUTH): solo entran dispositivos emparejados con un enlace o código de un solo
// uso (docs/acceso.md). El panel las administra con una clave por oficina, derivada de un secreto suyo: no hay nada que guardar.
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export const IMAGEN_TAILSCALE = 'tailscale/tailscale:stable'
export const ACCESOS = ['local', 'red', 'tailscale', 'internet']
export const conTailscale = (acceso) => acceso === 'tailscale' || acceso === 'internet'

/** La clave con la que el panel administra los dispositivos de una oficina (y lee su estado). */
export const claveAdminDe = (secreto, id) => crypto.createHmac('sha256', secreto).update(`oficina:${id}`).digest('hex')
const PUERTO_INTERNO = 8765

/** «Estudio Cherry» → «estudio-cherry» (para nombres de contenedor, volumen y host de Tailscale). */
export function slug(nombre) {
  const s = String(nombre).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/g, '')
  return s || 'oficina'
}

/** Un id libre a partir del nombre: `ana`, `ana-2`, `ana-3`… */
export function idLibre(nombre, usados) {
  const b = slug(nombre)
  if (!usados.has(b)) return b
  for (let i = 2; ; i++) if (!usados.has(`${b}-${i}`)) return `${b}-${i}`
}

export const nombresDe = (id) => ({
  app: `oficina-${id}`, ts: `oficina-${id}-ts`, red: `oficina-${id}-red`, datos: `oficina-${id}-datos`, estadoTs: `oficina-${id}-ts-estado`,
})

/** Los nombres con los que el servidor de la oficina acepta que se le hable (HQ_HOSTS): su puerto publicado, el nombre del
 *  contenedor (si Tailscale le reenvía con ese Host) y, con Tailscale, el nombre de la máquina en la red de la persona. */
export function hostsDe({ id, puerto, extra = '', dns = '', ip = '' }) {
  const l = [`localhost:${puerto}`, `127.0.0.1:${puerto}`, nombresDe(id).app, `${nombresDe(id).app}:${PUERTO_INTERNO}`]
  if (ip) l.push(`${ip}:${puerto}`)
  if (dns) l.push(dns)
  for (const x of String(extra).split(',')) if (x.trim()) l.push(x.trim().toLowerCase())
  return [...new Set(l)].join(',')
}

/** La zona horaria de la compu donde corre el panel (p. ej. «America/Argentina/Buenos_Aires»). */
export const zonaLocal = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch { return '' } }

/** `docker run` de la oficina. `p`: {id, nombre, puerto, acceso, voz (url o ''), dns, extra, ip, imagen, protegida, claveAdmin, urlPublica, panelUrl, zona}
 *  `zona` (por defecto, la de esta compu) va en TZ: sin ella el contenedor queda en UTC y las horas que ven los agentes (la de
 *  cada mensaje de WhatsApp, «ahora es…», las tareas sin zona) salen corridas respecto de las de la persona. */
export function argsApp(p) {
  const n = nombresDe(p.id)
  const bind = p.acceso === 'red' ? '0.0.0.0' : '127.0.0.1'
  const zona = p.zona ?? zonaLocal()
  const env = {
    HQ_HOSTS: hostsDe(p), ...(zona ? { TZ: zona } : {}), ...(p.voz ? { HQ_VOZ_URL: p.voz } : {}),
    ...(p.protegida ? { HQ_AUTH: '1', HQ_CLAVE_ADMIN: p.claveAdmin, ...(p.urlPublica ? { HQ_URL_PUBLICA: p.urlPublica } : {}) } : {}),
    // para actualizarse desde su propia interfaz se lo pide al panel (con su clave: solo las protegidas)
    ...(p.protegida && p.panelUrl ? { HQ_PANEL_URL: p.panelUrl, HQ_OFICINA_ID: p.id } : {}),
  }
  const etiquetas = {
    'cherry-office': '1', 'cherry-office.rol': 'app', 'cherry-office.id': p.id, 'cherry-office.nombre': p.nombre,
    'cherry-office.puerto': String(p.puerto), 'cherry-office.acceso': p.acceso, 'cherry-office.voz': p.voz ?? '', 'cherry-office.dns': p.dns ?? '',
    'cherry-office.auth': p.protegida ? '1' : '',
  }
  return [
    '--name', n.app, '--restart', 'unless-stopped', '--add-host', 'host.docker.internal:host-gateway', '--network', n.red,
    '-p', `${bind}:${p.puerto}:${PUERTO_INTERNO}`, '-v', `${n.datos}:/datos`,
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ...Object.entries(etiquetas).flatMap(([k, v]) => ['--label', `${k}=${v}`]),
    p.imagen,
  ]
}

/** El archivo que le dice al contenedor de Tailscale que publique la oficina con https (`${TS_CERT_DOMAIN}` lo completa él). */
export function configServe(id, { funnel = false } = {}) {
  return JSON.stringify({
    TCP: { 443: { HTTPS: true } },
    Web: { '${TS_CERT_DOMAIN}:443': { Handlers: { '/': { Proxy: `http://${nombresDe(id).app}:${PUERTO_INTERNO}` } } } },
    ...(funnel ? { AllowFunnel: { '${TS_CERT_DOMAIN}:443': true } } : {}),
  }, null, 2)
}

/** `docker run` del Tailscale de la oficina. Sin `claveAuth`, imprime un link para autorizarlo con la cuenta de la persona. */
export function argsTailscale({ id, nombre, carpetaConfig, claveAuth = '' }) {
  const n = nombresDe(id)
  const env = { TS_HOSTNAME: `oficina-${id}`, TS_STATE_DIR: '/var/lib/tailscale', TS_USERSPACE: 'true', TS_SERVE_CONFIG: '/config/serve.json', ...(claveAuth ? { TS_AUTHKEY: claveAuth } : {}) }
  return [
    '--name', n.ts, '--restart', 'unless-stopped', '--network', n.red, '-v', `${n.estadoTs}:/var/lib/tailscale`, '-v', `${carpetaConfig}:/config:ro`,
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    '--label', 'cherry-office=1', '--label', 'cherry-office.rol=ts', '--label', `cherry-office.id=${id}`, '--label', `cherry-office.nombre=${nombre}`,
    IMAGEN_TAILSCALE,
  ]
}

/** Lo que dice `tailscale status --json` del contenedor: qué falta para que la persona entre por https. */
export function interpretarTailscale(json, registro = '') {
  let s
  try { s = JSON.parse(json) } catch { return { estado: 'iniciando' } }
  if (s.BackendState === 'NeedsLogin') return s.AuthURL ? { estado: 'autorizar', url: s.AuthURL } : { estado: 'iniciando' }
  if (s.BackendState !== 'Running') return { estado: 'iniciando' }
  const dns = typeof s.Self?.DNSName === 'string' ? s.Self.DNSName.replace(/\.$/, '').toLowerCase() : ''
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dns)) return { estado: 'sin-nombre' }
  // conectado, pero el contenedor no pudo publicar: Tailscale deja en el registro el link para habilitar HTTPS en su red
  // con Funnel, además, la red de la persona tiene que permitirlo (otro enlace, otra consola)
  const funnel = /https:\/\/login\.tailscale\.com\/f\/funnel[^\s"'<>]*/.exec(registro)?.[0]
  if (funnel) return { estado: 'falta-funnel', dns, url: funnel }
  const habilitar = /https:\/\/login\.tailscale\.com\/[^\s"'<>]+/.exec(registro)?.[0]
  if (habilitar && /https|serve|cert/i.test(registro)) return { estado: 'falta-https', dns, url: habilitar }
  return { estado: 'listo', dns, direccion: `https://${dns}` }
}

/** Un puerto libre desde `desde`, que no usen otras oficinas ni otro programa. */
export async function puertoLibre(usados, desde = 8765, probar = estaLibre) {
  for (let p = desde; p < desde + 400; p++) if (!usados.has(p) && (await probar(p))) return p
  throw new Error('No encontré un puerto libre.')
}
export const estaLibre = (puerto) => new Promise((resolve) => {
  const s = net.createServer()
  s.once('error', () => resolve(false))
  s.listen(puerto, '0.0.0.0', () => s.close(() => resolve(true)))
})

/** La IP de esta compu en la red local (para el acceso «red»), si hay. */
export function ipLocal(interfaces = os.networkInterfaces()) {
  for (const lista of Object.values(interfaces)) for (const i of lista ?? []) if (i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)) return i.address
  return ''
}

export class Oficinas {
  constructor({ docker, config, imagen, carpetaTs = config.ts, hacerEstado = fetchEstado, ip = ipLocal, puertoLibreFn = puertoLibre, llamar = llamarOficina, panelUrl = '' }) {
    Object.assign(this, { docker, config, imagen, carpetaTs, hacerEstado, ip, puertoLibreFn, llamar, panelUrl })
  }

  claveDe(id) { return claveAdminDe(this.config.secreto(), id) }

  /** Cada oficina con su estado, su acceso y si ya inició sesión en Claude. */
  async listar() {
    const [todos, img] = await Promise.all([this.docker.contenedores(), this.docker.imagenInfo()])
    const apps = todos.filter((c) => c.etiquetas['cherry-office.rol'] === 'app')
    const tss = new Map(todos.filter((c) => c.etiquetas['cherry-office.rol'] === 'ts').map((c) => [c.etiquetas['cherry-office.id'], c]))
    return Promise.all(apps.map(async (c) => {
      const e = c.etiquetas, id = e['cherry-office.id'], puerto = Number(e['cherry-office.puerto'])
      const corriendo = c.estado === 'running'
      const protegida = e['cherry-office.auth'] === '1'
      const sesion = corriendo ? await this.hacerEstado(puerto, protegida ? this.claveDe(id) : '') : null
      const acceso = e['cherry-office.acceso']
      // corre con una imagen anterior a la que está preparada (reiniciar no alcanza: hay que rehacer el contenedor)
      const desactualizada = Boolean(img?.id && c.imagen && c.imagen !== img.id)
      const o = { id, nombre: e['cherry-office.nombre'], puerto, estado: c.estado, acceso, protegida, voz: e['cherry-office.voz'] !== '', sesionClaude: sesion, url: `http://localhost:${puerto}`, desactualizada }
      if (acceso === 'red') { const ip = this.ip(); if (ip) o.urlRed = `http://${ip}:${puerto}` }
      if (conTailscale(acceso)) o.tailscale = await this.estadoTailscale(id, tss.get(id), e['cherry-office.dns'] ?? '')
      return o
    }))
  }

  /** Estado del Tailscale de una oficina; si la persona ya lo autorizó y su nombre cambió, la oficina se rehace con él. */
  async estadoTailscale(id, ts, dnsActual) {
    if (!ts) return { estado: 'sin-contenedor' }
    if (ts.estado !== 'running') return { estado: 'parado' }
    const r = await this.docker.dentro(nombresDe(id).ts, ['tailscale', 'status', '--json'])
    const e = interpretarTailscale(r.codigo === 0 ? r.salida : '', await this.docker.registro(nombresDe(id).ts, 60))
    if ((e.estado === 'listo' || e.estado === 'falta-https' || e.estado === 'falta-funnel') && e.dns && e.dns !== dnsActual) {
      try { await this.rehacerApp(id, e.dns) } catch {}
    }
    return e
  }

  async todas() { return (await this.docker.contenedores()).filter((c) => c.etiquetas['cherry-office.rol'] === 'app') }

  /** Vuelve a crear el contenedor de la app con otro HQ_HOSTS (los datos están en su volumen). */
  async rehacerApp(id, dns) {
    const c = (await this.todas()).find((x) => x.etiquetas['cherry-office.id'] === id)
    if (!c) return
    const e = c.etiquetas
    const protegida = e['cherry-office.auth'] === '1'
    const args = argsApp({ id, nombre: e['cherry-office.nombre'], puerto: Number(e['cherry-office.puerto']), acceso: e['cherry-office.acceso'], voz: e['cherry-office.voz'], dns,
      extra: this.config.get('hostsExtra'), ip: this.ip(), imagen: this.imagen, protegida, panelUrl: this.panelUrl, ...(protegida ? { claveAdmin: this.claveDe(id) } : {}), ...(protegida && dns ? { urlPublica: `https://${dns}` } : {}) })
    await this.docker.quitar(nombresDe(id).app)
    await this.docker.correr(args)
  }

  /** Crea una oficina (protegida). `acceso`: local | red | tailscale | internet. `voz`: usar la voz compartida (si hay un modelo activo). */
  async crear({ nombre, acceso = 'local', voz = false, claveAuth = '', vozUrl = '' }) {
    const nom = String(nombre ?? '').trim()
    if (nom === '' || nom.length > 60) throw new Error('Ponele un nombre a la oficina (hasta 60 letras).')
    if (!ACCESOS.includes(acceso)) throw new Error('Acceso no válido.')
    const existentes = await this.todas()
    const id = idLibre(nom, new Set(existentes.map((c) => c.etiquetas['cherry-office.id'])))
    const puerto = await this.puertoLibreFn(new Set(existentes.map((c) => Number(c.etiquetas['cherry-office.puerto']))))
    const n = nombresDe(id)
    await this.docker.crearRed(n.red)
    try {
      if (conTailscale(acceso)) {
        const dir = path.join(this.carpetaTs, id)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'serve.json'), configServe(id, { funnel: acceso === 'internet' }))
        await this.docker.correr(argsTailscale({ id, nombre: nom, carpetaConfig: dir, claveAuth: claveAuth.trim() }))
      }
      await this.docker.correr(argsApp({ id, nombre: nom, puerto, acceso, voz: voz ? vozUrl : '', dns: '', extra: this.config.get('hostsExtra'), ip: this.ip(), imagen: this.imagen, protegida: true, claveAdmin: this.claveDe(id), panelUrl: this.panelUrl }))
    } catch (e) {
      await this.docker.quitar(n.app); await this.docker.quitar(n.ts); await this.docker.quitarRed(n.red)
      fs.rmSync(path.join(this.carpetaTs, id), { recursive: true, force: true })
      throw e
    }
    return { id, puerto }
  }

  async nombresDeUna(id) {
    const c = (await this.todas()).find((x) => x.etiquetas['cherry-office.id'] === id)
    if (!c) throw new Error('No encuentro esa oficina.')
    return { ...nombresDe(id), acceso: c.etiquetas['cherry-office.acceso'] }
  }

  /** Pasa la oficina a la imagen preparada: rehace su contenedor con lo mismo (volumen, puerto, acceso, voz, clave y nombre en
   *  Tailscale). `docker restart` no sirve para esto: el contenedor sigue con la imagen con la que se creó. */
  async actualizar(id) {
    const c = (await this.todas()).find((x) => x.etiquetas['cherry-office.id'] === id)
    if (!c) throw new Error('No encuentro esa oficina.')
    if (!(await this.docker.imagenInfo())) throw new Error('Falta preparar la imagen de la oficina.')
    await this.rehacerApp(id, c.etiquetas['cherry-office.dns'] ?? '')
  }

  /** Actualiza las que están corriendo con una imagen anterior (las paradas quedan como están: se actualizan desde su tarjeta).
   *  Devuelve los ids. */
  async actualizarTodas() {
    const img = await this.docker.imagenInfo()
    if (!img) throw new Error('Falta preparar la imagen de la oficina.')
    const viejas = (await this.todas()).filter((c) => c.estado === 'running' && c.imagen && c.imagen !== img.id).map((c) => c.etiquetas['cherry-office.id'])
    for (const id of viejas) await this.rehacerApp(id, (await this.todas()).find((x) => x.etiquetas['cherry-office.id'] === id)?.etiquetas['cherry-office.dns'] ?? '')
    return viejas
  }

  async parar(id) { const n = await this.nombresDeUna(id); await this.docker.parar(n.app); if (conTailscale(n.acceso)) await this.docker.parar(n.ts) }
  async arrancar(id) { const n = await this.nombresDeUna(id); if (conTailscale(n.acceso)) await this.docker.arrancar(n.ts); await this.docker.arrancar(n.app) }
  async reiniciar(id) { const n = await this.nombresDeUna(id); if (conTailscale(n.acceso)) await this.docker.reiniciar(n.ts); await this.docker.reiniciar(n.app) }

  /** La oficina protegida de ese id, con su puerto y dirección. Las que se crearon antes de la protección no tienen nada que vincular. */
  async protegida(id) {
    const c = (await this.todas()).find((x) => x.etiquetas['cherry-office.id'] === id)
    if (!c) throw new Error('No encuentro esa oficina.')
    const e = c.etiquetas
    if (e['cherry-office.auth'] !== '1') throw new Error('Esta oficina se creó sin protección: borrala y creala de nuevo para vincular dispositivos.')
    if (c.estado !== 'running') throw new Error('Arrancá la oficina primero.')
    return { puerto: Number(e['cherry-office.puerto']), acceso: e['cherry-office.acceso'], dns: e['cherry-office.dns'] ?? '' }
  }

  /** Un código de un solo uso para vincular un dispositivo. `tipo`: navegador | celular | escritorio | charm. `donde`: aqui (esta compu) | afuera
   *  (la dirección con la que entra la persona). Para el navegador devuelve el enlace completo; para el resto, el código y la dirección. */
  async codigo(id, tipo, donde = 'afuera') {
    if (!['navegador', 'celular', 'escritorio', 'charm'].includes(tipo)) throw new Error('Tipo no válido.')
    const o = await this.protegida(id)
    const base = donde === 'aqui' ? `http://localhost:${o.puerto}`
      : conTailscale(o.acceso) ? (o.dns ? `https://${o.dns}` : '')
      : o.acceso === 'red' ? (this.ip() ? `http://${this.ip()}:${o.puerto}` : '') : `http://localhost:${o.puerto}`
    if (!base) throw new Error('Todavía no tiene dirección: falta conectarla a Tailscale.')
    // la oficina arma el enlace y el QR con la dirección que le decimos (el celular escanea el QR; el navegador abre el enlace)
    const r = await this.llamar(o.puerto, this.claveDe(id), 'POST', '/api/dispositivos/codigo', { tipo, base })
    return { tipo, codigo: r.codigo, expira: r.expira, direccion: base, ...(r.url ? { url: r.url } : tipo === 'navegador' ? { url: base + r.ruta } : {}), ...(r.qr ? { qr: r.qr } : {}) }
  }

  async dispositivos(id) {
    const o = await this.protegida(id)
    return (await this.llamar(o.puerto, this.claveDe(id), 'GET', '/api/dispositivos')).dispositivos
  }

  async renombrar(id, dispositivo, nombre) {
    const o = await this.protegida(id)
    return (await this.llamar(o.puerto, this.claveDe(id), 'PATCH', `/api/dispositivos/${encodeURIComponent(dispositivo)}`, { nombre })).dispositivo
  }

  async revocar(id, dispositivo) {
    const o = await this.protegida(id)
    await this.llamar(o.puerto, this.claveDe(id), 'DELETE', `/api/dispositivos/${encodeURIComponent(dispositivo)}`)
  }

  /** Borra la oficina. Con `datos`, también su volumen (su sesión de Claude, sus oficinas y su historial). */
  async borrar(id, { datos = false } = {}) {
    const n = await this.nombresDeUna(id)
    await this.docker.quitar(n.app)
    await this.docker.quitar(n.ts)
    await this.docker.quitarRed(n.red)
    if (datos) {
      await this.docker.quitarVolumen(n.datos)
      await this.docker.quitarVolumen(n.estadoTs)
      fs.rmSync(path.join(this.carpetaTs, id), { recursive: true, force: true })
    }
  }
}

/** Un pedido del panel a una oficina (siempre por 127.0.0.1, con la clave de administración). */
export async function llamarOficina(puerto, clave, metodo, ruta, cuerpo) {
  const r = await fetch(`http://127.0.0.1:${puerto}${ruta}`, {
    method: metodo, signal: AbortSignal.timeout(5000),
    headers: { Authorization: `Bearer ${clave}`, ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(cuerpo !== undefined ? { body: JSON.stringify(cuerpo) } : {}),
  }).catch(() => { throw new Error('La oficina no responde.') })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `La oficina respondió ${r.status}.`)
  return j
}

/** ¿Ya inició sesión en Claude la oficina de ese puerto? true | false | null (no responde). `clave`: la de administración, si está protegida. */
export async function fetchEstado(puerto, clave = '') {
  try {
    const r = await fetch(`http://127.0.0.1:${puerto}/api/estado`, { signal: AbortSignal.timeout(1500), ...(clave ? { headers: { Authorization: `Bearer ${clave}` } } : {}) })
    const j = await r.json()
    return j.auth === true ? true : j.auth === false ? false : null
  } catch { return null }
}
