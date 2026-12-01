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
    const gris = s < .1; if (gris) { h = 330; s = Math.max(s, .06); }
    const sk = piel(h, s), calido = h < 80 || h >= 300;
    const caida = l < .3 ? .07 : Math.max(.09, Math.min(sk ? .12 : .18, l * .42));
    const hD = gris ? 330 : calido ? hacia(h, 12, sk ? 8 : 20) : hacia(h, 232, 12);
    const sD = gris ? s * 1.3 : s * (sk ? .8 : calido ? .62 : .85);
    const luz = l < .3 ? .12 : .09;
    const r = {
      B: hsl2hex(hacia(h, 50, 10), Math.min(1, s * 1.05), Math.min(.96, l + luz + .08)),
      H: hsl2hex(hacia(h, 50, 6), Math.min(1, s * 1.05), Math.min(.93, l + luz)),
      M: hex,
      D: hsl2hex(hD, sD, l - caida),
      X: hsl2hex(hacia(hD, calido ? 0 : 245, 8), sD * .9, Math.max(l < .3 ? .1 : .07, l - caida * 1.75)),
      O: mixHex(hsl2hex(h, Math.min(.4, s * .6), .1), '#1c1420', .65),
    };
    return (RAMPAS[hex] = r);
  }

  /* ---------- buffer de regiones ---------- */
  function Buf(W, H) {
    this.W = W; this.H = H; const n = W * H;
    this.id = new Int16Array(n).fill(-1); this.z = new Int16Array(n); this.gr = new Int16Array(n); this.col = new Array(n).fill(null);
    this.modo = new Uint8Array(n); this.det = []; this.nid = 0;
  }
  Buf.prototype.at = function (x, y) { return (x < 0 || y < 0 || x >= this.W || y >= this.H) ? -1 : this.id[y * this.W + x]; };
  // grupo: regiones del mismo grupo no se separan con línea (piel con piel, por ejemplo)
  // modo: 1 = volumen de cilindro, 2 = plano (solo luz arriba y sombra proyectada), 0 = sin sombrear
  Buf.prototype.pen = function (col, o) {
    o = o || {}; const b = this, id = b.nid++, gr = o.gr == null ? id + 1000 : o.gr, modo = o.modo == null ? 1 : o.modo;
    const P = {
      id,
      px(x, y) { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= b.W || y >= b.H) return; const i = y * b.W + x;
        if (o.solo && !o.solo.includes(b.id[i])) return;
        b.id[i] = id; b.z[i] = id; b.gr[i] = gr; b.col[i] = typeof col === 'function' ? col(x, y) : col; b.modo[i] = modo; },
      fila(y, x0, x1) { for (let x = Math.round(x0); x <= Math.round(x1); x++) P.px(x, y); return P; },
      // perfil: lista de [y, xIzq, xDer]; interpola entre puntos y llena cada fila
      perfil(pts) {
        for (let k = 0; k < pts.length - 1; k++) { const [ya, la, ra] = pts[k], [yb, lb, rb] = pts[k + 1];
          for (let y = ya; y <= yb; y++) { const t = yb === ya ? 0 : (y - ya) / (yb - ya); P.fila(y, la + (lb - la) * t, ra + (rb - ra) * t); } }
        return P;
      },
      rect(x, y, w, h) { for (let j = 0; j < h; j++) P.fila(y + j, x, x + w - 1); return P; },
      ell(cx, cy, rx, ry) { for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) { const dx = (x + .5 - cx) / rx, dy = (y + .5 - cy) / ry; if (dx * dx + dy * dy <= 1) P.px(x, y); } return P; },
      linea(x0, y0, x1, y1) { const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1); for (let i = 0; i <= n; i++) P.px(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); return P; },
      poly(pts) {
        let y0 = 1e9, y1 = -1e9, x0 = 1e9, x1 = -1e9; pts.forEach(p => { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); });
        for (let y = Math.floor(y0); y <= y1; y++) for (let x = Math.floor(x0); x <= x1; x++) { const px = x + .5, py = y + .5; let ins = false;
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) ins = !ins; }
          if (ins) P.px(x, y); }
        return P;
      },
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
      const z = this.z[i];
      let xl = x, xr = x; while (this.at(xl - 1, y) === id) xl--; while (this.at(xr + 1, y) === id) xr++;
      const w = xr - xl + 1, up = this.at(x, y - 1), lf = this.at(x - 1, y);
      let t = 0; // 2 brillo, 1 luz, 0 medio, -1 sombra, -2 sombra fuerte
      if (m === 1 && w >= 3) {
        const anchoLuz = w >= 7 ? 2 : 1;
        if (x - xl < anchoLuz) t = 1;
        else if (xr - x < Math.max(1, Math.round(w * .3))) t = -1;
      } else if (m === 2) { if (x === xr && w > 2) t = -1; }
      if (up !== id) { if (up >= 0 && this.z[i - W] > z) t = Math.min(t, 0) - 1; else if (t >= 0 && x - xl < w * .6) t = Math.max(t, 1) + (m === 1 && x - xl < 2 && w > 3 ? 1 : 0); }
      if (lf >= 0 && lf !== id && this.z[i - 1] > z && this.gr[i - 1] !== this.gr[i]) t = Math.min(t, -1);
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
        lin[i] = rampa(this.col[i]).O; break;
      }
    }
    for (const [x, y, c] of this.det) { if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = y * W + x;
      if (c[0] === '#') lin[i] = c; else if (this.id[i] >= 0) lin[i] = rampa(this.col[i])[c]; }
    // contorno exterior oscuro, del color de lo que bordea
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

  /* ---------- figura ---------- */
  function figura(sp) {
    const W = 48, H = 86, b = new Buf(W, H), cx = 24;
    const cu = sp.cuerpo || {}, fem = cu.tipo !== 'masc', ancho = cu.ancho || 0, alto = cu.alto || 0;
    const acc = sp.acc || [], tiene = a => acc.includes(a);
    // medidas
    const G = 80;                                   // piso (fila de la suela)
    const ankle = G - 5;                            // tobillo
    const legLen = 29 + alto * 3;
    const legTop = ankle - legLen;                  // arranque de las piernas (cadera)
    const oy = legTop - 34;                         // corrimiento del cuerpo de arriba respecto del molde
    const Y = y => y + oy;
    const sh = (fem ? 6 : 7) + ancho, wa = (fem ? 5 : 6) + ancho, hp = (fem ? 6 : 6) + ancho;
    const aw = (fem ? 3 : 4) + (ancho > 1 ? 1 : 0);
    const SK = 1, sk = sp.piel, hc = sp.pelo.c;
    const top = sp.arriba, bot = sp.abajo, sho = sp.calzado;
    const tT = top.t, bT = top.t === 'vestido' ? 'vestido' : bot.t;

    /* -- capa trasera -- */
    const pel = estiloPelo(sp.pelo.t);
    if (tiene('mochila')) b.pen(sp.mochilaCol || '#4a6b8a').perfil([[Y(21), cx - sh - 1, cx + sh + 2], [Y(33), cx - sh - 1, cx + sh + 2]]);
    const hy = Y(-3), Hh = n => hy + n;              // cabeza grande: 20 filas desde hy
    if (pel.atras) pel.atras(b.pen(hc), Hh, cx, b, hc);
    if (tiene('atada')) { const c = sp.atadaCol || '#3e5a3e'; b.pen(c).perfil([[legTop, cx - hp - 1, cx + hp], [legTop + 9, cx - hp - 2, cx + hp + 1], [legTop + 11, cx - hp - 1, cx + hp]]); }

    /* -- brazo lejano (derecha) -- */
    const brazoLejos = [[Y(20), cx + sh - 3, cx + sh - 1 + (aw - 3)], [Y(29), cx + sh - 2, cx + sh + (aw - 3)], [Y(37), cx + sh - 2, cx + sh + (aw - 3)]];
    const manoLejos = [[Y(37), cx + sh - 2, cx + sh + (aw - 3)], [Y(38), cx + sh - 2, cx + sh + 1 + (aw - 3)], [Y(40), cx + sh - 2, cx + sh + 1 + (aw - 3)], [Y(41), cx + sh - 1, cx + sh + (aw - 3)]];
    /* -- brazo cercano (izquierda) -- */
    const brazoCerca = [[Y(20), cx - sh - (aw - 3), cx - sh + 2], [Y(29), cx - sh - 1 - (aw - 3), cx - sh + 1], [Y(37), cx - sh - 1 - (aw - 3), cx - sh + 1]];
    const manoCerca = [[Y(37), cx - sh - 1 - (aw - 3), cx - sh + 1], [Y(38), cx - sh - 2 - (aw - 3), cx - sh + 1], [Y(40), cx - sh - 2 - (aw - 3), cx - sh + 1], [Y(41), cx - sh - 1 - (aw - 3), cx - sh]];

    const mangaHasta = { remera: Y(25), crop: Y(25), rayada: Y(25), chomba: Y(25), vestido: Y(24), musculosa: null, camisa: Y(32), abierta: Y(26), buzo: Y(36), campera: Y(36), sweater: Y(36), saco: Y(36) }[tT];
    const colM = tT === 'abierta' ? top.c : top.c;
    const tela = (c, pat) => pat === 'rayas' ? ((x, y) => ((y - Y(19)) % 3 === 2 ? (top.c2 || '#f2efe6') : c)) : c;
    function brazo(pts, mano, lejos) {
      const piel = b.pen(sk, { gr: SK }); piel.perfil(pts); piel.perfil(mano);
      if (mangaHasta) {
        const m = b.pen(tela(colM, tT === 'rayada' ? 'rayas' : null), { gr: 50 });
        const hasta = mangaHasta, ext = tT === 'remera' || tT === 'crop' || tT === 'rayada' || tT === 'chomba' || tT === 'abierta' ? 1 : 0;
        const ptsM = pts.filter(p => p[0] <= hasta).concat([[hasta, ...interp(pts, hasta)]]);
        m.perfil(ptsM.map(([y, l, r]) => [y, l - (lejos ? 0 : ext), r + (lejos ? ext : 0)]));
        // puño o manga arremangada
        const [l, r] = interp(pts, hasta);
        if (['camisa', 'abierta'].includes(tT)) { b.pen(top.c, { gr: 50 }).fila(hasta, l - 1, r + 1); b.d(l, hasta - 1, 'B'); }
        if (['buzo', 'sweater', 'campera'].includes(tT)) { b.pen(top.c, { gr: 50, modo: 2 }).fila(hasta, l, r).fila(hasta - 1, l, r); }
        // pliegue del codo
        if (hasta > Y(30)) { b.d(lejos ? r - 1 : l + 1, Y(29), 'D'); b.d(lejos ? r - 2 : l + 2, Y(30), 'D'); }
      }
      if (!lejos && tiene('reloj')) { const [l, r] = interp(pts, Y(36)); b.pen('#2e2b30', { gr: 60, modo: 2 }).fila(Y(36), l, r); b.d(l + 1, Y(36), '#d8d2c0'); }
      if (!lejos && tiene('pulsera')) { const [l, r] = interp(pts, Y(36)); b.pen(sp.accCol || '#e8b23a', { gr: 61, modo: 2 }).fila(Y(36), l, r); }
      // dedos del puño
      const ym = mano[1][0]; b.d(mano[1][1] + 1, ym + 1, 'D'); b.d(mano[1][1] + 1, ym + 2, 'D');
    }
    brazo(brazoLejos, manoLejos, true);

    /* -- piernas -- */
    const kn = legTop + Math.round(legLen * .55);
    const pCerca = [[legTop, cx - hp, cx - 1], [legTop + 6, cx - hp, cx - 1], [kn - 2, cx - hp + 1, cx - 2], [kn + 3, cx - hp + 1, cx - 2], [ankle - 4, cx - hp + 2, cx - 2], [ankle, cx - hp + 2, cx - 2]];
    const pLejos = [[legTop, cx, cx + hp - 1], [legTop + 6, cx, cx + hp - 1], [kn - 2, cx + 1, cx + hp - 1], [kn + 3, cx + 2, cx + hp - 1], [ankle - 4, cx + 2, cx + hp - 1], [ankle - 1, cx + 2, cx + hp - 2]];
    const angosto = bT === 'calza';
    const ancha = bT === 'pantalon' || bT === 'cargo' || bT === 'jogging';
    function pierna(pts, lejos) {
      const pp = pts.map(([y, l, r]) => [y, l - (ancha && y > legTop + 4 ? (lejos ? 0 : 1) : 0), r + (ancha && y > legTop + 4 ? (lejos ? 1 : 0) : 0)]);
      b.pen(sk, { gr: SK }).perfil(pts);
      let hasta = { jean: ankle - 1, calza: ankle - 1, pantalon: ankle, jogging: ankle - 1, cargo: ankle - 1, short: legTop + 6, pollera: legTop, vestido: legTop }[bT];
      if (hasta > legTop) {
        const c = bot.c, pen = b.pen(c, { gr: 70 });
        pen.perfil((angosto ? pts : pp).filter(p => p[0] <= hasta).concat([[hasta, ...interp(angosto ? pts : pp, hasta)]]));
        const [l, r] = interp(pp, hasta);
        if (bT === 'jean') { b.pen(c, { gr: 70, modo: 2 }).fila(hasta, l - 1, r + 1).fila(hasta - 1, l - 1, r + 1); b.d(l, hasta - 1, 'B'); b.d(l + 1, hasta - 1, 'H'); }
        if (bT === 'jogging') b.pen(c, { gr: 70, modo: 2 }).fila(hasta, l, r).fila(hasta - 1, l, r);
        // arrugas: entrepierna, rodilla, tobillo
        if (bT !== 'short' && bT !== 'calza') {
          b.d(lejos ? l + 1 : r - 1, legTop + 3, 'D'); b.d(lejos ? l + 2 : r - 2, legTop + 4, 'D');
          const [kl, kr] = interp(pp, kn); b.d(kl + 1, kn, 'D'); b.d(kl + 2, kn + 1, 'D'); b.d(kr - 1, kn - 1, 'D');
          if (bT === 'jean' || bT === 'pantalon') { const [al] = interp(pp, ankle - 4); b.d(al + 1, ankle - 4, 'D'); b.d(al + 2, ankle - 3, 'D'); }
        }
        if (bT === 'cargo') { const [ml, mr] = interp(pp, kn - 5); b.pen(c, { gr: 71, modo: 2 }).rect(lejos ? mr - 2 : ml, kn - 6, 3, 4); }
        if (bT === 'calza') { const [kl] = interp(pts, kn); b.d(kl + 1, kn, 'H'); }
      }
      if (sp.medias) { const [l, r] = interp(pts, ankle - 1); b.pen('#f0eee8', { gr: 72 }).fila(ankle - 1, l, r).fila(ankle, l, r); }
      zapato(interp(pts, ankle), lejos);
    }
    function zapato([l, r], lejos) {
      const y0 = ankle + (lejos ? 0 : 1) - 1, c = sho.c, t = sho.t;
      if (t === 'botas') b.pen(c, { gr: 80 }).perfil([[ankle - 6, l, r], [ankle, l, r]]);
      const zp = [[y0, l, r], [y0 + 1, l - 1, r + 1], [y0 + 2, l - 1, r + 2], [y0 + 3, l - 1, r + 3], [y0 + 4, l - 1, r + 3]];
      const pz = b.pen(c, { gr: 80 }); pz.perfil(zp);
      const suela = sho.s || (t === 'zapatillas' ? '#f2efe6' : t === 'urbanas' ? '#e8c24a' : rampa(c).X);
      b.pen(suela, { gr: 81, modo: 2 }).fila(y0 + 5, l - 1, r + 3);
      if (t === 'zapatillas' || t === 'urbanas') { b.d(r, y0 + 1, sho.c2 || '#f2efe6'); b.d(r + 1, y0 + 2, sho.c2 || '#f2efe6'); b.d(r + 2, y0 + 3, sho.c2 || '#f2efe6'); b.d(l + 1, y0 + 1, 'H'); b.d(l, y0 + 3, 'D'); b.d(l + 1, y0 + 4, 'D'); }
      if (t === 'zapatos') b.d(r + 2, y0 + 3, 'B');
      if (t === 'urbanas') { const sc = sho.s || '#e8c24a'; for (let x = l; x <= r + 1; x++) b.d(x, y0 + 4, rampa(sc).D); b.d(r + 2, y0 + 4, sc); b.d(r + 3, y0 + 4, sc); }
    }
    pierna(pLejos, true);
    pierna(pCerca, false);
    // cadera
    if (['jean', 'calza', 'pantalon', 'jogging', 'cargo', 'short'].includes(bT)) {
      b.pen(bot.c, { gr: 70 }).perfil([[legTop - 3, cx - hp + 1, cx + hp - 2], [legTop - 2, cx - hp, cx + hp - 1], [legTop + 2, cx - hp, cx + hp - 1]]);
      if (bT === 'jean' || bT === 'cargo') { b.d(cx - hp + 2, legTop, 'D'); b.d(cx + hp - 3, legTop, 'D'); b.d(cx, legTop + 1, 'D'); }
    } else {
      const c = bT === 'vestido' ? top.c : bot.c, largo = bT === 'vestido' ? 11 : 10;
      b.pen(c, { gr: 70 }).perfil([[legTop - 2, cx - hp, cx + hp - 1], [legTop + largo, cx - hp - 3, cx + hp + 2]]);
      for (let j = 3; j < largo; j++) { b.d(cx - 2 - Math.floor(j / 4), legTop + j, 'D'); b.d(cx + 3 + Math.floor(j / 4), legTop + j, 'D'); }
    }

    /* -- torso -- */
    const yS = Y(19), yW = Y(29), yH = legTop + 1;
    const torso = [[yS, cx - sh + 2, cx + sh - 3], [yS + 1, cx - sh, cx + sh - 1], [yS + 4, cx - sh, cx + sh - 1], [yW, cx - wa, cx + wa - 1], [yH, cx - hp, cx + hp - 1]];
    b.pen(sk, { gr: SK }).perfil(torso);
    const hem = { crop: yW - 1, remera: yH + 1, rayada: yH + 1, musculosa: yH, camisa: yH + 2, abierta: yH + 2, buzo: yH + 2, campera: yH + 2, sweater: yH + 2, saco: yH + 3, chomba: yH + 1, vestido: yH }[tT];
    const interior = tT === 'abierta' ? (top.in || '#f2efe6') : tT === 'campera' ? (top.in || '#f2efe6') : tT === 'saco' ? (top.in || '#f2efe6') : null;
    const torsoTela = torso.filter(p => p[0] <= hem).concat([[hem, ...interp(torso.concat([[hem + 4, cx - hp - 1, cx + hp]]), hem)]]);
    if (interior) {
      // lo de adentro (remera o camisa) y encima las dos mitades abiertas
      const inH = tT === 'abierta' ? Math.min(hem, yW) : hem;
      b.pen(interior, { gr: 51 }).perfil(torsoTela.filter(p => p[0] <= inH).concat([[inH, ...interp(torsoTela, inH)]]));
      if (tT === 'abierta') b.pen(sk, { gr: SK }).fila(yS, cx - 1, cx + 1).perfil([[inH + 1, cx - wa, cx + wa - 1], [yH, cx - hp + 1, cx + hp - 2]]);
      const izq = b.pen(top.c, { gr: 52 }), der = b.pen(top.c, { gr: 52 });
      const vuelo = tT === 'abierta' ? 2 : 0;
      torsoTela.forEach(([y, l, r], k) => { if (k === torsoTela.length - 1) return; });
      for (let y = yS; y <= hem; y++) {
        const [l, r] = interp(torsoTela, y), t = (y - yS) / (hem - yS);
        const abre = tT === 'saco' ? (y < yS + 8 ? 3 - Math.floor((y - yS) / 3) : 0) : tT === 'campera' ? 1 : (y < yS + 2 ? 1 : 2);
        izq.fila(y, l - Math.round(t * t * vuelo), cx - 1 - abre); der.fila(y, cx + 1 + abre, r + Math.round(t * t * vuelo));
      }
      if (tT === 'saco') { for (let y = yS; y < yS + 8; y++) { b.d(cx - 3 + Math.floor((y - yS) / 2.5), y, 'D'); } b.d(cx + 1, yW + 2, '#d8c27a'); if (top.corbata) { b.pen(top.corbata, { gr: 53 }).perfil([[yS, cx, cx + 1], [yS + 2, cx, cx + 1], [yS + 8, cx - 1, cx + 1], [yS + 9, cx, cx]]); } }
      if (tT === 'campera') for (let y = yS + 1; y < hem; y++) { b.d(cx - 2, y, 'X'); }
      if (tT === 'abierta') { b.d(cx - 3, yS + 6, 'D'); b.d(cx - 4, yS + 7, 'D'); b.d(cx + 4, yS + 9, 'D'); b.d(cx - 5, hem - 2, 'D'); }
      // cuello de la camisa abierta
      if (tT === 'abierta' || tT === 'campera') { const cc = b.pen(top.c, { gr: 52 }); cc.linea(cx - 3, yS - 1, cx - 2, yS + 2); cc.linea(cx + 3, yS - 1, cx + 2, yS + 2); }
    } else if (tT !== 'musculosa' || true) {
      const pat = tT === 'rayada' ? 'rayas' : null;
      const pt = b.pen(tela(top.c, pat), { gr: 51 });
      if (tT === 'musculosa') { pt.perfil(torsoTela.map(([y, l, r]) => y < yS + 3 ? [y, l + 2, r - 2] : [y, l, r])); }
      else pt.perfil(torsoTela);
      // escote
      const esc = b.pen(sk, { gr: SK });
      if (['remera', 'crop', 'rayada', 'vestido', 'musculosa'].includes(tT)) esc.perfil([[yS, cx - 2, cx + 2], [yS + 1, cx - 1, cx + 2], [yS + (tT === 'musculosa' || tT === 'crop' ? 2 : 1), cx - 1, cx + 1]]);
      if (tT === 'chomba') { esc.perfil([[yS, cx - 1, cx + 2], [yS + 2, cx, cx + 1]]); const cc = b.pen(top.c2 || top.c, { gr: 52, modo: 2 }); cc.linea(cx - 3, yS, cx - 1, yS + 2); cc.linea(cx + 4, yS, cx + 2, yS + 2); b.d(cx + 1, yS + 3, 'X'); b.d(cx + 1, yS + 5, 'X'); }
      if (tT === 'camisa') { esc.perfil([[yS, cx - 1, cx + 2], [yS + 2, cx, cx + 1]]); const cc = b.pen(top.c, { gr: 52, modo: 2 }); cc.linea(cx - 3, yS - 1, cx - 1, yS + 2); cc.linea(cx + 4, yS - 1, cx + 2, yS + 2); for (let y = yS + 3; y < hem; y += 3) b.d(cx + 1, y, 'X'); for (let y = yS + 3; y < hem; y++) if ((y - yS) % 3) b.d(cx + 1, y, 'D'); }
      if (tT === 'buzo') { b.pen(top.c, { gr: 54, modo: 2 }).perfil([[yS - 2, cx - 4, cx + 3], [yS + 1, cx - 4, cx + 4]]); esc.perfil([[yS - 1, cx - 1, cx + 2], [yS, cx - 1, cx + 2]]);
        b.d(cx, yS + 2, '#f2efe6'); b.d(cx, yS + 3, '#f2efe6'); b.d(cx + 2, yS + 2, '#f2efe6'); b.d(cx + 2, yS + 3, '#f2efe6'); b.d(cx + 2, yS + 4, '#f2efe6');
        b.pen(top.c, { gr: 55, modo: 2 }).perfil([[hem - 6, cx - 3, cx + 3], [hem - 3, cx - 4, cx + 4]]); b.pen(top.c, { gr: 56, modo: 2 }).fila(hem, interp(torsoTela, hem)[0], interp(torsoTela, hem)[1]); }
      if (tT === 'sweater') { esc.perfil([[yS, cx - 1, cx + 2], [yS + 1, cx, cx + 1]]); b.pen(top.c, { gr: 56, modo: 2 }).fila(hem, interp(torsoTela, hem)[0], interp(torsoTela, hem)[1]).fila(hem - 1, interp(torsoTela, hem)[0], interp(torsoTela, hem)[1]); for (let x = cx - 3; x <= cx + 3; x += 2) b.d(x, yS + 5, 'H'); }
      // pliegues de la remera y busto
      if (['remera', 'crop', 'rayada', 'vestido', 'musculosa', 'chomba'].includes(tT)) {
        if (fem) { b.d(cx - 3, yS + 4, 'H'); b.d(cx - 2, yS + 4, 'H'); b.d(cx + 1, yS + 7, 'D'); b.d(cx + 2, yS + 7, 'D'); }
        if (hem > yW + 2) { b.d(cx - 2, hem - 2, 'D'); b.d(cx - 1, hem - 1, 'D'); }
      }
    }
    if (tT === 'crop') { b.d(cx - 1, yW + 2, rampa(sk).D); } // ombligo
    if (tiene('cinto') && ['jean', 'pantalon', 'cargo', 'calza'].includes(bT) && (hem <= yH + 1 || tT === 'crop')) { const yy = legTop - 2; b.pen('#3a2a24', { gr: 73, modo: 2 }).fila(yy, cx - hp, cx + hp - 1); b.d(cx, yy, '#d8b45a'); }
    if (tiene('atada')) {
      const c = sp.atadaCol || '#3e5a3e', a = b.pen(c, { gr: 74 });
      a.perfil([[legTop - 1, cx - hp - 1, cx + hp], [legTop + 1, cx - hp - 1, cx + hp]]);
      a.perfil([[legTop + 1, cx - 2, cx + 1], [legTop + 3, cx - 2, cx + 2]]); // nudo
      a.perfil([[legTop + 3, cx - 3, cx - 1], [legTop + 9, cx - 4, cx - 2]]); a.perfil([[legTop + 3, cx + 1, cx + 3], [legTop + 8, cx + 1, cx + 3]]);
      b.d(cx - 1, legTop + 2, 'X');
    }
    if (tiene('bufanda')) { const c = sp.accCol || '#c8453a', bf = b.pen(c, { gr: 75 }); bf.perfil([[yS - 2, cx - 4, cx + 3], [yS + 1, cx - 4, cx + 3]]); bf.perfil([[yS + 1, cx - 3, cx - 1], [yS + 8, cx - 3, cx - 1]]); }
    if (tiene('mochila')) { const c = sp.mochilaCol || '#4a6b8a', t1 = b.pen(rampa(c).D, { gr: 76, modo: 2 }); t1.perfil([[yS, cx - sh + 1, cx - sh + 2], [yS + 9, cx - sh + 2, cx - sh + 3]]); t1.perfil([[yS, cx + sh - 2, cx + sh - 1], [yS + 9, cx + sh - 3, cx + sh - 2]]); }

    /* -- brazo cercano -- */
    brazo(brazoCerca, manoCerca, false);

    /* -- cuello y cabeza (grande, como la referencia: ~3,5 cabezas de alto) -- */
    b.pen(sk, { gr: SK, modo: 2 }).rect(cx - 2, Y(15), 4, 4);
    const H_ = Hh;
    const cabeza = [[H_(0), cx - 4, cx + 3], [H_(1), cx - 6, cx + 5], [H_(2), cx - 7, cx + 6], [H_(4), cx - 8, cx + 7], [H_(12), cx - 8, cx + 7], [H_(14), cx - 7, cx + 7], [H_(15), cx - 6, cx + 7], [H_(16), cx - 4, cx + 6], [H_(17), cx - 2, cx + 5], [H_(18), cx, cx + 3]];
    const cab = b.pen(sk, { gr: SK, modo: 2 }); cab.perfil(cabeza);
    // oreja
    b.pen(sk, { gr: SK, modo: 2 }).perfil([[H_(10), cx - 5, cx - 4], [H_(12), cx - 5, cx - 4]]);
    b.d(cx - 4, H_(11), 'D');
    if (tiene('aros')) { b.d(cx - 5, H_(13), '#f0c84a'); b.d(cx - 5, H_(14), '#c8902a'); }
    // sombra del mentón sobre el cuello
    for (let x = cx - 2; x <= cx + 1; x++) b.d(x, Y(16), 'D');
    // barba
    if (tiene('barba')) { const bb = b.pen(hc, { gr: 90, solo: [cab.id], modo: 2 }); bb.perfil([[H_(10), cx - 3, cx - 2], [H_(14), cx - 3, cx - 1]]); bb.perfil([[H_(15), cx - 3, cx + 7], [H_(18), cx - 3, cx + 7]]); }
    if (tiene('barba') || tiene('bigote')) b.pen(hc, { gr: 90, modo: 2 }).fila(H_(15), cx + 1, cx + 6);
    // pelo de adelante
    pel.frente(b.pen(hc, { gr: 91, modo: 2 }), b, H_, cx, sk, hc);
    // ojos: una columna de 2 pixeles de color, bien separados, por la mitad de la cara
    const ojo = sp.ojos || '#2c3e3a', ey = H_(11);
    for (const x of [cx + 1, cx + 5]) { b.d(x, ey, ojo); b.d(x, ey + 1, ojo); }
    if (pel.cejas) { b.d(cx + 1, ey - 2, rampa(hc).X); b.d(cx + 5, ey - 2, rampa(hc).X); b.d(cx + 6, ey - 2, rampa(hc).X); }
    // mejilla y boca, apenas
    b.d(cx + 6, ey + 3, 'D'); if (sp.boca) { b.d(cx + 3, ey + 5, 'D'); b.d(cx + 4, ey + 5, 'D'); }
    if (lumin(sk) < 110) { b.d(cx + 1, ey, mixHex(ojo, '#ffffff', .55)); b.d(cx + 5, ey, mixHex(ojo, '#ffffff', .55)); }
    if (tiene('lentes')) { const lc = sp.lentesCol || '#2a2426';
      for (const x0 of [cx - 1, cx + 3]) { for (let x = x0; x <= x0 + 4; x++) { b.d(x, ey - 1, lc); b.d(x, ey + 2, lc); } b.d(x0, ey, lc); b.d(x0, ey + 1, lc); b.d(x0 + 4, ey, lc); b.d(x0 + 4, ey + 1, lc); b.d(x0 + 1, ey, '#e8eef0'); }
      for (let x = cx - 4; x < cx - 1; x++) b.d(x, ey, lc); }
    if (tiene('gorra')) { const c = sp.accCol || '#c8453a'; b.pen(c, { gr: 92 }).perfil([[H_(-2), cx - 5, cx + 3], [H_(0), cx - 8, cx + 6], [H_(5), cx - 9, cx + 8]]); b.pen(rampa(c).D, { gr: 93, modo: 2 }).fila(H_(6), cx - 1, cx + 11).fila(H_(5), cx + 7, cx + 10); b.d(cx - 1, H_(-1), 'H'); }
    if (tiene('auriculares')) { const c = sp.accCol || '#3a3a44'; b.pen('#2e2b30', { gr: 94, modo: 2 }).perfil([[H_(-2), cx - 5, cx + 3], [H_(-1), cx - 8, cx - 5]]).perfil([[H_(0), cx - 9, cx - 8], [H_(8), cx - 9, cx - 8]]); b.pen(c, { gr: 95 }).perfil([[H_(9), cx - 8, cx - 4], [H_(13), cx - 8, cx - 4]]); }
    return { buf: b, G, cx };
  }

  function interp(pts, y) {
    for (let k = 0; k < pts.length - 1; k++) { const [ya, la, ra] = pts[k], [yb, lb, rb] = pts[k + 1];
      if (y >= ya && y <= yb) { const t = yb === ya ? 0 : (y - ya) / (yb - ya); return [Math.round(la + (lb - la) * t), Math.round(ra + (rb - ra) * t)]; } }
    const p = y < pts[0][0] ? pts[0] : pts[pts.length - 1]; return [p[1], p[2]];
  }

  /* ---------- peinados ---------- */
  // Todos se dibujan sobre la cabeza grande: H(n) = fila n de la cabeza (0 arriba del cráneo, 18 el mentón).
  // casco: cubre el cráneo con un pixel de volumen, salvo la ventana de la cara; linea(x) = primera fila de cara en esa columna.
  function casco(pen, H, cx, o) {
    const top = o.top || 0, lado = o.lado || 10, ancho = o.ancho || 0;
    const forma = [[H(-1 - top), cx - 4, cx + 3], [H(0 - top), cx - 7, cx + 5], [H(2 - Math.min(top, 1)), cx - 9 - ancho, cx + 7 + ancho], [H(4), cx - 9 - ancho, cx + 8 + ancho], [H(Math.min(lado, 12)), cx - 9 - ancho, cx + 8 + ancho]];
    if (lado > 12) forma.push([H(lado), cx - 9 - ancho + Math.round((lado - 12) * (o.nuca == null ? .6 : o.nuca)), cx + 8 + ancho]);
    const caraIzq = cx - 2 + (o.caraIzq || 0);
    for (let k = 0; k < forma.length - 1; k++) { const [ya, la, ra] = forma[k], [yb, lb, rb] = forma[k + 1];
      for (let y = ya; y <= yb; y++) { const t = yb === ya ? 0 : (y - ya) / (yb - ya), l = Math.round(la + (lb - la) * t), r = Math.round(ra + (rb - ra) * t);
        for (let x = l; x <= r; x++) { if (x >= caraIzq && x <= cx + 7 && y >= o.linea(x)) continue; if (x > cx + 7 && y >= H(o.der || 7)) continue; pen.px(x, y); } } }
  }
  // mechones: líneas oscuras que bajan desde la coronilla (lista de [x, y] de arranque y largo)
  function mechones(b, lst) { lst.forEach(([x, y, n, dx]) => { for (let j = 0; j < n; j++) b.d(x + Math.floor(j * (dx || 0) / 2), y + j, 'D'); }); }
  // brillo: arco de luz arriba y atrás, como en la referencia
  function brillo(b, H, cx, top) { const y = H(0) - (top || 0); for (let x = cx - 5; x <= cx - 1; x++) b.d(x, y, 'H'); b.d(cx - 3, y, 'B'); b.d(cx - 2, y, 'B'); b.d(cx - 7, y + 1, 'H'); b.d(cx - 8, y + 2, 'H'); b.d(cx - 8, y + 3, 'H'); b.d(cx + 1, y, 'H'); }
  // flequillo de mechones en punta (como la referencia): fila de cara por columna
  const flecoPuntas = (H, cx, base) => x => H(base + ([1, 0, 1, 0, -1, 0, 1, 0, 0, 1][(x - cx + 2 + 20) % 10] || 0));
  function estiloPelo(t) {
    const E = {
      cola: {
        atras(p, H, cx, b) { p.perfil([[H(3), cx - 11, cx - 6], [H(5), cx - 13, cx - 7], [H(9), cx - 14, cx - 8], [H(13), cx - 14, cx - 8], [H(16), cx - 13, cx - 9], [H(18), cx - 11, cx - 9], [H(19), cx - 10, cx - 9]]);
          b.d(cx - 12, H(6), 'H'); b.d(cx - 13, H(8), 'H'); b.d(cx - 13, H(9), 'H'); b.d(cx - 11, H(10), 'D'); b.d(cx - 10, H(11), 'D'); b.d(cx - 12, H(13), 'D'); b.d(cx - 11, H(14), 'D'); b.d(cx - 10, H(16), 'D'); },
        frente(p, b, H, cx) { casco(p, H, cx, { top: 1, lado: 16, der: 14, caraIzq: 1, nuca: .8, linea: flecoPuntas(H, cx, 8) });
          b.pen('#c8453a', { gr: 96, modo: 2 }).perfil([[H(4), cx - 10, cx - 9], [H(5), cx - 10, cx - 9]]);
          brillo(b, H, cx, 1); mechones(b, [[cx - 1, H(2), 5, 1], [cx + 3, H(3), 4, 1], [cx - 5, H(3), 6, -1], [cx + 6, H(5), 4, 0]]); },
      },
      suelto: {
        atras(p, H, cx, b, hc) { p.perfil([[H(4), cx - 10, cx + 8], [H(10), cx - 11, cx + 8], [H(18), cx - 11, cx + 8], [H(23), cx - 11, cx + 8], [H(25), cx - 10, cx + 7]]);
          [[cx - 10, 26], [cx - 8, 27], [cx - 6, 26], [cx + 5, 26], [cx + 7, 27]].forEach(([x, n]) => p.fila(H(n), x - 1, x));
          b.pen(rampa(hc).D, { modo: 2 }).perfil([[H(17), cx - 3, cx + 4], [H(22), cx - 4, cx + 5]]);
          for (let y = H(14); y < H(26); y += 3) { b.d(cx - 9, y, 'D'); b.d(cx - 8, y + 1, 'D'); b.d(cx - 5, y + 2, 'D'); } },
        frente(p, b, H, cx) { casco(p, H, cx, { top: 1, lado: 15, der: 25, caraIzq: 1, nuca: 0, linea: flecoPuntas(H, cx, 8) });
          p.perfil([[H(14), cx + 7, cx + 8], [H(23), cx + 7, cx + 9], [H(25), cx + 8, cx + 9]]);
          brillo(b, H, cx, 1); mechones(b, [[cx - 1, H(2), 5, 1], [cx + 3, H(3), 4, 1], [cx - 5, H(3), 7, -1], [cx + 8, H(12), 11, 0]]);
          for (let y = H(17); y < H(25); y += 3) b.d(cx + 7, y, 'D'); },
      },
      corto: { cejas: 1, frente(p, b, H, cx) { casco(p, H, cx, { top: 1, lado: 9, der: 8, caraIzq: -1, linea: x => H(x < cx + 3 ? 6 : 5) }); brillo(b, H, cx, 1); mechones(b, [[cx, H(2), 4, 1], [cx + 4, H(2), 3, 1], [cx - 5, H(3), 4, -1]]); } },
      flequillo: { atras(p, H, cx) { p.perfil([[H(4), cx - 10, cx + 8], [H(17), cx - 10, cx + 8]]); },
        frente(p, b, H, cx) { casco(p, H, cx, { top: 1, lado: 17, der: 17, caraIzq: 1, nuca: 0, linea: x => H(9 + ((x - cx) % 2 ? 0 : -1)) }); brillo(b, H, cx, 1); mechones(b, [[cx - 1, H(5), 4], [cx + 2, H(5), 4], [cx + 5, H(5), 4], [cx - 5, H(4), 10]]); } },
      rulos: { cejas: 1, frente(p, b, H, cx) { casco(p, H, cx, { top: 2, lado: 11, der: 9, linea: x => H(6) }); for (let i = 0; i < 6; i++) p.ell(cx - 8 + i * 3, H(0) + (i % 2), 2.6, 2.6); p.ell(cx - 9, H(6), 2.4, 2.6); p.ell(cx - 9, H(10), 2.4, 2.4); p.ell(cx + 8, H(4), 2.2, 2.4);
          for (let i = 0; i < 7; i++) { b.d(cx - 8 + i * 2.6, H(1) + (i % 2) * 2, 'D'); b.d(cx - 7 + i * 2.6, H(-1) + (i % 2), 'H'); } b.d(cx - 9, H(8), 'D'); b.d(cx - 10, H(5), 'H'); } },
      rodete: { cejas: 1, atras(p, H, cx, b) { p.ell(cx - 7, H(-1), 4.2, 3.6); b.d(cx - 9, H(-3), 'H'); b.d(cx - 8, H(-3), 'H'); b.d(cx - 6, H(0), 'D'); },
        frente(p, b, H, cx) { casco(p, H, cx, { top: 0, lado: 11, der: 8, linea: x => H(x < cx + 3 ? 6 : 5) }); brillo(b, H, cx, 0); mechones(b, [[cx - 2, H(1), 4, 1], [cx + 2, H(1), 4, 1], [cx - 6, H(2), 6, -1]]); } },
      bob: { atras(p, H, cx) { p.perfil([[H(4), cx - 10, cx + 8], [H(17), cx - 10, cx + 8], [H(18), cx - 9, cx + 7]]); },
        frente(p, b, H, cx) { casco(p, H, cx, { top: 1, lado: 18, der: 18, caraIzq: 1, nuca: 0, linea: flecoPuntas(H, cx, 7) }); p.perfil([[H(9), cx + 7, cx + 9], [H(18), cx + 7, cx + 9]]); brillo(b, H, cx, 1); mechones(b, [[cx - 1, H(2), 5, 1], [cx + 3, H(3), 4, 1], [cx - 6, H(8), 9], [cx + 8, H(10), 7]]); } },
      afro: { cejas: 1, atras(p, H, cx, b) { p.ell(cx - 1, H(6), 13, 12); for (let i = 0; i < 18; i++) b.d(cx - 12 + (i * 7) % 23, H(-4) + (i * 5) % 18, 'D'); },
        frente(p, b, H, cx) { casco(p, H, cx, { top: 2, lado: 11, der: 9, linea: x => H(6) });
          for (let i = 0; i < 12; i++) b.d(cx - 9 + (i * 7) % 17, H(-1) + (i * 5) % 9, 'D'); for (let i = 0; i < 7; i++) b.d(cx - 8 + i * 2, H(-5) + (i % 2), 'H'); } },
      trenza: { atras(p, H, cx) { }, frente(p, b, H, cx) { casco(p, H, cx, { top: 1, lado: 13, der: 9, caraIzq: 1, linea: flecoPuntas(H, cx, 8) });
          for (let y = H(15); y < H(31); y += 3) p.ell(cx - 8 + (y % 2), y, 2.3, 1.9); b.pen('#4a80c6', { gr: 97, modo: 2 }).rect(cx - 9, H(31), 3, 1); brillo(b, H, cx, 1);
          for (let y = H(16); y < H(31); y += 3) b.d(cx - 8, y, 'D'); mechones(b, [[cx - 1, H(2), 5, 1], [cx + 3, H(3), 4, 1]]); } },
      rapado: { cejas: 1, frente(p, b, H, cx, sk, hc) { const pr = b.pen(mixHex(sk, hc, .6), { gr: 91, modo: 2 }); casco(pr, H, cx, { top: 0, lado: 9, der: 7, caraIzq: -1, linea: x => H(4) }); } },
      pelado: { cejas: 1, frente(p, b, H, cx) { p.perfil([[H(6), cx - 8, cx - 7], [H(8), cx - 9, cx - 6], [H(12), cx - 9, cx - 6], [H(13), cx - 8, cx - 6]]); p.perfil([[H(6), cx + 7, cx + 8], [H(8), cx + 7, cx + 8]]); b.d(cx - 3, H(1), 'B'); b.d(cx - 2, H(1), 'B'); } },
      jopo: { cejas: 1, frente(p, b, H, cx) { casco(p, H, cx, { top: 2, lado: 9, der: 7, caraIzq: -1, linea: x => H(5) }); p.perfil([[H(-4), cx - 2, cx + 4], [H(-2), cx - 4, cx + 7], [H(-1), cx - 4, cx + 7]]); brillo(b, H, cx, 3); b.d(cx + 1, H(-3), 'B'); b.d(cx + 2, H(-3), 'B'); mechones(b, [[cx + 3, H(-2), 3, 1], [cx - 1, H(-1), 4, 1]]); } },
    };
    return E[t] || E.corto;
  }
  function lumin(h) { const [r, g, b] = toRGB(h); return r * .3 + g * .59 + b * .11; }
  function mixHex(a, b, t) { const A = toRGB(a), B = toRGB(b); return toHex(A[0] * (1 - t) + B[0] * t, A[1] * (1 - t) + B[1] * t, A[2] * (1 - t) + B[2] * t); }

  // sombra en el piso: chata, opaca y más ancha que los pies (como la referencia)
  function sombra(ctx, x, y, esc, cx, G) {
    ctx.fillStyle = 'rgba(30,26,34,.34)';
    [[-8, 9, -1], [-10, 12, 0], [-9, 11, 1]].forEach(([a, b2, j]) => ctx.fillRect(x + (cx + a) * esc, y + (G + j) * esc, (b2 - a) * esc, esc));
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
