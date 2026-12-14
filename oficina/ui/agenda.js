/* Tu agenda, dentro de Pendiente (lienzo, «Pendiente, rehecho»): una lista para leer de arriba abajo, sin tira de días ni
   línea de ahora. Pendiente tiene arriba dos pestañas (parte.js) y la agenda se pinta según la elegida:
   - Hoy: lo que sigue en un bloque chico con su ✓, el resto del día, «De antes» (lo atrasado: tus tareas de Google Tasks,
     los asuntos de la secretaría y los hitos vencidos de los proyectos, cada uno una vez), «La oficina hoy» (las tareas
     programadas que faltan) y «Mañana» con lo que hay.
   - Todo: «Se te pasó», hoy, lo de la oficina, «Lo que viene» día por día (7 días) y tus tareas sin fecha.
   Tus tareas, los asuntos y los hitos llevan su círculo para cerrarlos (una tarea de Google Tasks la completa allá la
   secretaría, POST /api/agenda/tareas/hecha, y mientras tanto se ve tachada); los eventos del calendario llevan una raya
   verde, porque no se tachan. Los asuntos de los demás agentes no van: su fecha suele ser cuándo vuelven a mirarlos, no
   algo tuyo, y ya están en Trabajo › Asuntos. La versión corta (el resumen del dock y la hoja del celular) es lo que
   queda de hoy.
   El calendario y tus tareas los guarda la secretaría cuando revisa la fuente Calendario (GET /api/agenda,
   backend/src/agenda.ts): están al día de su última revisión, y el pie lo dice. */
window.App = window.App || {};
App.Agenda = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var DIAS = 7;
  var datos = null;     // {agenda, tareas, proyectos, asuntos (los de la secretaría)} de la última carga
  var cajas = [];       // las secciones armadas: {el, hoy} (se repintan en el lugar)
  var pedido = 0, cargado = 0;
  var verAtrasadas = false;  // «N atrasadas» desplegado
  var reloj = null;          // mientras una tarea se está cerrando en Google Tasks, se vuelve a mirar cada tanto

  /* ---------------- fechas ---------------- */
  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function diaISO(d) { var x = d.getDay(); return x === 0 ? 7 : x; }
  function fechaDia(n) { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; }
  function minutos(hhmm) { var p = /^(\d\d):(\d\d)$/.exec(hhmm || ''); return p ? +p[1] * 60 + +p[2] : null; }
  function hhmm(min) { return ('0' + Math.floor(min / 60)).slice(-2) + ':' + ('0' + (min % 60)).slice(-2); }
  function verHora(min) { return App.hora(hhmm(min)); }
  function fechaCorta(f) { return App.Proyectos && App.Proyectos.fechaCorta ? App.Proyectos.fechaCorta(f) : f; }
  function ahoraMin() { var a = new Date(); return a.getHours() * 60 + a.getMinutes(); }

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
      out.push({ t: t, min: min, g: grupoT(t), estado: estadoRutina(t, fecha, clave, min) });
    });
    return out.sort(function (a, b) { return a.min - b.min; });
  }
  function grupoT(t) { return App.Tareas ? App.Tareas.grupo(t) : ''; }
  /* cómo le fue ese día: solo cuenta la última corrida si fue ese mismo día */
  function estadoRutina(t, fecha, clave, min) {
    var ahora = new Date(), hoy = ymd(ahora) === clave;
    var u = t.ultima, uDia = u && u.inicio ? ymd(new Date(u.inicio)) : null;
    if (t.corriendo && (hoy || t.tipo === 'unica')) return 'corriendo';
    if (grupoT(t) === 'permiso' && uDia === clave) return 'permiso';
    if (u && uDia === clave && !u.manual) return u.estado === 'error' ? 'error' : 'hecha';
    if (t.tipo === 'unica' && t.hecha) return 'hecha';
    if (hoy ? min < ahoraMin() : fecha < ahora) return 'pasada';
    return 'futura';
  }

  /* ---------------- lo de cada día ----------------
     Cada cosa es {tipo: 'tuya'|'asunto'|'hito'|'evento', ..., min (null si no tiene hora), f (su día)} */
  function activo(p) { return p.estado !== 'terminado' && p.estado !== 'descartado'; }
  function diaAsunto(t) { return (t.fecha || '').slice(0, 10); }
  function horaAsunto(t) { return minutos((t.fecha || '').slice(11, 16)); }
  /* lo que venció antes de hoy, lo más viejo primero */
  function atrasadas() {
    var hoy = ymd(new Date()), out = [];
    (datos.agenda.tareas || []).forEach(function (t) { if (t.dia && t.dia < hoy) out.push({ tipo: 'tuya', t: t, f: t.dia, min: minutos(t.hora) }); });
    (datos.asuntos || []).forEach(function (t) { var f = diaAsunto(t); if (f && f < hoy) out.push({ tipo: 'asunto', t: t, f: f, min: horaAsunto(t) }); });
    (datos.proyectos || []).filter(activo).forEach(function (p) {
      (p.hitosConFecha || []).forEach(function (x) { if (x.fecha < hoy) out.push({ tipo: 'hito', p: p, x: x, f: x.fecha, min: null }); });
    });
    return out.sort(function (a, b) { return a.f.localeCompare(b.f) || (a.min || 0) - (b.min || 0); });
  }
  /* lo de ese día: sin hora primero (los eventos de todo el día, después lo tuyo) y lo que tiene hora en orden */
  function delDia(fecha) {
    var clave = ymd(fecha), out = [];
    (datos.agenda.eventos || []).forEach(function (e) { if (e.dia === clave) out.push({ tipo: 'evento', e: e, f: clave, min: minutos(e.hora) }); });
    (datos.agenda.tareas || []).forEach(function (t) { if (t.dia === clave) out.push({ tipo: 'tuya', t: t, f: clave, min: minutos(t.hora) }); });
    (datos.asuntos || []).forEach(function (t) { if (diaAsunto(t) === clave) out.push({ tipo: 'asunto', t: t, f: clave, min: horaAsunto(t) }); });
    (datos.proyectos || []).filter(activo).forEach(function (p) {
      (p.hitosConFecha || []).forEach(function (x) { if (x.fecha === clave) out.push({ tipo: 'hito', p: p, x: x, f: clave, min: null }); });
    });
    /* un evento y una tarea tuya con el mismo nombre a la misma hora son lo mismo cargado en dos lados: una sola fila (la del
       evento, con el círculo de la tarea para cerrarla) */
    var norm = function (t) { return String(t || '').toLowerCase().replace(/\s+/g, ' ').trim(); };
    out.forEach(function (it) {
      if (it.tipo !== 'evento' || it.min === null) return;
      var par = out.filter(function (x) { return x.tipo === 'tuya' && !x.junto && x.min === it.min && norm(x.t.titulo) === norm(it.e.titulo); })[0];
      if (par) { par.junto = true; it.tarea = par.t; }
    });
    out = out.filter(function (x) { return !x.junto; });
    var orden = { evento: 0, tuya: 1, asunto: 2, hito: 3 };
    return out.sort(function (a, b) {
      if ((a.min === null) !== (b.min === null)) return a.min === null ? -1 : 1;
      return (a.min || 0) - (b.min || 0) || orden[a.tipo] - orden[b.tipo];
    });
  }
  function sinFecha() { return (datos.agenda.tareas || []).filter(function (t) { return !t.dia; }); }
  /* hasta cuándo ocupa algo con hora (un evento, hasta que termina; lo demás, media hora) */
  function fin(it) {
    if (it.tipo === 'evento') { var b = minutos(it.e.hasta); return b !== null && b > it.min ? b : it.min + 30; }
    return it.min + 30;
  }
  /* ---------------- renglones ---------------- */
  function circulo(titulo, hacer, clase) {
    var b = h('button.proy-check' + (clase || ''), { type: 'button', title: 'Listo', 'aria-label': 'Listo: ' + titulo, onclick: function (ev) {
      ev.stopPropagation();
      var r = b.closest('.ag-r');
      b.disabled = true; b.classList.add('hecho'); b.appendChild(App.icono('ok')); if (r) r.classList.add('hecha');
      hacer().then(function () { setTimeout(recargar, 600); })
        .catch(function (e) { b.disabled = false; b.classList.remove('hecho'); b.textContent = ''; if (r) r.classList.remove('hecha'); App.aviso(e.message || 'No pude cerrarlo.', true); });
    } });
    return b;
  }
  /* el círculo de una tarea de Google Tasks: la completa allá la secretaría (tarda un rato); mientras, queda marcada */
  function circuloTuya(t) {
    if (!t.id) return h('span.ag-r-ico.info', App.icono('tareas'));
    if (t.cerrando) return h('span.proy-check.hecho.ag-cerrando', { title: 'Marcándola como hecha en Google Tasks…', role: 'img', 'aria-label': 'Marcándola como hecha' }, App.icono('ok'));
    return circulo(t.titulo, function () { return api().post('/api/agenda/tareas/hecha', { id: t.id }); }, '.info');
  }
  function vence(f, clave) {
    if (!f || f >= clave) return '';
    var ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
    return f === ymd(ayer) ? 'ayer' : fechaCorta(f);
  }
  /* un renglón: la hora (o nada), la marca, el título, a la derecha una sola cosa y, solo si hace falta, una bajada.
     op: {hora, marca, titulo, sub, der, horas: [empieza, termina?] (a la derecha, una arriba de la otra), alTocar, title, clase} */
  function renglon(op) {
    var tocar = op.alTocar || null;
    var el = h('div.ag-r' + (op.clase ? '.' + op.clase : '') + (tocar ? '.tocable' : ''), {
      title: op.title || null, onclick: tocar, role: tocar ? 'button' : null, tabindex: tocar ? '0' : null,
      onkeydown: tocar ? function (ev) { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === ev.currentTarget) { ev.preventDefault(); tocar(ev); } } : null },
      op.hora === false ? null : h('span.ag-r-hora', op.hora || ''),
      h('span.ag-r-marca', op.marca),
      h('span.ag-r-txt', h('span.ag-r-tit', op.titulo), op.sub ? h('span.ag-r-sub', op.sub) : null),
      op.der || null,
      op.horas ? h('span.ag-r-horas', h('b', op.horas[0]), op.horas[1] ? h('i', op.horas[1]) : null) : null);
    /* mantener apretado (o clic derecho): su menú, armado al abrirlo (App.mantener) */
    if (op.mas) App.mantener(el, function () { return op.mas(el); }, { titulo: op.titulo });
    return el;
  }
  /* los ítems de menú que tienen todas: cerrarla (aprieta su mismo círculo), y preguntarle a la secretaría con la cosa ya escrita */
  function itemCerrar(texto) {
    return function (el) {
      var b = el.querySelector('.proy-check:not(.hecho)');
      return b ? { texto: texto, icono: 'ok', accion: function () { b.click(); } } : null;
    };
  }
  function itemPreguntar(texto) {
    var sa = App.secretaria && App.secretaria();
    return sa && App.Agente && App.Agente.preguntar ? { texto: 'Preguntarle a ' + sa.nombre, icono: 'charla', accion: function () { App.Agente.preguntar(sa.id, texto); } } : null;
  }
  /* una cosa de la agenda como renglón. `cual`: {clave (el día que se mira), atrasada?, sinHora?} */
  function renglonDe(it, cual) {
    if (cual.sigue) {
      var el = renglonDe(it, { clave: cual.clave, sinHora: true });
      var sub = el.querySelector('.ag-r-sub'), linea = [it.min !== null ? verHora(it.min) : '', fuente(it)].filter(Boolean).join(' · ');
      var hastaE = it.tipo === 'evento' ? minutos(it.e.hasta) : null;
      if (it.tipo === 'evento' && sub) sub.textContent = [verHora(it.min) + (hastaE !== null && hastaE > it.min ? ' a ' + verHora(hastaE) : ''), sub.textContent].filter(Boolean).join(' · ');
      else if (it.tipo === 'evento' && it.min !== null) el.querySelector('.ag-r-txt').appendChild(h('span.ag-r-sub', verHora(it.min) + (hastaE !== null && hastaE > it.min ? ' a ' + verHora(hastaE) : '')));
      else if (sub) sub.textContent = linea; else el.querySelector('.ag-r-txt').appendChild(h('span.ag-r-sub', linea));
      return el;
    }
    /* la hora no va en una columna a la izquierda: el círculo o la raya quedan siempre al borde y la hora (y, en un evento,
       hasta cuándo) va a la derecha, una arriba de la otra (lienzo, «C2») */
    var hora = false, horas = cual.sinHora || it.min === null ? null : [verHora(it.min)];
    if (it.tipo === 'evento') {
      var e = it.e, hasta = minutos(e.hasta), tt = it.tarea;
      if (horas && hasta !== null && hasta > it.min) horas.push(verHora(hasta));
      return renglon({ hora: hora, horas: horas, marca: tt ? circuloTuya(tt) : h('span.ag-raya'), titulo: e.titulo, clase: 'evento' + (tt && tt.cerrando ? '.hecha' : ''),
        sub: [e.lugar || '', tt ? 'calendario y tareas' : ''].filter(Boolean).join(' · ') || null,
        title: 'Calendario · ' + e.titulo + (e.lugar ? ' · ' + e.lugar : '') + (e.con ? ' · con ' + e.con : ''),
        mas: function () { return [itemPreguntar('Sobre «' + e.titulo + '»' + (it.min !== null ? ' de las ' + verHora(it.min) : '') + ': ')]; } });
    }
    if (it.tipo === 'tuya') {
      var t = it.t, cu = cual.atrasada ? [vence(it.f, cual.clave), it.min !== null ? verHora(it.min) : ''].filter(Boolean).join(' ') : '';
      return renglon({ hora: hora, horas: horas, marca: circuloTuya(t), titulo: t.titulo, clase: t.cerrando ? 'hecha' : '',
        sub: cual.atrasada ? ['Google Tasks', cu].filter(Boolean).join(' · ') : null,
        title: t.titulo + ' · Google Tasks' + (t.id ? ' · abrir' : ''),
        alTocar: t.id ? function () { window.open('https://tasks.google.com/task/' + encodeURIComponent(t.id), '_blank', 'noopener'); } : null,
        mas: function (el) {
          return [itemCerrar('Listo')(el), t.id ? { texto: 'Abrir en Google Tasks', icono: 'abrir', accion: function () { window.open('https://tasks.google.com/task/' + encodeURIComponent(t.id), '_blank', 'noopener'); } } : null,
            itemPreguntar('Sobre mi tarea «' + t.titulo + '»: ')];
        } });
    }
    if (it.tipo === 'asunto') {
      var s = it.t, a = App.agente(s.agente) || { id: s.agente, nombre: s.agente }, M = App.MemoriaAgente, c = M && M.compromiso(s);
      var desde = cual.atrasada ? (c && c.tipo === 'deben' ? 'desde el ' + fechaCorta(it.f) : vence(it.f, cual.clave)) : '';
      return renglon({ hora: hora, horas: horas, titulo: s.titulo,
        marca: circulo(s.titulo, function () { return api().post('/api/secretaria/memoria/tema', { slug: s.slug, estado: 'resuelto' }); }),
        der: c && M.insigniaCompromiso ? M.insigniaCompromiso(c) : null,
        sub: cual.atrasada ? [desde, c ? c.texto : s.proximo || ''].filter(Boolean).join(' · ') || null : null,
        title: 'Asunto que sigue ' + a.nombre + ': ' + s.titulo + (s.proximo ? ' · ' + s.proximo : ''),
        alTocar: function () { if (M) M.verAsunto(a, s, recargar); },
        mas: function (el) {
          return [itemCerrar('Ya está')(el), M ? { texto: 'Abrir el asunto', icono: 'abrir', accion: function () { M.verAsunto(a, s, recargar); } } : null,
            itemPreguntar('Sobre el asunto «' + s.titulo + '»: ')];
        } });
    }
    var p = it.p, x = it.x;
    var marcar = function () { return api().patch('/api/proyectos/' + encodeURIComponent(p.slug) + '/hitos/' + x.i, { hecho: true, esperado: x.texto }); };
    return renglon({ hora: hora, horas: horas, marca: circulo(x.texto, marcar, '.aviso'), titulo: x.texto,
      sub: cual.atrasada ? ['Hito de «' + p.titulo + '»', vence(it.f, cual.clave)].filter(Boolean).join(' · ') : null,
      title: 'Hito de «' + p.titulo + '»',
      alTocar: function () { App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(p.slug)); },
      mas: function (el) {
        return [itemCerrar('Hecho')(el), { texto: 'Abrir el proyecto', icono: 'abrir', accion: function () { App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(p.slug)); } },
          itemPreguntar('Sobre el hito «' + x.texto + '» de «' + p.titulo + '»: ')];
      } });
  }
  /* de dónde sale una cosa, en palabras (la bajada del bloque «Sigue») */
  function fuente(it) {
    if (it.tipo === 'tuya') return 'Google Tasks';
    if (it.tipo === 'asunto') { var a = App.agente(it.t.agente); return a ? 'Lo sigue ' + a.nombre : 'Asunto'; }
    if (it.tipo === 'hito') return 'Hito de «' + it.p.titulo + '»';
    return '';
  }
  function claveDe(it) { return it.tipo + '|' + (it.min === null ? '' : it.min) + '|' + (it.tipo === 'hito' ? it.x.texto : it.tipo === 'evento' ? it.e.titulo : it.t.titulo); }
  /* lo que sigue hoy: lo primero con hora que todavía no terminó (un evento en curso cuenta) y que no se está cerrando */
  function loQueSigue(fecha) {
    var ahora = ahoraMin();
    return delDia(fecha).filter(function (it) { return it.min !== null && fin(it) > ahora && !(it.tipo === 'tuya' && it.t.cerrando); })[0] || null;
  }
  function cuantoFalta(min) {
    var d = min - ahoraMin();
    if (d <= 0) return 'ahora';
    if (d < 60) return 'en ' + d + ' min';
    if (d <= 180) { var hs = Math.floor(d / 60), m = d % 60; return 'en ' + hs + ' h' + (m >= 15 ? ' ' + m + ' min' : ''); }
    return 'a las ' + verHora(min);
  }
  /* «Sigue»: un bloque chico arriba con lo próximo y, si se puede cerrar, un ✓ grande a la derecha (aprieta el mismo
     círculo de su renglón). Tocarlo o mantenerlo apretado hace lo mismo que en la lista */
  function bloqueSigue(it, clave) {
    var r = renglonDe(it, { clave: clave, sigue: true });
    var ok = r.querySelector('.ag-r-marca .proy-check:not(.hecho)');
    if (ok) {
      ok.appendChild(App.icono('ok')); ok.classList.add('ag-ok'); r.appendChild(ok.parentNode);
      /* al tocar el ✓, un aviso dice qué sigue después («Listo «…». Sigue …, 09:30.») */
      ok.addEventListener('click', function () {
        var c = claveDe(it), resto = delDia(fechaDia(0)).filter(function (x) { return x.min !== null && claveDe(x) !== c && fin(x) > ahoraMin(); });
        var sig = resto[0], tit = function (x) { return x.tipo === 'hito' ? x.x.texto : x.tipo === 'evento' ? x.e.titulo : x.t.titulo; };
        App.aviso('Listo «' + tit(it) + '».' + (sig ? ' Sigue «' + tit(sig) + '», ' + verHora(sig.min) + '.' : ' No queda nada más con hora hoy.'));
      });
    }
    return h('div.ag-sigue', h('div.ag-sigue-cab', it.min <= ahoraMin() ? 'Ahora' : 'Sigue · ' + cuantoFalta(it.min)), r);
  }
  /* una tarea programada de la oficina: su cara, el nombre, y a la derecha cómo le fue o a qué hora corre */
  var CLAVE = { hecha: 'listo', error: 'fallo', permiso: 'te_espera', corriendo: 'trabajando' };
  function renglonRutina(r) {
    var t = r.t, ag = App.agente(t.agente);
    var marca = ag ? App.retratoImg(ag, 'ag-r-cara', 48) : h('span.ag-r-ico', App.icono('reloj'));
    var der = CLAVE[r.estado] ? App.estado(CLAVE[r.estado]) : h('span.ag-r-cuando', verHora(r.min));
    var cad = App.Tareas ? App.Tareas.cadencia(t) : '';
    return renglon({ hora: false, marca: marca, titulo: t.nombre, der: der, clase: 'rutina',
      title: t.nombre + ' · ' + (ag ? ag.nombre : App.humano.quien(t.agente)) + (cad ? ' · ' + cad : ''),
      alTocar: function (ev) {
        if (r.estado === 'corriendo' && App.Agente.verCorriendo) { App.Agente.verCorriendo(t.id); return; }
        var ver = ag ? [{ texto: 'Abrir la tarea', icono: 'reloj', accion: function () { App.Agente.verTarea(t.id); } }, '-'] : [];
        App.menu(ev.currentTarget, [{ titulo: t.nombre + ' · ' + verHora(r.min) }].concat(ver, App.Tareas.acciones(t, r.g, recargar, true)), 'menu-trabajo');
      } });
  }

  /* ---------------- la lista de un día ---------------- */
  /* lo del día: primero lo que no tiene hora, después lo que tiene, en orden; en hoy, sin lo que ya pasó */
  function listaDelDia(fecha, saltear) {
    var clave = ymd(fecha), hoy = clave === ymd(new Date()), ahora = ahoraMin();
    var cosas = delDia(fecha).filter(function (it) { return !saltear || claveDe(it) !== saltear; });
    return cosas.filter(function (it) { return it.min === null; })
      .concat(cosas.filter(function (it) { return it.min !== null && (!hoy || fin(it) > ahora); }));
  }
  /* un día: lo que no tiene hora, arriba en un recuadro «Todo el día» (su círculo en la misma columna que los de abajo);
     después lo que tiene hora, en orden */
  function bloquesDia(cosas, clave) {
    var sin = cosas.filter(function (it) { return it.min === null; }), con = cosas.filter(function (it) { return it.min !== null; });
    var fila = function (it) { return renglonDe(it, { clave: clave }); };
    return [
      sin.length ? h('div.ag-todo-dia', h('div.ag-todo-dia-tit', 'Todo el día'), h('div.ag-lista', sin.map(fila))) : null,
      con.length ? h('div.ag-lista', con.map(fila)) : null
    ].filter(Boolean);
  }
  /* «N atrasadas»: plegado muestra de qué se trata; abierto, cada una con cuándo vencía */
  function bloqueAtrasadas(clave) {
    var at = atrasadas();
    if (!at.length) return null;
    var titulos = at.map(function (it) { return it.tipo === 'hito' ? it.x.texto : it.t.titulo; });
    var cab = h('button.ag-atr-cab', { type: 'button', 'aria-expanded': verAtrasadas ? 'true' : 'false', onclick: function () { verAtrasadas = !verAtrasadas; pintar(); } },
      h('i.ag-atr-pt'),
      h('span.ag-atr-txt', h('b', at.length === 1 ? '1 atrasada' : at.length + ' atrasadas'), verAtrasadas ? null : h('span', titulos.join(', '))),
      h('span.ag-flecha', App.icono('flecha')));
    return h('div.ag-atr' + (verAtrasadas ? '.abierto' : ''), cab,
      verAtrasadas ? h('div.ag-atr-lista', at.map(function (it) { return renglonDe(it, { clave: clave, atrasada: true, sinHora: true }); })) : null);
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
  /* pinta una sección. `hoy`: la versión corta (el resumen del dock y la hoja del celular): sin la tira de días, sin lo
     que ya pasó ni los ratos libres, como «lo que queda de hoy» */
  /* La agenda dentro de Pendiente (lienzo, «Pendiente, rehecho»): «Hoy» y «Todo» son las pestañas de arriba de Pendiente
     (parte.js), no de la agenda. Hoy: lo que sigue, el resto del día, «De antes» (cada una, una sola vez), «La oficina hoy» y
     «Mañana» con lo que hay. Todo: «Se te pasó», hoy, lo de la oficina y «Lo que viene» día por día. Sin la tira de días ni
     la línea de ahora: una lista para leer de arriba abajo */
  var MAX_ANTES = 3, MAX_MANANA = 4;
  function etiquetaDia(f, n) { return n === 1 ? 'Mañana' : f.toLocaleDateString('es', { weekday: 'short', day: 'numeric' }).replace('.', ''); }
  function pintarPendiente(el, todo) {
    var hoyF = fechaDia(0), clave = ymd(hoyF), hijos = [];
    var rot = function (t) { return h('div.ag-rot', t); };
    var lista = function (filas, clase) { return h('div.ag-lista' + (clase || '') + (App.formatoHora && App.formatoHora() === '12' ? '.h12' : ''), filas); };
    var at = atrasadas();
    var deAntes = function (xs) { return xs.map(function (it) { return renglonDe(it, { clave: clave, atrasada: true, sinHora: true }); }); };
    var rutinas = rutinasDelDia(hoyF).filter(function (r) { return r.estado === 'corriendo' || r.estado === 'permiso' || r.min >= ahoraMin(); });
    if (!todo) {
      var sigue = loQueSigue(hoyF);
      if (sigue) hijos.push(bloqueSigue(sigue, clave));
      var filas = listaDelDia(hoyF, sigue ? claveDe(sigue) : null);
      if (filas.length) { if (sigue) hijos.push(rot('Después')); hijos.push(bloquesDia(filas, clave)); }
      if (at.length) {
        var vis = verAtrasadas ? at : at.slice(0, MAX_ANTES);
        hijos.push(rot('De antes'), lista(deAntes(vis)));
        if (at.length > vis.length) hijos.push(h('button.enlace.ag-mas', { type: 'button', onclick: function () { verAtrasadas = true; pintar(); } },
          'Y ' + (at.length - vis.length) + ' más'));
      }
      if (rutinas.length) hijos.push(rot('La oficina hoy'), lista(rutinas.map(renglonRutina), '.ag-oficina'));
      var fm = fechaDia(1), man = delDia(fm);
      if (man.length) {
        hijos.push(rot('Mañana'), bloquesDia(man.slice(0, MAX_MANANA), ymd(fm)));
        if (man.length > MAX_MANANA) hijos.push(h('button.enlace.ag-mas', { type: 'button', onclick: function () { if (alPedirTodo) alPedirTodo(); } },
          'Y ' + (man.length - MAX_MANANA) + ' más'));
      }
    } else {
      if (at.length) hijos.push(rot('Se te pasó'), lista(deAntes(at)));
      var hoyFilas = listaDelDia(hoyF, null);
      if (hoyFilas.length) hijos.push(rot('Hoy'), bloquesDia(hoyFilas, clave));
      if (rutinas.length) hijos.push(rot('Hoy · la oficina'), lista(rutinas.map(renglonRutina), '.ag-oficina'));
      var viene = [];
      for (var n = 1; n < DIAS; n++) {
        var f = fechaDia(n), cosas = delDia(f);
        if (cosas.length) viene.push(h('div.ag-dia-tit', etiquetaDia(f, n)), bloquesDia(cosas, ymd(f)));
      }
      if (viene.length) hijos.push(rot('Lo que viene'), viene);
      var sueltas = sinFecha();
      if (sueltas.length) hijos.push(rot('Sin fecha'), lista(sueltas.map(function (t) { return renglonDe({ tipo: 'tuya', t: t, f: '', min: null }, { clave: clave }); })));
      if (!hijos.length) hijos.push(h('div.ag-nada', 'Nada en tu agenda estos días.'));
      hijos.push(pie());
    }
    App.add(App.vaciar(el), hijos);
  }
  var alPedirTodo = null;   // parte.js: «Y N más» de mañana pasa a la pestaña «Todo»
  function pintarEn(el, hoy, conSelector, todo) {
    if (conSelector) { pintarPendiente(el, todo); return; }
    /* el resumen del dock y la hoja del celular: lo que queda de hoy */
    var hijos = [], fecha = fechaDia(0), clave = ymd(fecha);
    var sigue = loQueSigue(fecha);
    if (sigue) hijos.push(bloqueSigue(sigue, clave));
    var filas = listaDelDia(fecha, sigue ? claveDe(sigue) : null);
    if (sigue && filas.length) hijos.push(h('div.ag-rot', 'Después'));
    if (filas.length) hijos.push(bloquesDia(filas, clave));
    else if (!sigue) hijos.push(h('div.ag-nada', 'Nada más para hoy.'));
    var atr = bloqueAtrasadas(clave);
    if (atr) hijos.push(h('div.ag-rot', 'De antes'), atr);
    var rutinas = rutinasDelDia(fecha).filter(function (r) { return r.estado === 'corriendo' || r.estado === 'permiso' || r.min >= ahoraMin(); });
    if (rutinas.length) hijos.push(h('div.ag-rot', 'La oficina hoy'), h('div.ag-lista.ag-oficina', rutinas.map(renglonRutina)));
    hijos.push(pie());
    App.add(App.vaciar(el), h('h4.seccion-tit.rot', h('span', 'Hoy en tu agenda')), hijos);
  }
  /* todas las secciones a la vista (la de la Bandeja y la del resumen pueden estar a la vez) */
  function pintar() {
    if (!datos) return;
    cajas = cajas.filter(function (c) { return c.el.isConnected || c.nueva; });
    cajas.forEach(function (c) { c.nueva = false; pintarEn(c.el, c.hoy, !c.hoy, c.todo); });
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
      /* una tarea que se está cerrando en Google Tasks: se vuelve a mirar hasta que salga (o vuelva, si falló) */
      clearTimeout(reloj);
      if ((datos.agenda.tareas || []).some(function (t) { return t.cerrando; })) reloj = setTimeout(recargar, 15000);
    });
  }
  function recargar() { if (cajas.some(function (c) { return c.el.isConnected; })) cargar(); }

  /* la sección, para meterla en la Bandeja (op.hoy: la versión corta, para el resumen del dock y la hoja del celular):
     lo último que se trajo al instante y se pone al día por detrás */
  function seccion(op) {
    var hoy = !!(op && op.hoy);
    var el = h('section.seccion-ui.ag' + (hoy ? '.ag-hoy' : '.ag-pendiente'));
    cajas.push({ el: el, hoy: hoy, todo: !!(op && op.todo), nueva: true });
    if (op && op.alPedirTodo) alPedirTodo = op.alPedirTodo;
    if (datos) pintar();
    else App.add(el, hoy ? h('h4.seccion-tit.rot', h('span', 'Hoy en tu agenda')) : null, h('div.ag-nada', 'Trayendo tu agenda…'));
    /* la Bandeja se repinta seguido (cada cosa que pasa en la oficina): la agenda se vuelve a traer cada medio minuto como mucho */
    if (!datos || Date.now() - cargado > 30000) cargar();
    return el;
  }

  return { seccion: seccion, recargar: recargar };
})();
