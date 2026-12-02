/* Ajustes › Decisiones: lo que la oficina propuso hacer y qué opinó el juez. El juez está en modo observador: opina
   (ejecutaría directo, propondría o preguntaría) pero NO cambia nada; sirve para ver, durante unos días, cuánto coincide
   con lo que vos hacés de verdad. En cada decisión le podés enseñar cómo la querías: sin que te pregunte, o preguntándote
   (aprobar no le dice eso). El juez ve esos casos primero cuando llega uno parecido.
   API: GET /api/decisiones, GET /api/decisiones/resumen, POST /api/decisiones/:id/criterio {criterio: directo|preguntar|null},
   POST /api/decisiones/:id/revocar {revocada?, nota?}. */
window.App = window.App || {};
App.Decisiones = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  var JUEZ = { ejecutar: 'lo habría hecho directo', proponer: 'te lo habría propuesto', preguntar: 'te habría preguntado' };
  var VOS = { aprobada: 'Lo aprobaste', descartada: 'Lo descartaste', pendiente: 'Esperando tu respuesta' };
  var CRITERIO = { directo: 'Le enseñaste: sin preguntarte', preguntar: 'Le enseñaste: preguntarte' };

  function sub(d) {
    var juez = d.clase === 'irreversible' ? 'Siempre te lo propone (sale al exterior o mueve plata)'
      : d.veredicto ? 'El juez ' + JUEZ[d.veredicto] : d.razon ? 'El juez no pudo opinar' : 'El juez todavía no opinó';
    return juez + ' · ' + (d.criterio ? CRITERIO[d.criterio] : VOS[d.resultado]) + (d.revocada ? ' · revocada' : '');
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

    function ensenar(d, criterio) {
      App.api.post('/api/decisiones/' + d.id + '/criterio', { criterio: criterio }).then(function () {
        App.guardado(criterio ? 'El juez lo va a tener en cuenta.' : 'Listo, lo olvidó.');
        return cargar();
      }).catch(function (e) { err.textContent = e.message || String(e); });
    }

    /* lo irreversible lo decide el piso (siempre te lo propone): no hay nada que enseñarle */
    function menu(d) {
      var m = [];
      if (d.clase !== 'irreversible') {
        var op = function (c, texto) { return { texto: texto, nota: d.criterio === c ? 'Elegido' : '', accion: function () { if (d.criterio !== c) ensenar(d, c); } }; };
        m.push({ titulo: '¿Cómo lo querías?' }, op('directo', 'Sin que me pregunte'), op('preguntar', 'Que me pregunte'));
        if (d.criterio) m.push({ texto: 'Olvidar lo que le enseñé', accion: function () { ensenar(d, null); } });
      }
      if (d.revocada) m.push('-', { texto: 'Quitar la revocación', icono: 'cerrar', accion: function () { revocar(d); } });
      return m.length ? m : null;
    }

    function fila(d) {
      return App.fila({ marca: d.clase === 'irreversible' ? 'escudo' : 'regla', titulo: d.resumen, sub: sub(d), mas: menu(d) });
    }

    function dibujar(lista, r) {
      App.vaciar(cont);
      var resueltas = r.ejecutarSabidas || 0;
      var cabeza = !lista.length ? null : A.lista(null, [App.fila({
        marca: 'escudo', titulo: 'El juez está en modo observador',
        sub: resueltas ? 'De lo que habría hecho directo, acertó ' + Math.round((r.aciertoEjecutar || 0) * 100) + '% (' + App.plural(resueltas, 'caso', 'casos') + ')'
          : 'Todavía no hay suficientes decisiones resueltas para medirlo' })],
        'Opina pero no cambia nada: todo sigue pasando por tu aprobación.');
      if (!lista.length) App.add(cont, App.vacio('escudo', 'Todavía no hay decisiones', 'Cuando un agente proponga una acción, queda registrada acá con lo que opinó el juez.'));
      else App.add(cont, cabeza, A.lista('Últimas', lista.map(fila), 'En el ⋯ de cada una le enseñás si la querías sin que te pregunte. Lo que dice el escudo sale al exterior o mueve plata: eso siempre te lo pregunta.', { cuenta: String(lista.length) }));
    }
    cargar();
  }

  return { pintar: pintar };
})();
