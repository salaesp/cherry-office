/* Explorador de carpetas: en la app nativa usa el panel de macOS; en el navegador, uno propio sobre /api/fs/carpetas.
   También muestra los archivos de la oficina cuando no hay Finder a mano. */
(function () {
  'use strict';
  var h = App.h, api = App.api;

  /* op: {oficinas: true} marca y prioriza carpetas de oficina; {crear: true} permite crear carpetas; {inicio: ruta}
     dónde arranca */
  App.elegirCarpeta = function (titulo, op) {
    op = op || {};
    if (App.nativo.disco) {
      return App.nativo.elegirCarpeta(titulo, op.inicio || null, !!op.crear).then(function (r) { return r === undefined ? explorador(titulo, op) : r; });
    }
    return explorador(titulo, op);
  };

  /* un .zip (oficina exportada): panel de macOS en la app, explorador propio en el navegador */
  App.elegirZip = function (titulo) {
    if (App.nativo.disco) {
      return App.nativo.elegirArchivo(titulo).then(function (r) { return r === undefined ? explorador(titulo, { zip: true }) : r; });
    }
    return explorador(titulo, { zip: true });
  };

  /* tipo de un archivo por su extensión: el ícono de su marca */
  function iconoArchivo(nombre) {
    var e = (/\.([^./]+)$/.exec(nombre || '') || [])[1] || '';
    e = e.toLowerCase();
    return /^(csv|tsv|xlsx?|ods)$/.test(e) ? 'planilla' : /^(png|jpe?g|gif|webp|svg|heic)$/.test(e) ? 'camara' : e === 'zip' ? 'bajar' : 'libro';
  }

  /* un archivo de mudanza (.oficina-mudanza) */
  App.elegirMudanza = function (titulo) {
    if (App.nativo.disco) {
      return App.nativo.elegirArchivo(titulo, 'mudanza').then(function (r) { return r === undefined ? explorador(titulo, { zip: true, mudanza: true }) : r; });
    }
    return explorador(titulo, { zip: true, mudanza: true });
  };

  function explorador(titulo, op) {
    return new Promise(function (resolver) {
      var elegida = null, actual = null;
      var hj = App.hoja({ titulo: titulo, ancho: 680, clase: 'hoja-explorador', alCerrar: function () { resolver(elegida); } });
      var accesos = h('div.explorador-accesos'), carpetas = h('div.explorador-lista'), ruta = h('div.explorador-ruta');
      var btn = op.zip ? null : h('button.btn.primario', { type: 'button', disabled: true, onclick: function () { elegida = actual; hj.cerrar(); } }, 'Elegir esta carpeta');
      var nueva = op.crear ? h('button.btn', { type: 'button', onclick: crearCarpeta }, App.icono('mas'), 'Nueva carpeta') : null;
      App.add(hj.cuerpo, h('div.explorador', ruta, accesos, carpetas));
      App.add(hj.pie, App.acciones(nueva ? [nueva] : null, [App.boton.cancelar(hj), btn ? App.boton.principal(btn) : null].filter(Boolean)));

      function ir(r) {
        App.vaciar(carpetas).appendChild(App.cargando('Trayendo las carpetas…'));
        api.get('/api/fs/carpetas', { ruta: r || '', archivos: op.mudanza ? 'mudanza' : op.zip ? 'zip' : '' }).then(function (d) {
          actual = d.ruta;
          if (btn) {
            btn.disabled = false;
            btn.textContent = op.oficinas && d.esOficina ? 'Abrir esta oficina' : 'Elegir esta carpeta';
          }
          /* dónde estoy: «‹» a la carpeta de arriba y la ruta (entera en el title) */
          App.add(App.vaciar(ruta),
            d.padre ? h('button.btn.chico.fantasma.icono', { type: 'button', title: 'Carpeta de arriba', 'aria-label': 'Carpeta de arriba', onclick: function () { ir(d.padre); } }, App.icono('atras')) : null,
            h('span.explorador-ruta-txt', { title: d.ruta }, d.ruta),
            d.esOficina ? App.estado('listo', { texto: 'Oficina' }) : null);
          App.vaciar(accesos);
          (d.accesos || []).forEach(function (a) {
            accesos.appendChild(h('button.chip' + (a.ruta === d.ruta ? '.sel' : ''), { type: 'button', title: a.ruta, onclick: function () { ir(a.ruta); } }, a.nombre));
          });
          App.vaciar(carpetas);
          var lista = (d.carpetas || []).slice();
          if (op.oficinas) lista.sort(function (a, b) { return (b.esOficina ? 1 : 0) - (a.esOficina ? 1 : 0); });
          var zips = op.zip ? (d.archivos || []) : [];
          if (!lista.length && !zips.length) { carpetas.appendChild(App.vacio('carpeta', op.mudanza ? 'No hay carpetas ni archivos de mudanza acá' : op.zip ? 'No hay carpetas ni archivos .zip acá' : 'No hay carpetas acá')); return; }
          carpetas.appendChild(App.caja(lista.map(function (c) {
            var abreOficina = op.oficinas && c.esOficina;
            return App.fila({ marca: c.esOficina ? 'edificio' : 'carpeta', tono: c.esOficina ? 'ok' : null, titulo: c.nombre, title: c.ruta,
              estado: c.esOficina ? App.estado('listo', { texto: 'Oficina' }) : null, flecha: !c.esOficina,
              alTocar: function () { if (abreOficina) { elegida = c.ruta; hj.cerrar(); } else ir(c.ruta); } });
          }).concat(zips.map(function (z) {
            return App.fila({ marca: 'bajar', titulo: z.nombre, sub: App.tam(z.tam || 0), title: z.ruta, alTocar: function () { elegida = z.ruta; hj.cerrar(); } });
          }))));
        }).catch(function (e) { App.vaciar(carpetas).appendChild(App.avisoCaja('error', e.message)); });
      }
      function crearCarpeta() {
        if (!actual) return;
        App.preguntar('Nueva carpeta', 'Nombre').then(function (n) {
          if (!n) return;
          api.post('/api/fs/carpetas', { padre: actual, nombre: n }).then(function (r) { ir(r.ruta || actual); }).catch(App.fallo);
        });
      }
      ir(op.inicio || '');
    });
  }

  /* Archivos › Carpeta de la oficina: la carpeta navegable como pantalla, con su ruta (#/archivos/carpeta/<sub/carpeta>).
     En la app de escritorio suma «Mostrar en el Finder». Abrir un archivo: markdown en el visor, el resto como siempre. */
  var rutaActual = '';
  App.Carpeta = {
    ruta: function () { return rutaActual; },
    abrir: function (r) {
      rutaActual = (r || '').replace(/^\/+|\/+$/g, '');
      var modo = App.modoDerecho && App.modoDerecho();
      if (modo !== 'carpeta') App.abrirDerecho('carpeta'); else App.Nav.alAbrir('carpeta');
      pintar();
    }
  };
  function pintar() {
    var E = App.E, partes = rutaActual.split('/').filter(Boolean);
    var lista = h('div.carpeta-lista', App.cargando('Trayendo los archivos…'));
    /* migas: la oficina › carpeta › subcarpeta (la última, sin botón: es donde estás) */
    var migas = partes.length ? h('nav.migas', { 'aria-label': 'Dónde estás' },
      h('button.miga', { type: 'button', onclick: function () { App.Carpeta.abrir(''); } }, E.oficina.nombre),
      partes.map(function (p, i) {
        var ultima = i === partes.length - 1;
        return [h('span.miga-sep', { 'aria-hidden': 'true' }, '›'),
          ultima ? h('span.miga.actual', { 'aria-current': 'page' }, p) : h('button.miga', { type: 'button', onclick: function () { App.Carpeta.abrir(partes.slice(0, i + 1).join('/')); } }, p)];
      })) : null;
    var mostrar = App.nativo.disco ? h('button.btn.chico', { type: 'button', onclick: function () { App.nativo.revelar(E.carpeta.replace(/\/$/, '') + (rutaActual ? '/' + rutaActual : '')); } },
      App.icono('abrir'), 'Mostrar ' + App.nativo.enExplorador) : null;
    var cab = App.cabPanel({ icono: 'carpeta', titulo: partes.length ? partes[partes.length - 1] : 'Carpeta de la oficina', sub: partes.length ? null : E.oficina.nombre,
      acciones: mostrar ? [mostrar] : null,
      volver: partes.length ? { texto: partes.length > 1 ? partes[partes.length - 2] : 'Carpeta de la oficina', titulo: 'Carpeta de arriba', accion: function () { App.Carpeta.abrir(partes.slice(0, -1).join('/')); } } : null });
    App.add(App.vaciar(App.dom.derecho), cab, h('div.der-cuerpo', h('div.cuerpo-panel', migas, lista)));
    var pedida = rutaActual;
    api.get('/api/oficina/archivos', { ruta: rutaActual }).then(function (d) {
      if (pedida !== rutaActual || App.modoDerecho() !== 'carpeta') return;
      App.vaciar(lista);
      var n = d.archivos.length, nc = d.archivos.filter(function (a) { return a.esCarpeta; }).length;
      cab.ponerSub((partes.length ? '' : E.oficina.nombre + ' · ') + (n ? (nc ? nc + (nc === 1 ? ' carpeta' : ' carpetas') : '') + (nc && n - nc ? ' · ' : '') + (n - nc ? (n - nc) + (n - nc === 1 ? ' archivo' : ' archivos') : '') : 'vacía'));
      if (!n) { lista.appendChild(App.vacio('carpeta', 'Carpeta vacía', 'Lo que guarden los agentes o subas a la biblioteca aparece acá.')); return; }
      lista.appendChild(App.caja(d.archivos.map(function (a) {
        return App.fila({ marca: a.esCarpeta ? 'carpeta' : iconoArchivo(a.nombre), titulo: a.nombre, sub: a.esCarpeta ? null : App.tam(a.tam), title: a.rel,
          alTocar: function () { if (a.esCarpeta) App.Carpeta.abrir(a.rel); else App.abrirArchivoOficina(a.rel); } });
      })));
    }).catch(function (e) { App.vaciar(lista).appendChild(App.avisoCaja('error', e.message)); });
  }
})();
