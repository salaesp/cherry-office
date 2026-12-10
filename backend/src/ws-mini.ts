// Un WebSocket del lado del servidor, lo justo (RFC 6455) y sin dependencias: lo usa el puente de voz del charm
// (voz-gemini-puente.ts), que manda y recibe audio en vivo. Mensajes de texto y binarios, ping/pong y cierre. Los fragmentos se
// juntan; un mensaje de más de `maxMensaje` corta la conexión. Del lado del cliente alcanza el WebSocket que trae Node.
import crypto from 'node:crypto'
import type http from 'node:http'
import type { Duplex } from 'node:stream'

/** Una conexión abierta: lo que llega (`alTexto`, `alBinario`, `alCerrar`) y lo que se manda. */
export interface ConexionWS {
  enviarTexto(t: string): void
  enviarBinario(b: Buffer): void
  cerrar(codigo?: number, motivo?: string): void
  alTexto?: (t: string) => void
  alBinario?: (b: Buffer) => void
  alCerrar?: (codigo: number, motivo: string) => void
  /** Bytes esperando salir: si crece mucho, el otro lado no da abasto. */
  readonly pendiente: number
}

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

/** ¿Es un pedido de WebSocket bien formado? */
export function esPedidoWS(req: http.IncomingMessage): boolean {
  return String(req.headers.upgrade ?? '').toLowerCase() === 'websocket' && req.method === 'GET'
    && /^[A-Za-z0-9+/]{22}==$/.test(String(req.headers['sec-websocket-key'] ?? '')) && req.headers['sec-websocket-version'] === '13'
}

/** Rechaza un pedido de WebSocket con una respuesta HTTP común. */
export function rechazarWS(socket: Duplex, status: number, error: string) {
  const cuerpo = JSON.stringify({ error })
  const frases: Record<number, string> = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 429: 'Too Many Requests', 503: 'Service Unavailable' }
  try {
    socket.end(`HTTP/1.1 ${status} ${frases[status] ?? 'Error'}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(cuerpo)}\r\nConnection: close\r\n\r\n${cuerpo}`)
  } catch { socket.destroy() }
}

/** Acepta el WebSocket (ya validado con `esPedidoWS`) y devuelve la conexión. */
export function aceptarWS(req: http.IncomingMessage, socket: Duplex, cabeza: Buffer, maxMensaje = 1024 * 1024): ConexionWS {
  const aceptar = crypto.createHash('sha1').update(String(req.headers['sec-websocket-key']) + GUID).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${aceptar}\r\n\r\n`)
  ;(socket as { setNoDelay?: (v: boolean) => void }).setNoDelay?.(true)
  let buf: Buffer = cabeza.length ? Buffer.from(cabeza) : Buffer.alloc(0)
  let partes: Buffer[] = [], tipoParte = 0, largoPartes = 0
  let cerrada = false, avisado = false

  const marco = (op: number, datos: Buffer) => {
    const n = datos.length
    const cab = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : (() => {
      const c = Buffer.alloc(10); c[0] = 0x80 | op; c[1] = 127; c.writeBigUInt64BE(BigInt(n), 2); return c
    })()
    return Buffer.concat([cab, datos])
  }
  const escribir = (op: number, datos: Buffer) => { if (!cerrada && socket.writable) socket.write(marco(op, datos)) }
  const terminar = (codigo: number, motivo: string) => {
    if (avisado) return
    avisado = true
    cerrada = true
    try { con.alCerrar?.(codigo, motivo) } catch { /* el que escucha no puede tumbar la conexión */ }
  }
  const cerrar = (codigo = 1000, motivo = '') => {
    if (cerrada) return
    const m = Buffer.from(motivo.slice(0, 120), 'utf8')
    const d = Buffer.alloc(2 + m.length); d.writeUInt16BE(codigo, 0); m.copy(d, 2)
    try { socket.write(marco(0x8, d)) } catch { /* ya cerrado */ }
    cerrada = true
    socket.end()
    setTimeout(() => socket.destroy(), 2000).unref()
    terminar(codigo, motivo)
  }

  const procesar = () => {
    while (buf.length >= 2) {
      const fin = (buf[0]! & 0x80) !== 0, op = buf[0]! & 0x0f
      const enmascarado = (buf[1]! & 0x80) !== 0
      let largo = buf[1]! & 0x7f, i = 2
      if (largo === 126) { if (buf.length < 4) return; largo = buf.readUInt16BE(2); i = 4 }
      else if (largo === 127) { if (buf.length < 10) return; const l = buf.readBigUInt64BE(2); if (l > BigInt(maxMensaje)) { cerrar(1009, 'mensaje muy grande'); return } largo = Number(l); i = 10 }
      // del cliente, todo marco viene enmascarado (RFC 6455 5.1)
      if (!enmascarado) { cerrar(1002, 'marco sin máscara'); return }
      if (largo > maxMensaje) { cerrar(1009, 'mensaje muy grande'); return }
      if (buf.length < i + 4 + largo) return
      const mascara = buf.subarray(i, i + 4)
      const datos = Buffer.from(buf.subarray(i + 4, i + 4 + largo))
      for (let k = 0; k < datos.length; k++) datos[k]! ^= mascara[k & 3]!
      buf = buf.subarray(i + 4 + largo)
      if (op === 0x8) {
        const codigo = datos.length >= 2 ? datos.readUInt16BE(0) : 1005
        if (!cerrada) { try { socket.write(marco(0x8, datos.subarray(0, 2))) } catch { /* nada */ } cerrada = true; socket.end() }
        terminar(codigo, datos.subarray(2).toString('utf8'))
        return
      }
      if (op === 0x9) { escribir(0xa, datos); continue }
      if (op === 0xa) continue
      if (op === 0x1 || op === 0x2) { partes = [datos]; tipoParte = op; largoPartes = datos.length }
      else if (op === 0x0 && tipoParte) { partes.push(datos); largoPartes += datos.length }
      else { cerrar(1002, 'marco inesperado'); return }
      if (largoPartes > maxMensaje) { cerrar(1009, 'mensaje muy grande'); return }
      if (!fin) continue
      const todo = partes.length === 1 ? partes[0]! : Buffer.concat(partes)
      const tipo = tipoParte
      partes = []; tipoParte = 0; largoPartes = 0
      try {
        if (tipo === 0x1) con.alTexto?.(todo.toString('utf8'))
        else con.alBinario?.(todo)
      } catch { cerrar(1011, 'error interno'); return }
    }
  }

  const con: ConexionWS = {
    enviarTexto: (t) => escribir(0x1, Buffer.from(t, 'utf8')),
    enviarBinario: (b) => escribir(0x2, b),
    cerrar,
    get pendiente() { return (socket as { writableLength?: number }).writableLength ?? 0 },
  }
  socket.on('data', (d: Buffer) => { buf = buf.length ? Buffer.concat([buf, d]) : d; procesar() })
  socket.on('close', () => terminar(1006, ''))
  socket.on('error', () => { socket.destroy() })
  // lo que llegó pegado al pedido se procesa cuando el que abrió ya puso sus `al…`
  if (buf.length) setImmediate(procesar)
  return con
}
