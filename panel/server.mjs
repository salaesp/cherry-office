#!/usr/bin/env node
// Panel de oficinas en Docker: crea oficinas, baja y comparte el modelo de voz, y muestra qué le falta a cada una.
//   node panel/server.mjs            → http://localhost:8800   (PANEL_PORT cambia el puerto)
// Corre nativo en la compu (no en Docker): así el modelo de voz usa su GPU y Docker se maneja con el comando `docker`.
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Config } from './lib/config.mjs'
import { Docker } from './lib/docker.mjs'
import { crearManejador } from './lib/http.mjs'
import { Panel } from './lib/panel.mjs'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const puerto = Number(process.env.PANEL_PORT) > 0 ? Number(process.env.PANEL_PORT) : 8800
const config = new Config()
const panel = new Panel({ config, docker: new Docker(), repo: path.resolve(aqui, '..') })
const manejar = crearManejador({ panel, puerto, raizUI: path.join(aqui, 'ui') })

const servidor = http.createServer(async (req, res) => {
  const partes = []
  let tam = 0
  req.on('data', (c) => { tam += c.length; if (tam <= 64 * 1024) partes.push(c) })
  req.on('end', async () => {
    const r = tam > 64 * 1024 ? { status: 413, tipo: 'application/json', cuerpo: Buffer.from('{"error":"muy grande"}') }
      : await manejar(req.method ?? 'GET', req.url ?? '/', req.headers, Buffer.concat(partes)).catch(() => ({ status: 500, tipo: 'application/json', cuerpo: Buffer.from('{"error":"error interno"}') }))
    res.writeHead(r.status, { 'Content-Type': r.tipo, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    res.end(r.cuerpo)
  })
})
servidor.listen(puerto, '127.0.0.1', () => {
  console.log(`Panel de oficinas en http://localhost:${puerto}  ·  datos: ${config.carpeta}  ·  Ctrl+C para salir`)
  void panel.arrancar()
})
servidor.on('error', (e) => { console.error(`No pude escuchar en el puerto ${puerto}: ${e.message}`); process.exit(1) })

let saliendo = false
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { if (saliendo) return; saliendo = true; servidor.close(); await panel.cerrar(); process.exit(0) })
