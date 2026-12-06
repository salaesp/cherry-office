/* Flujos (docs/plan-creador-flujos.md §7 y §12): tablero de corridas, detalle de una corrida (línea de pasos), hoja «Nueva corrida»
   y editor de las definiciones. Panel derecho en modo «flujos». También anima la pieza en la oficina cuando una corrida cambia de paso
   y cuenta en la barra lateral las corridas que esperan a la persona o están trabadas (llegan con /api/actividad). */
window.App = window.App || {};
App.Flujos = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var api = function () { return App.api; };
  var filtro = 'abiertas';          // abiertas | terminadas | todas
  var abierta = null;               // id de la corrida que muestra el panel (null = lista)
  var idDelFlujoAbierto = null;     // id del flujo que muestra el editor (null = uno nuevo); lo lee la ruta
  var firmaDetalle = '';            // para repintar el detalle solo si algo cambió
  var relojDetalle = null;
  var conocidas = null;             // id -> {paso, quien, estado}; null hasta la primera actividad (la primera no anima)
  var firmaAbiertas = '';
  var borrador = { corrida: null, nota: '', adj: null };   // lo que la persona va cargando en «Te toca» (sobrevive a repintar)
  var editorAbierto = null;          // {sucio(), descartar()} del editor en pantalla: nav.js pregunta antes de salir con cambios

  /* los estados de una corrida y de un paso, con las cinco palabras de App.estado (sus claves son alias de la tabla); lo
     único distinto: un paso «pendiente» todavía no empezó (no te espera a vos) */
  var ESTADO_PASO = { pendiente: 'por_empezar' };
  function palabraPaso(e) { return App.estado.de(ESTADO_PASO[e] || e).palabra; }
  /* terminó, la cancelaste o un paso la cortó: ya no se mueve */
  function estaCerrada(c) { return c.estado === 'terminada' || c.estado === 'cancelada' || c.estado === 'cortada'; }

  function abiertoPanel() { return App.modoDerecho && App.modoDerecho() === 'flujos'; }
  function oficina() { return App.E.oficina || { agentes: [] }; }
  function esPersona(q) { return q === 'persona'; }
  function nombreQuien(q) {
    if (esPersona(q)) return 'Vos';
    var a = q && App.agente(q);
    return a ? a.nombre : '';
  }

  /* quién: retrato del agente, «Vos» o un signo de pregunta si ya no está */
  function marca(q, tam) {
    if (esPersona(q)) { var yo = App.Yo.retrato('retrato', tam || 64); yo.title = 'Vos'; return yo; }
    var a = q && App.agente(q);
    if (a) return App.retratoImg(a, 'retrato', tam || 64);
    return h('div.retrato.sin-asignar', { title: 'Sin asignar' }, '?');
  }
  function insigniaCorrida(estado) { return App.estado(estado); }

  /* ---------------- panel: cabecera ---------------- */
  /* «‹ Trabajo»: las pantallas de flujos (una corrida, la lista de corridas) vuelven a la vista de Trabajo */
  function volverTrabajo() { return { texto: 'Trabajo', titulo: 'Volver a Trabajo', accion: function () { App.Trabajo.abrir(); } }; }
  /* borrar un flujo (desde el «⋯» de Trabajo o del editor); las corridas en marcha siguen hasta terminar */
  function confirmarBorrar(f, listo) {
    App.confirmar('¿Borrar el flujo «' + (f.nombre || 'sin nombre') + '»?', 'Se borra de la oficina. Las corridas que ya están en marcha siguen hasta terminar.', 'Borrar', true).then(function (si) {
      if (!si) return;
      api().del('/api/flujos/' + encodeURIComponent(f.id)).then(function () { App.aviso('Flujo borrado.'); if (listo) listo(); }).catch(App.fallo);
    });
  }

  function prepararPanel() {
    if (App.Agente && App.Agente.alCerrar && App.modoDerecho && App.modoDerecho() === 'agente') App.Agente.alCerrar();
    if (!abiertoPanel()) App.abrirDerecho('flujos');
  }

  /* ---------------- panel: lista de corridas ---------------- */
  /* la lista de corridas (con su filtro) y los flujos; se llega desde Trabajo («Ver las corridas terminadas») */
  function abrir(filtroInicial) {
    if (filtroInicial) filtro = filtroInicial;
    abierta = null; clearTimeout(relojDetalle);
    prepararPanel();
    pintarLista();
  }

  function pintarLista() {
    if (!abiertoPanel()) return;
    clearTimeout(relojDetalle);
    if (abierta !== null) { abierta = null; App.Nav.alAbrir('flujos'); }
    var der = App.dom.derecho, cuerpo = h('div.cuerpo-panel'), pie = h('div.der-pie');
    App.add(App.vaciar(der), App.cabPanel({ icono: 'flujo', titulo: 'Corridas de flujos', volver: volverTrabajo() }), h('div.der-cuerpo', cuerpo), pie);
    App.add(pie, App.acciones(null, h('button.btn.primario', { onclick: function () { nuevaCorrida(); } }, App.icono('enviar'), 'Correr un flujo')));
    /* lo último que se vio con este filtro se pinta al instante; al llegar lo nuevo se repinta solo si cambió */
    var k = 'flujos-corridas:' + filtro, previo = App.recordar.ver(k);
    if (previo) mostrar(previo); else cuerpo.appendChild(App.cargando('Trayendo las corridas y los flujos…'));
    Promise.all([
      api().get('/api/flujos/corridas', { estado: filtro, limite: 100 }),
      api().get('/api/flujos').then(function (r) { return r.flujos || []; }).catch(function () { return null; })
    ]).then(function (rs) {
      if (!abiertoPanel() || abierta !== null || !cuerpo.isConnected) return;
      if (App.recordar.poner(k, rs) || !previo) mostrar(rs);
    }).catch(function (e) { if (!previo) App.vaciar(cuerpo).appendChild(App.avisoCaja('error', e.message)); });
    function mostrar(rs) {
      var cs = rs[0].corridas || [], fs = rs[1];
      var seg = App.elegir({ forma: 'segmento', etiqueta: 'Qué corridas', valor: filtro, alCambiar: function (v) { filtro = v; pintarLista(); },
        opciones: [{ valor: 'abiertas', titulo: 'En curso' }, { valor: 'terminadas', titulo: 'Terminadas' }, { valor: 'todas', titulo: 'Todas' }] });
      var lista = cs.length ? App.caja(cs.map(fila))
        : App.vacio('flujo', filtro === 'terminadas' ? 'Todavía no hay corridas terminadas' : 'Nada en marcha', fs && fs.length && filtro !== 'terminadas' ? 'Elegí un flujo de abajo y tocá «Correr».' : null);
      var catalogo;
      if (fs === null) catalogo = App.avisoCaja('error', 'No pude traer los flujos.');
      else if (!fs.length) {
        catalogo = App.vacio('flujo', 'Todavía no hay flujos', 'Un flujo pasa un trabajo de agente en agente, con tu aprobación donde haga falta.',
          [App.movil && !App.secretaria() ? null : h('button.btn', { onclick: function () { App.pedirleASecretaria(); } }, App.icono('chispa'), App.secretaria() ? 'Pedírselo a ' + App.secretaria().nombre : 'Armar un flujo con el Creador'),
            h('button.btn.primario', { onclick: function () { editor(null); } }, App.icono('mas'), 'Nuevo flujo')]);
      } else catalogo = App.caja(fs.map(filaFlujo));
      App.add(App.vaciar(cuerpo),
        h('div.flu-filtro', seg),
        App.seccion('Corridas', lista, { cuenta: cs.length ? String(cs.length) : null }),
        App.seccion('Flujos de la oficina', catalogo, { accion: fs && fs.length ? h('button.btn.chico.fantasma', { onclick: function () { editor(null); } }, App.icono('mas'), 'Nuevo flujo') : null }));
    }
  }

  /* un flujo definido: «N pasos», «Correr» (en el celular, en el «⋯») y lo demás en el «⋯» */
  function filaFlujo(f) {
    var n = (f.pasos || []).length, activo = f.activo !== false;
    var mas = [];
    if (activo) mas.push({ texto: 'Correr…', icono: 'enviar', soloAngosto: true, accion: function () { nuevaCorrida(f.id); } });
    mas.push({ texto: 'Editar…', icono: 'lapiz', accion: function () { editor(f.id); } });
    return App.fila({ marca: 'flujo', tono: 'info', titulo: f.nombre, sub: n + (n === 1 ? ' paso' : ' pasos') + (f.eventoInfo ? ' · ' + f.eventoInfo.texto : ''), title: f.nombre + (f.descripcion ? ' · ' + f.descripcion : ''),
      alTocar: function () { ficha(f.id); }, estado: activo ? null : App.estado('en_pausa'),
      principal: activo ? h('button.btn.chico.solo-ancho', { onclick: function () { nuevaCorrida(f.id); } }, App.icono('enviar'), 'Correr') : null,
      mas: mas, notaMas: f.descripcion || null });
  }

  /* una corrida: quién la tiene (o el ícono si ya cerró) · nombre · «flujo · paso · quién · cuándo» · estado */
  function fila(c) {
    var cerrada = estaCerrada(c);
    var paso = cerrada ? (c.estado === 'terminada' ? 'Completo' : c.estado === 'cortada' ? 'Hasta «' + (c.pasoNombre || 'paso ' + ((c.paso | 0) + 1)) + '»' : 'Cancelada') : (c.pasoNombre || 'Paso ' + ((c.paso | 0) + 1)) + (c.total ? ' (' + ((c.paso | 0) + 1) + ' de ' + c.total + ')' : '');
    var sub = (c.flujoNombre || c.flujo) + (c.disparo ? ' · ' + textoDisparo(c.disparo) : '') + ' · ' + paso + (cerrada || !c.quien ? '' : ' · ' + (nombreQuien(c.quien) || 'Sin asignar')) + ' · ' + App.hace(c.actualizada);
    return App.fila({ marca: cerrada ? 'flujo' : marca(c.quien, 64), titulo: c.nombre, sub: sub, title: sub,
      estado: insigniaCorrida(c.estado), alTocar: function () { verCorrida(c.id); } });
  }

  /* una corrida que arrancó sola (#43): por qué */
  function textoDisparo(d) {
    return d.tipo === 'mail' ? 'arrancó por un mail' : d.tipo === 'whatsapp' ? 'arrancó por WhatsApp' : 'arrancó por un aviso';
  }

  /* ---------------- panel: la ficha de un flujo (bocetos/ficha-tarea-y-flujo.html, 2) ----------------
     Lo que abre tocar un flujo: de qué se trata, sus pasos en una cadena (quién hace qué) y sus corridas; al pie «⋯»,
     «Editar» (el editor, otra página) y «Correr». Misma forma que la ficha de una tarea. Ruta: #/trabajo/flujos/ver/<id> */
  var fichaId = null;
  function ficha(id) {
    if (!id) { App.Trabajo.abrir(); return; }
    fichaId = String(id); abierta = null; clearTimeout(relojDetalle);
    if (App.Agente && App.Agente.alCerrar && App.modoDerecho && App.modoDerecho() === 'agente') App.Agente.alCerrar();
    var hj = App.hojaEnPanel({ titulo: 'Flujo', icono: 'flujo', volver: volverTrabajo() }, 'flujo');
    hj.el.classList.add('hoja-flujo');
    App.add(hj.cuerpo, App.cargando('Trayendo el flujo…'));
    Promise.all([
      api().get('/api/flujos'),
      api().get('/api/flujos/corridas', { flujo: fichaId, estado: 'todas', limite: 20 }).catch(function () { return { corridas: null }; })
    ]).then(function (rs) {
      if (!hj.el.isConnected || fichaId !== String(id)) return;
      var f = (rs[0].flujos || []).filter(function (x) { return x.id === fichaId; })[0];
      if (!f) { App.vaciar(hj.cuerpo).appendChild(App.avisoCaja('error', 'Ese flujo ya no está.')); return; }
      pintarFicha(hj, f, rs[1].corridas);
    }).catch(function (e) { if (hj.el.isConnected) App.vaciar(hj.cuerpo).appendChild(App.avisoCaja('error', e.message)); });
  }
  function pintarFicha(hj, f, cs) {
    var pasos = f.pasos || [], n = pasos.length, activo = f.activo !== false;
    hj.titulo(f.nombre || 'Flujo');
    hj.sub(n + (n === 1 ? ' paso' : ' pasos') + ' · ' + (f.eventoInfo ? f.eventoInfo.texto.charAt(0).toLowerCase() + f.eventoInfo.texto.slice(1) : 'lo arrancás vos'));
    hj.estado(activo ? null : App.estado('en_pausa'));

    var aviso = f.eventoInfo && f.eventoInfo.problema ? App.avisoCaja('aviso', f.eventoInfo.problema) : null;
    var desc = f.descripcion ? App.seccion('De qué se trata', App.caja(h('div.vt-bloque', h('p.flu-ficha-txt', f.descripcion)))) : null;
    /* la cadena: cada paso con quién lo hace (cara, «Vos» o «?») y qué; una condición, con su rombo */
    var cadena = h('ol.flu-cadena');
    pasos.forEach(function (p, i) {
      var cond = p.tipo === 'condicion';
      var quien = cond ? h('span.flu-esl-quien', h('span.flu-rombo', '◆'), 'Se decide') : App.agente(p.quien) ? h('span.flu-esl-quien', App.persona(App.agente(p.quien), { cara: 'retrato', tam: 48 }))
        : h('span.flu-esl-quien', marca(p.quien, 48), nombreQuien(p.quien) || 'Sin asignar');
      cadena.appendChild(h('li.flu-eslabon' + (cond ? '.cond' : ''), quien, h('b.flu-esl-que', p.nombre || ('Paso ' + (i + 1))),
        p.aprobacion ? h('small.flu-esl-nota', 'Con tu aprobación') : null));
    });
    var secPasos = n ? App.seccion('Pasos', cadena) : null;

    var corridas;
    if (cs === null) corridas = App.seccion('Corridas', App.avisoCaja('error', 'No pude traer las corridas.'));
    else if (!cs.length) corridas = App.seccion('Corridas', h('div.ayuda', 'Todavía no corrió. ' + (activo ? '«Correr» lo arranca.' : 'Está en pausa: se reanuda desde «Editar».')));
    else {
      var abiertas = cs.filter(function (c) { return !estaCerrada(c); }), cerradas = cs.filter(estaCerrada);
      var vis = abiertas.concat(cerradas).slice(0, 5);
      corridas = App.seccion('Corridas', App.caja(vis.map(fila)), {
        cuenta: (abiertas.length ? abiertas.length + (abiertas.length === 1 ? ' en marcha · ' : ' en marcha · ') : '') + cs.length + (cs.length >= 20 ? ' o más' : '') + ' en total',
        accion: cs.length > vis.length ? h('button.btn.fantasma.chico', { type: 'button', onclick: function () { abrir('todas'); } }, 'Ver todas') : null });
    }
    App.add(App.vaciar(hj.cuerpo), h('div.cuerpo-panel.flu-ficha', aviso, desc, secPasos, corridas));

    var mas = App.botonMas(function () {
      return [{ texto: 'Ver todas las corridas', icono: 'flujo', accion: function () { abrir('todas'); } },
        '-', { texto: 'Borrar…', icono: 'papelera', peligro: true, accion: function () { confirmarBorrar(f, function () { App.Trabajo.abrir(); }); } }];
    }, { nota: function () { return f.descripcion || ''; } });
    App.add(App.vaciar(hj.pie), App.acciones([mas], [
      h('button.btn', { onclick: function () { editor(f.id); } }, App.icono('lapiz'), 'Editar'),
      activo ? h('button.btn.primario', { onclick: function () { nuevaCorrida(f.id); } }, App.icono('enviar'), 'Correr') : null].filter(Boolean)));
  }

  /* ---------------- panel: detalle de una corrida ---------------- */
  function verCorrida(id) {
    id = +id;
    if (!id) { abrir(); return; }
    var cambio = abierta !== id, yaAbierto = abiertoPanel();
    abierta = id; firmaDetalle = '';
    prepararPanel();
    if (yaAbierto && cambio) App.Nav.alAbrir('flujos');
    if (borrador.corrida !== id) borrador = { corrida: id, nota: '', adj: null };
    App.vaciar(App.dom.derecho).appendChild(App.cargando('Trayendo la corrida…'));
    cargarDetalle(id, true);
  }

  function cargarDetalle(id, forzar) {
    return api().get('/api/flujos/corridas/' + id).then(function (r) {
      if (abierta !== id || !abiertoPanel()) return;
      var f = firma(r);
      if (forzar || f !== firmaDetalle) { firmaDetalle = f; pintarDetalle(r); }
      vigilar(id, r);
    }).catch(function (e) {
      if (abierta !== id) return;
      App.fallo(e); pintarLista();
    });
  }

  function firma(r) {
    return r.corrida.estado + '|' + r.corrida.paso + '|' + (r.pasos || []).map(function (p) {
      return (p.intentos || []).map(function (i) { return i.id + ':' + i.estado + ':' + (i.entrega ? i.entrega.id + i.entrega.estado : '') + ':' + (i.consultas || []).length + ':' + (i.sid || ''); }).join(',');
    }).join(';');
  }

  /* mientras haya pasos corriendo (o por empezar) se vuelve a leer cada 3 s */
  function vigilar(id, r) {
    clearTimeout(relojDetalle);
    var c = r.corrida;
    if (c.estado !== 'en_curso') return;
    var activo = (r.pasos || []).some(function (p) {
      return (p.intentos || []).some(function (i) { return i.estado === 'corriendo' || i.estado === 'pendiente'; });
    });
    if (!activo) return;
    relojDetalle = setTimeout(function () {
      if (abierta !== id || !abiertoPanel()) return;
      cargarDetalle(id, false);
    }, 3000);
  }

  function ultimoIntento(p) { var l = p.intentos || []; return l.length ? l[l.length - 1] : null; }

  /* la corrida: cabecera (flujo · cuándo + su estado; «Cancelar la corrida» en el «⋯»), el contexto y los pasos, cada uno
     una fila con su estado y, debajo, lo que hay que hacer en el paso actual. Al pie, «Volver a un paso…» */
  /* Abierta: lo de ahora arriba (lo que te toca, la aprobación, el agente trabajando o lo trabado), después «Ya hecho» y
     «Después». Cerrada: todos los pasos. La cabecera dice quién la arrancó (desde una charla) o de qué flujo es; la charla
     que la arrancó, el contexto, «Volver a un paso…» y cancelar van en el «⋯». */
  function pintarDetalle(r) {
    var c = r.corrida, pasos = r.pasos || [], der = App.dom.derecho, arr = r.arranco;
    var abiertaC = !estaCerrada(c);
    var cuerpo = h('div.cuerpo-panel.flu-detalle');
    var mas = [];
    if (arr && arr.sid && App.agente(arr.agente)) mas.push({ texto: 'Ver la charla con ' + (arr.nombre || nombreQuien(arr.agente)), icono: 'reunion', accion: function () { App.Agente.abrirSesion(arr.agente, arr.sid); } });
    if (c.contexto) mas.push({ texto: 'Ver el contexto', icono: 'abrir', accion: function () { verContexto(c); } });
    /* su proyecto, si está en uno (se trae aparte y se cachea: App.Proyectos.de); si no, se puede sumar a uno */
    var proy = App.Proyectos && App.Proyectos.vinculado ? App.Proyectos.vinculado('corrida', String(c.id)) : null;
    if (proy) mas.push({ texto: 'Ver el proyecto «' + proy.titulo + '»', icono: 'bandera', accion: function () { App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(proy.slug)); } });
    else if (App.Proyectos && App.Proyectos.sumarCorrida) mas.push({ texto: 'Sumar a un proyecto…', icono: 'bandera', accion: function () { App.Proyectos.sumarCorrida(c, function () { cargarDetalle(c.id, true); }); } });
    if (abiertaC && pasos.length) mas.push({ texto: 'Volver a un paso…', icono: 'atras', accion: function () { volverAPaso(c, pasos); } });
    if (abiertaC) { if (mas.length) mas.push('-'); mas.push({ texto: 'Cancelar el flujo…', icono: 'cerrar', peligro: true, accion: function () { cancelar(c); } }); }
    var sub = arr ? 'Lo arrancó ' + (arr.nombre || nombreQuien(arr.agente)) + ' · ' + App.hace(c.creada)
      : (c.flujoNombre || c.flujo) + ' · ' + (c.disparo ? textoDisparo(c.disparo) + ' ' : '') + App.hace(c.creada);
    var cab = App.cabPanel({ icono: (arr && App.agente(arr.agente)) || 'flujo', titulo: c.nombre, sub: sub,
      estado: insigniaCorrida(c.estado), volver: volverTrabajo(), mas: mas.length ? mas : null });
    App.add(App.vaciar(der), cab, h('div.der-cuerpo', cuerpo));
    if (!pasos.length) return;
    App.add(cuerpo, barraCorrida(c, pasos));
    if (!abiertaC) {
      App.add(cuerpo, App.seccion('Pasos', h('div.caja.flu-pasos', pasos.map(function (p, i) { return pasoItem(c, p, i, pasos); }))));
      return;
    }
    var actual = pasos[c.paso], hechos = [], despues = [];
    pasos.forEach(function (p, i) {
      if (i === c.paso) return;
      if (i < c.paso) { if (ultimoIntento(p)) hechos.push(pasoItem(c, p, i, pasos, { hecho: true })); }
      else if (!noTomado(pasos, i)) despues.push(pasoDespues(p, i));
    });
    var est = actual ? (ultimoIntento(actual) || {}).estado : '';
    var titAhora = c.estado === 'esperando_persona' ? 'Te toca' : c.estado === 'esperando_aprobacion' ? 'Para aprobar' : c.estado === 'trabada' || est === 'error' ? 'Se trabó' : 'Ahora';
    if (actual) App.add(cuerpo, App.seccion(titAhora, h('div.caja.flu-pasos.flu-ahora' + (titAhora === 'Te toca' || titAhora === 'Para aprobar' ? '.te-espera' : ''), pasoItem(c, actual, c.paso, pasos))));
    if (hechos.length) App.add(cuerpo, App.seccion('Ya hecho', h('div.caja.flu-pasos', hechos)));
    if (despues.length) App.add(cuerpo, App.seccion('Después', h('div.caja.flu-pasos', despues)));
  }
  /* «Paso 2 de 3» con una barrita por paso (hechos en verde, el actual en el color de su estado) */
  function barraCorrida(c, pasos) {
    var n = pasos.length, cerrada = estaCerrada(c), clase = c.estado === 'esperando_persona' || c.estado === 'esperando_aprobacion' ? 'espera' : c.estado === 'trabada' ? 'falla' : 'trab';
    var marcas = pasos.map(function (p, i) {
      var u = ultimoIntento(p), hecho = u && (u.estado === 'listo' || u.estado === 'saltado');
      return h('i' + (cerrada ? (hecho ? '.ok' : '') : i < c.paso ? (noTomado(pasos, i) ? '' : '.ok') : i === c.paso ? '.' + clase : ''));
    });
    var txt = cerrada ? (c.estado === 'terminada' ? 'Terminó' : c.estado === 'cortada' ? 'Se cortó en el paso ' + (c.paso + 1) : 'Cancelado en el paso ' + (c.paso + 1)) : 'Paso ' + (c.paso + 1) + ' de ' + n;
    return h('div.flu-progreso', h('div.fila-pasos', marcas), h('div.flu-progreso-txt', txt));
  }
  /* un paso que todavía no llegó: número, nombre y quién */
  function pasoDespues(p, i) {
    var def = p.def || {}, cond = def.tipo === 'condicion';
    return App.fila({ marca: cond ? h('span.ico.flu-rombo', '◇') : marca(def.quien, 48), titulo: (i + 1) + '. ' + (def.nombre || (cond ? 'Condición' : 'Paso')),
      sub: cond ? 'Se decide' : nombreQuien(def.quien) || 'Sin asignar', clase: 'paso-fila.flu-despues' });
  }
  function verContexto(c) {
    var sp = App.Adjuntos.separar(c.contexto || '');
    var hj = App.hoja({ titulo: 'Contexto', sinPie: true });
    App.add(hj.cuerpo, h('div.caja.flu-contexto', sp.texto ? h('div', sp.texto) : null, sp.rutas.length ? App.Adjuntos.chips(sp.rutas) : null));
  }

  /* un paso: la fila (quién · cuándo y su estado; la conversación, la entrega y los datos del paso en su «⋯») y, debajo,
     lo que está pasando (en vivo, consultas, notas) y lo que hay que hacer si es el paso actual */
  /* ramas (#42): el tramo [desde, hasta) de la respuesta r de la condición k, como Ramas.tramo del servidor */
  function tramo(pasos, k, r) {
    var defs = pasos.map(function (p) { return p.def || {}; });
    var res = (defs[k].respuestas || [])[r];
    if (!res || !res.paso) return null;
    var idx = function (id) { return defs.findIndex(function (d) { return d.id === id; }); };
    var desde = idx(res.paso);
    var otros = (defs[k].respuestas || []).map(function (x) { return x.paso ? idx(x.paso) : -1; }).filter(function (j) { return j > desde; });
    return { desde: desde, hasta: otros.length ? Math.min.apply(null, otros) : Infinity };
  }
  /* si el paso i quedó en una rama que no se tomó */
  function noTomado(pasos, i) {
    for (var k = 0; k < i; k++) {
      var d = pasos[k].def || {}, u = ultimoIntento(pasos[k]);
      if (d.tipo !== 'condicion' || !u || u.estado !== 'listo' || !u.resultado || u.resultado.tipo !== 'condicion') continue;
      var t = tramo(pasos, k, u.resultado.respuesta);
      if (!t || i < t.desde || i >= t.hasta) return true;
    }
    return false;
  }

  /* una condición en la corrida: la pregunta, qué respuesta eligió y por qué; trabada, se elige a mano o se reintenta */
  function pasoCondicion(c, p, i) {
    var def = p.def || {}, ult = ultimoIntento(p), est = ult ? ult.estado : '', actual = i === c.paso && !estaCerrada(c);
    var res = ult && ult.estado === 'listo' && ult.resultado && ult.resultado.tipo === 'condicion' ? ult.resultado : null;
    var sub = res ? h('span', h('span.flu-cond-resp', ult.eleccion || ''), res.persona ? ' · la elegiste vos' : '')
      : est === 'corriendo' ? 'Decidiendo…' : est === 'error' ? 'No pudo decidir' : 'Condición';
    var filaP = App.fila({ marca: h('span.ico.flu-rombo', '◇'), titulo: def.nombre || 'Condición', sub: sub, clase: 'paso-fila.flu-cond-paso',
      estado: est && est !== 'listo' ? App.estado(ESTADO_PASO[est] || est) : null });
    var det = h('div.paso-det');
    if (res && res.motivo && !res.persona) det.appendChild(h('div.paso-nota', '«' + res.motivo + '»'));
    if (ult && ult.estado === 'error' && ult.nota) det.appendChild(h('div.paso-nota', ult.nota));
    if (actual && (c.estado === 'trabada' || est === 'error' || est === 'pendiente')) {
      var botones = (def.respuestas || []).map(function (r, k) {
        return h('button.btn', { onclick: function (ev) {
          ev.currentTarget.disabled = true;
          api().post('/api/flujos/corridas/' + c.id + '/elegir', { respuesta: k }).then(function () { cargarDetalle(c.id, true); }).catch(App.fallo);
        } }, r.texto);
      });
      det.appendChild(h('div.ayuda', 'Elegí la respuesta vos, o probá de nuevo:'));
      det.appendChild(App.acciones(botones, h('button.btn.primario', { onclick: function () { accion(c, 'reintentar'); } }, 'Reintentar')));
    }
    return h('div.paso-bloque' + (actual ? '.actual' : ''), filaP, det.childNodes.length ? det : null);
  }

  /* op.hecho: en «Ya hecho»: sin la insignia «Listo» y con el principio de la entrega debajo */
  function pasoItem(c, p, i, pasos, op) {
    op = op || {};
    if ((p.def || {}).tipo === 'condicion') return pasoCondicion(c, p, i);
    var def = p.def || {}, ult = ultimoIntento(p), cerrada = estaCerrada(c);
    var est = ult ? ult.estado : '', actual = i === c.paso && !cerrada;
    var quien = def.quien, nom = nombreQuien(quien);
    var sin = p.sinAsignar || (!esPersona(quien) && !nom);
    var cuando = ult ? (ult.estado === 'pendiente' && ult.despues ? 'arranca ' + App.fecha(ult.despues) : App.hace(ult.fin || ult.inicio)) : '';
    var nota = [def.recibe ? 'Recibe: ' + def.recibe : '', def.entrega ? 'Entrega: ' + def.entrega : '', def.aprobacion ? 'Pide tu aprobación' : '',
      def.esperaDias ? 'Espera ' + def.esperaDias + (def.esperaDias === 1 ? ' día' : ' días') + ' después del paso anterior' : ''].filter(Boolean).join(' · ');
    var ints = p.intentos || [], mas = [];
    ints.forEach(function (it) {
      var n = ints.length > 1 ? ' (intento ' + it.intento + ')' : '';
      var detalle = ints.length > 1 ? palabraPaso(it.estado) + ' · ' + App.hace(it.fin || it.inicio) : null;
      if (it.sid && it.agente) mas.push({ texto: 'Ver la conversación' + n, icono: 'reunion', nota: detalle, accion: function () { App.Agente.abrirSesion(it.agente, it.sid); } });
      if (it.entrega) mas.push({ texto: 'Ver la entrega' + n, icono: 'abrir', nota: detalle, accion: function () { App.Entregables.abrir(it.entrega.id); } });
    });
    /* tocar el paso abre lo que hizo su agente: la entrega del último intento (o su conversación, si todavía no entregó);
       los intentos anteriores y la conversación siguen en el «⋯» */
    var conSid = ints.filter(function (it) { return it.sid && it.agente && App.agente(it.agente); }), ultC = conSid[conSid.length - 1];
    var alTocar = ult && ult.entrega ? function () { App.Entregables.abrir(ult.entrega.id); }
      : ultC ? function () { App.Agente.abrirSesion(ultC.agente, ultC.sid); } : null;
    var fuera = !ult && pasos && noTomado(pasos, i);
    var filaP = App.fila({ marca: marca(quien, 48), titulo: (i + 1) + '. ' + (def.nombre || 'Paso'), sub: fuera ? 'Rama no tomada' : (sin ? 'Sin asignar' : nom) + (cuando ? ' · ' + cuando : ''),
      estado: est && !(op.hecho && est === 'listo') && !(actual && (est === 'esperando_persona' || est === 'esperando_aprobacion')) ? App.estado(ESTADO_PASO[est] || est) : null, mas: mas.length || nota ? mas : null, notaMas: nota || null, clase: 'paso-fila' + (sin && !fuera ? '.sin' : '') + (fuera ? '.flu-no-tomada' : ''),
      alTocar: alTocar, title: ult && ult.entrega ? 'Ver la entrega' : ultC ? 'Ver la conversación de ' + (nombreQuien(ultC.agente) || 'su agente') : null });
    var det = h('div.paso-det');
    if (op.hecho && ult && ult.entrega && ult.entrega.resumen) det.appendChild(h('div.paso-extracto', '«' + ult.entrega.resumen + '»'));
    ints.forEach(function (it) {
      if (it.estado === 'corriendo') {
        var vivo = h('div.paso-vivo', { 'data-agente': it.agente || def.quien });
        pintarVivo(vivo);
        det.appendChild(vivo);
      }
      if (it.consultas && it.consultas.length) det.appendChild(consultasIntento(it.consultas));
      if (it.nota) det.appendChild(h('div.paso-nota', h('b', 'Nota: '), it.nota));
      /* lo que decidió el agente del paso: cortar la corrida o devolverla a un paso anterior */
      if (it.eleccion) det.appendChild(h('div.paso-nota', h('b', 'Elegiste: '), it.eleccion));
      if (it.resultado && it.estado === 'listo') det.appendChild(h('div.paso-nota', h('b', it.resultado.tipo === 'cortar' ? 'Cortó la corrida acá: ' : 'Lo devolvió al paso ' + ((it.resultado.a | 0) + 1) + ': '), it.resultado.motivo));
    });
    /* lo que hay que hacer en el paso actual, según su estado */
    if (actual) {
      if (est === 'esperando_aprobacion' && ult && ult.entrega) {
        det.appendChild(App.acciones(null, h('button.btn.primario', { onclick: function () { App.Entregables.abrir(ult.entrega.id); } }, 'Revisar la entrega')));
      } else if (est === 'esperando_persona') {
        det.appendChild(teToca(c, def));
      } else if (c.estado === 'trabada' || est === 'error') {
        det.appendChild(App.acciones([h('button.btn', { onclick: function () { saltar(c, def); } }, 'Saltar este paso')],
          h('button.btn.primario', { onclick: function () { accion(c, 'reintentar'); } }, 'Reintentar')));
      }
    }
    return h('div.paso-bloque' + (actual ? '.actual' : ''), filaP, det.childNodes.length ? det : null);
  }

  /* ---------------- en vivo: qué está haciendo el agente del paso ---------------- */
  var VERBO = { pensando: 'Pensando', leyendo: 'Leyendo', escribiendo: 'Escribiendo', buscando: 'Buscando', consultando: 'Consultando a', trabajando: 'Trabajando' };
  function pintarVivo(el) {
    var t = (App.E.actividad || {})[el.getAttribute('data-agente')];
    App.vaciar(el);
    if (!t) { App.add(el, h('span.giro'), h('span', 'Arrancando…')); return; }
    App.add(el, h('span.giro'),
      h('span.paso-vivo-txt', (VERBO[t.estado] || 'Trabajando') + (t.objetivo ? ' ' + t.objetivo : '…')),
      t.desde ? h('span.paso-vivo-hace', App.hace(t.desde)) : null);
  }
  function pintarVivos() { document.querySelectorAll('.paso-vivo[data-agente]').forEach(pintarVivo); }

  /* lo que el agente le preguntó a sus colegas en ese intento */
  function consultasIntento(cs) {
    var det = h('details.paso-consultas', h('summary', App.icono('reunion'), cs.length === 1 ? 'Consultó a ' + cs[0].aNombre : cs.length + ' consultas a colegas'));
    cs.forEach(function (q) {
      det.appendChild(h('div.paso-consulta',
        h('div.paso-consulta-p', h('b', q.aNombre + ': '), q.pregunta),
        q.respuesta ? h('div.paso-consulta-r', q.respuesta) : q.error ? h('div.paso-consulta-r.error-txt', q.error) : h('div.paso-consulta-r', h('span.giro'), ' Esperando respuesta…')));
    });
    return det;
  }

  /* ---------------- «Te toca»: archivos (App.Adjuntos), nota y Hecho ---------------- */
  function teToca(c, def) {
    /* los archivos elegidos sobreviven a que el detalle se repinte: el mismo App.Adjuntos mientras sea esta corrida */
    if (!borrador.adj) borrador.adj = App.Adjuntos({ texto: 'Agregar archivos' });
    var adj = borrador.adj;
    var nota = h('textarea.campo', { rows: 3, maxlength: 4000, placeholder: 'Una nota para el equipo (opcional)', 'aria-label': 'Nota para el equipo', value: borrador.nota,
      oninput: function () { borrador.nota = nota.value; } });
    var ok = h('button.btn.primario', { onclick: enviar }, 'Hecho');
    function enviar() {
      ok.disabled = true; adj.error.textContent = '';
      var leidos = [];
      adj.leer().then(function (archivos) {
        leidos = archivos;
        var cuerpo = { nota: nota.value.trim() };
        if (archivos.length) cuerpo.archivos = archivos;
        return api().post('/api/flujos/corridas/' + c.id + '/hecho', cuerpo);
      }).then(function () {
        adj.guardarEnBiblioteca(leidos);
        borrador = { corrida: c.id, nota: '', adj: null };
        App.aviso('Listo, la corrida sigue.');
        if (App.Actividad) App.Actividad.ya();
        cargarDetalle(c.id, true);
      }).catch(function (e) { adj.error.textContent = e.message; ok.disabled = false; });
    }
    var bloque = h('div.te-toca',
      /* el título de la sección ya dice «Te toca»: acá solo qué entregar */
      h('div.ayuda', def.entrega ? 'Entregá: ' + def.entrega + '.' : 'Cuando termines, marcalo como hecho.'),
      nota, adj.lista, adj.error, App.acciones([adj.boton, adj.input], ok));
    adj.zona(bloque, nota);
    return bloque;
  }

  /* ---------------- acciones sobre la corrida ---------------- */
  function accion(c, nombre) {
    return api().post('/api/flujos/corridas/' + c.id + '/' + nombre).then(function () {
      if (App.Actividad) App.Actividad.ya();
      cargarDetalle(c.id, true);
    }).catch(App.fallo);
  }
  function saltar(c, def) {
    App.confirmar('Saltar este paso', '«' + (def.nombre || 'Paso') + '» queda sin hacer y la corrida sigue con el paso que viene.', 'Saltar el paso').then(function (si) {
      if (si) accion(c, 'saltar');
    });
  }
  function cancelar(c) {
    App.confirmar('Cancelar la corrida', '«' + c.nombre + '» se frena y no se puede retomar. Lo que ya se entregó queda guardado.', 'Cancelar la corrida', true).then(function (si) {
      if (!si) return;
      accion(c, 'cancelar').then(function () { App.aviso('Corrida cancelada.'); });
    });
  }

  function volverAPaso(c, pasos) {
    var hj = App.hoja({ titulo: 'Volver a un paso', ancho: 520 });
    var hasta = Math.min(c.paso, pasos.length - 1);
    var elegido = hasta, err = h('div.error-txt'), opciones = [];
    for (var i = 0; i <= hasta; i++) {
      var def = pasos[i].def || {};
      opciones.push({ valor: i, titulo: (i + 1) + '. ' + (def.nombre || 'Paso'), sub: nombreQuien(def.quien) || 'Sin asignar' });
    }
    var lista = App.elegir({ forma: 'lista', etiqueta: 'Reabrir desde', opciones: opciones, valor: elegido, alCambiar: function (v) { elegido = v; } });
    var nota = h('textarea.campo', { rows: 4, maxlength: 4000, placeholder: 'Qué hay que rehacer. Por ejemplo: la nueva toma, sin el ruido de fondo.' });
    App.add(hj.cuerpo,
      h('div.fila-campo', h('label.etiqueta-campo', 'Reabrir desde'), lista),
      h('div.fila-campo', h('label.etiqueta-campo', 'Nota para quien lo rehace'),
        h('div.ayuda.antes', 'El paso se hace de nuevo con la nota en la consigna. Los pasos que vienen después se rehacen cuando este termine.'), nota), err);
    var ok = h('button.btn.primario', { onclick: function () {
      ok.disabled = true; err.textContent = '';
      api().post('/api/flujos/corridas/' + c.id + '/volver', { paso: elegido, nota: nota.value.trim() }).then(function () {
        hj.cerrar(); App.aviso('Volvió al paso ' + (elegido + 1) + '.');
        if (App.Actividad) App.Actividad.ya();
        cargarDetalle(c.id, true);
      }).catch(function (e) { err.textContent = e.message; ok.disabled = false; });
    } }, 'Volver a este paso');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok));
  }

  /* ---------------- hoja: correr un flujo ---------------- */
  function nuevaCorrida(flujoId) {
    var hj = App.hoja({ titulo: 'Correr un flujo', ancho: 520 });
    hj.cuerpo.classList.add('flu-form');
    App.add(hj.cuerpo, App.cargando('Trayendo los flujos…'));
    api().get('/api/flujos').then(function (r) {
      var fs = (r.flujos || []).filter(function (f) { return f.activo !== false; });
      App.vaciar(hj.cuerpo);
      if (!fs.length) {
        App.add(hj.cuerpo, App.vacio('flujo', 'Todavía no hay flujos para correr', App.secretaria() ? 'Pedíselos a ' + App.secretaria().nombre + ' o armalos a mano.' : 'Armalos con el Creador o a mano.'));
        /* celular: el Creador es de la compu; a la secretaría sí se le puede pedir, y el editor anda en los dos */
        App.add(hj.pie, App.boton.cerrar(hj),
          App.movil && !App.secretaria() ? null : h('button.btn', { onclick: function () { hj.cerrar(); App.pedirleASecretaria(); } }, App.icono('chispa'), App.secretaria() ? 'Pedírselo a ' + App.secretaria().nombre : 'Armar con el Creador'),
          App.boton.principal(h('button.btn.primario', { onclick: function () { hj.cerrar(); editor(null); } }, 'Nuevo flujo')));
        return;
      }
      /* el flujo: si ya viene elegido, su nombre con «Cambiar»; si no, la lista para elegir (sin <select>) */
      var elegido = flujoId && fs.some(function (f) { return f.id === flujoId; }) ? flujoId : (fs.length === 1 ? fs[0].id : null);
      var zonaFlujo = h('div');
      function textoFlujo(f) { return f.pasos.length + (f.pasos.length === 1 ? ' paso' : ' pasos') + (f.descripcion ? ' · ' + f.descripcion : ''); }
      function pintarFlujo() {
        App.vaciar(zonaFlujo);
        var f = fs.filter(function (x) { return x.id === elegido; })[0];
        if (f) {
          zonaFlujo.appendChild(App.grupoForm([['Flujo', h('div.gf-valor', h('span.flu-elegido', { title: textoFlujo(f) }, f.nombre),
            fs.length > 1 ? h('button.btn.chico', { type: 'button', onclick: function () { elegido = null; pintarFlujo(); } }, 'Cambiar') : null)]], textoFlujo(f)));
        } else {
          zonaFlujo.appendChild(App.seccion('Elegí el flujo', App.elegir({ forma: 'lista', etiqueta: 'Flujo', valor: null,
            opciones: fs.map(function (x) { return { valor: x.id, titulo: x.nombre, sub: textoFlujo(x), icono: 'flujo' }; }),
            alCambiar: function (v) { elegido = v; pintarFlujo(); } })));
        }
      }
      pintarFlujo();
      var nombre = h('input.campo.gf-campo', { maxlength: 80, placeholder: 'Clase 7', autofocus: true, 'aria-label': 'Nombre de esta corrida' });
      var ctx = h('textarea.campo', { rows: 4, maxlength: 4000, 'aria-label': 'Contexto', placeholder: 'Lo que el equipo tiene que saber para arrancar: el tema, el público, las fechas…' });
      var err = h('div.error-txt');
      var adj = App.Adjuntos({ texto: 'Adjuntar', error: err });
      adj.zona(hj.cuerpo, ctx);
      App.add(hj.cuerpo, zonaFlujo,
        App.grupoForm([['Nombre de la corrida', nombre], ['Contexto', ctx]]),
        App.grupoForm([['Archivos', h('div.gf-valor', adj.boton, adj.input)]], 'Fotos, documentos o lo que el equipo tenga que mirar. Los ven todos los pasos.'),
        adj.lista, err);
      var ok = h('button.btn.primario', { onclick: empezar }, 'Empezar');
      function empezar() {
        var n = nombre.value.trim();
        if (!elegido) { err.textContent = 'Elegí qué flujo querés correr.'; return; }
        if (!n) { err.textContent = 'Ponele un nombre a la corrida, por ejemplo «Clase 7».'; nombre.focus(); return; }
        ok.disabled = true; err.textContent = '';
        var leidos = [];
        adj.leer().then(function (archivos) {
          leidos = archivos;
          var cuerpo = { nombre: n, contexto: ctx.value.trim() };
          if (archivos.length) cuerpo.archivos = archivos;
          return api().post('/api/flujos/' + elegido + '/correr', cuerpo);
        }).then(function (rr) {
          adj.guardarEnBiblioteca(leidos);
          hj.cerrar();
          App.aviso('Arrancó «' + n + '».');
          if (App.Actividad) App.Actividad.ya();
          verCorrida(rr.corrida.id);
        }).catch(function (e) { err.textContent = e.message; ok.disabled = false; });
      }
      nombre.addEventListener('keydown', function (e) { if (e.key === 'Enter') empezar(); });
      App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(ok, { abajo: true }));
    }).catch(function (e) { App.vaciar(hj.cuerpo).appendChild(App.avisoCaja('error', e.message)); });
  }

  /* ---------------- pantalla: flujos de la oficina (editor) ---------------- */
  /* `borrador` (opcional): un FlujoDef armado por el servidor (desde una reunión o desde esperas repetidas); se abre como un flujo
     nuevo ya cargado y sin guardar, y la persona lo guarda con el botón de siempre */
  function editor(idInicial, borrador) {
    /* la cabecera: el flujo que se edita («Nuevo flujo» si no está guardado), «‹ Trabajo» y, en el «⋯», los otros flujos,
       «Nuevo flujo» y «Borrar el flujo» */
    var hj = App.hojaEnPanel({ titulo: 'Flujo', icono: 'flujo', mas: function () { return itemsMas(); },
      /* «‹»: a la ficha del flujo (uno nuevo, sin guardar: a Trabajo); el texto se pone al día en pintar() */
      volver: { texto: idInicial && idInicial !== 'nuevo' ? 'Flujo' : 'Trabajo', titulo: 'Volver', accion: function () {
        cambiarA(function () { sucio = false; if (ed && ed.id) ficha(ed.id); else App.Trabajo.abrir('flujos'); }); } } }, 'flujos-editor');
    var flujos = [], ed = null, sucio = false, err = h('div.error-txt'), borradorPendiente = borrador || null;
    var formulario = h('div.cuerpo-panel.flu-editor'), pie = hj.pie;
    App.add(hj.cuerpo, formulario);
    App.add(formulario, App.cargando('Trayendo los flujos…'));
    var carga = formulario.lastChild;
    if (idInicial === 'nuevo') idInicial = null;   // #/trabajo/flujos/editar/nuevo: uno nuevo aunque ya haya flujos
    idDelFlujoAbierto = idInicial || null;
    editorAbierto = { sucio: function () { return sucio; }, descartar: function () { sucio = false; } };

    function itemsMas() {
      if (!ed) return [];
      var items = [], otros = flujos.filter(function (x) { return x.id !== ed.id; });
      if (otros.length) {
        items.push({ titulo: 'Otros flujos' });
        otros.forEach(function (f) { items.push({ texto: f.nombre + (f.activo === false ? ' · en pausa' : ''), icono: 'flujo', accion: function () { cambiarA(function () { irA(f); }); } }); });
      }
      if (ed.id) items.push({ texto: 'Nuevo flujo', icono: 'mas', accion: function () { cambiarA(function () { irA(null); }); } });
      if (ed.id) items.push('-', { texto: 'Borrar el flujo…', icono: 'papelera', peligro: true, accion: borrar });
      return items;
    }

    function vacioEd() {
      return { id: null, nombre: '', descripcion: '', activo: true, siguiente: '', disparadores: [], datos: [], cierreAbierto: false, pasos: [pasoNuevo()], evento: null, eventoInfo: null };
    }
    function pasoNuevo() {
      return { id: null, nombre: '', quien: '', consigna: '', recibe: '', entrega: '', aprobacion: false, plazoDias: '', esperaDias: '', recibeDe: [], recibeNada: false, abierto: true };
    }
    /* una condición (#42): la pregunta va en `nombre`; cada respuesta sigue con un paso de más abajo o termina.
       `ir`: 'sigue' (el paso que viene justo después), 'paso:<id>', 'avisar' o 'terminar' */
    function condicionNueva() {
      var p = pasoNuevo();
      p.tipo = 'condicion';
      p.respuestas = [{ texto: 'Sí', ir: 'sigue', aviso: '' }, { texto: 'No', ir: 'avisar', aviso: '' }];
      return p;
    }
    function desdeFlujo(f) {
      return { id: f.id, nombre: f.nombre || '', descripcion: f.descripcion || '', activo: f.activo !== false, origen: f.origen, siguiente: f.siguiente || '', cierreAbierto: false,
        /* cómo se nombra en una charla y qué necesita para arrancar: chips; un dato obligatorio lleva «*» al final */
        disparadores: (f.disparadores || []).slice(),
        datos: (f.datos || []).map(function (d) { return d.nombre + (d.obligatorio ? '*' : ''); }),
        pasos: pasosDesde(f), evento: f.evento ? JSON.parse(JSON.stringify(f.evento)) : null, eventoInfo: f.eventoInfo || null };
    }
    function pasosDesde(f) {
      return (f.pasos || []).map(function (p) {
          return { id: p.id, tipo: p.tipo || null, nombre: p.nombre || '', quien: p.quien || '', consigna: p.consigna || '', recibe: p.recibe || '', entrega: p.entrega || '',
            respuestas: (p.respuestas || []).map(function (r) { return { texto: r.texto || '', ir: r.paso ? 'paso:' + r.paso : (r.fin || 'avisar'), aviso: r.aviso || '' }; }),
            aprobacion: !!p.aprobacion, plazoDias: p.plazoDias || '', esperaDias: p.esperaDias || '', recibeDe: (p.recibeDe || []).slice(),
            /* `recibeDe: []` explícito = no recibe nada (sin él, recibe del paso anterior): hay que mandarlo tal cual al guardar */
            recibeNada: Array.isArray(p.recibeDe) && p.recibeDe.length === 0, abierto: false };
        });
    }
    /* la ruta lleva el flujo que se está editando */
    function marcarRuta() {
      var nuevo = ed && ed.id ? ed.id : null;
      if (nuevo === idDelFlujoAbierto && !primera) return;
      idDelFlujoAbierto = nuevo;
      if (App.Nav && App.Nav.alAbrir) App.Nav.alAbrir('flujos-editor');
    }
    var primera = true;   // la primera vez siempre se avisa: la ruta se armó antes de saber qué flujo se abría

    function cargar(elegirId) {
      return api().get('/api/flujos').then(function (r) {
        flujos = r.flujos || [];
        var f = elegirId && flujos.filter(function (x) { return x.id === elegirId; })[0];
        ed = f ? desdeFlujo(f) : (flujos.length && elegirId !== null ? desdeFlujo(flujos[0]) : vacioEd());
        sucio = false;
        if (borradorPendiente) { ed = desdeFlujo(borradorPendiente); ed.id = null; ed.pasos.forEach(function (p) { p.abierto = false; }); sucio = true; borradorPendiente = null; }
        if (carga.parentNode) carga.remove();
        pintar();
        marcarRuta(); primera = false;
      }).catch(function (e) { if (carga.parentNode) carga.remove(); err.textContent = e.message; });
    }

    function cambiarA(fn) {
      if (!sucio) { fn(); return; }
      App.confirmar('Descartar los cambios', 'Tenés cambios sin guardar en este flujo.', 'Descartar').then(function (si) { if (si) fn(); });
    }
    function irA(f) {
      ed = f ? desdeFlujo(f) : vacioEd(); sucio = false; pintar(); marcarRuta();
    }

    /* texto de una ayuda antes del campo */
    function campo(etiqueta, ayuda, control) {
      return h('div.fila-campo', h('label.etiqueta-campo', etiqueta), ayuda ? h('div.ayuda.antes', ayuda) : null, control);
    }

    function pintar() {
      err.textContent = '';
      App.vaciar(formulario); App.vaciar(pie);
      hj.titulo(ed.id ? 'Editar flujo' : 'Nuevo flujo');   // como «Editar tarea»: la barra dice «<flujo> › Editar flujo»
      var vt = hj.cab && hj.cab.querySelector('.volver-txt');
      if (vt) { vt.textContent = ed.id ? ed.nombre || 'Flujo' : 'Trabajo'; vt.parentNode.title = 'Volver a ' + vt.textContent; }
      if (hj.sub) hj.sub(ed.id ? ed.pasos.length + (ed.pasos.length === 1 ? ' paso' : ' pasos') : 'Sin guardar');
      if (hj.estado) hj.estado(ed.id && !ed.activo ? App.estado('en_pausa') : null);
      var bm = hj.cab && hj.cab.querySelector('.boton-mas');
      if (bm) bm.classList.toggle('oculto', !itemsMas().length);

      /* «Al terminar, seguir con…»: otro flujo de la oficina (no este) que arranca solo con la última entrega como contexto */
      var otros = flujos.filter(function (x) { return x.id !== ed.id; });
      var siguiente = App.elegir({ forma: 'chips', etiqueta: 'Al terminar, seguir con', valor: ed.siguiente || '',
        opciones: [{ valor: '', titulo: 'Ninguno' }].concat(otros.map(function (x) { return { valor: x.id, titulo: x.nombre + (x.activo === false ? ' · en pausa' : ''), icono: 'flujo' }; })),
        alCambiar: function (v) { ed.siguiente = v; sucio = true; pintar(); } });

      /* 1. el proceso con tus palabras y «Proponer pasos» (Claude arma los pasos y quién hace cada uno) */
      formulario.appendChild(zonaProceso());

      /* 2. los pasos: una caja con una fila por paso (se abre al tocarla), «Agregar un paso» y, al final, el cierre (seguir con
         otro flujo), que no se mueve */
      var filas = [];
      ed.pasos.forEach(function (p, i) { var r = etiquetaRama(i); if (r) filas.push(r); filas.push(filaPaso(p, i)); });
      filas.push(App.fila({ marca: 'mas', titulo: 'Agregar un paso', flecha: false, clase: 'flu-agregar', alTocar: function () {
        if (ed.pasos.length >= 20) { err.textContent = 'Un flujo tiene como máximo 20 pasos.'; return; }
        ed.pasos.push(pasoNuevo()); sucio = true; pintar();
        /* repintar vuelve arriba: llevar la vista al paso nuevo y dejar el cursor en su nombre */
        var nuevos = formulario.querySelectorAll('.flu-pasos-ed > .flu-paso-ed:not(.flu-paso-final)');
        var ultimo = nuevos[nuevos.length - 1];
        if (ultimo) {
          ultimo.scrollIntoView({ block: 'center' });
          var campoNombre = ultimo.querySelector('input.campo');
          if (campoNombre) campoNombre.focus({ preventScroll: true });
        }
      } }));
      filas.push(App.fila({ marca: h('span.ico.flu-rombo', '◇'), titulo: 'Agregar una condición', flecha: false, clase: 'flu-agregar', alTocar: function () {
        if (ed.pasos.length >= 20) { err.textContent = 'Un flujo tiene como máximo 20 pasos.'; return; }
        ed.pasos.push(condicionNueva()); sucio = true; pintar();
        var nuevos = formulario.querySelectorAll('.flu-pasos-ed > .flu-paso-ed');
        var ultimo = nuevos[nuevos.length - 1];
        if (ultimo) {
          ultimo.scrollIntoView({ block: 'center' });
          var campoNombre = ultimo.querySelector('input.campo');
          if (campoNombre) campoNombre.focus({ preventScroll: true });
        }
      } }));
      filas.push(filaCierre(otros, siguiente));
      formulario.appendChild(App.seccion('Pasos', [
        ed.propuesto ? App.avisoCaja('info', 'Pasos propuestos desde la descripción. Revisalos y tocá uno para cambiarlo.', { icono: 'chispa' }) : null,
        App.caja(filas, 'flu-pasos-ed')], { ayuda: 'Tocá un paso para ver o cambiar sus detalles.' }));

      formulario.appendChild(seccionEvento());

      /* 3. lo secundario, en cajas agrupadas: nombre, cómo lo pedís, qué necesita y (si ya está guardado) si está activo */
      var nombre = h('input.campo.gf-campo', { value: ed.nombre, maxlength: 80, placeholder: 'Producción de una clase', 'aria-label': 'Nombre del flujo',
        oninput: function () { ed.nombre = nombre.value; sucio = true; } });
      var disp = App.chipsEditables(ed.disparadores, { placeholder: 'presupuesto', max: 12, largo: 60, textoAgregar: 'Agregar',
        alCambiar: function () { sucio = true; } });
      var estado = ed.id ? App.elegir({ forma: 'interruptor', etiqueta: 'Estado', valor: ed.activo,
        opciones: [{ valor: true, titulo: 'Activo' }, { valor: false, titulo: 'En pausa' }],
        alCambiar: function (v) { ed.activo = v; sucio = true; } }) : null;
      formulario.appendChild(App.seccion('Detalles', [
        App.grupoForm([['Nombre', nombre]]),
        h('div.flu-grupo-chips', App.grupoForm([['Lo pedís con', disp], ['Necesita', chipsDatos()]],
          'Si en una charla usás una de esas palabras, el agente lo arranca sin preguntarte (con unos segundos para deshacer). Antes junta lo que necesita: tocá un dato para marcarlo obligatorio (*) y, si falta, te lo pregunta.')),
        estado ? App.grupoForm([['Estado', estado]], 'Un flujo en pausa queda guardado pero no se puede correr.') : null]));
      formulario.appendChild(err);

      /* el pie: «Guardar» (Borrar va en el «⋯» de la cabecera; sin cabecera de panel, al pie) */
      var guardarBtn = h('button.btn.primario', { onclick: function () { guardar(guardarBtn); } }, 'Guardar');
      var izq = !hj.enPanel && ed.id ? [h('button.btn.peligro', { onclick: borrar }, App.icono('papelera'), 'Borrar el flujo')] : null;
      App.add(pie, App.acciones(izq, [hj.enPanel ? null : App.boton.cerrar(hj), App.boton.principal(guardarBtn, { abajo: true })]));
    }

    /* «Descripción del proceso» y «✦ Proponer pasos»: como «Proponer perfil» en Contratar, pero acá llena el editor */
    var proponiendo = false, errProponer = '';
    function zonaProceso() {
      var desc = h('textarea.campo.flu-proceso', { rows: 4, maxlength: 600,
        placeholder: 'Por ejemplo: cuando entra un pedido de presupuesto, Dani junta los datos del cliente, Beto calcula los costos, yo lo apruebo y Ana le escribe al cliente.',
        oninput: function () { ed.descripcion = desc.value; sucio = true; } });
      desc.value = ed.descripcion;
      var boton = h('button.btn', { type: 'button', disabled: proponiendo, onclick: function () { proponer(desc); } },
        App.icono('chispa'), proponiendo ? 'Proponiendo…' : 'Proponer pasos');
      return App.seccion('Descripción del proceso', [desc,
        h('div.flu-proceso-acc', boton, proponiendo ? App.cargando('Armando los pasos… puede tardar unos segundos.') : null),
        errProponer ? App.avisoCaja('error', errProponer) : null],
        { ayuda: 'Contá con tus palabras cómo es: quién hace qué y dónde querés revisar. La IA arma los pasos y quién hace cada uno; después los ajustás.' });
    }
    /* algún paso ya tiene algo cargado (el paso vacío de un flujo nuevo no cuenta) */
    function hayPasos() {
      return ed.pasos.some(function (p) { return p.nombre.trim() || p.quien || p.entrega.trim() || p.consigna.trim(); });
    }
    function proponer(desc) {
      var texto = desc.value.trim();
      errProponer = '';
      if (texto.length < 12) { errProponer = 'Contá un poco más cómo es el proceso: quién hace qué.'; pintar(); enfocarProceso(); return; }
      var seguir = hayPasos()
        ? App.confirmar('Reemplazar los pasos', 'Los pasos que ya armaste se reemplazan por los que se propongan. El nombre y lo demás quedan como están.', 'Reemplazar')
        : Promise.resolve(true);
      seguir.then(function (si) {
        if (!si) return;
        var mio = ed;
        proponiendo = true; pintar();
        api().post('/api/flujos/borrador', { descripcion: texto }).then(function (r) {
          proponiendo = false;
          if (ed !== mio) return;   // mientras pensaba, se cambió de flujo
          aplicarBorrador(r.borrador || {});
          pintar();
          var t = formulario.querySelector('.flu-pasos-ed');
          if (t && App.angosto()) t.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }).catch(function (e) {
          proponiendo = false;
          if (ed !== mio) return;
          errProponer = e.message; pintar();
        });
      });
    }
    function enfocarProceso() { var t = formulario.querySelector('.flu-proceso'); if (t) t.focus(); }
    /* lo que vuelve: nombre (solo si estaba vacío), palabras y datos (se suman a los que había) y los pasos (reemplazan) */
    function aplicarBorrador(b) {
      if (!ed.nombre.trim() && b.nombre) ed.nombre = b.nombre;
      (b.disparadores || []).forEach(function (t) {
        if (!ed.disparadores.some(function (x) { return x.toLowerCase() === t.toLowerCase(); })) ed.disparadores.push(t);
      });
      (b.datos || []).forEach(function (d) {
        var i = posDato(d.nombre);
        if (i < 0) ed.datos.push(d.nombre + (d.obligatorio ? '*' : ''));
      });
      var ps = pasosDesde(b);
      if (ps.length) ed.pasos = ps;
      ed.propuesto = true;
      sucio = true;
    }

    /* «Necesita»: chips; tocar uno lo marca o desmarca obligatorio («*» al final) */
    function baseDato(t) { return String(t).replace(/\s*\*$/, '').trim(); }
    function posDato(nombre, salvo) {
      var n = baseDato(nombre).toLowerCase();
      for (var i = 0; i < ed.datos.length; i++) if (i !== salvo && baseDato(ed.datos[i]).toLowerCase() === n) return i;
      return -1;
    }
    function chipsDatos() {
      var caja = App.chipsEditables(ed.datos, { placeholder: 'cliente', max: 12, largo: 61, textoAgregar: 'Agregar',
        mostrar: function (t) { return baseDato(t) + (/\*$/.test(t) ? ' *' : ''); },
        titulo: function (t) { return /\*$/.test(t) ? 'Obligatorio: si falta, el agente te lo pregunta. Tocalo para que sea opcional.' : 'Opcional. Tocalo para que sea obligatorio.'; },
        alCambiar: function (l, c) {
          /* «cliente» y «cliente*» son el mismo dato: el que se acaba de agregar no se repite */
          if (c && c.agregado && posDato(c.agregado, l.length - 1) >= 0) { l.pop(); caja.repintar(); }
          sucio = true;
          setTimeout(tocables, 0);   // chipsEditables repinta después de avisar
        } });
      caja.classList.add('flu-datos');
      function tocables() {
        var chips = caja.querySelectorAll('.chip:not(.agregar):not(.fijo)');
        Array.prototype.forEach.call(chips, function (chip, i) {
          var t = ed.datos[i];
          chip.classList.toggle('oblig', /\*$/.test(t));
          var txt = chip.querySelector('.chip-txt');
          if (!txt) return;
          txt.setAttribute('role', 'button'); txt.tabIndex = 0;
          var alternar = function () {
            ed.datos[i] = /\*$/.test(t) ? baseDato(t) : baseDato(t) + '*';
            sucio = true; caja.repintar(); tocables();
          };
          txt.onclick = alternar;
          txt.onkeydown = function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); alternar(); } };
        });
      }
      tocables();
      return caja;
    }

    /* el cierre: «Seguir con otro flujo». Es la última fila de los pasos, pero va siempre al final (no se mueve ni se quita) */
    function filaCierre(otros, siguiente) {
      var elegido = ed.siguiente ? otros.filter(function (x) { return x.id === ed.siguiente; })[0] : null;
      var hay = !!ed.siguiente;
      var alternar = function () {
        ed.cierreAbierto = !ed.cierreAbierto; pintar();
        var nueva = formulario.querySelector('.flu-paso-final');   // repintar vuelve arriba: dejar el cierre a la vista
        if (nueva) nueva.scrollIntoView({ block: 'nearest' });
      };
      var cab = App.fila({ marca: 'flujo', tono: hay ? 'info' : null, titulo: hay ? 'Seguir con: ' + (elegido ? elegido.nombre : ed.siguiente) : 'Seguir con otro flujo',
        sub: hay ? 'Recibe lo que entregó el paso anterior' : 'Opcional · siempre al final', flecha: true, alTocar: alternar, clase: 'flu-paso-cab' });
      cab.setAttribute('aria-expanded', ed.cierreAbierto ? 'true' : 'false');
      var caja = h('div.flu-paso-ed.flu-paso-final' + (ed.cierreAbierto ? '.abierto' : ''), cab);
      if (ed.cierreAbierto) {
        caja.appendChild(h('div.flu-paso-form',
          h('div.ayuda', 'Cuando una corrida de este flujo termina (con su último paso aprobado), arranca sola una corrida del flujo que elijas, con lo último que se entregó. Es siempre el último paso: después de esto no se agrega nada. Si cambiás ese flujo, el cambio vale también cuando lo corrés solo.'),
          otros.length ? siguiente : h('div.ayuda', 'Todavía no hay otros flujos con los que seguir.')));
      }
      return caja;
    }

    /* «Quién hace»: chips con retrato (Vos y cada agente); si el agente ya no está, un chip que lo dice */
    function elegirQuien(p) {
      var o = oficina(), ops = [{ valor: 'persona', titulo: 'Vos', sub: 'Lo hacés vos y marcás «Hecho»', icono: 'personas' }];
      (o.agentes || []).forEach(function (a) { ops.push({ valor: a.id, titulo: a.nombre, sub: a.rol, retrato: a }); });
      if (p.quien && p.quien !== 'persona' && !App.agente(p.quien)) ops.push({ valor: p.quien, titulo: App.humano.quien(p.quien), sub: 'Ese agente ya no está: elegí otro', icono: 'cerrar' });
      return App.elegir({ forma: 'chips', etiqueta: 'Quién hace', opciones: ops, valor: p.quien,
        alCambiar: function (v) { p.quien = v; sucio = true; pintar(); } });
    }

    /* un paso: la fila (número · nombre · quién y qué entrega) que se abre al tocarla; subir, bajar y quitar van en su «⋯».
       Lo que te toca a vos se distingue: un paso tuyo («Vos · te llega a la Bandeja») y uno que espera tu OK */
    /* adónde va una respuesta, en palabras */
    function textoIr(r, i) {
      if (r.ir === 'avisar') return 'avisarte y terminar';
      if (r.ir === 'terminar') return 'terminar';
      var j = r.ir === 'sigue' ? i + 1 : ed.pasos.findIndex(function (q) { return q.id && 'paso:' + q.id === r.ir; });
      var q = ed.pasos[j];
      return q && j > i ? 'paso ' + (j + 1) + (q.nombre ? ' · ' + q.nombre : '') : 'elegí adónde sigue';
    }
    /* el índice del paso con que sigue una respuesta (−1 si termina o no está) */
    function destino(r, i) {
      if (r.ir === 'sigue') return i + 1 < ed.pasos.length ? i + 1 : -1;
      if (!/^paso:/.test(r.ir)) return -1;
      return ed.pasos.findIndex(function (q) { return q.id && 'paso:' + q.id === r.ir; });
    }
    /* arriba del paso con que arranca una rama: «Si es «Sí»» (de qué condición y qué respuesta) */
    function etiquetaRama(j) {
      var textos = [];
      ed.pasos.forEach(function (c, k) {
        if (c.tipo !== 'condicion' || k >= j) return;
        (c.respuestas || []).forEach(function (r) { if (destino(r, k) === j && r.texto.trim()) textos.push('«' + r.texto.trim() + '»'); });
      });
      return textos.length ? h('div.flu-rama', h('span.flu-rama-rombo', '◇'), 'Si es ' + textos.join(' o ')) : null;
    }

    /* una condición: la fila con el rombo (la pregunta y adónde va cada respuesta) y, abierta, la pregunta, el criterio y las
       respuestas (de 2 a 4), cada una con adónde sigue */
    function filaCondicion(p, i) {
      var n = ed.pasos.length;
      var sub = 'Condición · ' + (p.respuestas || []).map(function (r) { return (r.texto || '…') + ' → ' + textoIr(r, i); }).join(' · ');
      var mas = [];
      if (i > 0) mas.push({ texto: 'Subir', accion: function () { mover(i, -1); } });
      if (i < n - 1) mas.push({ texto: 'Bajar', accion: function () { mover(i, 1); } });
      if (n > 1) mas.push(mas.length ? '-' : null, { texto: 'Quitar la condición', icono: 'papelera', peligro: true, accion: function () { quitarPaso(i); } });
      var cab = App.fila({ marca: h('span.ico.flu-rombo', '◇'), titulo: p.nombre || 'Condición sin pregunta', sub: sub, title: sub,
        flecha: true, mas: mas.length ? mas : null, alTocar: function () { p.abierto = !p.abierto; pintar(); }, clase: 'flu-paso-cab.flu-cond-cab' });
      cab.setAttribute('aria-expanded', p.abierto ? 'true' : 'false');
      var caja = h('div.flu-paso-ed.flu-cond' + (p.abierto ? '.abierto' : ''), cab);
      if (!p.abierto) return caja;
      var nom = h('input.campo', { value: p.nombre, maxlength: 80, placeholder: 'Por ejemplo: ¿Hay clientes nuevos?', oninput: function () { p.nombre = nom.value; sucio = true; } });
      var crit = h('textarea.campo', { rows: 2, maxlength: 4000, placeholder: 'Opcional: cómo decidir. Por ejemplo: cuenta como nuevo si no estaba en la lista', oninput: function () { p.consigna = crit.value; sucio = true; } });
      crit.value = p.consigna;
      var lista = h('div.flu-resps');
      p.respuestas.forEach(function (r, k) {
        var txt = h('input.campo.flu-resp-txt', { value: r.texto, maxlength: 40, placeholder: 'Respuesta', 'aria-label': 'Respuesta ' + (k + 1),
          oninput: function () { r.texto = txt.value; sucio = true; } });
        var ops = [h('option', { value: 'sigue' }, i + 1 < n ? 'Seguir con el paso ' + (i + 2) + (ed.pasos[i + 1].nombre ? ' · ' + ed.pasos[i + 1].nombre : '') : 'Seguir con el paso que viene')];
        ed.pasos.forEach(function (q, j) {
          if (j <= i + 1) return;
          ops.push(h('option', { value: 'paso:' + (q.id || '#' + j) }, 'Seguir con el paso ' + (j + 1) + (q.nombre ? ' · ' + q.nombre : '')));
        });
        ops.push(h('option', { value: 'avisar' }, 'Avisarme y terminar'), h('option', { value: 'terminar' }, 'Terminar sin avisar'));
        var sel = h('select.campo.flu-resp-ir', { 'aria-label': 'Adónde sigue «' + (r.texto || 'la respuesta') + '»', onchange: function () {
          var v = sel.value;
          if (/^paso:#/.test(v)) { var q = ed.pasos[+v.slice(6)]; asegurarId(q); v = 'paso:' + q.id; }
          if (v === 'paso:' + (ed.pasos[i + 1] && ed.pasos[i + 1].id)) v = 'sigue';
          r.ir = v; sucio = true; pintar();
        } }, ops);
        sel.value = r.ir === 'paso:' + (ed.pasos[i + 1] && ed.pasos[i + 1].id) ? 'sigue' : r.ir;
        var quitar = p.respuestas.length > 2 ? h('button.btn.icono.fantasma.chico', { type: 'button', title: 'Quitar la respuesta', 'aria-label': 'Quitar la respuesta ' + (k + 1),
          onclick: function () { p.respuestas.splice(k, 1); sucio = true; pintar(); } }, App.icono('cerrar')) : null;
        var fila = h('div.flu-resp', txt, h('span.flu-resp-flecha', '→'), sel, quitar);
        lista.appendChild(fila);
        if (r.ir === 'avisar') {
          var av = h('input.campo.flu-resp-aviso', { value: r.aviso, maxlength: 200, placeholder: 'Qué te avisa (opcional). Por ejemplo: Hoy no hubo clientes nuevos',
            oninput: function () { r.aviso = av.value; sucio = true; } });
          lista.appendChild(av);
        }
      });
      if (p.respuestas.length < 4) lista.appendChild(h('button.btn.chico.fantasma.flu-resp-mas', { type: 'button', onclick: function () {
        p.respuestas.push({ texto: '', ir: 'terminar', aviso: '' }); sucio = true; pintar();
      } }, App.icono('mas'), 'Otra respuesta'));
      caja.appendChild(h('div.flu-paso-form',
        campo('Pregunta', 'La contesta un modelo rápido con lo que entregó el paso anterior, eligiendo una de las respuestas.', nom),
        campo('Respuestas', 'Una rama sigue con sus pasos hasta donde arranca la de otra respuesta; no se vuelven a juntar.', lista),
        campo('Cómo decidir', null, crit)));
      return caja;
    }

    function filaPaso(p, i) {
      if (p.tipo === 'condicion') return filaCondicion(p, i);
      var n = ed.pasos.length, teToca = esPersona(p.quien) || (!!p.quien && !!p.aprobacion);
      var quien = esPersona(p.quien) ? 'Vos · te llega a la Bandeja' : p.quien ? App.humano.quien(p.quien) : 'Sin elegir quién';
      var sub = quien + (!esPersona(p.quien) && p.aprobacion ? ' · espera tu OK' : '') + (p.entrega ? ' · entrega: ' + p.entrega : '');
      var mas = [];
      if (i > 0) mas.push({ texto: 'Subir', accion: function () { mover(i, -1); } });
      if (i < n - 1) mas.push({ texto: 'Bajar', accion: function () { mover(i, 1); } });
      if (n > 1) mas.push(mas.length ? '-' : null, { texto: 'Quitar el paso', icono: 'papelera', peligro: true, accion: function () { quitarPaso(i); } });
      var cab = App.fila({ marca: h('span.ico.flu-num' + (teToca ? '.aviso' : ''), String(i + 1)), titulo: p.nombre || 'Paso sin nombre', sub: sub, title: sub,
        flecha: true, mas: mas.length ? mas : null, alTocar: function () { p.abierto = !p.abierto; pintar(); }, clase: 'flu-paso-cab' + (p.quien ? '' : '.sin-quien') });
      cab.setAttribute('aria-expanded', p.abierto ? 'true' : 'false');
      var caja = h('div.flu-paso-ed' + (p.abierto ? '.abierto' : ''), cab);
      if (!p.abierto) return caja;
      var nom = h('input.campo', { value: p.nombre, maxlength: 80, placeholder: 'Por ejemplo: Armar el guion', oninput: function () { p.nombre = nom.value; sucio = true; } });
      var consigna = h('textarea.campo', { rows: 3, maxlength: 4000, placeholder: 'Qué tiene que hacer, con tus palabras', oninput: function () { p.consigna = consigna.value; sucio = true; } });
      consigna.value = p.consigna;
      var recibe = h('input.campo', { value: p.recibe, maxlength: 600, placeholder: 'Por ejemplo: el tema de la clase', oninput: function () { p.recibe = recibe.value; sucio = true; } });
      var entrega = h('input.campo', { value: p.entrega, maxlength: 600, placeholder: 'Por ejemplo: ficha, guion y ejercicios', oninput: function () { p.entrega = entrega.value; sucio = true; } });
      var aprob = App.elegir({ forma: 'interruptor', etiqueta: 'Aprobación', valor: !!p.aprobacion,
        opciones: [{ valor: true, titulo: 'Espera tu OK' }, { valor: false, titulo: 'Sigue solo' }],
        alCambiar: function (v) { p.aprobacion = v; sucio = true; pintar(); } });
      var plazo = h('input.campo', { type: 'number', min: 1, max: 60, value: p.plazoDias, placeholder: '2', oninput: function () { p.plazoDias = plazo.value; sucio = true; } });
      var espera = h('input.campo', { type: 'number', min: 1, max: 90, value: p.esperaDias, placeholder: 'Enseguida', oninput: function () { p.esperaDias = espera.value; sucio = true; } });
      var cuerpo = h('div.flu-paso-form',
        campo('Nombre del paso', null, nom),
        campo('Quién hace', 'Un agente lo hace solo; «Vos» te lo deja a vos.', elegirQuien(p)),
        campo('Consigna', 'Lo que se le pide a quien lo hace.', consigna),
        h('div.flu-dos', campo('Recibe', 'Con qué arranca.', recibe), campo('Entrega', 'Qué tiene que dejar listo.', entrega)),
        campo('Aprobación', 'Si espera tu OK, el flujo se frena hasta que revises lo que entregó.', aprob),
        h('div.flu-dos',
          campo('Plazo (días)', 'Pasados estos días sin avance, se marca como bloqueado. Si lo dejás vacío, 2.', plazo),
          campo('Arranca después de (días)', 'Espera estos días desde que termina el paso anterior.', espera)));
      if (i > 0) {
        var previos = h('div.flu-previos');
        ed.pasos.slice(0, i).forEach(function (q, j) {
          if (q.tipo === 'condicion') return;
          var marcado = !!q.id && (p.recibeDe || []).indexOf(q.id) >= 0;
          previos.appendChild(h('button.chip' + (marcado ? '.sel' : ''), { onclick: function () {
            asegurarId(q);
            var clave = q.id;
            var k = p.recibeDe.indexOf(clave);
            if (k >= 0) p.recibeDe.splice(k, 1); else p.recibeDe.push(clave);
            p.recibeNada = false;   // al tocar una casilla, se vuelve a la regla de siempre
            sucio = true; pintar();
          } }, (j + 1) + '. ' + (q.nombre || 'Paso')));
        });
        cuerpo.appendChild(campo('Recibe lo que entregaron',
          p.recibeNada && !(p.recibeDe || []).length ? 'Este paso no recibe nada de los anteriores. Si elegís alguno, recibe solo lo de ese.' : 'Sin elegir ninguno, recibe lo del paso inmediato anterior.', previos));
      }
      caja.appendChild(cuerpo);
      return caja;
    }

    function asegurarId(q) {
      if (q.id) return;
      q.id = App.slug(q.nombre || 'paso', ed.pasos.map(function (x) { return x.id; }).filter(Boolean));
    }
    function mover(i, d) {
      var j = i + d; if (j < 0 || j >= ed.pasos.length) return;
      var t = ed.pasos[i]; ed.pasos[i] = ed.pasos[j]; ed.pasos[j] = t;
      sucio = true; pintar();
    }
    function quitarPaso(i) {
      var q = ed.pasos.splice(i, 1)[0];
      var clave = q.id || null;
      if (clave) ed.pasos.forEach(function (p) {
        p.recibeDe = (p.recibeDe || []).filter(function (x) { return x !== clave; });
        (p.respuestas || []).forEach(function (r) { if (r.ir === 'paso:' + clave) r.ir = 'avisar'; });
      });
      sucio = true; pintar();
    }

    /* «Cuándo arranca» (#43): a mano, o solo cuando llega un mail, un mensaje en un chat de WhatsApp o un aviso de otro
       sistema a una dirección propia del flujo. El token de la dirección lo pone el servidor al guardar. */
    var chatsWA = null;
    function seccionEvento() {
      var e = ed.evento, tipo = e ? e.tipo : '';
      var caja = h('div.flu-evento');
      var seg = App.elegir({ forma: 'segmento', etiqueta: 'Cuándo arranca', valor: tipo, ancho: true,
        opciones: [{ valor: '', titulo: 'A mano' }, { valor: 'mail', titulo: 'Mail' }, { valor: 'whatsapp', titulo: 'WhatsApp' }, { valor: 'url', titulo: 'Otro sistema' }],
        alCambiar: function (v) {
          var tope = ed.evento && ed.evento.maxPorHora;
          ed.evento = !v ? null : v === 'mail' ? { tipo: 'mail', de: '', asunto: '' } : v === 'whatsapp' ? { tipo: 'whatsapp', chat: '', contiene: '' } : { tipo: 'url' };
          if (ed.evento && tope) ed.evento.maxPorHora = tope;
          ed.eventoInfo = null; sucio = true;
          var nueva = seccionEvento(); seccion.replaceWith(nueva);
        } });
      var campo = function (clave, ph, largo, etq) {
        var i = h('input.campo.gf-campo', { value: e[clave] || '', maxlength: largo || 120, placeholder: ph, 'aria-label': etq,
          oninput: function () { e[clave] = i.value; sucio = true; } });
        return i;
      };
      var filas = [];
      if (tipo === 'mail') {
        filas.push(['De', campo('de', 'ana@acme.com o @acme.com', 120, 'De quién'), { opcional: true }]);
        filas.push(['Asunto con', campo('asunto', 'presupuesto', 120, 'Qué dice el asunto'), { opcional: true }]);
      } else if (tipo === 'whatsapp') {
        var sel = h('select.campo.gf-campo', { 'aria-label': 'Chat', onchange: function () { e.chat = sel.value; sucio = true; } }, h('option', { value: '' }, 'Trayendo los chats…'));
        var llenar = function () {
          sel.innerHTML = '';
          var lista = (chatsWA || []).slice();
          if (e.chat && !lista.some(function (c) { return c.jid === e.chat; })) lista.unshift({ jid: e.chat, nombre: (ed.eventoInfo && ed.eventoInfo.chatNombre) || e.chat });
          sel.appendChild(h('option', { value: '' }, lista.length ? 'Elegí un chat' : 'No hay chats elegidos en Ajustes › Conectores › WhatsApp'));
          lista.forEach(function (c) { sel.appendChild(h('option', { value: c.jid, selected: c.jid === e.chat }, c.nombre || c.jid)); });
        };
        if (chatsWA) llenar();
        else api().get('/api/whatsapp').then(function (r) { chatsWA = (r.chats || []).filter(function (c) { return c.elegido; }); llenar(); })
          .catch(function () { chatsWA = []; llenar(); });
        filas.push(['Chat', sel]);
        filas.push(['Si dice', campo('contiene', 'pedido', 120, 'Palabra que tiene que aparecer'), { opcional: true }]);
      } else if (tipo === 'url') {
        var dir = e.token ? location.origin + '/api/eventos/' + e.token : null;
        var local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
        filas.push(['Dirección', dir
          ? h('div.flu-dir', h('code', dir), h('button.btn.chico.fantasma', { type: 'button', onclick: function () { App.copiarTexto(dir); App.aviso('Dirección copiada.'); } }, App.icono('copiar'), 'Copiar'))
          : h('div.ayuda', 'Se crea al guardar.'), { ancho: true }]);
        if (dir) filas.push(['', h('div.flu-dir-pie', local ? h('div.ayuda', 'Solo anda en esta compu. Para que llegue otro sistema, publicá la oficina (Tailscale o Docker).') : h('span'),
          h('button.btn.chico.fantasma', { type: 'button', onclick: function () {
            App.confirmar('¿Cambiar la dirección?', 'La de ahora deja de andar cuando guardes. Vas a tener que pasarle la nueva al otro sistema.', 'Cambiar').then(function (si) {
              if (!si) return;
              delete e.token; sucio = true; var nueva = seccionEvento(); seccion.replaceWith(nueva);
            });
          } }, 'Cambiar')), { ancho: true }]);
      }
      if (tipo) {
        var tope = h('input.campo.gf-campo.flu-tope', { type: 'number', min: 1, max: 30, value: e.maxPorHora || '', placeholder: '5', 'aria-label': 'Hasta cuántas por hora',
          oninput: function () { if (tope.value === '') delete e.maxPorHora; else e.maxPorHora = +tope.value; sucio = true; } });
        filas.push(['Por hora, hasta', tope, { opcional: true }]);
      }
      var ayudas = { '': 'Lo arrancás vos, o un agente cuando se lo pedís.', mail: 'La secretaría lo arranca cuando ve un mail así (de quién, con qué asunto, o las dos).',
        whatsapp: 'Arranca con los mensajes de otros cuando el chat queda quieto un par de minutos.',
        url: 'Otro sistema (un formulario, una tienda) avisa mandando un POST a esta dirección. Lo que manda le llega a la corrida como datos, no como órdenes.' };
      App.add(caja, seg, h('div.ayuda', ayudas[tipo]), filas.length ? App.grupoForm(filas) : null,
        ed.eventoInfo && ed.eventoInfo.problema ? App.avisoCaja('aviso', ed.eventoInfo.problema) : null);
      var seccion = App.seccion('Cuándo arranca', caja);
      return seccion;
    }

    /* arma el cuerpo a enviar: ids de los pasos nuevos, recibeDe solo hacia pasos anteriores */
    function payload() {
      var pasos = [];
      ed.pasos.forEach(function (p, i) {
        if (p.tipo === 'condicion') {
          if (!p.nombre.trim()) { p.abierto = true; throw new Error('A la condición ' + (i + 1) + ' le falta la pregunta.'); }
          p.respuestas.forEach(function (r) {
            if (!r.texto.trim()) { p.abierto = true; throw new Error('Una respuesta de «' + p.nombre.trim() + '» no tiene texto.'); }
            if (r.ir === 'sigue' && i + 1 >= ed.pasos.length) { p.abierto = true; throw new Error('Después de «' + p.nombre.trim() + '» no hay pasos: elegí que «' + r.texto.trim() + '» termine, o agregá un paso.'); }
          });
          asegurarId(p);
          return;
        }
        if (!p.nombre.trim()) { p.abierto = true; throw new Error('Al paso ' + (i + 1) + ' le falta el nombre.'); }
        if (!p.quien) { p.abierto = true; throw new Error('Elegí quién hace «' + p.nombre.trim() + '».'); }
        if (!p.entrega.trim()) { p.abierto = true; throw new Error('Contá qué entrega «' + p.nombre.trim() + '».'); }
        asegurarId(p);
      });
      ed.pasos.forEach(function (p, i) {
        if (p.tipo === 'condicion') {
          var c = { id: p.id, tipo: 'condicion', nombre: p.nombre.trim(), respuestas: p.respuestas.map(function (r) {
            var o = { texto: r.texto.trim() };
            if (r.ir === 'sigue') { asegurarId(ed.pasos[i + 1]); o.paso = ed.pasos[i + 1].id; }
            else if (/^paso:/.test(r.ir)) o.paso = r.ir.slice(5);
            else o.fin = r.ir;
            if (r.ir === 'avisar' && r.aviso.trim()) o.aviso = r.aviso.trim();
            return o;
          }) };
          if (p.consigna.trim()) c.consigna = p.consigna.trim();
          pasos.push(c);
          return;
        }
        var previos = ed.pasos.slice(0, i).filter(function (q) { return q.tipo !== 'condicion'; }).map(function (q) { return q.id; });
        var rec = (p.recibeDe || []).filter(function (x) { return previos.indexOf(x) >= 0; });
        p.recibeDe = rec;
        var o = { id: p.id, nombre: p.nombre.trim(), quien: p.quien, entrega: p.entrega.trim(), aprobacion: !!p.aprobacion };
        if (p.consigna.trim()) o.consigna = p.consigna.trim();
        if (p.recibe.trim()) o.recibe = p.recibe.trim();
        if (rec.length) o.recibeDe = rec;
        else if (p.recibeNada) o.recibeDe = [];
        if (String(p.plazoDias).trim() !== '') o.plazoDias = +p.plazoDias;
        if (String(p.esperaDias).trim() !== '') o.esperaDias = +p.esperaDias;
        pasos.push(o);
      });
      if (!ed.nombre.trim()) throw new Error('Ponele un nombre al flujo.');
      var cuerpo = { nombre: ed.nombre.trim(), pasos: pasos, activo: !!ed.activo };
      cuerpo.descripcion = ed.descripcion.trim();
      cuerpo.siguiente = ed.siguiente || null;
      cuerpo.disparadores = ed.disparadores.slice();
      if (ed.evento) {
        var ev = { tipo: ed.evento.tipo };
        if (ev.tipo === 'mail') {
          if (String(ed.evento.de || '').trim()) ev.de = ed.evento.de.trim();
          if (String(ed.evento.asunto || '').trim()) ev.asunto = ed.evento.asunto.trim();
          if (!ev.de && !ev.asunto) throw new Error('Contá de quién o con qué asunto llega el mail que arranca el flujo.');
        } else if (ev.tipo === 'whatsapp') {
          if (!ed.evento.chat) throw new Error('Elegí el chat de WhatsApp que arranca el flujo.');
          ev.chat = ed.evento.chat;
          if (String(ed.evento.contiene || '').trim()) ev.contiene = ed.evento.contiene.trim();
        } else if (ed.evento.token) ev.token = ed.evento.token;
        if (ed.evento.maxPorHora) ev.maxPorHora = ed.evento.maxPorHora;
        cuerpo.evento = ev;
      } else if (ed.id) cuerpo.evento = null;
      cuerpo.datos = ed.datos.slice();   // «cliente*» = obligatorio (el servidor lo entiende así)
      if (!ed.id && ed.origen) cuerpo.origen = ed.origen;   // un flujo nuevo armado desde una reunión o desde esperas recuerda de dónde salió
      return cuerpo;
    }

    function guardar(btn) {
      var cuerpo;
      err.textContent = '';
      try { cuerpo = payload(); } catch (e) { pintar(); err.textContent = e.message; return; }
      btn.disabled = true;
      var pedido = ed.id ? api().patch('/api/flujos/' + ed.id, cuerpo) : api().post('/api/flujos', cuerpo);
      pedido.then(function (r) {
        App.aviso('Flujo guardado.');
        sucio = false;
        ficha(r.flujo.id);   // como la tarea: al guardar, a su ficha
      }).catch(function (e) { err.textContent = e.message; btn.disabled = false; });
    }

    function borrar() {
      if (!ed || !ed.id) return;
      confirmarBorrar({ id: ed.id, nombre: ed.nombre }, function () { sucio = false; cargar(undefined); });
    }

    cargar(idInicial);
  }
  /* el editor está en pantalla con cambios sin guardar */
  function hayCambios() { return !!(editorAbierto && App.modoDerecho && App.modoDerecho() === 'flujos-editor' && editorAbierto.sucio()); }
  function descartarCambios() { if (editorAbierto) editorAbierto.descartar(); }

  /* ---------------- actividad: insignia, lista viva y pieza en la oficina ---------------- */
  function alActividad(r) {
    pintarVivos();
    var cs = r.corridas || [];
    var nuevo = {};
    cs.forEach(function (c) { nuevo[c.id] = { paso: c.paso, quien: c.quien, estado: c.estado }; });

    /* la pieza viaja cuando una corrida cambia de paso (o aparece una nueva, que sale de la recepción) */
    if (conocidas !== null && App.Oficina && App.Oficina.pieza) {
      cs.forEach(function (c) {
        var antes = conocidas[c.id];
        if (antes && antes.paso === c.paso) return;
        /* sale de quien la tenía (así «volver» y «saltar» también salen del lugar correcto); si no se sabe, del paso anterior */
        var prev = antes ? (antes.quien || c.anterior) : null;
        var desde = prev && prev !== 'persona' ? prev : null;
        var hacia = c.quien && c.quien !== 'persona' ? c.quien : null;
        try { App.Oficina.pieza(desde, hacia); } catch (e) { /* la animación nunca rompe nada */ }
      });
    }
    conocidas = nuevo;

    var toca = cs.filter(function (c) { return c.estado === 'esperando_persona' || c.estado === 'trabada'; }).length;
    var b = App.dom && App.dom.navFlu;
    if (b) { b.textContent = toca; b.classList.toggle('oculto', !toca); }
    if (App.Tareas && App.Tareas.flujosTocan) App.Tareas.flujosTocan(toca);

    var f = cs.map(function (c) { return c.id + ':' + c.paso + ':' + c.estado; }).join('|');
    var cambio = f !== firmaAbiertas;
    firmaAbiertas = f;
    if (!cambio || !abiertoPanel()) return;
    if (abierta === null) pintarLista();
    else cargarDetalle(abierta, false);
  }

  if (App.on) App.on('actividad', alActividad);

  return {
    abrir: abrir,
    verCorrida: verCorrida,
    /* llegaron las etiquetas de proyecto de las corridas: la que está abierta se vuelve a pintar */
    alEtiquetas: function () { if (abierta && abiertoPanel()) cargarDetalle(abierta, true); },
    borrar: confirmarBorrar,
    marca: marca,
    insigniaCorrida: insigniaCorrida,
    corridaAbierta: function () { return abierta; },
    editando: function () { return idDelFlujoAbierto || null; },
    nueva: nuevaCorrida,
    editor: editor,
    ficha: ficha,
    fichaAbierta: function () { return App.modoDerecho && App.modoDerecho() === 'flujo' ? fichaId : null; },
    hayCambios: hayCambios,
    descartarCambios: descartarCambios,
    alCerrarPanel: function () { abierta = null; clearTimeout(relojDetalle); }
  };
})();
