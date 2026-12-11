/* «Contestar»: la única manera de contestarle a un agente desde la Bandeja, sea la secretaría o cualquier otro. Lo que
   escribís le llega en la conversación de donde salió lo que contestás (la del reporte, la de la entrega, la de la
   pregunta), sin reemplazar nada ni abrir el chat. Ahí mismo se abre el campo; mientras responde, «Esperando»; después,
   «Le contestaste · Ver en el chat». Lo usan los reportes de la secretaría (propuestas.js), las entregas
   (entregables.js) y las preguntas de las charlas (tarjetas.js).

   App.Contestar.boton(op) → un bloque que se maneja solo: el botón, el campo y lo que quedó. op: {
     clave: qué se contesta (para recordar que ya le contestaste mientras la app esté abierta),
     agente, sid: a quién y en qué charla (sin sid, en la abierta de ese agente),
     nombre?: cómo se llama (si no, el del agente), nota?: el renglón chico bajo el campo,
     texto?(lo que escribiste) → lo que le llega (p. ej. con el pendiente citado),
     etiqueta?: el texto del botón ('Contestar'), primario?: relleno,
     alMandar?(), alResponder?(): para repintar lo de alrededor }
   App.Contestar.mandar(op, texto): manda sin campo (p. ej. al elegir una opción).
   App.Contestar.de(clave): {esperando, sid, agente} si ya le contestaste; App.Contestar.hecho(clave): «Le contestaste · Ver en el chat». */
App.Contestar = (function () {
  var h = function () { return App.h.apply(null, arguments); };
  var registro = {};

  function nombreDe(op) { var a = App.agente && App.agente(op.agente); return op.nombre || (a ? a.nombre : 'el agente'); }
  function puede(op) { return !!(op.agente && App.Agente && App.Agente.mandar && App.agente && App.agente(op.agente)); }

  function mandar(op, texto) {
    var r = registro[op.clave] = { agente: op.agente, esperando: true };
    r.sid = App.Agente.mandar(op.agente, op.texto ? op.texto(texto) : texto, function () {
      r.esperando = false;
      if (op.alResponder) op.alResponder();
    }, op.sid || null);
    if (op.alMandar) op.alMandar(); else App.aviso('Le llegó a ' + nombreDe(op) + '.');
    return r;
  }

  function verChat(r) {
    return h('button.rep-link', { type: 'button', onclick: function () { App.Agente.abrirSesion(r.agente, r.sid); } }, 'Ver en el chat');
  }
  function hecho(clave) {
    var r = registro[clave];
    if (!r) return null;
    return h('div.rep-contestado', r.esperando ? 'Le contestaste: lo está viendo · ' : 'Le contestaste · ', verChat(r));
  }

  /* el campo en `pie`: `mandar(texto)` al tocar la flecha (o Enter en la compu) y `cerrar()` al cancelar */
  function campo(pie, nombre, nota, enviarFn, cerrar) {
    var txt = h('textarea.campo', { rows: 1, placeholder: 'Contestale a ' + nombre + '…', maxlength: 4000 });
    var enviar = h('button.btn.chico.primario.icono', { type: 'button', title: 'Mandar', disabled: true }, App.icono('enviar'));
    var cancelar = h('button.btn.chico.fantasma', { type: 'button', onclick: cerrar }, 'Cancelar');
    txt.addEventListener('input', function () { txt.style.height = 'auto'; txt.style.height = Math.min(txt.scrollHeight, 160) + 'px'; enviar.disabled = !txt.value.trim(); });
    txt.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey && !App.movil) { ev.preventDefault(); enviar.click(); } if (ev.key === 'Escape') cerrar(); });
    enviar.onclick = function () { var v = txt.value.trim(); if (v) { enviar.disabled = true; enviarFn(v); } };
    App.add(App.vaciar(pie), h('div.rep-contestar', txt, enviar), h('div.rep-contestar-pie', h('span', nota), cancelar));
    txt.focus();
  }

  function boton(op) {
    var caja = h('div.contestar');
    if (!puede(op)) return caja;
    var nombre = nombreDe(op);
    var nota = op.nota || 'Le llega a ' + nombre + ' en la misma conversación';
    function pintar() {
      var hechoEl = hecho(op.clave);
      App.add(App.vaciar(caja), hechoEl, h('div.rep-prop-acc', h('button.btn.chico' + (op.primario && !hechoEl ? '.primario' : ''), { type: 'button', onclick: abrir },
        hechoEl ? 'Contestar otra cosa' : (op.etiqueta || 'Contestar'))));
    }
    function abrir() {
      campo(caja, nombre, nota, function (v) {
        var sigue = op.alMandar;
        mandar(Object.assign({}, op, { alMandar: function () { pintar(); if (sigue) sigue(); }, alResponder: function () { pintar(); if (op.alResponder) op.alResponder(); } }), v);
      }, pintar);
    }
    pintar();
    caja.abrir = abrir;
    return caja;
  }

  /* «Dárselo a un agente» (un pendiente del reporte de la secretaría o de una reunión): no arma una tarea, se lo deriva. Le
     llega como mensaje en una charla nueva con ese agente, que se pone a trabajar ya; en la Bandeja se lo ve trabajando
     (bandeja-detalle.js) y, si te necesita, te pregunta ahí. `alResponder()` al terminar. Devuelve la charla. */
  function derivar(agente, texto, alResponder) {
    var a = App.agente && App.agente(agente);
    if (!a || !App.Agente || !App.Agente.mandar) return null;
    var sid = App.Agente.mandar(agente, texto, function () { if (alResponder) alResponder(); }, App.uuid());
    if (App.BandejaDetalle) App.BandejaDetalle.anotar(agente, texto, sid);
    App.aviso('Se lo pasaste a ' + a.nombre + '.', false, { texto: 'Ver la charla', fn: function () { App.Agente.abrirSesion(agente, sid); } });
    return sid;
  }

  return { boton: boton, mandar: mandar, campo: campo, hecho: hecho, puede: puede, derivar: derivar, de: function (clave) { return registro[clave] || null; } };
})();
