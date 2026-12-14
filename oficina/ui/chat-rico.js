/* Chat rico, como Claude Code: imágenes en línea, bloques de código con Copiar, artefactos (HTML, SVG, mermaid) en un
   visor aislado, los pasos del agente (herramientas y textos intermedios) plegados y tarjetas de los archivos que escribió.
   Se engancha en App.htmlSeguro (todo lo que pasa por App.markdown) y lo usan el chat y las reuniones. */
(function () {
  'use strict';
  var h = App.h;

  /* ---------------- rutas de la oficina ---------------- */
  function normal(p) { return String(p || '').replace(/\\/g, '/'); }
  function absoluta(ruta) {
    var p = normal(ruta).replace(/^file:\/\//i, '');
    try { p = decodeURI(p); } catch (e) {}
    return p;
  }
  function esAbsoluta(p) { return p.charAt(0) === '/' || /^[a-z]:\//i.test(p); }
  function bajo(base, p) {
    base = normal(base).replace(/\/+$/, '');
    if (!base) return null;
    var win = /^[a-z]:\//i.test(base);
    var a = win ? p.toLowerCase() : p, b = win ? base.toLowerCase() : base;
    return a.indexOf(b + '/') === 0 ? p.slice(base.length + 1) : null;
  }
  /* ruta para pedirle al backend: relativa a la oficina activa, absoluta si cae en una de sus carpetas de trabajo (nada
     oculto, como .git o .env), o null si cae afuera (o no se puede saber) */
  function relOficina(ruta) {
    var p = absoluta(ruta);
    if (!esAbsoluta(p)) {
      p = p.replace(/^(\.\/)+/, '');
      return p && p.split('/').indexOf('..') < 0 ? p : null;
    }
    var rel = bajo(App.E.carpeta, p);
    if (rel !== null) return rel;
    var cs = (App.E.oficina && App.E.oficina.carpetasTrabajo) || [];
    for (var i = 0; i < cs.length; i++) {
      var r = bajo(cs[i].ruta, p);
      if (r !== null) return r.split('/').some(function (x) { return x === '..' || x.charAt(0) === '.'; }) ? null : p;
    }
    return null;
  }
  /* botón para sumar como carpeta de trabajo la carpeta de un archivo que quedó afuera; `listo(rel)` al agregarla */
  function botonTrabajo(ruta, listo) {
    var p = absoluta(ruta);
    if (!esAbsoluta(p) || !App.agregarCarpetaTrabajo) return null;
    var dir = p.split('/').slice(0, -1).join('/') || '/';
    return h('button.md-trabajo', { type: 'button', title: 'Que los agentes trabajen en esa carpeta y la app pueda mostrar lo que hay ahí',
      onclick: function (e) {
        e.stopPropagation();
        App.agregarCarpetaTrabajo(dir).then(function (c) {
          if (!c) return;
          var rel = relOficina(p);
          if (rel !== null) listo(rel); else App.aviso('Esa carpeta no incluye este archivo: elegí una carpeta que lo contenga.', true);
        });
      } }, App.icono('carpeta'), 'Agregar carpeta de trabajo');
  }
  function ext(nombre) { var m = /\.([a-z0-9]+)$/i.exec(nombre || ''); return m ? m[1].toLowerCase() : ''; }
  var EXT_IMAGEN = { png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1 };
  var EXT_ARTEFACTO = { html: 'html', htm: 'html', svg: 'svg', mmd: 'mermaid', mermaid: 'mermaid' };

  /* ---------------- artefactos ---------------- */
  /* El código del agente corre en un iframe sandbox (sin allow-same-origin: origen opaco, no ve la app ni sus datos) y con
     una CSP que no deja hablar con la API local (connect-src solo https:, sin formularios ni iframes). Puede cargar
     librerías de CDNs por https. */
  var CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; " +
    "img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; " +
    "form-action 'none'; frame-src 'none'; base-uri 'none'";
  var META = '<meta http-equiv="Content-Security-Policy" content="' + CSP + '"><meta charset="utf-8">';
  var MERMAID = 'https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs';
  function escHTML(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function documento(tipo, codigo) {
    if (tipo === 'html') {
      // la CSP va primera en el <head>: una meta posterior del agente solo puede restringir más, nunca aflojar
      if (/<head[\s>]/i.test(codigo)) return codigo.replace(/<head(\s[^>]*)?>/i, function (m) { return m + META; });
      if (/<html[\s>]/i.test(codigo)) return codigo.replace(/<html(\s[^>]*)?>/i, function (m) { return m + '<head>' + META + '</head>'; });
      return '<!doctype html><html><head>' + META + '</head><body>' + codigo + '</body></html>';
    }
    var estilo = '<style>html,body{margin:0;height:100%;background:#fff}body{display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;font:14px system-ui,sans-serif}svg{max-width:100%;height:auto}</style>';
    if (tipo === 'svg') return '<!doctype html><html><head>' + META + estilo + '</head><body>' + codigo + '</body></html>';
    // mermaid
    return '<!doctype html><html><head>' + META + estilo + '<style>body{display:block}pre.mermaid{width:100%;margin:0;text-align:center}pre.mermaid svg{max-width:100%!important;height:auto}</style></head><body><pre class="mermaid">' + escHTML(codigo) + '</pre>' +
      '<script type="module">import m from "' + MERMAID + '";m.initialize({startOnLoad:false,securityLevel:"strict"});' +
      'm.run().catch(function(e){document.body.textContent="No se pudo dibujar el diagrama: "+(e&&e.message||e)});</script>' +
      '<noscript>Hace falta internet para dibujar el diagrama.</noscript></body></html>';
  }
  function tituloDe(tipo, codigo) {
    var m = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(codigo) || /<h1[^>]*>([^<]{1,120})<\/h1>/i.exec(codigo);
    if (m) return m[1].trim();
    return tipo === 'html' ? 'Página' : tipo === 'svg' ? 'Gráfico' : 'Diagrama';
  }
  function iframe(tipo, codigo) {
    var f = h('iframe.artefacto-marco', { title: 'Vista del artefacto' });
    // popups: los links target="_blank" abren en el navegador, y sin heredar el sandbox (si no, la página de destino no anda)
    f.setAttribute('sandbox', 'allow-scripts allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.srcdoc = documento(tipo, codigo);
    return f;
  }
  function copiar(texto) {
    App.copiarTexto(texto);
  }

  /* nombre para bajar un artefacto del chat que no es un archivo: «Página.html», «Gráfico.svg» */
  var MIME = { html: 'text/html', svg: 'image/svg+xml', mermaid: 'text/plain' };
  var EXT_TIPO = { html: '.html', svg: '.svg', mermaid: '.mmd' };
  function nombreDe(tipo, titulo) {
    var base = String(titulo || 'artefacto').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().slice(0, 80) || 'artefacto';
    return /\.[a-z0-9]{2,8}$/i.test(base) ? base : base + EXT_TIPO[tipo];
  }

  /* visor grande: vista / código, copiar y abrir el archivo con otra app si lo hay */
  /* `op.vista`: lo que se dibuja, si no es el código mismo (una página de la oficina empaquetada con su CSS e imágenes) */
  function verArtefacto(op) {
    var tipo = op.tipo, codigo = op.codigo || '', vista = op.vista || codigo;
    var charla = tipo === 'html' ? charlaDe(op.desde) : null;   // la charla donde llegó: ahí va lo que la página mande
    var hj = App.visor({ titulo: op.titulo || tituloDe(tipo, codigo), ancho: 1040, alto: '90vh' });
    hj.el.classList.add('hoja-artefacto');
    var verCodigo = false, marco = null;
    function pintar() {
      App.vaciar(hj.cuerpo);
      marco = verCodigo ? null : iframe(tipo, vista);
      hj.cuerpo.appendChild(marco || h('pre.artefacto-codigo', codigo));
      alternar.textContent = verCodigo ? 'Ver vista' : 'Ver código';
    }
    /* La página puede mandar UNA cosa de vuelta: un texto a la charla, con
       parent.postMessage({ oficina: 'responder', texto: '…' }, '*'). Nada más llega a la app; al mandarlo, se cierra. */
    if (charla) {
      var alMensaje = function (e) {
        if (!hj.el.isConnected) { window.removeEventListener('message', alMensaje); return; }
        if (!marco || e.source !== marco.contentWindow) return;
        var d = e.data;
        if (!d || typeof d !== 'object' || d.oficina !== 'responder' || typeof d.texto !== 'string') return;
        window.removeEventListener('message', alMensaje);
        if (responder(charla, d.texto)) hj.cerrar();
      };
      window.addEventListener('message', alMensaje);
    }
    var alternar = h('button.btn', { onclick: function () { verCodigo = !verCodigo; pintar(); } });
    /* a la vista: ver el código, descargar y cerrar; recargar, copiar y abrir con otra app, en «⋯» */
    App.add(hj.pie, App.acciones([alternar], [
      App.botonDescargar({ nombre: op.nombre || nombreDe(tipo, op.titulo || tituloDe(tipo, codigo)), rel: op.rel, texto: codigo, mime: MIME[tipo] }),
      App.boton.listo(hj, 'Cerrar')], { mas: [
        { texto: 'Recargar', icono: 'recargar', accion: function () { pintar(); } },
        { texto: 'Copiar', icono: 'copiar', accion: function () { copiar(codigo); } },
        App.nativo.disco && op.ruta ? { texto: 'Abrir con otra app', icono: 'abrir', accion: function () { App.nativo.abrir(op.ruta); } } : null].filter(Boolean),
      nota: tipo === 'mermaid' ? 'El diagrama se dibuja con mermaid (necesita internet).' : null }));
    pintar();
    return hj;
  }

  /* imagen en grande */
  function verImagen(src, titulo, rel) {
    var hj = App.visor({ titulo: titulo || 'Imagen', ancho: 1000, alto: '88vh' });
    hj.el.classList.add('hoja-imagen');
    hj.cuerpo.appendChild(h('img.imagen-grande', { src: src, alt: titulo || '' }));
    App.add(hj.pie, App.botonDescargar({ nombre: titulo || 'imagen', rel: rel, url: src }), App.boton.listo(hj, 'Cerrar'));
  }

  /* ---------------- archivos de la oficina ---------------- */
  var cacheImg = {};
  function cargarImagen(rel) {
    if (!cacheImg[rel]) {
      cacheImg[rel] = App.api.get('/api/oficina/archivo', { ruta: rel }).then(function (c) {
        // el backend manda los .svg como texto: se convierten acá en imagen
        if (!c.base64 && typeof c.texto === 'string' && ext(rel) === 'svg' && !c.truncado) {
          var src = svgComoImagen(c.texto);
          if (src) return src;
        }
        if (!c.base64) throw new Error('sin vista');
        return 'data:' + c.mime + ';base64,' + c.base64;
      });
      cacheImg[rel].catch(function () { delete cacheImg[rel]; });
    }
    return cacheImg[rel];
  }
  /* abre un archivo de la oficina con el visor que le toque */
  function abrirArchivo(rel, alFallar) {
    var e = ext(rel), nombre = rel.split('/').pop(), fallo = alFallar || App.fallo;
    if (EXT_IMAGEN[e]) { cargarImagen(rel).then(function (src) { verImagen(src, nombre, rel); }, fallo); return; }
    // una página se dibuja empaquetada (/api/oficina/vista): el iframe aislado no puede pedir su CSS, JS ni imágenes
    var empaquetada = EXT_ARTEFACTO[e] === 'html'
      ? App.api.get('/api/oficina/vista', { ruta: rel }).then(function (r) { return r.vista; }, function () { return null; })
      : Promise.resolve(null);
    Promise.all([App.api.get('/api/oficina/archivo', { ruta: rel }), empaquetada]).then(function (rs) {
      var c = rs[0], v = rs[1];
      if (EXT_ARTEFACTO[e] && typeof c.texto === 'string') {
        if (c.truncado && !(v && v.html)) App.aviso('El archivo es largo: se muestra solo el principio.', true);
        var avisos = v && v.avisos || [];
        if (avisos.length) App.aviso(avisos.length === 1 ? avisos[0] : avisos[0] + ' (y ' + (avisos.length - 1) + ' más)', true);
        verArtefacto({ tipo: EXT_ARTEFACTO[e], codigo: c.texto, vista: v && v.html, titulo: nombre, nombre: nombre, ruta: c.ruta, rel: c.rel || rel });
      } else App.abrirContenido(c);
    }).catch(fallo);
  }

  /* la vista previa de un artefacto de la oficina (Hecho, lo fijado): el mismo iframe aislado, para dibujarlo en chico */
  function vistaPrevia(rel) {
    var t = EXT_ARTEFACTO[ext(rel)];
    if (!t) return Promise.reject(new Error('sin vista'));
    var empaquetada = t === 'html'
      ? App.api.get('/api/oficina/vista', { ruta: rel }).then(function (r) { return r.vista && r.vista.html; }, function () { return null; })
      : Promise.resolve(null);
    return Promise.all([App.api.get('/api/oficina/archivo', { ruta: rel }), empaquetada]).then(function (rs) {
      var codigo = rs[1] || rs[0].texto;
      if (typeof codigo !== 'string') throw new Error('sin vista');
      var f = iframe(t, codigo);
      f.classList.add('previa-marco');
      f.setAttribute('tabindex', '-1');
      f.setAttribute('aria-hidden', 'true');
      return f;
    });
  }

  /* ---------------- hidratar el HTML de App.markdown ---------------- */
  var LENGUAJES_ARTEFACTO = { html: 'html', htm: 'html', svg: 'svg', mermaid: 'mermaid', mmd: 'mermaid' };
  function tipoDeBloque(lang, codigo) {
    if (LENGUAJES_ARTEFACTO[lang]) return LENGUAJES_ARTEFACTO[lang];
    var t = codigo.trim();
    if ((lang === 'xml' || lang === '') && /^<svg[\s>]/i.test(t) && /<\/svg>\s*$/i.test(t)) return 'svg';
    if (lang === '' && /^<!doctype html/i.test(t)) return 'html';
    return null;
  }
  function svgComoImagen(codigo) {
    try { return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(codigo))); } catch (e) { return null; }
  }

  function hidratarCodigo(caja) {
    if (caja.dataset.listo) return;
    caja.dataset.listo = '1';
    var pre = caja.querySelector('pre'), codigo = pre ? pre.textContent : '';
    var lang = caja.dataset.lang || '', tipo = tipoDeBloque(lang, codigo);
    if (LENGUAJES_OPCIONES[lang] && hidratarOpciones(caja, codigo)) return;
    var cab = h('div.md-codigo-cab', h('span.md-codigo-lang', lang || 'código'),
      h('button.md-codigo-btn', { type: 'button', onclick: function () { copiar(codigo); } }, 'Copiar'));
    caja.insertBefore(cab, pre);
    if (!tipo) return;
    // artefacto: tarjeta con vista previa; el código queda plegado
    caja.classList.add('artefacto');
    pre.hidden = true;
    var titulo = tituloDe(tipo, codigo);
    var previa = null;
    if (tipo === 'svg') { var src = svgComoImagen(codigo); if (src) previa = h('img.artefacto-previa', { src: src, alt: titulo }); }
    var verCod = h('button.md-codigo-btn', { type: 'button', onclick: function () { pre.hidden = !pre.hidden; verCod.textContent = pre.hidden ? 'Código' : 'Ocultar código'; } }, 'Código');
    cab.insertBefore(verCod, cab.lastChild);
    var tarjeta = h('div.artefacto-tarjeta', { onclick: function () { verArtefacto({ tipo: tipo, codigo: codigo, desde: tarjeta }); } },
      previa || h('div.artefacto-icono', tipo === 'html' ? '</>' : tipo === 'svg' ? '◆' : '⇄'),
      h('div.artefacto-txt', h('div.artefacto-titulo', titulo),
        h('div.artefacto-sub', tipo === 'html' ? 'Página HTML · clic para verla' : tipo === 'svg' ? 'Gráfico SVG · clic para agrandar' : 'Diagrama · clic para verlo')),
      h('button.btn.chico', { type: 'button' }, App.icono('abrir'), 'Ver'));
    caja.insertBefore(tarjeta, pre);
  }

  /* ---------------- contestar desde la respuesta ----------------
     Un bloque ```opciones (una opción por renglón) se ve como botones dentro de la respuesta: tocar uno lo manda a la charla
     como si lo hubieras escrito, y queda «Elegiste …». La charla se sabe por la lista donde está (data-agente / data-sesion,
     los pone agente.js); fuera de una charla, o en un tema anterior, no se puede contestar. */
  var LENGUAJES_OPCIONES = { opciones: 1, elegir: 1 };
  function charlaDe(el) {
    var c = el && el.closest ? el.closest('.chat[data-agente]') : null;
    if (!c || !c.dataset.sesion || el.closest('.tema-previo')) return null;
    return { agente: c.dataset.agente, sesion: c.dataset.sesion };
  }
  function responder(charla, texto) {
    texto = String(texto || '').trim().slice(0, 2000);
    if (!texto) return false;
    if (!charla || !App.Agente || !App.Agente.enviarEn) { App.aviso('Esto se contesta desde la charla donde llegó.', true); return false; }
    App.Agente.enviarEn(charla.agente, charla.sesion, texto);
    return true;
  }
  function hidratarOpciones(caja, codigo) {
    var ops = codigo.split('\n').map(function (l) { return l.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, '').trim().slice(0, 160); })
      .filter(Boolean).slice(0, 8);
    if (!ops.length) return false;
    var cont = h('div.md-opciones', { role: 'group', 'aria-label': 'Opciones para elegir' });
    ops.forEach(function (o) {
      cont.appendChild(h('button.md-opcion', { type: 'button', onclick: function () {
        if (cont.classList.contains('cerradas')) return;
        if (responder(charlaDe(cont), o)) marcarElegida(cont, o);
      } }, o));
    });
    caja.replaceWith(cont);
    return true;
  }
  /* `texto`: lo que contestaste después (si es una de las opciones, queda marcada y dice «Elegiste …») */
  function marcarElegida(cont, texto) {
    cont.classList.add('cerradas');
    var hubo = false;
    Array.prototype.forEach.call(cont.querySelectorAll('.md-opcion'), function (b) {
      b.disabled = true;
      var es = !!texto && b.textContent === texto;
      b.classList.toggle('elegida', es);
      if (es) hubo = true;
    });
    var nota = cont.querySelector('.md-opciones-nota');
    if (nota) nota.remove();
    if (hubo) cont.appendChild(h('div.md-opciones-nota', 'Elegiste ' + texto));
  }
  /* después de pintar una charla: las opciones que ya tienen algo escrito después quedan cerradas */
  function marcarOpciones(lista) {
    Array.prototype.forEach.call(lista.querySelectorAll('.md-opciones'), function (cont) {
      var b = cont.closest('.msg'), sig = b ? b.nextElementSibling : null;
      while (sig && !sig.classList.contains('msg')) sig = sig.nextElementSibling;
      if (sig) marcarElegida(cont, sig.classList.contains('u') ? (sig.dataset.texto || sig.textContent || '').trim() : null);
      else if (cont.closest('.tema-previo')) marcarElegida(cont, null);
    });
  }

  /* imágenes seguidas (cada una sola en su renglón) se juntan en una tira, con el texto alternativo como leyenda */
  function soloImagenes(p) {
    if (!p || p.tagName !== 'P') return false;
    var hay = false;
    for (var n = p.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { if (n.nodeValue.trim()) return false; continue; }
      if (n.tagName === 'BR') continue;
      if (n.tagName === 'IMG' && n.classList.contains('md-img')) { hay = true; continue; }
      return false;
    }
    return hay;
  }
  function agruparImagenes(el) {
    Array.prototype.forEach.call(el.querySelectorAll('p'), function (p) {
      if (!p.parentNode || !soloImagenes(p)) return;
      var ps = [p], sig = p.nextElementSibling;
      while (soloImagenes(sig)) { ps.push(sig); sig = sig.nextElementSibling; }
      var imgs = [];
      ps.forEach(function (x) { Array.prototype.push.apply(imgs, x.querySelectorAll('img.md-img')); });
      if (imgs.length < 2) return;
      var gal = h('div.md-galeria.n' + Math.min(imgs.length, 4));
      imgs.forEach(function (img) {
        var alt = img.getAttribute('alt') || '';
        gal.appendChild(h('figure', img, alt ? h('figcaption', alt) : null));
      });
      p.replaceWith(gal);
      ps.slice(1).forEach(function (x) { x.remove(); });
    });
  }

  function hidratarImagen(img) {
    if (img.dataset.listo) return;
    img.dataset.listo = '1';
    var titulo = img.getAttribute('alt') || '';
    img.addEventListener('click', function () { if (img.src) verImagen(img.src, titulo); });
    var ruta = img.dataset.ruta;
    if (!ruta) {
      // imagen de la web que no carga: queda el enlace
      img.addEventListener('error', function () {
        var a = h('a.md-img-falta', { href: img.src, target: '_blank', rel: 'noopener noreferrer' }, App.icono('enlace'), titulo || 'Imagen', ' (no se pudo cargar)');
        if (img.parentNode) img.parentNode.replaceChild(a, img);
      });
      if (img.complete && img.naturalWidth === 0 && img.src) img.dispatchEvent(new Event('error'));
      return;
    }
    if (!ruta) return;
    var rel = relOficina(ruta);
    var nombre = normal(ruta).split('/').pop();
    var span = null;
    function sinVista(msg, extra) {
      span = h('span.md-img-falta', App.icono('clip'), titulo || nombre, msg ? ' (' + msg + ')' : '', extra || null);
      if (img.parentNode) img.parentNode.replaceChild(span, img);
    }
    function cargar(r) {
      img.classList.add('cargando');
      cargarImagen(r).then(function (src) {
        img.src = src; img.classList.remove('cargando');
        if (span && span.parentNode) { span.parentNode.replaceChild(img, span); span = null; }
      }, function () { sinVista('no se pudo mostrar'); });
    }
    if (rel === null) { sinVista('fuera de la oficina', botonTrabajo(ruta, cargar)); return; }
    cargar(rel);
  }

  /* `archivos/ventas/x.md` en el texto: si parece un archivo de la oficina, se abre con un clic (si no existe, avisa) */
  var PARECE_RUTA = /^[^\s`<>"|*?]+\/[^\s`<>"|*?\/]+\.[a-z0-9]{1,8}$/i;
  function hidratarRuta(code) {
    if (code.closest('pre, a, button')) return;
    var txt = code.textContent.trim();
    if (!PARECE_RUTA.test(txt) || (/^[a-z][a-z0-9+.-]*:\/\//i.test(txt) && !/^file:\/\//i.test(txt))) return;
    var rel = relOficina(txt);
    if (rel === null) return;
    var btn = h('button.md-ruta', { type: 'button', title: 'Abrir ' + rel, onclick: function () {
      abrirArchivo(rel, function () { App.aviso('No encontré «' + rel + '» en la oficina.', true); });
    } });
    code.parentNode.replaceChild(btn, code);
    btn.appendChild(code);
  }

  /* `[informe.html](/…/archivos/entregables/informe.html)`: si el archivo es de la oficina, se abre con un clic;
     si cae afuera queda el nombre, con la ruta al pasar el mouse */
  function hidratarEnlaceArchivo(sp) {
    var ruta = sp.getAttribute('data-ruta') || '';
    var rel = relOficina(ruta);
    sp.title = ruta;
    if (rel === null) return;
    var btn = h('button.md-ruta.md-enlace-archivo', { type: 'button', title: 'Abrir ' + rel, onclick: function () {
      abrirArchivo(rel, function () { App.aviso('No encontré «' + rel + '» en la oficina.', true); });
    } });
    while (sp.firstChild) btn.appendChild(sp.firstChild);
    sp.parentNode.replaceChild(btn, sp);
  }

  function hidratar(el) {
    agruparImagenes(el);
    Array.prototype.forEach.call(el.querySelectorAll('.md-codigo'), hidratarCodigo);
    Array.prototype.forEach.call(el.querySelectorAll('img.md-img'), hidratarImagen);
    Array.prototype.forEach.call(el.querySelectorAll('code'), hidratarRuta);
    Array.prototype.forEach.call(el.querySelectorAll('span.md-archivo'), hidratarEnlaceArchivo);
  }

  /* ---------------- pasos del agente ---------------- */
  var VERBOS = {
    Read: 'Leyó', Write: 'Escribió', Edit: 'Editó', MultiEdit: 'Editó', NotebookEdit: 'Editó', Glob: 'Buscó archivos',
    Grep: 'Buscó', Bash: 'Ejecutó un comando', WebFetch: 'Abrió', WebSearch: 'Buscó en la web', Task: 'Delegó una tarea',
    Agent: 'Delegó una tarea', TodoWrite: 'Actualizó su lista', Skill: 'Usó la skill', LS: 'Miró la carpeta'
  };
  var GERUNDIOS = {
    Read: 'Leyendo', Write: 'Escribiendo', Edit: 'Editando', MultiEdit: 'Editando', NotebookEdit: 'Editando', Glob: 'Buscando archivos',
    Grep: 'Buscando', Bash: 'Ejecutando un comando', WebFetch: 'Abriendo', WebSearch: 'Buscando en la web', Task: 'Delegando una tarea',
    Agent: 'Delegando una tarea', LS: 'Mirando la carpeta', Skill: 'Usando la skill', mcp__hq__api: 'Usando el secreto', mcp__hq__comando: 'Corriendo con secretos'
  };
  function verbo(nombre) {
    if (VERBOS[nombre]) return VERBOS[nombre];
    /* un secreto (secretos.js): el objetivo ya dice cuál y qué llamó */
    if (nombre === 'mcp__hq__api') return 'Usó el secreto';
    if (nombre === 'mcp__hq__secretos') return 'Miró sus secretos';
    if (nombre === 'mcp__hq__comando') return 'Corrió con secretos';
    var m = /^mcp__(.+?)__(.+)$/.exec(nombre || '');
    /* «Usó Google Calendar: list events» en vez del nombre interno de la herramienta */
    if (m) return /consult|colega/i.test(m[2]) ? 'Consultó a un colega' : 'Usó ' + App.humano.herramienta(nombre);
    return 'Usó ' + String(nombre || 'una herramienta').replace(/[_-]+/g, ' ');
  }
  /* el objetivo de un paso: si es una ruta, el nombre corto (la ruta completa va en el title) */
  var DE_ARCHIVO = /^(Read|Write|Edit|MultiEdit|NotebookEdit|LS|Glob)$/;
  function objetivoCorto(p) {
    var o = p.objetivo;
    if (!o) return '';
    return DE_ARCHIVO.test(p.nombre) || (/\//.test(o) && !/\s/.test(o)) ? App.humano.ruta(o).corta : o;
  }
  /* qué se le pidió a la herramienta (el comando de Bash, la búsqueda, la URL), para verlo desplegando la línea */
  var ETIQUETA_DETALLE = { mcp__hq__api: 'Llamada', mcp__hq__comando: 'Comando', Bash: 'Comando', Grep: 'Búsqueda', Glob: 'Búsqueda', WebFetch: 'Dirección', Task: 'Encargo', Agent: 'Encargo' };
  function lineaHerramienta(p) {
    var o = objetivoCorto(p);
    var partes = [h('span.paso-punto'), h('span', verbo(p.nombre)), o ? h('span.paso-obj', { title: p.objetivo !== o ? App.humano.ruta(p.objetivo).completa : '' }, o) : null];
    if (!p.detalle) return h('div.paso-herr', partes);
    var pre = h('pre.paso-detalle-cod', p.detalle);
    return h('details.paso-detalle',
      h('summary.paso-herr', partes),
      h('div.paso-detalle-caja',
        h('div.paso-detalle-cab', h('span', ETIQUETA_DETALLE[p.nombre] || 'Detalle'),
          h('button.md-codigo-btn', { type: 'button', onclick: function (ev) { ev.preventDefault(); copiar(p.detalle); } }, 'Copiar')),
        pre));
  }
  /* los pasos en orden: textos intermedios formateados y una línea por herramienta (los archivos van en tarjetas) */
  function listaPasos(pasos) {
    var cont = h('div.pasos-lista');
    (pasos || []).forEach(function (p) {
      if (p.t === 'texto') cont.appendChild(App.htmlSeguro(h('div.paso-texto'), App.markdown(p.c)));
      else if (p.t === 'herramienta') cont.appendChild(lineaHerramienta(p));
    });
    return cont;
  }
  function resumenPasos(pasos) {
    var herr = (pasos || []).filter(function (p) { return p.t === 'herramienta'; });
    if (!herr.length) return 'Lo que fue pensando';
    var ult = herr[herr.length - 1];
    return herr.length + (herr.length === 1 ? ' paso' : ' pasos') + ' · ' + verbo(ult.nombre) + (objetivoCorto(ult) ? ' ' + objetivoCorto(ult) : '');
  }
  /* plegado arriba de una respuesta terminada */
  function pasosPlegados(pasos) {
    if (!pasos || !pasos.some(function (p) { return p.t !== 'archivo'; })) return null;
    /* la flecha es el ícono de la app (el mismo que las filas que se abren) y gira al abrir; el texto va aparte para que,
       si baja a dos renglones, la flecha quede a la altura del primero */
    return h('details.pasos', h('summary', h('span.pasos-flecha', App.icono('flecha')), h('span.pasos-res', resumenPasos(pasos))), listaPasos(pasos));
  }

  /* tarjetas de los archivos que escribió (únicos, en orden); las imágenes con miniatura */
  function tarjetasArchivos(pasos) {
    var vistos = {}, lista = [];
    (pasos || []).forEach(function (p) {
      if (p.t !== 'archivo') return;
      var k = p.rel || p.nombre;
      if (!vistos[k]) { vistos[k] = 1; lista.push(p); }
    });
    if (!lista.length) return null;
    return h('div.archivos-chat', lista.map(function (p) {
      var e = ext(p.nombre), dentro = !!p.rel;
      var mini = h('div.archivo-chat-ic', App.icono(EXT_ARTEFACTO[e] ? 'abrir' : 'parte'));
      if (dentro && EXT_IMAGEN[e]) {
        cargarImagen(p.rel).then(function (src) { App.vaciar(mini).appendChild(h('img', { src: src, alt: '' })); }, function () {});
      }
      // afuera (con su ruta): se puede sumar su carpeta como de trabajo y queda abrible
      var rel = p.rel || (p.ruta ? relOficina(p.ruta) : null);
      dentro = rel !== null && rel !== undefined;
      var tarjeta = h('div.archivo-chat' + (dentro ? '' : '.fuera'), {
        role: dentro ? 'button' : null, tabindex: dentro ? '0' : null, title: dentro ? rel : 'Fuera de la oficina',
        onclick: dentro ? function () { abrirArchivo(rel); } : null,
        onkeydown: dentro ? function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrirArchivo(rel); } } : null
      }, mini, h('div.archivo-chat-txt', h('div.archivo-chat-nom', p.nombre),
        h('div.archivo-chat-sub', !dentro ? 'fuera de la oficina' : EXT_ARTEFACTO[e] ? 'Clic para ver' : EXT_IMAGEN[e] ? 'Imagen' : (rel.split('/').slice(0, -1).pop() ? 'En ' + rel.split('/').slice(0, -1).pop() : 'En la carpeta de la oficina'))),
        dentro ? h('button.archivo-chat-bajar', { type: 'button', title: 'Descargar ' + p.nombre, 'aria-label': 'Descargar ' + p.nombre,
          onclick: function (ev) { ev.stopPropagation(); App.descargar({ nombre: p.nombre, rel: rel }); },
          onkeydown: function (ev) { ev.stopPropagation(); } }, App.icono('bajar')) : null,
        !dentro && p.ruta ? botonTrabajo(p.ruta, function (r) { p.rel = r; var n = tarjetasArchivos([p]); if (n && tarjeta.parentNode) tarjeta.parentNode.replaceChild(n.firstChild, tarjeta); }) : null);
      return tarjeta;
    }));
  }

  /* burbuja de la respuesta que se está escribiendo: textos y herramientas a medida que llegan.
     Se arma una vez y después se actualiza en el lugar (actualizarVivo): rearmarla entera cada vez que llegaba algo
     (~1 s) hacía parpadear la charla: los puntitos volvían a arrancar, se redibujaban todos los pasos y se perdía lo
     que uno tenía seleccionado. Ahora solo se agrega o cambia el paso que es nuevo, el texto de lo que está haciendo y,
     si cambiaron, las tarjetas de archivos. */
  function textoEscribiendo(pasos) {
    var ult = pasos[pasos.length - 1];
    if (!ult) return null;
    return ult.t === 'herramienta' ? (GERUNDIOS[ult.nombre] || (/^mcp__.*(consult|colega)/i.test(ult.nombre) ? 'Consultando a un colega' : 'Trabajando')) + (objetivoCorto(ult) ? ' ' + objetivoCorto(ult) : '') + '…' : 'escribiendo…';
  }
  /* un paso de herramienta dicho como «lo que está haciendo ahora» (la llamada en vivo lo cuenta en voz alta) */
  function pasoEnCurso(p) {
    if (!p || p.t !== 'herramienta') return '';
    var n = p.nombre || '', o = objetivoCorto(p);
    var g = GERUNDIOS[n] || (/^mcp__.*(consult|colega)/i.test(n) ? 'Consultando a un colega' : /^mcp__/.test(n) ? 'Usando ' + App.humano.herramienta(n) : 'Trabajando');
    return g + (o ? ' ' + o : '');
  }
  function nodoPaso(p) {
    if (p.t === 'texto') return App.htmlSeguro(h('div.paso-texto'), App.markdown(p.c));
    if (p.t === 'herramienta') return lineaHerramienta(p);
    return null;   // los archivos van en tarjetas, abajo
  }
  function burbujaVivo(pasos, nombre) {
    var b = h('div.msg.a.vivo');
    var txt = h('span.escribiendo-txt');
    b._vivo = { nombre: nombre, claves: [], nodos: [], lista: null, txt: txt, esc: h('div.escribiendo', h('span.puntos', h('i'), h('i'), h('i')), txt), arch: null, claveArch: '' };
    b.appendChild(b._vivo.esc);
    actualizarVivo(b, pasos);
    return b;
  }
  /* pone al día la burbuja con los pasos de ahora; false si no se pudo en el lugar (hay que armar una nueva) */
  function actualizarVivo(b, pasos) {
    var v = b && b._vivo;
    pasos = pasos || [];
    if (!v || pasos.length < v.claves.length) return false;   // otra corrida: se arma de nuevo
    if (pasos.length && !v.lista) { v.lista = h('div.pasos-lista'); b.insertBefore(v.lista, v.esc); }
    pasos.forEach(function (p, i) {
      var clave = JSON.stringify(p);
      if (v.claves[i] === clave) return;
      var viejo = v.nodos[i], nuevo = nodoPaso(p);
      /* un comando que la persona desplegó sigue abierto si el paso cambia */
      if (viejo && nuevo && viejo.open && nuevo.tagName === 'DETAILS') nuevo.open = true;
      if (viejo && nuevo) viejo.replaceWith(nuevo);
      else if (viejo) viejo.remove();
      else if (nuevo) {
        /* va después del último nodo que haya antes que él */
        var ant = null;
        for (var j = i - 1; j >= 0 && !ant; j--) ant = v.nodos[j];
        v.lista.insertBefore(nuevo, ant ? ant.nextSibling : v.lista.firstChild);
      }
      v.claves[i] = clave; v.nodos[i] = nuevo;
    });
    var t = textoEscribiendo(pasos) || v.nombre + ' está pensando…';
    if (v.txt.textContent !== t) v.txt.textContent = t;
    var claveArch = JSON.stringify(pasos.filter(function (p) { return p.t === 'archivo'; }));
    if (claveArch !== v.claveArch) {
      v.claveArch = claveArch;
      var arch = tarjetasArchivos(pasos);
      if (v.arch && arch) v.arch.replaceWith(arch);
      else if (v.arch) v.arch.remove();
      else if (arch) b.appendChild(arch);
      v.arch = arch;
    }
    return true;
  }

  App.ChatRico = {
    hidratar: hidratar, relOficina: relOficina, verArtefacto: verArtefacto, verImagen: verImagen, abrirArchivo: abrirArchivo, vistaPrevia: vistaPrevia,
    pasosPlegados: pasosPlegados, tarjetasArchivos: tarjetasArchivos, burbujaVivo: burbujaVivo, actualizarVivo: actualizarVivo, pasoEnCurso: pasoEnCurso, documento: documento,
    cargarImagen: cargarImagen, marcarOpciones: marcarOpciones
  };
})();
