/* Del chat a las tareas (docs/plan-chat-a-tareas.md): «Sacar tareas» lee la charla (POST /api/chat/tareas) y abre una hoja
   para revisar la propuesta. Cada tarea marcada se crea con POST /api/tareas como «una sola vez» (ahora o en una fecha),
   con origen {chat}. Lo que le toca a la persona va aparte, para copiar: no se crea. */
App.ChatTareas = (function () {
  'use strict';
  var h = App.h, api = App.api;
  var leyendo = {};   // sesión -> true mientras se lee esa charla

  /* «En una fecha» arranca en mañana: hoy a una hora que ya pasó correría enseguida */
  function mananaISO() { var d = new Date(); d.setDate(d.getDate() + 1); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function zonaSistema() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } }
  function copiar(texto) {
    App.copiarTexto(texto);
  }

  /* a: agente de la charla; sid: sesión. */
  function abrir(a, sid) {
    if (!sid) { App.aviso('Charlá primero con ' + a.nombre + ': después se pueden sacar tareas de la charla.'); return; }
    if (leyendo[sid]) return;
    var hj = App.hoja({ titulo: 'Tareas de esta charla', ancho: 680, alCerrar: function () { cerrada = true; } });
    var cerrada = false;
    leyendo[sid] = true;
    hj.cuerpo.appendChild(App.cargando('Leyendo la charla con ' + a.nombre + '…'));
    App.add(hj.pie, App.boton.cancelar(hj));
    api.post('/api/chat/tareas', { agent: a.id, session: sid }).then(function (r) {
      if (!cerrada) pintar(hj, a, sid, r.pendientes || []);
    }).catch(function (e) {
      if (cerrada) return;
      App.vaciar(hj.cuerpo).appendChild(h('div.error-txt', e.message));
    }).then(function () { delete leyendo[sid]; });
  }

  function pintar(hj, a, sid, pendientes) {
    App.vaciar(hj.cuerpo); App.vaciar(hj.pie);
    var agentes = (App.E.oficina && App.E.oficina.agentes) || [];
    var propias = [], deVos = [];
    pendientes.forEach(function (p, i) { (p.usuario || !p.agente ? deVos : propias).push({ p: p, i: i }); });
    if (!propias.length && !deVos.length) {
      hj.cuerpo.appendChild(App.vacio('reloj', 'No encontré trabajo pendiente', 'En esta charla no quedó nada por hacer. Si falta algo, pedíselo a ' + a.nombre + ' y volvé a probar.'));
      App.add(hj.pie, App.boton.listo(hj));
      return;
    }
    var nombreDe = function (i) { return pendientes[i] ? '«' + pendientes[i].nombre + '»' : 'la ' + (i + 1); };
    var err = h('div.error-txt');
    var crear = h('button.btn.primario');

    /* cada tarea sugerida es una tarjeta de la charla (App.Tarjetas.caja): el reloj, su nombre y, abajo, el formulario para
       revisarla. «No crearla» (sin relleno) la deja afuera; el principal de la hoja crea todas las que quedan */
    var filas = propias.map(function (x) {
      var p = x.p;
      var f = { origen: x.i, marcada: true, agente: p.agente, ahora: !(p.dependeDe && p.dependeDe.length), hecha: false };
      f.nombre = h('input.campo', { value: p.nombre, maxlength: 80, 'aria-label': 'Nombre de la tarea' });
      f.consigna = h('textarea.campo', { rows: 4, maxlength: 4000, 'aria-label': 'Consigna' });
      f.consigna.value = p.consigna;
      f.fecha = h('input.campo.ct-fecha', { type: 'date', value: mananaISO(), 'aria-label': 'Fecha' });
      f.hora = App.campoHora({ valor: '09:00', etiqueta: 'Hora' });
      f.err = h('div.error-txt');
      var cuando = h('div.ct-cuando', f.fecha, f.hora);
      function verCuando() { cuando.classList.toggle('oculto', f.ahora); }
      var agenteEl = App.elegir({ etiqueta: 'Para quién', valor: p.agente, forma: 'chips',
        opciones: agentes.map(function (x2) { return { valor: x2.id, titulo: x2.nombre, retrato: x2 }; }),
        alCambiar: function (id) { f.agente = id; } });
      agenteEl.classList.add('chips-caras');
      var cuandoEl = App.elegir({ etiqueta: 'Cuándo', valor: f.ahora, forma: 'segmento',
        opciones: [{ valor: true, titulo: 'Ahora' }, { valor: false, titulo: 'En una fecha' }],
        alCambiar: function (v) { f.ahora = v; verCuando(); } });
      var deps = (p.dependeDe || []).map(nombreDe);
      var cuerpo = h('div.ct-cuerpo',
        App.grupoForm([
          ['Para quién', agenteEl, { ancho: true }],
          ['Nombre', f.nombre, { ancho: true }],
          ['Consigna', f.consigna, { ancho: true, ayuda: 'Se hace en una conversación nueva: tiene que entenderse sin la charla.' }],
          ['Cuándo', [cuandoEl, cuando], { ancho: true, ayuda: deps.length ? 'Va después de ' + deps.join(' y ') + ': elegí una fecha en la que eso ya esté hecho.' : null }]]),
        f.err);
      var quitar = h('button.btn.chico.fantasma', { type: 'button', onclick: function () {
        f.marcada = !f.marcada;
        cuerpo.classList.toggle('oculto', !f.marcada); f.el.classList.toggle('apagada', !f.marcada);
        quitar.textContent = f.marcada ? 'No crearla' : 'Crearla igual';
        contar();
      } }, 'No crearla');
      f.estado = h('span');
      f.el = App.Tarjetas.caja({ clase: 'tarea', icono: 'reloj', titulo: p.nombre, estado: f.estado, cuerpo: [cuerpo], botones: [quitar] });
      f.quitar = quitar; f.cuerpo = cuerpo;
      verCuando();
      return f;
    });

    function contar() {
      var n = filas.filter(function (f) { return f.marcada && !f.hecha; }).length;
      crear.textContent = n === 1 ? 'Crear 1 tarea' : 'Crear ' + n + ' tareas';
      crear.disabled = n === 0;
    }

    if (filas.length) hj.cuerpo.appendChild(App.seccion('Para el equipo', h('div.ct-lista', filas.map(function (f) { return f.el; })),
      { cuenta: String(filas.length), ayuda: 'Revisá cada una antes de crearla. Las que saques con «No crearla» no se crean.' }));
    if (deVos.length) {
      var dueno = (App.E.oficina && App.E.oficina.duenio) || '';
      hj.cuerpo.appendChild(App.seccion('Para vos', App.caja(deVos.map(function (x) {
        return App.fila({ marca: 'personas', titulo: x.p.nombre, sub: x.p.consigna !== x.p.nombre ? x.p.consigna : null,
          principal: h('button.btn.chico', { onclick: function () { copiar(x.p.nombre + '\n\n' + x.p.consigna); } }, 'Copiar') });
      })), { cuenta: String(deVos.length), ayuda: 'Lo que tiene que hacer ' + (dueno || 'la persona') + ' (o terminar a mano): no se crea como tarea.' }));
    }
    hj.cuerpo.appendChild(err);

    crear.onclick = function () {
      var pend = filas.filter(function (f) { return f.marcada && !f.hecha; });
      err.textContent = '';
      for (var k = 0; k < pend.length; k++) {
        var f = pend[k]; f.err.textContent = '';
        if (!f.agente) { f.err.textContent = 'Elegí para quién es.'; return; }
        if (!f.nombre.value.trim()) { f.err.textContent = 'Poné un nombre.'; return; }
        if (!f.consigna.value.trim()) { f.err.textContent = 'Escribí la consigna.'; return; }
        if (!f.ahora && (!/^\d{4}-\d\d-\d\d$/.test(f.fecha.value) || !/^\d\d:\d\d$/.test(f.hora.value))) { f.err.textContent = 'Elegí la fecha y la hora.'; return; }
      }
      crear.disabled = true;
      var hechas = 0, ahora = 0;
      /* de a una y en orden: si una falla, las anteriores ya quedaron creadas y no se repiten */
      var cadena = pend.reduce(function (prom, f) {
        return prom.then(function () {
          var cuerpo = { agente: f.agente, nombre: f.nombre.value.trim(), consigna: f.consigna.value.trim(), tipo: 'unica', origen: { chat: sid } };
          if (f.ahora) cuerpo.ahora = true;
          else { cuerpo.fecha = f.fecha.value; cuerpo.hora = f.hora.value; cuerpo.zona = zonaSistema(); }
          return api.post('/api/tareas', cuerpo).then(function () {
            f.hecha = true; hechas++; if (f.ahora) ahora++;
            f.el.classList.add('creada');
            f.estado.replaceWith(App.estado('creada'));
            f.cuerpo.classList.add('oculto');
            f.quitar.classList.add('oculto');
          }, function (e) { f.err.textContent = e.message; throw e; });
        });
      }, Promise.resolve());
      cadena.then(function () {
        hj.cerrar();
        App.aviso(hechas === 1 ? 'Tarea creada.' : hechas + ' tareas creadas.', false, App.Tareas ? { texto: 'Ver tareas', fn: function () { App.Tareas.abrir(); } } : null);
        if (ahora && App.Actividad) setTimeout(App.Actividad.ya, 300);
      }).catch(function () {
        err.textContent = hechas ? 'Se crearon ' + hechas + '; la que falló quedó marcada arriba.' : '';
        contar();
      });
    };
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(crear, { abajo: true }));
    contar();
  }

  return { abrir: abrir };
})();
