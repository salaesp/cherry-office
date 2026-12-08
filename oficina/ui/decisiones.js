/* Ajustes › Decisiones: lo que la oficina propuso hacer y qué opinó el juez. Arriba, el interruptor «El juez decide»
   (PUT /api/decisiones/modo, por oficina): apagado, el juez está en modo observador y opina (lo haría sin preguntarte, o
   te preguntaría) pero NO cambia nada; prendido, lo reversible que deja pasar se hace solo («Lo hizo solo») y se puede
   deshacer desde la propuesta. Lo irreversible siempre te lo pregunta. En cada decisión le podés enseñar cómo la querías: sin que te pregunte, o preguntándote
   (aprobar no le dice eso). El juez ve esos casos primero cuando llega uno parecido.
   La pantalla: «Lo que aprendió» (lo enseñado agrupado por herramienta: crece por herramientas, no por casos, con una
   barrita verde/azul), «Últimas» (las 10 más nuevas) y «Ver todas las decisiones» (otra pantalla: buscador, por día, de a
   30). Lo enseñado se marca con un puntito sobre el ícono de la fila: verde con tilde (sin preguntar) o azul con signo de
   pregunta (que pregunte). Tocar una herramienta de «Lo que aprendió» abre «Ver todas» filtrada a lo enseñado de esa.
   API: GET /api/decisiones (?limite, ensenada=1|0, herramienta, q, antes=<id>), GET /api/decisiones/resumen (con `todas`),
   GET /api/decisiones/aprendido, POST /api/decisiones/:id/criterio {criterio: directo|preguntar|null},
   GET|PUT /api/decisiones/reglas ({herramienta, texto}: la regla escrita de una herramienta, que el juez ve antes que los
   casos; se edita arriba de «Ver todas» filtrada a esa herramienta),
   POST /api/decisiones/:id/piso {liberar: bool},
   POST /api/decisiones/:id/revocar {revocada?, nota?}, GET|PUT /api/decisiones/modo {modo: observador|activo}. */
window.App = window.App || {};
App.Decisiones = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  var JUEZ = { ejecutar: 'lo habría hecho sin preguntarte', preguntar: 'te habría preguntado' };
  var VOS = { aprobada: 'Lo aprobaste', descartada: 'Lo descartaste', pendiente: 'Esperando tu respuesta' };
  /* lo que se hizo solo (el juez la dejó pasar con el interruptor prendido) */
  var JUEZ_AUTO = 'Lo hizo solo';
  /* quién pidió el trabajo del que salió la acción (lo sabe la oficina, no lo cuenta el agente) */
  var PEDIDO = { persona: 'Lo pediste vos', automatico: 'Automático' };
  var PUNTO = {
    directo: { tono: 'ok', icono: 'ok', texto: 'Le enseñaste: sin preguntar' },
    preguntar: { tono: 'info', icono: 'pregunta', texto: 'Le enseñaste: que pregunte' }
  };
  var ULTIMAS = 10, PAGINA = 30;

  function sub(d) {
    var juez = d.clase === 'irreversible'
      ? (d.motivoPiso === 'invitados' ? 'Siempre te pregunta (invita o le avisa a otras personas)' : 'Siempre te pregunta (sale al exterior o mueve plata)')
      : d.auto ? JUEZ_AUTO + (d.revocada ? ' y lo deshiciste' : '')
      : d.veredicto ? 'El juez ' + JUEZ[d.veredicto] : d.reclasificada ? 'El juez no la vio (antes la decidía el piso)'
      : d.razon ? 'El juez no pudo opinar' : 'El juez todavía no opinó';
    if (d.auto) return (PEDIDO[d.pedido] ? PEDIDO[d.pedido] + ' · ' : '') + juez;
    return (PEDIDO[d.pedido] ? PEDIDO[d.pedido] + ' · ' : '') + juez + ' · ' + VOS[d.resultado] + (d.revocada ? ' · revocada' : '');
  }

  /* el puntito sobre el ícono de una fila (App.fila ya armada) */
  function ponerPunto(f, criterio) {
    var p = PUNTO[criterio], m = p && f.querySelector('.fila-marca');
    if (!m) return f;
    m.classList.add('dec-con-punto');
    m.appendChild(h('span.dec-punto.' + p.tono, { title: p.texto, 'aria-label': p.texto }, App.icono(p.icono)));
    return f;
  }

  /* «mcp__Gastienzos__add_expense» → {accion: 'Add expense', app: 'Gastienzos'} */
  function nombreHerramienta(n) {
    var t = App.humano.herramienta(n), i = t.indexOf(': ');
    if (i < 0) return { accion: t, app: '' };
    var a = t.slice(i + 2);
    return { accion: a.charAt(0).toUpperCase() + a.slice(1), app: t.slice(0, i) };
  }

  /* el título del día: Hoy, Ayer, el día de la semana (esta semana) o la fecha */
  function tituloDia(iso) {
    var d = new Date(iso), hoy = new Date();
    var cero = function (x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
    var dias = Math.round((cero(hoy) - cero(d)) / 86400000);
    if (dias <= 0) return 'Hoy';
    if (dias === 1) return 'Ayer';
    var t = dias < 7 ? d.toLocaleDateString('es', { weekday: 'long' })
      : d.toLocaleDateString('es', d.getFullYear() === hoy.getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function pintar(crear) {
    var vivo = true, A = App.Ajustes, todas = null;
    var filas = {};               // id de la decisión → sus filas en pantalla (en «Últimas» y en «Ver todas»)
    var arriba = null;            // {cabeza, aprendio}: lo de arriba de la pantalla, para ponerlo al día sin redibujar
    var hj = crear({ titulo: 'Decisiones', ancho: 720, alCerrar: function () { vivo = false; if (todas) todas.cerrar(); } });
    var cont = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);
    App.add(cont, App.cargando('Trayendo las decisiones…'));

    function cargar() {
      return Promise.all([App.api.get('/api/decisiones', { limite: String(ULTIMAS) }), App.api.get('/api/decisiones/resumen'),
        App.api.get('/api/decisiones/aprendido')]).then(function (r) {
        if (!vivo) return;
        err.textContent = '';
        dibujar(r[0].decisiones || [], r[1] || {}, r[2].grupos || []);
      }).catch(function (e) { if (vivo) { App.vaciar(cont); err.textContent = e.message || String(e); } });
    }
    /* después de cambiar algo (desde esta pantalla o desde «Ver todas»), se ponen al día las dos */
    function refrescar() { if (todas) todas.recargar(); return cargar(); }
    function fallo(e) { err.textContent = e.message || String(e); if (todas) todas.error(e); }
    /* enseñar o revocar cambia UNA decisión: se cambia su fila donde esté (sin vaciar las listas ni mover el scroll) y
       se ponen al día, por detrás, el resumen del juez y «Lo que aprendió» */
    function cambiada(d) {
      (filas[d.id] || []).forEach(function (f) { if (f.isConnected) f.replaceWith(fila(d)); });
      filas[d.id] = (filas[d.id] || []).filter(function (f) { return f.isConnected; });
      if (!arriba) return cargar();
      return Promise.all([App.api.get('/api/decisiones/resumen'), App.api.get('/api/decisiones/aprendido')]).then(function (r) {
        if (vivo && arriba) pintarArriba(r[0] || {}, r[1].grupos || []);
      }).catch(fallo);
    }

    function revocar(d) {
      var nueva = !d.revocada;
      App.api.post('/api/decisiones/' + d.id + '/revocar', { revocada: nueva }).then(function (r) {
        App.guardado(nueva ? 'Revocada.' : 'Se quitó la revocación.');
        return r && r.decision ? cambiada(r.decision) : refrescar();
      }).catch(fallo);
    }

    function ensenar(d, criterio) {
      App.api.post('/api/decisiones/' + d.id + '/criterio', { criterio: criterio }).then(function (r) {
        App.guardado(criterio ? 'El juez lo va a tener en cuenta.' : 'Listo, lo olvidó.');
        return r && r.decision ? cambiada(r.decision) : refrescar();
      }).catch(fallo);
    }

    /* la razón del juez, en una alerta; desde ahí también se le puede volver a preguntar */
    function porQue(d) {
      var tit = d.veredicto ? 'El juez ' + JUEZ[d.veredicto] : 'El juez no pudo opinar';
      var quien = { persona: ' Sabía que lo pediste vos.', automatico: ' Sabía que vino de algo automático.' }[d.pedido] || '';
      App.confirmar(tit, '«' + d.razon + '»' + quien, 'Volver a juzgar').then(function (si) { if (si) juzgar(d); });
    }
    /* le vuelve a preguntar al juez (espera su respuesta) y muestra qué dijo ahora */
    function juzgar(d) {
      App.guardado('Preguntándole al juez…');
      App.api.post('/api/decisiones/' + d.id + '/juzgar').then(function (r) {
        var n = r.decision;
        cambiada(n);
        App.guardado(n.veredicto ? 'Ahora el juez ' + JUEZ[n.veredicto] + '. El porqué está en su ⋯.' : 'El juez no pudo opinar.');
      }).catch(fallo);
    }

    /* «Esto no sale al exterior»: saca la herramienta del piso en esta oficina (desde ahí la juzga el juez); lo que invite o
       avise a otras personas lo sigue frenando el piso. `liberar` false la vuelve a poner. */
    function piso(d, liberar) {
      var corto = String(d.herramienta || '').split('__').pop();
      var ir = function () {
        return App.api.post('/api/decisiones/' + d.id + '/piso', { liberar: liberar }).then(function () {
          App.guardado(liberar ? 'Listo: desde ahora lo juzga el juez.' : 'Listo: te lo vuelve a preguntar siempre.');
          return refrescar();
        }).catch(fallo);
      };
      if (!liberar) return ir();
      App.confirmar('¿Que el juez decida «' + corto + '»?',
        'Hasta ahora te lo preguntaba siempre porque el nombre parece algo que sale al exterior o mueve plata. Desde ahora lo juzga el juez (y le podés enseñar). Si alguna vez invita o le avisa a otras personas, te lo sigue preguntando siempre.',
        'Que lo juzgue el juez').then(function (si) { if (si) ir(); });
    }

    /* lo que el piso frena por invitar o avisar a otros no se puede liberar ni enseñar; lo que frena por el nombre de la
       herramienta, sí se puede liberar */
    function menu(d) {
      var m = [];
      if (d.clase === 'irreversible' && d.motivoPiso === 'herramienta') {
        m.push({ texto: 'Esto no sale al exterior', nota: 'que lo juzgue el juez', accion: function () { piso(d, true); } });
      }
      if (d.clase !== 'irreversible') {
        var op = function (c, texto) { return { texto: texto, icono: PUNTO[c].icono, nota: d.criterio === c ? 'Elegido' : '', accion: function () { if (d.criterio !== c) ensenar(d, c); } }; };
        m.push({ titulo: '¿Cómo lo querías?' }, op('directo', 'Sin que me pregunte'), op('preguntar', 'Que me pregunte'));
        if (d.criterio) m.push({ texto: 'Olvidar lo que le enseñé', accion: function () { ensenar(d, null); } });
        var nh = nombreHerramienta(d.herramienta);
        m.push('-', { texto: 'Escribirle una regla', nota: nh.accion, icono: 'regla', accion: function () { abrirTodas({ herramienta: d.herramienta, nombre: nh.accion }); } });
        /* por qué opinó lo que opinó (su razón), y volver a preguntarle con lo enseñado y la regla de hoy */
        m.push('-');
        if (d.razon) m.push({ texto: 'Por qué opinó así', icono: 'pregunta', accion: function () { porQue(d); } });
        m.push({ texto: 'Volver a juzgar', nota: 'con lo que le enseñaste hoy', icono: 'recargar', accion: function () { juzgar(d); } });
      }
      if (d.liberada && d.clase !== 'irreversible') m.push('-', { texto: 'Que me pregunte siempre con esta herramienta', accion: function () { piso(d, false); } });
      if (d.revocada) m.push('-', { texto: 'Quitar la revocación', icono: 'cerrar', accion: function () { revocar(d); } });
      return m.length ? m : null;
    }

    function fila(d) {
      var f = App.fila({ marca: d.clase === 'irreversible' ? 'escudo' : 'regla', titulo: d.resumen, sub: sub(d), mas: menu(d) });
      (filas[d.id] = (filas[d.id] || []).filter(function (x) { return x.isConnected; })).push(f);
      return d.criterio ? ponerPunto(f, d.criterio) : f;
    }

    /* una herramienta de «Lo que aprendió»: el puntito es el del criterio que más tiene; la barrita, la proporción */
    function filaAprendido(g) {
      var n = nombreHerramienta(g.herramienta), partes = [];
      if (g.directo) partes.push(h('b.dec-t-ok', g.directo + ' sin preguntar'));
      if (g.preguntar) partes.push(h('b.dec-t-info', g.preguntar + ' que pregunte'));
      if (g.regla) partes.push(h('span', partes.length ? 'con tu regla' : 'Tu regla escrita'));
      var bajada = h('span', n.app ? n.app + ' · ' : null, partes.map(function (x, i) { return i ? [' · ', x] : x; }));
      var f = App.fila({ marca: 'regla', titulo: n.accion, sub: bajada, title: App.humano.herramienta(g.herramienta),
        etiqueta: 'Ver lo que le enseñaste de ' + n.accion,
        alTocar: function () { abrirTodas({ herramienta: g.herramienta, nombre: n.accion }); } });
      f.querySelector('.fila-txt').appendChild(h('div.dec-barra', { 'aria-hidden': 'true' },
        g.directo ? h('span.ok', { style: { flex: String(g.directo) } }) : null,
        g.preguntar ? h('span.info', { style: { flex: String(g.preguntar) } }) : null));
      return g.directo || g.preguntar ? ponerPunto(f, g.directo >= g.preguntar ? 'directo' : 'preguntar') : f;
    }

    /* el interruptor «El juez decide»: se guarda al tocarlo (con deshacer en el aviso) */
    function interruptorJuez(r) {
      var activo = r.modo === 'activo';
      var ayuda = h('span');
      function pintarAyuda(si) {
        ayuda.textContent = r.apagado ? 'Está apagado en este servidor.'
          : si ? 'Lo que se puede deshacer y no hace falta preguntarte se hace solo.' : 'Ahora solo opina: todo pasa por tu aprobación.';
      }
      function poner(si, silencioso) {
        err.textContent = '';
        pintarAyuda(si); sel.poner(si);
        App.guardando(function () {
          return App.api.put('/api/decisiones/modo', { modo: si ? 'activo' : 'observador' }).then(function () {
            r.modo = si ? 'activo' : 'observador';
            if (!silencioso) App.guardado(si ? 'El juez decide lo reversible.' : 'El juez vuelve a solo opinar.', function () { poner(!si, true); });
          });
        }, { alFallar: function () { pintarAyuda(r.modo === 'activo'); sel.poner(r.modo === 'activo'); } });
      }
      var sel = App.interruptor(activo, function (si) { poner(si); }, 'El juez decide', !!r.apagado);
      pintarAyuda(activo);
      return A.grupo(null, [App.ajuste('El juez decide', ayuda, sel)],
        'Lo que sale al exterior, mueve plata o invita a otros te lo pregunta siempre. Lo que haga solo lo podés deshacer desde la propuesta.');
    }

    /* la cabecera (el interruptor y cuánto acierta el juez) y «Lo que aprendió»; si ya estaban, se reemplazan en su lugar */
    function pintarArriba(r, grupos) {
      var resueltas = r.ejecutarSabidas || 0;
      /* de lo que hizo (o habría hecho) sin preguntarte: cuánto acertó y, si hizo cosas solas, cuántas deshiciste */
      var medida = resueltas ? 'Acertó ' + Math.round((r.aciertoEjecutar || 0) * 100) + '% de ' + App.plural(resueltas, 'caso', 'casos')
        : 'Todavía no hay suficientes casos para medirlo';
      var solo = r.auto ? 'hizo ' + r.auto + (r.auto === 1 ? ' sola' : ' solas') + (r.deshechas ? ', deshiciste ' + r.deshechas : '') : '';
      var cabeza = h('div.aj-bloques', interruptorJuez(r), A.lista(null, [App.fila({ marca: 'escudo', titulo: 'Cuánto acierta', sub: medida + (solo ? ' · ' + solo : '') })]));
      var casos = grupos.reduce(function (s, g) { return s + g.directo + g.preguntar; }, 0);
      var aprendio = grupos.length ? A.lista('Lo que aprendió', grupos.map(filaAprendido),
        'Lo que le enseñaste, por tipo de acción. Tocá una para ver los casos y escribirle una regla en tus palabras.', { cuenta: App.plural(casos, 'caso', 'casos') }) : h('div');
      if (arriba) { arriba.cabeza.replaceWith(cabeza); arriba.aprendio.replaceWith(aprendio); }
      arriba = { cabeza: cabeza, aprendio: aprendio };
      return arriba;
    }

    function dibujar(lista, r, grupos) {
      App.vaciar(cont);
      arriba = null;
      if (!lista.length) {
        App.add(cont, interruptorJuez(r), App.vacio('escudo', 'Todavía no hay decisiones', 'Cuando un agente proponga una acción, queda registrada acá con lo que opinó el juez.'));
        return;
      }
      var ar = pintarArriba(r, grupos), cabeza = ar.cabeza, aprendio = ar.aprendio;
      var total = r.todas || lista.length;
      var ver = total > lista.length || grupos.length
        ? h('button.btn.dec-ver', { type: 'button', onclick: function () { abrirTodas(null); } }, 'Ver todas las decisiones', h('small', String(total)), App.icono('flecha'))
        : null;
      App.add(cont, cabeza, aprendio,
        h('div', A.lista('Últimas', lista.map(fila),
          'En el ⋯ de cada una le enseñás si la querías sin que te pregunte: el puntito verde (✓) es «sin preguntar» y el azul (?) «que pregunte». El escudo es lo que siempre te pregunta; si no sale al exterior, desde su ⋯ se lo podés pasar al juez.'),
          ver ? h('div', { style: { marginTop: '12px' } }, ver) : null));
    }

    /* «Ver todas las decisiones»: otra pantalla (encima en la compu, una pantalla más en el celular) con un buscador, por
       día y de a 30 (trae más al llegar abajo). `filtro` {herramienta, nombre}: solo lo enseñado de esa herramienta, con
       una pastilla para sacarlo. */
    function abrirTodas(filtro) {
      if (todas) todas.cerrar();
      var hp = App.empujar(hj, { titulo: 'Todas las decisiones', ancho: 720, alCerrar: function () { if (todas === yo) todas = null; obs.disconnect(); } });
      var buscar = h('input.campo', { type: 'search', placeholder: 'Buscar «verdulería», «Steam», «mail»…', 'aria-label': 'Buscar en las decisiones' });
      var pastilla = h('div'), regla = h('div'), lista = h('div.aj-bloques'), mas = h('div.dec-mas'), e2 = h('div.error-txt');
      /* el buscador va envuelto: .aj-bloques esconde lo :empty, y un <input> siempre lo es */
      var cuerpo = A.bloques([h('div.dec-arriba', buscar, pastilla), regla, lista, mas, e2]);
      App.add(hp.cuerpo, cuerpo);
      var estado = { q: '', ultimo: null, fin: false, pidiendo: 0, cajas: {}, hay: 0 };
      var obs = new IntersectionObserver(function (xs) { if (xs.some(function (x) { return x.isIntersecting; })) traer(); });
      var reloj = 0;
      buscar.addEventListener('input', function () { clearTimeout(reloj); reloj = setTimeout(function () { estado.q = buscar.value.trim(); reiniciar(); }, 300); });

      /* la regla escrita de la herramienta filtrada: el juez la lee antes que los casos y manda sobre ellos. Guardada se ve
         como una fila más (con el libro), y se cambia o se borra desde su ⋯; sin regla, una fila para escribirla. */
      function pintarRegla() {
        App.vaciar(regla);
        if (!filtro) return;
        var f = filtro, guardado = '';
        var caja = h('div');
        var ayuda = 'El juez la lee antes que los casos y manda sobre ellos. Sabe si lo pediste vos o si vino de algo automático, y ve el origen y los datos (la cuenta, el monto).';
        App.add(regla, App.seccion('Tu regla', [caja, h('div.ayuda', ayuda)]));
        function mostrar() {
          App.vaciar(caja);
          if (!guardado) {
            App.add(caja, App.caja([App.fila({ marca: 'libro', titulo: 'Escribile una regla', sub: 'En tus palabras: cuándo hacerlo sin preguntarte y cuándo no', alTocar: editar })]));
            return;
          }
          App.add(caja, App.caja([App.fila({ marca: 'libro', tono: 'info', clase: 'dec-regla-fila', titulo: guardado, sub: 'Tu regla para ' + f.nombre,
            mas: [{ texto: 'Cambiar', icono: 'lapiz', accion: editar }, { texto: 'Borrar la regla', icono: 'papelera', accion: borrar }] })]));
        }
        function guardar(texto, alFallar) {
          return App.api.put('/api/decisiones/reglas', { herramienta: f.herramienta, texto: texto }).then(function (r) {
            if (filtro !== f) return;
            guardado = r.regla ? r.regla.texto : '';
            App.guardado(guardado ? 'Guardada: el juez la usa desde la próxima.' : 'Listo: borraste la regla.');
            mostrar();
            refrescar();
          }).catch(function (e) { if (alFallar) alFallar(); e2.textContent = e.message || String(e); });
        }
        function borrar() {
          App.confirmar('¿Borrar tu regla para «' + f.nombre + '»?', 'El juez vuelve a guiarse solo por los casos que le enseñaste.', 'Borrar').then(function (si) { if (si) guardar(''); });
        }
        function editar() {
          App.vaciar(caja);
          var txt = h('textarea.campo.dec-regla', { rows: 4, maxlength: 1000, 'aria-label': 'Tu regla para ' + f.nombre,
            placeholder: 'Por ejemplo: «Directo si lo pido yo, o si viene solo de la cuenta Wallbit. Si no se sabe de qué cuenta es, preguntame.»' });
          txt.value = guardado;
          var ok = h('button.btn.chico.primario', { type: 'button', disabled: true, onclick: function () {
            ok.disabled = true;
            guardar(txt.value, function () { ok.disabled = false; });
          } }, 'Guardar');
          var cancelar = h('button.btn.chico', { type: 'button', onclick: mostrar }, 'Cancelar');
          txt.addEventListener('input', function () { ok.disabled = txt.value.trim() === '' || txt.value.trim() === guardado; });
          App.add(caja, txt, h('div.dec-regla-pie', cancelar, ok));
          txt.focus();
        }
        App.api.get('/api/decisiones/reglas', { herramienta: f.herramienta }).then(function (r) {
          if (filtro !== f) return;
          var x = (r.reglas || [])[0];
          guardado = x ? x.texto : '';
          mostrar();
        }).catch(function (e) { e2.textContent = e.message || String(e); });
      }
      function pintarPastilla() {
        pintarRegla();
        App.vaciar(pastilla);
        if (!filtro) return;
        App.add(pastilla, h('button.dec-filtro', { type: 'button', title: 'Sacar el filtro', onclick: function () { filtro = null; pintarPastilla(); reiniciar(); } }, 'Lo enseñado de «' + filtro.nombre + '»', App.icono('cerrar')));
      }
      function reiniciar() {
        estado.ultimo = null; estado.fin = false; estado.cajas = {}; estado.hay = 0; estado.pidiendo++;
        App.vaciar(lista); App.vaciar(mas); e2.textContent = '';
        App.add(lista, App.cargando('Trayendo las decisiones…'));
        traer(true);
      }
      function traer(primera) {
        if (estado.fin || (estado.cargando && !primera)) return;
        var yoPido = estado.pidiendo, q = { limite: String(PAGINA) };
        if (estado.q) q.q = estado.q;
        if (filtro) { q.herramienta = filtro.herramienta; q.ensenada = '1'; }
        if (estado.ultimo) q.antes = String(estado.ultimo);
        estado.cargando = true;
        App.api.get('/api/decisiones', q).then(function (r) {
          if (yoPido !== estado.pidiendo) return;
          estado.cargando = false;
          if (!estado.ultimo) App.vaciar(lista);
          var ds = r.decisiones || [];
          ds.forEach(function (d) {
            var dia = tituloDia(d.creada), c = estado.cajas[dia];
            if (!c) { c = estado.cajas[dia] = App.caja([]); App.add(lista, App.seccion(dia, c)); }
            c.appendChild(fila(d));
          });
          estado.hay += ds.length;
          if (ds.length) estado.ultimo = ds[ds.length - 1].id;
          estado.fin = ds.length < PAGINA;
          App.vaciar(mas);
          if (!estado.hay) App.add(lista, App.vacio('buscar', 'No hay nada', estado.q ? 'Ninguna decisión dice «' + estado.q + '».' : 'Todavía no hay decisiones acá.'));
          else if (!estado.fin) { mas.textContent = 'Trayendo más al llegar abajo…'; obs.observe(mas); }
          else obs.unobserve(mas);
        }).catch(function (e) {
          if (yoPido !== estado.pidiendo) return;
          estado.cargando = false;
          if (!estado.ultimo) App.vaciar(lista);
          e2.textContent = e.message || String(e);
        });
      }
      var yo = { cerrar: function () { hp.cerrar(); }, recargar: reiniciar, error: function (e) { e2.textContent = e.message || String(e); } };
      todas = yo;
      pintarPastilla();
      reiniciar();
    }
    cargar();
  }

  return { pintar: pintar };
})();
