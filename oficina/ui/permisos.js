/* Pedidos de permiso en vivo: cuando un agente quiere hacer algo que no tiene permitido (correr un comando,
   escribir un archivo fuera de sus notas) en un chat o en una reunión, Claude Code le pregunta a la oficina y el pedido llega con /api/actividad
   (`permisos`). Cada uno es una tarjeta arriba a la derecha de la maqueta: «Una vez», «Siempre» (guarda el permiso en el
   agente; se puede quitar en su pestaña Permisos) o «No». Si nadie responde a tiempo, el pedido vence y se rechaza.
   Los de las tareas (traen `tarea`) no vencen: la tarea queda esperando y retoma cuando se responden todos. */
window.App = window.App || {};
App.Permisos = (function () {
  'use strict';
  var h = App.h;
  var pila = null, lista = [], enviando = {}, firma = '';
  var QUE = { Bash: 'Quiere correr un comando', Edit: 'Quiere editar un archivo', Write: 'Quiere escribir un archivo',
    MultiEdit: 'Quiere editar un archivo', NotebookEdit: 'Quiere editar un notebook' };

  function aplicar(ps) {
    lista = ps || [];
    var f = lista.map(function (p) { return p.id; }).join(',') + '|' + Object.keys(enviando).join(',');
    if (f === firma && pila && pila.isConnected) return;
    firma = f;
    pintar();
  }

  function pintar(soloPila) {
    var vista = App.dom && App.dom.lienzo && App.dom.lienzo.parentNode; if (!vista) return;
    if (!pila || !vista.contains(pila)) { pila = h('div.permisos-pila'); vista.appendChild(pila); }
    App.vaciar(pila);
    /* con la lista abierta en la Bandeja, las tarjetas van ahí y no flotando */
    var modo = App.modoDerecho && App.modoDerecho();
    if (modo === 'permisos') pintarPanel();
    else if (modo === 'parte') { if (!soloPila && App.Parte && App.Parte.recargar) App.Parte.recargar(); }
    /* con la lista de Hoy abierta (hoy.js, sube del botón Bandeja del dock), van ahí arriba de todo y no flotan. Los de la charla abierta van adentro de
       la charla, debajo de lo que está haciendo el agente (agente.js), y no flotan */
    var enCharla = pintarEnCharlas();
    if (modo !== 'permisos' && modo !== 'parte' && !(App.Hoy && App.Hoy.muestraPermisos())) lista.forEach(function (p) { if (!enCharla[p.id]) pila.appendChild(tarjeta(p)); });
    if (App.Hoy && App.Hoy.permisos) App.Hoy.permisos(lista);
    if (App.Nav && App.Nav.seccion && App.Nav.seccion() === 'bandeja') App.Nav.pintarLista();
  }

  /* los pedidos de una charla (agente y sesión) */
  function deCharla(agente, sid) { return sid ? lista.filter(function (p) { return p.agente === agente && p.sid === sid; }) : []; }
  /* llena cada lugar de la charla abierta que espera sus permisos; devuelve los ids que quedaron ahí */
  function pintarEnCharlas() {
    var puestos = {};
    [].forEach.call(document.querySelectorAll('.permisos-charla'), function (c) {
      App.vaciar(c);
      deCharla(c.getAttribute('data-agente'), c.getAttribute('data-sid')).forEach(function (p) { c.appendChild(tarjeta(p)); puestos[p.id] = true; });
    });
    if (App.Agente && App.Agente.alCambiarPermisos) App.Agente.alCambiarPermisos();
    return puestos;
  }

  /* ---------------- Bandeja › Te piden permiso ---------------- */
  function panelAbierto() { return App.modoDerecho && App.modoDerecho() === 'permisos'; }
  function abrirPanel() {
    App.abrirDerecho('permisos');
    pintar();
  }
  function pintarPanel() {
    var cuerpo = h('div.der-cuerpo');
    App.add(App.vaciar(App.dom.derecho),
      App.cabPanel({ icono: 'escudo', titulo: 'Te piden permiso', sub: lista.length ? (lista.length === 1 ? '1 pedido' : lista.length + ' pedidos') : 'Todo al día' }),
      cuerpo);
    if (!lista.length) {
      cuerpo.appendChild(App.vacio('escudo', 'Nadie te pide permiso', 'Cuando un agente quiera hacer algo que no tiene permitido (correr un comando, escribir fuera de su carpeta), el pedido aparece acá.',
        [h('button.btn', { onclick: function () { App.Ajustes.abrir('permisos'); } }, 'Cuánto te preguntan')]));
      return;
    }
    cuerpo.appendChild(h('div.permisos-lista', lista.map(tarjeta)));
  }

  /* «correr git pull», «escribir en notas/x»: lo que guarda «Siempre», en palabras (la regla cruda va en el title) */
  function textoGrupo(g) {
    return g.tipo === 'correr' ? 'correr ' + g.texto : g.tipo === 'escribir' ? 'escribir en ' + g.texto : g.texto.charAt(0).toLowerCase() + g.texto.slice(1);
  }
  function queQuiere(p) {
    if (QUE[p.herramienta]) return QUE[p.herramienta];
    if (p.herramienta === 'mcp__hq__api') return 'Quiere usar un secreto';
    if (p.herramienta === 'mcp__hq__comando') return 'Quiere correr un comando con un secreto';
    return 'Quiere usar ' + App.humano.herramienta(p.herramienta);
  }

  /* la tarjeta de la charla (App.Tarjetas.caja): el escudo, «Ana pide permiso» y «Te espera»; qué quiere hacer y el comando
     tal cual; abajo «No» (sin relleno), «Permitir siempre» y «Permitir una vez» a la derecha, relleno. Igual en la charla,
     en la pila flotante de la oficina, en Hoy y en la Bandeja. */
  function tarjeta(p) {
    var a = App.agente(p.agente) || { nombre: App.humano.quien(p.agente) };
    var ocupado = !!enviando[p.id];
    var reglas = p.reglas || [];
    var grupos = App.humano.reglas(reglas), siempre = grupos.map(textoGrupo).join(' · ');
    function boton(sel, texto, decision, titulo) {
      return h('button.btn.chico' + sel, { disabled: ocupado, title: titulo || '', onclick: function () { responder(p, decision).catch(function () {}); } }, texto);
    }
    return App.Tarjetas.caja({ clase: 'permiso', icono: 'escudo', titulo: a.nombre + ' pide permiso', estado: 'te_espera',
      cuerpo: [
        h('div', queQuiere(p) + (p.tarea ? ' para la tarea «' + p.tarea + '»: sigue cuando respondas.' : '.')),
        p.descripcion ? h('div.tj-nota', p.descripcion) : null,
        h('code.permiso-det', p.detalle),
        h('div.tj-nota', { title: reglas.join(' · ') }, reglas.length ? 'Siempre: ' + siempre : 'Esto solo se puede permitir una vez.')],
      botones: [
        boton('.fantasma', 'No', 'rechazar'),
        /* si no se puede guardar como permiso fijo, el botón no está (y la nota de arriba lo dice una sola vez) */
        reglas.length ? boton('', 'Permitir siempre', 'siempre', 'Siempre: ' + siempre) : null,
        boton('.primario', 'Permitir una vez', 'una_vez')].filter(Boolean) });
  }

  function responder(p, decision) {
    enviando[p.id] = true; pintar();
    var fallo = null;
    return App.api.post('/api/permisos/' + encodeURIComponent(p.id), { decision: decision }).then(function (r) {
      var ag = App.agente(p.agente);
      if (ag && r && r.reglas) ag.reglas = r.reglas;
      lista = lista.filter(function (x) { return x.id !== p.id; });
      if (p.tarea && r && r.retoma) App.aviso('«' + p.tarea + '» sigue con lo que respondiste.');
      else if (decision === 'siempre') App.aviso('Listo: ' + ((App.agente(p.agente) || {}).nombre || p.agente) + ' ya no te va a preguntar por esto.');
    }).catch(function (e) {
      lista = lista.filter(function (x) { return x.id !== p.id; });
      App.aviso(e.message, true);
      fallo = e;
    }).then(function () {
      delete enviando[p.id]; firma = ''; pintar();
      if (App.Actividad) App.Actividad.ya();
      if (fallo) throw fallo;   // para «Aprobar todo» (agente.js): el aviso ya salió
    });
  }

  /* ---------------- modo de permisos (toda la app) ----------------
     «Automático»: un clasificador de Claude Code revisa cada acción y solo llega una tarjeta con lo dudoso.
     «Preguntarme siempre»: lo que el agente no tiene permitido llega como tarjeta (o se rechaza si nadie mira).
     La primera vez que se abre la app (`modo_permisos` null en /api/estado) se pide elegir; después se cambia desde
     Ajustes › Permisos de los agentes. Se guarda con PUT /api/preferencias y vale desde la próxima corrida de cada agente. */
  var MODOS = [
    { id: 'auto', titulo: 'Automático', nota: 'recomendado',
      bajada: 'Claude deja pasar lo razonable y te pregunta lo dudoso.' },
    { id: 'preguntar', titulo: 'Preguntarme siempre',
      bajada: 'Cada comando o archivo te llega para aprobar. Las tareas programadas te esperan.' },
  ];
  var PREGUNTA = '¿Cuánto querés que te pregunten los agentes?';

  /* Las dos opciones en una caja agrupada, una línea cada una y una marca en la elegida (como una lista de iOS).
     `alElegir(id)` se llama al tocar la que no estaba elegida. Devuelve el nodo con .valor() y .poner(id). */
  function opcionesModo(actual, alElegir) {
    var valor = actual;
    var filas = MODOS.map(function (m) {
      return h('button.modo-op', { type: 'button', role: 'radio', onclick: function () {
        if (valor === m.id) return;
        valor = m.id; pintar();
        if (alElegir) alElegir(valor);
      } }, h('span.modo-ck', App.icono('ok')), h('span.modo-txt', h('b', m.titulo + (m.nota ? ' · ' + m.nota : '')), h('small', m.bajada)));
    });
    function pintar() {
      filas.forEach(function (b, i) { var si = MODOS[i].id === valor; b.classList.toggle('sel', si); b.setAttribute('aria-checked', si ? 'true' : 'false'); });
    }
    pintar();
    var el = h('div.modo-caja', { role: 'radiogroup', 'aria-label': 'Modo de permisos' }, filas);
    el.valor = function () { return valor; };
    el.poner = function (v) { valor = v; pintar(); };
    return el;
  }
  function avisoAutomatico() {
    return App.avisoCaja('aviso', [
      h('b', 'En automático tené en cuenta que:'),
      h('ul',
        h('li', 'Un agente puede escribir archivos de la oficina fuera de su carpeta si a Claude le parece razonable para la tarea.'),
        h('li', 'Las tareas programadas avanzan solas, sin esperarte, salvo en lo que Claude frene.'),
        h('li', 'Cada acción pasa por una revisión extra de Claude: suma un poco de costo y de tiempo.'),
        h('li', 'Lo que sale de la oficina (mandar un mail, publicar, gastar) sigue siendo una propuesta que aprobás vos.'))]);
  }
  /* La nota corta de abajo de las opciones, con «Más información» que despliega en el lugar el detalle de siempre: qué
     hacen los agentes en tu compu y las advertencias del modo automático. `antes`: texto que va adelante (Ajustes). */
  function notaModo(antes, despues) {
    var abierta = false;
    var detalle = h('div.modo-detalle', { hidden: true },
      h('p', 'Los agentes corren comandos y escriben archivos en tu compu para hacer su trabajo. Con «Preguntarme siempre», lo que no tengan permitido te llega como tarjeta (o se rechaza si nadie mira).'),
      avisoAutomatico(),
      despues ? h('p', despues) : null);
    var boton = h('button.enlace', { type: 'button', 'aria-expanded': 'false', onclick: function () {
      abierta = !abierta; detalle.hidden = !abierta;
      boton.textContent = abierta ? 'Menos información' : 'Más información';
      boton.setAttribute('aria-expanded', abierta ? 'true' : 'false');
    } }, 'Más información');
    return h('div.modo-pie', h('p.modo-ayuda', antes ? antes + ' ' : null, 'Lo que sale de la oficina (mandar un mail, publicar, gastar) siempre lo aprobás vos. ', boton), detalle);
  }

  /* `alGuardar(modo)` (opcional): avisa a quien la abrió. Es la ventana de la primera vez (con «Empezar»);
     después se cambia desde Ajustes, adentro de la sección (pintarModo). */
  function elegirModo(actual, primeraVez, alGuardar) {
    var elegido = actual || 'auto';
    var hj = App.hoja({ titulo: primeraVez ? 'Antes de empezar' : 'Permisos de los agentes', ancho: 420, modal: !!primeraVez, clase: 'hoja-modo' });
    var err = h('div.error-txt');
    App.add(hj.cuerpo,
      h('div.modo-preg', PREGUNTA),
      /* con OpenCode el automático no existe: se elige igual (vale al volver a Claude Code) y se avisa */
      App.notaSoloClaude ? App.notaSoloClaude('El modo automático es de Claude Code: con OpenCode, lo que no está permitido se te pregunta siempre.') : null,
      opcionesModo(elegido, function (id) { elegido = id; }),
      notaModo(null, 'Lo podés cambiar cuando quieras desde Ajustes › Agentes e IA › Permisos.'),
      err);
    var guardar = h('button.btn.primario', { autofocus: true, onclick: function () {
      guardar.disabled = true; err.textContent = '';
      App.api.put('/api/preferencias', { modo_permisos: elegido }).then(function () {
        if (App.E && App.E.estado) App.E.estado.modo_permisos = elegido;
        hj.cerrar();
        App.aviso(elegido === 'auto' ? 'Modo automático activado.' : 'Te vamos a preguntar cada permiso.');
        if (alGuardar) alGuardar(elegido);
      }).catch(function (e) { guardar.disabled = false; err.textContent = e.message; });
    } }, primeraVez ? 'Empezar' : 'Guardar');
    App.add(hj.pie, primeraVez ? null : App.boton.cancelar(hj), App.boton.principal(guardar, { abajo: true }));
  }

  /** Ajustes › Permisos de los agentes: la misma pregunta y las dos opciones, que se guardan al tocarlas (con «Deshacer»).
      Con el molde de Ajustes: el título de grupo, la caja con las dos opciones y la nota debajo. `crear` es el de la
      ventana de Ajustes (App.hoja si no se pasa). */
  function pintarModo(crear) {
    var hj = (crear || App.hoja)({ titulo: 'Permisos de los agentes' });
    if (App.notaSoloClaude) App.add(hj.cuerpo, App.notaSoloClaude('El modo automático es de Claude Code: con OpenCode, lo que no está permitido se te pregunta siempre.'));
    var err = h('div.error-txt'), elegir = null;
    var actual = (App.E.estado && App.E.estado.modo_permisos) || null;
    function guardarModo(id, silencioso) {
      err.textContent = '';
      var antes = actual;
      return App.guardando(function () {
        return App.api.put('/api/preferencias', { modo_permisos: id }).then(function () {
          if (App.E && App.E.estado) App.E.estado.modo_permisos = id;
          actual = id;
          elegir.poner(id);
          if (!silencioso) App.guardado(id === 'auto' ? 'Modo automático.' : 'Te voy a preguntar cada permiso.', antes ? function () { elegir.poner(antes); guardarModo(antes, true); } : null);
        });
      }, { alFallar: function () { elegir.poner(actual); } });
    }
    elegir = opcionesModo(actual, function (id) { guardarModo(id); });
    App.add(hj.cuerpo,
      App.seccion('Cuánto te preguntan', h('div.aj-grupo', elegir, notaModo(null))), err);
    /* por si cambió desde otro lado, se vuelve a leer */
    App.api.get('/api/preferencias').then(function (r) {
      if (r.modo_permisos && r.modo_permisos !== actual) { actual = r.modo_permisos; elegir.poner(actual); }
    }).catch(function () {});
  }

  /** Desde el menú: lee lo guardado y abre la hoja. */
  function abrirModo(alGuardar) {
    App.api.get('/api/preferencias').then(function (r) { elegirModo(r.modo_permisos, false, alGuardar); }).catch(App.fallo);
  }

  if (App.on) App.on('actividad', function (r) { aplicar(r.permisos || []); });
  return { pendientes: function () { return lista.slice(); }, deCharla: deCharla, cuantos: function () { return lista.length; }, tarjeta: function (p) { return tarjeta(p); }, responder: responder, abrirPanel: abrirPanel, repintar: function () { pintar(true); }, elegirModo: elegirModo, abrirModo: abrirModo, pintarModo: pintarModo };
})();
