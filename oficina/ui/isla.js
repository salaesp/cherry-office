/* La isla de la app de escritorio (oficina/isla.html, desktop/src/isla.ts): la oficina siempre a mano sin abrir la ventana
   grande. Cerrada es una pastilla negra arriba, en el centro (pegada al notch o dentro de la barra de menú) que dice lo
   justo: cuántas cosas te esperan, si hay alguien trabajando o si la secretaría te está contestando. Al pasar el mouse (o
   con ⌥ Espacio) baja con:
   - «Te espera»: lo que espera una decisión tuya (las tarjetas del charm: /api/charm/inicio), con su botón principal;
   - «Trabajando»: quién está trabajando ahora y en qué (/api/actividad);
   - «Sigue hoy»: lo que queda de la agenda de hoy;
   - un campo para pedirle algo a la secretaría, y el botón de ondas para hablarle. Las dos cosas van a Hablar, en la ventana
     grande (aunque esté escondida; oficina/ui/isla-puente.js): la isla muestra una copia de esa charla, con sus botones, y la
     llamada de voz cae desde la barra de menú (o crece desde el notch) mientras hablan.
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
  /* la charla de Hablar que se ve en la isla: {html (la copia que manda la ventana grande), enviado (cuándo mandaste algo), error} */
  var charla = null, firmaCharla = '';
  /* la llamada de voz: {estado: conectando | escuchando | pensando | hablando | pausa, texto, nivel, interrumpible, desde} */
  var llamada = null, relojLlamada = 0, relojPlegar = 0;
  var raiz, pastilla, panel, cuerpo, campo, pie, redactar, relojAbrir = 0, relojCerrar = 0, relojTraer = 0;
  function orden(o) { decir({ tipo: 'orden', orden: o }); }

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
  function abrir(conFoco, sola) {
    clearTimeout(relojCerrar); clearTimeout(relojAbrir);
    if (conFoco) fijada = true;
    if (charla) orden({ hacer: 'mirar', si: true });
    if (!abierta) {
      abierta = true;
      decir({ tipo: 'abierta', si: true });
      pintar();
      traer();
    }
    if (conFoco && !llamada) setTimeout(function () { if (campo) campo.focus(); }, 30);
    // cae sola (la llamada): los clics siguen pasando a lo de abajo salvo con el mouse encima
    mouse(sola ? ratonEnIsla : true);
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
    return fijada || (campo && (document.activeElement === campo || campo.value.trim())) || (!llamada && hablando());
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
  /* te está contestando: mandaste algo hace poco o la secretaría está trabajando en esa charla */
  function hablando() {
    if (!charla) return false;
    if (charla.enviado && Date.now() - charla.enviado < 5000) return true;
    var sec = secretaria(), ags = (datos.actividad && datos.actividad.agentes) || {};
    return !!(sec && ags[sec.id]);
  }
  function caraChica(a, tam) { return a ? App.retratoImg(a, 'isla-cara', tam || 40) : h('span.isla-cara.vacia'); }
  function pintarPastilla() {
    var n = tarjetas().length, t = trabajando().length, l = paraLeer().length, sec = secretaria();
    var izq = null, der = null, texto = null, uno = false;
    if (llamada) { pintarPastillaLlamada(sec); return; }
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

  /* ---------------- la llamada ---------------- */
  function ondas() {
    var e = llamada ? llamada.estado : '';
    if (e === 'pensando' || e === 'conectando') return h('span.isla-puntos', h('i'), h('i'), h('i'));
    var k = e === 'escuchando' ? (llamada.nivel || 0) : 0;
    return h('span.isla-ondas' + (e === 'hablando' ? '.habla' : '') + (e === 'pausa' ? '.quieta' : ''),
      [0.45, 0.75, 1, 0.7, 0.4].map(function (f) { return h('i', { style: e === 'escuchando' ? 'height:' + (3 + k * f * 11).toFixed(1) + 'px' : '' }); }));
  }
  function tiempoLlamada() {
    var sg = llamada && llamada.desde ? Math.floor((Date.now() - llamada.desde) / 1000) : 0;
    return Math.floor(sg / 60) + ':' + ('0' + (sg % 60)).slice(-2);
  }
  function botonCortar() {
    return h('button.isla-cortar', { type: 'button', title: 'Terminar la llamada', 'aria-label': 'Terminar la llamada',
      onclick: function (ev) { ev.stopPropagation(); terminarLlamada(); } }, App.icono('cerrar'));
  }
  function pintarPastillaLlamada(sec) {
    var notch = lugar.forma === 'notch';
    pastilla.className = 'isla-pastilla en-llamada ' + (notch ? 'en-notch' : 'en-barra') + (!notch && !lugar.barra ? ' sola' : '');
    pastilla.style.height = (notch ? lugar.alto : Math.max(20, lugar.alto - 2)) + 'px';
    pastilla.style.top = notch ? '0' : '1px';
    pastilla.style.width = notch ? (NOTCH + 84) + 'px' : '';
    pastilla.classList.remove('escondida');
    App.vaciar(pastilla);
    if (notch) { App.add(pastilla, h('span.isla-ala.izq', caraChica(sec)), h('span.isla-hueco'), h('span.isla-ala.der', ondas())); return; }
    App.add(pastilla, caraChica(sec, 48), h('span.isla-texto', sec ? sec.nombre : 'Llamada'), ondas(),
      h('span.isla-tiempo', tiempoLlamada()), botonCortar());
  }
  function llamar() {
    if (!puente) return;
    if (llamada) return;
    llamada = { estado: 'conectando', texto: '', nivel: 0, desde: Date.now() };
    charla = charla || { html: '' };
    if (campo) campo.blur();
    orden({ hacer: 'llamar' });
    abrir(false, true);
    pintar();
    clearInterval(relojLlamada);
    relojLlamada = setInterval(function () { if (llamada && !abierta) pintarPastilla(); else if (llamada) pintar(); }, 1000);
  }
  function terminarLlamada() { orden({ hacer: 'terminar' }); finLlamada(); }
  function finLlamada() {
    llamada = null;
    clearInterval(relojLlamada); clearTimeout(relojPlegar);
    pintar();
  }
  /* mientras hablan, la charla cae; en silencio (6 s sin nada nuevo) se vuelve a plegar, salvo con el mouse encima */
  function caer() {
    if (!llamada) return;
    if (!abierta) abrir(false, true);
    clearTimeout(relojPlegar);
    relojPlegar = setTimeout(function () { if (llamada && !ratonEnIsla && !fijada) cerrar(); }, 6000);
  }
  function alLlamada(m) {
    if (m.estado === 'fin') { if (llamada) finLlamada(); return; }
    if (m.estado === 'error') {
      if (llamada) finLlamada();
      charla = charla || { html: '' };
      charla.error = m.texto || 'No pude arrancar la llamada.';
      abrir(false);
      pintar();
      return;
    }
    if (!llamada) {
      if (!m.estado) return;
      // empezó desde la app, o la isla recién abre: se suma
      llamada = { estado: m.estado, texto: '', nivel: 0, desde: Date.now() };
      charla = charla || { html: '' };
      clearInterval(relojLlamada);
      relojLlamada = setInterval(function () { if (llamada && !abierta) pintarPastilla(); else if (llamada) pintar(); }, 1000);
    }
    if (m.estado) {
      var antes = llamada.estado;
      llamada.estado = m.estado; llamada.texto = m.texto || '';
      if (typeof m.interrumpible === 'boolean') llamada.interrumpible = m.interrumpible;
      if (m.estado === 'hablando' && antes !== 'hablando') caer();
      pintar();
    } else if (typeof m.nivel === 'number') {
      llamada.nivel = m.nivel;
      // solo las ondas: repintar todo a cada rato le saca el foco a lo que estés tocando
      var o = pastilla.querySelector('.isla-ondas');
      if (o && llamada.estado === 'escuchando') o.replaceWith(ondas());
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
  /* la copia de la charla de Hablar (la manda la ventana grande, isla-puente.js; solo lo que pasó desde que le hablaste desde
     acá), con sus botones: tocarlos acá los toca allá. No se muestra entera: escribiendo, tu último pedido en un renglón y lo que
     te contestó (cortado, con «Ver más»); en la llamada, un subtítulo con la última frase. Para ver todo, «Ver la charla»; «Nueva charla» deja esta y lo próximo arranca otra en Hablar (isla-puente.js). */
  var espejo = null, verMas = false;
  function armarEspejo() {
    if (espejo) return;
    espejo = h('div.isla-espejo.chat');
    espejo.addEventListener('click', function (ev) {
      var t = ev.target.closest && ev.target.closest('.artefacto-tarjeta');
      var b = t ? t.querySelector('[data-isla-clic]') : ev.target.closest && ev.target.closest('[data-isla-clic], a, button, summary');
      if (!b) return;
      ev.preventDefault(); ev.stopPropagation();
      if (b.dataset && b.dataset.islaClic) orden({ hacer: 'clic', id: b.dataset.islaClic });
      if (t) abrirApp('#/hablar');   // el artefacto se ve en la ventana grande
    }, true);
  }
  function ponerEspejo() {
    armarEspejo();
    if (espejo.dataset.html === charla.html) return;
    espejo.innerHTML = charla.html || '';
    espejo.dataset.html = charla.html || '';
    // de lo de antes de tu último pedido, nada: queda tu pedido (en un renglón) y lo que vino después
    var us = espejo.querySelectorAll('.msg.u'), ult = us.length ? us[us.length - 1] : null;
    var pedido = ult ? ult.textContent : '';
    if (pedido !== firmaCharla) { firmaCharla = pedido; verMas = false; }   // pediste otra cosa: de nuevo cortada
    if (ult) {
      ult.classList.add('isla-pedido');
      for (var n = ult.previousElementSibling; n; n = n.previousElementSibling) n.classList.add('isla-antes');
    }
  }
  /* el subtítulo de la llamada: el último mensaje (tuyo o de ella), su final, y lo que armó */
  function subtitulo(sec) {
    var ms = espejo ? espejo.querySelectorAll('.msg') : [];
    var m = ms.length ? ms[ms.length - 1] : null;
    var vos = !!(m && m.classList.contains('u'));
    var txt = '';
    if (m) {   // solo lo dicho: sin el código, las tarjetas ni los botones
      var c = m.cloneNode(true);
      Array.prototype.forEach.call(c.querySelectorAll('.md-codigo, pre, button, .isla-afuera, img'), function (x) { x.remove(); });
      txt = (c.textContent || '').replace(/\s+/g, ' ').trim();
    }
    if (txt.length > 110) { txt = txt.slice(-110); txt = '…' + txt.slice(txt.indexOf(' ') + 1); }
    var arts = espejo ? espejo.querySelectorAll('.artefacto-tarjeta') : [];
    var art = arts.length ? arts[arts.length - 1] : null;
    if (!txt && !art) return null;
    return h('div.isla-subt' + (vos ? '.vos' : ''),
      h('div.isla-subt-quien', vos ? 'Vos' : (sec ? sec.nombre : 'Ella')),
      txt ? h('div.isla-subt-txt', txt) : null,
      art ? artefacto(art) : null);
  }
  /* la tarjeta de lo que armó, copiada: tocarla lo abre en la ventana grande */
  function artefacto(t) {
    var c = t.cloneNode(true), b = c.querySelector('[data-isla-clic]');
    return h('div.isla-espejo.chat', { onclick: function (ev) {
      ev.stopPropagation();
      if (b) orden({ hacer: 'clic', id: b.dataset.islaClic });
      abrirApp('#/hablar');
    } }, c);
  }
  function pintarCharla() {
    if (!charla) return null;
    ponerEspejo();
    var sec = secretaria();
    if (llamada) {
      var st = subtitulo(sec);
      if (st) return st;
      return h('div.isla-subt', h('div.isla-pensando', llamada.estado === 'conectando' ? [h('span.giro'), ' Conectando…'] : 'Hablá tranquilo: acá vas a ver lo que van diciendo.'));
    }
    var vacia = !charla.html && !charla.error;
    var esperando = vacia && hablando() ? h('div.isla-pensando', h('span.giro'), ' ', (sec ? sec.nombre : 'La secretaría') + ' está pensando…') : null;
    var error = charla.error ? h('div.msg.a.isla-error', charla.error) : null;
    var caja = h('div.isla-respuesta' + (verMas ? '.entera' : ''), espejo);
    var mas = h('button.rep-link.isla-vermas', { type: 'button', hidden: true, onclick: function () { verMas = !verMas; pintar(); } }, verMas ? 'Ver menos' : 'Ver más');
    // si no entra, «Ver más» (se mide cuando ya está en la página)
    setTimeout(function () { var no = caja.scrollHeight > caja.clientHeight + 4; caja.classList.toggle('cortada', no); if (verMas || no) mas.hidden = false; }, 0);
    var seguir = h('div.isla-seguir',
      h('button.rep-link', { type: 'button', onclick: function () { abrirApp('#/hablar'); } }, 'Ver la charla'),
      mas,
      h('button.rep-link', { type: 'button', title: 'Lo próximo que le pidas arranca una charla nueva', onclick: function () { cerrarCharla(); if (campo) campo.focus(); } }, 'Nueva charla'));
    // lo que armó, siempre a la vista aunque la respuesta esté cortada
    var arts = verMas ? [] : espejo.querySelectorAll('.artefacto-tarjeta');
    var art = arts.length ? artefacto(arts[arts.length - 1]) : null;
    return h('div.isla-charla', vacia ? null : caja, art, esperando, error, seguir);
  }
  function cerrarCharla() { charla = null; firmaCharla = ''; verMas = false; if (espejo) { espejo.innerHTML = ''; espejo.dataset.html = ''; } orden({ hacer: 'mirar', si: false }); pintar(); }
  function pieLlamada() {
    if (!llamada) return null;
    var sec = secretaria();
    var interrumpir = llamada.estado === 'hablando' && llamada.interrumpible
      ? h('button.btn.chico', { type: 'button', onclick: function () { orden({ hacer: 'interrumpir' }); } }, 'Interrumpir') : null;
    var estado = { conectando: 'Conectando…', escuchando: 'Te escucho', pensando: 'Pensando…', hablando: (sec ? sec.nombre : 'Ella') + ' habla', pausa: llamada.texto || 'En pausa' }[llamada.estado] || '';
    return h('div.isla-llamada-pie',
      esPanel || lugar.forma === 'notch' ? h('span.isla-llamada-cab', caraChica(sec, 48), h('b', sec ? sec.nombre : 'Llamada'), ondas(), h('span.isla-tiempo', tiempoLlamada())) : null,
      h('span.isla-llamada-estado', estado), interrumpir,
      h('button.rep-link', { type: 'button', onclick: function () { abrirApp('#/hablar'); } }, 'Ver la charla'),
      esPanel || lugar.forma === 'notch' ? h('button.btn.chico.isla-terminar', { type: 'button', onclick: terminarLlamada }, 'Terminar') : null);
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
    // se vuelve a armar en cada vuelta y queda donde estaba: la respuesta crece para abajo, nada salta para arriba
    var antes = cuerpo.scrollTop;
    App.vaciar ? App.vaciar(cuerpo) : (cuerpo.textContent = '');
    App.add(cuerpo, partes, c);
    cuerpo.scrollTop = antes;
    App.vaciar(pie);
    if (llamada) App.add(pie, pieLlamada());
    else App.add(pie, h('button.rep-link', { type: 'button', onclick: function () { abrirApp(); } }, 'Abrir la app'),
      h('span.isla-atajo', h('kbd', ATAJO), mac ? ' · dos veces para hablar' : ' desde cualquier lado'));
    var sec = secretaria();
    campo.placeholder = 'Pedile algo a ' + (sec ? sec.nombre : 'la secretaría') + '…';
  }
  function pintar() {
    if (!raiz) return;
    raiz.className = 'isla ' + (esPanel ? 'es-panel' : 'es-' + lugar.forma) + (abierta ? ' abierta' : ' cerrada') + (llamada ? ' en-llamada' : '');
    if (!esPanel) {
      raiz.style.setProperty('--isla-alto', lugar.alto + 'px');
      pintarPastilla();
    }
    if (abierta) pintarPanel();
  }

  /* ---------------- pedirle algo ---------------- */
  /* va a Hablar, en la ventana grande: la respuesta se ve en la copia de la charla */
  function mandar() {
    var texto = campo.value.trim();
    if (!texto) return;
    if (!puente) { charla = { html: '', error: 'Solo desde la app de escritorio.' }; pintar(); return; }
    campo.value = ''; ajustarCampo();
    charla = charla || { html: '' };
    charla.error = null; charla.enviado = Date.now();
    orden({ hacer: 'mandar', texto: texto });
    pintar();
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
    // hablarle: la misma conversación de voz que en Hablar (se elige la voz en Ajustes › Voz)
    var hablar = h('button.isla-hablar', { type: 'button', title: 'Hablarle por voz', 'aria-label': 'Hablarle por voz', onclick: llamar,
      onmousedown: function (e) { e.preventDefault(); } }, iconoOndas());
    redactar = h('div.redactar.pildora.isla-redactar', h('div.redactar-caja', campo, h('div.redactar-barra', h('span.redactar-hueco'), puente ? hablar : null, enviar)));
    cuerpo = h('div.isla-cuerpo');
    pie = h('div.isla-pie');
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
        else if (m.tipo === 'blur') { fijada = false; if (esPanel) { if (!hablando() && !llamada) cerrar(); } else if (!ratonEnIsla && (llamada || !hablando())) cerrar(); }
        else if (m.tipo === 'llamar') llamar();
        else if (m.tipo === 'llamada') alLlamada(m);
        else if (m.tipo === 'espejo') {
          if (typeof m.html !== 'string') return;
          charla = charla || { html: '' };
          if (charla.html === m.html) return;
          charla.html = m.html;
          if (llamada) caer();
          if (abierta) pintar();
        }
      });
      // si había una llamada andando (la isla se recargó), que cuente cómo va
      orden({ hacer: 'estado' });
    }
    pintar();
    traer();
  }

  function iconoOndas() {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '15'); s.setAttribute('height', '15'); s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round');
    s.innerHTML = '<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/>';
    return s;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', armar); else armar();
  return { abrir: abrir, cerrar: cerrar, poner: function (l) { lugar = l; pintar(); }, estado: function () { return { abierta: abierta, lugar: lugar }; } };
})();
