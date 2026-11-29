/* Entregables (docs/plan-entregables.md, E2): lo que los agentes terminaron y te falta revisar.
   Panel derecho con la lista (filtro «sin revisar» por defecto, por agente y por origen) y el detalle de cada entrega
   (texto, archivos, «Listo», «Pedir cambios», «Abrir en el chat»). El contador llega con /api/actividad y se reparte a la
   barra lateral, al muro de la oficina, al Dock (junto con los avisos) y a la tecla N. Abrir una entrega NO la marca revisada.
   Dos lugares para el mismo panel (`donde`): la Bandeja (#/bandeja/revisar, lo que falta revisar) y Archivos › Entregables
   (#/archivos/entregables, todo lo que entregaron, revisado o no, con búsqueda y por día). Cada uno guarda su filtro. */
window.App = window.App || {};
App.Entregables = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var sinRevisar = 0, ultimas = [], firma = null;
  var filtros = { bandeja: { estado: 'sin_revisar', agente: '', origen: '' }, archivos: { estado: '', agente: '', origen: '', q: '' } };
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
  function hace(iso) {
    var s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return 'recién';
    if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min';
    if (s < 86400) return 'hace ' + Math.round(s / 3600) + ' h';
    return 'hace ' + Math.round(s / 86400) + ' d';
  }
  function abiertoPanel() { return App.modoDerecho && App.modoDerecho() === 'entregables'; }

  /* ---------------- contador (con cada /api/actividad) ---------------- */
  var teEsperan = 0;   // preguntas y delegaciones propuestas de las charlas (las propuestas de acción ya son entregas)
  function alActividad(r) {
    var n = r.entregasSinRevisar | 0, te = r.teEsperan | 0;
    if (te !== teEsperan) { teEsperan = te; pintarContador(); }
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

  /* un solo número en el riel para todo lo que te espera: entregas, preguntas, avisos y permisos (docs/plan-estilo-apple.md) */
  function pintarNumero() {
    var b = App.dom && App.dom.navEnt;
    var total = sinRevisar + teEsperan + (App.Avisos && App.Avisos.lista ? App.Avisos.lista().length : 0) + (App.Permisos && App.Permisos.cuantos ? App.Permisos.cuantos() : 0);
    if (b && b.textContent !== String(total)) b.textContent = total;
    if (b) b.classList.toggle('oculto', !total);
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
  /* Archivos › Entregables: el historial completo */
  function archivo(id) { abrirEn('archivos', id); }
  function abrirEn(d, id) {
    if (App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    ponerDonde(d);               // antes de abrir: la sección y la ruta dependen de dónde se abre
    abierta = id ? +id : null;   // antes de abrir: la ruta lleva la entrega
    App.abrirDerecho('entregables');
    if (id) verEntrega(+id); else pintarLista();
  }

  function cabecera(titulo, sub, volver, icono) {
    return App.cabPanel({ icono: icono || 'bandeja', titulo: titulo, sub: sub, volver: volver });
  }

  function pintarLista() {
    if (!abiertoPanel()) return;
    if (abierta !== null) { abierta = null; App.Nav.alAbrir('entregables'); }
    if (donde === 'archivos') { pintarArchivo(); return; }
    recargarArchivo = null;
    var der = App.dom.derecho, cuerpo = h('div.der-cuerpo'), lista = h('div.entregas', App.cargando('Trayendo las entregas…'));
    var o = App.E.oficina || { agentes: [] };
    var porEstado = App.elegir({ forma: 'chips', etiqueta: 'Estado', valor: filtro.estado,
      opciones: [{ valor: 'sin_revisar', titulo: 'Sin revisar' + (sinRevisar ? ' (' + sinRevisar + ')' : '') }, { valor: '', titulo: 'Todas' }],
      alCambiar: function (v) { filtro.estado = v; pintarLista(); } });
    /* origen (y en el celular, también de quién): un menú «Filtrar»; en el celular los chips de cada agente ocupaban tres
       renglones y empujaban la lista para abajo */
    var angosto = window.matchMedia('(max-width: 720px)').matches;
    var agenteTxt = filtro.agente === '__reunion' ? 'Actas de reunión' : filtro.agente ? nombre(filtro.agente) : '';
    var etiquetaFiltro = [angosto ? agenteTxt : '', filtro.origen ? origenTxt(filtro.origen) : ''].filter(Boolean).join(' · ');
    var botonOrigen = h('button.chip' + (filtro.origen || (angosto && filtro.agente) ? '.sel' : ''), { type: 'button', onclick: function (ev) {
      var items = [];
      if (angosto) {
        items.push({ titulo: 'De quién' }, { texto: 'De todos', accion: function () { filtro.agente = ''; pintarLista(); } },
          { texto: 'Actas de reunión', icono: 'reunion', accion: function () { filtro.agente = '__reunion'; pintarLista(); } });
        o.agentes.forEach(function (a) { items.push({ texto: a.nombre, retrato: a, accion: function () { filtro.agente = a.id; pintarLista(); } }); });
        items.push('-', { titulo: 'Origen' });
      }
      App.menu(ev.currentTarget, items.concat([{ texto: 'Cualquier origen', accion: function () { filtro.origen = ''; pintarLista(); } }])
        .concat(Object.keys(ORIGEN).map(function (k) { return { texto: ORIGEN[k], accion: function () { filtro.origen = k; pintarLista(); } }; })));
    } }, App.icono('deslizadores'), etiquetaFiltro || 'Filtrar');
    /* de quién: chips con el retrato de cada agente (en la compu) */
    var porAgente = angosto ? null : App.elegir({ forma: 'chips', etiqueta: 'De quién', valor: filtro.agente,
      opciones: [{ valor: '', titulo: 'De todos' }, { valor: '__reunion', titulo: 'Actas de reunión', icono: 'reunion' }]
        .concat(o.agentes.map(function (a) { return { valor: a.id, titulo: a.nombre, retrato: a }; })),
      alCambiar: function (v) { filtro.agente = v; pintarLista(); } });
    App.add(App.vaciar(der),
      cabecera(filtro.estado ? 'Para revisar' : 'Todas las entregas', sinRevisar ? (sinRevisar === 1 ? '1 sin revisar' : sinRevisar + ' sin revisar') : 'Todo revisado',
        /* la Bandeja es una sola lista (parte.js): el historial de entregas se abre desde ahí y vuelve ahí */
        { texto: 'Bandeja', accion: function () { App.Nav.ir('#/bandeja/hoy'); } }),
      cuerpo);
    App.add(cuerpo,
      h('div.entregas-filtros', porEstado, botonOrigen),
      porAgente ? h('div.entregas-filtros', porAgente) : null,
      lista);
    var q = { limite: 100 };
    if (filtro.estado) q.estado = filtro.estado;
    if (filtro.origen) q.origen = filtro.origen;
    if (filtro.agente && filtro.agente !== '__reunion') q.agente = filtro.agente;
    api().get('/api/entregas', q).then(function (r) {
      App.vaciar(lista);
      var es = (r.entregas || []).filter(function (e) { return filtro.agente !== '__reunion' || !e.agente; });
      if (!es.length) {
        lista.appendChild(filtro.estado === 'sin_revisar'
          ? App.vacio('ok', 'Nada para revisar', 'Cuando un agente termine una tarea o un encargo, aparece acá.',
            [h('button.btn', { onclick: function () { App.Nav.ir('#/archivos/entregables'); } }, 'Ver todos los entregables')])
          : h('div.vacio', 'Todavía no hay entregas con ese filtro.'));
        return;
      }
      pintarTarjetas(lista, es, pintarLista);
    }).catch(function (e) { App.vaciar(lista).appendChild(h('div.error-txt', e.message)); });
  }

  function marcaAgente(e) {
    var a = e.agente && App.agente(e.agente), d = a && App.depto(a.departamento);
    if (!a && (e.origen === 'persona' || e.origen === 'propuesta' || e.origen === 'accion' || e.origen === 'parte' || e.origen === 'flujo')) {
      return h('div.retrato', { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--panel-2)', color: 'var(--suave)', border: '1px solid var(--linea)' } }, App.icono(e.origen === 'flujo' ? 'flujo' : 'libro'));
    }
    return a ? App.retratoImg(a, 'retrato', 64) : h('div.retrato', { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', background: d ? d.color : '#0a5fb4' } }, App.icono('reunion'));
  }

  /* la lista con un estado elegido: «Hoy» la abre en «Sin revisar» (el número de entregas nuevas) o en «Todas» (el
     historial, que en el celular no tiene otra entrada) */
  function lista(estado) {
    ponerDonde('bandeja');
    filtro.estado = estado || '';
    abierta = null;
    if (abiertoPanel()) pintarLista();
    App.Nav.ir('#/bandeja/revisar');
  }

  /* ---------------- Archivos › Entregables: todo lo entregado ---------------- */
  /* como la biblioteca: buscador arriba, filtros chicos y la lista por día, de lo más nuevo a lo más viejo. El buscador
     no se rearma al filtrar ni cuando llega actividad nueva (solo se vuelve a traer la lista) */
  function pintarArchivo() {
    var der = App.dom.derecho, cuerpo = h('div.der-cuerpo'), lista = h('div.entregas'), mas = h('div.entregas-mas');
    var o = App.E.oficina || { agentes: [] };
    var sub = h('span', '…'), filtrosCaja = h('div.entregas-filtros'), limite = 100, pedido = 0;
    var buscar = h('input.campo', { type: 'search', placeholder: 'Buscar por título, texto o archivo…', value: filtro.q || '', 'aria-label': 'Buscar en los entregables' });
    buscar.addEventListener('input', App.debounce(function () {
      var v = buscar.value.trim();
      if (v === filtro.q) return;
      filtro.q = v; limite = 100; cargar();
    }, 200));
    function pintarFiltros() {
      var etiqueta = [filtro.agente === '__reunion' ? 'Actas de reunión' : filtro.agente ? nombre(filtro.agente) : '', filtro.origen ? origenTxt(filtro.origen) : '']
        .filter(Boolean).join(' · ');
      var cambiar = function (k, v) { return function () { filtro[k] = v; limite = 100; pintarFiltros(); cargar(); }; };
      App.add(App.vaciar(filtrosCaja),
        App.elegir({ forma: 'chips', etiqueta: 'Estado', valor: filtro.estado,
          opciones: [{ valor: '', titulo: 'Todos' }, { valor: 'sin_revisar', titulo: 'Sin revisar' + (sinRevisar ? ' (' + sinRevisar + ')' : '') }, { valor: 'revisada', titulo: 'Revisados' }],
          alCambiar: function (v) { filtro.estado = v; limite = 100; cargar(); } }),
        h('button.chip' + (etiqueta ? '.sel' : ''), { type: 'button', onclick: function (ev) {
          var items = [{ titulo: 'De quién' }, { texto: 'De todos', accion: cambiar('agente', '') },
            { texto: 'Actas de reunión', icono: 'reunion', accion: cambiar('agente', '__reunion') }];
          o.agentes.forEach(function (a) { items.push({ texto: a.nombre, retrato: a, accion: cambiar('agente', a.id) }); });
          items.push('-', { titulo: 'Origen' }, { texto: 'Cualquier origen', accion: cambiar('origen', '') });
          Object.keys(ORIGEN).forEach(function (k) { items.push({ texto: ORIGEN[k], accion: cambiar('origen', k) }); });
          App.menu(ev.currentTarget, items);
        } }, App.icono('deslizadores'), etiqueta || 'Filtrar'),
        etiqueta ? h('button.btn.chico.fantasma', { type: 'button', onclick: function () { filtro.agente = ''; filtro.origen = ''; limite = 100; pintarFiltros(); cargar(); } }, 'Quitar filtros') : null);
    }
    function cargar() {
      var n = ++pedido, q = { limite: limite };
      if (filtro.estado) q.estado = filtro.estado;
      if (filtro.origen) q.origen = filtro.origen;
      if (filtro.agente && filtro.agente !== '__reunion') q.agente = filtro.agente;
      if (filtro.q) q.q = filtro.q;
      if (!lista.firstChild) lista.appendChild(App.cargando('Trayendo los entregables…'));
      api().get('/api/entregas', q).then(function (r) {
        if (n !== pedido || !abiertoPanel() || abierta !== null || donde !== 'archivos') return;
        var todas = r.entregas || [], es = todas.filter(function (e) { return filtro.agente !== '__reunion' || !e.agente; });
        var hayMas = todas.length >= limite && limite < 500;
        sub.textContent = !es.length ? (filtro.q || filtro.estado || filtro.agente || filtro.origen ? 'Nada con ese filtro' : 'Todavía no hay')
          : (es.length === 1 ? '1 entregable' : es.length + (hayMas ? '+' : '') + ' entregables') + (sinRevisar ? ' · ' + sinRevisar + ' sin revisar' : '');
        App.vaciar(mas);
        if (!es.length) {
          App.vaciar(lista).classList.remove('tarjetas');
          lista.appendChild(filtro.q ? h('div.vacio', 'No encontré entregables con «' + filtro.q + '».')
            : filtro.estado || filtro.agente || filtro.origen ? h('div.vacio', 'Todavía no hay entregables con ese filtro.')
              : App.vacio('bandeja', 'Todavía no hay entregables', 'Lo que terminen los agentes (tareas, encargos, actas de reunión y charlas que dejan archivos) queda acá, revisado o no.'));
          return;
        }
        pintarTarjetas(lista, es, cargar, { porDia: true });
        if (hayMas) mas.appendChild(h('button.btn', { type: 'button', onclick: function () { limite = Math.min(500, limite + 100); cargar(); } }, 'Ver más'));
      }).catch(function (e) { if (n === pedido) App.vaciar(lista).appendChild(h('div.error-txt', e.message)); });
    }
    recargarArchivo = function () { pintarFiltros(); cargar(); };
    App.add(App.vaciar(der), cabecera('Entregables', sub, null, 'bandeja'), cuerpo);
    App.add(cuerpo, h('div.entregas-buscar', App.icono('buscar'), buscar), filtrosCaja, lista, mas);
    pintarFiltros();
    cargar();
  }

  /* el título del día para la lista por día: Hoy, Ayer, el día de la semana (esta semana) o la fecha */
  function tituloDia(iso) {
    var d = new Date(iso), hoy = new Date();
    var cero = function (x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
    var dias = Math.round((cero(hoy) - cero(d)) / 86400000);
    if (dias <= 0) return 'Hoy';
    if (dias === 1) return 'Ayer';
    var t = dias < 7 ? d.toLocaleDateString('es', { weekday: 'long' })
      : d.toLocaleDateString('es', d.getFullYear() === hoy.getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  /* ---------------- tarjetas (lista y «Hoy») ---------------- */
  /* las entregas como tarjetas (App.Propuestas.tarjetaLista); las propuestas traen su acción para aprobarla desde acá.
     `alCambiar`: qué repintar después de aprobar o descartar. `op.porDia`: en orden de fecha, con el título de cada día
     (el archivo de entregables) en vez de lo urgente primero */
  function pintarTarjetas(cont, es, alCambiar, op) {
    var porDia = !!(op && op.porDia);
    App.vaciar(cont).classList.add('tarjetas');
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
      App.vaciar(cont).classList.add('tarjetas');
      var dia = null;
      orden.forEach(function (x) {
        if (porDia) { var t = tituloDia(x[2].creada); if (t !== dia) { dia = t; cont.appendChild(h('div.grupo-tit.entregas-dia', t)); } }
        cont.appendChild(tarjeta(x[2], porEntrega[x[2].id], alCambiar));
      });
    });
  }

  function tarjeta(e, ac, alCambiar) {
    var propia = e.origen === 'propuesta' || e.origen === 'secretaria' || e.origen === 'importacion';
    var despues = function (msg) { App.aviso(msg); refrescarUltimas(); if (App.Actividad) App.Actividad.ya(); if (alCambiar) alCambiar(); };
    return App.Propuestas.tarjetaLista(e, {
      titulo: tituloLista(e), sub: propia ? nombreDe(e) : nombreDe(e) + ' · ' + origenTxt(e.origen), cuando: App.fecha(e.creada),
      retrato: marcaAgente(e), accion: ac,
      /* desde el mismo panel (Bandeja o Archivos) se queda en ese lugar; desde «Hoy», abre la de la Bandeja */
      abrir: function () { if (abiertoPanel()) verEntrega(e.id); else abrir(e.id); },
      /* resolverla sin abrirla: «Listo» (la marca revisada; si es un paso de flujo, el flujo sigue) o «Pedir cambios» */
      listo: e.estado === 'sin_revisar' && !e.enCambios && !(ac && (ac.estado === 'pendiente' || ac.estado === 'ejecutando')) ? function (b) {
        b.disabled = true;
        api().post('/api/entregas/' + e.id + '/revisada').then(function (r) { sinRevisar = r.sinRevisar | 0; despues('Listo: «' + tituloLista(e) + '» quedó revisada.'); })
          .catch(function (x) { App.fallo(x); b.disabled = false; });
      } : null,
      cambios: e.estado !== 'cambios' && e.sid && e.agente && !e.enCambios && !(ac && ac.estado === 'pendiente') ? function () {
        pedirCambios(e, function () { refrescarUltimas(); if (alCambiar) alCambiar(); });
      } : null,
      aprobar: function (b) {
        b.disabled = true;
        api().post('/api/entregas/' + e.id + '/ejecutar').then(function () { despues('Aprobado: ya se está ejecutando.'); }).catch(function (x) { App.fallo(x); b.disabled = false; });
      },
      descartar: function (b) {
        b.disabled = true;
        api().post('/api/entregas/' + e.id + '/descartar-accion').then(function () { despues('Acción descartada.'); }).catch(function (x) { App.fallo(x); b.disabled = false; });
      }
    });
  }

  /* el título en palabras para la lista: sin «Propuesta:» y con el día del reporte o la carpeta importada */
  function tituloLista(e) {
    if (e.origen === 'propuesta') return String(e.titulo || '').replace(/^Propuesta:\s*/, '');
    if (e.origen === 'secretaria' && !/^Urgente:/.test(e.titulo || '')) return App.Propuestas.tituloReporte(e.creada);
    var imp = e.origen === 'importacion' && /las notas de «(.+?)» a mi memoria/.exec(e.texto || e.resumen || '');
    return imp ? 'Importé tus notas de «' + imp[1] + '»' : e.titulo;
  }

  /* ---------------- panel: detalle ---------------- */
  function verEntrega(id) {
    var cambio = abierta !== id;
    abierta = id;
    if (!abiertoPanel()) App.abrirDerecho('entregables'); else if (cambio) App.Nav.alAbrir('entregables');
    var der = App.dom.derecho;
    App.vaciar(der).appendChild(App.cargando('Trayendo la entrega…'));
    api().get('/api/entregas/' + id).then(function (r) { if (abierta === id) pintarDetalle(r.entrega); })
      .catch(function (e) { App.fallo(e); pintarLista(); });
  }

  function linkOrigen(e) {
    /* solo los encargos `encargo:<reunión>:<n>` vienen de una reunión (los `coord:xxxx` del coordinador no) */
    var reu = e.origen === 'reunion' ? e.ref : (e.origen === 'encargo' && e.ref.indexOf('encargo:') === 0 ? (e.ref.split(':')[1] || '') : '');
    if (reu && App.Reunion && App.Reunion.ver) return h('button.btn.chico.fantasma', { onclick: function () { App.Reunion.ver(reu); } }, App.icono('reunion'), 'Ver la reunión');
    if (e.origen === 'tarea' && e.agente) return h('button.btn.chico.fantasma', { onclick: function () { if (e.ref) App.Agente.verTarea(e.ref); else App.Agente.abrir(e.agente, 'tareas'); } }, 'Ver la tarea');
    return null;
  }

  /* el nombre del archivo; si dos se llaman igual, con la carpeta que los distingue */
  function nombreCorto(rel, todos) {
    var n = rel.split('/').pop();
    var iguales = todos.filter(function (x) { return x.split('/').pop() === n; }).length > 1;
    return iguales ? rel.split('/').slice(-2).join('/') : n;
  }

  /* la carpeta de los archivos de una entrega: en la app, el Finder; en el navegador, Archivos › Carpeta de la oficina ahí */
  function mostrarCarpeta(rel) {
    if (App.nativo.hay && App.E.carpeta) { App.nativo.revelar(App.E.carpeta.replace(/\/$/, '') + (rel ? '/' + rel : '')); return; }
    App.Nav.ir('#/archivos/carpeta' + (rel ? '/' + rel.split('/').map(encodeURIComponent).join('/') : ''));
  }

  function abrirArchivo(rel, e) {
    if (e && App.Revisar && App.Revisar.tipo(rel) !== 'otro') { revisar(e, rel); return; }
    App.abrirArchivoOficina(rel);
  }

  function pintarDetalle(e) {
    if (!abiertoPanel() || abierta !== e.id) return;
    var der = App.dom.derecho, cuerpo = h('div.der-cuerpo'), pie = h('div.der-pie');
    var bloqueAccion = h('div'), bloqueEspera = h('div');
    var volver = donde === 'archivos' ? { texto: 'Entregables', titulo: 'Volver a todos los entregables', accion: function () { App.Nav.ir('#/archivos/entregables'); } }
      : { texto: 'Para revisar', titulo: 'Volver a la lista', accion: function () { App.Nav.ir('#/bandeja/revisar'); } };
    var costo = typeof e.costo === 'number' && e.costo > 0 ? ' · ≈ US$ ' + e.costo.toFixed(2) : '';
    var sub = nombreDe(e) + ' · ' + origenTxt(e.origen) + ' · ' + hace(e.creada) + costo;
    var titulo = e.titulo, ico = e.origen === 'reunion' ? 'reunion' : 'libro';
    /* propuestas y reportes de la secretaría: con la cara de quien la deja y un título en palabras */
    var ag = e.agente && App.agente(e.agente);
    if (e.origen === 'propuesta') {
      titulo = String(e.titulo || '').replace(/^Propuesta:\s*/, '');
      sub = nombreDe(e) + ' te lo propone · ' + hace(e.creada) + costo;
    } else if (e.origen === 'secretaria' && /^Urgente:/.test(e.titulo || '')) {
      sub = nombreDe(e) + ' te avisa ya, sin esperar al reporte · ' + hace(e.creada) + costo;
    } else if (e.origen === 'secretaria') {
      titulo = App.Propuestas.tituloReporte(e.creada);
      sub = nombreDe(e) + ' · revisó ' + hace(e.creada) + costo;
    } else if (e.origen === 'importacion') {
      var imp = App.Propuestas.parsearImportacion(e.texto);
      if (imp) titulo = 'Importé tus notas de «' + imp.carpeta + '»';
      sub = nombreDe(e) + ' · ' + hace(e.creada) + costo;
    }
    /* la cara de quien la deja (las actas siguen con el ícono de reunión) */
    if (ag && e.origen !== 'reunion') ico = App.retratoImg(ag, 'retrato', 96);
    App.add(App.vaciar(der), cabecera(titulo, sub, volver, ico), cuerpo, pie);
    var est = e.estado === 'sin_revisar' ? h('span.insignia.aviso', 'Sin revisar') : e.estado === 'revisada' ? h('span.insignia.ok', 'Revisada') : h('span.insignia', 'Reemplazada por una versión nueva');
    var meta = h('div.entrega-meta', est, e.padre ? h('span.insignia', 'Versión con cambios') : null, linkOrigen(e));
    App.add(cuerpo, meta, bloqueEspera, bloqueAccion);
    /* una tarea que salió de una charla: «Salió de un chat con…», que abre esa charla */
    if (e.origen === 'tarea' && e.ref) api().get('/api/tareas/' + encodeURIComponent(e.ref)).then(function (r) {
      var t = r.tarea;
      if (!t || !t.charla || !t.origen || !t.origen.chat || abierta !== e.id) return;
      meta.appendChild(h('button.btn.chico.fantasma', { title: 'Abrir la charla de la que salió esta tarea', onclick: function () { App.Agente.abrirSesion(t.charla.agente, t.origen.chat); } },
        App.icono('charla'), 'Salió de un chat con ' + t.charla.nombre));
    }).catch(function () { /* la tarea ya no está: sin enlace */ });
    if (e.enCambios) {
      App.add(cuerpo, h('div.entrega-meta', h('span.insignia.aviso', h('span.giro'), ' ' + nombre(e.agente) + ' está haciendo los cambios…')));
      vigilarCambios(e.id);
    }
    if (e.archivos && e.archivos.length) {
      /* archivos como chips con el nombre (la ruta va en el title) y, a la derecha, dónde quedaron */
      var carpeta = e.archivos[0].split('/').slice(0, -1).join('/');
      App.add(cuerpo, h('div.entrega-archivos',
        h('div.entrega-archivos-cab', h('span.etiqueta-campo', e.archivos.length === 1 ? 'Archivo' : e.archivos.length + ' archivos'),
          h('div.acciones-chicas',
            App.Revisar && App.Revisar.conVista(e).length ? h('button.btn.chico', { title: 'Ver los archivos tal cual quedan y marcar qué cambiar', onclick: function () { revisar(e); } },
              App.icono('lapiz'), App.Revisar.cuantasNotas(e) ? 'Revisar (' + App.Revisar.cuantasNotas(e) + ' notas)' : 'Revisar') : null,
            h('button.btn.chico.fantasma', { title: carpeta || 'Carpeta de la oficina', onclick: function () { mostrarCarpeta(carpeta); } }, App.icono('carpeta'),
              App.nativo.hay ? 'Mostrar ' + App.nativo.enExplorador : 'Ver la carpeta'))),
        h('div.adjuntos', e.archivos.map(function (rel) {
          var guardado = enBiblioteca(e, rel);
          return h('span.entrega-archivo',
            h('button.adjunto', { onclick: function () { abrirArchivo(rel, e); }, title: rel }, App.icono(App.esMarkdown(rel) ? 'libro' : 'abrir'), h('span', nombreCorto(rel, e.archivos))),
            guardado && App.Biblioteca ? h('button.insignia.ok.insignia-link', { title: 'Ver la copia en la biblioteca', onclick: function () { App.Biblioteca.abrir(guardado.slug); } },
              App.icono('libro'), 'En la biblioteca') : null);
        }))));
    }
    if (e.retoques && e.retoques.length) meta.appendChild(h('span.insignia', { title: 'Cambiaste algo a mano después de que lo entregó' }, App.icono('lapiz'), 'Retocada a mano'));
    /* la versión con cambios: lo que pediste con notas sobre la anterior */
    var pediste = h('div');
    App.add(cuerpo, pediste);
    if (e.padre) api().get('/api/entregas/' + e.padre).then(function (r) {
      var notas = (r.entrega && r.entrega.notas) || [];
      if (!notas.length || abierta !== e.id) return;
      App.add(pediste, h('div.entrega-pediste', h('b', 'Lo que pediste'), h('ol', notas.map(function (n) {
        var a = n.ancla || {};
        return h('li', a.cita ? h('span.suave', '«' + a.cita + '»: ') : null, n.texto);
      }))));
    }).catch(function () { /* sin la anterior: no se muestra */ });
    /* el texto: en una propuesta, solo si no hay acción (la tarjeta ya dice lo mismo); en un reporte de la secretaría,
       armado por secciones si sigue el formato */
    var textoCaja = h('div');
    App.add(cuerpo, textoCaja);
    var pintarTexto = function (accion, propuestas) {
      App.vaciar(textoCaja);
      if (e.origen === 'propuesta' && accion) return;
      var armado = e.origen === 'secretaria' ? App.Propuestas.reporte(e.texto || '', propuestas, { ver: function (id) { App.Nav.ir('#/bandeja/revisar/' + id); },
          temas: memoriaSec.temas, verTema: function (slug, titulo) { verMemoria('temas', slug, titulo); }, alCambiar: function () { leerMemoriaSec(accion, propuestas); } })
        : e.origen === 'importacion' ? App.Propuestas.importacion(e.texto || '', importacion) : null;
      if (armado) { App.add(textoCaja, h('div.entrega-texto', armado)); return; }
      var doc = App.htmlSeguro(h('div.md-doc.doc-panel.entrega-texto.entrega-doc'), App.markdown(e.texto || '(sin texto)'));
      App.add(textoCaja, conPregunta(e, doc) || vistaArmada(e, doc) || doc);
    };
    /* un reporte de la secretaría: sus temas, para ver qué «Para hacer» sigue y contestarle desde acá */
    var memoriaSec = { temas: null };
    var leerMemoriaSec = function (accion, propuestas) {
      return api().get('/api/secretaria/memoria').then(function (m) {
        if (!abiertoPanel() || abierta !== e.id) return;
        memoriaSec.temas = m.temas || []; pintarTexto(accion, propuestas);
      }).catch(function () { /* sin memoria: las filas quedan sin seguimiento */ });
    };
    /* una importación: con los temas y fichas que dejó, para abrirlos desde acá */
    var importacion = { ver: verMemoria, abrirMemoria: App.SecretariaMemoria ? function () { App.SecretariaMemoria.abrir(); } : null };
    if (e.origen !== 'propuesta' && e.origen !== 'secretaria') pintarTexto(null, []);
    /* una «Acción aprobada»: la acción que ejecutó con la forma de la propuesta (ticket, tabla…) y lo que contó como resultado */
    var idAcc = e.origen === 'accion' && /^accion:(\d+)$/.exec(e.ref || '');
    if (idAcc) api().get('/api/acciones', { id: idAcc[1] }).then(function (r) {
      var ac = r.accion;
      if (!ac || !abiertoPanel() || abierta !== e.id) return;
      var estado = ac.estado === 'hecha' ? h('span.insignia.ok', 'Hecha') : ac.estado === 'error' ? h('span.insignia.error', 'Con error')
        : ac.estado === 'ejecutando' ? h('span.insignia.aviso', h('span.giro'), ' Ejecutando…') : null;
      var ver = ac.entrega ? h('button.btn.chico.fantasma', { onclick: function () { verEntrega(ac.entrega); } }, 'Ver la propuesta') : null;
      App.add(App.vaciar(textoCaja), cajaAccion(ac, estado, e.texto || ac.resultado || '', ver));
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
    var extra = { corrida: null, accion: null };
    Promise.all([
      api().get('/api/flujos/corridas', { entrega: e.id, estado: 'todas' }).then(function (r) { return (r.corridas || [])[0] || null; }).catch(function () { return null; }),
      api().get('/api/acciones', { entrega: e.id }).then(function (r) { return r.accion || null; }).catch(function () { return null; }),
      api().get('/api/esperas', { entrega: e.id, estado: 'todas' }).then(function (r) { return r.esperas || []; }).catch(function () { return []; }),
      e.origen === 'secretaria' ? accionesDelReporte(e) : Promise.resolve([])
    ]).then(function (r) {
      if (!abiertoPanel() || abierta !== e.id) return;
      extra.corrida = r[0]; extra.accion = r[1];
      if (e.origen === 'propuesta' || e.origen === 'secretaria') pintarTexto(r[1], r[3]);
      if (e.origen === 'secretaria') leerMemoriaSec(r[1], r[3]);
      pintarEspera(e, r[2], bloqueEspera);
      if (extra.corrida) {
        var c = extra.corrida;
        meta.appendChild(h('button.insignia.info.insignia-link', { title: 'Ver el flujo', onclick: function () { if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(c.id); } },
          App.icono('flujo'), 'Flujo · ' + (c.pasoNombre || ('paso ' + (c.paso + 1)))));
      }
      pintarAccion(e, extra.accion, bloqueAccion);
      pintarPie(e, extra, pie);
      if (extra.accion && extra.accion.estado === 'ejecutando') vigilarAccion(e.id);
    });
  }

  /* una entrega en texto que termina preguntando qué hacer («¿Qué hago?» + opciones numeradas): con la forma de las
     propuestas (etiqueta, contexto, opciones como tarjetas y las aclaraciones chicas abajo), en vez del texto suelto.
     Elegir una opción se la contesta al agente en la misma conversación (como «Pedir cambios»). */
  function conPregunta(e, doc) {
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
    var puede = e.estado === 'sin_revisar' && !!e.sid && !!e.agente && !e.enCambios;
    var elegir = function (n, li, btn) {
      var txt = (li.textContent || '').replace(/\s+/g, ' ').trim();
      App.confirmar('¿Le contestás a ' + nombre(e.agente) + ' con la opción ' + n + '?', txt, 'Contestar').then(function (si) {
      if (!si) return;
      btn.disabled = true;
      api().post('/api/entregas/' + e.id + '/cambios', { texto: 'Elijo la opción ' + n + ': ' + txt }).then(function () {
        App.aviso('Le contestaste a ' + nombre(e.agente) + ': opción ' + n + '.');
        refrescarUltimas(); if (App.Actividad) App.Actividad.ya();
        verEntrega(e.id);
      }).catch(function (x) { App.fallo(x); btn.disabled = false; });
      });
    };
    var opciones = Array.prototype.slice.call(lista.children).map(function (li, k) {
      var n = k + 1, cuerpo = h('div.md-doc.md.preg-op-txt');
      while (li.firstChild) cuerpo.appendChild(li.firstChild);
      var fila = h(puede ? 'button.preg-op.elegible' : 'div.preg-op', puede ? { title: 'Contestarle con esta opción' } : null, h('span.preg-num', String(n)), cuerpo);
      if (puede) fila.onclick = function () { elegir(n, cuerpo, fila); };
      return fila;
    });
    var notas = despues.map(function (n) {
      return n.tagName === 'P' ? h('div.prop-nota', App.icono('alerta'), h('span', Array.prototype.slice.call(n.childNodes))) : md([n]);
    });
    return h('div.entrega-accion.prop-caja.preg-caja',
      h('div.prop-cab', h('span.prop-tag.pregunta', App.icono('charla'), 'Pregunta'),
        e.estado === 'sin_revisar' ? h('span.insignia.aviso', 'Esperando tu respuesta') : null),
      antes.length ? h('div.preg-contexto', md(antes)) : null,
      h('div.preg-titulo', Array.prototype.slice.call(pregunta.childNodes)),
      h('div.preg-ops', opciones),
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
    if (pregunta) {
      var puede = e.estado === 'sin_revisar' && !!e.sid && !!e.agente && !e.enCambios;
      caja.appendChild(h('div.vis-pregunta',
        h('div.prop-cab', h('span.prop-tag.pregunta', App.icono('charla'), 'Te pregunta'),
          puede ? h('button.btn.chico.primario', { onclick: function () { pedirCambios(e, null, true); } }, 'Contestar') : null),
        h('div.md-doc.md.vis-txt', nodos(pregunta))));
    }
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
        var sub = x.estado === 'esperando' ? x.que + ' · ' + hace(x.creada) + (x.vencida ? ' · ya pasó el plazo' : '') + (pedidoFallo ? ' · el pedido falló' : '')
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
        var principal = acc[0] ? h('button.btn.chico', { onclick: function () { acc[0].accion(); } }, acc[0].texto) : null;
        var a = x.esperaA && App.agente(x.esperaA);
        pendientes.push(App.filaDecision({ marca: a || 'reloj', titulo: titulo, sub: sub, principal: principal, mas: acc.slice(1) }));
      }
      if (x.entregaParcial === e.id && x.estado === 'hecha' && x.entregaNueva && x.entregaNueva !== e.id) {
        filas.push(h('div.entrega-accion', h('h4', 'Ya está la versión completa'), h('div.acc-res', 'Llegó lo de ' + x.esperaANombre + ' y ' + x.agenteNombre + ' rehízo esta entrega.'),
          h('div', h('button.btn.chico', { onclick: function () { verEntrega(x.entregaNueva); } }, 'Ver la versión completa'))));
      }
      if (x.entregaNueva === e.id) {
        filas.push(h('div.entrega-accion', h('h4', 'Versión completa'), h('div.acc-res', 'Llegó lo de ' + x.esperaANombre + ' («' + x.que + '») y esta es la versión completa.'),
          x.entregaLlegada ? h('div', h('button.btn.chico.fantasma', { onclick: function () { verEntrega(x.entregaLlegada); } }, 'Ver lo que entregó ' + x.esperaANombre)) : null));
      }
    });
    if (pendientes.length) filas.unshift(App.seccion('En espera', pendientes));
    App.add(caja, filas);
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
    return api().get('/api/secretaria/reportes/' + e.id).then(function (r) { return r.acciones || []; }).catch(porSid);
  }

  /* un tema o una ficha de la memoria de la secretaría, en su hoja */
  function verMemoria(clase, slug, titulo) {
    if (App.SecretariaMemoria && App.SecretariaMemoria.ver) App.SecretariaMemoria.ver(clase + '/' + slug + '.md', titulo, { compartir: true });
  }

  function textoAprobar(ac) { return App.Propuestas.textoAprobar(ac); }

  /* la acción propuesta con la forma de su tipo (docs: bocetos/secretaria, dirección A): ticket de evento, mail o tabla,
     de dónde salió y lo que se comprobó; abajo, el resultado cuando ya se hizo */
  function pintarAccion(e, ac, caja) {
    App.vaciar(caja);
    if (!ac) return;
    var estado = {
      pendiente: h('span.insignia.aviso', 'Esperando tu aprobación'),
      ejecutando: h('span.insignia.aviso', h('span.giro'), ' Ejecutando…'),
      hecha: h('span.insignia.ok', 'Hecha'),
      error: h('span.insignia.error', 'Con error'),
      descartada: h('span.insignia', 'Descartada')
    }[ac.estado] || h('span.insignia', ac.estado);
    App.add(caja, cajaAccion(ac, estado, ac.resultado));
  }
  function cajaAccion(ac, estado, resultado, extra) {
    return h('div.entrega-accion.prop-caja',
      h('div.prop-cab', App.Propuestas.etiqueta(App.Propuestas.tipo(ac)), estado, extra || null),
      App.Propuestas.tarjeta(ac),
      resultado && ac.estado !== 'pendiente' ? h('div.prop-resultado', h('div.etiqueta-campo', ac.estado === 'error' ? 'Qué pasó' : 'Resultado'),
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

  function pintarPie(e, extra, pie) {
    listoActual = null;
    var ac = extra.accion, pendiente = !!(ac && ac.estado === 'pendiente');
    var pasoAprobacion = !!(extra.corrida && extra.corrida.pasoEstado === 'esperando_aprobacion' && extra.corrida.entrega === e.id);
    var botones = [];
    if (e.sid && e.agente && App.Agente.abrirSesion) botones.push(h('button.btn', { onclick: function () { App.Agente.abrirSesion(e.agente, e.sid); } }, 'Abrir en el chat'));
    if (e.estado !== 'cambios' && e.sid && e.agente && !e.enCambios && !pendiente) botones.push(h('button.btn', { onclick: function () { pedirCambios(e); } }, 'Pedir cambios'));
    var izq = botones; botones = [];
    if (e.enCambios) {
      // mientras trabaja no se marca: la versión nueva llega como otra entrega
    } else if (pendiente) {
      var ok = h('button.btn.primario', { onclick: function () {
        ok.disabled = true;
        api().post('/api/entregas/' + e.id + '/ejecutar').then(function () {
          App.aviso('Aprobado: ya se está ejecutando.');
          refrescarUltimas(); if (App.Actividad) App.Actividad.ya();
          verEntrega(e.id);
        }).catch(function (x) { App.fallo(x); ok.disabled = false; });
      } }, textoAprobar(ac));
      botones.push(h('button.btn', { onclick: function () {
        api().post('/api/entregas/' + e.id + '/descartar-accion').then(function () {
          App.aviso('Acción descartada.');
          refrescarUltimas(); verEntrega(e.id);
        }).catch(App.fallo);
      } }, 'Descartar'), ok);
    } else if (e.estado === 'sin_revisar' && !(ac && ac.estado === 'ejecutando')) {
      if (guardables(e).length) botones.push(h('button.btn', { onclick: function () { hojaBiblioteca(e, true, pasoAprobacion); } }, App.icono('libro'), 'Listo y a la biblioteca'));
      listoActual = function () { marcar(e, 'revisada', pasoAprobacion); };
      botones.push(h('button.btn.primario', { onclick: listoActual }, pasoAprobacion ? 'Listo, seguí' : 'Listo'));
    } else if (e.estado === 'revisada') {
      if (guardables(e).some(function (rel) { return !enBiblioteca(e, rel); })) botones.push(h('button.btn', { onclick: function () { hojaBiblioteca(e, false); } }, App.icono('libro'), 'Guardar en la biblioteca'));
      botones.push(h('button.btn.fantasma', { onclick: function () { marcar(e, 'sin-revisar'); } }, 'Marcar sin revisar'));
    }
    App.add(App.vaciar(pie), App.acciones(izq, botones));
  }

  /* ---------------- guardar en la biblioteca ---------------- */
  /* la copia de la biblioteca que salió de ese archivo de la entrega (si ya se guardó) */
  function enBiblioteca(e, rel) {
    return (e.enBiblioteca || []).filter(function (f) { return f.entrega && f.entrega.ruta === rel; })[0] || null;
  }
  function guardables(e) { return e.guardables || []; }

  /* elige qué archivos, para quién y si lo leen; guarda una copia y, si viene de «Listo y a la biblioteca», la marca revisada */
  function hojaBiblioteca(e, yListo, sigueFlujo) {
    var rels = guardables(e);
    var hj = App.hoja({ titulo: yListo ? 'Listo y a la biblioteca' : 'Guardar en la biblioteca', ancho: 520 });
    var checks = rels.map(function (rel) {
      var ck = h('input', { type: 'checkbox', checked: !enBiblioteca(e, rel) || rels.length === 1 });
      return { rel: rel, ck: ck, fila: h('label.biblio-elegir', ck, h('span', { title: rel }, rel.split('/').pop()),
        enBiblioteca(e, rel) ? h('span.insignia', 'ya está') : null) };
    });
    var ag = e.agente && App.agente(e.agente), deps = (App.E.oficina && App.E.oficina.departamentos) || [];
    var porDefecto = ag && ag.departamento && deps.some(function (d) { return d.id === ag.departamento; }) ? ag.departamento : 'compartido';
    var sel = App.elegir({ forma: 'chips', etiqueta: 'Para quién', valor: porDefecto,
      opciones: [{ valor: 'compartido', titulo: 'Toda la oficina', icono: 'personas' }].concat(deps.map(function (d) { return { valor: d.id, titulo: d.nombre, color: d.color }; })) });
    var leer = h('input', { type: 'checkbox' });
    var err = h('div.error-txt');
    App.add(hj.cuerpo,
      h('div.fila-campo', h('label.etiqueta-campo', rels.length > 1 ? 'Qué archivos' : 'Archivo'),
        rels.length > 1 ? h('div', checks.map(function (c) { return c.fila; })) : h('div', rels[0].split('/').pop())),
      h('div.fila-campo', h('label.etiqueta-campo', 'Para quién'),
        h('div.ayuda', 'Lo puede consultar quien elijas. Después lo podés cambiar desde la biblioteca.'), sel),
      h('label.biblio-elegir', leer, h('span', 'Que lo lean ahora y tomen notas desde su rol')),
      h('div.ayuda', { style: { marginTop: '10px' } }, 'Se guarda una copia: si después pedís cambios, la de la biblioteca queda como está. El bibliotecario le arma una ficha y la suma al catálogo.'),
      err);
    var ok = h('button.btn.primario', { onclick: function () {
      var elegidos = rels.length > 1 ? checks.filter(function (c) { return c.ck.checked; }).map(function (c) { return c.rel; }) : rels;
      if (!elegidos.length) { err.textContent = 'Elegí al menos un archivo.'; return; }
      ok.disabled = true; err.textContent = '';
      api().post('/api/entregas/' + e.id + '/biblioteca', { archivos: elegidos, departamento: sel.valor(), leer: leer.checked }).then(function (r) {
        hj.cerrar();
        if (App.Biblioteca && App.Biblioteca.vigilarEstado) App.Biblioteca.vigilarEstado();
        var n = (r.archivos || []).length, msg = n === 1 ? 'Guardado en la biblioteca.' : 'Guardados ' + n + ' archivos en la biblioteca.';
        if (yListo) marcar(e, 'revisada', sigueFlujo, msg + (sigueFlujo ? ' El flujo sigue.' : ''));
        else { App.aviso(msg); verEntrega(e.id); }
      }).catch(function (x) { err.textContent = x.message; ok.disabled = false; });
    } }, yListo ? 'Guardar y marcar listo' : 'Guardar');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
  }

  /* ---------------- pedir cambios (E4) ---------------- */
  /* `alListo`: qué hacer al mandarlo (desde la Bandeja se queda en la lista); sin él, se abre la entrega */
  function pedirCambios(e, alListo, contestar) {
    var hj = App.hoja({ titulo: (contestar ? 'Contestarle a ' : 'Pedir cambios a ') + nombre(e.agente), ancho: 520 });
    var txt = h('textarea.campo', { rows: 6, maxlength: 4000, autofocus: true, placeholder: contestar ? 'Tu respuesta. Por ejemplo: el turno es el 15/12 a las 10; la caja es de 30.' : 'Qué querés que cambie. Por ejemplo: más corto, con una tabla al final, sin el punto 3.' });
    var err = h('div.error-txt');
    App.add(hj.cuerpo, h('div.fila-campo', h('label.etiqueta-campo', '«' + e.titulo + '»'), txt,
      h('div.ayuda', (contestar ? 'Se lo contesta' : 'Se lo pide') + ' en la misma conversación. La versión nueva aparece como otra entrega sin revisar y esta queda reemplazada.')), err);
    var ok = h('button.btn.primario', { onclick: function () {
      var v = txt.value.trim(); if (!v) { err.textContent = contestar ? 'Escribí tu respuesta.' : 'Escribí qué querés que cambie.'; txt.focus(); return; }
      ok.disabled = true; err.textContent = '';
      api().post('/api/entregas/' + e.id + '/cambios', { texto: v }).then(function () {
        hj.cerrar();
        App.aviso(contestar ? 'Le contestaste a ' + nombre(e.agente) + '.' : nombre(e.agente) + ' se puso a hacer los cambios.');
        if (App.Actividad) App.Actividad.ya();
        if (alListo) alListo(); else verEntrega(e.id);
      }).catch(function (x) { err.textContent = x.message; ok.disabled = false; });
    } }, contestar ? 'Contestar' : 'Pedir cambios');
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
    if (donde === 'archivos') { pintarLista(); return; }   // en el archivo no hay «la próxima»: vuelve a la lista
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
    abrir: abrir, archivo: archivo, lista: lista, siguiente: siguiente, pintarTarjetas: pintarTarjetas,
    abierta: function () { return abierta; },
    donde: function () { return donde; },
    sinRevisar: function () { return sinRevisar; },
    teEsperan: function () { return teEsperan; },
    /* lo llaman avisos y permisos cuando cambian: después de que todos leyeron la misma actividad */
    contador: function () { setTimeout(pintarNumero, 0); },
    refrescar: refrescarUltimas,
    alCerrarPanel: function () { abierta = null; clearTimeout(relojAccion); },
    _verEntrega: verEntrega
  };
})();
