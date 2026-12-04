/* Ajustes › Decisiones: lo que la oficina propuso hacer y qué opinó el juez. El juez está en modo observador: opina
   (lo haría sin preguntarte, o te preguntaría) pero NO cambia nada; sirve para ver, durante unos días, cuánto coincide
   con lo que vos hacés de verdad. En cada decisión le podés enseñar cómo la querías: sin que te pregunte, o preguntándote
   (aprobar no le dice eso). El juez ve esos casos primero cuando llega uno parecido.
   Lo enseñado va aparte, arriba («Lo que le enseñaste»), con la lamparita y una insignia de color en vez de la bajada.
   API: GET /api/decisiones (?ensenada=1|0), GET /api/decisiones/resumen, POST /api/decisiones/:id/criterio {criterio: directo|preguntar|null},
   POST /api/decisiones/:id/piso {liberar: bool},
   POST /api/decisiones/:id/revocar {revocada?, nota?}. */
window.App = window.App || {};
App.Decisiones = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  var JUEZ = { ejecutar: 'lo habría hecho sin preguntarte', preguntar: 'te habría preguntado' };
  var VOS = { aprobada: 'Lo aprobaste', descartada: 'Lo descartaste', pendiente: 'Esperando tu respuesta' };
  /* lo enseñado se ve de lejos: lamparita del color del criterio + insignia (verde: sin preguntar, azul: que pregunte) */
  var CRITERIO = { directo: { texto: 'Sin preguntar', tono: 'ok' }, preguntar: { texto: 'Que pregunte', tono: 'info' } };

  function sub(d) {
    var juez = d.clase === 'irreversible'
      ? (d.motivoPiso === 'invitados' ? 'Siempre te pregunta (invita o le avisa a otras personas)' : 'Siempre te pregunta (sale al exterior o mueve plata)')
      : d.veredicto ? 'El juez ' + JUEZ[d.veredicto] : d.reclasificada ? 'El juez no la vio (antes la decidía el piso)'
      : d.razon ? 'El juez no pudo opinar' : 'El juez todavía no opinó';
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
      return Promise.all([App.api.get('/api/decisiones', { limite: '40', ensenada: '0' }), App.api.get('/api/decisiones/resumen'),
        App.api.get('/api/decisiones', { limite: '100', ensenada: '1' })]).then(function (r) {
        if (!vivo) return;
        err.textContent = '';
        dibujar(r[0].decisiones || [], r[1] || {}, r[2].decisiones || []);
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

    /* «Esto no sale al exterior»: saca la herramienta del piso en esta oficina (desde ahí la juzga el juez); lo que invite o
       avise a otras personas lo sigue frenando el piso. `liberar` false la vuelve a poner. */
    function piso(d, liberar) {
      var corto = String(d.herramienta || '').split('__').pop();
      var ir = function () {
        return App.api.post('/api/decisiones/' + d.id + '/piso', { liberar: liberar }).then(function () {
          App.guardado(liberar ? 'Listo: desde ahora lo juzga el juez.' : 'Listo: te lo vuelve a preguntar siempre.');
          return cargar();
        }).catch(function (e) { err.textContent = e.message || String(e); });
      };
      if (!liberar) return ir();
      App.confirmar('¿Que el juez decida «' + corto + '»?',
        'Hasta ahora te lo preguntaba siempre porque el nombre parece algo que sale al exterior o mueve plata. Desde ahora lo juzga el juez (y le podés enseñar). Si alguna vez invita o le avisa a otras personas, te lo sigue preguntando siempre.',
        'Que lo juzgue el juez').then(function (si) { if (si) ir(); });
    }

    /* lo que el piso frena por invitar o avisar a otros no se puede liberar ni enseñar; lo que frena por el nombre de la
       herramienta, sí se puede liberar */
    function menu(d) {
      var m = [];
      if (d.clase === 'irreversible' && d.motivoPiso === 'herramienta') {
        m.push({ texto: 'Esto no sale al exterior', nota: 'que lo juzgue el juez', accion: function () { piso(d, true); } });
      }
      if (d.clase !== 'irreversible') {
        var op = function (c, texto) { return { texto: texto, nota: d.criterio === c ? 'Elegido' : '', accion: function () { if (d.criterio !== c) ensenar(d, c); } }; };
        m.push({ titulo: '¿Cómo lo querías?' }, op('directo', 'Sin que me pregunte'), op('preguntar', 'Que me pregunte'));
        if (d.criterio) m.push({ texto: 'Olvidar lo que le enseñé', accion: function () { ensenar(d, null); } });
      }
      if (d.liberada && d.clase !== 'irreversible') m.push('-', { texto: 'Que me pregunte siempre con esta herramienta', accion: function () { piso(d, false); } });
      if (d.revocada) m.push('-', { texto: 'Quitar la revocación', icono: 'cerrar', accion: function () { revocar(d); } });
      return m.length ? m : null;
    }

    function fila(d) {
      var c = d.criterio && CRITERIO[d.criterio];
      if (c) return App.fila({ marca: 'bombilla', tono: c.tono, titulo: d.resumen, sub: sub(d), mas: menu(d),
        estado: h('span.insignia.' + c.tono, { title: 'Se lo enseñaste: ' + (d.criterio === 'directo' ? 'hacelo sin preguntarme' : 'preguntame siempre') }, App.icono('bombilla'), c.texto) });
      return App.fila({ marca: d.clase === 'irreversible' ? 'escudo' : 'regla', titulo: d.resumen, sub: sub(d), mas: menu(d) });
    }

    function dibujar(lista, r, ensenadas) {
      App.vaciar(cont);
      var aprendio = ensenadas.length ? A.lista('Lo que le enseñaste', ensenadas.map(fila),
        'El juez mira estos casos primero cuando llega uno parecido. Desde el ⋯ lo cambiás o se lo hacés olvidar.', { cuenta: String(ensenadas.length) }) : null;
      var resueltas = r.ejecutarSabidas || 0;
      var cabeza = !lista.length && !ensenadas.length ? null : A.lista(null, [App.fila({
        marca: 'escudo', titulo: 'El juez está en modo observador',
        sub: resueltas ? 'De lo que habría hecho sin preguntarte, acertó ' + Math.round((r.aciertoEjecutar || 0) * 100) + '% (' + App.plural(resueltas, 'caso', 'casos') + ')'
          : 'Todavía no hay suficientes decisiones resueltas para medirlo' })],
        'Opina pero no cambia nada: todo sigue pasando por tu aprobación.');
      if (!lista.length && !ensenadas.length) App.add(cont, App.vacio('escudo', 'Todavía no hay decisiones', 'Cuando un agente proponga una acción, queda registrada acá con lo que opinó el juez.'));
      else App.add(cont, cabeza, aprendio, !lista.length ? null : A.lista('Últimas', lista.map(fila), 'En el ⋯ de cada una le enseñás si la querías sin que te pregunte. El escudo es lo que siempre te pregunta; si no sale al exterior, desde su ⋯ se lo podés pasar al juez.', { cuenta: String(lista.length) }));
    }
    cargar();
  }

  return { pintar: pintar };
})();
