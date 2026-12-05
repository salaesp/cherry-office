/* Tu agenda (en la Bandeja): los 7 días que vienen y, en cada uno,
   - «Para este día»: tus tareas (Google Tasks), los asuntos de la secretaría y los hitos de los proyectos que vencen ese
     día (hoy también lo vencido); un asunto con hora va a su hora en la línea. Asuntos e hitos llevan su círculo para
     cerrarlos; tus tareas se marcan en Google Tasks. Los asuntos de los demás agentes no van: su fecha suele ser cuándo
     vuelven a mirarlos, no algo tuyo, y ya están en Trabajo › Asuntos.
   - El día hora por hora: los eventos de tu calendario (en verde) y las tareas programadas de la oficina (con su cara y
     cómo les fue), la línea de «ahora» y los ratos libres, que se tocan para crear una tarea a esa hora. En el resumen
     del dock (versión corta, solo hoy) es una lista, «A su hora», con lo que falta del día.
   El calendario y tus tareas los guarda la secretaría cuando revisa la fuente Calendario (GET /api/agenda,
   backend/src/agenda.ts): están al día de su última revisión, y el pie lo dice. */
window.App = window.App || {};
App.Agenda = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var DIAS = 7;
  var dia = 0;          // días desde hoy (0 = hoy)
  var datos = null;     // {agenda, tareas, proyectos, asuntos (los de la secretaría)} de la última carga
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
      out.push({ tipo: 'rutina', t: t, min: min, g: grupoT(t), estado: estadoRutina(t, fecha, clave, min) });
    });
    return out;
  }
  function grupoT(t) { return App.Tareas ? App.Tareas.grupo(t) : ''; }
  /* cómo le fue ese día: solo cuenta la última corrida si fue ese mismo día */
  function estadoRutina(t, fecha, clave, min) {
    var ahora = new Date(), hoy = ymd(ahora) === clave, ahoraMin = ahora.getHours() * 60 + ahora.getMinutes();
    var u = t.ultima, uDia = u && u.inicio ? ymd(new Date(u.inicio)) : null;
    if (t.corriendo && (hoy || t.tipo === 'unica')) return 'corriendo';
    if (grupoT(t) === 'permiso' && uDia === clave) return 'permiso';
    if (u && uDia === clave && !u.manual) return u.estado === 'error' ? 'error' : 'hecha';
    if (t.tipo === 'unica' && t.hecha) return 'hecha';
    if (hoy ? min < ahoraMin : fecha < ahora) return 'pasada';
    return 'futura';
  }

  /* ---------------- lo de cada día ---------------- */
  function activo(p) { return p.estado !== 'terminado' && p.estado !== 'descartado'; }
  /* lo que toca ese día, sin hora. `hoy`: también lo vencido */
  function paraElDia(fecha) {
    var clave = ymd(fecha), hoy = clave === ymd(new Date()), out = [];
    var toca = function (f) { return f === clave || (hoy && f < clave); };
    (datos.agenda.tareas || []).forEach(function (t) {
      if (t.dia === clave && t.hora) return;   // con hora: va a su hora en la línea
      if (t.dia ? toca(t.dia) : hoy) out.push({ tipo: 'tuya', t: t, f: t.dia || '' });
    });
    (datos.asuntos || []).forEach(function (t) {
      var f = (t.fecha || '').slice(0, 10), hora = (t.fecha || '').slice(11, 16);
      if (f && toca(f) && (!hora || f < clave)) out.push({ tipo: 'asunto', t: t, f: f });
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
    var as = (datos.asuntos || []).filter(function (t) { return (t.fecha || '').slice(0, 10) === clave && minutos((t.fecha || '').slice(11, 16)) !== null; })
      .map(function (t) { return { tipo: 'asunto', t: t, min: minutos(t.fecha.slice(11, 16)) }; });
    var tuyas = (datos.agenda.tareas || []).filter(function (t) { return t.dia === clave && minutos(t.hora) !== null; })
      .map(function (t) { return { tipo: 'tuya', t: t, min: minutos(t.hora) }; });
    return evs.concat(as, tuyas, rutinasDelDia(fecha)).sort(function (a, b) { return a.min - b.min || (a.tipo === 'evento' ? -1 : 1); });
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
    if (it.tipo === 'tuya') return filaTuya(it.t, vence(it.f, clave));
    if (it.tipo === 'asunto') return filaAsunto(it.t, vence(it.f, clave));
    var p = it.p, x = it.x;
    var marcar = function () { return api().patch('/api/proyectos/' + encodeURIComponent(p.slug) + '/hitos/' + x.i, { hecho: true, esperado: x.texto }); };
    return App.fila({ marca: 'bandera', tono: 'aviso', titulo: x.texto, clase: 'ag-fila',
      sub: ['Hito de «' + p.titulo + '»', vence(it.f, clave)].filter(Boolean).join(' · '),
      principal: circulo(x.texto, marcar),
      alTocar: function () { App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(p.slug)); } });
  }
  /* un asunto de la secretaría (son tuyos: lo que te anotó para seguir), con su círculo para darlo por resuelto */
  function filaAsunto(t, extra, conHora) {
    var a = App.agente(t.agente) || { id: t.agente, nombre: t.agente }, hora = (t.fecha || '').slice(11, 16);
    var cerrar = function () { return api().post('/api/secretaria/memoria/tema', { slug: t.slug, estado: 'resuelto' }); };
    return App.fila({ marca: a, titulo: t.titulo, clase: 'ag-fila',
      sub: [conHora && hora ? App.hora(hora) : '', extra || '', t.proximo || ''].filter(Boolean).join(' · ') || 'Asunto de ' + a.nombre,
      title: 'Asunto que sigue ' + a.nombre + ': ' + t.titulo,
      principal: circulo(t.titulo, cerrar),
      alTocar: function () { if (App.MemoriaAgente) App.MemoriaAgente.verAsunto(a, t, recargar); } });
  }
  /* la marca dice de dónde sale cada cosa: el calendario (verde), Google Tasks (azul), un proyecto (bandera) o la cara
     del agente (sus asuntos y sus tareas) */
  function textoEvento(e) {
    return [e.hora ? App.hora(e.hora) + (e.hasta ? ' a ' + App.hora(e.hasta) : '') : 'Todo el día', e.lugar || ''].filter(Boolean).join(' · ');
  }
  function filaEvento(e) {
    return App.fila({ marca: 'calendario', tono: 'ok', titulo: e.titulo, sub: textoEvento(e), title: 'Calendario · ' + e.titulo + (e.lugar ? ' · ' + e.lugar : ''), clase: 'ag-fila ag-evento' });
  }
  /* una tarea tuya de Google Tasks: tocarla la abre allá (con su id) */
  function filaTuya(t, extra, conHora) {
    return App.fila({ marca: 'tareas', tono: 'info', titulo: t.titulo, clase: 'ag-fila',
      sub: [conHora && t.hora ? App.hora(t.hora) : '', 'Google Tasks', extra || ''].filter(Boolean).join(' · '),
      title: t.titulo + (t.id ? ' · abrir en Google Tasks' : ''),
      alTocar: t.id ? function () { window.open('https://tasks.google.com/task/' + encodeURIComponent(t.id), '_blank', 'noopener'); } : null });
  }
  function filaHora(it) {
    if (it.tipo === 'tuya') return filaTuya(it.t, '', true);
    if (it.tipo === 'asunto') return filaAsunto(it.t, '', true);
    if (it.tipo === 'evento') return filaEvento(it.e);
    var t = it.t, ag = App.agente(t.agente);
    return App.fila({ marca: ag || 'reloj', titulo: t.nombre, sub: verHora(it.min) + ' · tarea de ' + (ag ? ag.nombre : App.humano.quien(t.agente)),
      title: t.nombre + ' · ' + (App.Tareas ? App.Tareas.cadencia(t) : ''), clase: 'ag-fila ag-rutina', flecha: false,
      alTocar: function () { App.Agente.verTarea(t.id); } });
  }


  /* ---------------- la línea del día, hora por hora ----------------
     Las horas con algo (y la de ahora) van una por una; las vacías seguidas se juntan en un renglón «libre» que se toca
     para crear una tarea a esa hora. El día arranca a las 8 (o antes, si hay algo antes); después de lo último va
     «Resto del día · libre». Los eventos de tu calendario en verde; las tareas de la oficina con su cara y cómo les fue. */
  function etiquetaHora(hr) { return App.formatoHora && App.formatoHora() === '12' ? App.horaSola(hr) : hhmm(hr * 60); }
  function lineaDelDia(fecha, items) {
    var hoy = ymd(fecha) === ymd(new Date()), ahora = new Date(), ahoraMin = ahora.getHours() * 60 + ahora.getMinutes(), horaAhora = ahora.getHours();
    var desde = 8, hasta = -1;
    items.forEach(function (it) { var hr = Math.floor(it.min / 60); if (hr < desde) desde = hr; if (hr > hasta) hasta = hr; });
    /* un evento que dura más ocupa también las horas que siguen hasta que termina: ahí va «sigue» y no cuentan como libres */
    var sigue = {};
    items.forEach(function (it) {
      if (it.tipo !== 'evento' || !it.e.hasta) return;
      var fin = minutos(it.e.hasta); if (fin === null || fin <= it.min) fin = 24 * 60;
      for (var x = Math.floor(it.min / 60) + 1; x * 60 < fin && x < 24; x++) { (sigue[x] = sigue[x] || []).push(it.e); if (x > hasta) hasta = x; }
    });
    if (hoy) { if (horaAhora < desde) desde = horaAhora; if (horaAhora > hasta) hasta = horaAhora; }
    var linea = h('div.ag-linea' + (App.formatoHora && App.formatoHora() === '12' ? '.h12' : '')), libreDesde = null;
    function cerrarLibre(fin) {
      if (libreDesde === null) return;
      linea.appendChild(tramoLibre(fecha, libreDesde, fin, hoy && libreDesde < horaAhora, hasta < 0 ? 'todo' : fin === 24 ? 'resto' : ''));
      libreDesde = null;
    }
    for (var hr = desde; hr <= hasta; hr++) {
      var deLaHora = items.filter(function (it) { return Math.floor(it.min / 60) === hr; });
      var esAhora = hoy && hr === horaAhora;
      var siguen = sigue[hr] || [];
      if (!deLaHora.length && !esAhora && !siguen.length) { if (libreDesde === null) libreDesde = hr; continue; }
      cerrarLibre(hr);
      var slot = h('div.ag-slot');
      siguen.forEach(function (e) { slot.appendChild(h('div.ag-sigue', { title: e.titulo + ' · ' + textoEvento(e) }, App.icono('calendario'), h('span', e.titulo + ' · hasta ' + App.hora(e.hasta)))); });
      var antes = esAhora ? deLaHora.filter(function (it) { return it.min <= ahoraMin; }) : deLaHora;
      var despues = esAhora ? deLaHora.filter(function (it) { return it.min > ahoraMin; }) : [];
      antes.forEach(function (it) { slot.appendChild(bloque(it)); });
      if (esAhora) slot.appendChild(h('div.ag-ahora', { 'aria-label': 'Ahora' }, h('span', 'ahora · ' + verHora(ahoraMin))));
      despues.forEach(function (it) { slot.appendChild(bloque(it)); });
      linea.appendChild(h('div.ag-fila-hora' + (esAhora && !deLaHora.length && !siguen.length ? '.libre' : ''), h('div.ag-hora-n', etiquetaHora(hr)), slot));
    }
    if (hasta < 23) { libreDesde = Math.max(desde, hasta + 1); cerrarLibre(24); }
    return linea;
  }
  function tramoLibre(fecha, ini, fin, pasado, tipo) {
    var txt = tipo === 'todo' ? 'Todo el día · libre' : tipo === 'resto' ? 'Resto del día · libre' : verHora(ini * 60) + ' a ' + verHora(fin * 60) + ' · libre';
    var pastilla = pasado
      ? h('div.ag-libre.pasado', h('span.ag-libre-txt', txt))
      : h('button.ag-libre', { type: 'button', title: 'Nueva tarea a las ' + verHora(ini * 60),
        onclick: function () { App.Tareas.nueva({ fecha: ymd(fecha), hora: hhmm(ini * 60) }, recargar); } },
        h('span.ag-libre-txt', txt), h('span.ag-libre-mas', App.icono('mas'), h('span.ag-libre-mas-txt', 'Nueva tarea')));
    return h('div.ag-fila-hora.tramo' + (pasado ? '.pasada' : ''), h('div.ag-hora-n'), h('div.ag-slot', pastilla));
  }
  var CLAVE = { hecha: 'listo', error: 'fallo', permiso: 'te_espera', corriendo: 'trabajando', pasada: 'No corrió' };
  function bloque(it) {
    if (it.tipo === 'tuya') return App.caja([filaTuya(it.t, '', true)], 'ag-blq');
    if (it.tipo === 'asunto') return App.caja([filaAsunto(it.t, '', true)], 'ag-blq');
    if (it.tipo === 'evento') return App.caja([filaEvento(it.e)], 'ag-blq');
    var t = it.t, ag = App.agente(t.agente);
    var abrir = function (ev) {
      if (it.estado === 'corriendo' && App.Agente.verCorriendo) { App.Agente.verCorriendo(t.id); return; }
      var ver = ag ? [{ texto: 'Abrir la tarea', icono: 'reloj', accion: function () { App.Agente.verTarea(t.id); } }, '-'] : [];
      App.menu(ev.currentTarget, [{ titulo: t.nombre + ' · ' + verHora(it.min) }].concat(ver, App.Tareas.acciones(t, it.g, recargar, true)), 'menu-trabajo');
    };
    return App.caja([App.fila({ marca: ag || 'reloj', titulo: t.nombre, sub: verHora(it.min) + ' · ' + (ag ? ag.nombre : App.humano.quien(t.agente)),
      title: it.estado === 'corriendo' ? t.nombre + ' · mirar en vivo' : t.nombre + ' · ' + App.Tareas.cadencia(t),
      estado: CLAVE[it.estado] ? App.estado(CLAVE[it.estado]) : null, flecha: false, alTocar: abrir })], 'ag-blq');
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
    if (hoy) {
      if (horas.length) hijos.push(h('div.ag-rot', 'A su hora'), App.caja(horas.map(filaHora), 'ag-caja'));
      if (!para.length && !horas.length) hijos.push(h('div.ag-nada', 'Nada más para hoy.'));
    } else {
      var todoElDia = horas.filter(function (it) { return it.min < 0; });
      if (todoElDia.length) hijos.push(h('div.ag-rot', 'Todo el día'), App.caja(todoElDia.map(filaHora), 'ag-caja'));
      hijos.push(lineaDelDia(fecha, horas.filter(function (it) { return it.min >= 0; })));
    }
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
      api().get('/api/proyectos').then(function (r) { return r.proyectos || []; }).catch(nada([])),
      api().get('/api/seguimiento').then(function (r) { return (r.asuntos || []).filter(function (t) { return t.privado; }); }).catch(nada([]))
    ]).then(function (rs) {
      if (n !== pedido) return;
      datos = { agenda: rs[0], tareas: rs[1], proyectos: rs[2], asuntos: rs[3] }; cargado = Date.now();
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
