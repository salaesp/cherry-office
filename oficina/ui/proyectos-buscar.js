/* Buscar proyectos en lo que ya hay (docs/plan-proyectos.md, «Proyectos a partir de lo que ya hay»). La oficina ya tiene
   proyectos escondidos en sus charlas, temas, tareas y entregas: el botón principal del vacío (y un ítem del ⋯ de la lista)
   arranca una búsqueda de fondo; cuando termina, arriba de la lista aparece «Encontré N proyectos» y la revisión muestra
   cada candidato con una marca para elegirlo, de dónde salió y, en su ⋯, editar o juntar con otro. Lo que no se elige se
   descarta y no se vuelve a proponer. Backend: /api/proyectos/buscar (proyectos-buscar.ts). */
App.ProyectosBuscar = (function () {
  'use strict';
  var h = App.h;
  var api = function () { return App.api; };
  var est = null, trayendo = false, reloj = null, revisarAlLlegar = false;

  var NOMBRES = { temas: ['tema en seguimiento', 'temas en seguimiento'], memoria: ['tema de la memoria', 'temas de la memoria'], tareas: ['tarea', 'tareas'],
    flujos: ['flujo', 'flujos'], entregas: ['entrega', 'entregas'], reuniones: ['reunión', 'reuniones'], charlas: ['charla', 'charlas'], secretaria: ['nota de la secretaría', 'notas de la secretaría'] };
  var NOMBRE_TIPO = { charla: 'Charla', tarea: 'Tarea', flujo: 'Flujo', corrida: 'Cadena', entrega: 'Entrega', tema: 'Seguimiento', reunion: 'Reunión' };
  function cuantas(cuentas) {
    return Object.keys(NOMBRES).filter(function (k) { return cuentas && cuentas[k]; }).map(function (k) { return App.plural(cuentas[k], NOMBRES[k][0], NOMBRES[k][1]); });
  }
  function enLista() { return App.Proyectos && App.modoDerecho && App.modoDerecho() === 'proyectos'; }

  function traer() {
    if (trayendo) return;
    trayendo = true;
    api().get('/api/proyectos/buscar').then(function (r) {
      var antes = est && est.estado;
      est = r; trayendo = false;
      if (antes !== r.estado && enLista()) App.Proyectos.recargar();
      seguir();
      if (revisarAlLlegar && r.estado === 'listo') { revisarAlLlegar = false; revisar(); }
    }).catch(function () { trayendo = false; });
  }
  /* mientras busca y la lista está a la vista, pregunta cada 3 segundos */
  function seguir() {
    clearTimeout(reloj);
    if (est && est.estado === 'corriendo') reloj = setTimeout(function () { if (enLista()) traer(); else seguir(); }, 3000);
  }

  /* ---------------- arrancar ---------------- */
  function empezar() {
    var hj = App.hoja({ titulo: 'Buscar proyectos en lo que ya hay', ancho: 520 });
    var detalle = h('div', App.cargando('Mirando qué hay guardado…'));
    var secretaria = null;
    var ok = h('button.btn.primario', { disabled: true, onclick: function () {
      ok.disabled = true;
      api().post('/api/proyectos/buscar', { secretaria: !!(secretaria && secretaria.valor() === 'si') }).then(function (r) {
        hj.cerrar(); est = r; seguir(); if (App.Proyectos) App.Proyectos.recargar();
      }).catch(function (e) { ok.disabled = false; App.aviso(e.message, true); });
    } }, 'Buscar');
    App.add(hj.cuerpo,
      h('p.ayuda', 'Leo por arriba lo que la oficina ya tiene (temas, tareas, flujos, entregas, reuniones y los títulos de las charlas de los últimos meses), junto lo que habla de lo mismo y te propongo proyectos. Nada se crea hasta que lo elegís.'),
      detalle);
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
    function pintar(m) {
      var l = cuantas(m.cuentas);
      App.add(App.vaciar(detalle), m.hay
        ? h('p', 'Voy a mirar ' + l.join(', ') + '.')
        : App.avisoCaja('info', 'Todavía no hay nada guardado para buscar. Cuando tengas charlas, tareas o temas, probá de nuevo.'));
      if (m.secretaria) {
        if (!secretaria) secretaria = App.elegir({ forma: 'interruptor', valor: 'no', etiqueta: 'Memoria de la secretaría',
          opciones: [{ valor: 'si', titulo: 'Sumar la memoria de la secretaría' }, { valor: 'no', titulo: 'Sin la memoria de la secretaría' }],
          alCambiar: function (v) { api().get('/api/proyectos/buscar/material', v === 'si' ? { secretaria: '1' } : {}).then(pintar).catch(function () {}); } });
        App.add(detalle, App.grupoForm([['Secretaría', secretaria, { ayuda: 'Lo que la secretaría sabe de vos queda afuera salvo que lo prendas.' }]]));
      }
      ok.disabled = !m.hay;
    }
    api().get('/api/proyectos/buscar/material').then(pintar).catch(function (e) { App.add(App.vaciar(detalle), App.avisoCaja('error', e.message)); });
  }

  /* ---------------- revisar ---------------- */
  function revisar() {
    if (!est || est.estado !== 'listo') { revisarAlLlegar = true; traer(); return; }
    var cs = (est.candidatos || []).map(function (c) {
      return { indice: c.indice, titulo: c.titulo, objetivo: c.objetivo, estado: c.estado, responsable: c.responsable, participan: (c.participan || []).slice(), hitos: (c.hitos || []).slice(),
        fuentes: (c.fuentes || []).slice(), porQue: c.porQue, parecido: c.parecido, parecidoSlug: c.parecidoSlug,
        /* lo que se hace con él: crear, sumar (al proyecto parecido que ya existe) o nada (se descarta) */
        accion: c.parecidoSlug ? 'sumar' : 'crear', abierto: !!c.parecidoSlug };
    });
    var hj = App.hoja({ titulo: cs.length ? 'Proyectos que encontré' : 'No encontré proyectos claros', ancho: 640 });
    var lista = h('div.pb-lista');
    var crear = h('button.btn.primario', { onclick: aplicar });
    var descartarTodo = h('button.btn.fantasma', { onclick: function () {
      api().del('/api/proyectos/buscar').then(function () { est = { estado: 'nada' }; hj.cerrar(); if (App.Proyectos) App.Proyectos.recargar(); }).catch(function (e) { App.aviso(e.message, true); });
    } }, cs.length ? 'Descartar todos' : 'Listo');
    App.add(hj.cuerpo, cs.length
      ? h('p.ayuda', 'Elegí los que querés seguir: quedan vinculados a las charlas, tareas y temas de donde salieron. Los que se parecen a uno que ya tenés se le suman. Lo que dejes afuera no te lo vuelvo a proponer.')
      : h('p.ayuda', 'Miré lo que hay y no vi nada que sea claramente un proyecto. Podés crear uno a mano cuando quieras.'), lista);
    App.add(hj.pie, descartarTodo, cs.length ? App.boton.principal(crear) : null);
    pintar();

    function pintar() {
      var nc = cs.filter(function (c) { return c.accion === 'crear'; }).length, ns = cs.filter(function (c) { return c.accion === 'sumar'; }).length;
      var partes = [];
      if (nc) partes.push(nc === 1 ? 'crear 1' : 'crear ' + nc);
      if (ns) partes.push(ns === 1 ? 'sumar 1' : 'sumar ' + ns);
      crear.textContent = partes.length ? partes.join(' y ').replace(/^./, function (x) { return x.toUpperCase(); }) : 'Descartar todos';
      App.add(App.vaciar(lista), cs.map(tarjeta));
    }
    function tarjeta(c, i) {
      var si = c.accion !== 'nada';
      var marca = h('button.proy-check' + (si ? '.hecho' : ''), { type: 'button', 'aria-pressed': si ? 'true' : 'false', title: si ? 'Dejar afuera' : 'Elegir',
        onclick: function (ev) { ev.stopPropagation(); c.accion = si ? 'nada' : (c.parecidoSlug ? 'sumar' : 'crear'); pintar(); } }, si ? App.icono('ok') : null);
      var sub = [App.Proyectos.quien(c.responsable)];
      if (c.estado && c.estado !== 'abierto') sub.push(App.Proyectos.ESTADOS[c.estado] || c.estado);
      sub.push('sale de ' + App.plural(c.fuentes.length, 'cosa', 'cosas'));
      if (c.accion === 'sumar') sub = ['Se suma a «' + c.parecido + '»', 'sale de ' + App.plural(c.fuentes.length, 'cosa', 'cosas')];
      var otros = cs.filter(function (x) { return x !== c; });
      var fila = App.fila({ marca: marca, titulo: c.titulo, sub: sub.join(' · '), clase: 'pb-fila', alTocar: function () { c.abierto = !c.abierto; pintar(); },
        mas: [
          c.parecidoSlug && c.accion === 'sumar' ? { texto: 'Crearlo aparte', icono: 'mas', accion: function () { c.accion = 'crear'; pintar(); } } : null,
          c.parecidoSlug && c.accion !== 'sumar' ? { texto: 'Sumar a «' + c.parecido + '»', icono: 'flecha', accion: function () { c.accion = 'sumar'; pintar(); } } : null,
          { texto: 'Editar', icono: 'lapiz', accion: function () { editar(c); } },
          otros.length ? { texto: 'Juntar con…', icono: 'flujo', accion: function () { juntar(c); } } : null
        ].filter(Boolean) });
      var det = null;
      if (c.abierto) {
        det = h('div.pb-detalle',
          c.objetivo ? h('p.pb-obj', c.objetivo) : null,
          c.parecido ? App.avisoCaja('info', c.accion === 'sumar' ? 'Ya tenés «' + c.parecido + '»: lo de acá se le suma (queda vinculado y anotado en su bitácora). Si es otra cosa, «Crearlo aparte» en el ⋯.' : 'Se parece a «' + c.parecido + '», que ya existe.') : null,
          c.porQue ? h('p.ayuda', c.porQue) : null,
          c.hitos.length ? h('p.ayuda', 'Hitos: ' + c.hitos.map(function (x) { return x.texto + (x.fecha ? ' (' + App.Proyectos.fechaCorta(x.fecha) + ')' : ''); }).join(' · ')) : null,
          c.fuentes.length ? h('ul.pb-fuentes', c.fuentes.map(function (f) { return h('li', (NOMBRE_TIPO[f.tipo] ? NOMBRE_TIPO[f.tipo] + ': ' : '') + (f.titulo || f.linea || f.marca)); })) : null);
      }
      return h('div.caja.pb-cand' + (si ? '' : '.apagado'), fila, det);
    }
    function editar(c) {
      var tit = h('input.campo', { value: c.titulo, maxlength: 80 });
      var obj = h('textarea.campo', { rows: 2, maxlength: 300 }, c.objetivo || '');
      var resp = App.elegir({ forma: 'chips', valor: c.responsable, etiqueta: 'Responsable', opciones: [{ valor: 'persona', titulo: 'Vos', icono: 'personas' }].concat(
        ((App.E.oficina && App.E.oficina.agentes) || []).map(function (a) { return { valor: a.id, titulo: a.nombre, retrato: a }; })) });
      var e = App.hoja({ titulo: 'Editar «' + c.titulo + '»', ancho: 520 });
      var ok = h('button.btn.primario', { onclick: function () {
        var t = tit.value.trim(); if (!t) { tit.focus(); return; }
        c.titulo = t; c.objetivo = obj.value.trim(); c.responsable = resp.valor();
        c.participan = c.participan.filter(function (x) { return x !== c.responsable; });
        if (c.accion === 'nada') c.accion = 'crear';
        e.cerrar(); pintar();
      } }, 'Listo');
      App.add(e.cuerpo, App.grupoForm([['Nombre', tit, { ancho: true }], ['Objetivo', obj, { ancho: true, opcional: true }], ['Responsable', resp, { ancho: true }]]));
      App.add(e.pie, App.boton.cancelar(e), App.boton.principal(ok));
    }
    function juntar(c) {
      var otros = cs.filter(function (x) { return x !== c; });
      var el = App.elegir({ forma: 'lista', valor: '0', etiqueta: 'Juntar con', opciones: otros.map(function (x, i) { return { valor: String(i), titulo: x.titulo }; }) });
      var e = App.hoja({ titulo: 'Juntar «' + c.titulo + '» con…', ancho: 460 });
      var ok = h('button.btn.primario', { onclick: function () {
        var d = otros[Number(el.valor())]; if (!d) return;
        c.fuentes.forEach(function (f) { if (!d.fuentes.some(function (y) { return y.marca === f.marca; })) d.fuentes.push(f); });
        c.hitos.forEach(function (x) { if (!d.hitos.some(function (y) { return y.texto === x.texto; })) d.hitos.push(x); });
        c.participan.concat([c.responsable]).forEach(function (x) { if (x !== 'persona' && x !== d.responsable && d.participan.indexOf(x) < 0) d.participan.push(x); });
        if (!d.objetivo && c.objetivo) d.objetivo = c.objetivo;
        if (d.accion === 'nada') d.accion = d.parecidoSlug ? 'sumar' : 'crear';
        cs.splice(cs.indexOf(c), 1);
        e.cerrar(); pintar();
      } }, 'Juntar');
      App.add(e.cuerpo, h('p.ayuda', 'Queda uno solo, con las fuentes, los hitos y la gente de los dos.'), el);
      App.add(e.pie, App.boton.cancelar(e), App.boton.principal(ok));
    }
    function aplicar() {
      var elegidos = cs.filter(function (c) { return c.accion === 'crear'; });
      var sumar = cs.filter(function (c) { return c.accion === 'sumar'; });
      var fuera = cs.filter(function (c) { return c.accion === 'nada'; }).map(function (c) { return c.titulo; });
      crear.disabled = true;
      api().post('/api/proyectos/buscar/aplicar', {
        crear: elegidos.map(function (c) { return { indice: c.indice, titulo: c.titulo, objetivo: c.objetivo, estado: c.estado, responsable: c.responsable, participan: c.participan, hitos: c.hitos, porQue: c.porQue, fuentes: c.fuentes.map(function (f) { return f.marca; }) }; }),
        sumar: sumar.map(function (c) { return { indice: c.indice, proyecto: c.parecidoSlug, titulo: c.titulo, porQue: c.porQue, fuentes: c.fuentes.map(function (f) { return f.marca; }) }; }),
        descartar: fuera
      }).then(function (r) {
        crear.disabled = false;
        hj.cerrar();
        if (r.fallas && r.fallas.length) { App.aviso('No pude con: ' + r.fallas.join(' · ') + '. Quedó para revisar.', true); est = null; traer(); }
        else est = { estado: 'nada' };
        var dicho = [];
        if (r.creados && r.creados.length) dicho.push(r.creados.length === 1 ? 'creé 1 proyecto' : 'creé ' + r.creados.length + ' proyectos');
        if (r.sumados && r.sumados.length) dicho.push(r.sumados.length === 1 ? 'sumé a 1 que ya tenías' : 'sumé a ' + r.sumados.length + ' que ya tenías');
        if (dicho.length) App.aviso(dicho.join(' y ').replace(/^./, function (x) { return x.toUpperCase(); }) + '.');
        if (App.Proyectos) { if (r.creados && r.creados.length === 1 && !(r.fallas && r.fallas.length)) App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(r.creados[0])); else App.Proyectos.recargar(); }
      }).catch(function (e) { crear.disabled = false; App.aviso(e.message, true); });
    }
  }

  /* ---------------- en la lista ---------------- */
  function aviso() {
    if (!est) { traer(); return null; }
    if (est.estado === 'corriendo') return h('div.caja.pb-aviso', App.fila({ marca: 'buscar', titulo: 'Buscando proyectos en lo que ya hay…', sub: 'Puede tardar unos minutos. Podés seguir con otra cosa.', estado: App.estado('trabajando') }));
    if (est.estado === 'error') return h('div.caja.pb-aviso', App.fila({ marca: 'buscar', tono: 'error', titulo: 'No pude buscar proyectos', sub: est.error || '',
      principal: h('button.btn.chico', { onclick: empezar }, 'Probar de nuevo') }));
    if (est.estado === 'listo') {
      var n = (est.candidatos || []).length;
      return h('div.caja.pb-aviso', App.fila({ marca: 'bandera', tono: 'info', titulo: n ? (n === 1 ? 'Encontré un proyecto en lo que ya tenés' : 'Encontré ' + n + ' proyectos en lo que ya tenés') : 'No encontré proyectos claros',
        sub: cuantas(est.cuentas).join(', '), principal: h('button.btn.primario.chico', { onclick: revisar }, n ? 'Revisar' : 'Ver') }));
    }
    return null;
  }
  /* con error, el aviso de arriba ya trae «Probar de nuevo»: no se repite el botón */
  function puedeBuscar() { return !est || est.estado === 'nada'; }

  function instalar() {
    if (!App.Proyectos) return;
    App.Proyectos.sumar('arriba', aviso);
    App.Proyectos.sumar('vacio', function () {
      return puedeBuscar() ? h('button.btn.primario', { onclick: empezar }, App.icono('buscar'), 'Buscar en lo que ya tengo') : null;
    });
    App.Proyectos.sumar('lista', function () {
      return puedeBuscar() ? { texto: 'Buscar proyectos nuevos', icono: 'buscar', accion: empezar } : null;
    });
  }
  instalar();

  return { empezar: empezar, revisar: revisar, revisarSiHay: function () { revisarAlLlegar = true; traer(); } };
})();
