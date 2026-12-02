/* La cara de la secretaría para el charm (docs/charm.md): el dibujo pixel de siempre (App.Pixel.retrato, 20 × 20) pasado a blanco y
   negro con un contorno por afuera, y subido a la oficina (PUT /api/charm/cara) para que el charm lo muestre en su pantalla e-paper.
   Se vuelve a calcular cuando cambia la oficina (pintarTodo) y solo se sube si es distinto de lo que ya está guardado.
   Formato: ancho × alto (66 × 66), filas de ceil(ancho/8) bytes, el bit más alto a la izquierda, 1 = negro, en hexadecimal. */
window.App = window.App || {};
App.CharmCara = (function () {
  'use strict';
  var ultima = '', espera = null;

  /* Del dibujo (20 × 20, con transparencia) al blanco y negro del e-paper:
       · el contraste se estira entre lo más oscuro y lo más claro del dibujo, así un pelo rubio no se confunde con la piel;
       · cada punto del dibujo se agranda K veces y se trama (tramado ordenado 4 × 4), así los tonos medios se ven como texturas;
       · un contorno negro por afuera de la silueta, de un punto del dibujo de ancho. */
  var K = 3;
  var BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  function aBits(img) {
    var W = img.naturalWidth + 2, H = img.naturalHeight + 2;     // un punto de más a cada lado, para el contorno
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 1, 1);
    var d = g.getImageData(0, 0, W, H).data;
    function hay(x, y) { return x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] > 128; }
    function lum(x, y) { var o = (y * W + x) * 4; return (0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]) / 255; }
    var lo = 1, hi = 0, x, y;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) if (hay(x, y)) { var v = lum(x, y); if (v < lo) lo = v; if (v > hi) hi = v; }
    var rango = hi > lo ? hi - lo : 1;
    var BW = W * K, BH = H * K, fila = Math.ceil(BW / 8), bytes = [];
    for (var i = 0; i < fila * BH; i++) bytes.push(0);
    function negro(X, Y) { bytes[Y * fila + (X >> 3)] |= 0x80 >> (X & 7); }
    for (y = 0; y < H; y++) {
      for (x = 0; x < W; x++) {
        var dentro = hay(x, y), contorno = !dentro && (hay(x + 1, y) || hay(x - 1, y) || hay(x, y + 1) || hay(x, y - 1));
        var n = dentro ? (lum(x, y) - lo) / rango : 1;
        for (var dy = 0; dy < K; dy++) {
          for (var dx = 0; dx < K; dx++) {
            var X = x * K + dx, Y = y * K + dy;
            if (contorno || (dentro && !(n * 16 > BAYER[Y % 4][X % 4] + 0.5))) negro(X, Y);
          }
        }
      }
    }
    return { ancho: BW, alto: BH, bits: bytes.map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('') };
  }

  function hacer() {
    var a = App.secretaria && App.secretaria();
    if (!a || !App.Pixel) return;
    var firma = a.id + '|' + JSON.stringify(a.avatar || {});
    if (firma === ultima) return;
    ultima = firma;
    App.Pixel.retrato(a.avatar, a.id, 20).then(function (url) {
      var img = new Image();
      img.onload = function () {
        var b = aBits(img);
        App.api.get('/api/charm/cara').then(function (r) { return r.bits === b.bits && r.ancho === b.ancho ? null : App.api.put('/api/charm/cara', b); })
          .catch(function (e) { if (e && e.status === 404) return App.api.put('/api/charm/cara', b); ultima = ''; })
          .catch(function () { ultima = ''; });
      };
      img.src = url;
    }).catch(function () { ultima = ''; });
  }

  /* se llama cada vez que cambia la oficina; espera un momento para no repetirlo si cambia varias veces seguidas */
  function sincronizar() { clearTimeout(espera); espera = setTimeout(hacer, 1500); }

  return { sincronizar: sincronizar, aBits: aBits };
})();
