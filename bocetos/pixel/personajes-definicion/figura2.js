/* Boceto v2: personajes en estilo "pixel a mano": contorno oscuro de color, sombras con cambio de tono
   (luces hacia el amarillo, sombras hacia el azul), volumen de cilindro en brazos y piernas, pliegues en la
   ropa, cara simple (solo ojos) y sombra en el piso. Vista 3/4 mirando abajo a la derecha, como en la oficina. */
(function (root) {
  'use strict';
  /* ---------- color ---------- */
  const toRGB = h => { const n = parseInt(h.slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const toHex = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
    if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
    return [h, s, l];
  }
  function hsl2hex(h, s, l) {
    h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return toHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
  }
  const hacia = (h, t, a) => { let d = ((t - h + 540) % 360) - 180; return h + Math.sign(d) * Math.min(Math.abs(d), a); };
  const RAMPAS = {};
  const piel = (h, s) => h > 10 && h < 45 && s > .25 && s < .75;
  function rampa(hex) {
    if (RAMPAS[hex]) return RAMPAS[hex];
    // Como la referencia: sombra fuerte que tira al marrón en colores cálidos (amarillo -> marrón) y al azul en los
    // fríos; luz cálida; contorno casi negro e igual para todo (apenas teñido).
    let [h, s, l] = rgb2hsl(...toRGB(hex));
    const gris = s < .1; if (gris) { h = 20; s = Math.max(s, .06); }
    const sk = piel(h, s), calido = h < 80 || h >= 300;
    const caida = l < .3 ? .07 : Math.max(.09, Math.min(sk ? .12 : .18, l * .42));
    const hD = gris ? 18 : calido ? hacia(h, 12, sk ? 8 : 20) : hacia(h, 232, 12);
    const sD = gris ? s * 1.3 : s * (sk ? .8 : calido ? .62 : .85);
    const luz = l < .3 ? .12 : .09;
    const r = {
      B: hsl2hex(hacia(h, 50, 10), Math.min(1, s * 1.05), Math.min(.96, l + luz + .08)),
      H: hsl2hex(hacia(h, 50, 6), Math.min(1, s * 1.05), Math.min(.93, l + luz)),
      M: hex,
      D: hsl2hex(hD, sD, l - caida),
      X: hsl2hex(sk ? hacia(h, 20, 6) : hacia(hD, calido ? 0 : 245, 8), sD * (sk ? .55 : .9), Math.max(l < .3 ? .1 : .07, l - caida * 1.75)),
      // contorno: el tono más oscuro del material (marrón en pelo, rojizo en piel, ocre en la camisa, azul en el jean);
      // casi negro solo para lo que ya es oscuro
      O: gris || l < .3 ? mixHex(hsl2hex(h, Math.min(.3, s * .6), .1), '#1c1418', .5)
        : hsl2hex(sk ? 12 : hacia(hD, calido ? 15 : 235, 15), Math.min(.65, sD * 1.1 + .1), sk ? .24 : Math.max(.13, Math.min(.2, l * .28))),
    };
    return (RAMPAS[hex] = r);
  }

  /* ---------- buffer de regiones ---------- */
  function Buf(W, H) {
    this.W = W; this.H = H; const n = W * H;
    this.id = new Int16Array(n).fill(-1); this.z = new Int16Array(n); this.gr = new Int16Array(n); this.col = new Array(n).fill(null);
    this.modo = new Uint8Array(n); this.tn = new Int8Array(n); this.det = []; this.nid = 0;
  }
  Buf.prototype.at = function (x, y) { return (x < 0 || y < 0 || x >= this.W || y >= this.H) ? -1 : this.id[y * this.W + x]; };
  // grupo: regiones del mismo grupo no se separan con línea (piel con piel, por ejemplo)
  // modo: 3 = tono explícito (o.tono: número o función (x, y, izq, der) -> -2..2), 1 = cilindro, 2 = plano, 0 = sin sombrear
  Buf.prototype.pen = function (col, o) {
    o = o || {}; const b = this, id = b.nid++, gr = o.gr == null ? id + 1000 : o.gr, modo = o.modo == null ? (o.tono != null ? 3 : 1) : o.modo;
    const P = {
      id,
      px(x, y, l, r) { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= b.W || y >= b.H) return; const i = y * b.W + x;
        if (o.solo && !o.solo.includes(b.id[i])) return;
        b.id[i] = id; b.z[i] = id; b.gr[i] = gr; b.col[i] = typeof col === 'function' ? col(x, y) : col; b.modo[i] = modo;
        b.tn[i] = typeof o.tono === 'function' ? o.tono(x, y, l == null ? x : l, r == null ? x : r) : (o.tono || 0); },
      fila(y, x0, x1) { const a = Math.round(x0), c = Math.round(x1); for (let x = a; x <= c; x++) P.px(x, y, a, c); return P; },
      // perfil: lista de [y, xIzq, xDer]; interpola entre puntos y llena cada fila
      perfil(pts) {
        for (let k = 0; k < pts.length - 1; k++) { const [ya, la, ra] = pts[k], [yb, lb, rb] = pts[k + 1];
          for (let y = ya; y <= yb; y++) { const t = yb === ya ? 0 : (y - ya) / (yb - ya); P.fila(y, la + (lb - la) * t, ra + (rb - ra) * t); } }
        return P;
      },
      rect(x, y, w, h) { for (let j = 0; j < h; j++) P.fila(y + j, x, x + w - 1); return P; },
      ell(cx, cy, rx, ry) { for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) { const dx = (x + .5 - cx) / rx, dy = (y + .5 - cy) / ry; if (dx * dx + dy * dy <= 1) P.px(x, y); } return P; },
      linea(x0, y0, x1, y1) { const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1); for (let i = 0; i <= n; i++) P.px(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); return P; },
    };
    return P;
  };
  // detalle: color exacto (c empieza con #) o un tono de la rampa del pixel que queda debajo ('D', 'X', 'H', 'B', 'O')
  Buf.prototype.d = function (x, y, c) { this.det.push([Math.round(x), Math.round(y), c]); };

  Buf.prototype.render = function () {
    const W = this.W, H = this.H, fin = new Array(W * H).fill(null);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, id = this.id[i]; if (id < 0) continue;
      const R = rampa(this.col[i]), m = this.modo[i]; if (!m) { fin[i] = R.M; continue; }
      let t = 0; // 2 brillo, 1 luz, 0 medio, -1 sombra, -2 sombra fuerte
      if (m === 3) t = this.tn[i];
      else {
        const z = this.z[i];
        let xl = x, xr = x; while (this.at(xl - 1, y) === id) xl--; while (this.at(xr + 1, y) === id) xr++;
        const w = xr - xl + 1, up = this.at(x, y - 1);
        if (m === 1 && w >= 3) { if (x - xl < 1) t = 1; else if (xr - x < 1) t = -1; }
        else if (m === 2) { if (x === xr && w > 2) t = -1; }
        if (up !== id && up >= 0 && this.z[i - W] > z) t = Math.min(t, 0) - 1;
      }
      if (t > 2) t = 2; if (t < -2) t = -2;
      fin[i] = t === 2 ? R.B : t === 1 ? R.H : t === 0 ? R.M : t === -1 ? R.D : R.X;
    }
    // líneas interiores: donde algo de adelante (otro grupo) tapa algo de atrás, el de atrás se oscurece
    const lin = fin.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, id = this.id[i]; if (id < 0 || !this.modo[i]) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, -1], [0, 1]]) {
        const j = (y + dy) * W + x + dx, q = this.at(x + dx, y + dy);
        if (q < 0 || q === id || this.gr[j] === this.gr[i] || this.z[j] < this.z[i]) continue;
        lin[i] = rampa(this.col[i]).X; break;
      }
    }
    for (const [x, y, c] of this.det) { if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = y * W + x;
      if (c[0] === '#') { if (this.id[i] >= 0) lin[i] = c; } else if (this.id[i] >= 0) lin[i] = rampa(this.col[i])[c]; }
    // contorno exterior casi negro
    const out = lin.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (lin[i]) continue;
      for (const [dx, dy] of [[0, 1], [-1, 0], [1, 0], [0, -1]]) { const q = this.at(x + dx, y + dy); if (q >= 0) { out[i] = rampa(this.col[(y + dy) * W + x + dx]).O; break; } }
    }
    return out;
  };

  /* ---------- catálogo ---------- */
  const PEINADOS = ['cola', 'suelto', 'corto', 'flequillo', 'rulos', 'rodete', 'bob', 'afro', 'trenza', 'rapado', 'pelado', 'jopo'];
  const ARRIBA = ['remera', 'crop', 'musculosa', 'camisa', 'abierta', 'buzo', 'campera', 'sweater', 'saco', 'chomba', 'rayada', 'vestido'];
  const ABAJO = ['jean', 'calza', 'pantalon', 'jogging', 'cargo', 'short', 'pollera'];
  const CALZADO = ['zapatillas', 'botas', 'zapatos', 'urbanas'];
  const ACCES = ['atada', 'cinto', 'reloj', 'pulsera', 'lentes', 'gorra', 'auriculares', 'mochila', 'bufanda', 'aros', 'barba', 'bigote'];

  /* ---------- figura ----------
     Vista 3/4 parada mirando a la derecha (la oficina la espeja). El lado izquierdo es el que está cerca:
     hombro ancho, brazo entero con el puño a la altura de la cadera, pierna más baja. El lado derecho queda
     atrás: torso más angosto, brazo finito en sombra casi tapado, pie más arriba. */
  function figura(sp) {
    const W = 48, H = 92, b = new Buf(W, H), cx = 24;
    const cu = sp.cuerpo || {}, fem = cu.tipo !== 'masc', an = cu.ancho || 0, alto = cu.alto || 0;
    const acc = sp.acc || [], tiene = k => acc.includes(k);
    const sk = sp.piel, hc = sp.pelo.c, top = sp.arriba, bot = sp.abajo, sho = sp.calzado;
    const tT = top.t, bT = tT === 'vestido' ? 'vestido' : bot.t;
    const up = alto, G = 85 + alto;
    const yKn = 68, yC = 57 - up, yHp = 43 - up, yW = 37 - up, yS = 26 - up, hy = 6 - up, N = n => hy + n;
    const L = cx - (fem ? 6 : 8) - an, R = cx + (fem ? 5 : 6) + an;   // bordes del torso (cerca / lejos)
    const HL = L - (fem ? 1 : 0), HR = R + (fem ? 1 : 0);              // cadera: más ancha que la cintura en mujeres
    const aw = (fem ? 3 : 4) + (an > 1 ? 1 : 0);
    const SK = 1;
    // tonos
    const tLuz = (x, y, l, r) => r - l < 2 ? 0 : x === l ? 1 : x === r ? -1 : 0;
    const tLejos = (x, y, l, r) => x === l && r - l > 1 ? 0 : -1;
    const tTela = (x, y, l, r) => r - l < 2 ? 0 : x === l ? 1 : (r - x < 1 ? -1 : x - l <= 1 && r - l > 5 ? 1 : 0);
    const pl = (x0, y0, x1, y1, t) => { const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1); for (let i = 0; i <= n; i++) b.d(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, t || 'D'); };
    const sombraPiel = rampa(sk).D;
    const ctx = { b, N, cx, hc, sk, yS, L, R, pelos: [], pl };
    const pel = estiloPelo(sp.pelo.t);

    /* -- capa trasera -- */
    if (tiene('mochila')) b.pen(sp.mochilaCol || '#4a6b8a', { tono: tLejos }).perfil([[yS + 1, L - 2, R + 4], [yS + 16, L - 2, R + 4]]);
    if (pel.atras) pel.atras(ctx);
    if (tiene('atada')) b.pen(sp.atadaCol || '#3e5a3e', { tono: tLejos }).perfil([[yHp + 1, L - 1, R + 1], [yHp + 9, L - 2, R + 2], [yHp + 11, L - 1, R + 1]]);

    const mangaHasta = { remera: 6, crop: 6, rayada: 6, chomba: 6, vestido: 5, musculosa: 0, camisa: 14, abierta: 7, buzo: 19, campera: 19, sweater: 19, saco: 19 }[tT] || 0;
    const corta = mangaHasta > 0 && mangaHasta <= 7;
    const telaCol = c => tT === 'rayada' ? ((x, y) => ((y - yS) % 3 === 2 ? (top.c2 || '#f2efe6') : c)) : c;

    /* -- brazo lejano: finito, en sombra, casi todo detrás del torso -- */
    {
      b.pen(sk, { gr: SK, tono: tLejos }).perfil([[yS + 1, R - 2, R], [yS + 17, R - 2, R]]).perfil([[yS + 17, R - 1, R + 1], [yS + 20, R - 1, R + 1], [yS + 21, R, R + 1]]);
      if (mangaHasta) { const ext = corta ? 1 : 0; b.pen(telaCol(top.c), { gr: 50, tono: tLejos }).perfil([[yS + 1, R - 2, R + 1], [yS + 4, R - 1, R + ext], [yS + mangaHasta, R - 1, R + ext]]); }
    }

    /* -- piernas -- */
    const ancha = bT === 'pantalon' || bT === 'cargo' || bT === 'jogging';
    // piernas derechas: muslo ancho que se angosta a la rodilla y baja recto al tobillo; la lejana termina más arriba
    const pN = [[yC, HL, cx - 1], [yC + 4, HL + (fem ? 1 : 0), cx - 1], [yKn, L + 1, cx - 2], [yKn + 4, L + 1, cx - 2], [G - 5, L + 2, cx - 3]];
    const pF = [[yC, cx, HR - 1], [yC + 4, cx, HR - 1 - (fem ? 1 : 0)], [yKn - 1, cx + 1, R - 2], [yKn + 3, cx + 1, R - 2], [G - 7, cx + 1, cx + 3]];
    function pierna(pts, lejos) {
      const fin = pts[pts.length - 1][0];
      b.pen(sk, { gr: SK, tono: lejos ? tLejos : tLuz }).perfil(pts);
      const ens = pts.map(([y, l, r]) => [y, l - (ancha && y > yC ? 1 : 0), r + (ancha && y > yC && lejos ? 1 : 0)]);
      const hasta = { jean: fin - 2, calza: fin - 2, pantalon: fin, jogging: fin, cargo: fin, short: yC + 4 }[bT];
      if (hasta) {
        const pp = ens.filter(p => p[0] < hasta).concat([[hasta, ...interp(ens, hasta)]]);
        const tp = lejos ? ((x, y, l, r) => (x - l >= 1 && x - l <= 2 && r - l > 3) ? 0 : -1) : ((x, y, l, r) => x === r ? -1 : x === l && r - l > 3 ? 0 : 1);
        b.pen(bot.c, { gr: 70, tono: tp }).perfil(pp);
        const [l, r] = interp(ens, hasta), [kl, kr] = interp(ens, yKn);
        if (bT === 'jean') b.pen(mixHex(bot.c, '#ffffff', .6), { gr: 71, tono: (x, y, a, c) => x === c ? -1 : 0 }).fila(hasta, l - 1, r + 1).fila(hasta - 1, l - 1, r + 1);
        if (bT === 'jogging') b.pen(bot.c, { gr: 71, tono: -1 }).fila(hasta, l, r);
        if (bT === 'calza') { pl(kl + 1, yKn, kr - 1, yKn + 1); }
        else if (bT !== 'short') {
          pl(kl + 1, yKn, kr - 1, yKn + 1); pl(kl + 2, yKn + 1, kr - 1, yKn + 2);
          if (bT === 'cargo') { const [ml, mr] = interp(ens, yKn - 4); b.pen(bot.c, { gr: 72, tono: (x, y) => y === yKn - 6 ? 1 : -1 }).rect(lejos ? mr - 2 : ml, yKn - 6, 3, 4); }
        } else { b.pen(bot.c, { gr: 71, tono: -1 }).fila(hasta, l, r); }
      }
      zapato(interp(pts, fin), fin + 1, lejos);
      // tobillo descubierto: se dibuja después, así la línea queda en el borde del pantalón y del zapato
      if (hasta && hasta < fin) b.pen(sk, { gr: SK, tono: lejos ? tLejos : tLuz }).perfil(pts.filter(p => p[0] > hasta).concat([[hasta + 1, ...interp(pts, hasta + 1)]]).sort((p, q) => p[0] - q[0]));
      if (sp.medias) { const [l, r] = interp(pts, fin); b.pen('#f0eee8', { gr: 73, tono: lejos ? tLejos : tLuz }).fila(fin - 1, l, r).fila(fin, l, r); }
    }
    function zapato([l, r], y0, lejos) {   // y0 = primera fila; suela en y0 + 4
      const c = sho.c, t = sho.t, base = 0;
      if (t === 'botas') b.pen(c, { gr: 80, tono: lejos ? tLejos : tLuz }).perfil([[y0 - 7, l, r], [y0, l, r]]);
      const zp = t === 'zapatos' ? [[y0 + 1, l, r + 1], [y0 + 2, l - 1, r + 3], [y0 + 3, l - 1, r + 4]]
        : [[y0, l, r + 1], [y0 + 1, l - 1, r + 2], [y0 + 2, l - 1, r + 3], [y0 + 3, l - 1, r + 4]];
      b.pen(c, { gr: 80, tono: (x, y, a, e) => x === a && !lejos ? -1 : (y === y0 + 1 || y === y0 + 2) && x >= r && x < e ? base + 1 : base }).perfil(zp);
      const suela = sho.s || (t === 'zapatillas' ? '#f2efe6' : t === 'urbanas' ? '#e8c24a' : rampa(c).X);
      b.pen(suela, { gr: 81, tono: (x, y, a, e) => x === e ? 1 : 0 }).fila(y0 + 4, l - 1, r + 4);
      if (t === 'zapatillas') { const c2 = sho.c2 || '#f2efe6'; b.d(r, y0, c2); b.d(r + 1, y0 + 1, c2); b.d(r - 1, y0 + 2, 'D'); }
      if (t === 'urbanas') { b.d(r + 2, y0 + 2, 'H'); b.d(l, y0 + 2, 'D'); }
      if (t === 'zapatos') b.d(r + 2, y0 + 2, 'B');
      if (t === 'botas') { b.d(l + 1, y0 - 5, 'H'); b.d(r, y0 - 2, 'D'); }
    }
    pierna(pF, true);
    pierna(pN, false);
    // separación entre los muslos mientras se tocan
    for (let y = yC + 1; y <= yKn; y++) { const nr = interp(pN, y)[1], fl = interp(pF, y)[0]; if (fl - nr <= 1 && bT !== 'pollera' && bT !== 'vestido') b.d(nr + (ancha ? 0 : 0), y, 'O'); }

    /* -- torso -- */
    const yHem = { crop: yW - 1, remera: yHp + 1, rayada: yHp + 1, musculosa: yHp, camisa: yHp + 2, abierta: yHp + 10, buzo: yHp + 2, campera: yHp + 2, sweater: yHp + 2, saco: yHp + 4, chomba: yHp + 1, vestido: yC + 6 }[tT];
    const torso = fem
      ? [[yS, L + 2, R - 2], [yS + 1, L, R], [yS + 3, L, R + 1], [yS + 7, L, R + 1], [yS + 9, L + 1, R - 1], [yW, L + 2, R - 2], [yHp, HL, HR], [yHp + 12, HL - 2, HR + 2]]
      : [[yS, L + 2, R - 2], [yS + 1, L, R], [yS + 6, L, R], [yW, L, R], [yHp, L, R], [yHp + 12, L - 2, R + 2]];
    const tramo = (y0, y1) => [[y0, ...interp(torso, y0)], ...torso.filter(p => p[0] > y0 && p[0] < y1), [y1, ...interp(torso, y1)]];
    b.pen(sk, { gr: SK, tono: tLuz }).perfil(tramo(yS, yHp));
    // cadera
    if (['jean', 'calza', 'pantalon', 'jogging', 'cargo', 'short'].includes(bT)) {
      b.pen(bot.c, { gr: 70, tono: (x, y, l, r) => x === l ? 0 : x - l <= 2 ? 1 : x === r ? -1 : 0 }).perfil([[yHp, HL, HR], [yC - 1, HL, HR - 1]]);
      if (bT === 'jean' || bT === 'cargo' || bT === 'pantalon') { pl(cx - 1, yHp + 1, cx - 1, yHp + 5); b.d(L + 2, yHp + 1, 'D'); b.d(R - 2, yHp + 1, 'D'); }
      pl(cx - 3, yC - 3, cx - 1, yC - 1); pl(cx + 2, yC - 3, cx, yC - 1);
      if (bT === 'jogging') pl(L, yHp, R, yHp, 'D');
    } else if (bT === 'pollera') {
      b.pen(bot.c, { gr: 70, tono: tTela }).perfil([[yHp, HL, HR], [yC + 6, HL - 3, HR + 2]]);
      for (let j = 3; j < yC + 6 - yHp; j += 1) { b.d(cx - 2 - Math.floor(j / 4), yHp + j, 'D'); b.d(cx + 3 + Math.floor(j / 4), yHp + j, j % 3 ? 'D' : 'X'); }
    }
    const interior = ['abierta', 'campera', 'saco'].includes(tT) ? (top.in || '#f2efe6') : null;
    if (interior) {
      // lo de adentro (remera o camisa) y encima las dos mitades abiertas
      const inH = tT === 'abierta' ? yW - 1 : yHem;
      b.pen(interior, { gr: 51, tono: (x, y, l, r) => x === r ? -1 : y >= inH - 1 && tT === 'abierta' ? -1 : 0 }).perfil(tramo(yS, inH));
      if (tT === 'abierta') { b.d(cx - 1, inH - 2, 'D'); b.d(cx, inH - 2, 'D'); b.d(cx + 1, yS + 2, 'D'); }
      const izq = b.pen(top.c, { gr: 52, tono: tTela }), der = b.pen(top.c, { gr: 52, tono: tTela });
      for (let y = yS; y <= yHem; y++) {
        const [l, r] = interp(torso, y), k = (y - yS) / (yHem - yS);
        const abre = tT === 'saco' ? (y < yS + 8 ? 3 - Math.floor((y - yS) / 3) : 0) : tT === 'campera' ? 0 : (y < yS + 1 ? 1 : k > .55 ? 3 : 2);
        const vuelo = tT === 'abierta' ? Math.round(k * k * 1.6) : 0;
        izq.fila(y, l - vuelo, cx - 1 - abre); der.fila(y, cx + 1 + abre + (tT === 'campera' ? 1 : 0), r + vuelo);
      }
      if (tT === 'abierta') {
        // pliegues: sombra del borde de las solapas y trazos en diagonal que bajan de la axila y el cuello
        for (let y = yS + 1; y <= yHem - 1; y++) { const k = y > yS + (yHem - yS) * .55 ? 1 : 0; b.d(cx + 3 + k, y, 'D'); b.d(cx + 4 + k, y, 'D'); }
        // cuña de pliegue bajo la axila y en la cintura (2 px de ancho), luz continua del lado cercano
        pl(L + 2, yS + 8, L + 3, yS + 13); pl(L + 3, yS + 8, L + 4, yS + 12); pl(cx - 4, yHem - 4, cx - 4, yHem - 1);
        pl(R - 1, yS + 2, R - 1, yHem); 
      }
      if (tT === 'saco') { for (let y = yS; y < yS + 8; y++) b.d(cx - 3 + Math.floor((y - yS) / 2.5), y, 'D'); b.d(cx + 1, yW + 2, '#d8c27a'); pl(L + 1, yS + 4, L + 2, yS + 7); pl(R - 1, yS + 9, R - 1, yS + 11);
        if (top.corbata) b.pen(top.corbata, { gr: 53, tono: (x, y, l, r) => x === r ? -1 : 0 }).perfil([[yS, cx, cx + 1], [yS + 2, cx, cx + 1], [yS + 8, cx - 1, cx + 1], [yS + 9, cx, cx]]); }
      if (tT === 'campera') { for (let y = yS + 1; y < yHem; y++) b.d(cx - 1, y, (y % 2) ? 'X' : 'D'); pl(L + 1, yS + 4, L + 3, yS + 7); pl(R - 1, yS + 5, R - 2, yS + 8); pl(L + 1, yHem - 1, R, yHem - 1, 'D'); }
      if (tT === 'abierta' || tT === 'campera') { const cc = b.pen(top.c, { gr: 52, tono: 1 }); cc.linea(cx - 3, yS - 1, cx - 2, yS + 1); cc.linea(cx + 3, yS - 1, cx + 2, yS + 1); }
    } else {
      const pt = b.pen(telaCol(top.c), { gr: 51, tono: tTela });
      if (tT === 'musculosa') pt.perfil(tramo(yS, yHem).map(([y, l, r]) => y < yS + 3 ? [y, l + 2, r - 2] : [y, l, r]));
      else pt.perfil(tramo(yS, yHem));
      const esc = b.pen(sk, { gr: SK, tono: -1 });
      if (['remera', 'crop', 'rayada', 'vestido', 'musculosa'].includes(tT)) esc.perfil([[yS, cx - 2, cx + 2], [yS + 1, cx - 1, cx + 1]]);
      if (tT === 'chomba' || tT === 'camisa') { esc.perfil([[yS, cx - 1, cx + 1], [yS + 1, cx, cx + 1]]); const cc = b.pen(tT === 'chomba' ? (top.c2 || top.c) : top.c, { gr: 52, tono: 1 }); cc.linea(cx - 3, yS - 1, cx - 1, yS + 1); cc.linea(cx + 3, yS - 1, cx + 2, yS + 1); b.d(cx + 1, yS + 3, 'X'); b.d(cx + 1, yS + 5, 'X'); }
      if (tT === 'camisa') { for (let y = yS + 6; y < yHem; y++) b.d(cx + 1, y, (y - yS) % 3 ? 'D' : 'X'); }
      if (tT === 'buzo') { b.pen(top.c, { gr: 54, tono: (x, y, l, r) => x === r ? -1 : y === yS - 2 ? 1 : 0 }).perfil([[yS - 2, cx - 4, cx + 3], [yS + 1, cx - 4, cx + 4]]); esc.perfil([[yS - 1, cx - 1, cx + 2], [yS, cx - 1, cx + 2]]);
        b.d(cx, yS + 2, '#f2efe6'); b.d(cx, yS + 3, '#f2efe6'); b.d(cx + 2, yS + 2, '#f2efe6'); b.d(cx + 2, yS + 4, '#f2efe6');
        b.pen(top.c, { gr: 55, tono: (x, y, l, r) => y === yHem - 6 ? -1 : 0 }).perfil([[yHem - 6, cx - 3, cx + 3], [yHem - 3, cx - 4, cx + 3]]); }
      if (tT === 'buzo' || tT === 'sweater') { const [l, r] = interp(torso, yHem); b.pen(top.c, { gr: 56, tono: (x, y, a, c) => x === c ? -2 : -1 }).fila(yHem, l, r); }
      if (tT === 'sweater') { esc.perfil([[yS, cx - 1, cx + 2], [yS + 1, cx, cx + 1]]); for (let x = cx - 3; x <= cx + 3; x += 2) b.d(x, yS + 5, 'H'); }
      // pliegues: parche bajo el pecho, trazos desde las axilas y la cintura, V en el borde de abajo
      if (fem && tT !== 'buzo' && tT !== 'sweater') { pl(cx - 2, yS + 7, cx + 3, yS + 7); pl(cx - 1, yS + 8, cx + 3, yS + 8); }
      else pl(cx - 2, yS + 7, cx + 1, yS + 7);
      pl(R - 1, yS + 2, R - 1, yS + 8); pl(R - 2, yS + 3, R - 2, yS + 6);
      if (yHem > yW + 1) { pl(R - 3, yW + 1, R - 1, yW + 1); }
      if (yHem > yW + 3) { pl(cx + 2, yHem - 2, cx + 3, yHem - 1); }
      if (tT === 'vestido') { for (let j = yHp + 2; j < yHem; j++) { b.d(cx - 2 - Math.floor((j - yHp) / 4), j, 'D'); b.d(cx + 3 + Math.floor((j - yHp) / 4), j, (j % 3) ? 'D' : 'X'); } pl(L, yW, R, yW, 'X'); }
    }
    if (tT === 'crop') b.d(cx - 1, yW + 2, rampa(sk).D); // ombligo
    if (tiene('cinto') && ['jean', 'pantalon', 'cargo', 'calza', 'short'].includes(bT) && (yHem <= yHp + 1 || tT === 'crop' || tT === 'abierta')) { const yy = yHp; b.pen('#3a2a24', { gr: 74, tono: (x, y, l, r) => x === r ? -1 : 0 }).fila(yy, L, R); b.d(cx, yy, '#e0c060'); }
    if (tiene('atada')) {
      const c = sp.atadaCol || '#3e5a3e', a = b.pen(c, { gr: 75, tono: tTela });
      a.perfil([[yHp - 1, L - 1, R + 1], [yHp + 1, L - 1, R + 1]]);
      a.perfil([[yHp + 1, cx - 2, cx + 1], [yHp + 3, cx - 2, cx + 2]]);
      a.perfil([[yHp + 3, cx - 3, cx - 1], [yHp + 9, cx - 4, cx - 2]]); a.perfil([[yHp + 3, cx + 1, cx + 3], [yHp + 8, cx + 1, cx + 3]]);
      b.d(cx - 1, yHp + 2, 'X'); pl(L + 1, yHp, cx - 3, yHp + 1); b.d(cx - 3, yHp + 6, 'D'); b.d(cx + 2, yHp + 5, 'D');
    }
    if (tiene('bufanda')) { const c = sp.accCol || '#c8453a', bf = b.pen(c, { gr: 76, tono: tTela }); bf.perfil([[yS - 2, cx - 4, cx + 3], [yS + 1, cx - 4, cx + 3]]); bf.perfil([[yS + 1, cx - 3, cx - 1], [yS + 8, cx - 3, cx - 1]]); pl(cx - 3, yS, cx + 2, yS - 1); }
    if (tiene('mochila')) { const c = sp.mochilaCol || '#4a6b8a', t1 = b.pen(rampa(c).D, { gr: 77, tono: 0, modo: 0 }); t1.perfil([[yS, L + 2, L + 3], [yS + 10, L + 2, L + 3]]); t1.perfil([[yS, R - 2, R - 1], [yS + 10, R - 2, R - 1]]); }

    /* -- brazo cercano: un poco hacia afuera, codo apenas doblado y puño grande -- */
    {
      const aL = L - 1 - aw;
      const sup = [[yS + 1, L - 2, L + 1], [yS + 3, aL, L], [yS + 11, aL, L - 1]];
      const ant = [[yS + 11, aL, L - 1], [yS + 19, aL - 1, L - 2]];
      const todo = sup.concat(ant.slice(1));
      b.pen(sk, { gr: SK, tono: tLuz }).perfil(todo);
      const fy = yS + 20, fl = aL - 1, fr = aL + 1;
      b.pen(sk, { gr: SK, tono: (x, y, l, r) => x === r ? -1 : x === l ? 1 : 0 }).perfil([[fy, fl, fr + 1], [fy + 2, fl, fr], [fy + 3, fl + 1, fr]]);
      b.d(fr + 1, fy, 'D'); b.d(fr, fy + 1, 'D');
      if (mangaHasta) {
        const hasta = yS + mangaHasta, ext = corta ? 1 : 0;
        const pts = todo.filter(p => p[0] < hasta).concat([[hasta, ...interp(todo, hasta)]]);
        b.pen(telaCol(top.c), { gr: 50, tono: tTela }).perfil(pts.map(([y, l, r]) => [y, l - ext, r]));
        const [l, r] = interp(todo, hasta);
        if (corta && tT !== 'vestido') b.pen(tT === 'abierta' ? top.c : tT === 'remera' || tT === 'crop' ? '#f2efe6' : (top.c2 || '#f2efe6'), { gr: 50, tono: (x, y, a, c) => x === c ? -1 : tT === 'abierta' ? 1 : 0 }).fila(hasta, l - ext, r);
        if (tT === 'camisa' || tT === 'saco') b.pen(tT === 'saco' ? (top.in || '#f2efe6') : top.c, { gr: 50, tono: (x, y, a, c) => x === c ? -1 : 1 }).fila(hasta, l - 1, r);
        if (['buzo', 'sweater', 'campera'].includes(tT)) b.pen(top.c, { gr: 50, tono: (x, y, a, c) => x === c ? -2 : -1 }).fila(hasta, l, r).fila(hasta - 1, l, r);
        if (hasta > yS + 8) pl(r - 1, yS + 3, r - 1, hasta - 1);
      }
      const [wl, wr] = interp(todo, yS + 19);
      if (tiene('reloj')) { b.pen('#2e2b30', { gr: SK, tono: 0 }).fila(yS + 19, wl, wr); b.d(wl + 1, yS + 19, '#d8d2c0'); }
      if (tiene('pulsera')) b.pen(sp.accCol || '#e8b23a', { gr: SK, tono: (x, y, a, c) => x === a ? 1 : 0 }).fila(yS + 19, wl, wr);
    }

    /* -- cuello y cabeza --
       Cabeza chica y triangular: cráneo de 13 de ancho (cx-6..cx+6), N(0) arriba, mentón angosto en N(17).
       La cara se ve de cx-1 a cx+6; detrás queda la cortina de pelo. */
    b.pen(sk, { gr: SK, tono: -1 }).rect(cx - 1, N(15), 4, yS - N(15) + 1);
    for (let y = N(18); y <= yS; y++) for (let x = cx - 1; x <= cx + 2; x++) b.d(x, y, y <= N(19) ? sombraPiel : 'D');
    const cab = [[N(0), cx - 3, cx + 2], [N(1), cx - 5, cx + 4], [N(2), cx - 6, cx + 5], [N(3), cx - 6, cx + 6], [N(11), cx - 6, cx + 6], [N(12), cx - 5, cx + 6], [N(13), cx - 4, cx + 5], [N(14), cx - 3, cx + 5], [N(15), cx - 2, cx + 4], [N(16), cx - 1, cx + 3], [N(17), cx + 1, cx + 2]];
    const cabP = b.pen(sk, { gr: SK, tono: 0 }); cabP.perfil(cab); ctx.cab = cabP.id;
    // sombra rosada: borde de la mandíbula de atrás y debajo del mentón
    for (let n = 12; n <= 17; n++) { const [l] = interp(cab, N(n)); b.d(l, N(n), 'D'); }
    b.d(cx + 3, N(17), 'D'); b.d(cx + 4, N(16), 'D');
    if (tiene('barba')) { const bb = b.pen(hc, { gr: 90, solo: [cabP.id], tono: (x, y) => y === N(17) ? -1 : 0 }); bb.perfil([[N(8), cx - 2, cx - 1], [N(12), cx - 2, cx]]); bb.perfil([[N(13), cx - 3, cx + 6], [N(17), cx - 1, cx + 3]]); }
    if (tiene('barba') || tiene('bigote')) b.pen(hc, { gr: 90, tono: 0 }).fila(N(13), cx + 1, cx + 5);
    if (tiene('barba')) { b.d(cx + 3, N(14), sk); b.d(cx + 4, N(14), sk); }
    for (let n = 6; n <= 16; n++) { const [, r] = interp(cab, N(n)); b.d(r, N(n), 'D'); if (n >= 11 && n <= 14) b.d(r - 1, N(n), 'D'); }
    // pelo de adelante
    pel.frente(ctx);
    // sombra del flequillo sobre la frente: la primera fila de piel debajo del pelo
    for (let x = cx - 2; x <= cx + 6; x++) for (let y = N(3); y < N(12); y++) { if (ctx.pelos.includes(b.at(x, y)) && b.at(x, y + 1) === cabP.id) { b.d(x, y + 1, 'D'); break; } }
    // donde el pelo toca la cara, el pelo se oscurece (no la piel)
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x; if (!ctx.pelos.includes(b.id[i])) continue;
      const deb = b.id[i + W], lado = b.id[i + 1];
      if (deb === cabP.id) b.d(x, y, 'D'); else if (lado === cabP.id || b.id[i - 1] === cabP.id) b.d(x, y, 'D');
    }
    if (pel.oreja) { b.pen(sk, { gr: SK, tono: (x, y, l, r) => x === l ? 0 : -1 }).perfil([[N(8), cx - 4, cx - 3], [N(11), cx - 4, cx - 3]]); b.d(cx - 3, N(9), 'D'); b.d(cx - 3, N(10), 'X'); }
    if (tiene('aros')) { b.d(cx - 3, N(12), '#f0c84a'); b.pen('#f0c84a', { gr: 98, tono: 0 }).fila(N(12), cx - 3, cx - 3); }
    // ojos: 2x2 justo debajo del flequillo, la fila de arriba más oscura (párpado)
    const ojo = sp.ojos || '#3c4a2c', ey = N(9), par = mixHex(ojo, '#141018', .6), bri = mixHex(ojo, '#ffffff', .7), pup = mixHex(ojo, '#141018', .3), OJ = [cx - 1, cx + 4];
    // cercano: párpado de 3 + pestaña, iris con pupila y brillo, fila de abajo más angosta
    b.d(cx - 3, ey - 1, par); for (let x = cx - 2; x <= cx; x++) b.d(x, ey, par);
    b.d(cx - 2, ey + 1, ojo); b.d(cx - 1, ey + 1, pup); b.d(cx, ey + 1, bri); b.d(cx - 1, ey + 2, ojo); b.d(cx, ey + 2, ojo);
    // lejano: 2x2 pegado al borde de la cara
    b.d(cx + 4, ey, par); b.d(cx + 5, ey, par); b.d(cx + 4, ey + 1, ojo); b.d(cx + 5, ey + 1, pup);
    { const ce = rampa(hc).X; for (let x = cx - 3; x <= cx; x++) b.d(x, ey - 2, ce); b.d(cx + 4, ey - 2, ce); b.d(cx + 5, ey - 2, ce); }
    if (!fem) b.d(cx + 3, ey + 3, 'D');                         // nariz (solo varones, apenas)
    if (sp.boca) { const bo = mixHex(rampa(sk).X, '#b0404a', .45); b.d(cx + 2, ey + 5, bo); b.d(cx + 3, ey + 5, bo); }   // boca: no va por defecto
    if (tiene('lentes')) { const lc = sp.lentesCol || '#2a2426';
      for (const ex of OJ) { for (let x = ex - 1; x <= ex + 2; x++) b.d(x, ey - 1, lc); b.d(ex - 1, ey, lc); b.d(ex + 2, ey, lc); b.d(ex - 1, ey + 1, 'D'); b.d(ex + 2, ey + 1, 'D'); }
      for (let x = cx - 3; x <= cx - 2; x++) b.d(x, ey - 1, lc); }
    if (tiene('gorra')) { const c = sp.accCol || '#c8453a'; b.pen(c, { gr: 92, tono: (x, y, l, r) => x === r ? -1 : (y === N(-2) || x === l) ? 1 : 0 }).perfil([[N(-2), cx - 4, cx + 3], [N(0), cx - 7, cx + 6], [N(5), cx - 8, cx + 7]]);
      b.pen(c, { gr: 93, tono: (x, y) => y === N(6) ? -2 : -1 }).fila(N(5), cx + 3, cx + 10).fila(N(6), cx + 2, cx + 11); b.d(cx - 1, N(-1), 'B'); pl(cx - 1, N(-2), cx + 1, N(4), 'D'); }
    if (tiene('auriculares')) { const c = sp.accCol || '#3a3a44'; b.pen('#2e2b30', { gr: 94, tono: 0 }).perfil([[N(-2), cx - 4, cx + 3], [N(-1), cx - 7, cx - 4]]).perfil([[N(0), cx - 8, cx - 7], [N(6), cx - 8, cx - 7]]); b.pen(c, { gr: 95, tono: (x, y, l, r) => x === l ? 1 : x === r ? -1 : 0 }).perfil([[N(7), cx - 7, cx - 3], [N(12), cx - 7, cx - 3]]); }
    return { buf: b, G, cx };
  }

  function interp(pts, y) {
    for (let k = 0; k < pts.length - 1; k++) { const [ya, la, ra] = pts[k], [yb, lb, rb] = pts[k + 1];
      if (y >= ya && y <= yb) { const t = yb === ya ? 0 : (y - ya) / (yb - ya); return [Math.round(la + (lb - la) * t), Math.round(ra + (rb - ra) * t)]; } }
    const p = y < pts[0][0] ? pts[0] : pts[pts.length - 1]; return [p[1], p[2]];
  }

  /* ---------- peinados ----------
     Cabeza: N(0) arriba del cráneo, N(19) el mentón. La cara va de cx-3 a cx+5 (ojos en cx-1 y cx+4, filas 11-12).
     El pelo pone el volumen arriba y atrás; nunca a los costados de la cara. */
    // banda de luz curva cerca de la coronilla (con brillo), sombra larga atrás y abajo
  const BANDA = { '-1': [-4, 2, -2, 0], '0': [-6, 1, -4, -3], '1': [-7, -3], '2': [-7, -5] };
  const tonoPelo = ({ N, cx }, bajo) => (x, y) => {
    if (y > N(bajo || 12)) return -1;
    const k = BANDA[y - N(0)], dx = x - cx;
    if (k) { if (k.length > 2 && dx >= k[2] && dx <= k[3]) return 2; if (dx >= k[0] && dx <= k[1]) return 1; }
    if (dx <= -6 && y > N(4)) return -1;
    if (dx >= 3 && y > N(1) && y < N(5)) return -1;
    return 0;
  };
  // gorro: el pelo sobre el cráneo. linea(x) = primera fila de cara en la zona de la cara; atras/frente = última fila a cada lado
  function gorro(ctx, o) {
    const { b, N, cx, hc } = ctx, vol = o.vol || 0;
    const p = b.pen(o.col || hc, { gr: 91, tono: o.plano ? (x, y) => 0 : tonoPelo(ctx, o.bajo) }); ctx.pelos.push(p.id);
    // casquete que sigue el cráneo: 1 px por fuera de la cabeza, arriba en arco bajo
    const pf = [[N(-2 - vol), cx - 2, cx + 1], [N(-1 - vol), cx - 5, cx + 4], [N(0 - vol), cx - 6, cx + 5], [N(1), cx - 7, cx + 6], [N(2), cx - 7, cx + 7], [N(12), cx - 7, cx + 7], [N(17), cx - 6, cx + 6], [N(21), cx - 6, cx + 6]];
    for (let n = -2 - vol; n <= 21; n++) {
      const y = N(n), [l, r] = interp(pf, y);
      for (let x = l; x <= r; x++) { const dx = x - cx, lim = dx <= -5 ? o.atras : dx >= 7 ? o.frente : dx === 6 ? Math.min(o.frente, o.linea(x) - 1) : o.linea(x) - 1; if (n <= lim) p.px(x, y, l, r); }
    }
    return p;
  }
  // flequillo de costado: un mechón que baja en diagonal hacia adelante y deja frente libre atrás
  const lado = x => ({ '-4': 14, '-3': 9, '-2': 5, '-1': 5, '0': 6, '1': 7, '2': 6, '3': 7, '4': 8, '5': 8, '6': 10 })[x] || 8;
  // plantilla: filas de caracteres (M medio, H luz, B brillo, D sombra, X sombra fuerte, . vacío)
  function plantilla(ctx, x0, y0, o, filas) {
    const T = { M: 0, H: 1, B: 2, D: -1, X: -2 }, m = {}, p = ctx.b.pen((o && o.col) || ctx.hc, { gr: (o && o.gr) || 91, tono: (x, y) => m[x + ',' + y] || 0 });
    ctx.pelos.push(p.id);
    filas.forEach((f, j) => { for (let i = 0; i < f.length; i++) { const ch = f[i]; if (ch === '.' || ch === ' ') continue; m[(x0 + i) + ',' + (y0 + j)] = T[ch]; p.px(x0 + i, y0 + j); } });
    return p;
  }
  // mechón largo con el borde de afuera ondulado (escalones cada 2-3 filas) y puntas al final
  function mechonLargo(ctx, xIn, ancho, y0, y1, dir, o) {
    const { b, hc } = ctx, ond = [0, 0, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0, 1, 1, 1, 0], p = b.pen(hc, { gr: (o && o.gr) || 91, tono: (x, y, l, r) => { const fuera = dir < 0 ? x === l : x === r, dentro = dir < 0 ? x === r : x === l; return y > y1 - 3 ? -1 : dentro ? -1 : fuera && (y - y0) % 6 < 3 ? 1 : 0; } });
    ctx.pelos.push(p.id);
    for (let y = y0; y <= y1; y++) { const k = y - y0, w = ancho + ond[k % ond.length] - (y > y1 - 2 ? 1 : 0); const a = dir < 0 ? xIn - w + 1 : xIn, c = dir < 0 ? xIn : xIn + w - 1; p.fila(y, a, c); }
    // puntas
    const xs = dir < 0 ? [xIn - ancho + 1, xIn - 1] : [xIn + 1, xIn + ancho - 1]; xs.forEach((x, i) => p.px(x, y1 + 1 + i % 2));
    
    return p;
  }
  function mechones(ctx, lst) {
    lst.forEach(([x0, y0, x1, y1]) => { const { cx, N, b } = ctx, A = [cx + x0, N(y0)], B = [cx + x1, N(y1)];
      ctx.pl(A[0], A[1], B[0], B[1]);
      const s = x1 >= x0 ? -1 : 1, n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let i = 0; i <= Math.min(n, 3); i++) b.d(Math.round(A[0] + (B[0] - A[0]) * i / n) + s, Math.round(A[1] + (B[1] - A[1]) * i / n), 'H'); });
  }
  // raya en cx+1: mechones que bajan curvando hacia afuera, hacia la cara y hacia la nuca
  const MECH_LADO = [[-1, 0, 4, 5], [-3, 1, -6, 6], [-5, 7, -5, 11]];
  function estiloPelo(t) {
    const E = {
      cola: {
        // la cola nace arriba y atrás en la coronilla y cae en S angosta hasta detrás del hombro
        atras(ctx) { const { N, cx } = ctx; plantilla(ctx, cx - 14, N(-1), { gr: 89 }, [
          '......HHMMD..',
          '.....HBHMMD..',
          '....HBHMMDD..',
          '...HBHMMDD...',
          '..HBHMMDD....',
          '.HHMMMDD.....',
          '.HMMMDDX.....',
          'HHMMDDX......',
          'HMMDMMD......',
          'MMDHMMD......',
          'MMDHHMD......',
          '.DMDHMMD.....',
          '.DMDHMMD.....',
          '..DMDHMD.....',
          '..DMMHMD.....',
          '...DMHMD.....',
          '...DMHMD.....',
          '..DMHMD......',
          '..DMMD.......',
          '.DMD.........',
          '.DD..........']); },
        frente(ctx) { const { b, N, cx, pl } = ctx; gorro(ctx, { atras: 13, frente: 9, linea: x => lado(x - cx) });
          // gomita de la cola
          b.d(cx - 7, N(1), 'X'); b.d(cx - 7, N(2), 'X');
          mechones(ctx, MECH_LADO); },
      },
      suelto: {
        atras(ctx) { const { b, N, cx, hc } = ctx; const p = b.pen(hc, { gr: 91, tono: (x, y, l, r) => x === l ? 0 : x - l < 3 && y < N(14) ? 0 : -1 }); ctx.pelos.push(p.id);
          p.perfil([[N(3), cx - 8, cx + 6], [N(12), cx - 9, cx + 6], [N(17), cx - 10, cx - 1], [N(21), cx - 10, cx - 4]]);
          mechonLargo(ctx, cx - 8, 3, N(14), N(22), -1); mechonLargo(ctx, cx - 6, 2, N(16), N(22), 1); },
        frente(ctx) { const { b, N, cx, pl } = ctx; gorro(ctx, { atras: 17, frente: 13, linea: x => lado(x - cx) });
          mechonLargo(ctx, cx - 5, 2, N(12), N(19), -1); mechonLargo(ctx, cx + 7, 2, N(10), N(15), 1);
          mechones(ctx, MECH_LADO); },
      },
      corto: { cejas: 1, oreja: 1, frente(ctx) { const { N, cx, pl, b } = ctx; gorro(ctx, { atras: 12, frente: 6, linea: x => x - cx > 2 ? 6 : 7, bajo: 10 }); pl(cx - 1, N(0), cx + 2, N(3)); pl(cx - 5, N(2), cx - 4, N(5)); b.d(cx + 4, N(5), 'D'); } },
      flequillo: {
        atras(ctx) { const { b, N, cx, hc } = ctx; const p = b.pen(hc, { gr: 91, tono: (x, y, l) => x === l ? 0 : -1 }); ctx.pelos.push(p.id); p.perfil([[N(6), cx - 9, cx + 8], [N(20), cx - 9, cx + 8], [N(21), cx - 8, cx + 7]]); },
        frente(ctx) { const { b, N, cx, pl } = ctx; gorro(ctx, { atras: 20, frente: 19, linea: x => 9 + ((x - cx) % 3 === 0 ? 0 : -1) }); for (let x = cx - 2; x <= cx + 4; x += 3) pl(x, N(4), x, N(7)); pl(cx - 6, N(8), cx - 6, N(17)); },
      },
      rulos: { cejas: 1, oreja: 1, frente(ctx) { const { b, N, cx, hc } = ctx; gorro(ctx, { vol: 1, atras: 12, frente: 8, linea: x => 7 });
          const p = b.pen(hc, { gr: 91, tono: (x, y) => y < N(0) ? 1 : 0 }); ctx.pelos.push(p.id);
          for (let i = 0; i < 6; i++) p.ell(cx - 8 + i * 3, N(-1) + (i % 2), 2.6, 2.6); p.ell(cx - 9, N(5), 2.4, 2.6); p.ell(cx - 9, N(9), 2.4, 2.4); p.ell(cx + 7, N(3), 2.2, 2.4);
          for (let i = 0; i < 7; i++) { b.d(cx - 8 + i * 2.6, N(1) + (i % 2) * 2, 'D'); b.d(cx - 7 + i * 2.6, N(-2) + (i % 2), 'H'); } b.d(cx - 9, N(7), 'D'); b.d(cx - 10, N(4), 'H'); } },
      rodete: { cejas: 1, oreja: 1,
        atras(ctx) { const { b, N, cx, hc } = ctx; const p = b.pen(hc, { gr: 91, tono: (x, y) => y < N(-2) ? 1 : y > N(0) ? -1 : 0 }); ctx.pelos.push(p.id); p.ell(cx - 7, N(1), 4.2, 3.8); b.d(cx - 9, N(-1), 'B'); },
        frente(ctx) { const { N, cx, pl } = ctx; gorro(ctx, { atras: 11, frente: 7, linea: x => 7, bajo: 10 }); pl(cx - 2, N(1), cx + 2, N(5)); pl(cx - 5, N(2), cx - 4, N(6)); } },
      bob: {
        atras(ctx) { const { b, N, cx, hc } = ctx; const p = b.pen(hc, { gr: 91, tono: (x, y, l) => x === l ? 0 : -1 }); ctx.pelos.push(p.id); p.perfil([[N(6), cx - 9, cx + 8], [N(19), cx - 9, cx + 8], [N(20), cx - 8, cx + 7]]); },
        frente(ctx) { const { b, N, cx, pl } = ctx; gorro(ctx, { atras: 20, frente: 18, linea: x => lado(x - cx) }); pl(cx - 2, N(1), cx + 1, N(5)); pl(cx - 6, N(9), cx - 6, N(17)); b.d(cx + 6, N(16), 'D'); b.d(cx + 7, N(17), 'D'); } },
      afro: { cejas: 1,
        atras(ctx) { const { b, N, cx, hc } = ctx; const p = b.pen(hc, { gr: 91, tono: (x, y) => { const a = Math.atan2(y - N(5), x - cx) * 180 / Math.PI, r = Math.hypot((x - cx + 1) / 13, (y - N(5)) / 12); return r > .72 && a > -160 && a < -100 ? 1 : y > N(10) ? -1 : 0; } }); ctx.pelos.push(p.id);
          p.ell(cx - 1, N(6), 12, 9.5); for (let i = 0; i < 9; i++) { const a = -3.0 + i * .45; p.ell(cx - 1 + Math.cos(a) * 11, N(6) + Math.sin(a) * 8.5, 2.2, 2.2); }
          for (let i = 0; i < 18; i++) b.d(cx - 12 + (i * 7) % 23, N(-4) + (i * 5) % 18, 'D'); },
        frente(ctx) { const { b, N, cx } = ctx; gorro(ctx, { vol: 1, atras: 13, frente: 8, linea: x => 7 }); for (let i = 0; i < 10; i++) b.d(cx - 8 + (i * 7) % 15, N(-1) + (i * 5) % 7, 'D'); } },
      trenza: {
        frente(ctx) { const { b, N, cx, pl, yS } = ctx; gorro(ctx, { atras: 15, frente: 13, linea: x => lado(x - cx) });
          // la trenza cae hacia adelante sobre el hombro cercano
          const p = b.pen(ctx.hc, { gr: 91, tono: (x, y, l, r) => x === r ? -1 : x === l ? 1 : 0 }); ctx.pelos.push(p.id);
          for (let y = N(14), k = 0; y < yS + 12; y += 3, k++) { p.ell(cx - 7 + (k % 2 ? 0 : -1) + .5, y + 1.5, 2.3, 1.9); b.d(cx - 7 + (k % 2 ? 1 : -1), y + 2, 'D'); }
          b.pen('#4a80c6', { gr: 97, tono: 0 }).rect(cx - 8, yS + 12, 3, 1); pl(cx - 2, N(1), cx + 1, N(5)); } },
      rapado: { cejas: 1, oreja: 1, frente(ctx) { const { N, cx, sk, hc } = ctx; gorro(ctx, { col: mixHex(sk, hc, .6), plano: 1, atras: 12, frente: 5, linea: x => 6 }); } },
      pelado: { cejas: 1, oreja: 1, frente(ctx) { const { b, N, cx, hc } = ctx; const p = b.pen(hc, { gr: 91, tono: (x, y, l, r) => x === l ? 0 : -1 }); ctx.pelos.push(p.id);
          p.perfil([[N(6), cx - 7, cx - 6], [N(8), cx - 8, cx - 5], [N(12), cx - 8, cx - 5], [N(13), cx - 7, cx - 5]]); p.perfil([[N(6), cx + 7, cx + 7], [N(8), cx + 7, cx + 7]]);
          b.d(cx - 3, N(1), 'H'); b.d(cx - 2, N(1), 'H'); b.d(cx - 4, N(2), 'H'); b.d(cx - 1, N(1), 'D'); } },
      jopo: { cejas: 1, oreja: 1, frente(ctx) { const { b, N, cx, hc, pl } = ctx; gorro(ctx, { vol: 1, atras: 12, frente: 6, linea: x => 6, bajo: 10 });
          const p = b.pen(hc, { gr: 91, tono: (x, y, l, r) => x === r ? -1 : y < N(-2) ? 1 : 0 }); ctx.pelos.push(p.id); p.perfil([[N(-3), cx - 1, cx + 4], [N(-2), cx - 3, cx + 7], [N(-1), cx - 4, cx + 7]]);
          b.d(cx + 1, N(-2), 'B'); b.d(cx + 2, N(-2), 'B'); pl(cx + 3, N(-2), cx + 5, N(1)); pl(cx - 1, N(-1), cx, N(3)); } },
    };
    return E[t] || E.corto;
  }
  function lumin(h) { const [r, g, b] = toRGB(h); return r * .3 + g * .59 + b * .11; }
  function mixHex(a, b, t) { const A = toRGB(a), B = toRGB(b); return toHex(A[0] * (1 - t) + B[0] * t, A[1] * (1 - t) + B[1] * t, A[2] * (1 - t) + B[2] * t); }

  // sombra en el piso: chata, opaca y más ancha que los pies (como la referencia)
  function sombra(ctx, x, y, esc, cx, G) {
    ctx.fillStyle = 'rgba(30,26,34,.34)';
    [[-11, 11, -1], [-12, 13, 0], [-10, 11, 1]].forEach(([a, b2, j]) => ctx.fillRect(x + (cx + a) * esc, y + (G + j) * esc, (b2 - a) * esc, esc));
  }
  function dibujar(ctx, sp, x, y, esc, conSombra) {
    const { buf, G, cx } = figura(sp), px = buf.render();
    esc = esc || 1;
    if (conSombra !== false) sombra(ctx, x, y, esc, cx, G);
    for (let j = 0; j < buf.H; j++) for (let i = 0; i < buf.W; i++) { const c = px[j * buf.W + i]; if (c) { ctx.fillStyle = c; ctx.fillRect(x + i * esc, y + j * esc, esc, esc); } }
    return { W: buf.W, H: buf.H };
  }
  root.Figura2 = { figura, dibujar, sombra, rampa, PEINADOS, ARRIBA, ABAJO, CALZADO, ACCES };
})(typeof window !== 'undefined' ? window : globalThis);
