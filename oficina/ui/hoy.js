/* «Hoy» (bocetos de la sesión del 2026-12-04, sin subir): lo que te espera, quién está trabajando y lo que queda de hoy
   en tu agenda (agenda.js). Es LO MISMO que la Bandeja (parte.js arma los grupos para las dos: App.Parte.grupos, con /api/parte y
   /api/charlas/pendientes): las mismas secciones, en el mismo orden, con la misma fila, los mismos rótulos y el mismo
   número. Acá el primer permiso va abierto (se responde ahí mismo) y los demás en la Bandeja.
   En la compu ya no es una columna a la derecha (en un monitor ancho quedaba muy lejos): es el botón Bandeja del dock,
   con su número de siempre y un punto verde si alguien está trabajando. Tocarlo sube una lista chica pegada al botón
   (dock.css .hoy-pop); «Ver todo» abre la Bandeja entera. Se cierra al tocar afuera, con Esc o al ir a otro lado. En la
   Bandeja misma el botón abre la sección como siempre. Los permisos flotan como en cualquier pantalla y, con la lista
   abierta, van en ella.
   En el celular (bocetos/movil/secretaria-y-hoy.html) la Bandeja ya es esto: arriba de la barra aparece una píldora solo
   cuando hay alguien trabajando o algo te espera (y nunca en la Bandeja ni con algo abierto); tocarla abre una hoja con
   los mismos grupos (montarMovil). */
window.App = window.App || {};
App.Hoy = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var ANCHO = 440;   // px de la lista que sube del dock (dock.css .hoy-pop)
  var pop = null, cab = null, cuerpo = null, boton = null, vivo = null;
  var datos = { parte: null, pend: null }, pedido = 0, ultimo = 0, espera = null;

  function nombre(id) { var a = App.agente && App.agente(id); return a ? a.nombre : App.humano.quien(id || 'persona'); }
  /* el dock (dock.css): desde 721 px. Sin la oficina pixel el riel es la barra lateral: Pendiente abre la Bandeja */
  function cabe() { return !App.movil && !App.angosto() && !(App.pixel && !App.pixel.ver()); }
  function visible() { return !!pop && pop.classList.contains('abierta') && cabe(); }
  function enBandeja() { var app = App.dom && App.dom.app; return !!app && app.getAttribute('data-seccion') === 'bandeja'; }

  function montar() {
    if (App.movil || pop) return;
    cab = h('div.hoy-cab');
    cuerpo = h('div.hoy-cuerpo');
    pop = h('aside.hoy-pop', { 'aria-label': 'Bandeja', role: 'dialog' }, cab, cuerpo);
    document.body.appendChild(pop);   // en el body: la vista contiene su layout (container queries) y movería el fixed
    document.addEventListener('pointerdown', function (ev) {
      if (!visible()) return;
      if (pop.contains(ev.target) || (boton && boton.contains(ev.target))) return;
      cerrar();
    }, true);
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && visible()) cerrar(true); });
    window.addEventListener('resize', function () { if (visible()) { if (cabe()) ubicar(); else cerrar(); } });
    window.addEventListener('hashchange', function () { if (visible()) cerrar(); });
    if (App.on) App.on('actividad', function () { pintarVivo(); if (visible()) { traer(); pintarTrabajando(); } });
    if (App.on) App.on('trabajos', alTrabajos);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && visible()) traer(true); });
    setInterval(function () { if (!document.hidden && visible()) traer(true); }, 60000);   // «hace 5 min» y lo que viene
    setTimeout(pintarVivo, 0);
  }
  function elBoton() {
    var b = document.querySelector('.riel .riel-item[data-globo="bandeja"]');
    if (b && b !== boton) { boton = b; vivo = null; }
    return boton;
  }

  /* el botón Bandeja del dock: abre o cierra la lista; en la Bandeja misma (o sin dock) sigue de largo y abre la sección */
  function alTocar() {
    if (!pop || !cabe() || enBandeja()) return false;
    if (visible()) cerrar(); else abrir();
    return true;
  }
  function abrir() {
    elBoton();
    pop.classList.add('abierta');
    if (boton) { boton.classList.add('hoy-abierto'); boton.setAttribute('aria-expanded', 'true'); }
    pintar();
    ubicar();
    traer(true);
    if (App.Permisos && App.Permisos.repintar) App.Permisos.repintar();   // los permisos pasan de flotar a la lista
  }
  function cerrar(foco) {
    if (!pop || !pop.classList.contains('abierta')) return;
    pop.classList.remove('abierta');
    if (boton) { boton.classList.remove('hoy-abierto'); boton.setAttribute('aria-expanded', 'false'); if (foco) boton.focus(); }
    App.vaciar(cuerpo); trabajando = null;
    if (App.Permisos && App.Permisos.repintar) App.Permisos.repintar();
  }
  /* arriba del botón, con la flechita apuntándole; se corre para no salirse de la pantalla */
  function ubicar() {
    var b = elBoton(); if (!b || !b.isConnected) return;
    var r = b.getBoundingClientRect(), vw = window.innerWidth;
    var ancho = Math.min(ANCHO, vw - 16);
    var cx = r.left + r.width / 2;
    var x = Math.max(8, Math.min(vw - ancho - 8, cx - ancho / 2));
    pop.style.width = ancho + 'px';
    pop.style.left = Math.round(x) + 'px';
    pop.style.bottom = Math.round(window.innerHeight - r.top + 12) + 'px';
    pop.style.maxHeight = Math.max(200, Math.min(640, Math.round(r.top - 12 - 14))) + 'px';
    pop.style.setProperty('--flecha', Math.round(cx - x) + 'px');
  }

  /* pide lo mismo que la Bandeja; con mucha actividad, a lo sumo cada 5 s */
  function traer(ya) {
    if (!visible() && !pil) return;
    var falta = 5000 - (Date.now() - ultimo);
    if (!ya && falta > 0) { if (!espera) espera = setTimeout(function () { espera = null; traer(true); }, falta); return; }
    ultimo = Date.now();
    var n = ++pedido;
    Promise.all([
      App.api.get('/api/parte').catch(function () { return null; }),
      App.api.get('/api/charlas/pendientes').catch(function () { return null; })
    ]).then(function (r) {
      if (n !== pedido) return;
      datos.parte = r[0] || datos.parte; datos.pend = r[1] || datos.pend;
      /* mientras el juez mira una propuesta, se vuelve a pedir enseguida (si la deja pasar, la lista lo muestra sola) */
      if (datos.pend && datos.pend.juezPensando && !espera) espera = setTimeout(function () { espera = null; traer(true); }, 2500);
      /* si no cambió nada no se rearma; igual una vez por minuto, para que los «hace 5 min» no queden viejos */
      var js = JSON.stringify([datos.parte, datos.pend]);
      if (js === ultimoJs && Date.now() - ultimoPintado < 55000) return;
      ultimoJs = visible() && !pil ? js : null; ultimoPintado = Date.now();
      pintar();
      pintarMovil();
    });
  }
  var ultimoJs = null, ultimoPintado = 0;

  function cara(id) {
    var a = id && App.agente ? App.agente(id) : null;
    return a ? App.retratoImg(a, 'hoy-cara', 48) : h('span.hoy-cara');
  }
  /* cuántas cosas te esperan: el mismo número que la Bandeja (App.Parte.cuenta); sin el parte todavía, el del dock */
  function cuantos() {
    var P = App.Parte;
    return datos.parte ? P.cuenta(datos.parte, datos.pend) : P.cuantos();
  }
  /* un permiso que llega con la lista abierta se ve ahí; cerrada, flota (permisos.js) */
  function permisos() { if (visible()) pintar(); }

  /* los grupos de la Bandeja (parte.js), con el primer permiso abierto; en vez de «Más tarde», lo que queda de hoy en tu
     agenda (agenda.js: tus eventos, tus tareas, los hitos y las tareas de la oficina a su hora); y su pie */
  var trabajando = null, items = [], itemsTrab = [];
  function llenar(cont) {
    if (!datos.parte) { App.add(App.vaciar(cont), App.esqueleto(5, 'Trayendo lo de hoy…')); trabajando = null; return; }
    var conAgenda = !!App.Agenda;
    var g = App.Parte.grupos(datos.parte, datos.pend, { unPermiso: true, max: 4, sinMasTarde: conAgenda, alCambiar: function () { traer(true); }, alElegir: alElegir });
    trabajando = g.trabajando; items = g.items; itemsTrab = g.itemsTrabajando;
    App.add(App.vaciar(cont), h('div.hoy-bloques', g.nodos, conAgenda ? App.Agenda.seccion({ hoy: true }) : null, App.Parte.pie(datos.parte)));
  }
  /* lo que se resuelve sin salir (una pregunta, una propuesta, una entrega) abre su detalle en una hoja encima de donde
     estás (parte.js verEnHoja), sin ir a la Bandeja: al cerrarla seguís en la misma pantalla. En el celular primero se
     cierra la hoja Bandeja y la del detalle se abre cuando su Atrás ya volvió (si no, ese Atrás cerraría la nueva). */
  function alElegir(it) {
    var its = items, tr = itemsTrab, hj = hojaM;
    var ver = function () { if (App.Parte.verEnHoja) App.Parte.verEnHoja(it, its, tr); else App.Parte.elegir(it.clave); };
    cerrar();
    if (!hj) { ver(); return; }
    var hecho = false, seguir = function () { if (hecho) return; hecho = true; window.removeEventListener('popstate', seguir); ver(); };
    window.addEventListener('popstate', seguir);
    setTimeout(seguir, 500);   // por si el Atrás no llega a avisar
    hj.cerrar();
  }
  function cxElegir() { return { elegir: alElegir, items: [] }; }
  function pintarTrabajando() {
    if (!visible() || !trabajando || !trabajando.isConnected || !datos.parte) return;
    var nuevo = App.Parte.seccionTrabajando(datos.parte, cxElegir());
    trabajando.replaceWith(nuevo); trabajando = nuevo;
    pintarCab();
  }

  /* los trabajos de fondo (trabajos.js) cuentan como «trabajando», igual que los agentes */
  function trabajosN() { return App.Trabajos ? App.Trabajos.activos().length : 0; }
  function activos() { return Object.keys(App.E.actividad || {}).length + trabajosN(); }
  /* su avance cambia seguido: se cambia solo «Trabajando ahora» (lista o hoja del celular) y el resumen de arriba,
     sin volver a armar todo (así no salta lo que estás leyendo) */
  function alTrabajos() {
    pintarVivo();
    if (trabajando && trabajando.isConnected && datos.parte) {
      var nuevo = App.Parte.seccionTrabajando(datos.parte, cxElegir());
      trabajando.replaceWith(nuevo); trabajando = nuevo;
    }
    if (visible()) pintarCab();
    if (pil) { var hj = hojaM; hojaM = null; pintarMovil(); hojaM = hj; }
  }

  /* ---------------- pintar ---------------- */
  /* el punto verde en el botón Bandeja del dock: alguien (o un trabajo de fondo) está trabajando */
  function pintarVivo() {
    if (App.movil) return;
    var b = elBoton(); if (!b) return;
    if (!vivo || !b.contains(vivo)) { vivo = h('span.hoy-dock-vivo.oculto', { 'aria-hidden': 'true' }); b.appendChild(vivo); b.setAttribute('aria-haspopup', 'dialog'); }
    vivo.classList.toggle('oculto', !activos());
  }
  function pintarCab() {
    var n = cuantos(), act = activos();
    var fecha = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
    var sub = [fecha.charAt(0).toUpperCase() + fecha.slice(1), App.Parte.textoCuenta(n).toLowerCase(), act ? App.plural(act, 'trabajando', 'trabajando') : null].filter(Boolean).join(' · ');
    App.add(App.vaciar(cab),
      h('div.hoy-tit', h('b', 'Bandeja'), h('small', sub)),
      h('button.enlace.hoy-todo', { type: 'button', onclick: function () { cerrar(); if (App.Nav && App.Nav.ir) App.Nav.ir('#/bandeja/hoy'); else location.hash = '#/bandeja/hoy'; } }, 'Ver todo', App.icono('flecha')));
  }
  function pintar() {
    if (!visible()) return;
    llenar(cuerpo);
    pintarCab();
    ubicar();
  }

  /* ---------------- celular: la píldora y su hoja ---------------- */
  var pil = null, hojaM = null;
  function montarMovil(app) {
    if (!App.movil || pil) return;
    pil = h('button.hoy-pildora.oculto', { type: 'button', onclick: abrirHoja });
    app.appendChild(pil);
    if (App.on) {
      App.on('actividad', function () { traer(); pintarMovil(); });
      App.on('trabajos', alTrabajos);
    }
    window.addEventListener('hashchange', function () { setTimeout(pintarMovil, 0); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) traer(true); });
    setInterval(function () { if (!document.hidden) traer(true); }, 60000);
    traer(true);
  }
  /* la píldora: quién trabaja y cuántas cosas te esperan (el número de la Bandeja); nunca en la Bandeja misma */
  function pintarMovil() {
    if (!pil) return;
    var app = App.dom && App.dom.app;
    var act = Object.keys(App.E.actividad || {}), n = cuantos(), nt = trabajosN();
    var enBandeja = app && app.getAttribute('data-seccion') === 'bandeja';
    pil.classList.toggle('oculto', enBandeja || (!act.length && !nt && !n));
    if (hojaM) pintarHoja();
    if (pil.classList.contains('oculto')) return;
    var partes = [];
    if (act.length + nt) partes.push(h('span', App.plural(act.length + nt, 'trabajando', 'trabajando')));
    if (act.length + nt && n) partes.push(h('span.hoy-pil-sep', '·'));
    if (n) partes.push(h('span.hoy-pil-espera', App.plural(n, 'te espera', 'te esperan')));
    App.add(App.vaciar(pil),
      act.length + nt ? h('span.hoy-vivo') : null,
      act.length ? h('span.hoy-pil-caras', act.slice(0, 3).map(function (id) { return cara(id); })) : null,
      partes, h('span.hoy-pil-flecha', App.icono('flechaArriba')));
    pil.title = 'Bandeja · ' + pil.textContent;
  }
  function abrirHoja() {
    if (hojaM) return;
    hojaM = App.hoja({ titulo: 'Bandeja', ancho: 420, sinPie: true, clase: 'hoja-hoy', alCerrar: function () { hojaM = null; } });
    pintarHoja();
    traer(true);
  }
  /* la hoja: lo mismo que la columna; tocar algo que lleva a otra pantalla la cierra para que se vea (responder un
     permiso, no: se queda) */
  function pintarHoja() {
    var c = hojaM.cuerpo;
    llenar(c);
    if (!c._cierra) {
      c._cierra = true;
      c.addEventListener('click', function (ev) {
        var t = ev.target.closest('.fila.tocable, .fila .btn, .seccion-acc .enlace');
        if (t && !t.closest('.permiso, .boton-mas') && hojaM) hojaM.cerrar();
      });
    }
  }
  return { montar: montar, montarMovil: montarMovil, alTocar: alTocar, cerrar: cerrar, pintarVivo: pintarVivo, recargar: function () { traer(true); }, muestraPermisos: visible, permisos: permisos };
})();
