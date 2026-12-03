/* Columna «Hoy» (bocetos/menu-dock-y-hoy.html): en pantallas muy anchas, una columna fija a la derecha con lo que te
   espera, quién está trabajando y lo que viene más tarde. Es LO MISMO que la Bandeja (parte.js arma los grupos para las
   dos: App.Parte.grupos, con /api/parte y /api/charlas/pendientes): las mismas secciones, en el mismo orden, con la misma
   fila, los mismos rótulos y el mismo número. Acá el primer permiso va abierto (se responde ahí mismo) y los demás en la
   Bandeja.
   Desde ANCHO px de vista aparece abierta (o como la dejaste); se pliega a una píldora horizontal arriba a la derecha («Hoy», lo que espera y una
   flechita para abajo) que al tocarla se despliega hacia abajo (se recuerda en localStorage). Más angosta que ANCHO
   (hasta la versión de celular, 720 px) queda siempre la píldora (así «Hoy» no desaparece de arriba a la derecha): al tocarla se despliega encima, sin correr la
   ventana, y se vuelve a plegar al tocar afuera o con Esc.
   En el celular (bocetos/movil/secretaria-y-hoy.html) la Bandeja ya es esto, así que no hay columna: arriba de la barra
   aparece una píldora solo cuando hay alguien trabajando o algo te espera (y nunca en la Bandeja ni con algo abierto);
   tocarla abre una hoja con los mismos grupos (montarMovil).
   La ventana y la cámara de la oficina le dejan lugar: dock.css usa --hoy-v y nav.js acomodar() pide App.Hoy.ancho(). */
window.App = window.App || {};
App.Hoy = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var ANCHO = 1800;                 // px de vista desde donde puede quedar abierta al costado
  var MINIMO = 721;                 // px de vista desde donde está: el mismo corte que el dock (dock.css); más chico es la versión de celular
  var ABIERTA = 340, FINA = 150, AIRE = 16;   // FINA: el ancho de la píldora plegada (dock.css .hoy-col.plegada)
  var CLAVE = 'oficina.hoy.plegada';
  var col = null, cuerpo = null, cab = null;
  var plegada = false, preferida = false, abiertaChica = false, datos = { parte: null, pend: null }, pedido = 0, ultimo = 0, espera = null, vigia = null;
  try { preferida = localStorage.getItem(CLAVE) === '1'; } catch (e) {}

  function mide(px) { return window.matchMedia('(min-width: ' + px + 'px)').matches; }
  function cabe() { return !App.movil && mide(MINIMO); }
  function amplia() { return mide(ANCHO); }      // abierta, va al costado; más angosta, abierta flota encima
  function visible() { return !!col && cabe(); }
  /* lo que tapa a la derecha (con su aire): lo usan nav.js (acomodar) y dock.css (--hoy-v).
     Más angosta que ANCHO solo se reserva la píldora: desplegada flota encima de la ventana. */
  function ancho() { return visible() ? (plegada || !amplia() ? FINA : ABIERTA) + AIRE : 0; }
  function nombre(id) { var a = App.agente && App.agente(id); return a ? a.nombre : App.humano.quien(id || 'persona'); }

  function montar(vista) {
    if (App.movil || col) return;
    cab = h('div.hoy-cab');
    cuerpo = h('div.hoy-cuerpo');
    col = h('aside.hoy-col', { 'aria-label': 'Bandeja' }, cab, cuerpo);
    vista.appendChild(col);
    aplicar();
    window.addEventListener('resize', aplicar);
    /* desplegada encima (pantalla angosta): se pliega al tocar afuera o con Esc */
    document.addEventListener('pointerdown', function (ev) {
      if (abiertaChica && !plegada && !col.contains(ev.target)) plegar(true);
    }, true);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && abiertaChica && !plegada) plegar(true);
    });
    if (App.on) App.on('actividad', function () { traer(); pintarTrabajando(); });
    if (App.on) App.on('trabajos', alTrabajos);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) traer(true); });
    clearInterval(vigia);
    vigia = setInterval(function () { if (!document.hidden && visible()) traer(true); }, 60000);   // «hace 5 min» y lo que viene
  }

  /* muestra u oculta según el ancho y avisa a la ventana para que se acomode */
  function aplicar() {
    if (!col) return;
    var app = App.dom && App.dom.app, ver = cabe();
    if (!ver || amplia()) abiertaChica = false;
    plegada = amplia() ? preferida : !abiertaChica;
    if (app) {
      app.classList.toggle('con-hoy', ver);
      app.classList.toggle('hoy-plegada', ver && plegada);
      app.style.setProperty('--hoy-v', ancho() + 'px');
    }
    col.classList.toggle('plegada', plegada);
    col.classList.toggle('flota', ver && !plegada && !amplia());
    if (ver) { pintar(); traer(); }
    if (App.Permisos && App.Permisos.repintar) App.Permisos.repintar();   // flotan o van en Hoy según se vea
    if (App.Nav && App.Nav.acomodar) App.Nav.acomodar();
  }
  /* se despliega hacia abajo desde la píldora y se repliega hacia ella (dock.css: hoy-abrir / hoy-cerrar) */
  var relojAnim = null;
  function plegar(si) {
    if (globo) { globo.remove(); globo = null; }
    clearTimeout(relojAnim);
    col.classList.remove('abriendo', 'cerrando');
    var animar = visible() && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    function guardar() {
      if (amplia()) { preferida = si; try { localStorage.setItem(CLAVE, si ? '1' : '0'); } catch (e) {} }
      else abiertaChica = !si;
      aplicar();
    }
    if (si && animar && !plegada) {
      col.classList.add('cerrando');
      relojAnim = setTimeout(function () { col.classList.remove('cerrando'); guardar(); }, 170);
      return;
    }
    guardar();
    if (!si && animar) { col.classList.add('abriendo'); relojAnim = setTimeout(function () { col.classList.remove('abriendo'); }, 260); }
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
  function perms() { return App.Permisos && App.Permisos.pendientes ? App.Permisos.pendientes() : []; }
  /* cuántas cosas te esperan: el mismo número que la Bandeja (App.Parte.cuenta); sin el parte todavía, el del dock */
  function cuantos() {
    var P = App.Parte;
    return datos.parte ? P.cuenta(datos.parte, datos.pend) : P.cuantos();
  }

  /* plegada: un permiso nuevo no despliega Hoy (no te mueve la pantalla): late el escudo y sale un globo unos segundos */
  var vistos = null, globo = null, relojGlobo = null;
  function permisos(lista) {
    var ids = (lista || []).map(function (x) { return x.id; });
    var nuevos = vistos ? (lista || []).filter(function (x) { return vistos.indexOf(x.id) < 0; }) : [];
    vistos = ids;
    if (!visible()) return;
    pintar();
    if (plegada && nuevos.length) avisar(nuevos[0]);
  }
  function avisar(x) {
    if (!col) return;
    if (globo) globo.remove();
    globo = h('div.hoy-globo', { role: 'status' }, h('b', nombre(x.agente) + ' pide permiso'), h('small', App.humano.herramienta(x.herramienta) + ' · tocá Hoy'));
    col.parentNode.appendChild(globo);
    clearTimeout(relojGlobo);
    relojGlobo = setTimeout(function () { if (globo) { globo.remove(); globo = null; } }, 6000);
  }

  /* los grupos de la Bandeja (parte.js), con el primer permiso abierto y hasta 4 de «Más tarde»; y su pie */
  var trabajando = null;
  function llenar(cont) {
    if (!datos.parte) { App.add(App.vaciar(cont), App.cargando('Trayendo lo de hoy…')); trabajando = null; return; }
    var g = App.Parte.grupos(datos.parte, datos.pend, { unPermiso: true, max: 4, alCambiar: function () { traer(true); } });
    trabajando = g.trabajando;
    App.add(App.vaciar(cont), h('div.hoy-bloques', g.nodos, App.Parte.pie(datos.parte)));
  }
  function pintarTrabajando() {
    if (!visible() || plegada || !trabajando || !trabajando.isConnected || !datos.parte) return;
    var nuevo = App.Parte.seccionTrabajando(datos.parte);
    trabajando.replaceWith(nuevo); trabajando = nuevo;
    pintarCab();
  }

  /* los trabajos de fondo (trabajos.js) cuentan como «trabajando», igual que los agentes */
  function trabajosN() { return App.Trabajos ? App.Trabajos.activos().length : 0; }
  /* su avance cambia seguido: se cambia solo «Trabajando ahora» (columna u hoja del celular) y el resumen de arriba,
     sin volver a armar todo (así no salta lo que estás leyendo) */
  function alTrabajos() {
    if (trabajando && trabajando.isConnected && datos.parte) {
      var nuevo = App.Parte.seccionTrabajando(datos.parte);
      trabajando.replaceWith(nuevo); trabajando = nuevo;
    }
    if (col && visible()) pintarCab();
    if (pil) { var hj = hojaM; hojaM = null; pintarMovil(); hojaM = hj; }
  }

  /* ---------------- pintar ---------------- */
  function pintarCab() {
    var n = cuantos(), np = perms().length, act = Object.keys(App.E.actividad || {}).length + trabajosN();
    var resumen = [n ? App.plural(n, 'te espera', 'te esperan') : null, act ? App.plural(act, 'trabajando', 'trabajando') : null].filter(Boolean);
    if (plegada) {
      /* plegada: una píldora horizontal; toda ella despliega. El número es el de la Bandeja; el escudo, si alguien pide
         permiso; sin nada pendiente ni nadie trabajando, un tilde */
      App.add(App.vaciar(cab), h('button.hoy-desplegar', { type: 'button', title: 'Mostrar la Bandeja · ' + (resumen.length ? resumen.join(' · ') : 'Todo al día'),
        'aria-expanded': 'false', onclick: function () { plegar(false); } },
        h('span.hoy-etiqueta', 'Bandeja'),
        h('span.hoy-estado',
          np ? h('span.hoy-escudo', App.icono('escudo')) : null,
          n ? h('span.insignia.aviso', String(n)) : null,
          act ? h('span.hoy-vivo') : null,
          !n && !act && datos.parte ? h('span.hoy-al-dia', App.icono('ok')) : null),
        h('span.hoy-chevron', App.icono('flecha'))));
      return;
    }
    /* abierta: la cabecera de siempre (App.cabPanel); su × la pliega */
    var fecha = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
    var c = App.cabPanel({ titulo: 'Bandeja', sub: fecha.charAt(0).toUpperCase() + fecha.slice(1) + ' · ' + App.Parte.textoCuenta(n).toLowerCase(), cerrar: function () { plegar(true); } });
    var x = c.querySelector('.cerrar-panel'); if (x) { x.title = 'Plegar'; x.setAttribute('aria-expanded', 'true'); }
    App.add(App.vaciar(cab), c);
  }
  function pintar() {
    if (!visible()) return;
    if (!plegada) llenar(cuerpo); else { App.vaciar(cuerpo); trabajando = null; }
    pintarCab();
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
  return { montar: montar, montarMovil: montarMovil, ancho: ancho, recargar: function () { traer(true); }, muestraPermisos: visible, permisos: permisos };
})();
