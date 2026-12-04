/* «Limpiar charlas viejas»: borra de una vez las charlas sin mensajes hace más de un tiempo (de un agente o de todos), como
   «Borrar charla» una por una. Se abre desde Ajustes › Avanzado (con «De quién») y desde la lista completa de charlas de un
   agente (solo las suyas). Antes de borrar dice cuántas se van (GET /api/sesiones/viejas); las que te esperan o están
   trabajando no se tocan. Las tareas que salieron de ellas quedan siempre; lo que entregaron, salvo que se marque. */
App.limpiarCharlas = (function () {
  'use strict';
  var h = App.h, api = App.api;
  var PLAZOS = [{ valor: 30, titulo: '1 mes' }, { valor: 90, titulo: '3 meses' }, { valor: 180, titulo: '6 meses' }, { valor: 365, titulo: '1 año' }];
  var plural = function (n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); };

  /* `agente`: el id para limpiar solo sus charlas; sin él, se elige (todos por defecto) */
  return function (agente) {
    var dias = 90, quien = agente || '', conEntregas = false, plan = null, pedido = 0;
    var a = agente ? App.agente(agente) : null;
    var hj = App.hoja({ titulo: 'Limpiar charlas viejas', ancho: 440 });
    var resumen = h('div.limpiar-resumen');
    var borrar = h('button.btn.primario.peligro', { type: 'button', disabled: true, onclick: confirmar }, 'Borrar');
    var agentes = (App.E.oficina && App.E.oficina.agentes) || [];

    App.add(hj.cuerpo,
      h('p.ayuda', a ? 'Se borran las charlas con ' + a.nombre + ' que no tienen mensajes hace más de:'
        : 'Se borran las charlas que no tienen mensajes hace más de:'),
      App.elegir({ forma: 'segmento', ancho: true, etiqueta: 'Sin mensajes hace más de', valor: dias, opciones: PLAZOS,
        alCambiar: function (v) { dias = v; traer(); } }),
      !agente && agentes.length > 1 ? App.seccion('De quién', App.elegir({ forma: 'chips', etiqueta: 'De quién', valor: quien,
        opciones: [{ valor: '', titulo: 'Todos' }].concat(agentes.map(function (x) { return { valor: x.id, titulo: x.nombre, retrato: x }; })),
        alCambiar: function (v) { quien = v; traer(); } })) : null,
      resumen);
    App.add(hj.pie, App.boton.cancelar(hj), borrar);
    traer();

    function traer() {
      var n = ++pedido;
      plan = null; borrar.disabled = true; borrar.textContent = 'Borrar';
      App.add(App.vaciar(resumen), App.cargando('Contando…'));
      api.get('/api/sesiones/viejas', { dias: String(dias), agent: quien || undefined }).then(function (p) {
        if (n !== pedido) return;
        plan = p; pintar();
      }).catch(function (e) { if (n === pedido) { App.vaciar(resumen); App.fallo(e); } });
    }

    function pintar() {
      var p = plan, quedan = [];
      if (p.esperan) quedan.push(plural(p.esperan, 'te espera', 'te esperan'));
      if (p.trabajan) quedan.push(plural(p.trabajan, 'está trabajando', 'están trabajando'));
      if (p.entregas === 0) conEntregas = false;
      App.add(App.vaciar(resumen),
        h('p.limpiar-cuenta', p.charlas ? 'Se borrarían ' + plural(p.charlas, 'charla', 'charlas') + ' (' + plural(p.mensajes, 'mensaje', 'mensajes') + '). No se puede deshacer.'
          : 'No hay charlas así de viejas.'),
        quedan.length ? h('p.ayuda', 'Quedan las que tienen algo pendiente: ' + quedan.join(' y ') + '.') : null,
        p.charlas && p.entregas ? h('label.borrar-charla-op', h('input', { type: 'checkbox', checked: conEntregas, onchange: function (e) { conEntregas = e.target.checked; } }),
          h('span', 'Borrar también lo que entregaron', h('small', plural(p.entregas, 'entrega', 'entregas') + ' y sus archivos. Si no, quedan en Archivos.'))) : null,
        p.charlas ? h('p.ayuda', 'Las tareas que salieron de esas charlas quedan.') : null);
      borrar.disabled = !p.charlas;
      borrar.textContent = p.charlas ? 'Borrar ' + plural(p.charlas, 'charla', 'charlas') : 'Borrar';
    }

    function confirmar() {
      if (!plan || !plan.charlas) return;
      borrar.disabled = true;
      api.post('/api/sesiones/limpiar', { dias: dias, agent: quien || undefined, entregas: conEntregas }).then(function (r) {
        hj.cerrar();
        App.aviso(r.charlas ? (r.charlas === 1 ? 'Se borró 1 charla.' : 'Se borraron ' + r.charlas + ' charlas.') : 'No había nada para borrar.');
        if (App.Agente && App.Agente.alBorrarCharlas) App.Agente.alBorrarCharlas(r.sesiones || []);
        if (App.Nav) App.Nav.refrescar();
      }).catch(function (e) { borrar.disabled = false; App.fallo(e); });
    }
  };
})();
