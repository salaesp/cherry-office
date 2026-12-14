/* Arranque, pantalla de inicio (sin oficina), estructura principal y barra lateral. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var E = App.E;
  var raiz = document.getElementById('raiz');
  var dom = {};

  /* ---------------- arranque ---------------- */
  /* Con OpenCode, los modelos y precios de cada nivel (Rápido, Equilibrado, Potente) para las etiquetas de toda la app */
  App.cargarNiveles = function () {
    // el medidor del plan de Claude se ve solo con Claude Code (uso.js): que se entere del cambio de motor
    if (App.Uso && App.Uso.repintar) App.Uso.repintar();
    if (!App.esOpenCode || !App.esOpenCode()) { E.motorNiveles = []; return Promise.resolve(); }
    return api.get('/api/motor').then(function (r) { E.motorNiveles = r.niveles || []; if (App.emit) App.emit('motor'); }).catch(function () {});
  };
  /* Al abrir: si el teléfono tiene la copia de la última vez (App.api.copia, base.js), la oficina se arma con ella al
     instante y después se rearma solo si lo que llega es distinto. El estado y la oficina se piden a la vez (van juntos en
     un lote): la oficina ya no espera a que vuelva el estado. Sin conexión, con la copia a la vista, queda un aviso. */
  function arrancar() {
    var cE = api.copia('/api/estado'), cO = cE && cE.oficina ? api.copia('/api/oficina') : null;
    var conCopia = !!(cO && cO.carpeta && cO.oficina && !(E.oficina && dom.app && document.body.contains(dom.app)));
    var copiaTexto = conCopia ? JSON.stringify(cO) : null;
    if (conCopia) {
      E.estado = cE;
      App.ponerFormatoHora(cE.formato_hora === '12' ? '12' : '24');
      montar(cO.carpeta, cO.oficina);
      if (App.Tiempos) App.Tiempos.montada(true);
      App.actualizando.empezar('oficina', api.copiaTs('/api/oficina'));
    }
    var pOf = api.get('/api/oficina').catch(function (e) { return { error: e }; });
    api.get('/api/estado').then(function (st) {
      E.estado = st;
      App.ponerFormatoHora(st.formato_hora === '12' ? '12' : '24');
      App.cargarNiveles();
      // la oficina en Docker: sin sesión de Claude, se la pide acá mismo (login-claude.js), antes que lo demás
      // (al terminar la página se recarga y sigue la pregunta de permisos: dos hojas a la vez se pisan)
      var pideLogin = App.LoginClaude.falta(st) && !arrancar.loginPreguntado;
      if (pideLogin) { arrancar.loginPreguntado = true; App.LoginClaude.abrir(); }
      // primera vez que se abre la app: elegir cómo piden permiso los agentes (se ve encima de lo que se monte)
      if (st.modo_permisos === null && !arrancar.modoPreguntado && !pideLogin) { arrancar.modoPreguntado = true; App.Permisos.elegirModo(null, true); }
      // App.Tiempos (tiempos.js): desde acá espera que la pantalla se calme para anotar cuánto tardó en abrir
      if (st.oficina) return pOf.then(function (r) {
        if (r.error) throw r.error;
        App.actualizando.terminar('oficina');
        if (!conCopia || JSON.stringify(r) !== copiaTexto) montar(r.carpeta, r.oficina);
        if (App.Tiempos) App.Tiempos.montada();
        precargar();
      });
      inicio();
      if (App.Tiempos) App.Tiempos.montada();
    }).catch(function (e) {
      App.actualizando.terminar('oficina');
      if (conCopia) { App.aviso('No me puedo conectar con la oficina: ' + e.message, true); return; }   // queda lo de la última vez
      App.vaciar(raiz).appendChild(h('div.inicio', App.vacio('alerta', 'No me puedo conectar con la oficina', e.message,
        [h('button.btn', { onclick: arrancar }, 'Reintentar')])));
    });
  }

  /* Ya abierta la oficina, por detrás: lo de las otras pestañas de abajo (Pendiente y Hecho), así al tocarlas se ven al
     instante con lo recién traído (queda como copia en el teléfono, App.api.copia). Una sola vez por apertura, cuando la
     pantalla ya se calmó; en la app de escritorio con la oficina en esta compu no hace falta (todo es local). */
  function precargar() {
    if (precargar.hecho || (App.nativo && App.nativo.disco)) return;
    precargar.hecho = true;
    var ir = function () {
      var get = function (r, q) { api.get(r, q).catch(function () {}); };
      get('/api/parte'); get('/api/charlas/pendientes');
      get('/api/entregas', { limite: 100 }); get('/api/entregas', { fijadas: 1, limite: 50 }); get('/api/biblioteca/entregables', { todos: 1 });
    };
    setTimeout(function () { if (window.requestIdleCallback) requestIdleCallback(ir, { timeout: 3000 }); else ir(); }, 1200);
  }

  /* ---------------- inicio ---------------- */
  /* Cómo empezar la oficina (crear, armar charlando, abrir, importar, traer de otra compu): solo en la pantalla de inicio.
     Hay una sola oficina por app; para empezar otra, primero se borra la que hay (Ajustes › General). */
  function opcionesOficina() {
    return [
      { icono: 'edificio', texto: 'Crear una oficina', bajada: 'Ponele nombre y elegí los departamentos.', accion: crearOficina },
      { icono: 'chispa', texto: 'Armar una oficina charlando', bajada: 'Tu secretaría te pregunta cómo trabajás y te propone departamentos, agentes y flujos.', accion: armarCharlando },
      { icono: 'carpeta', texto: 'Abrir una oficina existente', bajada: 'Buscá la carpeta de una oficina que ya tengas.', accion: abrirExistente },
      { icono: 'bajar', texto: 'Importar una oficina', bajada: 'Abrí un archivo .zip que alguien exportó desde Oficina.', accion: importarOficina },
      { icono: 'bajar', texto: 'Traer todo desde otra compu', bajada: 'Abrí la mudanza que armaste en tu compu anterior.', accion: importarMudanza },
    ];
  }

  /* La primera impresión de la app (o lo que queda después de borrar la oficina), con poco a la vista: qué es (una
     línea) y dos botones para empezar (crear, el principal; armarla charlando). Abrir una carpeta, importar un .zip o
     traer una mudanza van debajo, como enlaces. Lo que explica cada opción va en su `title`. */
  function inicio() {
    App.Oficina.finReunion && E.oficina && App.Oficina.finReunion();
    E.oficina = null; E.carpeta = null;
    var ops = opcionesOficina();
    var foto = h('div.inicio-foto');
    ['ana', 'tomi', 'sol', 'leo'].forEach(function (s) { foto.appendChild(App.retratoImg({ id: s, avatar: { semilla: s } }, 'inicio-cara', 320)); });
    var sinClaude = E.estado && !E.estado.claude && !(E.estado.motor && E.estado.motor.tipo === 'opencode');
    function boton(o, sel) { return h('button.btn' + (sel || ''), { type: 'button', title: o.bajada, onclick: o.accion }, App.icono(o.icono), o.texto); }
    function enlace(o) { return h('button.enlace', { type: 'button', title: o.bajada, onclick: o.accion }, o.texto); }
    /* abrir, importar, traer una mudanza; conectada a una oficina remota no se importa (docs/plan-oficina-remota.md): el
       archivo está en esta compu, no en la máquina de la oficina */
    var otras = ops.slice(2).filter(function (o) { return !(App.nativo.remoto && (o.accion === importarOficina || o.accion === importarMudanza)); });
    App.vaciar(raiz).appendChild(h('div.inicio', h('div.inicio-caja', foto, h('div.inicio-txt',
      h('div.inicio-marca', App.logo(), h('b', 'Oficina')),
      h('div', h('h1', 'Armá tu oficina'), h('p.bajada', 'Un equipo de agentes de IA que trabaja para vos: les hablás, les encargás cosas y los juntás a debatir.')),
      sinClaude ? App.avisoCaja('aviso', 'No encontré Claude Code ' + (App.nativo.remoto ? 'en la máquina de la oficina' : 'en esta compu') + '. Podés armar la oficina, pero los agentes no van a responder hasta instalarlo.') : null,
      App.LoginClaude.falta(E.estado) ? App.LoginClaude.aviso() : null,
      h('div.inicio-acciones', boton(ops[1]), boton(ops[0], '.primario')),
      h('div.inicio-otras', otras.map(function (o, i) { return [i ? h('span', '·') : null, enlace(o)]; }))
    ))));
  }

  /* Campos comunes a «Crear una oficina» y «Armar una oficina charlando»: nombre, tu nombre, tu secretaría y dónde se
     guarda. Toda oficina nueva viene con secretaría: es a quien le pedís crear cosas (docs/plan-secretaria-creadora.md). */
  function camposOficina() {
    var nombre = h('input.campo', { placeholder: 'Ej.: Estudio Cherry', maxlength: 80, autofocus: true });
    var duenio = h('input.campo', { placeholder: 'Cómo te llaman los agentes', maxlength: 80, value: App.Yo.nombre() });
    var sec = h('input.campo', { placeholder: 'Por ejemplo, Sofía o Alex', maxlength: 60 });
    var carpeta = null, dondeTxt = h('span');
    function pintarDonde() { dondeTxt.textContent = carpeta || ('Oficinas / ' + (nombre.value.trim() || '…') + (App.nativo.remoto ? ' (en la máquina de la oficina)' : ' (en tu carpeta de usuario)')); }
    nombre.addEventListener('input', pintarDonde);
    pintarDonde();
    return {
      nombre: nombre, duenio: duenio,
      secretaria: function () { return { nombre: sec.value.trim() }; },
      campoSecretaria: h('div.fila-campo', h('label.etiqueta-campo', 'Tu secretaría'), sec,
        h('div.ayuda', 'Es a quien le pedís lo que necesites: contratar a alguien, armar un flujo, programar una tarea. Te propone y vos aprobás. Si no le ponés nombre, se llama «Secretaría».')),
      carpeta: function () { return carpeta || undefined; },
      cabecera: h('div.dos', h('div.fila-campo', h('label.etiqueta-campo', 'Nombre de la oficina'), nombre), h('div.fila-campo', h('label.etiqueta-campo', 'Tu nombre'), duenio)),
      donde: h('div.fila-campo', h('label.etiqueta-campo', 'Dónde se guarda'), filaDonde(dondeTxt, function () { App.elegirCarpeta('Elegí dónde crear la oficina', { crear: true }).then(function (r) { if (r) { carpeta = r.replace(/\/$/, '') + '/' + (nombre.value.trim() || 'Oficina'); pintarDonde(); } }); }),
        h('div.ayuda', 'Es una carpeta común: ahí quedan los agentes, su conocimiento, las actas y los archivos.')),
    };
  }

  /* «Dónde se guarda» / «Dónde guardarlo»: la carpeta (que se corta con «…» si es larga) y «Cambiar…», en una caja con una fila */
  function filaDonde(txt, cambiar) {
    return App.caja(App.fila({ marca: 'carpeta', titulo: txt, principal: h('button.btn.chico', { type: 'button', onclick: cambiar }, 'Cambiar…') }));
  }

  /* Monta la oficina recién creada (o abierta), cerrando lo que hubiera abierto de la anterior. */
  function montarNueva(r) {
    if (E.oficina && App.Agente) App.Agente.cerrar();
    montar(r.carpeta, r.oficina);
  }

  /* Abre la charla con la secretaría de la oficina recién creada (o avisa si no se pudo contratar). */
  function hablarConSecretaria(r) {
    var sec = r.oficina && r.oficina.secretaria;
    if (sec && sec.agente && App.agente(sec.agente)) { App.Agente.abrir(sec.agente); return true; }
    App.aviso('No pude contratar la secretaría: contratala en Ajustes › Secretaría.', true);
    return false;
  }

  /* La oficina arranca sin departamentos y se abre la charla con la secretaría para armarla. */
  function armarCharlando() {
    var hj = App.hoja({ titulo: 'Armar una oficina charlando', ancho: 560 });
    var c = camposOficina(), err = h('div.error-txt');
    hj.cuerpo.appendChild(h('div', c.cabecera, c.campoSecretaria,
      h('div.fila-campo', h('label.etiqueta-campo', 'Cómo sigue'), h('div.ayuda', 'Se abre la charla con tu secretaría: le contás cómo trabajás, de a poco o pegando un texto, y te propone departamentos, agentes y flujos. No se crea nada hasta que lo apruebes.')),
      c.donde, err));
    var btn = h('button.btn.primario', { onclick: enviar }, 'Empezar a charlar');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(btn));
    function enviar() {
      err.textContent = '';
      if (!c.nombre.value.trim()) { err.textContent = 'Ponele un nombre a la oficina.'; c.nombre.focus(); return; }
      btn.disabled = true; btn.textContent = 'Creando…';
      api.post('/api/oficinas', { nombre: c.nombre.value.trim(), duenio: c.duenio.value.trim(), vacia: true, carpeta: c.carpeta(), secretaria: c.secretaria() })
        .then(function (r) { hj.cerrar(); montarNueva(r); if (!hablarConSecretaria(r)) App.Creador.abrir(); })
        .catch(function (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = 'Empezar a charlar'; });
    }
  }

  var SUGERIDOS = [['Dirección', '#26262b'], ['Marketing', '#e6c22e'], ['Ventas', '#3c6fb4'], ['Operaciones', '#2a9d8f'], ['Finanzas', '#4b7f52'], ['Producto', '#8e78c4'], ['Diseño', '#e58aa6'], ['Atención al cliente', '#e0644f']];
  App.PALETA = ['#c4372f', '#e0644f', '#e6a23c', '#e6c22e', '#4b7f52', '#2a9d8f', '#5aa9d6', '#3c6fb4', '#8e78c4', '#e58aa6', '#8a6a4f', '#6b7078'];

  function crearOficina() {
    var hj = App.hoja({ titulo: 'Crear una oficina', ancho: 560 });
    var deps = [['Marketing', '#e6c22e'], ['Ventas', '#3c6fb4'], ['Operaciones', '#2a9d8f']];
    var c = camposOficina();
    var lista = h('div.lista-ed'), sug = h('div.dep-sugeridos');
    var err = h('div.error-txt');
    function pintar() {
      App.vaciar(lista); App.vaciar(sug);
      deps.forEach(function (d, i) {
        var muestra = h('button.muestra', { style: { background: d[1] }, title: 'Color', onclick: function () { elegirColor(muestra, d[1], function (col) { d[1] = col; pintar(); }); } });
        var inp = h('input.campo', { value: d[0], maxlength: 60, oninput: function () { d[0] = inp.value; } });
        lista.appendChild(h('div.fila-ed', muestra, inp, h('button.btn.fantasma.icono', { title: 'Quitar', onclick: function () { deps.splice(i, 1); pintar(); } }, App.icono('cerrar'))));
      });
      SUGERIDOS.filter(function (s) { return !deps.some(function (d) { return d[0].toLowerCase() === s[0].toLowerCase(); }); }).forEach(function (s) {
        sug.appendChild(h('button.chip', { onclick: function () { if (deps.length < 12) { deps.push(s.slice()); pintar(); } } }, App.icono('mas'), s[0]));
      });
      sug.appendChild(h('button.chip', { onclick: function () { if (deps.length < 12) { deps.push(['Nuevo departamento', App.PALETA[deps.length % App.PALETA.length]]); pintar(); var u = lista.querySelectorAll('input'); u[u.length - 1].select(); } } }, App.icono('mas'), 'Otro'));
    }
    pintar();
    hj.cuerpo.appendChild(h('div', c.cabecera,
      h('div.fila-campo', h('label.etiqueta-campo', 'Departamentos'), lista, sug, h('div.ayuda', 'Cada departamento es una sala del edificio. Podés cambiarlos después.')),
      c.campoSecretaria, c.donde, err));
    var btn = h('button.btn.primario', { onclick: enviar }, 'Crear oficina');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(btn));
    function enviar() {
      err.textContent = '';
      if (!c.nombre.value.trim()) { err.textContent = 'Ponele un nombre a la oficina.'; c.nombre.focus(); return; }
      var lis = deps.filter(function (d) { return d[0].trim(); }).map(function (d) { return { nombre: d[0].trim(), color: d[1] }; });
      if (!lis.length) { err.textContent = 'Agregá al menos un departamento.'; return; }
      btn.disabled = true; btn.textContent = 'Creando…';
      api.post('/api/oficinas', { nombre: c.nombre.value.trim(), duenio: c.duenio.value.trim(), departamentos: lis, carpeta: c.carpeta(), secretaria: c.secretaria() })
        .then(function (r) {
          hj.cerrar(); montarNueva(r);
          var a = App.secretaria();
          App.aviso(a ? 'Oficina creada. Para sumar gente, armar flujos o programar tareas, pedíselo a ' + a.nombre + '.' : 'Oficina creada. Ya podés contratar a tu primer agente.');
          if (a) App.Agente.abrir(a.id);
        })
        .catch(function (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = 'Crear oficina'; });
    }
  }

  function abrirExistente() {
    App.elegirCarpeta('Elegí la carpeta de la oficina', { oficinas: true }).then(function (r) { if (r) abrirCarpeta(r); });
  }
  function abrirCarpeta(c) {
    api.post('/api/oficinas/abrir', { carpeta: c }).then(function (r) { montar(r.carpeta, r.oficina); }).catch(App.fallo);
  }
  /* ---------------- exportar e importar ---------------- */
  /* Borra la oficina: sus chats, reuniones, tareas y el historial del Creador, y su carpeta del disco. Después vuelve a
     la pantalla de inicio, donde se puede empezar otra (es la única forma: hay una sola oficina por app). */
  function borrarOficina() {
    if (App.nativo.remoto) { App.aviso('La oficina está en otra máquina: desde esta app no se puede borrar.', true); return; }
    var carpeta = E.carpeta, nombre = E.oficina.nombre;
    App.confirmar('¿Borrar «' + nombre + '»?', 'Se borran sus conversaciones, reuniones, tareas y lo que charlaste con el Creador. Su carpeta (' + carpeta + ') se borra del disco de forma permanente: no se puede deshacer. Después podés empezar otra oficina.', 'Borrar oficina', true).then(function (si) {
      if (!si) return;
      var p = App.nativo.disco ? App.nativo.borrarOficina(carpeta) : api.del('/api/oficina');
      p.then(function (r) {
        if (r && r.error) throw new Error(r.error);
        App.Agente.cerrar();
        location.reload();
      }).catch(App.fallo);
    });
  }

  function exportarOficina() {
    var hj = App.hoja({ titulo: 'Exportar oficina', ancho: 520 });
    var destino = null, dondeTxt = h('span', 'Descargas');
    var err = h('div.error-txt');
    /* lo que va y lo que no, en una caja con filas (un tilde o una cruz de marca) */
    function item(si, texto) { return App.fila({ marca: si ? 'ok' : 'cerrar', tono: si ? 'ok' : null, titulo: texto, cmp: true, title: texto }); }
    App.add(hj.cuerpo, h('div.hoja-bloques',
      h('p.hoja-intro', 'Arma un archivo .zip con «' + E.oficina.nombre + '» para compartirla. Quien lo reciba la abre con «Importar una oficina». Para llevar todo lo tuyo a otra compu, usá «Mudanza a otra compu» en Ajustes › General, abajo de todo.'),
      App.seccion('Lleva', App.caja([
        item(true, 'Departamentos, agentes y tareas programadas'),
        item(true, 'Memoria, decisiones y notas de cada agente'),
        item(true, 'Actas, documentos de la biblioteca y entregas')])),
      App.seccion('No lleva', App.caja([
        item(false, 'Conversaciones, entregas por revisar y costos'),
        item(false, 'Carpetas conectadas y la papelera')]), { ayuda: 'Eso queda en esta compu.' }),
      App.nativo.remoto ? h('div.ayuda', 'Lleva todo lo que sabe la oficina: revisá que quieras compartirlo. Al terminar lo bajás a esta compu.')
        : h('div.fila-campo', h('label.etiqueta-campo', 'Dónde guardarlo'),
          filaDonde(dondeTxt, function () { App.elegirCarpeta('Elegí dónde guardar el .zip', { crear: true }).then(function (r) { if (r) { destino = r; dondeTxt.textContent = r; } }); }),
          h('div.ayuda', 'Lleva todo lo que sabe la oficina: revisá que quieras compartirlo.')),
      err));
    var btn = h('button.btn.primario', { onclick: enviar }, 'Exportar');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(btn));
    function enviar() {
      err.textContent = ''; btn.disabled = true; btn.textContent = 'Exportando…';
      api.post('/api/oficina/exportar', { destino: destino || undefined }).then(function (r) {
        alTerminar(hj, 'Oficina exportada', function () { listoExportar(r); });
      }).catch(function (e) { if (!hj.el.isConnected) return App.fallo(e); err.textContent = e.message; btn.disabled = false; btn.textContent = 'Exportar'; });
    }
  }

  /* Lo largo (exportar, armar la mudanza) se ve en «Trabajando ahora» aunque cierres la hoja (trabajos.ts). Al terminar:
     con la hoja abierta, se muestra el resultado; si la cerraste, una tostada con «Ver archivo» lo trae de vuelta. */
  function alTerminar(hj, texto, ver) {
    if (hj.el.isConnected) { hj.cerrar(); ver(); return; }
    App.aviso(texto, false, { texto: 'Ver archivo', fn: ver });
  }
  /* Desde la pantalla de inicio (sin oficina no corre actividad.js): cada segundo, cómo va el trabajo `id` del backend.
     Devuelve con qué cortarlo. */
  function seguirTrabajo(id, alCambiar) {
    var vivo = true;
    (function ciclo() {
      if (!vivo) return;
      api.get('/api/actividad').then(function (r) {
        var t = (r.trabajos || []).filter(function (x) { return x.id === id; })[0];
        if (vivo && t && t.estado === 'activo') alCambiar(t);
      }).catch(function () {}).then(function () { if (vivo) setTimeout(ciclo, 1000); });
    })();
    return function () { vivo = false; };
  }
  function pctDe(t) { return typeof t.pct === 'number' ? ' ' + Math.round(t.pct * 100) + ' %' : ''; }

  function listoExportar(r) {
    var hj = App.hoja({ titulo: 'Oficina exportada', ancho: 520 });
    var detalle = App.tam(r.tam || 0) + ' · ' + App.plural(r.documentos || 0, 'documento', 'documentos');
    var omitidos = [];
    if (r.omitidos && r.omitidos.vinculos) omitidos.push(r.omitidos.vinculos === 1 ? 'No incluye la carpeta conectada.' : 'No incluye las ' + r.omitidos.vinculos + ' carpetas conectadas.');
    if (r.omitidos && r.omitidos.papelera) omitidos.push('No incluye la papelera de la biblioteca.');
    /* el archivo en una fila: nombre, y en la bajada el tamaño y los documentos (la ruta entera, en el title) */
    App.add(hj.cuerpo, h('div.hoja-bloques',
      h('div', App.caja(App.fila({ marca: 'bajar', titulo: r.nombre, sub: detalle, title: r.archivo })),
        omitidos.length ? h('div.ayuda', omitidos.join(' ')) : null),
      avisosLista(r.avisos)));
    App.add(hj.pie, botonArchivoArmado(r));
    App.add(hj.pie, App.boton.listo(hj));
  }

  /* El archivo armado (exportar, mudanza): con el disco de la oficina a mano, mostrarlo en Finder; si no (web, app conectada
     a una oficina remota), bajarlo a esta compu (bajadas.ts). */
  function botonArchivoArmado(r, textoBajar) {
    if (App.nativo.disco) return h('button.btn', { onclick: function () { App.nativo.revelar(r.archivo); } }, 'Mostrar ' + App.nativo.enExplorador);
    return r.bajada ? h('button.btn', { onclick: function () { App.bajarArmado(r); } }, App.icono('bajar'), textoBajar || 'Descargar') : null;
  }

  function avisosLista(avisos) {
    if (!avisos || !avisos.length) return null;
    return App.seccion('Para revisar', App.caja(avisos.map(function (a) { return App.fila({ marca: 'alerta', tono: 'aviso', titulo: a, title: a, cmp: true }); })));
  }

  function importarOficina() {
    App.elegirZip('Elegí el .zip de la oficina').then(function (archivo) {
      if (!archivo) return;
      /* un aviso que se queda hasta que termina (App.aviso se apaga solo a los segundos) */
      var txt = h('span', ' Importando la oficina… puede tardar un poco.');
      var espera = h('div.tostadas', h('div.tostada', h('span.giro'), txt));
      document.body.appendChild(espera);
      var cortar = seguirTrabajo('oficina-zip', function (t) { txt.textContent = ' Importando la oficina…' + pctDe(t); });
      api.post('/api/oficinas/importar', { archivo: archivo }).then(function (r) {
        cortar(); espera.remove();
        App.Agente && App.Agente.cerrar && E.oficina && App.Agente.cerrar();
        montar(r.carpeta, r.oficina);
        if (r.avisos && r.avisos.length) {
          var hj = App.hoja({ titulo: 'Oficina importada', ancho: 520 });
          App.add(hj.cuerpo, h('div.hoja-bloques', h('p.hoja-intro', '«' + r.oficina.nombre + '» quedó en ' + r.carpeta + '.'), avisosLista(r.avisos)));
          App.add(hj.pie, App.boton.listo(hj));
        } else {
          App.aviso('Oficina importada: «' + r.oficina.nombre + '».');
        }
      }).catch(function (e) { cortar(); espera.remove(); App.fallo(e); });
    });
  }
  /* ---------------- mudanza a otra compu (mudanza.ts) ----------------
     Todo lo de esta instalación, cifrado con una contraseña. Distinto de «Exportar oficina»: no es para compartir. */
  function campoClave(placeholder, autocompletar) {
    return h('input.campo', { type: 'password', autocomplete: autocompletar || 'new-password', placeholder: placeholder });
  }

  function exportarMudanza() {
    var hj = App.hoja({ titulo: 'Mudanza', ancho: 520 });
    var destino = null, dondeTxt = h('span', 'Descargas');
    var clave = campoClave('Al menos 8 caracteres'), repetir = campoClave('Repetila');
    var err = h('div.error-txt');
    /* lo que no viaja, como el «No lleva» de Exportar: una caja con filas y una cruz de marca */
    function item(texto) { return App.fila({ marca: 'cerrar', titulo: texto, cmp: true, title: texto }); }
    App.add(hj.cuerpo, h('div.hoja-bloques',
      h('p.hoja-intro', 'Arma un archivo con la oficina, las conversaciones, el historial, la memoria de la secretaría, los chats de WhatsApp y tus ajustes. En la compu nueva lo abrís con «Traer todo desde otra compu».'),
      App.grupoForm([['Contraseña', clave], ['Repetila', repetir]], 'Sin esta contraseña nadie puede abrirlo, ni vos: anotala.'),
      err,
      /* sin el disco de la oficina a mano (web, celular, app conectada a una remota) el archivo se baja solo a esta compu */
      !App.nativo.disco ? null : h('div.fila-campo', h('label.etiqueta-campo', 'Dónde guardarlo'),
        filaDonde(dondeTxt, function () { App.elegirCarpeta('Elegí dónde guardar la mudanza', { crear: true }).then(function (r) { if (r) { destino = r; dondeTxt.textContent = r; } }); })),
      App.seccion('No viaja', App.caja([
        item('La sesión de WhatsApp, con sus audios e imágenes'),
        item('Los secretos'),
        item('La sesión de Instagram')]), { ayuda: App.nativo.remoto ? 'Están atados a la máquina de la oficina: en la nueva se vuelven a vincular.' : 'Están atados a esta compu: en la nueva se vuelven a vincular.' })));
    var btn = h('button.btn.primario', { onclick: enviar }, 'Armar mudanza');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(btn));
    function enviar() {
      err.textContent = '';
      if (clave.value.length < 8) { err.textContent = 'La contraseña tiene que tener al menos 8 caracteres.'; return; }
      if (clave.value !== repetir.value) { err.textContent = 'Las contraseñas no coinciden.'; return; }
      btn.disabled = true; btn.textContent = 'Armando…';
      api.post('/api/mudanza/exportar', { clave: clave.value, destino: destino || undefined }).then(function (r) {
        /* sin el disco a mano, la descarga arranca sola: si la hoja sigue abierta, ya; si no, desde la tostada */
        var bajarSola = !App.nativo.disco && r.bajada;
        if (bajarSola && hj.el.isConnected) { hj.cerrar(); listaMudanza(r); App.bajarArmado(r); return; }
        if (bajarSola) { App.aviso('Mudanza lista', false, { texto: 'Descargar', fn: function () { App.bajarArmado(r); } }); return; }
        alTerminar(hj, 'Mudanza lista', function () { listaMudanza(r); });
      }).catch(function (e) { if (!hj.el.isConnected) return App.fallo(e); err.textContent = e.message; btn.disabled = false; btn.textContent = 'Armar mudanza'; });
    }
  }

  /* el archivo armado en una fila (como «Oficina exportada»): nombre y, en la bajada, el tamaño */
  function listaMudanza(r) {
    var hj = App.hoja({ titulo: 'Mudanza lista', ancho: 520 });
    var detalle = App.tam(r.tam || 0);
    App.add(hj.cuerpo, h('div.hoja-bloques',
      h('div', App.caja(App.fila({ marca: 'bajar', titulo: r.nombre, sub: detalle, title: r.archivo })),
        h('div.ayuda', (App.nativo.disco ? '' : 'Se está bajando a esta compu. ') + 'Pasalo a la compu nueva (pendrive, nube, lo que quieras) y abrilo desde la pantalla de inicio con «Traer todo desde otra compu».')),
      avisosLista(r.avisos)));
    App.add(hj.pie, botonArchivoArmado(r, 'Descargar de nuevo'));
    App.add(hj.pie, App.boton.listo(hj));
  }

  function importarMudanza() {
    App.elegirMudanza('Elegí el archivo de la mudanza').then(function (archivo) {
      if (!archivo) return;
      var hj = App.hoja({ titulo: 'Traer la mudanza', ancho: 520 });
      var clave = campoClave('La que pusiste al armarla', 'current-password');
      var err = h('div.error-txt');
      App.add(hj.cuerpo, h('div.hoja-bloques',
        App.grupoForm([['Contraseña', clave]]),
        App.avisoCaja('aviso', 'Las conversaciones y el historial que ya haya en esta compu se reemplazan por los de la mudanza (queda una copia de respaldo).'),
        err));
      var btn = h('button.btn.primario', { onclick: enviar }, 'Traer todo');
      App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(btn));
      if (!App.tactil()) setTimeout(function () { clave.focus(); }, 50);
      clave.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') enviar(); });
      function enviar() {
        if (btn.disabled) return;
        err.textContent = '';
        if (!clave.value) { err.textContent = 'Falta la contraseña.'; return; }
        btn.disabled = true; btn.textContent = 'Trayendo… puede tardar';
        var cortar = seguirTrabajo('mudanza', function (t) { btn.textContent = 'Trayendo…' + pctDe(t); });
        api.post('/api/mudanza/importar', { archivo: archivo, clave: clave.value }).then(function (r) {
          cortar();
          hj.cerrar();
          var hl = App.hoja({ titulo: 'Mudanza terminada', ancho: 520 });
          var nombre = r.oficina && r.oficina.nombre;
          App.add(hl.cuerpo, h('div.hoja-bloques',
            h('p.hoja-intro', (nombre ? 'Llegó «' + nombre + '»' : 'Llegó la oficina') + ', con sus conversaciones e historial.'),
            avisosLista(r.avisos)));
          App.add(hl.pie, App.boton.listo(hl, 'Listo', function () { location.reload(); }));
        }).catch(function (e) { cortar(); err.textContent = e.message; btn.disabled = false; btn.textContent = 'Traer todo'; });
      }
    });
  }
  App.exportarMudanza = exportarMudanza;
  App.exportarOficina = exportarOficina;
  App.editarOficina = editarOficina;
  App.borrarOficina = function () { borrarOficina(); };

  /* ---------------- selector de color ---------------- */
  function elegirColor(ancla, actual, alElegir) {
    var e = App.emergente(ancla, h('div',
      h('div.paleta', App.PALETA.map(function (c) { return h('button', { class: c.toLowerCase() === (actual || '').toLowerCase() ? 'sel' : '', style: { background: c }, title: c, onclick: function () { e.cerrar(); alElegir(c); } }); })),
      h('div.paleta-otro', 'Otro:',
        h('input', { type: 'color', value: actual || '#888888', onchange: function (ev) { e.cerrar(); alElegir(ev.target.value); } }))));
  }
  App.elegirColor = elegirColor;

  /* ---------------- estructura principal ---------------- */
  App.atajoMod = /Mac/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl+';

  /* ---------------- la secretaría: a quien se le pide crear cosas (docs/plan-secretaria-creadora.md) ---------------- */
  App.secretaria = function () {
    var sec = App.E && App.E.oficina && App.E.oficina.secretaria;
    return sec && sec.agente && App.agente ? App.agente(sec.agente) || null : null;
  };
  /* abre la charla con ella; sin secretaría (oficinas de antes), la pantalla de armar la oficina con el Creador, que es de
     la compu (en la app del celular su ruta cae en la Bandeja: ahí se avisa) */
  App.pedirleASecretaria = function () {
    var a = App.secretaria();
    if (a) App.Agente.abrir(a.id);
    else if (App.movil) App.aviso('El Creador se abre en la compu.');
    else App.Nav.ir('#/equipo/creador');
  };
  /* la línea «¿Preferís pedírselo a Sofía?» arriba de lo que se crea a mano (contratar, departamento, tarea) */
  App.pistaSecretaria = function (que, alIr) {
    var a = App.secretaria();
    if (!a) return null;
    var el = App.avisoCaja('info', '¿Preferís pedírselo a ' + a.nombre + '? ' + que, { icono: 'chispa',
      acciones: [h('button.btn.chico', { type: 'button', onclick: function () { if (alIr) alIr(); App.pedirleASecretaria(); } }, 'Hablarle a ' + a.nombre)] });
    el.classList.add('pista-sec');   // solo para el aire debajo (dock.css)
    return el;
  };

  /* UNA lista de lo que empieza algo nuevo (texto, ícono y qué hace), con los nombres de siempre: de acá salen el «+» del
     dock (menuNuevo), ⌘K (paleta.js), «Nuevo…» en el «Más» del celular y los botones «+» de las listas (nav.js).
     `grupo`: 'empezar' (charlar, juntarse, encargar, correr) o 'armar' (cambiar la oficina). `movil`: también en el modo
     celular (armar la oficina es cosa de la compu). `accion(ancla)`: el ancla es para el menú «¿con quién?»; desde ⌘K no
     hay, y va el «+» del dock. `buscar`: otras palabras para encontrarla en ⌘K. */
  App.accionesNuevo = function () {
    var sec = App.secretaria();
    function ancla(a) { return a || document.querySelector('.riel-nuevo') || document.body; }
    return [
      { id: 'charla', grupo: 'empezar', movil: true, texto: 'Nueva charla', icono: 'charla', buscar: 'charlar hablar escribir conversar',
        accion: function (a) { App.Nav.elegirAgente(ancla(a), function (id) { App.Agente.nueva(id); }, 'Nueva charla con'); } },
      { id: 'reunion', grupo: 'empezar', movil: true, texto: 'Nueva reunión', icono: 'reunion', buscar: 'llamar reunion juntar debatir', accion: function () { App.Reunion.nueva(); } },
      { id: 'tarea', grupo: 'empezar', movil: true, texto: 'Nueva tarea', icono: 'reloj', buscar: 'programar tarea encargar', accion: function () { App.Agente.nuevaTarea(null, {}); } },
      { id: 'correr', grupo: 'empezar', movil: true, texto: 'Correr un flujo', icono: 'enviar', buscar: 'corrida flujo arrancar', accion: function () { App.Flujos.nueva(); } },
      { id: 'proyecto', grupo: 'empezar', movil: true, texto: 'Nuevo proyecto', icono: 'bandera', buscar: 'proyecto largo plazo objetivo hitos', accion: function () { App.Proyectos.editar(null); } },
      { id: 'flujo', grupo: 'armar', texto: 'Nuevo flujo', icono: 'flujo', buscar: 'armar flujo pasos editor', accion: function () { App.Nav.ir('#/trabajo/flujos/editar/nuevo'); } },
      { id: 'contratar', grupo: 'armar', texto: 'Contratar agente', icono: 'personas', buscar: 'contratar agente sumar nuevo', accion: function () { App.Nav.ir('#/equipo/contratar'); } },
      { id: 'departamento', grupo: 'armar', texto: 'Nuevo departamento', icono: 'capas', buscar: 'departamento sala', accion: function () { App.Departamentos.agregar(); } },
      { id: 'secretaria', grupo: 'armar', texto: sec ? 'Pedírselo a ' + sec.nombre : 'Armar con el Creador', icono: 'chispa',
        buscar: 'creador armar oficina secretaria pedir crear', accion: function () { App.pedirleASecretaria(); } }
    ];
  };
  /* «+» del dock (y «Nuevo…» del celular): la lista de arriba, en dos grupos */
  function menuNuevo(ancla) {
    var items = [], grupo = null;
    App.accionesNuevo().forEach(function (a) {
      if (App.movil && !a.movil) return;
      if (grupo && a.grupo !== grupo) items.push('-');
      grupo = a.grupo;
      items.push({ texto: a.texto, icono: a.icono, accion: function () { a.accion(ancla); } });
    });
    App.menu(ancla, items);
  }
  App.menuNuevo = menuNuevo;

  /* Estructura: riel (secciones) · lista de la sección · vista. La vista tiene la maqueta y el panel (dom.derecho) donde
     pintan los módulos: en «Oficina» el panel flota sobre la maqueta; en las demás secciones va pegado a la lista y la
     oficina sigue a la vista a la derecha (nav.js). */
  function montar(carpeta, oficina) {
    E.carpeta = carpeta; E.oficina = oficina;
    document.title = oficina.nombre;
    /* la vista simple (simple.js): solo la secretaría, sin la oficina ni sus secciones */
    if (App.simple) { if (!raiz.querySelector('.sim-app')) App.Simple.montar(raiz); return; }
    var primera = !dom.app || !document.body.contains(dom.app);
    if (primera) {
      dom.equipo = h('div.equipo');
      dom.nombre = h('div.marca-nombre'); dom.sub = h('div.marca-sub');
      /* el nombre de la oficina sobre la maqueta es un rótulo: para cambiar de oficina está el logo del riel */
      dom.marca = h('div.marca.rotulo', h('div.marca-txt', dom.nombre, dom.sub));
      dom.navReu = h('span.insignia.ok.oculto', 'En curso');
      dom.navEq = h('span.insignia.info.sin-leer.oculto');   // el puntito azul de charlas sin leer (ordenarEquipo)
      dom.navBib = h('span.insignia.oculto');
      dom.navEnt = h('span.insignia.aviso.oculto');
      dom.navParte = h('span.insignia.oculto');
      dom.navTar = h('span.insignia.oculto');
      dom.navFlu = h('span.insignia.info.oculto');
      dom.lienzo = h('div.lienzo');
      dom.carga = h('div.carga-oficina', h('span.giro'), 'Armando la oficina…');
      dom.avisoReu = h('div.aviso-reunion.oculto');
      dom.derecho = h('aside.derecho');
      dom.lista = h('aside.lista-col');
      /* la ventana que abre el riel: la lista de la sección y el panel, juntos y sobre la oficina. En la compu la cruza
         una barra fina (sección › lo abierto) con la única ×, arriba a la derecha de todo: cierra la ventana entera. */
      dom.ruta = h('div.ventana-ruta');
      /* como una ventana de macOS (Ajustes del Sistema, Finder): cerrar redondo a la izquierda, ‹ › para volver e ir
         (el historial de la app) y el título. En Windows la × pasa a la derecha (apple.css). */
      dom.barra = h('div.ventana-barra',
        h('button.btn.fantasma.icono.ventana-cerrar', { title: 'Cerrar', onclick: cerrarDesdeBarra }, App.icono('cerrar')),
        h('div.ventana-nav',
          h('button.btn.fantasma.icono', { title: 'Atrás', 'aria-label': 'Atrás', onclick: function () { history.back(); } }, App.icono('atras')),
          h('button.btn.fantasma.icono', { title: 'Adelante', 'aria-label': 'Adelante', onclick: function () { history.forward(); } }, App.icono('flecha'))),
        dom.ruta);
      dom.ventana = h('div.ventana', dom.barra, dom.lista, dom.derecho);
      moverVentana(dom.ventana, dom.barra);
      var rutaPend = false, refrescarRuta = function () {
        if (rutaPend) return;
        rutaPend = true;
        requestAnimationFrame(function () { rutaPend = false; pintarRuta(); });
      };
      new MutationObserver(refrescarRuta).observe(dom.lista, { childList: true, subtree: true, characterData: true });
      new MutationObserver(refrescarRuta).observe(dom.derecho, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'data-modo'] });
      var riel = App.Nav.riel({
        menuNuevo: menuNuevo,
        insignias: { bandeja: dom.navEnt, equipo: [dom.navReu, dom.navEq], trabajo: dom.navTar },
        extra: [
          App.Uso ? App.Uso.boton() : null,
          h('button.riel-item.riel-extra', { title: App.Paleta.TEXTO + ' (' + App.atajoMod + 'K)', 'data-globo': 'buscar', onclick: function () { App.Paleta.abrir(); } }, App.icono('buscar'), h('span', 'Buscar')),
          h('button.riel-item.riel-extra', { title: 'Ajustes (' + App.atajoMod + ',)', 'data-globo': 'ajustes', onclick: function () { App.Ajustes.abrir(); } }, App.icono('ajustes'), h('span', 'Ajustes'),
            App.Actualizacion ? App.Actualizacion.insignia() : null)
        ]
      });
      dom.app = h('div.app.en-oficina', riel,
        /* llamar a reunión: en Equipo › Reuniones y en el «+» del riel (ya no flota un botón sobre la oficina) */
        h('main.vista', dom.lienzo, dom.carga, dom.avisoReu, dom.marca,
          h('div.pista', App.Paleta ? App.Paleta.BASE : 'Rueda o pellizco para acercarte · arrastrá para moverte'),
          dom.ventana));
      App.vaciar(raiz).appendChild(dom.app);
      App.dom = dom;
      if (App.Microfono) App.Microfono.montar(dom.app);
      if (App.Hoy) { App.Hoy.montar(); App.Hoy.montarMovil(dom.app); }
      App.Oficina.iniciar(dom.lienzo);
      App.Oficina.alElegirAgente(function (id) { App.Agente.abrir(id); });
      App.Oficina.alElegirLugar(function (t, id) {
        if (t === 'reunion') App.Reunion.abrir();
        else if (t === 'biblioteca' && id === 'bibliotecario' && App.Conocimiento) App.Nav.ir('#/archivos/memoria');   // él cuida la memoria
        else if (t === 'biblioteca') App.Biblioteca.abrir();
        else if (t === 'entregables' || t === 'direccion') App.Entregables.abrir();
        else if (t === 'yo') App.Yo.abrir();
        else if (t === 'entrega') App.Entregables.abrir(id);
        else if (t === 'creador') App.pedirleASecretaria();
        else if (t === 'secretaria' && App.Ajustes) App.Ajustes.abrir('secretaria');
        else if (t === 'flujos') App.Trabajo.abrir('flujos');
        else if (t === 'novedades' && App.Novedades) App.Novedades.abrir();
      });
      if (App.Oficina.alPasar && App.Paleta) App.Oficina.alPasar(App.Paleta.pista);
    }
    pintarTodo();
    if (App.Entregables) App.Entregables.refrescar();
    App.Reunion.retomar();
    App.Biblioteca.vigilarEstado();
    if (App.Tareas) App.Tareas.vigilar();
    /* la ruta (#/charlas/…) decide qué se ve; al cambiar de oficina se vuelve a la maqueta */
    if (!primera || !/^#\/\w/.test(location.hash)) history.replaceState(null, '', App.movil ? '#/bandeja/hoy' : '#/oficina');
    App.Nav.aplicar();
  }

  /* se llama cada vez que cambia la oficina (contratar, editar, departamentos) */
  function actualizar(oficina) {
    if (oficina) E.oficina = oficina;
    if (App.simple) return;
    pintarTodo();
    esperarAmbientes();
  }
  /* la decoración de cada sala (ambiente) la elige el backend con un modelo chico al rato de abrir la oficina o de crear
     o renombrar un departamento (backend/src/ambientes.ts); mientras tanto la oficina la adivina por el nombre. Si falta
     alguno, se vuelve a mirar un par de veces y solo se redibuja si llegó algo */
  var ambTimer = 0, ambIntentos = 0;
  function sinAmbiente(o) { return (o.departamentos || []).filter(function (d) { return !d.ambiente; }).map(function (d) { return d.id; }).join(','); }
  function esperarAmbientes() {
    if (ambTimer || !E.oficina || !sinAmbiente(E.oficina)) { if (E.oficina && !sinAmbiente(E.oficina)) ambIntentos = 0; return; }
    if (ambIntentos >= 3) return;
    ambIntentos++;
    ambTimer = setTimeout(function () {
      ambTimer = 0;
      var antes = sinAmbiente(E.oficina);
      api.get('/api/oficina').then(function (r) { if (r.oficina && sinAmbiente(r.oficina) !== antes) actualizar(r.oficina); else esperarAmbientes(); }).catch(function () {});
    }, 12000);
  }
  App.actualizar = actualizar;
  App.recargarOficina = function () { return api.get('/api/oficina').then(function (r) { E.carpeta = r.carpeta; actualizar(r.oficina); return r.oficina; }); };

  function pintarTodo() {
    var o = E.oficina;
    dom.nombre.textContent = o.nombre;
    dom.sub.textContent = (o.duenio ? 'de ' + o.duenio + ' · ' : '') + App.plural(o.agentes.length, 'agente', 'agentes');
    pintarEquipo();
    var t0 = performance.now();
    dom.carga.classList.remove('oculto');
    App.Oficina.construir(o, App.Yo.perfil()).then(function () { dom.carga.classList.add('oculto'); if (App.Agente.actual()) App.Oficina.elegir(App.Agente.actual()); })
      .catch(function (e) { dom.carga.textContent = 'No pude dibujar la oficina: ' + e.message; console.error(e); });
  }

  /* «recepcion» no es un departamento de la oficina: es el id (de antes) de quien atiende la secretaría, que tiene su
     despacho al lado del tuyo. Se muestra como «Secretaría» */
  App.RECEPCION = { id: 'recepcion', nombre: 'Secretaría', color: '#b9a27a' };
  App.depto = function (id) { return (E.oficina.departamentos || []).filter(function (d) { return d.id === id; })[0] || (id === 'recepcion' ? App.RECEPCION : null); };
  App.agente = function (id) { return (E.oficina.agentes || []).filter(function (a) { return a.id === id; })[0] || null; };

  /* La lista del equipo (Equipo › Personas, nav.js la pone en la columna de la sección): vos arriba y la gente por
     departamento, cada grupo en una caja con la fila única. Otros módulos escriben en estas filas por sus clases:
     .persona[data-id] (actividad.js: qué está haciendo; avisos.js: .con-aviso), .persona-rol (la bajada) y
     .persona-lado (lo de la derecha: nav.js ladoPersona). */
  /* si está trabajando en algo sin vos (una tarea, un paso de flujo, un encargo), tocarlo abre esa conversación en vivo
     en lugar de la última charla: «/<sesión>» para la ruta, o '' */
  var ORIGEN_CON_CHARLA = { tarea: 1, flujo: 1, encargo: 1, parte: 1 };
  function corriendoAhora(id) {
    var t = (E.actividad || {})[id];
    return t && t.sid && ORIGEN_CON_CHARLA[t.origen] ? '/' + t.sid : '';
  }
  /* el rol corto que va al lado del nombre («Bruno · Contador»): lo de antes del primer « · » del rol */
  App.rolCorto = function (a) { return ((a && a.rol) || '').split(' · ')[0].trim(); };
  /* Cada fila: «Nombre · rol corto» arriba (el rol en gris, para saber quién hace qué sin abrir la charla) y abajo lo
     último que se dijeron con la hora a la derecha (.persona-hora, nav.js ladoPersona), así el rol tiene lugar arriba */
  function filaPersona(a) {
    var cargo = App.rolCorto(a);
    var f = App.fila({ marca: a, titulo: [h('span.persona-nom', a.nombre), cargo ? h('span.persona-cargo', ' · ' + cargo) : null],
      sub: a.rol, estado: h('span.persona-lado'), clase: 'persona',
      alTocar: function () { App.Nav.ir('#/equipo/' + encodeURIComponent(a.id) + corriendoAhora(a.id)); } });
    f.setAttribute('data-id', a.id);
    f.querySelector('.fila-txt').classList.add('persona-txt');
    f.querySelector('.fila-tit').classList.add('persona-nombre');
    var sub = f.querySelector('.fila-sub');
    sub.classList.add('persona-rol');
    var linea = h('div.persona-linea');
    sub.parentNode.replaceChild(linea, sub);
    App.add(linea, sub, h('span.persona-hora'));
    return f;
  }
  /* vos: tocarte abre tu perfil (nombre y apariencia); la bajada la pone yo.js (lo que tenés para revisar) */
  function filaYo() {
    var f = App.fila({ marca: App.Yo.comoAgente(), titulo: App.Yo.nombre() || 'Vos', sub: ' ', clase: 'persona.yo', title: 'Cambiar tu nombre o tu apariencia',
      alTocar: function () { App.Yo.abrir(); } });
    f.querySelector('.fila-sub').classList.add('persona-rol');
    return f;
  }
  function pintarEquipo() {
    var o = E.oficina, c = App.vaciar(dom.equipo);
    c.appendChild(App.seccion('Vos', App.caja(filaYo())));
    if (App.Yo.refrescar) App.Yo.refrescar();
    if (!o.agentes.length) {
      /* contratar es de la compu: en la app del celular solo se dice dónde */
      c.appendChild(App.movil ? App.vacio('personas', 'Todavía no hay nadie en la oficina', 'Contratá agentes desde la compu.')
        : App.vacio('personas', 'Todavía no hay nadie en la oficina', null, [h('button.btn.primario', { onclick: function () { App.Contratar.abrir(); } }, App.icono('mas'), 'Contratar agente')]));
    }
    var deps = o.departamentos.slice();
    if (!deps.some(function (d) { return d.id === 'recepcion'; }) && o.agentes.some(function (a) { return a.departamento === 'recepcion'; })) deps.unshift(App.RECEPCION);
    var sueltos = o.agentes.filter(function (a) { return !App.depto(a.departamento); });
    if (sueltos.length) deps.push({ id: '__sin', nombre: 'Sin departamento', color: '#9a9a9a' });
    var plegados = depsPlegados();
    deps.forEach(function (d) {
      var ags = d.id === '__sin' ? sueltos : o.agentes.filter(function (a) { return a.departamento === d.id; });
      /* la lista del equipo (sección Equipo) abre la charla de cada uno; los departamentos se arman en Equipo › Departamentos.
         El título pliega el departamento (queda recordado); plegado, igual muestra a quien tiene algo sin leer */
      if (!ags.length) return;
      var cajaDep = App.caja(ags.map(function (a, i) { var f = filaPersona(a); f.setAttribute('data-orden', String(i)); return f; }));
      var sec = App.seccion(h('button.dep-tit', { type: 'button', 'aria-expanded': plegados[d.id] ? 'false' : 'true', title: 'Plegar o desplegar',
        onclick: function () { plegar(sec, d.id); } }, h('span.dep-flecha', { 'aria-hidden': 'true' }), h('span.punto', { style: { background: d.color } }), d.nombre),
        cajaDep, { accion: h('span.dep-sin-leer') });
      sec.classList.add('dep');
      sec.setAttribute('data-dep', d.id);
      if (plegados[d.id]) sec.classList.add('plegada');
      c.appendChild(sec);
    });
    c.appendChild(h('div.eq-vacio', 'No tenés charlas sin leer.'));
    marcarEstados();
    if (App.Avisos && App.Avisos.marcarEquipo) App.Avisos.marcarEquipo(); else ordenarEquipo();
    if (App.Actividad) { App.Actividad.repintar(); App.Actividad.iniciar(); }
  }
  /* Sin leer, como en Slack: quien te respondió y no lo viste (avisos.js le pone .con-aviso) va primero en su departamento,
     el título del departamento dice «N sin leer», un departamento plegado lo sigue mostrando, y el botón Equipo (dock y
     barra del celular) lleva un puntito azul. Con el filtro «Sin leer» (nav.js) quedan solo esos. Lo llaman pintarEquipo
     y avisos.js cada vez que cambian los avisos. */
  var PLEGADOS = 'oficina.equipo.plegados';
  function depsPlegados() { try { return JSON.parse(localStorage.getItem(PLEGADOS) || '{}') || {}; } catch (e) { return {}; } }
  function plegar(sec, id) {
    var p = depsPlegados(), si = !p[id];
    if (si) p[id] = true; else delete p[id];
    try { localStorage.setItem(PLEGADOS, JSON.stringify(p)); } catch (e) {}
    sec.classList.toggle('plegada', si);
    var b = sec.querySelector('.dep-tit'); if (b) b.setAttribute('aria-expanded', si ? 'false' : 'true');
  }
  function ordenarEquipo() {
    if (!dom.equipo) return;
    var total = 0;
    dom.equipo.querySelectorAll('.seccion-ui.dep').forEach(function (sec) {
      var caja = sec.querySelector('.caja'); if (!caja) return;
      var filas = Array.prototype.slice.call(caja.querySelectorAll('.persona[data-id]'));
      var n = filas.filter(function (f) { return f.classList.contains('con-aviso'); }).length;
      filas.sort(function (a, b) {
        return (b.classList.contains('con-aviso') - a.classList.contains('con-aviso')) || (+a.getAttribute('data-orden') - +b.getAttribute('data-orden'));
      });
      if (filas.some(function (f, i) { return caja.children[i] !== f; })) filas.forEach(function (f) { caja.appendChild(f); });
      var et = sec.querySelector('.dep-sin-leer');
      if (et) et.textContent = n ? n + ' sin leer' : '';
      sec.classList.toggle('con-sin-leer', n > 0);
      total += n;
    });
    /* con «Hablar como canal», lo nuevo se ve en Hablar: Equipo no lleva punto propio (las filas siguen marcadas) */
    var canal = !!(App.E && App.E.oficina && App.E.oficina.secretaria && App.E.oficina.secretaria.canal);
    if (dom.navEq) { dom.navEq.classList.toggle('oculto', !total || canal);dom.navEq.title = total ? App.plural(total, 'charla sin leer', 'charlas sin leer') : ''; }
    document.querySelectorAll('.eq-filtro .sin-leer-n').forEach(function (el) { el.textContent = total ? ' · ' + total : ''; });
  }
  App.ordenarEquipo = ordenarEquipo;
  function marcarEstados() {
    if (!dom.equipo) return;
    var enReu = E.reunion && E.reunion.estado !== 'cerrada' ? E.reunion.agentes || [] : [];
    dom.equipo.querySelectorAll('.persona[data-id]').forEach(function (el) {
      var id = el.getAttribute('data-id');
      el.classList.toggle('sel', App.Agente.actual() === id);
      el.classList.toggle('reunida', enReu.indexOf(id) >= 0);
      if (App.Nav.ladoPersona) App.Nav.ladoPersona(el);
    });
  }
  App.marcarEstados = marcarEstados;

  /* Ajustes › General (nombre, quién dirige y carpeta), como en Ajustes del Sistema: filas agrupadas (etiqueta a la
     izquierda, valor a la derecha) y el nombre se guarda solo al terminar de escribir, con «Deshacer». */
  function editarOficina(crear) {
    var hj = (crear || App.hoja)({ titulo: 'General', ancho: 480 });
    var n = h('input.campo.gf-campo', { value: E.oficina.nombre, maxlength: 80, autofocus: !hj.enVentana, 'aria-label': 'Nombre de la oficina' });
    var err = h('div.error-txt');
    var guardado = E.oficina.nombre;
    function guardarNombre() {
      var v = n.value.trim();
      if (!v) { n.value = guardado; return Promise.resolve(); }
      if (v === guardado) return Promise.resolve();
      var antes = guardado;
      err.textContent = '';
      return App.guardando(function () {
        return api.patch('/api/oficina', { nombre: v }).then(function (r) {
          guardado = v; actualizar(r.oficina);
          App.guardado('Nombre guardado.', function () {
            App.guardando(function () { return api.patch('/api/oficina', { nombre: antes }).then(function (r2) { guardado = antes; n.value = antes; actualizar(r2.oficina); }); });
          });
        });
      }, { campo: n });
    }
    n.addEventListener('change', guardarNombre);
    n.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); n.blur(); } });
    /* «Cambiar…» abre «Tu perfil» encima (en el celular, como pantalla de adentro con «‹ General») y al guardar se actualiza */
    var quien = h('div.gf-valor');
    function pintarQuien() {
      App.add(App.vaciar(quien), App.Yo.retrato('retrato-mini', 48), h('span', App.Yo.nombre() || 'Sin nombre todavía'),
        h('button.btn.chico', { onclick: function () { App.Yo.abrir(hj, pintarQuien); } }, 'Cambiar…'));
    }
    pintarQuien();
    var carpeta = h('div.gf-valor', h('span.gf-ruta', { title: E.carpeta }, E.carpeta),
      h('button.btn.chico', { onclick: function () { if (App.nativo.disco) App.nativo.revelar(E.carpeta); else { if (!hj.enVentana) hj.cerrar(); App.Nav.ir('#/archivos/carpeta'); } } },
        App.nativo.disco ? 'Mostrar' : 'Ver archivos'));
    /* el molde de Ajustes (App.Ajustes.grupo): cajas de filas «título | control» y la ayuda debajo */
    var A = App.Ajustes;
    App.add(hj.cuerpo,
      A.grupo(null, [App.ajuste('Nombre', null, n), App.ajuste('Quién la dirige', null, quien)], 'Es el nombre con el que te llaman los agentes.'),
      A.grupo(null, [App.ajuste('Carpeta', null, carpeta)], 'Ahí quedan los agentes, su conocimiento, las actas y los archivos.'), err);
    if (!hj.enVentana) hj.pie.appendChild(App.boton.listo(hj, 'Listo', function () { guardarNombre().then(function () { if (!err.textContent) hj.cerrar(); }); }));
  }

  /* Esc hace lo mismo que la × de la ventana abierta (la del panel, que sabe limpiar lo suyo; en una sección, volver a la
     oficina). Lo llama el Esc global de base.js cuando no queda ningún menú ni hoja por cerrar. */
  App.alEscape = function () { cerrarDesdeBarra(); };
  App.abrirDerecho = function (modo) {
    var antes = App.modoDerecho();
    dom.derecho.classList.add('abierto'); dom.derecho.setAttribute('data-modo', modo); App.Nav.alAbrir(modo);
    if ((antes === 'permisos' || antes === 'parte' || modo === 'parte') && App.Permisos) App.Permisos.repintar();   // vuelven a flotar
  };
  /* `silencioso`: lo cierra la navegación misma (va a pintar otra cosa); si no, en una sección queda el panel vacío */
  App.cerrarDerecho = function (silencioso) {
    var m = dom.derecho.getAttribute('data-modo');
    dom.derecho.classList.remove('abierto');
    dom.derecho.removeAttribute('data-modo');
    alCerrarModo(m);
    if ((m === 'permisos' || m === 'parte') && App.Permisos) App.Permisos.repintar();
    App.Nav.alCerrar(silencioso === true);
  };
  function alCerrarModo(m) {
    if (m === 'agente') App.Agente.alCerrar(); else if (m === 'reunion') App.Reunion.alCerrarPanel();
    else if (m === 'entregables' && App.Entregables) App.Entregables.alCerrarPanel();
    else if (m === 'parte' && App.Parte && App.Parte.alCerrarPanel) App.Parte.alCerrarPanel();
    else if (m === 'trabajo' && App.Trabajo) App.Trabajo.alCerrarPanel();
    else if ((m === 'proyectos' || m === 'proyecto') && App.Proyectos) App.Proyectos.alCerrarPanel();
    else if (m === 'flujos' && App.Flujos && App.Flujos.alCerrarPanel) App.Flujos.alCerrarPanel();
  };
  /* La × de cada ventana (Biblioteca, una charla, Tareas…): el riel abre ventanas de a una y la × la cierra. En la compu
     vuelve a la oficina, como mostrar el escritorio; en el celular, a la lista de la sección. */
  App.cerrarVentana = function () {
    if (App.Nav.enSeccion() && !App.angosto()) App.Nav.ir('#/oficina');
    else if (App.modoDerecho()) App.cerrarDerecho();
  };
  /* La × de la barra de la ventana: aprieta la × del panel (la que sabe limpiar lo suyo, p. ej. el Creador) y, si el
     panel no tiene, cierra la ventana como siempre. */
  function cerrarDesdeBarra() {
    var x = App.modoDerecho() ? dom.derecho.querySelector('.cerrar-panel') : null;
    if (x) x.click(); else App.cerrarVentana();
  }
  /* Mover la ventana del riel arrastrando su barra fina (sólo en la compu: en el celular ocupa la pantalla y la barra
     está oculta). El corrimiento va en --mov-x/--mov-y y lo aplica el CSS con `translate`, así no toca el acomodo de
     nav.js. Siempre queda a la vista un pedazo de la barra. Doble clic en la barra la devuelve a su lugar. */
  function moverVentana(ven, barra) {
    var ASOMA = 80, ox = 0, oy = 0;
    function poner(x, y) {
      ox = Math.round(x); oy = Math.round(y);
      ven.style.setProperty('--mov-x', ox + 'px'); ven.style.setProperty('--mov-y', oy + 'px');
    }
    /* entre los límites de la vista, con el corrimiento ya puesto (también al achicarse la ventana de la app) */
    function limitar() {
      if (!ox && !oy) return;
      var r = ven.getBoundingClientRect(), v = ven.parentNode.getBoundingClientRect();
      if (!r.width) return;
      var nl = Math.max(v.left + ASOMA - r.width, Math.min(v.right - ASOMA, r.left));
      var nt = Math.max(v.top, Math.min(v.bottom - barra.offsetHeight, r.top));
      if (nl !== r.left || nt !== r.top) poner(ox + nl - r.left, oy + nt - r.top);
    }
    window.addEventListener('resize', limitar);
    /* nav.js acomodar, cada vez que la ventana cambia de forma: pegada al riel vuelve a su lugar; flotando, queda a la vista */
    App.ajustarVentana = function (pegada) {
      if (pegada) { if (ox || oy) poner(0, 0); return; }
      if (!ox && !oy) return;
      /* flotando: entera adentro de la vista (no solo un pedazo, como al arrastrar), así la barra y la × se ven */
      var r = ven.getBoundingClientRect(), v = ven.parentNode.getBoundingClientRect();
      if (!r.width) return;
      var nl = r.width >= v.width ? v.left : Math.max(v.left, Math.min(v.right - r.width, r.left));
      var nt = Math.max(v.top, Math.min(v.bottom - barra.offsetHeight, r.top));
      if (nl !== r.left || nt !== r.top) poner(ox + nl - r.left, oy + nt - r.top);
    };
    barra.addEventListener('dblclick', function (e) { if (!e.target.closest('button, a, input')) poner(0, 0); });
    barra.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || e.target.closest('button, a, input')) return;
      e.preventDefault();
      var x0 = e.clientX, y0 = e.clientY, ox0 = ox, oy0 = oy;
      var r0 = ven.getBoundingClientRect(), v = ven.parentNode.getBoundingClientRect();
      barra.setPointerCapture && barra.setPointerCapture(e.pointerId);
      document.body.classList.add('arrastrando-hoja'); document.body.style.cursor = 'grabbing';
      function mover(ev) {
        var nl = Math.max(v.left + ASOMA - r0.width, Math.min(v.right - ASOMA, r0.left + ev.clientX - x0));
        var nt = Math.max(v.top, Math.min(v.bottom - barra.offsetHeight, r0.top + ev.clientY - y0));
        poner(ox0 + nl - r0.left, oy0 + nt - r0.top);
      }
      function soltar() {
        barra.removeEventListener('pointermove', mover); barra.removeEventListener('pointerup', soltar); barra.removeEventListener('pointercancel', soltar);
        document.body.classList.remove('arrastrando-hoja'); document.body.style.cursor = '';
      }
      barra.addEventListener('pointermove', mover); barra.addEventListener('pointerup', soltar); barra.addEventListener('pointercancel', soltar);
    });
  }
  /* La ruta de la barra: la sección y, si hay algo abierto en el panel, su título (el nombre del agente, «Contratar»…) */
  function pintarRuta() {
    if (!dom.ruta) return;
    var sec = App.Nav.nombreSeccion();
    var m = App.modoDerecho(), h2 = m && m !== 'vacio' ? dom.derecho.querySelector('.der-cab h2') : null;
    var tit = h2 ? h2.textContent.trim() : '';
    if (tit === sec) tit = '';   // la vista de la sección misma (Trabajo): no repite «Trabajo › Trabajo»
    /* la cabecera del panel principal: en la compu esta barra ya dice dónde estás, así que su «‹ Volver» y el ícono en el
       cuadradito no se ven (dock.css .cab-principal) y el primer tramo de la ruta hace de «volver» */
    var anterior = dom.derecho.querySelector('.cab-principal'), cab = h2 ? h2.closest('.der-cab') : null;
    if (anterior && anterior !== cab) anterior.classList.remove('cab-principal');
    if (cab) cab.classList.add('cab-principal');
    /* el primer tramo dice adónde vuelve: el «‹» escondido del panel si lo tiene (la ficha de una tarea vuelve a la charla
       de Clara: «Clara › …»; su formulario, a la ficha), si no la sección */
    var vtxt = cab && cab.querySelector(':scope > .volver .volver-txt'), atras = vtxt && vtxt.textContent.trim() ? vtxt.textContent.trim() : sec;
    var clave = sec + '\u0000' + atras + '\u0000' + tit;
    if (dom.ruta.getAttribute('data-clave') === clave) return;
    dom.ruta.setAttribute('data-clave', clave);
    var subir = tit ? h('button.ventana-ruta-sec', { type: 'button', title: 'Volver a ' + atras, onclick: function () {
      var v = dom.derecho.querySelector('.cab-principal > .volver');
      if (v) v.click(); else App.Nav.ir('#/' + App.Nav.seccion());
    } }, atras) : h('b', sec);
    App.add(App.vaciar(dom.ruta), subir, tit ? h('span.sep', '›') : null, tit ? h('b', { title: tit }, tit) : null);
  }
  App.modoDerecho = function () { return dom.derecho && dom.derecho.classList.contains('abierto') ? dom.derecho.getAttribute('data-modo') : null; };

  window.addEventListener('DOMContentLoaded', arrancar);
})();
