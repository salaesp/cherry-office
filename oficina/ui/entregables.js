/* Entregables (docs/plan-entregables.md, E2): lo que los agentes terminaron y te falta revisar.
   Panel derecho con la lista (filtro «sin revisar» por defecto, por agente y por origen) y el detalle de cada entrega
   (texto, archivos, «Listo», «Pedir cambios», «Abrir en el chat»). El contador llega con /api/actividad y se reparte a la
   barra lateral, al muro de la oficina, al Dock (junto con los avisos) y a la tecla N. Abrir una entrega NO la marca revisada.
   Dos lugares para el mismo panel (`donde`): la Bandeja (#/bandeja/revisar, lo que falta revisar) y Archivos › Entregables
   (Hecho, #/hecho: todo lo que entregaron, revisado o no, con búsqueda y por día). Cada uno guarda su filtro. */
window.App = window.App || {};
App.Entregables = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var sinRevisar = 0, ultimas = [], firma = null;
  var filtros = { bandeja: { estado: 'sin_revisar', agente: '', origen: '' }, archivos: { estado: '', agente: '', origen: '', tipo: '', q: '' } };
  var donde = 'bandeja', filtro = filtros.bandeja;
  var recargarArchivo = null;  // con el archivo abierto: vuelve a traer la lista sin rearmar el buscador
  function ponerDonde(d) { donde = d; filtro = filtros[d]; }
  var abierta = null;          // id de la entrega que muestra el panel (null = lista)
  var ORIGEN = { tarea: 'Tarea programada', encargo: 'Pendiente de reunión', reunion: 'Acta de reunión', chat: 'Chat', cambios: 'Con cambios',
    flujo: 'Paso de un flujo', persona: 'Hecho por vos', propuesta: 'Propuesta', accion: 'Acción aprobada', parte: 'Parte del día',
    pedido: 'Pedido de un colega', espera: 'Versión completa', secretaria: 'Reporte de la secretaría', importacion: 'Importación a la memoria' };
  var ESTADO = { sin_revisar: 'Sin revisar', revisada: 'Revisada', cambios: 'Reemplazada' };

  /* quién la hizo: en una entrega tuya (paso de persona) no hay agente */
  function nombreDe(e) { return e.origen === 'persona' && !e.agente ? 'Vos' : nombre(e.agente); }
  function nombre(id) { var a = id && App.agente(id); return a ? a.nombre : (id ? App.humano.quien(id) : 'Reunión'); }
  function origenTxt(o) { return ORIGEN[o] || 'Otro origen'; }
  /* El detalle de una entrega también se puede ver adentro de la Bandeja (bandeja-detalle.js), al lado de la lista: ahí no es
     el panel sino una caja (`enCaja`: {cont, alCambiar}). Todo lo que pinta el detalle va a `der()`; lo que en el panel
     vuelve a la lista o pasa a la próxima, en la caja avisa con `alCambiar` (la Bandeja se pone al día y sigue con lo que viene). */
  var enCaja = null;
  function der() { return enCaja ? enCaja.cont : App.dom.derecho; }
  function abiertoPanel() {
    if (enCaja) { if (enCaja.cont.isConnected) return true; enCaja = null; abierta = null; }
    return App.modoDerecho && App.modoDerecho() === 'entregables';
  }
  function verEnCaja(cont, id, alCambiar) {
    clearTimeout(relojAccion);
    enCaja = { cont: cont, alCambiar: alCambiar || null };
    ponerDonde('bandeja');
    verEntrega(+id);
  }

  /* ---------------- contador (con cada /api/actividad) ---------------- */
  var teEsperan = 0;   // preguntas y delegaciones propuestas de las charlas (las propuestas de acción ya son entregas)
  /* las sin revisar según lo que piden (backend entregas.ts EntregaClase): las que esperan tu decisión cuentan en el número
     rojo; las demás (menos las de charla, que se leen en su charla) son «para leer» y solo prenden el puntito azul */
  var piden = 0, paraLeer = 0;
  /* En la Bandeja un flujo abierto es UNA fila (parte.js): lo que cuenta de más en el número se resta. Un flujo que espera
     tu aprobación tiene su aviso («espera tu aprobación») Y su entrega sin revisar. */
  var aprobando = [];
  function dobles() {
    var avs = App.Avisos && App.Avisos.lista ? App.Avisos.lista() : [];
    return aprobando.filter(function (id) { return avs.some(function (a) { return a.tipo === 'flujo' && String(a.ref) === id; }); }).length;
  }
  function alActividad(r) {
    var n = r.entregasSinRevisar | 0, te = r.teEsperan | 0, pi = r.entregasPiden | 0, pl = r.entregasParaLeer | 0;
    var ap = (r.corridas || []).filter(function (c) { return c.estado === 'esperando_aprobacion'; }).map(function (c) { return String(c.id); });
    var cambioAp = ap.join(',') !== aprobando.join(',');
    aprobando = ap;
    if (te !== teEsperan || pi !== piden || pl !== paraLeer || cambioAp) { teEsperan = te; piden = pi; paraLeer = pl; pintarContador(); }
    if (n === sinRevisar && firma !== null) return;
    sinRevisar = n;
    refrescarUltimas();
    if (abiertoPanel() && abierta === null) { if (donde === 'archivos') { if (recargarArchivo) recargarArchivo(); } else pintarLista(); }
  }

  function refrescarUltimas() {
    return api().get('/api/entregas', { limite: 8 }).then(function (r) {
      ultimas = r.entregas || []; sinRevisar = r.sinRevisar | 0;
      firma = JSON.stringify(ultimas.map(function (e) { return e.id + e.estado; })) + sinRevisar;
      pintarContador();
    }).catch(function () { /* se reintenta con la próxima actividad */ });
  }

  /* un solo número en el riel para lo que te espera (lo que pide algo: parte.js cuantos); sin nada en rojo, un puntito azul
     si hay algo para leer */
  function pintarNumero() {
    var b = App.dom && App.dom.navEnt;
    if (!b) return;
    var P = App.Parte || {}, total = P.cuantos ? P.cuantos() : 0, leer = !total && P.paraLeer ? P.paraLeer() : 0;
    var txt = total ? String(total) : '';
    if (b.textContent !== txt) b.textContent = txt;
    b.classList.toggle('oculto', !total && !leer);
    b.classList.toggle('aviso', !!total);
    b.classList.toggle('info', !total && !!leer);
    b.title = total ? '' : leer ? App.plural(leer, 'cosa para leer', 'cosas para leer') : '';
  }
  function pintarContador() {
    pintarNumero();
    if (App.Oficina && App.Oficina.muro) App.Oficina.muro(ultimas, sinRevisar);
    if (App.Avisos && App.Avisos.insignia) App.Avisos.insignia();
    if (App.Yo && App.Yo.refrescar) App.Yo.refrescar();
    if (App.Nav && App.Nav.seccion() === 'bandeja') App.Nav.pintarLista();
  }

  /* ---------------- panel: lista ---------------- */
  function abrir(id) { abrirEn('bandeja', id); }
  /* Archivos › Entregas: el historial completo */
  function archivo(id) { abrirEn('archivos', id); }
  function abrirEn(d, id) {
    if (App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    enCaja = null;
    ponerDonde(d);               // antes de abrir: la sección y la ruta dependen de dónde se abre
    abierta = id ? +id : null;   // antes de abrir: la ruta lleva la entrega
    App.abrirDerecho('entregables');
    if (id) verEntrega(+id); else pintarLista();
  }

  function cabecera(titulo, sub, volver, icono) {
    return App.cabPanel({ icono: icono || 'bandeja', titulo: titulo, sub: sub, volver: volver });
  }
  function plural(n, uno, varios) { return n === 1 ? '1 ' + uno : n + ' ' + varios; }

  /* ---------------- filtros: los mismos en la Bandeja y en Archivos › Entregas ---------------- */
  /* el estado (control partido) y «Filtrar» (de quién y de dónde salió, en un menú); con algo elegido, «Quitar filtros».
     `estados`: las opciones del estado de cada lugar; `alCambiar`: qué volver a traer */
  function barraFiltros(estados, alCambiar) {
    var o = App.E.oficina || { agentes: [] };
    var elegido = [filtro.agente === '__reunion' ? 'Actas de reunión' : filtro.agente ? nombre(filtro.agente) : '', filtro.origen ? origenTxt(filtro.origen) : '']
      .filter(Boolean).join(' · ');
    var poner = function (k, v) { return function () { filtro[k] = v; alCambiar(); }; };
    var estado = App.elegir({ forma: 'segmento', etiqueta: 'Estado', valor: filtro.estado, opciones: estados,
      alCambiar: function (v) { filtro.estado = v; alCambiar(); } });
    var menu = h('button.chip' + (elegido ? '.sel' : ''), { type: 'button', 'aria-haspopup': 'menu', onclick: function (ev) {
      var items = [{ titulo: 'De quién' }, { texto: 'De todos', accion: poner('agente', '') },
        { texto: 'Actas de reunión', icono: 'reunion', accion: poner('agente', '__reunion') }];
      o.agentes.forEach(function (a) { items.push({ texto: a.nombre, retrato: a, accion: poner('agente', a.id) }); });
      items.push('-', { titulo: 'De dónde salió' }, { texto: 'Cualquier origen', accion: poner('origen', '') });
      Object.keys(ORIGEN).forEach(function (k) { items.push({ texto: ORIGEN[k], accion: poner('origen', k) }); });
      App.menu(ev.currentTarget, items);
    } }, App.icono('deslizadores'), h('span', elegido || 'Filtrar'));
    var quitar = elegido ? h('button.btn.chico.fantasma', { type: 'button', onclick: function () { filtro.agente = ''; filtro.origen = ''; alCambiar(); } }, 'Quitar filtros') : null;
    return h('div.entregas-filtros', estado, menu, quitar);
  }
  /* ---- Archivos › Entregas («Hecho»): «De quién» y «Tipo», sin estado (lo que falta revisar vive en la Bandeja) ---- */
  /* el tipo se deduce de lo que dejó la entrega: sus archivos (planilla, imagen, presentación, documento), el acta de una
     reunión, o «Nota» si es solo texto */
  var EXT_TIPO = { 'Artefacto': /\.(html?|svg|mmd|mermaid)$/i, 'Planilla': /\.(csv|tsv|xlsx?|ods)$/i, 'Imagen': /\.(png|jpe?g|gif|webp|heic)$/i,
    'Presentación': /\.(pptx?|odp|key)$/i, 'Documento': /\.(md|txt|docx?|odt|rtf|pdf)$/i };
  var TIPOS_HECHO = ['Artefacto', 'Documento', 'Planilla', 'Imagen', 'Presentación', 'Acta', 'Nota'];
  var TIPOS_PLURAL = { 'Artefacto': 'Artefactos', 'Documento': 'Documentos', 'Planilla': 'Planillas', 'Imagen': 'Imágenes', 'Presentación': 'Presentaciones', 'Acta': 'Actas', 'Nota': 'Notas' };
  /* el tipo de un archivo suelto, con los mismos nombres que el de una entrega */
  function tipoArchivo(nombre) {
    for (var t in EXT_TIPO) if (EXT_TIPO[t].test(nombre)) return t;
    return 'Documento';
  }
  function tipoEntrega(e) {
    if (e.origen === 'reunion') return 'Acta';
    var rs = e.archivos || [];
    for (var t in EXT_TIPO) if (rs.some(function (r) { return EXT_TIPO[t].test(r); })) return t;
    return rs.length ? 'Documento' : 'Nota';
  }
  function barraHecho(alCambiar) {
    var o = App.E.oficina || { agentes: [] };
    var quien = filtro.agente === '__reunion' ? 'Actas' : filtro.agente ? nombre(filtro.agente) : '';
    var poner = function (k, v) { return function () { filtro[k] = v; alCambiar(); }; };
    var chip = function (texto, elegido, abrir) {
      return h('button.chip' + (elegido ? '.sel' : ''), { type: 'button', 'aria-haspopup': 'menu', onclick: function (ev) { abrir(ev.currentTarget); } },
        h('span', texto), h('span', { 'aria-hidden': 'true' }, ' ▾'));
    };
    var chipQuien = chip(quien || 'De quién', !!quien, function (ancla) {
      var items = [{ texto: 'De todos', icono: filtro.agente ? null : 'ok', accion: poner('agente', '') },
        { texto: 'Actas de reunión', icono: filtro.agente === '__reunion' ? 'ok' : 'reunion', accion: poner('agente', '__reunion') }];
      o.agentes.forEach(function (a) { items.push({ texto: a.nombre, retrato: a, icono: filtro.agente === a.id ? 'ok' : null, accion: poner('agente', a.id) }); });
      App.menu(ancla, items);
    });
    var chipTipo = chip(filtro.tipo ? TIPOS_PLURAL[filtro.tipo] : 'Tipo', !!filtro.tipo, function (ancla) {
      App.menu(ancla, [{ texto: 'Todos los tipos', icono: filtro.tipo ? null : 'ok', accion: poner('tipo', '') }]
        .concat(TIPOS_HECHO.map(function (t) { return { texto: TIPOS_PLURAL[t], icono: filtro.tipo === t ? 'ok' : null, accion: poner('tipo', t) }; })));
    });
    var quitar = quien || filtro.tipo ? h('button.btn.chico.fantasma', { type: 'button', onclick: function () { filtro.agente = ''; filtro.tipo = ''; alCambiar(); } }, 'Quitar') : null;
    return h('div.entregas-filtros', chipQuien, chipTipo, quitar);
  }
  /* lo que se le pide a /api/entregas con el filtro de este lugar */
  function consulta(limite) {
    var q = { limite: limite };
    if (filtro.estado) q.estado = filtro.estado;
    if (filtro.origen) q.origen = filtro.origen;
    if (filtro.agente && filtro.agente !== '__reunion') q.agente = filtro.agente;
    if (filtro.q) q.q = filtro.q;
    return q;
  }
  function soloActas(es) { return es.filter(function (e) { return filtro.agente !== '__reunion' || !e.agente; }); }

  function pintarLista() {
    if (enCaja) { var avisar = enCaja.alCambiar; if (enCaja.cont.isConnected) { if (avisar) avisar(); } else enCaja = null; return; }
    if (!abiertoPanel()) return;
    if (abierta !== null) { abierta = null; App.Nav.alAbrir('entregables'); }
    if (donde === 'archivos') { pintarArchivo(); return; }
    recargarArchivo = null;
    var der = App.dom.derecho, lista = h('div.entregas');
    App.add(App.vaciar(der),
      cabecera(filtro.estado ? 'Para revisar' : 'Todas las entregas', /* el número ya está en el filtro «Sin revisar (N)»: acá solo se dice cuando no queda nada */
        sinRevisar ? '' : 'Todo al día',
        /* la Bandeja es una sola lista (parte.js): el historial de entregas se abre desde ahí y vuelve ahí */
        { texto: 'Bandeja', accion: function () { App.Nav.ir('#/bandeja/hoy'); } }),
      h('div.der-cuerpo', h('div.cuerpo-panel',
        barraFiltros([{ valor: 'sin_revisar', titulo: 'Sin revisar' + (sinRevisar ? ' (' + sinRevisar + ')' : '') }, { valor: '', titulo: 'Todas' }], pintarLista),
        lista)));
    /* lo último que se vio con este filtro se pinta al instante; al llegar lo nuevo se repinta solo si cambió */
    var q = consulta(100), k = 'entregas:' + JSON.stringify(q), previo = App.recordar.ver(k);
    if (previo) mostrar(previo); else lista.appendChild(App.esqueleto(6, 'Trayendo las entregas…'));
    api().get('/api/entregas', q).then(function (r) {
      if (App.recordar.poner(k, r) && lista.isConnected) mostrar(r);
    }).catch(function (e) { if (!previo) App.vaciar(lista).appendChild(App.avisoCaja('error', e.message)); });
    function mostrar(r) {
      var es = soloActas(r.entregas || []);
      if (!es.length) {
        App.vaciar(lista).appendChild(filtro.estado === 'sin_revisar' && !filtro.agente && !filtro.origen
          ? App.vacio('ok', 'Todo al día', 'Cuando un agente termine una tarea o un encargo, aparece acá.',
            [h('button.btn', { onclick: function () { App.Nav.ir('#/hecho'); } }, 'Ver todas las entregas')])
          : App.vacio('bandeja', 'Nada con ese filtro', 'Probá con otro estado o quitá los filtros.'));
        return;
      }
      pintarTarjetas(lista, es, pintarLista);
    }
  }

  /* la marca de la fila: la cara de quien la hizo; un ícono si no hay agente (tuya, un flujo, una reunión) */
  /* el tipo en la bajada de «Hecho», solo cuando dice algo: «Nota» (solo texto) no aporta; un aviso de Clara es un
     «Recordatorio» */
  function tipoVisible(e) {
    if (e.origen === 'secretaria' && App.Propuestas.esAntes(e)) return 'Recordatorio';
    var t = tipoEntrega(e);
    return t === 'Nota' ? null : t;
  }
  /* los reportes automáticos de la secretaría («Lo de hoy…», «Buen día»): en «Hecho» van juntos, una fila por día */
  function esReporte(e) {
    return e.origen === 'secretaria' && !App.Propuestas.esAntes(e) && !/^Urgente:/.test(e.titulo || '') && !e.fijada;
  }
  function marcaDe(e) {
    var a = e.agente && App.agente(e.agente);
    if (a) return a;
    return e.origen === 'flujo' ? 'flujo' : e.origen === 'reunion' || !e.origen ? 'reunion' : 'libro';
  }

  /* la lista con un estado elegido: «Hoy» la abre en «Sin revisar» (el número de entregas nuevas) o en «Todas» (el
     historial, que en el celular no tiene otra entrada) */
  function lista(estado) {
    enCaja = null;
    ponerDonde('bandeja');
    filtro.estado = estado || '';
    abierta = null;
    if (abiertoPanel()) pintarLista();
    App.Nav.ir('#/bandeja/revisar');
  }

  /* ---------------- Archivos › Entregas («Hecho»): todo lo entregado ---------------- */
  /* «Hecho» con la lupa en la cabecera (abre el buscador: busca en lo hecho y, aparte, en la biblioteca), «De quién» y
     «Tipo», lo fijado arriba y después «De hoy» y «Antes», de lo más nuevo a lo más viejo. El buscador no se rearma al filtrar ni cuando llega actividad nueva (solo se vuelve a traer la lista) */
  function pintarArchivo() {
    var der = App.dom.derecho, lista = h('div.entregas'), mas = h('div.entregas-mas'), bib = h('div.entregas-bib'), fijadas = h('div.entregas-fijadas');
    var vivas = h('div.hecho-vivas'), nFijadas = 0, pedidoFij = 0, pedidoArch = 0;
    var archivos = null, ultimaR = null, ultimoLim = 100, fijadasEnt = [], visibles = 50;   // visibles: filas que se dibujan (el resto, con «Ver más»)   // los archivos de las carpetas y lo último que se mostró
    var repintar = function () { pintarFijado(); if (ultimaR) mostrar(ultimaR, ultimoLim); };
    var lupa = h('button.btn.fantasma.icono.hecho-lupa', { type: 'button', title: 'Buscar en lo hecho', 'aria-label': 'Buscar en lo hecho',
      onclick: function () { verBuscar(!cajaBuscar.hidden ? false : true); } }, App.icono('buscar'));
    var cab = App.cabPanel({ icono: 'libro', titulo: 'Hecho', acciones: [lupa] }), filtrosCaja = h('div'), limite = 100, pedido = 0, pedidoBib = 0;
    var hechos = 0, enBib = 0;   // cuántos resultados hay en cada lado (con una búsqueda, si ninguno tiene, se avisa)
    var buscar = h('input.campo', { type: 'search', placeholder: 'Buscar en lo hecho y en tu biblioteca', value: filtro.q || '', 'aria-label': 'Buscar en las entregas y en la biblioteca' });
    buscar.addEventListener('input', App.debounce(function () {
      var v = buscar.value.trim();
      if (v === filtro.q) return;
      filtro.q = v; limite = 100; visibles = 50; cargar();
    }, 200));
    /* el buscador sale con la lupa (o abierto si ya había una búsqueda); al cerrarlo se borra lo buscado */
    var cajaBuscar = h('div.entregas-buscar', App.icono('buscar'), buscar);
    cajaBuscar.hidden = !filtro.q;
    function verBuscar(si) {
      cajaBuscar.hidden = !si;
      lupa.classList.toggle('sel', si);
      if (si) { buscar.focus(); return; }
      if (filtro.q) { filtro.q = ''; buscar.value = ''; limite = 100; visibles = 50; cargar(); }
    }
    function pintarFiltros() {
      App.add(App.vaciar(filtrosCaja), barraHecho(function () { limite = 100; visibles = 50; pintarFiltros(); cargar(); }));
    }
    var hayFiltro = function () { return !!(filtro.agente || filtro.tipo); };
    /* lo último que se vio con este filtro se pinta al instante; al llegar lo nuevo se repinta solo si cambió. El tipo se
       deduce acá, así que con uno elegido se piden más para que alcancen */
    function cargar() {
      var n = ++pedido, lim = filtro.tipo ? 500 : limite, q = consulta(lim), k = 'entregas-todas:' + JSON.stringify(q), previo = App.recordar.ver(k);
      /* la primera vez desde que se abrió la app: lo que quedó guardado en el teléfono (App.api.copia), con «Actualizando…»
         hasta que llega lo nuevo. Solo la lista sin filtros, que es la que se guarda */
      var deCopia = false;
      if (!previo && JSON.stringify(q) === '{"limite":100}') {
        var cE = api().copia('/api/entregas?limite=100');
        if (cE) {
          deCopia = true; previo = cE; App.recordar.poner(k, cE);
          if (!App.recordar.ver('hecho-archivos')) { var cA = api().copia('/api/biblioteca/entregables?todos=1'); if (cA) App.recordar.poner('hecho-archivos', cA); }
          var cF = api().copia('/api/entregas?fijadas=1&limite=50'); if (cF && !fijadasEnt.length) fijadasEnt = cF.entregas || [];
          App.actualizando.empezar('hecho', api().copiaTs('/api/entregas?limite=100'));
        }
      }
      if (!archivos) { var ka = App.recordar.ver('hecho-archivos'); if (ka) archivos = ka.archivos || []; }   // así el primer dibujo ya los trae
      if (deCopia) pintarFijado();
      if (previo) mostrar(previo, lim); else if (!lista.firstChild) lista.appendChild(App.esqueleto(7, 'Trayendo lo hecho…'));
      api().get('/api/entregas', q).then(function (r) {
        if (deCopia) App.actualizando.terminar('hecho');
        if (n !== pedido || !abiertoPanel() || abierta !== null || donde !== 'archivos') return;
        if (App.recordar.poner(k, r) || !previo) mostrar(r, lim);
      }).catch(function (e) {
        if (deCopia) App.actualizando.terminar('hecho');
        if (n === pedido && !previo) App.vaciar(lista).appendChild(App.avisoCaja('error', e.message));
      });
      cargarBib();
      cargarFijadas();
      cargarArchivos();
    }
    /* los archivos de las carpetas de todos (sin pedirlos de nuevo si no cambió nada) */
    function cargarArchivos() {
      var n = ++pedidoArch, k = 'hecho-archivos', previo = App.recordar.ver(k);
      if (previo && !archivos) { archivos = previo.archivos || []; repintar(); }   // (normalmente ya los puso cargar)
      api().get('/api/biblioteca/entregables', { todos: 1 }).then(function (r) {
        if (n !== pedidoArch || !abiertoPanel() || abierta !== null || donde !== 'archivos') return;
        var cambio = App.recordar.poner(k, r) || !previo;
        archivos = r.archivos || [];
        if (cambio) repintar();
      }).catch(function () { if (!archivos) archivos = []; });
    }
    /* arriba de todo: los archivos fijados (los artefactos como tarjeta con vista previa) y las entregas fijadas */
    function pintarFijado() {
      App.vaciar(vivas); App.vaciar(fijadas);
      var sinFiltro = !filtro.q && !hayFiltro(), fijos = leerLS(CLAVE_FIJOS, []);
      var fa = sinFiltro && archivos ? archivos.filter(function (x) { return fijos.indexOf(relArch(x)) >= 0; })
        .sort(function (a, b) { return fijos.indexOf(relArch(a)) - fijos.indexOf(relArch(b)); }) : [];
      fa.filter(function (x) { return tipoArchivo(x.nombre) === 'Artefacto'; }).forEach(function (x) { vivas.appendChild(tarjetaArchivo(x, repintar)); });
      var otros = fa.filter(function (x) { return tipoArchivo(x.nombre) !== 'Artefacto'; });
      nFijadas = fijadasEnt.length + fa.length;
      if (!fijadasEnt.length && !otros.length) return;
      var vacio = lista.querySelector('.nav-vacio'); if (vacio) App.vaciar(lista);   // el «todavía no hay» llegó antes que lo fijado
      var cont = h('div'), cajaArch = otros.length ? App.caja(otros.map(function (x) { return filaArchivo(x, repintar); })) : null;
      fijadas.appendChild(App.seccion('Fijado', [cajaArch, cont]));
      if (fijadasEnt.length) pintarTarjetas(cont, fijadasEnt, cargar, { conTipo: true });
    }
    /* las fijadas van arriba de todo, solo sin búsqueda ni filtros (con ellos se ven en su lugar, mezcladas con el resto) */
    function cargarFijadas() {
      var n = ++pedidoFij;
      if (filtro.q || hayFiltro()) { fijadasEnt = []; pintarFijado(); return; }
      api().get('/api/entregas', { fijadas: 1, limite: 50 }).then(function (r) {
        if (n !== pedidoFij || !abiertoPanel() || abierta !== null || donde !== 'archivos') return;
        fijadasEnt = r.entregas || [];
        pintarFijado();
        if (!nFijadas && !lista.firstChild) mostrarVacio();
      }).catch(function () { /* sin las fijadas: queda la lista */ });
    }
    /* la biblioteca, solo cuando se busca algo: en su propia sección, abajo, sin mezclarla con lo hecho */
    function cargarBib() {
      var n = ++pedidoBib, texto = filtro.q || '';
      if (!texto || hayFiltro()) { enBib = 0; App.vaciar(bib); sinNada(); return; }
      api().get('/api/archivos', { q: texto }).then(function (r) {
        if (n !== pedidoBib || !abiertoPanel() || abierta !== null || donde !== 'archivos') return;
        var ds = (r.archivos || []).slice(0, 8);
        enBib = ds.length;
        App.vaciar(bib);
        if (ds.length) bib.appendChild(App.seccion('En tu biblioteca', App.caja(ds.map(function (f) {
          var t = String(f.tipo || '').toLowerCase();
          return App.fila({ marca: 'libro', titulo: f.titulo || f.nombre, sub: (f.snippet ? f.snippet.replace(/[\[\]]/g, '') : t ? t.toUpperCase() : 'Archivo'),
            sub2: !!f.snippet, title: f.nombre, alTocar: function () { if (App.Biblioteca && App.Biblioteca.abrir) App.Biblioteca.abrir(f.slug); } });
        }))));
        sinNada();
      }).catch(function () { if (n === pedidoBib) { enBib = 0; App.vaciar(bib); sinNada(); } });
    }
    /* buscando y sin nada en ningún lado: un solo aviso, no uno por sección */
    function sinNada() {
      if (!filtro.q || hechos || enBib) return;
      if (lista.querySelector('.cargando, .esq-lista')) return;
      App.vaciar(lista).appendChild(App.vacio('buscar', 'No encontré nada con «' + filtro.q + '»', 'Probá con otra palabra.'));
    }
    function mostrar(r, limite) {
      ultimaR = r; ultimoLim = limite;
      var todas = r.entregas || [], es = soloActas(todas);
      if (filtro.tipo) es = es.filter(function (e) { return tipoEntrega(e) === filtro.tipo; });
      var sinFiltro = !filtro.q && !hayFiltro();
      if (sinFiltro) es = es.filter(function (e) { return !e.fijada; });   // esas ya están arriba, en «Fijado»
      var hayMas = todas.length >= limite && limite < 500;
      /* los archivos sueltos se mezclan por fecha; con «Ver más» pendiente, solo los que caen dentro de lo traído */
      var fijos = leerLS(CLAVE_FIJOS, []), desde = hayMas && todas.length ? todas[todas.length - 1].creada : '';
      var sueltos = archivosParaLista(archivos || [], todas.concat(fijadasEnt)).filter(function (x) {
        return (!sinFiltro || fijos.indexOf(relArch(x)) < 0) && (!desde || x.modificado >= desde);
      });
      hechos = es.length + sueltos.length;
      /* se dibujan las primeras `visibles` (entregas y archivos juntos, por fecha): dibujar cientos de filas es lo que
         más tarda en el celular. «Ver más» suma otras 50, y cuando se acaban las traídas pide más entregas */
      var quedan = 0;
      if (hechos > visibles) {
        var fechas = es.map(function (e) { return e.creada; }).concat(sueltos.map(function (x) { return x.modificado; }))
          .sort(function (a, b) { return new Date(b) - new Date(a); });
        var corte = new Date(fechas[visibles - 1]).getTime();
        var antes = es.length;
        es = es.filter(function (e) { return new Date(e.creada).getTime() >= corte; });
        sueltos = sueltos.filter(function (x) { return new Date(x.modificado).getTime() >= corte; });
        quedan = hechos - es.length - sueltos.length;
        if (antes !== es.length) hayMas = false;   // todavía hay entregas traídas sin dibujar: «Ver más» las muestra sin pedir
      }
      App.vaciar(mas);
      if (!es.length && !sueltos.length) {
        App.vaciar(lista);
        if (filtro.q) { sinNada(); return; }
        mostrarVacio();
        return;
      }
      pintarTarjetas(lista, es, cargar, { porDia: true, conTipo: true, archivos: sueltos, filaArchivo: function (x) { return filaArchivo(x, repintar); } });
      if (quedan || hayMas) mas.appendChild(h('button.btn', { type: 'button', onclick: function () {
        visibles += 50;
        if (quedan) mostrar(ultimaR, ultimoLim); else limiteMas();
      } }, 'Ver más'));
    }
    function mostrarVacio() {
      if (nFijadas && !filtro.q && !hayFiltro()) return;   // hay fijadas arriba: no hace falta decir que no hay nada
      App.vaciar(lista).appendChild(hayFiltro() ? App.vacio('bandeja', 'Nada con ese filtro', 'Probá con otro o tocá «Quitar».')
        : App.vacio('bandeja', 'Todavía no hay nada hecho', 'Lo que terminen los agentes (tareas, encargos, actas de reunión y charlas que dejan archivos) queda acá, revisado o no.'));
    }
    function limiteMas() { limite = Math.min(500, limite + 100); cargar(); }
    recargarArchivo = function () { pintarFiltros(); cargar(); };
    App.add(App.vaciar(der), cab, h('div.der-cuerpo', h('div.cuerpo-panel',
      h('div.entregas-cab', cajaBuscar, filtrosCaja), vivas, fijadas, lista, mas, bib)));
    pintarFiltros();
    cargar();
  }

  /* ---------------- Hecho: los archivos que guardaron los agentes, mezclados con las entregas ----------------
     Los archivos de archivos/entregables/<carpeta>/ de todos entran en la lista de Hecho por la fecha en que se tocaron.
     Uno que ya está en una entrega no se repite, salvo que el agente lo haya vuelto a escribir después: así un
     artefacto que un agente reescribe seguido (un tablero en HTML) sube solo arriba con «Actualizado hace…». Lo fijado
     (en este dispositivo) va arriba de todo; si es una página, un gráfico o un diagrama, como tarjeta con su vista previa.
     Si cambió desde la última vez que lo abriste, lleva el punto azul. */
  var CLAVE_FIJOS = 'hecho-archivos-fijos', CLAVE_VISTOS = 'hecho-archivos-vistos';
  function leerLS(k, def) { try { var v = JSON.parse(localStorage.getItem(k) || 'null'); return v || def; } catch (e) { return def; } }
  function ponerLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin lugar: se pierde */ } }
  function relArch(x) { return ArchivosHecho.carpeta + x.agente + '/' + x.ruta; }
  function nombreCarpeta(id) { return id === 'reuniones' ? 'Reuniones' : id === 'persona' ? 'Vos' : nombre(id); }
  var ArchivosHecho = { carpeta: 'archivos/entregables/' };
  var previas = {};   // vista previa ya dibujada de cada archivo fijado («rel|modificado»): al repintar no parpadea

  function esFijo(x) { return leerLS(CLAVE_FIJOS, []).indexOf(relArch(x)) >= 0; }
  function cambioDesdeVisto(x) { var v = leerLS(CLAVE_VISTOS, {})[relArch(x)]; return !!v && v < x.modificado; }
  /* abre el archivo con el visor que le toque y lo anota como visto (desde ahí, si el agente lo reescribe, lleva el punto) */
  function abrirArchivoHecho(x, despues) {
    var v = leerLS(CLAVE_VISTOS, {}), cambio = cambioDesdeVisto(x);
    v[relArch(x)] = x.modificado; ponerLS(CLAVE_VISTOS, v);
    if (App.ChatRico) App.ChatRico.abrirArchivo(relArch(x));
    else api().get('/api/biblioteca/entregable', { agente: x.agente, ruta: x.ruta }).then(App.abrirContenido).catch(App.fallo);
    if (cambio && despues) despues();
  }
  function menuArchivo(x, despues) {
    var fijo = esFijo(x), art = tipoArchivo(x.nombre) === 'Artefacto';
    return [{ texto: fijo ? 'Dejar de fijar' : 'Fijar', icono: 'fijar', nota: fijo ? null : art ? 'Queda arriba con su vista previa' : 'Queda arriba de todo', accion: function () {
      var k = relArch(x), f = leerLS(CLAVE_FIJOS, []).filter(function (y) { return y !== k; });
      if (!fijo) {
        f.unshift(k);
        var v = leerLS(CLAVE_VISTOS, {}); if (!v[k]) { v[k] = x.modificado; ponerLS(CLAVE_VISTOS, v); }
      }
      ponerLS(CLAVE_FIJOS, f);
      App.aviso(fijo ? 'Ya no está fijado.' : 'Fijado arriba de todo.');
      if (despues) despues();
    } }].concat(App.menuEntregable(x.agente, x) || []);
  }
  function subArchivo(x) {
    return nombreCarpeta(x.agente) + ' · ' + (cambioDesdeVisto(x) ? 'cambió ' : 'actualizado ') + App.hace(x.modificado);
  }
  function filaArchivo(x, despues) {
    var t = tipoArchivo(x.nombre), cambio = cambioDesdeVisto(x);
    return App.fila({ marca: t === 'Artefacto' ? 'abrir' : t === 'Imagen' ? 'camara' : t === 'Planilla' ? 'planilla' : 'parte',
      titulo: x.nombre, clase: cambio ? 'archivo-cambio' : '', title: x.agente + '/' + x.ruta, sub: subArchivo(x),
      mas: menuArchivo(x, despues), sinPuntos: true, alTocar: function () { abrirArchivoHecho(x, despues); }, etiqueta: 'Abrir ' + x.nombre });
  }
  /* la tarjeta grande de un artefacto fijado: la página dibujada en chico (sin poder tocarla) y abajo quién y cuándo */
  function tarjetaArchivo(x, despues) {
    var k = relArch(x) + '|' + x.modificado, previa = previas[k];
    if (!previa) {
      previa = previas[k] = h('div.hecho-previa', App.cargando(''));
      if (App.ChatRico && App.ChatRico.vistaPrevia) App.ChatRico.vistaPrevia(relArch(x)).then(function (el) { App.vaciar(previa).appendChild(el); },
        function () { App.vaciar(previa).appendChild(h('div.hecho-previa-sin', 'Sin vista previa')); });
    }
    var cambio = cambioDesdeVisto(x), a = App.agente(x.agente);
    var mas = App.botonMas(menuArchivo(x, despues));
    var el = h('div.hecho-viva' + (cambio ? '.archivo-cambio' : ''), { role: 'button', tabindex: '0', 'aria-label': 'Abrir ' + x.nombre,
      onclick: function (ev) { if (ev.target.closest('button')) return; abrirArchivoHecho(x, despues); } },
      previa,
      h('span.hecho-viva-hora', App.hace(x.modificado)),
      h('div.hecho-viva-pie', a ? App.retratoImg(a, 'fila-marca', 64) : h('span.fila-marca.ico', App.icono('abrir')),
        h('div.fila-txt', h('div.fila-tit', x.nombre), h('div.fila-sub', nombreCarpeta(x.agente) + (cambio ? ' · cambió desde que lo abriste' : ''))), mas));
    App.mantener(el, menuArchivo(x, despues), { titulo: x.nombre });
    return el;
  }
  /* de los archivos de las carpetas, los que van a la lista: los que no están en ninguna entrega de las traídas, o que se
     escribieron más de 2 minutos después de esa entrega. Con filtros de quién, tipo y búsqueda (por nombre) */
  function archivosParaLista(archivos, entregas) {
    var enEntrega = {};
    entregas.forEach(function (e) {
      (e.archivos || []).forEach(function (r) { var t = new Date(e.creada).getTime(); if (!enEntrega[r] || enEntrega[r] < t) enEntrega[r] = t; });
    });
    var q = (filtro.q || '').toLowerCase();
    return archivos.filter(function (x) {
      var r = relArch(x), t = enEntrega[r];
      if (t && new Date(x.modificado).getTime() <= t + 120000) return false;
      if (filtro.agente === '__reunion' ? x.agente !== 'reuniones' : filtro.agente && x.agente !== filtro.agente) return false;
      if (filtro.tipo && tipoArchivo(x.nombre) !== filtro.tipo) return false;
      if (q && q.split(/\s+/).some(function (p) { return (x.nombre + ' ' + x.ruta).toLowerCase().indexOf(p) < 0; })) return false;
      return true;
    });
  }

  /* el título del día para la lista por día: Hoy, Ayer, el día de la semana (esta semana) o la fecha. Los formateadores se
     arman una sola vez: toLocaleDateString arma uno nuevo en cada llamada, y con cientos de filas era lo que más tardaba */
  var FMT_DIA = {};
  function fmtDia(clave, op) { return FMT_DIA[clave] || (FMT_DIA[clave] = new Intl.DateTimeFormat('es', op)); }
  function cero(x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); }
  function esHoy(iso) { return cero(new Date(iso)) >= cero(new Date()); }
  function tituloDia(iso) {
    var d = new Date(iso), hoy = new Date();
    var dias = Math.round((cero(hoy) - cero(d)) / 86400000);
    if (dias <= 0) return 'Hoy';
    if (dias === 1) return 'Ayer';
    var t = dias < 7 ? fmtDia('semana', { weekday: 'long' }).format(d)
      : d.getFullYear() === hoy.getFullYear() ? fmtDia('fecha', { day: 'numeric', month: 'long' }).format(d) : fmtDia('anio', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  /* ---------------- filas (la lista, la Bandeja y «Hoy») ---------------- */
  /* las entregas como filas (App.fila) en una caja; las propuestas traen su acción para aprobarla desde acá.
     `alCambiar`: qué repintar después de resolver una. `op.porDia`: en orden de fecha, en «De hoy» y «Antes» y con
     los reportes automáticos de cada día juntos («Hecho»), en vez de lo urgente primero. (Se llama pintarTarjetas por la Bandeja, que la usa así.) */
  function pintarTarjetas(cont, es, alCambiar, op) {
    var porDia = !!(op && op.porDia);
    App.vaciar(cont).classList.add('entregas-filas');
    var hayPropuestas = es.some(function (e) { return e.origen === 'propuesta'; });
    (hayPropuestas ? api().get('/api/acciones').then(function (r) { return r.acciones || []; }).catch(function () { return []; }) : Promise.resolve([])).then(function (acs) {
      var porEntrega = {};
      acs.forEach(function (a) { if (a.entrega) porEntrega[a.entrega] = a; });
      /* primero lo que te pide algo: lo urgente sin ver y las propuestas que esperan tu decisión; después, por fecha */
      var peso = function (e) {
        if (e.estado !== 'sin_revisar') return 2;
        if (e.origen === 'secretaria' && /^Urgente:/.test(e.titulo || '')) return 0;
        var a = porEntrega[e.id];
        return a && a.estado === 'pendiente' ? 1 : 2;
      };
      var orden = es.map(function (e, i) { return [porDia ? 0 : peso(e), i, e]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
      App.vaciar(cont);
      if (!porDia) { cont.appendChild(App.caja(orden.map(function (x) { return filaEntrega(x[2], porEntrega[x[2].id], alCambiar, op); }))); return; }
      /* «De hoy» y «Antes»; los reportes automáticos de un mismo día, juntos en una fila que se abre. Los archivos
         sueltos (Hecho) entran por la fecha en que se tocaron */
      (op.archivos || []).forEach(function (x, i) { orden.push([0, es.length + i, { archivoSuelto: x, creada: x.modificado }]); });
      orden.sort(function (a, b) { return new Date(b[2].creada) - new Date(a[2].creada); });
      var grupos = {}, dia = function (e) { return new Date(e.creada).toDateString(); };
      orden.forEach(function (x) { if (!x[2].archivoSuelto && esReporte(x[2])) (grupos[dia(x[2])] = grupos[dia(x[2])] || []).push(x[2]); });
      /* la fila de los reportes va al final de su día: primero lo que hicieron de verdad */
      var seccion = null, caja = null, diaVa = null, debe = null;
      var soltar = function () { if (debe) filasReportes(debe, porEntrega, alCambiar, op).forEach(function (f) { caja.appendChild(f); }); debe = null; };
      orden.forEach(function (x) {
        var e = x[2], t = esHoy(e.creada) ? 'De hoy' : 'Antes';
        if (dia(e) !== diaVa) { soltar(); diaVa = dia(e); }
        if (t !== seccion) { seccion = t; caja = App.caja([]); cont.appendChild(App.seccion(t, caja)); }
        if (e.archivoSuelto) { caja.appendChild(op.filaArchivo(e.archivoSuelto)); return; }
        var g = esReporte(e) && grupos[dia(e)];
        if (g && g.length > 1) { debe = g; return; }
        caja.appendChild(filaEntrega(e, porEntrega[e.id], alCambiar, op));
      });
      soltar();
    });
  }

  /* «Reportes de Clara» con cuántos son y cuáles («Lo de hoy (2) · Buen día»); al tocarla se abren debajo */
  function filasReportes(g, porEntrega, alCambiar, op) {
    var cuenta = {}, orden = [];
    g.forEach(function (e) {
      var t = App.Propuestas.tituloSecretaria(e).split(',')[0];
      if (!cuenta[t]) { cuenta[t] = 0; orden.push(t); }
      cuenta[t]++;
    });
    var sub = orden.map(function (t) { return cuenta[t] > 1 ? t + ' (' + cuenta[t] + ')' : t; }).join(' · ');
    var hijas = g.map(function (e) { var f = filaEntrega(e, porEntrega[e.id], alCambiar, op); f.classList.add('reporte-hija'); f.hidden = true; return f; });
    var nueva = g.some(function (e) { return e.estado === 'sin_revisar'; });
    var fila = App.fila({ marca: h('span.reportes-n', String(g.length)), titulo: 'Reportes de ' + nombreDe(g[0]), sub: sub, flecha: true,
      clase: 'reportes-fila' + (nueva ? '.nueva' : ''), etiqueta: 'Ver los ' + g.length + ' reportes de ' + nombreDe(g[0]),
      alTocar: function () {
        var abrir = hijas[0].hidden;
        hijas.forEach(function (f) { f.hidden = !abrir; });
        fila.classList.toggle('abierta', abrir);
        fila.setAttribute('aria-expanded', abrir ? 'true' : 'false');
      } });
    fila.setAttribute('aria-expanded', 'false');
    return [fila].concat(hijas);
  }

  /* si lo hecho vive afuera (un doc o una planilla en Drive, un mail en Gmail, un evento): «Abrir en …» va primero en su
     menú. Sale del primer enlace de Google que aparece en lo que dejó, o de la conversación del mail que mandó. */
  var AFUERA = [[/^https:\/\/(docs|drive|sheets)\.google\.com\//, 'Abrir en Drive', 'carpeta'], [/^https:\/\/mail\.google\.com\//, 'Abrir en Gmail', 'mail'],
    [/^https:\/\/calendar\.google\.com\//, 'Abrir en Calendar', 'calendario']];
  function afuera(e, ac) {
    var txt = [ac && ac.resultado, e.resumen, e.texto].filter(Boolean).join(' ');
    var urls = txt.match(/https:\/\/[a-z]+\.google\.com\/[^\s)\]>"'«»]+/g) || [];
    for (var i = 0; i < urls.length; i++) {
      for (var j = 0; j < AFUERA.length; j++) if (AFUERA[j][0].test(urls[i])) return { url: urls[i].replace(/[.,;:]+$/, ''), texto: AFUERA[j][1], icono: AFUERA[j][2] };
    }
    var hilo = ac && ac.mail && ac.estado === 'hecha' && (ac.mail.threadId || ac.mail.hilo);
    if (hilo) return { url: 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(hilo), texto: 'Abrir en Gmail', icono: 'mail' };
    return null;
  }

  function notaFila(e) {
    var q = nombreDe(e);
    return tipoEntrega(e) + ' · ' + (e.origen === 'reunion' ? 'de una reunión' : q === 'Vos' ? 'lo subiste vos' : 'lo dejó ' + q);
  }

  /* una entrega en la lista: quién y hace cuánto; a la derecha UNA cosa: «Listo» (o aprobar la propuesta) si espera algo
     tuyo, el estado si está trabajando, falló o fue reemplazada, o la flecha. Lo demás («Pedir cambios», «Descartar»),
     en su «⋯» */
  function filaEntrega(e, ac, alCambiar, op) {
    var conTipo = !!(op && op.conTipo);
    var pendiente = !!(ac && ac.estado === 'pendiente'), ejecutando = !!(ac && ac.estado === 'ejecutando');
    var despues = function (msg) { if (msg) App.aviso(msg); refrescarUltimas(); if (App.Actividad) App.Actividad.ya(); if (alCambiar) alCambiar(); };
    var ver = function () { if (abiertoPanel()) verEntrega(e.id); else abrir(e.id); };   // desde «Hoy», abre la de la Bandeja
    var principal = null, estado = null, mas = [];
    var boton = function (texto, fn) {
      var b = h('button.btn.chico', { type: 'button', onclick: function () { b.disabled = true; fn(b); } }, texto);
      return b;
    };
    if (pendiente) {
      principal = boton(App.Propuestas.textoAprobar(ac), function (b) {
        App.Propuestas.ejecutar(e.id, ac, 'mandar').then(function () { despues(ac.mail ? 'Mandando la respuesta.' : 'Aprobado: ya se está ejecutando.'); }).catch(function (x) { App.fallo(x); b.disabled = false; });
      });
      if (ac.mail) mas.push({ texto: 'Guardar borrador', icono: 'mail', nota: 'En Gmail, sin mandar', accion: function () {
        App.Propuestas.ejecutar(e.id, ac, 'borrador').then(function () { despues('Guardando el borrador.'); }).catch(App.fallo);
      } });
      mas.push({ texto: 'Descartar', icono: 'cerrar', accion: function () {
        api().post('/api/entregas/' + e.id + '/descartar-accion').then(function (r) { despues(null); App.Propuestas.porQue(r && r.accion); }).catch(App.fallo);
      } });
    } else if (e.estado === 'sin_revisar' && !e.enCambios && !ejecutando) {
      /* resolverla sin abrirla: «Listo» la marca revisada (si es un paso de flujo, el flujo sigue) */
      principal = boton('Listo', function (b) {
        api().post('/api/entregas/' + e.id + '/revisada').then(function (r) { sinRevisar = r.sinRevisar | 0; despues('Listo: «' + tituloLista(e) + '» quedó revisada.'); })
          .catch(function (x) { App.fallo(x); b.disabled = false; });
      });
    } else if (e.enCambios || ejecutando) estado = App.estado('trabajando');
    else if (ac && ac.estado === 'error') estado = App.estado('fallo');
    else if (e.estado === 'cambios') estado = App.estado('reemplazada');
    if (ac && ac.estado === 'hecha') mas.push({ texto: 'Deshacer la acción', icono: 'atras', accion: function () { App.Tarjetas.deshacerAccion(ac, function () { refrescarUltimas(); if (alCambiar) alCambiar(); }); } });
    if (e.estado !== 'cambios' && e.sid && e.agente && !e.enCambios && !pendiente) {
      mas.unshift({ texto: 'Contestar', icono: 'charla', accion: function () { contestarAlAbrir = e.id; ver(); } });
      mas.splice(1, 0, { texto: 'Pedir cambios', icono: 'lapiz', nota: 'Una versión nueva', accion: function () { pedirCambios(e, function () { refrescarUltimas(); if (alCambiar) alCambiar(); }); } });
    }
    /* en «Hecho»: lo que se puede hacer con lo hecho (en el celular, mantener apretada la fila) */
    if (conTipo && e.agente && App.agente(e.agente) && App.Agente && App.Agente.preguntar && !pendiente) {
      mas.push({ texto: 'Preguntar sobre esto', icono: 'charla', nota: 'A ' + nombre(e.agente), accion: function () { App.Agente.preguntar(e.agente, 'Sobre «' + tituloLista(e) + '»: '); } });
    }
    if (conTipo) {
      mas.push({ texto: e.fijada ? 'Dejar de fijar' : 'Fijar', icono: 'fijar', nota: e.fijada ? null : 'Queda arriba de todo', accion: function () {
        api().post('/api/entregas/' + e.id + '/fijar', { fijada: !e.fijada }).then(function () { despues(e.fijada ? 'Ya no está fijada.' : 'Fijada arriba de todo.'); }).catch(App.fallo);
      } });
    }
    var fuera = afuera(e, ac);
    if (fuera) mas.unshift({ texto: fuera.texto, icono: fuera.icono, accion: function () { window.open(fuera.url, '_blank', 'noopener'); } });
    return App.fila({ marca: marcaDe(e), titulo: tituloLista(e), sub: (conTipo && tipoVisible(e) ? tipoVisible(e) + ' · ' : '') + nombreDe(e) + ' · ' + App.hace(e.creada), principal: principal, estado: estado,
      flecha: !principal && !estado, mas: mas.length ? mas : null, notaMas: notaFila(e), sinPuntos: conTipo, alTocar: ver, etiqueta: 'Abrir «' + tituloLista(e) + '»',
      clase: 'entrega-fila-ui' + (e.estado === 'sin_revisar' ? '.nueva' : '') });
  }

  /* el título en palabras para la lista: sin «Propuesta:» y con el día del reporte o la carpeta importada */
  function tituloLista(e) {
    if (e.origen === 'propuesta') return String(e.titulo || '').replace(/^Propuesta:\s*/, '');
    if (e.origen === 'secretaria') return App.Propuestas.tituloSecretaria(e);
    var imp = e.origen === 'importacion' && /las notas de «(.+?)» a mi memoria/.exec(e.texto || e.resumen || '');
    return imp ? 'Importé tus notas de «' + imp[1] + '»' : e.titulo;
  }

  /* ---------------- panel: detalle ---------------- */
  function verEntrega(id) {
    var cambio = abierta !== id;
    abierta = id;
    if (enCaja && !enCaja.cont.isConnected) enCaja = null;
    if (enCaja) { /* en la Bandeja: ni cambia el panel ni la ruta */ }
    else if (!abiertoPanel()) App.abrirDerecho('entregables'); else if (cambio) App.Nav.alAbrir('entregables');
    App.vaciar(der()).appendChild(App.cargando('Trayendo la entrega…'));
    api().get('/api/entregas/' + id).then(function (r) { if (abierta === id) pintarDetalle(r.entrega); })
      .catch(function (e) { App.fallo(e); pintarLista(); });
  }

  /* de dónde salió, para el «⋯»: la reunión (actas y encargos `encargo:<reunión>:<n>`; los `coord:xxxx` del coordinador no) y la tarea */
  function itemsOrigen(e) {
    var it = [];
    var reu = e.origen === 'reunion' ? e.ref : (e.origen === 'encargo' && (e.ref || '').indexOf('encargo:') === 0 ? (e.ref.split(':')[1] || '') : '');
    if (reu && App.Reunion && App.Reunion.ver) it.push({ texto: 'Ver la reunión', icono: 'reunion', accion: function () { App.Reunion.ver(reu); } });
    if (e.origen === 'tarea' && e.agente) it.push({ texto: 'Ver la tarea', icono: 'reloj', accion: function () { if (e.ref) App.Agente.verTarea(e.ref); else App.Agente.abrir(e.agente, 'tareas'); } });
    if (e.origen === 'proyecto' && e.ref && App.Proyectos) it.push({ texto: 'Ver el proyecto', icono: 'bandera', accion: function () { App.Proyectos.ver(e.ref); } });
    return it;
  }

  /* el nombre del archivo; si dos se llaman igual, con la carpeta que los distingue */
  function nombreCorto(rel, todos) {
    var n = rel.split('/').pop();
    var iguales = todos.filter(function (x) { return x.split('/').pop() === n; }).length > 1;
    return iguales ? rel.split('/').slice(-2).join('/') : n;
  }

  /* la carpeta de los archivos de una entrega: en la app, el Finder; en el navegador, Archivos › Carpeta de la oficina ahí */
  function mostrarCarpeta(rel) {
    if (App.nativo.disco && App.E.carpeta) { App.nativo.revelar(App.E.carpeta.replace(/\/$/, '') + (rel ? '/' + rel : '')); return; }
    App.Nav.ir('#/archivos/carpeta' + (rel ? '/' + rel.split('/').map(encodeURIComponent).join('/') : ''));
  }

  function abrirArchivo(rel, e) {
    if (e && App.Revisar && App.Revisar.tipo(rel) !== 'otro') { revisar(e, rel); return; }
    App.abrirArchivoOficina(rel);
  }

  /* el título y la línea de quién y cuándo (propuestas y reportes de la secretaría: en palabras) */
  function tituloDetalle(e) {
    if (e.origen === 'propuesta') return String(e.titulo || '').replace(/^Propuesta:\s*/, '');
    if (e.origen === 'secretaria') return App.Propuestas.tituloSecretaria(e);
    if (e.origen === 'importacion') { var imp = App.Propuestas.parsearImportacion(e.texto); if (imp) return 'Importé tus notas de «' + imp.carpeta + '»'; }
    return e.titulo;
  }
  function quienCuando(e) {
    if (e.origen === 'propuesta') return nombreDe(e) + ' te lo propone · ' + App.hace(e.creada);
    if (e.origen === 'secretaria' && /^Urgente:/.test(e.titulo || '')) return nombreDe(e) + ' te avisa ya · ' + App.hace(e.creada);
    if (e.origen === 'secretaria' && App.Propuestas.esResumen(e)) return nombreDe(e) + ' · tu resumen de la mañana · ' + App.hace(e.creada);
    if (e.origen === 'secretaria' && App.Propuestas.esAntes(e)) return nombreDe(e) + ' te avisa · ' + App.hace(e.creada);
    if (e.origen === 'secretaria') return nombreDe(e) + ' · revisó ' + App.hace(e.creada);
    return nombreDe(e) + ' · ' + App.hace(e.creada);
  }
  /* el estado de la cabecera: lo que pasa ahora (haciendo cambios, una acción que espera o corre) y si no, si la revisaste */
  function estadoDe(e, ac) {
    if (e.enCambios) return App.estado('trabajando', { texto: 'Haciendo cambios' });
    if (ac && ac.estado === 'pendiente') return App.estado('te_espera');
    if (ac && ac.estado === 'ejecutando') return App.estado('trabajando');
    if (ac && ac.estado === 'error') return App.estado('fallo');
    if (e.estado === 'sin_revisar') return App.estado('te_espera');
    if (e.estado === 'revisada') return App.estado('revisada');
    return App.estado('reemplazada', { title: 'Hay una versión nueva con los cambios que pediste' });
  }
  /* el renglón al pie del «⋯»: de dónde salió y lo que no hace falta ver siempre */
  function notaDe(e) {
    var partes = [origenTxt(e.origen)];
    if (e.padre) partes.push('versión con cambios');
    if (e.retoques && e.retoques.length) partes.push('retocada a mano');
    if (typeof e.costo === 'number' && e.costo > 0) partes.push('costó ≈ US$ ' + e.costo.toFixed(2).replace('.', ','));
    return partes.join(' · ');
  }

  /* El detalle: volver arriba; el título entero; una línea con quién, hace cuánto y el estado; lo que espera algo tuyo
     (una espera, la acción propuesta); los archivos en una caja; el texto en tamaño de lectura; abajo hasta dos o tres
     botones y todo lo demás en el «⋯» de la cabecera. */
  function pintarDetalle(e) {
    if (!abiertoPanel() || abierta !== e.id) return;
    var cuerpo = h('div.cuerpo-panel.entrega'), pie = h('div.der-pie');
    var bloqueAviso = h('div'), bloqueEspera = h('div'), bloqueAccion = h('div');
    var volver = donde === 'archivos' ? { texto: 'Hecho', titulo: 'Volver a todo lo hecho', accion: function () { App.Nav.ir('#/hecho'); } }
      : { texto: 'Para revisar', titulo: 'Volver a la lista', accion: function () { App.Nav.ir('#/bandeja/revisar'); } };
    /* abierta desde otra sección («Ver completo» en Hablar): el «‹» vuelve allá */
    var vuelta = App.Nav.volverDe && App.Nav.volverDe('#/hecho/' + e.id);
    if (vuelta) volver = vuelta;
    var ag = e.agente && App.agente(e.agente);
    /* flujo, acción y charla de origen llegan aparte: el «⋯» se arma al tocarlo, con lo que haya */
    var extra = { corrida: null, accion: null, charla: null, sobrantes: [] };
    var cab = App.cabPanel({ titulo: tituloDetalle(e), sub: quienCuando(e), estado: estadoDe(e, null), volver: enCaja && !vuelta ? null : volver, sinVolver: !!enCaja && !vuelta,
      icono: ag && e.origen !== 'reunion' ? ag : e.origen === 'reunion' ? 'reunion' : e.origen === 'flujo' ? 'flujo' : 'libro',
      mas: function () { return itemsMas(e, extra); }, notaMas: function () { return notaDe(e); } });
    /* el «‹» que vuelve a otra sección se ve también en la compu (la de la propia lista se esconde: está el panel) */
    var vb = vuelta && cab.querySelector(':scope > .volver'); if (vb) vb.classList.add('volver-fijo');
    App.add(App.vaciar(der()), cab, h('div.der-cuerpo', cuerpo), pie);
    App.add(cuerpo, bloqueAviso, bloqueEspera, bloqueAccion);
    /* una tarea que salió de una charla: «Ver la charla con…» en el «⋯» */
    if (e.origen === 'tarea' && e.ref) api().get('/api/tareas/' + encodeURIComponent(e.ref)).then(function (r) {
      var t = r.tarea;
      if (t && t.charla && t.origen && t.origen.chat && abierta === e.id) extra.charla = t;
    }).catch(function () { /* la tarea ya no está: sin enlace */ });
    if (e.enCambios) {
      App.add(bloqueAviso, App.avisoCaja('info', nombre(e.agente) + ' está haciendo los cambios. La versión nueva aparece sola.', { giro: true }));
      vigilarCambios(e.id);
    }
    /* el mismo archivo dos veces (el acta y la salida de una reunión pueden ser el mismo) va una sola */
    if (e.archivos) e.archivos = e.archivos.filter(function (x, i, a) { return a.indexOf(x) === i; });
    /* en un acta de reunión lo que importa es lo que se decidió: los archivos van al pie */
    var alPie = e.origen === 'reunion', cajaArchivos = h('div');
    if (!alPie) App.add(cuerpo, cajaArchivos);
    if (e.archivos && e.archivos.length) {
      /* una fila por archivo (la ruta va en el title); tocarla lo abre (o lo revisa, si se puede ver); «Revisar» arriba */
      var notas = App.Revisar ? App.Revisar.cuantasNotas(e) : 0;
      var revisarBtn = App.Revisar && App.Revisar.conVista(e).length ? h('button.btn.chico', { type: 'button', title: 'Ver los archivos tal cual quedan y marcar qué cambiar', onclick: function () { revisar(e); } },
        App.icono('lapiz'), notas ? 'Revisar · ' + plural(notas, 'nota', 'notas') : 'Revisar') : null;
      App.add(cajaArchivos, App.seccion(plural(e.archivos.length, 'archivo', 'archivos'), App.caja(e.archivos.map(function (rel) {
        var guardado = enBiblioteca(e, rel);
        return App.fila({ marca: 'parte', titulo: nombreCorto(rel, e.archivos), title: rel, etiqueta: 'Abrir ' + nombreCorto(rel, e.archivos),
          sub: guardado && App.Biblioteca ? h('button.enlace-fila', { type: 'button', title: 'Ver la copia en la biblioteca', onclick: function (ev) { ev.stopPropagation(); App.Biblioteca.abrir(guardado.slug); } },
            App.icono('libro'), 'En la biblioteca') : null,
          alTocar: function () { abrirArchivo(rel, e); } });
      })), { accion: revisarBtn }));
    }
    /* la versión con cambios: lo que pediste con notas sobre la anterior */
    var pediste = h('div');
    App.add(cuerpo, pediste);
    if (e.padre) api().get('/api/entregas/' + e.padre).then(function (r) {
      var ns = (r.entrega && r.entrega.notas) || [];
      if (!ns.length || abierta !== e.id) return;
      App.add(pediste, App.seccion('Lo que pediste', h('ol.entrega-pediste', ns.map(function (n) {
        var a = n.ancla || {};
        return h('li', a.cita ? h('span.suave', '«' + a.cita + '»: ') : null, n.texto);
      }))));
    }).catch(function () { /* sin la anterior: no se muestra */ });
    /* el texto: en una propuesta, solo si no hay acción (la acción ya dice lo mismo); en un reporte de la secretaría,
       armado por secciones si sigue el formato */
    var textoCaja = h('div');
    App.add(cuerpo, textoCaja);
    if (alPie) App.add(cuerpo, cajaArchivos);
    var pintarTexto = function (accion, propuestas) {
      App.vaciar(textoCaja);
      if (e.origen === 'propuesta' && accion) return;
      var resumen = e.origen === 'secretaria' && App.Propuestas.esResumen(e);
      var armado = e.origen === 'secretaria' ? App.Propuestas.reporte(e.texto || '', resumen ? [] : propuestas, { ver: function (id) { App.Nav.ir('#/bandeja/revisar/' + id); },
          solas: resumen ? propuestas : null,
          temas: memoriaSec.temas, preguntas: memoriaSec.preguntas, sid: e.sid, agente: e.agente,
          verTema: function (slug, titulo) { verMemoria('temas', slug, titulo); }, alCambiar: function () { leerMemoriaSec(accion, propuestas); } })
        : e.origen === 'importacion' ? App.Propuestas.importacion(e.texto || '', importacion)
        : e.origen === 'proyecto' && App.Proyectos ? App.Proyectos.revision(e) : null;
      if (armado) { App.add(textoCaja, h('div.entrega-texto', armado)); return; }
      /* un acta de reunión: con las piezas de la reunión (resumen, decisiones, pendientes con sus botones); si la reunión
         ya no está, el documento */
      if (e.origen === 'reunion' && e.ref && App.Reunion && App.Reunion.acta) {
        App.add(textoCaja, h('div.entrega-texto', App.Reunion.acta(e.ref, function (caja) {
          App.add(caja, App.htmlSeguro(h('div.md-doc.entrega-doc.lectura'), App.markdown(e.texto || '(sin texto)')));
        })));
        return;
      }
      var doc = App.htmlSeguro(h('div.md-doc.entrega-texto.entrega-doc.lectura'), App.markdown(e.texto || '(sin texto)'));
      App.add(textoCaja, conPregunta(e, doc, extra) || vistaArmada(e, doc) || vistaSuelta(e, doc) || doc);
    };
    /* un reporte de la secretaría: sus temas, para ver qué «Para hacer» sigue y contestarle desde acá, y lo que preguntó
       en la corrida del reporte (las preguntas de su conversación) */
    var memoriaSec = { temas: null, preguntas: [] };
    var leerMemoriaSec = function (accion, propuestas) {
      var preg = e.sid ? api().get('/api/charlas/tarjetas', { session: e.sid }).then(function (r) {
        return (r.tarjetas || []).filter(function (t) { return t.tipo === 'pregunta'; });
      }).catch(function () { return memoriaSec.preguntas; }) : Promise.resolve([]);
      return Promise.all([api().get('/api/secretaria/memoria').catch(function () { return null; }), preg]).then(function (x) {
        if (!abiertoPanel() || abierta !== e.id) return;
        if (x[0]) memoriaSec.temas = x[0].temas || [];   // sin memoria: las filas quedan sin seguimiento
        memoriaSec.preguntas = x[1];
        pintarTexto(accion, propuestas);
      });
    };
    /* una importación: con los temas y fichas que dejó, para abrirlos desde acá */
    var importacion = { ver: verMemoria, abrirMemoria: App.SecretariaMemoria ? function () { App.SecretariaMemoria.verMemoria(); } : null };
    if (e.origen !== 'propuesta' && e.origen !== 'secretaria') pintarTexto(null, []);
    /* una «Acción aprobada»: la acción que ejecutó con la forma de la propuesta (ticket, tabla…) y lo que contó como resultado */
    var idAcc = e.origen === 'accion' && /^accion:(\d+)$/.exec(e.ref || '');
    if (idAcc) api().get('/api/acciones', { id: idAcc[1] }).then(function (r) {
      var ac = r.accion;
      if (!ac || !abiertoPanel() || abierta !== e.id) return;
      if (ac.entrega) extra.propuesta = ac.entrega;
      App.add(App.vaciar(textoCaja), cajaAccion(ac, estadoAccion(ac), e.texto || ac.resultado || ''));
    }).catch(function () { /* sin la acción: queda el texto */ });
    var idImp = e.origen === 'importacion' && /^importar:(\d+)$/.exec(e.ref || '');
    if (idImp) Promise.all([
      api().get('/api/secretaria/memoria/importar/' + idImp[1]),
      api().get('/api/secretaria/memoria')
    ]).then(function (r) {
      if (!abiertoPanel() || abierta !== e.id) return;
      importacion.importacion = r[0]; importacion.memoria = r[1];
      pintarTexto(null, []);
    }).catch(function () { /* sin secretaría o sin la importación: queda el resumen */ });
    /* flujo y acción llegan aparte: hasta entonces el pie queda vacío, para no ofrecer «Listo» sobre una propuesta sin resolver */
    Promise.all([
      api().get('/api/flujos/corridas', { entrega: e.id, estado: 'todas' }).then(function (r) { return (r.corridas || [])[0] || null; }).catch(function () { return null; }),
      api().get('/api/acciones', { entrega: e.id }).then(function (r) { return r.accion || null; }).catch(function () { return null; }),
      api().get('/api/esperas', { entrega: e.id, estado: 'todas' }).then(function (r) { return r.esperas || []; }).catch(function () { return []; }),
      e.origen === 'secretaria' ? accionesDelReporte(e) : Promise.resolve([])
    ]).then(function (r) {
      if (!abiertoPanel() || abierta !== e.id) return;
      extra.corrida = r[0]; extra.accion = r[1];
      cab.ponerEstado(estadoDe(e, extra.accion));
      if (e.origen === 'propuesta' || e.origen === 'secretaria') pintarTexto(r[1], r[3]);
      else if (pasoAprobacion(e, extra)) pintarTexto(null, []);   // las opciones pasan a aprobar el paso con la elegida
      if (e.origen === 'secretaria') leerMemoriaSec(r[1], r[3]);
      pintarEspera(e, r[2], bloqueEspera);
      pintarAccion(e, extra.accion, bloqueAccion);
      pintarPie(e, extra, pie);
      if (extra.accion && extra.accion.estado === 'ejecutando') vigilarAccion(e.id);
    });
  }

  /* todo lo que no va a la vista, para el «⋯» de la cabecera (se arma al tocarlo) */
  function itemsMas(e, extra) {
    var it = extra.sobrantes.slice();   // lo que en el celular no entró en el pie
    var c = extra.corrida;
    if (c) it.push({ texto: 'Ver el flujo «' + (c.nombre || c.flujoNombre || 'del que salió') + '»', icono: 'flujo', nota: c.total ? 'paso ' + (c.paso + 1) + ' de ' + c.total : null,
      accion: function () { if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(c.id); } });
    it = it.concat(itemsOrigen(e));
    if (extra.charla) it.push({ texto: 'Ver la charla con ' + extra.charla.charla.nombre, icono: 'charla', accion: function () { App.Agente.abrirSesion(extra.charla.charla.agente, extra.charla.origen.chat); } });
    if (extra.propuesta) it.push({ texto: 'Ver la propuesta', icono: 'chispa', accion: function () { verEntrega(extra.propuesta); } });
    if (e.archivos && e.archivos.length) {
      var carpeta = e.archivos[0].split('/').slice(0, -1).join('/');
      it.push({ texto: App.nativo.disco ? 'Mostrar ' + App.nativo.enExplorador : 'Ver la carpeta', icono: 'carpeta', accion: function () { mostrarCarpeta(carpeta); } });
    }
    var ac = extra.accion, libre = !e.enCambios && !(ac && (ac.estado === 'pendiente' || ac.estado === 'ejecutando'));
    if (e.estado === 'sin_revisar' && libre && guardables(e).length) {
      var paso = pasoAprobacion(e, extra);
      it.push({ texto: 'Listo y a la biblioteca', icono: 'libro', accion: function () { hojaBiblioteca(e, true, paso); } });
    }
    if (e.estado === 'revisada' && guardables(e).some(function (rel) { return !enBiblioteca(e, rel); })) {
      it.push({ texto: 'Guardar en la biblioteca', icono: 'libro', accion: function () { hojaBiblioteca(e, false); } });
    }
    if (e.estado === 'revisada') it.push({ texto: 'Marcar sin revisar', icono: 'recargar', accion: function () { marcar(e, 'sin-revisar'); } });
    return it;
  }
  function pasoAprobacion(e, extra) { return !!(extra.corrida && extra.corrida.pasoEstado === 'esperando_aprobacion' && extra.corrida.entrega === e.id); }

  /* una entrega en texto que termina preguntando qué hacer («¿Qué hago?» + opciones numeradas): con la forma de las
     propuestas (etiqueta, contexto, opciones como tarjetas y las aclaraciones chicas abajo), en vez del texto suelto.
     Elegir una opción se la contesta al agente en la misma conversación (App.Contestar); si es el paso de un flujo
     que espera tu aprobación, elegirla ES aprobar: el paso queda listo y el siguiente sigue con esa opción. */
  function conPregunta(e, doc, extra) {
    var hijos = Array.prototype.slice.call(doc.children), iLista = -1;
    for (var i = 1; i < hijos.length; i++) {
      var prev = hijos[i - 1];
      if (hijos[i].tagName === 'OL' && prev.tagName === 'P' && /\?\s*$/.test(prev.textContent || '') && hijos[i].children.length >= 2) { iLista = i; break; }
    }
    if (iLista < 0) return null;
    var pregunta = hijos[iLista - 1], lista = hijos[iLista];
    var md = function (nodos) {
      if (!nodos.length) return null;
      var d = h('div.md-doc.md.preg-md');
      nodos.forEach(function (n) { d.appendChild(n); });
      return d;
    };
    var antes = hijos.slice(0, iLista - 1), despues = hijos.slice(iLista + 1);
    var aprueba = !!extra && pasoAprobacion(e, extra) && e.estado === 'sin_revisar' && !e.enCambios;
    var puede = aprueba || (e.estado === 'sin_revisar' && !!e.sid && !!e.agente && !e.enCambios && !App.Contestar.de(envioDe(e).clave));
    if (aprueba) extra.opciones = true;
    var elegir = function (n, li, btn) {
      var txt = (li.textContent || '').replace(/\s+/g, ' ').trim();
      if (aprueba) return App.confirmar('¿Aprobás con la opción ' + n + '? El flujo sigue con esa.', txt, 'Aprobar y seguir').then(function (si) {
        if (!si) return;
        btn.disabled = true;
        api().post('/api/entregas/' + e.id + '/revisada', { eleccion: n + '. ' + txt }).then(function (r) {
          sinRevisar = r.sinRevisar | 0;
          refrescarUltimas(); if (App.Actividad) App.Actividad.ya();
          App.aviso('Aprobada la opción ' + n + ': el flujo sigue con esa.');
          siguienteOLista(e.id);
        }).catch(function (x) { App.fallo(x); btn.disabled = false; });
      });
      App.confirmar('¿Le contestás a ' + nombre(e.agente) + ' con la opción ' + n + '?', txt, 'Contestar').then(function (si) {
        if (!si) return;
        btn.disabled = true;
        App.Contestar.mandar(envioDe(e), 'Elijo la opción ' + n + ': ' + txt);
        App.aviso('Le contestaste a ' + nombre(e.agente) + ': opción ' + n + '.');
      });
    };
    var opciones = Array.prototype.slice.call(lista.children).map(function (li, k) {
      var n = k + 1, cuerpo = h('div.md-doc.md.preg-op-txt');
      while (li.firstChild) cuerpo.appendChild(li.firstChild);
      var fila = h(puede ? 'button.preg-op.elegible' : 'div.preg-op', puede ? { title: aprueba ? 'Aprobar con esta opción y seguir' : 'Contestarle con esta opción' } : null, h('span.preg-num', String(n)), cuerpo);
      if (puede) fila.onclick = function () { elegir(n, cuerpo, fila); };
      return fila;
    });
    var notas = despues.map(function (n) {
      return n.tagName === 'P' ? h('div.prop-nota', App.icono('alerta'), h('span', Array.prototype.slice.call(n.childNodes))) : md([n]);
    });
    return h('div.entrega-accion.prop-caja.preg-caja',
      h('div.prop-cab', h('span.prop-tag.pregunta', App.icono('charla'), 'Pregunta'),
        e.estado === 'sin_revisar' ? App.estado('te_espera') : null),
      antes.length ? h('div.preg-contexto', md(antes)) : null,
      h('div.preg-titulo', Array.prototype.slice.call(pregunta.childNodes)),
      h('div.preg-ops', opciones),
      aprueba ? h('div.preg-pista.suave', 'Tocá la que querés: se aprueba con esa y el flujo sigue.') : App.Contestar.hecho(envioDe(e).clave),
      notas.length ? h('div.preg-notas', notas) : null);
  }

  /* una entrega en texto con secciones y listas (los informes de las tareas programadas: «## Mamá, dom 29/11»,
     «### Urgente: …», viñetas con «**Valsartán:** …» y una pregunta al final): con la forma de los reportes de la
     secretaría (secciones con su tono, cada viñeta como tarjeta y la pregunta en su caja con «Contestar»), en vez del
     markdown suelto. Si el texto no tiene secciones con listas, null (queda el markdown de siempre). */
  var TONOS = [['urg', /urgente|ya mismo|sin falta|vencid|se termin|se acaba/i, 'alerta'],
    ['aviso', /confirmar|revisar|atenci[oó]n|\bojo\b|pendiente|a tener en cuenta|pr[oó]ximo/i, 'reloj'],
    ['ok', /listo|en orden|sin novedad|al d[ií]a|todo bien|resuelto|hecho/i, 'ok']];
  function tonoDe(txt) {
    for (var i = 0; i < TONOS.length; i++) if (TONOS[i][1].test(txt)) return TONOS[i];
    return null;
  }
  function vistaArmada(e, doc) {
    var hijos = Array.prototype.slice.call(doc.children);
    var esLista = function (n) { return n.tagName === 'UL' || n.tagName === 'OL'; };
    var esTitulo = function (n) {
      if (/^H[1-6]$/.test(n.tagName)) return true;
      var t = (n.textContent || '').trim();   /* un renglón todo en negrita: «**Urgente: …**» */
      return n.tagName === 'P' && n.children.length === 1 && /^(B|STRONG)$/.test(n.firstElementChild.tagName) && t === n.firstElementChild.textContent.trim() && t.length < 90 && !/\?$/.test(t);
    };
    if (!hijos.some(esTitulo) || !hijos.some(esLista)) return null;
    var nodos = function (n) { return Array.prototype.slice.call(n.childNodes); };
    var caja = h('div.rep.vis'), i = 0;
    /* el título del informe: un encabezado arriba de otro encabezado («## Mamá, dom 29/11» y después «### Urgente») */
    if (/^H[1-6]$/.test(hijos[0].tagName) && hijos[1] && esTitulo(hijos[1])) { caja.appendChild(h('div.vis-titulo', nodos(hijos[0]))); i = 1; }
    /* la pregunta del final («¿Qué fecha es…? Si ya sabés…»): en su caja, para contestarle desde acá */
    var ult = hijos[hijos.length - 1], pregunta = null;
    if (ult.tagName === 'P' && /\?/.test(ult.textContent || '')) { pregunta = ult; hijos = hijos.slice(0, -1); }
    var destino = caja, tono = null;
    var tarjeta = function (li) {
      var subs = Array.prototype.slice.call(li.children).filter(esLista);
      subs.forEach(function (s) { li.removeChild(s); });
      var cuerpo = h('div.md-doc.md.vis-txt'), tit = null;
      nodos(li).forEach(function (n) { cuerpo.appendChild(n); });
      /* «**Valsartán:** alcanza hasta…» → «Valsartán» de título y el resto abajo */
      var f = cuerpo.firstChild;
      if (f && f.nodeType === 1 && /^(B|STRONG)$/.test(f.tagName)) {
        var t = f.textContent.trim(), sig = f.nextSibling;
        if (/:$/.test(t)) { tit = t.replace(/\s*:$/, ''); cuerpo.removeChild(f); }
        else if (sig && sig.nodeType === 3 && /^\s*:/.test(sig.nodeValue)) { tit = t; cuerpo.removeChild(f); sig.nodeValue = sig.nodeValue.replace(/^\s*:/, ''); }
        if (tit && cuerpo.firstChild && cuerpo.firstChild.nodeType === 3) cuerpo.firstChild.nodeValue = cuerpo.firstChild.nodeValue.replace(/^\s+/, '');
      }
      var notas = [];
      subs.forEach(function (s) { Array.prototype.slice.call(s.children).forEach(function (x) {
        notas.push(h('div.vis-nota', h('span.rep-punto'), h('div.md-doc.md.min', nodos(x))));
      }); });
      var sub = notas.length ? h('div.vis-notas', notas) : null;
      /* una viñeta sin título es un comentario: va suelta, sin tarjeta */
      if (!tit) return h('div.rep-item.vis-suelto', h('span.rep-punto'), h('div.min', cuerpo, sub), h('span'));
      return h('div.vis-item' + (tono ? '.' + tono[0] : ''), h('div.vis-item-tit', tit), cuerpo, sub);
    };
    for (; i < hijos.length; i++) {
      var n = hijos[i];
      if (esTitulo(n)) {
        tono = tonoDe(n.textContent || '');
        destino = h('div.rep-lista');
        caja.appendChild(h('section.rep-sec.vis-sec' + (tono ? '.' + tono[0] : ''),
          h('h3', tono ? App.icono(tono[2]) : null, h('span', nodos(n))), destino));
      } else if (esLista(n)) {
        Array.prototype.slice.call(n.children).forEach(function (li) { destino.appendChild(tarjeta(li)); });
      } else {
        var d = h('div.md-doc.md' + (destino === caja ? '.rep-resumen' : '.vis-txt'));
        d.appendChild(n); destino.appendChild(d);
      }
    }
    if (pregunta) caja.appendChild(cajaPregunta(e, pregunta));
    return h('div.entrega-texto', caja);
  }
  /* la pregunta del agente en su caja, con «Contestar» ahí mismo (App.Contestar: sigue la charla, como en la secretaría) */
  function cajaPregunta(e, p) {
    var puede = e.estado === 'sin_revisar' && !!e.sid && !!e.agente && !e.enCambios;
    return h('div.vis-pregunta',
      h('div.prop-cab', h('span.prop-tag.pregunta', App.icono('charla'), 'Te pregunta')),
      h('div.md-doc.md.vis-txt', Array.prototype.slice.call(p.childNodes)),
      puede ? App.Contestar.boton(Object.assign(envioDe(e), { primario: true })) : null);
  }
  /* contestarle a una entrega: en su charla (la de la entrega), con lo mismo que la secretaría (contestar.js) */
  function envioDe(e) {
    return { clave: 'entrega:' + e.id, agente: e.agente, sid: e.sid, nombre: nombre(e.agente),
      alMandar: function () { if (abierta === e.id && abiertoPanel()) verEntrega(e.id); },
      alResponder: function () { if (abierta === e.id && abiertoPanel()) verEntrega(e.id); } };
  }
  var contestarAlAbrir = null;   // «Contestar» desde el «⋯» de la lista: la entrega se abre con el campo listo
  /* una entrega corta en párrafos sueltos, sin títulos ni listas (p. ej. «No hay turno cargado. ¿Qué fecha tiene?…»):
     cada párrafo en su tarjeta y el que pregunta (el más de abajo con «?», esté donde esté) en la caja «Te pregunta»,
     en su lugar para que el resto se siga leyendo en orden. Solo si es corta (hasta 6 párrafos y 1200 letras) y sin
     archivos: un documento o un acta largos siguen como texto de lectura. */
  function vistaSuelta(e, doc) {
    var hijos = Array.prototype.slice.call(doc.children);
    if (!hijos.length || hijos.length > 6 || (e.archivos && e.archivos.length)) return null;
    if (!hijos.every(function (n) { return n.tagName === 'P'; })) return null;
    if ((doc.textContent || '').length > 1200) return null;
    var pregunta = null;
    for (var i = hijos.length - 1; i >= 0; i--) if (/\?/.test(hijos[i].textContent || '')) { pregunta = hijos[i]; break; }
    var caja = h('div.rep.vis'), lista = null;
    hijos.forEach(function (n) {
      if (n === pregunta) { caja.appendChild(cajaPregunta(e, n)); lista = null; return; }
      if (!lista) { lista = h('div.rep-lista'); caja.appendChild(lista); }
      var d = h('div.md-doc.md.vis-txt'); d.appendChild(n);
      lista.appendChild(h('div.vis-item', d));
    });
    return h('div.entrega-texto', caja);
  }

  /* ---------------- esperas entre agentes (docs/plan-dependencias.md) ---------------- */
  function despuesDeEspera(e, msg) {
    if (msg) App.aviso(msg);
    refrescarUltimas(); if (App.Actividad) App.Actividad.ya();
    verEntrega(e.id);
  }

  /* una v1 con espera abierta: a quién espera y qué se puede hacer; una v2: de qué colega llegó lo que faltaba */
  function pintarEspera(e, esperas, caja) {
    App.vaciar(caja);
    var filas = [], pendientes = [];
    (esperas || []).forEach(function (x) {
      if (x.entregaParcial === e.id && (x.estado === 'esperando' || x.estado === 'lista' || x.estado === 'relanzada' || x.estado === 'fallida')) {
        var pedidoFallo = x.pedido && x.pedido.estado === 'fallido' && x.estado === 'esperando';
        var titulo = x.estado === 'esperando' ? 'Espera a ' + x.esperaANombre
          : x.estado === 'lista' ? 'Ya llegó lo de ' + x.esperaANombre
          : x.estado === 'relanzada' ? x.agenteNombre + ' rehace la versión completa'
          : 'No se pudo hacer la versión completa';
        var sub = x.estado === 'esperando' ? x.que + ' · ' + App.hace(x.creada) + (x.vencida ? ' · ya pasó el plazo' : '') + (pedidoFallo ? ' · el pedido falló' : '')
          : x.estado === 'lista' ? '«' + x.que + '»: ' + x.agenteNombre + ' va a rehacer la versión completa.'
          : x.estado === 'relanzada' ? 'Con lo de ' + x.esperaANombre + '…'
          : (x.motivo || 'Probá de nuevo.');
        var seguir = { texto: 'Seguir sin esperar', accion: function () {
          api().post('/api/esperas/' + x.id + '/seguir').then(function () { despuesDeEspera(e, 'Listo: ' + x.agenteNombre + ' sigue sin esperar.'); }).catch(App.fallo);
        } };
        var cancelar = { texto: 'Cancelar la espera', icono: 'cerrar', accion: function () {
          api().post('/api/esperas/' + x.id + '/cancelar').then(function () { despuesDeEspera(e, 'Espera cancelada.'); }).catch(App.fallo);
        } };
        var reintentar = { texto: pedidoFallo ? 'Reintentar el pedido' : 'Reintentar', accion: function () {
          api().post('/api/esperas/' + x.id + '/reintentar').then(function () { despuesDeEspera(e, pedidoFallo ? 'Se volvió a lanzar el pedido.' : 'Se vuelve a intentar.'); }).catch(App.fallo);
        } };
        var acc = [];
        if (pedidoFallo || x.estado === 'fallida') acc.push(reintentar);
        if (x.estado === 'esperando' || x.estado === 'lista') acc.push(seguir, cancelar);
        var principal = acc[0] ? h('button.btn.chico', { type: 'button', onclick: function () { acc[0].accion(); } }, acc[0].texto) : null;
        var a = x.esperaA && App.agente(x.esperaA);
        pendientes.push(App.fila({ marca: a || 'reloj', titulo: titulo, sub: sub, principal: principal, mas: acc.slice(1),
          estado: !principal && x.estado === 'relanzada' ? App.estado('trabajando') : null }));
      }
      if (x.entregaParcial === e.id && x.estado === 'hecha' && x.entregaNueva && x.entregaNueva !== e.id) {
        filas.push(App.avisoCaja('info', [h('b', 'Ya está la versión completa. '), 'Llegó lo de ' + x.esperaANombre + ' y ' + x.agenteNombre + ' rehízo esta entrega.'],
          { acciones: [h('button.btn.chico', { type: 'button', onclick: function () { verEntrega(x.entregaNueva); } }, 'Ver la versión completa')] }));
      }
      if (x.entregaNueva === e.id) {
        filas.push(App.avisoCaja('info', 'Llegó lo de ' + x.esperaANombre + ' («' + x.que + '») y esta es la versión completa.',
          { acciones: x.entregaLlegada ? [h('button.btn.chico', { type: 'button', onclick: function () { verEntrega(x.entregaLlegada); } }, 'Ver lo que entregó ' + x.esperaANombre)] : null }));
      }
    });
    if (pendientes.length) filas.unshift(App.seccion('En espera', App.caja(pendientes)));
    App.add(caja, filas.length > 1 ? h('div.entrega-bloques', filas) : filas);
    /* mientras la espera siga abierta, se vuelve a mirar cada 4 s: cuando llega lo que faltaba, el bloque se actualiza solo */
    var abiertas = (esperas || []).some(function (x) { return x.entregaParcial === e.id && (x.estado === 'esperando' || x.estado === 'lista' || x.estado === 'relanzada'); });
    var firma = function (l) { return JSON.stringify((l || []).map(function (x) { return [x.id, x.estado, x.pedido && x.pedido.estado, x.entregaNueva, x.vencida]; })); };
    var vigilar = function () {
      setTimeout(function () {
        if (!abiertoPanel() || abierta !== e.id || !caja.isConnected) return;
        api().get('/api/esperas', { entrega: e.id, estado: 'todas' }).then(function (r) {
          if (!abiertoPanel() || abierta !== e.id || !caja.isConnected) return;
          /* solo se repinta si algo cambió (repintar igual cortaría un clic a mitad de camino) */
          if (firma(r.esperas) !== firma(esperas)) pintarEspera(e, r.esperas || [], caja); else vigilar();
        }).catch(function () {});
      }, 4000);
    };
    if (abiertas) vigilar();
  }

  /* ---------------- acción hacia afuera (plan §8) ---------------- */
  /* las propuestas de un reporte de la secretaría: las de su tramo (los reportes nuevos lo guardan) o, en los viejos, las de
     su misma sesión */
  function accionesDelReporte(e) {
    var porSid = function () { return e.sid ? api().get('/api/acciones', { sid: e.sid }).then(function (r) { return r.acciones || []; }).catch(function () { return []; }) : []; };
    if (/^Urgente:/.test(e.titulo || '')) return Promise.resolve(porSid());   // un aviso urgente sale de una revisión, no de un reporte
    if (App.Propuestas.esAntes(e)) return Promise.resolve([]);
    // el resumen de la mañana: lo que hizo sola desde ayer (cada cosa con «Deshacer»)
    if (App.Propuestas.esResumen(e)) return api().get('/api/secretaria/resumenes/' + e.id).then(function (r) { return r.acciones || []; }).catch(function () { return []; });
    return api().get('/api/secretaria/reportes/' + e.id).then(function (r) { return r.acciones || []; }).catch(porSid);
  }

  /* un tema o una ficha de la memoria de la secretaría, en su hoja */
  function verMemoria(clase, slug, titulo) {
    if (App.SecretariaMemoria && App.SecretariaMemoria.ver) App.SecretariaMemoria.ver(clase + '/' + slug + '.md', titulo, { compartir: true });
  }

  function textoAprobar(ac) { return App.Propuestas.textoAprobar(ac); }

  /* la acción propuesta con la forma de su tipo (docs: bocetos/secretaria, dirección A): ticket de evento, mail o tabla,
     de dónde salió y lo que se comprobó; abajo, el resultado cuando ya se hizo */
  function estadoAccion(ac) {
    return App.estado({ pendiente: 'te_espera', ejecutando: 'trabajando', hecha: 'listo', error: 'fallo', descartada: 'descartada' }[ac.estado] || ac.estado);
  }
  function pintarAccion(e, ac, caja) {
    App.vaciar(caja);
    if (!ac) return;
    /* esperando tu aprobación ya lo dice la cabecera: la insignia de la acción, solo cuando corre, se hizo o falló */
    App.add(caja, cajaAccion(ac, ac.estado === 'pendiente' ? null : estadoAccion(ac), ac.resultado));
    if (ac.estado === 'pendiente' && puedeCorregir(e)) App.add(caja, cajaCambios(e, ac));
  }

  /* Corregir una propuesta sin ir a la charla («que sea a las 22»): le llega al agente en la misma conversación y la
     propuesta vieja se descarta, así la rehace con lo que le dijiste (como «Corregir» en la tarjeta de la charla, agente.js) */
  function puedeCorregir(e) { return !!(e.sid && e.agente && App.Agente && App.Agente.mandar && App.Contestar.puede({ agente: e.agente })); }
  function corregirAccion(e, ac, v) {
    var texto = 'Corregí la propuesta «' + (ac.resumen || e.titulo) + '» (#' + ac.id + '): ' + v;
    App.Agente.mandar(e.agente, texto, function () { refrescarUltimas(); if (App.Actividad) App.Actividad.ya(); }, e.sid);
    if (App.BandejaDetalle) App.BandejaDetalle.anotar(e.agente, v, e.sid);
    api().post('/api/entregas/' + e.id + '/descartar-accion').catch(function () { /* queda pendiente: se descarta a mano */ }).then(function () {
      App.aviso('Le llegó a ' + nombre(e.agente) + ': la va a rehacer.');
      refrescarUltimas(); if (App.Actividad) App.Actividad.ya();
      if (enCaja) pintarLista(); else verEntrega(e.id);
    });
  }
  /* «¿Algo para cambiar?»: hasta tres cambios de un toque que se piensan al abrirla (una vez; quedan guardados en la
     acción) y el campo para decirle otra cosa, siempre a la vista. Tocar un cambio es mandarlo tal cual. */
  var cambiosDe = {};
  function cambiosAccion(ac) {
    if (ac.cambios) return Promise.resolve(ac.cambios);
    if (!cambiosDe[ac.id]) cambiosDe[ac.id] = api().get('/api/acciones/' + ac.id + '/cambios').then(function (r) { return r.cambios || []; })
      .catch(function () { delete cambiosDe[ac.id]; return []; });
    return cambiosDe[ac.id];
  }
  function cajaCambios(e, ac) {
    var nom = nombre(e.agente), mandado = false;
    var chips = h('div.det-resp.oculto');
    var txt = h('textarea.campo', { rows: 1, maxlength: 2000, 'aria-label': 'Qué cambiar', placeholder: ac.mail ? 'O decile qué cambiar del mail…' : 'O decile qué cambiar…' });
    var enviar = h('button.btn.primario.icono', { type: 'button', title: 'Mandar', disabled: true }, App.icono('enviar'));
    var caja = App.seccion('¿Algo para cambiar?', [chips, h('div.det-escribir', txt, enviar),
      h('p.det-nota', 'Le llega a ' + nom + ' y la rehace; esta se descarta.')]);
    caja.classList.add('acc-cambios');
    function mandar(v) {
      if (mandado) return;
      mandado = true; txt.disabled = true; enviar.disabled = true;
      Array.prototype.forEach.call(chips.querySelectorAll('button'), function (b) { b.disabled = true; });
      corregirAccion(e, ac, v);
    }
    txt.addEventListener('input', function () { txt.style.height = 'auto'; txt.style.height = Math.min(txt.scrollHeight, 160) + 'px'; enviar.disabled = mandado || !txt.value.trim(); });
    txt.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey && !App.movil) { ev.preventDefault(); enviar.click(); } });
    enviar.onclick = function () { var v = txt.value.trim(); if (v) mandar(v); };
    cambiosAccion(ac).then(function (cs) {
      App.add(App.vaciar(chips), (cs || []).map(function (c) {
        return h('button.det-chip', { type: 'button', disabled: mandado, title: c.nota ? c.texto + ' — ' + c.nota : c.texto, onclick: function () { mandar(c.texto); } },
          h('b', c.texto), c.nota ? h('small', c.nota) : null);
      }));
      chips.classList.toggle('oculto', !chips.firstChild);
    });
    return caja;
  }
  function cajaAccion(ac, estado, resultado) {
    return h('div.entrega-accion.prop-caja',
      h('div.prop-cab', App.Propuestas.etiqueta(App.Propuestas.tipo(ac)), estado),
      App.Propuestas.tarjeta(ac),
      resultado && ac.estado !== 'pendiente' ? h('div.prop-resultado', h('div.rot', ac.estado === 'error' ? 'Qué pasó' : 'Resultado'),
        App.htmlSeguro(h('div.md-doc.doc-panel'), App.markdown(resultado))) : null);
  }

  function vigilarAccion(id) {
    clearTimeout(relojAccion);
    relojAccion = setTimeout(function () {
      if (abierta !== id || !abiertoPanel()) return;
      api().get('/api/acciones', { entrega: id }).then(function (r) {
        if (r.accion && r.accion.estado === 'ejecutando') vigilarAccion(id);
        else { refrescarUltimas(); verEntrega(id); }
      }).catch(function () { vigilarAccion(id); });
    }, 3000);
  }
  var relojAccion = null;

  /* «Listo» tal como lo ofrece el pie ahora (con su paso de flujo), para que la hoja de revisar lo pueda usar */
  var listoActual = null;
  function revisar(e, rel) {
    App.Revisar.abrir(e, {
      archivo: rel, nombreAgente: nombre(e.agente),
      puedeCambiar: e.estado !== 'cambios' && !!e.sid && !!e.agente && !e.enCambios,
      puedeRetocar: e.estado !== 'cambios' && !e.enCambios,
      listo: function () { return abierta === e.id ? listoActual : null; },
      alCambios: function () {
        App.aviso(nombre(e.agente) + ' se puso a hacer los cambios.');
        if (App.Actividad) App.Actividad.ya();
        vigilarCambios(e.id);   // cuando llegue la versión nueva, se muestra sola (aunque el agente termine enseguida)
      },
      alCerrar: function () { if (abierta === e.id && abiertoPanel()) verEntrega(e.id); }
    });
  }

  /* El pie: hasta tres botones en la compu y dos en el celular, uno solo relleno (el último). Lo que en el celular no entra
     va al «⋯» (extra.sobrantes, con soloAngosto) y en la compu queda en el pie con .solo-ancho.
       acción que aprobar  → [Abrir en el chat] · Descartar · Aprobar (relleno); corregirla va en el cuerpo (cajaCambios)
       sin revisar         → [Abrir en el chat] · Contestar (o Pedir cambios, con archivos o en un flujo) · Listo / Listo, seguí (relleno)
       revisada            → Abrir en el chat · Pedir cambios
       haciendo cambios, reemplazada, acción corriendo → Abrir en el chat (· Pedir cambios si se puede) */
  function pintarPie(e, extra, pie) {
    listoActual = null; extra.sobrantes = [];
    var ac = extra.accion, pendiente = !!(ac && ac.estado === 'pendiente'), ejecutando = !!(ac && ac.estado === 'ejecutando');
    var paso = pasoAprobacion(e, extra);
    var abrirChat = e.sid && e.agente && App.Agente.abrirSesion ? function () { App.Agente.abrirSesion(e.agente, e.sid); } : null;
    var puedePedir = e.estado !== 'cambios' && e.sid && e.agente && !e.enCambios && !pendiente;
    /* «Contestar» (App.Contestar, como en la secretaría: el campo se abre en el pie y le llega en la charla, sin
       reemplazar nada) y «Pedir cambios» (una versión nueva que reemplaza a esta). En una entrega de puro texto va
       «Contestar» y «Pedir cambios» al «⋯»; con archivos, al revés. */
    var envio = envioDe(e), yaContestaste = App.Contestar.de(envio.clave);
    var conArchivos = !!(e.archivos && e.archivos.length);
    var abrirCampo = function () {
      App.Contestar.campo(pie, nombre(e.agente), 'Le llega a ' + nombre(e.agente) + ' en la misma conversación',
        function (v) { App.Contestar.mandar(envio, v); }, function () { pintarPie(e, extra, pie); });
    };
    var contestar = puedePedir && App.Contestar.puede(envio) ? abrirCampo : null;
    var pedirVersion = puedePedir ? function () { pedirCambios(e); } : null;
    /* un paso de flujo que espera tu aprobación: contestarle no lo destraba, así que adelante va «Pedir cambios» */
    var pedir = conArchivos || paso ? pedirVersion : contestar || pedirVersion;
    var textoPedir = pedir === contestar ? (yaContestaste ? 'Contestar otra cosa' : 'Contestar') : 'Pedir cambios';
    var otro = pedir === contestar ? pedirVersion : contestar;
    if (otro) extra.sobrantes.push(otro === contestar ? { texto: yaContestaste ? 'Contestar otra cosa' : 'Contestar', icono: 'charla', accion: otro }
      : { texto: 'Pedir cambios', icono: 'lapiz', nota: 'Una versión nueva', accion: otro });
    var boton = function (texto, fn, clase) { return h('button.btn' + (clase ? '.' + clase : ''), { type: 'button', onclick: fn }, texto); };
    var der = [];
    /* una acción hecha (por vos o por el juez) se puede deshacer: va en el «⋯», no compite con la acción principal */
    if (ac && ac.estado === 'hecha') extra.sobrantes.push({ texto: 'Deshacer la acción', icono: 'atras', nota: ac.noDeshecha ? 'No se pudo la otra vez' : '', accion: function () { App.Tarjetas.deshacerAccion(ac, function () { refrescarUltimas(); verEntrega(e.id); }); } });
    if (pendiente) {
      var aprobar = function (como, b, aviso) {
        b.disabled = true;
        App.Propuestas.ejecutar(e.id, ac, como).then(function () {
          App.aviso(aviso);
          refrescarUltimas(); if (App.Actividad) App.Actividad.ya();
          verEntrega(e.id);
        }).catch(function (x) { App.fallo(x); b.disabled = false; });
      };
      var ok = boton(textoAprobar(ac), function () { aprobar('mandar', ok, ac.mail ? 'Mandando la respuesta.' : 'Aprobado: ya se está ejecutando.'); }, 'primario');
      var descartar = function () {
        api().post('/api/entregas/' + e.id + '/descartar-accion').then(function (r) {
          App.Propuestas.porQue(r && r.accion);
          refrescarUltimas(); verEntrega(e.id);
        }).catch(App.fallo);
      };
      /* corregirla va en el cuerpo («¿Algo para cambiar?», cajaCambios): el pie queda con descartar y la acción */
      if (ac.mail) {
        /* respuesta ya escrita: Mandar · Guardar borrador; en el celular, Descartar va al «⋯» */
        var borr = boton('Guardar borrador', function () { aprobar('borrador', borr, 'Guardando el borrador.'); });
        if (App.angosto()) { extra.sobrantes.push({ texto: 'Descartar', icono: 'cerrar', accion: descartar }); der.push(borr, ok); }
        else der.push(boton('Descartar', descartar), borr, ok);
      } else if (App.angosto()) {
        /* en el celular, una sola: la acción; Descartar va al «⋯» */
        extra.sobrantes.push({ texto: 'Descartar', icono: 'cerrar', accion: descartar });
        der.push(ok);
      } else der.push(boton('Descartar', descartar), ok);
    } else if (e.estado === 'sin_revisar' && !e.enCambios && !ejecutando) {
      listoActual = function () { marcar(e, 'revisada', paso); };
      if (paso && extra.opciones) {
        /* da a elegir: aprobar es tocar una opción; aprobar sin elegir queda en el «⋯» */
        if (pedir) der.push(boton(textoPedir, pedir, 'primario'));
        extra.sobrantes.push({ texto: 'Aprobar sin elegir opción', icono: 'ok', accion: listoActual });
      } else {
        if (pedir) der.push(boton(textoPedir, pedir));
        der.push(boton(paso ? 'Listo, seguí' : 'Listo', listoActual, 'primario'));
      }
    } else if (pedir) der.push(boton(textoPedir, pedir));
    // mientras trabaja (en cambios) no se marca: la versión nueva llega como otra entrega
    var izq = [];
    if (abrirChat && pendiente && App.angosto()) extra.sobrantes.push({ texto: 'Abrir en el chat', icono: 'charla', accion: abrirChat });
    else if (abrirChat) {
      var b = boton('Abrir en el chat', abrirChat);
      /* en el celular entran dos: si ya hay dos a la derecha, «Abrir en el chat» pasa al «⋯» */
      if (der.filter(Boolean).length >= 3) { b = null; extra.sobrantes.push({ texto: 'Abrir en el chat', icono: 'charla', accion: abrirChat }); }
      else if (der.length >= 2) { b.classList.add('solo-ancho'); extra.sobrantes.push({ texto: 'Abrir en el chat', icono: 'charla', accion: abrirChat, soloAngosto: true }); }
      if (b) izq.push(b);
    }
    der = der.filter(Boolean);
    App.add(App.vaciar(pie), yaContestaste ? App.Contestar.hecho(envio.clave) : null, izq.length || der.length ? App.acciones(izq, der) : null);
    if (contestarAlAbrir === e.id) { contestarAlAbrir = null; if (contestar) abrirCampo(); }
  }

  /* ---------------- guardar en la biblioteca ---------------- */
  /* la copia de la biblioteca que salió de ese archivo de la entrega (si ya se guardó) */
  function enBiblioteca(e, rel) {
    return (e.enBiblioteca || []).filter(function (f) { return f.entrega && f.entrega.ruta === rel; })[0] || null;
  }
  function guardables(e) { return e.guardables || []; }

  /* para quién, si lo leen y si la copia sigue al original: lo común de guardar desde una entrega o desde los archivos
     de un agente. `cuales` (opcional): la lista para elegir archivos; `sigue`: cómo arranca «Mantenerla al día». */
  function formBiblioteca(hj, agente, que, cuales, sigue) {
    var ag = agente && App.agente(agente), deps = (App.E.oficina && App.E.oficina.departamentos) || [];
    var porDefecto = ag && ag.departamento && deps.some(function (d) { return d.id === ag.departamento; }) ? ag.departamento : 'compartido';
    var sel = App.elegir({ forma: 'chips', etiqueta: 'Para quién', valor: porDefecto,
      opciones: [{ valor: 'compartido', titulo: 'Toda la oficina', icono: 'personas' }].concat(deps.map(function (d) { return { valor: d.id, titulo: d.nombre, color: d.color }; })) });
    var leer = false, seguir = !!sigue, grupo;
    var err = h('div.error-txt');
    function nota() {
      return (seguir ? 'Se guarda una copia que se vuelve a copiar cuando cambia el original.'
        : 'Se guarda una copia: si el original cambia, la de la biblioteca queda como está.') + ' El bibliotecario le arma una ficha y la suma al catálogo.';
    }
    grupo = App.grupoForm([
      ['Que lo lean ahora y tomen notas desde su rol', App.interruptor(false, function (v) { leer = v; }, 'Que lo lean ahora')],
      ['Mantenerla al día con el original', App.interruptor(seguir, function (v) { seguir = v; grupo.querySelector('.grupo-form-nota').textContent = nota(); }, 'Mantenerla al día con el original')]
    ], nota());
    App.add(hj.cuerpo,
      h('div.fila-campo', h('div.etiqueta-campo', cuales ? 'Qué archivos' : 'Archivo'), cuales || h('div', que)),
      h('div.fila-campo', h('div.etiqueta-campo', 'Para quién'),
        h('div.ayuda.antes', 'Lo puede consultar quien elijas. Después lo podés cambiar desde la biblioteca.'), sel),
      grupo, err);
    return { err: err, datos: function () { return { departamento: sel.valor(), leer: leer, seguir: seguir }; } };
  }
  function vigilarBiblioteca() { if (App.Biblioteca && App.Biblioteca.vigilarEstado) App.Biblioteca.vigilarEstado(); }

  /* elige qué archivos, para quién y si lo leen; guarda una copia y, si viene de «Listo y a la biblioteca», la marca revisada */
  function hojaBiblioteca(e, yListo, sigueFlujo) {
    var rels = guardables(e);
    var hj = App.hoja({ titulo: yListo ? 'Listo y a la biblioteca' : 'Guardar en la biblioteca', ancho: 520 });
    var cuales = rels.length > 1 ? App.elegir({ forma: 'lista', multiple: true, etiqueta: 'Qué archivos',
      valor: rels.filter(function (rel) { return !enBiblioteca(e, rel); }),
      opciones: rels.map(function (rel) { return { valor: rel, titulo: rel.split('/').pop(), sub: enBiblioteca(e, rel) ? 'Ya está en la biblioteca' : rel } ; }) }) : null;
    var yaSigue = rels.some(function (rel) { var f = enBiblioteca(e, rel); return f && f.entrega.seguir; });
    var form = formBiblioteca(hj, e.agente, rels[0].split('/').pop(), cuales, yaSigue);
    var ok = h('button.btn.primario', { onclick: function () {
      var elegidos = cuales ? cuales.valor() : rels;
      if (!elegidos.length) { form.err.textContent = 'Elegí al menos un archivo.'; return; }
      ok.disabled = true; form.err.textContent = '';
      api().post('/api/entregas/' + e.id + '/biblioteca', Object.assign({ archivos: elegidos }, form.datos())).then(function (r) {
        hj.cerrar();
        vigilarBiblioteca();
        var n = (r.archivos || []).length, msg = n === 1 ? 'Guardado en la biblioteca.' : 'Guardados ' + n + ' archivos en la biblioteca.';
        if (yListo) marcar(e, 'revisada', sigueFlujo, msg + (sigueFlujo ? ' El flujo sigue.' : ''));
        else { App.aviso(msg); verEntrega(e.id); }
      }).catch(function (x) { form.err.textContent = x.message; ok.disabled = false; });
    } }, yListo ? 'Guardar y marcar listo' : 'Guardar');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
  }

  /* un archivo de la carpeta de entregables de un agente (`x`: como lo lista /api/biblioteca/entregables) */
  function guardarEntregable(agente, x) {
    var hj = App.hoja({ titulo: 'Guardar en la biblioteca', ancho: 520 });
    var form = formBiblioteca(hj, agente, x.nombre, null, false);
    var ok = h('button.btn.primario', { onclick: function () {
      ok.disabled = true; form.err.textContent = '';
      api().post('/api/biblioteca/entregable', Object.assign({ agente: agente, ruta: x.ruta }, form.datos())).then(function (r) {
        hj.cerrar();
        vigilarBiblioteca();
        App.aviso(r.archivo && r.archivo.duplicado ? 'Ya estaba en la biblioteca.' : 'Guardado en la biblioteca.');
      }).catch(function (e) { form.err.textContent = e.message; ok.disabled = false; });
    } }, 'Guardar');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
  }
  /* el «⋯» de la fila de un archivo de un agente; nada si la biblioteca no lee ese tipo */
  App.menuEntregable = function (agente, x) {
    return App.sirveBiblioteca(x.nombre) ? [{ texto: 'Guardar en la biblioteca', icono: 'libro', accion: function () { guardarEntregable(agente, x); } }] : null;
  };

  /* ---------------- pedir cambios (E4) ---------------- */
  /* `alListo`: qué hacer al mandarlo (desde la Bandeja se queda en la lista); sin él, se abre la entrega */
  function pedirCambios(e, alListo) {
    var hj = App.hoja({ titulo: 'Pedir cambios a ' + nombre(e.agente), ancho: 520 });
    var txt = h('textarea.campo', { rows: 6, maxlength: 4000, autofocus: true, placeholder: 'Qué querés que cambie. Por ejemplo: más corto, con una tabla al final, sin el punto 3.' });
    var err = h('div.error-txt');
    App.add(hj.cuerpo, h('div.fila-campo', h('label.etiqueta-campo', '«' + e.titulo + '»'), txt,
      h('div.ayuda', 'Se lo pide en la misma conversación. La versión nueva aparece como otra entrega sin revisar y esta queda reemplazada. Para contestarle sin una versión nueva, «Contestar».')), err);
    var ok = h('button.btn.primario', { onclick: function () {
      var v = txt.value.trim(); if (!v) { err.textContent = 'Escribí qué querés que cambie.'; txt.focus(); return; }
      ok.disabled = true; err.textContent = '';
      api().post('/api/entregas/' + e.id + '/cambios', { texto: v }).then(function () {
        hj.cerrar();
        App.aviso(nombre(e.agente) + ' se puso a hacer los cambios.');
        if (App.Actividad) App.Actividad.ya();
        if (alListo) alListo(); else verEntrega(e.id);
      }).catch(function (x) { err.textContent = x.message; ok.disabled = false; });
    } }, 'Pedir cambios');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
  }

  /* mientras el agente hace los cambios, se vuelve a leer la entrega cada 3 s; al terminar se muestra la versión nueva */
  var relojCambios = null;
  function vigilarCambios(id) {
    clearTimeout(relojCambios);
    relojCambios = setTimeout(function () {
      if (abierta !== id || !abiertoPanel()) return;
      api().get('/api/entregas/' + id).then(function (r) {
        var e = r.entrega;
        if (e.enCambios) { vigilarCambios(id); return; }
        if (e.estado === 'cambios') {
          return api().get('/api/entregas', { limite: 20 }).then(function (l) {
            var hija = (l.entregas || []).filter(function (x) { return x.padre === id; })[0];
            refrescarUltimas();
            if (hija) verEntrega(hija.id); else pintarDetalle(e);
          });
        }
        pintarDetalle(e);   // falló: queda como estaba (el error llega como aviso)
      }).catch(function () { vigilarCambios(id); });
    }, 3000);
  }

  function marcar(e, como, sigueFlujo, msg) {
    api().post('/api/entregas/' + e.id + '/' + como).then(function (r) {
      sinRevisar = r.sinRevisar | 0;
      refrescarUltimas();
      if (como === 'revisada') {
        App.aviso(msg || (sigueFlujo ? 'Listo: el flujo sigue.' : 'Marcada como revisada.'));
        siguienteOLista(e.id);
      } else verEntrega(e.id);
    }).catch(App.fallo);
  }

  /* después de «Listo»: la próxima sin revisar, o la lista si no queda ninguna */
  function siguienteOLista(actual) {
    if (enCaja || donde === 'archivos') { pintarLista(); return; }   // en el archivo (o en la Bandeja) no hay «la próxima»: vuelve a la lista
    api().get('/api/entregas', { estado: 'sin_revisar', limite: 1 }).then(function (r) {
      var sig = (r.entregas || [])[0];
      if (sig && sig.id !== actual) verEntrega(sig.id); else pintarLista();
    }).catch(function () { pintarLista(); });
  }

  /* tecla N sin avisos: la próxima entrega sin revisar */
  function siguiente() {
    if (!sinRevisar) return false;
    api().get('/api/entregas', { estado: 'sin_revisar', limite: 1 }).then(function (r) {
      var e = (r.entregas || [])[0]; if (e) abrir(e.id);
    }).catch(App.fallo);
    if (App.Oficina && App.Oficina.enfocarLugar) App.Oficina.enfocarLugar('entregables');
    return true;
  }

  if (App.on) App.on('actividad', alActividad);

  return {
    abrir: abrir, archivo: archivo, lista: lista, enCaja: verEnCaja, siguiente: siguiente, pintarTarjetas: pintarTarjetas,
    abierta: function () { return abierta; },
    donde: function () { return donde; },
    sinRevisar: function () { return sinRevisar; }, dobles: dobles,
    teEsperan: function () { return teEsperan; },
    piden: function () { return piden; }, paraLeer: function () { return paraLeer; },
    /* lo llaman avisos y permisos cuando cambian: después de que todos leyeron la misma actividad */
    contador: function () { setTimeout(pintarNumero, 0); },
    refrescar: refrescarUltimas,
    alCerrarPanel: function () { if (enCaja) return; abierta = null; clearTimeout(relojAccion); }
  };
})();
