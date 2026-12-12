/* Gente (Archivos › Gente): las personas que conoce la secretaría, sacadas de sus fichas («Personas y cosas» de su
   memoria privada) y mostradas lindas en vez del .md. La lista: buscador, arriba quienes tienen asuntos abiertos y abajo
   todos, con los íconos de por dónde los conoce. La ficha: sus asuntos abiertos y lo que sabe de ella, un renglón por
   dato con de dónde salió (lo más nuevo arriba). El .md de siempre queda en «⋯ › Ver lo que anotó».
   Rutas: #/archivos/gente y #/archivos/gente/<slug>. Las cosas (una casa, un auto) siguen solo en la memoria.
   Juntar: cuando dos fichas comparten un nombre, la lista pregunta si son la misma persona; también desde la ficha
   (⋯ › Es la misma persona que…). Antes de juntar se ve cómo quedan y qué nombre queda; el otro pasa a «También:».
   Averiguar más (⋯): la secretaría busca a esa persona para atrás en sus fuentes y anota lo que dura en la ficha. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var base = '/api/secretaria/memoria';
  var abierta = null;           // el slug de la ficha abierta, o null en la lista
  var buscar = '';
  var recienJuntada = null;     // {slug, nuevos, datos, asuntos}: el aviso de arriba de la ficha después de juntar
  var mirando = null;           // el timer que vuelve a mirar la ficha mientras averigua

  /* de dónde salió un dato: ícono y tono (los mismos colores que las fuentes de la secretaría) */
  var FUENTES = {
    whatsapp: ['charla', 'ok', 'WhatsApp'], gmail: ['mail', 'error', 'Gmail'], drive: ['carpeta', 'aviso', 'Drive'],
    calendario: ['calendario', 'info', 'Calendario'], charla: ['charla', null, 'Charla'], importado: ['subir', null, 'Importado'],
    orden: ['chispa', null, 'Al ordenar'], otro: ['info', null, '']
  };
  var TONOS = ['info', 'aviso', 'ok', 'error'];

  function iniciales(n) {
    var p = String(n || '').replace(/\([^)]*\)/g, ' ').replace(/^(dr|dra|sr|sra|lic)\.?\s+/i, '').trim().split(/\s+/).filter(Boolean);
    return ((p[0] || '?').charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : '')).toUpperCase();
  }
  /* un color fijo por persona (el mismo en la lista y en la ficha) */
  function tono(n) {
    var s = 0; String(n || '').split('').forEach(function (c) { s = (s * 31 + c.charCodeAt(0)) >>> 0; });
    return TONOS[s % TONOS.length];
  }
  function cara(n, grande) { return h('span.gente-cara.' + tono(n) + (grande ? '.grande' : ''), { 'aria-hidden': 'true' }, iniciales(n)); }
  function marcaFuente(f) {
    var x = FUENTES[f] || FUENTES.otro;
    return h('span.gente-fuente' + (x[1] ? '.' + x[1] : ''), { title: x[2] || null, 'aria-label': x[2] || null, role: x[2] ? 'img' : null }, App.icono(x[0]));
  }
  function fecha(f) {
    var d = new Date(String(f).slice(0, 10) + 'T12:00:00');
    if (isNaN(d)) return f;
    var hoy = new Date();
    return d.toLocaleDateString('es-AR', d.getFullYear() === hoy.getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function plegar(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function nombreCorto(n) { return String(n || '').replace(/\s*\([^)]*\)/g, '').trim() || n; }
  /* la insignia de una persona en la lista: un compromiso pesa más que la cuenta de asuntos */
  function insignia(p) {
    var M = App.MemoriaAgente;
    if (p.debes && M) return M.insigniaCompromiso({ tipo: 'debe' });
    if (p.teDeben && M) return M.insigniaCompromiso({ tipo: 'deben' });
    return p.pendientes ? App.estado(plural(p.pendientes, 'asunto', 'asuntos')) : null;
  }

  function abrir(slug) {
    if (App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    clearTimeout(mirando);
    App.abrirDerecho('gente');
    abierta = slug || null;
    var der = App.dom.derecho;
    var raiz = h('div.hoja-panel.gente');
    App.add(App.vaciar(der), raiz);
    function vivo() { return App.modoDerecho() === 'gente' && der.contains(raiz); }
    function pantalla(cab, cuerpo) {
      App.add(App.vaciar(raiz), cab, h('div.der-cuerpo', h('div.cuerpo-panel', cuerpo)));
      raiz.querySelector('.der-cuerpo').scrollTop = 0;
    }
    if (abierta) ficha(abierta, pantalla, vivo); else lista(pantalla, vivo);
  }

  /* ---------------- la lista ---------------- */
  function lista(pantalla, vivo) {
    var sec = App.secretaria && App.secretaria();
    var cuerpo = h('div.gente-cuerpo');
    pantalla(App.cabPanel({ icono: 'personas', titulo: 'Gente', sub: sec ? 'Las personas que conoce ' + sec.nombre : 'Las personas que conoce la secretaría' }), cuerpo);
    if (!sec) {
      cuerpo.appendChild(App.vacio('personas', 'Todavía no hay secretaría', 'Cuando la contrates (Ajustes › Secretaría), acá vas a ver a las personas que conoce: de WhatsApp, de los mails, del calendario.'));
      return;
    }
    cuerpo.appendChild(App.cargando('Trayendo a tu gente…'));
    var revisa = h('div.gente-revisa');
    pintarRevisa(revisa, sec, vivo);
    api.get(base + '/gente').then(function (r) {
      if (!vivo()) return;
      var todas = r.personas || [];
      App.vaciar(cuerpo);
      cuerpo.appendChild(revisa);
      if (r.parecidas && r.parecidas.length) cuerpo.appendChild(preguntaMisma(r.parecidas[0], todas));
      if (!todas.length) {
        cuerpo.appendChild(App.vacio('personas', 'Todavía no conoce a nadie',
          sec.nombre + ' arma la ficha de una persona cuando aparece en lo que revisa (WhatsApp, Gmail, Drive, el calendario) o cuando le contás algo de ella.'));
        return;
      }
      var campo = h('input.campo.gente-buscar', { type: 'search', placeholder: 'Buscar a alguien', 'aria-label': 'Buscar a alguien', value: buscar });
      var zona = h('div');
      function fila(p) {
        var fs = (p.fuentes || []).map(marcaFuente);
        return App.fila({ marca: cara(p.nombre), titulo: p.nombre,
          sub: h('span.gente-sub', fs.length ? h('span.gente-fuentes', fs) : null, h('span', 'al día el ' + fecha(p.actualizado))),
          estado: insignia(p),
          flecha: true, alTocar: function () { App.Nav.ir('#/archivos/gente/' + encodeURIComponent(p.slug)); } });
      }
      function pintar() {
        var q = plegar(buscar.trim());
        var vis = q ? todas.filter(function (p) { return [p.nombre].concat(p.alias || []).some(function (n) { return plegar(n).indexOf(q) >= 0; }); }) : todas;
        App.vaciar(zona);
        if (!vis.length) { zona.appendChild(App.vacio('buscar', 'No encontré a nadie con «' + buscar.trim() + '»', null)); return; }
        var con = q ? [] : vis.filter(function (p) { return p.pendientes; });
        if (con.length) zona.appendChild(App.seccion('Con algo pendiente', App.caja(con.map(fila))));
        var resto = q ? vis : vis.filter(function (p) { return !p.pendientes; });   /* sin repetir a los de arriba */
        if (resto.length) zona.appendChild(App.seccion(q ? 'Encontré' : con.length ? 'Los demás' : 'Todos', App.caja(resto.map(fila)), { cuenta: String(resto.length) }));
      }
      campo.addEventListener('input', function () { buscar = campo.value; pintar(); });
      App.add(cuerpo, h('div.gente-arriba', campo), zona);
      pintar();
    }).catch(function (e) { if (vivo()) App.vaciar(cuerpo).appendChild(App.avisoCaja('error', e.message)); });
  }

  /* «Clara revisó hace 2 h · Revisar ahora»: la revisión trae lo nuevo de todas las fuentes sin esperar su turno */
  function pintarRevisa(el, sec, vivo) {
    api.get('/api/secretaria').then(function (d) {
      if (!vivo()) return;
      var u = (d.revisiones || [])[0];
      var txt = d.corriendo ? sec.nombre + ' está revisando…' : u ? sec.nombre + ' revisó ' + App.hace(u.creada) : sec.nombre + ' todavía no revisó';
      var b = d.corriendo || d.reporteCorriendo ? null : h('button.gente-link', { type: 'button', onclick: function () {
        b.disabled = true;
        api.post('/api/secretaria/revisar', {}).then(function (r) { App.guardado(r.motivo || sec.nombre + ' está revisando.'); pintarRevisa(el, sec, vivo); })
          .catch(function (e) { b.disabled = false; App.fallo(e); });
      } }, 'Revisar ahora');
      App.add(App.vaciar(el), h('span', txt), b ? h('span', ' · ') : null, b);
    }).catch(function () {});
  }

  /* «¿Marina y Marina (Mamá) son la misma persona?»: queda la que más sabe (se puede cambiar antes de juntar) */
  function preguntaMisma(par, todas) {
    var de = function (slug) { return todas.filter(function (p) { return p.slug === slug; })[0] || { datos: 0 }; };
    var a = par.a, b = par.b;
    if (de(b.slug).datos > de(a.slug).datos) { var x = a; a = b; b = x; }
    var no = h('button.btn.chico', { type: 'button', onclick: function () {
      no.disabled = true;
      api.post(base + '/gente/no-juntar', { a: a.slug, b: b.slug }).then(function () { App.guardado('Listo: no te lo vuelvo a preguntar.'); abrir(null); })
        .catch(function (e) { no.disabled = false; App.fallo(e); });
    } }, 'No son la misma');
    return h('div.gente-misma',
      h('div', '¿', h('b', b.nombre), ' y ', h('b', a.nombre), ' son la misma persona?'),
      h('div.gente-misma-sub', 'Las dos fichas tienen el nombre ' + nombreCorto(b.nombre) + '.'),
      h('div.gente-misma-acc', h('button.btn.primario.chico', { type: 'button', onclick: function () { confirmar(a, b, null); } }, 'Ver cómo quedan juntas'), no));
  }

  /* ---------------- juntar ---------------- */
  /* elegir la otra ficha de la misma persona: las parecidas primero */
  function elegirOtra(p) {
    var hj = App.hoja({ titulo: 'Es la misma persona que…', ancho: 480, clave: 'gente-juntar' });
    App.add(hj.pie, App.boton.cancelar(hj));
    hj.cuerpo.appendChild(App.cargando('Trayendo a tu gente…'));
    api.get(base + '/gente').then(function (r) {
      var otras = (r.personas || []).filter(function (x) { return x.slug !== p.slug; });
      var parecidas = (r.parecidas || []).map(function (x) { return x.a.slug === p.slug ? x.b.slug : x.b.slug === p.slug ? x.a.slug : null; }).filter(Boolean);
      var campo = h('input.campo.gente-buscar', { type: 'search', placeholder: 'Buscar a alguien', 'aria-label': 'Buscar a alguien' });
      var zona = h('div');
      function fila(x, parecida) {
        return App.fila({ marca: cara(x.nombre), titulo: x.nombre, sub: plural(x.datos, 'dato', 'datos'),
          estado: parecida ? h('span.insignia.info', 'Parecida') : null, flecha: true,
          alTocar: function () { confirmar({ slug: p.slug, nombre: p.nombre }, { slug: x.slug, nombre: x.nombre }, hj); } });
      }
      function pintar() {
        var q = plegar(campo.value.trim());
        var vis = otras.filter(function (x) { return !q || plegar(x.nombre).indexOf(q) >= 0; });
        var par = q ? [] : vis.filter(function (x) { return parecidas.indexOf(x.slug) >= 0; });
        var resto = vis.filter(function (x) { return par.indexOf(x) < 0; });
        App.vaciar(zona);
        if (par.length) zona.appendChild(App.seccion('Parecidas', App.caja(par.map(function (x) { return fila(x, true); }))));
        zona.appendChild(resto.length ? App.seccion(par.length ? 'Los demás' : 'Todos', App.caja(resto.map(function (x) { return fila(x, false); })))
          : App.vacio('buscar', q ? 'No encontré a nadie con «' + campo.value.trim() + '»' : 'No hay otras personas', null));
      }
      campo.addEventListener('input', pintar);
      App.add(App.vaciar(hj.cuerpo), h('p.ayuda', 'Elegí la otra ficha de ' + p.nombre + '. Antes de juntarlas te muestro cómo quedan.'), h('div.gente-arriba', campo), zona);
      pintar();
      campo.focus();
    }).catch(function (e) { App.vaciar(hj.cuerpo).appendChild(App.avisoCaja('error', e.message)); });
  }

  /* cómo quedan juntas y qué nombre queda; «Juntar» las junta y abre la que quedó */
  function confirmar(a, b, padre) {
    var hj = App.empujar(padre, { titulo: 'Juntar fichas', ancho: 480, clave: 'gente-juntar-ver' });
    var queda = a.slug;
    var vista = h('div.gente-vista');
    var err = h('div.error-txt');
    var juntar = h('button.btn.primario', { type: 'button', disabled: true }, 'Juntar');
    var nombre = App.elegir({ forma: 'lista', etiqueta: 'Qué nombre queda', valor: queda, opciones: [
      { valor: a.slug, titulo: a.nombre, sub: '«' + b.nombre + '» queda como otro nombre' },
      { valor: b.slug, titulo: b.nombre, sub: '«' + a.nombre + '» queda como otro nombre' }],
      alCambiar: function (v) { queda = v; probar(); } });
    function otra() { return queda === a.slug ? b : a; }
    function probar() {
      juntar.disabled = true; err.textContent = '';
      App.vaciar(vista).appendChild(App.cargando('Mirando cómo quedan…'));
      api.post(base + '/gente/juntar', { queda: queda, va: otra().slug, probar: true }).then(function (r) {
        App.add(App.vaciar(vista),
          h('div.gente-cifras',
            h('div.gente-cifra', h('span', 'Datos'), h('b', String(r.datos)), h('small', r.suma ? plural(r.suma, 'nuevo', 'nuevos') + ', sin repetir' : 'ninguno nuevo')),
            h('div.gente-cifra', h('span', 'Asuntos'), h('b', String(r.asuntos)), h('small', 'los de los dos nombres'))),
          h('p.ayuda', 'Lo que ' + ((App.secretaria() || {}).nombre || 'la secretaría') + ' anote después como «' + otra().nombre + '» va a esta ficha. La ficha «' + otra().nombre + '» se borra; sus datos quedan acá.'));
        juntar.disabled = false;
      }).catch(function (e) { App.vaciar(vista); err.textContent = e.message; });
    }
    juntar.onclick = function () {
      juntar.disabled = true; err.textContent = '';
      api.post(base + '/gente/juntar', { queda: queda, va: otra().slug }).then(function (r) {
        recienJuntada = { slug: queda, nuevos: r.nuevos || [], suma: r.suma, asuntos: r.asuntos };
        hj.cerrar(); if (padre && padre.cerrar) padre.cerrar();
        if (abierta === queda) abrir(queda); else App.Nav.ir('#/archivos/gente/' + encodeURIComponent(queda));
      }).catch(function (e) { err.textContent = e.message; juntar.disabled = false; });
    };
    App.add(hj.cuerpo,
      h('div.gente-par', cara(a.nombre, true), App.icono('flecha'), cara(b.nombre, true)),
      h('p.gente-par-txt', h('b', a.nombre), ' y ', h('b', b.nombre), ' pasan a ser una sola ficha'),
      App.seccion('Qué nombre queda', nombre), App.seccion('Cómo quedan', vista), err);
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(juntar, { abajo: true }));
    probar();
  }

  /* ---------------- averiguar más ---------------- */
  var NOMBRE_FUENTE = { whatsapp: 'WhatsApp', gmail: 'Gmail', drive: 'Drive', calendario: 'Calendario' };
  function averiguar(p, alListo) {
    var sec = App.secretaria() || { nombre: 'La secretaría' };
    var hj = App.hoja({ titulo: 'Averiguar más sobre ' + nombreCorto(p.nombre), ancho: 480, clave: 'gente-averiguar' });
    var err = h('div.error-txt');
    var ir = h('button.btn.primario', { type: 'button', disabled: true }, 'Averiguar');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ir, { abajo: true }));
    hj.cuerpo.appendChild(App.cargando('Mirando dónde puede buscar…'));
    api.get(base + '/averiguar/' + encodeURIComponent(p.slug)).then(function (r) {
      var fs = r.fuentes || [];
      if (!fs.length) {
        ir.remove();
        App.vaciar(hj.cuerpo).appendChild(App.vacio('buscar', 'No tiene dónde buscar', sec.nombre + ' busca en las fuentes que revisa (WhatsApp, Gmail, Drive, el calendario). Prendé alguna en Ajustes › Secretaría.'));
        return;
      }
      var donde = App.elegir({ multiple: true, etiqueta: 'Dónde busca', valor: fs.filter(function (f) { return f !== 'calendario'; }).concat(fs.length === 1 ? fs : []),
        opciones: fs.map(function (f) { return { valor: f, titulo: NOMBRE_FUENTE[f] || f, icono: (FUENTES[f] || FUENTES.otro)[0] }; }),
        alCambiar: function (v) { ir.disabled = !v.length; } });
      var desde = App.elegir({ forma: 'segmento', etiqueta: 'Desde cuándo', valor: '1a',
        opciones: [{ valor: '3m', titulo: '3 meses' }, { valor: '1a', titulo: 'Un año' }, { valor: 'todo', titulo: 'Todo' }] });
      App.add(App.vaciar(hj.cuerpo),
        h('p.ayuda', sec.nombre + ' busca a ' + p.nombre + ' en tus fuentes y anota en la ficha lo que encuentre, con de dónde salió. Solo lee: no manda nada ni toca tus archivos.'),
        App.seccion('Dónde busca', donde), App.seccion('Desde cuándo', desde),
        App.seccion('Lo que busca', h('p.gente-texto', 'Datos que duran: quién es, a qué se dedica, dónde vive, cumpleaños, cómo prefiere que la contacten, acuerdos que tienen. No copia charlas enteras.')),
        h('p.ayuda', 'Tarda unos minutos y cuesta como una revisión. Cuando termine, te deja en la Bandeja lo que sumó.'), err);
      ir.disabled = !donde.valor().length;
      ir.onclick = function () {
        ir.disabled = true; err.textContent = '';
        api.post(base + '/averiguar/' + encodeURIComponent(p.slug), { fuentes: donde.valor(), desde: desde.valor() }).then(function () {
          hj.cerrar(); App.guardado(sec.nombre + ' está averiguando sobre ' + nombreCorto(p.nombre) + '.'); if (alListo) alListo();
        }).catch(function (e) { err.textContent = e.message; ir.disabled = false; });
      };
    }).catch(function (e) { App.vaciar(hj.cuerpo).appendChild(App.avisoCaja('error', e.message)); });
  }

  /* ---------------- apartados y «Ordenar la ficha» ---------------- */
  /* Los datos por apartado, en el orden de la lista (los vacíos no van); lo que todavía no tiene apartado, al final. */
  function apartados(p) {
    var lista = (p.apartados || []).slice(), grupos = {};
    p.datos.forEach(function (d) {
      var k = d.apartado || '';
      if (k && lista.indexOf(k) < 0) lista.splice(Math.max(0, lista.length - 1), 0, k);   // uno escrito a mano: antes de «Otros»
      (grupos[k] = grupos[k] || []).push(d);
    });
    return lista.concat(['']).filter(function (k) { return grupos[k]; })
      .map(function (k) { return { nombre: k || 'Sin ordenar', datos: grupos[k] }; });
  }

  function ordenar(p, alListo) {
    api.post(base + '/ordenar-ficha/' + encodeURIComponent(p.slug), {}).then(function () { if (alListo) alListo(); }).catch(App.fallo);
  }

  /* El aviso de arriba: ordenando, el error de la última vez, o cómo quedó (con «Ver qué cambió» y «Deshacer») por 7 días. */
  function avisoOrden(p, recargar) {
    var o = p.orden, sec = App.secretaria && App.secretaria();
    if (!o) return null;
    if (o.corriendo) return h('div.gente-aviso.info', h('span.giro'), h('span', (sec ? sec.nombre : 'La secretaría') + ' está ordenando la ficha…'));
    if (o.error) return h('div.gente-aviso.error', App.icono('alerta'), h('span', 'No pudo ordenar la ficha: ' + o.error));
    var u = o.ultima;
    if (!u || u.deshecha || !u.puedeDeshacer || Date.now() / 1000 - u.cuando > 7 * 86400) return null;
    var c = u.cambios;
    var ver = h('button.gente-link', { type: 'button', onclick: function () { verCambios(p, c); } }, 'Ver qué cambió');
    var des = h('button.gente-link', { type: 'button', onclick: function () {
      des.disabled = true;
      api.post(base + '/ordenar-ficha/' + encodeURIComponent(p.slug) + '/deshacer', {}).then(function () { App.guardado('La ficha volvió a como estaba.'); recargar(); })
        .catch(function (e) { des.disabled = false; App.fallo(e); });
    } }, 'Deshacer');
    var txt = 'Ordenó la ficha ' + App.hace(u.cuando) + (c.antes !== c.despues ? ': ' + c.antes + ' → ' + plural(c.despues, 'dato', 'datos') + '.' : '.');
    return h('div.gente-aviso', App.icono('chispa'), h('span', txt), ver, des);
  }

  function verCambios(p, c) {
    var hj = App.hoja({ titulo: 'Qué cambió en la ficha', ancho: 560, clave: 'gente-orden' });
    var filas = [];
    var bloque = function (titulo, items) { if (items.length) filas.push(App.seccion(titulo, App.caja(items, 'gente-datos'), { cuenta: String(items.length) })); };
    var dato = function (arriba, abajo) { return h('div.gente-dato', h('div.gente-dato-txt', arriba), abajo ? h('div.gente-dato-de', h('span', abajo)) : null); };
    bloque('Juntados', c.juntados.map(function (j) { return dato(j.texto, 'Antes eran ' + j.de.length + ': ' + j.de.map(function (t) { return '«' + t + '»'; }).join(' ')); }));
    bloque('Partidos', c.partidos.map(function (x) { return dato(x.de, 'Ahora son ' + x.en.length + ': ' + x.en.map(function (t) { return '«' + t + '»'; }).join(' ')); }));
    bloque('Quedaron atrás', c.superados.map(function (x) { return dato(x.texto, 'Lo reemplaza «' + x.por + '»' + (x.motivo ? ' · ' + x.motivo : '')); }));
    App.add(hj.cuerpo, h('div.gente-cuerpo', h('p.ayuda', 'Cada dato quedó en su apartado. ' + (c.antes === c.despues ? 'Sigue con ' + plural(c.despues, 'dato', 'datos') + '.' : 'Pasó de ' + c.antes + ' a ' + plural(c.despues, 'dato', 'datos') + '.')
      + (c.sinCubrir ? ' ' + plural(c.sinCubrir, 'dato quedó', 'datos quedaron') + ' como estaba' + (c.sinCubrir === 1 ? '' : 'n') + '.' : '')), filas));
    App.add(hj.pie, App.boton.cancelar(hj, 'Cerrar'));
  }

  /* ---------------- la ficha ---------------- */
  function ficha(slug, pantalla, vivo) {
    var volver = { texto: 'Gente', accion: function () { App.Nav.ir('#/archivos/gente'); } };
    pantalla(App.cabPanel({ icono: 'personas', titulo: 'Gente', volver: volver }), App.cargando('Abriendo la ficha…'));
    api.get(base + '/gente/' + encodeURIComponent(slug)).then(function (p) {
      if (!vivo() || abierta !== slug) return;
      var sec = App.secretaria && App.secretaria();
      var recargar = function () { if (vivo() && abierta === slug) abrir(slug); };
      var mas = [
        { texto: 'Es la misma persona que…', icono: 'personas', accion: function () { elegirOtra(p); } },
        { texto: 'Averiguar más sobre ' + nombreCorto(p.nombre), icono: 'buscar', accion: function () { averiguar(p, recargar); } },
        { texto: 'Ordenar la ficha', icono: 'chispa', accion: function () { ordenar(p, recargar); } },
        '-',
        { texto: 'Ver lo que anotó', icono: 'libro', accion: function () { App.SecretariaMemoria.ver(p.ruta, p.nombre, { compartir: true }, recargar); } },
        { texto: 'Compartir con la oficina', icono: 'abrir', accion: function () { App.SecretariaMemoria.compartir(p.ruta, p.nombre, recargar); } }];
      var tambien = p.alias && p.alias.length ? 'También: ' + p.alias.join(', ') : 'Ficha de ' + (sec ? sec.nombre : 'la secretaría');
      var cab = App.cabPanel({ icono: cara(p.nombre, true), titulo: p.nombre,
        sub: tambien + ' · al día el ' + fecha(p.actualizado), volver: volver, mas: mas });
      var cuerpo = h('div.gente-cuerpo');
      /* lo nuevo: lo que sumó la juntada recién hecha, o lo que trajo «Averiguar más» en el último día */
      var nuevos = [];
      var j = recienJuntada && recienJuntada.slug === slug ? recienJuntada : null;
      recienJuntada = null;
      if (j) {
        nuevos = j.nuevos;
        var des = h('button.gente-link', { type: 'button', onclick: function () {
          des.disabled = true;
          api.post(base + '/gente/deshacer-juntar', { queda: slug }).then(function () { App.guardado('Las separé de nuevo.'); recargar(); })
            .catch(function (e) { des.disabled = false; App.fallo(e); });
        } }, 'Deshacer');
        cuerpo.appendChild(h('div.gente-aviso.ok', App.icono('ok'), h('span', 'Juntadas. ' + (j.suma ? 'Sumó ' + plural(j.suma, 'dato', 'datos') + '.' : 'No había datos nuevos.')), des));
      }
      var av = p.averiguar || {};
      var u = av.ultima;
      if (av.corriendo && u && u.estado === 'corriendo') {
        cuerpo.appendChild(h('div.gente-aviso.info', h('span.giro'), h('span', (sec ? sec.nombre : 'La secretaría') + ' está averiguando sobre ' + nombreCorto(p.nombre) + '…')));
        mirando = setTimeout(recargar, 8000);
      } else if (u && u.terminada && Date.now() / 1000 - u.terminada < 86400 && !j) {
        if (u.estado === 'ok') nuevos = u.sumados || [];
        cuerpo.appendChild(h('div.gente-aviso' + (u.estado === 'ok' ? '' : '.error'), App.icono(u.estado === 'ok' ? 'buscar' : 'alerta'),
          h('span', u.estado === 'ok' ? 'Averiguó ' + App.hace(u.terminada) + ': ' + (u.sumados.length ? 'sumó ' + plural(u.sumados.length, 'dato', 'datos') + '.' : 'no encontró nada nuevo.')
            : 'No pudo terminar de averiguar' + (u.error ? ': ' + u.error : '.'))));
      }
      var aviso = avisoOrden(p, recargar);
      if (aviso) cuerpo.appendChild(aviso);
      if (p.orden && p.orden.corriendo) { clearTimeout(mirando); mirando = setTimeout(recargar, 5000); }
      if (p.asuntos && p.asuntos.length) {
        cuerpo.appendChild(App.seccion('Pendiente', App.caja(p.asuntos.map(function (t) {
          return sec && App.MemoriaAgente ? App.MemoriaAgente.filaAsunto(sec, t, { alCambiar: recargar, calmo: true })
            : App.fila({ titulo: t.titulo, sub: t.proximo || null });
        }))));
      }
      cuerpo.appendChild(h('h3.gente-sabe', h('span', 'Lo que sabe'), p.datos.length ? h('span.cuenta', String(p.datos.length)) : null));
      if (!p.datos.length) cuerpo.appendChild(App.vacio('libro', 'Todavía no anotó nada de ' + p.nombre, null));
      apartados(p).forEach(function (g) {
        cuerpo.appendChild(App.seccion(g.nombre, App.caja(g.datos.map(function (d) {
          var x = FUENTES[d.fuente] || FUENTES.otro;
          var origen = [d.origen && d.origen !== x[2] ? d.origen : x[2], fecha(d.cuando)].filter(Boolean).join(' · ');
          var nuevo = nuevos.indexOf(d.texto) >= 0 ? h('span.gente-nuevo', 'nuevo') : null;
          return h('div.gente-dato', h('div.gente-dato-txt', d.texto, nuevo), h('div.gente-dato-de', marcaFuente(d.fuente), h('span', origen)));
        }), 'gente-datos'), { cuenta: String(g.datos.length) }));
      });
      pantalla(cab, cuerpo);
    }).catch(function (e) {
      if (!vivo()) return;
      pantalla(App.cabPanel({ icono: 'personas', titulo: 'Gente', volver: volver }), App.avisoCaja('error', e.message));
    });
  }

  function ruta() { return '#/archivos/gente' + (abierta ? '/' + encodeURIComponent(abierta) : ''); }
  App.Gente = { abrir: abrir, abierta: function () { return abierta; }, ruta: ruta };
})();
