// Lo que la carcasa le da al módulo de secretos del backend (backend/src/secretos.ts): una clave para cifrar los tokens en
// disco, guardada con el llavero del sistema (safeStorage: Llavero en Mac, DPAPI en Windows). Es otra clave que la de
// WhatsApp. Si el sistema no ofrece cifrado, no hay clave y los secretos quedan en claro (Ajustes › Secretos lo avisa).
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { safeStorage } from 'electron'
import type { HostSecretos } from '../../backend/src/secretos.js'

export function hostSecretos(datosDir: string): HostSecretos {
  let clave: string | undefined
  return {
    clave: () => {
      if (clave) return clave
      try {
        if (!safeStorage.isEncryptionAvailable()) return undefined
        const f = path.join(datosDir, 'secretos-clave.bin')
        if (fs.existsSync(f)) {
          clave = safeStorage.decryptString(fs.readFileSync(f))
        } else {
          clave = randomBytes(32).toString('hex')
          fs.mkdirSync(datosDir, { recursive: true })
          fs.writeFileSync(f, safeStorage.encryptString(clave), { mode: 0o600 })
        }
        return /^[0-9a-f]{64}$/.test(clave) ? clave : (clave = undefined)
      } catch {
        return undefined
      }
    },
  }
}
