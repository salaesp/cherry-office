// Las charlas y los proyectos (docs/plan-proyectos.md, «Las charlas y los proyectos»): cada charla sabe qué proyectos tiene
// la oficina (una sección corta en sus instrucciones, con delegar.ts como gancho).
import { delegacionesDe } from './delegar.js'
import { instruccionesProyectos, proyectosDe } from './proyectos.js'
import { registrarModulo, type Servicios } from './servicios.js'

export function instalar(s: Servicios) {
  const d = delegacionesDe(s)
  const g = proyectosDe(s)
  if (!d || !g) return
  d.extras.push((o, a) => {
    const carpeta = s.oficinas.activa()?.carpeta
    if (!carpeta) return undefined
    try { return instruccionesProyectos(g, carpeta, o, a) } catch { return undefined }
  })
}

registrarModulo('charla-proyectos', 82, instalar)
