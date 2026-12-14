/* Base: API del backend, puente con la app nativa, utilidades de DOM, hojas, menús y avisos. */
window.App = window.App || {};
/* estado compartido entre módulos */
App.E = { estado: null, carpeta: null, oficina: null, ocupados: {}, reunion: null };
(function () {
  'use strict';

  /* ---------------- API ----------------
     Los GET se comparten y se juntan: desde el celular cada pedido por Tailscale cuesta medio segundo de ida y vuelta y el
     navegador abre pocas conexiones a la vez (lo mostraron los tiempos de arranque, tiempos.js).
     - Un GET igual a otro que ya está en camino no sale de nuevo: espera la misma respuesta (cada uno la lee por su lado,
       así nadie toca el objeto del otro). Cualquier escritura corta eso: el GET que viene después sale de nuevo.
     - Los GET que salen en el mismo momento van juntos en un solo POST /api/lote (backend/src/lote.ts), de a 40; si es
       uno solo va solo. Si la oficina no conoce /api/lote (una versión vieja), se piden de a uno.
     - Algunos dejan una copia en el teléfono (COPIA) para dibujar al instante al abrir la app (App.api.copia). */
  function deRed(e) { var err = new Error(claro(e && e.message)); err.red = true; return err; }   // sin conexión: dicho en criollo
  function crudo(metodo, ruta, cuerpo) {
    var op = { method: metodo, headers: {} };
    if (cuerpo !== undefined) { op.headers['Content-Type'] = 'application/json'; op.body = JSON.stringify(cuerpo); }
    return fetch(ruta, op).catch(function (e) { throw deRed(e); }).then(function (r) {
      return r.text().then(function (t) { return { status: r.status, texto: t }; });
    });
  }
  function leer(c) {
    var d = null;
    try { d = c.texto ? JSON.parse(c.texto) : {}; } catch (e) { d = null; }
    if (c.status < 200 || c.status > 299) {
      var crudoErr = (d && d.error) || ('Error ' + c.status);
      var err = new Error(claro(crudoErr));   // los errores técnicos, dichos en criollo (claro, más abajo)
      err.status = c.status; err.datos = d; err.crudo = crudoErr;
      throw err;
    }
    return d || {};
  }
  var enCamino = {}, tanda = null, sinLote = false;
  /* lo que no conviene meter en un lote: las esperas largas, lo que trae archivos enteros y /api/dispositivos (lo atiende
     la puerta del servidor, servidor-dev.ts, no el Router: dentro de un lote daba 404 y parecía una oficina sin protección) */
  function loteable(ruta) {
    var p = ruta.split('?')[0];
    return p.indexOf('/api/') === 0 && !/\/esperar$/.test(p) &&
      !/^\/api\/(oficina\/(archivo|descarga|vista)|bajadas\/|lote|dispositivos(\/|$))/.test(p);
  }
  function enTanda(ruta) {
    return new Promise(function (res, rej) {
      if (!tanda) { tanda = []; setTimeout(mandarTanda, 0); }
      tanda.push({ ruta: ruta, res: res, rej: rej });
    });
  }
  function deAUno(xs) { xs.forEach(function (x) { crudo('GET', x.ruta).then(x.res, x.rej); }); }
  function mandarTanda() {
    var t = tanda; tanda = null;
    for (var i = 0; i < t.length; i += 40) mandarParte(t.slice(i, i + 40));
  }
  function mandarParte(xs) {
    if (xs.length === 1 || sinLote) { deAUno(xs); return; }
    crudo('POST', '/api/lote', { rutas: xs.map(function (x) { return x.ruta; }) }).then(function (c) {
      var d = null;
      try { d = JSON.parse(c.texto); } catch (e) { d = null; }
      var rs = c.status === 200 && d && d.respuestas;
      if (!rs || rs.length !== xs.length) {
        if (c.status === 404 || c.status === 405 || c.status === 403) sinLote = true;   // una oficina sin /api/lote
        deAUno(xs);
        return;
      }
      xs.forEach(function (x, i) { x.res({ status: rs[i].status, texto: rs[i].cuerpo }); });
    }, function (e) { xs.forEach(function (x) { x.rej(e); }); });
  }
  function compartido(ruta) {
    var p = enCamino[ruta];
    if (p) return p;
    p = (sinLote || !loteable(ruta) ? crudo('GET', ruta) : enTanda(ruta)).then(function (c) { guardarCopia(ruta, c); return c; });
    enCamino[ruta] = p;
    var soltar = function () { if (enCamino[ruta] === p) delete enCamino[ruta]; };
    p.then(soltar, soltar);
    return p;
  }
  function pedido(metodo, ruta, cuerpo) {
    if (metodo === 'GET') return compartido(ruta).then(leer);
    enCamino = {};
    /* cada cambio que sale bien se avisa: lo que está abierto en otro lado (la charla con una propuesta que se resolvió
       desde la Bandeja) se pone al día sin esperar a que lo toquen */
    return crudo(metodo, ruta, cuerpo).then(leer).then(function (r) {
      if (App.emit) App.emit('escritura', { metodo: metodo, ruta: ruta });
      return r;
    });
  }
  /* La copia en el teléfono de lo que se ve primero al abrir (el estado, la oficina, Pendiente y Hecho): app.js, parte.js
     y entregables.js dibujan con ella al instante y después con lo que llega. Si la oficina ya no está (404/409), se borra.
     Cada copia guarda cuándo llegó: una de más de un día no se usa (se ve el esqueleto, para no mostrar cosas que ya no
     son), y mientras se ve una copia sale «Actualizando…» (App.actualizando) hasta que llega lo nuevo. */
  var COPIA = { '/api/estado': 1, '/api/oficina': 1, '/api/parte': 1, '/api/charlas/pendientes': 1,
    '/api/entregas?limite=100': 1, '/api/entregas?fijadas=1&limite=50': 1, '/api/biblioteca/entregables?todos=1': 1 };
  var COPIA_MAX_MS = 24 * 3600 * 1000;
  function guardarCopia(ruta, c) {
    if (!COPIA[ruta]) return;
    try {
      if (c.status >= 200 && c.status < 300) { localStorage.setItem('oficina.copia:' + ruta, c.texto); localStorage.setItem('oficina.copia-ts:' + ruta, String(Date.now())); }
      else if (c.status === 404 || c.status === 409) localStorage.removeItem('oficina.copia:' + ruta);
    } catch (e) { /* sin lugar o sin localStorage: sin copia */ }
  }
  /* cuándo se guardó la copia (ms); 0 si no hay o es de antes de que se anotara la hora */
  function copiaTs(ruta) { try { return Number(localStorage.getItem('oficina.copia-ts:' + ruta)) || 0; } catch (e) { return 0; } }
  function copia(ruta) {
    if (App.nativo && App.nativo.disco) return null;   // la app de escritorio con la oficina en esta compu: no hace falta
    var ts = copiaTs(ruta);
    if (ts && Date.now() - ts > COPIA_MAX_MS) return null;   // muy vieja: mejor el esqueleto que algo que ya no es
    try { var t = localStorage.getItem('oficina.copia:' + ruta); return t ? JSON.parse(t) : null; } catch (e) { return null; }
  }
  function qs(o) {
    var p = [];
    Object.keys(o || {}).forEach(function (k) { if (o[k] !== undefined && o[k] !== null && o[k] !== '') p.push(encodeURIComponent(k) + '=' + encodeURIComponent(o[k])); });
    return p.length ? '?' + p.join('&') : '';
  }
  App.api = {
    get: function (r, q) { return pedido('GET', r + qs(q)); },
    post: function (r, c) { return pedido('POST', r, c === undefined ? {} : c); },
    patch: function (r, c) { return pedido('PATCH', r, c); },
    put: function (r, c) { return pedido('PUT', r, c); },
    del: function (r, c) { return pedido('DELETE', r, c); },
    copia: copia, copiaTs: copiaTs
  };

  /* ---------------- app nativa (WKWebView) ---------------- */
  var puente = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hq;
  var plataforma = (window.oficinaApp && window.oficinaApp.plataforma) || 'darwin';
  App.nativo = {
    hay: !!puente,
    /* la app de escritorio conectada a una oficina remota (docs/plan-oficina-remota.md): el disco de la oficina no es el de esta compu */
    remoto: !!(puente && window.oficinaApp && window.oficinaApp.remoto),
    /* el disco de la oficina es el de esta compu (app local): se puede abrir, mostrar en Finder y elegir carpetas con el
       diálogo del sistema. Sin disco (web, app remota) va lo de la web: bajar, el explorador de la oficina. */
    disco: !!puente && !(window.oficinaApp && window.oficinaApp.remoto),
    /* «en Finder» (Mac) o «en el Explorador» (Windows) */
    enExplorador: plataforma === 'win32' ? 'en el Explorador' : plataforma === 'darwin' ? 'en Finder' : 'en la carpeta',
    /* abre un archivo o carpeta con la app predeterminada del sistema (solo rutas dentro de la oficina o vínculos) */
    abrir: function (ruta) { if (puente) puente.postMessage({ accion: 'abrir', ruta: ruta }); },
    revelar: function (ruta) { if (puente) puente.postMessage({ accion: 'revelar', ruta: ruta }); },
    acerca: function () { if (puente) puente.postMessage({ accion: 'acerca' }); },
    /* texto al portapapeles del sistema; resuelve true si la app lo copió (si no hay app o es una versión vieja, otra cosa) */
    copiar: function (texto) {
      if (!puente) return Promise.resolve(false);
      try { return Promise.resolve(puente.postMessage({ accion: 'copiar', texto: texto })); } catch (e) { return Promise.resolve(false); }
    },
    /* número en el ícono del Dock o de la barra de tareas (avisos pendientes); 0 lo saca */
    insignia: function (n) { if (puente) puente.postMessage({ accion: 'insignia', n: n | 0 }); },
    /* selector de un .zip (importar una oficina); undefined si no hay app nativa o falla, null si se cancela */
    elegirArchivo: function (titulo, tipo) {
      if (!puente) return Promise.resolve(undefined);
      try {
        return Promise.resolve(puente.postMessage({ accion: 'elegirArchivo', titulo: titulo, tipo: tipo || undefined }))
          .then(function (r) { return typeof r === 'string' && r ? r : null; });
      } catch (e) { return Promise.resolve(undefined); }
    },
    /* borra la oficina abierta y manda su carpeta a la papelera; undefined si no hay app nativa */
    borrarOficina: function (carpeta) {
      if (!puente) return Promise.resolve(undefined);
      try { return Promise.resolve(puente.postMessage({ accion: 'borrarOficina', carpeta: carpeta })); } catch (e) { return Promise.reject(e); }
    },
    /* acceso desde el celular (Ajustes › Celular): hacer = 'estado' | 'prender' | 'apagar' | 'probar'; undefined sin app */
    celular: function (hacer) {
      if (!puente) return Promise.resolve(undefined);
      try { return Promise.resolve(puente.postMessage({ accion: 'celular', hacer: hacer || 'estado' })); } catch (e) { return Promise.reject(e); }
    },
    /* la isla de arriba (Mac) o el panel de la bandeja (Windows), desktop/src/isla.ts: hacer = 'leer' | 'guardar' (con
       `cambio`: {prendida?, pantalla?: 'principal' | 'mouse'}) → {prendida, pantalla, plataforma}; undefined sin app o en
       una versión sin isla */
    isla: function (hacer, cambio) {
      if (!puente) return Promise.resolve(undefined);
      try {
        return Promise.resolve(puente.postMessage({ accion: 'isla', hacer: hacer || 'leer', cambio: cambio || undefined }))
          .then(function (r) { return r && typeof r === 'object' ? r : undefined; });
      } catch (e) { return Promise.resolve(undefined); }
    },
    /* Mac: dónde se ve el ícono de la app (desktop/src/iconos.ts): hacer = 'leer' | 'guardar' (con `donde`:
       'ambos' | 'barra' | 'dock') → {donde}; undefined sin app, en Windows o en una versión sin esto */
    iconos: function (hacer, donde) {
      if (!puente) return Promise.resolve(undefined);
      try {
        return Promise.resolve(puente.postMessage({ accion: 'iconos', hacer: hacer || 'leer', donde: donde || undefined }))
          .then(function (r) { return r && typeof r === 'object' && r.donde ? r : undefined; });
      } catch (e) { return Promise.resolve(undefined); }
    },
    elegirCarpeta: function (titulo, inicio, crear) {
      if (!puente) return Promise.resolve(undefined);
      try {
        return Promise.resolve(puente.postMessage({ accion: 'elegirCarpeta', titulo: titulo, inicio: inicio || null, crear: !!crear }))
          .then(function (r) { return typeof r === 'string' && r ? r : null; });
      } catch (e) { return Promise.resolve(undefined); }
    }
  };

  /* ---------------- la oficina pixel ----------------
     En la compu, la maqueta del edificio de fondo se puede apagar (Ajustes › General › Mostrar la oficina pixel): sin ella
     la app abre en Hablar, cerrar una ventana vuelve a Hablar y la maqueta no se dibuja. Va por dispositivo (localStorage)
     y viene apagada; html.sin-pixel la esconde (dock.css). En el celular nunca se ve. */
  var CLAVE_PIXEL = 'oficina.pixel';
  App.pixel = {
    ver: function () { try { return localStorage.getItem(CLAVE_PIXEL) === '1'; } catch (e) { return false; } },
    poner: function (si) {
      try { if (si) localStorage.setItem(CLAVE_PIXEL, '1'); else localStorage.removeItem(CLAVE_PIXEL); } catch (e) { /* */ }
      document.documentElement.classList.toggle('sin-pixel', !si);
    }
  };
  document.documentElement.classList.toggle('sin-pixel', !App.pixel.ver());

  /* ---------------- DOM ---------------- */
  /* h('div.clase', {onclick, title, ...}, hijos...) — los textos van siempre como texto, nunca como HTML */
  function h(sel, attrs) {
    var partes = sel.split('.'), el = document.createElement(partes[0] || 'div');
    if (partes.length > 1) el.className = partes.slice(1).join(' ');
    var hijos = Array.prototype.slice.call(arguments, 2);
    if (attrs && (typeof attrs !== 'object' || attrs.nodeType || Array.isArray(attrs))) { hijos.unshift(attrs); attrs = null; }
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    agregar(el, hijos);
    return el;
  }
  function agregar(el, hijos) {
    hijos.forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      if (Array.isArray(c)) agregar(el, c);
      else el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
    });
  }
  /* En Ajustes, una sección que se vuelve a dibujar al guardar vacía una parte del cuerpo y la arma de nuevo: mientras
     está vacía el cuerpo pierde alto y el scroll se iría arriba. Se repone cuando termina de armarse (en una microtarea).
     Vaciar el cuerpo entero (cambiar de sección) no cuenta: ahí sí se vuelve arriba. */
  function vaciar(el) {
    var sc = el.parentNode && el.parentNode.closest ? el.parentNode.closest('.aj-cuerpo') : null, y = sc ? sc.scrollTop : 0;
    while (el.firstChild) el.removeChild(el.firstChild);
    if (y) queueMicrotask(function () { if (sc.scrollTop < y) sc.scrollTop = y; });
    return el;
  }
  App.h = h; App.vaciar = vaciar;
  App.add = function (el) { agregar(el, Array.prototype.slice.call(arguments, 1)); return el; };   // como append, pero ignora null/false y aplana listas

  /* íconos de trazo fino (SVG inline, trazo 1.7; tamaños 16, 20 o 24): un solo dibujo por idea */
  var ICONOS = {
    mas: 'M12 5v14M5 12h14',
    copiar: 'M9 9h10v11H9zM5 15V4h10',
    puntos: 'M6 12h.01M12 12h.01M18 12h.01',
    abajo: 'M7 10l5 5 5-5',
    deslizadores: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4',
    ajustes: 'M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0zM12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8',
    cerrar: 'M6 6l12 12M18 6L6 18',
    menu: 'M4 7h16M4 12h16M4 17h16',
    personas: 'M12.2 8a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0zM3 20c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5M16 5.2a3 3 0 0 1 0 5.6M18 14.8c1.6.7 2.6 2.4 3 5.2',
    reunion: 'M4 6h16v9H8l-4 4zM8 10h8',
    charla: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9.5h8M8 12.5h5',
    bombilla: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z',
    libro: 'M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3',
    capas: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
    lado: 'M4 5h16v14H4zM15 5v14',
    carpeta: 'M3 6h6l2 2h10v11H3z',
    subir: 'M12 16V4M7 9l5-5 5 5M5 20h14',
    flechaArriba: 'M12 19V5M6 11l6-6 6 6',
    flechaAbajo: 'M12 5v14M6 13l6 6 6-6',
    buscar: 'M17.5 11a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0zM16 16l4.5 4.5',
    enviar: 'M5 12h13M13 6l6 6-6 6',
    parar: 'M7 7h10v10H7z',
    flecha: 'M9 6l6 6-6 6',
    agrandar: 'M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7',
    achicar: 'M4 10h6V4M20 14h-6v6M10 10L3 3M14 14l7 7',
    atras: 'M15 6l-6 6 6 6',
    abrir: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    edificio: 'M4 21V5l8-2v18M12 8l8 2v11M3 21h18M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2',
    chispa: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
    dado: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM9 9h.01M15 15h.01M15 9h.01M9 15h.01',
    papelera: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    bajar: 'M12 4v11M7 10l5 5 5-5M5 20h14',
    enlace: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
    recargar: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
    flujo: 'M5 4h4v4H5zM15 16h4v4h-4zM9 6h3a3 3 0 0 1 3 3v7M12 10h0',
    medidor: 'M4 16a8 8 0 1 1 16 0M12 16l3.5-4.5M7 19h10',
    bandera: 'M5 21V4M5 4h12l-2.5 4L17 12H5',
    fijar: 'M9 3h6l-1 6 3 3v2H7v-2l3-3zM12 14v7',
    reloj: 'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0zM12 7v5l3 2',
    regla: 'M4 6h16M4 12h10M4 18h6M17 14l2 2 3-4',
    enchufe: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
    escudo: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6zM9 12l2 2 4-4',
    parte: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
    lapiz: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
    redactar: 'M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M17.6 3.6a2 2 0 0 1 2.8 2.8L12 14.8 8.5 15.5l.7-3.5z',
    chinche: 'M9 3h6l-1 6 3 3H7l3-3zM12 12v9',
    pin: 'M12 21s-6.5-5.8-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 15.2 12 21 12 21zM12 12.3a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
    candado: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
    llave: 'M8 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM11 11h10M18 11v3M15 11v2',
    ok: 'M5 12.5l4.5 4.5L19 7',
    bandeja: 'M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6H3v-6z',
    planilla: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 9h16M4 14h16M10 9v11',
    calendario: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4',
    tareas: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 12.5l3 3 5-6.5',
    campana: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4',
    mail: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3.5 7l8.5 6.5L20.5 7',
    alerta: 'M12 3l9.5 17h-19zM12 10v4.5M12 17.5v.01',
    camara: 'M4 7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3zM12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM16.5 7.5h.01',
    telefono: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2',
    clip: 'M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7.1',
    info: 'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0zM12 11v5.5M12 7.8v.01',
    pregunta: 'M9.3 9.3a2.8 2.8 0 1 1 4.1 2.5c-.9.5-1.4 1.1-1.4 2v.6M12 17.4v.01'
  };
  /* «hace 5 min»: acepta segundos epoch, milisegundos, un Date o una fecha ISO */
  App.hace = function (fecha) {
    var ms = fecha instanceof Date ? fecha.getTime() : typeof fecha === 'number' ? (fecha < 1e12 ? fecha * 1000 : fecha) : Date.parse(fecha);
    if (isNaN(ms)) return '';
    var s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return 'recién';
    if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min';
    if (s < 86400) return 'hace ' + Math.round(s / 3600) + ' h';
    return 'hace ' + Math.round(s / 86400) + ' d';
  };
  /* «1 entrega» / «3 entregas»: el número con la palabra en singular o plural (uno solo para toda la app) */
  App.plural = function (n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); };
  App.icono = function (n) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '16'); s.setAttribute('height', '16'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '1.7'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    if (!ICONOS[n]) console.warn('App.icono: no hay un ícono llamado «' + n + '»');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONOS[n] || ''); s.appendChild(p);
    return s;
  };
  /* logo: un edificio pixel con ventanas encendidas (16×16, sin suavizado) */
  App.logo = function () {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('class', 'logo'); s.setAttribute('shape-rendering', 'crispEdges');
    var r = function (x, y, w, h, c) { return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + c + '"/>'; }, v = '';
    v += r(2, 2, 9, 13, '#2a1f2e') + r(3, 3, 7, 12, '#e8a33d') + r(3, 3, 7, 1, '#f5c86a') + r(9, 3, 1, 12, '#c4822a');
    v += r(10, 6, 4, 9, '#2a1f2e') + r(11, 7, 2, 8, '#5d7da6') + r(11, 7, 2, 1, '#8eaed2');
    [[4, 5], [7, 5], [4, 8], [7, 8], [4, 11]].forEach(function (p) { v += r(p[0], p[1], 2, 2, '#fff3c4'); });
    v += r(7, 12, 2, 3, '#2a1f2e') + r(11, 9, 2, 1, '#fff3c4') + r(11, 12, 2, 1, '#fff3c4') + r(1, 15, 14, 1, '#2a1f2e');
    s.innerHTML = v; return s;
  };

  /* ---------------- avisos ---------------- */
  var tostadas = null;
  /* `accion` (opcional): {texto, fn} — un botón en la tostada, p. ej. «Deshacer» */
  /* los errores técnicos del servidor o de la red, dichos en criollo (los que ya están en criollo pasan igual) */
  function claro(texto) {
    var t = String(texto || '');
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(t)) return 'No hay conexión con la oficina. Fijate que esté abierta y probá de nuevo.';
    if (/^(pedido inválido|JSON no válido\.?|método no permitido)$/i.test(t) || /^«[^»]+» tiene que /.test(t)) return 'No se pudo hacer: algo no cuadró en el pedido. Probá de nuevo; si sigue, recargá la página.';
    if (/^pedido demasiado grande$/i.test(t)) return 'Es demasiado grande para mandarlo de una vez.';
    if (/^origen no permitido$/i.test(t)) return 'La oficina no acepta pedidos desde esta dirección.';
    if (/^error interno$|^Error 5\d\d$/i.test(t)) return 'Algo falló en la oficina. Probá de nuevo en un rato.';
    if (/^Error 4\d\d$/.test(t)) return 'No se pudo hacer. Probá de nuevo.';
    return t;
  }
  function cajaTostadas() { if (!tostadas) { tostadas = h('div.tostadas'); document.body.appendChild(tostadas); } return tostadas; }
  App.aviso = function (texto, error, accion) {
    cajaTostadas();
    if (error) texto = claro(texto);
    /* un error mientras se guarda (App.guardando): la tostada de «Guardando…» pasa a error, con «Reintentar» */
    if (error && guardandoAhora()) { aError(enCurso, texto); return; }
    /* `accion` puede ser una sola ({texto, fn}) o varias (una fila de opciones, como «¿Por qué?» al descartar) */
    var acciones = !accion ? [] : Array.isArray(accion) ? accion : [accion];
    var dura = error ? 6500 : acciones.length > 1 ? 9000 : accion ? 6000 : 3200;
    /* el mismo aviso otra vez (dos pedidos que fallan juntos, un botón tocado dos veces): no se apila, se queda más */
    var igual = !accion && Array.prototype.filter.call(tostadas.children, function (x) {
      return x.textContent === texto && x.classList.contains('error') === !!error;
    })[0];
    if (igual) { clearTimeout(igual._fin); igual._fin = setTimeout(function () { igual.remove(); }, dura); return; }
    var t = h('div.tostada' + (error ? '.error' : '') + (acciones.length > 1 ? '.opciones' : ''), h('span', texto),
      acciones.map(function (a) { return h('button.tostada-accion', { onclick: function () { t.remove(); a.fn(); } }, a.texto); }));
    tostadas.appendChild(t);
    t._fin = setTimeout(function () { t.remove(); }, dura);
  };
  /* Los menús guardan solos (no hay «Guardar»): cada cambio avisa abajo en dos tiempos. Apenas se toca algo sale
     «Guardando…» con la ruedita, y esa misma tostada pasa a «✓ <qué se guardó> · Deshacer» (App.guardado) o, si falla, a
     un error con «Reintentar» (App.fallo / App.aviso con error, o la promesa que falla). `hacer` es una función que
     devuelve la promesa entera: el pedido y lo que se hace al terminar, incluido App.guardado. «Reintentar» la vuelve a
     llamar. op.campo: el campo de texto que se guarda al salir de él; si es grande (textarea), además una línea chica
     debajo con «Guardando…» y «✓ Guardado». op.alFallar: para volver el control a como estaba si falla. */
  var enCurso = null, deshaciendo = false;
  function guardandoAhora() { return enCurso && enCurso.t.isConnected && enCurso.t.classList.contains('guardando'); }
  function lineaCampo(campo) {
    var sig = campo.nextElementSibling;
    if (sig && sig.classList.contains('bajo-campo')) return sig;
    var l = h('div.bajo-campo', { 'aria-live': 'polite' });
    campo.parentNode.insertBefore(l, campo.nextSibling);
    return l;
  }
  function ponerLinea(yo, estado) {
    // solo bajo los campos grandes (textarea): uno de una línea en una fila «título | control» no tiene lugar abajo
    if (!yo.op.campo || !yo.op.campo.parentNode || yo.op.campo.tagName !== 'TEXTAREA') return;
    var l = lineaCampo(yo.op.campo);
    clearTimeout(l._fin);
    l.className = 'bajo-campo ' + estado;
    if (estado === 'guardando') App.add(App.vaciar(l), h('span.giro'), h('span', 'Guardando…'));
    else if (estado === 'ok') { App.add(App.vaciar(l), App.icono('ok'), h('span', 'Guardado')); l._fin = setTimeout(function () { App.vaciar(l); l.className = 'bajo-campo'; }, 2500); }
    else App.add(App.vaciar(l), h('span', 'No se guardó'));
  }
  function aError(yo, texto) {
    var t = yo.t; yo.listo = true;
    clearTimeout(t._fin);
    t.className = 'tostada error';
    App.add(App.vaciar(t), h('span', texto), h('button.tostada-accion', { type: 'button', onclick: function () { t.remove(); App.guardando(yo.hacer, yo.op); } }, 'Reintentar'));
    t._fin = setTimeout(function () { t.remove(); }, 8000);
    ponerLinea(yo, 'error');
    if (yo.op.alFallar) { try { yo.op.alFallar(); } catch (e) {} }
  }
  App.guardando = function (hacer, op) {
    var caja = cajaTostadas();
    // otra «Guardando…» que todavía está abajo, o el «✓» del cambio anterior, dejan lugar a esta: abajo se ve un solo guardado
    if (guardandoAhora()) enCurso.t.remove();
    Array.prototype.forEach.call(caja.querySelectorAll('.tostada.de-guardado'), function (x) { x.remove(); });
    var t = h('div.tostada.guardando', { role: 'status' }, h('span.giro'), h('span', 'Guardando…'));
    caja.appendChild(t);
    var yo = { t: t, hacer: hacer, op: op || {}, listo: false, deshacer: deshaciendo };
    t._fin = setTimeout(function () { t.remove(); }, 30000);   // por si el pedido nunca vuelve
    enCurso = yo;
    ponerLinea(yo, 'guardando');
    var p;
    try { p = Promise.resolve(hacer()); } catch (e) { p = Promise.reject(e); }
    return p.then(function (r) {
      if (!yo.listo && yo.deshacer && enCurso === yo) App.guardado('Deshecho.');   // «Deshacer» de un guardado: que se vea que volvió
      else if (!yo.listo) { yo.listo = true; t.remove(); }   // terminó sin App.guardado (p. ej. un cambio silencioso)
      if (!t.classList.contains('error')) ponerLinea(yo, 'ok');
      if (enCurso === yo) enCurso = null;
      return r;
    }, function (e) {
      if (!yo.listo) aError(yo, claro((e && e.message) || String(e)));
      if (enCurso === yo) enCurso = null;
    });
  };
  /* «✓ Guardado» con «Deshacer». Si hay un «Guardando…» abajo, es esa misma tostada la que cambia */
  App.guardado = function (texto, deshacer) {
    texto = texto || 'Guardado.';
    if (!guardandoAhora()) { App.aviso(texto, false, deshacer ? { texto: 'Deshacer', fn: deshacer } : null); return; }
    var yo = enCurso, t = yo.t; yo.listo = true;
    clearTimeout(t._fin);
    t.className = 'tostada de-guardado';
    App.add(App.vaciar(t), App.icono('ok'), h('span', texto),
      deshacer ? h('button.tostada-accion', { type: 'button', onclick: function () {
        t.remove(); deshaciendo = true;
        try { deshacer(); } finally { deshaciendo = false; }
      } }, 'Deshacer') : null);
    t._fin = setTimeout(function () { t.remove(); }, deshacer ? 6000 : 3200);
  };
  App.fallo = function (e) { App.aviso((e && e.message) || String(e), true); };

  /* ---------------- hojas modales (apiladas; Esc cierra la de arriba) ---------------- */
  /* Atrás cierra la hoja de arriba, como en una app: cada hoja deja una entrada en el historial (misma ruta, con la marca
     `hoja`). Cerrarla con su ✕ saca esa entrada; si mientras tanto se navegó a otra ruta, la hoja se cierra sola. */
  var pila = [], nHojas = 0;
  function alVolverHistorial(e) {
    var marca = e.state && e.state.hoja;
    /* la hoja de esa entrada se queda, y vuelve a la pantalla de esa entrada (las de más arriba se sacan) */
    for (var i = pila.length - 1; i >= 0; i--) { if (pila[i].marca === marca) { if (pila[i].aPaso) pila[i].aPaso((e.state && e.state.n) || 0); break; } pila[i].cerrar(true); }
  }
  window.addEventListener('popstate', alVolverHistorial);
  window.addEventListener('hashchange', function () {
    for (var i = pila.length - 1; i >= 0; i--) if (pila[i].ruta !== location.hash) pila[i].cerrar(true);
  });
  /* Plataforma: en Windows los controles de las ventanas van a la derecha (como en Windows); en el resto, a la izquierda
     y redondos, como en macOS (apple.css). */
  document.documentElement.classList.add(/Win/.test(navigator.platform || navigator.userAgent) ? 'so-win' : 'so-mac');

  /* Hojas. En la compu, una ventana de macOS (o Windows) con su cerrar y los botones en el pie. En el celular, como en
     iOS, una sola barra arriba con tres lugares: [izquierda] título [derecha]. Ahí van los botones con rol del pie (que
     en el celular se esconden del pie):
       App.boton.cancelar(hj)   → izquierda («Cancelar»)
       App.boton.principal(btn) → derecha, en negrita (Guardar, Crear…)
       App.boton.principal(btn, {abajo: true}) → en el celular se queda en el pie: un botón lleno de ancho completo, al
         alcance del pulgar (formularios largos, donde arriba a la derecha se pierde)
       App.boton.listo(hj)      → derecha («Listo»: cierra)
     Sin ninguno va «Listo» a la derecha (`op.salida: 'cancelar'` pone «Cancelar» a la
     izquierda). No hay × ni agarradera: se cierra con esos botones o bajándola con el dedo.
     `hj.empujar({titulo})` abre una pantalla nueva dentro de la misma hoja con «‹ Anterior» a la izquierda, y se anota
     en el historial: el Atrás del sistema, el gesto desde el borde y «‹» hacen lo mismo. En la compu abre una hoja
     encima, como siempre. Devuelve lo mismo que una hoja ({cuerpo, pie, titulo, cerrar, empujar}). */
  var ROLES = '.hoja-cancelar, .hoja-principal, .hoja-listo';
  App.boton = {
    cancelar: function (hj, texto, accion) { return h('button.btn.hoja-cancelar', { type: 'button', onclick: accion || function () { hj.cerrar(); } }, texto || 'Cancelar'); },
    listo: function (hj, texto, accion) { return h('button.btn.primario.hoja-listo', { type: 'button', onclick: accion || function () { hj.cerrar(); } }, texto || 'Listo'); },
    /* como «listo», pero sin destacar (p. ej. «Cerrar» al lado de otras acciones en el pie de la compu) */
    cerrar: function (hj, texto) { return h('button.btn.hoja-listo', { type: 'button', onclick: function () { hj.cerrar(); } }, texto || 'Cerrar'); },
    principal: function (b, op) { if (b) { b.classList.add('hoja-principal'); if (op && op.abajo) b.classList.add('abajo'); } return b; }
  };
  /* una pantalla más dentro de `hj` si sabe (hoja del celular, Ajustes); si no, una hoja encima */
  App.empujar = function (hj, op) { return hj && hj.empujar ? hj.empujar(op) : App.hoja(op); };
  /* ¿el pie tiene algo además de los botones con rol? (texto, otros botones, campos) */
  function pieConOtraCosa(pie) {
    var w = document.createTreeWalker(pie, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: function (n) {
      if (n.nodeType === 3) return /\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      if ((n.matches(ROLES) && !n.matches('.abajo')) || n.classList.contains('oculto') || n.hidden || n.style.display === 'none') return NodeFilter.FILTER_REJECT;
      return n.matches('button, a, input, select, textarea, img') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    } });
    return !!w.nextNode();
  }
  function conRol(pie, sel) {
    if (!pie) return null;
    var xs = [].filter.call(pie.querySelectorAll(sel), function (b) { return !b.closest('.oculto') && !b.hidden && b.style.display !== 'none'; });
    return xs[xs.length - 1] || null;
  }
  var nPantallas = 0;

  App.hoja = function (op) {
    /* en el celular, la barra de iOS (las alertas no tienen barra) */
    var movil = !COMPU.matches && !(op.clase && /(^|\s|\.)alerta(\s|\.|$)/.test(op.clase));
    var cuerpo = h('div.hoja-cuerpo'), pie = h('div.hoja-pie');
    var tit = h('h2', op.titulo || ''), izq = h('div.hoja-izq'), der = h('div.hoja-der');
    /* la cruz va primero: en macOS queda a la izquierda (el CSS la pasa a la derecha en Windows). En el celular está
       escondida (los gestos la aprietan para cerrar limpio). */
    var cab = h('div.hoja-cab', izq, tit, der, h('button.btn.fantasma.icono.hoja-cerrar', { title: 'Cerrar', onclick: function () { pedirCerrar(); } }, App.icono('cerrar')));
    var caja = h('div.hoja' + (op.clase ? '.' + op.clase : '') + (movil ? '.hoja-ios' : ''), { style: { width: (op.ancho || 560) + 'px', height: op.alto || null } }, cab, cuerpo, op.sinPie ? null : pie);
    var velo = h('div.velo', caja);
    var ajuste = moverYAgrandar(caja, cab, op);
    velo.addEventListener('mousedown', function (e) { if (e.target === velo && !op.modal) cerrar(); });
    document.body.appendChild(velo);
    var marca = 'h' + (++nHojas);
    var obj = { el: caja, cuerpo: cuerpo, pie: pie, cab: cab, cerrar: function () { cerrar(); },
      titulo: function (t) { pantallas[0].titulo = t; tit.textContent = pantallas.length > 1 ? arriba().titulo : t; pintarBarra(); },
      restaurar: ajuste.restaurar, marca: marca, ruta: location.hash, empujar: empujar, aPaso: aPaso, pedirCerrar: pedirCerrar };
    caja._hoja = obj;
    try { history.pushState({ hoja: marca }, '', location.href); } catch (e) { obj.marca = null; }
    pila.push(obj);
    var cerrada = false, sucio = false, pendiente = null;
    var pantallas = [{ cuerpo: cuerpo, pie: op.sinPie ? null : pie, titulo: op.titulo || '', el: null }];
    var pilaEl = null;
    function arriba() { return pantallas[pantallas.length - 1]; }

    /* ---- la barra del celular: se arma de nuevo cada vez que cambia el pie de la pantalla de arriba ---- */
    function espejo(b, clase, txt) {
      var e = h('button.btn-barra' + (clase || ''), { type: 'button', onclick: function () { if (!b.disabled) b.click(); } }, txt || b.textContent.trim() || b.title || '');
      e.disabled = !!b.disabled;
      if (b.classList.contains('peligro')) e.classList.add('peligro');
      return e;
    }
    function pintarBarra() {
      if (!movil || cerrada) return;
      var p = arriba(), adentro = pantallas.length > 1;
      var principal = conRol(p.pie, '.hoja-principal:not(.abajo)'), cierre = conRol(p.pie, '.hoja-listo');
      /* la acción fija abajo (App.boton.principal(b, {abajo: true})): a la barra no va nada, ni «Listo» */
      var fija = conRol(p.pie, '.hoja-principal.abajo');
      caja.classList.toggle('pie-fijo', !!fija);
      /* la acción va a la derecha; un botón que solo cierra, a la derecha si está solo («Listo») o a la izquierda si hay
         acción («Cerrar», como «Cancelar»). En una pantalla de adentro, «‹» ya es la salida: ni Cancelar ni Listo. */
      var cancelar = adentro ? null : (conRol(p.pie, '.hoja-cancelar') || (principal || fija ? cierre : null));
      var derecha = principal || (adentro ? null : cierre);
      App.vaciar(izq); App.vaciar(der);
      if (adentro) izq.appendChild(h('button.btn-barra.hoja-atras', { type: 'button', title: 'Volver', onclick: function () { sacar(arriba()); } },
        App.icono('atras'), h('span', pantallas[pantallas.length - 2].titulo || 'Atrás')));
      else if (cancelar) izq.appendChild(espejo(cancelar, '', cancelar === cierre ? 'Cerrar' : ''));
      if (derecha) der.appendChild(espejo(derecha, '.fuerte', derecha === cierre ? 'Listo' : ''));
      else if (!fija && !cancelar && !(adentro && conRol(pantallas[0].pie, '.hoja-cancelar'))) {
        if (op.salida === 'cancelar' && !adentro) izq.appendChild(h('button.btn-barra', { type: 'button', onclick: function () { cerrar(); } }, 'Cancelar'));
        else der.appendChild(h('button.btn-barra.fuerte', { type: 'button', onclick: function () { cerrar(); } }, 'Listo'));
      }
      pantallas.forEach(function (s) {
        if (!s.pie) return;
        var solo = !pieConOtraCosa(s.pie);
        if (s.pie.classList.contains('solo-roles') !== solo) s.pie.classList.toggle('solo-roles', solo);
      });
    }
    function observar(s) {
      if (!movil || !s.pie || !window.MutationObserver) return;
      s.obs = new MutationObserver(function () { pintarBarra(); });
      s.obs.observe(s.pie, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'class', 'style', 'hidden'] });
    }
    if (movil) {
      observar(pantallas[0]);
      pintarBarra();
      /* lo que se escribe en un formulario no se pierde por bajarla sin querer */
      caja.addEventListener('input', function (e) { if (!e.target.closest('input[type=search]')) sucio = true; });
    }

    /* ---- pantallas de adentro (solo en el celular) ---- */
    function envolver() {
      var raiz = h('div.hoja-pantalla');
      pilaEl = h('div.hoja-pila', raiz);
      caja.insertBefore(pilaEl, cuerpo);
      raiz.appendChild(cuerpo);
      if (!op.sinPie) raiz.appendChild(pie);
      pantallas[0].el = raiz;
    }
    function empujar(o) {
      o = o || {};
      if (!movil || cerrada) return App.hoja(o);
      if (!pilaEl) envolver();
      var c = h('div.hoja-cuerpo.empujada' + (o.claseCuerpo ? '.' + o.claseCuerpo : '')), pi = h('div.hoja-pie');
      var el = h('div.hoja-pantalla.entra', c, pi);
      el.addEventListener('animationend', function () { el.classList.remove('entra'); });
      var s = { cuerpo: c, pie: pi, titulo: o.titulo || '', el: el, alCerrar: o.alCerrar, id: ++nPantallas };
      arriba().el.classList.add('debajo');
      pilaEl.appendChild(el);
      pantallas.push(s);
      tit.textContent = s.titulo;
      observar(s);
      var st = { hoja: obj.marca, pant: s.id, n: pantallas.length - 1 };
      if (obj.marca) try {
        /* si recién se sacó una pantalla y su entrada todavía no se borró, esta la reemplaza */
        if (pendiente && history.state && history.state.pant === pendiente) history.replaceState(st, '', location.href);
        else history.pushState(st, '', location.href);
      } catch (e) { /* sin historial */ }
      pendiente = null;
      pintarBarra();
      return { el: el, cuerpo: c, pie: pi, enVentana: !!o.enVentana, empujada: true, empujar: empujar,
        titulo: function (t) { s.titulo = t; if (arriba() === s) tit.textContent = t; pintarBarra(); },
        cerrar: function () { sacar(s); } };
    }
    /* saca la pantalla `s` (y las que tenga encima). `porHistorial`: ya lo hizo el Atrás (no hay entrada que borrar) */
    function sacar(s, porHistorial) {
      var i = pantallas.indexOf(s);
      if (i < 1 || cerrada) return;
      var tope = arriba();
      while (pantallas.length > i) {
        var t = pantallas.pop();
        if (t.obs) t.obs.disconnect();
        /* con el dedo ya se fue de costado; con el botón se va animada */
        if (t === tope && !t.el.style.transform && !porHistorial && suaveHoja()) { t.el.classList.add('sale'); setTimeout(function (x) { return function () { x.remove(); }; }(t.el), 230); }
        else t.el.remove();
        if (t.alCerrar) t.alCerrar();
      }
      arriba().el.classList.remove('debajo');
      tit.textContent = arriba().titulo;
      pintarBarra();
      if (!porHistorial && obj.marca) {
        var objetivo = pantallas.length - 1;
        pendiente = tope.id;
        setTimeout(function () {
          var st = history.state;
          if (pendiente === tope.id && st && st.hoja === obj.marca && st.pant === tope.id && st.n > objetivo) history.go(objetivo - st.n);
          if (pendiente === tope.id) pendiente = null;
        }, 0);
      }
    }
    function aPaso(n) { while (!cerrada && pantallas.length - 1 > n) sacar(arriba(), true); }
    /* bajarla con el dedo: si hay algo escrito en un formulario, pregunta antes */
    function pedirCerrar() {
      var formulario = pantallas.some(function (s) { return s.pie && conRol(s.pie, '.hoja-cancelar'); });
      if (movil && sucio && formulario && App.confirmar) {
        App.confirmar('¿Descartar los cambios?', 'Lo que escribiste en «' + (pantallas[0].titulo || 'esta hoja') + '» se pierde.', 'Descartar', true).then(function (si) { if (si) cerrar(); });
        return;
      }
      cerrar();
    }

    /* porHistorial: la cerró Atrás o un cambio de ruta (su entrada ya no está arriba: no hay que sacarla) */
    function cerrar(porHistorial) {
      if (cerrada) return; cerrada = true;
      pendiente = null;   // si recién se sacó una pantalla, se borran todas sus entradas juntas (abajo)
      velo.remove();
      pila.splice(pila.indexOf(obj), 1);
      pantallas.slice(1).reverse().forEach(function (s) { if (s.obs) s.obs.disconnect(); if (s.alCerrar) s.alCerrar(); });
      if (pantallas[0].obs) pantallas[0].obs.disconnect();
      /* si nadie navegó justo después (al cerrar se suele abrir otra cosa), se sacan sus entradas del historial (la de la
         hoja y las de sus pantallas de adentro) */
      if (porHistorial !== true && obj.marca) setTimeout(function () { var st = history.state; if (st && st.hoja === obj.marca) history.go(-((st.n || 0) + 1)); }, 0);
      if (op.alCerrar) op.alCerrar();
    }
    /* el primer campo para escribir (no una hora ni un buscador de una lista larga, que se llevarían la vista hacia abajo) */
    if (!App.tactil()) setTimeout(function () { var f = caja.querySelector('[autofocus]') || caja.querySelector('input:not([type=time]):not([type=search]):not([type=checkbox]):not([type=radio]):not([type=range]),textarea,select'); if (f) f.focus({ preventScroll: true }); }, 30);
    return obj;
  };
  function suaveHoja() { return !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  App.hojaAbierta = function () { return pila.length > 0; };
  /* pantalla táctil sin mouse (el celular): ahí Enter no manda y las hojas no enfocan solas */
  App.tactil = function () { return !!App.movil || (window.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches); };
  /* EL criterio de «celular» para la forma de las piezas: la pantalla mide 720 px o menos. Es el mismo corte que el CSS
     (@media (max-width: 720px)), así lo que decide el JS y lo que pinta el CSS nunca se contradicen. Para la forma (dónde
     va «‹ Volver», cuántos botones entran en un pie, menú o hoja de acciones) se usa SIEMPRE este. App.movil dice otra
     cosa (la app instalada en el teléfono: sin oficina pixel, otras pestañas) y App.tactil(), cómo se escribe (Enter). */
  var ANGOSTO = window.matchMedia ? window.matchMedia('(max-width: 720px)') : { matches: false };
  App.angosto = function () { return !!ANGOSTO.matches; };

  /* Hojas que se mueven (arrastrando la barra) y cambian de tamaño (desde los bordes y las esquinas). Sólo en la compu:
     en el celular son paneles que suben desde abajo. Al tocarla por primera vez la hoja deja de estar centrada y pasa a
     una posición fija (.suelta). Doble clic en la barra la devuelve a su tamaño y lugar de siempre.
     El tamaño se recuerda por tipo de hoja: `op.clave` o, si no hay, su ancho y alto pedidos (las que tienen alto fijo
     recuerdan el alto; las que crecen con su contenido, sólo el ancho). Lo de adentro se acomoda solo al ancho con
     container queries (container «hoja» en estilo.css). */
  var COMPU = window.matchMedia ? window.matchMedia('(min-width: 721px)') : { matches: true };
  var HOJA_MIN_W = 300, HOJA_MIN_H = 180, HOJA_ASOMA = 80;   // ASOMA: lo que queda siempre a la vista al sacarla del borde
  var BORDES = ['n', 's', 'e', 'o', 'ne', 'no', 'se', 'so'];
  function tamHoja(clave) { try { return JSON.parse(localStorage.getItem('oficina.hoja.' + clave) || 'null'); } catch (e) { return null; } }
  function guardarTamHoja(clave, t) { try { if (t) localStorage.setItem('oficina.hoja.' + clave, JSON.stringify(t)); else localStorage.removeItem('oficina.hoja.' + clave); } catch (e) {} }
  function entre(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function moverYAgrandar(caja, cab, op) {
    var clave = op.clave || ((op.ancho || 560) + 'x' + (op.alto || 'auto'));
    var anchoBase = (op.ancho || 560) + 'px', altoBase = op.alto || '';
    var guardado = COMPU.matches ? tamHoja(clave) : null;
    if (guardado && guardado.w) caja.style.width = guardado.w + 'px';
    if (guardado && guardado.h && op.alto) caja.style.height = guardado.h + 'px';
    BORDES.forEach(function (d) { caja.appendChild(h('div.hoja-borde', { 'data-dir': d })); });

    function poner(x, y, w, alto) {
      caja.style.left = Math.round(x) + 'px'; caja.style.top = Math.round(y) + 'px';
      caja.style.width = Math.round(w) + 'px'; caja.style.height = Math.round(alto) + 'px';
    }
    function soltar() {
      if (caja.classList.contains('suelta')) return;
      var r = caja.getBoundingClientRect();
      caja.classList.add('suelta');
      poner(r.left, r.top, r.width, r.height);
    }
    function restaurar() {
      caja.classList.remove('suelta');
      caja.style.left = ''; caja.style.top = '';
      caja.style.width = anchoBase; caja.style.height = altoBase;
      guardarTamHoja(clave, null);
    }
    /* si la ventana de la app se achica, la hoja suelta vuelve a entrar */
    function encajar() {
      if (!caja.isConnected) { window.removeEventListener('resize', encajar); COMPU.removeEventListener && COMPU.removeEventListener('change', alCambiar); return; }
      if (!caja.classList.contains('suelta')) return;
      var r = caja.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
      var w = Math.min(r.width, vw), alto = Math.min(r.height, vh);
      poner(entre(r.left, HOJA_ASOMA - w, vw - HOJA_ASOMA), entre(r.top, 0, vh - cab.offsetHeight), w, alto);
    }
    function alCambiar() { if (!COMPU.matches && caja.classList.contains('suelta')) { caja.classList.remove('suelta'); caja.style.left = ''; caja.style.top = ''; } }
    window.addEventListener('resize', encajar);
    if (COMPU.addEventListener) COMPU.addEventListener('change', alCambiar);

    /* un arrastre: `paso(dx, dy, r0)` en cada movimiento, `fin()` al soltar */
    function arrastrar(e, cursor, paso, fin) {
      if (e.button !== 0 || !COMPU.matches) return;
      e.preventDefault();
      soltar();
      var x0 = e.clientX, y0 = e.clientY, r0 = caja.getBoundingClientRect(), el = e.currentTarget;
      el.setPointerCapture && el.setPointerCapture(e.pointerId);
      document.body.classList.add('arrastrando-hoja'); document.body.style.cursor = cursor;
      function mover(ev) { paso(ev.clientX - x0, ev.clientY - y0, r0); }
      function soltarle() {
        el.removeEventListener('pointermove', mover); el.removeEventListener('pointerup', soltarle); el.removeEventListener('pointercancel', soltarle);
        document.body.classList.remove('arrastrando-hoja'); document.body.style.cursor = '';
        if (fin) fin();
      }
      el.addEventListener('pointermove', mover); el.addEventListener('pointerup', soltarle); el.addEventListener('pointercancel', soltarle);
    }
    cab.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button, a, input, select, textarea')) return;
      arrastrar(e, 'grabbing', function (dx, dy, r0) {
        var vw = window.innerWidth, vh = window.innerHeight;
        poner(entre(r0.left + dx, HOJA_ASOMA - r0.width, vw - HOJA_ASOMA), entre(r0.top + dy, 0, vh - cab.offsetHeight), r0.width, r0.height);
      });
    });
    cab.addEventListener('dblclick', function (e) { if (!e.target.closest('button, a, input, select, textarea') && COMPU.matches) restaurar(); });
    Array.prototype.forEach.call(caja.querySelectorAll(':scope > .hoja-borde'), function (b) {
      var d = b.getAttribute('data-dir');
      b.addEventListener('pointerdown', function (e) {
        arrastrar(e, getComputedStyle(b).cursor, function (dx, dy, r0) {
          var vw = window.innerWidth, vh = window.innerHeight;
          var l = r0.left, r = r0.right, t = r0.top, bo = r0.bottom;
          if (d.indexOf('o') >= 0) l = entre(r0.left + dx, 0, r - HOJA_MIN_W);
          if (d.indexOf('e') >= 0) r = entre(r0.right + dx, l + HOJA_MIN_W, vw);
          if (d.indexOf('n') >= 0) t = entre(r0.top + dy, 0, bo - HOJA_MIN_H);
          if (d.indexOf('s') >= 0) bo = entre(r0.bottom + dy, t + HOJA_MIN_H, vh);
          poner(l, t, r - l, bo - t);
        }, function () {
          var r = caja.getBoundingClientRect();
          guardarTamHoja(clave, { w: Math.round(r.width), h: op.alto ? Math.round(r.height) : null });
        });
      });
    });
    return { restaurar: restaurar };
  }
  /* Para ver un archivo: al costado de la charla si hay una abierta (compu, sin otra hoja encima); si no, en una hoja */
  App.visor = function (op) {
    var v = !pila.length && App.Agente && App.Agente.abrirVisor ? App.Agente.abrirVisor(op) : null;
    return v || App.hoja(op);
  };
  /* ---------------- PIEZA: volver (un solo constructor) ----------------
     App.volver(texto, accion, op?) → button.volver «‹ texto». La forma la pone el CSS según el ancho: en la compu, una
     línea chica y gris arriba de la cabecera; en el celular, la barra de navegación de iOS («‹ Lista» en azul, 44 de
     alto). op: {titulo?: para el title y los lectores («Volver a …»), clase?}. */
  App.volver = function (texto, accion, op) {
    op = op || {};
    var t = op.titulo || ('Volver a ' + texto);
    return h('button.volver' + (op.clase ? '.' + op.clase : ''), { type: 'button', title: t, 'aria-label': t, onclick: accion }, App.icono('atras'), h('span.volver-txt', texto));
  };

  /* ---------------- PIEZA: «⋯» (lo demás) ----------------
     App.botonMas(items, op?) → el botón «⋯» que abre App.menu con lo que no entra a la vista. `items`: lista de ítems de
     App.menu o una función que la devuelve (se arma al tocar: sirve para lo que llega después, async). op: {nota?: texto
     o función → renglón chico al pie del menú («Paso de un flujo · costó ≈ US$ 1,08»), titulo?: el title del botón,
     clase?}. Los ítems con `soloAngosto: true` aparecen solo en el celular (lo que allá no entra en el pie). */
  function resolver(x) { return typeof x === 'function' ? x() : x; }
  App.botonMas = function (items, op) {
    op = op || {};
    var b = h('button.btn.fantasma.icono.boton-mas' + (op.clase ? '.' + op.clase : ''), { type: 'button', title: op.titulo || 'Más opciones', 'aria-haspopup': 'menu',
      onclick: function (ev) {
        ev.stopPropagation();
        var lista = (resolver(items) || []).filter(Boolean), nota = resolver(op.nota);
        if (nota) lista = lista.concat([{ pie: nota }]);
        if (lista.length) App.menu(b, lista);
      } }, App.icono('puntos'));
    return b;
  };

  /* ---------------- PIEZA: cabecera de panel ----------------
     App.cabPanel(op) → div.der-cab.cab-panel. Compu: «‹ Volver» en su línea chica arriba; abajo la marca de 40, el título
     (17, entero, hasta dos renglones), UNA línea de bajada con la insignia de estado y, a la derecha, las acciones, «⋯» y
     la ×. Celular: arriba la barra («‹ Volver» a la izquierda, «⋯» a la derecha), el título abajo en su propia línea
     (22, hasta dos renglones) y la bajada debajo, con la cara chica y la insignia a la derecha.
     op: {titulo, sub?: texto o nodo (quién · hace cuánto), estado?: insignia (App.estado), icono?: nombre de ícono, un
          agente ({id, avatar}) o un nodo, volver?: {texto, accion, titulo?}, mas?: ítems de App.menu (o función),
          notaMas?: texto (o función) al pie del «⋯», acciones?: [botones] (pocos: el «+ Nuevo» de una lista), cerrar?,
          sinVolver?: bool (primer nivel, como la cabecera de una lista: sin «‹ Volver» ni ×), clase?}
     Sin `volver`, en el celular vuelve a la lista de la sección si la hay (App.Nav.listaPadre). Devuelve el nodo con
     .ponerEstado(insignia) y .ponerSub(texto|nodo) para cuando el estado llega después. */
  App.cabPanel = function (op) {
    var marca = null;
    if (op.icono && op.icono.nodeType) marca = op.icono;
    else if (op.icono && typeof op.icono === 'object') marca = App.retratoImg(op.icono, 'retrato', 96);
    else if (op.icono) marca = h('div.der-ico', App.icono(op.icono));
    if (marca) marca.classList.add('cab-marca');
    var volver = op.volver && !op.sinVolver ? App.volver(op.volver.texto, op.volver.accion, { titulo: op.volver.titulo }) : null;
    if (!volver && !op.sinVolver && App.angosto() && App.Nav && App.Nav.listaPadre) {
      var padre = App.Nav.listaPadre();
      if (padre) volver = App.volver(padre, op.cerrar || App.cerrarVentana);
    }
    var subTxt = h('span.cab-sub-txt'), estado = h('span.cab-estado');
    function ponerSub(s) { App.add(App.vaciar(subTxt), s || null); subTxt.hidden = !s; }
    function ponerEstado(n) { App.add(App.vaciar(estado), n || null); estado.hidden = !n; }
    ponerSub(op.sub); ponerEstado(op.estado);
    var cab = h('div.der-cab.cab-panel' + (volver ? '.con-volver' : '') + (op.clase ? '.' + op.clase : ''),
      volver,
      marca,
      h('div.der-tit', h('h2.cab-tit', { title: op.titulo }, op.titulo || ''), h('div.sub.cab-sub', subTxt, estado)),
      h('div.cab-der',
        op.acciones && op.acciones.length ? h('div.der-acciones', op.acciones) : null,
        op.mas ? App.botonMas(op.mas, { nota: op.notaMas }) : null,
        /* en el celular, con «‹» no va además la cruz (como en iOS); sigue en el DOM para quien la apriete */
        op.sinVolver ? null : h('button.btn.fantasma.icono.cerrar-panel' + (volver ? '.con-atras' : ''), { title: 'Cerrar', onclick: op.cerrar || App.cerrarVentana }, App.icono('cerrar'))));
    cab.ponerSub = ponerSub; cab.ponerEstado = ponerEstado;
    return cab;
  };
  /* Una pantalla de adentro de un panel que no tiene ruta propia (Actividad dentro de la Bandeja): se anota en el historial
     con la misma ruta, así el Atrás del sistema y el gesto vuelven con su «‹» en lugar de salir de la sección (o de la
     app). `App.subvista(volver)` al entrar; el «‹» llama a `App.salirSubvista(volver)`. */
  var subvista = null, nSub = 0;
  App.subvista = function (volver) {
    subvista = { id: 'sv' + (++nSub), volver: volver, ruta: location.hash };
    try { history.pushState({ subvista: subvista.id }, '', location.href); } catch (e) { subvista = null; }
  };
  App.salirSubvista = function (volver) {
    if (subvista && history.state && history.state.subvista === subvista.id) { history.back(); return; }   // vuelve el popstate
    subvista = null;
    volver();
  };
  window.addEventListener('popstate', function (e) {
    if (!subvista || (e.state && e.state.subvista === subvista.id)) return;
    var s = subvista; subvista = null;
    if (location.hash === s.ruta) s.volver();
  });
  /* si se fue a otra sección, la entrada que quedó ya no vuelve a nada */
  window.addEventListener('hashchange', function () { if (subvista && location.hash !== subvista.ruta) subvista = null; });
  /* Accesibilidad sin tocar cada módulo: las filas que se tocan (divs con onclick) se pueden enfocar con Tab y abrir con
     Enter o Espacio, y los botones que son solo un ícono toman su `title` como nombre para los lectores de pantalla. */
  var CLICABLES = '.fila.tocable';
  function accesible(raiz) {
    if (!raiz.querySelectorAll) return;
    var els = [raiz].concat([].slice.call(raiz.querySelectorAll(CLICABLES + ', button[title]')));
    els.forEach(function (el) {
      if (!el.matches) return;
      if (el.matches('button[title]') && !el.getAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', el.title);
      else if (el.matches(CLICABLES) && el.tagName !== 'BUTTON' && !el.hasAttribute('tabindex')) { el.setAttribute('tabindex', '0'); el.setAttribute('role', 'button'); }
    });
  }
  if (window.MutationObserver) {
    new MutationObserver(function (ms) { ms.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) accesible(n); }); }); })
      .observe(document.documentElement, { childList: true, subtree: true });
  }
  document.addEventListener('keydown', function (e) {
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches || !e.target.matches(CLICABLES) || e.target.tagName === 'BUTTON') return;
    e.preventDefault(); e.target.click();
  });
  /* Cmd/Ctrl+Enter en un campo de texto largo = apretar el botón principal del formulario (el de la hoja, o el más
     cercano si el campo está suelto). Los campos que ya manejan la tecla (chats, Creador, notas de revisión) la
     frenan antes con preventDefault y no llegan acá. */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.defaultPrevented || e.isComposing) return;
    var t = e.target;
    if (!t || t.tagName !== 'TEXTAREA' || t.readOnly || t.disabled) return;
    var activo = function (cont) {
      var bs = cont.querySelectorAll('.btn.primario');
      for (var i = bs.length - 1; i >= 0; i--) if (!bs[i].disabled && bs[i].offsetParent !== null) return bs[i];
      return null;
    };
    var boton = null, hoja = t.closest('.hoja');
    if (hoja) boton = activo(hoja.querySelector('.hoja-pie') || hoja) || activo(hoja);
    else for (var n = t.parentElement, d = 0; n && n !== document.body && d < 4 && !boton; n = n.parentElement, d++) boton = activo(n);
    if (!boton) return;
    e.preventDefault(); boton.click();
  });

  /* PIEZA: estado vacío. App.vacio(icono, titulo, texto?, botones?) → div.nav-vacio: el ícono, una frase (y una línea
     que dice qué va a aparecer acá) y, si hace falta, un botón (o dos). Cuando no queda nada pendiente: «Todo al día». */
  App.vacio = function (icono, titulo, texto, botones) {
    return h('div.nav-vacio', icono ? App.icono(icono) : null, titulo ? h('b', titulo) : null, texto ? h('p', texto) : null,
      botones ? h('div.acciones.vacio-acciones', botones) : null);
  };
  /* PIEZA: caja agrupada (Ajustes). App.grupoForm y App.ajuste rinden la MISMA fila (.gf-fila: etiqueta a la izquierda,
     control a la derecha, 44 de alto, separador fino) dentro de la misma caja (.grupo-form).
     App.ajuste(titulo, ayuda?, control) → una fila suelta con su ayuda debajo del título; las filas seguidas se ven como
     una sola caja (el CSS redondea la primera y la última). */
  App.ajuste = function (titulo, ayuda, control) {
    return h('div.ajuste.gf-fila', h('div.gf-etq.ajuste-etq', h('div.ajuste-tit', titulo), ayuda ? h('div.ajuste-ayuda', ayuda) : null), h('div.gf-ctl.ajuste-control', control));
  };
  /* App.grupoForm(filas, nota?) → la caja con una fila por dato. `filas`: [[etiqueta, control, op?], …] (la etiqueta puede
     ser un nodo: título + ayuda); `nota`: la ayuda, debajo de la caja (.ayuda).
     op (opcional, para los formularios): {ayuda?: texto entre la etiqueta y el control, opcional?: bool (« (opcional)»
     tenue al lado de la etiqueta), ancho?: bool (la etiqueta arriba y el control abajo, a lo ancho: un texto largo, chips,
     un deslizador), clase?: para encontrar la fila (mostrarla u ocultarla)} */
  App.grupoForm = function (filas, nota) {
    return h('div.grupo-form-caja',
      h('div.grupo-form', filas.map(function (f) {
        var o = f[2] || {}, etq = f[0];
        if (o.ayuda || o.opcional) etq = [h('span.gf-tit', f[0], o.opcional ? h('span.opcional', ' (opcional)') : null), o.ayuda ? h('div.ayuda.antes', o.ayuda) : null];
        return h('div.gf-fila' + (o.ancho ? '.ancha' : '') + (o.clase ? '.' + o.clase : ''), h('div.gf-etq', etq), h('div.gf-ctl', f[1]));
      })),
      nota ? h('div.grupo-form-nota.ayuda', nota) : null);
  };
  /* Cargando con palabras: qué se está trayendo, no un giro suelto */
  /* Recargar la página con lo nuevo sí o sí (después de una actualización): el service worker (sw.js) abre la página con
     la copia guardada si la red tarda, así que antes se le avisa que esta vez espere a la red. */
  App.recargarFresca = function () {
    var sw = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (sw) { try { sw.postMessage('fresca'); } catch (e) { /* sin service worker: recarga normal */ } }
    setTimeout(function () { location.reload(); }, sw ? 60 : 0);
  };
  /* «Actualizando…»: una pastilla chica abajo, mientras lo que se ve es la copia guardada y todavía no llegó lo nuevo.
     App.actualizando.empezar(clave, ts?) / terminar(clave). Sale recién a los 400 ms (si llega antes, ni se ve) y dice de
     cuándo es lo que se ve si tiene más de 2 minutos. Sin conexión no se queda girando: a los 15 s se va sola. */
  App.actualizando = (function () {
    var activos = {}, el = null, reloj = null;
    function pintar() {
      var ks = Object.keys(activos);
      if (!ks.length) { clearTimeout(reloj); reloj = null; if (el) el.classList.remove('ver'); return; }
      if (reloj || (el && el.classList.contains('ver'))) { if (el) texto(); return; }
      reloj = setTimeout(function () {
        reloj = null;
        if (!Object.keys(activos).length) return;
        if (!el) { el = h('div.actualizando', { role: 'status' }); document.body.appendChild(el); }
        texto(); el.classList.add('ver');
      }, 400);
    }
    function texto() {
      var ts = Object.keys(activos).map(function (k) { return activos[k].ts; }).filter(Boolean);
      var mas = ts.length ? Math.min.apply(null, ts) : 0;
      App.vaciar(el).appendChild(h('span.giro'));
      el.appendChild(h('span', mas && Date.now() - mas > 120000 ? 'Lo de ' + App.hace(mas) + ' · actualizando…' : 'Actualizando…'));
    }
    return {
      empezar: function (k, ts) {
        if (ts && Date.now() - ts < 30000) return;   // lo guardado es de recién (la precarga): no hace falta avisar
        if (activos[k]) clearTimeout(activos[k].limite);
        activos[k] = { ts: ts || 0, limite: setTimeout(function () { App.actualizando.terminar(k); }, 15000) };
        pintar();
      },
      terminar: function (k) { if (!activos[k]) return; clearTimeout(activos[k].limite); delete activos[k]; pintar(); }
    };
  })();
  App.cargando = function (texto) { return h('div.vacio.cargando', h('span.giro'), texto ? h('span', texto) : null); };
  /* Mientras llega una lista: filas grises que titilan con la forma de las de verdad (cara, título y bajada), en vez de un
     giro con texto. `n` filas (5); `texto` queda para los lectores de pantalla. Las clases son las del esqueleto de
     arranque (estilo.css, «esqueleto»). */
  App.esqueleto = function (n, texto) {
    var filas = [];
    for (var i = 0; i < (n || 5); i++) {
      filas.push(h('div.arr-fila', h('span.esq.arr-cara'), h('span.arr-txt', h('span.esq.arr-l1' + (i % 2 ? '.c' : '')), h('span.esq.arr-l2' + (i % 3 === 2 ? '.c' : '')))));
    }
    return h('div.esq-lista', { role: 'status', 'aria-label': texto || 'Cargando…' }, filas);
  };
  /* Lo último que se trajo de cada lista o pantalla, para no volver a «cargando» cada vez que se entra: se pinta lo
     guardado al instante, se pide de nuevo y se repinta solo si cambió. `poner` devuelve si cambió (o si no había nada). */
  App.recordar = (function () {
    var m = {};
    return {
      ver: function (k) { return m[k] ? m[k].d : undefined; },
      poner: function (k, d) { var js = JSON.stringify(d), cambio = !m[k] || m[k].js !== js; m[k] = { d: d, js: js }; return cambio; }
    };
  })();

  /* días del mes de una tarea que se repite por mes, y sus meses si no son todos: «el 1 y 15 de cada mes»,
     «el 1, cada 3 meses (ene, abr, jul y oct)», «el 10 de mar y sep» */
  var MESES_CORTO = ['', 'ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function ordenados(l) { return (l || []).map(Number).sort(function (a, b) { return a - b; }); }
  function yLista(l) { return l.length === 1 ? String(l[0]) : l.slice(0, -1).join(', ') + ' y ' + l[l.length - 1]; }
  App.MESES_CORTO = MESES_CORTO;
  /* ¿son cuatro meses separados por tres (trimestral)? */
  App.esTrimestral = function (meses) {
    var m = ordenados(meses);
    return m.length === 4 && m[1] - m[0] === 3 && m[2] - m[1] === 3 && m[3] - m[2] === 3;
  };
  /* tareas que esperan algo: «cada 1 hora», «cada 30 min»; «31/12» */
  App.textoCada = function (min) {
    min = Number(min) || 60;
    if (min < 60 || min % 60) return 'cada ' + min + ' min';
    var hs = min / 60;
    return hs === 24 ? 'una vez por día' : 'cada ' + hs + (hs === 1 ? ' hora' : ' horas');
  };
  /* tareas que corren por horas: «cada 2 horas, de 08:00 a 22:00», «cada 1 hora, todo el día» (sin los días) */
  App.textoPorHoras = function (t) {
    var n = Number(t.cadaHoras) || 1;
    var cada = 'cada ' + n + (n === 1 ? ' hora' : ' horas');
    if (t.horaFin) return cada + ', de ' + App.hora(t.hora) + ' a ' + App.hora(t.horaFin);
    return t.hora && t.hora !== '00:00' ? cada + ', desde las ' + App.hora(t.hora) : cada + ', todo el día';
  };
  /* las horas del día en que corre una tarea por horas (como el backend: desde `hora`, cada tantas, hasta `horaFin` incluida) */
  App.horasPorHoras = function (hora, cadaHoras, horaFin) {
    var m = /^(\d\d):(\d\d)$/.exec(hora || ''), f = /^(\d\d):(\d\d)$/.exec(horaFin || '');
    if (!m || !cadaHoras) return [];
    var tope = f ? +f[1] * 60 + +f[2] : 24 * 60 - 1, out = [];
    for (var x = +m[1] * 60 + +m[2]; x <= tope; x += cadaHoras * 60) out.push(('0' + Math.floor(x / 60)).slice(-2) + ':' + ('0' + (x % 60)).slice(-2));
    return out;
  };
  App.textoDiaCorto = function (aaaammdd) {
    var p = String(aaaammdd || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] : String(aaaammdd || '');
  };
  /* hasta cuándo espera, para pegar al final: « · hasta el 31/12»; si se repite y no tiene fecha, nada */
  App.textoFinEspera = function (e) { return e && e.hasta ? ' · hasta el ' + App.textoDiaCorto(e.hasta) : ''; };
  /* las que se repiten: «pasó 3 veces, la última el 12/03»; las demás, nada */
  App.textoVeces = function (e) {
    if (!e || !e.repite || !e.veces) return '';
    return e.veces === 1 ? 'pasó 1 vez' : 'pasó ' + e.veces + ' veces' + (e.ultimaVez ? ', la última ' + App.hace(e.ultimaVez) : '');
  };
  /* quién vigila una tarea que espera, en palabras */
  App.textoVigia = function (vigila, cada, agente) {
    return vigila === 'secretaria' ? 'la secretaría, en sus revisiones'
      : (agente ? agente : 'el agente de la tarea') + ', ' + App.textoCada(cada);
  };
  App.textoDiasMes = function (l, meses) {
    l = ordenados(l);
    if (!l.length) return '';
    var dias = 'el ' + yLista(l);
    var m = ordenados(meses);
    if (!m.length || m.length === 12) return dias + ' de cada mes';
    var nombres = yLista(m.map(function (x) { return MESES_CORTO[x]; }));
    return App.esTrimestral(m) ? dias + ', cada 3 meses (' + nombres + ')' : dias + ' de ' + nombres;
  };

  /* Opciones a la vista (en vez de <select> o de una hoja para elegir).
     op: {opciones: [{valor, titulo, sub?, icono?, retrato?: agente, color?}], valor, alCambiar(valor), forma: 'chips'|'lista',
          multiple?: bool (valor = array), etiqueta?: texto para lectores}. Devuelve el elemento con .valor() y .poner(v).
     forma 'deslizador': las opciones van en orden (de menos a más) sobre una barra; las marcadas `aparte: true` (p. ej.
     «El de Claude Code») no son un punto de la escala y van como chip al lado.
     forma 'interruptor': para dos opciones, una pastilla que se prende o apaga (como en el celular). La primera opción es
     «prendido» y la segunda «apagado»; al lado se lee el nombre de la elegida (con `sinTexto`, solo la pastilla).
     forma 'segmento': pocas opciones cortas pegadas en una barra (una sola elegida), p. ej. «No · Leer · Actuar». */
  App.elegir = function (op) {
    if (op.forma === 'deslizador') return deslizador(op);
    if (op.forma === 'interruptor') return interruptor(op);
    if (op.forma === 'segmento') return segmento(op);
    var forma = op.forma || (op.opciones.some(function (o) { return o.sub; }) ? 'lista' : 'chips');
    var valor = op.multiple ? (op.valor || []).slice() : op.valor;
    var es = function (v) { return op.multiple ? valor.indexOf(v) >= 0 : valor === v; };
    var bs = op.opciones.map(function (o) {
      var marca = o.retrato ? App.retratoImg(o.retrato, 'retrato-mini', 48) : o.color ? h('span.punto', { style: { background: o.color } }) : o.icono ? App.icono(o.icono) : null;
      var b = forma === 'lista'
        ? h('button.opcion-ui', { type: 'button' }, marca, h('span.opcion-txt', h('b', o.titulo), o.sub ? h('span', o.sub) : null))
        : o.retrato
          ? h('button.chip.chip-persona', { type: 'button' }, App.persona(o.retrato, { nombre: o.titulo }))
          : h('button.chip', { type: 'button', title: o.sub || '' }, marca, o.titulo);
      b.addEventListener('click', function () {
        if (op.multiple) { var i = valor.indexOf(o.valor); if (i >= 0) valor.splice(i, 1); else valor.push(o.valor); }
        else valor = o.valor;
        pintar();
        if (op.alCambiar) op.alCambiar(op.multiple ? valor.slice() : valor);
      });
      return b;
    });
    function pintar() {
      bs.forEach(function (b, i) { var si = es(op.opciones[i].valor); b.classList.toggle('sel', si); b.setAttribute('aria-pressed', si ? 'true' : 'false'); });
    }
    pintar();
    var el = h('div.elegir.' + (forma === 'lista' ? 'elegir-lista' : 'elegir-chips'), { role: 'group', 'aria-label': op.etiqueta || '' }, bs);
    el.valor = function () { return op.multiple ? valor.slice() : valor; };
    el.poner = function (v) { valor = op.multiple ? (v || []).slice() : v; pintar(); };
    return el;
  };
  function segmento(op) {
    var valor = op.valor;
    var bs = op.opciones.map(function (o) {
      return h('button.seg-op', { type: 'button', title: o.sub || '', disabled: !!op.desactivado, onclick: function () {
        if (o.valor === valor) return;
        valor = o.valor; pintar();
        if (op.alCambiar) op.alCambiar(valor);
      } }, o.titulo);
    });
    function pintar() {
      bs.forEach(function (b, i) { var si = op.opciones[i].valor === valor; b.classList.toggle('sel', si); b.setAttribute('aria-pressed', si ? 'true' : 'false'); });
    }
    pintar();
    var el = h('div.elegir.seg' + (op.ancho ? '.ancho' : ''), { role: 'group', 'aria-label': op.etiqueta || '' }, bs);
    el.valor = function () { return valor; };
    el.poner = function (v) { valor = v; pintar(); };
    return el;
  }
  /* Interruptor solo (sin texto al lado) para un sí/no: App.interruptor(prendido, alCambiar(bool), etiqueta, desactivado?) */
  App.interruptor = function (si, alCambiar, etiqueta, desactivado) {
    var el = interruptor({ opciones: [{ valor: true, titulo: '' }, { valor: false, titulo: '' }], valor: !!si, alCambiar: alCambiar, etiqueta: etiqueta, sinTexto: true });
    if (desactivado) el.querySelector('button').disabled = true;
    return el;
  };
  function interruptor(op) {
    var si = op.opciones[0], no = op.opciones[1];
    var valor = op.valor;
    var boton = h('button.interruptor', { type: 'button', role: 'switch', 'aria-label': op.etiqueta || '' }, h('span.interruptor-bola'));
    var texto = h('span.interruptor-txt');
    function pintar() {
      var prendido = valor === si.valor, o = prendido ? si : no;
      boton.setAttribute('aria-checked', prendido ? 'true' : 'false');
      boton.title = o.sub || '';
      texto.textContent = o.titulo;
    }
    function cambiar() {
      valor = valor === si.valor ? no.valor : si.valor;
      pintar();
      if (op.alCambiar) op.alCambiar(valor);
    }
    boton.addEventListener('click', cambiar);
    texto.addEventListener('click', cambiar);   // tocar el texto también lo cambia, como una etiqueta
    var el = h('div.elegir.elegir-interruptor', boton, op.sinTexto ? null : texto);
    pintar();
    el.valor = function () { return valor; };
    el.poner = function (v) { valor = v; pintar(); };
    return el;
  }
  /* Escala con barra: mientras se arrastra solo cambia el texto; alCambiar se llama al soltar (o al tocar un nombre). */
  function deslizador(op) {
    var escala = op.opciones.filter(function (o) { return !o.aparte; });
    var apartes = op.opciones.filter(function (o) { return o.aparte; });
    var valor = op.valor;
    var pos = function (v) { for (var i = 0; i < escala.length; i++) if (escala[i].valor === v) return i; return -1; };
    var ultimo = Math.max(0, pos(valor));   // dónde queda la barra si se elige una opción aparte
    var barra = h('input.desliz-barra', { type: 'range', min: 0, max: escala.length - 1, step: 1, 'aria-label': op.etiqueta || '' });
    var nombres = escala.map(function (o, i) {
      return h('button.desliz-nombre', { type: 'button', title: o.sub || '', onclick: function () { elegir(o.valor); } }, o.titulo);
    });
    var chips = apartes.map(function (o) {
      return h('button.chip', { type: 'button', title: o.sub || '', onclick: function () { elegir(o.valor); } }, o.titulo);
    });
    var sub = h('div.desliz-sub');
    /* lo que hace la opción elegida, pegado a la escala (no suelto debajo de toda la fila) */
    var escalaEl = h('div.desliz-escala', barra, h('div.desliz-nombres', nombres), sub);
    escalaEl.style.setProperty('--n', String(escala.length));
    function opcion(v) { return op.opciones.filter(function (o) { return o.valor === v; })[0]; }
    function mostrar(i) {   // i: punto de la escala que se ve elegido (−1 = una opción aparte)
      var o = i >= 0 ? escala[i] : opcion(valor);
      barra.style.setProperty('--lleno', (escala.length > 1 ? Math.max(i, 0) / (escala.length - 1) * 100 : 0) + '%');
      el.classList.toggle('aparte', i < 0);
      nombres.forEach(function (b, j) { b.classList.toggle('sel', j === i); });
      chips.forEach(function (b, j) { var si = apartes[j].valor === valor; b.classList.toggle('sel', si); b.setAttribute('aria-pressed', si ? 'true' : 'false'); });
      barra.setAttribute('aria-valuetext', o ? o.titulo : '');
      App.vaciar(sub);
      if (o && o.sub) App.add(sub, h('b', o.titulo), ' · ', o.sub);
      sub.hidden = !(o && o.sub);
    }
    function pintar() {
      var i = pos(valor);
      if (i >= 0) ultimo = i;
      barra.value = String(ultimo);
      mostrar(i);
    }
    function elegir(v) {
      if (v === valor) { pintar(); return; }
      valor = v; pintar();
      if (op.alCambiar) op.alCambiar(valor);
    }
    barra.addEventListener('input', function () { el.classList.remove('aparte'); mostrar(Number(barra.value)); });
    barra.addEventListener('change', function () { elegir(escala[Number(barra.value)].valor); });
    var el = h('div.elegir.elegir-desliz', { role: 'group', 'aria-label': op.etiqueta || '' },
      h('div.desliz-fila', escalaEl,
        chips.length ? h('div.desliz-apartes', chips) : null));
    pintar();
    el.valor = function () { return valor; };
    el.poner = function (v) { valor = v; pintar(); };
    return el;
  }

  /* ---------------- PIEZA: fila (la única de las listas) ----------------
     App.fila(op) → div.fila. Va SIEMPRE dentro de una caja: App.caja(filas) o h('div.caja', …). Marca de 32 (cara o
     ícono en un cuadradito), título de una línea, bajada de UNA línea y a la derecha UNA sola cosa: el botón si hay algo
     para hacer, la insignia si hay algo para saber o la flecha si solo se abre (+ «⋯» opcional). 48 de alto (56 en el
     celular).
     op: {marca?: agente ({id, avatar}) | nombre de ícono | nodo, tono?: 'info'|'aviso'|'ok'|'error' (color del ícono),
          titulo, sub?: texto o nodo, principal?: botón (.btn.chico), estado?: insignia (App.estado), flecha?: bool (por
          defecto, sí cuando se toca y no hay botón ni insignia), mas?: ítems de App.menu (o función), notaMas?,
          alTocar?: fn (toda la fila se toca; Tab + Enter/Espacio también), cmp?: bool (la compacta, 36 de alto, para lo
          anidado), sub2?: true (la bajada en hasta dos renglones: un fragmento de búsqueda) | 'angosto' (solo en el
          celular, cuando la bajada no entra), clase?: una o varias ('a.b'), etiqueta?: aria-label de la fila, title?}
     En el celular, con insignia Y botón a la derecha no entra el título: la insignia baja al principio de la bajada (como
     en la cabecera de un panel) y la bajada puede ir en dos renglones. */
  App.fila = function (op) {
    var marca = null, sub = op.sub, estado = op.estado, sub2 = op.sub2;
    if (estado && op.principal && App.angosto()) { sub = h('span.fila-sub-estado', estado, sub ? ' ' : null, sub || null); estado = null; sub2 = sub2 || 'angosto'; }
    if (op.marca && op.marca.nodeType) { marca = op.marca; marca.classList.add('fila-marca'); }
    else if (op.marca && typeof op.marca === 'object') marca = App.retratoImg(op.marca, 'fila-marca', 64);
    else if (op.marca) marca = h('span.fila-marca.ico' + (op.tono ? '.' + op.tono : ''), App.icono(op.marca));
    var mas = op.mas ? App.botonMas(op.mas, { nota: op.notaMas }) : null;
    /* sinPuntos: en el celular el «⋯» no se ve y el menú sale al mantener apretada la fila (App.mantener) */
    if (mas && op.sinPuntos) mas.classList.add('solo-compu');
    var flecha = op.flecha !== undefined ? op.flecha : !!op.alTocar && !op.principal && !op.estado && !mas;
    var der = op.principal || estado || flecha || mas
      ? h('div.fila-der', { onclick: function (ev) { if (ev.target.closest('button, a, input, select, label')) ev.stopPropagation(); } },
        estado || null, op.principal || null, flecha ? h('span.fila-flecha', App.icono('flecha')) : null, mas)
      : null;
    var el = h('div.fila' + (op.cmp ? '.cmp' : '') + (marca ? '' : '.sin-marca') + (op.alTocar ? '.tocable' : '') + (sub2 === true ? '.sub2' : sub2 ? '.sub2-angosto' : '') + (op.clase ? '.' + op.clase : ''),
      { onclick: op.alTocar || null, role: op.alTocar ? 'button' : null, tabindex: op.alTocar ? '0' : null, 'aria-label': op.alTocar && op.etiqueta || null, title: op.title || null },
      marca,
      h('div.fila-txt', h('div.fila-tit', op.titulo), sub ? h('div.fila-sub', sub) : null),
      der);
    if (op.mas) App.mantener(el, op.mas, { nota: op.notaMas, titulo: op.titulo });
    return el;
  };
  /* ---------------- PIEZA: mantener apretado ----------------
     App.mantener(el, items, op?) → el menú de `el` (los mismos ítems que su «⋯», o una función que los arma) sale al
     mantener el dedo (celular: la fila se achica un poco, vibra y sube la hoja de acciones) o con clic derecho (compu).
     No cambia lo que hace tocar. Un arrastre de más de 10 px o soltar antes de 450 ms lo cancela, así el scroll y los
     gestos de deslizar (gestos.js) siguen andando. op: {nota?: renglón chico al pie, titulo?: encabezado del menú}.
     App.fila lo pone solo en toda fila que tiene `mas`. */
  var MANTENER_MS = 450, MANTENER_PX = 10;
  App.mantener = function (el, items, op) {
    op = op || {};
    var reloj = null, x0 = 0, y0 = 0, abrioHace = 0;
    function lista() {
      var l = (resolver(items) || []).filter(Boolean), nota = resolver(op.nota);
      if (op.titulo && l.length && !l[0].titulo) l = [{ titulo: op.titulo }].concat(l);
      if (nota) l = l.concat([{ pie: nota }]);
      return l;
    }
    function soltar() { clearTimeout(reloj); reloj = null; el.classList.remove('manteniendo'); }
    function abrir(ancla) {
      var l = lista();
      if (!l.some(function (it) { return it && it !== '-' && !it.titulo && !it.pie; })) return false;
      abrioHace = Date.now();
      App.menu(ancla || el, l);
      /* el dedo sigue puesto: al soltar llega un toque sobre el velo del menú que lo cerraría al instante */
      var tragar = function (ev) { if (Date.now() - abrioHace < 600 && ev.target.closest && ev.target.closest('.velo-acciones, .emergente')) { ev.stopImmediatePropagation(); ev.preventDefault(); } };
      var eventos = ['click', 'mousedown', 'mouseup', 'pointerup'];
      eventos.forEach(function (n) { document.addEventListener(n, tragar, true); });
      setTimeout(function () { eventos.forEach(function (n) { document.removeEventListener(n, tragar, true); }); }, 650);
      return true;
    }
    function deAdentro(t) { return !!(t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')); }
    el.classList.add('con-menu');
    el.addEventListener('pointerdown', function (ev) {
      if (ev.pointerType === 'mouse' || ev._mantenido || deAdentro(ev.target) || (ev.target.closest && ev.target.closest('.fila-der'))) return;
      ev._mantenido = true;   // si hay filas anidadas, solo la de más adentro cuenta
      x0 = ev.clientX; y0 = ev.clientY;
      el.classList.add('manteniendo');
      clearTimeout(reloj);
      reloj = setTimeout(function () {
        reloj = null;
        el.classList.remove('manteniendo');
        if (abrir()) { if (navigator.vibrate) try { navigator.vibrate(12); } catch (x) {} }
      }, MANTENER_MS);
    });
    el.addEventListener('pointermove', function (ev) {
      if (reloj && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > MANTENER_PX) soltar();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { el.addEventListener(n, soltar); });
    /* el clic que viene al soltar después de mantener no abre la fila */
    el.addEventListener('click', function (ev) {
      if (Date.now() - abrioHace < 700) { ev.stopPropagation(); ev.preventDefault(); abrioHace = 0; }
    }, true);
    /* clic derecho en la compu; en Android el mantener también llega como «contextmenu» */
    el.addEventListener('contextmenu', function (ev) {
      if (deAdentro(ev.target) || ev._menuAbierto) return;
      ev._menuAbierto = true;
      ev.preventDefault();
      if (Date.now() - abrioHace < 700) return;   // ya lo abrió el reloj
      soltar();
      var punto = { getBoundingClientRect: function () { return { left: ev.clientX, right: ev.clientX, top: ev.clientY, bottom: ev.clientY - 6 }; } };
      abrir(App.angosto() ? el : punto);
    });
  };
  /* App.caja(hijos, clase?) → div.caja: el fondo de panel, radio 12 y el anillo fino donde van las filas */
  App.caja = function (hijos, clase) { return h('div.caja' + (clase ? '.' + clase : ''), hijos); };

  /* ---------------- PIEZA: insignia de estado ----------------
     App.estado(clave, op?) → span.insignia con su tono. Cinco estados con una palabra y un color cada uno: «Trabajando»
     (info, con giro), «Te espera» (aviso: SOLO lo que espera al usuario), «Falló» (error), «Listo» (ok) y neutro gris
     para lo que no corre. `clave`: una clave de la tabla, un alias o la palabra vieja («Corriendo», «Sin revisar»,
     «Con error»…): todas caen en la misma. op: {texto?: otra palabra con el mismo tono y giro («Conectando»), title?}.
     Una clave desconocida sale neutra con su propio texto. App.estado.de(clave) → {clave, palabra, tono, giro}. */
  var ESTADOS = {
    trabajando: { palabra: 'Trabajando', tono: 'info', giro: true },
    te_espera: { palabra: 'Te espera', tono: 'aviso' },
    fallo: { palabra: 'Falló', tono: 'error' },
    listo: { palabra: 'Listo', tono: 'ok' },
    revisada: { palabra: 'Revisada', tono: 'ok' },
    en_pausa: { palabra: 'En pausa', tono: '' },
    cancelada: { palabra: 'Cancelada', tono: '' },
    cortada: { palabra: 'Se cortó', tono: '' },   // un paso de un flujo o de una cadena la cortó (resultado_paso)
    saltado: { palabra: 'Saltado', tono: '' },
    por_empezar: { palabra: 'Por empezar', tono: '' },
    borrador: { palabra: 'Borrador', tono: '' },
    reemplazada: { palabra: 'Reemplazada', tono: '' },
    descartada: { palabra: 'Descartada', tono: '' }
  };
  var ALIAS_ESTADO = {
    corriendo: 'trabajando', en_curso: 'trabajando', en_marcha: 'trabajando', ejecutando: 'trabajando', haciendolo: 'trabajando',
    tu_permiso: 'te_espera', espera_tu_ok: 'te_espera', espera_tu_aprobacion: 'te_espera', esperando_tu_aprobacion: 'te_espera', esperando_aprobacion: 'te_espera',
    te_toca: 'te_espera', esperando_tu_respuesta: 'te_espera', sin_revisar: 'te_espera', pendiente: 'te_espera', esperando_persona: 'te_espera', esperando_permiso: 'te_espera',
    con_error: 'fallo', trabada: 'fallo', se_trabo: 'fallo', error: 'fallo', fallida: 'fallo', fallido: 'fallo',
    termino: 'listo', hecha: 'listo', hecho: 'listo', creada: 'listo', terminada: 'listo', ok: 'listo',
    pausada: 'en_pausa', pausa: 'en_pausa', cancelado: 'cancelada', se_corto: 'cortada', cortado: 'cortada', saltada: 'saltado', cambios: 'reemplazada'
  };
  function claveEstado(c) {
    var k = String(c || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return ESTADOS[k] ? k : ALIAS_ESTADO[k] || null;
  }
  App.estado = function (clave, op) {
    op = op || {};
    var d = App.estado.de(clave);
    return h('span.insignia.estado' + (d.tono ? '.' + d.tono : ''), { title: op.title || null }, d.giro ? h('span.giro') : null, op.texto || d.palabra);
  };
  App.estado.de = function (clave) {
    var k = claveEstado(clave), e = k && ESTADOS[k];
    return e ? { clave: k, palabra: e.palabra, tono: e.tono, giro: !!e.giro } : { clave: null, palabra: String(clave || ''), tono: '', giro: false };
  };
  App.estado.tabla = ESTADOS;

  /* ---------------- PIEZA: aviso en caja ----------------
     App.avisoCaja(tono, contenido, op?) → div.aviso-caja.<tono>: una caja de fondo suave con su ícono, para avisar algo en
     el cuerpo de una pantalla. tono: 'info' | 'aviso' (advertencia: NO es un error) | 'error'. contenido: texto o nodos.
     op: {icono?: otro ícono, giro?: bool (un giro en lugar del ícono: «está trabajando…»), acciones?: [botones] (a la
     derecha, chicos)} */
  var ICONO_AVISO = { info: 'info', aviso: 'alerta', error: 'alerta' };
  App.avisoCaja = function (tono, contenido, op) {
    op = op || {};
    tono = tono === 'peligro' ? 'error' : (tono || 'info');
    return h('div.aviso-caja.' + tono, { role: tono === 'error' ? 'alert' : 'status' },
      op.giro ? h('span.giro') : App.icono(op.icono || ICONO_AVISO[tono] || 'info'),
      h('div.aviso-caja-txt', contenido),
      op.acciones && op.acciones.length ? h('div.aviso-caja-acc', op.acciones) : null);
  };

  /* PIEZA: título de grupo. App.seccion(titulo, hijos, op?): el título (.rot, 11 MAYÚS) con su cuenta y una acción
     a la derecha; op: {cuenta?, accion?: nodo, ayuda?}. Para un título suelto, h('div.rot', texto). Sección con título, cuenta y una acción para todas (p. ej. «Encargar todo») */
  App.seccion = function (titulo, hijos, op) {
    op = op || {};
    return h('section.seccion-ui',
      h('h4.seccion-tit.rot', h('span', titulo), op.cuenta ? h('span.cuenta', op.cuenta) : null, op.accion ? h('span.seccion-acc', op.accion) : null),
      op.ayuda ? h('div.seccion-ayuda', op.ayuda) : null,
      hijos);
  };

  /* Lista de textos cortos como chips: «×» para quitar y «+ Agregar» que se vuelve campo.
     op: {fijos?: [{texto, title?, icono?, accion?}], placeholder, alCambiar(items), max?}. `items` (array de strings) se modifica. */
  App.chipsEditables = function (items, op) {
    op = op || {};
    var caja = h('div.chips-ed');
    function pintar() {
      App.vaciar(caja);
      (op.fijos || []).forEach(function (f) {
        caja.appendChild(h(f.accion ? 'button.chip.fijo' : 'span.chip.fijo', { title: f.title || '', onclick: f.accion || null }, App.icono(f.icono || 'candado'), f.texto));
      });
      items.forEach(function (t, i) {
        caja.appendChild(h('span.chip', { title: op.titulo ? op.titulo(t) : t }, h('span.chip-txt', op.mostrar ? op.mostrar(t) : t),
          h('button.chip-x', { type: 'button', title: 'Quitar', onclick: function () {
            var quitado = items.splice(i, 1)[0]; pintar(); if (op.alCambiar) op.alCambiar(items, { quitado: quitado, pos: i });
          } }, '×')));
      });
      if (op.agregar !== false && (!op.max || items.length < op.max)) {
        var mas = h('button.chip.agregar', { type: 'button' }, App.icono('mas'), op.textoAgregar || 'Agregar');
        mas.addEventListener('click', function () {
          var inp = h('input.campo.chico.chip-campo', { placeholder: op.placeholder || '', maxlength: op.largo || 160 });
          caja.replaceChild(inp, mas); inp.focus();
          var cerrado = false;
          function listo(guardar) {
            /* Enter repinta y saca el campo, y eso dispara su blur: la segunda vuelta no hace nada */
            if (cerrado) return;
            cerrado = true;
            var v = inp.value.trim();
            if (guardar && v && items.indexOf(v) < 0) { items.push(v); if (op.alCambiar) op.alCambiar(items, { agregado: v }); }
            pintar();
          }
          inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); listo(true); } if (e.key === 'Escape') { e.stopPropagation(); listo(false); } });
          inp.addEventListener('blur', function () { listo(true); });
        });
        caja.appendChild(mas);
      }
    }
    pintar();
    caja.repintar = pintar;
    return caja;
  };

  /* Traductor único de lo interno a lo humano (reglas de permiso, herramientas, rutas, ids). Lo crudo va solo en el title. */
  App.humano = (function () {
    var VERBOS = { Bash: 'correr', Edit: 'editar', Write: 'crear', MultiEdit: 'editar', NotebookEdit: 'editar notebooks', Read: 'leer', WebFetch: 'abrir páginas', WebSearch: 'buscar en la web' };
    function carpeta(p) {
      var c = String(p || '').replace(/^\/\//, '/').replace(/\/\*\*$/, '').replace(/\/\*$/, '');
      var of = App.E && App.E.carpeta ? App.E.carpeta.replace(/\/$/, '') : '';
      if (of && c.indexOf(of) === 0) c = c.slice(of.length).replace(/^\//, '') || 'la carpeta de la oficina';
      var home = (c.match(/^\/Users\/[^/]+|^\/home\/[^/]+/) || [])[0];
      if (home) c = '~' + c.slice(home.length);
      return c;
    }
    /* «Bash(git pull:*)» → {tipo:'correr', texto:'git pull'}; «Edit(//x/**)» → {tipo:'escribir', texto:'x'} */
    function regla(r) {
      var m = /^([A-Za-z]+)\((.*)\)$/.exec(r || '');
      if (!m) {
        if (/^mcp__/.test(r)) return { tipo: 'conector', texto: herramienta(r), crudo: r };
        return { tipo: 'otro', texto: VERBOS[r] ? 'Puede ' + VERBOS[r] : 'Otro permiso', crudo: r };
      }
      /* «Secreto(cloudflare POST /client/v4/zones/…/dns_records)»: lo que guarda «Siempre» en un secreto (secretos.js) */
      if (m[1] === 'Secreto') return { tipo: 'secreto', texto: m[2], crudo: r };
      if (m[1] === 'Bash') { var cmd = m[2].replace(/:\*$/, ''); return { tipo: 'correr', texto: cmd.length > 40 ? cmd.slice(0, 39) + '…' : cmd, crudo: r }; }
      if (m[1] === 'Edit' || m[1] === 'Write' || m[1] === 'MultiEdit') return { tipo: 'escribir', texto: carpeta(m[2]), crudo: r };
      return { tipo: 'otro', texto: (VERBOS[m[1]] ? 'Puede ' + VERBOS[m[1]] : m[1]) + ' ' + carpeta(m[2]), crudo: r };
    }
    /* agrupa: Edit y Write de la misma carpeta son un solo ítem; devuelve [{tipo, texto, reglas:[crudas]}] */
    function reglas(lista) {
      var out = [], por = {};
      (lista || []).forEach(function (r) {
        var x = regla(r), k = x.tipo + '|' + x.texto;
        if (por[k]) por[k].reglas.push(r);
        else { por[k] = { tipo: x.tipo, texto: x.texto, reglas: [r] }; out.push(por[k]); }
      });
      return out;
    }
    function titulo(s) { s = String(s || '').replace(/[_-]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); }
    /* «mcp__claude_ai_Gmail__send_message» → «Gmail: send message» */
    function herramienta(n) {
      n = String(n || '');
      var m = /^mcp__(.+?)__(.+)$/.exec(n);
      if (!m) return VERBOS[n] ? titulo(VERBOS[n]) : titulo(n);
      var srv = m[1].replace(/^claude_ai_/, '').replace(/^plugin_[^_]+_/, '');
      return titulo(srv) + ': ' + m[2].replace(/_/g, ' ');
    }
    function conector(n) { var m = /^mcp__(.+?)__/.exec(String(n || '')); return m ? titulo(m[1].replace(/^claude_ai_/, '')) : herramienta(n); }
    /* ruta → nombre corto (el resto va en el title) */
    function ruta(p) { var s = String(p || '').replace(/\/$/, ''); return { corta: s.split('/').pop() || s, completa: carpeta(s) }; }
    function quien(id) { var a = id && App.agente && App.agente(id); return a ? a.nombre : id === 'persona' || id === 'usuario' ? 'Vos' : 'alguien que ya no está'; }
    return { regla: regla, reglas: reglas, herramienta: herramienta, conector: conector, ruta: ruta, carpeta: carpeta, quien: quien };
  })();

  /* PIEZA: pie de acciones. App.acciones(izq, der, op?) → div.acciones: `izq` (lista) lo secundario a la izquierda, `der`
     (nodo o lista) a la derecha; el último de `der` es el principal (.btn.primario, el único relleno). Tres botones como
     máximo; lo demás va en «⋯» (App.botonMas). En el celular el pie de un panel muestra hasta dos botones de 44 repartidos
     a lo ancho: los que sobran llevan la clase .solo-ancho (se esconden en el celular) y van también en el «⋯» con
     `soloAngosto: true`. op: {mas?: ítems para un «⋯» al principio del pie, nota?: su renglón al pie}. */
  App.acciones = function (izq, der, op) {
    op = op || {};
    var mas = op.mas ? App.botonMas(op.mas, { nota: op.nota }) : null;
    var i = [].concat(mas || [], izq || []).filter(Boolean);
    return h('div.acciones', i.length ? h('div.izq', i) : null, der || null);
  };

  App.hojaEnPanel = function (op, modo) {
    if (!App.dom || !App.dom.derecho) return App.hoja(op);
    var der = App.dom.derecho;
    var cuerpo = h('div.der-cuerpo.hoja-panel-cuerpo'), pie = h('div.der-pie');
    var cab = App.cabPanel({ clase: 'hoja-panel-cab', icono: op.icono, titulo: op.titulo, sub: op.sub, estado: op.estado, volver: op.volver, mas: op.mas, notaMas: op.notaMas,
      acciones: op.acciones, cerrar: function () { if (op.alCerrar) op.alCerrar(); App.cerrarVentana(); } });
    var el = h('div.hoja-panel', cab, cuerpo, op.sinPie ? null : pie);
    App.add(App.vaciar(der), el);
    var obj = { el: el, cuerpo: cuerpo, pie: pie, cab: cab, enPanel: true,
      cerrar: function () { if (der.contains(el)) App.cerrarDerecho(); if (op.alCerrar) op.alCerrar(); },
      titulo: function (t) { cab.querySelector('h2').textContent = t; }, sub: cab.ponerSub, estado: cab.ponerEstado };
    App.abrirDerecho(modo);
    return obj;
  };
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    if (emergente) { cerrarEmergente(); e.preventDefault(); return; }
    if (pila.length) { pila[pila.length - 1].cerrar(); e.preventDefault(); return; }
    var paleta = document.querySelector('.cmdk-velo');
    if (paleta) { paleta.remove(); e.preventDefault(); return; }
    /* escribiendo en un campo, el primer Esc sólo lo suelta (no se pierde lo escrito); el siguiente cierra la ventana */
    var a = document.activeElement;
    if (a && a !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || (a && a.isContentEditable)) { a.blur(); e.preventDefault(); return; }
    if (App.alEscape) App.alEscape();
  });

  App.confirmar = function (titulo, texto, boton, peligro) {
    return new Promise(function (ok) {
      var res = false;
      /* una alerta (como las de macOS e iOS): sin barra, el título adentro y los botones abajo */
      var hj = App.hoja({ titulo: titulo, ancho: 420, clase: 'alerta', alCerrar: function () { ok(res); } });
      hj.cuerpo.appendChild(h('div.alerta-tit', titulo));
      if (texto) hj.cuerpo.appendChild(h('p.alerta-txt', texto));
      hj.pie.appendChild(App.boton.cancelar(hj));
      hj.pie.appendChild(h('button.btn.primario' + (peligro ? '.peligro' : ''), {
        autofocus: true,
        onclick: function () { res = true; hj.cerrar(); }
      }, boton || 'Aceptar'));
    });
  };

  App.preguntar = function (titulo, etiqueta, valor) {
    return new Promise(function (ok) {
      var res = null, inp = h('input.campo', { value: valor || '', autofocus: true });
      var hj = App.hoja({ titulo: titulo, ancho: 400, clase: 'alerta', alCerrar: function () { ok(res); } });
      function listo() { res = inp.value.trim() || null; hj.cerrar(); }
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') listo(); });
      App.add(hj.cuerpo, h('div.alerta-tit', titulo), etiqueta ? h('p.alerta-txt', etiqueta) : null, inp);
      App.add(hj.pie, App.boton.cancelar(hj), h('button.btn.primario', { onclick: listo }, 'Aceptar'));
    });
  };

  /* ---------------- menús emergentes ---------------- */
  var emergente = null, veloEmergente = null, fueraEmergente = null;
  /* En el celular, la hoja de acciones deja una entrada en el historial: Atrás la cierra a ella y nada más (sin esto,
     Atrás navegaba la pantalla de atrás y el menú se quedaba abierto). Cerrada de otro modo, se saca la entrada si nadie
     navegó justo después (al elegir algo se suele abrir otra cosa). */
  var entradaEmergente = null, nEmergentes = 0;
  function quitarEmergente() {
    if (emergente) { emergente.remove(); emergente = null; }
    if (veloEmergente) { veloEmergente.remove(); veloEmergente = null; }
    if (fueraEmergente) { document.removeEventListener('mousedown', fueraEmergente, true); fueraEmergente = null; }
  }
  /* `despues`: lo que se eligió en el menú. Si el menú dejó su entrada en el historial, corre recién cuando el Atrás que la
     saca ya volvió: si abría otra hoja (una confirmación) antes, la entrada del menú quedaba debajo de la suya y, al
     cerrarla, el Atrás caía en esa entrada huérfana y cerraba todas las hojas (Ajustes entero, en vez de volver a la
     pantalla de donde se abrió el menú). */
  function cerrarEmergente(despues) {
    if (typeof despues !== 'function') despues = null;   // también es un onclick: llega el evento
    quitarEmergente();
    var e = entradaEmergente; entradaEmergente = null;
    if (!e) { if (despues) despues(); return; }
    setTimeout(function () {
      var st = history.state;
      if (!(st && st.emergente === e)) { if (despues) despues(); return; }
      if (despues) {
        var hecho = false;
        var seguir = function () { if (hecho) return; hecho = true; window.removeEventListener('popstate', seguir); despues(); };
        window.addEventListener('popstate', seguir);
        setTimeout(seguir, 500);   // por si el Atrás no llega a avisar
      }
      history.back();
    }, 0);
  }
  window.addEventListener('popstate', function (ev) {
    if (!entradaEmergente || (ev.state && ev.state.emergente === entradaEmergente)) return;
    entradaEmergente = null; quitarEmergente();
    ev.stopImmediatePropagation();   // el Atrás era para cerrar el menú: no navega nada más
  }, true);
  /* Un clic afuera lo cierra. El escucha sigue puesto mientras esté abierto: los clics de adentro (deslizadores, botones) no lo apagan */
  function escucharFuera() {
    var mio = emergente;
    setTimeout(function () {
      if (emergente !== mio || !mio) return;
      fueraEmergente = function (e) { if (emergente && !emergente.contains(e.target)) cerrarEmergente(); };
      document.addEventListener('mousedown', fueraEmergente, true);
    }, 0);
  }
  /* En el celular los menús son hojas de acciones (como en iOS): suben desde abajo sobre un velo, con «Cancelar» aparte.
     En la compu, un menú pegado a lo que se tocó. */
  function comoHojaDeAcciones() { return App.angosto(); }
  App.emergente = function (ancla, contenido, clase) {
    var tenia = entradaEmergente;   // un menú que reemplaza a otro reutiliza su entrada del historial
    quitarEmergente();
    if (!tenia) cerrarEmergente(); else entradaEmergente = tenia;
    var r = ancla.getBoundingClientRect();
    emergente = h('div.emergente' + (clase ? '.' + clase : ''), contenido);
    if (comoHojaDeAcciones()) {
      if (!entradaEmergente) {
        var marca = 'e' + (++nEmergentes);
        try { history.pushState({ emergente: marca }, '', location.href); entradaEmergente = marca; } catch (e) { /* sin historial */ }
      }
      emergente.classList.add('acciones-hoja');
      veloEmergente = h('div.velo-acciones', { onclick: cerrarEmergente });
      document.body.appendChild(veloEmergente);
      if (/(^|\.)menu($|\.)/.test(clase || '')) emergente.appendChild(h('button.acciones-cancelar', { onclick: cerrarEmergente }, 'Cancelar'));
      document.body.appendChild(emergente);
      escucharFuera();
      return { cerrar: cerrarEmergente, cerrarYLuego: cerrarEmergente };
    }
    document.body.appendChild(emergente);
    var w = emergente.offsetWidth, hh = emergente.offsetHeight;
    var x = Math.min(r.left, window.innerWidth - w - 8), y = r.bottom + 6;
    if (y + hh > window.innerHeight - 8) y = Math.max(8, r.top - hh - 6);
    emergente.style.left = Math.max(8, x) + 'px'; emergente.style.top = y + 'px';
    escucharFuera();
    return { cerrar: cerrarEmergente, cerrarYLuego: cerrarEmergente };
  };
  /* Menú: con tope de alto y scroll, ↑↓ y Enter, y un filtro arriba cuando pasa de 8 opciones.
     Ítems: '-' (separador), {titulo}, {texto, icono?, nota?, accion, peligro?, aviso? (resaltado), insignia? (la nota como número rojo), retrato?: agente},
     {pie: texto} (un renglón chico al final: de dónde salió, cuánto costó). Cualquier ítem con `soloAngosto: true` sale solo
     en el celular y con `soloAncho: true`, solo en la compu. `clase`: otra clase más */
  App.menu = function (ancla, items, clase) {
    var botones = [], angosto = App.angosto();
    items = items.filter(function (it) { return it && !(it.soloAngosto && !angosto) && !(it.soloAncho && angosto); });
    var cuerpo = h('div.menu-cuerpo', items.map(function (it) {
      if (it === '-') return h('div.menu-sep');
      if (it.titulo) return h('div.menu-tit', it.titulo);
      if (it.pie) return h('div.menu-pie', it.pie);
      var b = h('button.menu-item' + (it.peligro ? '.peligro' : '') + (it.aviso ? '.aviso' : ''), { onclick: function () { if (m.cerrarYLuego) m.cerrarYLuego(it.accion); else { m.cerrar(); it.accion(); } } },
        it.retrato ? App.retratoImg(it.retrato, 'retrato-mini', 48) : it.icono ? App.icono(it.icono) : null, h('span.menu-txt', it.texto),
        it.nota ? h('small' + (it.insignia ? '.menu-insignia' : ''), it.nota) : it.retrato && it.retrato.rol ? h('small.menu-rol', it.retrato.rol) : null);
      b._buscar = ((it.texto || '') + ' ' + (it.nota || (it.retrato && it.retrato.rol) || '')).toLowerCase();
      botones.push(b);
      return b;
    }));
    var filtro = botones.length > 8 ? h('input.campo.chico.menu-filtro', { placeholder: 'Filtrar…' }) : null;
    var m = App.emergente(ancla, h('div', filtro, cuerpo), 'menu' + (clase ? '.' + clase : ''));
    function visibles() { return botones.filter(function (b) { return !b.classList.contains('oculto'); }); }
    if (filtro) {
      filtro.addEventListener('input', function () {
        var q = filtro.value.trim().toLowerCase();
        botones.forEach(function (b) { b.classList.toggle('oculto', !!q && b._buscar.indexOf(q) < 0); });
      });
      setTimeout(function () { filtro.focus(); }, 0);
    } else if (botones[0]) setTimeout(function () { botones[0].focus(); }, 0);
    var caja = cuerpo.parentNode;
    caja.addEventListener('keydown', function (e) {
      var vs = visibles(), i = vs.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); (vs[i + 1] || vs[0] || {}).focus && (vs[i + 1] || vs[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0) { if (filtro) filtro.focus(); else if (vs.length) vs[vs.length - 1].focus(); } else vs[i - 1].focus(); }
      else if (e.key === 'Enter' && document.activeElement === filtro && vs[0]) { e.preventDefault(); vs[0].click(); }
    });
    return m;
  };

  /* clic derecho sobre un mensaje del chat (tuyo o del agente): copiar la selección o el mensaje entero.
     El texto del mensaje sale de data-texto (el original, con su markdown) si lo hay; si no, del texto visible. */
  /* Copiar al portapapeles. En la app de escritorio la página corre en hq://app y Chromium rechaza navigator.clipboard
     ahí, así que primero va por el portapapeles nativo (Electron); en el navegador, por la API y si no, execCommand. */
  function copiarViejo(texto) {
    var ta = h('textarea.fuera-de-vista');
    ta.value = texto; document.body.appendChild(ta); ta.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy'));
  }
  App.copiarTexto = function (texto) {
    texto = texto == null ? '' : String(texto);
    var nativo = App.nativo.copiar(texto).then(function (ok) { if (ok !== true) throw new Error('nativo'); });
    nativo.catch(function () { return navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject(); })
      .catch(function () { return copiarViejo(texto); })
      .then(function () { App.aviso('Copiado.'); }, function () { App.aviso('No se pudo copiar.', true); });
  };
  document.addEventListener('contextmenu', function (e) {
    var msg = e.target.closest && e.target.closest('.msg');
    if (!msg) return;
    e.preventDefault();
    var sel = window.getSelection(), elegido = sel && !sel.isCollapsed && msg.contains(sel.anchorNode) ? sel.toString() : '';
    var punto = { getBoundingClientRect: function () { return { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY - 6 }; } };
    var items = [];
    if (elegido.trim()) items.push({ texto: 'Copiar selección', icono: 'copiar', accion: function () { App.copiarTexto(elegido); } });
    items.push({ texto: 'Copiar mensaje', icono: 'copiar', accion: function () { App.copiarTexto(msg.dataset.texto || msg.innerText.trim()); } });
    App.menu(punto, items);
  });

  /* ---------------- utilidades ---------------- */
  App.uuid = function () {
    if (window.crypto && crypto.randomUUID) { try { return crypto.randomUUID(); } catch (e) {} }
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var x = Array.prototype.map.call(b, function (n) { return (n < 16 ? '0' : '') + n.toString(16); }).join('');
    return x.slice(0, 8) + '-' + x.slice(8, 12) + '-' + x.slice(12, 16) + '-' + x.slice(16, 20) + '-' + x.slice(20);
  };
  App.slug = function (s, usados) {
    var base = String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'agente';
    var c = base, n = 2;
    for (var i = 0; i < 200 && usados && usados.indexOf(c) >= 0; i++) c = base.slice(0, 36) + '-' + (n++);
    return c;
  };
  /* HORAS: toda hora que se ve pasa por App.hora, que sigue Ajustes › General › «Formato de hora» (`formato_hora` de
     /api/preferencias: «24» por defecto, 20:30; «12», 8:30 p. m.). Nunca toLocaleTimeString: 'es' da 24 h y 'es-AR' 12 h.
     Se recuerda en el navegador para pintar bien antes de que llegue /api/estado. */
  var FH_CLAVE = 'oficina.formatoHora';
  App.formatoHora = function () {
    var f = App.E.estado && App.E.estado.formato_hora;
    if (f === '12' || f === '24') return f;
    try { f = localStorage.getItem(FH_CLAVE); } catch (e) { f = null; }
    return f === '12' ? '12' : '24';
  };
  App.ponerFormatoHora = function (f) {
    if (App.E.estado) App.E.estado.formato_hora = f;
    try { localStorage.setItem(FH_CLAVE, f); } catch (e) { /* no se recuerda */ }
    if (App.emit) App.emit('formatoHora');
  };
  function dos(n) { return (n < 10 ? '0' : '') + n; }
  /* horas y minutos (0–23, 0–59) → texto en el formato elegido */
  function textoHora(hh, mm) {
    if (App.formatoHora() !== '12') return dos(hh) + ':' + dos(mm);
    return ((hh % 12) || 12) + ':' + dos(mm) + '\u00a0' + (hh < 12 ? 'a.\u00a0m.' : 'p.\u00a0m.');
  }
  /* App.hora(x, zona?): x es un Date, un instante ISO o un texto «HH:MM» (como guardan las tareas); zona (IANA) opcional
     para un instante. Devuelve '' si no se entiende. */
  App.hora = function (x, zona) {
    if (x === null || x === undefined || x === '') return '';
    var m = typeof x === 'string' && /^(\d{1,2}):(\d{2})$/.exec(x);
    if (m) return textoHora(Number(m[1]) % 24, Number(m[2]));
    var d = x instanceof Date ? x : new Date(x); if (isNaN(d)) return '';
    if (zona) {
      try {
        var p = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zona }).format(d).split(':');
        return textoHora(Number(p[0]) % 24, Number(p[1]));
      } catch (e) { /* zona rara: la del sistema */ }
    }
    return textoHora(d.getHours(), d.getMinutes());
  };
  /* Solo la hora del día en el formato elegido, sin minutos (la agenda): «08» o «8 a. m.» */
  App.horaSola = function (hh) {
    if (App.formatoHora() !== '12') return dos(hh);
    return ((hh % 12) || 12) + '\u00a0' + (hh < 12 ? 'a.\u00a0m.' : 'p.\u00a0m.');
  };
  /* Campo para elegir una hora que respeta el formato elegido (el <input type="time"> sigue al sistema y no se puede
     forzar). Se usa como un input: `.value` es «HH:MM» (24 h), `.disabled`, y avisa con el evento 'change'.
     op: {valor?: 'HH:MM', etiqueta?, desactivado?, alCambiar?(valor), class?} */
  App.campoHora = function (op) {
    op = op || {};
    var doce = App.formatoHora() === '12';
    var selH = h('select.ch-h', { 'aria-label': (op.etiqueta || 'Hora') + ': hora' });
    var selM = h('select.ch-m', { 'aria-label': (op.etiqueta || 'Hora') + ': minutos' });
    var selP = doce ? h('select.ch-p', { 'aria-label': (op.etiqueta || 'Hora') + ': a. m. o p. m.' },
      h('option', { value: 'am' }, 'a.\u00a0m.'), h('option', { value: 'pm' }, 'p.\u00a0m.')) : null;
    var i;
    if (doce) for (i = 1; i <= 12; i++) selH.appendChild(h('option', { value: String(i % 12) }, String(i)));
    else for (i = 0; i < 24; i++) selH.appendChild(h('option', { value: String(i) }, dos(i)));
    for (i = 0; i < 60; i++) selM.appendChild(h('option', { value: String(i) }, dos(i)));
    var el = h('span.campo.campo-hora' + (op['class'] ? '.' + op['class'] : ''), { role: 'group', 'aria-label': op.etiqueta || 'Hora' },
      selH, h('span.ch-dos', ':'), selM, selP);
    function poner(v) {
      var m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '')) || [0, 0, 0];
      var hh = Number(m[1]) % 24, mm = Math.min(59, Number(m[2]));
      selH.value = String(doce ? hh % 12 : hh); selM.value = String(mm);
      if (selP) selP.value = hh < 12 ? 'am' : 'pm';
    }
    function leer() {
      var hh = Number(selH.value) + (selP && selP.value === 'pm' ? 12 : 0);
      return dos(hh) + ':' + dos(Number(selM.value));
    }
    Object.defineProperty(el, 'value', { get: leer, set: poner });
    Object.defineProperty(el, 'disabled', {
      get: function () { return selH.disabled; },
      set: function (si) { [selH, selM, selP].forEach(function (s) { if (s) s.disabled = !!si; }); el.classList.toggle('desactivado', !!si); }
    });
    el.focus = function () { selH.focus(); };
    poner(op.valor || '09:00');
    if (op.desactivado) el.disabled = true;
    // el 'change' de cada select sube hasta el campo: quien escucha en el campo ya lee el valor nuevo
    if (op.alCambiar) el.addEventListener('change', function () { op.alCambiar(leer()); });
    return el;
  };
  App.fecha = function (iso) {
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d)) return '';
    var hoy = new Date(), mismo = d.toDateString() === hoy.toDateString();
    return mismo ? App.hora(d) : d.toLocaleDateString('es', { day: 'numeric', month: 'short' });
  };
  App.tam = function (b) { return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; };
  App.debounce = function (fn, ms) { var t; return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); }; };

  /* Markdown seguro: se escapa todo y después se aplican las marcas. Sin HTML crudo; los enlaces solo http(s) y mailto
     (los abre el navegador del sistema); los enlaces a una ruta de archivo quedan marcados y los abre chat-rico.js. Soporta títulos, párrafos, listas anidadas y de tareas, citas, tablas,
     código, separadores, negrita, cursiva, tachado y enlaces. */
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function enlace(u, texto) { return '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + texto + '</a>'; }
  /* `![alt](src)`: imágenes de la web, `data:image/…` o rutas de archivos (de la oficina: las carga chat-rico.js).
     Cualquier otro esquema (javascript:, file:…) no es imagen y queda como texto. */
  function imagen(u, alt) {
    var a = ' alt="' + esc(alt) + '"';
    if (/^https?:\/\//i.test(u) || /^data:image\/[\w.+-]+[;,]/i.test(u)) return '<img class="md-img" src="' + esc(u) + '"' + a + ' loading="lazy">';
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^[a-z]:[\\/]/i.test(u)) return null;
    return '<img class="md-img" data-ruta="' + esc(u) + '"' + a + '>';
  }
  function enLinea(s) {
    var guardado = [];
    function guardar(html) { guardado.push(html); return '\u0000' + (guardado.length - 1) + '\u0000'; }
    s = String(s).replace(/\u0000/g, '')
      .replace(/`([^`\n]{1,500})`/g, function (_, c) { return guardar('<code>' + esc(c) + '</code>'); })
      .replace(/!\[([^\]\n]{0,300})\]\(\s*<?([^\s)>]{1,4000})>?(?:\s+"[^"\n]*")?\s*\)/g, function (m, t, u) { var img = imagen(u, t); return img ? guardar(img) : m; })
      .replace(/\[([^\]\n]{1,300})\]\(\s*<?((?:https?:\/\/|mailto:)[^\s)>]+)>?(?:\s+"[^"\n]*")?\s*\)/g, function (_, t, u) { return guardar('<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">') + t + guardar('</a>'); })
      /* `[informe.html](/ruta/al/archivo)`: un archivo, no una página; chat-rico.js lo abre si cae en la oficina */
      .replace(/\[([^\]\n]{1,300})\]\(\s*<?((?:file:\/\/)?[^\s)>:]*\/[^\s)>]*|[a-z]:[\\/][^\s)>]+)>?(?:\s+"[^"\n]*")?\s*\)/gi, function (_, t, u) { return guardar('<span class="md-archivo" data-ruta="' + esc(u.replace(/^file:\/\//i, '')) + '">') + t + guardar('</span>'); })
      .replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, function (_, u) { return guardar(enlace(u, esc(u))); })
      .replace(/(^|[\s(])(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*_])/g, function (_, a, u) { return a + guardar(enlace(u, esc(u))); });
    return esc(s)
      .replace(/\*\*(?=\S)([^\n]{1,300}?\S)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^\w])__(?=\S)([^\n]{1,300}?\S)__(?!\w)/g, '$1<b>$2</b>')
      .replace(/~~(?=\S)([^~\n]{1,300}?\S)~~/g, '<s>$1</s>')
      .replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]{0,200}?[^\s*])?\*(?![\w*])/g, function (m, a, t, i) { return t === undefined ? m : a + '<i>' + t + '</i>'; })
      .replace(/(^|[^\w])_(?=\S)([^_\n]{1,200}?\S)?_(?!\w)/g, function (m, a, t) { return t === undefined ? m : a + '<i>' + t + '</i>'; })
      .replace(/\u0000(\d+)\u0000/g, function (_, n) { return guardado[+n]; });
  }
  function celdas(l) {
    l = l.trim().replace(/^\|/, '').replace(/\|$/, '');
    return l.replace(/\\\|/g, '\u0001').split('|').map(function (c) { return c.trim().replace(/\u0001/g, '|'); });
  }
  var RE_SEP_TABLA = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
  var RE_ITEM = /^(\s*)([-*+•]|\d{1,9}[.)])\s+(.*)$/;
  App.markdown = function (texto) {
    var lineas = String(texto || '').replace(/\r\n?/g, '\n').split('\n'), out = [], parrafo = [], listas = [];
    function cerrarP() { if (parrafo.length) { out.push('<p>' + parrafo.map(enLinea).join('<br>') + '</p>'); parrafo = []; } }
    function cerrarL(hasta) {
      hasta = hasta || 0;
      while (listas.length > hasta) out.push('</li></' + listas.pop().tipo + '>');
    }
    function cerrarTodo() { cerrarP(); cerrarL(); }
    function item(m) {
      var ind = m[1].replace(/\t/g, '    ').length, tipo = /\d/.test(m[2]) ? 'ol' : 'ul', cont = m[3];
      while (listas.length && ind < listas[listas.length - 1].ind) cerrarL(listas.length - 1);
      var tope = listas[listas.length - 1];
      if (tope && ind === tope.ind && tope.tipo !== tipo) { cerrarL(listas.length - 1); tope = listas[listas.length - 1]; }
      if (!tope || ind > tope.ind) {
        var ini = tipo === 'ol' ? parseInt(m[2], 10) : 1;
        out.push('<' + tipo + (ini !== 1 ? ' start="' + ini + '"' : '') + '>');
        listas.push({ tipo: tipo, ind: ind });
      } else out.push('</li>');
      var t = /^\[([ xX])\]\s+(.*)$/.exec(cont);
      if (t) out.push('<li class="tarea"><input type="checkbox" disabled' + (t[1] !== ' ' ? ' checked' : '') + '> ' + enLinea(t[2]));
      else out.push('<li>' + enLinea(cont));
    }
    for (var i = 0; i < lineas.length; i++) {
      var l = lineas[i], m;
      if ((m = /^\s*(```+|~~~+)\s*([\w+#.-]{0,30})/.exec(l))) {
        cerrarTodo();
        var cerca = m[1], cod = [];
        for (i++; i < lineas.length && lineas[i].trim().indexOf(cerca) !== 0; i++) cod.push(lineas[i]);
        out.push('<div class="md-codigo" data-lang="' + esc(m[2].toLowerCase()) + '"><pre><code>' + esc(cod.join('\n')) + '</code></pre></div>');
        continue;
      }
      if (!l.trim()) { cerrarP(); if (listas.length && !(i + 1 < lineas.length && (RE_ITEM.test(lineas[i + 1]) || /^\s{2,}\S/.test(lineas[i + 1])))) cerrarL(); continue; }
      if ((m = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l))) { cerrarTodo(); var n = Math.min(m[1].length + 1, 5); out.push('<h' + n + '>' + enLinea(m[2]) + '</h' + n + '>'); continue; }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l)) { cerrarTodo(); out.push('<hr>'); continue; }
      if (/^\s{0,3}>/.test(l)) {
        cerrarTodo();
        var cita = [];
        for (; i < lineas.length && /^\s{0,3}>/.test(lineas[i]); i++) cita.push(lineas[i].replace(/^\s{0,3}>\s?/, ''));
        i--;
        out.push('<blockquote>' + App.markdown(cita.join('\n')) + '</blockquote>');
        continue;
      }
      if (l.indexOf('|') >= 0 && i + 1 < lineas.length && RE_SEP_TABLA.test(lineas[i + 1]) && lineas[i + 1].indexOf('-') >= 0) {
        cerrarTodo();
        var cab = celdas(l), alin = celdas(lineas[i + 1]).map(function (c) { return /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''; });
        function fila(cs, tag) {
          return '<tr>' + cab.map(function (_, k) { var a = alin[k] ? ' style="text-align:' + alin[k] + '"' : ''; return '<' + tag + a + '>' + enLinea(cs[k] || '') + '</' + tag + '>'; }).join('') + '</tr>';
        }
        var filas = [];
        for (i += 2; i < lineas.length && lineas[i].trim() && lineas[i].indexOf('|') >= 0; i++) filas.push(fila(celdas(lineas[i]), 'td'));
        i--;
        out.push('<div class="md-tabla"><table><thead>' + fila(cab, 'th') + '</thead><tbody>' + filas.join('') + '</tbody></table></div>');
        continue;
      }
      if ((m = RE_ITEM.exec(l))) { cerrarP(); item(m); continue; }
      if (listas.length && /^\s+\S/.test(l)) { out.push('<br>' + enLinea(l.trim())); continue; }
      cerrarL(); parrafo.push(l);
    }
    cerrarTodo();
    return out.join('');
  };
  App.htmlSeguro = function (el, html) {   // solo con salida de App.markdown
    el.innerHTML = html; el.classList.add('md');
    if (App.ChatRico) App.ChatRico.hidratar(el);   // imágenes de la oficina, botones de código y artefactos
    return el;
  };

  /* ---------- bajar archivos ----------
     Los visores muestran el archivo, pero quien usa la oficina desde otra compu no puede abrir la ruta local: «Descargar»
     lo baja con su nombre. Si se sabe su ruta en la oficina (`rel`), se pide entero a /api/oficina/descarga (la vista
     previa puede venir cortada); si no, se baja lo que ya está en memoria (texto, base64 o una URL data:/blob:). */
  function bajarBlob(blob, nombre) {
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: nombre || 'archivo' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }
  function bytesDe(b64) {
    var bin = atob(b64), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  /* lo que la oficina armó en su disco (exportar, mudanza), por partes desde /api/bajadas/:id (bajadas.ts) */
  App.bajarArmado = function (r) {
    if (!r || !r.bajada) { App.aviso('No se pudo bajar el archivo.', true); return Promise.resolve(); }
    var partes = [], txt = h('span', ' Bajando «' + (r.nombre || 'archivo') + '»…');
    var espera = h('div.tostadas', h('div.tostada', h('span.giro'), txt));
    document.body.appendChild(espera);
    function parte(desde) {
      return App.api.get('/api/bajadas/' + encodeURIComponent(r.bajada), { desde: desde || undefined }).then(function (p) {
        partes.push(bytesDe(p.base64));
        if (p.tam) txt.textContent = ' Bajando «' + p.nombre + '»… ' + Math.round(Math.min(1, (p.desde + partes[partes.length - 1].length) / p.tam) * 100) + ' %';
        if (p.fin) return p.nombre;
        return parte(p.desde + partes[partes.length - 1].length);
      });
    }
    return parte(0).then(function (nombre) {
      espera.remove();
      bajarBlob(new Blob(partes, { type: 'application/octet-stream' }), nombre || r.nombre);
    }).catch(function (e) { espera.remove(); App.fallo(e); });
  };
  App.bajarContenido = function (c) {
    bajarBlob(new Blob([bytesDe(c.base64)], { type: c.mime || 'application/octet-stream' }), c.nombre);
  };
  /* op: {nombre, rel?, texto?, truncado?, base64?, mime?, url?} */
  App.descargar = function (op) {
    var nombre = op.nombre || 'archivo';
    if (op.rel) return App.api.get('/api/oficina/descarga', { ruta: op.rel }).then(App.bajarContenido).catch(App.fallo);
    if (op.base64) { App.bajarContenido({ nombre: nombre, mime: op.mime, base64: op.base64 }); return; }
    if (typeof op.texto === 'string' && !op.truncado) { bajarBlob(new Blob([op.texto], { type: (op.mime || 'text/plain') + ';charset=utf-8' }), nombre); return; }
    if (op.url) {
      return fetch(op.url).then(function (r) { if (!r.ok) throw new Error(); return r.blob(); })
        .then(function (b) { bajarBlob(b, nombre); }, function () { App.aviso('No se pudo bajar el archivo.', true); });
    }
    App.aviso('No se pudo bajar el archivo completo.', true);
  };
  App.botonDescargar = function (op) {
    return h('button.btn', { title: 'Bajar el archivo a esta compu', onclick: function () { App.descargar(op); } }, App.icono('bajar'), 'Descargar');
  };

  /* visor de documentos dentro de la app: markdown formateado (con opción de ver el texto) o texto plano */
  App.esMarkdown = function (nombre) { return /\.(md|markdown|mdown|mkd)$/i.test(nombre || ''); };
  App.verDocumento = function (op) {
    var md = op.markdown !== false && App.esMarkdown(op.nombre), crudo = !md;
    var hj = App.visor({ titulo: op.titulo || op.nombre || 'Documento', ancho: 820, alto: '86vh' });
    hj.el.classList.add('hoja-doc');
    var vista = h('div.md-doc');
    function pintar() {
      App.vaciar(vista);
      if (crudo) { vista.classList.remove('md'); vista.appendChild(h('pre.md-crudo', op.texto || '')); }
      else App.htmlSeguro(vista, App.markdown(op.texto || ''));
      if (op.truncado) vista.appendChild(h('div.ayuda.doc-truncado', 'El archivo es largo: se muestra solo el principio.'));
      if (alternar) alternar.textContent = crudo ? 'Ver formateado' : 'Ver texto';
    }
    var alternar = md ? h('button.btn.izq', { onclick: function () { crudo = !crudo; pintar(); hj.cuerpo.scrollTop = 0; } }) : null;
    hj.cuerpo.appendChild(vista);
    App.add(hj.pie, alternar,
      h('button.btn', { onclick: function () {
        App.copiarTexto(op.texto || '');
      } }, 'Copiar'),
      App.botonDescargar({ nombre: op.nombre || op.titulo, rel: op.rel, texto: op.texto, truncado: op.truncado, mime: md ? 'text/markdown' : null }),
      App.nativo.disco && op.ruta ? h('button.btn', { onclick: function () { App.nativo.abrir(op.ruta); } }, App.icono('abrir'), 'Abrir con otra app') : null,
      App.boton.listo(hj, 'Cerrar'));
    pintar();
    return hj;
  };
  function textoDe(c) {
    if (typeof c.texto === 'string') return c.texto;
    if (!c.base64) return null;
    try {
      var bin = atob(c.base64), arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(arr);
    } catch (e) { return null; }
  }
  /* abre un archivo de la oficina (ruta relativa) con el visor que le toque: el mismo del chat para todo */
  App.abrirArchivoOficina = function (rel) {
    if (App.ChatRico) return App.ChatRico.abrirArchivo(rel);
    return App.api.get('/api/oficina/archivo', { ruta: rel }).then(App.abrirContenido).catch(App.fallo);
  };
  App.abrirMarkdownOficina = App.abrirArchivoOficina;

  /* abre un {nombre, mime, base64 | texto, ruta} devuelto por el backend, con el mismo visor que el chat:
     markdown formateado, imágenes en grande, HTML/SVG/mermaid dibujados y el resto del texto como código.
     Solo lo que la app no sabe mostrar (PDF, Word…) va a otra app o al navegador. */
  var EXT_TEXTO = /\.(txt|json|csv|tsv|log|xml|ya?ml|js|mjs|cjs|ts|tsx|jsx|css|py|sh|sql|toml|ini|env)$/i;
  var EXT_IMAGEN = /\.(png|jpe?g|gif|webp)$/i;
  var EXT_ARTEFACTO = { html: 'html', htm: 'html', svg: 'svg', mmd: 'mermaid', mermaid: 'mermaid' };
  App.abrirContenido = function (c) {
    var nombre = c.nombre || '', m = /\.([a-z0-9]+)$/i.exec(nombre), ext = m ? m[1].toLowerCase() : '';
    var CR = App.ChatRico;
    if (App.esMarkdown(nombre)) {
      var t = textoDe(c);
      if (t !== null) { App.verDocumento({ nombre: nombre, texto: t, ruta: c.ruta, rel: c.rel, truncado: c.truncado }); return; }
    }
    if (CR && EXT_IMAGEN.test(nombre) && c.base64) { CR.verImagen('data:' + (c.mime || 'image/' + ext) + ';base64,' + c.base64, nombre, c.rel); return; }
    if (CR && EXT_ARTEFACTO[ext]) {
      // una página de la oficina se vuelve a pedir por su ruta para dibujarla con su CSS, JS e imágenes
      var rel = !c.rel && EXT_ARTEFACTO[ext] === 'html' && c.ruta ? CR.relOficina(c.ruta) : null;
      if (rel) { CR.abrirArchivo(rel); return; }
      var cod = textoDe(c);
      if (cod !== null) { CR.verArtefacto({ tipo: EXT_ARTEFACTO[ext], codigo: cod, titulo: nombre, nombre: nombre, ruta: c.ruta, rel: c.rel }); return; }
    }
    if (typeof c.texto === 'string' || EXT_TEXTO.test(nombre)) {
      var tx = textoDe(c);
      if (tx !== null) { App.verDocumento({ nombre: nombre, texto: tx, ruta: c.ruta, rel: c.rel, truncado: c.truncado, markdown: false }); return; }
    }
    if (App.nativo.disco && c.ruta) { App.nativo.abrir(c.ruta); return; }
    // desde el navegador (puede ser otra compu): lo que la app no muestra se baja entero si está en la oficina
    if (!c.base64 && c.rel) { App.descargar({ nombre: nombre, rel: c.rel }); return; }
    if (!c.base64 && c.sinVista) { App.aviso('La app no sabe mostrar este tipo de archivo. Está en: ' + (c.ruta || ''), true); return; }
    if (!c.base64) { App.aviso('El archivo es muy grande para abrirlo desde el navegador. Está en: ' + (c.ruta || ''), true); return; }
    // El PDF se ve dentro del navegador; el resto se baja. window.open sobre un blob baja sin nombre (usa el UUID de la
    // URL, sin extensión), así que para bajar usamos un ancla con download, que conserva c.nombre.
    if (ext !== 'pdf') { App.bajarContenido(c); return; }
    var url = URL.createObjectURL(new Blob([bytesDe(c.base64)], { type: c.mime || 'application/pdf' }));
    if (!window.open(url, '_blank')) App.bajarContenido(c);
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  };

  /* ---------- archivos para un agente («hacé algo con esta foto») ----------
     En el chat, al arrancar una corrida y en las tareas. Se eligen con el botón, se arrastran o se pegan; viajan en base64
     (`archivos: [{nombre, base64}]`) y el backend los guarda en archivos/adjuntos/ y le pasa las rutas al agente. */
  var ADJ_MAX = 10, ADJ_MB = 25, ADJ_ENCABEZADO = 'Archivos adjuntos (leelos con Read antes de responder):';
  var ADJ_IMAGEN = /\.(png|jpe?g|gif|webp|heic|bmp|svg)$/i;
  /* tipos que la Biblioteca sabe leer (TipoArchivo.soportados del backend) */
  var ADJ_BIBLIOTECA = /\.(pdf|docx?|rtf|pages|odt|txt|md|csv|tsv|json|html?|png|jpe?g|gif|webp|heic)$/i;
  App.sirveBiblioteca = function (nombre) { return ADJ_BIBLIOTECA.test(nombre || ''); };
  var ADJ_CLAVE_BIBLIOTECA = 'hq-adjuntos-biblioteca';
  App.Adjuntos = function (opc) {
    opc = opc || {};
    var archivos = [], urls = [];
    var err = opc.error || h('div.error-txt');
    var sel = h('input.oculto', { type: 'file', multiple: true });
    var lista = h('div.adjuntos');
    /* «Guardar también en la biblioteca»: se recuerda entre envíos; solo aparece si hay algún archivo que la Biblioteca lee */
    var aBiblioteca = false;
    try { aBiblioteca = localStorage.getItem(ADJ_CLAVE_BIBLIOTECA) === '1'; } catch (x) { /* sin almacenamiento: apagada */ }
    var casilla = h('input', { type: 'checkbox', checked: aBiblioteca, onchange: function () {
      aBiblioteca = casilla.checked;
      try { localStorage.setItem(ADJ_CLAVE_BIBLIOTECA, aBiblioteca ? '1' : '0'); } catch (x) { /* no se recuerda */ }
    } });
    var filaBiblioteca = h('label.adjuntos-biblioteca', { title: 'Además de pasárselos al agente, quedan en la Biblioteca (con su ficha) para que los consulte todo el equipo.' },
      casilla, App.icono('libro'), 'Guardar también en la biblioteca');
    var boton = h('button.btn' + (opc.texto ? '' : '.icono'), { type: 'button', title: 'Adjuntar archivos (también podés arrastrarlos o pegarlos)',
      onclick: function () { sel.click(); } }, App.icono('clip'), opc.texto || null);
    function total() { return archivos.reduce(function (n, f) { return n + f.size; }, 0); }
    function agregar(files) {
      err.textContent = '';
      Array.prototype.forEach.call(files || [], function (f) {
        if (archivos.length >= (opc.max || ADJ_MAX)) { err.textContent = 'Máximo ' + (opc.max || ADJ_MAX) + ' archivos por vez.'; return; }
        if (total() + f.size > ADJ_MB * 1048576) { err.textContent = 'Los archivos pueden pesar hasta ' + ADJ_MB + ' MB en total.'; return; }
        archivos.push(f);
      });
      pintar();
      if (opc.alCambiar) opc.alCambiar();
    }
    function pintar() {
      urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = [];
      App.vaciar(lista);
      archivos.forEach(function (f, i) {
        var mini = null;
        if (/^image\//.test(f.type)) { var u = URL.createObjectURL(f); urls.push(u); mini = h('img', { src: u, alt: '' }); }
        lista.appendChild(h('div.adjunto', { title: f.name + ' · ' + App.tam(f.size) }, mini || App.icono('clip'), h('span', f.name),
          h('button.btn.fantasma.chico.icono', { type: 'button', title: 'Sacar', onclick: function () { archivos.splice(i, 1); pintar(); if (opc.alCambiar) opc.alCambiar(); } }, App.icono('cerrar'))));
      });
      if (archivos.some(function (f) { return ADJ_BIBLIOTECA.test(f.name); })) lista.appendChild(filaBiblioteca);
      lista.classList.toggle('oculto', !archivos.length);
    }
    /* después de mandarlos: copia en la Biblioteca (compartido) los que sabe leer, uno por uno, y avisa cómo fue */
    function guardarEnBiblioteca(leidos) {
      if (!aBiblioteca || !leidos || !leidos.length) return Promise.resolve();
      var sirven = leidos.filter(function (a) { return ADJ_BIBLIOTECA.test(a.nombre); });
      var otros = leidos.length - sirven.length, ok = 0, ya = 0, reemplazados = [], fallas = [];
      return sirven.reduce(function (p, a) {
        return p.then(function () {
          return App.api.post('/api/archivos', { nombre: a.nombre, base64: a.base64 })
            .then(function (r) { if (r.duplicado) ya++; else if (r.reemplazado) reemplazados.push(a.nombre); else ok++; })
            .catch(function (e) { fallas.push(a.nombre + ': ' + e.message); });
        });
      }, Promise.resolve()).then(function () {
        var partes = [];
        if (ok) partes.push(ok === 1 ? 'Guardé 1 archivo en la biblioteca.' : 'Guardé ' + ok + ' archivos en la biblioteca.');
        if (ya) partes.push(ya === 1 ? '1 ya estaba.' : ya + ' ya estaban.');
        if (reemplazados.length) partes.push('Reemplacé en la biblioteca ' + reemplazados.join(', ') + ' (había otro con el mismo nombre).');
        if (otros) partes.push(otros === 1 ? '1 no es de un tipo que la biblioteca lea.' : otros + ' no son de un tipo que la biblioteca lea.');
        if (fallas.length) partes.push('No pude guardar ' + fallas.join(' · '));
        if (partes.length) App.aviso(partes.join(' '), fallas.length > 0);
      });
    }
    sel.addEventListener('change', function () { agregar(sel.files); sel.value = ''; });
    function leer(f) {
      return new Promise(function (res, rej) {
        var fr = new FileReader();
        fr.onload = function () { var s2 = String(fr.result || ''); res({ nombre: f.name || 'archivo', base64: s2.slice(s2.indexOf(',') + 1) }); };
        fr.onerror = function () { rej(new Error('No pude leer «' + f.name + '».')); };
        fr.readAsDataURL(f);
      });
    }
    /* arrastrar y soltar (y pegar, en un campo de texto) sobre `el` */
    function zona(el, campo) {
      el.addEventListener('dragover', function (e) {
        if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) { e.preventDefault(); el.classList.add('soltando'); }
      });
      el.addEventListener('dragleave', function (e) { if (!el.contains(e.relatedTarget)) el.classList.remove('soltando'); });
      el.addEventListener('drop', function (e) {
        el.classList.remove('soltando');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); agregar(e.dataTransfer.files); }
      });
      if (campo) campo.addEventListener('paste', function (e) {
        var fs = e.clipboardData && e.clipboardData.files;
        if (fs && fs.length) {
          e.preventDefault();
          // una captura pegada llega como «image.png»: le ponemos fecha para que no se pisen los nombres
          agregar(Array.prototype.map.call(fs, function (f) {
            if (f.name && f.name !== 'image.png') return f;
            var n = 'captura-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.png';
            try { return new File([f], n, { type: f.type }); } catch (x) { return f; }
          }));
        }
      });
    }
    pintar();
    return {
      boton: boton, lista: lista, input: sel, error: err, zona: zona, agregar: agregar,
      hay: function () { return archivos.length > 0; },
      nombres: function () { return archivos.map(function (f) { return f.name; }); },
      leer: function () { return Promise.all(archivos.map(leer)); },
      guardarEnBiblioteca: guardarEnBiblioteca,
      vaciar: function () { archivos = []; pintar(); }
    };
  };
  /* separa el bloque de adjuntos que el backend agrega al final de un mensaje: {texto, rutas} */
  App.Adjuntos.separar = function (t) {
    t = String(t || '');
    var i = t.indexOf(ADJ_ENCABEZADO);
    if (i < 0) return { texto: t, rutas: [] };
    var rutas = t.slice(i + ADJ_ENCABEZADO.length).split('\n').filter(function (l) { return /^- archivos\/adjuntos\//.test(l); })
      .map(function (l) { return l.slice(2).trim(); });
    return { texto: t.slice(0, i).replace(/\s+$/, ''), rutas: rutas };
  };
  /* chips de archivos ya guardados en la oficina (rutas relativas): miniatura si es imagen; clic para abrir */
  App.Adjuntos.chips = function (rutas, quitar) {
    return h('div.adjuntos', (rutas || []).map(function (r) {
      var nombre = r.split('/').pop(), mini = null;
      if (ADJ_IMAGEN.test(nombre)) {
        mini = h('img', { alt: '' });
        App.api.get('/api/oficina/archivo', { ruta: r }).then(function (c) { if (c.base64) mini.src = 'data:' + c.mime + ';base64,' + c.base64; }).catch(function () {});
      }
      return h('div.adjunto.guardado', { title: r, onclick: function () {
        App.api.get('/api/oficina/archivo', { ruta: r }).then(function (c) {
          App.abrirContenido({ nombre: nombre, mime: c.mime, base64: c.base64, ruta: c.ruta });
        }).catch(function () { App.aviso('No pude abrir ' + nombre + '. Está en la carpeta de la oficina: ' + r, true); });
      } }, mini || App.icono('clip'), h('span', nombre),
      quitar ? h('button.btn.fantasma.chico.icono', { type: 'button', title: 'Sacar de la tarea', onclick: function (e) { e.stopPropagation(); quitar(r); } }, App.icono('cerrar')) : null);
    }));
  };

  /* Las fotos que mandaste, grandes dentro de tu burbuja (como WhatsApp): una sola, ancha; varias, de a dos y hasta cuatro,
     la última con «+N». `items`: [{nombre, ruta}] (guardadas en la oficina) o [{nombre, src}] (recién mandadas, todavía sin
     ruta) o [{nombre}] (solo el nombre). Devuelve {fotos, otros}: la grilla (o null) y los chips del resto de los archivos. */
  var ADJ_SE_VE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;   // heic no lo dibuja el navegador: va como chip
  App.Adjuntos.galeria = function (items) {
    items = items || [];
    var fotos = items.filter(function (i) { return ADJ_SE_VE.test(i.nombre || '') && (i.ruta || i.src); });
    var otros = items.filter(function (i) { return fotos.indexOf(i) < 0; });
    var conRuta = otros.filter(function (i) { return i.ruta; }).map(function (i) { return i.ruta; });
    var sinRuta = otros.filter(function (i) { return !i.ruta; });
    var chips = conRuta.length ? App.Adjuntos.chips(conRuta) : null;
    if (sinRuta.length) {
      chips = chips || h('div.adjuntos');
      sinRuta.forEach(function (i) { chips.appendChild(h('div.adjunto', App.icono('clip'), h('span', i.nombre))); });
    }
    if (!fotos.length) return { fotos: null, otros: chips };
    var MAX = 4, ven = fotos.slice(0, MAX), resto = fotos.length - ven.length;
    var grilla = h('div.adj-fotos.n' + Math.min(ven.length, 4));
    ven.forEach(function (f, k) {
      var img = h('img', { alt: f.nombre });
      var celda = h('button.adj-foto', { type: 'button', title: f.nombre, 'aria-label': 'Ver ' + f.nombre, onclick: function (e) {
        e.stopPropagation();
        if (img.src && App.ChatRico) App.ChatRico.verImagen(img.src, f.nombre, f.ruta);
      } }, img, k === ven.length - 1 && resto > 0 ? h('span.adj-foto-mas', '+' + resto) : null);
      img.addEventListener('error', function () { celda.classList.add('sin-vista'); celda.appendChild(h('span.adj-foto-nom', App.icono('clip'), f.nombre)); });
      if (f.src) img.src = f.src;
      else if (App.ChatRico && App.ChatRico.cargarImagen) App.ChatRico.cargarImagen(f.ruta).then(function (src) { img.src = src; }, function () { img.dispatchEvent(new Event('error')); });
      grilla.appendChild(celda);
    });
    return { fotos: grilla, otros: chips };
  };
  /* para un mensaje recién mandado: las fotos que leyó el campo de adjuntos ({nombre, base64}), como {nombre, src} */
  var ADJ_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' };
  App.Adjuntos.fotosLeidas = function (leidos) {
    return (leidos || []).filter(function (a) { return ADJ_SE_VE.test(a.nombre || ''); }).map(function (a) {
      return { nombre: a.nombre, src: 'data:' + ADJ_MIME[a.nombre.split('.').pop().toLowerCase()] + ';base64,' + a.base64 };
    });
  };

  /* imagen de retrato con carga diferida. Al pasar el mouse dice quién es y qué hace (donde se ve la cara sola) */
  App.retratoImg = function (agente, clase, tam) {
    var img = h('img.' + (clase || 'retrato'), { alt: '' });
    if (agente.nombre) img.title = agente.nombre + (agente.rol ? ' · ' + agente.rol : '');
    App.Pixel.retrato(agente.avatar, agente.id, tam || 96).then(function (u) { img.src = u; }).catch(function () {});
    return img;
  };

  /* LA forma de mostrar a alguien del equipo: la cara, el nombre y su rol chiquito debajo, para saber quién hace qué sin
     tener que acordarse. Va igual en los chips para elegir, en las reuniones, en las tablas y en las fichas.
     op: {nombre?: otro texto en vez del nombre, rol?: otro texto en vez del rol, sinRol?: bool, cara?: clase de la imagen
     (retrato-mini), tam?: px del retrato}.
     `a` es el agente (o un {id, nombre} si ya no está: sin cara). */
  App.persona = function (a, op) {
    op = op || {};
    var nombre = op.nombre || a.nombre || a.id || '';
    var rol = op.sinRol ? '' : (op.rol || a.rol || '');
    var cara = a.avatar || (App.agente && App.agente(a.id)) ? App.retratoImg(a, op.cara || 'retrato-mini', op.tam || 48) : null;
    if (cara) cara.title = '';
    return h('span.persona-et', { title: rol ? nombre + ' · ' + rol : '' }, cara,
      h('span.persona-et-txt', h('span.persona-et-nom', nombre), rol ? h('span.persona-et-rol', rol) : null));
  };

  /* eventos simples */
  var subs = {};
  App.on = function (ev, fn) { (subs[ev] = subs[ev] || []).push(fn); };
  App.emit = function (ev, d) { (subs[ev] || []).slice().forEach(function (fn) { try { fn(d); } catch (e) { console.error(e); } }); };
})();
