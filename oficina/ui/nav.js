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

  /* Las secciones, en UNA lista: de acá salen el dock de la compu y la barra de pestañas del celular (mismos nombres y
     mismos íconos, así se reconocen igual). `barra`: va en la barra de abajo del celular; las demás, en «Más».
     `soloCompu`: no existe en el modo celular (movil.js: sin oficina pixel). En el modo celular la barra es
     Bandeja · Equipo · Trabajo y Archivos va en «Más»; en un navegador angosto, Bandeja · Equipo · Archivos. */
  /* Tres lugares (los bocetos «Ideas de Duet»): Hablar (la charla con la secretaría, que reparte), Pendiente (la Bandeja:
     lo que te espera y tu agenda) y Hecho (todo lo que salió de la oficina). Lo demás es la «sala de máquinas»: en la
     compu, en el dock a la derecha del micrófono; en el celular, en «Más». `seccion`: a qué sección real lleva (Hablar
     es la charla de la secretaría dentro de Equipo). */
  var SECCIONES = [
    { id: 'hablar', texto: 'Hablar', icono: 'charla', ruta: '#/hablar', barra: true, seccion: 'equipo' },
    { id: 'bandeja', texto: 'Pendiente', icono: 'bandeja', ruta: '#/bandeja', barra: true },
    { id: 'hecho', texto: 'Hecho', icono: 'libro', ruta: '#/hecho', barra: true },
    /* la maqueta: es lo que queda al cerrar la ventana (el punto rojo o Esc), así que no lleva botón en el dock (`dock: false`) */
    { id: 'oficina', texto: 'Oficina', icono: 'edificio', ruta: '#/oficina', soloCompu: true, dock: false },
    { id: 'equipo', texto: 'Equipo', icono: 'personas', ruta: '#/equipo', barra: false },
    { id: 'archivos', texto: 'Archivos', icono: 'carpeta', ruta: '#/archivos', barra: false },
    /* Trabajo lleva también los proyectos (proyectos.js): arriba de su vista va la franja, y la lista y cada proyecto
       viven en #/trabajo/proyectos */
    { id: 'trabajo', texto: 'Trabajo', icono: 'reloj', ruta: '#/trabajo', barra: false }
  ].filter(function (s) { return !(App.movil && s.soloCompu); });
  /* ¿la charla abierta (o la de la ruta) es la de la secretaría? Entonces se está en «Hablar» */
  function esHablar(id) { var sa = App.secretaria && App.secretaria(); return !!(sa && id && sa.id === id); }
  /* modo del panel -> sección y subsección (el agente depende de la pestaña: la charla en Charlas, la ficha en Equipo) */
  var LUGAR = {
    reunion: ['equipo', 'reuniones'],
    entregables: ['bandeja', 'revisar'], permisos: ['bandeja', 'permisos'], parte: ['bandeja', 'hoy'],
    departamentos: ['equipo', 'departamentos'], contratar: ['equipo', 'contratar'], creador: ['equipo', 'creador'],
    'reunion-nueva': ['equipo', 'reuniones'], 'flujos-editor': ['trabajo', 'flujos'], trabajo: ['trabajo'],
    tarea: ['trabajo'], 'tarea-editor': ['trabajo'], flujo: ['trabajo', 'flujos'],
    biblioteca: ['archivos', 'biblioteca'], conocimiento: ['archivos', 'memoria'], carpeta: ['archivos', 'carpeta'], gente: ['archivos', 'gente'],
    flujos: ['trabajo', 'flujos'], proyectos: ['trabajo'], proyecto: ['trabajo']
  };
  function lugarDe(modo) {
    if (modo === 'agente') return ['equipo'];
    /* el panel de entregas vive en dos lugares: la Bandeja (lo que falta revisar) y Archivos › Entregas (todo) */
    if (modo === 'entregables' && App.Entregables.donde() === 'archivos') return ['hecho'];
    return LUGAR[modo];
  }
  var seccion = null, sub = null;
  var docRuta = null;            // el documento de la biblioteca que abrió la ruta (#/archivos/biblioteca/<slug>)
  var aplicando = false;        // mientras una ruta abre un módulo, el módulo no vuelve a escribir la ruta
  var dom = {};                 // riel, lista, items del riel
  var sesiones = null;          // cache de /api/sesiones
  var reuniones = null;         // cache de /api/reuniones
  var buscar = '';
  var eqTab = 'personas';       // pestaña de la lista de Equipo: personas o reuniones

  function leer() {
    var p = (location.hash || '').replace(/^#\/?/, '').split('/').map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } });
    // #/reuniones/<id> es una reunión: se ve dentro de Equipo › Reuniones
    // #/charlas/… y #/proyectos/… son rutas viejas (se redirigen a Equipo y a Trabajo en aplicar)
    var sec = p[0] === 'reuniones' || p[0] === 'charlas' || p[0] === 'proyectos' || p[0] === 'hablar' || p[0] === 'hecho' || SECCIONES.some(function (s) { return s.id === p[0]; }) ? p[0] : 'oficina';
    return { sec: sec, a: p[1] || null, b: p[2] || null, resto: p.slice(2).join('/') };
  }
  /* la ruta válida más cercana a `r`, o null si `r` ya lleva a algo */
  var SUBS = {
    bandeja: ['hoy', 'parte', 'permisos', 'revisar'],
    archivos: ['biblioteca', 'memoria', 'conocimiento', 'gente', 'entregables', 'carpeta'],
    trabajo: ['agenda', 'todo', 'tareas', 'flujos', 'asuntos', 'corridas', 'proyectos'],
    equipo: ['departamentos', 'contratar', 'creador', 'reuniones', 'nueva-reunion']
  };
  var SESION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function rutaCercana(r) {
    var primero = (location.hash || '').replace(/^#\/?/, '').split('/')[0];
    if (primero && r.sec === 'oficina' && primero !== 'oficina') return '#/oficina';
    var subs = SUBS[r.sec];
    if (!subs || !r.a || subs.indexOf(r.a) >= 0) return null;
    if (r.sec !== 'equipo') return '#/' + r.sec;
    /* Equipo: un agente, su ficha (#/equipo/<id>/<pestaña>) o una charla guardada (#/equipo/<id>/<sesión>) */
    if (!(App.E.oficina && App.agente(r.a))) return '#/equipo';
    var base = '#/equipo/' + encodeURIComponent(r.a);
    if (!r.b || r.b === 'hilos' || App.Agente.PESTANAS.indexOf(r.b) >= 0 || SESION.test(r.b)) return null;
    return r.b === 'ficha' ? base + '/perfil' : base;
  }
  function empujar(ruta, reemplazar, estado) {
    if (location.hash === ruta) return;
    if (reemplazar) history.replaceState(estado || null, '', ruta); else history.pushState(estado || null, '', ruta);
  }

  /* ---------------- riel ---------------- */
  /* las secciones con botón en el dock (y con atajo ⌘1…, en ese orden) */
  function enDock() { return SECCIONES.filter(function (s) { return s.dock !== false; }); }
  /* `op`: {menuNuevo(ancla), insignias: {seccion: elemento}, extra: [elementos abajo]} */
  function riel(op) {
    dom.items = {};
    var items = enDock().map(function (s, i) {
      var b = h('button.riel-item' + (s.barra ? '' : '.riel-no-movil'), { title: s.texto + ' (' + (App.atajoMod || '⌘') + (i + 1) + ')', 'data-globo': s.id, onclick: function () {
        if (s.id === 'bandeja' && App.Hoy && App.Hoy.alTocar && App.Hoy.alTocar()) return;   // en la compu, la lista de Hoy sube del dock (hoy.js)
        var app = App.dom.app;   // con la lista plegada, tocar la sección en la que estás la muestra encima
        if (s.id === seccion && app.classList.contains('lista-plegada')) { app.classList.toggle('lista-ver'); return; }
        ir(s.id === 'oficina' || s.id === 'hablar' ? s.ruta : rutaSeccion(s.id));
      } },
        App.icono(s.icono), h('span', s.texto), op.insignias && op.insignias[s.id] ? op.insignias[s.id] : null);
      dom.items[s.id] = b;
      return b;
    });
    /* en la compu el riel es un dock abajo al centro (dock.css) y la secretaría va al medio: microfono.js pinta su botón acá */
    if (!App.movil) { dom.sec = h('div.riel-sec'); items.splice(Math.ceil(items.length / 2), 0, dom.sec); }
    /* en el celular también va al medio, entre Equipo y Trabajo, del tamaño de un botón más (bocetos/movil/secretaria-y-hoy.html) */
    /* en el celular, la cara de la secretaría ES «Hablar» (tocar abre su charla, mantener graba): va primera y el botón
       «Hablar» común solo se ve si no hay secretaría (tarjetas.css) */
    else { dom.sec = h('div.riel-sec-movil'); items.unshift(dom.sec); }
    /* en la compu, lo de la derecha del micrófono es la sala de máquinas: una rayita la separa de los tres lugares */
    if (!App.movil) items.splice(items.indexOf(dom.sec) + 1, 0, h('span.riel-div.riel-maquinas'));
    dom.riel = h('nav.riel',
      /* sin logo: llevaba a Ajustes › General, lo mismo que el botón Ajustes */
      h('button.riel-nuevo', { title: 'Nuevo…', 'data-globo': 'nuevo', onclick: function (ev) { op.menuNuevo(ev.currentTarget); } }, App.icono('mas'), h('span', 'Nuevo')),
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
  /* «Más» del celular: las secciones que no van en la barra, «Nuevo…» (el mismo menú que el «+» del dock, que sale de
     App.accionesNuevo), buscar y Ajustes. Es un App.menu: en el celular, la misma hoja de acciones que
     cualquier «⋯». El modo celular no tiene buscar (⌘K es de la compu) y agrega los avisos del teléfono (push.js). */
  function menuMas(ancla) {
    var items = itemsVersion().concat(SECCIONES.filter(function (s) { return !s.barra; }).map(function (s) {
      return { texto: s.texto, icono: s.icono, accion: function () { ir(s.id === 'oficina' || s.id === 'hablar' ? s.ruta : rutaSeccion(s.id)); } };
    }));
    if (App.menuNuevo) items.push({ texto: 'Nuevo…', icono: 'mas', accion: function () { App.menuNuevo(ancla); } });
    items.push('-');
    if (!App.movil) items.push({ texto: App.Paleta.TEXTO, icono: 'buscar', accion: function () { App.Paleta.abrir(); } });
    /* lo que entró a la oficina (novedades.js), con el número de lo que no viste */
    if (App.Novedades) { var nov = App.Novedades.itemMenu(); if (nov) items.push(nov); }
    items.push({ texto: 'Ajustes', icono: 'ajustes', nota: notaAjustes(), insignia: true, accion: function () { App.Ajustes.abrir(); } });
    if (App.Uso && App.Uso.hay && App.Uso.hay()) items.push({ texto: 'Uso de Claude', icono: 'medidor', accion: function () { App.Uso.abrir(); } });
    if (App.movil && App.Push && App.Push.itemMenu) { var p = App.Push.itemMenu(); if (p) items.push(p); }
    if (App.movil) items.push({ pie: 'Lo demás, en la compu' });
    App.menu(ancla, items);
  }
  /* rutas que en el celular no se abren (pantallas de la compu): van a la Bandeja. Departamentos sí se abre (desde la
     ficha de un agente se llega ahí; es una lista que entra en el teléfono); contratar y el Creador, no */
  function deLaCompu(r) {
    if (r.sec === 'oficina') return true;
    if (r.sec === 'equipo' && ['contratar', 'creador'].indexOf(r.a) >= 0) return true;
    return false;
  }

  /* la última subsección que miraste de cada sección (Archivos › Biblioteca…). Trabajo no tiene: es una sola vista
     (trabajo.js) que recuerda sola si estabas en Agenda o en Todo */
  var ultimaSub = { bandeja: 'hoy', archivos: 'biblioteca' };
  /* el último agente con el que charlaste (se recuerda en este navegador); si ya no está, la secretaría o el primero */
  var CLAVE_AGENTE = 'oficina.equipo.ultimo';
  function ultimoAgente() {
    if (!App.E.oficina) return null;
    var id = null; try { id = localStorage.getItem(CLAVE_AGENTE); } catch (e) {}
    var a = (id && App.agente(id)) || (App.secretaria && App.secretaria()) || (App.E.oficina.agentes || [])[0];
    return a ? a.id : null;
  }
  /* el dock en la compu: Equipo abre la charla con el último agente (no el panel vacío); «Equipo» en la barra de la
     ventana sigue llevando a la lista (#/equipo), que con una charla abierta queda plegada */
  function rutaSeccion(id) {
    if (id === 'equipo' && !App.angosto()) { var u = ultimoAgente(); if (u) return '#/equipo/' + encodeURIComponent(u) + '/hilos'; }
    if (ultimaSub[id]) return '#/' + id + (App.angosto() ? '' : '/' + ultimaSub[id]);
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
    if (App.Oficina && App.Oficina.pausar) App.Oficina.pausar((sec !== 'oficina' && App.angosto()) || !!(App.pixel && !App.pixel.ver()));
    marcarDetalle();
    pintarLista();
  }
  /* el botón de la barra que corresponde a la sección: en Equipo, con la charla de la secretaría abierta, es «Hablar» */
  function botonDe(sec) {
    if (sec !== 'equipo') return sec;
    var r = leer();
    /* el hilo de un encargo (abierto desde Hablar) sigue siendo Hablar */
    var hilo = r.sec === 'equipo' && App.Agente && App.Agente.hiloAbierto && App.Agente.hiloAbierto(r.a);
    /* #/equipo/<secretaría>/hilos es ella como una persona más del equipo (sus hilos): eso es Equipo */
    return r.sec === 'hablar' || (r.sec === 'equipo' && esHablar(r.a) && r.b !== 'hilos') || (hilo && r.b !== 'hilos') ? 'hablar' : 'equipo';
  }
  var formaHablar = '';   // '' | 'hilos' | 'solo': lo que lleva la columna del medio en Hablar (hablarTresColumnas)
  function marcarBoton() {
    var boton = botonDe(seccion);
    Object.keys(dom.items || {}).forEach(function (k) {
      dom.items[k].classList.toggle('sel', k === boton);
      if (k === boton) dom.items[k].setAttribute('aria-current', 'page'); else dom.items[k].removeAttribute('aria-current');
    });
    /* celular: una sección que no está en la barra (Equipo, Archivos, Trabajo) marca «Más», que es por donde se entra */
    var cara = dom.sec && dom.sec.querySelector('.riel-sec-item');
    if (cara) cara.classList.toggle('sel', boton === 'hablar');
    if (App.dom && App.dom.app) App.dom.app.classList.toggle('en-hablar', boton === 'hablar');
    /* tres columnas: al pasar entre Hablar y Equipo (la misma sección) cambia lo que va en la columna del medio */
    var tres = hablarTresColumnas(), conHilos = tres && !!(App.Agente && App.Agente.hilosEnLista && App.Agente.hilosEnLista());
    var forma = tres ? (conHilos ? 'hilos' : 'solo') : '';
    if (App.dom && App.dom.app) {
      App.dom.app.classList.toggle('hablar-solo', forma === 'solo');
      if (forma !== formaHablar) { formaHablar = forma; pintarLista(); }
    }
    var mas = dom.riel && dom.riel.querySelector('.riel-mas');
    if (mas) mas.classList.toggle('sel', !!dom.items[boton] && dom.items[boton].classList.contains('riel-no-movil') && App.angosto());
  }
  function marcarDetalle() {
    marcarBoton();
    var m = App.modoDerecho ? App.modoDerecho() : null;
    App.dom.app.classList.toggle('con-detalle', seccion !== 'oficina' && !!m && m !== 'vacio');
    App.dom.app.setAttribute('data-ancho', anchoDe(seccion, m));
    acomodar();
  }
  /* La clase de la sección para el ancho de la ventana en la compu: «lectura» (Bandeja y Equipo) o «trabajo» (Archivos,
     Trabajo y el Creador). Hoy dock.css les da el mismo ancho a las dos (la ventana no salta al navegar); queda por si
     alguna vez hace falta distinguirlas. */
  function anchoDe(sec, modo) {
    return sec === 'archivos' || sec === 'trabajo' || modo === 'creador' ? 'trabajo' : 'lectura';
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
      var ven = App.dom.ventana, vista = ven.parentNode, enSec = seccion && seccion !== 'oficina' && !App.angosto();
      var lista = app.classList.contains('lista-ver');
      var flotaba = app.classList.contains('panel-flotante');
      app.classList.remove('lista-plegada', 'panel-flotante');   // se mide la ventana entera, pegada al riel
      var libre = vista.offsetWidth - (enSec ? ven.offsetWidth : 0);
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
      /* sin la oficina pixel la ventana es la app entera (dock.css): no flota; la lista se pliega solo con el archivo
         agrandado o si lo abierto quedaría más angosto que una charla */
      if (enSec && App.pixel && !App.pixel.ver()) {
        flota = false;
        var lc = ven.querySelector(':scope > .lista-col'), lw = lc ? lc.offsetWidth : 0;
        plegar = !!(der && der.hasAttribute('data-visor-grande')) || (app.classList.contains('con-detalle') && ven.offsetWidth - lw < 520);
      }
      app.classList.toggle('lista-plegada', plegar);
      app.classList.toggle('lista-ver', plegar && lista);
      app.classList.toggle('panel-flotante', flota);
      /* la barra de arriba siempre entera a la vista: pegada al riel no se corre; flotando, se corrige el corrimiento */
      if (App.ajustarVentana) requestAnimationFrame(function () { App.ajustarVentana(!flota); });
      /* la cámara centra en el hueco a la derecha de la ventana */
      if (App.Oficina && App.Oficina.margen) App.Oficina.margen(enSec ? ven.offsetLeft + ven.offsetWidth : 0);
    });
  }
  window.addEventListener('resize', function () { if (App.dom && App.dom.app) { if (seccion) marcarBoton(); acomodar(); } });

  /* El panel vacío de una sección (nada elegido todavía). Cierra lo que hubiera con su limpieza de siempre. */
  function vacio() {
    if (seccion === 'trabajo') { App.Trabajo.abrir(); return; }   // Trabajo no tiene lista ni panel vacío: es su vista
    if (seccion === 'hecho') { App.Entregables.archivo(); return; }   // Hecho tampoco: es su lista (entregables.js)
    if (seccion === 'bandeja') { if (App.modoDerecho() !== 'parte') App.Parte.abrir(); return; }   // la Bandeja tampoco: es su lista (parte.js)
    if (App.modoDerecho() && App.modoDerecho() !== 'vacio') App.cerrarDerecho(true);
    var der = App.dom.derecho;
    der.classList.remove('con-relacionado', 'lado-movil');
    der.classList.add('abierto'); der.setAttribute('data-modo', 'vacio');
    var txt = {
      equipo: ['personas', 'Tu equipo', 'Tocá a alguien, acá o en la oficina, para charlar. Al costado de la charla vas a ver sus otras charlas, sus tareas, sus archivos y sus notas.'],
      archivos: ['carpeta', 'Archivos de la oficina', 'La carpeta de la oficina, la biblioteca, todo lo que entregaron los agentes y lo que sabe la oficina.']
    }[seccion] || ['edificio', '', ''];
    if (seccion === 'equipo' && eqTab === 'reuniones') txt = ['reunion', 'Reuniones', 'Juntá a dos o más agentes a debatir un tema: cada uno aporta desde su rol y al final queda un acta.'];
    /* sin botón: el de la cabecera de la lista (Contratar agente / Nueva reunión) ya está a la vista */
    App.add(App.vaciar(der), App.vacio(txt[0], txt[1], txt[2]));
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
    /* lo mismo con el formulario de una tarea (#/trabajo/tareas/<id>/editar o /nueva) */
    var tp = App.Agente.tareaEnPanel ? App.Agente.tareaEnPanel() : {};
    if (m === 'tarea-editor' && App.Agente.tareaConCambios() && location.hash !== rutaDe('tarea-editor')) {
      var dest = location.hash;
      empujar(rutaDe('tarea-editor'));
      App.confirmar('Descartar los cambios', 'Tenés cambios sin guardar en esta tarea.', 'Descartar').then(function (si) {
        if (!si) return;
        App.Agente.descartarTarea();
        ir(dest);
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
      /* #/medicion: lo que abre la Live Update del modo medición (y su aviso al terminar); una hoja sobre la Bandeja */
      if (/^#\/medicion/.test(location.hash)) {
        empujar(App.movil ? '#/bandeja/hoy' : '#/oficina', true); r = leer();
        setTimeout(function () { if (App.Medicion) App.Medicion.abrir(); }, 0);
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
      /* sin la oficina pixel (App.pixel), la maqueta no se ve: su lugar lo toma Hablar */
      if (!App.movil && r.sec === 'oficina' && App.pixel && !App.pixel.ver()) { empujar('#/hablar', true); r = leer(); }
      /* #/hablar: la charla con la secretaría (Hablar). Sin secretaría, la lista de Equipo */
      if (r.sec === 'hablar') {
        var sh = App.secretaria && App.secretaria();
        /* #/hablar/hilo/<agente>/<sesión> (los avisos de «te respondió» y «te pregunta», la isla): con «Hablar en hilos»,
           Hablar con ese hilo abierto; si no, la charla de ese agente, como antes */
        var ph = (location.hash || '').replace(/^#\/?/, '').split('/').map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } });
        if (r.a === 'hilo' && ph[2]) {
          if (sh && App.Agente && App.Agente.hilosPrendidos && App.Agente.hilosPrendidos() && App.agente(ph[2])) {
            App.Agente.abrirHiloEnHablar(ph[2], ph[3] || '', volverDe(location.hash));
            empujar('#/equipo/' + encodeURIComponent(sh.id), true);
          } else empujar('#/equipo/' + encodeURIComponent(ph[2]) + (ph[3] ? '/' + encodeURIComponent(ph[3]) : ''), true);
        } else empujar(sh ? '#/equipo/' + encodeURIComponent(sh.id) + (r.a ? '/' + r.a : '') : '#/equipo', true);
        r = leer();
      }
      /* rutas viejas: «Entregas» vivía en Archivos; ahora es Hecho */
      if (r.sec === 'archivos' && r.a === 'entregables') { empujar('#/hecho' + (r.b ? '/' + r.b : ''), true); r = leer(); }
      /* rutas viejas: lo que esperaba tu revisión vivía en Archivos */
      if (r.sec === 'archivos' && r.a === 'revisar') { empujar('#/bandeja/revisar' + (r.b ? '/' + r.b : ''), true); r = leer(); }
      /* rutas viejas: Charlas ya no existe; las charlas y las reuniones viven en Equipo */
      if (r.sec === 'charlas') {
        empujar(r.a === 'nueva-reunion' ? '#/equipo/nueva-reunion' : r.a ? '#/equipo/' + encodeURIComponent(r.a) + (r.b ? '/' + r.b : '') : '#/equipo', true); r = leer();
      }
      /* rutas viejas: la agenda de Trabajo está ahora en la Bandeja y «Todo» es el inicio de Trabajo */
      if (r.sec === 'trabajo' && r.a === 'agenda') { empujar('#/bandeja/hoy', true); r = leer(); }
      if (r.sec === 'trabajo' && r.a === 'todo') { empujar('#/trabajo', true); r = leer(); }
      /* rutas viejas: Proyectos era una sección; ahora vive dentro de Trabajo */
      if (r.sec === 'proyectos') { empujar('#/trabajo/proyectos' + (r.a ? '/' + encodeURIComponent(r.a) : ''), true); r = leer(); }
      /* direcciones que no llevan a nada (escritas a mano, de una versión vieja, de un agente que ya no está): a la
         pantalla válida más cercana, sin aviso */
      var cerca = rutaCercana(r);
      if (cerca) { empujar(cerca, true); r = leer(); }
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
          try { localStorage.setItem(CLAVE_AGENTE, r.a); } catch (e) {}
          /* #/equipo/<id> es su charla; #/equipo/<id>/<sesión> una charla guardada; #/equipo/<id>/<pestaña> abre su
             ficha (perfil, permisos…): en la compu, al costado de la charla; en el celular, en lugar de la charla */
          var esPest = App.Agente.PESTANAS.indexOf(r.b) >= 0;
          /* #/equipo/<id>/hilos: la persona con la lista de sus hilos (el que tocás se abre al costado) */
          if (r.b === 'hilos') { if (!(enChat && App.Agente.actual() === r.a && App.Agente.vistaHilos())) App.Agente.abrirHilos(r.a); }
          else if (r.b && !esPest) { if (!(enChat && App.Agente.actual() === r.a && App.Agente.sesion(r.a) === r.b)) App.Agente.abrirSesion(r.a, r.b); }
          else if (esPest) { if (!(m === 'agente' && App.Agente.actual() === r.a && App.Agente.lado() === r.b)) App.Agente.abrir(r.a, r.b); }
          else if (!(enChat && App.Agente.actual() === r.a)) App.Agente.abrir(r.a, 'chat');
        } else vacio();
      } else if (r.sec === 'hecho') {
        ponerSeccion('hecho');
        var eh = m === 'entregables' && App.Entregables.donde() === 'archivos' ? App.Entregables.abierta() : undefined;
        if (r.a) { if (eh !== +r.a) App.Entregables.archivo(+r.a); }
        else if (eh !== null || traer === true) App.Entregables.archivo();
      } else if (r.sec === 'reuniones') {
        ponerSeccion('equipo', 'reuniones');
        if (r.a) { if (!(m === 'reunion' && App.Reunion.abierta() === r.a)) App.Reunion.ver(r.a); }
        else { empujar('#/equipo/reuniones', true); vacio(); }
      } else if (r.sec === 'archivos') {
        if (r.a === 'conocimiento') r.a = 'memoria';   // la dirección vieja de «Conocimiento» (ahora es «Memoria»)
        ponerSeccion('archivos', r.a);
        /* #/archivos/biblioteca/<slug>: la biblioteca con ese documento abierto (biblioteca.js lo abre en el mismo panel) */
        if (r.a === 'biblioteca') {
          if (r.b) { if (m !== 'biblioteca' || docRuta !== r.b || traer === true) { docRuta = r.b; App.Biblioteca.abrir(r.b); } }
          else if (m !== 'biblioteca' || docRuta) { docRuta = null; App.Biblioteca.abrir(); }
        }
        else if (r.a === 'memoria') { if (m !== 'conocimiento') App.Conocimiento.abrir(); }
        /* #/archivos/gente/<slug>: la ficha linda de una persona (gente.js); sin slug, la lista */
        else if (r.a === 'gente') { if (m !== 'gente' || App.Gente.abierta() !== (r.b || null) || traer === true) App.Gente.abrir(r.b || null); }
        else if (r.a === 'carpeta') { if (!(m === 'carpeta' && App.Carpeta.ruta() === (r.resto || ''))) App.Carpeta.abrir(r.resto || ''); }
        else vacio();
      } else if (r.sec === 'trabajo') {
        ponerSeccion('trabajo', r.a === 'flujos' || r.a === 'corridas' ? 'flujos' : null);
        if (r.a === 'proyectos' && r.b) {
          /* #/trabajo/proyectos/<slug>: un proyecto (la lista, #/trabajo/proyectos, va bajo los cuadros de Trabajo) */
          if (!(m === 'proyecto' && App.Proyectos.abierto() === r.b) || traer === true) App.Proyectos.ver(r.b);
        } else if (!r.a || (!r.b && (r.a === 'proyectos' || r.a === 'tareas' || r.a === 'flujos' || r.a === 'asuntos'))) {
          /* los cuatro cuadros, con «Necesitan algo» o la lista del cuadro elegido debajo */
          var vt = r.a || App.Trabajo.vista();
          if (m !== 'trabajo' || App.Trabajo.vista() !== vt || traer === true) App.Trabajo.abrir(vt);
        } else if (r.a === 'tareas') {
          /* una tarea: su ficha, su formulario o una nueva */
          if (r.b === 'nueva') { if (!(m === 'tarea-editor' && !tp.id)) App.Tareas.nueva(); }
          else if (r.resto.split('/')[1] === 'editar') { if (!(m === 'tarea-editor' && tp.id === r.b)) App.Agente.editarTareaId(r.b); }
          else if (!(m === 'tarea' && tp.id === r.b) || traer === true) App.Agente.verTarea(r.b);
        } else if (r.a === 'flujos' && r.b === 'ver') {
          var fv = r.resto.split('/')[1] || '';
          if (!(m === 'flujo' && App.Flujos.fichaAbierta() === fv) || traer === true) App.Flujos.ficha(fv);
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
      if (App.Agente.vistaHilos && App.Agente.vistaHilos()) return '#/equipo/' + encodeURIComponent(id || '') + '/hilos';
      return '#/equipo/' + encodeURIComponent(id || '') + (sid ? '/' + sid : '');
    }
    if (modo === 'reunion') return '#/reuniones/' + encodeURIComponent((App.Reunion.abierta && App.Reunion.abierta()) || '');
    if (modo === 'entregables') {
      var e = App.Entregables.abierta();
      return (App.Entregables.donde() === 'archivos' ? '#/hecho' : '#/bandeja/revisar') + (e ? '/' + e : '');
    }
    if (modo === 'permisos') return '#/bandeja/permisos';
    if (modo === 'parte') return '#/bandeja/hoy';
    if (modo === 'departamentos') return '#/equipo/departamentos';
    if (modo === 'contratar') return '#/equipo/contratar';
    if (modo === 'creador') return '#/equipo/creador';
    if (modo === 'reunion-nueva') return '#/equipo/nueva-reunion';
    if (modo === 'flujos-editor') { var fe = App.Flujos.editando && App.Flujos.editando(); return '#/trabajo/flujos/editar' + (fe ? '/' + encodeURIComponent(fe) : ''); }
    if (modo === 'tarea' || modo === 'tarea-editor') {
      var tq = App.Agente.tareaEnPanel(), base = '#/trabajo/tareas/';
      if (modo === 'tarea') return base + encodeURIComponent(tq.id || '');
      return tq.id ? base + encodeURIComponent(tq.id) + '/editar' : base + 'nueva';
    }
    if (modo === 'flujo') return '#/trabajo/flujos/ver/' + encodeURIComponent(App.Flujos.fichaAbierta() || '');
    if (modo === 'biblioteca') return '#/archivos/biblioteca';
    if (modo === 'conocimiento') return '#/archivos/memoria';
    if (modo === 'gente') return App.Gente.ruta();
    if (modo === 'carpeta') { var c = App.Carpeta.ruta(); return '#/archivos/carpeta' + (c ? '/' + c.split('/').map(encodeURIComponent).join('/') : ''); }
    if (modo === 'trabajo') return App.Trabajo.ruta();
    if (modo === 'proyectos' || modo === 'proyecto') return App.Proyectos.ruta();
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
    if (seccion === 'hecho') { if (!aplicando) empujar('#/hecho', true); App.Entregables.archivo(); return; }   // cerrar una entrega vuelve a la lista de Hecho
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
  /* Sin la oficina pixel (tres columnas, dock.css), Hablar no muestra a las personas de Equipo al medio: con «Hablar en
     hilos», la columna del medio son los hilos (agente.js pintarHilosLista); sin hilos, Hablar no tiene columna del medio
     (.hablar-solo) y la charla va a lo ancho */
  function hablarTresColumnas() {
    return !App.movil && !App.angosto() && !!(App.pixel && !App.pixel.ver()) && seccion === 'equipo' && botonDe(seccion) === 'hablar';
  }
  function pintarLista() {
    var col = lista(); if (!col) return;
    if (hablarTresColumnas()) {
      if (App.Agente && App.Agente.hilosEnLista && App.Agente.hilosEnLista()) App.Agente.pintarHilosLista(col); else App.vaciar(col);
      return;
    }
    if (seccion === 'bandeja') pintarBandeja(col);
    else if (seccion === 'equipo') pintarEquipo(col);
    else if (seccion === 'archivos') pintarArchivos(col);
    else if (seccion === 'trabajo') pintarTrabajo(col);
    else App.vaciar(col);
  }
  /* La cabecera de una lista (Equipo, Archivos): la misma pieza que la de un panel (App.cabPanel), con el nombre de la
     sección y su botón «+» (sin marca: en la columna angosta no entra con el botón). Es el primer nivel: sin «‹ Volver»
     ni × (sinVolver). */
  function cabecera(titulo, acciones) {
    return App.cabPanel({ titulo: titulo, acciones: acciones, clase: 'lista-cab-panel', sinVolver: true });
  }
  /* una acción de la lista única de «Nuevo…» (app.js App.accionesNuevo), por su id */
  function accionNueva(id) { return (App.accionesNuevo ? App.accionesNuevo() : []).filter(function (a) { return a.id === id; })[0] || null; }
  /* una fila de la lista de la sección (lleva a una pantalla): la fila única, con `.sel` si es la abierta */
  function filaLista_(op, elegida) {
    var f = App.fila(op);
    if (elegida) { f.classList.add('sel'); f.setAttribute('aria-current', 'page'); }
    return f;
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
  var pidiendoSesiones = null;   // un pedido en curso sirve para todos los que lo piden a la vez
  function cargarSesiones() {
    if (pidiendoSesiones) return pidiendoSesiones;
    pidiendoSesiones = api().get('/api/sesiones').then(function (r) {
      sesiones = conPendientes(r.sesiones || []);
      pintarUltimos();
      return sesiones;
    }).catch(function () { sesiones = sesiones || conPendientes([]); }).then(function (x) { pidiendoSesiones = null; return x; });
    return pidiendoSesiones;
  }
  /* Charlas, como Mensajes: debajo del nombre de cada persona va lo último que se dijeron y cuándo (en lugar del rol, que
     se ve al abrir su charla), y «Te pregunta» si tiene una pregunta abierta para vos. El punto de «sin leer» es el aviso
     de que respondió (avisos.js lo marca con .con-aviso). */
  var preguntan = {};
  var esperanEn = {};   // sesión -> true si tiene algo que espera a la persona (para la lista de charlas)
  var esperas = {};     // sesión -> {cosas: [{t}|{a}|{c}], desde (s)}: lo que espera ahí, como lo arma tarjetas.js
  function pintarUltimos() {
    var eq = App.dom && App.dom.equipo; if (!eq || !sesiones) return;
    var ultima = {};
    sesiones.forEach(function (s) { if (!ultima[s.agente] || s.ts > ultima[s.agente].ts) ultima[s.agente] = s; });
    eq.querySelectorAll('.persona[data-id]').forEach(function (el) {
      var id = el.getAttribute('data-id'), a = App.agente(id), s = ultima[id];
      var rol = el.querySelector('.persona-rol');
      if (!a || !rol) return;
      var txt = s ? ((s.de === 'u' ? 'Vos: ' : '') + titulo({ titulo: s.ultimo || s.titulo })) : (a.rol || '');
      el.dataset.sub = txt;   // lo que dice cuando no trabaja (actividad.js lo pone de vuelta al terminar)
      if (!rol.classList.contains('persona-paso') && rol.textContent !== txt) rol.textContent = txt;
      rol.title = a.rol || '';
      el.classList.toggle('con-charla', !!s);
      el.dataset.hora = s && s.ts ? App.hace(s.ts) : '';
      ladoPersona(el);
    });
  }
  /* Lo de la derecha de cada persona en la lista (una sola cosa): «Te pregunta» si tiene una pregunta abierta para vos,
     «Trabajando» mientras trabaja, «En reunión», o hace cuánto fue lo último que se dijeron (con el punto de «sin leer»
     si te respondió y no lo viste: avisos.js pone .con-aviso). Lo llaman esta lista, app.js marcarEstados y avisos.js. */
  function ladoPersona(el) {
    var id = el.getAttribute('data-id'), lado = el.querySelector('.persona-lado');
    if (!lado || !id) return;
    var trabaja = !!(App.E.ocupados || {})[id] || !!(App.E.actividad || {})[id], reunida = el.classList.contains('reunida');
    var nuevo = el.classList.contains('con-aviso'), hora = el.dataset.hora || '';
    var clave = preguntan[id] ? 'p' : trabaja ? 't' : reunida ? 'r' : 'h' + hora + (nuevo ? '!' : '');
    if (lado.getAttribute('data-clave') === clave) return;
    lado.setAttribute('data-clave', clave);
    App.add(App.vaciar(lado), preguntan[id] ? App.estado('te_espera', { texto: 'Te pregunta' }) : trabaja ? App.estado('trabajando') : reunida ? App.estado('En reunión')
      : nuevo ? h('span.punto-nuevo', { title: 'Te respondió' }) : null);
    /* la hora va abajo, al lado de lo último que se dijeron (arriba está el rol); mientras trabaja, el paso ya dice cuánto lleva */
    var hh = el.querySelector('.persona-linea > .persona-hora');
    if (hh) hh.textContent = trabaja ? '' : hora.replace(/^hace /, '');
  }
  /* la charla abierta sabe al momento si algo espera a la persona (agente.js): la lista no espera a recargar */
  function marcarEspera(sid, si) {
    if (!sid || !!esperanEn[sid] === !!si) return;
    if (si) esperanEn[sid] = true; else delete esperanEn[sid];
    if (App.Agente && App.Agente.repintarLado) App.Agente.repintarLado('charlas');
  }
  /* la lista del equipo se pinta varias veces por navegación: un pedido en curso (o de hace menos de 2 s) sirve para todas */
  var preguntando = null, preguntadoEn = 0;
  function cargarPreguntas() {
    if (preguntando) return preguntando;
    if (Date.now() - preguntadoEn < 2000) return Promise.resolve();
    preguntadoEn = Date.now();
    preguntando = api().get('/api/charlas/pendientes').then(function (r) {
      preguntan = {}; esperanEn = {}; esperas = {};
      /* Hablar en hilos (agente.js): lo que espera en cada charla, para el rojo «Te espera» y sus botones */
      var poner = function (sid, x, cuando) {
        if (!sid) return;
        var e = esperas[sid] || (esperas[sid] = { cosas: [], desde: 0 });
        e.cosas.push(x);
        var t = cuando ? Date.parse(cuando) / 1000 : 0;
        if (t && (!e.desde || t < e.desde)) e.desde = t;
      };
      /* «Ahora no» (pospuesta): hasta mañana no se marca en ningún lado; Pendiente lo deja en «Para mañana» */
      (r.tarjetas || []).forEach(function (t) { if (t.pospuesta) return; if (t.tipo === 'pregunta' && t.agente) preguntan[t.agente] = true; if (t.session) esperanEn[t.session] = true; poner(t.session, { t: t }, t.creado); });
      (r.acciones || []).forEach(function (x) { if (x.pospuesta) return; if (x.sid) esperanEn[x.sid] = true; poner(x.sid, { a: x }, x.creada); });
      (r.cambios || []).forEach(function (g) { if (g.session) esperanEn[g.session] = true; poner(g.session, { c: g.tarjetas || [] }, null); });
      pintarUltimos();
      if (App.Agente && App.Agente.repintarLado) App.Agente.repintarLado('charlas');
      if (App.Agente && App.Agente.alCambiarNuevos) App.Agente.alCambiarNuevos();
    }).catch(function () {}).then(function () { preguntando = null; preguntadoEn = Date.now(); });
    return preguntando;
  }
  /* mandaste un mensaje: si es la primera de esa charla, va a la lista ya (con tu mensaje de título) */
  /* `tit`: el título que le puso el modelo al tema nuevo (agente.js), si lo tiene; si no, lo primero que se dijo */
  function anotarCharla(agente, sid, texto, tit) {
    if (!sid || (sesiones || []).some(function (s) { return s.session === sid; })) return;
    var t = (texto || '').replace(/\s+/g, ' ').trim();
    var s = { session: sid, agente: agente, titulo: tit || t, ultimo: t, de: 'u', ts: Date.now() / 1000, n: 1 };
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
  function grupoCharla(ts) {
    var d = new Date(ts * 1000), hoy = new Date();
    var dias = Math.round((new Date(hoy.toDateString()) - new Date(d.toDateString())) / 86400000);
    return dias <= 0 ? 'Hoy' : dias === 1 ? 'Ayer' : dias < 7 ? 'Esta semana' : 'Antes';
  }
  /* una charla en la lista (bocetos/barrido-charla.html, 1): la fila única, sin marca; abajo hace cuánto (y en «Ver
     todas», lo último que se dijeron); a la derecha el estado si lo tiene («Te espera», «Trabajando») */
  function abrirCharla(id, s) { return function () { App.Agente.elegirCharla('#/equipo/' + encodeURIComponent(id) + '/' + s.session); }; }
  function filaLista(id, s, activa, conResumen) {
    var a = App.agente(id), pt = partesTitulo(s);
    var ult = App.Adjuntos && App.Adjuntos.separar ? App.Adjuntos.separar(s.ultimo || '').texto : s.ultimo;
    var resumen = (s.de === 'u' ? 'Vos: ' : (a ? a.nombre + ': ' : '')) + String(ult || '').replace(/[*#`|>]/g, '').replace(/\s+/g, ' ').trim();
    var trabajando = activa && App.Agente.ocupado && App.Agente.ocupado(id);
    var sub = [s.ts ? App.hace(s.ts) : null, conResumen && ult ? resumen : null].filter(Boolean).join(' · ');
    return filaLista_({ titulo: [pt.voz && App.Grabadora ? App.Grabadora.icono() : null, pt.texto], sub: sub || null, title: (pt.voz ? 'Nota de voz: ' : '') + pt.texto,
      estado: esperanEn[s.session] ? App.estado('te_espera') : trabajando ? App.estado('trabajando')
        : sinLeer(id, s.session) ? h('span.punto-nuevo', { title: 'Te respondió' }) : null,
      flecha: false, alTocar: abrirCharla(id, s), clase: 'charla' + (sinLeer(id, s.session) ? ' sin-leer' : '') }, activa);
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
  /* una charla de tarea: lo que respondió de título, el reloj de marca (la del flujo si es un paso de flujo), abajo el
     nombre de la tarea (o «corrida · paso») y hace cuánto; a la derecha si falló, espera tu permiso o está trabajando */
  var ESTADO_CORRIDA = { error: 'fallo', esperando_permiso: 'te_espera', corriendo: 'trabajando' };
  function filaDeTarea(id, s, activa) {
    var res = String(s.titulo || '').replace(/[*#`|>]/g, '').replace(/\s+/g, ' ').trim() || '(sin respuesta)';
    return filaLista_({ marca: s.tarea.tipo === 'flujo' ? 'flujo' : 'reloj', cmp: false, titulo: res, sub: s.tarea.nombre + (s.ts ? ' · ' + App.hace(s.ts) : ''), title: s.tarea.nombre + ': ' + res,
      estado: ESTADO_CORRIDA[s.estado] ? App.estado(ESTADO_CORRIDA[s.estado]) : null, flecha: false, alTocar: abrirCharla(id, s), clase: 'charla' }, activa);
  }
  function elegirAgente(ancla, alElegir, titulo) {
    var items = [{ titulo: titulo || 'Nueva charla con' }];
    (App.E.oficina.agentes || []).forEach(function (a) { items.push({ texto: a.nombre, retrato: a, accion: function () { alElegir(a.id); } }); });
    if (items.length === 1) { if (App.movil) App.aviso('Todavía no hay nadie: contratá agentes desde la compu.'); else ir('#/equipo/contratar'); return; }
    App.menu(ancla, items);
  }
  function nuevaCharla(id) { App.Agente.nueva(id); }

  /* --- Reuniones: la lista de siempre, a la izquierda --- */
  function cargarReuniones() {
    return api().get('/api/reuniones').then(function (r) { reuniones = r.reuniones || []; if (seccion === 'equipo' && eqTab === 'reuniones') pintarLista(); }).catch(function () { reuniones = reuniones || []; });
  }
  /* Pestaña «Reuniones» de Equipo: las que están en curso y las terminadas, con la fila única. La búsqueda las filtra. */
  function listaReuniones(q) {
    var caja = h('div.lista-bloques');
    var abierta = App.modoDerecho() === 'reunion' ? App.Reunion.abierta() : null;
    if (reuniones && abierta && !reuniones.some(function (x) { return x.id === abierta; })) cargarReuniones();   // recién creada
    if (!reuniones) { cargarReuniones(); caja.appendChild(App.cargando('Trayendo las reuniones…')); return caja; }
    var rs = reuniones.filter(function (x) { return !q || ((x.titulo || '') + ' ' + (x.tema || '') + ' ' + nombresDe(x).join(' ')).toLowerCase().indexOf(q) >= 0; });
    var vivas = rs.filter(function (x) { return x.estado !== 'cerrada'; });
    var cerradas = rs.filter(function (x) { return x.estado === 'cerrada'; });
    /* a la derecha, el estado de las que siguen («Trabajando», o «Te espera» si esperan que entres); las terminadas, la flecha */
    function fila(x) {
      var viva = x.estado !== 'cerrada';
      return filaLista_({ marca: 'reunion', titulo: x.titulo || x.tema, sub: nombresDe(x).join(', ') + (viva ? '' : ' · ' + App.hace(x.creada)),
        estado: viva ? App.estado(x.estado === 'en_curso' ? 'trabajando' : 'te_espera') : null,
        alTocar: function () { ir('#/reuniones/' + encodeURIComponent(x.id)); } }, abierta === x.id);
    }
    if (vivas.length) caja.appendChild(App.seccion('En curso', App.caja(vivas.map(fila)), { cuenta: String(vivas.length) }));
    if (cerradas.length) caja.appendChild(App.seccion('Terminadas', App.caja(cerradas.map(fila)), { cuenta: String(cerradas.length) }));
    if (!rs.length) caja.appendChild(q ? App.vacio('buscar', 'Nada con «' + q + '»') : App.vacio('reunion', 'Todavía no hubo reuniones', 'Juntá a dos o más agentes a debatir un tema: al final queda un acta.'));
    return caja;
  }
  function nombresDe(x) { return (x.agentes || []).map(function (id) { var a = App.agente(id); return a ? a.nombre : id; }); }
  /* el «+ Nuevo» de Equipo (el mismo en la compu y el celular, en las dos pestañas): una charla nueva con alguien, una
     reunión y, en la compu, contratar (los nombres, de App.accionesNuevo) */
  function menuNueva(ancla) {
    var ags = App.E.oficina.agentes || [], reu = accionNueva('reunion');
    /* sin nadie todavía: contratar, que es de la compu (en la app del celular, solo se avisa) */
    if (!ags.length) {
      if (App.movil) { App.aviso('Todavía no hay nadie: contratá agentes desde la compu.'); return; }
      var c = accionNueva('contratar'); App.menu(ancla, [{ texto: c ? c.texto : 'Contratar agente', icono: 'personas', accion: function () { ir('#/equipo/contratar'); } }]); return;
    }
    var items = [{ titulo: 'Nueva charla con' }];
    ags.forEach(function (a) { items.push({ texto: a.nombre, retrato: a, accion: function () { nuevaCharla(a.id); } }); });
    if (reu) items.push('-', { texto: reu.texto, icono: reu.icono, accion: function () { reu.accion(ancla); } });
    var con = App.movil ? null : accionNueva('contratar');
    if (con) items.push({ texto: con.texto, icono: con.icono || 'personas', accion: function () { ir('#/equipo/contratar'); } });
    App.menu(ancla, items);
  }

  /* --- Bandeja: no tiene columna de lista (la esconde el CSS); es una sola lista con todo lo que tenés que revisar
     (parte.js). --- */
  function pintarBandeja(col) { App.vaciar(col); }

  /* --- Equipo: como un chat. Pestaña «Personas» (vos, los agentes por departamento y los departamentos: tocar a alguien
     abre su charla) y pestaña «Reuniones». Separadas para que con mucha gente las reuniones no queden al fondo. --- */
  var buscarEq = '';
  /* «Todas · Sin leer»: con «Sin leer» quedan solo las charlas que te respondieron y no viste, por departamento (app.js
     ordenarEquipo pone el número; estilo.css .solo-sin-leer esconde el resto) */
  var soloSinLeer = false;
  function filtroSinLeer() {
    var todas, sin;
    function poner(v) {
      soloSinLeer = v;
      if (App.dom.equipo) App.dom.equipo.classList.toggle('solo-sin-leer', v);
      todas.classList.toggle('sel', !v); todas.setAttribute('aria-pressed', String(!v));
      sin.classList.toggle('sel', v); sin.setAttribute('aria-pressed', String(v));
    }
    todas = h('button.eq-chip', { type: 'button', onclick: function () { poner(false); } }, 'Todas');
    sin = h('button.eq-chip', { type: 'button', onclick: function () { poner(true); } }, 'Sin leer', h('span.sin-leer-n'));
    var el = h('div.eq-filtro', { role: 'group', 'aria-label': 'Qué charlas' }, todas, sin);
    poner(soloSinLeer);
    return el;
  }
  function pintarEquipo(col) {
    var vivas = (reuniones || []).filter(function (x) { return x.estado !== 'cerrada'; }).length;
    if (!reuniones) cargarReuniones();
    var nAg = (App.E.oficina.agentes || []).length, nReu = (reuniones || []).length;
    var pestanas = App.elegir({ forma: 'segmento', ancho: true, etiqueta: 'Personas o reuniones', valor: eqTab, opciones: [
      { valor: 'personas', titulo: ['Personas ', h('span.seg-cuenta', String(nAg))] },
      { valor: 'reuniones', titulo: ['Reuniones ', vivas ? h('span.seg-cuenta.vivas', { title: App.plural(vivas, 'en curso', 'en curso') }, String(vivas)) : h('span.seg-cuenta', nReu ? String(nReu) : '')] }],
      alCambiar: function (v) {
        eqTab = v; buscarEq = '';
        if (seccion === 'equipo' && (!App.modoDerecho() || App.modoDerecho() === 'vacio')) vacio();
        pintarLista();
      } });
    var inp = h('input.campo', { placeholder: 'Buscar', value: buscarEq, 'aria-label': 'Buscar' });
    var cuerpo = h('div.lista-cuerpo');
    function llenar() {
      var q = buscarEq.trim().toLowerCase();
      App.vaciar(cuerpo);
      if (eqTab === 'reuniones') { cuerpo.appendChild(listaReuniones(q)); return; }
      var nDeps = (App.E.oficina.departamentos || []).length;
      var dep = accionNueva('departamento');
      var oficina = App.movil ? null : App.seccion('La oficina', App.caja(filaLista_({ marca: 'capas', titulo: 'Departamentos', sub: App.plural(nDeps, 'departamento', 'departamentos'),
        alTocar: function () { ir('#/equipo/departamentos'); } }, sub === 'departamentos')),
        { accion: dep ? h('button.btn.fantasma.icono.chico', { type: 'button', title: dep.texto, 'aria-label': dep.texto, onclick: function (ev) { dep.accion(ev.currentTarget); } }, App.icono('mas')) : null });
      App.add(cuerpo, App.dom.equipo, oficina);
      /* filtrar a la gente sin rearmar la lista (las filas las pinta app.js); un grupo sin nadie a la vista se esconde */
      App.dom.equipo.querySelectorAll('.persona[data-id]').forEach(function (el) {
        var a = App.agente(el.getAttribute('data-id'));
        el.classList.toggle('oculto', !!q && !!a && (a.nombre + ' ' + (a.rol || '')).toLowerCase().indexOf(q) < 0);
      });
      App.dom.equipo.querySelectorAll(':scope > .seccion-ui').forEach(function (g) {
        g.classList.toggle('oculto', !!q && !g.querySelector('.persona:not(.oculto)'));
      });
    }
    inp.addEventListener('input', function () { buscarEq = inp.value; llenar(); });
    llenar();
    /* el «+ Nuevo»: el mismo botón y el mismo menú en la compu y en el celular, en Personas y en Reuniones */
    var nuevo = h('button.btn.chico', { type: 'button', title: 'Nueva charla, reunión o agente', onclick: function (ev) { menuNueva(ev.currentTarget); } },
      App.icono('mas'), h('span.btn-txt', 'Nuevo'));
    App.add(App.vaciar(col), cabecera('Equipo', nuevo ? [nuevo] : null),
      h('div.lista-arriba', pestanas, h('div.lista-buscar', App.icono('buscar'), inp), eqTab === 'personas' ? filtroSinLeer() : null), cuerpo);
    if (App.dom.equipo && eqTab !== 'personas') App.dom.equipo.classList.remove('solo-sin-leer');
    if (App.ordenarEquipo) App.ordenarEquipo();
    if (App.Yo && App.Yo.refrescar) App.Yo.refrescar();
    if (App.marcarEstados) App.marcarEstados();
    if (sesiones) pintarUltimos(); else cargarSesiones();
    cargarPreguntas();
  }
  /* Departamentos como pantalla (la misma sección de Ajustes): al guardar se vuelve a pintar */
  function abrirDepartamentos() {
    App.Departamentos.abrir(function (op) {
      var hj = App.hojaEnPanel({ titulo: op.titulo || 'Departamentos', icono: 'capas' }, 'departamentos');
      hj.enVentana = true;
      var barra = App.acciones(); hj.pie.appendChild(barra); hj.pie = barra;   // los botones van en el pie de siempre, no estirados
      hj.cerrar = function () { if (App.modoDerecho() === 'departamentos') abrirDepartamentos(); };
      return hj;
    });
  }

  /* --- Archivos: la memoria (lo que sabe la oficina), la biblioteca (los documentos; a la derecha, si está leyendo alguno),
     todo lo que entregaron los agentes y la carpeta. Lo que espera una decisión no se avisa acá: va en la Bandeja --- */
  function pintarArchivos(col) {
    var d = App.dom;
    function fila(icono, texto, s, ruta, insignia) {
      return filaLista_({ marca: icono, titulo: texto, estado: insignia || null, flecha: true, alTocar: function () { ir(ruta); } }, sub === s);
    }
    App.add(App.vaciar(col), cabecera('Archivos'), h('div.lista-cuerpo', h('div.lista-bloques', App.caja([
      fila('bombilla', 'Memoria', 'memoria', '#/archivos/memoria'),
      fila('libro', 'Biblioteca', 'biblioteca', '#/archivos/biblioteca', d.navBib),
      fila('personas', 'Gente', 'gente', '#/archivos/gente'),
      fila('carpeta', 'Carpeta de la oficina', 'carpeta', '#/archivos/carpeta')]))));
  }

  /* --- Trabajo: no tiene columna de lista (la esconde el CSS); tareas y flujos van juntos en su vista (trabajo.js) --- */
  function pintarTrabajo(col) { App.vaciar(col); }

  /* --- «Detalles»: la columna a la derecha de la charla (en la compu). Sus charlas arriba de todo, y sus tareas,
     archivos y asuntos en seguimiento: de cada cosa se ven las primeras y «Ver todas» abre la lista completa en esa misma columna
     (App.Agente.verLado), así la columna mide lo mismo con 3 cosas o con 300. --- */
  var MAX_LADO = 3;
  /* al abrir la charla de alguien: sus últimas charlas se traen por detrás (agente.js), aunque los Detalles estén cerrados */
  function precargarCharlas(id) {
    (sesiones ? Promise.resolve() : cargarSesiones()).then(function () {
      var ss = historialDe(id).slice(0, MAX_LADO + 2).map(function (s) { return s.session; });
      if (ss.length) setTimeout(function () { if (App.Agente.precargar) App.Agente.precargar(id, ss); }, 600);
    });
  }
  var ladoCharlas = null;   // {id, caja, fn}: la sección Charlas de los Detalles abiertos, para repintar solo esa
  /* cambió la lista de charlas: si los Detalles de ese agente están a la vista, se repinta solo su sección Charlas (sin
     rearmar la columna, que volvería a pedir tareas, archivos y seguimiento). Devuelve si pudo */
  function repintarCharlas(id) {
    if (!ladoCharlas || ladoCharlas.id !== id || !ladoCharlas.caja.isConnected) return false;
    ladoCharlas.fn();
    return true;
  }
  var ladoCache = {};   // agente -> { tareas|archivos|seguimiento: { lista, js } }: lo último que se trajo para Detalles
  function charlasDe(id) { return (sesiones || []).filter(function (s) { return s.agente === id; }); }
  /* la charla con más movimiento reciente con `id` ({sid, t en ms}), o null: agente.js charlaConNovedad */
  function ultimaCharla(id) {
    var u = null;
    charlasDe(id).forEach(function (s) { if (s.ts && (!u || s.ts > u.ts)) u = s; });
    return u ? { sid: u.session, t: u.ts * 1000 } : null;
  }
  /* ¿es la charla que te respondió y todavía no viste? (el punto azul, como en la fila de la persona) */
  function sinLeer(id, sid) {
    var nl = App.Avisos && App.Avisos.charlaSinLeer ? App.Avisos.charlaSinLeer(id) : null;
    return !!(nl && nl.sid === sid);
  }
  /* el histórico con alguien: sus charlas con vos y las conversaciones de sus tareas y flujos, la más reciente primero */
  function historialDe(id) {
    return charlasDe(id).concat(sesTareas[id] || []).sort(function (x, y) { return (y.ts || 0) - (x.ts || 0); });
  }
  function filaCharla(id, s, activa) { return filaLista(id, s, activa, false); }
  function relacionado(id) {
    var a = App.agente(id);
    var caja = h('div.lat-cuerpo');
    if (!a) return caja;
    /* cada cosa: su título con la cantidad y su «+», las primeras en una caja con la fila única, y debajo «Ver todas».
       Tareas, Archivos y En seguimiento nacen escondidas y aparecen solo si hay algo (sin bloques vacíos:
       bocetos/charla-agente-descargada.html, A) */
    function seccion_(titulo_, cuenta, mas, cuerpo, ver) {
      var sec = App.seccion(titulo_, [cuerpo, ver || null], { accion: mas || null });
      sec.querySelector('.seccion-tit').appendChild(h('span.cuenta.lat-cuenta', cuenta));
      return sec;
    }
    function verTodas(cual, n, texto) { return n > MAX_LADO ? h('button.enlace.lat-ver', { type: 'button', onclick: function () { App.Agente.verLado(cual); } }, (texto || 'Ver todas') + ' (' + n + ')') : null; }
    function cuenta() { return ''; }
    function vacioLado(texto) { return h('p.ayuda.lat-ayuda', texto); }
    function mostrar(sec, si) { sec.classList.toggle('oculto', !si); }
    /* «nuevo» de cada sección: el mismo botón chico, con su texto */
    var botonMas = function (texto, titulo_, accion) { return h('button.btn.chico', { type: 'button', title: titulo_, onclick: accion }, App.icono('mas'), texto); };
    function contar(sec, n) { var c = sec.querySelector('.lat-cuenta'); if (c) c.textContent = n == null ? '' : String(n); }

    /* charlas: el histórico entero, las tuyas y las de sus tareas y flujos mezcladas por fecha (las de corridas con el
       reloj o el flujo de marca); las primeras, y «Ver todas» abre la lista completa con el filtro */
    var charlas = h('div'), charlasVer = h('div.lat-vers'), secCh;
    function pintarCharlas_() {
      App.vaciar(charlas); App.vaciar(charlasVer);
      var actualSid = App.Agente.sesion(id), ss = historialDe(id), filas = [];
      if (sesiones) contar(secCh, ss.length);
      var actual = ss.filter(function (s) { return s.session === actualSid; })[0];
      var vis = ss.slice(0, MAX_LADO + 1);
      if (actual && vis.indexOf(actual) < 0) vis.push(actual);
      vis.forEach(function (s) { filas.push(s.tarea ? filaDeTarea(id, s, s === actual) : filaCharla(id, s, s === actual)); });
      if (filas.length) charlas.appendChild(App.caja(filas));
      else charlas.appendChild(sesiones ? vacioLado('Todavía no charlaron.') : App.esqueleto(3, 'Trayendo las charlas…'));
      /* las que se ven, por detrás: al tocarlas ya están (después de lo que pide la charla abierta) */
      var aPre = vis.map(function (s) { return s.session; });
      setTimeout(function () { if (App.Agente.precargar) App.Agente.precargar(id, aPre); }, 600);
      if (ss.length > MAX_LADO + 1) charlasVer.appendChild(h('button.enlace.lat-ver', { type: 'button', onclick: function () { filtroCharlas = { id: id, f: 'todas' }; App.Agente.verLado('charlas'); } }, 'Ver todas (' + ss.length + ')'));
    }
    /* sin «Nueva charla» acá: está el «+» de la cabecera de la charla */
    secCh = seccion_('Charlas', cuenta(), null, charlas, charlasVer);
    caja.appendChild(secCh);
    ladoCharlas = { id: id, caja: caja, fn: pintarCharlas_ };
    if (sesiones) pintarCharlas_(); else cargarSesiones().then(pintarCharlas_);
    var antesN = sesTareas[id] ? sesTareas[id].length : -1;
    cargarDeTareas(id).then(function (l) { if (charlas.isConnected && l.length !== antesN) pintarCharlas_(); });

    /* carpetas de trabajo: dónde trabaja además de la oficina (solo si tiene alguna); llevan a Ajustes */
    var trabajo = ((App.E.oficina && App.E.oficina.carpetasTrabajo) || []).filter(function (c) {
      var al = c.alcance;
      return !al || al === 'oficina' || (al.agentes && al.agentes.indexOf(id) >= 0) || (al.departamentos && al.departamentos.indexOf(a.departamento) >= 0);
    });
    if (trabajo.length) {
      var aAjustes = function () { App.Ajustes.abrir('trabajo'); };
      var secT = seccion_('Trabaja en', cuenta(), null, App.caja(trabajo.map(function (c) {
        return App.fila({ marca: 'carpeta', titulo: App.humano.carpeta(c.ruta), sub: 'Lee y escribe ahí', title: c.ruta + ' · cambiar en Ajustes', alTocar: aAjustes });
      })));
      contar(secT, trabajo.length);
      caja.appendChild(secT);
    }

    /* tareas, archivos y en seguimiento: lo último que se trajo de cada agente se pinta al instante (al abrir otra charla
       la columna se rearma entera y no tiene que volver a «cargando»); igual se pide de nuevo, y la sección se repinta
       solo si algo cambió */
    var guardado = ladoCache[id] || (ladoCache[id] = {});
    function alDia(clave, cont, traer, pintar) {
      var previo = guardado[clave];
      if (previo) pintar(previo.lista); else cont.appendChild(App.esqueleto(3));
      traer().then(function (lista) {
        var js = JSON.stringify(lista);
        if (previo && previo.js === js) return;
        guardado[clave] = { lista: lista, js: js };
        if (cont.isConnected || !previo) pintar(lista);
      }).catch(function () { if (!previo) App.vaciar(cont); });
    }

    /* tareas programadas */
    var tareas = h('div'), tareasVer = h('div.lat-vers');
    var secTa = seccion_('Tareas', cuenta(), botonMas('Nueva tarea', 'Nueva tarea para ' + a.nombre, function () { App.Agente.nuevaTarea(id, {}); }), tareas, tareasVer);
    mostrar(secTa, false);
    caja.appendChild(secTa);
    alDia('tareas', tareas, function () {
      return api().get('/api/tareas').then(function (r) {
        var ts = (r.tareas || []).filter(function (t) { return t.agente === id; });
        ts.sort(function (x, y) { return (y.activa !== false) - (x.activa !== false); });
        return ts;
      });
    }, function (ts) {
      App.vaciar(tareas); App.vaciar(tareasVer);
      contar(secTa, ts.length);
      mostrar(secTa, ts.length > 0);
      if (!ts.length) return;
      tareas.appendChild(App.caja(ts.slice(0, MAX_LADO).map(function (t) {
        return App.fila({ marca: 'reloj', titulo: t.nombre, sub: t.unica ? 'Una vez' : 'Programada',
          estado: t.corriendo ? App.estado('trabajando') : t.activa === false ? App.estado('en_pausa') : null, flecha: false,
          alTocar: function () { if (t.corriendo) App.Agente.verCorriendo(t.id); else App.Agente.verTarea(t.id); } });
      })));
      var v = verTodas('tareas', ts.length); if (v) tareasVer.appendChild(v);
    });

    /* archivos que guardó */
    var archivos = h('div'), archivosVer = h('div.lat-vers');
    var secAr = seccion_('Archivos', cuenta(), null, archivos, archivosVer);
    mostrar(secAr, false);
    caja.appendChild(secAr);
    alDia('archivos', archivos, function () {
      return api().get('/api/biblioteca/entregables', { agente: id }).then(function (r) { return r.entregables || []; });
    }, function (es) {
      App.vaciar(archivos); App.vaciar(archivosVer);
      contar(secAr, es.length);
      mostrar(secAr, es.length > 0);
      if (!es.length) return;
      archivos.appendChild(App.caja(es.slice(0, MAX_LADO).map(function (x) {
        return App.fila({ marca: 'parte', titulo: x.nombre, sub: App.tam(x.tam || 0), flecha: false, mas: App.menuEntregable(id, x),
          alTocar: function () { api().get('/api/biblioteca/entregable', { agente: id, ruta: x.ruta }).then(App.abrirContenido).catch(App.fallo); } });
      })));
      var v = verTodas('archivos', es.length, 'Ver todos'); if (v) archivosVer.appendChild(v);
    });

    /* en seguimiento: sus asuntos abiertos, lo trabado primero (memoria-agente.js); «Ver todo» abre su Memoria */
    var seg = h('div'), segVer = h('div.lat-vers');
    var secSeg = seccion_('En seguimiento', cuenta(), null, seg, segVer);
    mostrar(secSeg, false);
    caja.appendChild(secSeg);
    if (App.MemoriaAgente) alDia('seguimiento', seg, function () { return App.MemoriaAgente.abiertos(a); }, function (ts) {
      App.vaciar(seg); App.vaciar(segVer);
      contar(secSeg, ts.length);
      mostrar(secSeg, ts.length > 0);
      if (!ts.length) return;
      seg.appendChild(App.caja(ts.slice(0, MAX_LADO).map(function (t) { return App.MemoriaAgente.filaAsunto(a, t, { cmp: true }); })));
      var v = verTodas('notas', ts.length, 'Ver todo'); if (v) segVer.appendChild(v);
    });
    /* su ficha se abre desde arriba de Detalles: la cara y «Editar perfil» (agente.js, perfilDetalles) */
    return caja;
  }
  /* todas sus charlas, para «Ver todas» (con buscador) */
  function todasLasCharlas(id, q) {
    var caja = h('div.lat-lista'), actualSid = App.Agente.sesion(id);
    /* «Todas», «Charlas» o «De tareas»: el filtro aparece si tiene charlas de tareas. En «Todas» van mezcladas por fecha */
    var f = filtroCharlas.id === id ? filtroCharlas.f : 'todas';
    if (sesTareas[id] === undefined) cargarDeTareas(id).then(function (l) { if (l.length) App.Agente.repintarLado('charlas'); });
    var tareas_ = sesTareas[id] || [];
    if (f !== 'todas' || tareas_.length) {
      caja.appendChild(h('div.lc-filtros', App.elegir({ forma: 'segmento', ancho: true, etiqueta: 'Qué charlas', valor: f,
        opciones: [{ valor: 'todas', titulo: 'Todas' }, { valor: 'charlas', titulo: 'Charlas' }, { valor: 'tareas', titulo: 'Tareas y flujos' }],
        alCambiar: function (v) { filtroCharlas = { id: id, f: v }; App.Agente.repintarLado('charlas'); } })));
    }
    if (f === 'tareas') return listaDeTareas(caja, id, q, actualSid);
    if (!sesiones) { cargarSesiones().then(function () { App.Agente.repintarLado('charlas'); }); caja.appendChild(App.cargando()); return caja; }
    var ss = charlasDe(id).filter(function (s) { return !q || (titulo(s) + ' ' + (s.ultimo || '')).toLowerCase().indexOf(q) >= 0; });
    if (f === 'todas') {
      ss = ss.concat(tareas_.filter(function (s) { return !q || ((s.titulo || '') + ' ' + s.tarea.nombre).toLowerCase().indexOf(q) >= 0; }))
        .sort(function (x, y) { return (y.ts || 0) - (x.ts || 0); });
    }
    /* agrupadas por día (Hoy, Ayer, Esta semana, Antes), cada día en su caja */
    porDia(caja, ss, function (s) { return s.tarea ? filaDeTarea(id, s, s.session === actualSid) : filaLista(id, s, s.session === actualSid, true); });
    if (!ss.length) caja.appendChild(h('p.ayuda.lat-ayuda', q ? 'Nada con «' + q + '».' : 'Todavía no charlaron.'));
    /* al pie, lejos de las charlas: borrar de una vez las que hace mucho que no se tocan (limpiar-charlas.js) */
    else if (!q) caja.appendChild(h('div.lat-vers', h('button.enlace.lat-ver', { type: 'button', onclick: function () { App.limpiarCharlas(id); } }, 'Limpiar charlas viejas…')));
    return caja;
  }
  /* las charlas en una caja por día, con el día de título (App.seccion) */
  function porDia(cont, ss, fila) {
    var grupo = null, cajaDia = null;
    ss.forEach(function (s) {
      var g = s.ts ? grupoCharla(s.ts) : 'Antes';
      if (g !== grupo) { grupo = g; cajaDia = App.caja([]); cont.appendChild(App.seccion(g, cajaDia)); }
      cajaDia.appendChild(fila(s));
    });
  }
  /* las de tareas, también agrupadas por día; se pide la lista de nuevo cada vez (las corridas siguen llegando) */
  function listaDeTareas(caja, id, q, actualSid) {
    var lista = h('div.lat-lista');
    caja.appendChild(lista);
    function llenar(todas) {
      App.vaciar(lista);
      var ss = todas.filter(function (s) { return !q || ((s.titulo || '') + ' ' + s.tarea.nombre).toLowerCase().indexOf(q) >= 0; });
      porDia(lista, ss, function (s) { return filaDeTarea(id, s, s.session === actualSid); });
      if (!ss.length) lista.appendChild(h('p.ayuda.lat-ayuda', q ? 'Nada con «' + q + '».' : 'Sus tareas y flujos todavía no corrieron.'));
    }
    if (sesTareas[id]) llenar(sesTareas[id]); else lista.appendChild(App.cargando());
    cargarDeTareas(id).then(function (l) { if (lista.isConnected) llenar(l); });
    return caja;
  }
  /* la charla abierta: la de la lista, o la de una corrida (con el nombre de su tarea) */
  function abierta(id) {
    var sid = App.Agente.sesion(id);
    return { s: charlasDe(id).filter(function (x) { return x.session === sid; })[0], t: deTareaPorSid(id, sid) };
  }
  /* si la charla abierta es la de una corrida: {nombre, tipo, corrida?, tid?} (se pide la lista si no estaba; `listo` se
     llama cuando llega, para volver a pintar) */
  function origenCharla(id, listo) {
    var sid = App.Agente.sesion(id);
    if (!sid) return null;
    if (sesTareas[id] === undefined) { cargarDeTareas(id).then(function () { if (deTareaPorSid(id, sid) && listo) listo(); }); return null; }
    var t = deTareaPorSid(id, sid);
    return t ? t.tarea : null;
  }
  function tituloCharla(id) {
    var x = abierta(id);
    return x.s ? titulo(x.s) : x.t ? x.t.tarea.nombre : 'Nueva charla';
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
      var actualSid = App.Agente.sesion(id), ss = historialDe(id);
      var items = [{ texto: 'Nueva charla', icono: 'mas', nota: 'esta queda guardada', accion: function () { App.Agente.nueva(id); } }];
      if (ss.length) {
        items.push('-', { titulo: 'Charlas con ' + a.nombre });
        var vis = ss.slice(0, MAX_MENU), abierta = ss.filter(function (s) { return s.session === actualSid; })[0];
        if (abierta && vis.indexOf(abierta) < 0) vis.push(abierta);   // la charla abierta siempre está, aunque sea vieja
        vis.forEach(function (s) {
          var act = s.session === actualSid;
          var ic = act ? 'ok' : !s.tarea ? 'charla' : s.tarea.tipo === 'flujo' ? 'flujo' : 'reloj';
          var tx = s.tarea ? s.tarea.nombre : titulo(s);
          items.push({ texto: tx, icono: ic, nota: act ? 'abierta' : !s.tarea && sinLeer(id, s.session) ? 'te respondió' : App.hace(s.ts), accion: function () {
            if (act) return;
            App.Agente.elegirCharla('#/equipo/' + encodeURIComponent(id) + '/' + s.session);
          } });
        });
        if (App.Agente.precargar) App.Agente.precargar(id, vis.map(function (s) { return s.session; }));
        if (ss.length > MAX_MENU) items.push({ texto: 'Ver las ' + ss.length + ' charlas', icono: 'flecha', accion: function () { App.Agente.verLado('charlas'); } });
      }
      App.menu(ancla, items, 'menu-charlas');
    }
    Promise.all([sesiones ? null : cargarSesiones(), sesTareas[id] ? null : cargarDeTareas(id)]).then(armar);
  }

  /* ---------------- arranque ---------------- */
  /* ir a otra sección sabiendo volver: el «‹» de lo que se abre (p. ej. el detalle de una entrega desde Hablar) lleva de
     vuelta adonde estabas, no a la lista de esa sección. Vale mientras sigas en esa ruta */
  var volverA = null;   // {para, ruta, texto}
  function irVolviendo(ruta, texto, desde) { volverA = { para: ruta, ruta: desde || location.hash || '#/hablar', texto: texto }; ir(ruta); }
  function volverDe(ruta) {
    if (!volverA || volverA.para !== ruta) return null;
    var v = volverA;
    return { texto: v.texto, titulo: 'Volver a ' + v.texto, accion: function () { volverA = null; ir(v.ruta); } };
  }
  window.addEventListener('hashchange', function () {
    if (volverA && location.hash !== volverA.para) volverA = null;
    if (App.dom && App.dom.app) aplicar(true);
  });
  /* la lista desplegada sobre el panel se pliega al tocar fuera de ella */
  document.addEventListener('pointerdown', function (e) {
    var app = App.dom && App.dom.app;
    if (app && app.classList.contains('lista-ver') && !e.target.closest('.lista-col, .riel')) app.classList.remove('lista-ver');
  });
  window.addEventListener('popstate', function () { if (App.dom && App.dom.app) aplicar(); });
  document.addEventListener('keydown', function (e) {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || !/^[1-7]$/.test(e.key)) return;
    if (!App.dom || !App.dom.app || (App.hojaAbierta && App.hojaAbierta())) return;
    var s = enDock()[+e.key - 1];
    if (!s) return;
    e.preventDefault();
    ir(s.id === 'oficina' ? s.ruta : rutaSeccion(s.id));
  });

  return {
    botonActual: function () { return botonDe(seccion); },
    riel: riel, slotSecretaria: function () { return dom.sec || null; }, acomodar: acomodar, aplicar: aplicar, ir: ir, alAbrir: alAbrir, alCerrar: alCerrar, refrescar: refrescar, anotarCharla: anotarCharla,
    seccion: function () { return seccion; }, enSeccion: function () { return !!seccion && seccion !== 'oficina'; },
    nombreSeccion: function () { var s = SECCIONES.filter(function (x) { return x.id === seccion; })[0]; return s ? s.texto : ''; },
    /* el nombre de la lista a la que vuelve «‹» en el celular, o null si la sección no tiene lista (Trabajo; la Bandeja
       del modo celular, que es Hoy) */
    listaPadre: function () {
      if (!seccion || seccion === 'oficina' || seccion === 'trabajo' || seccion === 'bandeja' || seccion === 'hecho') return null;
      /* en «Hablar» (la charla de la secretaría) no hay lista a la que volver: es uno de los tres lugares */
      if (seccion === 'equipo' && botonDe('equipo') === 'hablar') return null;
      var s = SECCIONES.filter(function (x) { return x.id === seccion; })[0]; return s ? s.texto : null;
    },
    pintarLista: pintarLista, elegirAgente: elegirAgente, relacionado: relacionado, repintarCharlas: repintarCharlas, precargarCharlas: precargarCharlas, ladoPersona: ladoPersona,
    /* «Hablar» (agente.js): las charlas anteriores de la secretaría van arriba de la abierta, una tras otra */
    charlasDe: function (id) { return sesiones ? charlasDe(id) : null; }, cargarCharlas: cargarSesiones, tituloDe: titulo,
    /* «Hablar en hilos» (agente.js): todas las charlas, de todos, son los hilos de Hablar */
    todasLasSesiones: function () { return sesiones ? sesiones.slice() : null; },
    esperasDe: function (sid) { return esperas[sid] || null; },
    refrescarEsperas: function () { preguntadoEn = 0; return cargarPreguntas(); },
    irVolviendo: irVolviendo, volverDe: volverDe,
    todasLasCharlas: todasLasCharlas, ultimaCharla: ultimaCharla, origenCharla: origenCharla, marcarEspera: marcarEspera, tituloCharla: tituloCharla, tsCharla: tsCharla, menuCharlas: menuCharlas, acomodar: acomodar
  };
})();
