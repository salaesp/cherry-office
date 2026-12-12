// Qué va a la memoria de la oficina y qué no: un solo criterio para todos los que proponen, anotan o limpian (el lector de
// las charlas y el de WhatsApp en aprendizajes-charla.ts, la secretaría con `memoria_para_oficina`, `anotar` de los
// agentes y la limpieza del bibliotecario en memoria.ts). Antes cada uno tenía su copia y se fueron desparejando.
//
// La división:
// - Memoria: datos del mundo que cualquiera de la oficina necesita (personas, clientes, proveedores, precios, fechas,
//   decisiones, acuerdos).
// - Skill del agente: cómo hace un agente su trabajo (pasos, formatos, criterios, cómo carga algo en una herramienta). El
//   lector de charlas lo detecta y redacta la propuesta de skill (rutas-skills.ts, `proponerDesdeLector`).
// - Nada: cómo funciona una herramienta sola, cómo está armada la oficina, lo puntual, lo consultable, lo de color.

export const CriterioMemoria = {
  /** Lo que sí va (para completar «La memoria guarda …»). */
  va: 'datos del mundo que cualquiera de la oficina necesita para decidir o hacer algo más adelante: preferencias y datos de personas, clientes y proveedores; precios y condiciones vigentes; fechas por venir; decisiones tomadas; acuerdos con alguien',

  /** Lo que no va, una línea por caso (cada prompt las arma como lista). */
  noVa: [
    'Cómo hace su trabajo un agente: pasos, formatos, criterios, cómo carga algo en una herramienta, a quién le pasa qué. Eso es una skill de ese agente, no memoria.',
    'Cómo funciona una herramienta o un conector por sí solo (Gastienzos, el calendario, las tareas, el mail): un gasto compartido ya se divide solo, un evento ya lleva su hora. Lo sabe la herramienta.',
    'Cómo está armada la propia oficina, que ya se ve en ella: sus tareas programadas, las skills, los agentes, los conectores, en qué máquina o dispositivo corre, qué se cambió en la app.',
    'Lo que pasó una vez y ya quedó registrado en otro lado: un gasto, una compra, un pago, un envío, un mensaje que se pasó a otro agente.',
    'Lo que salió de una consulta y se puede volver a consultar (cuántos repositorios, mails o archivos hay, qué devolvió una búsqueda, una lista sacada de una página o una API): envejece y no se decide nada con eso.',
    'Datos curiosos o de color que nadie usaría para hacer algo.',
  ],

  /** De un caso puntual a lo que vale siempre: qué sí se rescata. */
  regla: 'Si de un caso puntual se desprende algo que vale siempre y que nadie podría deducir del registro ni de la herramienta (cómo prefiere algo una persona, un acuerdo con un proveedor), eso sí va, sin el caso: «a Martín los presupuestos se le mandan por mail, nunca por WhatsApp».',

  /** Las líneas de «no va» como lista de markdown con un prefijo («NO: »). */
  lista(prefijo = 'NO: '): string {
    return CriterioMemoria.noVa.map((l) => `- ${prefijo}${l}`).join('\n')
  },

  /** Versión corta para la descripción de una herramienta (una sola línea). */
  corto: 'No va: cómo hacés tu trabajo (pasos, formatos, cómo cargás algo en una herramienta: eso es una skill), cómo funciona una herramienta sola, cómo está armada la oficina, lo que pasó una vez y ya quedó registrado (un gasto, un pago), lo que se puede volver a consultar, ni datos de color.',

  /** Las sugerencias que la persona descartó, como ejemplos de lo que no hay que proponer (vacío si no hay). */
  descartes(hechos: string[]): string {
    if (hechos.length === 0) return ''
    return `\nLa persona ya descartó estas sugerencias por no servir (son ejemplos de lo que no va: no propongas nada parecido, ni con otras palabras):\n${hechos.map((h) => `- ${h}`).join('\n')}\n`
  },
}
