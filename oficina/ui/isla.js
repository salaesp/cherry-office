/* La isla de la app de escritorio (oficina/isla.html, desktop/src/isla.ts): la oficina siempre a mano sin abrir la ventana
   grande. Cerrada es una pastilla negra arriba, en el centro (pegada al notch o dentro de la barra de menú) que dice lo
   justo: cuántas cosas te esperan, si hay alguien trabajando o si la secretaría te está contestando. Al pasar el mouse (o
   con ⌥ Espacio) baja con:
   - «Te espera»: lo que espera una decisión tuya (las tarjetas del charm: /api/charm/inicio), con su botón principal;
   - «Trabajando»: quién está trabajando ahora y en qué (/api/actividad);
   - «Sigue hoy»: lo que queda de la agenda de hoy;
   - un campo para pedirle algo a la secretaría, con la respuesta en vivo (/api/charm/preguntar + /api/charm/respuesta),
     que sigue en la misma charla en la app.
   En Windows (forma=panel) no hay pastilla: es el mismo panel, que abre desde el ícono de la bandeja o con Alt + Espacio.
   Tocar una fila abre la ventana grande en ese lugar. Sin la app (en el navegador, para probar) se ve igual y no abre nada. */
window.App = window.App || {};
App.Isla = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var puente = window.oficinaIsla || null;
  var decir = function (m) { if (puente) puente.decir(m); };
  var forma = (location.search.match(/[?&]forma=(\w+)/) || [])[1] || 'mac';   // mac | panel
  var esPanel = forma === 'panel';
  var mac = /Mac/.test(navigator.platform || '') || (window.oficinaApp && window.oficinaApp.plataforma === 'darwin');
  var ATAJO = mac ? '⌥ Espacio' : 'Alt + Espacio';
  var MAX_FILAS = 3;
  var NOTCH = 190;   // el ancho del notch (las MacBook no lo dicen): las alas van por fuera

  /* lugar: lo que dice la app (notch o barra, su alto y si la barra de menú se ve); sin app, una barra de menú común */
  var lugar = { forma: esPanel ? 'panel' : 'barra', alto: 24, barra: true };
  var datos = { inicio: null, actividad: null };
  var agentes = [], agentesTs = 0, secId = null;
  var abierta = esPanel, fijada = false, encima = false, ratonEnIsla = false;
  var charla = null, firmaCharla = '';   // {pregunta, texto, haciendo, listo, error, id}
  var raiz, pastilla, panel, cuerpo, campo, pie, relojAbrir = 0, relojCerrar = 0, relojTraer = 0, relojRespuesta = 0;

  /* ---------------- datos ---------------- */
  function traer() {
    clearTimeout(relojTraer);
    var hoy = Date.now();
    var pedidos = [
      App.api.get('/api/charm/inicio', { de: 'isla' }).then(function (r) { datos.inicio = r; }, function () {}),
      App.api.get('/api/actividad').then(function (r) { datos.actividad = r; }, function () {})
    ];
    if (hoy - agentesTs > 60000) {
      pedidos.push(App.api.get('/api/agentes').then(function (r) { agentes = r.agentes || []; agentesTs = hoy; }, function () {}));
      pedidos.push(App.api.get('/api/secretaria').then(function (r) { secId = r.agente ? r.agente.id : null; }, function () {}));
    }
    Promise.all(pedidos).then(pintar, pintar).then(function () {
      relojTraer = setTimeout(traer, abierta ? 3000 : 8000);
    });
  }
  function agente(id) { return agentes.filter(function (a) { return a.id === id; })[0] || null; }
  function porNombre(n) { return agentes.filter(function (a) { return a.nombre === n; })[0] || null; }
  function secretaria() {
    var a = secId ? agente(secId) : null;
    if (a) return a;
    var n = datos.inicio && datos.inicio.secretaria;
    return n ? (porNombre(n) || { id: 'secretaria', nombre: n }) : null;
  }
  function tarjetas() { return (datos.inicio && datos.inicio.tarjetas) || []; }
  function trabajando() {
    var ags = (datos.actividad && datos.actividad.agentes) || {};
    return Object.keys(ags).map(function (id) { var x = ags[id]; x.id = id; return x; });
  }
  /* lo de hoy, sin repetir: una tarea y un evento con el mismo nombre a la misma hora son lo mismo (queda el evento) */
  function agenda() {
    var vistos = {};
    return ((datos.inicio && datos.inicio.agenda) || []).filter(function (f) {
      var k = f.hora + '|' + String(f.texto || '').trim().toLowerCase();
      if (vistos[k]) return false;
      vistos[k] = true;
      return true;
    });
  }
  function paraLeer() { return (datos.inicio && datos.inicio.leer) || []; }
  function irDe(t) { return (datos.inicio && datos.inicio.ir && datos.inicio.ir[t.id]) || '#/bandeja/hoy'; }

  /* ---------------- abrir y cerrar ---------------- */
  function abrir(conFoco) {
    clearTimeout(relojCerrar); clearTimeout(relojAbrir);
    if (conFoco) fijada = true;
    if (!abierta) {
      abierta = true;
      decir({ tipo: 'abierta', si: true });
      pintar();
      traer();
    }
    if (conFoco) setTimeout(function () { if (campo) campo.focus(); }, 30);
    mouse(true);
  }
  function cerrar() {
    clearTimeout(relojCerrar); clearTimeout(relojAbrir);
    if (esPanel) { if (campo) campo.blur(); decir({ tipo: 'abierta', si: false }); fijada = false; return; }
    if (!abierta) return;
    abierta = false; fijada = false;
    if (campo) campo.blur();
    decir({ tipo: 'abierta', si: false });
    pintar();
    mouse(ratonEnIsla);
  }
  /* se queda abierta mientras escribís, mientras te contesta o si la abriste con el atajo */
  function sostenida() {
    return fijada || (campo && (document.activeElement === campo || campo.value.trim())) || (charla && !charla.listo);
  }
  function cerrarLuego() {
    clearTimeout(relojAbrir);
    if (esPanel || !abierta || sostenida()) return;
    clearTimeout(relojCerrar);
    relojCerrar = setTimeout(cerrar, 350);
  }
  /* la ventana deja pasar los clics salvo sobre la isla (cerrada: la pastilla; abierta: el panel) */
  function mouse(si) {
    if (esPanel || si === encima) return;
    encima = si;
    decir({ tipo: 'mouse', encima: si });
  }
  /* sobre la pastilla o, abierta, sobre el panel (y el hueco entre los dos) */
  function adentro(ev) {
    function en(el, abajo) {
      if (!el || !el.getClientRects().length) return false;
      var r = el.getBoundingClientRect();
      return ev.clientX >= r.left - 4 && ev.clientX <= r.right + 4 && ev.clientY >= r.top - 2 && ev.clientY <= r.bottom + abajo;
    }
    return en(pastilla, 10) || (abierta && en(panel, 6));
  }
  function abrirApp(hash) {
    if (puente) decir({ tipo: 'app', hash: hash || undefined });
    else if (hash) window.open('/' + hash, '_blank');
  }

  /* ---------------- la pastilla (cerrada) ---------------- */
  function hablando() { return charla && !charla.listo; }
  function caraChica(a, tam) { return a ? App.retratoImg(a, 'isla-cara', tam || 40) : h('span.isla-cara.vacia'); }
  function pintarPastilla() {
    var n = tarjetas().length, t = trabajando().length, l = paraLeer().length, sec = secretaria();
    var izq = null, der = null, texto = null, uno = false;
    if (hablando()) {
      izq = caraChica(sec);
      der = h('span.isla-puntos', h('i'), h('i'), h('i'));   // puntos de escribir: nada de ondas, que parecen voz
      texto = (sec ? sec.nombre : 'La secretaría') + (charla.haciendo ? ' está en eso' : ' te responde');
    } else if (n) {
      izq = t ? h('span.giro.isla-giro') : caraChica(sec);
      der = h('span.isla-cuenta', String(n));
      texto = App.plural(n, 'te espera', 'te esperan').replace(/^\d+ /, '');
    } else if (t) {
      izq = h('span.giro.isla-giro');
      der = h('span.isla-num', String(t));
      // en la barra, si es uno solo, con su nombre: «Tomás está trabajando»
      var tr0 = trabajando()[0];
      uno = t === 1;
      texto = uno ? (agente(tr0.id) || { nombre: tr0.id }).nombre + ' está trabajando' : 'trabajando';
    } else if (l) {
      izq = caraChica(sec);
      der = h('span.isla-cuenta.leer', String(l));
      texto = 'para leer';
    }
    var notch = lugar.forma === 'notch';
    var vacia = !izq && !der;
    pastilla.className = 'isla-pastilla ' + (notch ? 'en-notch' : 'en-barra') + (vacia ? ' vacia' : '') + (n ? ' espera' : '') + (!notch && !lugar.barra ? ' sola' : '');
    pastilla.style.height = (notch ? lugar.alto : Math.max(20, lugar.alto - 2)) + 'px';
    pastilla.style.top = notch ? '0' : '1px';
    if (notch) pastilla.style.width = (NOTCH + (vacia ? 0 : 84)) + 'px';
    else pastilla.style.width = '';
    // con la barra de menú escondida (pantalla completa), solo si algo te espera
    pastilla.classList.toggle('escondida', !lugar.barra && !n && !hablando());
    App.vaciar ? App.vaciar(pastilla) : (pastilla.textContent = '');
    if (notch) {
      App.add(pastilla, h('span.isla-ala.izq', izq), h('span.isla-hueco'), h('span.isla-ala.der', der));
    } else {
      // quieta: la cara y el nombre (sola, la cara se perdía en la barra)
      App.add(pastilla, izq || caraChica(sec, 48), h('span.isla-texto', texto ? (der && !hablando() && !uno ? [der, ' ', texto] : texto) : (sec ? sec.nombre : '')),
        hablando() ? der : null);
    }
  }

  /* ---------------- el panel (abierta) ---------------- */
  function seccion(titulo, filas) {
    return h('section.isla-sec', h('h4.isla-tit', titulo), h('div.isla-grupo', filas));
  }
  function botonTarjeta(t) {
    var bs = t.botones || [];
    var b = bs.filter(function (x) { return x.fuerte; })[0] || bs[0];
    if (!b) return null;
    return h('button.btn.chico' + (b.fuerte ? '.primario' : ''), { type: 'button', onclick: function (ev) {
      ev.stopPropagation();
      var el = ev.currentTarget; el.disabled = true;
      App.api.post('/api/charm/tarjeta', { id: t.id, accion: b.id }).then(traer, function (e) { el.disabled = false; App.fallo && App.fallo(e); });
    } }, b.titulo);
  }
  function filaTarjeta(t) {
    var a = porNombre(t.rotulo);
    return App.fila({ marca: a || (/revisar/i.test(t.rotulo) ? 'bandeja' : 'campana'), titulo: t.titulo, sub: t.rotulo,
      principal: botonTarjeta(t), alTocar: function () { abrirApp(irDe(t)); } });
  }
  function filaLeer(x) {
    var a = x.rotulo ? porNombre(x.rotulo) : null;
    return App.fila({ marca: a || 'libro', titulo: x.titulo, sub: x.texto || null, alTocar: function () { abrirApp(x.ir || '#/bandeja/hoy'); } });
  }
  function filaTrabajo(x) {
    var a = agente(x.id) || { id: x.id, nombre: x.id };
    var sub = x.tarea || x.objetivo || '';
    return App.fila({ marca: a, titulo: a.nombre, sub: sub, estado: App.estado('trabajando'),
      alTocar: function () { abrirApp('#/equipo/' + encodeURIComponent(x.id) + (x.sid ? '/' + encodeURIComponent(x.sid) : '')); } });
  }
  function filaAgenda(f) {
    return App.fila({ cmp: true, marca: f.tipo === 'tarea' ? 'tareas' : 'calendario', titulo: f.texto, principal: h('small.isla-hora', f.hora),
      alTocar: function () { abrirApp('#/bandeja/hoy'); } });
  }
  function mas(n, que, hash) {
    return App.fila({ cmp: true, titulo: 'y ' + App.plural(n, que, que) + ' más', alTocar: function () { abrirApp(hash); }, clase: 'isla-mas' });
  }
  function pintarCharla() {
    if (!charla) return null;
    var sec = secretaria();
    var resp;
    if (charla.error) resp = h('div.msg.a.isla-error', charla.error);
    else if (charla.texto) resp = h('div.msg.a', charla.texto);
    else resp = h('div.msg.a.isla-pensando', h('span.giro'), ' ', charla.haciendo || ((sec ? sec.nombre : 'La secretaría') + ' está pensando…'));
    var seguir = charla.listo && !charla.error ? h('div.isla-seguir',
      h('button.rep-link', { type: 'button', onclick: function () { abrirApp(secId ? '#/equipo/' + encodeURIComponent(secId) + '/' + sesion() : '#/hablar'); } }, 'Seguir en la app'),
      h('button.rep-link', { type: 'button', onclick: function () { charla = null; nuevaSesion(); pintar(); if (campo) campo.focus(); } }, 'Cerrar charla')) : null;
    return h('div.isla-charla', h('div.msg.u', charla.pregunta), resp, seguir);
  }
  function pintarPanel() {
    var ts = tarjetas(), tr = trabajando(), ag = agenda();
    var partes = [];
    /* con una charla abierta, el panel es la charla: lo de hoy vuelve con «cerrar charla»
       (y el «Trabajando» de la secretaría ya se ve en la respuesta que se está armando) */
    if (charla) ts = tr = ag = [];
    if (ts.length) {
      var ft = ts.slice(0, MAX_FILAS).map(filaTarjeta);
      if (ts.length > MAX_FILAS) ft.push(mas(ts.length - MAX_FILAS, 'cosa', '#/bandeja/hoy'));
      partes.push(seccion('Te espera', ft));
    }
    if (tr.length) {
      var fw = tr.slice(0, MAX_FILAS).map(filaTrabajo);
      if (tr.length > MAX_FILAS) fw.push(mas(tr.length - MAX_FILAS, 'trabajando', '#/equipo'));
      partes.push(seccion('Trabajando', fw));
    }
    var pl = charla ? [] : paraLeer();
    if (pl.length) {
      var fl = pl.slice(0, MAX_FILAS).map(filaLeer);
      if (pl.length > MAX_FILAS) fl.push(mas(pl.length - MAX_FILAS, 'cosa', '#/bandeja/hoy'));
      partes.push(seccion('Para leer', fl));
    }
    if (ag.length) partes.push(seccion('Sigue hoy', ag.slice(0, MAX_FILAS).map(filaAgenda)));
    if (!partes.length && !charla && datos.inicio) partes.push(h('p.isla-calma', 'Todo al día. Nadie está trabajando ahora.'));
    var c = pintarCharla();
    // se vuelve a armar en cada vuelta: queda donde estaba, salvo que la charla cambió (entonces, a la vista)
    var firma = charla ? [charla.pregunta, charla.texto.length, charla.haciendo, charla.listo, charla.error].join('|') : '';
    var antes = cuerpo.scrollTop;
    App.vaciar ? App.vaciar(cuerpo) : (cuerpo.textContent = '');
    App.add(cuerpo, partes, c);
    if (firma && firma !== firmaCharla) cuerpo.scrollTop = cuerpo.scrollHeight;
    else cuerpo.scrollTop = antes;
    firmaCharla = firma;
    var sec = secretaria();
    campo.placeholder = 'Pedile algo a ' + (sec ? sec.nombre : 'la secretaría') + '…';
  }
  function pintar() {
    if (!raiz) return;
    raiz.className = 'isla ' + (esPanel ? 'es-panel' : 'es-' + lugar.forma) + (abierta ? ' abierta' : ' cerrada');
    if (!esPanel) {
      raiz.style.setProperty('--isla-alto', lugar.alto + 'px');
      pintarPastilla();
    }
    if (abierta) pintarPanel();
  }

  /* ---------------- pedirle algo ---------------- */
  var CLAVE = 'oficina.isla.sesion', VIDA = 3 * 3600 * 1000;
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  }
  function sesion() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(CLAVE) || 'null'); } catch (e) { s = null; }
    if (!s || !s.id || Date.now() - (s.ts || 0) > VIDA) s = { id: uuid(), ts: Date.now() };
    try { localStorage.setItem(CLAVE, JSON.stringify({ id: s.id, ts: Date.now() })); } catch (e) { /* */ }
    return s.id;
  }
  function nuevaSesion() { try { localStorage.removeItem(CLAVE); } catch (e) { /* */ } }
  function mandar() {
    var texto = campo.value.trim();
    if (!texto || hablando()) return;
    campo.value = ''; ajustarCampo();
    charla = { pregunta: texto, texto: '', haciendo: '', listo: false };
    pintar();
    App.api.post('/api/charm/preguntar', { texto: texto, sesion: sesion(), vivo: true, voz: false }).then(function (r) {
      charla.id = r.id;
      mirar();
    }, function (e) {
      charla.listo = true; charla.error = (e && e.message) || 'No le llegó. Probá de nuevo.';
      pintar();
    });
  }
  function mirar() {
    clearTimeout(relojRespuesta);
    if (!charla || charla.listo) return;
    App.api.get('/api/charm/respuesta', { id: charla.id }).then(function (r) {
      if (!charla) return;
      if (r.listo) {
        charla.listo = true;
        if (r.error) charla.error = r.error; else { charla.texto = r.reply || ''; charla.haciendo = ''; }
        traer();
      } else {
        if (r.texto) charla.texto = r.texto;
        charla.haciendo = r.haciendo || '';
        relojRespuesta = setTimeout(mirar, 600);
      }
      pintar();
    }, function () {
      relojRespuesta = setTimeout(mirar, 1500);
    });
  }
  function ajustarCampo() {
    campo.style.height = 'auto';
    campo.style.height = Math.min(120, campo.scrollHeight) + 'px';
  }

  /* ---------------- armar ---------------- */
  function armar() {
    document.documentElement.classList.add(esPanel ? 'isla-doc-panel' : 'isla-doc-mac');
    pastilla = h('div.isla-pastilla', { role: 'button', 'aria-label': 'Abrir la isla' });
    campo = h('textarea', { rows: '1', placeholder: 'Pedile algo…', 'aria-label': 'Pedile algo a la secretaría' });
    var enviar = h('button.btn.redactar-accion', { type: 'button', title: 'Mandar', 'aria-label': 'Mandar', onclick: mandar }, App.icono('enviar'));
    var redactar = h('div.redactar.pildora.isla-redactar', h('div.redactar-caja', campo, h('div.redactar-barra', h('span.redactar-hueco'), enviar)));
    cuerpo = h('div.isla-cuerpo');
    pie = h('div.isla-pie',
      h('button.rep-link', { type: 'button', onclick: function () { abrirApp(); } }, 'Abrir la app'),
      h('span.isla-atajo', h('kbd', ATAJO), ' desde cualquier lado'));
    panel = h('div.isla-panel', cuerpo, redactar, pie);
    raiz = h('div.isla', pastilla, panel);
    document.body.appendChild(raiz);

    campo.addEventListener('input', ajustarCampo);
    campo.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); mandar(); }
    });
    campo.addEventListener('focus', function () { fijada = true; decir({ tipo: 'teclado' }); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { if (campo.value) { campo.value = ''; ajustarCampo(); } else cerrar(); } });

    if (!esPanel) {
      pastilla.addEventListener('mouseenter', function () { clearTimeout(relojCerrar); relojAbrir = setTimeout(function () { abrir(false); }, 120); });
      pastilla.addEventListener('click', function () { abrir(true); });
      raiz.addEventListener('mouseleave', cerrarLuego);
      panel.addEventListener('mouseenter', function () { clearTimeout(relojCerrar); });
      // la ventana cerrada deja pasar el mouse; la app igual manda los movimientos: así se sabe cuándo está sobre la isla
      document.addEventListener('mousemove', function (ev) {
        ratonEnIsla = adentro(ev);
        // fuera de la isla los clics pasan a lo de abajo (abierta con el atajo también: al tocar afuera se cierra sola)
        mouse(ratonEnIsla);
        if (!ratonEnIsla && abierta) cerrarLuego();
      });
    }

    if (puente) {
      puente.escuchar(function (m) {
        if (!m || typeof m !== 'object') return;
        if (m.tipo === 'lugar') { lugar = { forma: m.forma, alto: m.alto, barra: m.barra }; pintar(); }
        else if (m.tipo === 'abrir') { if (esPanel) { abierta = true; pintar(); traer(); } abrir(!!m.foco); }
        else if (m.tipo === 'cerrar') cerrar();
        else if (m.tipo === 'blur') { fijada = false; if (esPanel) { if (!hablando()) cerrar(); } else if (!ratonEnIsla && !hablando()) cerrar(); }
      });
    }
    pintar();
    traer();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', armar); else armar();
  return { abrir: abrir, cerrar: cerrar, poner: function (l) { lugar = l; pintar(); }, estado: function () { return { abierta: abierta, lugar: lugar }; } };
})();
