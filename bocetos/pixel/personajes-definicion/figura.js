/* Boceto: personajes pixel con más definición y más piezas para armarlos.
   Un solo modelo paramétrico con tres "estilos" (resolución, cara y contorno). Cada prenda/peinado se dibuja
   como una región; después una pasada sombrea sola (luz arriba a la izquierda, sombra que proyecta lo que está
   encima) y, si el estilo lo pide, agrega un contorno del tono oscuro de cada color. */
(function (root) {
  'use strict';
  const shade = (h, k) => {
    const n = parseInt(h.slice(1, 7), 16), r = n >> 16, g = n >> 8 & 255, b = n & 255;
    const f = v => Math.max(0, Math.min(255, Math.round(k < 1 ? v * k : v + (255 - v) * (k - 1))));
    return '#' + [f(r), f(g), f(b)].map(v => v.toString(16).padStart(2, '0')).join('');
  };
  const mix = (a, b, t) => {
    const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16);
    const c = s => Math.round(((A >> s) & 255) * (1 - t) + ((B >> s) & 255) * t);
    return '#' + [16, 8, 0].map(s => c(s).toString(16).padStart(2, '0')).join('');
  };

  /* ---------------- buffer con regiones ---------------- */
  function Buf(W, H) {
    this.W = W; this.H = H; const n = W * H;
    this.id = new Int16Array(n).fill(-1); this.z = new Int16Array(n); this.col = new Array(n).fill(null);
    this.sh = new Uint8Array(n); this.out = new Array(n).fill(null); this.nid = 0;
  }
  Buf.prototype.pen = function (col, o) {
    o = o || {}; const b = this, id = b.nid++;
    const P = {
      id, z: id, only: o.only || null, shade: o.shade !== false,
      px(x, y) {
        x |= 0; y |= 0; if (x < 0 || y < 0 || x >= b.W || y >= b.H) return;
        const i = y * b.W + x;
        if (P.only && !P.only.includes(b.id[i])) return;
        b.id[i] = id; b.z[i] = id; b.col[i] = typeof col === 'function' ? col(x, y) : col; b.sh[i] = P.shade ? 1 : 0;
      },
      rect(x, y, w, h) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) P.px(x + i, y + j); return P; },
      ell(cx, cy, rx, ry) {
        for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
          const dx = (x + .5 - cx) / rx, dy = (y + .5 - cy) / ry; if (dx * dx + dy * dy <= 1) P.px(x, y);
        } return P;
      },
      poly(pts) {
        let y0 = 1e9, y1 = -1e9, x0 = 1e9, x1 = -1e9;
        pts.forEach(p => { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); });
        for (let y = Math.floor(y0); y <= y1; y++) for (let x = Math.floor(x0); x <= x1; x++) {
          const px = x + .5, py = y + .5; let ins = false;
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, yi] = pts[i], [xj, yj] = pts[j];
            if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) ins = !ins;
          }
          if (ins) P.px(x, y);
        } return P;
      },
      // rectángulo de esquinas redondeadas (radio arriba y abajo por separado)
      rr(x, y, w, h, rt, rb) {
        rb = rb == null ? rt : rb;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
          const r = j < h / 2 ? rt : rb; if (r <= 0) { P.px(x + i, y + j); continue; }
          const cxl = r, cxr = w - r, cy = j < h / 2 ? r : h - r;
          const fx = i + .5, fy = j + .5;
          let ok = true;
          if (fx < cxl && ((j < h / 2 && fy < cy) || (j >= h / 2 && fy > cy))) ok = (fx - cxl) ** 2 + (fy - cy) ** 2 <= r * r;
          if (fx > cxr && ((j < h / 2 && fy < cy) || (j >= h / 2 && fy > cy))) ok = (fx - cxr) ** 2 + (fy - cy) ** 2 <= r * r;
          if (ok) P.px(x + i, y + j);
        } return P;
      },
      line(x0, y0, x1, y1) { const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1); for (let i = 0; i <= n; i++) P.px(Math.round(x0 + (x1 - x0) * i / n), Math.round(y0 + (y1 - y0) * i / n)); return P; },
    };
    return P;
  };
  Buf.prototype.at = function (x, y) { return (x < 0 || y < 0 || x >= this.W || y >= this.H) ? -1 : this.id[y * this.W + x]; };
  Buf.prototype.erase = function (x, y) { if (x < 0 || y < 0 || x >= this.W || y >= this.H) return; this.id[y * this.W + x] = -1; };
  // detalle final: se pinta con su color exacto, después del sombreado
  Buf.prototype.det = function (x, y, c) { if (x < 0 || y < 0 || x >= this.W || y >= this.H || !c) return; this.out[y * this.W + x] = c; };

  Buf.prototype.render = function (S) {
    const W = this.W, H = this.H, fin = new Array(W * H).fill(null);
    const L = S.luz || 1.18, D = S.sombra || .8, X = S.sombra2 || .64;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, id = this.id[i]; if (id < 0) continue;
      const base = this.col[i]; if (!this.sh[i]) { fin[i] = base; continue; }
      const z = this.z[i], up = this.at(x, y - 1), lf = this.at(x - 1, y), rt = this.at(x + 1, y), dn = this.at(x, y + 1);
      const zz = (xx, yy) => this.z[yy * W + xx];
      let t = 0;
      if (up !== id) t = (up < 0 || zz(x, y - 1) < z) ? 1 : -1;
      if (lf !== id) { if (lf >= 0 && zz(x - 1, y) > z) t = -1; else if (t >= 0) t = 1; }
      if (rt !== id) t = t > 0 ? 0 : t - 1;
      if (dn !== id && t <= 0 && up === id) t -= 1;
      if (t < -2) t = -2;
      fin[i] = t === 1 ? shade(base, L) : t === 0 ? base : t === -1 ? shade(base, D) : shade(base, X);
    }
    for (let i = 0; i < W * H; i++) if (this.out[i]) fin[i] = this.out[i];
    if (S.contorno) {
      const res = fin.slice();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x; if (fin[i]) continue;
        const v = [[x + 1, y, .5], [x, y + 1, .5], [x - 1, y, .42], [x, y - 1, .42]];
        for (const [a, b, k] of v) {
          if (a < 0 || b < 0 || a >= W || b >= H) continue; const c = fin[b * W + a];
          if (c && this.id[b * W + a] >= 0) { res[i] = mix(shade(c, k), S.contorno, .35); break; }
        }
      }
      return res;
    }
    return fin;
  };

  /* ---------------- estilos (los tres bocetos) ---------------- */
  const ESTILOS = {
    definida: { nombre: 'Definida', W: 44, H: 64, hw: 11, hh: 12, cuello: 2, hombros: 16, cadera: 12, torso: 15, pierna: 21, zapato: 3, brazo: 4, mano: 3,
      cara: 1, contorno: null, rCab: [4, 5] },
    detallada: { nombre: 'Detallada', W: 56, H: 82, hw: 14, hh: 16, cuello: 3, hombros: 20, cadera: 15, torso: 19, pierna: 27, zapato: 4, brazo: 5, mano: 4,
      cara: 2, contorno: '#1a1820', rCab: [5, 6] },
    caracter: { nombre: 'Con carácter', W: 52, H: 68, hw: 20, hh: 20, cuello: 1, hombros: 17, cadera: 14, torso: 14, pierna: 14, zapato: 4, brazo: 5, mano: 4,
      cara: 3, contorno: '#1a1820', rCab: [8, 9] },
  };

  const OSC = '#241f2a';

  function geo(E, cu) {
    cu = cu || {};
    const ancho = cu.ancho || 0, alto = cu.alto || 0, k = E.hw / 11;
    const g = { E };
    g.cx = Math.floor(E.W / 2);
    g.sh = E.hombros + Math.round(ancho * 3 * k); g.hip = E.cadera + Math.round(ancho * 2.5 * k);
    g.leg = E.pierna + Math.round(alto * 3 * k * (E.pierna / 21)); g.torso = E.torso + Math.round(alto * 1 * k) + (ancho > 0 ? Math.round(k) : 0);
    g.ground = E.H - 2;
    g.shoeTop = g.ground - E.zapato + 1; g.legTop = g.shoeTop - g.leg; g.torsoTop = g.legTop - g.torso;
    g.neckTop = g.torsoTop - E.cuello; g.hy = g.neckTop - E.hh + 1; g.hx = g.cx - Math.floor(E.hw / 2);
    g.hw = E.hw; g.hh = E.hh;
    g.L = g.cx - Math.floor(g.sh / 2); g.R = g.L + g.sh;
    g.L2 = g.cx - Math.floor(g.hip / 2); g.R2 = g.L2 + g.hip;
    g.aw = E.brazo + (ancho > 0 ? 1 : 0);
    g.handY = g.legTop + Math.round(g.leg * .32);
    return g;
  }

  /* ---------------- peinados ---------------- */
  // gorro de pelo: lo que cae del óvalo de la cabeza agrandado por arriba de la línea del pelo,
  // más patillas. linea(x) devuelve la y de la línea del pelo para cada columna.
  function casco(b, g, pen, o) {
    o = o || {};
    const { hx, hy, hw, hh } = g, ext = o.ext == null ? 1 : o.ext, top = o.top || 0;
    const tmp = new Buf(b.W, b.H), pt = tmp.pen('#000');
    pt.rr(hx - ext, hy - ext - top, hw + 2 * ext, hh + 2 * ext + top, Math.round(hw * .45) + ext, Math.round(hw * .3));
    const linea = o.linea || (() => hy + Math.round(hh * (o.hl || .3)));
    for (let y = 0; y < b.H; y++) for (let x = 0; x < b.W; x++) {
      if (tmp.at(x, y) < 0) continue;
      const lado = x < hx + 2 ? (o.izq == null ? .52 : o.izq) : x >= hx + hw - 1 ? (o.der == null ? .36 : o.der) : null;
      const lim = lado != null ? Math.max(linea(x), hy + Math.round(hh * lado)) : linea(x);
      if (y < lim) pen.px(x, y);
    }
  }
  const PEINADOS = {
    corto: { f(b, g, P) { casco(b, g, P.f); } },
    raya: { f(b, g, P) { const { hx, hy, hw, hh } = g; casco(b, g, P.f, { top: 1, linea: x => hy + Math.round(hh * (x < hx + hw * .35 ? .22 : .22 + .2 * (x - hx - hw * .35) / (hw * .65))) });
      const xr = hx + Math.round(hw * .3); for (let y = hy - 1; y < hy + Math.round(hh * .15); y++) b.det(xr, y, shade(P.c, 1.35)); } },
    flequillo: { f(b, g, P) { const { hx, hy, hh } = g; casco(b, g, P.f, { linea: x => hy + Math.round(hh * .42) + ((x - hx) % 3 === 2 ? -1 : 0) }); } },
    jopo: { f(b, g, P) { const { hx, hy, hw, hh } = g; casco(b, g, P.f, { top: Math.round(hh * .25), hl: .26 });
      const s = Math.max(2, Math.round(hw * .2)); for (let i = 0; i < 3; i++) P.f.poly([[hx + 1 + i * s * 1.3, hy - 1], [hx + 1 + i * s * 1.3 + s * 1.6, hy - 1], [hx + i * s * 1.3 + s * 2.6, hy - Math.round(hh * .35) - 1 + i]]); } },
    rulos: { tex: 1, f(b, g, P) { const { hx, hy, hw, hh } = g, r = Math.max(2, hw * .2);
      casco(b, g, P.f, { hl: .26, izq: .45, der: .3 });
      for (let i = 0; i <= 4; i++) P.f.ell(hx + hw * i / 4, hy + r * .3 - (i > 0 && i < 4 ? r * .5 : -r * .4), r, r); } },
    afro: { tex: 1, b(b, g, P) { const { hx, hy, hw, hh } = g; P.b.ell(hx + hw / 2, hy + hh * .3, hw * .92, hh * .8); },
      f(b, g, P) { casco(b, g, P.f, { hl: .26, izq: .7, der: .55, ext: 2 }); } },
    bob: { b(b, g, P) { const { hx, hy, hw, hh } = g; P.b.rr(hx - 2, hy, hw + 4, Math.round(hh * 1.02), 2, 2); },
      f(b, g, P) { const { hx, hy, hw, hh } = g; casco(b, g, P.f, { hl: .34, izq: .98, der: .9, ext: 2 }); } },
    largo: { b(b, g, P) { const { hx, hy, hw, hh } = g; P.b.rr(hx - 2, hy + 2, hw + 4, g.torsoTop - hy + Math.round(g.torso * .55), 2, 3); },
      f(b, g, P) { casco(b, g, P.f, { hl: .3, izq: 1.1, der: .95, ext: 2 }); } },
    ondas: { b(b, g, P) { const { hx, hy, hw, hh } = g, y1 = g.torsoTop + Math.round(g.torso * .6);
      const pts = [[hx - 1, hy]]; for (let y = hy + 2; y <= y1; y += 3) pts.push([hx - 3 + ((y / 3 | 0) % 2), y]);
      pts.push([hx + hw / 2, y1 + 1]); for (let y = y1; y >= hy + 2; y -= 3) pts.push([hx + hw + 3 - ((y / 3 | 0) % 2), y]); pts.push([hx + hw + 1, hy]); P.b.poly(pts); },
      f(b, g, P) { const { hx, hy, hw, hh } = g; casco(b, g, P.f, { top: 1, izq: 1.05, der: .9, ext: 2, linea: x => hy + Math.round(hh * (x < hx + hw * .55 ? .38 - .14 * (x - hx) / (hw * .55) : .24)) }); } },
    cola: { b(b, g, P) { const { hx, hy, hh } = g, w = Math.max(3, Math.round(g.hw * .3));
      P.b.poly([[hx - 1, hy + hh * .3], [hx - 1 - w, hy + hh * .5], [hx - 2 - w, hy + hh * 1.35], [hx - 1, hy + hh * 1.5], [hx + 1, hy + hh * .5]]); },
      f(b, g, P) { const { hx, hy, hh } = g; casco(b, g, P.f, { hl: .28, izq: .45 }); P.acc(c => c.rect(hx - 2, hy + Math.round(hh * .38), 2, 2)); } },
    rodete: { f(b, g, P) { const { hx, hy, hw, hh } = g; P.f.ell(hx + hw * .42, hy - hh * .12, hw * .3, hh * .26); casco(b, g, P.f, { hl: .28, izq: .45 });
      P.acc(c => c.rect(hx + Math.round(hw * .3), hy + 1 - Math.round(hh * .02), Math.max(2, Math.round(hw * .28)), 1)); } },
    trenzas: { f(b, g, P) { const { hx, hy, hw, hh } = g;
      casco(b, g, P.f, { hl: .3, izq: .8, der: .7, linea: x => hy + Math.round(hh * .3) });
      const r = Math.max(1.5, hw * .12), xs = [hx - 1 - r, hx + hw + 1 - r];
      xs.forEach((x0, k) => { for (let y = hy + hh * .85; y < g.torsoTop + g.torso * .45; y += r * 1.4) P.f.ell(x0 + r * .5 + ((y | 0) % 2), y, r, r * .9); P.acc(c => c.rect(Math.round(x0), Math.round(g.torsoTop + g.torso * .45), Math.round(r * 2), 1)); }); } },
    colitas: { f(b, g, P) { const { hx, hy, hw, hh } = g; casco(b, g, P.f, { hl: .3, izq: .45 });
      P.b.ell(hx - hw * .12, hy + hh * .45, hw * .2, hh * .3); P.b.ell(hx + hw * 1.12, hy + hh * .45, hw * .2, hh * .3);
      P.acc(c => { c.rect(hx - 1, hy + Math.round(hh * .2), 2, 2); c.rect(hx + hw - 1, hy + Math.round(hh * .2), 2, 2); }); } },
    cresta: { f(b, g, P) { const { hx, hy, hw, hh } = g;
      P.f.rr(hx + Math.round(hw * .32), hy - Math.round(hh * .3), Math.max(3, Math.round(hw * .3)), Math.round(hh * .45), 1, 0); } , rapadoLados: 1 },
    rastas: { b(b, g, P) { const { hx, hy, hw } = g, y1 = g.torsoTop + Math.round(g.torso * .5), s = Math.max(2, Math.round(hw * .16));
      for (let x = hx - 2, k = 0; x < hx + hw + 2; x += s + 1, k++) P.b.rect(x, hy + 2, s, y1 - hy - 2 - (k % 2) * 2); },
      f(b, g, P) { const { hx, hw } = g; casco(b, g, P.f, { hl: .3, izq: .9, der: .8, ext: 2 }); } },
    pelado: { f(b, g, P) { const { hx, hy, hw, hh } = g; P.f.rect(hx - 1, hy + Math.round(hh * .25), 2, Math.round(hh * .3)); P.f.rect(hx + hw - 1, hy + Math.round(hh * .25), 1, Math.round(hh * .15)); } },
    rapado: { f(b, g, P) { casco(b, g, P.r, { hl: .26, izq: .5 }); } },
  };

  /* ---------------- partes de arriba ---------------- */
  // manga: 'larga' | 'corta' | 'nada' | '3/4'; cuello: tipo; abierto: muestra la prenda de adentro.
  const ARRIBA = {
    remera: { manga: 'corta', cuello: 'redondo' },
    estampada: { manga: 'corta', cuello: 'redondo', estampa: 1 },
    rayada: { manga: 'corta', cuello: 'redondo', patron: 'rayas' },
    musculosa: { manga: 'nada', cuello: 'ancho' },
    chomba: { manga: 'corta', cuello: 'polo' },
    camisa: { manga: 'larga', cuello: 'camisa', botones: 1 },
    cuadros: { manga: 'larga', cuello: 'camisa', botones: 1, patron: 'cuadros' },
    buzo: { manga: 'larga', cuello: 'capucha', bolsillo: 1, punos: 1 },
    sweater: { manga: 'larga', cuello: 'redondo', punos: 1, patron: 'rombos' },
    polera: { manga: 'larga', cuello: 'alto', punos: 1 },
    cardigan: { manga: 'larga', cuello: 'v', abierto: 'remera', botones: 1, punos: 1 },
    campera: { manga: 'larga', cuello: 'campera', abierto: 'remera', punos: 1, cierre: 1 },
    inflable: { manga: 'larga', cuello: 'alto', patron: 'inflable', punos: 1, cierre: 1 },
    traje: { manga: 'larga', cuello: 'solapa', abierto: 'camisa', corbata: 1 },
    chaleco: { manga: 'larga', mangaCol: '#f2f0ea', cuello: 'v', abierto: 'camisa', botones: 1 },
    jardinero: { manga: 'corta', mangaCol: 'in', pechera: 1 },
    vestido: { manga: 'corta', cuello: 'redondo', vestido: 1 },
  };
  const ABAJO = ['pantalon', 'jean', 'jogging', 'bermuda', 'short', 'pollera', 'larga'];
  const CALZADO = ['zapatillas', 'zapatos', 'botas', 'tacos', 'sandalias', 'borcegos'];
  const ACCES = ['gorra', 'lana', 'boina', 'sombrero', 'vincha', 'auriculares', 'aros', 'bufanda', 'credencial', 'mochila', 'morral', 'reloj', 'taza', 'mono'];

  /* ---------------- figura ---------------- */
  function figura(sp, estilo) {
    const E = ESTILOS[estilo], g = geo(E, sp.cuerpo), b = new Buf(E.W, E.H);
    const { cx, L, R, L2, R2, aw, hx, hy, hw, hh } = g;
    const sk = sp.piel, hc = sp.pelo.c, A = ARRIBA[sp.arriba.t] || ARRIBA.remera;
    const tc = sp.arriba.c, inn = sp.arriba.in || '#f2f0ea';
    const vestido = !!A.vestido, jard = !!A.pechera;
    const abT = vestido ? 'vestido' : sp.abajo.t, lc = jard ? tc : sp.abajo.c;
    const acc = sp.acc || [];
    const tieneAcc = a => acc.includes(a);
    const accCol = sp.accCol || '#e8b23a';
    const lejos = c => shade(c, .84);
    const k = hw / 11;

    // patrón de tela (se sombrea como cualquier región)
    const patron = (base, p, c2) => {
      if (p === 'rayas') { const s = Math.max(2, Math.round(k * 2)); return (x, y) => (Math.floor((y - g.torsoTop) / s) % 2 ? c2 || '#f2f0ea' : base); }
      if (p === 'cuadros') { const s = Math.max(2, Math.round(k * 2)); return (x, y) => { const a = Math.floor(x / s) % 2, bb = Math.floor((y - g.torsoTop) / s) % 2; return a && bb ? shade(base, .62) : a || bb ? shade(base, .82) : base; }; }
      if (p === 'rombos') { const s = Math.max(2, Math.round(k * 2)); return (x, y) => { const yy = y - g.torsoTop - Math.round(g.torso * .25); if (yy < 0 || yy > s * 2) return base; return Math.abs(((x + 100) % (s * 2)) - s) === (yy % (s * 2)) ? c2 || '#f2f0ea' : base; }; }
      if (p === 'inflable') { const s = Math.max(3, Math.round(k * 3)); return (x, y) => ((y - g.torsoTop) % s === s - 1 ? shade(base, .72) : base); }
      return base;
    };

    // ---- capa de atrás: pelo largo, mochila, brazo lejano ----
    const Pp = { c: hc, b: b.pen(hc), f: null, r: null, acc: null };
    const sty = PEINADOS[sp.pelo.t] || PEINADOS.corto;
    if (tieneAcc('mochila')) { const mc = sp.mochilaCol || '#3a6b5a'; b.pen(mc).rr(L - 2, g.torsoTop + 1, g.sh + 4, Math.round(g.torso * .95), 2, 3); }
    if (sty.b) sty.b(b, g, Pp);

    // piernas
    const legW = Math.floor((g.hip - 1) / 2);
    const pierna = (x0, far, izq) => {
      const pantCol = c => far ? lejos(c) : c;
      const skin = b.pen(far ? lejos(sk) : sk);
      const len = g.leg;
      const tipo = abT;
      let tela = null, hasta = 0;
      if (tipo === 'pantalon' || tipo === 'jean' || tipo === 'jogging') { hasta = len; }
      else if (tipo === 'bermuda') hasta = Math.round(len * .58);
      else if (tipo === 'short') hasta = Math.round(len * .33);
      if (hasta) {
        const base = pantCol(lc);
        tela = b.pen(tipo === 'jogging' ? ((x, y) => ((izq ? x === x0 + 1 : x === x0 + legW - 2) && y > g.legTop + 2 ? shade(base, 1.6) : base)) : base);
      }
      for (let j = 0; j < len; j++) {
        const y = g.legTop + j, angosta = j > len * .55;
        const w = angosta ? legW - (k >= 1.6 ? 1 : 1) : legW, x = izq ? x0 : x0 + (legW - w);
        (j < hasta ? tela : skin).rect(izq ? x : x, y, w, 1);
      }
      if (tipo === 'jean' && hasta) { const yb = g.legTop + len - 1; for (let i = 0; i < legW; i++) b.det(x0 + i, yb, shade(lc, 1.25)); b.det(izq ? x0 + legW - 2 : x0 + 1, g.legTop + Math.round(len * .3), shade(lc, 1.3)); }
      if (tipo === 'jogging') { const yb = g.legTop + len - 2; b.pen(shade(pantCol(lc), .8)).rect(x0 + (izq ? 0 : 1), yb, legW - 1, 2); }
      if (sp.medias && (!hasta || hasta < len)) b.pen(far ? '#d8d8dc' : '#f0f0f2').rect(x0 + (izq ? 0 : 1), g.shoeTop - Math.max(2, Math.round(k * 2)), legW - 1, Math.max(2, Math.round(k * 2)));
      // calzado
      zapato(x0 + (izq ? 0 : 1), far);
    };
    const zapato = (x, far) => {
      const t = sp.calzado.t, c = far ? lejos(sp.calzado.c) : sp.calzado.c, zh = E.zapato, zw = legW + Math.max(1, Math.round(k * 1.3));
      const suela = sp.calzado.s || (t === 'zapatillas' ? '#f2f0ea' : shade(sp.calzado.c, .55));
      const y0 = g.shoeTop;
      if (t === 'botas' || t === 'borcegos') {
        const alto = t === 'botas' ? Math.round(g.leg * .38) : Math.round(g.leg * .18);
        b.pen(c).rect(x, y0 - alto, legW - 1, alto);
        if (t === 'borcegos') for (let y = y0 - alto + 1; y < y0; y += 2) b.det(x + Math.floor((legW - 1) / 2), y, shade(c, 1.5));
      }
      if (t === 'sandalias') {
        b.pen(far ? lejos(sk) : sk).rr(x, y0, zw, zh - 1, 0, 1);
        const st = b.pen(c); st.rect(x, y0 + 1, zw, 1); b.pen(suela).rect(x, y0 + zh - 1, zw, 1); return;
      }
      if (t === 'tacos') {
        const p = b.pen(c); p.rr(x, y0, zw - 1, zh - 1, 0, 1); p.rect(x, y0 + zh - 1, 1, 1); p.rect(x + zw - 3, y0 + zh - 1, 2, 1); return;
      }
      const p = b.pen(c); p.rr(x, y0, zw, zh - 1, 1, 0); b.pen(suela).rect(x, y0 + zh - 1, zw, 1);
      if (t === 'zapatillas') { b.det(x + Math.round(zw * .45), y0 + 1, '#f2f0ea'); if (zh > 3) b.det(x + Math.round(zw * .6), y0 + 1, '#f2f0ea'); }
      if (t === 'zapatos') b.det(x + zw - 2, y0 + 1, shade(c, 1.7));
    };
    pierna(R2 - legW, true, false);
    pierna(L2, false, true);

    // cadera (pantalón) / pollera / vestido
    const crotch = Math.max(2, Math.round(g.leg * .14));
    if (abT === 'pantalon' || abT === 'jean' || abT === 'jogging' || abT === 'bermuda' || abT === 'short') b.pen(lc).rect(L2, g.legTop, g.hip, crotch);
    else {
      const pc = vestido ? tc : lc, largo = abT === 'larga' ? Math.round(g.leg * .82) : Math.round(g.leg * .5);
      b.pen(pc).poly([[L2, g.legTop - 1], [R2, g.legTop - 1], [R2 + Math.max(2, Math.round(largo * .45)), g.legTop + largo], [L2 - Math.max(2, Math.round(largo * .45)), g.legTop + largo]]);
      for (let j = 3; j < largo; j += 1) { b.det(cx - 2 - Math.round(j * .1), g.legTop + j, j > 3 ? shade(pc, .8) : null); }
    }

    // brazo lejano (derecha, por detrás del torso)
    const largoBrazo = g.handY - g.torsoTop;
    const mangaLen = A.manga === 'larga' ? largoBrazo - E.mano : A.manga === 'corta' ? Math.round(largoBrazo * .32) : A.manga === '3/4' ? Math.round(largoBrazo * .65) : 0;
    const mangaCol = A.mangaCol === 'in' ? inn : A.mangaCol || tc;
    const mangaPat = A.patron === 'cuadros' || A.patron === 'rayas' || A.patron === 'inflable' ? patron(mangaCol, A.patron, sp.arriba.c2) : mangaCol;
    const brazo = (x, far) => {
      const y0 = g.torsoTop + 1;
      const fc = c => far ? (typeof c === 'function' ? (xx, yy) => lejos(c(xx, yy)) : lejos(c)) : c;
      b.pen(fc(sk)).rr(x, y0, aw, largoBrazo, Math.ceil(aw / 2), Math.min(2, aw / 2));
      if (mangaLen) {
        const mp = b.pen(fc(mangaPat)); mp.rr(x, y0, aw, mangaLen + 1, Math.ceil(aw / 2), 0);
        if (A.punos && A.manga === 'larga') b.pen(fc(shade(mangaCol, .82))).rect(x, y0 + mangaLen - 1, aw, 2);
      }
      if (!far && tieneAcc('reloj')) b.pen('#2c2c34').rect(x, y0 + largoBrazo - E.mano - 1, aw, 1);
      if (!far && tieneAcc('taza')) { const ty = y0 + largoBrazo - E.mano - 1, tw = Math.max(3, Math.round(k * 3)); b.pen('#f2f0ea').rect(x + aw - 1, ty, tw, Math.round(tw * 1.2)); b.pen(accCol).rect(x + aw - 1, ty + 1, tw, 1); }
    };
    brazo(R - 2, true);

    // torso
    const T = b.pen(patron(tc, A.patron, sp.arriba.c2));
    const yT = g.torsoTop, yB = g.legTop + (['polo', 'camisa', 'cuadros', 'chomba'].includes(sp.arriba.t) ? 0 : (vestido ? 0 : 1));
    T.poly([[L + 3, yT], [R - 3, yT], [R, yT + 3], [R2 + .5, yB + 1], [L2 - .5, yB + 1], [L, yT + 3]]);
    // cuello / escote
    const nw = Math.max(3, Math.round(hw * .42)), nx = cx - Math.floor(nw / 2) + 1;
    const cuelloPiel = b.pen(sk);
    cuelloPiel.rect(nx, g.neckTop - 1, nw, E.cuello + 1);
    const cuello = A.cuello;
    if (cuello === 'redondo' || cuello === 'ancho') { const w = cuello === 'ancho' ? nw + 4 : nw + 1; b.pen(sk).rr(cx - Math.floor(w / 2) + 1, yT - 1, w, Math.max(2, Math.round(k * 2)) + (cuello === 'ancho' ? 1 : 0), 0, 2); }
    if (cuello === 'v' || cuello === 'solapa' || cuello === 'campera' || A.abierto) {
      const inner = A.abierto === 'camisa' ? '#f2f0ea' : (A.abierto === 'remera' ? (sp.arriba.c2 || '#f2f0ea') : sk);
      const vw = Math.max(3, Math.round(g.sh * .28)), vd = A.abierto ? g.torso + 1 : Math.round(g.torso * .35);
      const ip = b.pen(inner);
      if (A.abierto && cuello !== 'v' && cuello !== 'solapa') ip.rect(cx - Math.floor(vw / 2) + 1, yT, vw, vd);
      else ip.poly([[cx - vw / 2 + 1, yT], [cx + vw / 2 + 1, yT], [cx + 1.5, yT + (A.abierto ? Math.round(g.torso * .5) : vd)], [cx + .5, yT + (A.abierto ? Math.round(g.torso * .5) : vd)]]);
      if (A.abierto && (cuello === 'v' || cuello === 'solapa')) ip.rect(cx, yT, 2, Math.round(g.torso * .5));
      if (A.abierto === 'remera' && cuello !== 'v') b.pen(sk).rr(cx - Math.floor(nw / 2) + 1, yT - 1, nw, 2, 0, 1);
      if (A.abierto === 'camisa') { const cp = b.pen('#e6e3da'); cp.poly([[cx - nw / 2, yT - 1], [cx + 1, yT + Math.round(k * 2)], [cx - nw / 2 - 1, yT + Math.round(k * 2)]]); cp.poly([[cx + nw / 2 + 2, yT - 1], [cx + 1, yT + Math.round(k * 2)], [cx + nw / 2 + 3, yT + Math.round(k * 2)]]); }
      if (A.corbata) { const tie = sp.corbata || '#c8333a', tp = b.pen(tie); tp.rect(cx, yT, 2, 2); tp.poly([[cx - .3, yT + 2], [cx + 2.3, yT + 2], [cx + 2.6, yT + Math.round(g.torso * .6)], [cx + 1, yT + Math.round(g.torso * .7)], [cx - .6, yT + Math.round(g.torso * .6)]]); }
      if (cuello === 'solapa') { const sp2 = b.pen(shade(tc, .85)); sp2.poly([[cx - vw / 2, yT], [cx - vw / 2 - 1, yT + Math.round(g.torso * .25)], [cx, yT + Math.round(g.torso * .5)]]); sp2.poly([[cx + vw / 2 + 2, yT], [cx + vw / 2 + 3, yT + Math.round(g.torso * .25)], [cx + 2, yT + Math.round(g.torso * .5)]]); }
      if (cuello === 'campera') { b.pen(tc).rect(cx - Math.floor(nw / 2) - 1, yT - 1, 2, 3); b.pen(tc).rect(cx + Math.ceil(nw / 2) + 1, yT - 1, 2, 3); }
      if (A.cierre && A.abierto) { for (let y = yT + 1; y < yB; y++) { b.det(cx - Math.floor(vw / 2), y, shade(tc, .7)); b.det(cx + Math.ceil(vw / 2) + 1, y, shade(tc, .7)); } }
    }
    if (cuello === 'alto') { b.pen(tc).rect(nx - 1, g.neckTop, nw + 2, E.cuello + 1); if (A.cierre) for (let y = g.neckTop; y < yB; y++) b.det(cx + 1, y, shade(tc, .65)); }
    if (cuello === 'polo' || cuello === 'camisa') {
      const cc = cuello === 'polo' ? shade(tc, 1.1) : '#f4f2ec', cp = b.pen(cuello === 'camisa' && sp.arriba.t === 'camisa' ? shade(tc, 1.12) : cc);
      b.pen(sk).poly([[cx - nw / 2, yT - 1], [cx + nw / 2 + 2, yT - 1], [cx + 1, yT + Math.round(k * 2.2)]]);
      cp.poly([[cx - nw / 2 - 1, yT - 1], [cx + .5, yT + Math.round(k * 2.2)], [cx - nw / 2 - 2, yT + Math.round(k * 2)]]);
      cp.poly([[cx + nw / 2 + 3, yT - 1], [cx + 1.5, yT + Math.round(k * 2.2)], [cx + nw / 2 + 4, yT + Math.round(k * 2)]]);
      const nb = cuello === 'polo' ? 2 : 0; for (let i = 0; i < nb; i++) b.det(cx + 1, yT + Math.round(k * 2.5) + i * 2, shade(tc, .7));
    }
    if (A.botones) { const s = Math.max(2, Math.round(k * 3)); for (let y = yT + Math.round(k * 3); y < yB - 1; y += s) b.det(A.abierto ? cx - Math.round(g.sh * .14) : cx + 1, y, shade(A.abierto ? tc : tc, .62)); if (!A.abierto) for (let y = yT + 2; y < yB; y++) if (!b.out[y * b.W + cx + 1]) b.det(cx + 1, y, null); }
    if (cuello === 'capucha') {
      const hp = b.pen(shade(tc, .9)); hp.rr(cx - Math.floor(nw / 2) - 2, yT - 2, nw + 4, Math.max(3, Math.round(k * 3)), 1, 2);
      b.pen(sk).rect(nx, yT - 2, nw, 1);
      const cord = '#f2f0ea'; for (let j = 0; j < Math.round(k * 4); j++) { b.det(cx - 1, yT + 1 + j, cord); b.det(cx + 2, yT + 1 + j, cord); }
    }
    if (A.bolsillo) { const pw = Math.round(g.hip * .7), ph = Math.max(2, Math.round(g.torso * .22)); const pp = b.pen(shade(tc, .92)); pp.poly([[cx - pw / 2 + 1, yB - ph], [cx + pw / 2 + 1, yB - ph], [cx + pw / 2 + 2, yB - 1], [cx - pw / 2, yB - 1]]); }
    if (A.punos && !A.abierto) b.pen(shade(tc, .85)).rect(L2, yB - 1, g.hip, 2);
    if (A.estampa) { const s = Math.max(3, Math.round(k * 3.5)); const ec = sp.arriba.c2 || '#f6d55c'; b.pen(ec).ell(cx + 1, yT + Math.round(g.torso * .42), s * .75, s * .75); b.det(cx + 1, yT + Math.round(g.torso * .42), shade(tc, 1)); }
    if (jard) {
      // remera de adentro arriba, pechera y tiradores
      b.pen(inn).poly([[L + 2, yT], [R - 2, yT], [R, yT + 2], [R - 1, yT + Math.round(g.torso * .45)], [L + 1, yT + Math.round(g.torso * .45)], [L, yT + 2]]);
      b.pen(sk).rr(cx - Math.floor(nw / 2), yT - 1, nw + 2, 2, 0, 1);
      const pw = Math.round(g.sh * .5); b.pen(tc).rect(cx - Math.floor(pw / 2) + 1, yT + Math.round(g.torso * .35), pw, g.torso);
      const tp = b.pen(tc); tp.line(L + 3, yT, cx - Math.floor(pw / 2) + 1, yT + Math.round(g.torso * .38)); tp.line(R - 3, yT, cx + Math.ceil(pw / 2), yT + Math.round(g.torso * .38));
      b.det(cx - Math.floor(pw / 2) + 2, yT + Math.round(g.torso * .4), '#e8c45a'); b.det(cx + Math.ceil(pw / 2) - 1, yT + Math.round(g.torso * .4), '#e8c45a');
    }
    if (['polo', 'camisa', 'cuadros', 'chomba'].includes(sp.arriba.t) && !vestido && abT !== 'pollera' && abT !== 'larga') { const cb = shade(sp.calzado.c, .9); b.pen(cb).rect(L2, g.legTop, g.hip, 1); b.det(cx + 1, g.legTop, '#d8b45a'); }

    // accesorios sobre el torso
    if (tieneAcc('mochila')) { const mc = sp.mochilaCol || '#3a6b5a', sp3 = b.pen(shade(mc, .9)); sp3.rect(L + 2, yT, 2, Math.round(g.torso * .7)); sp3.rect(R - 4, yT, 2, Math.round(g.torso * .7)); }
    if (tieneAcc('morral')) { const mc = sp.morralCol || '#8a5a3a', st = b.pen(shade(mc, .85)); st.line(R - 3, yT, L2, g.legTop - 1); st.line(R - 3, yT + 1, L2 + 1, g.legTop - 1); b.pen(mc).rr(L2 - Math.round(k * 2), g.legTop - 1, Math.round(k * 5), Math.round(k * 4), 1, 1); }
    if (tieneAcc('credencial')) { const lc2 = accCol; for (let y = yT; y < yT + Math.round(g.torso * .45); y++) { b.det(cx - Math.floor(nw / 2) + Math.round((y - yT) * .3), y, lc2); b.det(cx + Math.ceil(nw / 2) + 1 - Math.round((y - yT) * .3), y, lc2); } const cw = Math.max(3, Math.round(k * 3)); b.pen('#f4f2ec').rect(cx - Math.floor(cw / 2) + 1, yT + Math.round(g.torso * .45), cw, Math.round(cw * 1.3)); b.det(cx + 1, yT + Math.round(g.torso * .45) + 1, '#4a80c6'); }
    if (tieneAcc('bufanda')) { const bc = accCol, bp = b.pen(patron(bc, 'rayas', shade(bc, .7))); bp.rr(nx - 2, yT - 2, nw + 4, Math.max(3, Math.round(k * 3)), 1, 1); bp.rect(nx - 1, yT, Math.max(2, Math.round(k * 2.5)), Math.round(g.torso * .55)); }
    if (tieneAcc('mono')) { const mc = sp.corbata || '#c8333a', mp = b.pen(mc); mp.poly([[cx - 2, yT - 1], [cx + 1, yT + .5], [cx - 2, yT + 2]]); mp.poly([[cx + 4, yT - 1], [cx + 1, yT + .5], [cx + 4, yT + 2]]); }

    // brazo cercano
    brazo(L - aw + 2, false);

    // ---- cabeza ----
    const H = b.pen(sk);
    H.rr(hx, hy, hw, hh, E.rCab[0], E.rCab[1]);
    // oreja (la de la izquierda, porque mira a la derecha)
    const oy = hy + Math.round(hh * .45), oh = Math.max(2, Math.round(hh * .2));
    b.pen(sk).rr(hx - 1, oy, 2, oh, 0, 1);
    if (tieneAcc('aros')) b.det(hx - 1, oy + oh, '#f0c84a');

    // cara
    const fx = hx + Math.round(hw / 2) + Math.max(1, Math.round(k * .8)), ey = hy + Math.round(hh * (E.cara === 3 ? .5 : .55));
    const eg = E.cara === 1 ? 3 : E.cara === 2 ? 4 : 6;
    const ex1 = fx - Math.ceil(eg / 2) - (E.cara === 3 ? 2 : 1), ex2 = fx + Math.floor(eg / 2);
    const cara = sp.cara || {}, exp = cara.exp || 'neutra';
    const lum = (h => { const n = parseInt(h.slice(1), 16); return ((n >> 16) * .3 + ((n >> 8) & 255) * .59 + (n & 255) * .11); })(sk);
    const ojo = lum < 110 ? '#0c080e' : OSC, skD = shade(sk, .72), boca = shade(sk, .6);
    // vello facial (va antes de los ojos)
    if (cara.vello) {
      const vc = hc, vp = b.pen(cara.vello === 'corta' ? mix(sk, hc, .45) : vc, { only: [H.id] });
      const yb = ey + Math.round(hh * (E.cara === 3 ? .18 : .15));
      if (cara.vello === 'barba' || cara.vello === 'corta') { vp.rect(hx, yb, hw, hh); vp.rect(hx, oy, 2, hh); }
      if (cara.vello === 'candado') { vp.rect(fx - 2, yb + 1, 5, hh); }
      const bm = b.pen(vc, { only: [H.id, vp.id] }); if (cara.vello === 'bigote' || cara.vello === 'candado' || cara.vello === 'barba') bm.rect(fx - 2, yb, 5, 1);
    }
    const ojos = () => {
      if (E.cara === 1) {
        if (exp === 'feliz') { b.det(ex1, ey + 1, ojo); b.det(ex1 + 1, ey, ojo); b.det(ex2, ey, ojo); b.det(ex2 + 1, ey + 1, ojo); }
        else { b.det(ex1, ey, ojo); b.det(ex1, ey + 1, ojo); b.det(ex2, ey, ojo); b.det(ex2, ey + 1, ojo); }
        if (exp === 'sonrisa' || exp === 'feliz') { b.det(fx - 1, ey + 3, boca); b.det(fx, ey + 3, boca); }
        if (exp === 'sorpresa') b.det(fx, ey + 3, boca);
        return;
      }
      if (E.cara === 2) {
        const w = 2;
        [ex1, ex2].forEach((x, i) => {
          if (exp === 'feliz') { b.det(x, ey + 1, ojo); b.det(x + 1, ey, ojo); b.det(x + 2, ey + 1, ojo); return; }
          b.det(x, ey, '#f8f6f0'); b.det(x, ey + 1, '#f8f6f0'); b.det(x + 1, ey, ojo); b.det(x + 1, ey + 1, ojo);
          if (exp === 'concentrada') { b.det(x, ey, skD); b.det(x + 1, ey, skD); }
          b.det(x, ey - 2, shade(hc, .9)); b.det(x + 1, ey - 2, shade(hc, .9)); if (i === 0) b.det(x - 1, ey - 2 + (exp === 'concentrada' ? 0 : 1), shade(hc, .9)); else b.det(x + 2, ey - 2 + (exp === 'concentrada' ? 0 : 1), shade(hc, .9));
        });
        b.det(fx + 1, ey + 3, skD);
        const my = ey + 5;
        if (exp === 'sonrisa' || exp === 'feliz') { b.det(fx - 1, my - 1, boca); b.det(fx, my, boca); b.det(fx + 1, my, boca); b.det(fx + 2, my - 1, boca); }
        else if (exp === 'sorpresa') { b.det(fx, my, boca); b.det(fx + 1, my, boca); b.det(fx, my + 1, boca); b.det(fx + 1, my + 1, boca); }
        else { b.det(fx, my, boca); b.det(fx + 1, my, boca); }
        if (cara.rubor) { b.det(ex1 - 1, ey + 3, '#e88a80'); b.det(ex2 + 2, ey + 3, '#e88a80'); }
        return;
      }
      // cara 3: ojos grandes con brillo
      [ex1, ex2].forEach((x, i) => {
        if (exp === 'feliz') { b.det(x, ey + 2, ojo); b.det(x + 1, ey + 1, ojo); b.det(x + 2, ey + 1, ojo); b.det(x + 3, ey + 2, ojo); return; }
        const h = exp === 'concentrada' ? 2 : exp === 'sorpresa' ? 5 : 4, y0 = ey + (4 - h);
        for (let j = 0; j < h; j++) for (let ii = 0; ii < 3; ii++) { if ((j === 0 || j === h - 1) && ii === 1 && h > 3) { } b.det(x + ii, y0 + j, ojo); }
        b.det(x, y0, '#ffffff'); if (h > 3) b.det(x + 2, y0 + h - 1, shade(ojo, 1.9));
        if ((j => j)(0) === 0 && (h === 4 || h === 5)) { b.det(x - (i === 0 ? 1 : -3), y0, ojo); }
        const by = ey - 2 - (exp === 'sorpresa' ? 1 : 0), bc = shade(hc, .85);
        if (exp === 'concentrada') { b.det(x, by + (i === 0 ? 0 : 1), bc); b.det(x + 1, by + 1, bc); b.det(x + 2, by + (i === 0 ? 1 : 0), bc); }
        else { b.det(x, by, bc); b.det(x + 1, by, bc); b.det(x + 2, by, bc); }
      });
      b.det(fx, ey + 5, skD);
      const my = ey + 7;
      if (exp === 'sonrisa') { b.det(fx - 2, my - 1, boca); b.det(fx - 1, my, boca); b.det(fx, my, boca); b.det(fx + 1, my, boca); b.det(fx + 2, my - 1, boca); }
      else if (exp === 'feliz') { for (let i = -2; i <= 2; i++) b.det(fx + i, my - 1, boca); for (let i = -1; i <= 1; i++) b.det(fx + i, my, '#b8454a'); b.det(fx - 1, my - 1, '#ffffff'); b.det(fx, my - 1, '#ffffff'); }
      else if (exp === 'sorpresa') { b.det(fx, my - 1, boca); b.det(fx - 1, my, boca); b.det(fx + 1, my, boca); b.det(fx, my + 1, boca); b.det(fx, my, '#8a3a3e'); }
      else { b.det(fx - 1, my, boca); b.det(fx, my, boca); b.det(fx + 1, my, boca); }
      if (cara.rubor !== false) { b.det(ex1 - 1, ey + 5, '#ef9a8e'); b.det(ex1, ey + 5, '#ef9a8e'); b.det(ex2 + 2, ey + 5, '#ef9a8e'); b.det(ex2 + 3, ey + 5, '#ef9a8e'); }
    };

    // pelo de adelante
    Pp.f = b.pen(hc);
    Pp.r = b.pen(mix(sk, hc, .5));
    Pp.acc = fn => fn(b.pen(sp.pelo.acc || '#e2574c'));
    if (sty.rapadoLados) casco(b, g, b.pen(mix(sk, '#2a2228', .32)), { hl: .26, izq: .5 });
    sty.f(b, g, Pp);
    if (sty.tex) { for (let y = 0; y < b.H; y++) for (let x = 0; x < b.W; x++) { const id = b.at(x, y); if ((id === Pp.f.id || id === Pp.b.id) && (x * 3 + y * 5) % 7 === 0) b.det(x, y, shade(hc, .8)); } }
    // cara encima del pelo de adelante solo si el pelo no la tapa: los ojos van como detalle
    ojos();

    // anteojos
    if (cara.lentes) {
      const fc = cara.lentes === 'sol' ? '#1c1c22' : cara.lentesCol || '#2a2a30';
      const lw = E.cara === 1 ? 3 : E.cara === 2 ? 4 : 5, lh = E.cara === 1 ? 3 : E.cara === 2 ? 4 : 7, ly = ey - (E.cara === 3 ? 2 : 1);
      [ex1 - 1, ex2 - (E.cara === 1 ? 1 : 1)].forEach(x0 => {
        for (let j = 0; j < lh; j++) for (let i = 0; i < lw; i++) {
          const borde = i === 0 || j === 0 || i === lw - 1 || j === lh - 1;
          const redondo = cara.lentes === 'redondos' && (i === 0 || i === lw - 1) && (j === 0 || j === lh - 1);
          if (redondo) continue;
          if (borde) b.det(x0 + i, ly + j, fc);
          else if (cara.lentes === 'sol') b.det(x0 + i, ly + j, (i + j) === 2 ? '#5a5a6a' : '#22222a');
        }
      });
      for (let x = ex1 - 1 + lw; x < ex2 - 1; x++) b.det(x, ly + 1, fc);
      for (let x = hx; x < ex1 - 1; x++) b.det(x, ly + 1, fc);
    }

    // accesorios de cabeza
    if (tieneAcc('gorra')) { const gp = b.pen(accCol); gp.rr(hx - 1, hy - 2, hw + 2, Math.round(hh * .38) + 1, Math.round(hw * .45), 0); b.pen(shade(accCol, .8)).rect(hx + Math.round(hw * .5), hy + Math.round(hh * .3), Math.round(hw * .7), Math.max(1, Math.round(k))); b.det(hx + Math.round(hw * .45), hy - 2, shade(accCol, 1.3)); }
    if (tieneAcc('lana')) { const gp = b.pen(patron(accCol, 'rayas', shade(accCol, .82))); gp.rr(hx - 1, hy - 3, hw + 2, Math.round(hh * .45) + 2, Math.round(hw * .5), 0); b.pen(shade(accCol, .85)).rect(hx - 1, hy + Math.round(hh * .3), hw + 2, Math.max(2, Math.round(k * 2))); b.pen('#f2f0ea').ell(hx + hw / 2, hy - 3, Math.max(1.5, k * 1.6), Math.max(1.5, k * 1.6)); }
    if (tieneAcc('boina')) { b.pen(accCol).ell(hx + hw * .55, hy + 1, hw * .62, hh * .2); b.pen(accCol).rect(hx + Math.round(hw * .45), hy - Math.round(hh * .15), 2, 2); }
    if (tieneAcc('sombrero')) { const sp4 = b.pen(accCol); sp4.rr(hx + 1, hy - Math.round(hh * .35), hw - 2, Math.round(hh * .5), 2, 0); b.pen(shade(accCol, .7)).rect(hx + 1, hy + Math.round(hh * .05), hw - 2, Math.max(1, Math.round(k))); b.pen(accCol).rr(hx - Math.round(hw * .25), hy + Math.round(hh * .15), Math.round(hw * 1.5), Math.max(2, Math.round(k * 1.5)), 1, 1); }
    if (tieneAcc('vincha')) b.pen(accCol).rect(hx - 1, hy + Math.round(hh * .24), hw + 2, Math.max(1, Math.round(k)));
    if (tieneAcc('auriculares')) { const ac = '#2c2c34'; b.pen(ac).rr(hx - 1, hy - 2, hw + 2, 3, 2, 0); b.pen(accCol).rr(hx - 2, oy - 1, Math.max(3, Math.round(k * 3)), oh + 2, 1, 1); }

    return { buf: b, g };
  }

  function dibujar(ctx, sp, estilo, x, y, esc) {
    const { buf } = figura(sp, estilo), S = ESTILOS[estilo];
    const px = buf.render({ contorno: S.contorno });
    esc = esc || 1;
    for (let j = 0; j < buf.H; j++) for (let i = 0; i < buf.W; i++) { const c = px[j * buf.W + i]; if (c) { ctx.fillStyle = c; ctx.fillRect(x + i * esc, y + j * esc, esc, esc); } }
    return { W: buf.W, H: buf.H };
  }

  root.Figura = { ESTILOS, ARRIBA, ABAJO, CALZADO, ACCES, PEINADOS: Object.keys(PEINADOS), figura, dibujar, shade };
})(typeof window !== 'undefined' ? window : globalThis);
