/* Trabajo (bocetos/trabajo-agenda-lista.html): una sola vista con las tareas programadas y los flujos, sin el paso intermedio
   de elegir «Tareas» o «Flujos». Panel derecho en modo «trabajo», con dos vistas que se cambian arriba:
   - Agenda: lo que pasa cada día, hora por hora (las tareas a su hora y las corridas de flujos en marcha en «ahora»). Las
     horas libres seguidas van juntas en un renglón («08:00 a 13:00 · libre», «Resto del día · libre») que se toca para crear
     una tarea a esa hora. En la compu ancha, al costado van tus tareas y tus flujos.
   - Todo: dos secciones que se pliegan, Tareas y Flujos, cada una con su «+»; bajo cada flujo, sus corridas abiertas.
   Arriba de las dos, «Te esperan»: tareas con error o esperando tu permiso y corridas que esperan algo tuyo.
   Todo es la fila de siempre (App.fila en una caja): cada tarea lleva la cara de quien la hace y cada flujo su ícono azul;
   las corridas van debajo de su flujo en la fila compacta, con su estado como insignia. En la agenda, los mismos bloques.
   El «+ Nuevo» de la cabecera pregunta qué crear. Los datos: GET /api/tareas, /api/flujos/corridas y /api/flujos. */
window.App = window.App || {};
App.Trabajo = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var LS_VISTA = 'oficina.trabajo.vista', LS_PLEGADO = 'oficina.trabajo.plegado';
  var vista = leerLS(LS_VISTA) === 'todo' ? 'todo' : 'agenda';
  var plegado = {};
  try { plegado = JSON.parse(leerLS(LS_PLEGADO) || '{}') || {}; } catch (e) { plegado = {}; }
  var dia = 0;              // días desde hoy que muestra la agenda (0 = hoy)
  var DIAS_AGENDA = 7;
  var datos = null;         // {tareas, corridas, flujos} de la última carga
  var pedido = 0, sondeo = null, firmaCorridas = '';
  var verHechas = false;

  function leerLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function guardarLS(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento: no se recuerda */ } }
  function abiertoPanel() { return App.modoDerecho && App.modoDerecho() === 'trabajo'; }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }

  /* ---------------- abrir / cerrar ---------------- */
  /* `v`: 'agenda' | 'todo' (sin nada, la última que usaste) */
  function abrir(v) {
    if (v === 'agenda' || v === 'todo') { vista = v; guardarLS(LS_VISTA, v); }
    var m = App.modoDerecho && App.modoDerecho();
    if (m === 'agente' && App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    if (m === 'flujos' && App.Flujos && App.Flujos.alCerrarPanel) App.Flujos.alCerrarPanel();
    var yaAbierto = abiertoPanel();
    App.abrirDerecho('trabajo');
    /* lo que ya se trajo se muestra al instante (sin «Trayendo…») y se pone al día por detrás */
    if (datos) { ultimoPintado = Date.now(); pintar(); if (yaAbierto) App.Nav.alAbrir('trabajo'); cargar(false); }
    else cargar(true);
  }
  function alCerrarPanel() { clearTimeout(sondeo); sondeo = null; pedido++; }
  function cambiarVista(v) {
    if (v === vista) return;
    vista = v; guardarLS(LS_VISTA, v);
    pintar();
    App.Nav.alAbrir('trabajo');   // la ruta sigue a la vista (#/trabajo/agenda o #/trabajo/todo)
  }

  /* ---------------- datos ---------------- */
  var ultimoJs = null, ultimoPintado = 0;
  function cargar(conGiro) {
    if (!abiertoPanel()) return;
    clearTimeout(sondeo);
    var n = ++pedido, der = App.dom.derecho;
    if (conGiro || !datos) App.add(App.vaciar(der), cabecera(), h('div.der-cuerpo', App.cargando('Trayendo las tareas y los flujos…')));
    Promise.all([
      api().get('/api/tareas').then(function (r) { return r.tareas || []; }),
      api().get('/api/flujos/corridas', { estado: 'abiertas', limite: 100 }).then(function (r) { return r.corridas || []; }).catch(function () { return []; }),
      api().get('/api/flujos').then(function (r) { return r.flujos || []; }).catch(function () { return null; })
    ]).then(function (rs) {
      if (n !== pedido || !abiertoPanel()) return;
      /* el refresco solo no rearma la pantalla si nada cambió (la línea de «ahora» de la agenda se corre cada 5 min) */
      var js = JSON.stringify(rs), igual = !conGiro && datos && js === ultimoJs && Date.now() - ultimoPintado < 5 * 60000;
      ultimoJs = js;
      datos = { tareas: rs[0], corridas: rs[1], flujos: rs[2] };
      firmaCorridas = firma(rs[1]);
      if (App.Tareas) App.Tareas.insignia(rs[0]);
      if (!igual) { ultimoPintado = Date.now(); pintar(); }
      /* mientras alguna tarea corre, cada 3 s; si no, cada 30 s (para que «próxima» y los estados no queden viejos) */
      var corre = rs[0].some(function (t) { return t.corriendo; });
      sondeo = setTimeout(refrescar, corre ? 3000 : 30000);
    }).catch(function (e) {
      if (n !== pedido || !abiertoPanel()) return;
      App.add(App.vaciar(der), cabecera(), h('div.der-cuerpo', h('div.cuerpo-panel', App.avisoCaja('error', e.message))));
    });
  }
  /* el refresco solo no repinta con un menú o una hoja abiertos (dejaría el menú suelto): reintenta en 2 s */
  function refrescar() {
    if (!abiertoPanel()) return;
    if (document.querySelector('.emergente, .velo')) { sondeo = setTimeout(refrescar, 2000); return; }
    cargar(false);
  }
  function recargar() { cargar(false); }
  function firma(cs) { return (cs || []).map(function (c) { return c.id + ':' + c.paso + ':' + c.estado; }).join('|'); }
  /* una corrida cambió de paso o de estado (llega con /api/actividad): se vuelve a leer */
  if (App.on) App.on('actividad', function (r) {
    if (!abiertoPanel() || !datos) return;
    if (firma(r.corridas || []) !== firmaCorridas) refrescar();
  });

  /* ---------------- clasificación ---------------- */
  var TOCA = { esperando_persona: 1, esperando_aprobacion: 1, trabada: 1 };
  function grupoT(t) { return App.Tareas.grupo(t); }
  function teEsperan() {
    var ts = datos.tareas.filter(function (t) { var g = grupoT(t); return g === 'permiso' || g === 'error'; });
    var cs = datos.corridas.filter(function (c) { return TOCA[c.estado]; });
    return { tareas: ts, corridas: cs };
  }

  /* ---------------- cabecera y barra ---------------- */
  /* «Trabajo» y el «+ Nuevo» (en el celular, el título grande con un «+» redondo arriba a la derecha) */
  /* `sinNuevo`: con todo vacío el «+ Nuevo» no va arriba (los dos botones del vacío ya dicen qué se puede crear) */
  function cabecera(sinNuevo) {
    var nuevo = sinNuevo ? null : h('button.btn.primario.chico.trab-nuevo', { title: 'Crear una tarea o un flujo', 'aria-label': 'Nuevo', onclick: function (ev) { menuNuevo(ev.currentTarget); } },
      App.icono('mas'), h('span.btn-txt', 'Nuevo'));
    return App.cabPanel({ icono: 'reloj', titulo: 'Trabajo', acciones: nuevo ? [nuevo] : null, clase: 'trab-cab' });
  }
  /* Agenda | Todo: el control partido. Las opciones son pestañas (role tab + aria-selected): así las encuentra también
     el gesto de costado (gestos.js) */
  function barra() {
    var seg = App.elegir({ forma: 'segmento', etiqueta: 'Vista', valor: vista, alCambiar: cambiarVista,
      opciones: [{ valor: 'agenda', titulo: 'Agenda' }, { valor: 'todo', titulo: 'Todo' }] });
    seg.classList.add('trab-seg');
    seg.setAttribute('role', 'tablist');
    Array.prototype.forEach.call(seg.querySelectorAll('.seg-op'), function (b) {
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', b.classList.contains('sel') ? 'true' : 'false');
    });
    return h('div.trab-barra', seg);
  }

  /* ---------------- crear ---------------- */
  function menuNuevo(ancla) {
    var sa = App.secretaria && App.secretaria();
    var items = [
      { texto: 'Nueva tarea', icono: 'reloj', nota: 'Un agente hace algo solo, una vez o cada tanto', accion: function () { nuevaTarea(); } },
      { texto: 'Nuevo flujo', icono: 'flujo', nota: 'Pasos que van de un agente a otro', accion: nuevoFlujo },
      '-',
      { texto: 'Correr un flujo…', icono: 'enviar', accion: function () { App.Flujos.nueva(); } }
    ];
    if (sa || !App.movil) items.push({ texto: sa ? 'Pedírselo a ' + sa.nombre + '…' : 'Armar con el Creador…', icono: 'chispa', accion: function () { App.pedirleASecretaria(); } });
    App.menu(ancla, items, 'menu-trabajo');
  }
  function nuevaTarea(pre) { App.Tareas.nueva(pre || {}, recargar); }
  /* el editor de flujos (en la compu y en el celular), con un flujo vacío */
  function nuevoFlujo() { App.Flujos.editor(null); }

  /* ---------------- pintar ---------------- */
  function pintar() {
    if (!abiertoPanel() || !datos) return;
    var der = App.dom.derecho;
    var viejo = der.querySelector('.der-cuerpo'), scroll = viejo ? viejo.scrollTop : 0;
    var cuerpo = h('div.cuerpo-panel.trab-cuerpo'), scroller = h('div.der-cuerpo', cuerpo);
    var vacioTodo = !datos.tareas.length && !(datos.flujos || []).length && !datos.corridas.length;
    App.add(App.vaciar(der), cabecera(vacioTodo), scroller);
    App.add(cuerpo, barra());
    if (vacioTodo) {
      App.add(cuerpo, App.vacio('reloj', 'Todavía no hay trabajo programado',
        'Una tarea es algo que un agente hace solo, una vez o cada tanto (un informe cada mañana). Un flujo pasa un trabajo de agente en agente, con tu aprobación donde haga falta.',
        [h('button.btn', { onclick: nuevoFlujo }, App.icono('flujo'), 'Nuevo flujo'),
          h('button.btn.primario', { onclick: function () { nuevaTarea(); } }, App.icono('reloj'), 'Nueva tarea')]));
      return;
    }
    var tn = teEsperan();
    if (tn.tareas.length || tn.corridas.length) App.add(cuerpo, seccionTeEsperan(tn));
    if (vista === 'agenda') {
      App.add(cuerpo, h('div.trab-dos', h('div.trab-principal', agenda()), h('aside.trab-lado', listaTareas(true), listaFlujos(true))));
    } else {
      App.add(cuerpo, listaTareas(false), listaFlujos(false));
    }
    scroller.scrollTop = scroll;
  }

  /* --- Te esperan: una caja con una fila por cosa; el botón dice qué hay que hacer --- */
  function seccionTeEsperan(tn) {
    var n = tn.corridas.length + tn.tareas.length, relleno = n === 1;   // relleno solo si es una: uno solo relleno a la vista
    var filas = tn.corridas.map(function (c) { return filaCorridaToca(c, relleno); })
      .concat(tn.tareas.map(function (t) { return App.Tareas.fila(t, grupoT(t), recargar, { espera: true, relleno: relleno }); }));
    return App.seccion('Te esperan', App.caja(filas), { cuenta: String(n) });
  }
  function filaCorridaToca(c, relleno) {
    var trabada = c.estado === 'trabada', ver = function () { App.Flujos.verCorrida(c.id); };
    return App.fila({ marca: 'flujo', tono: trabada ? 'error' : 'aviso', titulo: c.nombre, clase: 'trab-corrida',
      sub: (trabada ? 'Falló · ' : '') + textoPaso(c), title: (c.flujoNombre || c.flujo) + ' · ' + c.nombre + (c.pasoNombre ? ' · ' + c.pasoNombre : ''),
      principal: h('button.btn.chico' + (relleno ? '.primario' : ''), { onclick: ver }, 'Abrir'), alTocar: ver });
  }

  /* --- piezas --- */
  function nombreQuien(q) {
    if (q === 'persona') return 'vos';
    var a = q && App.agente(q);
    return a ? a.nombre : '';
  }
  /* «Paso 2 de 3 · Don Armando» (el nombre del paso va en el title) */
  function textoPaso(c) {
    var q = nombreQuien(c.quien);
    return 'Paso ' + ((c.paso | 0) + 1) + (c.total ? ' de ' + c.total : '') + (q ? ' · ' + q : '');
  }

  /* --- Todo: secciones que se pliegan (tocando el título) con su «Nueva…» a la derecha --- */
  function seccionPlegable(clave, titulo, cuenta, accion, hijos) {
    var abierta = !plegado[clave];
    var cuerpo = h('div.trab-sec-cuerpo' + (abierta ? '' : '.oculto'), hijos);
    var tit = h('button.trab-plegar' + (abierta ? '.abierto' : ''), { type: 'button', 'aria-expanded': abierta ? 'true' : 'false', title: abierta ? 'Plegar' : 'Desplegar', onclick: function () {
      abierta = !abierta; plegado[clave] = !abierta; guardarLS(LS_PLEGADO, JSON.stringify(plegado));
      tit.classList.toggle('abierto', abierta); tit.setAttribute('aria-expanded', abierta ? 'true' : 'false'); tit.title = abierta ? 'Plegar' : 'Desplegar';
      cuerpo.classList.toggle('oculto', !abierta);
    } }, App.icono('abajo'), titulo);
    return App.seccion(tit, cuerpo, { cuenta: String(cuenta), accion: accion });
  }
  function botonNueva(txt, fn) { return h('button.btn.chico.fantasma.trab-nueva', { type: 'button', onclick: fn }, App.icono('mas'), txt); }
  /* `compacta`: la columna del costado de la agenda (sin hechas, sin botones ni ayuda) */
  function listaTareas(compacta) {
    var g = { corriendo: [], proximas: [], pausa: [], hechas: [] };
    datos.tareas.forEach(function (t) { var x = grupoT(t); if (g[x]) g[x].push(t); });
    var inst = App.Tareas.instante;
    g.proximas.sort(function (a, b) { return inst(a) - inst(b); });
    g.hechas.sort(function (a, b) { return String(b.hecha || '').localeCompare(String(a.hecha || '')); });
    var vivas = g.corriendo.concat(g.proximas).concat(g.pausa);
    var op = { compacta: compacta };
    var filas = vivas.map(function (t) { return App.Tareas.fila(t, grupoT(t), recargar, op); });
    if (verHechas && !compacta) filas = filas.concat(g.hechas.map(function (t) { return App.Tareas.fila(t, 'hechas', recargar, op); }));
    var trabadas = datos.tareas.length - vivas.length - g.hechas.length, hijos = [];
    if (filas.length) hijos.push(App.caja(filas));
    else if (trabadas || compacta) hijos.push(h('div.ayuda.trab-nada', trabadas ? 'Las demás están arriba, en «Te esperan».' : 'Ninguna por hacer.'));
    else hijos.push(App.vacio('reloj', 'Ninguna tarea por hacer', 'Una tarea es algo que un agente hace solo: un informe cada mañana, o un encargo de una vez.'));
    if (g.hechas.length && !compacta) {
      hijos.push(h('button.btn.chico.fantasma.trab-hechas', { type: 'button', onclick: function () { verHechas = !verHechas; pintar(); } },
        verHechas ? 'Ocultar las hechas' : (g.hechas.length === 1 ? 'Ver la que ya se hizo' : 'Ver las ' + g.hechas.length + ' que ya se hicieron')));
    }
    if (!compacta) hijos.push(h('div.ayuda.trab-ayuda', 'Corren mientras Oficina está abierta (aunque cierres la ventana), con la hora de esta compu.'));
    return seccionPlegable(compacta ? 'tareas-lado' : 'tareas', 'Tareas', datos.tareas.length - g.hechas.length,
      compacta ? null : botonNueva('Nueva tarea', function () { nuevaTarea(); }), hijos);
  }

  /* --- Todo: Flujos (cada uno con sus corridas abiertas debajo, en la fila compacta) --- */
  function listaFlujos(compacta) {
    var fs = datos.flujos, hijos = [], filas = [];
    var porFlujo = {};
    datos.corridas.forEach(function (c) { (porFlujo[c.flujo] = porFlujo[c.flujo] || []).push(c); });
    (fs || []).forEach(function (f) {
      var cs = porFlujo[f.id] || [];
      delete porFlujo[f.id];
      filas.push(filaFlujo(f, cs.length, compacta));
      cs.forEach(function (c) { filas.push(filaCorrida(c, false)); });
    });
    /* corridas de flujos que ya no están (se borraron con corridas en marcha) */
    Object.keys(porFlujo).forEach(function (k) { porFlujo[k].forEach(function (c) { filas.push(filaCorrida(c, true)); }); });
    if (fs === null) hijos.push(App.avisoCaja('error', 'No pude traer los flujos.'));
    if (filas.length) hijos.push(App.caja(filas));
    else if (fs && !fs.length) hijos.push(compacta ? h('div.ayuda.trab-nada', 'Todavía no hay flujos.')
      : App.vacio('flujo', 'Todavía no hay flujos', 'Un flujo pasa un trabajo de agente en agente, con tu aprobación donde haga falta.'));
    if (!compacta) hijos.push(h('button.btn.chico.fantasma.trab-hechas', { type: 'button', onclick: function () { App.Flujos.abrir('terminadas'); } }, 'Ver las corridas terminadas'));
    return seccionPlegable(compacta ? 'flujos-lado' : 'flujos', 'Flujos', (fs || []).length, compacta ? null : botonNueva('Nuevo flujo', nuevoFlujo), hijos);
  }
  /* el proyecto al que pertenece (si alguno), como un dato más del renglón: sin chips nuevos */
  function deProyecto(tipo, id) { var t = App.Proyectos && App.Proyectos.de ? App.Proyectos.de(tipo, id) : ''; return t ? ' · «' + t + '»' : ''; }
  function filaFlujo(f, abiertas, compacta) {
    var n = (f.pasos || []).length, activo = f.activo !== false;
    return App.fila({ marca: 'flujo', tono: 'info', titulo: f.nombre, clase: 'trab-flujo',
      sub: n + (n === 1 ? ' paso' : ' pasos') + (abiertas ? ' · ' + plural(abiertas, 'en marcha', 'en marcha') : '') + (f.eventoInfo ? ' · ' + f.eventoInfo.texto : '') + deProyecto('flujo', f.id),
      title: f.nombre + (f.descripcion ? ' · ' + f.descripcion : ''),
      alTocar: function () { App.Flujos.ficha(f.id); },
      estado: activo ? null : App.estado('en_pausa'),
      principal: activo && !compacta ? h('button.btn.chico.solo-ancho', { onclick: function () { App.Flujos.nueva(f.id); } }, App.icono('enviar'), 'Correr') : null,
      mas: accionesFlujo(f, compacta), notaMas: f.descripcion || null });
  }
  function accionesFlujo(f, compacta) {
    var activo = f.activo !== false, mas = [];
    /* en la compu ancha «Correr» ya está en la fila */
    if (activo) mas.push({ texto: 'Correr…', icono: 'enviar', soloAngosto: !compacta, accion: function () { App.Flujos.nueva(f.id); } });
    mas.push({ texto: 'Editar…', icono: 'lapiz', accion: function () { App.Flujos.editor(f.id); } });
    mas.push({ texto: 'Ver sus corridas', icono: 'flujo', accion: function () { App.Flujos.abrir('todas'); } });
    mas.push('-', { texto: 'Borrar…', icono: 'papelera', peligro: true, accion: function () { App.Flujos.borrar(f, recargar); } });
    return mas;
  }
  /* una corrida abierta, debajo de su flujo: «Reel de diciembre · paso 2» y su estado */
  function filaCorrida(c, conFlujo) {
    return App.fila({ cmp: true, marca: 'enviar', clase: 'trab-corrida',
      titulo: (conFlujo ? (c.flujoNombre || c.flujo) + ' · ' : '') + c.nombre + ' · paso ' + ((c.paso | 0) + 1) + (c.total ? ' de ' + c.total : ''),
      title: textoPaso(c) + (c.pasoNombre ? ': ' + c.pasoNombre : ''),
      estado: App.Flujos.insigniaCorrida(c.estado), alTocar: function () { App.Flujos.verCorrida(c.id); } });
  }

  /* ---------------- agenda ---------------- */
  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function diaISO(d) { var x = d.getDay(); return x === 0 ? 7 : x; }
  function fechaDia(n) { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; }
  function minutos(hhmm) { var p = /^(\d\d):(\d\d)$/.exec(hhmm || ''); return p ? +p[1] * 60 + +p[2] : null; }
  function hhmm(min) { return ('0' + Math.floor(min / 60)).slice(-2) + ':' + ('0' + (min % 60)).slice(-2); }
  /* lo mismo, para mostrar: en el formato de Ajustes › General (24 h o 12 h) */
  function verHora(min) { return App.hora(hhmm(min)); }
  /* la etiqueta de cada hora de la agenda: «08:00» o, en 12 h, «8 a. m.» */
  function etiquetaHora(hr) { return App.formatoHora() === '12' ? App.horaSola(hr) : hhmm(hr * 60); }

  /* ¿una tarea por días del mes corre esa fecha (y en ese mes, si tiene meses)? Un día que el mes no tiene (29, 30, 31) cae el último */
  function tocaDelMes(diasMes, meses, fecha) {
    if (meses && meses.map(Number).indexOf(fecha.getMonth() + 1) < 0) return false;
    var d = fecha.getDate(), ultimo = new Date(fecha.getFullYear(), fecha.getMonth() + 1, 0).getDate();
    return diasMes.some(function (x) { x = +x; return x === d || (d === ultimo && x > ultimo); });
  }

  /* las tareas de un día, cada una con su minuto del día y cómo le fue (si ya pasó) */
  function delDia(fecha) {
    var clave = ymd(fecha), iso = diaISO(fecha), hoy = ymd(new Date()) === clave, ahora = new Date();
    var ahoraMin = ahora.getHours() * 60 + ahora.getMinutes(), items = [];
    datos.tareas.forEach(function (t) {
      var g = grupoT(t), min = null;
      if (t.tipo === 'unica') {
        var c = t.cuando ? new Date(t.cuando) : null;
        if (!c || isNaN(c) || ymd(c) !== clave) return;
        min = c.getHours() * 60 + c.getMinutes();
      } else {
        if (t.activa === false) return;                            // en pausa: queda en la lista, no en la agenda
        if (t.diasMes ? !tocaDelMes(t.diasMes, t.meses, fecha) : (t.dias || []).map(Number).indexOf(iso) < 0) return;
        var p = t.proxima ? new Date(t.proxima) : null;
        min = p && !isNaN(p) && ymd(p) === clave ? p.getHours() * 60 + p.getMinutes() : minutos(t.hora);
        if (min === null) return;
      }
      /* cómo le fue: solo cuenta la última corrida si fue ese mismo día */
      var u = t.ultima, uDia = u && u.inicio ? ymd(new Date(u.inicio)) : null, estado = 'futura';
      if (t.corriendo && (hoy || t.tipo === 'unica')) estado = 'corriendo';
      else if (g === 'permiso' && uDia === clave) estado = 'permiso';
      else if (u && uDia === clave && !u.manual) estado = u.estado === 'error' ? 'error' : 'hecha';
      else if (t.tipo === 'unica' && t.hecha) estado = 'hecha';
      else if (hoy ? min < ahoraMin : fecha < ahora) estado = 'pasada';
      items.push({ tipo: 'tarea', t: t, g: g, min: min, estado: estado });
    });
    return items.sort(function (a, b) { return a.min - b.min; });
  }

  function agenda() {
    var caja = h('div.trab-agenda' + (App.formatoHora() === '12' ? '.h12' : ''));
    /* los 7 días, con un puntito si ese día tiene algo */
    var dias = h('div.trab-dias', { role: 'tablist', 'aria-label': 'Día' });
    for (var i = 0; i < DIAS_AGENDA; i++) (function (n) {
      var f = fechaDia(n), hay = delDia(f).length || (n === 0 && datos.corridas.length);
      dias.appendChild(h('button.trab-dia' + (n === dia ? '.sel' : ''), { type: 'button', role: 'tab', 'aria-selected': n === dia ? 'true' : 'false',
        title: f.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }), onclick: function () { dia = n; pintar(); } },
        h('span.trab-dia-sem', n === 0 ? 'hoy' : f.toLocaleDateString('es', { weekday: 'short' }).replace('.', '')),
        h('b', String(f.getDate())), h('span.trab-dia-pt' + (hay ? '.hay' : ''))));
    })(i);
    caja.appendChild(dias);

    var fecha = fechaDia(dia), hoy = dia === 0, items = delDia(fecha);
    var ahora = new Date(), ahoraMin = ahora.getHours() * 60 + ahora.getMinutes(), horaAhora = ahora.getHours();
    /* las horas con algo (y la de ahora) van una por una; las vacías seguidas se juntan en un renglón «libre».
       El día arranca a las 8 (o antes, si hay algo antes) y lo que queda después de lo último es «Resto del día». */
    var desde = 8, hasta = -1;
    items.forEach(function (it) { var hr = Math.floor(it.min / 60); if (hr < desde) desde = hr; if (hr > hasta) hasta = hr; });
    if (hoy) { if (horaAhora < desde) desde = horaAhora; if (horaAhora > hasta) hasta = horaAhora; }
    var linea = h('div.trab-linea'), libreDesde = null;
    /* cierra el tramo libre abierto, que termina justo antes de la hora `fin` (24 = hasta el final del día) */
    function cerrarLibre(fin) {
      if (libreDesde === null) return;
      linea.appendChild(tramoLibre(fecha, libreDesde, fin, hoy && libreDesde < horaAhora, hasta < 0 ? 'todo' : fin === 24 ? 'resto' : ''));
      libreDesde = null;
    }
    for (var hr = desde; hr <= hasta; hr++) {
      var deLaHora = items.filter(function (it) { return Math.floor(it.min / 60) === hr; });
      var esAhora = hoy && hr === horaAhora;
      if (!deLaHora.length && !esAhora) {
        /* lo que ya pasó hoy y lo que viene no van en el mismo tramo (la hora de ahora los separa siempre) */
        if (libreDesde === null) libreDesde = hr;
        continue;
      }
      cerrarLibre(hr);
      var slot = h('div.trab-slot');
      var antes = esAhora ? deLaHora.filter(function (it) { return it.min <= ahoraMin; }) : deLaHora;
      var despues = esAhora ? deLaHora.filter(function (it) { return it.min > ahoraMin; }) : [];
      antes.forEach(function (it) { slot.appendChild(bloqueTarea(it)); });
      if (esAhora) {
        slot.appendChild(h('div.trab-ahora', { 'aria-label': 'Ahora' }, h('span', 'ahora · ' + verHora(ahoraMin))));
        datos.corridas.forEach(function (c) { slot.appendChild(bloqueCorrida(c)); });
      }
      despues.forEach(function (it) { slot.appendChild(bloqueTarea(it)); });
      var soloAhora = esAhora && !deLaHora.length && !datos.corridas.length;
      linea.appendChild(h('div.trab-hora' + (soloAhora ? '.libre' : ''), h('div.trab-hora-n', etiquetaHora(hr)), slot));
    }
    /* después de lo último (o el día entero, si no hay nada) */
    if (hasta < 23) { libreDesde = Math.max(desde, hasta + 1); cerrarLibre(24); }
    caja.appendChild(linea);
    return caja;
  }
  /* un rato sin nada, de la hora `ini` hasta justo antes de `fin`. Si ya pasó, solo se muestra; si no, tocarlo crea una
     tarea a la primera hora del rato. `tipo`: '' (un rato entre cosas), 'resto' (hasta el final del día) o 'todo' */
  function tramoLibre(fecha, ini, fin, pasado, tipo) {
    var hora = hhmm(ini * 60);
    var txt = tipo === 'todo' ? 'Todo el día · libre' : tipo === 'resto' ? 'Resto del día · libre' : verHora(ini * 60) + ' a ' + verHora(fin * 60) + ' · libre';
    var pastilla = pasado
      ? h('div.trab-libre.pasado', h('span.trab-libre-txt', txt))
      : h('button.trab-libre', { type: 'button', title: 'Nueva tarea a las ' + verHora(ini * 60), onclick: function () { nuevaTarea({ fecha: ymd(fecha), hora: hora }); } },
        h('span.trab-libre-txt', txt),
        h('span.trab-libre-mas', App.icono('mas'), tipo ? h('span', 'Nueva tarea') : h('span.trab-libre-mas-txt', 'Nueva tarea')));
    return h('div.trab-hora.tramo' + (pasado ? '.pasada' : ''), h('div.trab-hora-n'), h('div.trab-slot', pastilla));
  }
  /* los bloques de la agenda: la misma fila (marca, letra y estado, App.fila) en su caja, a su hora. La bajada dice la
     hora y quién; el estado va solo en la insignia */
  var CLAVE_AGENDA = { hecha: 'listo', error: 'fallo', permiso: 'te_espera', corriendo: 'trabajando', pasada: 'No corrió' };
  function bloqueTarea(it) {
    var t = it.t, ag = App.agente(t.agente);
    var abrir = function (ev) {
      if (it.estado === 'corriendo') { App.Agente.verCorriendo(t.id); return; }   // corriendo: su charla, en vivo
      var ver = ag ? [{ texto: 'Abrir la tarea', icono: 'reloj', accion: function () { App.Agente.verTarea(t.id); } }, '-'] : [];
      App.menu(ev.currentTarget, [{ titulo: t.nombre + ' · ' + verHora(it.min) }].concat(ver, App.Tareas.acciones(t, it.g, recargar, true)), 'menu-trabajo');
    };
    return App.caja([App.fila({ marca: ag || 'reloj', titulo: t.nombre, sub: verHora(it.min) + ' · ' + (ag ? ag.nombre : App.humano.quien(t.agente)) + deProyecto('tarea', t.id),
      title: it.estado === 'corriendo' ? t.nombre + ' · mirar en vivo' : t.nombre + ' · ' + App.Tareas.cadencia(t),
      estado: CLAVE_AGENDA[it.estado] ? App.estado(CLAVE_AGENDA[it.estado]) : null, flecha: false, alTocar: abrir })], 'trab-blq');
  }
  function bloqueCorrida(c) {
    var ver = function () { App.Flujos.verCorrida(c.id); };
    return App.caja([App.fila({ marca: 'flujo', tono: 'info', titulo: c.nombre, sub: textoPaso(c), title: (c.flujoNombre || c.flujo) + ' · ' + c.nombre,
      estado: App.Flujos.insigniaCorrida(c.estado), alTocar: ver })], 'trab-blq');
  }

  /* la ruta de la vista (la lee nav.js) */
  function ruta() { return '#/trabajo/' + vista; }

  return { abrir: abrir, alCerrarPanel: alCerrarPanel, vista: function () { return vista; }, ruta: ruta, nuevaTarea: nuevaTarea, repintar: pintar };
})();
