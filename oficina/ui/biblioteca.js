/* Biblioteca: archivos de la oficina (subidos o de carpetas vinculadas), su ficha y el conocimiento que generan.
   Todo se ordena por «de quién es»: toda la oficina o uno o más departamentos. Arriba, el buscador y los filtros
   (Documentos · Memoria · Propuestas, y «De quién» en un menú); «Subir» y «Conectar una carpeta» van al dueño elegido.
   Un documento, una carpeta vinculada o un tema de la memoria se abren en el mismo panel, con su «‹ Biblioteca». */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var relojEstado = null, estadoPrevio = null, estadoMemoria = null, memoriaCorriendo = false;
  var PROCESANDO = { pendiente: 'En cola', extrayendo: 'Leyendo el texto', fichando: 'Haciendo la ficha', leyendo: 'Los agentes lo están leyendo' };
  var OFICINA = 'compartido';
  var TIPOS = { pdf: 'PDF', csv: 'Planilla', tsv: 'Planilla', xls: 'Planilla', xlsx: 'Planilla', ods: 'Planilla', doc: 'Word', docx: 'Word', odt: 'Documento',
    md: 'Texto', markdown: 'Texto', txt: 'Texto', rtf: 'Texto', html: 'Página', htm: 'Página', ppt: 'Presentación', pptx: 'Presentación', key: 'Presentación',
    png: 'Imagen', jpg: 'Imagen', jpeg: 'Imagen', gif: 'Imagen', webp: 'Imagen', svg: 'Imagen', json: 'Datos', xml: 'Datos' };
  var actual = null;            // la biblioteca abierta (para los avisos de cambios)

  /* estado de la cola: insignia en la barra lateral y aviso cuando termina algo */
  function vigilarEstado() {
    clearTimeout(relojEstado);
    /* lo que hay para decidir en la memoria (la insignia del menú «Memoria»); sin oficina abierta no se muestra */
    api.get('/api/memoria').then(function (m) {
      var antes = App.Memoria ? App.Memoria.contar(estadoMemoria) : 0;
      estadoMemoria = m;
      if (App.Memoria && App.Memoria.contar(m) !== antes) App.emit('memoria');
      /* el bibliotecario de la oficina pixel trabaja y avisa según esto; mientras ordena se mira más seguido */
      if (App.Oficina && App.Oficina.bibliotecario) App.Oficina.bibliotecario(m);
      memoriaCorriendo = !!m.corriendo;
    }).catch(function () {});
    api.get('/api/biblioteca/estado').then(function (st) {
      var b = App.dom && App.dom.navBib;
      if (b) {
        var trabajo = st.pendientes || (st.cola || []).length;
        b.className = 'insignia' + (trabajo ? ' info' : st.propuestas ? ' aviso' : '') + (!trabajo && !st.propuestas ? ' oculto' : '');
        b.textContent = trabajo ? 'Leyendo ' + trabajo : st.propuestas ? st.propuestas + (st.propuestas === 1 ? ' propuesta' : ' propuestas') : '';
      }
      var cambio = estadoPrevio && (estadoPrevio.pendientes !== st.pendientes || estadoPrevio.total !== st.total || estadoPrevio.propuestas !== st.propuestas);
      estadoPrevio = st;
      if (cambio) App.emit('biblioteca');
      relojEstado = setTimeout(vigilarEstado, st.pendientes || (st.cola || []).length ? 2500 : memoriaCorriendo ? 4000 : 15000);
    }).catch(function () { relojEstado = setTimeout(vigilarEstado, 20000); });
  }
  App.on('biblioteca', function () { if (actual) actual.alCambiar(); });
  App.on('memoria', function () { if (actual) actual.alCambiarMemoria(); });

  /* ---- dueños: «compartido» (toda la oficina) o ids de departamento ---- */
  function deptos() { return App.E.oficina.departamentos || []; }
  function nombreDueno(id) { if (id === OFICINA) return 'Toda la oficina'; var d = App.depto(id); return d ? d.nombre : 'un departamento que ya no está'; }
  function yLista(n) { return n.length < 2 ? (n[0] || '') : n.slice(0, -1).join(', ') + ' y ' + n[n.length - 1]; }
  function frase(ids) { return yLista(ids.map(nombreDueno)); }
  function deQuien(duenos) { return duenos[0] === OFICINA ? 'de toda la oficina' : 'de ' + frase(duenos); }
  /* la marca de un dueño: el ícono de la oficina, o el color del departamento (el color es un dato: va inline) */
  function marcaDueno(id) {
    if (id === OFICINA) return 'personas';
    var d = App.depto(id);
    return h('span.ico.biblio-marca-dep', h('span.biblio-punto', { style: { background: (d && d.color) || '#9a9a9a' } }));
  }
  function puntoDueno(id) {
    if (id === OFICINA) return App.icono('personas');
    var d = App.depto(id);
    return h('span.biblio-punto', { style: { background: (d && d.color) || '#9a9a9a' } });
  }
  function agentesDe(id) {
    var ags = App.E.oficina.agentes || [];
    return id === OFICINA ? ags : ags.filter(function (a) { return a.departamento === id; });
  }
  /* departamentos de una carpeta vinculada, según su alcance */
  function duenosVinculo(v) {
    var al = v.alcance;
    if (!al || al === 'oficina') return [OFICINA];
    if (al.departamentos) return al.departamentos.slice();
    var ds = [];
    (al.agentes || []).forEach(function (id) { var a = App.agente(id); if (a && a.departamento && ds.indexOf(a.departamento) < 0) ds.push(a.departamento); });
    return ds.length ? ds : [OFICINA];
  }
  function duenosArchivo(f) { return f.departamentos && f.departamentos.length ? f.departamentos : [f.departamento || OFICINA]; }
  function nombreAgente(id) { return id ? App.humano.quien(id) : 'una reunión'; }
  function nombreCarpeta(v) { return String(v.ruta).split(/[\\/]/).filter(Boolean).pop() || v.ruta; }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }

  /* ---- un documento: su tipo, su marca y su estado de lectura ---- */
  function tipoDe(f) { var t = String(f.tipo || '').toLowerCase(); return TIPOS[t] || (t ? t.toUpperCase() : 'Archivo'); }
  function iconoDe(f) { var t = tipoDe(f); return t === 'Planilla' ? 'planilla' : t === 'Imagen' ? 'camara' : t === 'Presentación' ? 'parte' : 'libro'; }
  function estadoArchivo(f) {
    if (f.estado === 'error') return App.estado('fallo', { title: 'No se pudo leer' + (f.error ? ': ' + f.error : '') });
    if (f.estado === 'pendiente') return App.estado('por_empezar', { texto: 'En cola', title: 'Espera su turno para que lo lean' });
    if (f.estado && f.estado !== 'listo') return App.estado('trabajando', { texto: 'Leyendo', title: PROCESANDO[f.estado] || f.estado });
    return null;
  }

  /* menú «¿De quién es?»: toda la oficina, o uno o más departamentos (se aplica en cada toque y el menú queda abierto) */
  function menuDueno(ancla, duenos, alCambiar, deCarpeta) {
    var elegidos = duenos.slice();
    var caja = h('div.biblio-menu');
    function opcion(id) {
      var on = elegidos.indexOf(id) >= 0;
      return h('button.menu-item' + (on ? '.sel' : ''), { type: 'button', role: 'menuitemcheckbox', 'aria-checked': on ? 'true' : 'false', onclick: function () {
        if (id === OFICINA) elegidos = [OFICINA];
        else {
          elegidos = elegidos.filter(function (x) { return x !== OFICINA; });
          var i = elegidos.indexOf(id);
          if (i >= 0) elegidos.splice(i, 1); else elegidos.push(id);
          if (!elegidos.length) elegidos = [OFICINA];
        }
        pintarMenu();
        alCambiar(elegidos.slice());
      } }, puntoDueno(id), h('span.menu-txt', nombreDueno(id)),
        id !== OFICINA ? h('small', plural(agentesDe(id).length, 'agente', 'agentes')) : null,
        h('span.biblio-check', on ? App.icono('ok') : null));
    }
    function pintarMenu() {
      App.add(App.vaciar(caja),
        h('div.menu-tit', deCarpeta ? '¿Quién puede abrirla? Podés marcar varios' : '¿De quién es? Podés marcar varios'),
        opcion(OFICINA), h('div.menu-sep'), deptos().map(function (d) { return opcion(d.id); }));
    }
    pintarMenu();
    App.emergente(ancla, caja, 'menu');
  }

  /* `slug` (opcional): abre con ese documento a la vista (por ejemplo, recién guardado desde una entrega) */
  function abrir(slug) {
    if (App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    App.abrirDerecho('biblioteca');
    var der = App.dom.derecho;
    var vista = 'docs';            // 'docs' | 'memoria' | 'propuestas'
    var dueno = 'todo';            // 'todo' | 'compartido' | id de departamento
    var det = typeof slug === 'string' && slug ? { tipo: 'archivo', id: slug } : null;   // {tipo: 'archivo'|'carpeta', id, desde?: id de carpeta}
    var archivos = [], vinculos = [], cargado = false, pedido = 0;
    var raiz = h('div.hoja-panel.biblio'), iniciada = false;

    var buscar = h('input.campo', { type: 'search', placeholder: 'Buscar en todos los documentos…', 'aria-label': 'Buscar en la biblioteca' });
    /* ⌘K deja la búsqueda en App.Biblioteca.busquedaPendiente antes de navegar acá */
    if (App.Biblioteca && App.Biblioteca.busquedaPendiente) { buscar.value = App.Biblioteca.busquedaPendiente; App.Biblioteca.busquedaPendiente = ''; }
    buscar.addEventListener('input', App.debounce(function () { if (vista !== 'docs') { vista = 'docs'; pintar(); } cargar(); }, 150));
    var input = h('input.oculto', { type: 'file', multiple: true, onchange: function () { subir(input.files); input.value = ''; } });

    function vivo() { return App.modoDerecho() === 'biblioteca' && der.contains(raiz); }
    /* a dónde va lo que se sube o se vincula: el departamento elegido, o toda la oficina */
    function destino() { return App.depto(dueno) ? dueno : OFICINA; }
    function textoDestino() { return destino() === OFICINA ? 'toda la oficina' : nombreDueno(destino()); }
    function q() { return buscar.value.trim(); }

    var cargar = App.debounce(function () {
      var n = ++pedido;
      Promise.all([api.get('/api/archivos', { q: q() }), api.get('/api/vinculos')]).then(function (rs) {
        if (n !== pedido || !vivo()) return;
        archivos = rs[0].archivos || [];
        vinculos = rs[1].vinculos || [];
        cargado = true;
        if (det && det.tipo === 'carpeta') pintar();
        else if (!det && vista === 'docs') pintarDocs();
      }).catch(function (e) { if (vivo() && !det && vista === 'docs' && zona) App.vaciar(zona).appendChild(App.avisoCaja('error', e.message)); });
    }, 150);

    function pintar() {
      if (App.modoDerecho() !== 'biblioteca' || (iniciada && !der.contains(raiz))) return;
      iniciada = true;
      if (det) pintarDetalle(); else pintarLista();
    }
    function pantalla(cab, cuerpo, pie) {
      App.add(App.vaciar(raiz), cab, h('div.der-cuerpo', h('div.cuerpo-panel', cuerpo)), pie ? h('div.der-pie', pie) : null);
      if (raiz.parentNode !== der) App.add(App.vaciar(der), raiz);
      raiz.querySelector('.der-cuerpo').scrollTop = 0;
    }

    /* ================= la lista ================= */
    var cab = null, zona = null, seg = null;
    /* el número de lo que espera en la memoria y en las propuestas va en su opción */
    function opcionesVista() {
      var np = (estadoPrevio && estadoPrevio.propuestas) || 0, nm = App.Memoria.contar(estadoMemoria);
      return [{ valor: 'docs', titulo: 'Documentos' }, { valor: 'memoria', titulo: 'Memoria' + (nm ? ' (' + nm + ')' : '') },
        { valor: 'propuestas', titulo: 'Propuestas' + (np ? ' (' + np + ')' : '') }];
    }
    function ponerCuentas() {
      if (!seg) return;
      var bs = seg.querySelectorAll('.seg-op');
      opcionesVista().forEach(function (o, i) { if (bs[i]) bs[i].textContent = o.titulo; });
    }
    function pintarLista() {
      var btnSubir = h('button.btn.primario.chico', { title: 'Subir a ' + textoDestino(), onclick: function () { input.click(); } }, App.icono('subir'), 'Subir');
      cab = App.cabPanel({ icono: 'libro', titulo: 'Biblioteca', sub: vista === 'docs' ? '…' : null, acciones: vista === 'docs' ? [btnSubir] : null,
        mas: [{ texto: 'Conectar una carpeta', icono: 'enlace', accion: vincular }] });
      zona = h('div.biblio-zona');
      seg = App.elegir({ forma: 'segmento', etiqueta: 'Qué mirar', valor: vista, alCambiar: function (v) { vista = v; pintar(); }, opciones: opcionesVista() });
      var filtros = h('div.biblio-filtros', seg, vista === 'docs' ? chipDueno() : null);
      pantalla(cab, [h('div.biblio-cab', vista === 'docs' ? h('div.biblio-buscar', App.icono('buscar'), buscar) : null, filtros), zona]);
      raiz.appendChild(input);
      if (vista === 'memoria') {
        App.Memoria.pintar(zona, { detalle: detalleDe, alCambiar: function () { var n = App.Memoria.contar(estadoMemoria); vigilarEstado(); return n; } });
        return;
      }
      if (vista === 'propuestas') { cargarPropuestas(); return; }
      if (cargado) pintarDocs(); else zona.appendChild(App.cargando('Trayendo la biblioteca…'));
    }

    /* «De quién»: todo, toda la oficina o un departamento (en un menú, con cuántos tiene cada uno) */
    function chipDueno() {
      var elegido = dueno !== 'todo';
      return h('button.chip' + (elegido ? '.sel' : ''), { type: 'button', 'aria-haspopup': 'menu', onclick: function (ev) {
        function item(v, texto, extra) {
          return Object.assign({ texto: texto, nota: cargado ? String(cuenta(v)) : null, icono: dueno === v ? 'ok' : null,
            accion: function () { dueno = v; pintar(); } }, extra || {});
        }
        App.menu(ev.currentTarget, [{ titulo: 'De quién es' }, item('todo', 'Todo'), item(OFICINA, 'Toda la oficina'), '-']
          .concat(deptos().map(function (d) { return item(d.id, d.nombre); })));
      } }, App.icono('deslizadores'), h('span', elegido ? nombreDueno(dueno) : 'De quién'));
    }

    function esDe(duenos, v) { return v === 'todo' || duenos.indexOf(v) >= 0; }
    function vinculoDe(f) { return f.vinculo ? vinculos.filter(function (x) { return x.id === f.vinculo; })[0] : null; }
    function duenosDe(f) { var v = f.origen === 'vinculo' ? vinculoDe(f) : null; return v ? duenosVinculo(v) : duenosArchivo(f); }
    function cuenta(v) {
      return archivos.filter(function (f) { return f.origen !== 'vinculo' && esDe(duenosArchivo(f), v); }).length
        + vinculos.filter(function (x) { return esDe(duenosVinculo(x), v); }).length;
    }

    function filaArchivo(f, alTocar) {
      var sub = q() && f.snippet ? f.snippet.replace(/[\[\]]/g, '')
        : [tipoDe(f), App.tam(f.tam || 0), f.estado === 'error' ? 'no se pudo leer' : deQuien(duenosDe(f))].join(' · ');
      return App.fila({ marca: iconoDe(f), titulo: f.titulo || f.nombre, sub: sub, sub2: !!(q() && f.snippet), estado: estadoArchivo(f), alTocar: alTocar, title: f.nombre });
    }
    function filaCarpeta(v) {
      var sub = [plural(v.archivos || 0, 'archivo', 'archivos'), v.existe === false ? 'no se encuentra' : deQuien(duenosVinculo(v))].join(' · ');
      var estado = v.existe === false ? App.estado('fallo', { title: 'No encuentro la carpeta en esa ubicación' })
        : v.pendientes ? App.estado('trabajando', { texto: 'Leyendo', title: plural(v.pendientes, 'archivo en proceso', 'archivos en proceso') }) : null;
      return App.fila({ marca: 'carpeta', titulo: nombreCarpeta(v), sub: sub, estado: estado, title: App.humano.ruta(v.ruta).completa,
        alTocar: function () { verDetalle({ tipo: 'carpeta', id: v.id }); } });
    }

    function pintarDocs() {
      if (!zona || vista !== 'docs' || det) return;
      App.vaciar(zona);
      var texto = q();
      var carpetas = vinculos.filter(function (v) {
        return esDe(duenosVinculo(v), dueno) && (!texto || archivos.some(function (f) { return f.vinculo === v.id; }));
      });
      var docs = archivos.filter(function (f) { return (f.origen !== 'vinculo' || texto) && esDe(duenosDe(f), dueno); });
      cab.ponerSub(plural(docs.length, 'documento', 'documentos') + (carpetas.length ? ' · ' + plural(carpetas.length, 'carpeta', 'carpetas') : '')
        + (dueno !== 'todo' ? ' ' + deQuien([dueno]) : ''));
      if (!carpetas.length && !docs.length) {
        zona.appendChild(texto ? App.vacio('buscar', 'No encontré nada con «' + texto + '»', 'Probá con otra palabra.')
          : App.vacio('libro', dueno === 'todo' ? 'Todavía no hay documentos' : 'Todavía no hay documentos ' + deQuien([dueno]),
            (App.tactil() ? 'Tocá' : 'Arrastrá documentos acá o tocá') + ' «Subir»: van a ' + textoDestino() + '. También podés cambiarle el dueño a uno que ya esté, desde el documento.',
            [h('button.btn', { type: 'button', onclick: function () { input.click(); } }, App.icono('subir'), 'Subir a ' + textoDestino())]));
        return;
      }
      var cajaDocs = docs.length ? App.caja(docs.map(function (f) { return filaArchivo(f, function () { verDetalle({ tipo: 'archivo', id: f.slug }); }); })) : null;
      var cajaCarp = carpetas.length ? App.caja(carpetas.map(filaCarpeta)) : null;
      if (cajaDocs && cajaCarp) App.add(zona, App.seccion('Carpetas conectadas', cajaCarp), App.seccion('Documentos', cajaDocs));
      else zona.appendChild(cajaDocs || cajaCarp);
      if (dueno !== 'todo') {
        var gente = dueno === OFICINA ? 'Material general: lo puede consultar cualquier agente.'
          : agentesDe(dueno).length ? 'Lo consultan ' + yLista(agentesDe(dueno).map(function (a) { return a.nombre; })) + '.' : 'Todavía sin agentes en ' + nombreDueno(dueno) + '.';
        zona.lastChild.appendChild(h('div.ayuda.biblio-gente', gente));
      }
    }

    /* ================= el detalle (documento, carpeta o tema) ================= */
    function verDetalle(d) {
      if (!det) App.subvista(volverALista);
      det = d;
      pintar();
    }
    function volverALista() { det = null; pintar(); }
    function atras() { App.salirSubvista(volverALista); }
    /* «‹ Biblioteca» (o «‹ la carpeta» si el documento se abrió desde ella) */
    function volverDe() {
      var v = det && det.desde && vinculos.filter(function (x) { return x.id === det.desde; })[0];
      if (v) return { texto: nombreCarpeta(v), accion: function () { det = { tipo: 'carpeta', id: v.id }; pintar(); } };
      return { texto: 'Biblioteca', accion: atras };
    }
    /* para la memoria: un tema abierto con la misma cabecera y el mismo volver que un documento */
    function detalleDe(op) {
      if (!vivo()) return;
      if (!det) App.subvista(volverALista);
      det = { tipo: 'tema' };
      pantalla(App.cabPanel({ icono: op.icono || 'libro', titulo: op.titulo, sub: op.sub, estado: op.estado, mas: op.mas, notaMas: op.notaMas,
        volver: { texto: op.volver || 'Memoria', accion: atras } }), op.cuerpo, op.pie);
    }

    function pintarDetalle() {
      if (det.tipo === 'tema') { volverALista(); return; }
      if (det.tipo === 'carpeta') {
        if (!cargado) { pantalla(App.cabPanel({ icono: 'carpeta', titulo: 'Carpeta conectada', volver: volverDe() }), App.cargando('Trayendo la carpeta…')); cargar(); return; }
        var v = vinculos.filter(function (x) { return x.id === det.id; })[0];
        if (!v) { det = null; pintar(); return; }
        detalleCarpeta(v);
        return;
      }
      var slug = det.id;
      pantalla(App.cabPanel({ icono: 'libro', titulo: 'Documento', volver: volverDe() }), App.cargando('Abriendo el documento…'));
      if (!cargado) cargar();
      api.get('/api/archivos/' + encodeURIComponent(slug)).then(function (r) {
        if (!vivo() || !det || det.id !== slug) return;
        detalleArchivo(r.archivo, r.texto);
      }).catch(function (e) {
        if (!vivo() || !det || det.id !== slug) return;
        pantalla(App.cabPanel({ icono: 'libro', titulo: 'Documento', volver: volverDe() }), App.avisoCaja('error', e.message));
      });
    }

    function asignarArchivo(f, duenos) {
      return api.patch('/api/archivos/' + encodeURIComponent(f.slug), { departamentos: duenos }).then(function (r) {
        archivos = archivos.map(function (x) { return x.slug === f.slug ? Object.assign({}, x, r.archivo, { snippet: x.snippet }) : x; });
        pintar();
      }).catch(App.fallo);
    }
    function asignarCarpeta(v, duenos) {
      var alcance = duenos[0] === OFICINA ? 'oficina' : { departamentos: duenos };
      return api.patch('/api/vinculos/' + encodeURIComponent(v.id), { alcance: alcance }).then(function (r) {
        vinculos = vinculos.map(function (x) { return x.id === v.id ? r.vinculo : x; });
        pintar();
      }).catch(App.fallo);
    }

    /* una fila por dueño: quién lo leyó y quién falta (en la bajada) */
    function filasDuenos(f, duenos) {
      var lect = (f && f.lectura) || {}, pend = (f && f.leer) || [];
      var leidos = function (ags) { return ags.filter(function (a) { return lect[a.id] === 'ok'; }); };
      var nombres = function (ags) { return yLista(ags.map(function (a) { return a.nombre; })); };
      return duenos.map(function (id) {
        var sub;
        if (!f) sub = id === OFICINA ? 'Cualquier agente puede abrir los originales' : agentesDe(id).length ? 'Pueden abrirla ' + nombres(agentesDe(id)) : 'Todavía sin agentes';
        else if (id === OFICINA) {
          var ya = Object.keys(lect).filter(function (x) { return lect[x] === 'ok'; }).map(App.agente).filter(Boolean);
          sub = ya.length ? 'Lo leyeron ' + nombres(ya) : 'Lo puede consultar cualquier agente';
        } else {
          var ags = agentesDe(id), ok = leidos(ags), faltan = ags.filter(function (a) { return lect[a.id] !== 'ok'; });
          var leyendo = faltan.filter(function (a) { return pend.indexOf(a.id) >= 0; });
          sub = !ags.length ? 'Todavía sin agentes'
            : f.estado !== 'listo' && f.estado !== 'error' ? (f.estado === 'leyendo' ? 'Lo están leyendo ' + nombres(leyendo.length ? leyendo : ags) : 'Lo leen cuando termine la ficha, si pedís que lo lean')
              : !faltan.length ? 'Lo leyeron ' + nombres(ok) : !ok.length ? 'Todavía no lo leyeron' : 'Lo leyó ' + nombres(ok) + ' · falta ' + nombres(faltan);
        }
        return App.fila({ marca: marcaDueno(id), titulo: nombreDueno(id), sub: sub });
      });
    }
    function botonCambiar(duenos, alCambiar, deCarpeta) {
      var b = h('button.btn.chico.fantasma', { type: 'button', onclick: function () { menuDueno(b, duenos, alCambiar, deCarpeta); } }, 'Cambiar');
      return b;
    }

    function detalleArchivo(f, texto) {
      var fi = f.ficha || {}, slug = f.slug, vinc = f.origen === 'vinculo';
      var v = vinc ? vinculoDe(f) : null;
      var duenos = vinc && v ? duenosVinculo(v) : duenosArchivo(f);
      var cambiar = vinc ? function (d) { if (v) asignarCarpeta(v, d); } : function (d) { asignarArchivo(f, d); };
      var listo = f.estado === 'listo', fallo = f.estado === 'error';
      function quitar() {
        App.confirmar('¿Quitar ' + f.nombre + '?', 'Va a la papelera de la oficina (no se borra) y sale del catálogo.', 'Quitar', true).then(function (si) {
          if (si) api.del('/api/archivos/' + encodeURIComponent(slug)).then(function () { atras(); cargar(); }).catch(App.fallo);
        });
      }
      function abrirOriginal() { api.get('/api/archivos/' + encodeURIComponent(slug) + '/original').then(App.abrirContenido).catch(App.fallo); }
      function queLoLean() {
        api.post('/api/archivos/' + encodeURIComponent(slug) + '/leer', {}).then(function (r) {
          App.aviso('Lo van a leer ' + yLista((r.agentes || []).map(function (id) { return App.humano.quien(id); })) + '.');
          vigilarEstado(); cargar(); pintar();
        }).catch(App.fallo);
      }
      function reintentar() { api.post('/api/archivos/' + encodeURIComponent(slug) + '/reprocesar', {}).then(function () { vigilarEstado(); cargar(); pintar(); }).catch(App.fallo); }

      var mas = [];
      if (f.entrega && App.Entregables) mas.push({ texto: 'Ver la entrega', icono: 'bandeja', accion: function () { App.Entregables.abrir(f.entrega.id); } });
      if (v) mas.push({ texto: 'Ver la carpeta «' + nombreCarpeta(v) + '»', icono: 'carpeta', accion: function () { det = { tipo: 'carpeta', id: v.id }; pintar(); } });
      if (fallo) mas.push({ texto: 'Abrir el original', icono: 'abrir', accion: abrirOriginal });
      if (!vinc) mas.push('-', { texto: 'Quitar de la biblioteca', icono: 'papelera', peligro: true, accion: quitar });
      var nota = [f.nombre + (v ? ' · en la carpeta «' + nombreCarpeta(v) + '»' : ''),
        f.entrega ? 'Lo entregó ' + nombreAgente(f.entrega.agente) + '; es una copia de cuando lo guardaste.' : null].filter(Boolean).join(' · ');

      var pie = fallo ? [h('button.btn.primario', { type: 'button', onclick: reintentar }, App.icono('recargar'), 'Reintentar')]
        : [listo ? h('button.btn', { type: 'button', title: 'Que lo lean ahora y tomen notas desde su rol', onclick: queLoLean }, 'Que lo lean') : null,
          h('button.btn.primario', { type: 'button', onclick: abrirOriginal }, App.icono('abrir'), 'Abrir')].filter(Boolean);

      var sugeridos = vinc ? [] : (fi.util_para || []).filter(function (d) { return App.depto(d) && duenos.indexOf(d) < 0; });
      var sugerencia = sugeridos.length ? App.seccion(duenos[0] === OFICINA ? 'Le sirve sobre todo a' : 'También le serviría a', App.caja(sugeridos.map(function (id) {
        return App.fila({ marca: marcaDueno(id), titulo: nombreDueno(id), sub: duenos[0] === OFICINA ? 'Lo propone el bibliotecario' : 'El bibliotecario cree que también le sirve',
          principal: h('button.btn.chico', { type: 'button', onclick: function () { asignarArchivo(f, duenos[0] === OFICINA ? [id] : duenos.concat([id])); } },
            duenos[0] === OFICINA ? 'Asignar' : 'Sumar') });
      }))) : null;
      var temas = fi.temas && fi.temas.length ? h('div.chips-fila', fi.temas.map(function (t) { return h('span.chip.fijo', t); })) : null;

      pantalla(
        App.cabPanel({ icono: iconoDe(f), titulo: f.titulo || f.nombre, sub: tipoDe(f) + ' · ' + App.tam(f.tam || 0) + ' · ' + (App.hace(f.actualizado) || App.fecha(f.actualizado)),
          estado: estadoArchivo(f), volver: volverDe(), mas: mas, notaMas: nota }),
        [fallo ? App.avisoCaja('error', 'No se pudo leer' + (f.error ? ': ' + f.error : '.')) : null,
          !listo && !fallo ? App.avisoCaja('info', (PROCESANDO[f.estado] || 'Procesando') + '…', { giro: true }) : null,
          f.aviso ? App.avisoCaja('aviso', f.aviso) : null,
          App.seccion(vinc ? 'Quién puede abrir su carpeta' : 'De quién es', App.caja(filasDuenos(f, duenos)), { accion: botonCambiar(duenos, cambiar, vinc) }),
          sugerencia,
          fi.resumen ? App.seccion('Resumen', h('p.lectura.biblio-resumen', fi.resumen)) : null,
          fi.datos_clave && fi.datos_clave.length ? App.seccion('Datos clave', h('ul.lectura.biblio-datos', fi.datos_clave.map(function (x) { return h('li', x); }))) : null,
          temas ? App.seccion('Temas', temas) : null,
          texto ? h('details.biblio-texto', h('summary', 'Texto completo'), h('div.texto-largo', texto)) : null],
        App.acciones(null, pie));
    }

    function detalleCarpeta(v) {
      var duenos = duenosVinculo(v), suyos = archivos.filter(function (f) { return f.vinculo === v.id; });
      var quienes = duenos[0] === OFICINA ? 'Las fichas las puede consultar cualquier agente.'
        : (v.alcance && v.alcance.agentes ? 'Solo ' + yLista(v.alcance.agentes.map(App.humano.quien)) : 'Solo los agentes de ' + frase(duenos)) + ' pueden abrir los originales. Las fichas las puede consultar cualquiera.';
      function desvincular() {
        App.confirmar('¿Desconectar la carpeta?', 'La carpeta y sus archivos no se tocan; solo deja de estar en la biblioteca.', 'Desconectar', true).then(function (si) {
          if (si) api.del('/api/vinculos/' + encodeURIComponent(v.id)).then(function () { atras(); cargar(); }).catch(App.fallo);
        });
      }
      var r = App.humano.ruta(v.ruta);
      pantalla(
        App.cabPanel({ icono: 'carpeta', titulo: nombreCarpeta(v), sub: r.completa, volver: { texto: 'Biblioteca', accion: atras },
          estado: v.existe === false ? App.estado('fallo', { title: 'No encuentro la carpeta' }) : v.pendientes ? App.estado('trabajando', { texto: 'Leyendo' }) : null,
          mas: [{ texto: 'Desconectar la carpeta', icono: 'enlace', peligro: true, accion: desvincular }], notaMas: v.ruta }),
        [v.existe === false ? App.avisoCaja('error', 'No encuentro la carpeta en esa ubicación.') : null,
          h('div', App.seccion('Quién puede abrirla', App.caja(filasDuenos(null, duenos)), { accion: botonCambiar(duenos, function (d) { asignarCarpeta(v, d); }, true) }),
            h('div.ayuda', quienes)),
          App.seccion('Archivos', suyos.length
            ? App.caja(suyos.map(function (f) { return filaArchivo(f, function () { det = { tipo: 'archivo', id: f.slug, desde: v.id }; pintar(); }); }))
            : App.vacio('carpeta', 'Todavía no hay archivos leídos', 'Tocá «Actualizar» para buscar los archivos de la carpeta.'), { cuenta: suyos.length ? String(suyos.length) : null })],
        App.acciones(null, [h('button.btn.primario', { type: 'button', onclick: function () { escanear(v.id); } }, App.icono('recargar'), 'Actualizar')]));
    }

    function escanear(id) {
      return api.post('/api/vinculos/' + encodeURIComponent(id) + '/escanear', {}).then(function (r) {
        App.aviso(r && r.aviso ? r.aviso : 'Buscando cambios en la carpeta…');
        vigilarEstado(); cargar();
      }).catch(App.fallo);
    }

    /* ---- subir (arrastrar o botón): al dueño elegido ---- */
    function subir(files) {
      files = Array.prototype.slice.call(files || []);
      if (!files.length) return;
      var dep = destino(), a = textoDestino();
      var i = 0, subidos = 0;
      /* con varios, una fila en «Trabajando ahora» con cuántos van (trabajos.js); con uno solo alcanza la tostada */
      var id = files.length > 1 && App.Trabajos ? 'biblioteca-subir-' + Date.now() : null;
      var ver = function () { App.Biblioteca.abrir(); };
      if (!id) App.aviso('Subiendo ' + plural(files.length, 'archivo', 'archivos') + ' a ' + a + '…');
      (function siguiente() {
        if (id) App.Trabajos.poner(id, { tipo: 'biblioteca', titulo: 'Subiendo a ' + a, sub: i + ' de ' + plural(files.length, 'archivo', 'archivos'), pct: i / files.length, alTocar: ver });
        if (i >= files.length) {
          if (id) App.Trabajos.terminar(id, { fin: subidos ? plural(subidos, 'archivo', 'archivos') + ' en ' + a : 'No se subió ningún archivo a ' + a, fallo: !subidos });
          cargar(); vigilarEstado(); return;
        }
        var f = files[i++];
        var lector = new FileReader();
        lector.onload = function () {
          var b64 = String(lector.result).split(',')[1] || '';
          api.post('/api/archivos', { nombre: f.name, departamento: dep, base64: b64 })
            .then(function (r) { if (r.duplicado) App.aviso(f.name + ' ya estaba en ' + a + '.'); else subidos++; })
            .catch(function (e) { App.aviso(f.name + ': ' + e.message, true); })
            .then(siguiente);
        };
        lector.onerror = function () { App.aviso('No pude leer ' + f.name, true); siguiente(); };
        lector.readAsDataURL(f);
      })();
    }
    var capaSoltar = null;
    function enLista() { return !det && vista === 'docs'; }
    raiz.addEventListener('dragover', function (e) {
      if (!enLista()) return;
      e.preventDefault();
      if (!capaSoltar) { capaSoltar = h('div.soltar', 'Soltá para subir a ' + textoDestino()); raiz.appendChild(capaSoltar); }
    });
    raiz.addEventListener('dragleave', function (e) { if (capaSoltar && !raiz.contains(e.relatedTarget)) { capaSoltar.remove(); capaSoltar = null; } });
    raiz.addEventListener('drop', function (e) {
      if (!enLista()) return;
      e.preventDefault();
      if (capaSoltar) { capaSoltar.remove(); capaSoltar = null; }
      subir(e.dataTransfer.files);
    });

    /* ---- vincular una carpeta: queda del dueño elegido ---- */
    function vincular() {
      App.elegirCarpeta('Elegí la carpeta a conectar').then(function (ruta) {
        if (!ruta) return;
        var dep = destino();
        api.post('/api/vinculos', { ruta: ruta, alcance: dep === OFICINA ? 'oficina' : { departamentos: [dep] } }).then(function (r) {
          App.aviso('Carpeta conectada a ' + textoDestino() + '. Se van a leer sus archivos.');
          vinculos.push(r.vinculo);
          verDetalle({ tipo: 'carpeta', id: r.vinculo.id });
          escanear(r.vinculo.id);
        }).catch(App.fallo);
      });
    }

    /* ---- propuestas de cambio al conocimiento ---- */
    function cargarPropuestas() {
      App.vaciar(zona).appendChild(App.cargando('Trayendo las propuestas…'));
      api.get('/api/biblioteca/propuestas').then(function (r) {
        if (!vivo() || vista !== 'propuestas' || det) return;
        App.vaciar(zona);
        if (!r.propuestas.length) {
          zona.appendChild(App.vacio('ok', 'Todo al día', 'Cuando un documento contradiga lo que la oficina tiene anotado, el bibliotecario propone un cambio acá. Nada se modifica sin tu OK.'));
          return;
        }
        zona.appendChild(h('p.ayuda', 'Cuando un documento contradice lo que la oficina tiene anotado, el bibliotecario propone un cambio. Nada se modifica sin tu OK.'));
        r.propuestas.forEach(function (p) {
          var doc = p.archivo ? archivos.filter(function (f) { return f.slug === p.archivo; })[0] : null;
          zona.appendChild(h('div.caja.biblio-prop',
            h('div.biblio-prop-tit', p.titulo || 'Propuesta'),
            p.archivo ? h('div.ayuda', 'Sale de ', h('button.enlace', { type: 'button', onclick: function () { vista = 'docs'; verDetalle({ tipo: 'archivo', id: p.archivo }); } },
              doc ? doc.titulo : App.humano.ruta(p.archivo).corta)) : null,
            p.sugerencia ? h('p.biblio-prop-txt', p.sugerencia) : null,
            h('div.difs', h('div', h('div.rot', 'Hoy dice'), p.actual || '—'), h('div', h('div.rot', 'Propuesta'), p.nuevo || '—')),
            App.acciones(null, [
              h('button.btn.chico', { type: 'button', onclick: function () { resolver(p.id, false); } }, 'Rechazar'),
              h('button.btn.chico.primario', { type: 'button', onclick: function () { resolver(p.id, true); } }, 'Aceptar')])));
        });
      }).catch(function (e) { if (vivo()) App.vaciar(zona).appendChild(App.avisoCaja('error', e.message)); });
    }
    function resolver(id, ok) {
      api.post('/api/biblioteca/propuestas/' + encodeURIComponent(id), { aceptar: ok }).then(function () { App.aviso(ok ? 'Cambio aplicado.' : 'Propuesta descartada.'); vigilarEstado(); pintar(); }).catch(App.fallo);
    }

    actual = {
      alCambiar: function () { if (vivo()) { cargar(); ponerCuentas(); } else if (actual && !der.contains(raiz)) actual = null; },
      alCambiarMemoria: function () { if (vivo()) ponerCuentas(); }
    };
    pintar();
    cargar();
  }

  App.Biblioteca = { abrir: abrir, vigilarEstado: vigilarEstado, busquedaPendiente: '' };
})();
