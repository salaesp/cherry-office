/* Ajustes › Dispositivos (en la versión web y en la app de escritorio conectada a una oficina remota; docs/acceso.md): los dispositivos que pueden entrar a la oficina cuando
   está protegida (HQ_AUTH=1). Se vincula con un código de un solo uso: el celular escanea el QR con la app de Android, otro
   navegador abre el enlace, la app de escritorio pega el enlace en «Conectarme a una oficina». Cada dispositivo tiene su acceso propio y se revoca sin tocar a los demás.
   API: GET /api/dispositivos, POST /api/dispositivos/codigo {tipo, base}, PATCH /api/dispositivos/:id {nombre},
   DELETE /api/dispositivos/:id, POST /api/dispositivos/memoria {nombre, base} (acceso de un Claude de afuera a la memoria:
   devuelve el comando `claude mcp add` con el token, que se ve una sola vez). Sin protección la
   API responde 404 y la sección lo explica.
   El charm se suma por Bluetooth desde acá (ui/charm-ble.js): también el puente para usarlo sin wifi y el firmware que los
   charms se bajan para actualizarse (GET/PUT /api/charm-firmware). «Batería» muestra las últimas 24 horas del charm (una franja por estado con la línea encima, el tiempo en cada uno y, desde la 3.0.16, qué pasó) y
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
  function diaDe(t) { return new Date(t * 1000).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' }); }
  /* La hora de algo; si el rango que se mira pasa de un día, con el día adelante («vie 12, 14:30»). */
  function cuandoDe(t, horas) { return horas > 24 ? diaDe(t) + ', ' + horaDe(t) : horaDe(t); }
  /* Los rangos que se pueden mirar: cómo se llaman, cómo se marca el eje de abajo (cada cuántas horas y con qué) y, en los largos,
   *  de cuántas horas es cada franja de color (si no, son cientos de rayitas y no se lee nada). */
  var RANGOS = [
    { horas: 24, titulo: '1 día', seccion: 'Últimas 24 horas', marcas: 6, eje: horaDe },
    { horas: 7 * 24, titulo: '7 días', seccion: 'Últimos 7 días', marcas: 24, franja: 1, eje: diaDe },
    { horas: 30 * 24, titulo: '1 mes', seccion: 'Último mes', marcas: 7 * 24, franja: 4, eje: function (t) { return new Date(t * 1000).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }); } },
  ];
  function haceCuanto(t) {
    var min = Math.round((Date.now() / 1000 - t) / 60);
    return min < 2 ? 'recién' : min < 60 ? 'hace ' + min + ' min' : min < 48 * 60 ? 'hace ' + duracion(min / 60) : 'el ' + new Date(t * 1000).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
  }
  /* Los estados del gráfico (los mismos que estadosBateria en charm-bateria.ts), en el orden de la lista. */
  var ESTADOS = ['dormido', 'despierto', 'pantalla', 'hablando', 'cargando'];
  var NOMBRE = { dormido: 'Durmiendo', despierto: 'Despierto, pantalla apagada', pantalla: 'Pantalla prendida', hablando: 'Hablando o escuchando', cargando: 'Cargando' };

  /* Los eventos que manda el charm desde la 3.0.16 (TipoEvento en firmware/charm/logica.h): qué pasó, el detalle y el color. */
  var POR_QUE_DESPERTO = ['al prenderse', 'tocaste la pantalla', 'por el reloj, para anotar y mandar', 'apretaste el botón'];
  var NO_DUERME = { 1: 'no ve la batería', 3: 'no está sumado a la oficina', 4: 'espera una respuesta', 5: 'tiene algo por mandar', 6: 'un celu lo está configurando' };
  var REINICIO = { 1: 'se colgó', 2: 'se trabó', 3: 'le faltó batería' };
  function evento(e) {
    switch (e.tipo) {
      case 1: return { que: 'Se despertó', det: (POR_QUE_DESPERTO[e.dato] || '') + (e.n ? ' · durmió ' + (e.n >= 65535 ? 'más de 18 h' : duracion(e.n / 3600)) : ''), estado: e.dato === 1 || e.dato === 3 ? 'pantalla' : 'despierto' };
      case 2: return { que: 'Se durmió', det: (e.dato === 1 ? 'después de fijarse si había avisos' : 'sin usarlo') + (e.n ? ' · estuvo despierto ' + duracion(e.n / 3600) : ''), estado: 'dormido' };
      case 3: return { que: 'No se duerme', det: NO_DUERME[e.dato] || 'algo no lo deja', estado: 'aviso' };
      case 4: return { que: e.dato ? 'Se conectó al wifi' : 'Se cayó el wifi', det: '', estado: e.dato ? 'despierto' : 'aviso' };
      case 5: return { que: e.dato ? 'Lo enchufaste' : 'Lo desenchufaste', det: '', estado: 'cargando' };
      case 6: return { que: 'Charla', det: e.n ? duracion(e.n / 3600) + ' hablando o escuchando' : '', estado: 'hablando' };
      case 7: return { que: 'Se reinició solo', det: REINICIO[e.dato] || '', estado: 'aviso' };
    }
    return { que: 'Evento ' + e.tipo, det: '', estado: 'despierto' };
  }
  /* El porcentaje que tenía a esa hora (la muestra de antes más cercana). */
  function pctEn(ms, t) { var p = null; for (var i = 0; i < ms.length && ms[i].t <= t + 60; i++) p = ms[i].pct; return p; }
  /* Para los rangos largos: el rango en franjas de `horas`, cada una del estado en que más tiempo estuvo (sin datos: sin franja). */
  function franjas(tramos, ini, fin, horas) {
    var paso = horas * 3600, r = [];
    for (var a = fin - Math.ceil((fin - ini) / paso) * paso; a < fin; a += paso) {
      var b = a + paso, cuanto = {}, mejor = null;
      tramos.forEach(function (tr) {
        var s2 = Math.min(b, tr.hasta) - Math.max(a, tr.desde);
        if (s2 > 0) cuanto[tr.estado] = (cuanto[tr.estado] || 0) + s2;
      });
      for (var k in cuanto) if (cuanto[k] > paso * 0.1 && (!mejor || cuanto[k] > cuanto[mejor])) mejor = k;
      var u = r[r.length - 1];
      if (!mejor) continue;
      if (u && u.estado === mejor && u.hasta === a) u.hasta = b; else r.push({ desde: a, hasta: b, estado: mejor });
    }
    return r;
  }
  function estadoEn(tramos, t) { for (var i = 0; i < tramos.length; i++) if (tramos[i].desde <= t && t < tramos[i].hasta) return tramos[i].estado; return null; }

  function dato(titulo, g, minimo) {
    var valor = g && g.dura ? '≈ ' + duracion(g.dura) : null;
    var nota = valor ? 'de 100 % a 0, según ' + duracion(g.horas) + ' de datos'
      : g && g.horas ? 'Juntando datos (lleva ' + duracion(g.horas) + '; hace falta ' + minimo + ')' : 'Todavía sin datos';
    return h('div.bat-dato', h('div.bat-dato-titulo', titulo), h('div.bat-dato-valor' + (valor ? '' : '.tenue'), valor || '—'), h('div.bat-dato-nota', nota));
  }

  var NS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs) { var e = document.createElementNS(NS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }

  /* El rango en una línea: una franja de color por estado, de arriba abajo, y encima la línea del porcentaje. Al pasar por encima,
   *  la hora, el porcentaje y qué estaba haciendo. */
  function grafico(ms, tramos, rango) {
    var W = App.angosto && App.angosto() ? 360 : 520, H = 160, izq = 40, der = 8, arr = 8, alto = 124;
    var fin = Math.max(Date.now() / 1000, ms.length ? ms[ms.length - 1].t : 0), ini = fin - rango.horas * 3600;
    var x = function (t) { return izq + (Math.max(t, ini) - ini) / (fin - ini) * (W - izq - der); };
    var y = function (p) { return arr + (100 - p) / 100 * alto; };
    var g = s('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'bat-grafico', role: 'img', 'aria-label': 'Batería del charm y qué estuvo haciendo: ' + rango.seccion.toLowerCase() });
    g.appendChild(s('rect', { x: izq, y: arr, width: W - izq - der, height: alto, class: 'bat-fondo' }));
    (rango.franja ? franjas(tramos, ini, fin, rango.franja) : tramos).forEach(function (tr) {
      if (tr.hasta <= ini) return;
      g.appendChild(s('rect', { x: x(tr.desde), y: arr, width: Math.max(0.6, x(tr.hasta) - x(tr.desde)), height: alto, class: 'bat-banda bat-' + tr.estado }));
    });
    [0, 50, 100].forEach(function (p) {
      g.appendChild(s('line', { x1: izq, x2: W - der, y1: y(p), y2: y(p), class: 'bat-grilla' }));
      var t = s('text', { x: izq - 6, y: y(p) + 4, class: 'bat-eje', 'text-anchor': 'end' }); t.textContent = p + ' %'; g.appendChild(t);
    });
    // las marcas de abajo: cada 6 h en un día; en 7 días, cada medianoche; en un mes, cada semana (contando para atrás desde ahora)
    var paso = rango.marcas * 3600, marcas = [];
    if (rango.horas > 24 && rango.horas <= 7 * 24) {
      var med = new Date(ini * 1000); med.setHours(24, 0, 0, 0);
      for (var tm = med.getTime() / 1000; tm < fin - paso / 2; tm += paso) marcas.push(tm);
    } else for (var tm2 = fin - paso; tm2 > ini + paso / 2; tm2 -= paso) marcas.unshift(tm2);
    var lab0 = s('text', { x: x(ini), y: H - 6, class: 'bat-eje', 'text-anchor': 'start' }); lab0.textContent = rango.horas > 24 ? '' : horaDe(ini); g.appendChild(lab0);
    marcas.forEach(function (tt) {
      if (rango.horas > 24) g.appendChild(s('line', { x1: x(tt), x2: x(tt), y1: arr, y2: arr + alto, class: 'bat-grilla' }));
      var lab = s('text', { x: x(tt), y: H - 6, class: 'bat-eje', 'text-anchor': 'middle' }); lab.textContent = rango.eje(tt); g.appendChild(lab);
    });
    var labN = s('text', { x: x(fin), y: H - 6, class: 'bat-eje', 'text-anchor': 'end' }); labN.textContent = 'ahora'; g.appendChild(labN);
    // la línea, cortada donde hay huecos de más de 3 h (apagado o sin batería: no se sabe qué pasó)
    var d = '', antes = null;
    ms.forEach(function (m) {
      d += (antes && m.t - antes.t <= 3 * 3600 ? 'L' : 'M') + x(m.t).toFixed(1) + ' ' + y(m.pct).toFixed(1);
      antes = m;
    });
    g.appendChild(s('path', { d: d, class: 'bat-linea' }));
    if (antes) g.appendChild(s('circle', { cx: x(antes.t), cy: y(antes.pct), r: 4, class: 'bat-punto' }));
    var cruz = s('line', { y1: arr, y2: arr + alto, class: 'bat-cruz', visibility: 'hidden' }), marca = s('circle', { r: 4, class: 'bat-punto', visibility: 'hidden' });
    g.appendChild(cruz); g.appendChild(marca);
    var caja = h('div.bat-caja'), tip = h('div.bat-tip', { hidden: true });
    App.add(caja, g, tip);
    g.addEventListener('pointermove', function (e) {
      if (!ms.length) return;
      var r = g.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W, t = ini + (px - izq) / (W - izq - der) * (fin - ini);
      var i = 0; for (var j = 1; j < ms.length; j++) if (Math.abs(ms[j].t - t) < Math.abs(ms[i].t - t)) i = j;
      var m = ms[i], est = estadoEn(tramos, t);
      cruz.setAttribute('x1', x(t)); cruz.setAttribute('x2', x(t)); cruz.setAttribute('visibility', 'visible');
      marca.setAttribute('cx', x(m.t)); marca.setAttribute('cy', y(m.pct)); marca.setAttribute('visibility', 'visible');
      tip.textContent = cuandoDe(t, rango.horas) + ' · ' + m.pct + ' % · ' + (est ? NOMBRE[est].toLowerCase() : 'sin datos');
      tip.hidden = false;
      tip.style.left = Math.min(Math.max(0, x(t) / W * r.width - 80), r.width - 170) + 'px';
    });
    g.addEventListener('pointerleave', function () { cruz.setAttribute('visibility', 'hidden'); marca.setAttribute('visibility', 'hidden'); tip.hidden = true; });
    var leyenda = h('div.bat-leyenda', ESTADOS.map(function (k) { return h('span', h('i.bat-' + k), NOMBRE[k]); }), h('span.tenue', 'En blanco: sin datos'));
    return [caja, leyenda];
  }

  /* Cuánto estuvo en cada estado y cuánto bajó (o subió, cargando) la batería en él; en más de un día, cuánto por día (si no, en
   *  un mes se leen cosas como «−414 %»). */
  function tiempos(totales, horas) {
    var dias = horas > 24 ? horas / 24 : 1, porDia = dias > 1 ? '/día' : '';
    var max = 0;
    ESTADOS.forEach(function (k) { max = Math.max(max, (totales[k] || {}).s || 0); });
    return h('div.bat-tiempos', ESTADOS.map(function (k) {
      var x = totales[k] || { s: 0, bajo: 0 }, b = Math.round(x.bajo);
      return h('div.bat-tiempo' + (x.s ? '' : '.tenue'),
        h('i.bat-' + k), h('span.bat-tiempo-nombre', NOMBRE[k]),
        h('span.bat-barra', h('span.bat-' + k, { style: 'width:' + (max ? Math.max(x.s ? 2 : 0, x.s / max * 100) : 0) + '%' })),
        h('span.bat-tiempo-s', x.s ? duracion(x.s / 3600) : '—'),
        h('span.bat-tiempo-pct', b > 0 ? '−' + Math.round(x.bajo / dias) + ' %' + porDia : b < 0 ? '+' + Math.round(-x.bajo / dias) + ' %' + porDia : ''));
    }));
  }

  /* El aviso del rato más largo despierto con la pantalla apagada y, si el charm lo dijo, qué no lo dejó dormir. */
  function avisoDespierto(largo, eventos, horas) {
    if (!largo) return null;
    var porque = null;
    eventos.forEach(function (e) { if (e.tipo === 3 && e.t >= largo.desde - 120 && e.t <= largo.hasta) porque = NO_DUERME[e.dato] || porque; });
    return App.avisoCaja('aviso', 'Estuvo despierto con la pantalla apagada ' + duracion((largo.hasta - largo.desde) / 3600) + ' seguidas, de ' + cuandoDe(largo.desde, horas) + ' a ' + horaDe(largo.hasta) + '. '
      + (porque ? 'No se durmió porque ' + porque + '.' : 'Así gasta mucho más que durmiendo: mirá en el charm Ajustes › Conexión qué no lo deja dormir.'));
  }

  /* Lo que pasó, lo último arriba. */
  function listaEventos(eventos, ms, horas) {
    var todos = eventos.slice().reverse(), lista = h('div.bat-eventos' + (horas > 24 ? '.con-dia' : '')), cuantos = 15;
    var pintar = function () {
      App.vaciar(lista);
      todos.slice(0, cuantos).forEach(function (e) {
        var v = evento(e), p = pctEn(ms, e.t);
        App.add(lista, h('div.bat-evento', h('span.bat-evento-hora', cuandoDe(e.t, horas)), h('i.bat-' + v.estado),
          h('span.bat-evento-txt', h('b', v.que), v.det ? h('span.tenue', ' ' + v.det) : null), h('span.bat-evento-pct', p === null ? '' : p + ' %')));
      });
      if (todos.length > cuantos) App.add(lista, h('button.enlace.bat-mas', { onclick: function () { cuantos = todos.length; pintar(); } }, 'Ver los ' + todos.length));
    };
    pintar();
    return lista;
  }

  function version(v) { var p = String(v || '').split('.').map(Number); return (p[0] || 0) * 1e6 + (p[1] || 0) * 1e3 + (p[2] || 0); }

  function bateria(hjPadre) {
    var vivo = true;
    var hj = App.empujar(hjPadre, { titulo: 'Batería del charm', ancho: 600, alCerrar: function () { vivo = false; } });
    var cont = h('div.aj-bloques'), rango = RANGOS[0], pedido = 0;
    // 1 día, 7 días o 1 mes: queda arriba fijo mientras se trae lo del rango nuevo
    var elegirRango = App.elegir({ forma: 'segmento', etiqueta: 'Cuánto tiempo mirar', valor: rango.horas,
      opciones: RANGOS.map(function (x) { return { valor: x.horas, titulo: x.titulo }; }),
      alCambiar: function (v) { rango = RANGOS.filter(function (x) { return x.horas === v; })[0]; traer(); } });
    App.add(hj.cuerpo, h('div.bat-rango', elegirRango), cont);
    traer();
    function traer() {
      var este = ++pedido;
      App.vaciar(cont);
      App.add(cont, App.cargando('Trayendo…'));
      App.api.get('/api/charm-bateria?horas=' + rango.horas).then(function (r) {
        if (!vivo || este !== pedido) return;
        App.vaciar(cont);
        var c = (r.charms || [])[0];
        if (!c || !c.ultima) {
          App.add(cont, App.vacio('medidor', 'Todavía no hay datos de la batería', 'El charm (desde la versión 3.0.13) anota la batería cada pocos minutos y la manda cuando se conecta. En unas horas de uso normal aparece acá.'));
          return;
        }
        var u = c.ultima, rs = c.resumen || {}, est = c.estados || { totales: {}, tramos: [] }, ev = c.eventos || [], ms = c.muestras || [];
        App.add(cont,
          h('div.bat-ahora', h('b', u.pct + ' %'), ' ' + (u.cargando ? 'cargando' : u.enchufado ? 'enchufado' : '') + ' · ' + haceCuanto(u.t)),
          App.seccion(rango.seccion, grafico(ms, est.tramos || [], rango)),
          App.seccion('Tiempo en cada estado', tiempos(est.totales || {}, rango.horas)),
          avisoDespierto(est.despiertoMasLargo, ev, rango.horas),
          App.seccion('Cuánto dura', h('div.bat-datos', dato('Guardado', rs.guardado, '2 h durmiendo'), dato('Despierto sin usar', rs.despierto, '30 min despierto con la pantalla apagada'),
            dato('Usándolo', rs.uso, '15 min con la pantalla prendida'))),
          ev.length ? App.seccion('Qué pasó', listaEventos(ev, ms, rango.horas))
            : version(c.version) < version('3.0.16') ? h('div.ayuda', 'Desde la versión 3.0.16 el charm también anota qué pasó: cuándo se despertó y por qué, cuándo se durmió y qué no lo dejó dormir. Cuando lo actualices, aparece acá.') : null,
          h('div.ayuda', 'Cuánto dura sale de la última semana, sin contar cuando carga. Se guarda un mes: lo de hace más de una semana, de a media hora. El charm manda lo anotado cada 10 minutos si está despierto, o cada hora si está guardado' + (c.version ? ' · charm ' + c.version : '') + '.'));
      }).catch(function (e) {
        if (!vivo || este !== pedido) return;
        App.vaciar(cont);
        App.add(cont, h('div.error-txt', 'No pude traer la batería' + (e && e.message ? ': ' + e.message : '.')));
      });
    }
  }

  return { pintar: pintar };
})();
