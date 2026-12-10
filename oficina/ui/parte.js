/* La Bandeja (panel derecho en modo «parte»; docs/plan-estilo-apple.md): una sola lista con lo que tenés que revisar.
   Junta lo que antes eran «Hoy», «Para revisar» y «Te piden permiso»: permisos, lo que te preguntan o proponen, avisos,
   entregas sin revisar (cada una se resuelve en su fila: «Pedir cambios» o «Listo»), flujos en curso, esperas y bloqueos.
   El informe del día (docs/plan-creador-flujos.md §10 y §12) va aparte, en «Actividad»: el parte narrado por el
   coordinador, qué pasó, próximas tareas y «Marcar como visto». En la lista queda una línea al pie que lleva ahí. */
window.App = window.App || {};
App.Parte = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var pedido = 0;          // para descartar respuestas viejas
  var reloj = null;        // sondeo mientras el coordinador redacta
  /* lo que espera una decisión en lo que ya se sabe (`paraRevisar` de /api/charlas/pendientes): del bibliotecario (choques,
     su propuesta, documentos que contradicen) y respuestas (no coinciden, vencidas, desactualizado, «Sabe de») */
  function revisar(pend) {
    var x = pend.paraRevisar || {};
    var bib = (x.choques || 0) + (x.propuesta ? 1 : 0) + (x.documentos || 0), resp = (x.respuestas || 0) + (x.sabeDe || 0);
    return { bib: bib, resp: resp, total: bib + resp };
  }
  var redactando = false;
  var intentos = 0;
  var vista = 'pendientes'; // 'pendientes' (la Bandeja) o 'actividad' (el informe del día)
  var PRIMEROS = 'oficina.bandeja.primerosPasos';

  function abiertoPanel() { return App.modoDerecho && App.modoDerecho() === 'parte'; }
  function coordinador() {
    var o = App.E.oficina || { agentes: [] };
    return o.agentes.filter(function (a) { return (a.permisos || []).indexOf('coordinador') >= 0; })[0] || null;
  }
  function diasTxt(d) {
    if (d < 1) return Math.max(1, Math.round(d * 24)) + ' h';
    var n = Math.round(d * 10) / 10;
    return (n % 1 ? n.toFixed(1).replace('.', ',') : String(n)) + (n === 1 ? ' día' : ' días');
  }

  function abrir(v) {
    if (App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    vista = v === 'actividad' ? 'actividad' : 'pendientes';
    App.abrirDerecho('parte');
    cargar(true);
    if (quiereActividad) { quiereActividad = false; verActividad(); }
  }
  /* «Ver actividad» desde afuera (la lista Hoy del dock): abre la Bandeja y entra a Actividad, con Atrás que vuelve a la lista */
  var quiereActividad = false;
  function irActividad() {
    if (abiertoPanel()) { if (vista !== 'actividad') verActividad(); return; }
    quiereActividad = true;
    App.Nav.ir('#/bandeja/hoy');
  }

  /* Actividad es una pantalla de adentro de la Bandeja: se anota en el historial (el Atrás del celular vuelve acá) */
  function verActividad() { vista = 'actividad'; cargar(true); App.subvista(alaBandeja); }
  function alaBandeja() { if (vista !== 'actividad') return; vista = 'pendientes'; cargar(true); }

  function cerrarPanel() { clearTimeout(reloj); reloj = null; clearTimeout(relojJuez); relojJuez = null; redactando = false; intentos = 0; pedido++; }
  /* mientras el juez mira una propuesta (modo activo), la Bandeja vuelve a mirar cada 2 s: si la deja pasar, se ve sola */
  var relojJuez = null;
  function vigilarJuez(pend) {
    clearTimeout(relojJuez); relojJuez = null;
    if (!pend || !pend.juezPensando) return;
    relojJuez = setTimeout(function () { relojJuez = null; if (abiertoPanel() && vista === 'pendientes') cargar(false); }, 2000);
  }

  function cabecera(sub) {
    if (vista === 'actividad') return App.cabPanel({ icono: 'parte', titulo: 'Actividad', sub: sub,
      volver: { texto: 'Bandeja', accion: function () { App.salirSubvista(alaBandeja); } } });
    return App.cabPanel({ icono: 'bandeja', titulo: 'Bandeja', sub: sub });
  }

  function cargar(conGiro) {
    if (!abiertoPanel()) return;
    var n = ++pedido, der = App.dom.derecho;
    /* con la copia de la última vez (App.api.copia, base.js) la Bandeja se ve al instante; se repinta solo si cambió */
    var cP = conGiro && vista === 'pendientes' ? api().copia('/api/parte') : null, cC = cP ? api().copia('/api/charlas/pendientes') : null;
    var copiaTexto = cP && cC ? JSON.stringify([cP, cC]) : null;
    if (copiaTexto) pintar(cP, cC);
    else if (conGiro) App.add(App.vaciar(der), cabecera(''), h('div.der-cuerpo', h('div.cuerpo-panel', App.cargando('Trayendo lo que te espera…'))));
    var pend = api().get('/api/charlas/pendientes').catch(function () { return { tarjetas: [], acciones: [] }; });
    Promise.all([api().get('/api/parte'), pend]).then(function (r) {
      if (n !== pedido || !abiertoPanel()) return;
      if (copiaTexto && JSON.stringify(r) === copiaTexto) return;
      if (copiaTexto) conGiro = false;   // ya hay algo a la vista: se queda donde estabas leyendo
      /* al recargar sin giro (volviste a la app, tocaste un aviso) se queda donde estabas leyendo */
      vigilarJuez(r[1]);
      var c = der.querySelector('.der-cuerpo'), y = conGiro || !c ? 0 : c.scrollTop;
      pintar(r[0], r[1]);
      if (y) { c = der.querySelector('.der-cuerpo'); if (c) c.scrollTop = y; }
    }).catch(function (e) {
      if (n !== pedido || !abiertoPanel()) return;
      App.add(App.vaciar(der), cabecera(''), h('div.der-cuerpo', h('div.cuerpo-panel', App.avisoCaja('error', e.message))));
    });
  }

  /* ---------------- lo mismo en la Bandeja y en la lista Hoy del dock (hoy.js) ----------------
     Las dos muestran lo mismo, en el mismo orden, con la misma fila (App.fila en App.caja), los mismos rótulos, las mismas
     palabras de estado y el mismo vacío:
       «Te piden permiso» (las tarjetas de permisos.js, con sus botones: se responden ahí mismo) · «Te esperan» (preguntas,
       propuestas, cambios en la oficina y avisos: título de una línea, «quién · hace cuánto» y un solo botón, que lleva a
       donde se resuelve) · «Para revisar» (las entregas sin revisar: la lista de entregas de entregables.js) ·
       «Trabajando ahora» · «Más tarde». Sin nada pendiente: «Todo al día».
     Y UN número de lo que te espera, en la cabecera de la Bandeja, en la píldora de Hoy y en su versión del celular:
       permisos + preguntas y propuestas + charlas con cambios + avisos + entregas sin revisar
     (las propuestas de acción ya cuentan como entregas sin revisar, backend delegar.ts teEsperan). Es lo mismo que cuenta el
     número de la Bandeja en el dock y en la pestaña del celular (entregables.js, con /api/actividad); cuantos() lo da con
     esos datos, para quien no tiene el parte a mano (⌘K, el globo del dock, la insignia de la app). El cartel de la oficina
     dice «N para revisar»: cuenta solo las entregas sin revisar, el mismo número que la sección «Para revisar». */
  function perms() { return App.Permisos && App.Permisos.pendientes ? App.Permisos.pendientes() : []; }
  function nombre(id) { var a = id && App.agente(id); return a ? a.nombre : App.humano.quien(id || 'persona'); }
  function quienCuando(id, fecha) { return [id ? nombre(id) : null, fecha ? App.hace(fecha) : null].filter(Boolean).join(' · '); }
  function aCharla(agente, sid) {
    if (agente && sid) App.Agente.abrirSesion(agente, sid);
    else if (agente && App.agente(agente)) App.Agente.abrir(agente, 'chat');
  }
  function cuenta(p, pend) {
    p = p || {}; pend = pend || {};
    var sueltas = (pend.acciones || []).filter(function (a) { return !a.entrega; }).length, sf = sinFlujos(p, pend);
    var rev = (p.paraRevisar || {}), ocultas = (rev.entregas || []).length - sf.entregas.length;
    return perms().length + sf.tarjetas.length + (pend.cambios || []).length + ((pend.deAfuera || []).length + (pend.paraCompartir || []).length + (pend.deCharlas || []).length + revisar(pend).total ? 1 : 0) + sf.avisos.length + sf.esperan.length + Math.max(0, (rev.total || 0) - ocultas) + sueltas;
  }
  function cuantos() {
    var E = App.Entregables || {};
    return Math.max(0, (E.sinRevisar ? E.sinRevisar() : 0) + (E.teEsperan ? E.teEsperan() : 0) + (App.Avisos && App.Avisos.lista ? App.Avisos.lista().length : 0) + perms().length - (E.dobles ? E.dobles() : 0));
  }
  function textoCuenta(n) { return n ? App.plural(n, 'te espera', 'te esperan') : 'Todo al día'; }

  /* Un flujo abierto va en UNA fila: en «Te esperan» si te toca a vos (un paso tuyo o una aprobación) y en «Trabajando
     ahora» si no. Lo que antes salía aparte por esa corrida (la tarjeta de la charla que lo arrancó, su aviso «te
     necesita» / «espera tu aprobación», la respuesta de la charla que lo arrancó, la entrega del paso que espera aprobación,
     el bloqueo de «hace N días») no va:
     se ve al abrir el flujo (flujos.js). */
  var FLUJO_TE_ESPERA = { esperando_persona: true, esperando_aprobacion: true };
  function flujosAbiertos(p) {
    var ids = {};
    ((p || {}).flujos || []).forEach(function (f) { ids[String(f.corrida)] = f; });
    return ids;
  }
  /* las charlas que arrancaron un flujo abierto: su aviso «te respondió» no va aparte (se abre desde el «⋯» del flujo) */
  function charlasDeFlujos(p) {
    var sids = {};
    ((p || {}).flujos || []).forEach(function (f) { if (f.arrancoSid) sids[f.arrancoSid] = true; });
    return sids;
  }
  function corridaDeEntrega(e) { var m = /^flujo:(\d+):/.exec(String((e && e.ref) || '')); return m ? m[1] : null; }
  function sinFlujos(p, pend) {
    var ab = flujosAbiertos(p), sids = charlasDeFlujos(p);
    return {
      abiertos: ab,
      esperan: ((p || {}).flujos || []).filter(function (f) { return FLUJO_TE_ESPERA[f.estado]; }),
      tarjetas: ((pend || {}).tarjetas || []).filter(function (t) { return !(t.tipo === 'flujo' && t.corrida != null && ab[String(t.corrida)]); }),
      avisos: ((p || {}).teNecesita || []).filter(function (a) { return !(a.tipo === 'flujo' && ab[String(a.ref)]) && !(a.tipo === 'respuesta' && sids[String(a.ref)]); }),
      entregas: (((p || {}).paraRevisar || {}).entregas || []).filter(function (e) { var c = corridaDeEntrega(e); return !(c && ab[c]); })
    };
  }
  /* la barrita de pasos bajo la bajada: hechos en verde, el actual en el color de su estado */
  function barraPasos(f, clase) {
    var n = Math.max(f.total | 0, (f.paso | 0) + 1), out = [];
    if (n < 2) return null;
    for (var i = 0; i < n; i++) out.push(h('i' + (i < f.paso ? '.ok' : i === f.paso ? '.' + clase : '')));
    return h('div.fila-pasos', { 'aria-label': 'Paso ' + (f.paso + 1) + ' de ' + n }, out);
  }
  function conBarra(fila, f, clase) {
    var b = barraPasos(f, clase), txt = fila.querySelector('.fila-txt');
    if (b && txt) txt.appendChild(b);
    return fila;
  }

  /* una fila de «Te esperan»: tocarla hace lo mismo que su botón */
  function filaEspera(op) {
    var ag = op.agente && App.agente(op.agente);
    return App.fila({ marca: op.marca || ag || 'chispa', titulo: op.titulo, sub: op.sub, title: op.title || op.titulo,
      principal: h('button.btn.chico', { type: 'button', onclick: op.accion }, op.texto), alTocar: op.accion });
  }
  var JUEZ_MIRA = 'El juez lo está mirando…';
  /* lo que el juez dejó pasar hace poco sin preguntarte (`delJuez` de /api/charlas/pendientes, unos 15 min): ya no te
     espera y no cuenta en el número, pero se ve; «Ver» lleva a donde se puede deshacer (la charla o la entrega) */
  function seccionDelJuez(pend) {
    var l = (pend || {}).delJuez || [];
    if (!l.length) return null;
    return App.seccion('Lo dejó pasar el juez', App.caja(l.map(function (x) {
      var ver = function () { if (x.tipo === 'accion' && x.entrega) App.Entregables.abrir(x.entrega); else aCharla(x.agente, x.session); };
      var que = x.tipo === 'delegacion' ? 'Se lo pasó a ' + nombre(x.para) : nombre(x.agente);
      return filaEspera({ agente: x.agente, titulo: x.titulo, sub: [que, x.cuando ? App.hace(x.cuando) : null].filter(Boolean).join(' · '),
        title: 'No hacía falta preguntarte. Si no estaba bien, lo podés deshacer.', texto: 'Ver', accion: ver });
    })));
  }
  function filasEsperan(p, pend, alCambiar) {
    var out = [], sf = sinFlujos(p, pend);
    (sf.tarjetas).forEach(function (t) {
      var preg = t.tipo === 'pregunta', ver = function () { aCharla(t.agente, t.session); };
      var que = preg ? 'te pregunta' : t.tipo === 'flujo' ? 'te propone un flujo' : t.tipo === 'proyecto' ? (t.modo === 'crear' ? 'te propone un proyecto' : t.modo === 'hitos' ? 'te propone hitos para «' + (t.proyectoTitulo || t.nombre) + '»' : 'te propone sumar la charla a «' + (t.proyectoTitulo || t.nombre) + '»') : 'te propone pasárselo a ' + nombre(t.para);
      var tit = t.tipo === 'proyecto' ? (t.modo === 'crear' ? 'Proyecto nuevo: ' + t.nombre : t.modo === 'hitos' ? 'Hitos para «' + (t.proyectoTitulo || t.nombre) + '»' : 'Sumar la charla a «' + (t.proyectoTitulo || t.nombre) + '»') : null;
      out.push(filaEspera({ agente: t.agente, titulo: preg ? t.texto : (tit || t.nombre || t.texto || 'Propuesta'), sub: t.juezMira ? JUEZ_MIRA : quienCuando(t.agente, t.creado),
        title: nombre(t.agente) + ' ' + que + ': ' + (t.texto || t.nombre || ''), texto: preg ? 'Responder' : 'Revisar', accion: ver }));
    });
    (pend.acciones || []).forEach(function (a) {
      var ver = function () { if (a.entrega) App.Entregables.abrir(a.entrega); else aCharla(a.agente, a.sid); };
      out.push(filaEspera({ agente: a.agente, titulo: a.resumen || 'Propuesta', sub: a.juezMira ? JUEZ_MIRA : quienCuando(a.agente, a.creada), texto: 'Revisar', accion: ver }));
    });
    /* cambios en la oficina que propuso la secretaría (uno por charla): se aprueban en su charla */
    (pend.cambios || []).forEach(function (g) {
      var ts = g.tarjetas || [], vivas = ts.filter(function (t) { return t.estado !== 'descartada'; }).length || ts.length, t0 = ts[0] || {};
      out.push(filaEspera({ agente: g.agente, titulo: App.plural(vivas, 'cambio en la oficina', 'cambios en la oficina'), sub: quienCuando(g.agente, t0.creado || t0.creada),
        texto: 'Revisar', accion: function () { aCharla(g.agente, g.session); } }));
    });
    /* «Para la memoria»: lo que se propone recordar de las charlas (aprendizajes-charla.ts), lo que anotaron los Claude de
       afuera (memoria-externa.ts) y lo que la secretaría sugiere compartir (secretaria-memoria.ts), en UNA fila; «Leer» abre la hoja para leerlo y decidir (para-la-memoria.js) */
    var afuera = (pend.deAfuera || []).length, sugs = (pend.paraCompartir || []).length, dc = pend.deCharlas || [], charlas = dc.filter(function (x) { return x.origen !== 'secretaria'; }).length;
    sugs += dc.length - charlas;
    var rv = revisar(pend);
    /* de dónde viene; con más de dos orígenes no entra en la fila: va el total (y el detalle al pasar el mouse) */
    var partes = [charlas ? charlas + ' de las charlas' : null, sugs ? sugs + ' de la secretaría' : null, afuera ? afuera + ' de afuera' : null,
      rv.bib ? rv.bib + ' del bibliotecario' : null, rv.resp ? App.plural(rv.resp, 'respuesta', 'respuestas') : null].filter(Boolean);
    if (afuera || sugs || charlas || rv.total) {
      var leer = function () { if (App.ParaLaMemoria) App.ParaLaMemoria.abrir(alCambiar); };
      out.push(filaEspera({ marca: 'libro', titulo: 'Para la memoria',
        sub: partes.length > 2 ? App.plural(charlas + sugs + afuera + rv.total, 'cosa', 'cosas') + ' para leer y decidir' : partes.join(' · '),
        title: partes.join(' · ') + ': leelo antes de aprobarlo', texto: 'Leer', accion: leer }));
    }
    /* los flujos que te esperan: una fila cada uno, con la cara de quien lo arrancó; «Ver» abre la corrida */
    var avisoDe = {};
    (p.teNecesita || []).forEach(function (a) { if (a.tipo === 'flujo') avisoDe[String(a.ref)] = a; });
    sf.esperan.forEach(function (f) {
      var a = avisoDe[String(f.corrida)];
      var ver = function () { if (a) abrirAviso(a); else if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(f.corrida); };
      var que = f.estado === 'esperando_aprobacion' ? 'Para aprobar: ' : 'Te toca: ';
      out.push(conBarra(filaEspera({ agente: f.arranco || f.quien, marca: App.agente(f.arranco) || App.agente(f.quien) ? null : 'flujo',
        titulo: f.nombre || f.flujoNombre, sub: que + (f.pasoNombre || 'paso ' + (f.paso + 1)) + (f.dias > 1 ? ' · hace ' + diasTxt(f.dias) : ''),
        texto: 'Ver', accion: ver }), f, 'espera'));
    });
    (sf.avisos).forEach(function (a) {
      var ag = a.agente && App.agente(a.agente);
      out.push(filaEspera({ agente: a.agente, marca: ag ? null : a.tipo === 'flujo' ? 'flujo' : 'campana', titulo: a.texto, sub: quienCuando(ag ? a.agente : null, a.creado),
        texto: 'Ver', accion: function () { abrirAviso(a); } }));
    });
    return out;
  }
  function abrirAviso(a) {
    /* App.Avisos.abrir ya manda los de flujo a App.Flujos.verCorrida y los marca vistos sin desincronizar el banner */
    if (App.Avisos) App.Avisos.abrir(a.id);
    else if (a.tipo === 'flujo' && App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(a.ref);
  }

  /* «Para revisar»: las entregas sin revisar con la lista de entregas (entregables.js); las propuestas de acción ya están
     en «Te esperan». Si hay más de las que trae el parte, «Ver las N» al lado del título. */
  function seccionRevisar(p, pend, alCambiar) {
    var rev = p.paraRevisar || { total: 0, entregas: [] }, en = {}, sf = sinFlujos(p, pend);
    (pend.acciones || []).forEach(function (a) { if (a.entrega) en[a.entrega] = true; });
    var es = sf.entregas.filter(function (e) { return !en[e.id]; });
    if (!es.length || !App.Entregables || !App.Entregables.pintarTarjetas) return null;
    var cont = h('div.entregas');
    App.Entregables.pintarTarjetas(cont, es, alCambiar);
    var mas = (rev.total || 0) > (rev.entregas || []).length ? h('button.enlace', { type: 'button', onclick: function () { verEntregas('sin_revisar'); } }, 'Ver las ' + rev.total) : null;
    var total = Math.max(es.length, (rev.total || 0) - ((rev.entregas || []).length - sf.entregas.length));
    return App.seccion('Para revisar', cont, { cuenta: String(total), accion: mas });
  }

  /* la espera con la v1 que la dejó esperando: abre esa entrega, o la reunión si el pendiente es de una reunión */
  function abrirEspera(x) {
    if (!x) return;
    if (x.reunion && App.Reunion && App.Reunion.ver) App.Reunion.ver(x.reunion);
    else if (x.entregaParcial) App.Entregables.abrir(x.entregaParcial);
    else if (App.agente(x.agente)) App.Agente.abrir(x.agente, 'chat');
  }
  /* desde un aviso o un bloqueo que solo trae el id de la espera */
  function abrirEsperaPorId(id) {
    return api().get('/api/esperas', { estado: 'todas' }).then(function (r) {
      abrirEspera((r.esperas || []).filter(function (x) { return String(x.id) === String(id); })[0]);
    }).catch(App.fallo);
  }
  function abreBloqueo(b, esperas) {
    return b.tipo === 'espera' ? function () { var x = (esperas || {})[b.ref]; if (x) abrirEspera(x); else abrirEsperaPorId(b.ref); }
      : b.tipo === 'corrida' ? function () { if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(+b.ref); }
      : b.tipo === 'entrega' ? function () { App.Entregables.abrir(+b.ref); }
      : b.tipo === 'tarea' ? function () { App.Agente.verTarea(b.ref); }   // ref = id de la tarea
      : b.tipo === 'proyecto' ? function () { App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(b.ref)); }   // ref = slug
      : b.tipo === 'proyectos' ? function () { App.Nav.ir('#/trabajo/proyectos'); }
      : b.tipo === 'asuntos' ? function () { App.Nav.ir('#/trabajo/asuntos'); } : null;
  }

  /* «Trabajando ahora»: la reunión, quién está trabajando (en vivo, con App.E.actividad) y lo que está en marcha o frenado:
     flujos en curso, esperas entre agentes y bloqueos. A la derecha, el estado con las palabras de siempre. */
  var ESTADO_FLUJO = { esperando_persona: 'te_espera', esperando_aprobacion: 'te_espera', trabada: 'fallo' };
  function filasTrabajando(p) {
    var out = [], r = App.E.reunion, act = App.E.actividad || {}, ps = perms();
    if (r && (r.estado === 'en_curso' || r.estado === 'esperando')) {
      out.push(App.fila({ marca: 'reunion', titulo: r.titulo || r.tema || 'Reunión', sub: (r.agentes || []).map(nombre).join(', '),
        estado: App.estado(r.estado === 'en_curso' ? 'trabajando' : 'te_espera'), alTocar: function () { App.Reunion.ver(r.id); } }));
    }
    /* el agente que corre un paso de un flujo (su tarea es «‹corrida› · ‹paso›», motor-flujos.ts) no va en fila propia:
       se dice en la del flujo, que abre la corrida (y desde ahí, «Ver la conversación») */
    var enFlujo = {};
    (p.flujos || []).forEach(function (f) {
      var t = act[f.quien], nom = f.nombre || f.flujoNombre || '';
      if (t && !ESTADO_FLUJO[f.estado] && nom && String(t.tarea || '').indexOf(nom) === 0) enFlujo[f.quien] = f.corrida;
    });
    Object.keys(act).forEach(function (id) {
      if (r && r.estado === 'en_curso' && (r.agentes || []).indexOf(id) >= 0) return;   // ya está en la fila de la reunión
      if (enFlujo[id] !== undefined) return;   // ya está en la fila de su flujo
      var t = act[id] || {}, frenado = ps.some(function (x) { return x.agente === id; });
      /* con conversación (una tarea, un encargo, una charla): se abre esa, en vivo; si no, la del agente */
      out.push(App.fila({ marca: App.agente(id) || 'personas', titulo: nombre(id), sub: frenado ? 'Pide permiso' : t.tarea || 'Trabajando',
        estado: App.estado(frenado ? 'te_espera' : 'trabajando'), alTocar: function () { if (t.sid) App.Agente.abrirSesion(id, t.sid); else App.Agente.abrir(id); } }));
    });
    /* los trabajos de fondo que no son de un agente (trabajos.js): traer anteriores, una mudanza, subir archivos… */
    if (App.Trabajos) App.Trabajos.activos().forEach(function (t) { out.push(App.Trabajos.fila(t)); });
    var esperas = p.esperas || [], porId = {};
    esperas.forEach(function (x) { porId[String(x.id)] = x; });
    (p.flujos || []).forEach(function (f) {
      if (FLUJO_TE_ESPERA[f.estado]) return;   // va en «Te esperan»
      var suyo = enFlujo[f.quien] === f.corrida, frenado = suyo && ps.some(function (x) { return x.agente === f.quien; });
      var paso = 'Paso ' + (f.paso + 1) + (f.pasoNombre ? ': ' + f.pasoNombre : '');
      out.push(conBarra(App.fila({ marca: (suyo ? App.agente(f.quien) : App.agente(f.arranco) || App.agente(f.quien)) || 'flujo', titulo: f.nombre || f.flujoNombre,
        sub: suyo ? nombre(f.quien) + (frenado ? ' pide permiso' : '') + ' · ' + paso : paso + (f.dias > 1 ? ' · hace ' + diasTxt(f.dias) : ''),
        estado: App.estado(frenado ? 'te_espera' : ESTADO_FLUJO[f.estado] || 'trabajando'), alTocar: function () { if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(f.corrida); } }), f, f.estado === 'trabada' ? 'falla' : 'trab'));
    });
    esperas.forEach(function (x) {
      var est = x.estado === 'lista' ? 'ya llegó, falta relanzar' : x.estado === 'relanzada' ? 'haciendo la versión completa' : (x.vencida ? 'vencida hace ' + diasTxt(x.dias) : App.hace(x.creada));
      out.push(App.fila({ marca: App.agente(x.agente) || 'reloj', titulo: (x.agenteNombre || nombre(x.agente)) + ' espera a ' + (x.esperaANombre || nombre(x.esperaA)),
        sub: x.que + ' · ' + est, alTocar: function () { abrirEspera(x); } }));
    });
    var abiertos = flujosAbiertos(p);
    (p.bloqueos || []).forEach(function (b) {
      if (b.tipo === 'corrida' && abiertos[String(b.ref)]) return;   // ya está en la fila de su flujo (con «hace N días»)
      if (b.tipo === 'asuntos') return;   // asuntos quietos: casi siempre esperan a otro, no hay nada que hacer (el coordinador igual los ve)
      /* un proyecto: su nombre y el motivo corto (sin «Frenado»: con un hito vencido puede estar moviéndose) */
      var proy = b.tipo === 'proyecto' || b.tipo === 'proyectos' || b.tipo === 'asuntos';
      out.push(App.fila({ marca: b.tipo === 'corrida' ? 'flujo' : b.tipo === 'espera' || b.tipo === 'asuntos' ? 'reloj' : proy ? 'bandera' : 'alerta', tono: 'aviso', titulo: proy ? b.titulo : b.texto, title: b.texto,
        sub: proy ? b.motivo : typeof b.dias === 'number' ? 'Frenado hace ' + diasTxt(b.dias) : null, alTocar: abreBloqueo(b, porId) }));
    });
    return out;
  }
  function seccionTrabajando(p) {
    var filas = filasTrabajando(p || {});
    return filas.length ? App.seccion('Trabajando ahora', App.caja(filas)) : h('div.oculto');
  }

  /* «Más tarde»: las próximas tareas programadas, con quién y cuándo */
  function cuando(iso) {
    var d = new Date(iso); if (isNaN(d)) return '';
    var hoy = new Date(), man = new Date(hoy.getTime() + 86400000);
    var dia = d.toDateString() === hoy.toDateString() ? 'hoy' : d.toDateString() === man.toDateString() ? 'mañana'
      : d.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });
    return dia + ' ' + App.hora(d);
  }
  function filaProxima(t) {
    var ag = App.agente(t.agente);
    return App.fila({ marca: ag || 'reloj', titulo: t.nombre || t.tarea, sub: [ag ? ag.nombre : null, cuando(t.cuando)].filter(Boolean).join(' · '),
      alTocar: ag ? function () { App.Agente.verTarea(t.tarea); } : null });
  }

  /* Todo lo de arriba, en orden. op: {unPermiso: solo el primero (Hoy; «Ver todos» lleva a la Bandeja), max: cuántas de
     «Más tarde», sinMasTarde (con tu agenda a la vista, que ya muestra las tareas a su hora), alCambiar: qué repintar al
     resolver una entrega, botonesVacio}. Devuelve {nodos, n, trabajando}. */
  function grupos(p, pend, op) {
    op = op || {}; p = p || {}; pend = pend || {};
    var n = cuenta(p, pend), out = [], ps = perms();
    if (ps.length && App.Permisos && App.Permisos.tarjeta) {
      var vis = op.unPermiso ? ps.slice(0, 1) : ps;
      out.push(App.seccion('Te piden permiso', h('div.permisos-lista.en-hoy', vis.map(App.Permisos.tarjeta)), { cuenta: String(ps.length),
        accion: ps.length > vis.length ? h('button.enlace', { type: 'button', onclick: function () { App.Nav.ir('#/bandeja/hoy'); } }, 'Ver todos') : null }));
    }
    var esp = filasEsperan(p, pend, op.alCambiar);
    if (esp.length) out.push(App.seccion('Te esperan', App.caja(esp), { cuenta: String(esp.length) }));
    var dj = seccionDelJuez(pend);
    if (dj) out.push(dj);
    var rv = seccionRevisar(p, pend, op.alCambiar);
    if (rv) out.push(rv);
    if (!n) out.push(App.vacio('ok', 'Todo al día', 'Cuando un agente te entregue algo, te pregunte o te pida permiso, aparece acá.', op.botonesVacio || null));
    var tr = seccionTrabajando(p);
    out.push(tr);
    var prox = op.sinMasTarde ? [] : (p.proximas || []).slice(0, op.max || 5);
    if (prox.length) out.push(App.seccion('Más tarde', App.caja(prox.map(filaProxima))));
    return { nodos: out, n: n, trabajando: tr };
  }
  /* el pie: filas compactas y tocables (antes eran enlaces subrayados sueltos): el informe del día (lleva a «Actividad»),
     y todas las entregas (Archivos › Entregas). El uso del plan está en el dock (compu) y en «Más» (celular) */
  function pie(p) {
    var filas = [
      App.fila({ cmp: true, marca: 'parte', titulo: 'Actividad', sub: resumenPaso((p || {}).paso), alTocar: irActividad }),
      App.fila({ cmp: true, marca: 'bandeja', titulo: 'Entregas', sub: 'Todo lo que entregaron los agentes', alTocar: function () { verEntregas(''); } })
    ];
    return App.caja(filas, 'bandeja-pie');
  }

  /* una cadena que se repite (A espera seguido a B): se ofrece pasarla a flujo; el borrador se abre en el editor y se guarda ahí */
  function pintarPatrones(caja) {
    api().get('/api/esperas/patrones').then(function (r) {
      if (!abiertoPanel() || !caja.isConnected) return;
      var ps = r.patrones || [];
      if (!ps.length) return;
      caja.appendChild(App.seccion('Se repite', App.caja(ps.map(function (x) {
        var btn = h('button.btn.chico', { type: 'button', onclick: function () {
          btn.disabled = true;
          api().post('/api/esperas/flujo', { agente: x.agente, esperaA: x.esperaA }).then(function (d) {
            btn.disabled = false;
            if (App.Flujos && App.Flujos.editor) App.Flujos.editor(null, d.borrador);
          }).catch(function (e) { App.fallo(e); btn.disabled = false; });
        } }, 'Armar un flujo');
        return App.fila({ marca: App.agente(x.agente) || 'reloj', titulo: nombre(x.agente) + ' espera seguido a ' + nombre(x.esperaA),
          sub: x.veces + ' veces en el último mes', principal: btn });
      })), { cuenta: ps.length > 1 ? String(ps.length) : null }));
    }).catch(function () { /* sin la sección */ });
  }

  var trabajandoEl = null, ultimoParte = null, ultimoPend = null, cabEl = null;
  /* quién trabaja cambia seguido (actividad.js): se repinta solo esa sección (y el número), sin volver a pedir el parte */
  if (App.on) ['actividad', 'trabajos'].forEach(function (ev) { App.on(ev, function () {
    if (!abiertoPanel() || vista !== 'pendientes' || !trabajandoEl || !trabajandoEl.parentNode || !ultimoParte) return;
    var nuevo = seccionTrabajando(ultimoParte);
    trabajandoEl.replaceWith(nuevo); trabajandoEl = nuevo;
    if (cabEl) cabEl.ponerSub(textoCuenta(cuenta(ultimoParte, ultimoPend)));
  }); });

  /* «Hoy: 3 tareas hechas · 1 con error · US$ 0,40»: la bajada de «Actividad» en el pie de la Bandeja y de Hoy */
  function resumenPaso(paso) {
    var partes = [];
    paso = paso || {};
    if (paso.ejecucionesOk) partes.push(App.plural(paso.ejecucionesOk, 'tarea hecha', 'tareas hechas'));
    if (paso.ejecucionesError) partes.push(App.plural(paso.ejecucionesError, 'con error', 'con error'));
    if (typeof paso.costo === 'number' && paso.costo > 0) partes.push('US$ ' + paso.costo.toFixed(2).replace('.', ','));
    return partes.length ? 'Hoy: ' + partes.join(' · ') : 'Qué pasó hoy';
  }

  /* «Qué pasó»: cifras grandes (entregas, tareas hechas, con error, gasto), lo que falló con su motivo y quién trabajó */
  function quePaso(p) {
    var cifras = [];
    var cifra = function (n, uno, varios, clase, alTocar) {
      if (!n) return;
      cifras.push(h((alTocar ? 'button' : 'div') + '.qp-cifra' + (clase ? '.' + clase : ''), alTocar ? { type: 'button', onclick: alTocar } : null,
        h('b', String(n)), h('span', n === 1 ? uno : varios)));
    };
    cifra(p.entregas, 'entrega nueva', 'entregas nuevas', null, function () { verEntregas(''); });
    cifra(p.ejecucionesOk, 'tarea hecha', 'tareas hechas');
    cifra(p.ejecucionesError, 'tarea con error', 'tareas con error', 'error');
    cifra(p.pasosTerminados, 'paso de flujo', 'pasos de flujo');
    cifra(p.reunionesCerradas, 'reunión cerrada', 'reuniones cerradas');
    var hayCosto = typeof p.costo === 'number' && p.costo > 0;
    if (hayCosto) cifras.push(h('div.qp-cifra.costo', h('b', 'US$ ' + p.costo.toFixed(2)), h('span', 'gastado')));
    if (!cifras.length) return null;
    var out = [h('div.qp-cifras', cifras)];

    /* lo que falló: qué tarea, de quién y por qué */
    var errs = p.errores || [];
    if (errs.length) {
      out.push(h('div.qp-sub', 'Lo que falló'), h('div.qp-errores', errs.map(function (x) {
        var ag = x.agente && App.agente(x.agente);
        var esTarea = ag && ((App.E.oficina || {}).tareas || []).some(function (t) { return t.id === x.tarea; });
        return h((esTarea ? 'button' : 'div') + '.qp-error', esTarea ? { type: 'button', title: 'Ver la tarea «' + x.nombre + '»', onclick: function () { App.Agente.verTarea(x.tarea); } } : null,
          ag ? App.retratoImg(ag, 'retrato', 48) : h('span.qp-ico', App.icono('alerta')),
          h('div.qp-txt', h('b', x.nombre), h('span', (ag ? ag.nombre + (ag.rol ? ', ' + ag.rol : '') + ' · ' : '') + x.error)),
          h('span.qp-cuando', App.hace(x.cuando)));
      })));
    }

    /* quién trabajó: lo que gastó cada uno, con una barra a escala del que más gastó */
    var gastos = Object.keys(p.costoAgentes || {}).map(function (id) { return [id, p.costoAgentes[id]]; })
      .filter(function (x) { return x[1] > 0.005; }).sort(function (a, b) { return b[1] - a[1]; });
    if (gastos.length > 1) {
      var max = gastos[0][1];
      out.push(h('div.qp-sub', 'Quién trabajó'), h('div.qp-gastos', gastos.slice(0, 6).map(function (x) {
        var ag = App.agente(x[0]);
        return h('div.qp-gasto', ag ? App.persona(ag, { cara: 'retrato', tam: 48 })
          : h('span.persona-et', h('span.qp-ico', App.icono('personas')), h('span.qp-nombre', App.humano.quien(x[0]))),
          h('span.qp-barra', h('i', { style: { width: Math.max(4, Math.round(x[1] / max * 100)) + '%' } })),
          h('span.qp-monto', 'US$ ' + x[1].toFixed(2)));
      })));
    }
    return out;
  }

  /* la lista de entregas en un estado: '' = todas (el historial, en Archivos › Entregas), 'sin_revisar' = lo que falta */
  function verEntregas(estado) {
    if (!estado) { App.Nav.ir('#/archivos/entregables'); return; }
    if (App.Entregables && App.Entregables.lista) App.Entregables.lista(estado); else App.Nav.ir('#/bandeja/revisar');
  }

  /* ---------------- panel ---------------- */
  /* sin secretaría, «Primeros pasos» ofrece contratarla (antes era una tarjeta que flotaba sobre la oficina); se puede cerrar */
  function primerosPasos(alCambiar) {
    if (App.movil || (App.secretaria && App.secretaria())) return null;
    try { if (localStorage.getItem(PRIMEROS) === 'no') return null; } catch (e) {}
    return App.seccion('Primeros pasos', App.caja(App.fila({ marca: 'chispa', titulo: 'Contratá una secretaría',
      sub: 'Le dejás audios, te arma tareas, flujos y agentes, y te avisa lo importante.',
      principal: h('button.btn.chico', { type: 'button', onclick: function () { App.Ajustes.abrir('secretaria'); } }, 'Contratar'),
      mas: [{ texto: 'No mostrar más', icono: 'cerrar', accion: function () { try { localStorage.setItem(PRIMEROS, 'no'); } catch (e) {} alCambiar(); } }] })));
  }

  /* la Bandeja: los grupos de arriba (los mismos que Hoy) y el pie; sin nada pendiente, «Todo al día» con dos botones
     para empezar algo (de la lista única de «Nuevo…», app.js) */
  function pintar(p, pend) {
    if (vista === 'actividad') { pintarActividad(p); return; }
    var der = App.dom.derecho, cuerpo = h('div.cuerpo-panel.band-cuerpo');
    var recargar = function () { cargar(false); };
    var botones = (App.accionesNuevo ? App.accionesNuevo() : []).filter(function (a) { return a.id === 'charla' || a.id === 'reunion'; }).map(function (a) {
      return h('button.btn', { type: 'button', onclick: function (ev) { a.accion(ev.currentTarget); } }, App.icono(a.icono), a.texto);
    });
    var g = grupos(p, pend, { alCambiar: recargar, botonesVacio: botones, sinMasTarde: !!App.Agenda });
    ultimoParte = p; ultimoPend = pend || {}; trabajandoEl = g.trabajando;
    cabEl = cabecera(textoCuenta(g.n));
    App.add(App.vaciar(der), cabEl, h('div.der-cuerpo', cuerpo));
    var patrones = h('div');
    /* en el celular, una vez: instalar la app o prender los avisos (push.js); va al final para no tapar lo pendiente */
    var tjPush = App.Push && App.Push.tarjeta ? App.Push.tarjeta(recargar) : null;
    /* lo que te espera a la izquierda y tu agenda a la derecha; en lo angosto, una debajo de la otra (parte.css) */
    var izq = h('div.band-izq');
    App.add(izq, primerosPasos(recargar), g.nodos, patrones, pie(p), tjPush);
    App.add(cuerpo, h('div.band-dos', izq, App.Agenda ? h('aside.band-der', App.Agenda.seccion()) : null));
    pintarPatrones(patrones);
  }

  /* «Actividad»: el informe del día. Parte narrado (o pedírselo al coordinador), qué pasó y próximas tareas */
  function pintarActividad(p) {
    var der = App.dom.derecho, cuerpo = h('div.cuerpo-panel'), pie_ = h('div.der-pie');
    var prox = p.proximas || [], narrado = p.narrado && p.narrado.texto ? p.narrado : null;
    var desde = p.desde ? App.hace(p.desde) : '';
    cabEl = null;
    App.add(App.vaciar(der), cabecera('Lo que pasó' + (desde ? (desde === 'recién' ? ' desde recién' : ' desde ' + desde) : '')), h('div.der-cuerpo', cuerpo), pie_);
    var coord = coordinador();
    if (narrado) {
      App.add(cuerpo, App.htmlSeguro(h('div.md-doc.doc-panel.lectura'), App.markdown(narrado.texto)));
    } else if (coord) {
      var btn = h('button.btn', { disabled: redactando, onclick: function () { redactar(coord, btn); } },
        redactando ? [h('span.giro'), coord.nombre + ' está redactando…'] : 'Pedile el parte a ' + coord.nombre);
      App.add(cuerpo, h('div', btn));
      if (redactando) vigilar();
    }
    var qp = p.paso && quePaso(p.paso);
    if (qp) App.add(cuerpo, App.seccion('Qué pasó', qp));
    if (prox.length) App.add(cuerpo, App.seccion('Próximas tareas', App.caja(prox.map(filaProxima))));
    if (!qp && !narrado && !prox.length) App.add(cuerpo, App.vacio('parte', 'Todavía no pasó nada', 'Cuando los agentes terminen tareas o pasos de flujos, el resumen aparece acá.'));

    /* «visto» solo corre el inicio de «Qué pasó» (y del narrado, que lo cuenta): sin eso no hay nada que marcar y el pie no va */
    if (!qp && !narrado) { pie_.remove(); return; }
    var listo = h('button.btn.primario', { onclick: function () {
      listo.disabled = true;
      api().post('/api/parte/visto').then(function () { App.aviso('Listo: el próximo resumen arranca desde acá.'); cargar(false); }).catch(function (e) { App.fallo(e); listo.disabled = false; });
    } }, 'Marcar como visto');
    App.add(pie_, App.acciones(null, listo));
  }

  function redactar(coord, btn) {
    btn.disabled = true;
    api().post('/api/parte/redactar').then(function () {
      redactando = true; intentos = 0;
      App.aviso(coord.nombre + ' se puso a redactar el parte.');
      if (App.Actividad) setTimeout(App.Actividad.ya, 300);
      cargar(false);
    }).catch(function (e) { App.fallo(e); btn.disabled = false; });
  }

  /* mientras redacta, se vuelve a pedir el parte cada 4 s (hasta 4 minutos) hasta que aparezca el narrado */
  function vigilar() {
    clearTimeout(reloj);
    if (++intentos > 60) { redactando = false; intentos = 0; return; }
    reloj = setTimeout(function () {
      if (!abiertoPanel() || !redactando) { redactando = false; intentos = 0; return; }
      api().get('/api/parte').then(function (p) {
        if (!abiertoPanel()) return;
        if (p.narrado && p.narrado.texto) { redactando = false; intentos = 0; pedido++; pintar(p); } else vigilar();
      }).catch(function () { vigilar(); });
    }, 4000);
  }

  /* volver a la app (al tocar un aviso, la app de Android trae la oficina al frente sin recargarla): Hoy se pone al día */
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && abiertoPanel()) cargar(false); });

  return { abrir: abrir, actividad: function () { abrir('actividad'); }, alCerrarPanel: cerrarPanel, abrirEspera: abrirEsperaPorId,
    recargar: function () { cargar(false); },
    /* lo mismo en la lista Hoy del dock (hoy.js): los grupos, su pie, «Trabajando ahora» en vivo y el número de lo que te espera */
    grupos: grupos, pie: pie, seccionTrabajando: seccionTrabajando, cuenta: cuenta, cuantos: cuantos, textoCuenta: textoCuenta };
})();
