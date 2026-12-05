/* Tu agenda (en la Bandeja): los 7 días que vienen y, en cada uno,
   - «Para este día»: tus tareas (Google Tasks) y los hitos de los proyectos que vencen ese día (hoy también lo vencido).
     Los hitos llevan su círculo para cerrarlos; tus tareas se marcan en Google Tasks. Los asuntos de los agentes no van:
     su fecha suele ser cuándo vuelven a mirarlos, no algo tuyo, y ya están en Trabajo › Asuntos.
   - «A su hora»: los eventos de tu calendario (barra verde) y, más chicas y en gris, las tareas programadas de la oficina.
   El calendario y tus tareas los guarda la secretaría cuando revisa la fuente Calendario (GET /api/agenda,
   backend/src/agenda.ts): están al día de su última revisión, y el pie lo dice. */
window.App = window.App || {};
App.Agenda = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var DIAS = 7;
  var dia = 0;          // días desde hoy (0 = hoy)
  var datos = null;     // {agenda, tareas, proyectos} de la última carga
  var cajas = [];       // las secciones armadas: {el, hoy} (se repintan en el lugar)
  var pedido = 0, cargado = 0;

  /* ---------------- fechas ---------------- */
  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function diaISO(d) { var x = d.getDay(); return x === 0 ? 7 : x; }
  function fechaDia(n) { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; }
  function minutos(hhmm) { var p = /^(\d\d):(\d\d)$/.exec(hhmm || ''); return p ? +p[1] * 60 + +p[2] : null; }
  function hhmm(min) { return ('0' + Math.floor(min / 60)).slice(-2) + ':' + ('0' + (min % 60)).slice(-2); }
  function verHora(min) { return App.hora(hhmm(min)); }
  function fechaCorta(f) { return App.Proyectos && App.Proyectos.fechaCorta ? App.Proyectos.fechaCorta(f) : f; }

  /* ¿una tarea por días del mes corre esa fecha (y en ese mes, si tiene meses)? Un día que el mes no tiene (29, 30, 31) cae el último */
  function tocaDelMes(diasMes, meses, fecha) {
    if (meses && meses.map(Number).indexOf(fecha.getMonth() + 1) < 0) return false;
    var d = fecha.getDate(), ultimo = new Date(fecha.getFullYear(), fecha.getMonth() + 1, 0).getDate();
    return diasMes.some(function (x) { x = +x; return x === d || (d === ultimo && x > ultimo); });
  }
  /* las tareas programadas de la oficina que corren ese día, con su minuto */
  function rutinasDelDia(fecha) {
    var clave = ymd(fecha), iso = diaISO(fecha), out = [];
    (datos.tareas || []).forEach(function (t) {
      var min = null;
      if (t.tipo === 'unica') {
        var c = t.cuando ? new Date(t.cuando) : null;
        if (!c || isNaN(c) || ymd(c) !== clave) return;
        min = c.getHours() * 60 + c.getMinutes();
      } else {
        if (t.activa === false) return;
        if (t.diasMes ? !tocaDelMes(t.diasMes, t.meses, fecha) : (t.dias || []).map(Number).indexOf(iso) < 0) return;
        var p = t.proxima ? new Date(t.proxima) : null;
        min = p && !isNaN(p) && ymd(p) === clave ? p.getHours() * 60 + p.getMinutes() : minutos(t.hora);
        if (min === null) return;
      }
      out.push({ tipo: 'rutina', t: t, min: min });
    });
    return out;
  }

  /* ---------------- lo de cada día ---------------- */
  function activo(p) { return p.estado !== 'terminado' && p.estado !== 'descartado'; }
  /* lo que toca ese día, sin hora. `hoy`: también lo vencido */
  function paraElDia(fecha) {
    var clave = ymd(fecha), hoy = clave === ymd(new Date()), out = [];
    var toca = function (f) { return f === clave || (hoy && f < clave); };
    (datos.agenda.tareas || []).forEach(function (t) {
      if (t.dia ? toca(t.dia) : hoy) out.push({ tipo: 'tuya', t: t, f: t.dia || '' });
    });
    (datos.proyectos || []).filter(activo).forEach(function (p) {
      (p.hitosConFecha || []).forEach(function (x) { if (toca(x.fecha)) out.push({ tipo: 'hito', p: p, x: x, f: x.fecha }); });
    });
    /* lo vencido primero */
    return out.sort(function (a, b) { return (a.f || clave).localeCompare(b.f || clave); });
  }
  function aSuHora(fecha) {
    var clave = ymd(fecha);
    var evs = (datos.agenda.eventos || []).filter(function (e) { return e.dia === clave; }).map(function (e) {
      return { tipo: 'evento', e: e, min: e.hora ? minutos(e.hora) : -1 };
    });
    return evs.concat(rutinasDelDia(fecha)).sort(function (a, b) { return a.min - b.min || (a.tipo === 'evento' ? -1 : 1); });
  }
  function hayAlgo(fecha) {
    var clave = ymd(fecha);
    return { evento: (datos.agenda.eventos || []).some(function (e) { return e.dia === clave; }), para: paraElDia(fecha).length > 0 };
  }

  /* ---------------- filas ---------------- */
  function circulo(titulo, hacer) {
    var b = h('button.proy-check', { type: 'button', title: 'Listo', 'aria-label': 'Listo: ' + titulo, onclick: function (ev) {
      ev.stopPropagation();
      b.disabled = true; b.classList.add('hecho'); b.appendChild(App.icono('ok'));
      hacer().then(function () { setTimeout(recargar, 600); })
        .catch(function (e) { b.disabled = false; b.classList.remove('hecho'); b.textContent = ''; App.aviso(e.message || 'No pude cerrarlo.', true); });
    } });
    return b;
  }
  function vence(f, clave) { return f && f < clave ? 'venció ' + fechaCorta(f) : ''; }
  function filaPara(it, clave) {
    if (it.tipo === 'tuya') {
      return App.fila({ marca: 'menu', titulo: it.t.titulo, sub: ['Tus tareas', vence(it.f, clave)].filter(Boolean).join(' · '),
        title: it.t.titulo + ' · se marca en Google Tasks', clase: 'ag-fila' });
    }
    var p = it.p, x = it.x;
    var marcar = function () { return api().patch('/api/proyectos/' + encodeURIComponent(p.slug) + '/hitos/' + x.i, { hecho: true, esperado: x.texto }); };
    return App.fila({ marca: 'bandera', titulo: x.texto, clase: 'ag-fila',
      sub: ['Hito de «' + p.titulo + '»', vence(it.f, clave)].filter(Boolean).join(' · '),
      principal: circulo(x.texto, marcar),
      alTocar: function () { App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(p.slug)); } });
  }
  function filaHora(it) {
    if (it.tipo === 'evento') {
      var e = it.e;
      var sub = [e.hasta ? 'hasta ' + App.hora(e.hasta) : '', e.lugar || ''].filter(Boolean).join(' · ') || 'Calendario';
      return h('div.fila.ag-hora.ag-evento', { title: e.titulo + (e.lugar ? ' · ' + e.lugar : '') },
        h('span.ag-h', e.hora ? App.hora(e.hora) : 'todo el día'), h('span.ag-barra'),
        h('div.fila-txt', h('div.fila-tit', e.titulo), h('div.fila-sub', sub)));
    }
    var t = it.t, ag = App.agente(t.agente);
    return h('div.fila.ag-hora.ag-rutina.tocable', { role: 'button', tabindex: '0', title: t.nombre + ' · ' + (App.Tareas ? App.Tareas.cadencia(t) : ''),
      onclick: function () { App.Agente.verTarea(t.id); } },
      h('span.ag-h', verHora(it.min)), h('span.ag-barra'),
      h('div.fila-txt', h('div.fila-tit', t.nombre), h('div.fila-sub', 'Tarea de ' + (ag ? ag.nombre : App.humano.quien(t.agente)))));
  }

  /* ---------------- pintar ---------------- */
  function pie() {
    var ag = datos.agenda, sec = ag.secretaria, sa = App.secretaria && App.secretaria();
    if (ag.actualizado && sec) {
      return h('div.ayuda.ag-pie', 'Calendario y tareas al día de ' + App.hace(ag.actualizado) + ' · los trae ' + sec.nombre + ' en sus revisiones');
    }
    if (ag.calendario && sec) return h('div.ayuda.ag-pie', sec.nombre + ' trae tu calendario y tus tareas en su próxima revisión.');
    if (sa) {
      return h('div.ayuda.ag-pie', 'Para ver acá tu calendario y tus tareas, ',
        h('button.enlace-fila', { type: 'button', onclick: function () { App.Ajustes.abrir('secretaria'); } }, 'sumale la fuente Calendario a ' + sa.nombre), '.');
    }
    return h('div.ayuda.ag-pie', 'Con una secretaría que revise tu calendario, tus eventos y tus tareas aparecen acá.');
  }
  /* pinta una sección. `hoy`: la versión corta (el resumen del dock y la hoja del celular): sin la tira de días y sin
     las tareas de la oficina que ya pasaron, como «lo que queda de hoy» */
  function pintarEn(el, hoy) {
    var hijos = [];
    var d = hoy ? 0 : dia;
    if (!hoy) {
      var dias = h('div.ag-dias', { role: 'tablist', 'aria-label': 'Día' });
      for (var i = 0; i < DIAS; i++) (function (n) {
        var f = fechaDia(n), hay = hayAlgo(f);
        dias.appendChild(h('button.ag-dia' + (n === dia ? '.sel' : ''), { type: 'button', role: 'tab', 'aria-selected': n === dia ? 'true' : 'false',
          title: f.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }), onclick: function () { dia = n; pintar(); } },
          h('span.ag-dia-sem', n === 0 ? 'hoy' : f.toLocaleDateString('es', { weekday: 'short' }).replace('.', '')),
          h('b', String(f.getDate())),
          h('span.ag-pts', hay.evento ? h('i.ev') : null, hay.para ? h('i.para') : null)));
      })(i);
      hijos.push(dias);
    }
    var fecha = fechaDia(d), clave = ymd(fecha), para = paraElDia(fecha), horas = aSuHora(fecha);
    if (hoy) {
      var ahora = new Date(), min = ahora.getHours() * 60 + ahora.getMinutes();
      horas = horas.filter(function (it) { return it.tipo === 'evento' || it.min >= min; });
    }
    if (para.length) hijos.push(h('div.ag-rot', hoy ? 'Para hacer' : 'Para este día'), App.caja(para.map(function (it) { return filaPara(it, clave); }), 'ag-caja'));
    if (horas.length) hijos.push(h('div.ag-rot', 'A su hora'), App.caja(horas.map(filaHora), 'ag-caja'));
    if (!para.length && !horas.length) hijos.push(h('div.ag-nada', hoy ? 'Nada más para hoy.' : d === 0 ? 'Nada para hoy.' : 'Nada para ese día.'));
    hijos.push(pie());
    App.vaciar(el);
    App.add(el, h('h4.seccion-tit.rot', h('span', hoy ? 'Hoy en tu agenda' : 'Tu agenda')), hijos);
  }
  /* todas las secciones a la vista (la de la Bandeja y la del resumen pueden estar a la vez) */
  function pintar() {
    if (!datos) return;
    cajas = cajas.filter(function (c) { return c.el.isConnected || c.nueva; });
    cajas.forEach(function (c) { c.nueva = false; pintarEn(c.el, c.hoy); });
  }

  function cargar() {
    var n = ++pedido;
    var nada = function (def) { return function () { return def; }; };
    Promise.all([
      api().get('/api/agenda').catch(nada({ eventos: [], tareas: [] })),
      api().get('/api/tareas').then(function (r) { return r.tareas || []; }).catch(nada([])),
      api().get('/api/proyectos').then(function (r) { return r.proyectos || []; }).catch(nada([]))
    ]).then(function (rs) {
      if (n !== pedido) return;
      datos = { agenda: rs[0], tareas: rs[1], proyectos: rs[2] }; cargado = Date.now();
      pintar();
    });
  }
  function recargar() { if (cajas.some(function (c) { return c.el.isConnected; })) cargar(); }

  /* la sección, para meterla en la Bandeja (op.hoy: la versión corta, para el resumen del dock y la hoja del celular):
     lo último que se trajo al instante y se pone al día por detrás */
  function seccion(op) {
    var hoy = !!(op && op.hoy);
    var el = h('section.seccion-ui.ag' + (hoy ? '.ag-hoy' : ''));
    cajas.push({ el: el, hoy: hoy, nueva: true });
    if (datos) pintar();
    else App.add(el, h('h4.seccion-tit.rot', h('span', hoy ? 'Hoy en tu agenda' : 'Tu agenda')), h('div.ag-nada', 'Trayendo tu agenda…'));
    /* la Bandeja se repinta seguido (cada cosa que pasa en la oficina): la agenda se vuelve a traer cada medio minuto como mucho */
    if (!datos || Date.now() - cargado > 30000) cargar();
    return el;
  }

  return { seccion: seccion, recargar: recargar };
})();
