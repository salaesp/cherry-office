/* Gente (Archivos › Gente): las personas que conoce la secretaría, sacadas de sus fichas («Personas y cosas» de su
   memoria privada) y mostradas lindas en vez del .md. La lista: buscador, arriba quienes tienen asuntos abiertos y abajo
   todos, con los íconos de por dónde los conoce. La ficha: sus asuntos abiertos y lo que sabe de ella, un renglón por
   dato con de dónde salió (lo más nuevo arriba). El .md de siempre queda en «⋯ › Ver lo que anotó».
   Rutas: #/archivos/gente y #/archivos/gente/<slug>. Las cosas (una casa, un auto) siguen solo en la memoria. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var base = '/api/secretaria/memoria';
  var abierta = null;           // el slug de la ficha abierta, o null en la lista
  var buscar = '';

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

  function abrir(slug) {
    if (App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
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
    api.get(base + '/gente').then(function (r) {
      if (!vivo()) return;
      var todas = r.personas || [];
      App.vaciar(cuerpo);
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
          estado: p.pendientes ? App.estado(plural(p.pendientes, 'asunto', 'asuntos')) : null,
          flecha: true, alTocar: function () { App.Nav.ir('#/archivos/gente/' + encodeURIComponent(p.slug)); } });
      }
      function pintar() {
        var q = plegar(buscar.trim());
        var vis = q ? todas.filter(function (p) { return plegar(p.nombre).indexOf(q) >= 0; }) : todas;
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

  /* ---------------- la ficha ---------------- */
  function ficha(slug, pantalla, vivo) {
    var volver = { texto: 'Gente', accion: function () { App.Nav.ir('#/archivos/gente'); } };
    pantalla(App.cabPanel({ icono: 'personas', titulo: 'Gente', volver: volver }), App.cargando('Abriendo la ficha…'));
    api.get(base + '/gente/' + encodeURIComponent(slug)).then(function (p) {
      if (!vivo() || abierta !== slug) return;
      var sec = App.secretaria && App.secretaria();
      var recargar = function () { if (vivo() && abierta === slug) abrir(slug); };
      var mas = [
        { texto: 'Ver lo que anotó', icono: 'libro', accion: function () { App.SecretariaMemoria.ver(p.ruta, p.nombre, { compartir: true }, recargar); } },
        { texto: 'Compartir con la oficina', icono: 'abrir', accion: function () { App.SecretariaMemoria.compartir(p.ruta, p.nombre, recargar); } }];
      var cab = App.cabPanel({ icono: cara(p.nombre, true), titulo: p.nombre,
        sub: 'Ficha de ' + (sec ? sec.nombre : 'la secretaría') + ' · al día el ' + fecha(p.actualizado), volver: volver, mas: mas });
      var cuerpo = h('div.gente-cuerpo');
      if (p.asuntos && p.asuntos.length) {
        cuerpo.appendChild(App.seccion('Pendiente', App.caja(p.asuntos.map(function (t) {
          return sec && App.MemoriaAgente ? App.MemoriaAgente.filaAsunto(sec, t, { alCambiar: recargar })
            : App.fila({ titulo: t.titulo, sub: t.proximo || null });
        }))));
      }
      cuerpo.appendChild(App.seccion('Lo que sabe', p.datos.length ? App.caja(p.datos.map(function (d) {
        var x = FUENTES[d.fuente] || FUENTES.otro;
        var origen = [d.origen && d.origen !== x[2] ? d.origen : x[2], fecha(d.cuando)].filter(Boolean).join(' · ');
        return h('div.gente-dato', h('div.gente-dato-txt', d.texto), h('div.gente-dato-de', marcaFuente(d.fuente), h('span', origen)));
      }), 'gente-datos') : App.vacio('libro', 'Todavía no anotó nada de ' + p.nombre, null), { cuenta: p.datos.length ? String(p.datos.length) : '' }));
      pantalla(cab, cuerpo);
    }).catch(function (e) {
      if (!vivo()) return;
      pantalla(App.cabPanel({ icono: 'personas', titulo: 'Gente', volver: volver }), App.avisoCaja('error', e.message));
    });
  }

  function ruta() { return '#/archivos/gente' + (abierta ? '/' + encodeURIComponent(abierta) : ''); }
  App.Gente = { abrir: abrir, abierta: function () { return abierta; }, ruta: ruta };
})();
