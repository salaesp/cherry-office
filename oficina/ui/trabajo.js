/* Trabajo: lo que hay que lograr (proyectos y asuntos) y lo que corre solo (tareas programadas y flujos). Panel derecho en
   modo «trabajo». La agenda del día está en la Bandeja (agenda.js).
   - Arriba, cuatro cuadros, dos «Para lograr» (Proyectos, Asuntos) y dos «Corren solos» (Tareas, Flujos),
     cada uno con cuántos hay y lo que necesita algo («2 trabados», «1 sin movimiento»).
   - Los cuadros son pestañas: siempre hay uno elegido y abajo se ve su lista entera, sin salir de la pantalla: Proyectos
     (la arma proyectos.js, #/trabajo/proyectos), Asuntos (#/trabajo/asuntos), Tareas (#/trabajo/tareas) y Flujos
     (#/trabajo/flujos). Cada lista pone arriba lo que necesita algo, así que no hay una vista aparte para eso.
     #/trabajo solo abre el último elegido (al principio, Proyectos).
   Todo es la fila de siempre (App.fila en una caja). El «+ Nuevo» de la cabecera pregunta qué crear (tarea, flujo o
   proyecto). Los datos: GET /api/tareas, /api/flujos/corridas, /api/flujos, /api/proyectos y /api/seguimiento. */
window.App = window.App || {};
App.Trabajo = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var VISTAS = { proyectos: 1, asuntos: 1, tareas: 1, flujos: 1 };
  var vista = 'proyectos';   // el cuadro elegido: se recuerda mientras la app está abierta
  var datos = null;         // {tareas, corridas, flujos, proyectos, asuntos} de la última carga (flujos, proyectos y asuntos: null si no se pudo)
  var pedido = 0, sondeo = null, firmaCorridas = '';
  var verHechas = false;

  function abiertoPanel() { return App.modoDerecho && App.modoDerecho() === 'trabajo'; }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }

  /* ---------------- abrir / cerrar ---------------- */
  /* `v`: 'proyectos' | 'asuntos' | 'tareas' | 'flujos' (sin nada, el último elegido) */
  function abrir(v) {
    if (VISTAS[v]) vista = v;
    var m = App.modoDerecho && App.modoDerecho();
    if (m === 'agente' && App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    if (m === 'flujos' && App.Flujos && App.Flujos.alCerrarPanel) App.Flujos.alCerrarPanel();
    var yaAbierto = abiertoPanel();
    App.abrirDerecho('trabajo');
    /* lo que ya se trajo se muestra al instante (sin «Trayendo…») y se pone al día por detrás; cambiar de cuadro deja el
       scroll donde estaba (los cuadros siguen a la vista) */
    if (datos) { ultimoPintado = Date.now(); pintar(!yaAbierto); if (yaAbierto) App.Nav.alAbrir('trabajo'); cargar(false); }
    else cargar(true);
  }
  function alCerrarPanel() { clearTimeout(sondeo); sondeo = null; pedido++; }
  function ir(v) { App.Nav.ir('#/trabajo/' + v); }

  /* ---------------- datos ---------------- */
  var ultimoJs = null, ultimoPintado = 0;
  function cargar(conGiro) {
    if (!abiertoPanel()) return;
    clearTimeout(sondeo);
    var n = ++pedido, der = App.dom.derecho;
    if (conGiro || !datos) App.add(App.vaciar(der), cabecera(), h('div.der-cuerpo', App.esqueleto(6, 'Trayendo el trabajo…')));
    Promise.all([
      api().get('/api/tareas').then(function (r) { return r.tareas || []; }),
      api().get('/api/flujos/corridas', { estado: 'abiertas', limite: 100 }).then(function (r) { return r.corridas || []; }).catch(function () { return []; }),
      api().get('/api/flujos').then(function (r) { return r.flujos || []; }).catch(function () { return null; }),
      api().get('/api/proyectos', { estado: 'todos' }).then(function (r) { return r.proyectos || []; }).catch(function () { return null; }),
      api().get('/api/seguimiento', { resueltos: 1 }).then(function (r) { return r; }).catch(function () { return null; })
    ]).then(function (rs) {
      if (n !== pedido || !abiertoPanel()) return;
      /* el refresco solo no rearma la pantalla si nada cambió */
      var js = JSON.stringify(rs), igual = !conGiro && datos && js === ultimoJs && Date.now() - ultimoPintado < 5 * 60000;
      ultimoJs = js;
      datos = { tareas: rs[0], corridas: rs[1], flujos: rs[2], proyectos: rs[3], asuntos: rs[4] ? rs[4].asuntos || [] : null, resueltos: (rs[4] && rs[4].resueltos) || [] };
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
  function esperaT(t) { var g = grupoT(t); return g === 'permiso' || g === 'error'; }
  function activo(p) { return p.estado !== 'terminado' && p.estado !== 'descartado'; }
  function cuentas() {
    var ps = (datos.proyectos || []).filter(activo), as = datos.asuntos || [];
    var ts = datos.tareas.filter(function (t) { return grupoT(t) !== 'hechas'; });
    return {
      proyectos: { n: ps.length, alerta: ps.filter(function (p) { return p.trabado; }).length },
      asuntos: { n: as.length, alerta: 0 },  // lo quieto ya lo avisa la Bandeja: acá no es alerta
      tareas: { n: ts.length, alerta: ts.filter(esperaT).length, corriendo: ts.filter(function (t) { return t.corriendo; }).length },
      flujos: { n: (datos.flujos || []).length, alerta: datos.corridas.filter(function (c) { return TOCA[c.estado]; }).length, enMarcha: datos.corridas.length }
    };
  }

  /* ---------------- cabecera ---------------- */
  function cabecera(sinNuevo) {
    var nuevo = sinNuevo ? null : h('button.btn.primario.chico.trab-nuevo', { title: 'Crear una tarea, un flujo o un proyecto', 'aria-label': 'Nuevo', onclick: function (ev) { menuNuevo(ev.currentTarget); } },
      App.icono('mas'), h('span.btn-txt', 'Nuevo'));
    return App.cabPanel({ icono: 'reloj', titulo: 'Trabajo', acciones: nuevo ? [nuevo] : null, clase: 'trab-cab' });
  }

  /* ---------------- crear ---------------- */
  function menuNuevo(ancla) {
    var sa = App.secretaria && App.secretaria();
    var items = [
      { texto: 'Nueva tarea', icono: 'reloj', nota: 'Un agente hace algo solo, una vez o cada tanto', accion: function () { nuevaTarea(); } },
      { texto: 'Nuevo flujo', icono: 'flujo', nota: 'Pasos que van de un agente a otro', accion: nuevoFlujo },
      { texto: 'Nuevo proyecto', icono: 'bandera', nota: 'Algo de semanas o meses que la oficina sigue', accion: function () { App.Proyectos.editar(null); } },
      '-',
      { texto: 'Correr un flujo…', icono: 'enviar', accion: function () { App.Flujos.nueva(); } }
    ].concat(App.Proyectos && App.Proyectos.menuLista ? App.Proyectos.menuLista() : []);
    if (sa || !App.movil) items.push({ texto: sa ? 'Pedírselo a ' + sa.nombre + '…' : 'Armar con el Creador…', icono: 'chispa', accion: function () { App.pedirleASecretaria(); } });
    App.menu(ancla, items, 'menu-trabajo');
  }
  function nuevaTarea(pre) { App.Tareas.nueva(pre || {}, recargar); }
  /* el editor de flujos (en la compu y en el celular), con un flujo vacío */
  function nuevoFlujo() { App.Flujos.editor(null); }

  /* ---------------- pintar ---------------- */
  /* `arriba`: la vista recién abierta empieza arriba; un refresco deja el scroll donde estaba */
  function pintar(arriba) {
    if (!abiertoPanel() || !datos) return;
    var der = App.dom.derecho;
    var viejo = der.querySelector('.der-cuerpo'), scroll = viejo && arriba !== true ? viejo.scrollTop : 0;
    var cuerpo = h('div.cuerpo-panel.trab-cuerpo'), scroller = h('div.der-cuerpo', cuerpo);
    var vacio = !datos.tareas.length && !(datos.flujos || []).length && !datos.corridas.length
      && !(datos.proyectos || []).length && !(datos.asuntos || []).length;
    App.add(App.vaciar(der), cabecera(vacio), scroller);
    if (vacio) {
      App.add(cuerpo, App.vacio('reloj', 'Todavía no hay trabajo',
        'Un proyecto es algo de semanas o meses que la oficina sigue. Una tarea es algo que un agente hace solo, una vez o cada tanto. Un flujo pasa un trabajo de agente en agente, con tu aprobación donde haga falta.',
        [h('button.btn', { onclick: function () { App.Proyectos.editar(null); } }, App.icono('bandera'), 'Nuevo proyecto'),
          h('button.btn', { onclick: nuevoFlujo }, App.icono('flujo'), 'Nuevo flujo'),
          h('button.btn.primario', { onclick: function () { nuevaTarea(); } }, App.icono('reloj'), 'Nueva tarea')]));
      return;
    }
    App.add(cuerpo, cuadros());
    if (vista === 'tareas') App.add(cuerpo, listaTareas());
    else if (vista === 'flujos') App.add(cuerpo, listaFlujos());
    else if (vista === 'asuntos') App.add(cuerpo, listaAsuntos());
    else App.add(cuerpo, listaProyectos());
    scroller.scrollTop = scroll;
  }

  /* --- los cuatro cuadros (siempre arriba): son las pestañas --- */
  function cuadro(id, icono, titulo, c, alerta, normal) {
    var elegido = vista === id;
    return h('button.trab-cuadro' + (c.alerta ? '.alerta' : '') + (elegido ? '.elegido' : ''), { type: 'button', role: 'tab', 'aria-selected': elegido ? 'true' : 'false',
      onclick: function () { if (!elegido) ir(id); } },
      h('span.trab-cuadro-cab', App.icono(icono), h('span', titulo)),
      h('b.trab-cuadro-n', String(c.n)),
      h('span.trab-cuadro-sub', c.alerta ? alerta : normal || '\u00a0'));
  }
  function cuadros() {
    var c = cuentas();
    var lograr = h('div.trab-grupo', h('div.trab-grupo-rot', 'Para lograr'), h('div.trab-cuadros',
      cuadro('proyectos', 'bandera', 'Proyectos', c.proyectos, plural(c.proyectos.alerta, 'trabado', 'trabados'), c.proyectos.n ? 'en curso' : 'ninguno en curso'),
      cuadro('asuntos', 'pin', 'Asuntos', c.asuntos, plural(c.asuntos.alerta, 'sin movimiento', 'sin movimiento'), c.asuntos.n ? 'abiertos' : 'ninguno abierto')));
    var solos = h('div.trab-grupo', h('div.trab-grupo-rot', 'Corren solos'), h('div.trab-cuadros',
      cuadro('tareas', 'reloj', 'Tareas', c.tareas, c.tareas.alerta === 1 ? '1 necesita algo' : c.tareas.alerta + ' necesitan algo',
        c.tareas.corriendo ? plural(c.tareas.corriendo, 'corriendo ahora', 'corriendo ahora') : 'programadas'),
      cuadro('flujos', 'flujo', 'Flujos', c.flujos, c.flujos.alerta === 1 ? '1 corrida necesita algo' : c.flujos.alerta + ' corridas necesitan algo',
        c.flujos.enMarcha ? plural(c.flujos.enMarcha, 'en marcha', 'en marcha') : 'ninguno en marcha')));
    return h('div.trab-inicio', { role: 'tablist' }, lograr, solos);
  }
  function filaResuelto(t) {
    var fila = filaAsunto(t);
    if (!t.entrega) return fila;
    var e = t.entrega, a = App.agente(t.agente);
    return h('div.trab-resuelto', fila,
      h('button.trab-dejo', { type: 'button', title: 'Abrir «' + e.titulo + '»', onclick: function () { App.Entregables.abrir(e.id); } },
        h('span.trab-dejo-codo', { 'aria-hidden': 'true' }),
        h('span.trab-dejo-txt', h('b', e.titulo), h('small', 'Entrega de ' + (a ? a.nombre : t.agente) + ' · ' + App.hace(e.creada))),
        App.icono('derecha')));
  }
  function filaAsunto(t) {
    var a = App.agente(t.agente) || { id: t.agente, nombre: t.agente };
    return App.MemoriaAgente.filaAsunto(a, t, { marca: a, title: a.nombre + ' · ' + t.titulo, botones: true, calmo: true, alCambiar: recargar });
  }

  /* --- Proyectos: la lista entera, la arma proyectos.js --- */
  function listaProyectos() {
    if (datos.proyectos === null) return App.avisoCaja('error', 'No pude traer los proyectos.');
    return App.Proyectos.cuerpoLista(datos.proyectos);
  }

  /* --- Asuntos: lo que siguen los agentes (los de la secretaría son tuyos: se ven acá, no van al parte) --- */
  function listaAsuntos() {
    var as = datos.asuntos;
    if (as === null) return App.avisoCaja('error', 'No pude traer los asuntos.');
    var res = datos.resueltos || [];
    if (!as.length && !res.length) return App.vacio('pin', 'Ningún asunto abierto', 'Un asunto es algo que un agente sigue: un encargo en curso, algo que espera de alguien, un trámite. Los anotan ellos mismos y los cierran cuando se resuelven.');
    /* una sola lista, lo último que se movió arriba: lo quieto (casi siempre esperando a otro) ya lo avisa la Bandeja,
       acá no se separa ni se pinta en ámbar */
    var lista = as.slice().sort(function (a, b) { return String(b.actualizado || '').localeCompare(String(a.actualizado || '')); });
    var out = [h('p.ayuda.trab-lema', 'Lo que cada agente tiene en seguimiento. Con ✓ lo das por resuelto.')];
    if (lista.length) out.push(App.seccion('Abiertos', App.caja(lista.map(filaAsunto)), { cuenta: String(lista.length) }));
    else out.push(h('p.ayuda', 'Ningún asunto abierto.'));
    /* lo resuelto en el último mes, cada uno con lo que dejó (bocetos: Resultado) */
    if (res.length) out.push(App.seccion('Resueltos', App.caja(res.map(filaResuelto)), { cuenta: String(res.length) }));
    return out;
  }

  /* --- Tareas: las que necesitan algo, las programadas y, a pedido, las que ya se hicieron --- */
  function listaTareas() {
    var g = { espera: [], vivas: [], hechas: [] };
    datos.tareas.forEach(function (t) { var x = grupoT(t); (x === 'hechas' ? g.hechas : esperaT(t) ? g.espera : g.vivas).push(t); });
    var inst = App.Tareas.instante, orden = { corriendo: 0, proximas: 1, pausa: 2 };
    g.vivas.sort(function (a, b) { return (orden[grupoT(a)] || 0) - (orden[grupoT(b)] || 0) || inst(a) - inst(b); });
    g.hechas.sort(function (a, b) { return String(b.hecha || '').localeCompare(String(a.hecha || '')); });
    var out = [];
    if (g.espera.length) out.push(App.seccion('Necesitan algo', App.caja(g.espera.map(function (t) { return App.Tareas.fila(t, grupoT(t), recargar, { espera: true, relleno: g.espera.length === 1 }); })), { cuenta: String(g.espera.length) }));
    if (g.vivas.length) out.push(App.seccion('Programadas', App.caja(g.vivas.map(function (t) { return App.Tareas.fila(t, grupoT(t), recargar, {}); })), { cuenta: String(g.vivas.length) }));
    else if (!g.espera.length) out.push(App.vacio('reloj', 'Ninguna tarea por hacer', 'Una tarea es algo que un agente hace solo: un informe cada mañana, o un encargo de una vez.',
      [h('button.btn.primario', { onclick: function () { nuevaTarea(); } }, App.icono('mas'), 'Nueva tarea')]));
    if (g.hechas.length) {
      if (verHechas) out.push(App.seccion('Ya se hicieron', App.caja(g.hechas.map(function (t) { return App.Tareas.fila(t, 'hechas', recargar, {}); }))));
      out.push(h('button.btn.chico.fantasma.trab-hechas', { type: 'button', onclick: function () { verHechas = !verHechas; pintar(); } },
        verHechas ? 'Ocultar las hechas' : (g.hechas.length === 1 ? 'Ver la que ya se hizo' : 'Ver las ' + g.hechas.length + ' que ya se hicieron')));
    }
    out.push(h('div.ayuda.trab-ayuda', 'Corren mientras Oficina está abierta (aunque cierres la ventana), con la hora de esta compu.'));
    return out;
  }

  /* --- Flujos: las corridas que necesitan algo y cada flujo con sus corridas abiertas debajo --- */
  function listaFlujos() {
    var fs = datos.flujos, out = [], filas = [], porFlujo = {};
    var toca = datos.corridas.filter(function (c) { return TOCA[c.estado]; });
    if (toca.length) out.push(App.seccion('Necesitan algo', App.caja(toca.map(function (c) { return filaCorridaToca(c, toca.length === 1); })), { cuenta: String(toca.length) }));
    datos.corridas.forEach(function (c) { (porFlujo[c.flujo] = porFlujo[c.flujo] || []).push(c); });
    (fs || []).forEach(function (f) {
      var cs = porFlujo[f.id] || [];
      delete porFlujo[f.id];
      filas.push(filaFlujo(f, cs.length));
      cs.forEach(function (c) { filas.push(filaCorrida(c, false)); });
    });
    /* corridas de flujos que ya no están (se borraron con corridas en marcha) */
    Object.keys(porFlujo).forEach(function (k) { porFlujo[k].forEach(function (c) { filas.push(filaCorrida(c, true)); }); });
    if (fs === null) out.push(App.avisoCaja('error', 'No pude traer los flujos.'));
    if (filas.length) out.push(App.seccion('Flujos', App.caja(filas), { cuenta: String((fs || []).length) }));
    else if (fs && !fs.length) out.push(App.vacio('flujo', 'Todavía no hay flujos', 'Un flujo pasa un trabajo de agente en agente, con tu aprobación donde haga falta.',
      [h('button.btn.primario', { onclick: nuevoFlujo }, App.icono('mas'), 'Nuevo flujo')]));
    out.push(h('button.btn.chico.fantasma.trab-hechas', { type: 'button', onclick: function () { App.Flujos.abrir('terminadas'); } }, 'Ver las corridas terminadas'));
    return out;
  }

  /* --- piezas --- */
  function filaCorridaToca(c, relleno) {
    var trabada = c.estado === 'trabada', ver = function () { App.Flujos.verCorrida(c.id); };
    return App.fila({ marca: 'flujo', tono: trabada ? 'error' : 'aviso', titulo: c.nombre, clase: 'trab-corrida',
      sub: (trabada ? 'Falló · ' : '') + textoPaso(c), title: (c.flujoNombre || c.flujo) + ' · ' + c.nombre + (c.pasoNombre ? ' · ' + c.pasoNombre : ''),
      principal: h('button.btn.chico' + (relleno ? '.primario' : ''), { onclick: ver }, 'Abrir'), alTocar: ver });
  }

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

  /* el proyecto al que pertenece (si alguno), como un dato más del renglón: sin chips nuevos */
  function deProyecto(tipo, id) { var t = App.Proyectos && App.Proyectos.de ? App.Proyectos.de(tipo, id) : ''; return t ? ' · «' + t + '»' : ''; }
  function filaFlujo(f, abiertas) {
    var n = (f.pasos || []).length, activo = f.activo !== false;
    return App.fila({ marca: 'flujo', tono: 'info', titulo: f.nombre, clase: 'trab-flujo',
      sub: n + (n === 1 ? ' paso' : ' pasos') + (abiertas ? ' · ' + plural(abiertas, 'en marcha', 'en marcha') : '') + (f.eventoInfo ? ' · ' + f.eventoInfo.texto : '') + deProyecto('flujo', f.id),
      title: f.nombre + (f.descripcion ? ' · ' + f.descripcion : ''),
      alTocar: function () { App.Flujos.ficha(f.id); },
      estado: activo ? null : App.estado('en_pausa'),
      principal: activo ? h('button.btn.chico.solo-ancho', { onclick: function () { App.Flujos.nueva(f.id); } }, App.icono('enviar'), 'Correr') : null,
      mas: accionesFlujo(f), notaMas: f.descripcion || null });
  }
  function accionesFlujo(f) {
    var activo = f.activo !== false, mas = [];
    /* en la compu ancha «Correr» ya está en la fila */
    if (activo) mas.push({ texto: 'Correr…', icono: 'enviar', soloAngosto: true, accion: function () { App.Flujos.nueva(f.id); } });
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


  /* la ruta de la vista (la lee nav.js) */
  function ruta() { return '#/trabajo/' + vista; }

  return { abrir: abrir, alCerrarPanel: alCerrarPanel, vista: function () { return vista; }, ruta: ruta, nuevaTarea: nuevaTarea, recargar: recargar, repintar: function () { pintar(); } };
})();
