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
  /* ---------- movimientos ----------
     Se arman con las mismas piezas: cada capa se corre fila por fila. Las piernas se separan en izquierda y derecha
     (por el hueco entre las dos) y se inclinan desde la rodilla para arriba fija; los brazos se balancean desde el hombro
     y el cuerpo de arriba sube y baja 1 pixel con el paso. La figura mira a la izquierda: adelante es x negativo. */
  const PIERNA0 = 49, PIE = 76, HOMBRO = 23, MANO = 48;
  const corte = (() => {   // columna que separa la pierna izquierda de la derecha, fila por fila
    const filas = P.piezas['parado-frente/cuerpo/mujer/piernas'] || [], c = []; let prev = 16.5;
    for (let y = 0; y < P.lienzo.alto; y++) {
      const f = filas[y] || ''; let m = -1, best = -1;
      if (y >= PIERNA0) { const runs = []; let x = 0; while (x < f.length) { if (f[x] === '.') { const i0 = x; while (x < f.length && f[x] === '.') x++; runs.push([i0, x - 1]); } else x++; }
        runs.forEach(([i0, i1]) => { if (i0 > 8 && i1 < 26 && i1 - i0 >= best) { best = i1 - i0; m = (i0 + i1) / 2; } }); }
      if (m > 0) prev = m; c[y] = prev;
    }
    return c;
  })();
  const grupoDe = nombre => /\/piernas$|\/abajo\/|\/calzado\//.test(nombre) ? 'piernas' : /brazo-cercano|manga-cercana/.test(nombre) ? 'brazoC' : /brazo-lejano|manga-lejana/.test(nombre) ? 'brazoL' : /\/sombra$/.test(nombre) ? 'sombra' : 'arriba';
  // devuelve una función (x, y, grupo) -> [x, y] para el cuadro pedido
  function movimiento(estado, t) {
    t = t | 0;
    if (estado === 'caminar') {
      /* ciclo de 6 cuadros con dos piernas articuladas (muslo desde la cadera, canilla desde la rodilla).
         Valores por cuadro: [inclinación del muslo, inclinación de la canilla, cuánto se levanta el pie], en pixeles
         por fila; negativo = hacia adelante (la figura mira a la izquierda). La otra pierna va medio ciclo corrida. */
      const CICLO = [
        [-.30, -.32, 0],   // apoyo: pierna adelante, estirada
        [-.12, -.12, 0],   // baja el cuerpo, la pierna empieza a quedar debajo
        [ .10,  .10, 0],   // sostiene el peso
        [ .28,  .38, 0],   // queda atrás, empuja con la punta
        [ .12,  .70, 3],   // se despega: rodilla doblada, pie atrás y arriba
        [-.18,  .30, 3],   // pasa por debajo: rodilla adelante, pie todavía arriba
      ];
      const f = ((t % 6) + 6) % 6, A = CICLO[f], B = CICLO[(f + 3) % 6];
      const bob = [0, 1, -1, 0, 1, -1][f];
      const CAD = 46, ROD = 60, TOB = 72;
      const pierna = (x, y, L) => {
        if (y < CAD) return [x, y];
        if (y < ROD) return [x + Math.round((y - CAD) * L[0]), y];
        const xr = (ROD - CAD) * L[0];
        if (y < TOB) { const k = (y - ROD) / (TOB - ROD); return [x + Math.round(xr + (y - ROD) * L[1]), y - Math.round(L[2] * k)]; }
        return [x + Math.round(xr + (TOB - ROD) * L[1]), y - L[2]];
      };
      return (x, y, gr) => {
        if (gr === 'sombra') return [x, y];
        if (gr === 'arriba') return [x, y + bob];
        if (gr === 'brazoC' || gr === 'brazoL') {
          // el brazo va al revés que la pierna del mismo lado: el cercano (derecha) sigue a la pierna izquierda
          const L = gr === 'brazoC' ? B : A, k = Math.max(0, Math.min(1, (y - HOMBRO) / (MANO - HOMBRO)));
          return [x + Math.round(L[0] * 9 * k), y + bob];
        }
        if (y < PIERNA0) return [x, y];
        return pierna(x, y, x > corte[y] ? A : B);   // derecha = pierna cercana = A
      };
    }
    if (estado === 'hablar') {
      const p = Math.floor(t / 3) % 4, d = [0, 1, 2, 1][p];
      return (x, y, gr) => gr === 'brazoC' && y > 34 ? [x - Math.round(d * (y - 34) / 14), y - Math.round(d * 1.5 * (y - 34) / 14)] : [x, y];
    }
    // quieto: respira (la cabeza y los hombros bajan 1 pixel cada tanto)
    const r = Math.floor(t / 6) % 2;
    return (x, y, gr) => (gr === 'arriba' || gr === 'brazoC' || gr === 'brazoL') && y < 24 ? [x, y + r * 0] : [x, y];
  }
  function componer(spec, estado, t) {
    const W = P.lienzo.ancho, H = P.lienzo.alto, pal = paleta(spec.colores), c = document.createElement('canvas');
    c.width = W; c.height = H; const g = c.getContext('2d'), mov = movimiento(estado, t);
    for (const nombre of capas(spec)) {
      const filas = pieza(nombre), gr = grupoDe(nombre);
      filas.forEach((fila, y) => { for (let x = 0; x < fila.length; x++) { const ch = fila[x]; if (ch === '.') continue; const [nx, ny] = mov(x, y, gr); g.fillStyle = pal[ch]; g.fillRect(nx, ny, 1, 1); } });
    }
    return c;
  }
  /* con la tanda 2: el propio PIEZAS.armar elige las piezas de cada pose y cuadro; acá solo se pintan con la paleta */
  function cuadro(spec, pose, n) {
    const filas = P.armar ? P.armar({ pose: pose || 'parado-frente', cuadro: n || 1, cuerpo: spec.cuerpo || 'mujer', pelo: spec.pelo, arriba: spec.arriba,
      abajo: spec.abajo, calzado: spec.calzado, accesorios: spec.acc || [], sombra: spec.sombra !== false }) : null;
    if (!filas) return componer(spec);
    const pal = paleta(spec.colores), c = document.createElement('canvas'); c.width = P.lienzo.ancho; c.height = P.lienzo.alto;
    const g = c.getContext('2d');
    filas.forEach((f, y) => { for (let x = 0; x < f.length; x++) { const ch = f[x]; if (ch === '.') continue; g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1); } });
    return c;
  }
  root.ArmadorPiezas = { cuadro, componer, capas, paleta, movimiento, apoyo: P.lienzo.apoyo };
})(typeof window !== 'undefined' ? window : globalThis);
