/* Tu agenda (en la Bandeja): los 7 días que vienen y, en cada uno, UNA sola lista en orden de hora (opción A de los
   bocetos «Agenda: cómo reorganizarla»). Cada cosa es un renglón: la hora a la izquierda, la marca y el título.
   - Arriba, solo en hoy, lo atrasado (tus tareas de Google Tasks, los asuntos de la secretaría y los hitos de los
     proyectos que vencieron) va plegado en un renglón «N atrasadas»; al tocarlo se abre ahí mismo, con cuándo vencía.
   - La lista del día: primero lo que es para ese día sin hora, después lo que tiene hora. Tus tareas, los asuntos y los
     hitos llevan su círculo para cerrarlos (una tarea de Google Tasks la completa allá la secretaría,
     POST /api/agenda/tareas/hecha, y mientras tanto se ve tachada); los eventos del calendario llevan una raya verde,
     porque no se tachan. En hoy, la línea roja de «ahora» va entre lo que pasó y lo que viene, y lo que pasó se apaga.
   - El primer rato libre de 2 horas o más (en hoy, el próximo) es un renglón «libre» que se toca para crear una tarea a
     esa hora.
   - Tus tareas sin fecha van juntas en un renglón «Sin fecha» que se despliega (solo en hoy).
   - Las tareas programadas de la oficina no van a su hora: van aparte, una por renglón, en «La oficina».
   Los asuntos de los demás agentes no van: su fecha suele ser cuándo vuelven a mirarlos, no algo tuyo, y ya están en
   Trabajo › Asuntos. La versión corta (el resumen del dock y la hoja del celular) es la misma lista de hoy sin la tira
   de días, sin lo que ya pasó y sin los ratos libres.
   El calendario y tus tareas los guarda la secretaría cuando revisa la fuente Calendario (GET /api/agenda,
   backend/src/agenda.ts): están al día de su última revisión, y el pie lo dice. */
window.App = window.App || {};
App.Agenda = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var DIAS = 7;
  var LIBRE = 120;      // minutos sin nada desde los que un rato cuenta como libre
  var DESDE = 8 * 60, HASTA = 22 * 60;   // la parte del día en que se buscan ratos libres
  var dia = 0;          // días desde hoy (0 = hoy)
  var semana = false;   // en la Bandeja: «Hoy» (el día en chico, como en Hoy B) o «Semana» (la tira de días y la línea de ahora)
  var datos = null;     // {agenda, tareas, proyectos, asuntos (los de la secretaría)} de la última carga
  var cajas = [];       // las secciones armadas: {el, hoy} (se repintan en el lugar)
  var pedido = 0, cargado = 0;
  var verAtrasadas = false;  // «N atrasadas» desplegado
  var verSinFecha = false;   // «Sin fecha» (tus tareas de Google Tasks sin día) desplegado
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
  function hayAlgo(fecha) {
    var clave = ymd(fecha), hoy = clave === ymd(new Date()), cosas = delDia(fecha);
    return { evento: cosas.some(function (it) { return it.tipo === 'evento'; }),
      para: cosas.some(function (it) { return it.tipo !== 'evento'; }) || (hoy && atrasadas().length > 0) };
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
     op: {hora, marca, titulo, sub, der, alTocar, title, clase} */
  function renglon(op) {
    var tocar = op.alTocar || null;
    var el = h('div.ag-r' + (op.clase ? '.' + op.clase : '') + (tocar ? '.tocable' : ''), {
      title: op.title || null, onclick: tocar, role: tocar ? 'button' : null, tabindex: tocar ? '0' : null,
      onkeydown: tocar ? function (ev) { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === ev.currentTarget) { ev.preventDefault(); tocar(ev); } } : null },
      op.hora === false ? null : h('span.ag-r-hora', op.hora || ''),
      h('span.ag-r-marca', op.marca),
      h('span.ag-r-txt', h('span.ag-r-tit', op.titulo), op.sub ? h('span.ag-r-sub', op.sub) : null),
      op.der || null);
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
      if (it.tipo === 'evento' && sub) sub.textContent = [verHora(it.min), sub.textContent].filter(Boolean).join(' · ');
      else if (sub) sub.textContent = linea; else el.querySelector('.ag-r-txt').appendChild(h('span.ag-r-sub', linea));
      return el;
    }
    var hora = cual.sinHora ? false : it.min !== null ? verHora(it.min) : '';
    if (it.tipo === 'evento') {
      var e = it.e, hasta = minutos(e.hasta);
      return renglon({ hora: it.min === null ? '' : hora, marca: h('span.ag-raya'), titulo: e.titulo, clase: 'evento',
        sub: [it.min === null ? 'Todo el día' : hasta !== null ? 'hasta ' + verHora(hasta) : '', e.lugar || ''].filter(Boolean).join(' · ') || null,
        title: 'Calendario · ' + e.titulo + (e.lugar ? ' · ' + e.lugar : '') + (e.con ? ' · con ' + e.con : ''),
        mas: function () { return [itemPreguntar('Sobre «' + e.titulo + '»' + (it.min !== null ? ' de las ' + verHora(it.min) : '') + ': ')]; } });
    }
    if (it.tipo === 'tuya') {
      var t = it.t, cu = cual.atrasada ? [vence(it.f, cual.clave), it.min !== null ? verHora(it.min) : ''].filter(Boolean).join(' ') : '';
      return renglon({ hora: hora, marca: circuloTuya(t), titulo: t.titulo, clase: t.cerrando ? 'hecha' : '',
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
      return renglon({ hora: hora, titulo: s.titulo,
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
    return renglon({ hora: hora, marca: circulo(x.texto, marcar, '.aviso'), titulo: x.texto,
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
  /* un rato libre: se toca para crear una tarea a esa hora */
  function renglonLibre(fecha, desde, hasta) {
    var txt = hasta < 24 * 60 ? 'libre hasta las ' + verHora(hasta) : 'libre el resto del día';
    var nueva = function () { App.Tareas.nueva({ fecha: ymd(fecha), hora: hhmm(desde) }, recargar); };
    return h('div.ag-r.libre', h('span.ag-r-hora', verHora(desde)),
      h('button.ag-libre', { type: 'button', title: 'Nueva tarea a las ' + verHora(desde), onclick: nueva }, h('span', txt), App.icono('mas')));
  }
  function lineaAhora(min) {
    return h('div.ag-ahora', { 'aria-label': 'Ahora, ' + verHora(min) }, h('span.ag-r-hora', verHora(min)), h('i'), h('b'));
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
  function listaDelDia(fecha, corta, saltear) {
    var clave = ymd(fecha), hoy = clave === ymd(new Date()), ahora = ahoraMin(), filas = [];
    var cosas = delDia(fecha).filter(function (it) { return !saltear || claveDe(it) !== saltear; });
    var sinHora = cosas.filter(function (it) { return it.min === null; }), conHora = cosas.filter(function (it) { return it.min !== null; });
    if (corta) conHora = conHora.filter(function (it) { return fin(it) > ahora; });
    sinHora.forEach(function (it) { filas.push(renglonDe(it, { clave: clave })); });
    /* lo que tiene hora, con la línea de «ahora» en su lugar y los ratos libres entre medio */
    var puesta = !hoy || corta, libreDesde = hoy ? Math.max(DESDE, Math.ceil((ahora + 1) / 30) * 30) : DESDE;
    var cursor = libreDesde, conLibres = !corta;
    /* solo el primer rato libre (el próximo, en hoy): con uno alcanza para agregar algo, y varios recargan la lista */
    function libreHasta(hasta, alFinal) {
      if (conLibres && hasta - cursor >= LIBRE) { filas.push(renglonLibre(fecha, cursor, alFinal ? 24 * 60 : hasta)); conLibres = false; }
    }
    conHora.forEach(function (it) {
      if (!puesta && it.min > ahora) { filas.push(lineaAhora(ahora)); puesta = true; }
      if (it.min >= libreDesde) libreHasta(Math.min(it.min, HASTA));
      var fila = renglonDe(it, { clave: clave });
      if (hoy && !corta && fin(it) <= ahora) fila.classList.add('pasada');
      filas.push(fila);
      cursor = Math.max(cursor, Math.ceil(fin(it) / 30) * 30);
    });
    if (!puesta) filas.push(lineaAhora(ahora));
    if (cursor < HASTA) libreHasta(HASTA, true);
    /* tus tareas sin fecha no son de este día: juntas en un renglón, que se despliega */
    if (hoy && !corta) {
      var sueltas = sinFecha();
      if (sueltas.length) {
        filas.push(h('button.ag-r.ag-plegado' + (verSinFecha ? '.abierto' : ''), { type: 'button', 'aria-expanded': verSinFecha ? 'true' : 'false',
          onclick: function () { verSinFecha = !verSinFecha; pintar(); } },
          h('span.ag-r-hora'), h('span.ag-r-marca', h('span.ag-r-ico.info', App.icono('tareas'))),
          h('span.ag-r-txt', h('span.ag-r-tit', 'Sin fecha · ' + sueltas.length)), h('span.ag-flecha', App.icono('flecha'))));
        if (verSinFecha) sueltas.forEach(function (t) { filas.push(renglonDe({ tipo: 'tuya', t: t, f: '', min: null }, { clave: clave })); });
      }
    }
    return filas;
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
  function pintarEn(el, hoy, conSelector) {
    /* en la Bandeja, «Hoy» es la versión corta (sin la tira de días, sin la línea de ahora ni los ratos libres) */
    var corta = hoy || (conSelector && !semana);
    var hijos = [], d = corta ? 0 : dia, fecha = fechaDia(d), clave = ymd(fecha);
    if (!corta) {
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
    /* hoy: lo que sigue arriba, chico; después el resto del día; lo de antes (atrasado) debajo, plegado */
    var sigue = d === 0 ? loQueSigue(fecha) : null;
    if (sigue) hijos.push(bloqueSigue(sigue, clave));
    var filas = listaDelDia(fecha, corta, sigue ? claveDe(sigue) : null);
    if (sigue && filas.some(function (f) { return f.classList.contains('ag-r') && !f.classList.contains('pasada'); })) hijos.push(h('div.ag-rot', 'Después'));
    if (filas.length) hijos.push(h('div.ag-lista' + (App.formatoHora && App.formatoHora() === '12' ? '.h12' : ''), filas));
    else if (!sigue) hijos.push(h('div.ag-nada', d === 0 ? 'Nada más para hoy.' : 'Nada para este día.'));
    var atr = d === 0 ? bloqueAtrasadas(clave) : null;
    if (atr) hijos.push(h('div.ag-rot', 'De antes'), atr);
    var rutinas = rutinasDelDia(fecha);
    if (corta) rutinas = rutinas.filter(function (r) { return r.estado === 'corriendo' || r.estado === 'permiso' || r.min >= ahoraMin(); });
    if (rutinas.length) hijos.push(h('div.ag-rot', d === 0 ? 'La oficina hoy' : 'La oficina ese día'), h('div.ag-lista.ag-oficina', rutinas.map(renglonRutina)));
    /* «Mañana · N cosas»: abre la semana en mañana */
    if (conSelector && corta) {
      var man = delDia(fechaDia(1)).length;
      if (man) hijos.push(h('button.ag-r.ag-plegado.ag-manana', { type: 'button', onclick: function () { semana = true; dia = 1; pintar(); } },
        h('span.ag-r-hora'), h('span.ag-r-marca', h('span.ag-r-ico', App.icono('calendario'))),
        h('span.ag-r-txt', h('span.ag-r-tit', 'Mañana · ' + (man === 1 ? '1 cosa' : man + ' cosas'))), h('span.ag-flecha', App.icono('derecha'))));
    }
    hijos.push(pie());
    App.vaciar(el);
    var cab = conSelector
      ? h('div.ag-cab', App.elegir({ forma: 'segmento', etiqueta: 'Qué ver de tu agenda', valor: semana ? 'semana' : 'hoy',
          opciones: [{ valor: 'hoy', titulo: 'Hoy' }, { valor: 'semana', titulo: 'Semana' }],
          alCambiar: function (v) { semana = v === 'semana'; if (!semana) dia = 0; pintar(); } }))
      : h('h4.seccion-tit.rot', h('span', hoy ? 'Hoy en tu agenda' : 'Tu agenda'));
    App.add(el, cab, hijos);
  }
  /* todas las secciones a la vista (la de la Bandeja y la del resumen pueden estar a la vez) */
  function pintar() {
    if (!datos) return;
    cajas = cajas.filter(function (c) { return c.el.isConnected || c.nueva; });
    cajas.forEach(function (c) { c.nueva = false; pintarEn(c.el, c.hoy, !c.hoy); });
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
