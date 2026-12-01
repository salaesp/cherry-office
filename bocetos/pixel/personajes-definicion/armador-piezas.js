/* Arma personajes superponiendo las piezas de piezas-tanda1.js y les cambia los colores por material.
   ArmadorPiezas.componer(spec) devuelve un canvas de 32x80 (1 letra = 1 pixel).
   spec = { pose: 'parado-frente', cuerpo: 'mujer', pelo: 'cola', arriba: 'remera', abajo: 'jean', calzado: 'zapatillas',
            acc: ['campera-atada'], colores: { piel, pelo, ojos, arriba, arriba2, abajo, calzado, suela, accesorio } } */
(function (root) {
  'use strict';
  const P = root.PIEZAS;
  const hex = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const toHex = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  function hsl(h) {
    let [r, g, b] = hex(h).map(v => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let H = 0, s = 0;
    if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); H = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; H *= 60; }
    return [H, s, l];
  }
  function deHsl(h, s, l) {
    h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return toHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
  }
  // material de cada letra
  const MAT = {}; Object.entries(P.materiales).forEach(([m, letras]) => { for (const ch of letras) MAT[ch] = m; });
  // tono de referencia de cada rampa: el más saturado de los claros (el "color" de la prenda)
  const REF = {};
  Object.entries(P.materiales).forEach(([m, letras]) => {
    const tonos = [...letras].map(ch => P.paleta[ch]);
    const i = Math.min(tonos.length - 1, Math.floor(tonos.length * .7));
    REF[m] = tonos[i];
  });
  // nueva paleta: cada tono conserva su distancia (en tono, saturación y luz) respecto del color de referencia
  const cache = {};
  function paleta(colores) {
    const clave = JSON.stringify(colores || {}); if (cache[clave]) return cache[clave];
    const out = Object.assign({}, P.paleta);
    Object.entries(colores || {}).forEach(([m, nuevo]) => {
      if (!nuevo || !P.materiales[m]) return;
      const [rh, rs, rl] = hsl(REF[m]), [nh, ns, nl] = hsl(nuevo);
      for (const ch of P.materiales[m]) {
        const [h, s, l] = hsl(P.paleta[ch]);
        const gris = ns < .06;
        out[ch] = deHsl(nh + (h - rh) * .6, gris ? ns + Math.max(0, s - rs) * .2 : ns * (rs > .05 ? s / rs : 1), nl + (l - rl) * (nl > .8 || nl < .2 ? .75 : 1));
      }
    });
    return (cache[clave] = out);
  }
  function pieza(nombre) { return P.piezas[nombre] || null; }
  function capas(spec) {
    const pose = spec.pose || 'parado-frente', cu = spec.cuerpo || 'mujer', lista = [];
    const elegir = { pelo: spec.pelo, cuerpo: cu, arriba: spec.arriba, abajo: spec.abajo, calzado: spec.calzado };
    for (const c of P.capas) {
      const tipo = c.split('/')[0];
      if (tipo === 'accesorio') { const a = c.split('/')[1]; if ((spec.acc || []).includes(a)) lista.push(pose + '/' + c); continue; }
      const v = elegir[tipo]; if (c.includes('*') && !v) continue;
      const base = pose + '/' + c.replace('*', v);
      if (pieza(base)) lista.push(base); else if (pieza(base + '/' + cu)) lista.push(base + '/' + cu);
    }
    return lista;
  }
  function componer(spec) {
    const W = P.lienzo.ancho, H = P.lienzo.alto, pal = paleta(spec.colores), c = document.createElement('canvas');
    c.width = W; c.height = H; const g = c.getContext('2d');
    for (const nombre of capas(spec)) {
      const filas = pieza(nombre);
      filas.forEach((fila, y) => { for (let x = 0; x < fila.length; x++) { const ch = fila[x]; if (ch === '.') continue; g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1); } });
    }
    return c;
  }
  root.ArmadorPiezas = { componer, capas, paleta, apoyo: P.lienzo.apoyo };
})(typeof window !== 'undefined' ? window : globalThis);
