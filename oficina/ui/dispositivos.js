/* Ajustes › Dispositivos (en la versión web y en la app de escritorio conectada a una oficina remota; docs/acceso.md): los dispositivos que pueden entrar a la oficina cuando
   está protegida (HQ_AUTH=1). Se vincula con un código de un solo uso: el celular escanea el QR con la app de Android, otro
   navegador abre el enlace, la app de escritorio pega el enlace en «Conectarme a una oficina». Cada dispositivo tiene su acceso propio y se revoca sin tocar a los demás.
   API: GET /api/dispositivos, POST /api/dispositivos/codigo {tipo, base}, PATCH /api/dispositivos/:id {nombre},
   DELETE /api/dispositivos/:id, POST /api/dispositivos/memoria {nombre, base} (acceso de un Claude de afuera a la memoria:
   devuelve el comando `claude mcp add` con el token, que se ve una sola vez). Sin protección la
   API responde 404 y la sección lo explica. */
window.App = window.App || {};
App.Dispositivos = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  function svg(texto) {
    try {
      var doc = new DOMParser().parseFromString(texto, 'image/svg+xml');
      var el = doc.documentElement;
      if (!el || el.nodeName.toLowerCase() !== 'svg') return null;
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Código QR para vincular');
      return document.importNode(el, true);
    } catch (e) { return null; }
  }

  function fecha(ms) {
    if (!ms) return 'todavía no lo usó';
    var d = new Date(ms), hoy = new Date();
    if (d.toDateString() === hoy.toDateString()) return 'hoy';
    return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
  }

  var TIPOS = { celular: 'Celular', navegador: 'Navegador', escritorio: 'App de escritorio', charm: 'Charm', memoria: 'Claude de afuera (solo la memoria)' };
  var ICONOS = { celular: 'telefono', navegador: 'enchufe', escritorio: 'edificio', charm: 'chispa', memoria: 'libro' };

  function pintar(crear) {
    var vivo = true, lista = null, codigo = null, A = App.Ajustes;
    var hj = crear({ titulo: 'Dispositivos', ancho: 720, alCerrar: function () { vivo = false; } });
    var cont = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);
    App.add(cont, App.cargando('Revisando…'));

    function cargar() {
      return App.api.get('/api/dispositivos').then(function (r) { if (!vivo) return; lista = r.dispositivos || []; err.textContent = ''; dibujar(); })
        .catch(function (e) {
          if (!vivo) return;
          App.add(App.vaciar(cont), App.avisoCaja('aviso', [h('b', 'La protección está apagada.'),
            ' Esta oficina no pide vincular dispositivos: entra quien llegue a su dirección. Para prenderla, arrancá el servidor con HQ_AUTH=1 (docs/acceso.md).']));
          if (e && e.status && e.status !== 404) err.textContent = e.message || '';
        });
    }

    /* un código nuevo: para el celular (QR para la app) o para otro navegador (enlace). Vale 5 minutos y una sola vez. */
    function pedir(tipo) {
      err.textContent = '';
      return App.api.post('/api/dispositivos/codigo', { tipo: tipo, base: location.origin }).then(function (r) {
        codigo = { tipo: tipo, r: r, hasta: r.expira };
        dibujar();
      }).catch(function (e) { err.textContent = e.message || String(e); });
    }

    /* un Claude de otra compu: se crea directo y el token viene dentro del comando, que se muestra una sola vez */
    function pedirMemoria() {
      App.preguntar('Conectar un Claude de afuera', 'Un nombre para reconocer esa compu en la lista', 'Notebook').then(function (nombre) {
        if (!nombre) return;
        err.textContent = '';
        return App.api.post('/api/dispositivos/memoria', { nombre: nombre, base: location.origin }).then(function (r) {
          codigo = { tipo: 'memoria', r: r, hasta: Infinity };
          return cargar();
        });
      }).catch(function (e) { err.textContent = e.message || String(e); });
    }

    function copiar(texto) {
      var ok = navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject(new Error('no'));
      ok.then(function () { App.guardado('Copiado.'); }, function () { App.aviso('No pude copiarlo.', true); });
    }

    function bloqueCodigo() {
      if (!codigo || !codigo.r || Date.now() > codigo.hasta) return null;
      var r = codigo.r, qr = r.qr ? svg(r.qr) : null, celular = codigo.tipo === 'celular';
      if (codigo.tipo === 'memoria') return h('div.aj-qr', h('div.aj-qr-txt',
        h('b', 'Pegá esto en la terminal de la otra compu'),
        h('p', 'Lo conecta a Claude Code: va a poder buscar y leer la memoria de la oficina, y anotar cosas que te llegan a la Bandeja para que las apruebes.'),
        h('p', 'Copialo ahora: el acceso se muestra una sola vez. Si lo perdés, revocalo y creá otro.'),
        h('div.aj-url', h('code', r.comando), h('button.btn.chico', { type: 'button', onclick: function () { copiar(r.comando); } }, App.icono('copiar'), 'Copiar'))));
      if (codigo.tipo === 'escritorio') {
        /* el enlace trae la dirección y el código; sin dirección conocida (HQ_URL_PUBLICA), solo el código */
        var pegar = r.url || r.codigo;
        return h('div.aj-qr', h('div.aj-qr-txt',
          h('b', 'Pegalo en la app de Mac o Windows'),
          h('p', r.url ? 'Al abrir la app elegí «Conectarme a una oficina» y pegá este enlace.'
            : 'Al abrir la app elegí «Conectarme a una oficina», escribí la dirección de esta oficina y pegá este código.'),
          h('p', 'Vale 5 minutos y se usa una sola vez.'),
          h('div.aj-url', h('code', pegar), h('button.btn.chico', { type: 'button', onclick: function () { copiar(pegar); } }, App.icono('copiar'), 'Copiar'))));
      }
      if (codigo.tipo === 'charm') {
        /* el enlace trae la dirección y el código; sin una dirección a la que el charm llegue (abriste la oficina por localhost y no hay
           HQ_URL_PUBLICA), solo el código */
        var pegarCharm = r.url || r.codigo;
        return h('div.aj-qr', h('div.aj-qr-txt',
          h('b', r.url ? 'Enlace para el charm' : 'Código para el charm'),
          h('p', r.url ? 'Copialo y pegalo en la página de configuración del charm, en «Enlace de la oficina».'
            : 'Pegalo en la página de configuración del charm junto con la dirección de la oficina (la de Tailscale, no «localhost»).'),
          h('p', 'Vale 5 minutos y se usa una sola vez.'),
          h('div.aj-url', h('code', pegarCharm), h('button.btn.chico', { type: 'button', onclick: function () { copiar(pegarCharm); } }, App.icono('copiar'), 'Copiar'))));
      }
      return h('div.aj-qr',
        qr ? h('div.aj-qr-img.aj-qr-svg', qr) : null,
        h('div.aj-qr-txt',
          h('b', celular ? 'Escanealo con la app de Android' : 'Abrí este enlace en el otro navegador'),
          h('p', celular ? 'En la app: Cambiar de oficina › Escanear el QR.' : 'Escaneá el QR o copiá el enlace.'),
          h('p', 'Vale 5 minutos y se usa una sola vez.'),
          r.url ? h('div.aj-url', h('code', r.url), h('button.btn.chico', { type: 'button', onclick: function () { copiar(r.url); } }, App.icono('copiar'), 'Copiar')) : null));
    }

    function fila(d) {
      return App.fila({ marca: ICONOS[d.tipo] || 'enchufe', titulo: d.nombre, sub: (TIPOS[d.tipo] || d.tipo) + ' · último uso: ' + fecha(d.ultimoUso),
        mas: [{ texto: 'Renombrar…', icono: 'lapiz', accion: function () {
          App.preguntar('Renombrar', 'Un nombre para reconocerlo en la lista', d.nombre).then(function (nombre) {
            if (!nombre || nombre === d.nombre) return;
            App.api.patch('/api/dispositivos/' + encodeURIComponent(d.id), { nombre: nombre }).then(function () { App.guardado('Listo, ahora se llama «' + nombre + '».'); return cargar(); })
              .catch(function (e) { err.textContent = e.message || String(e); });
          });
        } }, { texto: 'Revocar', icono: 'cerrar', nota: 'deja de entrar de inmediato', accion: function () {
          App.confirmar('¿Revocar «' + d.nombre + '»?', 'Deja de poder entrar a la oficina de inmediato. Para volver a usarlo hay que vincularlo de nuevo.', 'Revocar', true).then(function (si) {
            if (!si) return;
            App.api.del('/api/dispositivos/' + encodeURIComponent(d.id)).then(function () { App.guardado('Se revocó «' + d.nombre + '».'); return cargar(); })
              .catch(function (e) { err.textContent = e.message || String(e); });
          });
        } }] });
    }

    function dibujar() {
      App.vaciar(cont);
      var vincular = A.lista(null, [
        App.fila({ marca: 'telefono', titulo: 'Vincular el celular', sub: 'Con el QR de la app de Android', principal: A.boton('Mostrar QR', function () { pedir('celular'); }, true) }),
        App.fila({ marca: 'edificio', titulo: 'Conectar la app de escritorio', sub: 'La app de Mac o Windows usando esta oficina', principal: A.boton('Crear enlace', function () { pedir('escritorio'); }) }),
        App.fila({ marca: 'enchufe', titulo: 'Abrir en otro navegador', sub: 'Un enlace o QR de un solo uso', principal: A.boton('Crear enlace', function () { pedir('navegador'); }) }),
        App.fila({ marca: 'chispa', titulo: 'Vincular el charm', sub: 'Un enlace de un solo uso para su configuración', principal: A.boton('Crear enlace', function () { pedir('charm'); }) }),
        App.fila({ marca: 'libro', titulo: 'Conectar un Claude de afuera', sub: 'Claude Code en otra compu, solo a la memoria', principal: A.boton('Crear acceso', pedirMemoria) })],
        'Cada dispositivo entra con su propio acceso, así que podés revocar uno sin cambiar nada en los demás.');
      App.add(cont, vincular, bloqueCodigo());
      if (!lista.length) App.add(cont, App.vacio('telefono', 'Todavía no hay dispositivos vinculados', 'Vinculá el celular o abrí la oficina en otro navegador con los botones de arriba.'));
      else App.add(cont, A.lista('Vinculados', lista.map(fila), 'Se renueva solo con el uso. Si perdés un dispositivo, revocalo acá.', { cuenta: String(lista.length) }));
    }
    cargar();
  }

  return { pintar: pintar };
})();
