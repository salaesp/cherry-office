// Puente entre la oficina (la página) y la app: el front ya habla con `window.webkit.messageHandlers.hq.postMessage`
// (lo que daba WKWebView en la app Swift), así que se expone ese mismo objeto. Cada mensaje devuelve una Promise.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('webkit', {
  messageHandlers: {
    hq: { postMessage: (mensaje: unknown) => ipcRenderer.invoke('hq', mensaje) },
  },
})

// Para que el front sepa en qué sistema corre (textos como «Mostrar en Finder» / «en el Explorador») y si la oficina es
// remota (main.ts lo pasa como argumento: la oficina está en otra máquina, docs/plan-oficina-remota.md).
const url = process.argv.find((a) => a.startsWith('--oficina-url='))?.slice('--oficina-url='.length)
contextBridge.exposeInMainWorld('oficinaApp', { plataforma: process.platform, remoto: process.argv.includes('--oficina-remoto'), ...(url ? { url } : {}) })
