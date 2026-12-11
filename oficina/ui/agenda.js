/* Tu agenda (en la Bandeja): los 7 días que vienen y, en cada uno,
   - «Para este día»: tus tareas (Google Tasks), los asuntos de la secretaría y los hitos de los proyectos que vencen ese
     día (hoy también lo vencido); lo que tiene hora va a su hora en la línea. Todo lleva su círculo para cerrarlo; una
     tarea de Google Tasks la completa allá la secretaría (POST /api/agenda/tareas/hecha) y mientras tanto se ve
     tachada. Tus tareas sin fecha van juntas en un renglón «Sin fecha» que se despliega. Los asuntos de los demás
     agentes no van: su fecha suele ser cuándo vuelven a mirarlos, no algo tuyo, y ya están en Trabajo › Asuntos.
   - El día a escala, como la vista de día de un calendario: los eventos son bloques verdes del alto de lo que duran
     (lado a lado si se pisan); tus tareas con hora, los asuntos con hora y las tareas programadas de la oficina (con su
     cara y cómo les fue) son tiras a su hora, adentro del bloque si caen durante un evento; la línea de «ahora» y los
     ratos libres, que se tocan para crear una tarea a esa hora. En el resumen del dock (versión corta, solo hoy) es una
     lista, «A su hora», con lo que falta del día.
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
      if (t.dia ? toca(t.dia) : hoy) out.push({ tipo: 'tuya', t: t, f: t.dia || '', sinFecha: !t.dia });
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
  function circulo(titulo, hacer, clase) {
    var b = h('button.proy-check' + (clase || ''), { type: 'button', title: 'Listo', 'aria-label': 'Listo: ' + titulo, onclick: function (ev) {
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
    if (it.tipo === 'asunto') {
      /* lo que le deben lleva la fecha en que lo pidió: no «venció», sino desde cuándo lo espera */
      var c = App.MemoriaAgente && App.MemoriaAgente.compromiso(it.t);
      return filaAsunto(it.t, c && c.tipo === 'deben' ? (it.f < clave ? 'desde el ' + fechaCorta(it.f) : '') : vence(it.f, clave));
    }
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
    /* un compromiso («Le debe:» / «Le deben:»), con su insignia y el texto sin ese comienzo (memoria-agente.js) */
    var M = App.MemoriaAgente, c = M && M.compromiso(t);
    return App.fila({ marca: a, titulo: t.titulo, clase: 'ag-fila', estado: c ? M.insigniaCompromiso(c) : null,
      sub: [conHora && hora ? App.hora(hora) : '', extra || '', c ? c.texto : t.proximo || ''].filter(Boolean).join(' · ') || 'Asunto de ' + a.nombre,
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
  /* el círculo de una tarea de Google Tasks: la completa allá la secretaría (tarda un rato); mientras, queda marcada */
  function circuloTuya(t) {
    if (!t.id) return null;
    if (t.cerrando) return h('span.proy-check.hecho.ag-cerrando', { title: 'Marcándola como hecha en Google Tasks…', role: 'img', 'aria-label': 'Marcándola como hecha' }, App.icono('ok'));
    return circulo(t.titulo, function () { return api().post('/api/agenda/tareas/hecha', { id: t.id }); }, '.info');
  }
  /* una tarea tuya de Google Tasks: tocarla la abre allá (con su id) */
  function filaTuya(t, extra, conHora) {
    return App.fila({ marca: 'tareas', tono: 'info', titulo: t.titulo, clase: 'ag-fila' + (t.cerrando ? '.ag-cerrada' : ''),
      sub: [conHora && t.hora ? App.hora(t.hora) : '', 'Google Tasks', extra || ''].filter(Boolean).join(' · '),
      title: t.titulo + (t.id ? ' · abrir en Google Tasks' : ''), principal: circuloTuya(t), flecha: false,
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


  /* ---------------- el día a escala ----------------
     Como la vista de día de un calendario: cada hora mide lo mismo, así que un evento ocupa lo que dura. Los eventos son
     bloques verdes; si dos se pisan van lado a lado. Lo que no dura (tus tareas, los asuntos de la secretaría, las
     tareas de la oficina) es una tira a su hora; si cae durante un evento va adentro de su bloque, debajo del título.
     Los tramos de 2 horas o más sin nada (y los de las puntas) se achican a una franja «libre» que se toca para crear
     una tarea a esa hora; una hora vacía suelta queda a escala y también se toca. El día arranca a las 8 (o antes, si
     hay algo antes). */
  var FRANJA = 44, SIN_FIN = 30;   // alto de una franja «libre»; minutos que ocupa un evento sin hora de fin
  function etiquetaHora(hr) { return App.formatoHora && App.formatoHora() === '12' ? App.horaSola(hr) : hhmm(hr * 60); }
  function pct(f) { return (Math.round(f * 10000) / 100) + '%'; }
  function lineaDelDia(fecha, items) {
    var cel = App.angosto(), PX = cel ? 64 : 58, TIRA = cel ? 32 : 28;   // alto de una hora y de una tira (en el celular la letra es más grande)
    var hoy = ymd(fecha) === ymd(new Date()), ahora = new Date(), ahoraMin = ahora.getHours() * 60 + ahora.getMinutes(), horaAhora = ahora.getHours();
    var evs = [], pts = [], H0 = 8;
    items.forEach(function (it) {
      if (Math.floor(it.min / 60) < H0) H0 = Math.floor(it.min / 60);
      if (it.tipo !== 'evento') { pts.push({ it: it, a: it.min }); return; }
      var fin = minutos(it.e.hasta);
      evs.push({ it: it, a: it.min, b: fin === null ? Math.min(it.min + SIN_FIN, 1440) : fin <= it.min ? 1440 : fin });
    });
    if (hoy && horaAhora < H0) H0 = horaAhora;

    /* los eventos que se pisan, en columnas lado a lado; el que tiene lugar libre a la derecha lo usa */
    var grupos = [], grupo = [], finG = -1;
    evs.forEach(function (e) { if (grupo.length && e.a >= finG) { grupos.push(grupo); grupo = []; finG = -1; } grupo.push(e); finG = Math.max(finG, e.b); });
    if (grupo.length) grupos.push(grupo);
    grupos.forEach(function (gr) {
      var cols = [];
      gr.forEach(function (e) { var c = 0; while (c < cols.length && cols[c] > e.a) c++; cols[c] = e.b; e.c = c; });
      gr.forEach(function (e) {
        e.n = cols.length; e.span = 1;
        for (var cc = e.c + 1; cc < e.n; cc++) { if (gr.some(function (o) { return o.c === cc && o.a < e.b && o.b > e.a; })) break; e.span++; }
        e.x0 = e.c / e.n; e.x1 = (e.c + e.span) / e.n; e.ultima = e.c + e.span >= e.n;
      });
    });

    /* primero con todas las horas del mismo alto: dónde cae cada tira (apiladas si coinciden) y cuánto lugar de más
       necesita una hora para que no se le salgan */
    var yv = function (min) { return (min - H0 * 60) / 60 * PX; };
    var extra = {}, pedir = function (hr, abajo) { var fin = yv((hr + 1) * 60); if (abajo > fin) extra[hr] = Math.max(extra[hr] || 0, abajo - fin); };
    evs.forEach(function (e) {
      e.alto = Math.max(yv(e.b) - yv(e.a) - 2, 24);
      e.corto = e.alto < 40;                  // no entran dos renglones: título y hora en uno
      e.justo = e.n > 1 && e.alto < 68;       // en columna y bajito: el título (hasta dos renglones) sin la hora
      e.cab = e.corto ? e.alto + 3 : e.justo ? (cel ? 54 : 47) : e.n > 1 ? (cel ? 72 : 62) : (cel ? 50 : 44);   // lo que ocupa su título
      var hr = Math.floor(e.a / 60); if (e.b <= (hr + 1) * 60) pedir(hr, yv(e.a) + e.alto + 2);
    });
    var puestas = [];
    pts.forEach(function (p) {
      var d = evs.filter(function (e) { return e.a <= p.a && e.b > p.a; }).sort(function (x, z) { return (z.x1 - z.x0) - (x.x1 - x.x0) || x.a - z.a; })[0] || null;
      var yo = yv(p.a) + 1;
      p.dentro = d; p.x0 = d ? d.x0 : 0; p.x1 = d ? d.x1 : 1;
      if (d && yo < yv(d.a) + d.cab) yo = yv(d.a) + d.cab;
      /* suelta y pegada a un evento que empieza enseguida: termina donde él empieza, para no taparle el título */
      if (!d) evs.forEach(function (e) { if (e.a > p.a && yv(e.a) < yo + TIRA + 2) yo = Math.min(yo, yv(e.a) - TIRA - 2); });
      for (var choca = true; choca;) {
        choca = false;
        puestas.forEach(function (q) { if (q.x0 < p.x1 && q.x1 > p.x0 && yo < q.yo + TIRA + 3 && yo + TIRA + 3 > q.yo) { yo = q.yo + TIRA + 3; choca = true; } });
      }
      p.yo = yo; puestas.push(p);
      var hr = Math.floor(p.a / 60); if (!d || d.b <= (hr + 1) * 60) pedir(hr, yo + TIRA + (d ? 8 : 3));
    });

    /* el alto de cada hora: a escala las que tienen algo (y la de ahora) y las vacías sueltas; el resto, franjas */
    function ocupada(hr) {
      return (hoy && hr === horaAhora) || evs.some(function (e) { return e.a < (hr + 1) * 60 && e.b > hr * 60; }) || pts.some(function (p) { return Math.floor(p.a / 60) === hr; });
    }
    var top = {}, llena = {}, huecos = [], franjas = [], total = 0;
    for (var hr = H0; hr < 24;) {
      if (ocupada(hr)) { llena[hr] = true; top[hr] = total; total += PX + (extra[hr] || 0); hr++; continue; }
      var f = hr; while (f < 24 && !ocupada(f)) f++;
      if (f - hr >= 2 || f === 24 || hr === H0) { franjas.push({ desde: hr, hasta: f, y: total }); for (var x = hr; x < f; x++) top[x] = total; total += FRANJA; hr = f; }
      else { llena[hr] = true; huecos.push(hr); top[hr] = total; total += PX; hr++; }
    }
    var y = function (min) { if (min >= 1440) return total; var hr = Math.floor(min / 60); return top[hr] + (llena[hr] ? (min - hr * 60) / 60 * PX : 0); };
    var nueva = function (hr) { return function () { App.Tareas.nueva({ fecha: ymd(fecha), hora: hhmm(hr * 60) }, recargar); }; };

    var grilla = h('div.ag-grilla' + (App.formatoHora && App.formatoHora() === '12' ? '.h12' : ''), { style: { height: total + 'px' } });
    for (hr = H0; hr < 24; hr++) {
      if (llena[hr]) grilla.appendChild(h('div.ag-hl' + (hoy && hr < horaAhora ? '.pasada' : ''), { style: { top: top[hr] + 'px' } }, h('span', etiquetaHora(hr))));
    }
    huecos.forEach(function (hr) {
      if (hoy && hr < horaAhora) return;
      grilla.appendChild(h('button.ag-hueco', { type: 'button', style: { top: (top[hr] + 3) + 'px', height: (PX - 6) + 'px' },
        title: 'Nueva tarea a las ' + verHora(hr * 60), 'aria-label': 'Nueva tarea a las ' + verHora(hr * 60), onclick: nueva(hr) }, App.icono('mas')));
    });
    franjas.forEach(function (fr) {
      var pasado = hoy && fr.desde < horaAhora;
      var txt = fr.hasta < 24 ? verHora(fr.desde * 60) + ' a ' + verHora(fr.hasta * 60) + ' · libre' : fr.desde === H0 ? 'Todo el día · libre' : 'Resto del día · libre';
      grilla.appendChild(h('div.ag-franja', { style: { top: fr.y + 'px', height: FRANJA + 'px' } }, pasado
        ? h('div.ag-libre.pasado', h('span.ag-libre-txt', txt))
        : h('button.ag-libre', { type: 'button', title: 'Nueva tarea a las ' + verHora(fr.desde * 60), onclick: nueva(fr.desde) },
          h('span.ag-libre-txt', txt), h('span.ag-libre-mas', App.icono('mas'), h('span.ag-libre-mas-txt', 'Nueva tarea')))));
    });
    var zona = h('div.ag-zona');
    evs.forEach(function (e) {
      var ev = e.it.e, ancho = pct(e.x1 - e.x0);
      zona.appendChild(h('div.ag-ev' + (e.corto ? '.corto' : e.justo ? '.justo' : '') + (e.n > 1 ? '.angosto' : '') + (hoy && e.b <= ahoraMin ? '.pasado' : ''),
        { style: { top: (y(e.a) + 1) + 'px', height: Math.max(y(e.b) - y(e.a) - 2, 24) + 'px', left: pct(e.x0), width: e.ultima ? ancho : 'calc(' + ancho + ' - 3px)' },
          title: 'Calendario · ' + ev.titulo + ' · ' + textoEvento(ev) },
        h('b.ag-ev-tit', ev.titulo), h('span.ag-ev-sub', textoEvento(ev))));
    });
    pts.forEach(function (p) {
      var d = p.dentro, ancho = pct(p.x1 - p.x0), estilo = { top: (y(p.a) + p.yo - yv(p.a)) + 'px', height: TIRA + 'px' };
      if (d && !d.corto) { estilo.left = 'calc(' + pct(p.x0) + ' + 8px)'; estilo.width = 'calc(' + ancho + ' - ' + (d.ultima ? 16 : 19) + 'px)'; }
      else { estilo.left = pct(p.x0); estilo.width = d && !d.ultima ? 'calc(' + ancho + ' - 3px)' : ancho; }
      zona.appendChild(tira(p.it, estilo, !!d && d.n > 1));
    });
    grilla.appendChild(zona);
    if (hoy) grilla.appendChild(h('div.ag-ahora', { style: { top: y(ahoraMin) + 'px' }, 'aria-label': 'Ahora' }, h('span', 'ahora · ' + verHora(ahoraMin))));
    return grilla;
  }
  /* una tira de la grilla: de dónde sale (Google Tasks, el círculo de un asunto para cerrarlo, la cara del agente),
     el título y, si entra, cómo le fue y la hora. `angosto`: va dentro de una columna, solo marca y título */
  var CLAVE = { hecha: 'listo', error: 'fallo', permiso: 'te_espera', corriendo: 'trabajando', pasada: 'No corrió' };
  function tira(it, estilo, angosto) {
    var t = it.t, marca, titulo, title, tocar = null, estado = null, clase = '';
    if (it.tipo === 'tuya') {
      marca = circuloTuya(t) || h('span.ag-tira-ico.info', App.icono('tareas')); titulo = t.titulo; if (t.cerrando) clase = '.cerrada';
      title = t.titulo + ' · ' + verHora(it.min) + ' · Google Tasks' + (t.id ? ' · abrir' : '');
      if (t.id) tocar = function () { window.open('https://tasks.google.com/task/' + encodeURIComponent(t.id), '_blank', 'noopener'); };
    } else if (it.tipo === 'asunto') {
      var a = App.agente(t.agente) || { id: t.agente, nombre: t.agente };
      marca = circulo(t.titulo, function () { return api().post('/api/secretaria/memoria/tema', { slug: t.slug, estado: 'resuelto' }); });
      titulo = t.titulo; title = 'Asunto que sigue ' + a.nombre + ': ' + t.titulo + ' · ' + verHora(it.min) + (t.proximo ? ' · ' + t.proximo : '');
      tocar = function () { if (App.MemoriaAgente) App.MemoriaAgente.verAsunto(a, t, recargar); };
    } else {
      var ag = App.agente(t.agente);
      marca = ag ? App.retratoImg(ag, 'ag-tira-cara', 48) : h('span.ag-tira-ico', App.icono('reloj'));
      titulo = t.nombre; clase = '.rutina'; estado = CLAVE[it.estado] ? App.estado(CLAVE[it.estado]) : null;
      title = t.nombre + ' · ' + verHora(it.min) + ' · ' + (ag ? ag.nombre : App.humano.quien(t.agente)) + (it.estado === 'corriendo' ? ' · mirar en vivo' : ' · ' + App.Tareas.cadencia(t));
      tocar = function (ev) {
        if (it.estado === 'corriendo' && App.Agente.verCorriendo) { App.Agente.verCorriendo(t.id); return; }
        var ver = ag ? [{ texto: 'Abrir la tarea', icono: 'reloj', accion: function () { App.Agente.verTarea(t.id); } }, '-'] : [];
        App.menu(ev.currentTarget, [{ titulo: t.nombre + ' · ' + verHora(it.min) }].concat(ver, App.Tareas.acciones(t, it.g, recargar, true)), 'menu-trabajo');
      };
    }
    return h('div.ag-tira' + clase + (angosto ? '.angosto' : '') + (tocar ? '.tocable' : ''), { style: estilo, title: title, onclick: tocar,
      role: tocar ? 'button' : null, tabindex: tocar ? '0' : null,
      onkeydown: tocar ? function (ev) { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === ev.currentTarget) { ev.preventDefault(); ev.currentTarget.click(); } } : null },
      marca, h('span.ag-tira-tit', titulo), estado, h('span.ag-tira-hora', verHora(it.min)));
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
    if (para.length) {
      var sueltas = para.filter(function (it) { return it.sinFecha; }), filas = para.filter(function (it) { return !it.sinFecha; }).map(function (it) { return filaPara(it, clave); });
      /* tus tareas sin fecha no son de este día: juntas en un renglón, que se despliega */
      if (sueltas.length === 1) filas.push(filaPara(sueltas[0], clave));
      else if (sueltas.length) {
        filas.push(App.fila({ marca: 'tareas', tono: 'info', titulo: 'Sin fecha', sub: sueltas.length + ' tareas de Google Tasks', clase: 'ag-fila.ag-sueltas' + (verSinFecha ? '.abierta' : ''),
          etiqueta: (verSinFecha ? 'Ocultar' : 'Ver') + ' las ' + sueltas.length + ' tareas sin fecha', alTocar: function () { verSinFecha = !verSinFecha; pintar(); } }));
        if (verSinFecha) sueltas.forEach(function (it) { filas.push(filaPara(it, clave)); });
      }
      hijos.push(h('div.ag-rot', hoy ? 'Para hacer' : 'Para este día'), App.caja(filas, 'ag-caja'));
    }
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
