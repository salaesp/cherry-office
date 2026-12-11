/* Novedades: lo último que entró a la oficina (GET /api/novedades, backend/src/novedades.ts).
   Dónde se ve:
   - el corcho de la recepción en la oficina pixel, con un globito con lo que no viste (App.Oficina.novedades);
   - «Novedades» en el menú Más (nav.js), con el número;
   - «Lo último que llegó» en Ajustes › Actualizar, cuando estás al día (ajustes.js);
   - un aviso abajo que sale una sola vez después de actualizar, con «Ver».
   Todos abren la misma hoja: los cambios por día, el más nuevo arriba, un renglón por cambio con el área al costado.
   Del día más nuevo se ven 5 y el resto con «Ver N más»; los días anteriores van plegados en una fila con el resumen.
   Abrirla deja todo visto (POST /api/novedades/visto); lo nuevo se sigue marcando con un punto mientras está abierta.
   Si la instalación no sabe qué cambió (404), no aparece nada. */
window.App = window.App || {};
App.Novedades = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var datos = null, pidiendo = null, apagado = false, oyentes = [];
  var CLAVE_AVISO = 'oficina.novedades.aviso';
  /* el aviso de «se actualizó» vale un rato después de la actualización (la obra recarga la página al terminar) */
  var AVISO_MS = 20 * 60000;
  var VISIBLES = 5, DIAS = 8;

  function sinVer() { return datos ? datos.sinVer || 0 : 0; }
  function hay() { return !apagado && !!datos; }
  function poner(r) {
    datos = r;
    if (App.Oficina && App.Oficina.novedades) App.Oficina.novedades(sinVer());
    oyentes.slice().forEach(function (fn) { try { fn(sinVer()); } catch (e) { /* nada */ } });
  }
  function alCambiar(fn) { oyentes.push(fn); }
  function consultar() {
    if (apagado) return Promise.resolve(null);
    if (pidiendo) return pidiendo;
    pidiendo = App.api.get('/api/novedades').then(function (r) { pidiendo = null; poner(r); return r; },
      function (e) { pidiendo = null; if (e.status === 404) { apagado = true; poner(null); } throw e; });
    return pidiendo;
  }

  /* después de actualizar (una vez por actualización y por dispositivo): «Se actualizó la oficina · 8 cambios nuevos · Ver» */
  function avisarTanda(r) {
    var t = r && r.tanda;
    if (!t || !t.n || !r.sinVer || Date.now() - t.fecha > AVISO_MS) return;
    var ya = null; try { ya = localStorage.getItem(CLAVE_AVISO); } catch (e) { /* sin localStorage */ }
    if (ya === t.hasta) return;
    try { localStorage.setItem(CLAVE_AVISO, t.hasta); } catch (e) { /* nada */ }
    App.aviso('Se actualizó la oficina · ' + App.plural(t.n, 'cambio nuevo', 'cambios nuevos'), false, { texto: 'Ver', fn: abrir });
  }

  /* ---- la hoja ---- */
  function claveDia(fecha) { var d = new Date(fecha); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
  function nombreDia(fecha) {
    var d = new Date(fecha), hoy = new Date(), ayer = new Date(); ayer.setDate(hoy.getDate() - 1);
    if (claveDia(d) === claveDia(hoy)) return 'Hoy';
    if (claveDia(d) === claveDia(ayer)) return 'Ayer';
    var t = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'short' }).replace(/\.$/, '');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function porDia(cambios) {
    var dias = [], ultimo = null;
    cambios.forEach(function (c) {
      var k = claveDia(c.fecha);
      if (!ultimo || ultimo.clave !== k) { ultimo = { clave: k, titulo: nombreDia(c.fecha), cambios: [] }; dias.push(ultimo); }
      ultimo.cambios.push(c);
    });
    return dias;
  }
  /* «Charm, Mudanza, Android y 2 más»: las áreas del día, de la que más tiene a la que menos */
  function resumen(cambios) {
    var cuenta = {};
    cambios.forEach(function (c) { var a = c.area || 'Otros'; cuenta[a] = (cuenta[a] || 0) + 1; });
    var areas = Object.keys(cuenta).sort(function (a, b) { return cuenta[b] - cuenta[a]; });
    var vis = areas.slice(0, 3), resto = areas.length - vis.length;
    return vis.join(', ') + (resto ? ' y ' + resto + ' más' : '');
  }
  function renglon(c) {
    return h('div.nov-fila' + (c.nuevo ? '.nuevo' : ''), h('span.nov-area', c.area || ''), h('span.nov-texto', c.texto));
  }
  /* un día: los primeros `n` renglones y «Ver N más» que muestra el resto en el lugar */
  function lista(cambios, n) {
    var caja = App.caja(cambios.slice(0, n).map(renglon), 'nov-caja');
    if (cambios.length > n) {
      var mas = h('button.nov-mas', { type: 'button', onclick: function () {
        mas.remove(); cambios.slice(n).forEach(function (c) { caja.appendChild(renglon(c)); });
      } }, 'Ver ' + (cambios.length - n) + ' más', App.icono('abajo'));
      caja.appendChild(mas);
    }
    return caja;
  }
  function plegado(dia) {
    var lugar = h('div');
    var fila = App.fila({ titulo: App.plural(dia.cambios.length, 'cambio', 'cambios'), sub: resumen(dia.cambios), sub2: true,
      alTocar: function () { App.vaciar(lugar).appendChild(lista(dia.cambios, dia.cambios.length)); } });
    lugar.appendChild(App.caja([fila]));
    return lugar;
  }
  function dia(d, i) {
    var nuevos = d.cambios.filter(function (c) { return c.nuevo; }).length;
    var tit = h('span.nov-dia', d.titulo, nuevos ? h('span.insignia.info', App.plural(nuevos, 'nuevo', 'nuevos')) : null);
    /* el día más nuevo y los que tienen algo sin ver van abiertos (con lo nuevo a la vista, hasta 10); los demás, plegados */
    return App.seccion(tit, i === 0 || nuevos ? lista(d.cambios, Math.max(VISIBLES, Math.min(nuevos, 10))) : plegado(d));
  }
  function pintar(cuerpo, r) {
    App.vaciar(cuerpo);
    var est = App.E && App.E.estado, version = est && est.version ? ' Estás en la ' + est.version.replace(/\.0$/, '') + '.' : '';
    cuerpo.appendChild(h('div.nov-intro', 'Lo que entró a la oficina con cada actualización.' + version));
    var dias = porDia(r.cambios || []);
    if (!dias.length) { cuerpo.appendChild(App.vacio('chinche', 'Todavía no hay cambios', 'Cuando la oficina se actualice, lo que entró aparece acá.')); return; }
    var lugar = h('div.nov-dias');
    function mostrar(hasta) {
      App.vaciar(lugar);
      dias.slice(0, hasta).forEach(function (d, i) { lugar.appendChild(dia(d, i)); });
      if (dias.length > hasta) lugar.appendChild(h('button.nov-anteriores', { type: 'button', onclick: function () { mostrar(hasta + DIAS); } }, 'Ver los anteriores'));
    }
    mostrar(DIAS);
    cuerpo.appendChild(lugar);
  }
  function abrir() {
    /* si se abre desde el corcho o el menú, el aviso de «se actualizó» ya no hace falta */
    Array.prototype.forEach.call(document.querySelectorAll('.tostada'), function (t) {
      if (t.textContent.indexOf('Se actualizó la oficina') === 0) t.remove();
    });
    var hj = App.hoja({ titulo: 'Novedades', ancho: 620, clase: 'nov-hoja', sinPie: true });
    App.add(hj.cuerpo, App.cargando('Buscando lo que entró…'));
    consultar().then(function (r) {
      if (!r) { App.vaciar(hj.cuerpo).appendChild(App.avisoCaja('aviso', 'Esta instalación no sabe qué cambió.')); return; }
      pintar(hj.cuerpo, r);
      if (r.sinVer) App.api.post('/api/novedades/visto').then(function () { r.sinVer = 0; poner(r); }).catch(function () {});
    }).catch(function (e) { App.vaciar(hj.cuerpo).appendChild(App.avisoCaja('error', ['No pude ver qué cambió. ', e.message])); });
    return hj;
  }

  /* el ítem del menú Más (nav.js): con el número de lo que no viste */
  function itemMenu() {
    if (!hay()) return null;
    var n = sinVer();
    return { texto: 'Novedades', icono: 'chinche', nota: n ? String(n) : '', insignia: !!n, accion: abrir };
  }

  function revisar() { if (App.E && App.E.oficina) consultar().catch(function () {}); }
  /* la primera vez espera a que la oficina esté cargada: ahí puede tocar el aviso de «se actualizó» */
  var intentos = 0;
  function primera() {
    if (!(App.E && App.E.oficina)) { if (++intentos < 30) setTimeout(primera, 1500); return; }
    consultar().then(avisarTanda).catch(function () {});
  }
  setTimeout(primera, 2500);
  setInterval(revisar, 30 * 60000);

  return { consultar: consultar, abrir: abrir, sinVer: sinVer, hay: hay, alCambiar: alCambiar, itemMenu: itemMenu };
})();
