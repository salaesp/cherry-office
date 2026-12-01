/* Ajustes › Decisiones: lo que la oficina propuso hacer y qué opinó el juez. El juez está en modo observador: opina
   (ejecutaría directo, propondría o preguntaría) pero NO cambia nada; sirve para ver, durante unos días, cuánto coincide
   con lo que vos hacés de verdad. Cada decisión se puede revocar («esto lo quiero ver siempre»).
   API: GET /api/decisiones, GET /api/decisiones/resumen, POST /api/decisiones/:id/revocar {revocada?, nota?}. */
window.App = window.App || {};
App.Decisiones = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  var JUEZ = { ejecutar: 'lo habría hecho directo', proponer: 'te lo habría propuesto', preguntar: 'te habría preguntado' };
  var VOS = { aprobada: 'Lo aprobaste', descartada: 'Lo descartaste', pendiente: 'Esperando tu respuesta' };

  function sub(d) {
    var juez = d.clase === 'irreversible' ? 'Siempre te lo propone (sale al exterior o mueve plata)'
      : d.veredicto ? 'El juez ' + JUEZ[d.veredicto] : d.razon ? 'El juez no pudo opinar' : 'El juez todavía no opinó';
    return juez + ' · ' + VOS[d.resultado] + (d.revocada ? ' · revocada' : '');
  }

  function pintar(crear) {
    var vivo = true, A = App.Ajustes;
    var hj = crear({ titulo: 'Decisiones', ancho: 720, alCerrar: function () { vivo = false; } });
    var cont = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);
    App.add(cont, App.cargando('Trayendo las decisiones…'));

    function cargar() {
      return Promise.all([App.api.get('/api/decisiones', { limite: '40' }), App.api.get('/api/decisiones/resumen')]).then(function (r) {
        if (!vivo) return;
        err.textContent = '';
        dibujar(r[0].decisiones || [], r[1] || {});
      }).catch(function (e) { if (vivo) { App.vaciar(cont); err.textContent = e.message || String(e); } });
    }

    function revocar(d) {
      var nueva = !d.revocada;
      App.api.post('/api/decisiones/' + d.id + '/revocar', { revocada: nueva }).then(function () {
        App.guardado(nueva ? 'Revocada.' : 'Se quitó la revocación.');
        return cargar();
      }).catch(function (e) { err.textContent = e.message || String(e); });
    }

    function fila(d) {
      return App.fila({ marca: d.clase === 'irreversible' ? 'escudo' : 'regla', titulo: d.resumen, sub: sub(d),
        mas: [{ texto: d.revocada ? 'Quitar la revocación' : 'Revocar', icono: 'cerrar', nota: d.revocada ? '' : 'que no se deje pasar sin preguntar', accion: function () { revocar(d); } }] });
    }

    function dibujar(lista, r) {
      App.vaciar(cont);
      var ej = r.ejecutar || {}, resueltas = (ej.aprobadas || 0) + (ej.descartadas || 0);
      var cabeza = !lista.length ? null : A.lista(null, [App.fila({
        marca: 'escudo', titulo: 'El juez está en modo observador',
        sub: resueltas ? 'De lo que habría hecho directo, aprobaste ' + Math.round((r.aciertoEjecutar || 0) * 100) + '% (' + resueltas + ' resueltas)'
          : 'Todavía no hay suficientes decisiones resueltas para medirlo' })],
        'Opina pero no cambia nada: todo sigue pasando por tu aprobación.');
      if (!lista.length) App.add(cont, App.vacio('escudo', 'Todavía no hay decisiones', 'Cuando un agente proponga una acción, queda registrada acá con lo que opinó el juez.'));
      else App.add(cont, cabeza, A.lista('Últimas', lista.map(fila), 'Revocar una decisión la marca para no dejarla pasar sin preguntar cuando el juez pueda decidir.', { cuenta: String(lista.length) }));
    }
    cargar();
  }

  return { pintar: pintar };
})();
