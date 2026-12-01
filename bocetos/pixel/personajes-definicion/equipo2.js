/* Elenco para el boceto en estilo "pixel a mano". */
// BASE2: la chica grande de la referencia (camisa amarilla abierta sobre top blanco, calza negra, urbanas oscuras).
window.BASE2 = { piel: '#f0c09a', pelo: { t: 'cola', c: '#965f3e' }, ojos: '#3c4a2c', arriba: { t: 'abierta', c: '#f8c848', in: '#ecebe4' }, abajo: { t: 'calza', c: '#42403f' }, calzado: { t: 'urbanas', c: '#4a3226', s: '#efe4c8' }, acc: ['reloj'] };
// VARIANTES2: las seis de la referencia, en el mismo orden.
const _rem = { arriba: { t: 'remera', c: '#f8c848' }, abajo: { t: 'jean', c: '#a8c4e0' }, calzado: { t: 'zapatillas', c: '#a0683c', c2: '#f2efe6', s: '#f2efe6' } };
window.VARIANTES2 = [
  { nombre: 'Pelo suelto', d: Object.assign({ pelo: { t: 'suelto', c: '#965f3e' } }, _rem) },
  { nombre: 'Suelto y reloj', d: Object.assign({ pelo: { t: 'suelto', c: '#965f3e' } }, _rem, { acc: ['reloj'] }) },
  { nombre: 'Suelto y pulsera', d: Object.assign({ pelo: { t: 'suelto', c: '#965f3e' } }, _rem, { acc: ['pulsera'], accCol: '#e8b23a' }) },
  { nombre: 'Remera y jean', d: Object.assign({}, _rem, { acc: ['reloj'] }) },
  { nombre: 'Camisa abierta', d: Object.assign({}, _rem, { arriba: { t: 'abierta', c: '#f8c848', in: '#ecebe4' }, calzado: { t: 'zapatillas', c: '#c8d4e0', s: '#f2efe6' }, acc: ['reloj'] }) },
  { nombre: 'Campera atada', d: { arriba: { t: 'remera', c: '#ecebe4' }, abajo: { t: 'calza', c: '#3a3838' }, calzado: { t: 'zapatillas', c: '#a0683c', s: '#f0c040' }, acc: ['atada'], atadaCol: '#33503e' } },
];
window.ELENCO2 = [
  { nombre: 'Martina', piel: '#f0c09a', pelo: { t: 'cola', c: '#9a6038' }, ojos: '#2f7a6a', arriba: { t: 'abierta', c: '#f2b830', in: '#f2efe6' }, abajo: { t: 'jean', c: '#a8c4e0' }, calzado: { t: 'zapatillas', c: '#b07a40', s: '#e8c24a' }, acc: ['reloj'] },
  { nombre: 'Tomás', piel: '#8a5a3c', pelo: { t: 'rulos', c: '#3a2a26' }, ojos: '#1e1414', cuerpo: { tipo: 'masc' }, arriba: { t: 'buzo', c: '#e07a3a' }, abajo: { t: 'jogging', c: '#3d4262' }, calzado: { t: 'zapatillas', c: '#d23a33' }, acc: ['barba', 'auriculares'], accCol: '#4fb176' },
  { nombre: 'Lucía', piel: '#ffe1c4', pelo: { t: 'rodete', c: '#2e2a3a' }, ojos: '#3a3020', arriba: { t: 'camisa', c: '#9cc3e8' }, abajo: { t: 'pollera', c: '#2c3f78' }, calzado: { t: 'zapatos', c: '#2a2426' }, acc: ['lentes', 'aros'], cuerpo: { alto: -1 } },
  { nombre: 'Ramiro', piel: '#e0a77f', pelo: { t: 'corto', c: '#4a3020' }, ojos: '#3a2a1a', cuerpo: { tipo: 'masc', ancho: 1 }, arriba: { t: 'saco', c: '#3a3f4a', in: '#f2efe6', corbata: '#c8a53a' }, abajo: { t: 'pantalon', c: '#3a3f4a' }, calzado: { t: 'zapatos', c: '#4a2a1a' }, acc: ['bigote', 'reloj'] },
  { nombre: 'Sofía', piel: '#6a4430', pelo: { t: 'afro', c: '#2a2020' }, ojos: '#1e1414', arriba: { t: 'rayada', c: '#2c3f78', c2: '#f2efe6' }, abajo: { t: 'short', c: '#e2a33a' }, calzado: { t: 'zapatillas', c: '#f2efe6', s: '#d8d4cc' }, medias: 1, acc: ['aros'] },
  { nombre: 'Nico', piel: '#c08a5f', pelo: { t: 'jopo', c: '#2e2a2a' }, ojos: '#2a1e1a', cuerpo: { tipo: 'masc', alto: 1 }, arriba: { t: 'campera', c: '#2a2a30', in: '#d8453a' }, abajo: { t: 'cargo', c: '#6b6a4a' }, calzado: { t: 'botas', c: '#3a2a22' }, acc: ['mochila'], mochilaCol: '#7a6aa0' },
  { nombre: 'Ana', piel: '#f7d2a8', pelo: { t: 'trenza', c: '#e0b860' }, ojos: '#3a6aa0', arriba: { t: 'sweater', c: '#c8453a' }, abajo: { t: 'jean', c: '#4a6a9a' }, calzado: { t: 'botas', c: '#7a4a30' }, acc: ['bufanda'], accCol: '#f2d070' },
  { nombre: 'Héctor', piel: '#e8b896', pelo: { t: 'pelado', c: '#cfc6bb' }, ojos: '#3a3a3a', cuerpo: { tipo: 'masc', ancho: 2 }, arriba: { t: 'chomba', c: '#4a7a5a' }, abajo: { t: 'pantalon', c: '#8a7a5a' }, calzado: { t: 'zapatos', c: '#5a3422' }, acc: ['lentes', 'barba', 'cinto'] },
];
