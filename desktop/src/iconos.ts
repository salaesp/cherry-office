// Dónde se ve el ícono de la app en Mac (Ajustes › General › «Ícono de Oficina»): en el Dock, en la barra de menú o en
// los dos. Nunca en ninguno: sin Dock ni barra no habría forma de volver a abrir la ventana. Lo guarda la app
// (iconos.json en la compu), como la isla: vale solo en esta compu.
import fs from 'node:fs'
import path from 'node:path'

export type DondeIcono = 'ambos' | 'barra' | 'dock'
export const DONDE_ICONO: DondeIcono = 'ambos'

export function leerDondeIcono(x: unknown): DondeIcono {
  const o = x && typeof x === 'object' ? (x as Record<string, unknown>).donde : undefined
  return o === 'barra' || o === 'dock' || o === 'ambos' ? o : DONDE_ICONO
}

export const conDock = (d: DondeIcono) => d !== 'barra'
export const conBarra = (d: DondeIcono) => d !== 'dock'

const archivo = (carpeta: string) => path.join(carpeta, 'iconos.json')

export function cargarDondeIcono(carpeta: string): DondeIcono {
  try { return leerDondeIcono(JSON.parse(fs.readFileSync(archivo(carpeta), 'utf8'))) } catch { return DONDE_ICONO }
}

export function guardarDondeIcono(carpeta: string, d: DondeIcono) {
  try { fs.writeFileSync(archivo(carpeta), JSON.stringify({ donde: d })) } catch {}
}
