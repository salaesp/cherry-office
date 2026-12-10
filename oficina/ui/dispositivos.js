/* Ajustes › Dispositivos (en la versión web y en la app de escritorio conectada a una oficina remota; docs/acceso.md): los dispositivos que pueden entrar a la oficina cuando
   está protegida (HQ_AUTH=1). Se vincula con un código de un solo uso: el celular escanea el QR con la app de Android, otro
   navegador abre el enlace, la app de escritorio pega el enlace en «Conectarme a una oficina». Cada dispositivo tiene su acceso propio y se revoca sin tocar a los demás.
   API: GET /api/dispositivos, POST /api/dispositivos/codigo {tipo, base}, PATCH /api/dispositivos/:id {nombre},
   DELETE /api/dispositivos/:id, POST /api/dispositivos/memoria {nombre, base} (acceso de un Claude de afuera a la memoria:
   devuelve el comando `claude mcp add` con el token, que se ve una sola vez). Sin protección la
   API responde 404 y la sección lo explica.
   El charm se suma por Bluetooth desde acá (ui/charm-ble.js): también el puente para usarlo sin wifi y el firmware que los
   charms se bajan para actualizarse (GET/PUT /api/charm-firmware). «Batería» muestra lo que gastó el charm en las últimas 24 horas y
   cuánto dura guardado y usándolo (GET /api/charm-bateria, backend/src/charm-bateria.ts). */
window.App = window.App || {};
App.Dispositivos = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  function svg(texto) {
    try {
      var doc = new DOMParser().parseFromString(texto, 'image/svg+xml');
      var el = doc.documentElement;
      if (!el || el.nodeName.toLowerCase() !== 'svg') return null;
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Código QR para vincular');
      return document.importNode(el, true);
    } catch (e) { return null; }
  }

  function fecha(ms) {
    if (!ms) return 'todavía no lo usó';
    var d = new Date(ms), hoy = new Date();
    if (d.toDateString() === hoy.toDateString()) return 'hoy';
    return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
  }

  var TIPOS = { celular: 'Celular', navegador: 'Navegador', escritorio: 'App de escritorio', charm: 'Charm', memoria: 'Claude de afuera (solo la memoria)' };
  var ICONOS = { celular: 'telefono', navegador: 'enchufe', escritorio: 'edificio', charm: 'chispa', memoria: 'libro' };

  function pintar(crear) {
    var vivo = true, lista = null, codigo = null, firmware = null, A = App.Ajustes;
    var hj = crear({ titulo: 'Dispositivos', ancho: 720, alCerrar: function () { vivo = false; } });
    var cont = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);
    App.add(cont, App.cargando('Revisando…'));

    function cargar() {
      return App.api.get('/api/dispositivos').then(function (r) {
        if (!vivo) return; lista = r.dispositivos || []; err.textContent = ''; dibujar();
        // después (no a la vez: los GET simultáneos van en un lote, y /api/dispositivos no pasa por ahí)
        App.api.get('/api/charm-firmware').then(function (f) { firmware = f; if (vivo) dibujar(); }, function () { /* sin charm */ });
      })
        .catch(function (e) {
          if (!vivo) return;
          // solo un 404 quiere decir «sin protección»; cualquier otra falla (sin conexión, sesión vencida…) se dice tal cual
          if (!e || e.status !== 404) {
            App.vaciar(cont);
            err.textContent = 'No pude traer los dispositivos' + (e && e.message ? ': ' + e.message : '.');
            return;
          }
          App.add(App.vaciar(cont), App.avisoCaja('aviso', [h('b', 'La protección está apagada.'),
            ' Esta oficina no pide vincular dispositivos: entra quien llegue a su dirección. Para prenderla, arrancá el servidor con HQ_AUTH=1 (docs/acceso.md).']));
        });
    }

    /* un código nuevo: para el celular (QR para la app) o para otro navegador (enlace). Vale 5 minutos y una sola vez. */
    function pedir(tipo) {
      err.textContent = '';
      return App.api.post('/api/dispositivos/codigo', { tipo: tipo, base: location.origin }).then(function (r) {
        codigo = { tipo: tipo, r: r, hasta: r.expira };
        dibujar();
      }).catch(function (e) { err.textContent = e.message || String(e); });
    }

    /* un Claude de otra compu: se crea directo y el token viene dentro del comando, que se muestra una sola vez */
    function pedirMemoria() {
      App.preguntar('Conectar un Claude de afuera', 'Un nombre para reconocer esa compu en la lista', 'Notebook').then(function (nombre) {
        if (!nombre) return;
        err.textContent = '';
        return App.api.post('/api/dispositivos/memoria', { nombre: nombre, base: location.origin }).then(function (r) {
          codigo = { tipo: 'memoria', r: r, hasta: Infinity };
          return cargar();
        });
      }).catch(function (e) { err.textContent = e.message || String(e); });
    }

    function copiar(texto) {
      var ok = navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject(new Error('no'));
      ok.then(function () { App.guardado('Copiado.'); }, function () { App.aviso('No pude copiarlo.', true); });
    }

    function bloqueCodigo() {
      if (!codigo || !codigo.r || Date.now() > codigo.hasta) return null;
      var r = codigo.r, qr = r.qr ? svg(r.qr) : null, celular = codigo.tipo === 'celular';
      if (codigo.tipo === 'memoria') return h('div.aj-qr', h('div.aj-qr-txt',
        h('b', 'Pegá esto en la terminal de la otra compu'),
        h('p', 'Lo conecta a Claude Code: va a poder buscar y leer la memoria de la oficina, y anotar cosas que te llegan a la Bandeja para que las apruebes.'),
        h('p', 'Copialo ahora: el acceso se muestra una sola vez. Si lo perdés, revocalo y creá otro.'),
        h('div.aj-url', h('code', r.comando), h('button.btn.chico', { type: 'button', onclick: function () { copiar(r.comando); } }, App.icono('copiar'), 'Copiar'))));
      if (codigo.tipo === 'escritorio') {
        /* el enlace trae la dirección y el código; sin dirección conocida (HQ_URL_PUBLICA), solo el código */
        var pegar = r.url || r.codigo;
        return h('div.aj-qr', h('div.aj-qr-txt',
          h('b', 'Pegalo en la app de Mac o Windows'),
          h('p', r.url ? 'Al abrir la app elegí «Conectarme a una oficina» y pegá este enlace.'
            : 'Al abrir la app elegí «Conectarme a una oficina», escribí la dirección de esta oficina y pegá este código.'),
          h('p', 'Vale 5 minutos y se usa una sola vez.'),
          h('div.aj-url', h('code', pegar), h('button.btn.chico', { type: 'button', onclick: function () { copiar(pegar); } }, App.icono('copiar'), 'Copiar'))));
      }
      return h('div.aj-qr',
        qr ? h('div.aj-qr-img.aj-qr-svg', qr) : null,
        h('div.aj-qr-txt',
          h('b', celular ? 'Escanealo con la app de Android' : 'Abrí este enlace en el otro navegador'),
          h('p', celular ? 'En la app: Cambiar de oficina › Escanear el QR.' : 'Escaneá el QR o copiá el enlace.'),
          h('p', 'Vale 5 minutos y se usa una sola vez.'),
          r.url ? h('div.aj-url', h('code', r.url), h('button.btn.chico', { type: 'button', onclick: function () { copiar(r.url); } }, App.icono('copiar'), 'Copiar')) : null));
    }

    function fila(d) {
      return App.fila({ marca: ICONOS[d.tipo] || 'enchufe', titulo: d.nombre, sub: (TIPOS[d.tipo] || d.tipo) + ' · último uso: ' + fecha(d.ultimoUso),
        mas: [{ texto: 'Renombrar…', icono: 'lapiz', accion: function () {
          App.preguntar('Renombrar', 'Un nombre para reconocerlo en la lista', d.nombre).then(function (nombre) {
            if (!nombre || nombre === d.nombre) return;
            App.api.patch('/api/dispositivos/' + encodeURIComponent(d.id), { nombre: nombre }).then(function () { App.guardado('Listo, ahora se llama «' + nombre + '».'); return cargar(); })
              .catch(function (e) { err.textContent = e.message || String(e); });
          });
        } }, { texto: 'Revocar', icono: 'cerrar', nota: 'deja de entrar de inmediato', accion: function () {
          App.confirmar('¿Revocar «' + d.nombre + '»?', 'Deja de poder entrar a la oficina de inmediato. Para volver a usarlo hay que vincularlo de nuevo.', 'Revocar', true).then(function (si) {
            if (!si) return;
            App.api.del('/api/dispositivos/' + encodeURIComponent(d.id)).then(function () { App.guardado('Se revocó «' + d.nombre + '».'); return cargar(); })
              .catch(function (e) { err.textContent = e.message || String(e); });
          });
        } }] });
    }

    function dibujar() {
      var enAppAndroid = /^android-app:\/\/app\.oficina\.android/.test(document.referrer || '');
      App.vaciar(cont);
      var vincular = A.lista(null, [
        App.fila({ marca: 'telefono', titulo: 'Vincular el celular', sub: 'Con el QR de la app de Android', principal: A.boton('Mostrar QR', function () { pedir('celular'); }, true) }),
        App.fila({ marca: 'edificio', titulo: 'Conectar la app de escritorio', sub: 'La app de Mac o Windows usando esta oficina', principal: A.boton('Crear enlace', function () { pedir('escritorio'); }) }),
        App.fila({ marca: 'enchufe', titulo: 'Abrir en otro navegador', sub: 'Un enlace o QR de un solo uso', principal: A.boton('Crear enlace', function () { pedir('navegador'); }) }),
        App.fila({ marca: 'libro', titulo: 'Conectar un Claude de afuera', sub: 'Claude Code en otra compu, solo a la memoria', principal: A.boton('Crear acceso', pedirMemoria) })],
        'Cada dispositivo entra con su propio acceso, así que podés revocar uno sin cambiar nada en los demás.');
      var fw = firmware && firmware.version ? 'Versión ' + firmware.version + ' lista para los charms' : 'Para que se actualicen por wifi';
      var charm = A.lista('Charm', [
        App.fila({ marca: 'chispa', titulo: 'Sumar charm', sub: 'Por Bluetooth, desde el celu',
          principal: A.boton('Sumar', function () { App.CharmBle.sumar(hj, cargar); }) }),
        // en la app de Android el puente es nativo (android/…/PuenteCharm.kt): anda aunque la app esté cerrada
        enAppAndroid ? App.fila({ marca: 'telefono', titulo: 'Puente', sub: 'Para usarlo sin wifi: el celu lo conecta siempre, con la app cerrada',
          principal: A.boton('Prender', function () { location.href = 'intent://puente#Intent;scheme=oficina-android;package=app.oficina.android;end'; }) })
          : App.fila({ marca: 'telefono', titulo: 'Puente', sub: 'Para usarlo sin wifi, con el celu',
          principal: A.boton('Abrir', function () { App.CharmBle.abrirPuente(hj); }) }),
        App.fila({ marca: 'medidor', titulo: 'Batería', sub: 'Cuánto dura guardado y usándolo', principal: A.boton('Ver', function () { bateria(hj); }) }),
        firmware ? App.fila({ marca: 'enchufe', titulo: 'Firmware', sub: fw, principal: A.boton('Subir…', function () { App.CharmBle.subirFirmware(cargar); }) }) : null].filter(Boolean),
        App.CharmBle.disponible() ? null : 'Este navegador no tiene Bluetooth: sumalo desde Chrome en un celular Android.');
      App.add(cont, vincular, bloqueCodigo(), charm);
      if (!lista.length) App.add(cont, App.vacio('telefono', 'Todavía no hay dispositivos vinculados', 'Vinculá el celular o abrí la oficina en otro navegador con los botones de arriba.'));
      else App.add(cont, A.lista('Vinculados', lista.map(fila), 'Se renueva solo con el uso. Si perdés un dispositivo, revocalo acá.', { cuenta: String(lista.length) }));
    }
    cargar();
  }

  /* ---------------- la batería del charm ---------------- */
  function duracion(horas) {
    if (horas >= 48) { var d = Math.round(horas / 24); return d + ' días'; }
    if (horas >= 10) return Math.round(horas) + ' h';
    var h1 = Math.floor(horas), m = Math.round((horas - h1) * 60);
    if (m === 60) { h1++; m = 0; }
    return h1 ? h1 + ' h' + (m ? ' ' + m + ' min' : '') : m + ' min';
  }
  function horaDe(t) { return new Date(t * 1000).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }); }
  function haceCuanto(t) {
    var min = Math.round((Date.now() / 1000 - t) / 60);
    return min < 2 ? 'recién' : min < 60 ? 'hace ' + min + ' min' : min < 48 * 60 ? 'hace ' + duracion(min / 60) : 'el ' + new Date(t * 1000).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
  }
  /* Qué hizo entre una muestra y la anterior (lo mismo que queHizo en charm-bateria.ts, más cargando). */
  function queHizo(a, b) {
    var dt = b.t - a.t;
    if (b.cargando || b.enchufado) return 'cargando';
    if (b.dormido >= dt * 0.6) return 'guardado';
    if (b.prendida + b.hablando >= dt * 0.4) return 'uso';
    return 'despierto';
  }
  var HIZO = { uso: 'Pantalla prendida', despierto: 'Despierto, pantalla apagada', cargando: 'Cargando', guardado: 'Durmiendo' };

  function dato(titulo, g, minimo) {
    var valor = g && g.dura ? '≈ ' + duracion(g.dura) : null;
    var nota = valor ? 'de 100 % a 0, según ' + duracion(g.horas) + ' de datos'
      : g && g.horas ? 'Juntando datos (lleva ' + duracion(g.horas) + '; hace falta ' + minimo + ')' : 'Todavía sin datos';
    return h('div.bat-dato', h('div.bat-dato-titulo', titulo), h('div.bat-dato-valor' + (valor ? '' : '.tenue'), valor || '—'), h('div.bat-dato-nota', nota));
  }

  var NS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs) { var e = document.createElementNS(NS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }

  /* El porcentaje de las últimas 24 h (una línea) y, abajo, una franja con lo que estuvo haciendo. Al pasar por encima, el detalle. */
  function grafico(ms) {
    var W = App.angosto && App.angosto() ? 360 : 520, H = 190, izq = 46, der = 8, arr = 10, alto = 130, franjaY = arr + alto + 10, franjaH = 8;
    var fin = Math.max(Date.now() / 1000, ms.length ? ms[ms.length - 1].t : 0), ini = fin - 24 * 3600;
    var x = function (t) { return izq + (t - ini) / (fin - ini) * (W - izq - der); };
    var y = function (p) { return arr + (100 - p) / 100 * alto; };
    var g = s('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'bat-grafico', role: 'img', 'aria-label': 'Batería del charm en las últimas 24 horas' });
    [0, 50, 100].forEach(function (p) {
      g.appendChild(s('line', { x1: izq, x2: W - der, y1: y(p), y2: y(p), class: 'bat-grilla' }));
      var t = s('text', { x: izq - 6, y: y(p) + 4, class: 'bat-eje', 'text-anchor': 'end' }); t.textContent = p + ' %'; g.appendChild(t);
    });
    for (var k = 0; k <= 4; k++) {
      var tt = ini + k * 6 * 3600, lab = s('text', { x: x(tt), y: H - 6, class: 'bat-eje', 'text-anchor': k === 0 ? 'start' : k === 4 ? 'end' : 'middle' });
      lab.textContent = k === 4 ? 'ahora' : horaDe(tt); g.appendChild(lab);
    }
    // la línea, cortada donde hay huecos de más de 3 h (apagado o sin batería: no se sabe qué pasó)
    var d = '', antes = null, tramo = null;   // tramo: lo que viene haciendo, para la franja ({que, desde, hasta})
    var cerrar = function () {
      if (tramo && tramo.que !== 'guardado') g.appendChild(s('rect', { x: x(tramo.desde), y: franjaY, width: Math.max(2, x(tramo.hasta) - x(tramo.desde) - 2), height: franjaH, rx: 2, class: 'bat-hizo bat-' + tramo.que }));
      tramo = null;
    };
    ms.forEach(function (m) {
      var seguido = antes && m.t - antes.t <= 3 * 3600;
      d += (seguido ? 'L' : 'M') + x(m.t).toFixed(1) + ' ' + y(m.pct).toFixed(1);
      if (seguido) {
        var que = queHizo(antes, m);
        if (tramo && tramo.que === que) tramo.hasta = m.t; else { cerrar(); tramo = { que: que, desde: antes.t, hasta: m.t }; }
      } else cerrar();
      antes = m;
    });
    cerrar();
    g.appendChild(s('path', { d: d, class: 'bat-linea' }));
    if (antes) g.appendChild(s('circle', { cx: x(antes.t), cy: y(antes.pct), r: 4, class: 'bat-punto' }));
    // al pasar por encima: la muestra más cercana
    var cruz = s('line', { y1: arr, y2: franjaY + franjaH, class: 'bat-cruz', visibility: 'hidden' }), marca = s('circle', { r: 4, class: 'bat-punto', visibility: 'hidden' });
    g.appendChild(cruz); g.appendChild(marca);
    var caja = h('div.bat-caja'), tip = h('div.bat-tip', { hidden: true });
    App.add(caja, g, tip);
    g.addEventListener('pointermove', function (e) {
      if (!ms.length) return;
      var r = g.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W, t = ini + (px - izq) / (W - izq - der) * (fin - ini);
      var i = 0; for (var j = 1; j < ms.length; j++) if (Math.abs(ms[j].t - t) < Math.abs(ms[i].t - t)) i = j;
      var m = ms[i], que = i > 0 && m.t - ms[i - 1].t <= 3 * 3600 ? queHizo(ms[i - 1], m) : null;
      [cruz].forEach(function (l) { l.setAttribute('x1', x(m.t)); l.setAttribute('x2', x(m.t)); l.setAttribute('visibility', 'visible'); });
      marca.setAttribute('cx', x(m.t)); marca.setAttribute('cy', y(m.pct)); marca.setAttribute('visibility', 'visible');
      tip.textContent = horaDe(m.t) + ' · ' + m.pct + ' %' + (que ? ' · ' + HIZO[que].toLowerCase() : '') + (m.prendida ? ' (pantalla ' + duracion(m.prendida / 3600) + ')' : '');
      tip.hidden = false;
      tip.style.left = Math.min(Math.max(0, x(m.t) / W * r.width - 80), r.width - 170) + 'px';
    });
    g.addEventListener('pointerleave', function () { cruz.setAttribute('visibility', 'hidden'); marca.setAttribute('visibility', 'hidden'); tip.hidden = true; });
    var leyenda = h('div.bat-leyenda', ['uso', 'despierto', 'cargando'].map(function (k) { return h('span', h('i.bat-' + k), HIZO[k]); }), h('span.tenue', 'Sin marca: durmiendo'));
    return [caja, leyenda];
  }

  function bateria(hjPadre) {
    var vivo = true;
    var hj = App.empujar(hjPadre, { titulo: 'Batería del charm', ancho: 600, alCerrar: function () { vivo = false; } });
    var cont = h('div.aj-bloques');
    App.add(hj.cuerpo, cont);
    App.add(cont, App.cargando('Trayendo…'));
    App.api.get('/api/charm-bateria?horas=24').then(function (r) {
      if (!vivo) return;
      App.vaciar(cont);
      var c = (r.charms || [])[0];
      if (!c || !c.ultima) {
        App.add(cont, App.vacio('medidor', 'Todavía no hay datos de la batería', 'El charm (desde la versión 3.0.13) anota la batería cada pocos minutos y la manda cuando se conecta. En unas horas de uso normal aparece acá.'));
        return;
      }
      var u = c.ultima, rs = c.resumen || {};
      App.add(cont,
        h('div.bat-ahora', h('b', u.pct + ' %'), ' ' + (u.cargando ? 'cargando' : u.enchufado ? 'enchufado' : '') + ' · ' + haceCuanto(u.t)),
        h('div.bat-datos', dato('Guardado', rs.guardado, '2 h durmiendo'), dato('Usándolo', rs.uso, '15 min con la pantalla prendida')),
        App.seccion('Últimas 24 horas', grafico(c.muestras || [])),
        rs.despierto && rs.despierto.dura && rs.guardado && rs.guardado.dura && rs.despierto.dura < rs.guardado.dura / 3
          ? App.avisoCaja('info', 'Despierto con la pantalla apagada dura ≈ ' + duracion(rs.despierto.dura) + ': si pasa mucho rato así, mirá en el charm Ajustes › Conexión qué no lo deja dormir.') : null,
        h('div.ayuda', 'Calculado con la última semana, sin contar cuando carga. El charm manda lo anotado cada 10 minutos si está despierto, o cada hora si está guardado' + (c.version ? ' · charm ' + c.version : '') + '.'));
    }).catch(function (e) {
      if (!vivo) return;
      App.vaciar(cont);
      App.add(cont, h('div.error-txt', 'No pude traer la batería' + (e && e.message ? ': ' + e.message : '.')));
    });
  }

  return { pintar: pintar };
})();
