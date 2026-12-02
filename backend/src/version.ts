// Versión de la API entre el front y el backend. La app de escritorio conectada a una oficina remota
// (docs/plan-oficina-remota.md) trae su propio front, así que compara este número con el de la oficina y avisa si no
// coinciden. Subilo cuando un cambio en `/api/*` rompa a un front que no lo conoce (sacar o renombrar un campo o una ruta,
// cambiar el formato de un cuerpo); agregar campos o rutas nuevas no hace falta.
import fs from 'node:fs'
import path from 'node:path'

export const VERSION_API = 1

/** La versión de las releases (`desktop/package.json`) para el servidor web y Docker, que no la saben de otro lado. */
export function versionDelRepo(repo: string): string | undefined {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(repo, 'desktop/package.json'), 'utf8')).version
    return typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v) ? v : undefined
  } catch {
    return undefined
  }
}
