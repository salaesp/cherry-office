/* Ajustes › Agentes › Charlas y proyectos: el control de la conversación que decide si una charla es de un proyecto
   (charla-proyectos.ts). La lectura de «Para recordar» (cada 5 mensajes o 5 minutos, y la pasada final) dice además de qué
   proyecto es la charla, si está segura y por qué. Arranca observando: anota lo que habría propuesto pero no saca
   tarjetas. Acá se ve eso, se marca si acertó (✓ / ✗ en el ⋯) y, cuando convence, se pasa a «Proponer».
   API: GET /api/charlas-proyectos ({modo, cuenta, lista}), PUT {modo: observar|proponer},
   POST /api/charlas-proyectos/:id/acierto {acerto: true|false|null}. */
window.App = window.App || {};
App.CharlasProyectos = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var ACCION = {
    observado: 'Habría propuesto sumarla',
    propuesta: 'Propuso sumarla',
    dudoso: 'Lo pensó, sin estar segura',
    'ya-no': 'Ya habías dicho que no',
    'no-pudo': 'No pudo proponerla'
  };

  function pintar(crear) {
    var vivo = true, A = App.Ajustes;
    var hj = crear({ titulo: 'Charlas y proyectos', ancho: 640, alCerrar: function () { vivo = false; } });
    var cont = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);
    App.add(cont, App.cargando('Trayendo…'));

    function cargar() {
      return App.api.get('/api/charlas-proyectos').then(function (r) { if (vivo) { err.textContent = ''; dibujar(r); } })
        .catch(function (e) { if (vivo) { App.vaciar(cont); err.textContent = e.message || String(e); } });
    }

    function ponerModo(modo) {
      App.api.put('/api/charlas-proyectos', { modo: modo }).then(function (r) {
        App.guardado(modo === 'proponer' ? 'Listo: desde ahora te propone las charlas.' : 'Listo: vuelve a solo observar.');
        if (vivo) dibujar(r);
      }).catch(function (e) { err.textContent = e.message || String(e); });
    }

    function marcar(v, acerto) {
      App.api.post('/api/charlas-proyectos/' + v.id + '/acierto', { acerto: acerto }).then(function () {
        App.guardado(acerto === null ? 'Se quitó la marca.' : acerto ? 'Anotado: acertó.' : 'Anotado: no era de ahí.');
        return cargar();
      }).catch(function (e) { err.textContent = e.message || String(e); });
    }

    function fila(v) {
      var marca = v.acerto === true ? ' · ✓ acertó' : v.acerto === false ? ' · ✗ no era' : '';
      var sub = (ACCION[v.accion] || v.accion) + ' a «' + v.proyectoTitulo + '»' + marca + (v.porQue ? ' · ' + v.porQue : '');
      var mas = [
        { titulo: '¿Acertó?' },
        { texto: 'Sí, era de ese proyecto', icono: 'ok', nota: v.acerto === true ? 'Elegido' : '', accion: function () { marcar(v, true); } },
        { texto: 'No, no era de ahí', icono: 'cerrar', nota: v.acerto === false ? 'Elegido' : '', accion: function () { marcar(v, false); } }
      ];
      if (v.acerto !== null) mas.push({ texto: 'Quitar la marca', accion: function () { marcar(v, null); } });
      if (App.Agente && App.Agente.abrirSesion) mas.push('-', { texto: 'Ver la charla', icono: 'charla', accion: function () { App.Agente.abrirSesion(v.agente, v.sid); } });
      return App.fila({ marca: 'bandera', tono: v.acerto === false ? 'error' : v.acerto === true ? 'ok' : undefined, titulo: v.charla || 'Charla', sub: sub, sub2: true, mas: mas });
    }

    function dibujar(r) {
      App.vaciar(cont);
      var c = r.cuenta || {}, observando = r.modo !== 'proponer';
      var medida = c.marcados ? 'Marcaste ' + App.plural(c.marcados, 'caso', 'casos') + ': acertó ' + c.aciertos + '.'
        : c.habria ? 'Marcá en el ⋯ de cada una si acertó.' : 'Todavía no dijo que una charla sea de un proyecto.';
      App.add(cont,
        App.seccion('Cuando una charla es de un proyecto', [
          App.elegir({ forma: 'segmento', ancho: true, etiqueta: 'Qué hace', valor: r.modo, alCambiar: ponerModo,
            opciones: [{ valor: 'observar', titulo: 'Solo observar' }, { valor: 'proponer', titulo: 'Proponer' }] }),
          h('div.ayuda', observando
            ? 'Lee las charlas mientras pasan y anota de qué proyecto le parece cada una, sin mostrarte tarjetas. Leyó ' + App.plural(c.leidas || 0, 'charla', 'charlas') + '. ' + medida
            : 'Cuando está segura, te deja una tarjeta en la charla para sumarla al proyecto. ' + medida)
        ]),
        r.lista && r.lista.length ? A.lista('Lo que pensó', r.lista.map(fila),
          '«Sin estar segura» no saca tarjeta. Para proponer tiene que estar segura y además verlo firme: con la charla entera, en dos lecturas seguidas o con varias cosas de ese proyecto.')
          : App.vacio('bandera', 'Nada todavía', 'Cuando alguna charla le parezca de un proyecto, aparece acá.'));
    }

    cargar();
  }

  return { pintar: pintar };
})();
