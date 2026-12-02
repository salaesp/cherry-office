/* La cara de la secretaría para el charm (docs/charm.md): el dibujo pixel de siempre (App.Pixel.retrato, 20 × 20) pasado a blanco y
   negro con un contorno por afuera, y subido a la oficina (PUT /api/charm/cara) para que el charm lo muestre en su pantalla e-paper.
   Se vuelve a calcular cuando cambia la oficina (pintarTodo) y solo se sube si es distinto de lo que ya está guardado.
   Formato: ancho × alto (22 × 22), filas de ceil(ancho/8) bytes, el bit más alto a la izquierda, 1 = negro, en hexadecimal. */
window.App = window.App || {};
App.CharmCara = (function () {
  'use strict';
  var ultima = '', espera = null;

  /* de los puntos del dibujo (con transparencia) al blanco y negro: lo oscuro, negro; lo intermedio, en tablero de ajedrez; lo claro,
     blanco; y un punto negro por afuera de todo lo que se dibujó (el contorno) */
  function aBits(img) {
    var W = img.naturalWidth + 2, H = img.naturalHeight + 2;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 1, 1);
    var d = g.getImageData(0, 0, W, H).data;
    function hay(x, y) { return x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] > 128; }
    var fila = Math.ceil(W / 8), bytes = [];
    for (var i = 0; i < fila * H; i++) bytes.push(0);
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var negro = false;
        if (hay(x, y)) {
          var o = (y * W + x) * 4, lum = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
          negro = lum < 95 ? true : lum < 175 ? (x + y) % 2 === 0 : false;
        } else negro = hay(x + 1, y) || hay(x - 1, y) || hay(x, y + 1) || hay(x, y - 1);
        if (negro) bytes[y * fila + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    return { ancho: W, alto: H, bits: bytes.map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('') };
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
