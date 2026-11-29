/* Navegación: riel de secciones, columna de lista y rutas con # (Atrás y Adelante funcionan).
   Los módulos siguen pintando en App.dom.derecho y llamando a App.abrirDerecho(modo). Acá se decide dónde se ve:
   - Bandeja: lo que te espera (para revisar, permisos pendientes, parte del día).
   - Oficina: la maqueta, sola (como mostrar el escritorio: cierra la ventana abierta, igual que su ×).
   - Equipo (como un chat: cada persona es un contacto; tocarla abre su charla, con sus otras charlas, tareas, archivos y
     notas al costado; en otra pestaña, las reuniones), Archivos y Trabajo.
   Cada botón del riel abre una ventana (App.dom.ventana: la lista de la sección y el panel) sobre la oficina viva; de a
   una, y su × la cierra. En la compu flota centrada si sobra oficina o va pegada al riel si no (acomodar); en el
   celular ocupa la pantalla.
   Se sincroniza en los dos sentidos: una ruta abre el módulo, y un módulo abierto desde otro lado (un aviso, la
   maqueta, ⌘K) deja la ruta que le corresponde en el historial. */
App.Nav = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };

  /* `movil`: en el celular la barra de abajo muestra solo estas; el resto va en «Más».
     En el modo celular (movil.js) no hay oficina pixel: la barra es Bandeja · Charlas · Trabajo y Archivos va en «Más».
     Los íconos son los del dock de la compu (dBandeja, dReloj…), así el celular y la compu se reconocen igual. */
  var SECCIONES = App.movil ? [
    { id: 'bandeja', texto: 'Bandeja', icono: 'dBandeja', ruta: '#/bandeja', movil: true },
    { id: 'equipo', texto: 'Charlas', icono: 'charla', ruta: '#/equipo', movil: true },
    { id: 'trabajo', texto: 'Trabajo', icono: 'dReloj', ruta: '#/trabajo', movil: true },
    { id: 'archivos', texto: 'Archivos', icono: 'dCarpeta', ruta: '#/archivos' }
  ] : [
    { id: 'bandeja', texto: 'Bandeja', icono: 'dBandeja', ruta: '#/bandeja', movil: true },
    { id: 'oficina', texto: 'Oficina', icono: 'dEdificio', ruta: '#/oficina' },
    { id: 'equipo', texto: 'Equipo', icono: 'dPersonas', ruta: '#/equipo', movil: true },
    { id: 'archivos', texto: 'Archivos', icono: 'dCarpeta', ruta: '#/archivos', movil: true },
    { id: 'trabajo', texto: 'Trabajo', icono: 'dReloj', ruta: '#/trabajo' }
  ];
  /* modo del panel -> sección y subsección (el agente depende de la pestaña: la charla en Charlas, la ficha en Equipo) */
  var LUGAR = {
    reunion: ['equipo', 'reuniones'],
    entregables: ['bandeja', 'revisar'], permisos: ['bandeja', 'permisos'], parte: ['bandeja', 'hoy'],
    departamentos: ['equipo', 'departamentos'], contratar: ['equipo', 'contratar'], creador: ['equipo', 'creador'],
    'reunion-nueva': ['equipo', 'reuniones'], 'flujos-editor': ['trabajo', 'flujos'], trabajo: ['trabajo'],
    biblioteca: ['archivos', 'biblioteca'], conocimiento: ['archivos', 'conocimiento'], carpeta: ['archivos', 'carpeta'],
    flujos: ['trabajo', 'flujos']
  };
  function lugarDe(modo) {
    if (modo === 'agente') return ['equipo'];
    /* el panel de entregas vive en dos lugares: la Bandeja (lo que falta revisar) y Archivos › Entregables (todo) */
    if (modo === 'entregables' && App.Entregables.donde() === 'archivos') return ['archivos', 'entregables'];
    return LUGAR[modo];
  }
  var seccion = null, sub = null;
  var aplicando = false;        // mientras una ruta abre un módulo, el módulo no vuelve a escribir la ruta
  var dom = {};                 // riel, lista, items del riel
  var sesiones = null;          // cache de /api/sesiones
  var reuniones = null;         // cache de /api/reuniones
  var buscar = '';
  var eqTab = 'personas';       // pestaña de la lista de Equipo: personas o reuniones
  var plegado = {};
  try { plegado = JSON.parse(localStorage.getItem('oficina.nav.plegado') || '{}') || {}; } catch (e) {}

  function esMovil() { return window.matchMedia('(max-width: 720px)').matches; }
  function leer() {
    var p = (location.hash || '').replace(/^#\/?/, '').split('/').map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } });
    // #/reuniones/<id> es una reunión: se ve dentro de Equipo › Reuniones
    // #/charlas/… es una ruta vieja (se redirige a Equipo en aplicar)
    var sec = p[0] === 'reuniones' || p[0] === 'charlas' || SECCIONES.some(function (s) { return s.id === p[0]; }) ? p[0] : 'oficina';
    return { sec: sec, a: p[1] || null, b: p[2] || null, resto: p.slice(2).join('/') };
  }
  function empujar(ruta, reemplazar, estado) {
    if (location.hash === ruta) return;
    if (reemplazar) history.replaceState(estado || null, '', ruta); else history.pushState(estado || null, '', ruta);
  }

  /* ---------------- riel ---------------- */
  /* `op`: {menuOficina(ancla), menuNuevo(ancla), insignias: {seccion: elemento}, extra: [elementos abajo]} */
  function riel(op) {
    dom.items = {};
    var items = SECCIONES.map(function (s, i) {
      var b = h('button.riel-item' + (s.movil ? '' : '.riel-no-movil'), { title: s.texto + ' (' + (App.atajoMod || '⌘') + (i + 1) + ')', 'data-globo': s.id, onclick: function () {
        var app = App.dom.app;   // con la lista plegada, tocar la sección en la que estás la muestra encima
        if (s.id === seccion && app.classList.contains('lista-plegada')) { app.classList.toggle('lista-ver'); return; }
        ir(s.id === 'oficina' ? s.ruta : rutaSeccion(s.id));
      } },
        App.icono(s.icono), h('span', s.texto), op.insignias && op.insignias[s.id] ? op.insignias[s.id] : null);
      dom.items[s.id] = b;
      return b;
    });
    /* en la compu el riel es un dock abajo al centro (dock.css) y la secretaría va al medio: microfono.js pinta su botón acá */
    if (!App.movil) { dom.sec = h('div.riel-sec'); items.splice(Math.ceil(items.length / 2), 0, dom.sec); }
    /* en el celular también va al medio, entre Charlas y Trabajo, del tamaño de un botón más (bocetos/movil/secretaria-y-hoy.html) */
    else { dom.sec = h('div.riel-sec-movil'); items.splice(2, 0, dom.sec); }
    dom.riel = h('nav.riel',
      h('button.riel-logo', { title: 'Cambiar de oficina', 'data-globo': 'logo', onclick: function (ev) { op.menuOficina(ev.currentTarget); } }, App.logo()),
      h('button.riel-nuevo', { title: 'Nuevo…', 'data-globo': 'nuevo', onclick: function (ev) { op.menuNuevo(ev.currentTarget); } }, App.icono('mas')),
      h('span.riel-div'),
      items,
      h('button.riel-item.riel-mas', { title: 'Más', onclick: function (ev) { menuMas(ev.currentTarget); } }, App.icono('menu'), h('span', 'Más'),
        App.Actualizacion ? App.Actualizacion.insignia() : null),
      h('div.riel-sep'), op.extra || null);
    return dom.riel;
  }
  /* «Hay una versión nueva» (App.Actualizacion, en ajustes.js): el número rojo de «Más» se explica arriba de todo en el
     menú, con una fila que lleva derecho a Ajustes › Actualizar; Ajustes lleva el mismo número */
  function hayVersion() { return App.Actualizacion ? App.Actualizacion.nuevos() : 0; }
  function notaAjustes() { var n = hayVersion(); return n ? String(n) : ''; }
  function itemsVersion() {
    if (!hayVersion()) return [];
    return [{ texto: 'Hay una versión nueva', icono: 'recargar', nota: 'Actualizar', aviso: true,
      accion: function () { App.Ajustes.abrir('actualizar'); } }, '-'];
  }
  /* celular: lo que no entra en la barra de abajo */
  function menuMas(ancla) {
    if (App.movil) return menuMasMovil(ancla);
    var items = SECCIONES.filter(function (s) { return !s.movil; }).map(function (s) {
      return { texto: s.texto, icono: s.icono, accion: function () { ir(s.id === 'oficina' ? s.ruta : rutaSeccion(s.id)); } };
    });
    items = itemsVersion().concat(items);
    items.push('-',
      { texto: 'Buscar o ir a…', icono: 'buscar', accion: function () { App.Paleta.abrir(); } },
      { texto: 'Ajustes', icono: 'ajustes', nota: notaAjustes(), insignia: true, accion: function () { App.Ajustes.abrir(); } },
      { texto: 'Cambiar de oficina…', icono: 'edificio', accion: function () { App.menuOficina(ancla); } });
    App.menu(ancla, items);
  }
  /* modo celular: lo poco que no va en la barra; lo demás (contratar, departamentos, Creador) es de la compu */
  function menuMasMovil(ancla) {
    var items = itemsVersion().concat([
      { texto: 'Archivos', icono: 'carpeta', accion: function () { ir('#/archivos'); } },
      { texto: 'Reuniones', icono: 'reunion', accion: function () { ir('#/equipo/reuniones'); } },
      { texto: 'Ajustes', icono: 'ajustes', nota: notaAjustes(), insignia: true, accion: function () { App.Ajustes.abrir(); } }]);
    if (App.Push && App.Push.itemMenu) { var p = App.Push.itemMenu(); if (p) items.push('-', p); }
    items.push('-', { texto: 'Cambiar de oficina…', icono: 'edificio', accion: function () { App.menuOficina(ancla); } },
      { titulo: 'Lo demás, en la compu' });
    App.menu(ancla, items);
  }
  /* rutas que en el celular no se abren (pantallas de la compu): van a la Bandeja */
  function deLaCompu(r) {
    if (r.sec === 'oficina') return true;
    if (r.sec === 'equipo' && ['departamentos', 'contratar', 'creador'].indexOf(r.a) >= 0) return true;
    return false;
  }

  /* la última subsección que miraste de cada sección (Archivos › Biblioteca…). Trabajo no tiene: es una sola vista
     (trabajo.js) que recuerda sola si estabas en Agenda o en Todo */
  var ultimaSub = { bandeja: 'hoy', archivos: 'biblioteca' };
  function rutaSeccion(id) {
    if (ultimaSub[id]) return '#/' + id + (esMovil() ? '' : '/' + ultimaSub[id]);
    return '#/' + id;
  }

  /* ---------------- secciones ---------------- */
  function ponerSeccion(sec, s) {
    var antes = seccion;
    seccion = sec; sub = s || null;
    if (antes !== sec && sec === 'equipo' && sesiones) cargarSesiones();      // al entrar, se pone al día sin parpadear
    if (antes !== sec && sec === 'equipo' && reuniones) cargarReuniones();
    if (sec === 'equipo' && s === 'reuniones') eqTab = 'reuniones';
    if (s && ultimaSub[sec] !== undefined && s !== 'carpeta') ultimaSub[sec] = s;
    var app = App.dom.app;
    app.classList.toggle('en-oficina', sec === 'oficina');
    app.classList.toggle('en-seccion', sec !== 'oficina');
    app.setAttribute('data-seccion', sec);
    /* la oficina sigue viva detrás de las secciones; solo en el celular (donde el panel la tapa entera) se pausa */
    if (App.Oficina && App.Oficina.pausar) App.Oficina.pausar(sec !== 'oficina' && esMovil());
    Object.keys(dom.items || {}).forEach(function (k) {
      dom.items[k].classList.toggle('activo', k === sec);
      if (k === sec) dom.items[k].setAttribute('aria-current', 'page'); else dom.items[k].removeAttribute('aria-current');
    });
    /* celular: una sección que no está en la barra (Archivos) marca «Más», que es por donde se entra */
    var mas = dom.riel && dom.riel.querySelector('.riel-mas');
    if (mas) mas.classList.toggle('activo', !!dom.items[sec] && dom.items[sec].classList.contains('riel-no-movil') && esMovil());
    marcarDetalle();
    pintarLista();
  }
  function marcarDetalle() {
    var m = App.modoDerecho ? App.modoDerecho() : null;
    App.dom.app.classList.toggle('con-detalle', seccion !== 'oficina' && !!m && m !== 'vacio');
    acomodar();
  }
  /* En la compu, la forma de la ventana (lista + panel) según cuánta oficina deja libre:
     - LIBRE px o más: flota centrada como una tarjeta, con la oficina a los costados;
     - menos: va pegada al riel, de arriba abajo, y la lista se pliega (tocar la sección en el riel la muestra encima).
     Con el dock abajo (lo normal en la compu) no hay riel al costado: flota centrada siempre y solo se pliega la lista.
     Con un archivo (o la columna «te espera») abierto en la charla, la ventana no cambia de forma por eso: si flotaba, sigue
     flotando mientras entre, y si no entra con la lista, la pliega pero sigue flotando; solo se pega al riel si ni así
     entra. Si estaba pegada al riel, sigue pegada.
     Con el archivo agrandado, la lista se pliega y la ventana usa todo el ancho (bocetos/archivo-al-costado.html).
     Después, la ventana se acomoda para que su barra (con la ×) quede entera a la vista.
     La cámara de la oficina centra en el hueco a la derecha de la ventana. */
  var MARGEN = 28;
  var LIBRE = 360;
  function acomodar() {
    var app = App.dom && App.dom.app; if (!app) return;
    requestAnimationFrame(function () {
      var ven = App.dom.ventana, vista = ven.parentNode, enSec = seccion && seccion !== 'oficina' && !esMovil();
      var lista = app.classList.contains('lista-ver');
      var flotaba = app.classList.contains('panel-flotante');
      app.classList.remove('lista-plegada', 'panel-flotante');   // se mide la ventana entera, pegada al riel
      var hoy = App.Hoy ? App.Hoy.ancho() : 0;   // la columna Hoy (hoy.js), a la derecha en pantallas muy anchas
      var libre = vista.offsetWidth - hoy - (enSec ? ven.offsetWidth : 0);
      var flota = enSec && libre >= LIBRE;
      var plegar = enSec && !flota && app.classList.contains('con-detalle');
      var der = App.dom.derecho, conVisor = !!(der && der.hasAttribute('data-visor'));
      /* solo si ya flotaba: si estaba pegada al riel, abrir un archivo tampoco la cambia (salvo agrandarlo) */
      if (enSec && conVisor && !flota && (flotaba || der.hasAttribute('data-visor-grande'))) {
        var listaCol = ven.querySelector(':scope > .lista-col'), listaW = listaCol ? listaCol.offsetWidth : 0;
        if (der.hasAttribute('data-visor-grande')) { flota = true; plegar = true; }
        else if (libre >= MARGEN) { flota = true; plegar = false; }
        else if (libre + listaW >= MARGEN) { flota = true; plegar = true; }
      }
      /* con el dock (dock.css) no hay riel a la izquierda: «pegada» la dejaba contra el borde. Flota siempre centrada
         (sus anchos se achican a lo que entra) y, si no sobra oficina, igual pliega la lista con algo abierto. */
      if (enSec && !document.documentElement.classList.contains('modo-movil')) {
        flota = true;
        if (!der || !der.hasAttribute('data-visor-grande')) plegar = libre < LIBRE && app.classList.contains('con-detalle');
      }
      app.classList.toggle('lista-plegada', plegar);
      app.classList.toggle('lista-ver', plegar && lista);
      app.classList.toggle('panel-flotante', flota);
      /* la barra de arriba siempre entera a la vista: pegada al riel no se corre; flotando, se corrige el corrimiento */
      if (App.ajustarVentana) requestAnimationFrame(function () { App.ajustarVentana(!flota); });
      /* la cámara centra en el hueco entre la ventana (a la izquierda) y Hoy (a la derecha) */
      if (App.Oficina && App.Oficina.margen) App.Oficina.margen((enSec ? ven.offsetLeft + ven.offsetWidth : 0) - hoy);
    });
  }
  window.addEventListener('resize', function () { if (App.dom && App.dom.app) acomodar(); });

  /* El panel vacío de una sección (nada elegido todavía). Cierra lo que hubiera con su limpieza de siempre. */
  function vacio() {
    if (seccion === 'trabajo') { App.Trabajo.abrir(); return; }   // Trabajo no tiene lista ni panel vacío: es su vista
    if (seccion === 'bandeja') { if (App.modoDerecho() !== 'parte') App.Parte.abrir(); return; }   // la Bandeja tampoco: es su lista (parte.js)
    if (App.modoDerecho() && App.modoDerecho() !== 'vacio') App.cerrarDerecho(true);
    var der = App.dom.derecho;
    der.classList.remove('con-relacionado', 'lado-movil');
    der.classList.add('abierto'); der.setAttribute('data-modo', 'vacio');
    var txt = {
      bandeja: ['bandeja', 'Lo que te espera', 'La Bandeja junta lo que te entregaron, los permisos que te piden y lo que te preguntan.'],
      equipo: ['personas', 'Tu equipo', 'Tocá a alguien, acá o en la oficina, para charlar. Al costado de la charla vas a ver sus otras charlas, sus tareas, sus archivos y sus notas.'],
      archivos: ['carpeta', 'Archivos de la oficina', 'La carpeta de la oficina, la biblioteca, todo lo que entregaron los agentes y lo que sabe la oficina.'],
      trabajo: ['reloj', 'Lo que los agentes hacen solos', 'Tareas programadas y flujos que pasan de un agente a otro.']
    }[seccion] || ['edificio', '', ''];
    var accion = App.movil ? null : seccion === 'equipo' && eqTab === 'reuniones' ? h('button.btn.primario', { onclick: function () { App.Reunion.nueva(); } }, App.icono('reunion'), 'Llamar a reunión')
      : seccion === 'equipo' ? h('button.btn.primario', { onclick: function () { App.Contratar.abrir(); } }, App.icono('mas'), 'Contratar un agente') : null;
    App.add(App.vaciar(der), esMovil() ? null : h('button.btn.fantasma.icono.nav-vacio-cerrar', { title: 'Cerrar', onclick: App.cerrarVentana }, App.icono('cerrar')),
      h('div.nav-vacio', App.icono(txt[0]), h('b', txt[1]), h('p', txt[2]), accion));
    marcarDetalle();
  }

  /* ---------------- rutas -> módulos ---------------- */
  /* `traer`: la ruta llegó de afuera o se volvió a pedir (un aviso, tocar Hoy estando en Hoy): lo ya abierto se pone al día */
  function aplicar(traer) {
    var r = leer(), m = App.modoDerecho();
    /* salir del editor de flujos con cambios sin guardar (la barra, el riel, Atrás): primero se pregunta */
    if (m === 'flujos-editor' && App.Flujos.hayCambios() && !(r.sec === 'trabajo' && r.a === 'flujos' && r.b === 'editar')) {
      var destino = location.hash;
      empujar(rutaDe('flujos-editor'));
      App.confirmar('Descartar los cambios', 'Tenés cambios sin guardar en este flujo.', 'Descartar').then(function (si) {
        if (!si) return;
        App.Flujos.descartarCambios();
        ir(destino);
      });
      return;
    }
    aplicando = true;
    try {
      /* #/compartir: lo que llegó desde «Compartir» de otra app (sw.js); se elige qué hacer en una hoja, sobre la Bandeja */
      var comp = /^#\/compartir(\/error)?/.exec(location.hash);
      if (comp) {
        empujar('#/bandeja/hoy', true); r = leer();
        setTimeout(function () { if (App.Compartir) App.Compartir.abrir(!!comp[1]); }, 0);
      }
      /* #/secretaria/escribir y #/secretaria/hablar: charla nueva con la secretaría, con el cursor en el campo o grabando
         (los botones del widget de la app de Android, android/README.md) */
      var sec = /^#\/secretaria\/(escribir|hablar)/.exec(location.hash);
      if (sec) {
        var sa = App.secretaria && App.secretaria();
        if (!sa) { empujar(App.movil ? '#/bandeja/hoy' : '#/oficina', true); r = leer(); }
        else {
          empujar('#/equipo/' + encodeURIComponent(sa.id), true); r = leer();
          setTimeout(function () { App.Agente.nueva(sa.id); setTimeout(function () { arrancarSecretaria(sec[1]); }, 60); }, 0);
          return;
        }
      }
      /* modo celular: sin oficina ni pantallas de la compu; la Bandeja abre directo en Hoy (que junta todo lo que espera) */
      if (App.movil && deLaCompu(r)) { empujar('#/bandeja/hoy', true); r = leer(); }
      if (App.movil && r.sec === 'bandeja' && !r.a) { empujar('#/bandeja/hoy', true); r = leer(); }
      /* rutas viejas: lo que esperaba tu revisión vivía en Archivos */
      if (r.sec === 'archivos' && r.a === 'revisar') { empujar('#/bandeja/revisar' + (r.b ? '/' + r.b : ''), true); r = leer(); }
      /* rutas viejas: Charlas ya no existe; las charlas y las reuniones viven en Equipo */
      if (r.sec === 'charlas') {
        empujar(r.a === 'nueva-reunion' ? '#/equipo/nueva-reunion' : r.a ? '#/equipo/' + encodeURIComponent(r.a) + (r.b ? '/' + r.b : '') : '#/equipo', true); r = leer();
      }
      var enChat = m === 'agente' && App.Agente.pestana() === 'chat';
      if (r.sec === 'oficina') {
        ponerSeccion('oficina');
        if (m) App.cerrarDerecho(true);
      } else if (r.sec === 'bandeja') {
        /* la Bandeja es una sola lista (parte.js): «Te piden permiso» ya está adentro y sin subsección se abre ella */
        if (!r.a || r.a === 'permisos') { empujar('#/bandeja/hoy', true); r.a = 'hoy'; }
        ponerSeccion('bandeja', r.a === 'parte' ? 'hoy' : r.a);
        if (r.a === 'revisar') {
          var ab = m === 'entregables' && App.Entregables.donde() === 'bandeja' ? App.Entregables.abierta() : undefined;
          if (r.b) { if (ab !== +r.b) App.Entregables.abrir(+r.b); }
          else if (ab !== null) App.Entregables.abrir();
        } else if (r.a === 'permisos') { if (m !== 'permisos') App.Permisos.abrirPanel(); }
        else if (r.a === 'hoy' || r.a === 'parte') { if (m !== 'parte') App.Parte.abrir(); else if (traer === true) App.Parte.recargar(); }
        else vacio();
      } else if (r.sec === 'equipo') {
        ponerSeccion('equipo', ['departamentos', 'contratar', 'creador', 'reuniones', 'nueva-reunion'].indexOf(r.a) >= 0 ? (r.a === 'nueva-reunion' ? 'reuniones' : r.a) : null);
        if (r.a === 'departamentos') { if (m !== 'departamentos') abrirDepartamentos(); }
        else if (r.a === 'contratar') { if (m !== 'contratar') App.Contratar.abrir(); }
        else if (r.a === 'creador') { if (m !== 'creador') App.Creador.abrir(); }
        else if (r.a === 'nueva-reunion') { if (m !== 'reunion-nueva') App.Reunion.nueva(); }
        else if (r.a === 'reuniones') { eqTab = 'reuniones'; vacio(); }
        else if (r.a && App.agente(r.a)) {
          eqTab = 'personas';
          /* #/equipo/<id> es su charla; #/equipo/<id>/<sesión> una charla guardada; #/equipo/<id>/<pestaña> abre su
             ficha (perfil, permisos…): en la compu, al costado de la charla; en el celular, en lugar de la charla */
          var esPest = App.Agente.PESTANAS.indexOf(r.b) >= 0;
          if (r.b && !esPest) { if (!(enChat && App.Agente.actual() === r.a && App.Agente.sesion(r.a) === r.b)) App.Agente.abrirSesion(r.a, r.b); }
          else if (esPest) { if (!(m === 'agente' && App.Agente.actual() === r.a && App.Agente.lado() === r.b)) App.Agente.abrir(r.a, r.b); }
          else if (!(enChat && App.Agente.actual() === r.a)) App.Agente.abrir(r.a, 'chat');
        } else vacio();
      } else if (r.sec === 'reuniones') {
        ponerSeccion('equipo', 'reuniones');
        if (r.a) { if (!(m === 'reunion' && App.Reunion.abierta() === r.a)) App.Reunion.ver(r.a); }
        else { empujar('#/equipo/reuniones', true); vacio(); }
      } else if (r.sec === 'archivos') {
        ponerSeccion('archivos', r.a);
        if (r.a === 'biblioteca') { if (m !== 'biblioteca') App.Biblioteca.abrir(); }
        else if (r.a === 'conocimiento') { if (m !== 'conocimiento') App.Conocimiento.abrir(); }
        else if (r.a === 'entregables') {
          var ea = m === 'entregables' && App.Entregables.donde() === 'archivos' ? App.Entregables.abierta() : undefined;
          if (r.b) { if (ea !== +r.b) App.Entregables.archivo(+r.b); }
          else if (ea !== null) App.Entregables.archivo();
        }
        else if (r.a === 'carpeta') { if (!(m === 'carpeta' && App.Carpeta.ruta() === (r.resto || ''))) App.Carpeta.abrir(r.resto || ''); }
        else vacio();
      } else if (r.sec === 'trabajo') {
        /* rutas viejas: Trabajo › Tareas y la lista de Flujos son ahora la vista «Todo» */
        if (r.a === 'tareas' || (r.a === 'flujos' && !r.b)) { empujar('#/trabajo/todo', true); r = leer(); }
        ponerSeccion('trabajo', r.a === 'flujos' || r.a === 'corridas' ? 'flujos' : null);
        if (!r.a || r.a === 'agenda' || r.a === 'todo') {
          var vt = r.a || null;
          if (m !== 'trabajo' || (vt && App.Trabajo.vista() !== vt)) App.Trabajo.abrir(vt);
          else if (traer === true) App.Trabajo.abrir(vt);
        } else if (r.a === 'corridas') { if (m !== 'flujos' || App.Flujos.corridaAbierta()) App.Flujos.abrir(); }
        else if (r.a === 'flujos' && r.b === 'editar') {
          var ed = m === 'flujos-editor' && App.Flujos.editando ? App.Flujos.editando() : undefined;
          if (m !== 'flujos-editor' || String(ed || '') !== (r.resto.split('/')[1] || '')) App.Flujos.editor(r.resto.split('/')[1] || null);
        } else if (r.a === 'flujos') {
          var co = m === 'flujos' && App.Flujos.corridaAbierta ? App.Flujos.corridaAbierta() : undefined;
          if (co !== +r.b) App.Flujos.verCorrida(r.b);
        }
        else App.Trabajo.abrir();
      }
    } finally { aplicando = false; }
    marcarDetalle();
    pintarLista();
  }

  /* ---------------- módulos -> ruta ---------------- */
  function rutaDe(modo) {
    if (modo === 'agente') {
      var id = App.Agente.actual(), sid = App.Agente.sesionFija && App.Agente.sesionFija(), p = App.Agente.pestana();
      if (p !== 'chat') return '#/equipo/' + encodeURIComponent(id || '') + '/' + p;
      return '#/equipo/' + encodeURIComponent(id || '') + (sid ? '/' + sid : '');
    }
    if (modo === 'reunion') return '#/reuniones/' + encodeURIComponent((App.Reunion.abierta && App.Reunion.abierta()) || '');
    if (modo === 'entregables') {
      var e = App.Entregables.abierta();
      return (App.Entregables.donde() === 'archivos' ? '#/archivos/entregables' : '#/bandeja/revisar') + (e ? '/' + e : '');
    }
    if (modo === 'permisos') return '#/bandeja/permisos';
    if (modo === 'parte') return '#/bandeja/hoy';
    if (modo === 'departamentos') return '#/equipo/departamentos';
    if (modo === 'contratar') return '#/equipo/contratar';
    if (modo === 'creador') return '#/equipo/creador';
    if (modo === 'reunion-nueva') return '#/equipo/nueva-reunion';
    if (modo === 'flujos-editor') { var fe = App.Flujos.editando && App.Flujos.editando(); return '#/trabajo/flujos/editar' + (fe ? '/' + encodeURIComponent(fe) : ''); }
    if (modo === 'biblioteca') return '#/archivos/biblioteca';
    if (modo === 'conocimiento') return '#/archivos/conocimiento';
    if (modo === 'carpeta') { var c = App.Carpeta.ruta(); return '#/archivos/carpeta' + (c ? '/' + c.split('/').map(encodeURIComponent).join('/') : ''); }
    if (modo === 'trabajo') return App.Trabajo.ruta();
    if (modo === 'flujos') { var co = App.Flujos.corridaAbierta && App.Flujos.corridaAbierta(); return co ? '#/trabajo/flujos/' + co : '#/trabajo/corridas'; }
    return '#/oficina';
  }
  /* App.abrirDerecho avisa acá: si el módulo se abrió desde otro lado, la sección y la ruta lo siguen */
  function alAbrir(modo) {
    if (modo !== 'agente') App.dom.derecho.classList.remove('con-relacionado', 'lado-movil');
    var lugar = lugarDe(modo);
    if (!lugar) return;
    /* se abrió desde otra sección (una charla desde la Bandeja): su ✕ vuelve ahí, no a la lista de esta sección */
    var deOtra = !aplicando && seccion && seccion !== 'oficina' && seccion !== lugar[0];
    if (seccion !== lugar[0] || (lugar[1] && sub !== lugar[1])) ponerSeccion(lugar[0], lugar[1]);
    if (!aplicando) empujar(rutaDe(modo), false, deOtra ? { volver: true } : null);
    marcarDetalle();
    pintarLista();
  }
  /* App.cerrarDerecho avisa acá: en una sección, cerrar el panel vuelve a la lista (en el celular) o al vacío */
  function alCerrar(silencioso) {
    if (seccion === 'oficina' || silencioso) { marcarDetalle(); return; }
    if (!aplicando && history.state && history.state.volver) { history.back(); return; }
    if (seccion === 'trabajo') { App.Trabajo.abrir(); return; }   // cerrar una corrida o el editor vuelve a Trabajo
    /* cerrar una entrega o el historial vuelve a la Bandeja (no tiene columna de lista a la que volver) */
    if (seccion === 'bandeja') { if (!aplicando) empujar('#/bandeja/hoy', true); App.Parte.abrir(); return; }
    vacio();
    if (!aplicando) empujar('#/' + seccion);
    pintarLista();
  }
  /* un módulo cambió algo que mira la lista (mandaste un mensaje, terminó una reunión…) */
  var refrescoPendiente = null;
  function refrescar() {
    sesiones = seccion === 'equipo' ? sesiones : null;
    clearTimeout(refrescoPendiente);
    refrescoPendiente = setTimeout(function () {
      if (seccion === 'equipo') { cargarSesiones().then(function () { if (App.Agente.repintarLado) App.Agente.repintarLado('charlas'); }); cargarReuniones(); } else pintarLista();
    }, 150);
  }

  /* después de abrir la charla nueva con la secretaría: «escribir» pone el cursor en el campo; «hablar» empieza a grabar.
     Si el navegador no deja arrancar el audio sin un toque (Chrome al abrir desde el widget), resalta el micrófono. */
  function arrancarSecretaria(que) {
    var raiz = App.dom && App.dom.derecho;
    var campo = raiz && raiz.querySelector('.redactar textarea'), mic = raiz && raiz.querySelector('.redactar-accion.es-mic');
    if (que === 'escribir') { if (campo) campo.focus(); return; }
    if (!mic) return;
    var libre = false;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext, prueba = new Ctx();
      libre = prueba.state === 'running';
      prueba.close();
    } catch (e) {}
    if (libre) { mic.click(); return; }
    mic.classList.add('llamar');
    mic.addEventListener('click', function () { mic.classList.remove('llamar'); }, { once: true });
    App.aviso('Tocá el micrófono para grabar.');
  }

  function ir(ruta) { if (App.dom && App.dom.app) App.dom.app.classList.remove('lista-ver'); if (location.hash === ruta) aplicar(true); else location.hash = ruta; }

  /* ---------------- columna de lista ---------------- */
  function lista() { return App.dom.lista; }
  function pintarLista() {
    var col = lista(); if (!col) return;
    if (seccion === 'bandeja') pintarBandeja(col);
    else if (seccion === 'equipo') pintarEquipo(col);
    else if (seccion === 'archivos') pintarArchivos(col);
    else if (seccion === 'trabajo') pintarTrabajo(col);
    else App.vaciar(col);
  }
  /* la cabecera de una lista: en el celular lleva la cajita con el ícono de la sección, como las de la compu (App.cabPanel) */
  function cabecera(titulo, boton, icono) {
    return h('div.lista-cab', icono ? h('div.der-ico.lista-cab-ico', App.icono(icono)) : null, h('h2', titulo), boton || null);
  }
  function filtroFila(icono, texto, activo, accion, extra) {
    return h('button.lista-filtro' + (activo ? '.activo' : ''), { onclick: accion }, typeof icono === 'string' ? App.icono(icono) : icono, h('span', texto), extra || null);
  }
  function grupoPlegable(clave, titulo, cuerpo, cuenta) {
    var abierto = !plegado[clave];
    var tit = h('button.lista-grupo.plegable' + (abierto ? '.abierto' : ''), { onclick: function () {
      plegado[clave] = abierto; abierto = !abierto;
      try { localStorage.setItem('oficina.nav.plegado', JSON.stringify(plegado)); } catch (e) {}
      tit.classList.toggle('abierto', abierto); cuerpo.classList.toggle('oculto', !abierto);
    } }, App.icono('abajo'), titulo, cuenta ? h('span.cuenta', cuenta) : null);
    cuerpo.classList.toggle('oculto', !abierto);
    return [tit, cuerpo];
  }

  /* --- charlas guardadas de todos (la más reciente primero): las usa el costado de cada charla --- */
  /* charlas que empezaste en este navegador y el servidor todavía no listó (le escribiste a una charla nueva y el agente
     sigue respondiendo, o el pedido todavía no salió): quedan en la lista hasta que /api/sesiones las traiga, así no
     desaparecen si te vas a otra charla antes de que termine. */
  var pendientes = {};
  function conPendientes(lista) {
    var hay = {};
    lista.forEach(function (s) { hay[s.session] = true; delete pendientes[s.session]; });
    var extra = Object.keys(pendientes).map(function (k) { return pendientes[k]; }).filter(function (s) { return !hay[s.session]; });
    return extra.length ? extra.concat(lista).sort(function (x, y) { return y.ts - x.ts; }) : lista;
  }
  function cargarSesiones() {
    return api().get('/api/sesiones').then(function (r) {
      sesiones = conPendientes(r.sesiones || []);
      pintarUltimos();
      return sesiones;
    }).catch(function () { sesiones = sesiones || conPendientes([]); });
  }
  /* Charlas, como Mensajes: debajo del nombre de cada persona va lo último que se dijeron y cuándo (en lugar del rol, que
     se ve al abrir su charla), y «Te pregunta» si tiene una pregunta abierta para vos. El punto de «sin leer» es el aviso
     de que respondió (avisos.js lo marca con .con-aviso). */
  var preguntan = {};
  var esperanEn = {};   // sesión -> true si tiene algo que espera a la persona (para la lista de charlas)
  function pintarUltimos() {
    var eq = App.dom && App.dom.equipo; if (!eq || !sesiones) return;
    var ultima = {};
    sesiones.forEach(function (s) { if (!ultima[s.agente] || s.ts > ultima[s.agente].ts) ultima[s.agente] = s; });
    eq.querySelectorAll('.persona[data-id]').forEach(function (el) {
      var id = el.getAttribute('data-id'), a = App.agente(id), s = ultima[id];
      var rol = el.querySelector('.persona-rol'), nom = el.querySelector('.persona-nombre');
      if (!a || !rol || !nom) return;
      var txt = s ? ((s.de === 'u' ? 'Vos: ' : '') + titulo({ titulo: s.ultimo || s.titulo })) : (a.rol || '');
      if (rol.textContent !== txt) rol.textContent = txt;
      rol.title = a.rol || '';
      el.classList.toggle('con-charla', !!s);
      var hora = nom.querySelector('.persona-hora'), cuando = s ? corto(s.ts) : '';
      if (cuando && !hora) { hora = h('small.persona-hora'); nom.appendChild(hora); }
      if (hora) hora.textContent = cuando;
      var pill = nom.querySelector('.persona-pregunta');
      if (preguntan[id] && !pill) nom.insertBefore(h('span.persona-pregunta', 'Te pregunta'), hora || null);
      else if (!preguntan[id] && pill) pill.remove();
    });
  }
  /* la charla abierta sabe al momento si algo espera a la persona (agente.js): la lista no espera a recargar */
  function marcarEspera(sid, si) {
    if (!sid || !!esperanEn[sid] === !!si) return;
    if (si) esperanEn[sid] = true; else delete esperanEn[sid];
    if (App.Agente && App.Agente.repintarLado) App.Agente.repintarLado('charlas');
  }
  function cargarPreguntas() {
    return api().get('/api/charlas/pendientes').then(function (r) {
      preguntan = {}; esperanEn = {};
      (r.tarjetas || []).forEach(function (t) { if (t.tipo === 'pregunta' && t.agente) preguntan[t.agente] = true; if (t.session) esperanEn[t.session] = true; });
      (r.acciones || []).forEach(function (x) { if (x.sid) esperanEn[x.sid] = true; });
      (r.cambios || []).forEach(function (g) { if (g.session) esperanEn[g.session] = true; });
      pintarUltimos();
      if (App.Agente && App.Agente.repintarLado) App.Agente.repintarLado('charlas');
    }).catch(function () {});
  }
  /* mandaste un mensaje: si es la primera de esa charla, va a la lista ya (con tu mensaje de título) */
  function anotarCharla(agente, sid, texto) {
    if (!sid || (sesiones || []).some(function (s) { return s.session === sid; })) return;
    var t = (texto || '').replace(/\s+/g, ' ').trim();
    var s = { session: sid, agente: agente, titulo: t, ultimo: t, de: 'u', ts: Date.now() / 1000, n: 1 };
    pendientes[sid] = s;
    if (sesiones) sesiones.unshift(s);
  }
  function titulo(s) {
    var t = App.Adjuntos && App.Adjuntos.separar ? App.Adjuntos.separar(s.titulo || '').texto : s.titulo;
    var vz = App.Grabadora ? App.Grabadora.partir(t) : { voz: false, texto: t };
    if (vz.voz) return 'Nota de voz: ' + vz.texto.trim();
    return (t || '').trim() || 'Charla con archivos';
  }
  /* el título sin «Nota de voz:» (la nota de voz va como un micrófono chico al lado) */
  function partesTitulo(s) {
    var t = App.Adjuntos && App.Adjuntos.separar ? App.Adjuntos.separar(s.titulo || '').texto : s.titulo;
    var vz = App.Grabadora ? App.Grabadora.partir(t) : { voz: false, texto: t };
    return { voz: !!vz.voz, texto: String(vz.texto || '').trim() || 'Charla con archivos' };
  }
  /* cuándo, para la lista de charlas: la hora si es de hoy; si no, «ayer», el día de la semana o la fecha */
  function cuandoCharla(ts) {
    var d = new Date(ts * 1000), hoy = new Date();
    var dias = Math.round((new Date(hoy.toDateString()) - new Date(d.toDateString())) / 86400000);
    if (dias <= 0) return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    if (dias === 1) return 'ayer';
    if (dias < 7) return d.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '');
    var opc = { day: 'numeric', month: 'short' }; if (d.getFullYear() !== hoy.getFullYear()) opc.year = 'numeric';
    return d.toLocaleDateString('es-AR', opc).replace('.', '');
  }
  function grupoCharla(ts) {
    var d = new Date(ts * 1000), hoy = new Date();
    var dias = Math.round((new Date(hoy.toDateString()) - new Date(d.toDateString())) / 86400000);
    return dias <= 0 ? 'Hoy' : dias === 1 ? 'Ayer' : dias < 7 ? 'Esta semana' : 'Antes';
  }
  /* una charla en la lista (bocetos/barrido-charla.html, 1): sin ícono, con el estado a la vista si lo tiene */
  function filaLista(id, s, activa, conResumen) {
    var a = App.agente(id), pt = partesTitulo(s);
    var ult = App.Adjuntos && App.Adjuntos.separar ? App.Adjuntos.separar(s.ultimo || '').texto : s.ultimo;
    var resumen = (s.de === 'u' ? 'Vos: ' : (a ? a.nombre + ': ' : '')) + String(ult || '').replace(/[*#`|>]/g, '').replace(/\s+/g, ' ').trim();
    var trabajando = activa && App.Agente.ocupado && App.Agente.ocupado(id);
    var lado = esperanEn[s.session] ? h('span.lc-est.espera', 'Te espera') : trabajando ? h('span.lc-est.trab', 'Trabajando')
      : h('em.meta', s.ts ? cuandoCharla(s.ts) : '');
    return h('button.lat-fila.charla.lc' + (activa ? '.act' : ''), { title: (pt.voz ? 'Nota de voz: ' : '') + pt.texto,
      onclick: function () { App.Agente.alElegirCharla(); ir('#/equipo/' + encodeURIComponent(id) + '/' + s.session); } },
      h('span', h('b', pt.voz && App.Grabadora ? App.Grabadora.icono() : null, h('span', pt.texto)), conResumen && ult ? h('small', resumen) : null), lado);
  }
  /* --- charlas de tareas: las conversaciones de las corridas no van en las charlas de los detalles (taparían las tuyas); en
     «Ver todas» van mezcladas por fecha, con el reloj, y con el filtro «De tareas» solas (bocetos/charla-de-tarea.html, 5) --- */
  var filtroCharlas = { id: null, f: 'todas' };   // el filtro de «Ver todas»: 'todas' (mezcladas, con el reloj en las de tareas), 'charlas' o 'tareas'; con otro agente vuelve a 'todas'
  var sesTareas = {};       // agente -> /api/sesiones?tareas=1
  var pidiendoTareas = {};  // agente -> {p: promesa, t: cuándo}: la lista se repinta seguido; se pide de nuevo a los 15 s
  function cargarDeTareas(id) {
    var ya = pidiendoTareas[id];
    if (ya && Date.now() - ya.t < 15000) return ya.p;
    var p = api().get('/api/sesiones', { agent: id, tareas: '1' }).then(function (r) { sesTareas[id] = r.sesiones || []; return sesTareas[id]; })
      .catch(function () { return (sesTareas[id] = sesTareas[id] || []); });
    pidiendoTareas[id] = { p: p, t: Date.now() };
    return p;
  }
  function deTareaPorSid(id, sid) { return sid ? (sesTareas[id] || []).filter(function (s) { return s.session === sid; })[0] : null; }
  /* una charla de tarea: lo que respondió de título, y abajo el reloj con el nombre de la tarea (y si falló) */
  function filaDeTarea(id, s, activa) {
    var res = String(s.titulo || '').replace(/[*#`|>]/g, '').replace(/\s+/g, ' ').trim() || '(sin respuesta)';
    var nota = s.estado === 'error' ? ' · falló' : s.estado === 'esperando_permiso' ? ' · espera tu permiso' : s.estado === 'corriendo' ? ' · corriendo' : '';
    return h('button.lat-fila.charla.lc.lc-tarea' + (activa ? '.act' : ''), { title: s.tarea.nombre + ': ' + res,
      onclick: function () { App.Agente.alElegirCharla(); ir('#/equipo/' + encodeURIComponent(id) + '/' + s.session); } },
      h('span', h('b', h('span', res)), h('small.lc-de-tarea' + (s.estado === 'error' ? '.error' : ''), App.icono('dReloj'), h('span', s.tarea.nombre + nota))),
      h('em.meta', s.ts ? cuandoCharla(s.ts) : ''));
  }
  function verDeTareas(id) { filtroCharlas = { id: id, f: 'tareas' }; App.Agente.verLado('charlas'); }
  function corto(ts) {
    var d = Date.now() / 1000 - ts;
    if (d < 60) return 'recién';
    if (d < 3600) return Math.round(d / 60) + ' min';
    if (d < 86400) return Math.round(d / 3600) + ' h';
    return Math.round(d / 86400) + ' d';
  }
  function elegirAgente(ancla, alElegir, titulo) {
    var items = [{ titulo: titulo || 'Charlar con' }];
    (App.E.oficina.agentes || []).forEach(function (a) { items.push({ texto: a.nombre, nota: a.rol, retrato: a, accion: function () { alElegir(a.id); } }); });
    if (items.length === 1) { ir('#/equipo/contratar'); return; }
    App.menu(ancla, items);
  }
  function nuevaCharla(id) { App.Agente.nueva(id); }

  /* --- Reuniones: la lista de siempre, a la izquierda --- */
  function cargarReuniones() {
    return api().get('/api/reuniones').then(function (r) { reuniones = r.reuniones || []; if (seccion === 'equipo' && eqTab === 'reuniones') pintarLista(); }).catch(function () { reuniones = reuniones || []; });
  }
  /* Pestaña «Reuniones» de Equipo: llamar a una, las que están en curso y las terminadas. La búsqueda las filtra. */
  function listaReuniones(q) {
    var caja = h('div');
    var abierta = App.modoDerecho() === 'reunion' ? App.Reunion.abierta() : null;
    if (reuniones && abierta && !reuniones.some(function (x) { return x.id === abierta; })) cargarReuniones();   // recién creada
    if (!reuniones) { cargarReuniones(); caja.appendChild(App.cargando('Trayendo las reuniones…')); return caja; }
    var rs = reuniones.filter(function (x) { return !q || ((x.titulo || '') + ' ' + (x.tema || '') + ' ' + nombresDe(x).join(' ')).toLowerCase().indexOf(q) >= 0; });
    var vivas = rs.filter(function (x) { return x.estado !== 'cerrada'; });
    var cerradas = rs.filter(function (x) { return x.estado === 'cerrada'; });
    function fila(x) {
      var est = x.estado === 'cerrada' ? h('small', App.fecha(x.creada)) : h('span.insignia.ok', x.estado === 'en_curso' ? 'En curso' : 'Esperando');
      return h('div.lista-item' + (abierta === x.id ? '.activo' : ''), { onclick: function () { ir('#/reuniones/' + encodeURIComponent(x.id)); } },
        h('div.lista-icono', App.icono('reunion')),
        h('div.lista-item-txt', h('div.lista-item-tit', h('b', x.titulo || x.tema), est), h('div.lista-item-sub', nombresDe(x).join(', '))));
    }
    if (vivas.length) App.add(caja, h('div.lista-grupo', 'En curso', h('span.cuenta', vivas.length)), vivas.map(fila));
    if (cerradas.length) App.add(caja, h('div.lista-grupo', 'Terminadas', h('span.cuenta', cerradas.length)), cerradas.map(fila));
    if (!rs.length) caja.appendChild(h('div.vacio', q ? 'Nada con «' + q + '».' : 'Todavía no hubo reuniones.'));
    return caja;
  }
  function nombresDe(x) { return (x.agentes || []).map(function (id) { var a = App.agente(id); return a ? a.nombre : id; }); }
  /* «Nueva»: una charla con alguien o una reunión */
  function menuNueva(ancla) {
    var items = [{ titulo: 'Charlar con' }];
    (App.E.oficina.agentes || []).forEach(function (a) { items.push({ texto: a.nombre, nota: a.rol, retrato: a, accion: function () { nuevaCharla(a.id); } }); });
    items.push('-');
    items.push({ texto: 'Llamar a reunión…', icono: 'reunion', accion: function () { App.Reunion.nueva(); } });
    if ((App.E.oficina.agentes || []).length === 0) items = [{ texto: 'Contratar un agente…', icono: 'mas', accion: function () { ir('#/equipo/contratar'); } }];
    App.menu(ancla, items);
  }

  /* --- Bandeja: no tiene columna de lista (la esconde el CSS); es una sola lista con todo lo que tenés que revisar
     (parte.js). --- */
  function pintarBandeja(col) { App.vaciar(col); }

  /* --- Equipo: como un chat. Pestaña «Personas» (vos, los agentes por departamento y los departamentos: tocar a alguien
     abre su charla) y pestaña «Reuniones». Separadas para que con mucha gente las reuniones no queden al fondo. --- */
  var buscarEq = '';
  function pintarEquipo(col) {
    var vivas = (reuniones || []).filter(function (x) { return x.estado !== 'cerrada'; }).length;
    if (!reuniones) cargarReuniones();
    function pest(id, texto, extra) {
      return h('button', { role: 'tab', 'aria-selected': String(eqTab === id), onclick: function () {
        if (eqTab === id) return; eqTab = id; buscarEq = '';
        if (seccion === 'equipo' && (!App.modoDerecho() || App.modoDerecho() === 'vacio')) vacio();
        pintarLista();
      } }, texto, extra);
    }
    var inp = h('input.campo', { placeholder: 'Buscar', value: buscarEq, 'aria-label': 'Buscar' });
    var cuerpo = h('div.lista-cuerpo');
    function llenar() {
      var q = buscarEq.trim().toLowerCase();
      App.vaciar(cuerpo);
      if (eqTab === 'reuniones') { cuerpo.appendChild(listaReuniones(q)); return; }
      var nDeps = (App.E.oficina.departamentos || []).length;
      var grupoOficina = h('div.lista-grupo', 'La oficina', h('span.cuenta', nDeps + ' ' + (nDeps === 1 ? 'departamento' : 'departamentos')),
        h('button.btn.icono.chico', { title: 'Nuevo departamento', 'aria-label': 'Nuevo departamento', onclick: function () { App.Departamentos.agregar(); } }, App.icono('mas')));
      App.add(cuerpo, App.dom.equipo, App.movil ? null : grupoOficina,
        App.movil ? null : filtroFila('capas', 'Departamentos', sub === 'departamentos', function () { ir('#/equipo/departamentos'); }));
      /* filtrar a la gente sin rearmar la lista (las filas las pinta app.js) */
      App.dom.equipo.querySelectorAll('.persona[data-id]').forEach(function (el) {
        var a = App.agente(el.getAttribute('data-id'));
        el.classList.toggle('oculto', !!q && !!a && (a.nombre + ' ' + (a.rol || '')).toLowerCase().indexOf(q) < 0);
      });
      App.dom.equipo.querySelectorAll('.grupo-tit').forEach(function (g) {
        var n = g.nextElementSibling, alguno = false;
        while (n && n.classList.contains('persona')) { if (!n.classList.contains('oculto')) alguno = true; n = n.nextElementSibling; }
        g.classList.toggle('oculto', !!q && !alguno);
      });
    }
    inp.addEventListener('input', function () { buscarEq = inp.value; llenar(); });
    llenar();
    /* celular: título grande con el botón de redactar arriba a la derecha (como Mensajes); «+» del riel ya no está */
    var cabMovil = App.movil ? cabecera('Charlas', h('button.btn.primario.chico.btn-redactar', { title: 'Nueva charla', 'aria-label': 'Nueva charla', onclick: function (ev) { menuNueva(ev.currentTarget); } }, App.icono('mas'), h('span.btn-txt', 'Nueva')), 'charla') : null;
    var accion = App.movil ? (eqTab === 'reuniones' ? h('button.btn.chico', { title: 'Llamar a una reunión', onclick: function () { App.Reunion.nueva(); } }, App.icono('mas'), 'Nueva') : null) : eqTab === 'reuniones'
      ? h('button.btn.chico', { title: 'Llamar a una reunión', onclick: function () { App.Reunion.nueva(); } }, App.icono('mas'), 'Nueva reunión')
      : h('button.btn.chico', { title: 'Contratar un agente', onclick: function () { ir('#/equipo/contratar'); } }, App.icono('mas'), 'Contratar');
    App.add(App.vaciar(col), cabMovil,
      h('div.eq-tabs' + (cabMovil ? '' : '.eq-tabs-tope'), { role: 'tablist' },
        pest('personas', 'Personas', h('em', String((App.E.oficina.agentes || []).length))),
        pest('reuniones', 'Reuniones', vivas ? h('span.en-curso', { title: vivas === 1 ? 'Una en curso' : vivas + ' en curso' }, h('i.vivo-p'), String(vivas)) : h('em', String((reuniones || []).length || '')))),
      h('div.eq-fila', h('div.lista-buscar', App.icono('buscar'), inp), accion), cuerpo);
    if (App.marcarEstados) App.marcarEstados();
    if (sesiones) pintarUltimos(); else cargarSesiones();
    cargarPreguntas();
  }
  /* Departamentos como pantalla (la misma sección de Ajustes): al guardar se vuelve a pintar */
  function abrirDepartamentos() {
    App.Departamentos.abrir(function (op) {
      var hj = App.hojaEnPanel({ titulo: op.titulo || 'Departamentos', icono: 'capas' }, 'departamentos');
      hj.enVentana = true;
      var barra = h('div.acciones'); hj.pie.appendChild(barra); hj.pie = barra;   // los botones van en la barra, no estirados
      hj.cerrar = function () { if (App.modoDerecho() === 'departamentos') abrirDepartamentos(); };
      return hj;
    });
  }

  /* --- Archivos: la carpeta, la biblioteca, todo lo que entregaron los agentes y el conocimiento --- */
  function pintarArchivos(col) {
    var d = App.dom;
    App.add(App.vaciar(col), cabecera('Archivos', null, App.movil ? 'carpeta' : null), h('div.lista-cuerpo',
      filtroFila('carpeta', 'Carpeta de la oficina', sub === 'carpeta', function () { ir('#/archivos/carpeta'); }),
      filtroFila('libro', 'Biblioteca', sub === 'biblioteca', function () { ir('#/archivos/biblioteca'); }, d.navBib),
      filtroFila('bandeja', 'Entregables', sub === 'entregables', function () { ir('#/archivos/entregables'); }),
      filtroFila('bombilla', 'Conocimiento', sub === 'conocimiento', function () { ir('#/archivos/conocimiento'); }, d.navCon)));
  }

  /* --- Trabajo: no tiene columna de lista (la esconde el CSS); tareas y flujos van juntos en su vista (trabajo.js) --- */
  function pintarTrabajo(col) { App.vaciar(col); }

  /* --- «Detalles»: la columna a la derecha de la charla (en la compu). Sus charlas arriba de todo, y sus tareas,
     archivos y notas: de cada cosa se ven las primeras y «Ver todas» abre la lista completa en esa misma columna
     (App.Agente.verLado), así la columna mide lo mismo con 3 cosas o con 300. --- */
  var MAX_LADO = 3;
  function charlasDe(id) { return (sesiones || []).filter(function (s) { return s.agente === id; }); }
  function filaCharla(id, s, activa) { return filaLista(id, s, activa, false); }
  function relacionado(id) {
    var a = App.agente(id);
    var caja = h('div.lat-cuerpo');
    if (!a) return caja;
    function seccion_(titulo_, cuenta, mas, cuerpo, ver) {
      var tit = h('div.lat-sec-tit', h('span', titulo_), cuenta, mas || null);
      return h('section.lat-sec', tit, cuerpo, ver || h('span'));
    }
    function verTodas(cual, n, texto) { return n > MAX_LADO ? h('button.lat-mas', { onclick: function () { App.Agente.verLado(cual); } }, (texto || 'Ver todas') + ' (' + n + ')', App.icono('flecha')) : null; }
    function cuenta(n) { return h('em', n == null ? '' : String(n)); }
    /* «nuevo» de cada sección: con borde y texto (no un «+» suelto), todos iguales */
    var botonMas = function (texto, titulo_, accion) { return h('button.btn.chico.lat-nueva', { title: titulo_, onclick: accion }, App.icono('mas'), texto); };

    /* charlas */
    var charlas = h('div'), charlasVer = h('div'), charlasN = cuenta(null);
    function pintarCharlas_() {
      App.vaciar(charlas); App.vaciar(charlasVer);
      var actualSid = App.Agente.sesion(id), ss = charlasDe(id);
      charlasN.textContent = sesiones ? String(ss.length) : '';
      var actual = ss.filter(function (s) { return s.session === actualSid; })[0];
      var deTarea = !actual && deTareaPorSid(id, actualSid);   // la abierta es la de una corrida: va ella, no «Charla nueva»
      if (deTarea && App.Agente.actual() === id) charlas.appendChild(filaDeTarea(id, deTarea, true));
      else if (!actual && App.Agente.actual() === id) charlas.appendChild(h('button.lat-fila.charla.lc.act', { onclick: function () { App.Agente.alElegirCharla(); } }, h('span', h('b', h('span', 'Charla nueva'))), h('em.meta', 'ahora')));
      var vis = ss.slice(0, MAX_LADO + 1);
      if (actual && vis.indexOf(actual) < 0) vis.push(actual);
      vis.forEach(function (s) { charlas.appendChild(filaCharla(id, s, s === actual)); });
      if (!ss.length && !charlas.children.length) charlas.appendChild(h('div.lat-vacio', sesiones ? 'Todavía no charlaron.' : '…'));
      var v = ss.length > MAX_LADO + 1 ? h('button.lat-mas', { onclick: function () { filtroCharlas = { id: id, f: 'todas' }; App.Agente.verLado('charlas'); } }, 'Ver todas (' + ss.length + ')', App.icono('flecha')) : null;
      if (v) charlasVer.appendChild(v);
      var nt = (sesTareas[id] || []).length;
      if (nt) charlasVer.appendChild(h('button.lat-mas', { title: 'Las charlas de las corridas de sus tareas', onclick: function () { verDeTareas(id); } }, App.icono('dReloj'), 'De sus tareas (' + nt + ')', App.icono('flecha')));
    }
    if (sesiones) pintarCharlas_(); else cargarSesiones().then(pintarCharlas_);
    var antesN = sesTareas[id] ? sesTareas[id].length : -1;
    cargarDeTareas(id).then(function (l) { if (charlas.isConnected && l.length !== antesN) pintarCharlas_(); });
    caja.appendChild(seccion_('Charlas', charlasN, botonMas('Nueva charla', 'Empezar de cero con ' + a.nombre + '. Esta charla queda guardada en la lista.', function () { App.Agente.nueva(id); }), charlas, charlasVer));

    /* carpetas de trabajo: dónde trabaja además de la oficina (solo si tiene alguna); llevan a Ajustes */
    var trabajo = ((App.E.oficina && App.E.oficina.carpetasTrabajo) || []).filter(function (c) {
      var al = c.alcance;
      return !al || al === 'oficina' || (al.agentes && al.agentes.indexOf(id) >= 0) || (al.departamentos && al.departamentos.indexOf(a.departamento) >= 0);
    });
    if (trabajo.length) {
      var aAjustes = function () { App.Ajustes.abrir('trabajo'); };
      caja.appendChild(seccion_('Trabaja en', cuenta(trabajo.length), null, h('div', trabajo.map(function (c) {
        return h('button.lat-fila', { title: c.ruta + ' · cambiar en Ajustes', onclick: aAjustes }, App.icono('carpeta'),
          h('span', h('b', App.humano.carpeta(c.ruta)), h('small', 'lee y escribe ahí')));
      }))));
    }

    /* tareas programadas */
    var tareas = h('div', h('div.lat-vacio', '…')), tareasN = cuenta(null), tareasVer = h('div');
    caja.appendChild(seccion_('Tareas', tareasN, botonMas('Nueva tarea', 'Nueva tarea para ' + a.nombre, function () { App.Agente.nuevaTarea(id, {}); }), tareas, tareasVer));
    api().get('/api/tareas').then(function (r) {
      App.vaciar(tareas);
      var ts = (r.tareas || []).filter(function (t) { return t.agente === id; });
      ts.sort(function (x, y) { return (y.activa !== false) - (x.activa !== false); });
      tareasN.textContent = String(ts.length);
      if (!ts.length) tareas.appendChild(h('div.lat-vacio', 'Sin tareas programadas.'));
      ts.slice(0, MAX_LADO).forEach(function (t) {
        tareas.appendChild(h('button.lat-fila', { onclick: function () { if (t.corriendo) App.Agente.verCorriendo(t.id); else if (App.movil || window.matchMedia('(max-width: 720px)').matches) App.Agente.verTarea(t.id); else App.Agente.verLado('tareas'); } }, App.icono('reloj'),
          h('span', h('b', t.nombre), h('small', t.corriendo ? 'corriendo' : t.activa === false ? 'en pausa' : (t.unica ? 'una vez' : 'programada')))));
      });
      var v = verTodas('tareas', ts.length); if (v) tareasVer.appendChild(v);
    }).catch(function () { App.vaciar(tareas); });

    /* archivos que guardó */
    var archivos = h('div', h('div.lat-vacio', '…')), archivosN = cuenta(null), archivosVer = h('div');
    caja.appendChild(seccion_('Archivos', archivosN, null, archivos, archivosVer));
    api().get('/api/biblioteca/entregables', { agente: id }).then(function (r) {
      App.vaciar(archivos);
      var es = r.entregables || [];
      archivosN.textContent = String(es.length);
      if (!es.length) archivos.appendChild(h('div.lat-vacio', 'Lo que ' + a.nombre + ' guarde aparece acá.'));
      es.slice(0, MAX_LADO).forEach(function (x) {
        archivos.appendChild(h('button.lat-fila', { onclick: function () { api().get('/api/biblioteca/entregable', { agente: id, ruta: x.ruta }).then(App.abrirContenido).catch(App.fallo); } },
          App.icono('parte'), h('span', h('b', x.nombre), h('small', App.tam(x.tam || 0)))));
      });
      var v = verTodas('archivos', es.length, 'Ver todos'); if (v) archivosVer.appendChild(v);
    }).catch(function () { App.vaciar(archivos); });

    /* notas: lo que fue anotando (su conocimiento), en renglones */
    var notas = h('div', h('div.lat-vacio', '…')), notasN = cuenta(null), notasVer = h('div');
    caja.appendChild(seccion_('Notas', notasN, null, notas, notasVer));
    api().get('/api/agentes/' + encodeURIComponent(id) + '/conocimiento').then(function (r) {
      App.vaciar(notas);
      var renglones = renglonesNotas(r.texto);
      notasN.textContent = String(renglones.length);
      if (!renglones.length) notas.appendChild(h('div.lat-vacio', 'Todavía no anotó nada.'));
      renglones.slice(0, MAX_LADO).forEach(function (l) { notas.appendChild(h('div.lat-nota', l)); });
      var v = verTodas('notas', renglones.length); if (v) notasVer.appendChild(v);
    }).catch(function () { App.vaciar(notas); });
    return caja;
  }
  /* los renglones que anotó, sin lo que trae la plantilla de sus notas (el título, «Rol: …» y «Estado actual de …»,
     backend/src/plantillas.ts notasAgenteMD): si nunca anotó nada, son cero */
  function renglonesNotas(texto) {
    return (texto || '').split('\n').filter(function (l) {
      var t = l.trim();
      return t && !/^#/.test(t) && !/^Rol:\s/.test(t) && !/^Estado actual de .+: en qué está, qué entregó último/.test(t);
    }).map(function (l) { return l.replace(/^\s*([-*+]|\d+\.)\s*/, '').replace(/[*_`>]/g, '').trim(); }).filter(Boolean);
  }
  /* cuántas charlas, tareas, archivos y notas tiene: alLlegar(clave, n) por cada una, a medida que llegan */
  function cuentas(id, alLlegar) {
    var charlas_ = function () { alLlegar('charlas', charlasDe(id).length); };
    if (sesiones) charlas_(); else cargarSesiones().then(charlas_);
    api().get('/api/tareas').then(function (r) { alLlegar('tareas', (r.tareas || []).filter(function (t) { return t.agente === id; }).length); }).catch(function () {});
    api().get('/api/biblioteca/entregables', { agente: id }).then(function (r) { alLlegar('archivos', (r.entregables || []).length); }).catch(function () {});
    api().get('/api/agentes/' + encodeURIComponent(id) + '/conocimiento').then(function (r) {
      alLlegar('notas', renglonesNotas(r.texto).length);
    }).catch(function () {});
  }
  /* todas sus charlas, para «Ver todas» (con buscador) */
  function todasLasCharlas(id, q) {
    var caja = h('div'), actualSid = App.Agente.sesion(id);
    /* «Todas», «Charlas» o «De tareas»: el filtro aparece si tiene charlas de tareas. En «Todas» van mezcladas por fecha */
    var f = filtroCharlas.id === id ? filtroCharlas.f : 'todas';
    if (sesTareas[id] === undefined) cargarDeTareas(id).then(function (l) { if (l.length) App.Agente.repintarLado('charlas'); });
    var tareas_ = sesTareas[id] || [];
    if (f !== 'todas' || tareas_.length) {
      caja.appendChild(h('div.lc-filtros', [['todas', 'Todas'], ['charlas', 'Charlas'], ['tareas', 'De tareas']].map(function (x) {
        return h('button.chip' + (x[0] === f ? '.activo' : ''), { type: 'button', 'aria-pressed': String(x[0] === f),
          onclick: function () { if (x[0] === f) return; filtroCharlas = { id: id, f: x[0] }; App.Agente.repintarLado('charlas'); } }, x[0] === 'tareas' ? App.icono('dReloj') : null, x[1]);
      })));
    }
    if (f === 'tareas') return listaDeTareas(caja, id, q, actualSid);
    if (!sesiones) { cargarSesiones().then(function () { App.Agente.repintarLado('charlas'); }); caja.appendChild(h('div.lat-vacio', '…')); return caja; }
    var ss = charlasDe(id).filter(function (s) { return !q || (titulo(s) + ' ' + (s.ultimo || '')).toLowerCase().indexOf(q) >= 0; });
    if (f === 'todas') {
      ss = ss.concat(tareas_.filter(function (s) { return !q || ((s.titulo || '') + ' ' + s.tarea.nombre).toLowerCase().indexOf(q) >= 0; }))
        .sort(function (x, y) { return (y.ts || 0) - (x.ts || 0); });
    }
    /* agrupadas por día (Hoy, Ayer, Esta semana, Antes) */
    var grupo = null;
    ss.forEach(function (s) {
      var g = s.ts ? grupoCharla(s.ts) : 'Antes';
      if (g !== grupo) { grupo = g; caja.appendChild(h('div.lc-grupo', g)); }
      caja.appendChild(s.tarea ? filaDeTarea(id, s, s.session === actualSid) : filaLista(id, s, s.session === actualSid, true));
    });
    if (!ss.length) caja.appendChild(h('div.lat-vacio', q ? 'Nada con «' + q + '».' : 'Todavía no charlaron.'));
    return caja;
  }
  /* las de tareas, también agrupadas por día; se pide la lista de nuevo cada vez (las corridas siguen llegando) */
  function listaDeTareas(caja, id, q, actualSid) {
    var lista = h('div');
    caja.appendChild(lista);
    function llenar(todas) {
      App.vaciar(lista);
      var ss = todas.filter(function (s) { return !q || ((s.titulo || '') + ' ' + s.tarea.nombre).toLowerCase().indexOf(q) >= 0; });
      var grupo = null;
      ss.forEach(function (s) {
        var g = s.ts ? grupoCharla(s.ts) : 'Antes';
        if (g !== grupo) { grupo = g; lista.appendChild(h('div.lc-grupo', g)); }
        lista.appendChild(filaDeTarea(id, s, s.session === actualSid));
      });
      if (!ss.length) lista.appendChild(h('div.lat-vacio', q ? 'Nada con «' + q + '».' : 'Sus tareas todavía no corrieron.'));
    }
    if (sesTareas[id]) llenar(sesTareas[id]); else lista.appendChild(h('div.lat-vacio', '…'));
    cargarDeTareas(id).then(function (l) { if (lista.isConnected) llenar(l); });
    return caja;
  }
  /* la charla abierta: la de la lista, o la de una corrida (con el nombre de su tarea) */
  function abierta(id) {
    var sid = App.Agente.sesion(id);
    return { s: charlasDe(id).filter(function (x) { return x.session === sid; })[0], t: deTareaPorSid(id, sid) };
  }
  function tituloCharla(id) {
    var x = abierta(id);
    return x.s ? titulo(x.s) : x.t ? x.t.tarea.nombre : 'Charla nueva';
  }
  /* cuándo fue lo último de la charla abierta (segundos epoch), o null si es nueva o todavía no se sabe */
  function tsCharla(id) {
    var x = abierta(id), s = x.s || x.t;
    return s && s.ts ? s.ts : null;
  }
  /* el título de la charla es el menú (bocetos/nueva-charla.html, B): primero «Nueva charla» y después las últimas
     charlas con esa persona; «Ver todas» abre la lista completa en los detalles. En el celular sube desde abajo. */
  var MAX_MENU = 5;
  function menuCharlas(ancla, id) {
    var a = App.agente(id); if (!a) return;
    function armar() {
      var actualSid = App.Agente.sesion(id), ss = charlasDe(id);
      var items = [{ texto: 'Nueva charla', icono: 'mas', nota: 'esta queda guardada', accion: function () { App.Agente.nueva(id); } }];
      if (ss.length) {
        items.push('-', { titulo: 'Charlas con ' + a.nombre });
        var vis = ss.slice(0, MAX_MENU), abierta = ss.filter(function (s) { return s.session === actualSid; })[0];
        if (abierta && vis.indexOf(abierta) < 0) vis.push(abierta);   // la charla abierta siempre está, aunque sea vieja
        vis.forEach(function (s) {
          var act = s.session === actualSid;
          items.push({ texto: titulo(s), icono: act ? 'ok' : 'charla', nota: act ? 'abierta' : corto(s.ts), accion: function () {
            if (act) return;
            App.Agente.alElegirCharla(); ir('#/equipo/' + encodeURIComponent(id) + '/' + s.session);
          } });
        });
        if (ss.length > MAX_MENU) items.push({ texto: 'Ver las ' + ss.length + ' charlas', icono: 'flecha', accion: function () { App.Agente.verLado('charlas'); } });
      }
      App.menu(ancla, items, 'menu-charlas');
    }
    if (sesiones) armar(); else cargarSesiones().then(armar);
  }

  /* ---------------- arranque ---------------- */
  window.addEventListener('hashchange', function () { if (App.dom && App.dom.app) aplicar(true); });
  /* la lista desplegada sobre el panel se pliega al tocar fuera de ella */
  document.addEventListener('pointerdown', function (e) {
    var app = App.dom && App.dom.app;
    if (app && app.classList.contains('lista-ver') && !e.target.closest('.lista-col, .riel')) app.classList.remove('lista-ver');
  });
  window.addEventListener('popstate', function () { if (App.dom && App.dom.app) aplicar(); });
  document.addEventListener('keydown', function (e) {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || !/^[1-6]$/.test(e.key)) return;
    if (!App.dom || !App.dom.app || (App.hojaAbierta && App.hojaAbierta())) return;
    e.preventDefault();
    var s = SECCIONES[+e.key - 1];
    ir(s.id === 'oficina' ? s.ruta : rutaSeccion(s.id));
  });

  return {
    riel: riel, slotSecretaria: function () { return dom.sec || null; }, acomodar: acomodar, aplicar: aplicar, ir: ir, alAbrir: alAbrir, alCerrar: alCerrar, refrescar: refrescar, anotarCharla: anotarCharla,
    seccion: function () { return seccion; }, enSeccion: function () { return !!seccion && seccion !== 'oficina'; },
    nombreSeccion: function () { var s = SECCIONES.filter(function (x) { return x.id === seccion; })[0]; return s ? s.texto : ''; },
    /* el nombre de la lista a la que vuelve «‹» en el celular, o null si la sección no tiene lista (Trabajo; la Bandeja
       del modo celular, que es Hoy) */
    listaPadre: function () {
      if (!seccion || seccion === 'oficina' || seccion === 'trabajo' || seccion === 'bandeja') return null;
      var s = SECCIONES.filter(function (x) { return x.id === seccion; })[0]; return s ? s.texto : null;
    },
    pintarLista: pintarLista, elegirAgente: elegirAgente, relacionado: relacionado, menuNueva: menuNueva,
    todasLasCharlas: todasLasCharlas, marcarEspera: marcarEspera, tituloCharla: tituloCharla, tsCharla: tsCharla, menuCharlas: menuCharlas, acomodar: acomodar, cuentas: cuentas
  };
})();
