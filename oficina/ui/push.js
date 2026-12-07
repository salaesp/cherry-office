/* Avisos en este teléfono (docs/plan-celular.md, fase 3): prender o apagar los avisos push de la oficina instalada.
   - Pide permiso al sistema (solo desde un toque), se suscribe con la clave VAPID de la oficina (GET /api/push) y anota la
     suscripción (POST /api/push/suscribir). El aviso lo muestra el service worker (sw.js).
   - En iPhone solo anda con la app agregada a la pantalla de inicio (iOS 16.4+): si no, se explica cómo instalarla.
   - Una tarjeta en Bandeja › Hoy lo ofrece una vez (y la de instalar, si hace falta); se apaga con «Ahora no».
   - En Ajustes › Avisos (pintar; el menú «Más» la abre con hoja()): conectar o desconectar, una prueba y un horario de no molestar.
   Al tocar un aviso con la app abierta, el service worker le pide ir a esa pantalla.
   En la app de Android (?avisosId=… en la dirección) no se usa Web Push: Chrome no reconoce la app como dueña de la
   dirección de Tailscale y los avisos salían como de Chrome. Se anota el teléfono como `nativo:<id>` y la app los espera
   ella misma (android/…/AvisosNativos.kt); prenderlos le pide a la app que arranque (oficina-android://avisos-prender). */
window.App = window.App || {};
App.Push = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var instalada = !!((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone);
  var cache = null;   // último estado: {soportado, permiso, suscripto, endpoint, silencio}

  function soportado() {
    if (modoApp) return true;
    return !(App.nativo && App.nativo.hay) && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }
  /* iPhone en Safari, sin instalar: no hay push hasta agregarla a inicio */
  function faltaInstalar() { return esIOS && !instalada; }

  /* corta una espera que no termina nunca (en la app de Android, Chrome a veces no contesta) con un mensaje que diga dónde */
  function conTope(p, ms, mensaje) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error(mensaje)); }, ms);
      p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }
  /* la app de Android abre la oficina en Chrome (Trusted Web Activity): Chrome pasa el paquete como referrer */
  var enAppAndroid = /^android-app:\/\/app\.oficina\.android/.test(document.referrer || '');
  var dondeAjustes = enAppAndroid ? 'en Ajustes › Apps › Oficina › Notificaciones' : 'en los ajustes del sistema';
  /* lo que Android dice de los avisos de la app (MainActivity lo pasa como ?avisosApp=si|no); null si no vino */
  var avisosApp = (location.search.match(/[?&]avisosApp=(si|no)/) || [])[1] || null;
  /* qué preguntó Chrome a la app y qué le contestó (Delegacion.kt): se muestra con el error para poder diagnosticarlo */
  var avisosDiag = (function () { try { return decodeURIComponent((location.search.match(/[?&]avisosDiag=([^&]*)/) || [])[1] || ''); } catch (e) { return ''; } })();
  /* id de la app de Android para sus propios avisos (MainActivity): con él, los avisos son de la app y no de Chrome */
  var avisosId = (location.search.match(/[?&]avisosId=([A-Za-z0-9-]{8,64})(&|$)/) || [])[1] || null;
  var modoApp = !!avisosId;
  var endpointApp = modoApp ? 'nativo:' + avisosId : null;
  /* abre los ajustes de avisos de la app de Android misma (AjustesAvisos.kt), no los de otra «Oficina» */
  var URL_AJUSTES = 'intent://avisos#Intent;scheme=oficina-android;package=app.oficina.android;end';
  /* le pide a la app que empiece a esperar avisos (y, si hace falta, que Android no la frene para ahorrar batería) */
  var URL_PRENDER = 'intent://avisos-prender#Intent;scheme=oficina-android;package=app.oficina.android;end';
  function sinPermiso(p) {
    var e;
    if (!enAppAndroid) {
      e = new Error(p === 'denied' ? 'El teléfono tiene los avisos bloqueados para esta app: habilitalos ' + dondeAjustes + '.' : 'No diste permiso para avisos.');
    } else if (avisosApp === 'no') {
      e = new Error('Android tiene apagados los avisos de esta app. Tocá «Abrir ajustes de avisos», prendelos, y después cerrá y volvé a abrir la app.');
    } else {
      e = new Error('Chrome no le da permiso de avisos a la oficina (contestó «' + p + '»)' +
        (avisosApp === 'si' ? ', aunque Android dice que esta app los tiene prendidos' : '') +
        '. Tocá «Abrir ajustes de avisos» para revisar los de esta app (puede haber otra «Oficina», la instalada desde Chrome), y después cerrá y volvé a abrir la app.');
    }
    e.ajustes = enAppAndroid;
    e.diag = enAppAndroid ? avisosDiag : '';
    return e;
  }
  /* el error en pantalla y, en la app de Android, el botón para ir a sus ajustes */
  function mostrarError(caja, x) {
    App.add(App.vaciar(caja), App.avisoCaja('error', [h('p', x.message || String(x)), x.diag ? h('p.push-diag', 'Detalle: ' + x.diag) : null],
      { acciones: x.ajustes ? [h('button.btn.chico', { type: 'button', onclick: function () { location.href = URL_AJUSTES; } }, 'Abrir ajustes de avisos')] : null }));
  }

  function registro() {
    return conTope(navigator.serviceWorker.getRegistration().then(function (r) { return r || navigator.serviceWorker.register('sw.js'); })
      .then(function () { return navigator.serviceWorker.ready; }), 15000, 'La parte de la oficina que recibe avisos no arrancó. Cerrá la app y volvé a abrirla.');
  }
  function claveBytes(b64) {
    var s = (b64 + '==='.slice((b64.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/'), bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function nombreDispositivo() {
    var ua = navigator.userAgent;
    return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : 'Celular';
  }

  /* ---------------- avisos de la app de Android ---------------- */
  function estadoApp() {
    return api().get('/api/push').then(function (r) {
      var mia = (r.suscripciones || []).filter(function (x) { return x.endpoint === endpointApp; })[0];
      if (mia) quitarWebPush();
      return { soportado: true, app: true, permiso: avisosApp === 'no' ? 'denied' : 'granted', suscripto: !!mia, endpoint: endpointApp, silencio: mia && mia.silencio };
    }).then(function (e) { cache = e; return e; })
      .catch(function () { return cache = { soportado: true, app: true, permiso: 'granted', suscripto: false, endpoint: endpointApp }; });
  }
  /* los de Chrome (si quedaron de antes) se borran: si no, cada aviso llegaría dos veces */
  var webQuitado = false;
  function quitarWebPush() {
    if (webQuitado || !('serviceWorker' in navigator)) return;
    webQuitado = true;
    navigator.serviceWorker.getRegistration().then(function (reg) { return reg && reg.pushManager && reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return;
      var ep = sub.endpoint;
      return sub.unsubscribe().then(function () { return api().post('/api/push/desuscribir', { endpoint: ep }); });
    }).catch(function () {});
  }
  function activarApp() {
    if (avisosApp === 'no') {
      var e = new Error('Android tiene apagados los avisos de esta app. Tocá «Abrir ajustes de avisos», prendelos, y después cerrá y volvé a abrir la app.');
      e.ajustes = true;
      return Promise.reject(e);
    }
    /* primero, todavía dentro del toque (si no, Chrome puede no dejar abrir la app): que la app empiece a esperar */
    location.href = URL_PRENDER;
    return api().post('/api/push/suscribir', { nativo: { id: avisosId }, nombre: 'Android (app)' }).then(function () {
      quitarWebPush();
      /* la prueba queda guardada en la oficina hasta que la app la venga a buscar */
      api().post('/api/push/probar', { endpoint: endpointApp }).catch(function () {});
    }).then(estadoApp);
  }

  function estado() {
    if (modoApp) return estadoApp();
    if (!soportado()) return Promise.resolve(cache = { soportado: false, permiso: 'no', suscripto: false });
    return registro().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return { soportado: true, permiso: Notification.permission, suscripto: false };
      return api().get('/api/push').then(function (r) {
        var mia = (r.suscripciones || []).filter(function (x) { return x.endpoint === sub.endpoint; })[0];
        return { soportado: true, permiso: Notification.permission, suscripto: !!mia, endpoint: sub.endpoint, silencio: mia && mia.silencio };
      });
    }).then(function (e) { cache = e; return e; }).catch(function () { return cache = { soportado: true, permiso: Notification.permission, suscripto: false }; });
  }

  /* prender: permiso del sistema → suscripción con la clave de la oficina → anotarla. Rechaza con un texto para mostrar. */
  function activar() {
    if (modoApp) return activarApp();
    if (!soportado()) return Promise.reject(new Error(faltaInstalar() ? 'Primero agregá la app a la pantalla de inicio.' : 'Este navegador no puede recibir avisos.'));
    var pedido = Notification.permission === 'granted' ? Promise.resolve('granted') : Notification.requestPermission();
    return conTope(pedido, 60000, 'El teléfono no contestó el pedido de permiso. Habilitá los avisos ' + dondeAjustes + ' y probá de nuevo.').then(function (p) {
      if (p !== 'granted') throw sinPermiso(p);
      return Promise.all([registro(), api().get('/api/push')]);
    }).then(function (rs) {
      var reg = rs[0], clave = claveBytes(rs[1].clave);
      var suscribir = function () { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clave }); };
      /* una suscripción vieja con otra clave (otra instalación) no sirve: se cambia */
      return conTope(reg.pushManager.getSubscription().then(function (vieja) {
        return vieja ? vieja.unsubscribe().then(suscribir) : suscribir();
      }), 30000, 'Chrome no terminó de anotarse para avisos: necesita los servicios de Google Play e internet (no alcanza con Tailscale)')
        .catch(function (e) { throw new Error('No pude anotar este teléfono para avisos (' + (e && e.message || e) + ').'); });
    }).then(function (sub) {
      return api().post('/api/push/suscribir', { suscripcion: sub.toJSON(), nombre: nombreDispositivo() }).then(function () { return sub; });
    }).then(function (sub) {
      /* la prueba sale sola: no hace falta esperar a que llegue para mostrar que quedaron prendidos */
      api().post('/api/push/probar', { endpoint: sub.endpoint }).catch(function () {});
    }).then(estado);
  }

  function desactivar() {
    if (modoApp) return api().post('/api/push/desuscribir', { endpoint: endpointApp }).then(estadoApp);
    return registro().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return null;
      var ep = sub.endpoint;
      return sub.unsubscribe().then(function () { return api().post('/api/push/desuscribir', { endpoint: ep }).catch(function () {}); });
    }).then(estado);
  }

  /* ---------------- Ajustes › Avisos (los de este teléfono) ----------------
     Una conexión como las demás: la fila con su estado («Sin conectar», «Conectando», «Conectado» o el error), «Conectar» a
     la vista y en «⋯» Probar (manda uno de prueba) y Desconectar; abajo, el horario de no molestar. Se guarda solo. */
  function pintar(crear) {
    var hj = crear({ titulo: 'Avisos', ancho: 460 });
    var A = App.Ajustes;
    var err = h('div');
    function poner(e, prendiendo) {
      var c = App.vaciar(hj.cuerpo);
      if (!e.soportado) {
        App.add(c, faltaInstalar() ? instrucciones()
          : App.vacio('campana', 'Este navegador no puede recibir avisos', 'Probá con la app instalada (Chrome en Android, o agregada a inicio en iPhone).'));
        return;
      }
      function cambiar(v) {
        App.vaciar(err);
        poner(e, v ? 'Prendiendo los avisos…' : 'Apagando…');
        (v ? activar() : desactivar()).then(function (e2) {
          poner(e2);
          if (v) App.guardado('Avisos prendidos. Te mandé uno de prueba.');
          else App.guardado('Avisos apagados en este teléfono.', function () { cambiar(true); });
        }).catch(function (x) { poner(e); mostrarError(err, x); });
      }
      var probar = function () {
        api().post('/api/push/probar', { endpoint: e.endpoint }).then(function () { App.guardado('Te mandé un aviso de prueba.'); }).catch(function (x) { mostrarError(err, x); });
      };
      var op = { icono: 'campana', tono: 'aviso', titulo: 'Avisos en este teléfono' };
      if (prendiendo) { op.estado = 'conectando'; op.sub = prendiendo; }
      else if (e.suscripto) { op.estado = 'conectado'; op.sub = e.silencio ? 'No molestar de ' + App.hora(e.silencio.desde) + ' a ' + App.hora(e.silencio.hasta) : 'Te aviso cuando algo te espera';
        op.mas = [{ texto: 'Probar', icono: 'campana', nota: 'manda uno de prueba', accion: probar }, '-', { texto: 'Desconectar', icono: 'cerrar', nota: 'se puede volver a conectar', accion: function () { cambiar(false); } }]; }
      else if (e.permiso === 'denied') { op.estado = 'error'; op.textoEstado = 'Bloqueados'; op.sub = 'El teléfono no da permiso para avisos'; op.principal = A.boton('Conectar', function () { cambiar(true); }, true); }
      else { op.estado = 'sin'; op.sub = 'Te aviso cuando algo te espera'; op.principal = A.boton('Conectar', function () { cambiar(true); }, true); }
      App.add(c, A.bloques([
        h('div.aj-grupo', App.caja(A.conexion(op)),
          h('div.ayuda', 'Un permiso, una pregunta, te toca en un flujo o hay algo para revisar: eso suena enseguida. Lo que no es urgente llega junto, cuando la actividad se calma. Llegan desde la compu de la oficina: si está apagada o dormida, no hay avisos.' +
            (e.app ? ' Mientras estén prendidos, Android muestra un aviso fijo de una línea («Conectada a la oficina»): lo podés silenciar desde el mismo aviso.' : ''))),
        err,
        e.suscripto && !prendiendo ? noMolestar(e) : null,
        /* en la app de Android cada clase de aviso va en su canal (AvisosNativos.kt): se silencian o apagan en los ajustes del teléfono */
        e.suscripto && !prendiendo && e.app ? A.grupo(null, [App.ajuste('Qué avisos suenan', 'Te necesitan, Entregas, Respuestas, Avance (sin sonido) y los de la Secretaría: Urgente, Reportes y Propuestas (estos dos, sin sonido). Cada uno se silencia o se apaga aparte.',
          A.boton('Elegir', function () { location.href = URL_AJUSTES; }))]) : null]));
    }
    /* el horario de no molestar: un interruptor y, prendido, desde y hasta (24 horas: un desplegable) */
    function noMolestar(e) {
      var sil = !!e.silencio, desde = (e.silencio && e.silencio.desde) || '23:00', hasta = (e.silencio && e.silencio.hasta) || '08:00';
      var A = App.Ajustes;
      var horas = []; for (var i = 0; i < 24; i++) { var t = (i < 10 ? '0' : '') + i + ':00'; horas.push({ valor: t, titulo: App.hora(t) }); }
      var guardar = function (antes) {
        var cuerpo = sil ? { endpoint: e.endpoint, desde: desde, hasta: hasta } : { endpoint: e.endpoint, desde: null };
        var quedo = { sil: sil, desde: desde, hasta: hasta };
        App.guardando(function () {
          return api().put('/api/push/silencio', cuerpo).then(function () {
            e.silencio = quedo.sil ? { desde: quedo.desde, hasta: quedo.hasta } : null;
            App.guardado(quedo.sil ? 'No molestar de ' + App.hora(quedo.desde) + ' a ' + App.hora(quedo.hasta) + '.' : 'Sin horario de no molestar.', antes ? function () {
              sil = antes.sil; desde = antes.desde; hasta = antes.hasta; e.silencio = sil ? { desde: desde, hasta: hasta } : null; poner(e); guardar(null);
            } : null);
          });
        }, { alFallar: antes ? function () { sil = antes.sil; desde = antes.desde; hasta = antes.hasta; e.silencio = sil ? { desde: desde, hasta: hasta } : null; poner(e); } : null });
      };
      var estado = function () { return { sil: sil, desde: desde, hasta: hasta }; };
      return A.grupo(null, [
        App.ajuste('No molestar', null, App.interruptor(sil, function (v) {
          var a = estado(); sil = v; e.silencio = v ? { desde: desde, hasta: hasta } : null; poner(e); guardar(a);
        }, 'No molestar')),
        sil ? App.ajuste('Desde', null, A.desplegable({ etiqueta: 'Desde', valor: desde, opciones: horas, alCambiar: function (v) { var a = estado(); desde = v; guardar(a); } })) : null,
        sil ? App.ajuste('Hasta', null, A.desplegable({ etiqueta: 'Hasta', valor: hasta, opciones: horas, alCambiar: function (v) { var a = estado(); hasta = v; guardar(a); } })) : null],
        'En ese horario no llegan avisos (lo pendiente sigue en la Bandeja).');
    }
    App.add(hj.cuerpo, App.cargando('Revisando…'));
    estado().then(function (e) { poner(e); });
  }
  /* «Avisos en este teléfono» ya no es una hoja suelta: es la sección «Avisos» de Ajustes (el menú «Más» y la tarjeta
     de la Bandeja llegan acá) */
  function hoja() { if (App.Ajustes) App.Ajustes.abrir('avisos'); }
  /* ¿se pueden recibir avisos acá? (la oficina en el celular o la app de Android; no la app de escritorio) */
  function disponible() { return !(App.nativo && App.nativo.hay && !modoApp) && !!(App.movil || modoApp); }
  function nota() { return !soportado() ? (faltaInstalar() ? 'instalá la app' : 'no disponible') : cache && cache.suscripto ? 'Conectado' : ''; }

  function instrucciones() {
    return h('div.push-instalar',
      h('b', 'Agregá la Oficina a la pantalla de inicio'),
      h('p', esIOS ? 'En iPhone los avisos solo llegan a la app instalada.' : 'Así se abre como una app y puede avisarte.'),
      h('ol.aj-pasos',
        h('li', esIOS ? 'Tocá Compartir (el cuadrado con la flecha) en Safari.' : 'Tocá el menú ⋮ de Chrome.'),
        h('li', esIOS ? 'Elegí «Agregar a inicio».' : 'Elegí «Instalar app» o «Agregar a la pantalla principal».'),
        h('li', 'Abrila desde el ícono y prendé los avisos.')));
  }

  /* para el menú «Más» del modo celular */
  function itemMenu() {
    if (App.nativo && App.nativo.hay && !modoApp) return null;
    return { texto: 'Avisos en este teléfono', icono: 'campana', nota: nota() || 'Sin conectar', accion: hoja };
  }

  /* tarjeta para Bandeja › Hoy (una vez): instalar, o prender los avisos */
  function descartado(k) { try { return localStorage.getItem('oficina.push.' + k) === '1'; } catch (e) { return false; } }
  function descartar(k) { try { localStorage.setItem('oficina.push.' + k, '1'); } catch (e) {} }
  function tarjeta(alCambiar) {
    if (!App.movil) return null;
    if (faltaInstalar() && !descartado('instalar')) {
      var t1 = h('div.push-tarjeta', instrucciones(),
        h('div.acciones', h('button.btn.chico', { onclick: function () { descartar('instalar'); t1.remove(); } }, 'Ahora no')));
      return t1;
    }
    if (!soportado() || descartado('ofrecer') || (cache && cache.suscripto) || (!modoApp && Notification.permission === 'denied')) return null;
    if (!cache) { estado().then(function (e) { if (!e.suscripto && alCambiar) alCambiar(); }); return null; }
    var err = h('div');
    var t2 = h('div.push-tarjeta',
      h('div.push-tarjeta-cab', App.icono('campana'),
        h('div', h('b', '¿Te aviso en este teléfono?'), h('p', 'Cuando un agente te pida permiso, te pregunte algo o te deje algo para revisar.'))),
      err,
      h('div.acciones',
        h('button.btn.chico', { onclick: function () { descartar('ofrecer'); t2.remove(); } }, 'Ahora no'),
        h('button.btn.chico.primario', { onclick: function () {
          var b = this;
          err.textContent = '';
          b.disabled = true; b.textContent = 'Prendiendo…';
          activar().then(function () { t2.remove(); App.guardado('Avisos prendidos.'); })
            .catch(function (x) { mostrarError(err, x); b.disabled = false; b.textContent = 'Prender avisos'; });
        } }, 'Prender avisos')));
    return t2;
  }

  /* al tocar un aviso con la app abierta: ir a esa pantalla */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (ev) {
      var d = ev.data || {};
      if (d.tipo !== 'ir' || typeof d.url !== 'string') return;
      try { var u = new URL(d.url, location.href); if (u.origin === location.origin && u.hash) App.Nav.ir(u.hash); } catch (e) {}   // ir: si ya estabas ahí, igual se pone al día
    });
  }
  /* en la app de Android: al tocar un aviso con la oficina ya abierta, la app anota la pantalla en la oficina (no abre otra
     oficina encima) y la trae al frente; al volver a verse, esta la pide y va (POST/GET /api/push/nativo/ir, push.ts) */
  if (modoApp) {
    var irPendiente = function () {
      if (document.visibilityState !== 'visible') return;
      api().get('/api/push/nativo/ir?ms=2500&id=' + encodeURIComponent(avisosId)).then(function (r) {
        if (r && typeof r.ruta === 'string' && r.ruta.indexOf('#/') === 0) App.Nav.ir(r.ruta);
      }).catch(function () {});
    };
    document.addEventListener('visibilitychange', irPendiente);
  }
  if (App.movil && soportado()) setTimeout(estado, 0);

  return { estado: estado, hoja: hoja, itemMenu: itemMenu, tarjeta: tarjeta,
    pintar: pintar, disponible: disponible, nota: nota };
})();
