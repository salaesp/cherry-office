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
    var bib = (x.choques || 0) + (x.propuesta ? 1 : 0) + (x.limpieza ? 1 : 0) + (x.documentos || 0), resp = (x.respuestas || 0) + (x.sabeDe || 0);
    return { bib: bib, resp: resp, total: bib + resp };
  }
  var redactando = false;
  var intentos = 0;
  var vista = 'pendientes'; // 'pendientes' (la Bandeja), 'actividad' (el informe del día) o 'juez' (lo que decidió el juez)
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
    vista = v === 'actividad' || v === 'juez' ? v : 'pendientes';
    App.abrirDerecho('parte');
    cargar(true);
    if (quiereActividad) { quiereActividad = false; verActividad(); }
    if (quiereJuez) { quiereJuez = false; verJuez(); }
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
  function alaBandeja() { if (vista === 'pendientes') return; vista = 'pendientes'; cargar(true); }
  /* «Lo que decidió el juez»: otra pantalla de adentro de la Bandeja, como Actividad. Abrirla da por leído el renglón azul */
  var quiereJuez = false;
  function verJuez() {
    vista = 'juez'; cargar(true); App.subvista(alaBandeja);
    api().post('/api/charlas/juez/visto').then(function () { if (App.Hoy && App.Hoy.recargar) App.Hoy.recargar(); }).catch(function () { /* queda sin leer */ });
  }
  function irJuez() {
    if (abiertoPanel()) { if (vista !== 'juez') verJuez(); return; }
    quiereJuez = true;
    App.Nav.ir('#/bandeja/hoy');
  }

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
    if (vista === 'juez') return App.cabPanel({ icono: 'regla', titulo: 'Lo que decidió el juez', sub: sub,
      volver: { texto: 'Bandeja', accion: function () { App.salirSubvista(alaBandeja); } } });
    return App.cabPanel({ icono: 'bandeja', titulo: 'Pendiente', sub: sub });
  }

  function cargar(conGiro) {
    if (!abiertoPanel()) return;
    if (vista === 'juez') { cargarJuez(conGiro); return; }
    var n = ++pedido, der = App.dom.derecho;
    /* con la copia de la última vez (App.api.copia, base.js) la Bandeja se ve al instante; se repinta solo si cambió */
    var cP = conGiro && vista === 'pendientes' ? api().copia('/api/parte') : null, cC = cP ? api().copia('/api/charlas/pendientes') : null;
    var copiaTexto = cP && cC ? JSON.stringify([cP, cC]) : null;
    if (copiaTexto) { pintar(cP, cC); App.actualizando.empezar('pendiente', api().copiaTs('/api/parte')); }
    else if (conGiro) App.add(App.vaciar(der), cabecera(''), h('div.der-cuerpo', h('div.cuerpo-panel', App.esqueleto(7, 'Trayendo lo que te espera…'))));
    var pend = api().get('/api/charlas/pendientes').catch(function () { return { tarjetas: [], acciones: [] }; });
    Promise.all([api().get('/api/parte'), pend]).then(function (r) {
      if (copiaTexto) App.actualizando.terminar('pendiente');
      if (n !== pedido || !abiertoPanel()) return;
      vigilarJuez(r[1]);
      if (copiaTexto && JSON.stringify(r) === copiaTexto) return;
      if (copiaTexto) conGiro = false;   // ya hay algo a la vista: se queda donde estabas leyendo
      /* al recargar sin giro (volviste a la app, tocaste un aviso) se queda donde estabas leyendo */
      var c = der.querySelector('.der-cuerpo'), y = conGiro || !c ? 0 : c.scrollTop;
      pintar(r[0], r[1]);
      if (y) { c = der.querySelector('.der-cuerpo'); if (c) c.scrollTop = y; }
    }).catch(function (e) {
      if (copiaTexto) App.actualizando.terminar('pendiente');
      if (n !== pedido || !abiertoPanel()) return;
      App.add(App.vaciar(der), cabecera(''), h('div.der-cuerpo', h('div.cuerpo-panel', App.avisoCaja('error', e.message))));
    });
  }

  /* ---------------- lo mismo en la Bandeja y en la lista Hoy del dock (hoy.js) ----------------
     Las dos muestran lo mismo con la misma pieza: arriba «Te piden permiso» (las tarjetas de permisos.js, con sus botones:
     se responden ahí mismo) y después UNA sola lista, sin secciones, donde cada cosa es un renglón dicho como frase
     («Marcos te pregunta: …», «Clara te dejó «Lo de hoy»»), con la cara chica de quien la hizo y hace cuánto (renglon):
       - primero lo que te espera, con puntito rojo: preguntas, propuestas, cambios en la oficina, «Para la memoria», los
         flujos que te tocan, avisos que piden algo y las entregas que esperan tu decisión (claseEntrega);
       - después lo que es para leer, con puntito azul: las demás entregas (se dan por leídas al abrirlas) y los avisos de
         de novedades de una charla;
       - al final, en gris, lo que está trabajando (seccionTrabajando, que se repinta sola).
     Sin botones: tocar el renglón lo abre donde se resuelve. Las respuestas de charla («te respondió») no van: son «sin
     leer» en Equipo (avisos.js, app.js). Las entregas de charla tampoco: se ven en su charla y quedan revisadas al leerla
     (backend rutas-chat.ts). Sin nada pendiente: «Todo al día».
     Y UN número de lo que te espera (lo rojo), en la cabecera de la Bandeja, en la píldora de Hoy, en el dock y en la
     pestaña del celular; lo para leer no cuenta. cuenta() lo da con el parte; cuantos(), con /api/actividad, para quien no
     tiene el parte a mano (el dock, ⌘K, la insignia de la app). El cartel de la oficina dice «N para revisar»: cuenta todas
     las entregas sin revisar. */
  function perms() { return App.Permisos && App.Permisos.pendientes ? App.Permisos.pendientes() : []; }
  function nombre(id) { var a = id && App.agente(id); return a ? a.nombre : App.humano.quien(id || 'persona'); }
  function aCharla(agente, sid) {
    /* con Hablar en hilos, cada cosa lleva a su hilo (al costado en la compu, a pantalla completa en el celu) */
    if (agente && sid && App.Agente.hilosPrendidos && App.Agente.hilosPrendidos() && App.agente(agente)) App.Nav.irVolviendo('#/hablar/hilo/' + encodeURIComponent(agente) + '/' + encodeURIComponent(sid), 'Pendiente', location.hash || '#/bandeja/hoy');
    else if (agente && sid) App.Agente.abrirSesion(agente, sid);
    else if (agente && App.agente(agente)) App.Agente.abrir(agente, 'chat');
  }
  /* los avisos que no piden nada: la respuesta va como «sin leer» en Equipo; las novedades de una charla, para leer */
  var AVISO_NO_VA = { respuesta: true }, AVISO_LEER = { charla: true };
  function avisoPide(a) { return !AVISO_NO_VA[a.tipo] && !AVISO_LEER[a.tipo]; }
  /* qué es una entrega sin revisar (la misma regla que backend entregas.ts EntregaClase): 'piden' (espera tu decisión),
     'leer' o 'charla' (se ve en su charla, no acá) */
  function claseEntrega(e) {
    if (e.origen === 'chat') return 'charla';
    if (e.origen === 'propuesta' || e.origen === 'flujo' || e.origen === 'encargo') return 'piden';
    if (e.origen === 'secretaria' && /^Urgente:/.test(e.titulo || '')) return 'piden';
    return 'leer';
  }
  function cuenta(p, pend) {
    p = p || {}; pend = sinPospuestas(pend);
    var sf = sinFlujos(p, pend), conAccion = {};
    (pend.acciones || []).forEach(function (a) { if (a.entrega) conAccion[a.entrega] = true; });
    var memoria = (pend.deAfuera || []).length + (pend.paraCompartir || []).length + (pend.deCharlas || []).length + revisar(pend).total ? 1 : 0;
    var entregas = sf.entregas.filter(function (e) { return !conAccion[e.id] && claseEntrega(e) === 'piden'; }).length;
    return perms().length + sf.tarjetas.length + (pend.acciones || []).length + (pend.cambios || []).length + memoria
      + sf.avisos.filter(avisoPide).length + sf.esperan.length + entregas;
  }
  function cuantos() {
    var E = App.Entregables || {}, avs = App.Avisos && App.Avisos.lista ? App.Avisos.lista() : [];
    return Math.max(0, (E.piden ? E.piden() : 0) + (E.teEsperan ? E.teEsperan() : 0) + avs.filter(avisoPide).length + perms().length - (E.dobles ? E.dobles() : 0));
  }
  /* lo para leer, con /api/actividad: el puntito azul del dock cuando no hay nada en rojo */
  function paraLeer() {
    var E = App.Entregables || {}, avs = App.Avisos && App.Avisos.lista ? App.Avisos.lista() : [];
    return (E.paraLeer ? E.paraLeer() : 0) + avs.filter(function (a) { return AVISO_LEER[a.tipo]; }).length;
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
  /* lo que acabás de contestar en el detalle (bandeja-detalle.js) sale de la lista en el momento, sin esperar a que el
     backend lo dé por respondido (lo hace cuando el mensaje llega a la charla); un minuto alcanza de sobra */
  var contestadas = {};
  function contestada(clave) { var c = contestadas[clave]; if (c && Date.now() - c > 60000) { delete contestadas[clave]; return false; } return !!c; }
  function corridaDeEntrega(e) { var m = /^flujo:(\d+):/.exec(String((e && e.ref) || '')); return m ? m[1] : null; }
  /* «Ahora no» (agente.js): lo pospuesto no espera hasta mañana: sale de la lista y de la cuenta, y va en «Para mañana» */
  function sinPospuestas(pend) {
    pend = pend || {};
    if (!(pend.tarjetas || []).some(pos) && !(pend.acciones || []).some(pos)) return pend;
    return Object.assign({}, pend, { tarjetas: (pend.tarjetas || []).filter(noPos), acciones: (pend.acciones || []).filter(noPos),
      pospuestas: (pend.tarjetas || []).filter(pos).map(function (t) { return { t: t }; }).concat((pend.acciones || []).filter(pos).map(function (a) { return { a: a }; })) });
  }
  function pos(x) { return !!x.pospuesta; }
  function noPos(x) { return !x.pospuesta; }
  function soloEspera() { var c = App.E && App.E.oficina && App.E.oficina.secretaria; return !!(c && c.soloEspera); }
  function sinFlujos(p, pend) {
    var ab = flujosAbiertos(p), sids = charlasDeFlujos(p);
    return {
      abiertos: ab,
      esperan: ((p || {}).flujos || []).filter(function (f) { return FLUJO_TE_ESPERA[f.estado]; }),
      tarjetas: ((pend || {}).tarjetas || []).filter(function (t) { return !(t.tipo === 'flujo' && t.corrida != null && ab[String(t.corrida)]) && !contestada('t' + t.id); }),
      avisos: ((p || {}).teNecesita || []).filter(function (a) { return !(a.tipo === 'flujo' && ab[String(a.ref)]) && !(a.tipo === 'respuesta' && sids[String(a.ref)]); }),
      entregas: (((p || {}).paraRevisar || {}).entregas || []).filter(function (e) { var c = corridaDeEntrega(e); return !(c && ab[c]); })
    };
  }
  /* ---------------- el renglón ----------------
     op: {punto: 'espera' (rojo) | 'leer' (azul) | '' (gris, sin puntito), marca: un agente o el nombre de un ícono,
     frase: lo que dice (texto y nodos; el nombre de quien lo hizo en negrita con b()), cuando: fecha (se muestra «1 h»)
     o cuandoTxt, title, alTocar}. Una sola línea: lo que no entra se corta con «…» y se lee entero al pasar el mouse. */
  function b(t) { return h('b', t); }
  function corto(fecha) { var t = App.hace(fecha); return t.replace(/^hace /, ''); }
  function textoDe(frase) { return [].concat(frase).map(function (x) { return x && x.nodeType ? x.textContent : x == null ? '' : String(x); }).join(''); }
  function renglon(op) {
    var m = op.marca, marca = m && typeof m === 'object' && !m.nodeType ? App.retratoImg(m, 'rg-cara', 48) : h('span.rg-cara.ico', App.icono(m || 'chispa'));
    /* con `cx` (la Bandeja y Hoy), lo que se puede resolver sin salir (op.item) no navega: se elige y se abre su detalle */
    var it = op.item && op.cx && op.cx.elegir ? op.item : null;
    var abrir = it ? function () { op.cx.elegir(it); } : op.alTocar || null;
    if (it) op.cx.items.push(it);
    return h('div.rg' + (op.punto ? '.' + op.punto : '') + (abrir ? '.tocable' : ''), {
      'data-clave': it ? it.clave : null,
      onclick: abrir, role: abrir ? 'button' : null, tabindex: abrir ? '0' : null, title: op.title || textoDe(op.frase),
      onkeydown: abrir ? function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrir(); } } : null
    }, h('i.rg-punto', { 'aria-hidden': 'true' }), marca, h('div.rg-frase', op.frase),
      op.cuandoTxt || op.cuando ? h('span.rg-cuando', op.cuandoTxt || corto(op.cuando)) : null);
  }
  /* el título de un aviso con el nombre en negrita («Marcos no pudo responder») */
  function fraseAviso(a) {
    var t = App.Avisos && App.Avisos.titulo ? App.Avisos.titulo(a) : a.texto, ag = a.agente && App.agente(a.agente);
    return ag && t.indexOf(ag.nombre) === 0 ? [b(ag.nombre), t.slice(ag.nombre.length)] : [t];
  }
  var JUEZ_MIRA = 'el juez lo está mirando';
  /* lo que te espera, en orden: preguntas y propuestas de las charlas, acciones, cambios en la oficina, «Para la memoria»,
     los flujos que te tocan y los avisos que piden algo */
  /* por qué lo propone, en una línea: lo que ya comprobó, o de dónde salió («Mamá por WhatsApp: «…»») */
  function porQueSugiere(a) {
    if (a.nota) return a.nota;
    var o = a.origen; if (typeof o === 'string') { try { o = JSON.parse(o); } catch (e) { o = null; } }
    if (!o || !(o.de || o.cita)) return '';
    return [o.de, o.por ? 'por ' + o.por : ''].filter(Boolean).join(' ') + (o.cita ? (o.de ? ': ' : '') + '«' + o.cita + '»' : '');
  }
  /* `sug`: si viene, las acciones que propone la secretaría van ahí (el bloque «<Secretaría> sugiere»), con su porqué */
  function filasEsperan(p, pend, alCambiar, cx, sug) {
    var out = [], sf = sinFlujos(p, pend), sec = App.secretaria && App.secretaria();
    sf.tarjetas.forEach(function (t) {
      var ag = App.agente(t.agente), quien = b(nombre(t.agente)), frase;
      if (t.tipo === 'pregunta') frase = [quien, ' te pregunta: ', t.texto];
      else if (t.tipo === 'flujo') frase = [quien, ' te propone un flujo: ', t.nombre || t.texto];
      else if (t.tipo === 'proyecto') {
        var pr = t.proyectoTitulo || t.nombre;
        frase = t.modo === 'crear' ? [quien, ' te propone un proyecto: ', t.nombre] : t.modo === 'hitos' ? [quien, ' te propone hitos para «' + pr + '»'] : [quien, ' te propone sumar la charla a «' + pr + '»'];
      } else frase = [quien, ' te propone pasárselo a ', b(nombre(t.para)), t.texto ? ': ' + t.texto : ''];
      out.push(renglon({ punto: 'espera', marca: ag || 'chispa', frase: frase, cuando: t.juezMira ? null : t.creado, cuandoTxt: t.juezMira ? JUEZ_MIRA : null,
        cx: cx, item: { clave: 't' + t.id, tipo: 'tarjeta', espera: true, t: t }, alTocar: function () { aCharla(t.agente, t.session); } }));
    });
    (pend.acciones || []).forEach(function (a) {
      var pq = sug && sec && a.agente === sec.id ? porQueSugiere(a) : '';
      if (pq) {
        sug.push(renglon({ punto: 'espera', marca: 'chispa', frase: [h('b', a.resumen || 'Una acción'), h('small.rg-porque', pq)], title: (a.resumen || '') + ' — ' + pq,
          cuando: a.juezMira ? null : a.creada, cuandoTxt: a.juezMira ? JUEZ_MIRA : null, cx: cx, item: { clave: 'a' + a.id, tipo: 'accion', espera: true, a: a },
          alTocar: function () { if (a.entrega) App.Entregables.abrir(a.entrega); else aCharla(a.agente, a.sid); } }));
        return;
      }
      out.push(renglon({ punto: 'espera', marca: App.agente(a.agente) || 'chispa', frase: [b(nombre(a.agente)), ' te propone: ', a.resumen || 'una acción'],
        cuando: a.juezMira ? null : a.creada, cuandoTxt: a.juezMira ? JUEZ_MIRA : null, cx: cx, item: { clave: 'a' + a.id, tipo: 'accion', espera: true, a: a },
        alTocar: function () { if (a.entrega) App.Entregables.abrir(a.entrega); else aCharla(a.agente, a.sid); } }));
    });
    /* cambios en la oficina que propuso la secretaría (uno por charla): se aprueban en su charla */
    (pend.cambios || []).forEach(function (g) {
      var ts = g.tarjetas || [], vivas = ts.filter(function (t) { return t.estado !== 'descartada'; }).length || ts.length, t0 = ts[0] || {};
      out.push(renglon({ punto: 'espera', marca: App.agente(g.agente) || 'chispa', frase: [b(nombre(g.agente)), ' te propone ', App.plural(vivas, 'cambio', 'cambios'), ' en la oficina'],
        cuando: t0.creado || t0.creada, cx: cx, item: { clave: 'c' + g.session, tipo: 'cambios', espera: true, g: g }, alTocar: function () { aCharla(g.agente, g.session); } }));
    });
    /* «Para la memoria»: lo que se propone recordar de las charlas (aprendizajes-charla.ts), lo que anotaron los Claude de
       afuera (memoria-externa.ts), lo que la secretaría sugiere compartir (secretaria-memoria.ts) y lo que espera del
       bibliotecario, en UN renglón; abre la hoja para leerlo y decidir (para-la-memoria.js) */
    var afuera = (pend.deAfuera || []).length, sugs = (pend.paraCompartir || []).length, dc = pend.deCharlas || [], charlas = dc.filter(function (x) { return x.origen !== 'secretaria'; }).length;
    sugs += dc.length - charlas;
    var rv = revisar(pend), total = charlas + sugs + afuera + rv.total;
    if (total) {
      var partes = [charlas ? charlas + ' de las charlas' : null, sugs ? sugs + ' de la secretaría' : null, afuera ? afuera + ' de afuera' : null,
        rv.bib ? rv.bib + ' del bibliotecario' : null, rv.resp ? App.plural(rv.resp, 'respuesta', 'respuestas') : null].filter(Boolean);
      out.push(renglon({ punto: 'espera', marca: 'libro', frase: ['Hay ', b(App.plural(total, 'cosa', 'cosas')), ' para la memoria'],
        title: partes.join(' · ') + ': leelo antes de aprobarlo', alTocar: function () { if (App.ParaLaMemoria) App.ParaLaMemoria.abrir(alCambiar); } }));
    }
    /* los flujos que te esperan: un renglón cada uno, con la cara de quien lo arrancó; abre la corrida */
    var avisoDe = {}, tarjetaDe = {};
    (p.teNecesita || []).forEach(function (a) { if (a.tipo === 'flujo') avisoDe[String(a.ref)] = a; });
    (pend.tarjetas || []).forEach(function (t) { if (t.tipo === 'flujo' && t.corrida != null) tarjetaDe[String(t.corrida)] = t; });
    sf.esperan.forEach(function (f) {
      var a = avisoDe[String(f.corrida)], paso = f.pasoNombre || 'paso ' + (f.paso + 1);
      out.push(renglon({ punto: 'espera', marca: App.agente(f.arranco) || App.agente(f.quien) || 'flujo',
        frase: [b(f.nombre || f.flujoNombre), f.estado === 'esperando_aprobacion' ? ': para aprobar «' + paso + '»' : ': te toca «' + paso + '»'],
        cuando: f.desde, cuandoTxt: f.dias > 1 ? diasTxt(f.dias) : null,
        cx: cx, item: { clave: 'f' + f.corrida, tipo: 'flujo', espera: true, f: f, t: tarjetaDe[String(f.corrida)] || null },
        alTocar: function () { if (a) abrirAviso(a); else if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(f.corrida); } }));
    });
    sf.avisos.filter(avisoPide).forEach(function (a) {
      out.push(renglon({ punto: 'espera', marca: App.agente(a.agente) || (a.tipo === 'flujo' ? 'flujo' : 'campana'), frase: fraseAviso(a), title: a.texto,
        cuando: a.creado, alTocar: function () { abrirAviso(a); } }));
    });
    return out;
  }
  /* lo que el juez dejó pasar y todavía no miraste (`juez` de /api/charlas/pendientes): UN renglón para leer, en azul, que
     dice qué fue; abre «Lo que decidió el juez» y con eso se da por leído. Lo que el juez frenó va arriba, en rojo, como
     cualquier propuesta. */
  function cortoJuez(t) { return String(t || '').split(':')[0].trim(); }
  function filaJuez(pend) {
    var j = (pend || {}).juez;
    if (!j || !j.sinLeer) return null;
    var ts = (j.titulos || []).map(cortoJuez).filter(Boolean), mas = j.sinLeer - ts.length;
    var que = j.sinLeer === 1 ? ': ' + (ts[0] || 'una cosa') : ' ' + j.sinLeer + ': ' + ts.join(', ') + (mas > 0 ? ' y ' + mas + ' más' : '');
    return renglon({ punto: 'leer', marca: 'regla', frase: [b('El juez'), ' dejó pasar' + que], cuando: j.cuando,
      title: 'Lo hizo sin preguntarte. Tocá para verlo y, si algo no estaba bien, deshacerlo.', alTocar: irJuez });
  }
  function abrirAviso(a) {
    /* App.Avisos.abrir ya manda los de flujo a App.Flujos.verCorrida y los marca vistos sin desincronizar el banner */
    if (App.Avisos) App.Avisos.abrir(a.id);
    else if (a.tipo === 'flujo' && App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(a.ref);
  }

  /* las entregas sin revisar (menos las de charla y las que ya están como acción): las que esperan tu decisión en rojo y
     las demás para leer, en azul; abrir una para leer la da por leída (sin «Listo»). Si hay más de las que trae el parte,
     un renglón al final lleva a todas. Devuelve {espera: [...], leer: [...]} */
  function frasesEntrega(e) {
    var quien = e.agente ? b(nombre(e.agente)) : null, tit = e.titulo || 'Entrega', n = (e.archivos || []).length;
    var c = claseEntrega(e);
    if (c === 'piden') {
      if (e.origen === 'propuesta') return [quien || 'Te proponen', ' te propone: ', tit];
      if (e.origen === 'flujo') return [quien || 'Un flujo', ' te entregó un paso: ', tit];
      if (e.origen === 'encargo') return [quien || 'Un agente', ' hizo un encargo de la reunión: ', tit];
      return [quien || 'La secretaría', ' te avisa: ', tit.replace(/^Urgente:\s*/, '')];
    }
    if (e.origen === 'reunion' && /^Acta: /.test(tit)) return ['Quedó el acta de «' + tit.slice(6) + '»'];
    if (e.origen === 'persona' && !e.agente) return ['Lo que hiciste: ', tit];
    if (!quien) return [tit];
    return n > 1 ? [quien, ' te mandó ' + n + ' archivos: ', tit] : [quien, ' te dejó «' + tit + '»'];
  }
  function abrirParaLeer(e, alCambiar) {
    App.api.post('/api/entregas/' + e.id + '/revisada').then(function () {
      if (App.Actividad) App.Actividad.ya();
      if (alCambiar) alCambiar();
    }).catch(function () { /* se ve igual; queda sin revisar */ });
    App.Entregables.abrir(e.id);
  }
  function filasEntregas(p, pend, alCambiar, cx) {
    var rev = p.paraRevisar || { total: 0, entregas: [] }, conAccion = {}, sf = sinFlujos(p, pend), out = { espera: [], leer: [] };
    (pend.acciones || []).forEach(function (a) { if (a.entrega) conAccion[a.entrega] = true; });
    sf.entregas.forEach(function (e) {
      var c = claseEntrega(e);
      if (conAccion[e.id] || c === 'charla') return;
      var marca = (e.agente && App.agente(e.agente)) || (e.origen === 'reunion' ? 'reunion' : 'bandeja');
      if (c === 'piden') out.espera.push(renglon({ punto: 'espera', marca: marca, frase: frasesEntrega(e), cuando: e.creada, cx: cx, item: { clave: 'e' + e.id, tipo: 'entrega', espera: true, e: e },
        alTocar: function () { App.Entregables.abrir(e.id); } }));
      else out.leer.push(renglon({ punto: 'leer', marca: marca, frase: frasesEntrega(e), cuando: e.creada, cx: cx, item: { clave: 'e' + e.id, tipo: 'entrega', espera: false, e: e },
        alTocar: function () { abrirParaLeer(e, alCambiar); } }));
    });
    var leer = typeof rev.paraLeer === 'number' ? rev.paraLeer : 0, mas = leer - out.leer.length;
    if (mas > 0) out.leer.push(renglon({ marca: 'bandeja', frase: ['Y ' + App.plural(mas, 'entrega más', 'entregas más') + ' para leer'], alTocar: function () { verEntregas('sin_revisar'); } }));
    /* los avisos de novedades de una charla: para leer */
    (p.teNecesita || []).filter(function (a) { return AVISO_LEER[a.tipo]; }).forEach(function (a) {
      out.leer.push(renglon({ punto: 'leer', marca: App.agente(a.agente) || 'campana', frase: fraseAviso(a), title: a.texto, cuando: a.creado, alTocar: function () { abrirAviso(a); } }));
    });
    return out;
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

  /* Lo que está trabajando, al final de la lista y en gris (sin puntito): la reunión, quién está trabajando (en vivo, con
     App.E.actividad), los trabajos de fondo y lo que está en marcha o frenado: flujos en curso, esperas entre agentes y
     bloqueos. Un renglón cada uno, dicho como frase. */
  function filasTrabajando(p, cx) {
    var out = [], r = App.E.reunion, act = App.E.actividad || {}, ps = perms(), D = App.BandejaDetalle;
    /* a quien le contestaste recién se lo ve enseguida, aunque todavía no figure trabajando */
    var ids = Object.keys(act);
    if (D) D.reciencitos().forEach(function (id) { if (ids.indexOf(id) < 0 && App.agente(id)) ids.push(id); });
    if (r && (r.estado === 'en_curso' || r.estado === 'esperando')) {
      out.push(renglon({ marca: 'reunion', frase: ['Reunión ', b('«' + (r.titulo || r.tema || 'Reunión') + '»'), r.estado === 'en_curso' ? ' en curso' : ' esperándote'],
        title: (r.agentes || []).map(nombre).join(', '), alTocar: function () { App.Reunion.ver(r.id); } }));
    }
    /* el agente que corre un paso de un flujo (su tarea es «‹corrida› · ‹paso›», motor-flujos.ts) no va en renglón propio:
       se dice en el del flujo, que abre la corrida (y desde ahí, «Ver la conversación») */
    var enFlujo = {};
    (p.flujos || []).forEach(function (f) {
      var t = act[f.quien], nom = f.nombre || f.flujoNombre || '';
      if (t && !FLUJO_TE_ESPERA[f.estado] && f.estado !== 'trabada' && nom && String(t.tarea || '').indexOf(nom) === 0) enFlujo[f.quien] = f.corrida;
    });
    ids.forEach(function (id) {
      if (r && r.estado === 'en_curso' && (r.agentes || []).indexOf(id) >= 0) return;   // ya está en el de la reunión
      if (enFlujo[id] !== undefined) return;   // ya está en el de su flujo
      var t = act[id] || {}, frenado = ps.some(function (x) { return x.agente === id; });
      /* el renglón sigue vivo después de contestarle: unos segundos tu respuesta, después en qué está (con el puntito
         verde latiendo); cuando vuelve a necesitarte, sube en rojo */
      var rec = D ? D.reciente(id) : null;
      var frase = frenado ? [b(nombre(id)), ' te pide permiso'] : rec && rec.fresco ? [b(nombre(id)), ' · le contestaste: «' + rec.texto + '»']
        : [b(nombre(id)), t.tarea ? ' está trabajando: ' + t.tarea : ' está trabajando…'];
      /* con conversación (una tarea, un encargo, una charla): se abre esa, en vivo; si no, la del agente */
      out.push(renglon({ punto: frenado ? '' : 'vivo', marca: App.agente(id) || 'personas', frase: frase,
        cx: cx, item: rec && !frenado ? { clave: 'w' + id, tipo: 'trabaja', espera: false, agente: id, tarea: t.tarea || '', sid: t.sid || rec.sid || null } : null,
        alTocar: function () { if (t.sid) App.Agente.abrirSesion(id, t.sid); else App.Agente.abrir(id); } }));
    });
    /* los trabajos de fondo que no son de un agente (trabajos.js): traer anteriores, una mudanza, subir archivos… */
    if (App.Trabajos) App.Trabajos.activos().forEach(function (t) {
      var pct = typeof t.pct === 'number' ? Math.round(t.pct * 100) + ' %' : null;
      out.push(renglon({ marca: 'reloj', frase: [b(t.titulo), t.sub ? ': ' + t.sub : ''], cuandoTxt: t.estado === 'pausa' ? 'en pausa' : pct,
        alTocar: App.Trabajos.puedeAbrir && App.Trabajos.puedeAbrir(t) ? function () { App.Trabajos.abrir(t); } : null }));
    });
    var esperas = p.esperas || [], porId = {};
    esperas.forEach(function (x) { porId[String(x.id)] = x; });
    (p.flujos || []).forEach(function (f) {
      if (FLUJO_TE_ESPERA[f.estado]) return;   // va arriba, en rojo
      var suyo = enFlujo[f.quien] === f.corrida, paso = f.pasoNombre ? '«' + f.pasoNombre + '»' : 'el paso ' + (f.paso + 1);
      var frase = f.estado === 'trabada' ? [b(f.nombre || f.flujoNombre), ' se trabó en ', paso]
        : suyo ? [b(f.nombre || f.flujoNombre), ': ', nombre(f.quien), ' está en ', paso] : [b(f.nombre || f.flujoNombre), ' va por ', paso];
      out.push(renglon({ punto: f.estado === 'trabada' ? 'espera' : '', marca: (suyo ? App.agente(f.quien) : App.agente(f.arranco) || App.agente(f.quien)) || 'flujo', frase: frase,
        cuandoTxt: f.dias > 1 ? diasTxt(f.dias) : null, alTocar: function () { if (App.Flujos && App.Flujos.verCorrida) App.Flujos.verCorrida(f.corrida); } }));
    });
    esperas.forEach(function (x) {
      var est = x.estado === 'lista' ? 'ya llegó, falta relanzar' : x.estado === 'relanzada' ? 'haciendo la versión completa' : null;
      out.push(renglon({ marca: App.agente(x.agente) || 'reloj', frase: [b(x.agenteNombre || nombre(x.agente)), ' espera a ', b(x.esperaANombre || nombre(x.esperaA)), x.que ? ': ' + x.que : ''],
        cuandoTxt: est || (x.vencida ? 'vencida' : null), cuando: est || x.vencida ? null : x.creada, alTocar: function () { abrirEspera(x); } }));
    });
    var abiertos = flujosAbiertos(p);
    (p.bloqueos || []).forEach(function (bl) {
      if (bl.tipo === 'corrida' && abiertos[String(bl.ref)]) return;   // ya está en el de su flujo
      if (bl.tipo === 'asuntos') return;   // asuntos quietos: casi siempre esperan a otro, no hay nada que hacer (el coordinador igual los ve)
      /* un hito vencido ya está en la agenda («De antes», con su círculo para cerrarlo): no va dos veces */
      if (bl.tipo === 'proyecto' && App.Agenda && /^Hito «/.test(bl.motivo || '')) return;
      var proy = bl.tipo === 'proyecto' || bl.tipo === 'proyectos';
      out.push(renglon({ marca: bl.tipo === 'corrida' ? 'flujo' : bl.tipo === 'espera' ? 'reloj' : proy ? 'bandera' : 'alerta',
        frase: proy ? [b(bl.titulo), bl.motivo ? ': ' + bl.motivo : ''] : [bl.texto], title: bl.texto,
        cuandoTxt: !proy && typeof bl.dias === 'number' ? 'frenado ' + diasTxt(bl.dias) : null, alTocar: abreBloqueo(bl, porId) }));
    });
    return out;
  }
  function seccionTrabajando(p, cx) {
    var filas = filasTrabajando(p || {}, cx);
    return filas.length ? h('div.rg-lista.rg-trab', filas) : h('div.oculto');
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
    op = op || {}; p = p || {}; pend = sinPospuestas(pend);
    var n = cuenta(p, pend), out = [], ps = perms();
    if (ps.length && App.Permisos && App.Permisos.tarjeta) {
      var vis = op.unPermiso ? ps.slice(0, 1) : ps;
      out.push(App.seccion('Te piden permiso', h('div.permisos-lista.en-hoy', vis.map(App.Permisos.tarjeta)), { cuenta: String(ps.length),
        accion: ps.length > vis.length ? h('button.enlace', { type: 'button', onclick: function () { App.Nav.ir('#/bandeja/hoy'); } }, 'Ver todos') : null }));
    }
    /* op.alElegir(item): lo que se resuelve sin salir se elige en vez de navegar (la Bandeja abre su detalle; Hoy la abre ahí) */
    var cx = op.alElegir ? { elegir: op.alElegir, items: [] } : null;
    var sug = [], esperan = filasEsperan(p, pend, op.alCambiar, cx, sug);
    var ent = filasEntregas(p, pend, op.alCambiar, cx);
    /* Pendiente solo con lo que espera (Ajustes › Secretaría, paso 5): lo que es solo para leer queda en su hilo de Hablar */
    var solo = soloEspera(), fj = solo ? null : filaJuez(pend), filas = esperan.concat(ent.espera, solo ? [] : ent.leer, fj ? [fj] : []);
    if (filas.length) out.push(h('div.rg-lista', filas));
    if (solo && (ent.leer.length || filaJuez(pend))) out.push(h('p.pend-nota', 'Lo que es solo para leer (un reporte, una respuesta) está en ',
      h('button.enlace', { type: 'button', onclick: function () { App.Nav.ir('#/hablar'); } }, 'Hablar'), ', en su hilo.'));
    /* lo que dejaste para mañana con «Ahora no»: en gris, tocarlo lo abre igual */
    var mna = (pend.pospuestas || []).map(function (x) {
      var o = x.t || x.a, quien = b(nombre(o.agente));
      return renglon({ marca: App.agente(o.agente) || 'reloj', frase: x.t ? [quien, x.t.tipo === 'pregunta' ? ' te pregunta: ' : ' te propone: ', x.t.texto || x.t.nombre || ''] : [quien, ' te propone: ', x.a.resumen || 'una acción'],
        cuandoTxt: 'mañana', alTocar: function () { aCharla(o.agente, x.t ? x.t.session : x.a.sid); } });
    });
    if (mna.length) out.push(App.seccion('Para mañana', h('div.rg-lista.rg-manana', mna), { cuenta: String(mna.length) }));
    /* lo que la secretaría propone hacer por su cuenta, aparte y con el porqué (bocetos: Sugerencias) */
    var sec = App.secretaria && App.secretaria();
    if (sug.length) out.push(App.seccion((sec ? sec.nombre : 'La secretaría') + ' sugiere', h('div.rg-lista.rg-sugiere', sug), { cuenta: String(sug.length) }));
    var cxT = cx ? { elegir: cx.elegir, items: [] } : null;
    var tr = seccionTrabajando(p, cxT);
    /* sin nada que te espere: en Pendiente, una línea chica (lienzo, «Pendiente, rehecho»); en el resto, el «Todo al día» */
    if (!n && !filas.length && op.nadaChico !== undefined) { if (op.nadaChico) out.push(h('div.pend-nada', App.icono('ok'), 'Nada te espera')); }
    else if (!n && !filas.length) out.push(App.vacio('ok', 'Todo al día', 'Cuando un agente te entregue algo, te pregunte o te pida permiso, aparece acá.', op.botonesVacio || null));
    out.push(tr);
    var prox = op.sinMasTarde ? [] : (p.proximas || []).slice(0, op.max || 5);
    if (prox.length) out.push(App.seccion('Más tarde', App.caja(prox.map(filaProxima))));
    return { nodos: out, n: n, trabajando: tr, items: cx ? cx.items : [], itemsTrabajando: cxT ? cxT.items : [] };
  }
  /* el pie: filas compactas y tocables (antes eran enlaces subrayados sueltos): el informe del día (lleva a «Actividad»),
     y todas las entregas (Archivos › Entregas). El uso del plan está en el dock (compu) y en «Más» (celular) */
  function pie(p) {
    var filas = [
      App.fila({ cmp: true, marca: 'parte', titulo: 'Actividad', sub: resumenPaso((p || {}).paso), alTocar: irActividad })
    ];   // las entregas ya no van acá: son «Hecho», en la barra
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
    repintarTrabajando();
    if (cabEl) { var nc = cuenta(ultimoParte, ultimoPend); cabEl.ponerSub(nc ? textoCuenta(nc) : null); }
    /* alguien dejó de trabajar: puede haber dejado algo (una pregunta nueva, una entrega); la lista se pone al día */
    if (ev === 'actividad') {
      var ahora = Object.keys(App.E.actividad || {}), termino = trabajaban.some(function (id) { return ahora.indexOf(id) < 0; });
      trabajaban = ahora;
      if (termino) { clearTimeout(relojTermino); relojTermino = setTimeout(function () { if (abiertoPanel() && vista === 'pendientes') cargar(false); }, 700); }
    }
  }); });
  var trabajaban = [], relojTermino = null;
  function repintarTrabajando() {
    if (!abiertoPanel() || vista !== 'pendientes' || !trabajandoEl || !trabajandoEl.parentNode || !ultimoParte) return;
    var cxT = { elegir: elegir, items: [] }, nuevo = seccionTrabajando(ultimoParte, cxT);
    trabajandoEl.replaceWith(nuevo); trabajandoEl = nuevo;
    itemsTrab = cxT.items;
    marcarElegida();
    /* el detalle de quien trabaja sigue al día (en qué está); si dejó de trabajar, se va con la próxima carga */
    var it = elegida && elegida.charAt(0) === 'w' ? porClave(elegida) : null;
    if (it && ancho && cajaDet && cajaDet.isConnected) ponerDetalle(cajaDet, it);
  }
  if (App.BandejaDetalle) App.BandejaDetalle.alCambiar(repintarTrabajando);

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
    if (!estado) { App.Nav.ir('#/hecho'); return; }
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

  /* Pendiente (lienzo, «Pendiente, rehecho»): arriba las pestañas «Hoy | Todo» para la pantalla entera; lo que te espera
     (o «Nada te espera», chico) y tu agenda. En «Todo», al final, una línea con cómo le fue hoy a la oficina (Actividad) */
  var pestanaPend = 'hoy';
  function verPestana(v) { if (v === pestanaPend) return; pestanaPend = v; if (ultimoParte) pintar(ultimoParte, ultimoPend); }
  function lineaActividad(p) {
    var r = resumenPaso((p || {}).paso).replace(/^Hoy: /, '');
    return h('button.pend-actividad', { type: 'button', onclick: irActividad },
      h('span', r === 'Qué pasó hoy' ? 'Lo que hizo hoy la oficina' : 'La oficina hoy: ' + r), App.icono('derecha'));
  }
  function pintar(p, pend) {
    if (vista === 'actividad') { pintarActividad(p); return; }
    var der = App.dom.derecho, cuerpo = h('div.cuerpo-panel.band-cuerpo');
    var recargar = function () { cargar(false); };
    var todo = pestanaPend === 'todo';
    var g = grupos(p, pend, { alCambiar: recargar, nadaChico: !todo, sinMasTarde: !!App.Agenda, alElegir: elegir });
    ultimoParte = p; ultimoPend = pend || {}; trabajandoEl = g.trabajando;
    itemsLista = g.items; itemsTrab = g.itemsTrabajando;
    trabajaban = Object.keys(App.E.actividad || {});
    cabEl = cabecera(g.n ? textoCuenta(g.n) : null);
    ancho = der.getBoundingClientRect().width >= ANCHO_DET && !App.movil;
    var it = acomodar();
    var conDet = ancho && !!it, yIzq = 0, vieja = der.querySelector('.band-izq');
    if (vieja) yIzq = vieja.scrollTop;
    /* el detalle que sigue (la misma caja) conserva hasta dónde leíste y dónde estabas escribiendo */
    var guardado = det && det.el.isConnected && !det.enHoja ? { foco: det.el.contains(document.activeElement) ? document.activeElement : null,
      ys: [].map.call(det.el.querySelectorAll('.det-cuerpo, .der-cuerpo'), function (x) { return [x, x.scrollTop]; }) } : null;
    App.add(App.vaciar(der), cabEl, h('div.der-cuerpo' + (conDet ? '.band-fijo' : ''), cuerpo));
    vigilarAncho(der);
    var patrones = h('div');
    /* en el celular, una vez: instalar la app o prender los avisos (push.js); va al final para no tapar lo pendiente */
    var tjPush = App.Push && App.Push.tarjeta ? App.Push.tarjeta(recargar) : null;
    /* lo que te espera a la izquierda y, al lado, el detalle de lo elegido: se resuelve ahí, sin salir (bandeja-detalle.js);
       sin nada elegido, tu agenda. En lo angosto va una sola columna y el detalle se abre en una hoja (parte.css) */
    var izq = h('div.band-izq'), agenda = App.Agenda ? App.Agenda.seccion({ todo: todo, alPedirTodo: function () { verPestana('todo'); } }) : null;
    var pestanas = h('div.pend-pestanas', App.elegir({ forma: 'segmento', etiqueta: 'Qué ver', valor: pestanaPend,
      opciones: [{ valor: 'hoy', titulo: 'Hoy' }, { valor: 'todo', titulo: 'Todo' }], alCambiar: verPestana }));
    /* con el cuidado prendido (cuidado.js), arriba de todo: cómo viene el día de quien usa la vista simple */
    var cuidado = App.Cuidado && App.Cuidado.fila ? App.Cuidado.fila() : null;
    App.add(izq, cuidado, primerosPasos(recargar), g.nodos, conDet ? agenda : null, patrones, conDet && todo ? lineaActividad(p) : null, tjPush);
    cajaDet = conDet ? cajaDe(it) : null;
    App.add(cuerpo, pestanas, h('div.band-dos' + (conDet ? '.con-det' : ''), izq, conDet ? h('aside.band-der.band-det-col', cajaDet) : agenda ? h('aside.band-der', agenda) : null),
      !conDet && todo ? lineaActividad(p) : null);
    if (conDet && yIzq) izq.scrollTop = yIzq;
    if (guardado && cajaDet && cajaDet.isConnected) {
      guardado.ys.forEach(function (x) { if (x[0].isConnected) x[0].scrollTop = x[1]; });
      if (guardado.foco && guardado.foco.isConnected) { try { guardado.foco.focus({ preventScroll: true }); } catch (e) {} }
    }
    marcarElegida();
    pintarPatrones(patrones);
  }

  /* ---------------- elegir un renglón y resolverlo al lado ----------------
     `elegida` es la clave del renglón abierto. En la compu, con lugar (ANCHO_DET), el detalle va en la columna de la
     derecha y siempre hay algo elegido mientras algo te espere: al resolverlo se pasa solo a lo que sigue. En el celular
     (o con el panel angosto) el detalle se abre en una hoja, con «N de M» y «Saltar». Lo que es para leer y quien está
     trabajando quedan a la vista aunque salgan de la lista (`pegada`), hasta que elijas otra cosa. */
  var ANCHO_DET = 860;
  var itemsLista = [], itemsTrab = [], elegida = null, idxElegida = 0, pegada = null, ancho = false, cajaDet = null, det = null, hojaDet = null, quiereClave = null;
  function porClave(c) { return itemsLista.concat(itemsTrab).filter(function (x) { return x.clave === c; })[0] || null; }
  function esperan() { return itemsLista.filter(function (x) { return x.espera; }); }
  function firma(it) { return JSON.stringify(it, function (k, v) { return k === 'sugerencia' ? undefined : v; }); }
  /* qué queda elegido con la lista como está ahora; devuelve el item (o null) */
  function acomodar() {
    if (quiereClave) { var q = porClave(quiereClave); quiereClave = null; if (q) { elegida = q.clave; pegada = null; if (!ancho) setTimeout(function () { if (!hojaDet) abrirHojaDet(q); }, 0); } }
    var it = elegida ? porClave(elegida) : null, es = esperan();
    if (!it && pegada && pegada.clave === elegida) it = pegada;
    if (it) { var i = es.indexOf(it); if (i >= 0) idxElegida = i; }
    /* lo elegido ya no está (lo resolviste, o se resolvió solo): sigue lo que viene, en el mismo lugar de la lista */
    if (!it && (ancho || hojaDet)) it = es[Math.min(idxElegida, es.length - 1)] || null;
    elegida = it ? it.clave : null;
    if (!it || it.espera) pegada = null;
    if (hojaDet) { if (it && !ancho) pintarHojaDet(it); else { var hj = hojaDet; hojaDet = null; hj.cerrar(); } }
    return it;
  }
  function marcarElegida() {
    var der = App.dom.derecho;
    [].forEach.call(der.querySelectorAll('.rg[data-clave]'), function (el) { el.classList.toggle('elegida', ancho && el.getAttribute('data-clave') === elegida); });
  }
  var cxDet = {
    /* lo contestaste: sale de la lista ya, y se pasa a lo que sigue */
    resuelto: function (it) { contestadas[it.clave] = Date.now(); repintar(); setTimeout(function () { cargar(false); }, 1500); if (App.Actividad) setTimeout(App.Actividad.ya, 400); alDiaFuera(); },
    /* algo cambió (aprobaste, descartaste, marcaste listo): la lista se pone al día */
    cambio: function () { if (abiertoPanel() && vista === 'pendientes') cargar(false); if (App.Hoy && App.Hoy.recargar) App.Hoy.recargar(); alDiaFuera(); }
  };
  function repintar() { if (abiertoPanel() && vista === 'pendientes' && ultimoParte) { pedido++; pintar(ultimoParte, ultimoPend); cargarLuego(); } }
  var relojLuego = null;
  function cargarLuego() { clearTimeout(relojLuego); relojLuego = setTimeout(function () { if (abiertoPanel() && vista === 'pendientes') cargar(false); }, 4000); }
  /* la caja del detalle: la misma mientras lo elegido no cambie (lo que estabas escribiendo no se pierde al recargar) */
  function cajaDe(it) {
    var f = firma(it);
    if (det && det.clave === it.clave && det.firma === f && !det.enHoja) return det.el;
    var el = h('div.band-det');
    det = { clave: it.clave, firma: f, el: el, enHoja: false };
    setTimeout(function () { if (el.isConnected) App.BandejaDetalle.pintar(el, it, cxDet); }, 0);
    return el;
  }
  function ponerDetalle(caja, it) {
    var f = firma(it);
    if (det && det.clave === it.clave && det.firma === f) return;
    det = { clave: it.clave, firma: f, el: caja, enHoja: false };
    App.BandejaDetalle.pintar(caja, it, cxDet);
  }
  function elegir(it) {
    if (!App.BandejaDetalle) return;
    elegida = it.clave;
    pegada = it.espera ? null : it;
    /* lo que es para leer queda leído al abrirlo (como siempre); sigue a la vista hasta que elijas otra cosa */
    if (it.tipo === 'entrega' && !it.espera) App.api.post('/api/entregas/' + it.e.id + '/revisada').then(function () {
      if (App.Actividad) App.Actividad.ya();
      cargarLuego();
    }).catch(function () { /* se ve igual; queda sin revisar */ });
    if (ancho) { pedido++; pintar(ultimoParte, ultimoPend); cargarLuego(); }
    else abrirHojaDet(it);
  }
  /* desde afuera (la lista Hoy del dock, la hoja del celular): abre la Bandeja con ese renglón elegido */
  function elegirDesdeAfuera(clave) {
    quiereClave = clave;
    if (abiertoPanel() && vista === 'pendientes') { if (ultimoParte) { pedido++; pintar(ultimoParte, ultimoPend); } cargar(false); }
    else App.Nav.ir('#/bandeja/hoy');
  }
  /* desde la lista chica del dock o la hoja Bandeja del celular (hoy.js): el detalle se abre en una hoja encima de donde
     estabas, sin ir a la Bandeja; al cerrarla seguís ahí. `items`/`trab`: los renglones que esa lista tiene a la vista
     (para «N de M» y «Saltar»). Si ya estás en la Bandeja, se elige ahí como siempre. */
  var fuera = false, pedidoFuera = 0;
  function verEnHoja(it, items, trab) {
    if (!App.BandejaDetalle || (abiertoPanel() && vista === 'pendientes')) { elegirDesdeAfuera(it.clave); return; }
    fuera = true; ancho = false;
    itemsLista = items || []; itemsTrab = trab || [];
    elegida = it.clave; pegada = it.espera ? null : it;
    var i = esperan().indexOf(it); if (i >= 0) idxElegida = i;
    if (it.tipo === 'entrega' && !it.espera) App.api.post('/api/entregas/' + it.e.id + '/revisada').then(function () {
      if (App.Actividad) App.Actividad.ya();
      if (App.Hoy && App.Hoy.recargar) App.Hoy.recargar();
    }).catch(function () { /* se ve igual; queda sin revisar */ });
    abrirHojaDet(it);
  }
  /* con la hoja abierta desde afuera, algo cambió: se piden los renglones de nuevo; si el que abriste ya no está (lo
     resolviste), la hoja se cierra y quedás donde estabas */
  function alDiaFuera() {
    if (!fuera || !hojaDet) return;
    var n = ++pedidoFuera;
    Promise.all([
      api().get('/api/parte'),
      api().get('/api/charlas/pendientes').catch(function () { return { tarjetas: [], acciones: [] }; })
    ]).then(function (r) {
      if (n !== pedidoFuera || !fuera || !hojaDet) return;
      var g = grupos(r[0], r[1], { alElegir: function () {}, sinMasTarde: true });
      itemsLista = g.items; itemsTrab = g.itemsTrabajando;
      var it = porClave(elegida) || (pegada && pegada.clave === elegida ? pegada : null);
      if (it) pintarHojaDet(it); else hojaDet.cerrar();
    }).catch(function () { /* queda como estaba */ });
  }
  /* el detalle en una hoja (celular o panel angosto): arriba, cuál es de las que te esperan y «Saltar» a la que sigue */
  function abrirHojaDet(it) {
    if (hojaDet) { pintarHojaDet(it); return; }
    hojaDet = App.hoja({ titulo: 'Pendiente', ancho: 560, sinPie: true, clase: 'hoja-det', alCerrar: function () {
      hojaDet = null; det = null;
      if (fuera) { fuera = false; elegida = null; pegada = null; return; }
      if (!ancho) { elegida = null; pegada = null; }
      if (abiertoPanel() && vista === 'pendientes') cargar(false);
    } });
    pintarHojaDet(it);
  }
  function pintarHojaDet(it) {
    var es = esperan(), i = es.indexOf(it), f = firma(it);
    hojaDet.titulo(i >= 0 && es.length > 1 ? (i + 1) + ' de ' + es.length : it.espera ? 'Te espera' : it.tipo === 'trabaja' ? 'Trabajando' : 'Para leer');
    var barra = hojaDet.cuerpo.querySelector('.det-saltar');
    if (barra) barra.remove();
    if (i >= 0 && es.length > 1) hojaDet.cuerpo.insertBefore(h('div.det-saltar', h('button.enlace', { type: 'button', onclick: function () {
      var sig = es[(i + 1) % es.length];
      elegida = sig.clave; idxElegida = es.indexOf(sig); pintarHojaDet(sig);
    } }, 'Saltar', App.icono('flecha'))), hojaDet.cuerpo.firstChild);
    if (det && det.enHoja && det.clave === it.clave && det.firma === f && det.el.isConnected) return;
    var vieja = hojaDet.cuerpo.querySelector('.band-det');
    if (vieja) vieja.remove();
    var el = h('div.band-det');
    hojaDet.cuerpo.appendChild(el);
    det = { clave: it.clave, firma: f, el: el, enHoja: true };
    App.BandejaDetalle.pintar(el, it, cxDet);
  }
  /* el panel cambia de ancho (se agranda la ventana, termina de abrirse): si pasa de una columna a dos (o al revés), se rearma */
  var obsAncho = null;
  function vigilarAncho(der) {
    if (!window.ResizeObserver || obsAncho) return;
    obsAncho = new ResizeObserver(function () {
      if (!abiertoPanel() || vista !== 'pendientes' || !ultimoParte) return;
      var a = der.getBoundingClientRect().width >= ANCHO_DET && !App.movil;
      if (a !== ancho) { pedido++; pintar(ultimoParte, ultimoPend); cargarLuego(); }
    });
    obsAncho.observe(der);
  }

  /* ---------------- «Lo que decidió el juez» ----------------
     Lo que dejó pasar sin preguntarte, por día y lo más nuevo primero (con lo que deshiciste), y lo que te dejó a vos
     (lo que todavía espera tu decisión). Tocar una fila la abre donde está (la entrega de la acción o la charla); el «⋯»
     de una acción hecha la deshace. */
  var EST_JUEZ = { hecha: 'Hecha', ejecutando: 'Haciéndose', deshaciendo: 'Deshaciéndose', deshecha: 'Deshecha', error: 'Con error', pendiente: 'Por hacer' };
  var masJuez = null;   // las hechas de las páginas anteriores, al pedir «Ver más»
  function cargarJuez(conGiro, antes) {
    var n = ++pedido, der = App.dom.derecho;
    if (conGiro) { masJuez = null; App.add(App.vaciar(der), cabecera(''), h('div.der-cuerpo', h('div.cuerpo-panel', App.cargando('Trayendo lo que decidió el juez…')))); }
    api().get('/api/charlas/juez', antes ? { antes: antes } : {}).then(function (r) {
      if (n !== pedido || !abiertoPanel() || vista !== 'juez') return;
      if (antes) { r.hechas = (masJuez || []).concat(r.hechas || []); r.frenadas = (ultimoJuez || {}).frenadas || []; }
      masJuez = r.hechas; ultimoJuez = r;
      var c = der.querySelector('.der-cuerpo'), y = conGiro || !c ? 0 : c.scrollTop;
      pintarJuez(r);
      if (y) { c = der.querySelector('.der-cuerpo'); if (c) c.scrollTop = y; }
    }).catch(function (e) {
      if (n !== pedido || !abiertoPanel()) return;
      App.add(App.vaciar(der), cabecera(''), h('div.der-cuerpo', h('div.cuerpo-panel', App.avisoCaja('error', e.message))));
    });
  }
  var ultimoJuez = null;
  function diaDe(fecha) {
    var d = new Date(fecha), hoy = new Date(), ayer = new Date(); ayer.setDate(hoy.getDate() - 1);
    if (d.toDateString() === hoy.toDateString()) return 'Hoy';
    if (d.toDateString() === ayer.toDateString()) return 'Ayer';
    return d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  function filaHechaJuez(x) {
    var ag = App.agente(x.agente), quien = b(nombre(x.agente));
    var titulo = x.tipo === 'delegacion' ? [quien, ' se lo pasó a ', b(nombre(x.para)), ': ', x.titulo] : [quien, ': ', x.titulo];
    var estado = x.tipo === 'delegacion' ? (x.estado === 'deshecha' ? 'Cancelada' : 'Pasada') : (EST_JUEZ[x.estado] || x.estado);
    if (x.noDeshecha && x.estado === 'hecha') estado += ' · no se pudo deshacer';
    var mas = x.tipo === 'accion' && x.estado === 'hecha' && App.Tarjetas && App.Tarjetas.deshacerAccion
      ? [{ texto: 'Deshacer', icono: 'atras', accion: function () { App.Tarjetas.deshacerAccion({ id: x.id, resumen: x.titulo }, function () { cargarJuez(false); }); } }] : null;
    return App.fila({ marca: ag || 'chispa', titulo: titulo, sub: estado + ' · ' + App.hora(x.cuando), mas: mas,
      clase: x.estado === 'deshecha' ? 'apagada' : null,
      alTocar: function () { if (x.tipo === 'accion' && x.entrega) App.Entregables.abrir(x.entrega); else aCharla(x.agente, x.session); } });
  }
  function filaFrenada(x) {
    var porque = x.porque === 'piso' ? 'Esto siempre te lo pregunta' : (x.razon || 'El juez prefirió preguntarte');
    return App.fila({ marca: App.agente(x.agente) || 'chispa', titulo: [b(nombre(x.agente)), ': ', x.titulo], sub: porque,
      alTocar: function () { if (x.entrega) App.Entregables.abrir(x.entrega); else if (x.session) aCharla(x.agente, x.session); } });
  }
  function pintarJuez(r) {
    var der = App.dom.derecho, cuerpo = h('div.cuerpo-panel'), hechas = r.hechas || [], frenadas = r.frenadas || [];
    var hoy = hechas.filter(function (x) { return diaDe(x.cuando) === 'Hoy' && x.estado !== 'deshecha'; }).length;
    App.add(App.vaciar(der), cabecera(hoy ? 'Hoy hizo ' + App.plural(hoy, 'cosa', 'cosas') + ' sin preguntarte' : 'Lo que hizo sin preguntarte'), h('div.der-cuerpo', cuerpo));
    if (!hechas.length && !frenadas.length) {
      App.add(cuerpo, App.vacio('regla', 'Todavía no dejó pasar nada', 'Cuando el juez decide (Ajustes › Decisiones), lo que haga sin preguntarte aparece acá y lo podés deshacer.'));
      return;
    }
    if (hechas.length) App.add(cuerpo, h('p.juez-ayuda', 'Si algo no estaba bien, deshacelo desde «⋯».'));
    var grupos = [], porDia = {};
    hechas.forEach(function (x) { var d = diaDe(x.cuando); if (!porDia[d]) { porDia[d] = []; grupos.push(d); } porDia[d].push(x); });
    grupos.forEach(function (d) { App.add(cuerpo, App.seccion(d, App.caja(porDia[d].map(filaHechaJuez)))); });
    if (r.antes) {
      var btn = h('button.btn', { type: 'button', onclick: function () { btn.disabled = true; cargarJuez(false, r.antes); } }, 'Ver más');
      App.add(cuerpo, h('div.juez-mas', btn));
    }
    if (frenadas.length) App.add(cuerpo, App.seccion('Te las dejó a vos', App.caja(frenadas.map(filaFrenada)), { cuenta: String(frenadas.length) }));
    if (App.Ajustes && App.Ajustes.abrir) App.add(cuerpo, h('div.juez-mas', h('button.enlace', { type: 'button', onclick: function () { App.Ajustes.abrir('decisiones'); } }, 'Cómo decide el juez')));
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
    elegir: elegirDesdeAfuera, verEnHoja: verEnHoja,
    grupos: grupos, pie: pie, seccionTrabajando: seccionTrabajando, cuenta: cuenta, cuantos: cuantos, paraLeer: paraLeer, textoCuenta: textoCuenta, verJuez: irJuez };
})();
