/* Elenco para el boceto en estilo "pixel a mano". */
window.BASE2 = { piel: '#f0c09a', pelo: { t: 'cola', c: '#9a6038' }, ojos: '#2f7a6a', arriba: { t: 'remera', c: '#f2b830' }, abajo: { t: 'jean', c: '#a8c4e0' }, calzado: { t: 'zapatillas', c: '#b07a40', c2: '#f2efe6', s: '#e8c24a' }, acc: ['reloj'] };
window.VARIANTES2 = [
  { nombre: 'Remera y jean', d: {} },
  { nombre: 'Pelo suelto', d: { pelo: { t: 'suelto', c: '#9a6038' } } },
  { nombre: 'Camisa abierta', d: { arriba: { t: 'abierta', c: '#f2b830', in: '#f2efe6' }, abajo: { t: 'calza', c: '#3a3838' }, calzado: { t: 'urbanas', c: '#3a3430' } } },
  { nombre: 'Top y campera atada', d: { arriba: { t: 'crop', c: '#f2efe6' }, abajo: { t: 'calza', c: '#3a3838' }, acc: ['atada'], atadaCol: '#3e5a3e' } },
  { nombre: 'Buzo y rodete', d: { pelo: { t: 'rodete', c: '#9a6038' }, arriba: { t: 'buzo', c: '#7a9a6a' }, abajo: { t: 'jogging', c: '#3d4262' } } },
  { nombre: 'Para la oficina', d: { pelo: { t: 'bob', c: '#9a6038' }, arriba: { t: 'saco', c: '#4a4a58', in: '#f2efe6' }, abajo: { t: 'pollera', c: '#4a4a58' }, calzado: { t: 'zapatos', c: '#2a2426' }, medias: 0, acc: ['aros', 'lentes'] } },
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
