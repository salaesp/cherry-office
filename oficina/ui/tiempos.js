/* Tiempos de arranque: cada vez que se abre la oficina mide en qué se le fue el tiempo hasta quedar lista y se lo manda a
   la oficina (POST /api/tiempos, backend/src/tiempos.ts), que guarda los últimos 20. Se ven en Ajustes › General ›
   «Exportar, mudanza, tiempos y borrar» › Tiempos de arranque (App.Tiempos.ver), con «Copiar» para pasarlos.
   Todo se cuenta desde que se pidió la página (0 ms):
   - red: hasta que llega el primer byte de la página (el service worker, Tailscale, la compu que contesta);
   - interfaz: de ahí a tener todos los scripts cargados y corridos (DOMContentLoaded);
   - datos: el tiempo que, después, hubo al menos un pedido a la API sin contestar;
   - armar: el resto hasta quedar lista, o sea la interfaz armando y dibujando la pantalla.
   Además anota cuándo se vio la oficina por primera vez (`montada`) y si fue con la copia de la última vez (base.js).
   «Lista» es el último dibujo después de montar la oficina, cuando ya no queda ningún pedido abierto por un rato
   (400 ms), con un tope de 20 s. Se carga justo después de base.js: envuelve App.api para ver los pedidos del arranque.
   Los pedidos que esperan a propósito (…/esperar) no cuentan. Medir no puede romper nada: cualquier error se ignora. */
(function () {
  'use strict';
  var perf = window.performance;
  var api = App.api;
  if (!perf || !perf.now || !api) return;
  var original = {};
  var midiendo = true, pendientes = 0, desdeOcupado = 0, datos = 0, ultimoDibujo = 0, montada = 0, deCopia = false, pedidos = [];
  var dcl = 0, listo = 0, cortado = false;

  function ahora() { return perf.now(); }
  function cuenta(ruta) { return midiendo && ruta.indexOf('/api/tiempos') !== 0 && !/\/esperar$/.test(ruta); }
  function dibujado() {
    requestAnimationFrame(function () { setTimeout(function () { ultimoDibujo = Math.max(ultimoDibujo, ahora()); }, 0); });
  }

  ['get', 'post', 'patch', 'put', 'del'].forEach(function (m) {
    original[m] = api[m];
    api[m] = function (r) {
      var ruta = String(r || '').split('?')[0];
      var p = original[m].apply(api, arguments);
      if (!cuenta(ruta)) return p;
      var t0 = ahora();
      if (pendientes++ === 0) desdeOcupado = t0;
      function fin(error) {
        var t1 = ahora();
        if (pedidos.length < 40) pedidos.push({ ruta: ruta, ms: t1 - t0, desde: t0, error: error || undefined });
        if (--pendientes === 0 && midiendo) { datos += t1 - Math.max(desdeOcupado, dcl); dibujado(); }
      }
      p.then(function () { fin(false); }, function () { fin(true); });
      return p;
    };
  });

  document.addEventListener('DOMContentLoaded', function () { dcl = ahora(); });

  /* app.js avisa cuando montó la oficina (o la pantalla de inicio, sin oficina): desde ahí se espera la calma */
  function yaMontada(copia) {
    if (montada || !midiendo) return;
    montada = ahora(); deCopia = !!copia;
    dibujado();
    var tope = setTimeout(function () { cortado = true; terminar(ahora()); }, 20000);
    (function mirar() {
      if (!midiendo) return;
      var quieto = pendientes === 0 && ultimoDibujo > 0 && ahora() - ultimoDibujo >= 400;
      if (quieto) { clearTimeout(tope); terminar(ultimoDibujo); return; }
      setTimeout(mirar, 100);
    })();
  }

  function donde() {
    if (App.nativo && App.nativo.hay) return 'escritorio';
    if (/[?&]avisosApp=/.test(location.search) || /^android-app:\/\/app\.oficina\.android/.test(document.referrer || '')) return 'android';
    return App.movil ? 'celular' : 'compu';
  }

  function terminar(t) {
    if (!midiendo) return;
    midiendo = false;
    if (pendientes > 0) datos += t - Math.max(desdeOcupado, dcl);
    listo = t;
    try { enviar(); } catch (e) { /* nada */ }
  }

  function enviar() {
    var nav = (perf.getEntriesByType && perf.getEntriesByType('navigation')[0]) || null;
    var primerByte = nav && nav.responseStart > 0 ? nav.responseStart : 0;
    var finInterfaz = dcl || (nav && nav.domContentLoadedEventStart) || 0;
    var recursos = (perf.getEntriesByType && perf.getEntriesByType('resource')) || [];
    var scripts = 0, scriptsRed = 0, bytesRed = nav && nav.transferSize || 0;
    recursos.forEach(function (r) {
      if (r.startTime > finInterfaz) return;
      if (r.initiatorType === 'script') { scripts++; if (r.transferSize > 0) scriptsRed++; }
      bytesRed += r.transferSize || 0;
    });
    var datosMs = Math.min(datos, Math.max(0, listo - finInterfaz));
    var con = navigator.connection || {};
    var a = {
      donde: donde(),
      total: listo,
      etapas: { red: primerByte, interfaz: Math.max(0, finInterfaz - primerByte), datos: datosMs, armar: Math.max(0, listo - finInterfaz - datosMs) },
      pedidos: pedidos.slice().sort(function (x, y) { return x.desde - y.desde; }),
      contexto: {
        conexion: con.effectiveType || undefined,
        visible: document.visibilityState !== 'hidden',
        recarga: !!(nav && nav.type === 'reload'),
        sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
        cortado: cortado || undefined,
        copia: deCopia || undefined, montada: Math.round(montada),
        scripts: scripts, scriptsRed: scriptsRed, kbRed: bytesRed / 1024,
        nucleos: navigator.hardwareConcurrency || undefined, memoria: navigator.deviceMemory || undefined
      }
    };
    // un rato después, para no competir con lo que la pantalla todavía pide
    setTimeout(function () { original.post.call(api, '/api/tiempos', a).catch(function () {}); }, 1500);
  }

  /* ---------------- la pantalla: Ajustes › General › Tiempos de arranque ---------------- */
  var h = App.h;
  var DONDE = { android: 'App de Android', celular: 'Celular', compu: 'Navegador', escritorio: 'App de escritorio' };
  var ETAPA = [['red', 'Red'], ['interfaz', 'Interfaz'], ['datos', 'Datos'], ['armar', 'Armar']];

  function seg(ms) { return ms >= 10000 ? Math.round(ms / 1000) + ' s' : (Math.round(ms / 100) / 10).toString().replace('.', ',') + ' s'; }
  function cuandoFue(a) { return App.hace ? App.hace(a.fecha) : a.fecha; }
  /* la etapa que más pesó, para la bajada */
  function peor(a) {
    var e = a.etapas || {}, k = null;
    ETAPA.forEach(function (x) { if (e[x[0]] !== undefined && (k === null || e[x[0]] > e[k[0]])) k = x; });
    return k;
  }

  /* texto plano para copiar y pegar en una charla */
  function comoTexto(lista) {
    return 'Tiempos de arranque de la Oficina (los últimos ' + lista.length + ', el más nuevo primero)\n' + lista.map(function (a) {
      var e = a.etapas || {}, c = a.contexto || {};
      var lin = [a.fecha + ' · ' + (DONDE[a.donde] || a.donde) + ' · total ' + seg(a.total) + (c.cortado ? ' (cortado a los 20 s)' : '')];
      lin.push('  ' + ETAPA.filter(function (x) { return e[x[0]] !== undefined; }).map(function (x) { return x[1].toLowerCase() + ' ' + seg(e[x[0]]); }).join(' · '));
      var ctx = [];
      if (c.conexion) ctx.push('conexión ' + c.conexion);
      if (c.visible === false) ctx.push('abierta en segundo plano');
      if (c.recarga) ctx.push('recarga');
      if (c.montada !== undefined) ctx.push('se vio a los ' + seg(c.montada) + (c.copia ? ' (con la copia de la última vez)' : ''));
      if (c.sw !== undefined) ctx.push(c.sw ? 'con service worker' : 'sin service worker');
      if (c.scripts !== undefined) ctx.push(c.scripts + ' scripts (' + (c.scriptsRed || 0) + ' de la red)');
      if (c.kbRed !== undefined) ctx.push(Math.round(c.kbRed) + ' KB bajados');
      if (c.nucleos) ctx.push(c.nucleos + ' núcleos');
      if (c.memoria) ctx.push(c.memoria + ' GB');
      if (ctx.length) lin.push('  ' + ctx.join(' · '));
      (a.pedidos || []).forEach(function (p) { lin.push('  ' + p.ruta + ' ' + Math.round(p.ms) + ' ms (a los ' + seg(p.desde || 0) + ')' + (p.error ? ' · falló' : '')); });
      return lin.join('\n');
    }).join('\n\n');
  }

  /* el detalle de un arranque: las cuatro etapas y, plegados, los pedidos */
  function detalle(hj, a) {
    var p = App.empujar(hj, { titulo: DONDE[a.donde] || 'Arranque', ancho: 520 });
    var e = a.etapas || {}, c = a.contexto || {};
    var filas = ETAPA.filter(function (x) { return e[x[0]] !== undefined; }).map(function (x) {
      var bajada = { red: 'Hasta que contestó la compu (Tailscale incluido)', interfaz: 'Cargar y correr los scripts', datos: 'Esperando lo que se le pidió a la oficina', armar: 'Armar y dibujar la pantalla' }[x[0]];
      return App.fila({ titulo: x[1], sub: bajada, estado: h('span.tiempo-num', seg(e[x[0]])), cmp: true });
    });
    var pedidos = (a.pedidos || []).map(function (q) {
      return App.fila({ titulo: q.ruta, sub: 'a los ' + seg(q.desde || 0) + (q.error ? ' · falló' : ''), estado: h('span.tiempo-num', Math.round(q.ms) + ' ms'), cmp: true });
    });
    App.add(p.cuerpo,
      h('div.aj-grupo', App.caja([App.fila({ titulo: 'Total ' + seg(a.total), sub: cuandoFue(a) + (c.montada !== undefined ? ' · se vio a los ' + seg(c.montada) + (c.copia ? ', con la copia' : '') : '') + (c.cortado ? ' · cortado a los 20 s' : ''), cmp: true })].concat(filas))),
      pedidos.length ? h('details.aj-detalle', h('summary', pedidos.length === 1 ? '1 pedido a la oficina' : pedidos.length + ' pedidos a la oficina'), App.caja(pedidos)) : null);
  }

  App.Tiempos = {
    /* `copia`: se armó con la copia de la última vez (app.js), sin esperar a la oficina */
    montada: function (copia) { try { yaMontada(copia); } catch (e) { /* nada */ } },
    /* la hoja con los últimos arranques (desde Ajustes) */
    ver: function (hjPadre) {
      var hj = App.empujar(hjPadre, { titulo: 'Tiempos de arranque', ancho: 560 });
      var zona = h('div'), err = h('div.error-txt');
      App.add(hj.cuerpo, zona, err);
      function cargar() {
        App.add(App.vaciar(zona), App.cargando ? App.cargando('Trayendo los tiempos…') : null);
        original.get.call(api, '/api/tiempos').then(pintar).catch(function (e) { App.vaciar(zona); err.textContent = e.message; });
      }
      function pintar(r) {
        var lista = r.arranques || [];
        App.vaciar(zona);
        if (!lista.length) {
          zona.appendChild(h('div.aj-grupo', App.caja(App.fila({ marca: 'reloj', titulo: 'Todavía no hay tiempos', sub: 'Se anotan solos cada vez que abrís la oficina.' }))));
          return;
        }
        var filas = lista.map(function (a) {
          var k = peor(a);
          return App.fila({
            titulo: seg(a.total) + ' · ' + (DONDE[a.donde] || a.donde),
            sub: cuandoFue(a) + (k ? ' · lo que más tardó: ' + k[1].toLowerCase() + ' (' + seg(a.etapas[k[0]]) + ')' : ''),
            alTocar: function () { detalle(hj, a); }
          });
        });
        var copiar = h('button.btn.primario.chico', { type: 'button', onclick: function () { App.copiarTexto(comoTexto(lista)); } }, 'Copiar');
        var borrar = h('button.btn.chico', { type: 'button', onclick: function () {
          original.del.call(api, '/api/tiempos').then(cargar).catch(function (e) { err.textContent = e.message; });
        } }, 'Borrar');
        App.add(zona,
          h('div.aj-grupo', App.caja(filas), h('div.ayuda', 'Los últimos ' + lista.length + ' arranques, el más nuevo primero. Abrí la oficina en distintos momentos (recién desbloqueado el teléfono, con wifi y con datos) y copialos para pasarlos.')),
          h('div.tiempos-botones', copiar, borrar));
      }
      cargar();
    }
  };
})();
