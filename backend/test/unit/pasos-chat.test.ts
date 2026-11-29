// Los pasos de la charla que van al front: las notas internas del agente no aparecen como archivo para la persona.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { pasoJSON } from '../../src/rutas-chat.js'

test('pasoJSON: las notas del agente no van como archivo (ni como «de afuera»); los entregables sí', () => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-pasos-'))
  try {
    expect(pasoJSON({ t: 'archivo', ruta: path.join(carpeta, 'conocimiento', 'agentes', 'clara.md') }, carpeta)).toBeUndefined()
    expect(pasoJSON({ t: 'archivo', ruta: path.join(carpeta, '.claude', 'agents', 'clara.md') }, carpeta)).toBeUndefined()
    expect(pasoJSON({ t: 'archivo', ruta: path.join(carpeta, 'archivos', 'entregables', 'clara', 'informe.md') }, carpeta))
      .toEqual({ t: 'archivo', rel: 'archivos/entregables/clara/informe.md', nombre: 'informe.md' })
    const afuera = path.join(os.tmpdir(), 'otra-cosa.md')
    expect(pasoJSON({ t: 'archivo', ruta: afuera }, carpeta)).toEqual({ t: 'archivo', nombre: 'otra-cosa.md', ruta: afuera })
    expect(pasoJSON({ t: 'herramienta', nombre: 'Edit', objetivo: 'conocimiento/agentes/clara.md' }, carpeta))
      .toEqual({ t: 'herramienta', nombre: 'Edit', objetivo: 'conocimiento/agentes/clara.md' })
  } finally {
    fs.rmSync(carpeta, { recursive: true, force: true })
  }
})
