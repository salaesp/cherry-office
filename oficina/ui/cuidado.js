/* Cuidado (backend/src/cuidado.ts): el lado de la familia de quien usa la vista simple (simple.js).
   - En la Bandeja: los avisos de tipo 'cuidado' («Marta todavía no dio señales hoy») van en «Te esperan» (avisos.js) y, al
     pie, la fila «Marta hoy» con cómo viene el día.
   - «Marta hoy» (una hoja): llamarla, mandarle algo (un texto y una foto), lo de hoy y lo de la semana. Lo que habla con la
     secretaría no: solo cuántas veces (sus charlas no salen en la lista, salvo que ella lo permita).
   - Ajustes › Cuidado: quién es, la pregunta de la mañana, los remedios, la palabra de la familia, el código para salir de
     la vista simple y si se ven sus charlas. Guarda solo al cambiar algo. */
window.App = window.App || {};
App.Cuidado = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var estado = null, pedido = null, ultimo = 0;

  function traer(forzar) {
    if (pedido) return pedido;
    if (!forzar && estado && Date.now() - ultimo < 30000) return Promise.resolve(estado);
    pedido = App.api.get('/api/cuidado').then(function (r) { estado = r; ultimo = Date.now(); pedido = null; return r; })
      .catch(function (e) { pedido = null; throw e; });
    return pedido;
  }
  function activo() { return !!(estado && estado.config && estado.config.activo); }
  function persona() { return (estado && estado.config && estado.config.persona) || 'Ella'; }
  function secretaria() {
    var s = App.E.oficina && App.E.oficina.secretaria, a = s && s.agente && App.agente ? App.agente(s.agente) : null;
    return a ? a.nombre : 'la secretaría';
  }
  function hora(ms) { var d = new Date(ms); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); }
  var COMO = { bien: 'Bien', masomenos: 'Más o menos', mal: 'No muy bien' };
  /* qué pedía lo que pareció una estafa (estafa.ts): nunca llega el texto, solo el motivo */
  var MOTIVO = { familia: 'Pide plata diciendo ser de la familia, con un número nuevo', codigo: 'Pide que pase un código',
    banco: 'Dice ser del banco o de un organismo y pide datos', premio: 'Dice que ganó un premio y pide datos o plata', apuro: 'Pide plata con apuro' };
  function alertasHoy(r) {
    var hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    return (r.alertas || []).filter(function (a) { return a.cuando >= hoy.getTime() || !a.visto; });
  }
  function minutos(t) { var m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : 0; }
  function ahoraMin() { var d = new Date(); return d.getHours() * 60 + d.getMinutes(); }

  /* cómo viene el día, en una línea: para la fila de la Bandeja */
  function resumen(r) {
    var c = r.config, d = r.hoy, partes = [];
    if (alertasHoy(r).length) partes.push('Ojo: algo que parece una estafa');
    if (d.senal) partes.push('Dio señales a las ' + hora(d.senal) + (d.como ? ' · «' + COMO[d.como.valor] + '»' : ''));
    else if (c.manana.activa && ahoraMin() >= minutos(c.manana.hora)) partes.push('Todavía no dio señales');
    var debidos = c.remedios.filter(function (x) { return ahoraMin() >= minutos(x.hora); });
    if (debidos.length) partes.push('Remedios: ' + debidos.filter(function (x) { return (d.remedios[x.id] || {}).estado === 'tomado'; }).length + ' de ' + debidos.length);
    return partes.join(' · ') || 'Cómo viene su día';
  }
  /* la fila arriba de Pendiente (parte.js): solo si el cuidado está prendido; la bajada se llena cuando llega */
  function fila() {
    if (estado && !activo()) return null;
    var sub = h('span', estado ? resumen(estado) : 'Cómo viene su día');
    var el = App.fila({ cmp: true, marca: 'personas', titulo: persona() + ' hoy', sub: sub, alTocar: abrir });
    var caja = App.caja([el], 'cui-pend');
    if (!estado) { caja.hidden = true; traer().then(function (r) { if (r.config.activo) { caja.hidden = false; el.querySelector('.fila-tit').textContent = persona() + ' hoy'; sub.textContent = resumen(r); } }).catch(function () {}); }
    else traer().then(function (r) { sub.textContent = resumen(r); }).catch(function () {});
    return caja;
  }

  /* ---------------- «Marta hoy» ---------------- */
  function filaHoy(op) { return App.fila(Object.assign({ cmp: true }, op)); }
  function pintarHoy(cuerpo, pie, hj, r) {
    App.vaciar(cuerpo);
    var c = r.config, d = r.hoy, filas = [];
    var pendiente = !d.hablo && ((d.avisados || []).some(function (k) { return /^(manana|mal|remedio):/.test(k); }) || alertasHoy(r).length > 0);
    var acciones = h('div.cui-acciones',
      c.telefono ? h('a.btn.primario', { href: 'tel:' + c.telefono.replace(/[^\d+]/g, '') }, App.icono('telefono'), 'Llamarla') : null,
      h('button.btn' + (c.telefono ? '' : '.primario'), { type: 'button', onclick: function () { mandar(hj); } }, App.icono('camara'), 'Mandarle algo'),
      pendiente ? h('button.btn', { type: 'button', onclick: function (e) { hable(e.currentTarget, cuerpo, pie, hj); } }, 'Ya hablé con ella') : null);
    App.add(cuerpo, acciones);

    alertasHoy(r).forEach(function (a) {
      filas.push(filaHoy({ marca: 'alerta', tono: 'error', titulo: a.origen === 'whatsapp' ? 'Le llegó un mensaje que parece una estafa' : 'Contó algo que parece una estafa',
        sub: (a.quien ? a.quien + ' · ' : '') + MOTIVO[a.motivo] + ' · ' + hora(a.cuando),
        estado: a.visto ? null : App.estado('te_espera', { texto: 'No lo vio' }) }));
    });

    if (d.senal) filas.push(filaHoy({ marca: 'ok', tono: 'ok', titulo: 'Dio señales', sub: 'A las ' + hora(d.senal) + (d.como ? ' · «' + COMO[d.como.valor] + '»' : ''),
      estado: d.como && d.como.valor === 'mal' ? App.estado('te_espera', { texto: 'No muy bien' }) : null }));
    else if (c.manana.activa) filas.push(filaHoy({ marca: 'reloj', tono: ahoraMin() >= minutos(c.manana.avisar) ? 'aviso' : null, titulo: 'Todavía no dio señales',
      sub: ahoraMin() >= minutos(c.manana.hora) ? secretaria() + ' le preguntó a las ' + c.manana.hora.replace(/^0/, '') : 'Le pregunta a las ' + c.manana.hora.replace(/^0/, '') }));
    c.remedios.slice().sort(function (a, b) { return minutos(a.hora) - minutos(b.hora); }).forEach(function (x) {
      var e = d.remedios[x.id], h0 = x.hora.replace(/^0/, '');
      var tomado = e && e.estado === 'tomado', paso = ahoraMin() >= minutos(x.hora);
      filas.push(filaHoy({ marca: 'reloj', tono: tomado ? 'ok' : paso && ahoraMin() >= minutos(x.hora) + c.esperaMin ? 'aviso' : null, titulo: mayuscula(x.nombre),
        sub: tomado ? 'Lo tomó a las ' + hora(e.cuando) : e && e.estado === 'todavia' ? h0 + ' · dijo «todavía no»' : paso ? h0 + ' · sin confirmar' : h0 + ' · todavía no es la hora',
        estado: !tomado && paso && ahoraMin() >= minutos(x.hora) + c.esperaMin ? App.estado('te_espera', { texto: 'Pendiente' }) : null }));
    });
    var hoyMs = new Date(); hoyMs.setHours(0, 0, 0, 0);
    (r.mensajes || []).filter(function (m) { return m.cuando >= hoyMs.getTime(); }).forEach(function (m) {
      filas.push(filaHoy({ marca: m.foto ? 'camara' : 'charla', tono: 'info', titulo: (m.visto ? 'Vio ' : 'Todavía no vio ') + (m.foto ? 'la foto' : 'el mensaje') + (m.de ? ' de ' + m.de : ''),
        sub: m.respuesta ? 'Contestó: «' + m.respuesta.texto + '»' : m.texto || '' }));
    });
    filas.push(filaHoy({ marca: 'charla', titulo: d.usos ? 'Habló con ' + secretaria() + ' ' + App.plural(d.usos, 'vez', 'veces') : 'Hoy no habló con ' + secretaria(),
      sub: c.verCharlas ? 'Sus charlas se ven en la de ' + secretaria() : 'No ves de qué hablaron', estado: c.verCharlas ? null : h('span.cui-candado', App.icono('candado')) }));
    App.add(cuerpo, App.seccion('Hoy', [App.caja(filas), h('div.ayuda', c.verCharlas ? persona() + ' dejó que veas sus charlas.' : 'Lo que habla con ' + secretaria() + ' es de ' + persona() + ': ves que habló, no qué dijo.')]));

    var sem = r.semana || [];
    if (sem.length) {
      var conSenal = sem.filter(function (x) { return x.senal; }).length, tomados = 0, total = 0;
      sem.forEach(function (x) { c.remedios.forEach(function (rm) { total++; if (x.remedios && x.remedios[rm.id] && x.remedios[rm.id].estado === 'tomado') tomados++; }); });
      var sin = sem.filter(function (x) { return !x.senal; }).map(function (x) { return diaCorto(x.dia); });
      var fs = [filaHoy({ marca: 'calendario', titulo: 'Dio señales ' + conSenal + ' de ' + sem.length + ' días', sub: sin.length ? 'Sin señales: ' + sin.join(', ') : 'Todos los días' })];
      if (total) fs.push(filaHoy({ marca: 'reloj', titulo: 'Remedios: ' + tomados + ' de ' + total, sub: tomados === total ? 'Confirmó todos' : 'Algunos no los confirmó' }));
      App.add(cuerpo, App.seccion('Los días anteriores', App.caja(fs)));
    }
    App.add(cuerpo, h('div.cui-pie', h('button.enlace', { type: 'button', onclick: function () { hj.cerrar(); if (App.Ajustes) App.Ajustes.abrir('cuidado'); } }, 'Cómo la cuida ' + secretaria())));
  }
  var DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  function diaCorto(iso) { var p = iso.split('-'); return DIAS[new Date(+p[0], +p[1] - 1, +p[2]).getDay()]; }
  function mayuscula(t) { return t.charAt(0).toUpperCase() + t.slice(1); }

  function hable(b, cuerpo, pie, hj) {
    b.disabled = true;
    App.api.post('/api/cuidado/hable', {}).then(function (r) {
      estado = r; ultimo = Date.now();
      App.guardado('Listo: no se avisa más por hoy.');
      pintarHoy(cuerpo, pie, hj, r);
      if (App.actualizar) App.actualizar();
    }).catch(function (e) { b.disabled = false; App.fallo(e); });
  }

  function abrir() {
    var hj = App.hoja({ titulo: persona() + ' hoy', ancho: 520 });
    hj.el.classList.add('hoja-cuidado');
    App.add(hj.cuerpo, App.cargando('Trayendo cómo viene su día…'));
    App.add(hj.pie, App.acciones([], [App.boton.listo(hj)]));
    traer(true).then(function (r) { hj.titulo(persona() + ' hoy'); pintarHoy(hj.cuerpo, hj.pie, hj, r); })
      .catch(function (e) { App.vaciar(hj.cuerpo); App.add(hj.cuerpo, App.vacio('alerta', 'No pude traer su día', e.message)); });
  }

  /* ---------------- Mandarle algo: un texto y, si querés, una foto ---------------- */
  /* la foto se achica en el teléfono (1600 px, JPEG) antes de mandarla */
  function achicar(archivo) {
    return new Promise(function (ok, mal) {
      var img = new Image(), url = URL.createObjectURL(archivo);
      img.onload = function () {
        var k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        ok(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = function () { URL.revokeObjectURL(url); mal(new Error('No pude abrir esa foto.')); };
      img.src = url;
    });
  }
  function mandar(padre) {
    var hj = App.empujar(padre, { titulo: 'Mandarle algo', ancho: 480 });
    var foto = null;
    var vista = h('img.cui-foto', { hidden: true, alt: '' });
    var archivo = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: function () {
      var f = archivo.files && archivo.files[0];
      if (!f) return;
      achicar(f).then(function (u) { foto = u; vista.src = u; vista.hidden = false; elegir.textContent = 'Cambiar la foto'; }).catch(App.fallo);
    } });
    var elegir = h('button.btn', { type: 'button', onclick: function () { archivo.click(); } }, App.icono('camara'), 'Elegir una foto');
    var texto = h('textarea.campo.cui-texto', { rows: 3, maxlength: 600, placeholder: '¡Armamos el arbolito! Te esperamos el 24.' });
    var de = h('input.campo', { maxlength: 40, value: (estado && estado.config.tutor) || '', placeholder: 'Tu nombre' });
    App.add(hj.cuerpo, h('div.cui-mandar', vista, h('div', elegir, archivo),
      App.grupoForm([['Qué le decís', texto, { ancho: true }], ['De parte de', de]], 'Le aparece en su Inicio, en grande. Si contesta hablando, te llega a la Bandeja.')));
    var listo = h('button.btn.primario.hoja-listo', { type: 'button', onclick: function () {
      if (!texto.value.trim() && !foto) { App.aviso('Escribí algo o elegí una foto.', true); return; }
      listo.disabled = true;
      App.api.post('/api/cuidado/mensaje', { texto: texto.value.trim(), foto: foto || undefined, de: de.value.trim() }).then(function () {
        App.guardado('Se lo mandaste a ' + persona() + '.');
        estado = null; hj.cerrar();
      }).catch(function (e) { listo.disabled = false; App.fallo(e); });
    } }, 'Mandar');
    App.add(hj.pie, App.acciones([], [App.boton.cancelar(hj), listo]));
  }

  /* ---------------- Ajustes › Cuidado ---------------- */
  function pintarAjustes(crear) {
    var hj = crear({ titulo: 'Cuidado' });
    App.add(hj.cuerpo, App.cargando('Trayendo el cuidado…'));
    traer(true).then(function (r) { App.vaciar(hj.cuerpo); formulario(hj.cuerpo, r.config); })
      .catch(function (e) { App.vaciar(hj.cuerpo); App.add(hj.cuerpo, App.vacio('alerta', 'No pude traer el cuidado', e.message)); });
  }
  function formulario(cuerpo, c) {
    var timer = 0;
    /* guarda solo lo que cambió, un ratito después del último cambio */
    function guardar(cambio, inmediato) {
      clearTimeout(timer);
      var ir = function () {
        App.api.put('/api/cuidado', cambio).then(function (r) { estado = r; ultimo = Date.now(); c = r.config; App.guardado('Guardado.'); pintarVisible(); })
          .catch(App.fallo);
      };
      if (inmediato) ir(); else timer = setTimeout(ir, 600);
    }
    function campoTexto(valor, ph, alCambiar, op) {
      op = op || {};
      var i = h('input.campo', { value: valor || '', placeholder: ph || '', maxlength: op.max || 40, type: op.tipo || 'text', inputmode: op.modo || null, autocomplete: 'off' });
      i.addEventListener('change', function () { alCambiar(i.value.trim()); });
      return i;
    }
    function hora(valor, etiqueta, alCambiar) {
      var ch = App.campoHora({ valor: valor, etiqueta: etiqueta });
      ch.addEventListener('change', function () { alCambiar(ch.value); });
      return ch;
    }

    var resto = h('div.aj-bloques');
    var sw = App.interruptor(c.activo, function (si) { guardar({ activo: si }, true); }, 'Cuidar con la vista simple');
    App.add(cuerpo, h('div.aj-grupo', h('div.aj-filas', App.ajuste('Cuidar con la vista simple', 'En su celular, la vista simple le pregunta cómo amaneció, le recuerda los remedios y le muestra lo que le mandás.', sw))), resto);
    function pintarVisible() { resto.hidden = !c.activo; }

    App.add(resto, App.seccion('Quién', h('div.aj-filas',
      App.ajuste('Su nombre', null, campoTexto(c.persona, 'Marta', function (v) { guardar({ persona: v }); })),
      App.ajuste('Tu nombre', 'Así le dice quién le avisa: «Le aviso a Laura».', campoTexto(c.tutor, 'Laura', function (v) { guardar({ tutor: v }); })),
      App.ajuste('Su teléfono', 'Para «Llamarla» desde acá.', campoTexto(c.telefono, '+54 9 11 …', function (v) { guardar({ telefono: v }); }, { tipo: 'tel', max: 24 })))));

    var swManana = App.interruptor(c.manana.activa, function (si) { guardar({ manana: { activa: si } }, true); }, 'Preguntarle cómo amaneció');
    App.add(resto, App.seccion('Cada día', [h('div.aj-filas',
      App.ajuste('Preguntarle cómo amaneció', 'Contestar, o usar la app, es «dio señales».', swManana),
      App.ajuste('A las', null, hora(c.manana.hora, 'Hora de la pregunta', function (v) { guardar({ manana: { hora: v } }); })),
      App.ajuste('Si no dio señales, avisarme a las', null, hora(c.manana.avisar, 'Hora de avisar', function (v) { guardar({ manana: { avisar: v } }); }))),
      h('div.ayuda', 'Si dice que no amaneció muy bien, te avisa en el momento.')]));

    /* los remedios: nombre y hora; se guarda la lista entera al cambiar uno */
    var listaRem = h('div.caja.cui-remedios');
    var remedios = c.remedios.map(function (x) { return { id: x.id, nombre: x.nombre, hora: x.hora }; });
    function guardarRemedios() { guardar({ remedios: remedios.filter(function (x) { return x.nombre; }) }); }
    function pintarRemedios() {
      App.vaciar(listaRem);
      if (!remedios.length) App.add(listaRem, h('div.cui-vacio.ayuda', 'Sin remedios cargados.'));
      remedios.forEach(function (x, i) {
        var nom = campoTexto(x.nombre, 'la pastilla de la presión', function (v) { x.nombre = v; guardarRemedios(); }, { max: 60 });
        var hr = hora(x.hora, 'Hora del remedio', function (v) { x.hora = v; guardarRemedios(); });
        var quitar = h('button.btn.fantasma.icono', { type: 'button', title: 'Quitar', 'aria-label': 'Quitar ' + (x.nombre || 'el remedio'), onclick: function () { remedios.splice(i, 1); pintarRemedios(); guardarRemedios(); } }, App.icono('papelera'));
        App.add(listaRem, h('div.cui-remedio', nom, hr, quitar));
      });
    }
    pintarRemedios();
    var espera = h('select.campo', [15, 30, 45, 60, 90].map(function (n) { return h('option', { value: String(n), selected: n === c.esperaMin }, n === 60 ? '1 hora' : n === 90 ? '1 hora y media' : n + ' minutos'); }));
    espera.addEventListener('change', function () { guardar({ esperaMin: Number(espera.value) }, true); });
    App.add(resto, App.seccion('Remedios', [listaRem,
      h('div.cui-agregar', h('button.btn', { type: 'button', onclick: function () { remedios.push({ nombre: '', hora: '10:00' }); pintarRemedios(); var is = listaRem.querySelectorAll('input.campo'); if (is.length) is[is.length - 1].focus(); } }, App.icono('mas'), 'Agregar un remedio')),
      h('div.aj-filas', App.ajuste('Si no lo confirma, avisarme a los', null, espera)),
      h('div.ayuda', 'A su hora le pregunta «¿Ya tomaste…?». Escribilo como lo dirías: «la pastilla de la presión».')], { cuenta: remedios.length ? String(remedios.length) : null }));

    var palabra = campoTexto('', c.palabra ? 'Guardada (escribí otra para cambiarla)' : 'Una que sepan solo ustedes', function (v) { if (v) guardar({ palabra: v }, true); }, { tipo: 'password' });
    var conectado = (estado && estado.whatsapp) === 'conectado';
    var swWA = App.interruptor(c.revisarWhatsApp, function (si) { guardar({ revisarWhatsApp: si }, true); }, 'Revisar sus WhatsApp');
    App.add(resto, App.seccion('Estafas', [h('div.aj-filas',
      App.ajuste('Revisar sus WhatsApp', conectado
        ? 'Si un mensaje que le llega pide plata, códigos o datos, se lo dice en su pantalla y te avisa. No se guarda lo que dice.'
        : 'Para esto, el WhatsApp de ' + (c.persona || 'ella') + ' tiene que estar conectado (Ajustes › Conectores › WhatsApp).', swWA),
      App.ajuste('La palabra de la familia', 'Si alguien le pide plata diciendo ser de la familia, le dice que se la pregunte.', palabra)),
      h('div.ayuda', 'Lo que le cuenta a ' + secretaria() + ' también se mira. La palabra contásela a ' + (c.persona || 'ella') + ' en persona: ' + secretaria() + ' no la sabe ni la dice.')]));

    var codigo = campoTexto('', c.codigo ? 'Guardado (escribí otro para cambiarlo)' : '4 a 6 números', function (v) { if (v) guardar({ codigo: v }, true); }, { tipo: 'password', modo: 'numeric', max: 6 });
    var swSalir = App.interruptor(c.salirConCodigo, function (si) {
      if (si && !c.codigo && !codigo.value.trim()) { App.aviso('Primero elegí el código.', true); swSalir.poner(false); return; }
      guardar(Object.assign({ salirConCodigo: si }, codigo.value.trim() ? { codigo: codigo.value.trim() } : {}), true);
    }, 'Salir de la vista simple pide el código');
    var swCharlas = App.interruptor(c.verCharlas, function (si) { guardar({ verCharlas: si }, true); }, 'Ver sus charlas');
    App.add(resto, App.seccion('Su pantalla', [h('div.aj-filas',
      App.ajuste('El código', null, codigo),
      App.ajuste('Salir de la vista simple pide el código', 'Para que no la cambie sin querer.', swSalir),
      App.ajuste('Ver sus charlas con ' + secretaria(), 'Solo si ' + (c.persona || 'ella') + ' dice que sí. Si no, ves que habló, no qué dijo.', swCharlas))]));
    pintarVisible();
  }

  return { abrir: abrir, fila: fila, pintarAjustes: pintarAjustes, traer: traer };
})();
