/* El detalle de un renglón de la Bandeja (parte.js): lo que antes obligaba a saltar a la charla, a la entrega o al flujo
   se resuelve acá, al lado de la lista en la compu y en una hoja en el celular.
   - Una pregunta: lo último que dijo el agente, la pregunta, lo que sugiere la secretaría (se piensa al abrirla, una vez:
     backend sugerencia-respuesta.ts), las respuestas de un toque y el campo para escribirle. Lo que contestás le llega
     directo a quien preguntó, en su charla, sin abrirla.
   - Una propuesta (pasarle algo a un colega, un flujo, un proyecto, una acción, cambios en la oficina): su tarjeta de
     siempre (tarjetas.js) y, si el juez la frenó, por qué te lo pregunta.
   - Una entrega: el detalle de la entrega, entero (entregables.js enCaja).
   - Alguien trabajando: lo que le contestaste recién y en qué está.
   También lleva la cuenta de lo que contestaste hace poco (`recientes`), para que el renglón siga vivo: tu respuesta,
   después «está trabajando» y, cuando vuelve a necesitarte, arriba otra vez en rojo. */
window.App = window.App || {};
App.BandejaDetalle = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  function nombre(id) { var a = id && App.agente(id); return a ? a.nombre : App.humano.quien(id || 'persona'); }

  /* ---------------- lo que contestaste recién ---------------- */
  var FRESCO = 8000, DURA = 30 * 60000;   // tu respuesta se lee 8 s en el renglón; el recuerdo dura media hora
  var recientes = {}, oyentes = [];
  function avisar() { oyentes.forEach(function (f) { try { f(); } catch (e) {} }); }
  function anotar(agente, texto, sid) {
    if (!agente) return;
    recientes[agente] = { texto: String(texto || ''), cuando: Date.now(), sid: sid || null };
    avisar();
    setTimeout(avisar, FRESCO + 200);
  }
  function reciente(agente) {
    var r = recientes[agente];
    if (!r) return null;
    if (Date.now() - r.cuando > DURA) { delete recientes[agente]; return null; }
    return { texto: r.texto, cuando: r.cuando, sid: r.sid, fresco: Date.now() - r.cuando < FRESCO };
  }
  /* a quién le contestaste hace segundos y todavía no figura trabajando (su renglón gris se muestra igual) */
  function reciencitos() {
    return Object.keys(recientes).filter(function (id) { return Date.now() - recientes[id].cuando < 20000; });
  }

  /* ---------------- piezas ---------------- */
  function cab(ag, titulo, sub, verCharla) {
    return h('div.det-cab',
      ag ? App.retratoImg(ag, 'det-cara', 96) : h('span.det-cara.ico', App.icono('chispa')),
      h('div.det-quien', h('b', titulo), sub ? h('span', sub) : null),
      verCharla ? h('button.enlace.det-ver', { type: 'button', onclick: verCharla }, 'Ver la charla') : null);
  }
  function subDe(ag, cuando) { return [ag && ag.rol ? ag.rol : null, cuando ? App.hace(cuando) : null].filter(Boolean).join(' · '); }
  function aCharla(agente, sid) {
    /* el mismo hilo que en Hablar (al costado), con «‹ Pendiente» para volver */
    if (agente && sid && App.Agente.hilosPrendidos && App.Agente.hilosPrendidos() && App.agente(agente))
      App.Nav.irVolviendo('#/hablar/hilo/' + encodeURIComponent(agente) + '/' + encodeURIComponent(sid), 'Pendiente', location.hash || '#/bandeja/hoy');
    else if (agente && sid) App.Agente.abrirSesion(agente, sid);
    else if (agente && App.agente(agente)) App.Agente.abrir(agente, 'chat');
  }
  function porque(x) {
    var p = x && x.porque;
    if (!p) return null;
    var t = p.quien === 'piso' ? (p.razon || 'Esto siempre te lo pregunta.') : (p.razon || 'El juez prefirió preguntarte.');
    return h('p.det-porque', h('b', 'Por qué te lo pregunta: '), t);
  }
  function armar(cont, cabecera, cuerpo) {
    App.add(App.vaciar(cont), cabecera, h('div.det-cuerpo', cuerpo));
  }

  /* ---------------- una pregunta ---------------- */
  var sugerencias = {};   // id de la tarjeta → la sugerencia ya pedida (o null si no hubo)
  function pedirSugerencia(t) {
    if (t.sugerencia !== undefined) return Promise.resolve(t.sugerencia || null);
    if (sugerencias[t.id] !== undefined) return Promise.resolve(sugerencias[t.id]);
    return App.api.get('/api/charlas/tarjetas/' + t.id + '/sugerencia').then(function (r) { sugerencias[t.id] = r.sugerencia || null; return sugerencias[t.id]; });
  }
  function pregunta(cont, item, cx) {
    var t = item.t, ag = App.agente(t.agente), nom = nombre(t.agente), mandado = false;
    var ctx = h('div.det-ctx.oculto'), sug = h('div.det-sug'), chips = h('div.det-resp');
    var txt = h('textarea.campo', { rows: 1, maxlength: 4000, placeholder: ((t.opciones || []).length ? 'O escribile a ' : 'Escribile a ') + nom + '…' });
    var enviar = h('button.btn.primario.icono', { type: 'button', title: 'Mandar', disabled: true }, App.icono('enviar'));
    var puede = !!(App.Agente && App.Agente.mandar && ag);

    function listo(texto) { mandado = true; anotar(t.agente, texto, t.session); cx.resuelto(item); }
    function conTexto(texto) {
      if (mandado || !puede) return;
      App.Agente.mandar(t.agente, texto, function () { cx.cambio(); }, t.session);
      listo(texto);
    }
    function conOpcion(i) {
      if (mandado) return;
      mandado = true;
      App.api.post('/api/charlas/tarjetas/' + t.id, { accion: 'responder', opcion: i }).then(function (r) {
        if (r.mensaje && puede) App.Agente.mandar(r.mensaje.agente, r.mensaje.texto, function () { cx.cambio(); }, r.mensaje.session);
        listo(t.opciones[i].texto);
      }).catch(function (e) { mandado = false; App.fallo(e); pintarChips(null); });
    }
    function chip(texto, detalle, fuerte, alTocar) {
      return h('button.det-chip' + (fuerte ? '.fuerte' : ''), { type: 'button', disabled: !puede, onclick: function (ev) { ev.currentTarget.disabled = true; alTocar(); } },
        h('b', texto), detalle ? h('small', detalle) : null);
    }
    function pintarChips(s) {
      var ops = t.opciones || [];
      if (ops.length) App.add(App.vaciar(chips), ops.map(function (o, i) { return chip(o.texto, o.detalle, s && s.opcion === i, function () { conOpcion(i); }); }));
      else App.add(App.vaciar(chips), ((s && s.respuestas) || []).map(function (r, i) { return chip(r, null, i === 0, function () { conTexto(r); }); }));
      chips.classList.toggle('oculto', !chips.firstChild);
    }
    function pintarSug(s) {
      var sec = App.secretaria && App.secretaria();
      App.vaciar(sug);
      if (s && s.texto) App.add(sug, App.icono('chispa'), h('div', h('b', sec ? sec.nombre + ' sugiere' : 'Sugerencia'), h('span', s.texto)));
      sug.classList.toggle('oculto', !(s && s.texto));
    }

    txt.addEventListener('input', function () { txt.style.height = 'auto'; txt.style.height = Math.min(txt.scrollHeight, 160) + 'px'; enviar.disabled = !txt.value.trim(); });
    txt.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey && !App.movil) { ev.preventDefault(); enviar.click(); } });
    enviar.onclick = function () { var v = txt.value.trim(); if (v) { enviar.disabled = true; conTexto(v); } };

    armar(cont, cab(ag, nom + ' te pregunta', subDe(ag, t.creado), function () { aCharla(t.agente, t.session); }), [
      ctx, h('h3.det-pregunta' + (t.tarea ? '.renglones' : ''), t.texto), sug, chips,
      puede ? h('div.det-escribir', txt, enviar) : null,
      puede ? h('p.det-nota', 'Le llega a ' + nom + ' en su charla. No hace falta abrirla.') : null
    ]);
    pintarChips(null);

    /* lo último que dijo antes de preguntar: de dónde viene la pregunta, sin ir a la charla */
    if (t.session) App.api.get('/api/historial', { agent: t.agente, session: t.session }).then(function (r) {
      if (!cont.isConnected) return;
      var ms = (r.msgs || []).filter(function (m) { return m.r === 'a' && !m.e && String(m.t || '').trim(); }), ult = ms[ms.length - 1];
      if (!ult || ult.t.replace(/\s+/g, ' ').trim() === String(t.texto).replace(/\s+/g, ' ').trim()) return;
      var caja = App.htmlSeguro(h('div.md-doc.det-ctx-txt'), App.markdown(ult.t));
      var mas = h('button.enlace.det-ctx-mas', { type: 'button', onclick: function () { ctx.classList.add('entero'); } }, 'Ver todo');
      App.add(App.vaciar(ctx), h('small', 'Lo último que dijo'), caja, mas);
      ctx.classList.remove('oculto');
      requestAnimationFrame(function () { if (caja.scrollHeight <= caja.clientHeight + 4) ctx.classList.add('entero'); });
    }).catch(function () { /* sin contexto: queda la pregunta */ });

    /* la sugerencia: guardada en la tarjeta si ya se pensó; si no, se piensa ahora (una vez) */
    var sec = App.secretaria && App.secretaria();
    if (t.sugerencia === undefined && sugerencias[t.id] === undefined) {
      App.add(App.vaciar(sug), h('span.giro'), h('div', h('span', (sec ? sec.nombre : 'Se') + ' está pensando qué conviene…')));
      sug.classList.add('pensando');
    }
    pedirSugerencia(t).then(function (s) {
      if (!cont.isConnected || mandado) return;
      sug.classList.remove('pensando');
      pintarSug(s); pintarChips(s);
    }).catch(function () { sug.classList.remove('pensando'); pintarSug(null); });
  }

  /* ---------------- propuestas: la tarjeta de siempre, con el porqué ---------------- */
  function propuesta(cont, item, cx) {
    var t = item.t, ag = App.agente(t.agente);
    /* la tarjeta ya dice qué propone y lleva a la charla: arriba va solo quién */
    armar(cont, cab(ag, nombre(t.agente), subDe(ag, t.creado)),
      [porque(t), App.Tarjetas.de(t, { enBandeja: true, alCambiar: function () { cx.cambio(); } })]);
  }
  function accion(cont, item, cx) {
    var a = item.a, ag = App.agente(a.agente);
    if (a.entrega && App.Entregables && App.Entregables.enCaja) { entrega(cont, a.entrega, cx); return; }
    armar(cont, cab(ag, nombre(a.agente), subDe(ag, a.creada)),
      [porque(a), App.Tarjetas.accion(a, { enBandeja: true, alCambiar: function () { cx.cambio(); } })]);
  }
  function cambios(cont, item, cx) {
    var g = item.g, ag = App.agente(g.agente), t0 = (g.tarjetas || [])[0] || {};
    armar(cont, cab(ag, nombre(g.agente), subDe(ag, t0.creado || t0.creada)),
      [App.Tarjetas.cambios(g.tarjetas, { enBandeja: true, entero: true, agente: g.agente, session: g.session, alCambiar: function () { cx.cambio(); } })]);
  }

  /* ---------------- una entrega: su detalle entero, acá mismo ---------------- */
  function entrega(cont, id, cx) {
    cont.classList.add('det-entrega');
    App.Entregables.enCaja(cont, id, function () { cx.cambio(); });
  }

  /* ---------------- un flujo que te espera ----------------
     Si salió de una charla tiene su tarjeta (con «Aprobar» / «Hecho»); si espera tu aprobación, la entrega del paso; si no,
     qué te toca y el botón para abrirlo. */
  function flujo(cont, item, cx) {
    var f = item.f, ag = App.agente(f.arranco) || App.agente(f.quien), paso = f.pasoNombre || 'paso ' + (f.paso + 1);
    var abrir = function () { if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(f.corrida); };
    var titulo = f.nombre || f.flujoNombre || 'Flujo';
    function suelto() {
      armar(cont, cab(ag || null, titulo, f.estado === 'esperando_aprobacion' ? 'Espera tu aprobación' : 'Te toca un paso'), [
        h('h3.det-pregunta', f.estado === 'esperando_aprobacion' ? 'Para aprobar: «' + paso + '»' : 'Te toca «' + paso + '»'),
        h('div.det-acc', h('button.btn.primario', { type: 'button', onclick: abrir }, 'Abrir el flujo'))
      ]);
    }
    if (item.t && App.Tarjetas) {
      armar(cont, cab(ag || null, titulo, f.estado === 'esperando_aprobacion' ? 'Espera tu aprobación' : 'Te toca un paso'),
        [App.Tarjetas.de(item.t, { enBandeja: true, alCambiar: function () { cx.cambio(); } }),
          h('div.det-acc', h('button.enlace', { type: 'button', onclick: abrir }, 'Ver el flujo entero'))]);
      return;
    }
    suelto();
    if (f.estado !== 'esperando_aprobacion' || !App.Entregables || !App.Entregables.enCaja) return;
    App.api.get('/api/flujos/corridas/' + f.corrida).then(function (r) {
      if (!cont.isConnected) return;
      var c = r.corrida || r, ps = c.pasos || r.pasos || [], p = ps[f.paso] || {}, its = p.intentos || [];
      var id = c.entrega || p.entrega || (its.length ? its[its.length - 1].entrega : null);
      if (id) entrega(cont, id, cx);
    }).catch(function () { /* queda el botón para abrirlo */ });
  }

  /* ---------------- alguien trabajando: tu respuesta y en qué está ---------------- */
  function trabaja(cont, item) {
    var ag = App.agente(item.agente), r = reciente(item.agente), sid = item.sid || (r && r.sid);
    armar(cont, cab(ag, nombre(item.agente), ag && ag.rol, function () { aCharla(item.agente, sid); }), [
      r ? h('div.det-mio', h('small', 'Le contestaste ' + App.hace(new Date(r.cuando))), h('div.det-burbuja', r.texto)) : null,
      h('div.det-vivo', h('i.rg-punto.vivo'), h('span', item.tarea ? 'Está trabajando: ' + item.tarea : 'Está trabajando…')),
      h('p.det-nota', 'Cuando termine o te necesite de nuevo, vuelve arriba en la lista.')
    ]);
  }

  function pintar(cont, item, cx) {
    cont.classList.remove('det-entrega');
    if (item.tipo === 'tarjeta') (item.t.tipo === 'pregunta' ? pregunta : propuesta)(cont, item, cx);
    else if (item.tipo === 'accion') accion(cont, item, cx);
    else if (item.tipo === 'cambios') cambios(cont, item, cx);
    else if (item.tipo === 'entrega') entrega(cont, item.e.id, cx);
    else if (item.tipo === 'flujo') flujo(cont, item, cx);
    else if (item.tipo === 'trabaja') trabaja(cont, item);
  }

  return { pintar: pintar, anotar: anotar, reciente: reciente, reciencitos: reciencitos, alCambiar: function (f) { oyentes.push(f); } };
})();
