/* Ajustes › Celular (solo en la app de escritorio; docs/plan-celular.md, opción A): conectar el acceso desde el celular.
   La app publica la oficina en la red de Tailscale (https, solo para los dispositivos de esa red) y muestra la dirección y
   un QR para abrirla en el celular e instalarla. Cada estado dice qué falta y cómo seguir. La app avisa cuando el estado
   cambia (App.Celular.refrescar). */
window.App = window.App || {};
App.Celular = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var ultimo = null, hoja = null;

  var DESCARGA = 'https://tailscale.com/download';

  function nota() {
    if (!ultimo || !ultimo.prendido) return '';
    return ultimo.estado === 'listo' ? 'Conectado' : 'Falta algo';
  }

  /* lo que falta, según el estado que devuelve la app */
  function queFalta(e) {
    switch (e.estado) {
      case 'probando': return { conectando: true };
      case 'sin-tailscale': return {
        texto: 'Esta compu no tiene Tailscale. Instalalo acá y en el celular, y entrá con la misma cuenta en los dos.',
        boton: ['Bajar Tailscale', function () { abrirLink(DESCARGA); }] };
      case 'tailscale-apagado': return {
        texto: 'Tailscale está instalado pero apagado o sin sesión. Abrilo, iniciá sesión y conectalo.' };
      case 'sin-nombre': return {
        texto: 'Tailscale está conectado pero la red no tiene MagicDNS. Prendelo en la consola de Tailscale (DNS › MagicDNS).',
        boton: ['Abrir la consola', function () { abrirLink('https://login.tailscale.com/admin/dns'); }] };
      case 'falta-https': return {
        texto: 'Falta habilitar HTTPS en tu red de Tailscale (una sola vez). Sin eso el celular no puede usar el micrófono.',
        boton: ['Habilitar en Tailscale', function () { abrirLink(e.habilitar || 'https://login.tailscale.com/admin/dns'); }] };
      case 'error': return { texto: e.error || 'No pude publicar la oficina en Tailscale.', error: true };
      default: return null;
    }
  }

  function abrirLink(url) {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hq) window.webkit.messageHandlers.hq.postMessage({ accion: 'open', url: url });
    else window.open(url, '_blank', 'noopener');
  }

  function svg(texto) {
    try {
      var doc = new DOMParser().parseFromString(texto, 'image/svg+xml');
      var el = doc.documentElement;
      if (!el || el.nodeName.toLowerCase() !== 'svg') return null;
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Código QR con la dirección de la oficina');
      return document.importNode(el, true);
    } catch (e) { return null; }
  }

  function pintar(crear) {
    var hj = crear({ titulo: 'Celular', alCerrar: function () { hoja = null; } });
    hoja = hj;
    App.add(App.vaciar(hj.cuerpo), App.cargando('Revisando…'));
    App.nativo.celular('estado').then(function (e) { if (hoja === hj) dibujar(hj, e); })
      .catch(function () { if (hoja === hj) App.add(App.vaciar(hj.cuerpo), App.avisoCaja('error', 'Esta versión de la app no tiene acceso desde el celular.')); });
  }

  /* Una conexión como las demás: la fila con el estado («Sin conectar», «Conectando», «Conectado», «Falta un paso» o el
     error), una acción a la vista (Conectar, Probar) y en «⋯» Copiar la dirección y Desconectar (se puede volver a prender) */
  function dibujar(hj, e) {
    ultimo = e || { prendido: false, estado: 'apagado' };
    var A = App.Ajustes;
    var c = App.vaciar(hj.cuerpo), err = h('div.error-txt');
    function cambiar(v) {
      err.textContent = '';
      if (v) dibujar(hj, { prendido: true, estado: 'probando' });
      App.nativo.celular(v ? 'prender' : 'apagar').then(function (r) {
        if (hoja === hj) dibujar(hj, r);
        if (!v) App.guardado('Se desconectó el acceso desde el celular.', function () { cambiar(true); });
      }).catch(function (x) { err.textContent = x.message || String(x); if (hoja === hj) dibujar(hj, ultimo); });
    }
    var desconectar = { texto: 'Desconectar', icono: 'cerrar', nota: 'se puede volver a conectar', accion: function () { cambiar(false); } };
    var copiar = function () { App.nativo.copiar(ultimo.url).then(function (ok) { if (ok === true) App.guardado('Dirección copiada.'); else App.aviso('No pude copiarla.', true); }); };
    var op = { icono: 'telefono', tono: 'info', titulo: 'Acceso desde el celular' };
    var falta = ultimo.prendido ? queFalta(ultimo) : null;
    if (!ultimo.prendido) { op.estado = 'sin'; op.sub = 'Abrí esta oficina desde el celular, como una app'; op.principal = A.boton('Conectar', function () { cambiar(true); }, true); }
    else if (falta && falta.conectando) { op.estado = 'conectando'; op.sub = 'Revisando Tailscale…'; op.mas = [desconectar]; }
    else if (falta && falta.error) { op.estado = 'error'; op.sub = falta.texto; op.principal = A.boton('Probar', function () { probar(hj); }); op.mas = [desconectar]; }
    else if (falta) { op.estado = 'falta'; op.sub = 'Falta un paso en Tailscale'; op.principal = A.boton('Probar', function () { probar(hj); }); op.mas = [desconectar]; }
    else if (ultimo.estado === 'listo') { op.estado = 'conectado'; op.sub = ultimo.url; op.mas = [{ texto: 'Copiar la dirección', icono: 'copiar', accion: copiar }, { texto: 'Probar', icono: 'recargar', accion: function () { probar(hj); } }, '-', desconectar]; }
    else { op.estado = 'sin'; op.mas = [desconectar]; }
    /* lo que falta es un paso tuyo (ámbar, «te espera»), no un error */
    var fila = op.estado === 'falta'
      ? App.fila({ marca: op.icono, tono: op.tono, titulo: op.titulo, sub: op.sub, estado: App.estado('te_espera', { texto: 'Falta un paso' }), principal: op.principal, mas: op.mas })
      : A.conexion(op);
    App.add(c, A.bloques([
      h('div.aj-grupo', App.caja(fila),
        h('div.ayuda', 'Contestar, aprobar, charlar y hablarle a la secretaría desde el celular. La conexión va por Tailscale, así que solo entran tus dispositivos. Esta compu tiene que estar prendida y con Oficina abierta' +
          (ultimo.prendido ? '; mientras esté conectado, no se suspende sola.' : '.'))),
      falta && falta.texto && !falta.error ? App.avisoCaja('aviso', falta.texto,
        { acciones: falta.boton ? [h('button.btn.chico', { type: 'button', onclick: falta.boton[1] }, falta.boton[0])] : null }) : null,
      err,
      !ultimo.prendido || (falta && !falta.conectando) ? pasos() : null,
      ultimo.prendido && ultimo.estado === 'listo' ? listo(copiar) : null]));
  }

  /* conectado: el código para escanear, cómo instalarla y la dirección */
  function listo(copiar) {
    var qr = ultimo.qr ? svg(ultimo.qr) : null;
    return h('div.aj-qr',
      qr ? h('div.aj-qr-img.aj-qr-svg', qr) : null,
      h('div.aj-qr-txt',
        h('b', 'Escanealo con la cámara del celular'),
        h('p', 'Con Tailscale prendido en el celular, se abre la oficina. Después:'),
        h('ul.aj-pasos',
          h('li', h('b', 'iPhone:'), ' en Safari, Compartir › Agregar a inicio.'),
          h('li', h('b', 'Android:'), ' en Chrome, menú ⋮ › Instalar app.')),
        h('div.aj-url', h('code', ultimo.url), h('button.btn.chico', { type: 'button', onclick: copiar }, App.icono('copiar'), 'Copiar'))));
  }

  function pasos() {
    return App.seccion('Qué hace falta', h('ol.aj-pasos',
      h('li', 'Tailscale instalado en esta compu y en el celular, con la misma cuenta. ', h('button.enlace', { type: 'button', onclick: function () { abrirLink(DESCARGA); } }, 'Bajar Tailscale')),
      h('li', 'Conectar el acceso acá. La primera vez, Tailscale puede pedir que habilites HTTPS en tu red: la app te lleva.'),
      h('li', 'Escanear el QR con el celular e instalar la app desde el navegador.')));
  }

  function probar(hj) {
    dibujar(hj, { prendido: true, estado: 'probando' });
    App.nativo.celular('probar').then(function (r) { if (hoja === hj) dibujar(hj, r); });
  }

  /* la app avisa cuando cambia el estado (p. ej. al levantarlo solo al abrir) */
  function refrescar() {
    App.nativo.celular('estado').then(function (e) {
      ultimo = e;
      if (hoja) dibujar(hoja, e);
    }).catch(function () {});
  }

  if (App.nativo && App.nativo.hay) setTimeout(refrescar, 0);

  return { pintar: pintar, refrescar: refrescar, nota: nota };
})();
