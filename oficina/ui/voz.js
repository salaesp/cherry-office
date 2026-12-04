/* Ajustes › Voz: «pegá la clave acá y activala». La transcripción (voz → texto) corre en esta compu (Whisper) o en OpenAI; se
   elige cada voz por separado. La clave se pega en la misma pantalla y se guarda como secreto «openai» (Ajustes › Secretos);
   no se vuelve a mostrar. API: GET /api/voz, POST /api/voz/probar y PUT /api/preferencias {voz: {transcripcion: {motor}}}. */
window.App = window.App || {};
App.Voz = (function () {
  'use strict';
  var h = App.h;
  var api = function () { return App.api; };
  var NOMBRE = 'openai';

  function pintar(crear) {
    var hj = crear({ titulo: 'Voz' });
    var err = h('div.error-txt');
    var detalle = h('div.aj-bloques');
    var estado = null;

    function guardarMotor(motor) {
      err.textContent = '';
      return api().put('/api/preferencias', { voz: { transcripcion: { motor: motor, secreto: NOMBRE } } })
        .then(function () { return refrescar(); }).catch(function (e) { err.textContent = e.message; });
    }
    function refrescar() {
      return api().get('/api/voz').then(function (r) { estado = r.transcripcion; dibujar(); }).catch(function (e) { err.textContent = e.message; });
    }
    function dibujar() {
      var t = estado, motor = t.motor === 'openai' ? 'openai' : 'local';
      var hijos = [];
      if (t.efectiva && t.efectiva.origen === 'entorno') hijos.push(App.avisoCaja('info', 'Esta instalación usa un servidor de voz compartido (' + t.efectiva.url + '). Si elegís OpenAI, se usa OpenAI.'));
      if (motor === 'openai') hijos.push.apply(hijos, filaOpenAI(t));
      App.add(App.vaciar(detalle), hijos);
    }
    function filaOpenAI(t) {
      var hay = t.clave && t.clave.hay;
      var clave = h('input.campo', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: hay ? 'Ya hay una clave guardada (pegá otra para cambiarla)' : 'Pegá tu clave de OpenAI (sk-…)' });
      var resultado = h('div');
      function mostrar(tono, texto, op) { App.add(App.vaciar(resultado), App.avisoCaja(tono, texto, op)); }
      var probar = h('button.btn.chico', { type: 'button', onclick: function () {
        probar.disabled = true; mostrar('info', 'Probando…', { giro: true });
        // prueba lo que está en pantalla (OpenAI y la clave escrita), sin guardar nada
        api().post('/api/voz/probar', { voz: 'transcripcion', motor: 'openai', clave: clave.value.trim() })
          .then(function (r) { mostrar(r.ok ? 'info' : 'error', r.mensaje, r.ok ? { icono: 'ok' } : null); })
          .catch(function (e) { mostrar('error', e.message); }).then(function () { probar.disabled = false; });
      } }, 'Probar');
      var guardar = h('button.btn.primario.chico', { type: 'button', onclick: function () {
        var v = clave.value.trim();
        if (!v && !hay) { mostrar('aviso', 'Pegá la clave primero.'); return; }
        App.vaciar(resultado); guardar.disabled = true;
        var pedido = !v ? Promise.resolve()
          : hay ? api().put('/api/secretos/' + NOMBRE, { campos: { token: v } })
          : api().post('/api/secretos', { nombre: NOMBRE, servicio: 'openai', campos: { token: v } });
        pedido.then(function () { return guardarMotor('openai'); }).then(function () { App.guardado('Transcripción con OpenAI activada.'); })
          .catch(function (e) { mostrar('error', e.message); }).then(function () { guardar.disabled = false; });
      } }, hay ? 'Guardar' : 'Guardar y activar');
      var falta = t.motor === 'openai' && t.efectiva && t.efectiva.falta;
      return [
        App.grupoForm([['Clave de OpenAI', [clave, h('div.acciones.voz-acciones', probar, guardar)], { ancho: true }]],
          'Se guarda cifrada en Ajustes › Secretos (como «' + NOMBRE + '») y no se vuelve a mostrar. Los audios se mandan a OpenAI para transcribirlos.'),
        falta ? App.avisoCaja('aviso', falta) : null,
        resultado];
    }

    var selector = App.elegir({ forma: 'segmento', etiqueta: 'Transcripción', valor: 'local', opciones: [
      { valor: 'local', titulo: 'En esta compu' }, { valor: 'openai', titulo: 'OpenAI' }], alCambiar: function (v) {
      if (v === 'local') guardarMotor('local').then(function () { App.guardado('Transcripción en esta compu.'); });
      else { estado = Object.assign({}, estado, { motor: 'openai' }); dibujar(); }
    } });
    App.add(hj.cuerpo, [
      h('div.aj-grupo', h('div.aj-filas', App.ajuste('Transcripción', 'Pasar tus audios a texto (el micrófono y las notas de voz de WhatsApp). En esta compu es gratis y privado; con OpenAI es más rápido y se paga por uso.', selector))),
      detalle, err,
      h('div.aj-grupo', h('div.aj-filas', App.ajuste('Voz hablada', 'Que la app te lea en voz alta. Va a tener su propio ajuste, aparte de la transcripción.', h('span.chip', 'Próximamente'))))]);
    refrescar().then(function () { if (estado && estado.motor === 'openai') selector.poner('openai'); });
    return hj;
  }
  return { pintar: pintar };
})();
