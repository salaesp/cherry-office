/* Gestos del celular (docs/plan-estilo-apple.md): los de iOS, que en la app instalada no da el navegador.
   - Deslizar a la derecha vuelve atrás (desde el borde o desde cualquier parte de una pantalla con «‹»): la pantalla sigue
     al dedo y deja ver la de atrás (la lista, la charla debajo de sus detalles, la pantalla anterior de una hoja).
   - Deslizar a los costados cambia lo que está al lado: el día de la Agenda, Agenda/Todo, Personas/Reuniones y, en las
     pantallas de primer nivel, la sección de la barra de abajo (Bandeja · Charlas · Trabajo).
   - Deslizar hacia abajo cierra una hoja (desde su barra, o desde el contenido si está arriba de todo) y los menús.
   - Tirar hacia abajo en una lista arriba de todo la actualiza.
   Todo se resuelve apretando los mismos botones que se tocarían a mano, así no hay un segundo camino que mantener.
   Solo con pantalla táctil angosta; con el mouse no hace nada. */
window.App = window.App || {};
App.Gestos = (function () {
  'use strict';
  var BORDE = 28;          // px desde el borde izquierdo: ahí cualquier arrastre a la derecha es «volver»
  var DECIDIR = 10;        // px antes de decidir si el arrastre es horizontal o vertical
  var UMBRAL_X = 0.33;     // fracción del ancho para confirmar «volver» al soltar (o un gesto rápido)
  var UMBRAL_LADO = 70;    // px para cambiar de día o de pestaña
  var UMBRAL_HOJA = 110;   // px hacia abajo para cerrar una hoja
  var UMBRAL_TIRAR = 72;   // px hacia abajo para actualizar
  var RAPIDO = 0.5;        // px/ms: un gesto rápido confirma aunque sea corto

  function activo() {
    var mm = function (q) { return !!(window.matchMedia && window.matchMedia(q).matches); };
    return mm('(max-width: 720px)') && (App.movil || mm('(pointer: coarse)'));
  }
  var suave = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function visible(el) { return !!(el && el.offsetParent !== null && el.getClientRects().length); }
  function q(sel, raiz) { var xs = (raiz || document).querySelectorAll(sel); for (var i = 0; i < xs.length; i++) if (visible(xs[i])) return xs[i]; return null; }

  /* la opción elegida de un control partido o de los días de la agenda: .sel (la clase única), aria-selected/aria-pressed,
     o el .on de antes mientras quede */
  function elegida(b) { return b.classList.contains('sel') || b.classList.contains('on') || b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-pressed') === 'true'; }
  /* ¿el dedo empezó en algo que se arrastra solo de costado (una fila de fichas, una tabla, un deslizador)? */
  function scrollHorizontal(el, hasta) {
    for (var n = el; n && n !== hasta && n !== document.body; n = n.parentElement) {
      if (n.matches && n.matches('input, textarea, select, [contenteditable="true"], .desliz-barra, canvas')) return true;
      if (n.scrollWidth > n.clientWidth + 2) { var o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll') return true; }
    }
    return false;
  }
  function seleccionando() { var s = window.getSelection && window.getSelection(); return !!(s && !s.isCollapsed && String(s).trim()); }

  /* ---------------- qué hace cada gesto, según dónde estás ---------------- */
  /* «Volver»: el botón que se apretaría y qué capa se mueve con el dedo (con lo que hay debajo a la vista) */
  function volverDe(t) {
    var app = App.dom && App.dom.app;
    var hoja = t.closest('.hoja');
    if (hoja) {
      /* en una pantalla de adentro de la hoja (una sección de Ajustes, el historial…): vuelve a la anterior, que se ve debajo */
      var atras = q('.hoja-cab .hoja-atras', hoja), pilaH = hoja.querySelector('.hoja-pila');
      return atras && pilaH ? { boton: atras, capa: pilaH.lastElementChild, revelar: function (si) { pilaH.classList.toggle('revelando', si); } } : null;
    }
    if (!app || t.closest('.riel, .emergente')) return null;
    var der = App.dom.derecho;
    /* los detalles de un agente tapan su charla: se cierran y queda la charla */
    var lado = der && der.classList.contains('lado-movil') ? der.querySelector(':scope > aside.relacionado') : null;
    if (lado && lado.contains(t)) { var lc = q('.lat-cerrar', lado); return lc ? { boton: lc, capa: lado } : null; }
    if (!der || !der.classList.contains('abierto') || !der.contains(t)) return null;
    /* «‹ Lista» de iOS: cierra lo abierto y queda la lista de la sección, que se ve debajo mientras arrastrás */
    /* Es el «‹» que vuelve a la lista: el viejo .atras-ios (la cabecera propia de la charla, mientras exista) o el
       «‹ <Sección>» que App.cabPanel pone solo (dice el nombre de la lista: App.Nav.listaPadre) */
    var padre = App.Nav && App.Nav.listaPadre ? App.Nav.listaPadre() : null;
    var aLista = q('.der-cab .atras-ios', der) || (padre ? [].filter.call(der.querySelectorAll('.der-cab > .volver'), function (v) {
      return visible(v) && (v.textContent || '').trim() === padre;
    })[0] || null : null);
    if (aLista && app.classList.contains('con-detalle')) return { boton: aLista, capa: der, revelar: function (si) { app.classList.toggle('gesto-atras', si); } };
    /* «‹ Algo» dentro del mismo panel (una entrega → la lista, una corrida → Trabajo, Actividad → Bandeja) */
    var vol = q('.der-cab .volver', der) || aLista;
    return vol ? { boton: vol, capa: der } : null;
  }

  /* lo que está al lado, en el orden en que se ve: {ant, sig} (botones) y `siguiente`, lo que sigue pasado el borde:
     el día de la Agenda → Agenda | Todo → la sección vecina de la barra de abajo */
  function costadosDe(t) {
    var app = App.dom && App.dom.app;
    if (!app || t.closest('.hoja, .emergente, .riel')) return null;
    /* el día de la Agenda (antes de hoy no hay nada: en «hoy», a la derecha sigue con lo de afuera) */
    var ag = t.closest('.trab-agenda');
    if (ag) {
      var dias = Array.prototype.slice.call(ag.querySelectorAll('.trab-dia')), i = dias.map(elegida).indexOf(true);
      return { ant: dias[i - 1] || null, sig: dias[i + 1] || null, capa: ag, tipo: 'dia', siguiente: segmentoDe(t) };
    }
    return segmentoDe(t);
  }
  /* Agenda | Todo y Personas | Reuniones: el control segmentado de la pantalla */
  function segmentoDe(t) {
    var der = App.dom.derecho, lista = App.dom.lista;
    var seg = (der && der.contains(t) && q('.trab-seg', der)) || (lista && lista.contains(t) && q('.lista-arriba .seg', lista));
    if (seg) {
      var ops = Array.prototype.slice.call(seg.querySelectorAll('button')), j = ops.map(elegida).indexOf(true);
      if (j >= 0) return { ant: ops[j - 1] || null, sig: ops[j + 1] || null, capa: seg.closest('.lista-col') || der.querySelector('.der-cuerpo') || der, tipo: 'pestana', siguiente: secciones(t) };
    }
    return secciones(t);
  }
  /* las secciones de la barra de abajo, solo en pantallas de primer nivel (sin nada abierto encima) */
  function secciones(t) {
    var app = App.dom && App.dom.app, der = App.dom && App.dom.derecho;
    if (!app || app.classList.contains('con-detalle') && der && q('.der-cab .atras-ios, .der-cab .volver', der)) return null;
    var items = Array.prototype.slice.call(document.querySelectorAll('.riel .riel-item:not(.riel-mas)')).filter(visible);
    var k = items.map(function (b) { return b.classList.contains('activo'); }).indexOf(true);
    if (k < 0) return null;
    return { ant: items[k - 1] || null, sig: items[k + 1] || null, capa: app.querySelector('.ventana') || app, tipo: 'seccion' };
  }

  /* adónde lleva un arrastre de costado: lo de al lado en la pantalla y, pasado el último (o antes del primero) de
     un control segmentado, la sección vecina */
  function destino(l, dx) {
    for (var n = l; n; n = n.siguiente) { var b = dx > 0 ? n.ant : n.sig; if (b) return b; }
    return null;
  }

  /* ---------------- el arrastre ---------------- */
  var g = null;   // el gesto en curso
  function poner(el, x, y, tr) {
    if (!el) return;
    el.style.transition = tr ? 'transform ' + tr + 'ms cubic-bezier(.2,.8,.2,1)' : 'none';
    el.style.transform = x || y ? 'translate3d(' + (x || 0) + 'px,' + (y || 0) + 'px,0)' : '';
  }
  function soltarCapa(el, despues) {
    if (!el) { if (despues) despues(); return; }
    poner(el, 0, 0, suave ? 200 : 0);
    setTimeout(function () { el.style.transition = ''; el.style.transform = ''; if (despues) despues(); }, suave ? 210 : 0);
  }
  /* la capa se va del todo hacia (dx, dy) y recién ahí se aprieta el botón (así la pantalla nueva aparece sin salto) */
  function irse(el, dx, dy, accion) {
    if (!el || !suave) { if (accion) accion(); if (el) { el.style.transition = ''; el.style.transform = ''; } return; }
    poner(el, dx, dy, 180);
    setTimeout(function () { if (accion) accion(); el.style.transition = ''; el.style.transform = ''; }, 185);
  }

  function inicio(e) {
    if (!activo() || e.touches.length !== 1 || g) return;
    var t = e.target, p = e.touches[0];
    g = { x0: p.clientX, y0: p.clientY, t0: Date.now(), t: t, eje: null, dx: 0, dy: 0 };
    /* hojas y menús que suben desde abajo: se bajan para cerrar */
    var hoja = t.closest('.hoja:not(.alerta)'), menu = t.closest('.emergente.acciones-hoja');
    if (menu) g.abajo = { capa: menu, cerrar: function () { var v = document.querySelector('.velo-acciones'); if (v) v.click(); }, desdeContenido: true, scroll: menu.querySelector('.menu-cuerpo') || menu.firstChild };
    else if (hoja) {
      var cuerpo = t.closest('.hoja-cuerpo, .aj-cuerpo, .aj-nav');
      /* si hay algo escrito en un formulario, la hoja pregunta antes de descartarlo (pedirCerrar) */
      g.abajo = { capa: hoja, cerrar: function () { if (hoja._hoja && hoja._hoja.pedirCerrar) hoja._hoja.pedirCerrar(); else { var x = hoja.querySelector('.hoja-cerrar'); if (x) x.click(); } },
        desdeContenido: !!cuerpo && !t.closest('input, textarea, select, [contenteditable="true"]'), scroll: cuerpo, barra: !!t.closest('.hoja-cab') };
    }
    /* tirar para actualizar: una lista o panel de primer nivel, arriba de todo */
    if (!hoja && !menu) {
      var sc = t.closest('.lista-cuerpo, .der-cuerpo');
      if (sc && sc.scrollTop <= 0 && !t.closest('.redactar, .chat')) g.tirar = { scroll: sc };
    }
    g.borde = g.x0 <= BORDE;
  }

  function mover(e) {
    if (!g) return;
    var p = e.touches[0];
    g.dx = p.clientX - g.x0; g.dy = p.clientY - g.y0;
    if (!g.eje) {
      if (Math.abs(g.dx) < DECIDIR && Math.abs(g.dy) < DECIDIR) return;
      if (Math.abs(g.dx) > Math.abs(g.dy) * 1.2) {
        if (seleccionando() || (!g.borde && scrollHorizontal(g.t, null))) { g = null; return; }
        g.eje = 'x';
        g.volver = g.dx > 0 ? volverDe(g.t) : null;
        /* sin «volver» (o hacia la izquierda), lo que está al costado; desde el borde, solo «volver» */
        if (!g.volver && !g.borde) g.lado = costadosDe(g.t);
        if (g.volver && g.volver.revelar) g.volver.revelar(true);
        if (!g.volver && !g.lado) { g = null; return; }
      } else {
        g.eje = 'y';
        var ab = g.abajo;
        if (ab && g.dy > 0 && (ab.barra || (ab.desdeContenido && (!ab.scroll || ab.scroll.scrollTop <= 0)))) g.bajar = ab;
        else if (g.tirar && g.dy > 0 && g.tirar.scroll.scrollTop <= 0 && seccionActual()) { g.tirando = true; indicador(0); }
        else { g = null; return; }
      }
    }
    if (g.eje === 'x') {
      e.preventDefault();
      if (g.volver) poner(g.volver.capa, Math.max(0, g.dx), 0);
      else if (g.lado) {
        /* sin nada de ese lado: se resiste (como al llegar al borde en iOS) */
        var hay = destino(g.lado, g.dx);
        poner(g.lado.capa, hay ? g.dx * 0.45 : g.dx * 0.15, 0);
      }
    } else if (g.bajar) { e.preventDefault(); poner(g.bajar.capa, 0, Math.max(0, g.dy)); }
    else if (g.tirando) { e.preventDefault(); indicador(Math.max(0, g.dy)); }
  }

  function fin() {
    if (!g) return;
    var d = g; g = null;
    var dt = Math.max(1, Date.now() - d.t0), vx = d.dx / dt, vy = d.dy / dt;
    if (d.volver) {
      var c = d.volver, w = c.capa ? c.capa.getBoundingClientRect().width : window.innerWidth;
      var ok = d.dx > w * UMBRAL_X || (vx > RAPIDO && d.dx > 30);
      if (ok) irse(c.capa, w, 0, function () { c.boton.click(); if (c.revelar) c.revelar(false); });
      else soltarCapa(c.capa, function () { if (c.revelar) c.revelar(false); });
    } else if (d.lado) {
      var l = d.lado, ir = (Math.abs(d.dx) > UMBRAL_LADO || (Math.abs(vx) > RAPIDO && Math.abs(d.dx) > 30)) ? destino(l, d.dx) : null;
      soltarCapa(l.capa);
      if (ir) { if (navigator.vibrate) try { navigator.vibrate(6); } catch (x) {} ir.click(); }
    } else if (d.bajar) {
      var b = d.bajar, h2 = b.capa.getBoundingClientRect().height;
      if (d.dy > UMBRAL_HOJA || (vy > RAPIDO && d.dy > 40)) irse(b.capa, 0, h2, b.cerrar);
      else soltarCapa(b.capa);
    } else if (d.tirando) {
      if (d.dy > UMBRAL_TIRAR) actualizar(); else indicador(null);
    }
  }

  /* ---------------- tirar para actualizar ---------------- */
  var ind = null;
  function seccionActual() { var s = App.Nav && App.Nav.seccion && App.Nav.seccion(); return s && s !== 'oficina' ? s : null; }
  function indicador(dy) {
    if (dy === null) { if (ind) { var x = ind; ind = null; x.classList.add('sale'); setTimeout(function () { x.remove(); }, 200); } return; }
    if (!ind) { ind = App.h('div.tirar-ind', App.h('span.giro')); document.body.appendChild(ind); }
    var k = Math.min(1, dy / UMBRAL_TIRAR);
    ind.style.transform = 'translate(-50%,' + Math.round(Math.min(dy, UMBRAL_TIRAR * 1.4) * 0.6) + 'px) rotate(' + Math.round(k * 270) + 'deg)';
    ind.style.opacity = String(0.3 + k * 0.7);
    ind.classList.toggle('listo', k >= 1);
  }
  function actualizar() {
    if (ind) ind.classList.add('girando');
    var s = seccionActual(), m = App.modoDerecho && App.modoDerecho();
    if (App.Actividad && App.Actividad.ya) App.Actividad.ya();
    if (s === 'bandeja' && m === 'parte' && App.Parte) App.Parte.recargar();
    else if (s === 'bandeja' && m === 'entregables' && App.Entregables) App.Entregables.refrescar();
    else if (s === 'trabajo' && m === 'trabajo' && App.Trabajo) App.Trabajo.abrir(App.Trabajo.vista());
    else if (App.Nav && App.Nav.refrescar) App.Nav.refrescar();
    setTimeout(function () { indicador(null); }, 700);
  }

  document.addEventListener('touchstart', inicio, { passive: true });
  document.addEventListener('touchmove', mover, { passive: false });
  document.addEventListener('touchend', fin, { passive: true });
  document.addEventListener('touchcancel', function () {
    if (!g) return;
    var d = g; g = null;
    if (d.volver) soltarCapa(d.volver.capa, function () { if (d.volver.revelar) d.volver.revelar(false); });
    if (d.lado) soltarCapa(d.lado.capa);
    if (d.bajar) soltarCapa(d.bajar.capa);
    if (d.tirando) indicador(null);
  }, { passive: true });

  return { activo: activo };
})();
