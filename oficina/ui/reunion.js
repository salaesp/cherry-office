/* Reuniones: los agentes van a la sala, opinan por rondas desde su rol, les escribís como en un chat y al cerrar queda un acta. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var E = App.E;
  var visto = null;         // id de la reunión que muestra el panel
  var reloj = null, vigilando = null, cerrando = false, resumiendo = null;
  var borrador = {};        // lo que estás escribiendo, por reunión (el panel se repinta mientras hablan)

  /* patrones de reunión: misma lista y mismos ids que el backend (ReunionPatrones.swift / hq_reuniones.py) */
  var PATRONES = [
    { id: 'debate', nombre: 'Debate', txt: 'Hablan uno tras otro y cada uno responde a lo que se dijo antes.' },
    { id: 'lider', nombre: 'Líder y equipo', txt: 'El líder abre y encuadra, el equipo opina y el líder cierra con su posición.' },
    { id: 'mapreduce', nombre: 'Opiniones independientes', txt: 'Todos responden a la vez sin ver a los demás; después se sintetiza.' },
    { id: 'redblue', nombre: 'Dos bandos', txt: 'Un bando defiende la propuesta y el otro la critica, alternándose.' },
    { id: 'revision', nombre: 'Panel de revisión', txt: 'Cada uno revisa los documentos adjuntos desde su rol: hallazgos, riesgos y cambios.' }
  ];
  function patronDe(id) { return PATRONES.filter(function (p) { return p.id === id; })[0] || PATRONES[0]; }
  function slug(t) {
    var s = (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return s.length > 41 ? s.slice(0, 41).replace(/-+$/, '') : s;
  }
  function salidaSugerida(tema) {
    var d = new Date(), z = function (n) { return (n < 10 ? '0' : '') + n; };
    return 'archivos/entregables/reuniones/' + d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + '-' + (slug(tema) || 'reunion') + '.md';
  }

  function activa(r) { return r && (r.estado === 'en_curso' || r.estado === 'esperando'); }

  /* ---------------- lista ---------------- */
  /* la sala de reuniones (maqueta, ⌘K): con una en curso se abre esa; si no, se llama a una nueva.
     La lista de reuniones vive en Charlas (nav.js). */
  function abrir() {
    if (activa(E.reunion)) { panel(E.reunion.id); return; }
    nueva();
  }
  function nombre(id) { var a = App.agente(id); return a ? a.nombre : id; }

  /* ---------------- nueva ---------------- */
  /* `con`: ids que arrancan elegidos (p. ej. desde la ficha de un agente). Es una pantalla con ruta (#/equipo/nueva-reunion) */
  function nueva(con) {
    if (activa(E.reunion)) { App.aviso('Ya hay una reunión en curso.'); panel(E.reunion.id); return; }
    var o = E.oficina;
    if (o.agentes.length < 2) { App.aviso('Para una reunión hacen falta al menos dos agentes.', true); return; }
    var hj = App.hojaEnPanel({ titulo: 'Llamar a reunión', icono: 'reunion', sub: 'Ponele un título, elegí quiénes participan y cómo se habla' }, 'reunion-nueva');
    function cancelar() { if (App.Nav && App.Nav.ir) App.Nav.ir('#/equipo/reuniones'); else hj.cerrar(); }
    var titulo = h('input.campo', { type: 'text', maxlength: 120, autofocus: true, placeholder: 'Ej.: Lanzamiento de la colección de verano' });
    var tema = h('textarea.campo', { rows: 3, maxlength: 1000, placeholder: 'Contexto, objetivos y lo que haga falta. Ej.: presupuesto, canales, fechas y qué queremos decidir hoy.' });
    /* participantes: chips con cara que se prenden y apagan (entre 2 y 10) */
    var elegidos = [], grilla = h('div.elegir.elegir-chips.chips-caras', { role: 'group', 'aria-label': 'Quiénes participan' });
    o.agentes.forEach(function (a) {
      var b = h('button.chip.chip-persona', { type: 'button', 'aria-pressed': 'false', onclick: function () {
        var i = elegidos.indexOf(a.id);
        if (i >= 0) elegidos.splice(i, 1); else if (elegidos.length < 10) elegidos.push(a.id); else App.aviso('Hasta 10 por reunión.');
        marcar();
        extras();
      } }, App.persona(a));
      function marcar() { var si = elegidos.indexOf(a.id) >= 0; b.classList.toggle('sel', si); b.setAttribute('aria-pressed', si ? 'true' : 'false'); }
      grilla.appendChild(b);
      if (Array.isArray(con) && con.indexOf(a.id) >= 0) elegidos.push(a.id);
      marcar();
    });
    var docs = h('div.rn-docs'), docsSel = [];
    var err = h('div.error-txt');
    /* patrón, rondas, líder o bandos según el patrón, y archivo de salida */
    var bando = {}, editoSalida = false, lider = null, patronSel = PATRONES[0].id, rondasSel = 1;

    /* «Cómo se habla»: filas de una caja agrupada que muestran lo elegido y, al tocarlas, despliegan sus opciones en el
       lugar (una a la vez), con la explicación de cada una */
    var filasComo = [], abierta = null;
    function filaComo(etq, panel) {
      var f = { valor: h('span.rn-valor') };
      f.fila = h('button.gf-fila.rn-fila', { type: 'button', 'aria-expanded': 'false', onclick: function () { abrirFila(abierta === f ? null : f); } },
        h('span.gf-etq', etq), h('span.gf-ctl', f.valor, App.icono('flecha')));
      f.caja = h('div.rn-panel', { hidden: true }, panel);
      filasComo.push(f);
      return f;
    }
    function abrirFila(x) {
      abierta = x;
      filasComo.forEach(function (f) { var si = f === x; f.caja.hidden = !si; f.fila.setAttribute('aria-expanded', si ? 'true' : 'false'); });
      /* que se vean las opciones recién abiertas (en el celular suelen quedar abajo del borde) */
      if (x && x.caja.scrollIntoView) x.caja.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    /* lista de opciones con una marca en la elegida (la misma pieza que los permisos) */
    function opcionesComo(ops, actual, alElegir) {
      var bs = ops.map(function (op) {
        return h('button.modo-op', { type: 'button', role: 'radio', onclick: function () { actual = op.valor; pintar(); alElegir(op.valor); } },
          h('span.modo-ck', App.icono('ok')), h('span.modo-txt', h('b', op.titulo), op.sub ? h('small', op.sub) : null));
      });
      function pintar() { bs.forEach(function (b, i) { var si = ops[i].valor === actual; b.classList.toggle('sel', si); b.setAttribute('aria-checked', si ? 'true' : 'false'); }); }
      pintar();
      return h('div', { role: 'radiogroup' }, bs);
    }
    var tiposOps = PATRONES.filter(function (p) { return p.id !== 'revision'; }).map(function (p) { return { valor: p.id, titulo: p.nombre, sub: p.txt }; });
    var fTipo = filaComo('Tipo', opcionesComo(tiposOps, patronSel, function (v) { patronSel = v; abrirFila(null); extras(); }));
    var liderCaja = h('div.rn-panel-chips');
    var fLider = filaComo('Líder', [h('div.rn-panel-nota', 'Abre y encuadra la reunión, y la cierra con su posición.'), liderCaja]);
    var bandosCaja = h('div.rn-bandos');
    var fBandos = filaComo('Bandos', [h('div.rn-panel-nota', 'A defiende la propuesta del tema; B la critica. Tiene que haber al menos uno en cada bando.'), bandosCaja]);
    var rondasOps = [1, 2, 3].map(function (n) { return { valor: n, titulo: n === 1 ? 'Una ronda' : n + ' rondas' }; });
    var fRondas = filaComo('Rondas', [opcionesComo(rondasOps, rondasSel, function (v) { rondasSel = v; abrirFila(null); extras(); }),
      h('div.rn-panel-nota', 'En cada ronda habla cada uno una vez. Después podés pedir otra.')]);
    var cajaComo = h('div.grupo-form-caja.rn-como', h('div.grupo-form', filasComo.map(function (f) { return [f.fila, f.caja]; })));
    var salida = h('input.campo', { type: 'text', maxlength: 200, value: salidaSugerida(''), oninput: function () { editoSalida = true; } });
    function extras() {
      var rev = revisar.valor();
      var p = rev ? '' : patronSel;
      fTipo.fila.disabled = rev;
      fTipo.fila.classList.toggle('atenuado', rev);
      if (rev && abierta === fTipo) abrirFila(null);
      fTipo.valor.textContent = rev ? 'Panel de revisión' : patronDe(patronSel).nombre;
      fRondas.valor.textContent = String(rondasSel);
      fLider.fila.hidden = p !== 'lider';
      fBandos.fila.hidden = p !== 'redblue';
      if ((fLider.fila.hidden && abierta === fLider) || (fBandos.fila.hidden && abierta === fBandos)) abrirFila(null);
      if (lider && elegidos.indexOf(lider) < 0) lider = null;
      if (!lider && elegidos.length) lider = elegidos[0];
      App.vaciar(liderCaja);
      if (!elegidos.length) liderCaja.appendChild(h('span.ayuda', 'Elegí primero a los participantes.'));
      else liderCaja.appendChild(App.elegir({ etiqueta: 'Líder', forma: 'chips', valor: lider, alCambiar: function (v) { lider = v; extras(); },
        opciones: elegidos.map(function (id) { var a = App.agente(id); return { valor: id, titulo: nombre(id), retrato: a }; }) }));
      App.vaciar(fLider.valor);
      if (lider && App.agente(lider)) App.add(fLider.valor, App.persona(App.agente(lider), { nombre: nombre(lider) }));
      else fLider.valor.textContent = lider ? nombre(lider) : 'Sin elegir';
      App.vaciar(bandosCaja);
      elegidos.forEach(function (id, i) {
        if (!bando[id]) bando[id] = i % 2 === 0 ? 'a' : 'b';
        var fila = h('div.rn-bando', h('span.rn-bando-nom', nombre(id)));
        ['a', 'b'].forEach(function (k) {
          var bt = h('button.btn.chico' + (bando[id] === k ? '.primario' : ''), { type: 'button', onclick: function () { bando[id] = k; extras(); } }, k.toUpperCase());
          fila.appendChild(bt);
        });
        bandosCaja.appendChild(fila);
      });
      var ba = elegidos.filter(function (id) { return bando[id] === 'a'; }).map(nombre), bb = elegidos.filter(function (id) { return bando[id] === 'b'; }).map(nombre);
      fBandos.valor.textContent = elegidos.length ? 'A: ' + (ba.join(', ') || '—') + ' · B: ' + (bb.join(', ') || '—') : 'Elegí primero a los participantes';
    }
    titulo.addEventListener('input', function () { if (!editoSalida) salida.value = salidaSugerida(titulo.value); });
    var docsAviso = h('div.ayuda.oculto');
    /* modelo y esfuerzo de toda la reunión: por defecto, los de cada agente. Cada turno lee lo dicho hasta ahí, así que
       una reunión larga con mucho esfuerzo gasta bastante */
    var modeloReu = App.elegir({ etiqueta: 'Modelo', forma: 'deslizador', valor: '',
      opciones: [{ valor: '', titulo: 'El de cada agente', aparte: true }].concat(App.MODELO_ESCALA.map(function (v) { var m = App.MODELOS.filter(function (x) { return x.valor === v; })[0]; return { valor: m.valor, titulo: m.titulo, sub: m.sub }; })) });
    var memoriaReu = App.elegir({ etiqueta: 'Memoria', forma: 'interruptor', valor: App.iaApp().memoria,
      opciones: App.opcionIA('memoria').opciones.map(function (x) { return { valor: x.valor, titulo: x.titulo }; }) });
    var esfuerzoReu = App.elegir({ etiqueta: 'Esfuerzo', forma: 'deslizador', valor: '',
      opciones: App.ESFUERZOS.map(function (m) { return { valor: m.valor, titulo: m.valor === '' ? 'El de cada agente' : m.titulo, sub: m.sub, aparte: m.valor === '' }; }) });
    /* Panel de revisión: no es una forma de hablar sino un propósito; prendido, la reunión revisa los documentos
       adjuntos (manda patron 'revision') y deja de lado el tipo de reunión. */
    var revisar = App.elegir({ etiqueta: 'Panel de revisión', forma: 'interruptor', valor: false,
      opciones: [{ valor: true, titulo: 'Cada uno revisa los documentos' }, { valor: false, titulo: 'Reunión normal' }], alCambiar: function () { extras(); } });
    /* lo que se toca poco (cuánto gasta, documentos, panel de revisión y dónde queda el acta) va plegado en «Más opciones»,
       para que «Empezar reunión» quede a la vista */
    var masCuerpo = h('div.ft-mas-cuerpo.rn-mas', { hidden: true },
      App.seccion('Cuánto gasta', App.grupoForm([
        ['Modelo', modeloReu, { ancho: true }],
        ['Esfuerzo', esfuerzoReu, { ancho: true, ayuda: 'Cuánto piensa cada uno antes de hablar. Más esfuerzo, más tokens.' }],
        ['Memoria de la oficina', memoriaReu, { ancho: true, ayuda: 'Si cada uno lee el contexto y las decisiones antes de hablar. «Solo si hace falta» gasta menos.' }]])),
      App.seccion('Documentos', App.grupoForm([
        ['Documentos de la biblioteca', [docs, docsAviso], { ancho: true, opcional: true, ayuda: 'Los participantes los leen antes de opinar.' }],
        ['Panel de revisión', revisar, { ancho: true, ayuda: 'Cada uno revisa los documentos adjuntos desde su rol: hallazgos, riesgos y cambios. Toma el lugar del tipo de reunión.' }]])),
      App.seccion('Acta', App.grupoForm([
        ['Dónde queda el acta', h('details.avanzado', h('summary', 'Opciones avanzadas'),
          h('div.ayuda.antes', 'Ruta del archivo (dentro de archivos/). Si ya existe, se agrega -2, -3…'), salida),
        { ancho: true, ayuda: 'Al cerrar se guarda un resumen en Entregas › Reuniones.' }]])));
    var masFila = h('button.ft-mas-fila', { type: 'button', 'aria-expanded': 'false', onclick: function () {
      masCuerpo.hidden = !masCuerpo.hidden;
      masFila.setAttribute('aria-expanded', masCuerpo.hidden ? 'false' : 'true');
    } }, h('span.ft-mas-tit', 'Más opciones'), h('span.ft-mas-sub', 'Modelo, documentos y acta'), App.icono('flecha'));
    hj.el.classList.add('reunion-form');
    /* un solo sistema (App.grupoForm): qué y quiénes en una caja; cómo se habla en otra; lo que se toca poco, plegado */
    App.add(hj.cuerpo,
      App.grupoForm([
        ['Título', titulo, { ancho: true }],
        ['Descripción', tema, { ancho: true, opcional: true }],
        ['Quiénes participan', grilla, { ancho: true, ayuda: 'Entre 2 y 10.' }]]),
      App.seccion('Cómo se habla', cajaComo),
      h('div.ft-mas', masFila, masCuerpo),
      err);
    api.get('/api/archivos').then(function (r) {
      var listos = (r.archivos || []).filter(function (f) { return f.estado === 'listo'; });
      if (!listos.length) { docs.appendChild(h('span.ayuda', 'No hay documentos listos.')); return; }
      listos.slice(0, 30).forEach(function (f) {
        var c = h('button.chip', { type: 'button', onclick: function () {
          var i = docsSel.indexOf(f.slug); if (i >= 0) docsSel.splice(i, 1); else docsSel.push(f.slug);
          c.classList.toggle('sel', docsSel.indexOf(f.slug) >= 0);
        } }, f.titulo);
        docs.appendChild(c);
      });
      if (listos.length > 30) { docsAviso.textContent = 'Se muestran los primeros 30 de ' + listos.length + ' documentos listos.'; docsAviso.classList.remove('oculto'); }
    }).catch(function () { docs.appendChild(h('span.ayuda', 'No se pudieron traer los documentos.')); });
    var ir = h('button.btn.primario', {
      onclick: function () {
        err.textContent = '';
        if (!titulo.value.trim()) { err.textContent = 'Escribí un título.'; return; }
        if (elegidos.length < 2) { err.textContent = 'Elegí al menos dos participantes.'; return; }
        var pat = revisar.valor() ? 'revision' : patronSel;
        var cuerpo = { titulo: titulo.value.trim(), tema: tema.value.trim() || undefined, agentes: elegidos, rondas: rondasSel, documentos: docsSel.length ? docsSel : undefined, patron: pat };
        if (pat === 'lider') {
          if (!lider) { err.textContent = 'Elegí quién lidera.'; return; }
          cuerpo.lider = lider;
        }
        if (pat === 'redblue') {
          var a = elegidos.filter(function (id) { return bando[id] === 'a'; }), b = elegidos.filter(function (id) { return bando[id] === 'b'; });
          if (!a.length || !b.length) { err.textContent = 'Poné al menos uno en cada bando.'; return; }
          cuerpo.bandos = { a: a, b: b };
        }
        if (pat === 'revision' && !docsSel.length) { err.textContent = 'El panel de revisión necesita al menos un documento.'; return; }
        if (editoSalida && salida.value.trim()) cuerpo.salida = salida.value.trim();
        if (modeloReu.valor()) cuerpo.modelo = modeloReu.valor();
        if (esfuerzoReu.valor()) cuerpo.esfuerzo = esfuerzoReu.valor();
        if (memoriaReu.valor() !== App.iaApp().memoria) cuerpo.memoria = memoriaReu.valor();
        ir.disabled = true;
        api.post('/api/reuniones', cuerpo)
          .then(function (r) { E.reunion = r; sincronizar(); panel(r.id); vigilar(r.id); })
          .catch(function (e) { err.textContent = e.message; ir.disabled = false; });
      }
    }, 'Llamar a la reunión');
    App.add(hj.pie, App.acciones([h('button.btn', { onclick: cancelar }, 'Cancelar')], ir));
    extras();
  }

  /* ---------------- seguimiento en vivo ---------------- */
  function vigilar(id) {
    vigilando = id;
    clearTimeout(reloj);
    function tic() {
      if (vigilando !== id) return;
      api.get('/api/reuniones/' + id).then(function (r) {
        if (vigilando !== id) return;
        var antes = E.reunion && E.reunion.id === id ? E.reunion : null;
        E.reunion = r;
        sincronizar();
        if (visto === id && (!antes || antes.turnos.length !== r.turnos.length || antes.hablando !== r.hablando || antes.estado !== r.estado)) pintarPanel(r);
        if (r.estado === 'en_curso') reloj = setTimeout(tic, 2000);
        else vigilando = null;
      }).catch(function () { reloj = setTimeout(tic, 5000); });
    }
    tic();
  }

  /* lleva el estado de la reunión a la maqueta, a la barra lateral y al aviso superior */
  function sincronizar() {
    var r = E.reunion, pill = App.dom && App.dom.avisoReu;
    if (activa(r)) {
      App.Oficina.reunion(r.agentes, r.estado === 'en_curso' ? r.hablando : null);
      App.dom.navReu.classList.remove('oculto');
      App.dom.navReu.textContent = r.estado === 'en_curso' ? 'En curso' : 'Esperando';
      if (pill) {
        App.add(App.vaciar(pill), h('span.punto.reu-vivo'),
          h('span', r.estado === 'en_curso' ? (r.hablando ? nombre(r.hablando) + ' está hablando' : 'Reunión en curso') : 'Reunión: esperándote'),
          visto === r.id && App.modoDerecho() === 'reunion' ? null : h('button.btn.chico', { onclick: function () { panel(r.id); } }, 'Ver'));
        pill.classList.remove('oculto');
      }
    } else {
      App.Oficina.finReunion();
      if (App.dom) { App.dom.navReu.classList.add('oculto'); if (pill) pill.classList.add('oculto'); }
    }
    App.marcarEstados();
  }

  function retomar() {
    vigilando = null; clearTimeout(reloj); E.reunion = null;
    api.get('/api/reuniones').then(function (r) {
      var x = (r.reuniones || []).filter(activa)[0];
      if (!x) { sincronizar(); return; }
      return api.get('/api/reuniones/' + x.id).then(function (d) { E.reunion = d; sincronizar(); if (d.estado === 'en_curso') vigilar(d.id); });
    }).catch(function () {});
  }

  /* ---------------- panel ---------------- */
  function panel(id) {
    visto = id;
    App.Agente.alCerrar();
    App.abrirDerecho('reunion');
    var r = E.reunion && E.reunion.id === id ? E.reunion : null;
    if (r) pintarPanel(r);
    else {
      App.vaciar(App.dom.derecho).appendChild(App.cargando('Abriendo la reunión…'));
      api.get('/api/reuniones/' + id).then(function (d) { if (activa(d)) { E.reunion = d; sincronizar(); if (d.estado === 'en_curso') vigilar(d.id); } pintarPanel(d); }).catch(App.fallo);
    }
    sincronizar();
  }

  /* los turnos de la reunión, uno por intervención, con la ronda como separador (también en el acta de la Bandeja) */
  function turnosDe(r) {
    var t = h('div.turnos'), ronda = 0;
    r.turnos.forEach(function (x) {
      if (x.ronda !== ronda && x.agente !== 'usuario') { ronda = x.ronda; t.appendChild(h('div.ronda-sep', 'Ronda ' + ronda)); }
      var a = App.agente(x.agente), yo = x.agente === 'usuario';
      t.appendChild(h('div.turno' + (yo ? '.usuario' : ''),
        yo ? App.Yo.retrato('retrato', 64)
          : a ? App.retratoImg(a, 'retrato', 64) : h('div.retrato'),
        h('div.turno-cuerpo', h('div.turno-quien', yo ? (App.Yo.nombre() || E.oficina.duenio || 'Vos') : nombre(x.agente), h('small', a ? a.rol : '')),
          yo ? h('div.turno-txt', x.texto) : App.htmlSeguro(h('div.turno-txt' + (x.error ? '.error-txt' : '')), App.markdown(x.texto)))));
    });
    if (r.estado === 'en_curso' && r.hablando) {
      var ah = App.agente(r.hablando);
      t.appendChild(h('div.turno', ah ? App.retratoImg(ah, 'retrato', 64) : h('div.retrato'),
        h('div.turno-cuerpo', h('div.turno-quien', nombre(r.hablando)), h('div.escribiendo', h('span.puntos', h('i'), h('i'), h('i')), 'pensando su opinión…'))));
    }
    if (!r.turnos.length && r.estado !== 'en_curso') t.appendChild(App.vacio('reunion', 'Nadie habló todavía', 'Los turnos de cada uno aparecen acá.'));
    return t;
  }

  function pintarPanel(r) {
    if (visto !== r.id || App.modoDerecho() !== 'reunion') return;
    if (r.estado === 'esperando' && App.Avisos) App.Avisos.vistoReunion(r.id);   // abierta = vista: se apaga «Reunión esperándote»
    var der = App.dom.derecho;
    var scrollAbajo = true;
    var viejo = der.querySelector('.der-cuerpo');
    if (viejo) scrollAbajo = viejo.scrollTop + viejo.clientHeight >= viejo.scrollHeight - 30;
    var cuerpo = h('div.der-cuerpo'), pie = h('div.der-pie');
    /* una línea: el tipo y quiénes; el estado en su insignia («Te espera» si espera que escribas, pidas otra ronda o cierres) */
    var est = r.estado === 'cerrada' ? App.estado('listo', { texto: 'Cerrada' }) : r.estado === 'en_curso' ? App.estado('trabajando', { texto: 'En curso' })
      : App.estado('te_espera', { title: 'Escribí algo, pedí otra ronda o cerrala' });
    App.add(App.vaciar(der),
      App.cabPanel({ icono: 'reunion', titulo: r.titulo || r.tema, sub: patronDe(r.patron).nombre + ' · ' + r.agentes.map(nombre).join(', '), estado: est }),
      cuerpo, pie);
    if (r.tema && r.tema.trim() && r.tema.trim() !== (r.titulo || '')) cuerpo.appendChild(h('div.reunion-desc', r.tema));
    var t = turnosDe(r);
    cuerpo.appendChild(t);
    if (r.estado !== 'cerrada' && (r.resumenParcial || resumiendo === r.id)) cuerpo.appendChild(resumenParcial(r));
    if (r.sintesis) cuerpo.appendChild(sintesis(r));
    if (r.errorSintesis) cuerpo.appendChild(h('div.sintesis', App.avisoCaja('error', 'No se pudo armar el acta: ' + r.errorSintesis)));
    if (r.error) cuerpo.appendChild(h('div.sintesis', App.avisoCaja('error', r.error)));

    if (r.estado === 'cerrada') {
      /* «Ver acta» y «Llamar a otra reunión» a la vista; abrir el archivo de salida, en «⋯» */
      var salidaR = r.salidaRuta && App.nativo.disco ? { texto: 'Abrir archivo de salida', icono: 'abrir', accion: function () { App.nativo.abrir(r.salidaRuta); } } : null;
      App.add(pie, App.acciones(null, [
        r.acta && (App.nativo.disco || App.esMarkdown(r.acta)) ? h('button.btn', { onclick: function () { if (App.esMarkdown(r.acta)) App.abrirMarkdownOficina(r.acta); else App.nativo.abrir(r.actaRuta); } }, 'Ver acta') : null,
        h('button.btn.primario', { onclick: function () { nueva(); } }, 'Llamar a otra reunión')].filter(Boolean), salidaR ? { mas: [salidaR] } : null));
    } else {
      /* chat: lo que escribís lo toman los turnos que siguen; si no queda ninguna ronda, arranca (o se suma) una más */
      /* se repinta todo con cada turno nuevo: si estabas escribiendo, el foco y el cursor vuelven en el acto
         (sin setTimeout: en ese hueco las teclas caían en el body y disparaban atajos globales) */
      var previo = document.activeElement && document.activeElement.classList.contains('reunion-txt') ? document.activeElement : null;
      var sel = previo ? { ini: previo.selectionStart, fin: previo.selectionEnd, dir: previo.selectionDirection, top: previo.scrollTop } : null;
      var txt = h('textarea.campo.reunion-txt', { rows: 1, maxlength: 5000,
        placeholder: r.estado === 'en_curso' ? 'Escribile a la reunión: lo van a tener en cuenta en lo que sigue…' : 'Escribile a la reunión: responden en una ronda más…' });
      txt.value = borrador[r.id] || '';
      var mandar = h('button.btn.primario.icono', { title: 'Enviar (Enter)', disabled: cerrando, onmousedown: function (e) { e.preventDefault(); }, onclick: enviar }, App.icono('enviar'));
      function alto() { txt.style.height = 'auto'; txt.style.height = Math.min(160, txt.scrollHeight + 2) + 'px'; }
      txt.addEventListener('input', function () { borrador[r.id] = txt.value; alto(); });
      txt.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !App.tactil()) { e.preventDefault(); enviar(); } });
      function enviar() {
        var v = txt.value.trim(); if (!v || cerrando || mandar.disabled) { txt.focus(); return; }
        mandar.disabled = true;
        api.post('/api/reuniones/' + r.id + '/intervencion', { texto: v }).then(function (d) {
          borrador[r.id] = ''; E.reunion = d; sincronizar(); pintarPanel(d);
          if (d.estado === 'en_curso' && vigilando !== d.id) vigilar(d.id);
          var nt = App.dom.derecho.querySelector('.reunion-txt'); if (nt) nt.focus();
        }).catch(function (e) { mandar.disabled = false; App.fallo(e); });
      }
      var ocupado = r.estado === 'en_curso' || cerrando;
      /* el pie: «Resumen hasta acá» en «⋯»; «Otra ronda» y «Cerrar y resumir» a la vista (el principal a la derecha) */
      var sinTurnos = !r.turnos.some(function (x) { return x.agente !== 'usuario' && !x.error; });
      var otraRonda = function () { api.post('/api/reuniones/' + r.id + '/ronda').then(function (d) { E.reunion = d; sincronizar(); pintarPanel(d); vigilar(d.id); }).catch(App.fallo); };
      App.add(pie, h('div.redactar', txt, mandar), App.acciones([h('span.ayuda.solo-compu', 'Enter para enviar · Mayús+Enter para otra línea')], [
        h('button.btn', { disabled: ocupado, onclick: otraRonda }, 'Otra ronda'),
        h('button.btn.primario', { disabled: ocupado, onclick: function () { cerrar(r); } }, cerrando ? [h('span.giro'), 'Armando el acta…'] : 'Cerrar y resumir')],
        { mas: [cerrando || resumiendo === r.id || sinTurnos ? null : { texto: 'Resumen hasta acá', icono: 'parte', nota: 'sin cerrar la reunión', accion: function () { resumir(r); } }].filter(Boolean) }));
      if (txt.value) alto();
      if (sel) {
        txt.focus({ preventScroll: true });
        var n = txt.value.length;
        txt.setSelectionRange(Math.min(sel.ini, n), Math.min(sel.fin, n), sel.dir || 'none');
        txt.scrollTop = sel.top;
      }
    }
    if (scrollAbajo) cuerpo.scrollTop = cuerpo.scrollHeight;
  }

  /* resumen de lo dicho hasta ahora, sin cerrar: para pensar qué contestar */
  function resumenParcial(r) {
    var s = r.resumenParcial;
    if (!s) return h('div.sintesis', App.cargando('Armando un resumen de lo dicho hasta ahora…'));
    var nuevos = r.turnos.length - (s.turnos || 0);
    return h('div.sintesis',
      App.seccion('Resumen hasta acá', [h('p.lectura', s.resumen || '—'),
        h('div.ayuda', App.fecha(s.ts) + (nuevos > 0 ? ' · desde entonces hubo ' + (nuevos === 1 ? '1 intervención más' : nuevos + ' intervenciones más') : '') + ' · la reunión sigue abierta')]),
      s.abiertas && s.abiertas.length ? App.seccion('Esperan tu respuesta', h('div.chips-preguntas', s.abiertas.map(function (d) { return h('button.chip.pregunta', { type: 'button', title: 'Responder esto', onclick: function () { responderA(r, d); } }, d); })),
        { ayuda: 'Tocá una para responderla.' }) : null,
      s.decisiones && s.decisiones.length ? App.seccion('Lo que ya parece acordado', h('ul.lectura', s.decisiones.map(function (d) { return h('li', d); }))) : null,
      s.pendientes && s.pendientes.length ? App.seccion('Próximos pasos propuestos', h('ul.lectura', s.pendientes.map(function (p) { return h('li', p.quien ? [h('b', p.quien + ': '), p.que] : p.que); }))) : null);
  }

  /* una pregunta abierta: carga el texto en el campo de intervención para contestarla */
  function responderA(r, pregunta) {
    var txt = App.dom.derecho.querySelector('.reunion-txt');
    if (!txt) return;
    var v = 'Sobre «' + pregunta + '»: ';
    txt.value = v; borrador[r.id] = v;
    txt.style.height = 'auto'; txt.style.height = Math.min(160, txt.scrollHeight + 2) + 'px';
    txt.focus();
    txt.setSelectionRange(v.length, v.length);
  }

  function resumir(r) {
    resumiendo = r.id; pintarPanel(E.reunion && E.reunion.id === r.id ? E.reunion : r);
    api.post('/api/reuniones/' + r.id + '/resumen').then(function (d) {
      resumiendo = null;
      if (E.reunion && E.reunion.id === d.id) E.reunion = d;
      pintarPanel(d);
    }).catch(function (e) { resumiendo = null; App.fallo(e); pintarPanel(E.reunion && E.reunion.id === r.id ? E.reunion : r); });
  }

  function sintesis(r) {
    var s = r.sintesis || {};
    /* sin caja alrededor: cada parte es un bloque con su título (App.seccion); los pendientes, filas en cajas */
    return h('div.sintesis',
      App.seccion('Resumen', h('p.lectura', s.resumen || '—')),
      s.decisiones && s.decisiones.length ? App.seccion('Decisiones', [h('ul.lectura', s.decisiones.map(function (d) { return h('li', d); })),
        r.acta ? h('div.ayuda', 'Las decisiones se sumaron a la memoria de la oficina.') : null]) : null,
      s.pendientes && s.pendientes.length ? pendientes(r, s) : null);
  }

  /* ---------------- pendientes que se ejecutan ---------------- */
  /* agrupados por quién tiene que actuar: vos, los agentes, los que te necesitan, lo que está en marcha y lo hecho */
  function pendientes(r, s) {
    var ests = r.pendientesEstado || [];
    var G = { vos: [], agentes: [], necesitan: [], marcha: [], hechos: [], otros: [] };
    s.pendientes.forEach(function (p, i) {
      var est = ests[i];
      if (!est) { G.otros.push(filaPendiente(r, s, p, i, null)); return; }
      var enc = est.encargo, esp = est.espera;
      var haciendo = enc && (enc.estado === 'corriendo' || enc.estado === 'esperando_permiso');
      var g = est.hecho || (enc && enc.entrega) ? 'hechos'
        : esp || haciendo ? 'marcha'
        : est.encargable ? 'agentes'
        : !est.agente ? 'vos' : 'necesitan';
      G[g].push(filaPendiente(r, s, p, i, est));
    });
    var porEncargar = ests.filter(function (e) { return e.encargable && !e.encargo && !e.espera; }).length;
    var hayDeps = s.pendientes.some(function (p) { return p.depende_de && p.depende_de.length; });
    var secs = [];
    if (G.otros.length) secs.push(App.seccion('Pendientes', App.caja(G.otros), { cuenta: G.otros.length }));
    if (G.vos.length) secs.push(App.seccion('Te toca a vos', App.caja(G.vos), { cuenta: G.vos.length }));
    if (G.agentes.length) {
      var todo = porEncargar > 1 ? h('button.btn.chico', { onclick: function (ev) {
        ev.currentTarget.disabled = true;
        api.post('/api/reuniones/' + r.id + '/pendientes/encargar-todos').then(function (d) {
          r.pendientesEstado = d.pendientesEstado; repintar(r); vigilarPendientes(r.id);
          App.aviso('Encargado: los que dependen de otros arrancan cuando esos entreguen.');
        }).catch(function (e) { App.fallo(e); repintar(r); });
      } }, 'Encargar todo') : null;
      secs.push(App.seccion('Lo pueden hacer los agentes', App.caja(G.agentes), { cuenta: G.agentes.length, accion: todo }));
    }
    if (G.necesitan.length) secs.push(App.seccion('Te necesitan para seguir', App.caja(G.necesitan), { cuenta: G.necesitan.length, ayuda: 'No lo pueden hacer solos: falta tu parte.' }));
    if (G.marcha.length) secs.push(App.seccion('En marcha o esperando', App.caja(G.marcha), { cuenta: G.marcha.length }));
    if (G.hechos.length) secs.push(App.seccion('Hechos', h('details.pend-hechos', h('summary', 'Mostrar los ' + G.hechos.length), App.caja(G.hechos)), { cuenta: G.hechos.length }));
    if (hayDeps) {
      secs.push(App.acciones(null, h('button.btn.chico.fantasma', { title: 'Arma un flujo con estos pasos para repetirlo otra vez', onclick: function () {
        api.post('/api/reuniones/' + r.id + '/flujo').then(function (d) {
          if (App.Flujos && App.Flujos.editor) App.Flujos.editor(null, d.borrador);
        }).catch(App.fallo);
      } }, App.icono('flujo'), 'Pasar a flujo')));
    }
    return h('div.pendientes', secs);
  }

  function nombresDe(ids) {
    var ns = (ids || []).map(function (id) { return id === 'persona' ? 'vos' : App.humano.quien(id); });
    return ns.length < 2 ? ns.join('') : ns.slice(0, -1).join(', ') + (ns[ns.length - 1] === 'vos' ? ' y a vos' : ' y ' + ns[ns.length - 1]);
  }

  /* «Ya lo hice»: la nota es opcional; deja una entrega tuya que libera a quien esperaba este pendiente */
  function yaLoHice(r, i, p) {
    var hj = App.hoja({ titulo: 'Ya lo hice', ancho: 420 });
    var txt = h('textarea.campo', { rows: 4, maxlength: 4000, autofocus: true, placeholder: 'Opcional: contá qué hiciste o dónde quedó, para quien lo estaba esperando.' });
    var err = h('div.error-txt');
    App.add(hj.cuerpo, App.grupoForm([['Nota', txt, { ancho: true, opcional: true, ayuda: '«' + p.que + '»' }]]), err);
    var ok = h('button.btn.primario', { onclick: function () {
      ok.disabled = true; err.textContent = '';
      api.post('/api/reuniones/' + r.id + '/pendientes/' + i + '/hecho', { nota: txt.value.trim() || undefined }).then(function (d) {
        hj.cerrar(); r.pendientesEstado = d.pendientesEstado; repintar(r); vigilarPendientes(r.id);
        App.aviso('Anotado: quien lo esperaba ya puede seguir.');
      }).catch(function (e) { err.textContent = e.message; ok.disabled = false; });
    } }, 'Ya lo hice');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
  }

  /* una fila por pendiente: el qué como título, de quién depende y en qué quedó como bajada, UN botón principal y el resto en «⋯» */
  function filaPendiente(r, s, p, i, est) {
    var ag = est && est.agente && App.agente(est.agente);
    var marca = ag || (est && est.agente ? h('div.retrato') : App.Yo.retrato('retrato', 64));
    if (!est) return App.fila({ marca: marca, titulo: p.que, sub: p.quien ? App.humano.quien(p.quien) : null, title: p.que });
    var sub = [ag ? ag.nombre : est.agente ? App.humano.quien(est.agente) : 'Vos'];
    if (est.dependeDe && est.dependeDe.length) {
      sub.push('Después de ' + est.dependeDe.map(function (d) { var x = s.pendientes[d]; return '«' + (x ? x.que : 'otro pendiente') + '»'; }).join(' y '));
    }
    (est.tareas || []).forEach(function (t) { sub.push('Tarea: ' + t.nombre); });
    var estado = null, principal = null, mas = [];
    var enc = est.encargo, esp = est.espera;
    if (esp) {
      var texto = esp.estado === 'relanzada' ? 'Arrancando…' : esp.estado === 'lista' ? 'Ya llegó todo, arranca enseguida' : 'Esperando a ' + nombresDe(esp.esperaA);
      estado = esp.estado === 'esperando' ? App.estado('por_empezar', { texto: texto }) : App.estado('trabajando', { texto: texto });
      vigilarPendientes(r.id);
      if (esp.estado !== 'relanzada') {
        principal = h('button.btn.chico', { title: 'Lo hace ahora, con lo que haya', onclick: function (ev) {
          ev.currentTarget.disabled = true;
          api.post('/api/reuniones/' + r.id + '/pendientes/' + i + '/encargar', { forzar: true }).then(function (d) {
            r.pendientesEstado = d.pendientesEstado; repintar(r); vigilarPendientes(r.id);
            App.aviso('Arrancó sin esperar.');
          }).catch(function (e) { App.fallo(e); repintar(r); });
        } }, 'Arrancar igual');
        mas.push({ texto: 'Cancelar espera', icono: 'cerrar', accion: function () {
          Promise.all((esp.ids || []).map(function (id) { return api.post('/api/esperas/' + id + '/cancelar').catch(function () {}); })).then(function () {
            App.aviso('Espera cancelada.'); refrescar(r.id);
          });
        } });
      }
    }
    if (est.hecho) {
      estado = App.estado('listo', { texto: 'Hecho por vos' });
    } else if (enc && enc.estado === 'corriendo') {
      estado = App.estado('trabajando');
      vigilarPendientes(r.id);
    } else if (enc && enc.estado === 'esperando_permiso') {
      estado = App.estado('te_espera', { title: 'Espera tu permiso' });
      vigilarPendientes(r.id);
    } else if (enc && enc.entrega) {
      var revisada = enc.entregaEstado === 'revisada';
      estado = revisada ? App.estado('revisada') : App.estado('sin_revisar');
      principal = h('button.btn.chico', { onclick: function () { if (App.Entregables) App.Entregables.abrir(enc.entrega); } }, 'Ver entrega');
    } else if (enc && enc.estado === 'error') {
      estado = App.estado('fallo', { title: enc.error || '' });
    }
    var haciendo = enc && (enc.estado === 'corriendo' || enc.estado === 'esperando_permiso');
    if (est.encargable && !haciendo && !esp) {
      var encargar = function (btn) {
        if (btn) btn.disabled = true;
        api.post('/api/reuniones/' + r.id + '/pendientes/' + i + '/encargar').then(function (d) {
          r.pendientesEstado = d.pendientesEstado; repintar(r); vigilarPendientes(r.id);
          App.aviso(ag ? ag.nombre + ' se puso a trabajar en eso.' : 'Encargado.');
        }).catch(function (e) { App.fallo(e); repintar(r); });
      };
      if (principal) mas.push({ texto: 'Hacerlo de nuevo', icono: 'enviar', accion: function () { encargar(null); } });
      else principal = h('button.btn.chico' + (enc ? '' : '.primario'), { onclick: function (ev) { encargar(ev.currentTarget); } }, enc ? 'Hacerlo de nuevo' : 'Hacelo ahora');
      mas.push({ texto: 'Convertir en tarea', icono: 'parte', accion: function () {
        if (!App.Agente || !App.Agente.nuevaTarea) return;
        App.Agente.nuevaTarea(est.agente, { nombre: p.que.length > 80 ? p.que.slice(0, 79) + '…' : p.que,
          consigna: 'Pendiente de la reunión «' + (r.titulo || r.tema) + '»' + (r.acta ? ' (acta: ' + r.acta + ')' : '') + ': ' + p.que,
          origen: { reunion: r.id, pendiente: i }, unica: true }, function () { refrescar(r.id); });
      } });
    } else if (!est.encargable && !est.hecho && !enc) {
      principal = h('button.btn.chico.primario', { title: 'Marcalo como hecho: lo que dependa de esto puede seguir', onclick: function () { yaLoHice(r, i, p); } }, 'Ya lo hice');
      /* nació a nombre de alguien que no es agente (o sin agente): dejá dárselo a uno de los tuyos */
      var ags = (E.oficina.agentes || []);
      /* se lo deriva: le llega en una charla nueva y se pone a trabajar (no se arma una tarea) */
      if (ags.length && App.Contestar && App.Agente && App.Agente.mandar) {
        mas.push({ titulo: 'Dárselo a un agente' });
        ags.forEach(function (a) {
          mas.push({ retrato: a, texto: a.nombre, accion: function () {
            App.Contestar.derivar(a.id, 'Te paso este pendiente de la reunión «' + (r.titulo || r.tema) + '»' + (r.acta ? ' (acta: ' + r.acta + ')' : '') + ': ' + p.que
              + '\n\nOcupate vos; si te falta algo, preguntame.', function () { refrescar(r.id); });
          } });
        });
      }
    }
    /* a la derecha una sola cosa: el botón si hay algo para hacer; si no, la insignia. Con botón, el estado va en la bajada */
    if (principal && estado) { sub.push(estado.textContent.trim()); estado = null; }
    return App.fila({ marca: marca, titulo: p.que, title: p.que, sub: sub.join(' · '), estado: estado, principal: principal, mas: mas.length ? mas : null });
  }

  function refrescar(id) {
    return api.get('/api/reuniones/' + id).then(function (d) { if (visto === id) pintarPanel(d); else if (mirandoActa(id)) acta.pintar(d); return d; });
  }

  /* mientras haya un encargo corriendo y el panel muestre esta reunión, se vuelve a leer cada 3 s */
  var relojPend = null;
  function vigilarPendientes(id) {
    clearTimeout(relojPend);
    relojPend = setTimeout(function () {
      if (visto !== id && !mirandoActa(id)) return;
      refrescar(id).then(function (d) {
        if ((d.pendientesEstado || []).some(function (e) { return (e.encargo && (e.encargo.estado === 'corriendo' || e.encargo.estado === 'esperando_permiso')) || e.espera; })) vigilarPendientes(id);
      }).catch(function () { /* se reintenta al volver a abrir */ });
    }, 3000);
  }

  /* ---------------- el acta, como entrega de la Bandeja ----------------
     El acta llega como entrega (origen «reunion», ref = id de la reunión). En vez de su Markdown se muestra con las piezas
     de la reunión: el resumen, las decisiones y los pendientes con sus botones (los mismos que en la reunión) y la
     transcripción plegada. App.Reunion.acta(id, alFallar) devuelve el contenedor y lo llena al traer la reunión; si la
     reunión ya no está, llama a alFallar(contenedor) para dejar el documento. */
  var acta = { id: null, nodo: null, pintar: function (r) {
    if (!mirandoActa(r.id)) return;
    var nodo = App.vaciar(acta.nodo);
    if (r.sintesis) nodo.appendChild(sintesis(r));
    else nodo.appendChild(App.avisoCaja('error', 'No se pudo armar el resumen' + (r.errorSintesis ? ': ' + r.errorSintesis : '.')));
    if (r.turnos && r.turnos.length) {
      var habla = {};
      r.turnos.forEach(function (x) { if (x.agente !== 'usuario') habla[x.agente] = 1; });
      var det = h('details.acta-trans', h('summary', App.icono('reunion'), h('span', 'Lo que dijo cada uno'),
        h('span.acta-trans-sub', r.turnos.length + (r.turnos.length === 1 ? ' intervención' : ' intervenciones') + ' · ' + Object.keys(habla).map(nombre).join(', '))));
      det.addEventListener('toggle', function () { if (det.open && det.children.length === 1) det.appendChild(turnosDe(r)); });
      nodo.appendChild(App.seccion('Transcripción', det));
    }
  } };
  function mirandoActa(id) { return acta.id === id && acta.nodo && document.contains(acta.nodo); }
  function verActa(id, alFallar) {
    var nodo = h('div.acta-entrega', App.cargando('Trayendo la reunión…'));
    acta.id = id; acta.nodo = nodo;
    api.get('/api/reuniones/' + id).then(function (r) {
      if (acta.nodo !== nodo) return;
      acta.pintar(r);
      if ((r.pendientesEstado || []).some(function (e) { return (e.encargo && (e.encargo.estado === 'corriendo' || e.encargo.estado === 'esperando_permiso')) || e.espera; })) vigilarPendientes(id);
    }).catch(function () { if (acta.nodo === nodo && alFallar) alFallar(App.vaciar(nodo)); });
    return nodo;
  }
  /* los pendientes repintan donde se los esté mirando: el panel de la reunión o el acta en la Bandeja */
  function repintar(r) { if (visto === r.id) pintarPanel(r); else if (mirandoActa(r.id)) acta.pintar(r); }

  function cerrar(r) {
    cerrando = true; pintarPanel(r);
    api.post('/api/reuniones/' + r.id + '/cerrar').then(function (d) {
      cerrando = false; E.reunion = d; vigilando = null;
      sincronizar(); pintarPanel(d);
      App.aviso('Reunión cerrada. El acta quedó guardada.');
    }).catch(function (e) { cerrando = false; App.fallo(e); pintarPanel(E.reunion || r); });
  }

  App.Reunion = {
    abrir: abrir, nueva: nueva, retomar: retomar, ver: panel, acta: verActa,
    abierta: function () { return App.modoDerecho && App.modoDerecho() === 'reunion' ? visto : null; },
    alCerrarPanel: function () { visto = null; sincronizar(); }
  };
})();
