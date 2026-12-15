/* Panel del agente: su charla y, en la compu, una columna al costado («lado»): sus detalles (charlas, tareas, archivos y
   notas, con «Ver todas») o, desde la cara con el lápiz arriba de Detalles, su ficha (perfil y apariencia, permisos). En el
   celular esa misma columna se abre a pantalla completa encima de la charla con el botón «Detalles» o tocando la cara. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var actual = null, pestana = 'chat';
  var PESTANAS = ['perfil', 'permisos', 'habilidades', 'notas', 'tareas', 'archivos'];
  /* las pestañas de la ficha que también se abren en la columna del costado (desde el lápiz) */
  var FICHA_LADO = [['perfil', 'Perfil'], ['permisos', 'Permisos'], ['habilidades', 'Habilidades']];
  function esFicha(l) { return l === 'perfil' || l === 'permisos' || l === 'habilidades'; }
  var lado = 'detalles', ladoFiltro = '';   // la columna al costado de la charla (compu)
  /* compu: la columna de detalles se abre a pedido con el botón «Detalles» de la cabecera y la app se acuerda (en este
     navegador) si la dejaste abierta (bocetos/charla-agente-descargada.html, A). La ficha, una lista completa o un archivo
     la abren igual; al cerrarlos vuelve a como estaba. */
  var CLAVE_DETALLES = 'oficina.charla.detalles';
  function detallesAbiertos() { try { return localStorage.getItem(CLAVE_DETALLES) === '1'; } catch (e) { return false; } }
  function guardarDetalles(v) { try { localStorage.setItem(CLAVE_DETALLES, v ? '1' : '0'); } catch (e) { /* sin almacenamiento */ } }
  /* en el canal (Hablar como canal) la columna del costado es para el hilo abierto (o lo que pidas): los detalles de la
     secretaría no se abren solos */
  function conColumna() { return lado !== 'detalles' || !!visor || (detallesAbiertos() && !canalAca() && !vistaHilos); }
  function canalAca() { var a = actual && App.agente(actual); return !!(a && canalPrendido() && enHablar(a) && !hiloDe(a)); }
  var ladoMovil = false;   // celular: la columna de detalles abierta encima de la charla
  /* Equipo › una persona (la secretaría también): la lista de sus hilos, y el que tocás se abre al costado, el mismo que
     en Hablar (#/equipo/<id>/hilos; lienzo «Una sola puerta»). Abrir una charla suelta («Abrir la charla completa») lo apaga */
  var vistaHilos = false;
  /* un archivo abierto al costado de la charla, en vez de en una hoja flotante: {caja, obj}. Si entra va como tercera
     columna (charla · detalles · archivo); si no, ocupa el lugar de la columna de detalles */
  var visor = null;
  function attrLado() { return lado === 'detalles' ? 'detalles' : 'ancho'; }
  /* un archivo (o el detalle de una propuesta) va siempre en lugar de los detalles, nunca como tercera columna: así la ventana
     crece poco y no salta (bocetos/archivo-al-costado.html). Al cerrarlo vuelven los detalles. */
  function visorJunto() { return false; }
  function esCompu() { return !window.matchMedia('(max-width: 720px)').matches; }
  /* ¿se está mostrando esa parte de la ficha? (como pantalla en el celular, o en la columna del costado en la compu) */
  function viendo(p) { return pestana === p || (pestana === 'chat' && lado === p && (esCompu() || ladoMovil)); }
  var sesionFija = null;  // la charla que se abrió por su id (desde la lista de charlas): va en la ruta #/charlas/<agente>/<sesión>
  var sesiones = {};      // id -> session uuid
  var chats = {};         // id -> [{r, t, e}]  (cache en memoria)
  var siguientes = {};    // id -> {n, op}: qué se puede hacer después de la última respuesta (n = mensajes de la charla en ese momento)
  var enCurso = {};       // id -> true mientras espera respuesta
  var corriendo = {};     // id -> sesión (charla) de la respuesta en curso: lo en vivo se ve solo en esa charla
  /* ¿la charla abierta del agente es la que está respondiendo? (si abriste otra, la respuesta sigue, pero no se mezcla) */
  function corriendoAca(id) { return !!enCurso[id] && corriendo[id] === sesiones[id]; }
  var colas = {};         // id -> [{t, nombres, archivos, eleccion, sesion, guardar}]: mensajes que esperan a que el agente termine
  var pausadas = {};      // id -> true: la cola no sigue sola (lo anterior se cortó o falló) hasta que la persona diga «Seguir»
  var cancelando = {};    // id -> true entre «Detener» y que el agente pare
  var repintarChat = null;    // {id, fn}: repinta la charla abierta (mensajes, cola y botones) sin rearmar el panel
  /* modelo y esfuerzo elegidos en cada charla (por sesión; se recuerdan en este navegador). Sin elegir: los del agente */
  var CLAVE_ELECCION = 'oficina.charla.eleccion';
  function elecciones() { try { return JSON.parse(localStorage.getItem(CLAVE_ELECCION) || '{}') || {}; } catch (e) { return {}; } }
  function eleccionDe(clave) { return elecciones()[clave] || {}; }
  function guardarEleccion(clave, v) {
    var todas = elecciones();
    if (v && Object.keys(v).length) todas[clave] = v; else delete todas[clave];
    var ks = Object.keys(todas); if (ks.length > 200) ks.slice(0, ks.length - 200).forEach(function (k) { delete todas[k]; });
    try { localStorage.setItem(CLAVE_ELECCION, JSON.stringify(todas)); } catch (e) { /* no se recuerda */ }
  }
  var borradores = {};    // id -> texto a medio escribir en el chat (sobrevive al cambiar de pestaña o de agente)
  var vivos = {};         // id -> pasos de la respuesta que se está escribiendo (/api/chat/vivo)
  var refrescarVivo = null;   // {id, fn}: repinta la burbuja en vivo del chat abierto

  /* Mientras el agente responde, cada ~0,7 s trae lo que va escribiendo y haciendo (textos y herramientas), como Claude Code. */
  function seguirVivo(id) {
    var version = -1;
    function paso() {
      if (!enCurso[id]) return;
      api.get('/api/chat/vivo', { agent: id }).then(function (r) {
        if (!enCurso[id] || !r.activo || r.version === version) return;
        version = r.version;
        vivos[id] = r.pasos || [];
        if (refrescarVivo && refrescarVivo.id === id && actual === id && pestana === 'chat' && corriendoAca(id)) refrescarVivo.fn();
      }).catch(function () {}).then(function () { if (enCurso[id]) setTimeout(paso, 700); });
    }
    setTimeout(paso, 300);
  }

  /* Mirar una corrida que no lanzó esta charla (una tarea, un encargo, un chat desde otro aparato): si la conversación
     abierta es la que el agente está trabajando ahora (/api/actividad trae su `sid`), se ve en vivo lo que va haciendo
     (/api/chat/vivo?session=) y, al terminar, se trae la charla guardada con la respuesta. */
  var mirando = {};       // id -> sid de la corrida ajena que se está mirando
  function sidCorriendo(id) { var t = (App.E.actividad || {})[id]; return t && t.sid ? t.sid : null; }
  function ajena(id) { return !enCurso[id] && !!sesiones[id] && sidCorriendo(id) === sesiones[id]; }
  function mirar(id, sid) {
    if (mirando[id] === sid) return;
    mirando[id] = sid; delete vivos[id];
    var version = -1;
    function fin() {
      if (mirando[id] !== sid) return;
      delete mirando[id]; delete vivos[id];
      repintar(id); ponerAlDia(id);
    }
    function paso() {
      if (mirando[id] !== sid) return;
      if (sesiones[id] !== sid || enCurso[id]) { delete mirando[id]; return; }   // se fue a otra charla
      api.get('/api/chat/vivo', { agent: id, session: sid }).then(function (r) {
        if (mirando[id] !== sid) return;
        if (!r.activo) { fin(); return; }
        if (r.version !== version) {
          version = r.version; vivos[id] = r.pasos || [];
          if (refrescarVivo && refrescarVivo.id === id && actual === id && pestana === 'chat') refrescarVivo.fn();
        }
        setTimeout(paso, 900);
      }).catch(function () { setTimeout(paso, 3000); });
    }
    paso();
  }
  /* la actividad cambió: si la charla abierta empezó o dejó de ser la corrida en curso, se repinta */
  if (App.on) App.on('actividad', function () {
    var id = actual; if (!id || pestana !== 'chat') return;
    if (ajena(id) && mirando[id] !== sesiones[id]) repintar(id);
  });

  /* algo se resolvió en otro lado (la Bandeja, «Para la memoria», el detalle de una entrega): si la charla abierta tiene
     propuestas esperando, se vuelven a pedir sus tarjetas y se repinta solo si cambiaron */
  var escrituraTj = null;
  if (App.on) App.on('escritura', function () {
    clearTimeout(escrituraTj);
    escrituraTj = setTimeout(function () {
      var id = actual;
      if (!id || pestana !== 'chat' || enCurso[id] || !quePendientes(id).length) return;
      cargarTarjetas(id).then(function (cambio) { if (cambio && actual === id && pestana === 'chat' && !enCurso[id]) repintar(id); });
    }, 300);
  });

  /* Abre la charla de la corrida en curso de una tarea, para mirarla en vivo. Si ya terminó, la hoja de la tarea. */
  function verCorriendo(tid, antes) {
    api.get('/api/tareas/' + encodeURIComponent(tid) + '/ejecuciones').then(function (r) {
      var e = (r.ejecuciones || []).filter(function (x) { return x.estado === 'corriendo' && x.sid; })[0];
      if (!e || !App.agente(e.agente)) { verTarea(tid); return; }
      if (antes) antes();
      App.Agente.abrirSesion(e.agente, e.sid);
    }).catch(App.fallo);
  }

  /* «⋯» de la cabecera de la charla: lo que se hace con la charla abierta (bocetos/barrido-charla.html, D) y con el agente.
     «Convertir en skill» guarda lo que sirve como skill propia del agente (skills-propias.js); «Sacar tareas» repasa la
     charla (chat-tareas.js). En el celular, además, sus detalles, la reunión y la tarea nueva (en la compu están en la
     columna del costado). La foto abre su ficha; el pin (dónde está en la oficina) también va acá. */
  function itemsCharla(a) {
    var sid = sesiones[a.id], hay = !!sid && (chats[a.id] || []).some(function (m) { return m.r === 'u'; });
    var antes = function (f) { return function () {
      if (enCurso[a.id] || ajena(a.id)) { App.aviso('Esperá a que ' + a.nombre + ' termine de responder.'); return; }
      if (!hay) { App.aviso('Charlá primero con ' + a.nombre + ': después se puede usar esto.'); return; }
      f();
    }; };
    var compu = esCompu();
    return [
      '-',
      App.ChatTareas ? { texto: 'Sacar tareas', icono: 'reloj', nota: 'lo pendiente, para alguien', accion: antes(function () { App.ChatTareas.abrir(a, sesiones[a.id]); }) } : null,
      App.Proyectos ? { texto: 'Sumar a un proyecto…', icono: 'bandera', accion: antes(function () {
        var m = (chats[a.id] || []).filter(function (x) { return x.r === 'u'; })[0];
        App.Proyectos.sumarCharla(a, sesiones[a.id], m ? m.t : '');
      }) } : null,
      App.SkillsPropias ? { texto: 'Convertir en skill', icono: 'libro', nota: 'para la próxima vez', accion: antes(function () { App.SkillsPropias.desdeCharla(a, sesiones[a.id]); }) } : null,
      '-',
      { texto: compu && esFicha(lado) ? 'Cerrar su ficha' : 'Perfil, apariencia y permisos', icono: 'lapiz', accion: function () {
        if (compu) verLado(esFicha(lado) ? 'detalles' : 'perfil'); else verLado('perfil'); } },
      App.Reunion ? { texto: 'Llamar a reunión', icono: 'reunion', accion: function () { App.Reunion.nueva([a.id]); } } : null,
      { texto: 'Nueva tarea', icono: 'reloj', accion: function () { nuevaTarea(a.id, {}); } },
      compu && !App.movil ? { texto: 'Ver dónde está en la oficina', icono: 'pin', accion: function () {
        if (App.Oficina.marcar) App.Oficina.marcar(a.id); else if (App.Oficina.enfocarAgente) App.Oficina.enfocarAgente(a.id); } } : null,
      '-',
      { texto: 'Borrar charla', icono: 'papelera', peligro: true, accion: antes(function () { borrarCharla(a, sesiones[a.id]); }) }
    ].filter(Boolean);
  }

  /* «Borrar charla»: primero pregunta qué se llevaría (mensajes, entregas, archivos, las tareas que salieron de ella) y avisa
     lo que no se puede deshacer (los archivos que el agente modificó). Lo de las tareas es una casilla, apagada. */
  function borrarCharla(a, sid) {
    if (!sid) return;
    api.get('/api/sesiones/' + sid + '/borrar').then(function (p) {
      var plural = function (n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); };
      var y = function (xs) { return xs.join(', ').replace(/, ([^,]*)$/, ' y $1'); };
      var entregas = p.entregas || [], tareas = p.tareas || [], tocados = p.tocados || [];
      var va = [plural(p.mensajes || 0, 'mensaje', 'mensajes')];
      if ((p.adjuntos || []).length) va.push(plural(p.adjuntos.length, 'archivo adjunto', 'archivos adjuntos'));
      var res = false, conEntregas = true, conTareas = false;
      var hj = App.hoja({ titulo: 'Borrar charla', ancho: 420, clase: 'alerta borrar-charla', alCerrar: function () { if (res) hecho(); } });
      /* una casilla con su detalle chico abajo */
      function opcion(marcada, texto, detalle, alCambiar) {
        return h('label.borrar-charla-op', h('input', { type: 'checkbox', checked: marcada, onchange: function (e) { alCambiar(e.target.checked); } }),
          h('span', texto, detalle ? h('small', detalle) : null));
      }
      var detEntregas = y([plural(entregas.length, 'entrega', 'entregas')].concat((p.archivos || []).length ? [plural(p.archivos.length, 'archivo', 'archivos')] : []));
      var detTareas = tareas.map(function (t) { return t.nombre; }).join(' · ') + ((p.adjuntosDeTareas || []).length ? ' (y los adjuntos que usan)' : '');
      App.add(hj.cuerpo,
        h('div.alerta-tit', '¿Borrar esta charla con ' + a.nombre + '?'),
        h('p.alerta-txt', 'Se borran ' + y(va) + '. No se puede deshacer.'),
        entregas.length ? opcion(true, 'Borrar también lo que entregó', detEntregas, function (v) { conEntregas = v; }) : null,
        tareas.length ? opcion(false, 'Borrar también ' + (tareas.length === 1 ? 'la tarea que salió' : 'las ' + tareas.length + ' tareas que salieron') + ' de acá',
          detTareas, function (v) { conTareas = v; }) : null,
        tocados.length ? h('details.borrar-charla-tocados',
          h('summary', plural(tocados.length, 'archivo modificado queda', 'archivos modificados quedan') + ' como están'),
          h('ul', tocados.slice(0, 30).map(function (r) { return h('li', r); }), tocados.length > 30 ? h('li', '… y ' + (tocados.length - 30) + ' más') : null)) : null);
      App.add(hj.pie, App.boton.cancelar(hj),
        h('button.btn.primario.peligro', { autofocus: true, onclick: function () { res = true; hj.cerrar(); } }, 'Borrar'));
      function hecho() {
        var q = [conTareas ? 'tareas=1' : null, entregas.length && !conEntregas ? 'entregas=0' : null].filter(Boolean).join('&');
        api.del('/api/sesiones/' + sid + (q ? '?' + q : '')).then(function () {
          App.aviso('Charla borrada.');
          if (sesiones[a.id] === sid) nueva(a.id);
          if (App.Nav) App.Nav.refrescar();
        }).catch(App.fallo);
      }
    }).catch(App.fallo);
  }

  /* ---- enviar, cola y «Detener» ---- */
  function repintar(id) { if (repintarChat && repintarChat.id === id && actual === id && pestana === 'chat') repintarChat.fn(); refrescarColumnaHilos(); }

  /* ---- poner al día una charla que puede haber quedado vieja ----
     Lo que se ve de una charla vive en memoria (chats[id]). Si la app quedó en segundo plano mientras el agente respondía
     (el celular bloqueado, Chrome congeló la página), el POST /api/chat se corta con «Failed to fetch» aunque la oficina
     siga y termine la respuesta; y al volver (por ejemplo, tocando el aviso «Clara te respondió») se veía ese error en vez de
     la respuesta. Por eso: se trae de nuevo el historial al abrir una charla, al volver a la app y cuando se corta la red. */
  /* las sugerencias de «qué hacer después» valen solo para la última respuesta: si la charla sigue (n cambia), se pierden */
  function anotarSiguientes(id, r) {
    var op = (r && r.sugerencias || []).filter(function (x) { return typeof x === 'string' && x.trim(); }).slice(0, 3);
    if (op.length && chats[id] && chats[id].length) siguientes[id] = { n: chats[id].length, op: op }; else delete siguientes[id];
  }
  function msgsDe(r) { return (r.msgs || []).map(function (m) { return { r: m.r, t: m.t, e: !!m.e }; }); }
  /* ¿lo que hay en memoria es lo mismo que lo guardado? (cantidad y último mensaje; en memoria hay datos extra, como los pasos) */
  function igualA(viejos, nuevos) {
    if (!viejos || viejos.length !== nuevos.length) return false;
    var a = viejos[viejos.length - 1], b = nuevos[nuevos.length - 1];
    return !a || (a.r === b.r && !!a.e === !!b.e && (a.t === b.t || a.r === 'u'));
  }
  var trayendo = {};
  function ponerAlDia(id) {
    var sid = sesiones[id];
    if (!sid || !chats[id] || corriendoAca(id) || trayendo[id] || trayendoSes[id] === sid) return;
    trayendo[id] = true;
    api.get('/api/historial', { agent: id, session: sid }).then(function (r) {
      if (sesiones[id] !== sid || corriendoAca(id) || igualA(chats[id], msgsDe(r))) return;
      chats[id] = msgsDe(r); anotarSiguientes(id, r);
      var ult = chats[id][chats[id].length - 1];
      if (ult && !ult.e) delete pausadas[id];   // si el «error» era solo la conexión, la cola puede seguir
      if (r.contexto) fijarCtx(id, sid, r.contexto);
      return cargarConsultas(id).then(function () { repintar(id); if (App.Nav) App.Nav.refrescar(); });
    }).catch(function () { /* sin red: queda lo que había */ }).then(function () { delete trayendo[id]; });
  }
  /* Se cortó la conexión mientras el agente respondía: la oficina sigue. Se espera a que termine (/api/chat/vivo) y se trae la
     charla guardada. Devuelve la respuesta (o el error) que quedó guardado; si la red no vuelve en ~2 minutos, o el mensaje
     nunca llegó (la charla guardada no tiene al menos `minimo` mensajes: lo de antes, el tuyo y la respuesta), falla. */
  function esperarRespuesta(id, sid, minimo) {
    var fallos = 0;
    function dormir(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
    function paso() {
      return dormir(fallos ? 3000 : 1500).then(function () { return api.get('/api/chat/vivo', { agent: id }); }).then(function (r) {
        fallos = 0;
        return r.activo && r.session === sid ? paso() : null;
      }, function (e) { if (++fallos > 40) throw e; return paso(); });
    }
    return paso().then(function () { return api.get('/api/historial', { agent: id, session: sid }); }).then(function (r) {
      var msgs = msgsDe(r), ult = msgs[msgs.length - 1];
      if (!ult || ult.r !== 'a' || msgs.length < minimo) throw new Error('se cortó la conexión con la oficina');
      return msgs;
    });
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && actual && pestana === 'chat') ponerAlDia(actual);
  });

  /* Manda un mensaje ya leído (con sus archivos) y, al terminar, sigue con el primero de la cola. Vive afuera de la charla
     pintada: la cola sigue andando aunque la persona cambie de pestaña o de agente. */
  function enviarMensaje(id, m) {
    if (!App.agente(id)) return;
    ocupado(id, true); corriendo[id] = m.sesion;
    movida[id] = { sid: m.sesion, t: Date.now() };   // al volver a esta persona, se abre esta charla (charlaConNovedad)
    if (sesiones[id] === m.sesion && actual === id) miradaEn[id] = Date.now();
    delete vivos[id]; delete cancelando[id]; delete pausadas[id];
    seguirVivo(id);
    var aca = function () { return sesiones[id] === m.sesion; };   // ¿sigue abierta la charla que mandó esto?
    var antes = aca() ? (chats[id] || []).length : 0;
    if (aca()) { delete siguientes[id]; (chats[id] = chats[id] || []).push({ r: 'u', t: m.t, adj: m.nombres, fotos: App.Adjuntos.fotosLeidas(m.archivos) }); }
    // la charla entra a la lista ya, no cuando responda: si te vas a otra antes, sigue ahí
    if (App.Nav && App.Nav.anotarCharla) { App.Nav.anotarCharla(id, m.sesion, m.t, temaTitulo[m.sesion]); if (actual === id) repintarLado('charlas'); }
    repintar(id);
    if (App.Actividad) setTimeout(App.Actividad.ya, 300);
    var cuerpo = Object.assign({ agent: id, message: m.t, session: m.sesion }, m.eleccion);
    if (m.archivos.length) cuerpo.archivos = m.archivos;
    if (m.voz) cuerpo.voz = true;
    if (m.entrega) cuerpo.entrega = m.entrega;   // contestándole a una entrega: la charla queda atada a ella   // modo conversación: el agente sabe que lo que escribe se dice en voz alta
    api.post('/api/chat', cuerpo).then(function (r) {
      if (App.Actividad) App.Actividad.ya();
      m.respuesta = r.reply || '';
      if (aca()) { (chats[id] = chats[id] || []).push({ r: 'a', t: r.reply || '(sin respuesta)', pasos: r.pasos }); anotarSiguientes(id, r); }
      if (r.cancelado) pausadas[id] = true;   // lo cortó la persona: lo que sigue en la cola espera su OK
      if (r.contexto && sesiones[id] === m.sesion) App.ChipContexto.fijar(id, r.contexto);
      if (m.guardar) m.guardar(m.archivos);
    }).catch(function (e) {
      // sin e.status es la red (p. ej. la app quedó en segundo plano): la oficina sigue respondiendo, se espera y se trae
      return (e.status ? Promise.reject(e) : esperarRespuesta(id, m.sesion, antes + 2).then(function (msgs) {
        if (sesiones[id] === m.sesion) chats[id] = msgs;
        m.respuesta = msgs[msgs.length - 1].e ? '' : msgs[msgs.length - 1].t || '';
        if (msgs[msgs.length - 1].e) pausadas[id] = true;
      }, function (e2) { e2.message = e.message + ' (' + e2.message + ')'; throw e2; })).catch(function (e) {
        pausadas[id] = true;                    // falló: no mandarle más cosas encima sin que la persona lo vea
        if (aca()) (chats[id] = chats[id] || []).push({ r: 'a', t: 'No pude responder: ' + e.message, e: true });
      });
    }).then(function () { return cargarConsultas(id); }).then(function () {
      delete vivos[id]; delete cancelando[id]; delete corriendo[id];
      ocupado(id, false);
      if (m.alResponder) { try { m.alResponder(m.respuesta || ''); } catch (e) {} }
      if (actual === id && pestana === 'chat') pintar();   // si no, el aviso llega por /api/actividad (banner y faro)
      if (aca()) ponerAlDia(id);   // si fuiste a otra charla y volviste, lo de memoria puede haber quedado a medias
      if (App.Nav) App.Nav.refrescar();                    // la lista de charlas: título, último mensaje y orden
      seguirCola(id);
    });
  }

  /* manda el primero de la cola, si el agente está libre y la cola no está en pausa */
  function seguirCola(id) {
    var cola = colas[id];
    if (!cola || !cola.length || enCurso[id] || pausadas[id]) return;
    var m = cola.shift();
    if (!cola.length) delete colas[id];
    enviarMensaje(id, m);
  }

  /* la cola es de la charla abierta: al cambiar de charla (nueva o una guardada) se descarta */
  function soltarCola(id) { delete colas[id]; delete pausadas[id]; }

  /* «Detener»: corta lo que el agente está haciendo; la cola queda en pausa hasta que la persona la reanude */
  function detener(id) {
    if (!enCurso[id] || cancelando[id]) return;
    cancelando[id] = true; pausadas[id] = true;
    repintar(id);
    api.post('/api/chat/cancelar', { agent: id }).catch(function (e) {
      // 409: ya había terminado. Nada se cortó, así que la cola sigue como si nada.
      delete cancelando[id]; delete pausadas[id];
      if (e.status !== 409) App.fallo(e);
      repintar(id);
      seguirCola(id);
    });
  }

  /* los mensajes en cola, como burbujas pendientes debajo de la charla, cada uno con su «Sacar» */
  function bloqueCola(a) {
    var cola = colas[a.id] || [];
    var nota = pausadas[a.id] ? 'En pausa: lo anterior se cortó o falló' : enCurso[a.id] ? 'Salen solos cuando ' + a.nombre + ' termine' : '';
    return h('div.cola',
      h('div.cola-cab', h('b', cola.length === 1 ? '1 mensaje en cola' : cola.length + ' mensajes en cola'), h('span.cola-nota', nota),
        pausadas[a.id] && !enCurso[a.id] ? h('button.btn.chico.primario', { onclick: function () { delete pausadas[a.id]; seguirCola(a.id); } }, 'Seguir') : null),
      cola.map(function (m, i) {
        return h('div.cola-item',
          h('div.cola-txt', m.t || 'Te paso estos archivos.', m.nombres.length ? h('span.cola-adj', App.icono('clip'), m.nombres.length === 1 ? m.nombres[0] : m.nombres.length + ' archivos') : null),
          h('button.btn.fantasma.chico.icono', { title: 'Sacar de la cola', onclick: function () {
            cola.splice(i, 1); if (!cola.length) delete colas[a.id];
            repintar(a.id);
          } }, App.icono('cerrar')));
      }));
  }

  /* Consultas a colegas (Fase 4): /api/consultas?session= trae lo que el agente consultó en esa conversación; cada una trae
     `pos` = índice, en el historial, de la respuesta del agente que la hizo. Se cuelgan de esa respuesta como `m.consultas`. */
  /* las tarjetas de lo que hizo el agente en la charla (delegaciones, preguntas, propuestas): cada una va debajo de la
     respuesta de su turno; las que todavía no tienen respuesta (o se pasan del historial) van al final.
     Todo queda en la charla (bocetos/charla-con-todo.html): lo chico entero, y la propuesta de cambios en la oficina como
     un resumen con «Ver detalle», que abre el detalle al costado solo si se pide. Junto al campo, un botón con el número
     de lo que espera en esta charla (permisos incluidos) lo lista para resolverlo ahí o saltar hasta su lugar. */
  var sueltas = {};         // id -> tarjetas sin respuesta todavía
  var cargadas = {};        // id -> la charla de la que ya se trajeron las tarjetas
  var sondeoTj = null;
  var firmasTarjetas = {};   // id -> sesión + respuesta de /api/charlas/tarjetas (para repintar solo si cambió)
  var porLeerMemoria = {};   // id -> la charla tiene lo nuevo como para que se lea pronto para la memoria (aprendizajes-charla.ts)
  var juezPensando = {};     // id -> el juez está mirando una propuesta de esta charla (si la deja pasar, la tarjeta cambia sola)
  /* La propuesta de cambios es una sola mientras espera: va debajo de la última respuesta que la cambió, con su versión
     (cuántas respuestas la armaron) y lo que se sumó o cambió en esa respuesta. Donde estuvo antes queda un rastro.
     Los cambios ya resueltos (creados) quedan en el turno en que se propusieron. */
  function turnoAct(c) { return typeof c.turnoAct === 'number' ? c.turnoAct : c.turno; }
  function propuestaViva(pend) {
    var turnos = {}, ult = 0;
    pend.forEach(function (c) { turnos[c.turno] = true; turnos[turnoAct(c)] = true; if (turnoAct(c) > ult) ult = turnoAct(c); });
    var lista = Object.keys(turnos).map(Number).sort(function (a, b) { return a - b; });
    var nuevos = [], cambiados = [];
    if (lista.length > 1) pend.forEach(function (c) { if (turnoAct(c) === ult) (c.turno === ult ? nuevos : cambiados).push(c); });
    return { turno: ult, version: lista.length, previos: lista.filter(function (t) { return t < ult; }), nuevos: nuevos, cambiados: cambiados };
  }
  function cargarTarjetas(id) {
    var sid = sesiones[id];
    if (!sid) return Promise.resolve();
    return api.get('/api/charlas/tarjetas', { session: sid }).then(function (r) {
      if (sesiones[id] !== sid) return false;
      /* devuelve si algo cambió desde la última vez: el sondeo no repinta la charla entera si todo sigue igual */
      var firma = JSON.stringify(r), cambio = firmasTarjetas[id] !== sid + firma;
      firmasTarjetas[id] = sid + firma;
      porLeerMemoria[id] = !!r.memoriaPorLeer;
      juezPensando[id] = !!r.juezPensando;
      var msgs = chats[id] || [];
      msgs.forEach(function (m) { delete m.tarjetas; });
      var items = (r.tarjetas || []).map(function (t) { return { t: t }; }).concat((r.acciones || []).map(function (a) { return { a: a, turno: a.turno }; }));
      var todos = r.cambios || [], pend = todos.filter(App.Tarjetas.pendienteCambio), porTurno = {};
      todos.forEach(function (c) {
        if (App.Tarjetas.pendienteCambio(c)) return;
        if (!porTurno[c.turno]) { porTurno[c.turno] = { c: [], turno: c.turno }; items.push(porTurno[c.turno]); }
        porTurno[c.turno].c.push(c);
      });
      /* lo que se propone recordar de esta charla (aprendizajes-charla.ts): una tarjeta por turno */
      var porAp = {};
      (r.aprendizajes || []).forEach(function (x) {
        if (!porAp[x.turno]) { porAp[x.turno] = { ap: [], turno: x.turno }; items.push(porAp[x.turno]); }
        porAp[x.turno].ap.push(x);
      });
      /* las skills que propuso y lo que les pidió a sus colegas: una tarjeta cada una, debajo de la respuesta de su turno */
      (r.skills || []).forEach(function (x) { items.push({ sk: x, turno: x.turno }); });
      (r.pedidos || []).forEach(function (x) { items.push({ pd: x, turno: x.turno }); });
      if (pend.length) {
        var v = propuestaViva(pend);
        items.push({ c: pend, turno: v.turno, viva: v });
        v.previos.forEach(function (t) { items.push({ rastro: v, turno: t }); });
      }
      var resto = [];
      items.forEach(function (x) {
        var turno = x.t ? x.t.turno : x.turno, m = msgs[turno];
        if (m && m.r === 'a') (m.tarjetas = m.tarjetas || []).push(x); else if (!x.rastro) resto.push(x);
      });
      sueltas[id] = resto;
      cargadas[id] = sid;
      return cambio;
    }).catch(function () { return false; /* sin tarjetas: el chat se ve igual */ });
  }
  function opTarjeta(id) {
    return { alCambiar: function () { cargarTarjetas(id).then(function () { repintar(id); }); }, corregir: function (ac) { corregir(id, ac); } };
  }
  function claveDe(x) { return x.viva ? 'viva' : App.Tarjetas.clave(x); }
  function tarjetaEl(x, id) {
    if (x.rastro) {
      return h('button.tj-rastro', { type: 'button', title: 'Ir a la propuesta', onclick: function () { irA(id, 'viva'); } },
        App.icono('abajo'), h('span', 'La propuesta siguió más abajo · ahora v' + x.rastro.version));
    }
    var op = opTarjeta(id);
    if (x.viva) { op.viva = x.viva; op.verDetalle = function () { abrirDetalle(id); }; }
    var el = x.sk ? App.Tarjetas.skill(x.sk, op) : x.pd ? App.Tarjetas.pedido(x.pd, op) : x.ap ? App.Tarjetas.aprendizajes(x.ap, op) : x.c ? App.Tarjetas.cambios(x.c, op) : x.a ? App.Tarjetas.accion(x.a, op) : App.Tarjetas.de(x.t, op);
    if (el) el.setAttribute('data-clave', claveDe(x));
    return el;
  }
  function tarjetasEl(lista, id) { return lista.map(function (x) { return tarjetaEl(x, id); }).filter(Boolean); }
  /* lleva la charla hasta una tarjeta y la hace brillar un momento */
  function irA(id, clave) {
    if (id !== actual) return;
    var t = [].filter.call(App.dom.derecho.querySelectorAll('.chat [data-clave]'), function (x) { return x.getAttribute('data-clave') === clave; })[0];
    if (!t) return;
    t.scrollIntoView({ behavior: 'smooth', block: 'center' });
    t.classList.add('tj-brilla'); setTimeout(function () { t.classList.remove('tj-brilla'); }, 1400);
  }
  /* «Corregir» en una propuesta de acción: el campo queda con «Corregí la propuesta «…»: » para decir qué cambiar. Al
     mandarlo (si el comienzo sigue ahí) la propuesta vieja se descarta: la rehace con lo que le dijiste */
  var corrigiendo = {};
  function corregir(id, ac) {
    var txt = App.dom.derecho.querySelector('.redactar textarea.campo');
    if (!txt || id !== actual) return;
    var prefijo = 'Corregí la propuesta «' + ac.resumen + '»: ';
    corrigiendo[id] = { ac: ac, prefijo: prefijo };
    txt.value = prefijo;
    txt.dispatchEvent(new Event('input'));
    txt.focus();
    txt.setSelectionRange(prefijo.length, prefijo.length);
  }
  function alMandarCorreccion(id, t) {
    var c = corrigiendo[id];
    if (!c) return;
    delete corrigiendo[id];
    if (t.indexOf(c.prefijo.trim()) !== 0 || t.length <= c.prefijo.trim().length || !c.ac.entrega) return;
    api.post('/api/entregas/' + c.ac.entrega + '/descartar-accion').then(function () {
      if (App.Actividad) App.Actividad.ya();
      cargarTarjetas(id).then(function () { repintar(id); });
    }).catch(function () { /* queda pendiente: se descarta a mano */ });
  }
  function todasLasTarjetas(id) {
    var todas = [];
    (chats[id] || []).forEach(function (m) { if (m.tarjetas) todas = todas.concat(m.tarjetas); });
    return todas.concat(sueltas[id] || []);
  }
  function quePendientes(id) { return todasLasTarjetas(id).filter(App.Tarjetas.esperaTuya); }
  /* los pedidos de permiso de esta charla: van dentro de la charla, debajo de lo que está escribiendo el agente */
  function permisosDe(id) { return App.Permisos && App.Permisos.deCharla ? App.Permisos.deCharla(id, sesiones[id]) : []; }
  /* el número: cada propuesta por separado (un grupo de cambios de la oficina cuenta cada uno) y cada permiso */
  function cuantasEsperan(id) { return quePendientes(id).reduce(function (s, x) { return s + App.Tarjetas.cuantas(x); }, 0) + permisosDe(id).length; }
  function txtEspera(n) { return n === 1 ? '1 te espera en esta charla' : n + ' te esperan en esta charla'; }
  /* la lista de charlas marca «Te espera» en esta charla sin esperar a que se recargue */
  function plegarEnCharla(id) {
    if (!id || id !== actual) return;
    if (App.Nav && App.Nav.marcarEspera && sesiones[id]) App.Nav.marcarEspera(sesiones[id], quePendientes(id).length > 0);
  }

  /* ---- el botón con número junto al campo y su lista (en la compu, encima del campo; en el celular, una hoja) ---- */
  var botonEsp = null;      // {id, el}: el botón de la charla abierta
  var listaEsp = null;      // {id, cuerpo, cerrar}: la lista abierta
  function actualizarAvisos(id) {
    if (id !== actual || !botonEsp || botonEsp.id !== id || !botonEsp.el.isConnected) return;
    var n = cuantasEsperan(id), b = botonEsp.el;
    b.classList.toggle('oculto', !n);
    b.lastChild.textContent = String(n);
    b.title = n ? txtEspera(n) + ': ' + quePendientes(id).map(App.Tarjetas.titulo).concat(permisosDe(id).map(function () { return 'un permiso'; })).join(' · ') : '';
    b.setAttribute('aria-label', n ? txtEspera(n) : 'Nada te espera');
    b.setAttribute('aria-expanded', String(!!(listaEsp && listaEsp.id === id)));
    if (!n && listaEsp && listaEsp.id === id) listaEsp.cerrar();
  }
  function botonEsperan(id) {
    var el = h('button.btn.esperan-btn.oculto', { type: 'button', onmousedown: function (e) { e.preventDefault(); },
      onclick: function () { if (listaEsp && listaEsp.id === id) listaEsp.cerrar(); else abrirEsperan(id); } }, App.icono('chispa'), h('span'));
    botonEsp = { id: id, el: el };
    return el;
  }
  function abrirEsperan(id) {
    if (listaEsp) listaEsp.cerrar();
    if (!botonEsp || botonEsp.id !== id) return;
    var cuerpo = h('div.esperan-cuerpo'), tit = h('b'), pieEsp = h('div.esperan-pie', { hidden: true });
    var e = { id: id, cuerpo: cuerpo, tit: tit, pie: pieEsp };
    if (esCompu()) {
      var pie = botonEsp.el.closest('.pie-chat') || botonEsp.el.parentNode;
      var pop = h('div.esperan-pop', { role: 'dialog' }, h('div.esperan-cab', tit,
        h('button.btn.fantasma.icono', { title: 'Cerrar', onclick: function () { e.cerrar(); } }, App.icono('cerrar'))), cuerpo, pieEsp);
      var fuera = function (ev) { if (!pop.contains(ev.target) && !botonEsp.el.contains(ev.target)) e.cerrar(); };
      /* Escape cierra solo la lista, no la charla */
      var tecla = function (ev) { if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); e.cerrar(); } };
      e.cerrar = function () {
        if (listaEsp !== e) return;
        listaEsp = null; pop.remove();
        document.removeEventListener('mousedown', fuera, true); document.removeEventListener('keydown', tecla, true);
        actualizarAvisos(id);
      };
      pie.appendChild(pop);
      document.addEventListener('mousedown', fuera, true); document.addEventListener('keydown', tecla, true);
    } else {
      var hj = App.hoja({ titulo: '', ancho: 420, sinPie: true, alCerrar: function () { if (listaEsp === e) { listaEsp = null; actualizarAvisos(id); } } });
      hj.cuerpo.appendChild(cuerpo);
      hj.cuerpo.appendChild(pieEsp);
      e.tit = { set textContent(t) { hj.titulo(t); } };
      e.cerrar = function () { if (listaEsp === e) { listaEsp = null; hj.cerrar(); actualizarAvisos(id); } };
    }
    listaEsp = e;
    llenarEsperan(id);
    actualizarAvisos(id);
  }
  /* una pregunta se contesta en la charla: en la lista es un renglón que lleva hasta ella; lo demás va entero */
  function llenarEsperan(id) {
    var e = listaEsp;
    if (!e || e.id !== id) return;
    var n = cuantasEsperan(id);
    e.tit.textContent = txtEspera(n);
    var cuerpo = App.vaciar(e.cuerpo);
    llenarPieEsperan(e);
    permisosDe(id).forEach(function (p) { cuerpo.appendChild(App.Permisos.tarjeta(p)); });
    quePendientes(id).forEach(function (x) {
      var clave = claveDe(x);
      if (x.t && x.t.tipo === 'pregunta') {
        cuerpo.appendChild(h('button.tj-renglon', { type: 'button', title: 'Ir a la pregunta', onclick: function () { e.cerrar(); irA(id, clave); } },
          App.icono('bombilla'), h('span', App.Tarjetas.titulo(x)), h('small', 'Te pregunta')));
        return;
      }
      var el = tarjetaEl(x, id);
      if (!el) return;
      el.removeAttribute('data-clave');
      cuerpo.appendChild(el);
      cuerpo.appendChild(h('button.tj-ir', { type: 'button', onclick: function () { e.cerrar(); irA(id, clave); } }, 'Ver en la charla'));
    });
  }

  /* ---- «Aprobar todo»: con 2 o más cosas que se aprueban de un toque, una franja abajo de la lista. Pide confirmar ahí mismo
     con lo que va a pasar; los mails quedan como borrador y los permisos son «Permitir una vez». Las preguntas y lo que
     necesita algo tuyo quedan en la lista (App.Tarjetas.pasosAprobar dice qué entra) ---- */
  function pasosEsperan(id) {
    var op = opTarjeta(id), pasos = [];
    permisosDe(id).forEach(function (p) {
      var a = App.agente(p.agente);
      pasos.push({ n: 1, texto: 'Se le permite a ' + (a ? a.nombre : 'el agente') + ', por esta vez' + (p.descripcion ? ': ' + p.descripcion : ''),
        hacer: function () { return App.Permisos.responder(p, 'una_vez'); } });
    });
    quePendientes(id).forEach(function (x) { pasos = pasos.concat(App.Tarjetas.pasosAprobar ? App.Tarjetas.pasosAprobar(x, op) : []); });
    return pasos;
  }
  function sumaPasos(pasos) { return pasos.reduce(function (s, p) { return s + p.n; }, 0); }
  function llenarPieEsperan(e) {
    var pie = App.vaciar(e.pie), id = e.id;
    if (e.aprobando) {
      pie.hidden = false; pie.classList.add('conf');
      App.add(pie, h('div.esperan-que', h('b', 'Aprobando…'), ' ' + e.hechos + ' de ' + e.pasos.length));
      return;
    }
    var pasos = e.confirmando ? e.pasos : pasosEsperan(id), n = sumaPasos(pasos);
    pie.hidden = n < 2;
    pie.classList.toggle('conf', !!e.confirmando);
    if (n < 2) { e.confirmando = false; return; }
    if (!e.confirmando) {
      var quedan = Math.max(0, cuantasEsperan(id) - n), hayMail = pasos.some(function (p) { return /^Se guarda como borrador/.test(p.texto); });
      App.add(pie, h('div.esperan-que', quedan ? (quedan === 1 ? 'Queda 1 que necesita algo tuyo.' : 'Quedan ' + quedan + ' que necesitan algo tuyo.')
          : hayMail ? 'Los mails quedan como borrador.' : 'Todo lo de arriba.'),
        h('button.btn.primario', { type: 'button', onclick: function () {
          e.confirmando = true; e.pasos = pasos; llenarPieEsperan(e);
          var b = e.pie.querySelector('.esperan-conf-bs .primario'); if (b) b.focus();
        } }, App.icono('ok'), 'Aprobar las ' + n));
      return;
    }
    var si = h('button.btn.primario', { type: 'button', onclick: function () { aprobarTodo(e); } }, 'Sí, aprobar las ' + n);
    App.add(pie, h('div.esperan-que', h('b', '¿Aprobar las ' + n + '?'), ' Se hacen ya:', h('ul', pasos.map(function (p) { return h('li', p.texto); }))),
      h('div.esperan-conf-bs',
        h('button.btn', { type: 'button', onclick: function () { e.confirmando = false; e.pasos = null; llenarPieEsperan(e); } }, 'Cancelar'), si));
    si.focus();
  }
  /* de a uno, en orden: si una falla, su aviso sale y se sigue con las demás */
  function aprobarTodo(e) {
    var pasos = e.pasos || [], mal = 0;
    e.aprobando = true; e.confirmando = false; e.hechos = 0;
    llenarPieEsperan(e);
    pasos.reduce(function (cadena, p) {
      return cadena.then(function () { return Promise.resolve().then(p.hacer).catch(function () { mal++; }); })
        .then(function () { e.hechos++; if (e.aprobando && listaEsp === e) llenarPieEsperan(e); });
    }, Promise.resolve()).then(function () {
      e.aprobando = false; e.pasos = null;
      if (mal) App.aviso(mal === 1 ? 'Una no se pudo aprobar: quedó en la lista.' : mal + ' no se pudieron aprobar: quedaron en la lista.', true);
      else App.aviso('Listo: se aprobó todo.');
      return cargarTarjetas(e.id).then(function () { repintar(e.id); });
    }).catch(function () {}).then(function () { if (listaEsp === e) llenarEsperan(e.id); });
  }

  /* ---- «Ver detalle» de la propuesta: al costado como un archivo (en el celular, una hoja), solo si se pide. Se
     actualiza solo si la propuesta cambia, con lo último que cambió marcado, y se cierra cuando ya no queda nada ---- */
  var detalles = {};        // id -> {obj, esVisor}
  function detalleVisible(d) {
    if (d && d.obj && d.esVisor && !(visor && visor.obj === d.obj)) d.obj = null;
    return !!(d && d.obj);
  }
  function viva(id) { return todasLasTarjetas(id).filter(function (x) { return x.viva; })[0] || null; }
  function abrirDetalle(id) {
    var d = detalles[id] = detalles[id] || { obj: null };
    if (detalleVisible(d)) { llenarDetalle(id); return; }
    if (!viva(id)) return;
    if (listaEsp) listaEsp.cerrar();
    var o = null;
    var op = { titulo: 'Propuesta', sinPie: true, angosto: true, tituloCerrar: 'Cerrar el detalle',
      alCerrar: function () { if (d.obj === o) d.obj = null; } };
    o = abrirVisor(op);
    d.esVisor = !!o;
    if (!o) o = App.hoja(op);
    d.obj = o;
    llenarDetalle(id);
  }
  function llenarDetalle(id) {
    var d = detalles[id], x = viva(id);
    if (!detalleVisible(d)) return;
    if (!x) { var o = d.obj; d.obj = null; o.cerrar(); return; }
    d.obj.titulo('Propuesta' + (x.viva.version > 1 ? ' · v' + x.viva.version : ''));
    var op = opTarjeta(id);
    op.entero = true;
    op.marcar = x.viva.nuevos.concat(x.viva.cambiados).map(function (t) { return t.id; });
    var cuerpo = App.vaciar(d.obj.cuerpo);
    cuerpo.classList.add('detalle-propuesta');
    var el = App.Tarjetas.cambios(x.c, op);
    if (el) cuerpo.appendChild(el);
  }

  /* en cada repintado de la charla: el número, la lista y el detalle, si están abiertos */
  function pintarEsperas(id) {
    actualizarAvisos(id);
    llenarEsperan(id);
    llenarDetalle(id);
    plegarEnCharla(id);
  }
  function hayVivas(id) {
    var todas = [].concat(sueltas[id] || []);
    (chats[id] || []).forEach(function (m) { if (m.tarjetas) todas = todas.concat(m.tarjetas); });
    return todas.some(function (x) { return x.t && (x.t.estado === 'esperando' || x.t.estado === 'corriendo' || x.t.estado === 'en_curso'); });
  }

  /* un pedido a un colega que sigue en curso (o una espera que todavía no terminó): se vuelve a mirar más despacio */
  function pedidosVivos(id) {
    return todasLasTarjetas(id).some(function (x) {
      return x.pd && (x.pd.estado === 'corriendo' || (x.pd.espera && ['esperando', 'lista', 'relanzada'].indexOf(x.pd.espera.estado) >= 0 && !x.pd.espera.vencida));
    });
  }

  function cargarConsultas(id) {
    var sid = sesiones[id];
    if (!sid) return Promise.resolve();
    var pT = cargarTarjetas(id);
    return Promise.all([pT, api.get('/api/consultas', { session: sid }).then(function (r) {
      var msgs = chats[id] || [];
      msgs.forEach(function (m) { delete m.consultas; });
      (r.consultas || []).forEach(function (c) {
        var m = msgs[c.pos];
        if (m && m.r === 'a') (m.consultas = m.consultas || []).push(c);
      });
    }).catch(function () { /* sin consultas: el chat se ve igual */ })]);
  }

  /* «Consultó a Patricia» plegable, con la pregunta y la respuesta de cada consulta */
  function bloqueConsultas(cs) {
    var nombres = [];
    cs.forEach(function (c) { if (nombres.indexOf(c.aNombre) < 0) nombres.push(c.aNombre); });
    var quien = nombres.length > 1 ? nombres.slice(0, -1).join(', ') + ' y ' + nombres[nombres.length - 1] : nombres[0];
    return h('details.consultas', h('summary', 'Consultó a ' + quien),
      cs.map(function (c) {
        return h('div.consulta', h('div.consulta-p', h('b', c.aNombre), ' · ' + c.pregunta),
          c.error ? h('div.consulta-r.e', c.error) : App.htmlSeguro(h('div.consulta-r'), App.markdown(c.respuesta || '')));
      }));
  }

  /* foco: id de una tarea a destacar si se abre en Tareas */
  function abrir(id, pest, foco) {
    var a = App.agente(id); if (!a) return;
    if (foco) tareaFoco = foco;
    var mismo = actual === id;
    vistaHilos = false;
    ladoMovil = false;   // celular: elegir una charla (o volver a abrirla) muestra la charla, no los detalles
    if (!mismo) { sesionFija = null; lado = 'detalles'; ladoFiltro = ''; visor = null; hiloLado = null; hiloDom = null; }
    actual = id; pestana = pest || (mismo ? pestana : 'chat');
    /* en la compu la ficha va al costado de la charla */
    if (esCompu() && pestana !== 'chat') { lado = pestana; pestana = 'chat'; }
    var otra = !pest || pest === 'chat' ? charlaConNovedad(id) : null;
    App.Oficina.elegir(id);
    App.abrirDerecho('agente');   // primero: así ya está en su sección al pintar
    if (otra) abrirSesion(a, otra);   // la marca como vista (si era la que te respondió)
    else {
      pintar();
      miradaEn[id] = Date.now();
      /* el punto de «te respondió» se apaga cuando ves esa charla, no al abrir otra de la misma persona */
      var nl = App.Avisos && App.Avisos.charlaSinLeer ? App.Avisos.charlaSinLeer(id) : null;
      if (App.Avisos && (!nl || nl.sid === sesiones[id])) App.Avisos.vistoAgente(id);
    }
    if (esCompu() && App.Oficina.enfocarAgente) App.Oficina.enfocarAgente(id);
    App.marcarEstados();
  }

  /* Tocar a alguien abre la charla donde pasó algo desde la última vez que la miraste: la que te respondió y no viste
     (siempre esa: es lo que dice su punto azul), o donde le escribiste desde otro lado (Contestar en la Bandeja, el
     micrófono, otro dispositivo). Si no pasó nada en otra charla, la que tenías abierta. Devuelve la sesión o null. */
  var miradaEn = {};   // agente -> cuándo abriste por última vez una charla suya (ms)
  var movida = {};     // agente -> {sid, t}: la última charla donde le escribiste desde este navegador
  function charlaConNovedad(id) {
    var nl = App.Avisos && App.Avisos.charlaSinLeer ? App.Avisos.charlaSinLeer(id) : null;
    if (nl) return nl.sid !== sesiones[id] ? nl.sid : null;
    var desde = miradaEn[id] || 0, mejor = null;
    [movida[id], App.Nav && App.Nav.ultimaCharla ? App.Nav.ultimaCharla(id) : null].forEach(function (c) {
      if (c && c.sid && c.t > desde && (!mejor || c.t > mejor.t)) mejor = c;
    });
    return mejor && mejor.sid !== sesiones[id] ? mejor.sid : null;
  }

  /* Dos caras: la charla (limpia, sin pestañas; en Charlas) y la ficha del agente (en Equipo, con su ruta por pestaña).
     Desde la charla se llega a la ficha de una sola forma: la cara (o «Editar perfil») arriba de Detalles. */
  var FICHA = FICHA_LADO.concat([['notas', 'Memoria'], ['tareas', 'Tareas'], ['archivos', 'Archivos']]);
  /* cambia de cara o de pestaña: primero la sección y la ruta (Charlas o Equipo), después el panel */
  function irPestana(p) {
    if (esCompu() && p !== 'chat') { verLado(lado === p ? 'detalles' : p); return; }
    pestana = p; if (App.Nav) App.Nav.alAbrir('agente'); pintar();
  }
  /* cambia lo que muestra la columna del costado sin rearmar la charla */
  function verLado(cual) {
    lado = cual || 'detalles'; ladoFiltro = '';
    if (lado !== 'hilo') { hiloLado = null; hiloDom = null; }
    if (!esCompu()) {
      /* celular: los detalles (y cada lista adentro) dejan una entrada en el historial, así Atrás vuelve un paso */
      var st = history.state && history.state.lado ? history.state : null;
      if (!(st && st.lado === lado)) { try { history.pushState({ lado: lado, n: (st ? st.n : 0) + 1 }, '', location.href); } catch (e) { /* sin historial */ } }
      ladoMovil = true;
    }
    if (visor && !visorJunto()) visor = null;   // el archivo tapaba la columna: se cierra para mostrar lo pedido
    pintarSoloLado();
  }
  /* Un archivo (página, imagen, documento) en la columna del costado, al lado de la charla. Devuelve lo mismo que App.hoja
     ({el, cuerpo, pie, cab, cerrar, titulo}) o null si no hay charla abierta en la compu: entonces va en una hoja. */
  function abrirVisor(op) {
    var der = App.dom.derecho;
    if (!actual || !esCompu() || App.modoDerecho() !== 'agente' || !der.hasAttribute('data-charla-compu')) return null;
    var cuerpo = h('div.hoja-cuerpo'), pie = h('div.hoja-pie');
    var cerrada = false;
    function cerrarVisor() {
      if (cerrada) return; cerrada = true;
      if (visor && visor.obj === obj) { visor = null; pintarSoloLado(); }
      if (op.alCerrar) op.alCerrar();
      plegarEnCharla(actual);
    }
    /* agrandar: el archivo usa casi toda la pantalla y la charla queda angosta al costado (la lista de personas se pliega) */
    var grandeBtn = op.angosto ? null : h('button.btn.fantasma.icono.visor-grande', { title: 'Agrandar el archivo', 'aria-pressed': 'false', onclick: function () {
      if (!visor || visor.obj !== obj) return;
      visor.grande = !visor.grande;
      grandeBtn.setAttribute('aria-pressed', String(visor.grande));
      grandeBtn.title = visor.grande ? 'Achicar el archivo' : 'Agrandar el archivo';
      App.vaciar(grandeBtn).appendChild(App.icono(visor.grande ? 'achicar' : 'agrandar'));
      App.dom.derecho.toggleAttribute('data-visor-grande', visor.grande);
      /* al achicarlo vuelve a como estaba antes de agrandarlo (flotando o pegada al riel) */
      if (visor.grande) visor.pegadaAntes = !App.dom.app.classList.contains('panel-flotante');
      else if (visor.pegadaAntes) App.dom.app.classList.remove('panel-flotante');
      if (App.Nav && App.Nav.acomodar) App.Nav.acomodar();
    } }, App.icono('agrandar'));
    /* «‹ Detalles» (o la lista que estaba abierta) cierra el archivo y vuelve a esa columna; agrandar va a la derecha */
    var vuelveA = lado === 'detalles' ? 'Detalles' : esFicha(lado) ? 'Ficha' : ({ charlas: 'Charlas', tareas: 'Tareas', archivos: 'Archivos', notas: 'Memoria' })[lado] || 'Detalles';
    var cab = App.cabPanel({ clase: 'lat-cab-panel', titulo: op.titulo || '', volver: { texto: vuelveA, accion: cerrarVisor, titulo: op.tituloCerrar || 'Cerrar el archivo' },
      acciones: grandeBtn ? [grandeBtn] : null, cerrar: App.cerrarVentana });
    var caja = h('aside.relacionado.lado-visor', cab, cuerpo, op.sinPie ? null : pie);
    var obj = { el: caja, cuerpo: cuerpo, pie: pie, cab: cab, cerrar: cerrarVisor, titulo: function (t) { var t2 = cab.querySelector('.cab-tit'); t2.textContent = t; t2.title = t; } };
    visor = { caja: caja, obj: obj, angosto: !!op.angosto };
    pintarSoloLado();
    plegarEnCharla(actual);
    return obj;
  }
  /* celular: cierra la columna de detalles y vuelve a la charla. Con la ✕ (no por Atrás) saca también sus entradas del
     historial, si nadie navegó mientras tanto */
  function cerrarLadoMovil(porHistorial) {
    if (porHistorial !== true) setTimeout(function () { var st = history.state; if (st && st.lado && st.n > 0) history.go(-st.n); }, 0);
    ladoMovil = false; lado = 'detalles'; ladoFiltro = ''; hiloLado = null; hiloDom = null;
    var der = App.dom.derecho;
    Array.prototype.forEach.call(der.querySelectorAll(':scope > aside.relacionado'), function (x) { x.remove(); });
    der.classList.remove('lado-movil'); der.removeAttribute('data-lado');
  }
  function pintarSoloLado() {
    var a = App.agente(actual), der = App.dom.derecho;
    if (!a || App.modoDerecho() !== 'agente') return;
    hiloValido(a);
    if (esCompu() ? !der.hasAttribute('data-charla-compu') : !(ladoMovil && pestana === 'chat')) return;
    if (esCompu() && !conColumna()) quitarColumnas(); else { if (esCompu()) der.classList.add('con-relacionado'); ponerColumnas(a); }
    var db = der.querySelector('.detalles-btn'); if (db) db.setAttribute('aria-pressed', String(conColumna()));
    if (App.Nav && App.Nav.acomodar) App.Nav.acomodar();   // cambió el ancho: ¿sigue flotando? y la cámara recentra
  }
  /* compu, sin columna: la charla usa todo el ancho */
  function quitarColumnas() {
    var der = App.dom.derecho;
    Array.prototype.forEach.call(der.querySelectorAll(':scope > aside.relacionado'), function (x) { x.remove(); });
    der.classList.remove('con-relacionado');
    ['data-lado', 'data-visor', 'data-visor-angosto', 'data-visor-grande'].forEach(function (k) { der.removeAttribute(k); });
    plegarEnCharla(actual);
    actualizarAvisos(actual);
  }
  /* el botón «Detalles» de la cabecera: en la compu abre o cierra la columna (y se acuerda); en el celular la abre encima */
  function alternarDetalles() {
    if (!esCompu()) { verLado('detalles'); return; }
    var ver = !conColumna();
    guardarDetalles(ver);
    lado = 'detalles'; ladoFiltro = ''; visor = null;
    pintarSoloLado();
  }
  /* la cara de la cabecera: abre los detalles (si ya están a la vista, no los cierra) */
  function abrirDetalles() {
    if (!esCompu()) { verLado('detalles'); return; }
    guardarDetalles(true);
    lado = 'detalles'; ladoFiltro = ''; visor = null;
    pintarSoloLado();
  }
  function botonDetalles(a, compu) {
    return h('button.btn.chico.detalles-btn' + (compu ? '' : '.icono'), { type: 'button', 'aria-pressed': String(compu && conColumna()),
      title: compu ? 'Mostrar u ocultar sus charlas, tareas, archivos y notas' : 'Charlas, tareas, archivos y notas de ' + a.nombre,
      onclick: alternarDetalles }, App.icono('lado'), compu ? h('span.btn-txt', 'Detalles') : null);
  }
  /* las columnas al costado de la charla: la de detalles y, si hay un archivo abierto, el visor (al lado o en su lugar) */
  function ponerColumnas(a) {
    var der = App.dom.derecho;
    Array.prototype.forEach.call(der.querySelectorAll(':scope > aside.relacionado'), function (x) { x.remove(); });
    var junto = visor && visorJunto();
    if (!visor || junto) der.appendChild(columnaLado(a));
    if (visor) der.appendChild(visor.caja);
    der.setAttribute('data-lado', attrLado());
    if (visor) der.setAttribute('data-visor', junto ? 'junto' : 'solo'); else der.removeAttribute('data-visor');
    der.toggleAttribute('data-visor-angosto', !!(visor && visor.angosto));
    der.toggleAttribute('data-visor-grande', !!(visor && visor.grande));
    der.classList.toggle('lado-movil', !esCompu());
    plegarEnCharla(actual);
    actualizarAvisos(actual);
  }
  /* celular: Atrás y Adelante entre la charla, los detalles y sus listas */
  window.addEventListener('popstate', function (e) {
    if (esCompu() || !actual || App.modoDerecho() !== 'agente' || pestana !== 'chat') return;
    var l = e.state && e.state.lado;
    if (l) { if (!ladoMovil || lado !== l) { lado = l; ladoFiltro = ''; ladoMovil = true; pintarSoloLado(); } }
    else if (ladoMovil) cerrarLadoMovil(true);
  });
  /* si cambia el ancho de la ventana, el archivo pasa de al lado a en lugar de los detalles (o al revés) */
  window.addEventListener('resize', function () {
    if (!visor || !actual || App.modoDerecho() !== 'agente') return;
    var esta = App.dom.derecho.getAttribute('data-visor');
    if (esta && esta !== (visorJunto() ? 'junto' : 'solo')) pintarSoloLado();
  });
  /* la columna del costado: detalles, la ficha (perfil o permisos) o la lista completa de algo. Cada una con su cabecera
     (App.cabPanel): en el celular, «‹ Charla» o «‹ Detalles» arriba (el gesto de volver lo aprieta: .lat-cerrar) */
  function cabLado(op) {
    var c = App.cabPanel(Object.assign({ clase: 'lat-cab-panel', cerrar: App.cerrarVentana }, op));
    var v = c.querySelector(':scope > .volver');
    if (v && !esCompu()) v.classList.add('lat-cerrar');
    return c;
  }
  function volverDetalles() {
    if (!esCompu() && history.state && history.state.lado && history.state.n > 1) history.back(); else verLado('detalles');
  }
  /* arriba de Detalles, quién es: la cara, el nombre y su rol al lado, y debajo «Editar perfil» (como el perfil de
     Slack). La cara y el botón hacen lo mismo: abren su ficha (perfil, apariencia y permisos). La cara no lleva lápiz:
     con el del botón alcanza */
  function perfilDetalles(a) {
    var titulo = 'Editar perfil, apariencia y permisos de ' + a.nombre;
    var editar = function () { verLado('perfil'); };
    return h('div.det-perfil',
      h('div.det-perfil-fila',
        h('button.agente-foto-btn.det-perfil-foto', { type: 'button', title: titulo, 'aria-label': titulo, onclick: editar },
          App.retratoImg(a, 'retrato', 128)),
        h('div.det-perfil-txt', h('div.det-perfil-nom', a.nombre), h('div.det-perfil-rol', subAgente(a)))),
      h('button.btn.det-perfil-editar', { type: 'button', title: titulo, onclick: editar }, App.icono('lapiz'), 'Editar perfil'));
  }
  function hiloValido(a) {
    if (lado === 'hilo' && !(hiloLado && a && ((enHablar(a) && hilosPrendido()) || vistaHilos))) { lado = 'detalles'; hiloLado = null; hiloDom = null; }
    if (lado === 'buscar' && !(a && enHablar(a))) lado = 'detalles';
  }
  function columnaLado(a) {
    /* el hilo va solo en Hablar, con los hilos prendidos (si no, o si ya no hay hilo, los detalles) */
    if (lado === 'hilo') return columnaHilo();
    if (lado === 'buscar') return columnaBuscarHilos();
    var caja = h('aside.relacionado');
    if (lado === 'detalles') {
      var cuerpoDet = App.Nav.relacionado(a.id);
      cuerpoDet.insertBefore(perfilDetalles(a), cuerpoDet.firstChild);
      App.add(caja, cabLado({ titulo: 'Detalles',
        volver: esCompu() ? null : { texto: 'Charla', accion: function () { cerrarLadoMovil(); }, titulo: 'Volver a la charla' } }),
        cuerpoDet);
      return caja;
    }
    var volver = esCompu() && !detallesAbiertos() ? { texto: 'Charla', accion: volverDetalles, titulo: 'Cerrar y volver a la charla' }
      : { texto: 'Detalles', accion: volverDetalles, titulo: 'Volver a los detalles' };
    var cuerpo = h('div.der-cuerpo'), pie = h('div.der-pie');
    if (esFicha(lado)) {
      /* la ficha: perfil, permisos o habilidades, elegidos con un control partido */
      var elegir = App.elegir({ forma: 'segmento', etiqueta: 'Parte de la ficha', valor: lado,
        opciones: FICHA_LADO.map(function (p) { return { valor: p[0], titulo: p[1] }; }), alCambiar: function (v) { if (v !== lado) verLado(v); } });
      elegir.classList.add('ancho');
      App.add(caja, cabLado({ titulo: 'Ficha de ' + a.nombre, volver: volver }), h('div.lat-seg', elegir), cuerpo, pie);
      if (lado === 'perfil') pintarPerfil(a, cuerpo, pie); else if (lado === 'permisos') pintarPermisos(a, cuerpo, pie); else pintarHabilidades(a, cuerpo, pie);
      return caja;
    }
    var TIT = { charlas: 'Charlas', tareas: 'Tareas', archivos: 'Archivos', notas: 'Memoria' };
    App.add(caja, cabLado({ titulo: TIT[lado] || '', sub: 'De ' + a.nombre, volver: volver }));
    if (lado === 'charlas') {
      var inp = h('input.campo', { placeholder: 'Buscar en sus charlas', value: ladoFiltro, 'aria-label': 'Buscar en sus charlas' });
      var lista = h('div.lat-todas');
      var llenar = function () { App.vaciar(lista).appendChild(App.Nav.todasLasCharlas(a.id, ladoFiltro.trim().toLowerCase())); };
      inp.addEventListener('input', function () { ladoFiltro = inp.value; llenar(); });
      llenar();
      App.add(caja, h('div.lista-buscar', App.icono('buscar'), inp), App.add(cuerpo, lista));
      setTimeout(function () { inp.focus(); }, 0);
      return caja;
    }
    App.add(caja, cuerpo, pie);
    if (lado === 'tareas') pintarTareas(a, cuerpo, pie);
    else if (lado === 'archivos') pintarArchivos(a, cuerpo, pie);
    else pintarNotas(a, cuerpo, pie);
    return caja;
  }
  /* la lista de charlas cambió (mandaste un mensaje, empezaste otra): título de la charla y columna al día */
  function repintarLado(cual) {
    if (App.modoDerecho() !== 'agente' || !actual) return;
    var t = App.dom.derecho.querySelector('.charla-tit-txt'); if (t && App.Nav.tituloCharla) t.textContent = App.Nav.tituloCharla(actual);
    var pm = App.dom.derecho.querySelector('.charla-menu-punto'); if (pm) pm.classList.toggle('oculto', !otraSinLeer(actual));
    if (lado === cual) { pintarSoloLado(); return; }
    if (lado !== 'detalles') return;
    /* en Detalles alcanza con la sección Charlas, si está a la vista (si no, por ejemplo con un archivo encima, todo) */
    if (cual === 'charlas' && App.Nav.repintarCharlas && App.Nav.repintarCharlas(actual)) return;
    pintarSoloLado();
  }
  /* chip de contexto de la charla (contexto.js): el desglose se pide con lo elegido en la charla (modelo, esfuerzo…) */
  /* Después de una pausa, ¿lo nuevo es otro tema? (tema-charla.ts). En «Hablar» el tema nuevo arranca solo; en las demás
     charlas se propone: el mensaje espera, sin enviarse, con «Parece otro tema: X. ¿Empezamos una charla nueva?», y sale
     a la charla que elijas. `temaPend[agente]`: {de, nueva, msgs, pregunta, titulo, hablar}: lo que espera saber su tema
     (de: la charla donde se escribió). Queda aunque te vayas: al volver a esa charla sigue esperando. */
  var VIEJA = 4 * 3600, temaPend = {};
  function pendAca(id) { var p = temaPend[id]; return p && p.de === sesiones[id] ? p : null; }
  /* ---------- «Hablar»: una sola charla seguida con la oficina (lienzo, «Hablar, rehecho») ----------
     Es la charla de la secretaría vista desde el botón Hablar de la barra. Arriba de la charla abierta van las anteriores, una
     tras otra, cada una con su separador (cuándo y de qué); al mandar algo después de una pausa, si es otro tema, arranca uno
     nuevo (una sesión nueva: la anterior queda arriba). Cada respuesta dice quién habla. El modelo y la voz pasan al «⋯». */
  function enHablar(a) {
    var sa = App.secretaria && App.secretaria();
    return !!(a && sa && sa.id === a.id && App.Nav && App.Nav.botonActual && App.Nav.botonActual() === 'hablar');
  }
  var hablarCtl = null;   // {id, selector, conversar, redactar}: lo que el «⋯» de Hablar abre (lo arma pintarChat)
  function itemsHablar(a) {
    var c = hablarCtl && hablarCtl.id === a.id && hablarCtl.redactar.isConnected ? hablarCtl : null;
    var hay = (chats[a.id] || []).some(function (m) { return m.r === 'u'; });
    var propios = [
      hay ? { texto: 'Empezar un tema nuevo', icono: 'mas', nota: 'lo de antes queda arriba', accion: function () { nueva(a.id); } } : null,
      hay && anteriorTema(a.id) ? { texto: 'Seguir con el tema anterior', icono: 'atras', nota: '«' + recortarTema(anteriorTema(a.id)) + '»',
        accion: function () { seguirAnterior(a.id); } } : null,
      c ? { texto: 'Modelo y esfuerzo', icono: 'deslizadores', nota: App.tituloModelo(Object.assign({ modelo: App.normModelo(a.modelo) || 'equilibrado' }, c.selector.valor()).modelo),
        accion: function () { c.selector.abrirEn(c.redactar); } } : null,
      c && c.conversar ? { texto: 'Conversar por voz', icono: 'onda', accion: function () { c.conversar.click(); } } : null
    ].filter(Boolean);
    var resto = itemsCharla(a).filter(function (x) { return x !== '-' && x && x.texto !== 'Borrar charla'; });
    return propios.concat(propios.length ? ['-'] : [], resto);
  }
  /* el tema de antes (el más nuevo de los otros), para volver a él si el nuevo se cortó cuando no debía */
  function anteriorTema(id) {
    var todas = App.Nav.charlasDe ? App.Nav.charlasDe(id) : null;
    if (!todas) return null;
    return todas.filter(function (s) { return s.session !== sesiones[id]; }).sort(function (x, y) { return (y.ts || 0) - (x.ts || 0); })[0] || null;
  }
  function recortarTema(s) {
    var t = temaTitulo[s.session] || (App.Nav.tituloDe ? App.Nav.tituloDe(s) : s.titulo) || '';
    return t.length > 16 ? t.slice(0, 15).trim() + '…' : t;
  }
  function seguirAnterior(id) {
    var s = anteriorTema(id);
    if (!s || enCurso[id]) { if (enCurso[id]) App.aviso('Esperá a que termine de contestar.'); return; }
    sinPreguntar[s.session] = true;   // lo elegiste vos: lo próximo que escribas va ahí sin volver a preguntar
    App.Agente.abrirSesion(id, s.session);
  }
  var tocada = {};   // sesión -> cuándo se le escribió desde acá (s): la lista de charlas puede tener una hora vieja
  function ultimoMovimiento(id) {
    var sid = sesiones[id]; if (!sid) return null;
    var ts = App.Nav.tsCharla ? App.Nav.tsCharla(id) : null;
    return Math.max(ts || 0, tocada[sid] || 0) || null;
  }
  /* con una pausa de PAUSA_TEMA o más, antes de mandar se pregunta si lo nuevo sigue con el tema (un modelo rápido lee lo
     último: tema-charla.ts); si la pregunta falla, en «Hablar» decide el tiempo (VIEJA) y en las demás sigue en la misma. `temaTitulo`: el título que le
     puso el modelo al tema nuevo, hasta que llega con la lista de charlas */
  var PAUSA_TEMA = 30 * 60, temaTitulo = {}, sinPreguntar = {};
  /* sesión nueva sin repintar (la manda enseguida quien la pidió); la anterior queda guardada y se ve arriba */
  function temaNuevo(id, sid) {
    guardarSesion(id);
    sesiones[id] = sid || App.uuid(); chats[id] = []; delete siguientes[id]; sueltas[id] = [];
    miradaEn[id] = Date.now();
    App.ChipContexto.fijar(id, null);
    sesionFija = sesiones[id];
  }
  function cuandoTema(ts) {
    if (!ts) return '';
    var d = new Date(ts * 1000), hoy = new Date();
    var dias = Math.round((new Date(hoy.toDateString()) - new Date(d.toDateString())) / 86400000);
    var hm = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (dias <= 0) return 'Hoy ' + hm;
    if (dias === 1) return 'Ayer ' + hm;
    return d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '') + ' ' + hm;
  }
  function separadorTema(ts, titulo) {
    var cuando = cuandoTema(ts), t = String(titulo || '').replace(/\s+/g, ' ').trim();
    if (t.length > 44) t = t.slice(0, 42).trim() + '…';
    return h('div.tema-sep', h('span', [cuando, t].filter(Boolean).join(' · ')));
  }
  /* el hilo de un encargo (lienzo, «Hablar: el hilo de un encargo»): la charla del colega que trabaja en lo que le pasó la
     secretaría, abierta desde la tarjeta plegada de Hablar. Arriba el nombre del encargo y «Con Tomás · rol»; «‹ Hablar» vuelve */
  var hiloVivo = null;   // {id, sid, titulo, de, creado}
  /* mientras se trae la charla, `sesiones` todavía no la tiene: vale también la que se pidió abrir (sesionFija) */
  function hiloDe(a) { return a && hiloVivo && hiloVivo.id === a.id && (hiloVivo.sid === sesiones[a.id] || hiloVivo.sid === sesionFija) ? hiloVivo : null; }
  function renglonHilo(a, hilo, pedido) {
    var de = App.agente(hilo.de), cuando = hilo.creado ? new Date(hilo.creado) : null;
    var hm = cuando && !isNaN(cuando) ? ' · ' + cuando.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    var txt = (de ? de.nombre + ' se lo pasó' : 'Se lo pasaron') + ' a ' + a.nombre + hm;
    if (!pedido) return h('div.hilo-origen', txt);
    return h('details.hilo-origen', h('summary', txt), h('div.hilo-pedido', App.Adjuntos.separar(pedido).texto));
  }
  function volverAHablar() { hiloVivo = null; App.Nav.ir('#/hablar'); }
  function quienHabla(a) { return h('div.msg-quien', App.retratoImg(a, 'retrato', 48), h('span', a.nombre)); }
  var previasN = {}, trayendoPrev = {};   // agente -> cuántas charlas anteriores se ven arriba; las que se están trayendo
  var PREVIAS = 2;
  /* las charlas anteriores (sin las de tareas), la más vieja primero, y si quedan más para «Ver lo anterior» */
  function previas(id) {
    var todas = App.Nav.charlasDe ? App.Nav.charlasDe(id) : null;
    if (!todas) { if (App.Nav.cargarCharlas) App.Nav.cargarCharlas().then(function () { repintar(id); }); return { lista: [], mas: false }; }
    var otras = todas.filter(function (s) { return s.session !== sesiones[id]; }).sort(function (x, y) { return (y.ts || 0) - (x.ts || 0); });
    var n = previasN[id] || PREVIAS;
    return { lista: otras.slice(0, n).reverse(), mas: otras.length > n };
  }
  function msgsPrevia(id, sid) {
    var k = id + '|' + sid;
    if (porSesion[k]) return porSesion[k].msgs;
    if (!trayendoPrev[k]) {
      trayendoPrev[k] = true;
      api.get('/api/historial', { agent: id, session: sid }).then(function (r) {
        if (!porSesion[k]) porSesion[k] = { msgs: msgsDe(r), sueltas: [], parcial: true };
        repintar(id);
      }).catch(function () { /* queda sin mostrar */ }).then(function () { delete trayendoPrev[k]; });
    }
    return null;
  }
  /* tu mensaje: las fotos arriba y grandes, después el texto (o la nota de voz) y los demás archivos. Los archivos son los
     guardados en el historial (bloque al final del texto) o, recién mandado, los que leyó el campo (m.fotos, m.adj) */
  function burbujaTuya(m) {
    var sp = App.Adjuntos.separar(m.t), vz = App.Grabadora.partir(sp.texto);
    var fotos = m.fotos || [];
    var items = sp.rutas.length ? sp.rutas.map(function (r) { return { nombre: r.split('/').pop(), ruta: r }; })
      : fotos.concat((m.adj || []).filter(function (n) { return !fotos.some(function (f) { return f.nombre === n; }); })
        .map(function (n) { return { nombre: n }; }));
    var g = App.Adjuntos.galeria(items);
    var b = h('div.msg.u' + (g.fotos ? '.con-fotos' : ''), g.fotos,
      vz.voz ? h('div.voz-chip', App.Grabadora.icono(), 'Nota de voz') : null,
      vz.voz ? h('div', vz.texto) : (sp.texto ? (g.fotos ? h('div.msg-u-txt', sp.texto) : sp.texto) : null), g.otros);
    b.dataset.texto = sp.texto;
    return b;
  }

  /* una charla anterior entera, para leer: el separador, lo tuyo y lo de ella (sin tarjetas: esas viven en su charla) */
  function bloquePrevia(a, s) {
    var msgs = msgsPrevia(a.id, s.session);
    var caja = h('div.tema-previo', separadorTema(s.ts, temaTitulo[s.session] || (App.Nav.tituloDe ? App.Nav.tituloDe(s) : s.titulo)));
    if (!msgs) { caja.appendChild(App.cargando()); return caja; }
    var antes = null;
    msgs.forEach(function (m) {
      if (m.r === 'u') {
        caja.appendChild(burbujaTuya(m));
      } else {
        if (antes !== 'a') caja.appendChild(quienHabla(a));
        caja.appendChild(App.htmlSeguro(h('div.msg.a' + (m.e ? '.e' : '')), App.markdown(m.t)));
      }
      antes = m.r;
    });
    return caja;
  }
  /* ---------- Hablar en hilos (lienzo «Hablar: Clara te escribe…», página «Hilos y lo que falta», paso 2) ----------
     Con «Hablar en hilos» prendido (Ajustes › Secretaría), Hablar es un solo lugar con todas las charlas: cada tema de la
     secretaría y cada charla con otro agente es un hilo. En el canal, los hilos anteriores van plegados (quién, de qué,
     cuándo y cuántos mensajes) y el tema de ahora queda abierto abajo, como siempre. Arriba, «Canal · Hilos»: en Hilos,
     la lista de todos, con lo que tiene algo nuevo. Tocar un hilo lo abre en la columna del costado (compu) o encima, a
     pantalla completa (celular), con su campo para contestar. Los hilos son las mismas charlas de siempre: no se migra
     nada, Equipo sigue mostrando las de cada uno y apagarlo deja Hablar como estaba. */
  function hilosPrendido() {
    var c = App.E && App.E.oficina && App.E.oficina.secretaria;
    return !!(c && (c.hilos || c.canal));
  }
  var hilosVista = 'canal';   // 'canal' | 'hilos': la pestaña de arriba de Hablar
  var hiloLado = null;        // {agente, sid, msgs, esperando, error}: el hilo abierto al costado (compu) o encima (celular)
  var hiloDom = null;         // {lista, cuerpo}: dónde se pinta el hilo abierto
  var hiloPedido = null;      // {agente, sid}: un hilo pedido por ruta (#/hablar/hilo/…, el aviso), para cuando se abra Hablar
  var HILOS_CANAL = 6, hilosCanalN = {}, HILOS_LISTA = 40, hilosListaN = HILOS_LISTA;
  /* todas las charlas de la oficina con alguien que sigue estando, la más reciente primero (null mientras se traen) */
  function todosLosHilos(id) {
    var todas = App.Nav.todasLasSesiones ? App.Nav.todasLasSesiones() : null;
    if (!todas) { if (App.Nav.cargarCharlas) App.Nav.cargarCharlas().then(function () { repintar(id); }); return null; }
    return todas.filter(function (s) { return App.agente(s.agente); }).sort(function (x, y) { return (y.ts || 0) - (x.ts || 0); });
  }
  function hiloSinLeer(s) {
    var nl = App.Avisos && App.Avisos.charlaSinLeer ? App.Avisos.charlaSinLeer(s.agente) : null;
    return !!(nl && nl.sid === s.session);
  }
  /* desde cuándo te espera la respuesta sin leer de ese hilo (s, en segundos), o 0 */
  function desdeSinLeer(s) {
    var nl = App.Avisos && App.Avisos.charlaSinLeer ? App.Avisos.charlaSinLeer(s.agente) : null;
    return nl && nl.sid === s.session ? Math.round((nl.t || 0) / 1000) || s.ts || 0 : 0;
  }
  /* rojo: algo de ese hilo espera que hagas algo (una pregunta, una propuesta, un cambio para aprobar). No se apaga al
     leerlo: solo cuando lo hacés (acá, en el hilo o en Pendiente: es lo mismo). El tema de ahora no cuenta: sus tarjetas
     están a la vista en el canal */
  function esperaDe(s) {
    var e = App.Nav.esperasDe ? App.Nav.esperasDe(s.session) : null;
    var sec = App.secretaria && App.secretaria();
    if (!e || !e.cosas.length || (sec && s.agente === sec.id && s.session === sesiones[sec.id])) return null;
    return e;
  }
  function desdeEspera(s) { var e = esperaDe(s); return e ? e.desde || s.ts || 0 : 0; }
  /* cuántos hilos te esperan (rojo) y cuántos tienen algo sin leer (azul, sin contar los rojos) */
  function hilosNuevos() {
    var todas = (App.Nav.todasLasSesiones ? App.Nav.todasLasSesiones() : null) || [], r = { esperan: 0, nuevos: 0 };
    todas.forEach(function (s) { if (!App.agente(s.agente)) return; if (esperaDe(s)) r.esperan++; else if (hiloSinLeer(s)) r.nuevos++; });
    return r;
  }
  var esperasTs = 0;   // cada tanto, lo que espera se vuelve a traer (también llega con /api/actividad por nav.js)
  function refrescarEsperas() {
    if (Date.now() - esperasTs < 30000 || !App.Nav.refrescarEsperas) return;
    esperasTs = Date.now();
    App.Nav.refrescarEsperas();
  }
  function alHacerAlgo() {
    esperasTs = Date.now();
    var id = actual, ya = function () { if (actual === id) repintar(id); };
    if (App.Nav.refrescarEsperas) App.Nav.refrescarEsperas().then(ya, ya); else ya();
  }
  /* lo que espera, con sus botones (las mismas tarjetas de la charla y de Pendiente): la primera, y cuántas más hay en el hilo */
  function bloqueEspera(s, e) {
    var x = e.cosas[0], op = { alCambiar: alHacerAlgo }, el = null;
    try {
      el = x.t ? App.Tarjetas.de(x.t, op) : x.a ? App.Tarjetas.accion(x.a, op) : x.c ? App.Tarjetas.cambios(x.c, op) : null;
    } catch (err) { el = null; }
    var mas = e.cosas.length - 1;
    return h('div.hilo-espera', el, h('div.hilo-espera-pie',
      botonAhoraNo(x),
      mas > 0 ? h('button.enlace.hilo-espera-mas', { type: 'button', onclick: function () { abrirHiloLado(s.agente, s.session); } },
        'Y ' + (mas === 1 ? 'una cosa más' : mas + ' cosas más') + ' en el hilo ›') : null));
  }
  /* «Ahora no»: lo que te espera deja de estar en rojo hasta mañana a las 9 (no suena, y en Pendiente pasa a «Para
     mañana»). Siempre con «Deshacer». Los cambios en la oficina no tienen: se aprueban o se descartan */
  function botonAhoraNo(x) {
    var cuerpo = x.t ? { tarjeta: x.t.id } : x.a ? { accion: x.a.id } : null;
    if (!cuerpo) return null;
    return h('button.enlace.ahora-no', { type: 'button', title: 'Te lo vuelvo a mostrar mañana a la mañana', onclick: function (ev) {
      var b = ev.currentTarget; b.disabled = true;
      App.api.post('/api/charlas/posponer', cuerpo).then(function () {
        App.aviso('Te lo vuelvo a mostrar mañana', false, { texto: 'Deshacer', fn: function () {
          App.api.post('/api/charlas/posponer', Object.assign({ volver: true }, cuerpo)).then(alHacerAlgo).catch(App.fallo);
        } });
        alHacerAlgo();
      }).catch(function (err) { b.disabled = false; App.fallo(err); });
    } }, 'Ahora no');
  }
  function tituloHilo(s) {
    /* la que empezó un agente no tiene título propio (sale de lo primero que dijiste): va su primer mensaje */
    var t = temaTitulo[s.session] || (!s.titulo && s.abre ? textoPlano(s.abre, 90) : '') || (App.Nav.tituloDe ? App.Nav.tituloDe(s) : s.titulo) || '';
    t = String(t).replace(/\s+/g, ' ').trim();
    return t.length > 70 ? t.slice(0, 68).trim() + '…' : t || 'Charla';
  }
  /* los hilos plegados del canal (sin el tema de ahora), el más viejo arriba, y si quedan más para «Ver lo anterior» */
  function hilosDelCanal(id) {
    var todas = todosLosHilos(id);
    if (!todas) return { lista: [], mas: false };
    var otras = todas.filter(function (s) { return s.session !== sesiones[id]; });
    var n = hilosCanalN[id] || HILOS_CANAL;
    return { lista: otras.slice(0, n).reverse(), mas: otras.length > n };
  }
  /* un hilo plegado: la cara de quien habla, su nombre y cuándo, de qué se trata y cuántos mensajes (o «Te respondió») */
  function filaHilo(s, alTocar, sinBotones) {
    var ag = App.agente(s.agente); if (!ag) return null;
    var espera = esperaDe(s), nuevo = !espera && hiloSinLeer(s), abierto = !!(hiloLado && hiloLado.sid === s.session), n = s.n || 0;
    var sec = App.secretaria && App.secretaria(), rol = sec && sec.id === ag.id ? '' : ag.rol || '';
    var marca = espera ? h('span.hilo-fila-n.te-espera', h('span.punto-espera'), 'Te espera · desde ' + desdeCorto(desdeEspera(s)) + ' ›')
      : nuevo ? h('span.hilo-fila-n', h('span.punto-nuevo'), 'Te respondió · ' + cuandoTema(desdeSinLeer(s)) + ' ›')
      : h('span.hilo-fila-n', (n === 1 ? '1 mensaje' : n + ' mensajes') + ' ›');
    var fila = h('button.hilo-fila' + (nuevo ? '.sin-leer' : '') + (espera ? '.espera' : '') + (abierto ? '.abierto' : ''), { type: 'button', 'data-sid': s.session,
      'aria-label': 'Abrir el hilo «' + tituloHilo(s) + '» con ' + ag.nombre, onclick: alTocar || function () { abrirHiloLado(s.agente, s.session); } },
      App.retratoImg(ag, 'retrato', 64),
      h('span.hilo-fila-txt',
        h('span.hilo-fila-cab', h('span.hilo-fila-nom', ag.nombre), rol ? h('span.hilo-fila-rol', rol) : null, h('span.hilo-fila-cuando', cuandoTema(s.ts))),
        h('span.hilo-fila-tit', tituloHilo(s)),
        marca));
    return h('div.hilo-item' + (espera ? '.espera' : nuevo ? '.sin-leer' : ''), { 'data-sid': s.session }, fila, espera && !sinBotones ? bloqueEspera(s, espera) : null);
  }
  /* «desde ayer 18:30», «desde las 11:15» */
  function desdeCorto(ts) {
    var c = cuandoTema(ts);
    return /^Hoy /.test(c) ? 'las ' + c.slice(4) : c.charAt(0).toLowerCase() + c.slice(1);
  }
  /* la pestaña «Hilos»: todos, el que se movió último arriba. El tema de ahora lleva al canal (`enCol`: en la columna del
     medio, donde el canal ya tiene su fila arriba, no va) */
  function pintarListaHilos(a, lista, enCol) {
    var todas = todosLosHilos(a.id);
    if (!todas) { lista.appendChild(App.cargando('Trayendo los hilos…')); return; }
    if (!todas.length) { lista.appendChild(h('div.ayuda.hilos-vacio', 'Todavía no hay hilos. Cada tema que hables acá, y cada charla con alguien del equipo, aparece en esta lista.')); return; }
    /* primero lo que te espera (el más viejo arriba), después lo sin leer (con desde cuándo) y al final el resto */
    var esperan = todas.filter(esperaDe).sort(function (x, y) { return desdeEspera(x) - desdeEspera(y); });
    var nuevos = todas.filter(function (s) { return !esperaDe(s) && hiloSinLeer(s); }).sort(function (x, y) { return desdeSinLeer(x) - desdeSinLeer(y); });
    var resto = todas.filter(function (s) { return !esperaDe(s) && !hiloSinLeer(s); });
    var fila = function (s) {
      var esAhora = s.agente === a.id && s.session === sesiones[a.id];
      if (enCol && esAhora) return;
      var f = filaHilo(s, esAhora ? function () { hilosVista = 'canal'; pintar(); } : null, true);
      if (f && esAhora) f.querySelector('.hilo-fila-n').textContent = 'El tema de ahora, en el canal ›';
      if (f) lista.appendChild(f);
    };
    if (esperan.length) { lista.appendChild(h('div.hilos-cab.rojo', 'Te esperan · ' + esperan.length)); esperan.forEach(fila); }
    if (nuevos.length) {
      lista.appendChild(h('div.hilos-cab.azul', h('span', 'Sin leer · ' + nuevos.length + ' · desde ' + desdeCorto(desdeSinLeer(nuevos[0]))),
        h('button.btn.chico.fantasma', { type: 'button', onclick: function () {
          /* solo lo azul: lo que te espera sigue hasta que lo hagas */
          nuevos.forEach(function (s) { if (App.Avisos && App.Avisos.vistoCharla) App.Avisos.vistoCharla(s.agente, s.session); });
          setTimeout(function () { repintar(a.id); }, 300);
        } }, 'Marcar todo como leído')));
      nuevos.forEach(fila);
    }
    if (resto.length) {
      if (esperan.length || nuevos.length) lista.appendChild(h('div.hilos-cab', 'El resto'));
      resto.slice(0, hilosListaN).forEach(fila);
      if (resto.length > hilosListaN) lista.appendChild(h('div.tema-mas', h('button.btn.chico.fantasma', { type: 'button', onclick: function () {
        hilosListaN += HILOS_LISTA; repintar(a.id);
      } }, 'Ver más')));
    }
  }
  /* Sin la oficina pixel (tres columnas, dock.css), la lista de hilos va en la columna del medio de Hablar (nav.js
     pintarLista), con el canal fijo arriba, y el hilo abierto ocupa el centro en lugar del canal: no van las pestañas
     «Canal · Hilos» (lienzo «Sin la oficina pixel: usar el espacio», opción 3) */
  function hilosEnColumna() { return esCompu() && !App.movil && !!(App.pixel && !App.pixel.ver()) && hilosPrendido() && !canalPrendido(); }
  function pintarHilosLista(col) {
    var sec = App.secretaria && App.secretaria();
    if (!sec) { App.vaciar(col); return; }
    var viejo = col.querySelector('.hilos-col'), arriba = viejo ? viejo.scrollTop : 0;
    var cuerpo = h('div.lista-cuerpo.hilos-col');
    var nueva = h('button.btn.chico', { type: 'button', title: 'Empezar un tema nuevo con ' + sec.nombre, onclick: function () {
      if (hiloLado) cerrarHilo();
      if (actual !== sec.id) App.Nav.ir('#/hablar');
      setTimeout(function () { nueva(sec.id); }, 0);
    } }, App.icono('mas'), 'Nueva charla');
    var canal = h('button.hilo-fila.hilo-canal' + (hiloLado ? '' : '.abierto'), { type: 'button', 'aria-label': 'Volver al canal con ' + sec.nombre,
      onclick: function () { if (hiloLado) cerrarHilo(); if (actual !== sec.id) App.Nav.ir('#/hablar'); } },
      App.retratoImg(sec, 'retrato', 64),
      h('span.hilo-fila-txt', h('span.hilo-fila-cab', h('span.hilo-fila-nom', 'Canal con ' + sec.nombre)),
        h('span.hilo-fila-tit', 'El tema de ahora y lo que ella te trae')));
    App.add(cuerpo, h('div.hilo-item', canal));
    pintarListaHilos(sec, cuerpo, true);
    App.add(App.vaciar(col), App.cabPanel({ titulo: 'Hablar', acciones: [nueva], clase: 'lista-cab-panel', sinVolver: true }), cuerpo);
    cuerpo.scrollTop = arriba;
  }
  var columnaPend = false;
  function refrescarColumnaHilos() {
    if (columnaPend) return;
    columnaPend = true;
    requestAnimationFrame(function () {
      columnaPend = false;
      var col = App.dom && App.dom.lista;
      if (col && col.querySelector('.hilos-col') && hilosEnColumna()) pintarHilosLista(col);
    });
  }
  /* «Canal · Hilos», junto al título de Hablar. El número: los hilos con algo nuevo */
  function pestanasHilos() {
    var c = hilosNuevos(), n = c.esperan + c.nuevos;
    function tab(v, contenido) {
      return h('button.hablar-tab' + (hilosVista === v ? '.sel' : ''), { type: 'button', 'aria-pressed': String(hilosVista === v),
        onclick: function () {
          if (hilosVista === v) return;
          hilosVista = v; hilosListaN = HILOS_LISTA; pintar();
          var id = actual;   // la lista al día: cuántos mensajes tiene cada uno y cuál se movió último
          if (v === 'hilos' && App.Nav.cargarCharlas) App.Nav.cargarCharlas().then(function () { if (actual === id && hilosVista === 'hilos') repintar(id); });
        } }, contenido);
    }
    return h('div.hablar-tabs', { role: 'group', 'aria-label': 'Ver el canal o la lista de hilos' },
      tab('canal', 'Canal'), tab('hilos', ['Hilos', h('span.hablar-tab-n' + (n ? '' : '.oculto') + (c.esperan ? '.rojo' : ''), String(n))]));
  }
  /* llegó o se leyó una respuesta: el número de «Hilos» y, si cambió qué hilos tienen algo nuevo, los plegados del canal */
  var firmaNuevos = '';
  function alCambiarNuevos() {
    var a = App.agente(actual);
    if (!a || !enHablar(a) || !hilosPrendido()) return;
    var c = hilosNuevos(), n = c.esperan + c.nuevos, el = App.dom.derecho.querySelector('.hablar-tab-n');
    if (el) { el.textContent = String(n); el.classList.toggle('oculto', !n); el.classList.toggle('rojo', !!c.esperan); }
    var todas = App.Nav.todasLasSesiones ? App.Nav.todasLasSesiones() : null;
    var f = (todas || []).filter(function (s) { return hiloSinLeer(s) || esperaDe(s); })
      .map(function (s) { var e = esperaDe(s); return s.session + (e ? ':' + e.cosas.length : ''); }).join(',');
    if (f === firmaNuevos) return;
    firmaNuevos = f;
    /* la lista de charlas se trae de nuevo (cuántos mensajes y cuándo) y se repinta, salvo con ella contestando acá */
    var listo = function () { if (actual === a.id && (!corriendoAca(a.id) || hilosVista === 'hilos')) repintar(a.id); };
    if (App.Nav.cargarCharlas) App.Nav.cargarCharlas().then(listo, listo); else listo();
  }
  function abrirHiloLado(agente, sid, volver) {
    if (!App.agente(agente) || !sid) return;
    var sec = App.secretaria && App.secretaria();
    /* el tema de ahora no es un hilo aparte: es el canal */
    if (!canalPrendido() && sec && agente === sec.id && sid === sesiones[agente]) { if (hiloLado) cerrarHilo(); if (hilosVista !== 'canal') { hilosVista = 'canal'; pintar(); } return; }
    hiloLado = { agente: agente, sid: sid, msgs: null, esperando: false, error: '', desde: lado === 'buscar' ? 'buscar' : '', volver: volver || null };
    /* la charla que empezó contestándole a una entrega lleva la entrega arriba, venga de donde venga (el aviso, la lupa) */
    var ses = ((App.Nav.todasLasSesiones ? App.Nav.todasLasSesiones() : null) || []).filter(function (x) { return x.session === sid; })[0];
    if (ses && entregaDe(ses)) hiloLado.entrega = { id: entregaDe(ses), agente: agente };
    verLado('hilo');
    marcarFilaAbierta();
    traerHilo();
  }
  /* una entrega, abierta al costado como un hilo más: arriba «Lo que entregó» y, debajo, la charla que empezaste
     contestándole (una charla nueva con quien la hizo, atada a la entrega: `entrega` en /api/chat). La corrida de la
     tarea que la armó no es un hilo: queda en «Ver completo» (Hecho). Lienzo «Una sola puerta», 3 */
  var atadas = {};   // sid -> entrega: la charla que acabás de empezar contestándole, hasta que la lista la traiga atada
  function entregaDe(s) { return s.entrega || atadas[s.session] || 0; }
  function charlaDeEntrega(id) {
    var todas = (App.Nav.todasLasSesiones ? App.Nav.todasLasSesiones() : null) || [];
    var l = todas.filter(function (s) { return entregaDe(s) === id; }).sort(function (x, y) { return (y.ts || 0) - (x.ts || 0); });
    if (l[0]) return l[0];
    var k = Object.keys(canalLocal).filter(function (sid) { return canalLocal[sid].entrega === id; })[0];
    return k ? canalLocal[k] : null;
  }
  function abrirEntregaLado(e) {
    if (!e || !App.agente(e.agente)) { if (e) App.Nav.ir('#/hecho/' + e.id); return; }
    var c = charlaDeEntrega(e.id);
    hiloLado = { agente: e.agente, sid: c ? c.session : null, entrega: e, msgs: c ? null : [], esperando: false, error: '', desde: lado === 'buscar' ? 'buscar' : '' };
    verLado('hilo');
    marcarFilaAbierta();
    traerHilo();
  }
  function marcarFilaAbierta() {
    Array.prototype.forEach.call(document.querySelectorAll('.derecho .hilo-fila[data-sid], .hilos-col .hilo-fila[data-sid], .derecho .canal-msg[data-sid]'), function (el) {
      el.classList.toggle('abierto', !!(hiloLado && hiloLado.sid === el.getAttribute('data-sid')));
    });
    Array.prototype.forEach.call(document.querySelectorAll('.derecho .canal-msg[data-entrega]'), function (el) {
      el.classList.toggle('abierto', !!(hiloLado && hiloLado.entrega && String(hiloLado.entrega.id) === el.getAttribute('data-entrega')));
    });
    var canal = document.querySelector('.hilos-col .hilo-canal'); if (canal) canal.classList.toggle('abierto', !hiloLado);
  }
  function cerrarHilo() {
    var desde = hiloLado && hiloLado.desde, vuelta = hiloLado && hiloLado.volver;
    if (vuelta) {
      /* abierto desde otra sección (Pendiente): cerrarlo vuelve allá */
      hiloLado = null; hiloDom = null;
      if (esCompu()) verLado('detalles'); else cerrarLadoMovil(true);
      vuelta.accion();
      return;
    }
    hiloLado = null; hiloDom = null;
    if (esCompu()) verLado(desde || 'detalles');   // abierto desde la búsqueda: vuelve a ella
    else if (history.state && history.state.lado) history.back();   // vuelve el popstate, que cierra la columna
    else cerrarLadoMovil();
    marcarFilaAbierta();
  }
  function traerHilo() {
    var y = hiloLado; if (!y) return;
    if (y.entrega && !y.detalle) {
      api.get('/api/entregas/' + y.entrega.id).then(function (r) {
        if (hiloLado !== y) return;
        y.detalle = r.entrega || y.entrega;
        if (r.entrega) y.entrega = Object.assign({}, y.entrega, r.entrega);
        pintarHilo();
      }).catch(function () {
        if (hiloLado !== y) return;
        /* ya no está (la borraron): queda la charla sola */
        if (y.entrega.creada) y.detalle = y.entrega; else y.entrega = null;
        pintarHilo();
      });
    }
    if (!y.sid) { pintarHilo(); return; }
    api.get('/api/historial', { agent: y.agente, session: y.sid }).then(function (r) {
      if (hiloLado !== y) return;
      var ms = msgsDe(r);
      /* mientras contesta, lo que mandaste puede no estar guardado todavía: queda lo de acá */
      if (!y.esperando || ms.length >= (y.msgs || []).length) y.msgs = ms;
      y.error = '';
      pintarHilo();
      if (App.Avisos && App.Avisos.vistoCharla) App.Avisos.vistoCharla(y.agente, y.sid);
    }).catch(function (e) { if (hiloLado === y) { y.error = e.message || 'No pude traer el hilo.'; pintarHilo(); } });
  }
  function pintarHilo() {
    var y = hiloLado, d = hiloDom;
    if (!y || !d || !d.lista.isConnected) return;
    var ag = App.agente(y.agente); if (!ag) return;
    App.vaciar(d.lista);
    if (y.entrega) d.lista.appendChild(tarjetaEntregaHilo(y, ag));
    /* abierto antes de que llegara la lista de charlas (desde Pendiente, un hilo recién empezado): el título, ahora */
    if (d.sinTitulo && d.cab) {
      var ses = ((App.Nav.todasLasSesiones ? App.Nav.todasLasSesiones() : null) || []).filter(function (x) { return x.session === y.sid; })[0];
      var t = y.entrega && y.entrega.titulo ? y.entrega.titulo : ses ? tituloHilo(ses) : y.msgs && y.msgs[0] ? textoPlano(y.msgs[0].t, 70) : '';
      if (t) { d.cab.textContent = t; d.cab.title = t; d.sinTitulo = false; }
    }
    if (y.error && !y.msgs) { d.lista.appendChild(h('div.ayuda', y.error)); return; }
    if (!y.msgs) { d.lista.appendChild(App.cargando('Trayendo el hilo…')); return; }
    if (y.entrega && !y.msgs.length && !y.esperando) d.lista.appendChild(h('div.ayuda.hilo-entrega-ayuda', 'Contestale abajo: empieza una charla con ' + ag.nombre + ' sobre esto.'));
    var antes = null;
    y.msgs.forEach(function (m) {
      if (m.r === 'u') d.lista.appendChild(burbujaTuya(m));
      else {
        if (antes !== 'a') d.lista.appendChild(quienHabla(ag));
        d.lista.appendChild(App.htmlSeguro(h('div.msg.a' + (m.e ? '.e' : '')), App.markdown(m.t)));
      }
      antes = m.r === 'u' ? 'u' : 'a';
    });
    if (y.esperando) d.lista.appendChild(h('div.ayuda.mirando-corrida', h('span.giro'), ag.nombre + ' está respondiendo…'));
    d.cuerpo.scrollTop = d.cuerpo.scrollHeight;
  }
  /* la lupa de Hablar: busca en todos los hilos de la oficina (con quien sea), por su título, cómo empezó y lo último; tocar
     uno lo abre al costado, como desde el canal (en el celu, Atrás vuelve a la búsqueda) */
  var buscarQ = '';   // lo que buscás en los hilos: queda al volver de uno
  function columnaBuscarHilos() {
    var caja = h('aside.relacionado.hilo-lado.buscar-hilos');
    var cerrar = function () { if (esCompu()) verLado('detalles'); else if (history.state && history.state.lado) history.back(); else cerrarLadoMovil(); };
    var inp = h('input.campo', { placeholder: 'Buscar en los hilos', value: buscarQ, 'aria-label': 'Buscar en los hilos', type: 'search' });
    var lista = h('div.der-cuerpo.lat-todas');
    function llenar() {
      App.vaciar(lista);
      var todas = todosLosHilos(actual);
      if (!todas) { lista.appendChild(App.cargando('Trayendo los hilos…')); return; }
      var q = buscarQ.trim().toLowerCase();
      var ss = todas.filter(function (x) {
        var ag = App.agente(x.agente);
        return !q || [tituloHilo(x), x.abre || '', x.ultimo || '', ag ? ag.nombre : ''].join(' ').toLowerCase().indexOf(q) >= 0;
      });
      ss.slice(0, 80).forEach(function (x) { var f = filaHilo(x, null, true); if (f) lista.appendChild(f); });
      if (!ss.length) lista.appendChild(h('p.ayuda.lat-ayuda', q ? 'Nada con «' + buscarQ.trim() + '».' : 'Todavía no hay hilos.'));
    }
    inp.addEventListener('input', function () { buscarQ = inp.value; llenar(); });
    App.add(caja, cabLado({ titulo: 'Buscar', sub: 'En todos los hilos',
      acciones: esCompu() ? [h('button.btn.fantasma.icono.hilo-cerrar', { type: 'button', title: 'Cerrar la búsqueda', 'aria-label': 'Cerrar la búsqueda', onclick: cerrar }, App.icono('cerrar'))] : null,
      volver: esCompu() ? null : { texto: 'Hablar', accion: cerrar, titulo: 'Volver a Hablar' } }),
      h('div.lista-buscar', App.icono('buscar'), inp), lista);
    llenar();
    if (esCompu()) setTimeout(function () { inp.focus(); }, 0);
    return caja;
  }
  /* arriba del hilo de una entrega: quién, «Lo que entregó» (el texto entero cuando llega), sus archivos, «Listo» y
     «Ver completo» (Hecho, con la vista previa y lo demás) */
  function tarjetaEntregaHilo(y, ag) {
    var e = y.entrega, d = y.detalle, arch = (e.archivos || []).length, ts = e.creada ? new Date(e.creada).getTime() / 1000 : 0;
    if (!e.creada) return h('div.hilo-entrega', App.cargando('Trayendo lo que entregó…'));
    var cuerpo = d && d.texto ? App.htmlSeguro(h('div.msg.a.hilo-entrega-txt'), App.markdown(d.texto))
      : h('div.msg.a.hilo-entrega-txt', d ? textoPlano(e.resumen || e.adelanto || '', 600) : App.cargando('Trayendo lo que entregó…'));
    var listo = e.estado === 'sin_revisar' ? h('button.chip', { type: 'button', onclick: function (ev) {
      ev.currentTarget.disabled = true;
      api.post('/api/entregas/' + e.id + '/revisada', {}).then(function () {
        e.estado = 'revisada'; if (App.Actividad) App.Actividad.ya(); pintarHilo(); repintar(actual);
      }).catch(App.fallo);
    } }, 'Listo') : h('span.buen-dia-nota', 'Ya lo viste');
    return h('div.hilo-entrega',
      h('div.msg-quien', App.retratoImg(ag, 'retrato', 48), h('span', ag.nombre), h('span.msg-quien-hora', cuandoTema(ts))),
      h('div.hilo-entrega-tit', 'Lo que entregó'),
      cuerpo,
      arch ? h('div.hilo-entrega-arch', App.icono('carpeta'), arch === 1 ? '1 archivo' : arch + ' archivos') : null,
      h('div.buen-dia-chips', listo,
        h('button.enlace', { type: 'button', onclick: function () { App.Nav.irVolviendo('#/hecho/' + e.id, 'Hablar', '#/hablar'); } }, 'Ver completo ›')));
  }
  /* la columna del hilo: arriba de qué se trata y con quién; los mensajes; abajo, el campo para contestarle */
  function columnaHilo() {
    var caja = h('aside.relacionado.hilo-lado'), y = hiloLado, ag = y && App.agente(y.agente);
    if (!ag) { hiloDom = null; return caja; }
    var s = (App.Nav.todasLasSesiones ? App.Nav.todasLasSesiones() || [] : []).filter(function (x) { return x.session === y.sid; })[0];
    var sec = App.secretaria && App.secretaria(), esSec = !!(sec && sec.id === ag.id);
    var sub = (y.entrega ? 'Entrega · de ' : 'Hilo · con ') + ag.nombre + (!esSec && ag.rol ? ', ' + ag.rol : '');
    var mas = function () {
      if (y.entrega) return [{ texto: 'Ver completo en Hecho', icono: 'charla', nota: 'con la vista previa y sus versiones', accion: function () { App.Nav.irVolviendo('#/hecho/' + y.entrega.id, 'Hablar', '#/hablar'); } }];
      return [esSec && !canalPrendido()
        ? { texto: 'Seguir este tema en el canal', icono: 'atras', nota: 'pasa a ser el tema de ahora', accion: function () {
          var sid = y.sid; sinPreguntar[sid] = true; cerrarHilo(); App.Agente.abrirSesion(ag.id, sid);
        } }
        : { texto: 'Abrir la charla completa', icono: 'charla', nota: 'con sus tarjetas y permisos', accion: function () {
          var sid = y.sid, tit = s ? tituloHilo(s) : ''; cerrarHilo(); App.Agente.abrirHilo(ag.id, sid, { titulo: tit });
        } }];
    };
    var tit = y.entrega && y.entrega.titulo ? y.entrega.titulo : s ? tituloHilo(s) : y.entrega ? 'Entrega' : 'Hilo';
    App.add(caja, cabLado({ titulo: tit, sub: sub, icono: ag, cerrar: cerrarHilo, mas: mas,
      acciones: esCompu() ? [h('button.btn.fantasma.icono.hilo-cerrar', { type: 'button', title: 'Cerrar el hilo', 'aria-label': 'Cerrar el hilo', onclick: cerrarHilo }, App.icono('cerrar'))] : null,
      volver: y.volver ? { texto: y.volver.texto, accion: cerrarHilo, titulo: y.volver.titulo }
        : y.desde === 'buscar' ? { texto: 'Buscar', accion: cerrarHilo, titulo: 'Volver a la búsqueda' }
        : esCompu() ? null : { texto: 'Hablar', accion: cerrarHilo, titulo: 'Volver a Hablar' } }));
    var lista = h('div.chat.hilo-chat'), cuerpo = h('div.der-cuerpo.hilo-cuerpo', lista);
    var txt = h('textarea.campo', { rows: 1, placeholder: (y.entrega && !y.sid ? 'Contestale a ' : 'Responderle a ') + ag.nombre + '…', maxlength: esSec ? 60000 : 20000, 'aria-label': 'Responderle a ' + ag.nombre });
    var enviar = h('button.btn.primario.icono.redactar-accion', { type: 'button', title: 'Enviar', 'aria-label': 'Enviar',
      onmousedown: function (e) { e.preventDefault(); }, onclick: function () { mandarAlHilo(); } }, App.icono('flechaArriba'));
    function ajustarAlto() { txt.style.height = 'auto'; txt.style.height = Math.min(160, txt.scrollHeight + 2) + 'px'; }
    txt.addEventListener('input', function () { if (hiloLado === y) y.borrador = txt.value; ajustarAlto(); });
    if (y.borrador) { txt.value = y.borrador; setTimeout(ajustarAlto, 0); }
    txt.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !App.tactil()) { e.preventDefault(); mandarAlHilo(); } });
    function mandarAlHilo() {
      var t = txt.value.trim(), z = hiloLado;
      if (!t || !z) return;
      txt.value = ''; z.borrador = ''; ajustarAlto();
      (z.msgs = z.msgs || []).push({ r: 'u', t: t });
      z.esperando = true;
      var op = null;
      if (!z.sid) {
        /* la primera respuesta a una entrega: una charla nueva con quien la hizo, atada a ella */
        var ahora = Date.now() / 1000;
        z.sid = App.uuid();
        canalLocal[z.sid] = { session: z.sid, agente: z.agente, inicio: ahora, ts: ahora, abre: t, abreDe: 'u', de: 'u', n: 1,
          titulo: 'Sobre «' + (z.entrega.titulo || 'la entrega') + '»', entrega: z.entrega.id };
        op = { entrega: z.entrega.id };
        atadas[z.sid] = z.entrega.id;
      }
      tocada[z.sid] = Date.now() / 1000;
      mandar(z.agente, t, function () {
        z.esperando = false;
        if (hiloLado === z) traerHilo();
        if (App.Nav.cargarCharlas) App.Nav.cargarCharlas().then(function () { var a = App.agente(actual); if (a && enHablar(a)) repintar(a.id); });
      }, z.sid, op);
      pintarHilo();
      if (op) { var a0 = App.agente(actual); if (a0 && enHablar(a0)) repintar(a0.id); }
    }
    var pie = h('div.der-pie.pie-chat.hilo-pie', h('div.redactar.pildora.redactar-hablar',
      h('div.redactar-caja', txt, h('div.redactar-barra', h('span.redactar-hueco'), enviar))));
    App.add(caja, cuerpo, pie);
    hiloDom = { lista: lista, cuerpo: cuerpo, cab: caja.querySelector('.cab-tit'), sinTitulo: !(y.entrega && y.entrega.titulo) && !s };
    setTimeout(pintarHilo, 0);
    if (esCompu()) setTimeout(function () { if (txt.isConnected) txt.focus(); }, 0);
    return caja;
  }
  /* ---------- «Hablar como canal» (Ajustes › Secretaría; lienzo «Hablar como canal») ----------
     Hablar es un canal de toda la oficina, como un grupo de Slack: cada charla (con la secretaría o con cualquiera del
     equipo) es UN mensaje del canal, puesto en el momento en que empezó y con su primer mensaje; la conversación cuelga
     debajo como hilo («3 respuestas · última 9:15»). Rojo: algo te espera, con sus botones ahí mismo. Azul: te respondió y
     no lo viste. Tocarlo abre el hilo al costado (compu) o encima (celular), con su campo para contestar. Escribir en el
     canal arranca un hilo nuevo: sin @ con la secretaría, con «@Nombre» con esa persona; la respuesta asoma debajo en
     dos renglones. Nada se migra: son las mismas charlas de siempre, y apagarlo deja Hablar como estaba. */
  /* Hablar es siempre el canal (con secretaría): los interruptores viejos («Hablar en hilos», entregas, buen día y tanda en
     Hablar) se fueron, para que Hablar se vea igual en la compu, el celu y la app de Android (lienzo, «Una sola puerta») */
  function canalPrendido() { return !!(App.secretaria && App.secretaria()); }
  var CANAL_N = 60, canalN = CANAL_N;
  var canalLocal = {};   // sid -> la charla que mandaste desde el canal, hasta que llega con la lista de charlas
  var canalDom = null;   // {cuerpo, lista, pildora}
  var CANAL_VISTO = 'hq-canal-entendido';
  function inicioDe(s) { return s.inicio || s.ts || 0; }
  function textoPlano(t, max) {
    var sp = App.Adjuntos && App.Adjuntos.separar ? App.Adjuntos.separar(t || '').texto : (t || '');
    var vz = App.Grabadora ? App.Grabadora.partir(sp) : { texto: sp };
    var x = String(vz.texto || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#*_>`]/g, '').replace(/\s+/g, ' ').trim();
    return x.length > max ? x.slice(0, max - 1).trim() + '…' : x;
  }
  /* las charlas del canal: todas las de la oficina con alguien que sigue estando, más las que acabás de mandar, por
     cuándo empezaron (la más nueva abajo) */
  function charlasCanal(id) {
    var todas = todosLosHilos(id);
    if (!todas) return null;
    var hay = {};
    todas.forEach(function (s) { hay[s.session] = true; });
    Object.keys(canalLocal).forEach(function (sid) { if (hay[sid]) delete canalLocal[sid]; });
    return todas.concat(Object.keys(canalLocal).map(function (k) { return canalLocal[k]; }).filter(function (s) { return App.agente(s.agente); }))
      .sort(function (x, y) { return inicioDe(x) - inicioDe(y); });
  }
  function diaCanal(ts) {
    var d = new Date(ts * 1000), hoy = new Date();
    var dias = Math.round((new Date(hoy.toDateString()) - new Date(d.toDateString())) / 86400000);
    if (dias <= 0) return 'Hoy';
    if (dias === 1) return 'Ayer';
    var t = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function horaCanal(ts) { return ts ? new Date(ts * 1000).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''; }
  function caraVos() { return h('span.canal-vos', { 'aria-hidden': 'true' }, 'Vos'); }
  function trabajandoEn(s) { return !!(enCurso[s.agente] && corriendo[s.agente] === s.session); }
  /* un mensaje del canal: quién lo empezó, cuándo, el primer mensaje y, debajo, el hilo */
  function msgCanal(s, sec) {
    var ag = App.agente(s.agente); if (!ag) return null;
    var vos = s.abreDe ? s.abreDe === 'u' : s.de === 'u' && (s.n || 1) <= 1;
    var espera = esperaDe(s), nuevo = !espera && hiloSinLeer(s), corre = trabajandoEn(s);
    var resp = Math.max(0, (s.n || 1) - 1), abierto = !!(hiloLado && hiloLado.sid === s.session);
    var abrir = function () { abrirHiloLado(s.agente, s.session); };
    var texto = textoPlano(s.abre || s.titulo || s.ultimo, 600) || (vos ? 'Charla con archivos' : '…');
    var aOtro = vos && sec && ag.id !== sec.id;
    var cab = h('div.canal-cab', h('b', vos ? 'Vos' : ag.nombre), !vos && ag.rol && (!sec || ag.id !== sec.id) ? h('span.canal-rol', ag.rol) : null,
      h('span.canal-hora', horaCanal(inicioDe(s))));
    var cuerpoM = h('button.canal-txt', { type: 'button', title: 'Abrir el hilo', onclick: abrir }, aOtro ? h('span.canal-arroba', '@' + ag.nombre + ' ') : null, texto);
    /* lo último que dijo quien contesta, en dos renglones, así una pregunta corta no obliga a abrir el hilo */
    var asoma = vos && resp && s.de === 'a' && s.ultimo && !espera
      ? h('button.canal-asoma', { type: 'button', onclick: abrir, title: 'Abrir el hilo' }, App.retratoImg(ag, 'retrato', 40),
        h('span.canal-asoma-txt', h('b', ag.nombre + ' '), textoPlano(s.ultimo, 400)))
      : null;
    var ult = s.ts && resp ? ' · última ' + cuandoTema(s.ts).replace(/^Hoy /, '').replace(/^Ayer/, 'ayer') : '';
    var linea = corre ? h('span.canal-rs.trabaja', h('span.giro'), ag.nombre + ' está trabajando…')
      : espera ? h('span.canal-rs.rojo', h('i'), 'Te espera desde ' + desdeCorto(desdeEspera(s)).replace(/^las /, ''), resp ? h('small', ' · ' + resp + (resp === 1 ? ' respuesta' : ' respuestas')) : null)
      : nuevo ? h('span.canal-rs.azul', h('i'), 'Respuesta nueva', h('small', ' · ' + cuandoTema(desdeSinLeer(s))))
      : resp ? h('span.canal-rs', (resp === 1 ? '1 respuesta' : resp + ' respuestas'), h('small', ult))
      : h('span.canal-rs.gris', 'Contestar en el hilo');
    return h('div.canal-msg' + (espera ? '.espera' : '') + (nuevo ? '.sin-leer' : '') + (abierto ? '.abierto' : ''), { 'data-sid': s.session },
      vos ? caraVos() : App.retratoImg(ag, 'retrato canal-cara', 64),
      h('div.canal-col', cab, cuerpoM, asoma,
        espera ? bloqueEspera(s, espera) : null,
        h('button.canal-hilo', { type: 'button', onclick: abrir, 'aria-label': 'Abrir el hilo con ' + ag.nombre }, linea)));
  }
  /* lo que termina cada agente (una tarea, un reporte, un flujo) es un mensaje suyo en el canal, con de dónde salió al
     lado del nombre: no se mete en la charla de nadie. Las entregas de una charla ya se ven en su hilo, y el buen día
     tiene su propio mensaje (entregasHablar los deja afuera) */
  var ORIGEN_ENTREGA = { tarea: 'tarea', secretaria: 'reporte', flujo: 'flujo', reunion: 'reunión', encargo: 'encargo', propuesta: 'propuesta' };
  function msgEntrega(e, sec) {
    var ag = App.agente(e.agente); if (!ag) return null;
    var abierta = e.estado === 'sin_revisar', arch = (e.archivos || []).length;
    var princ = textoPlano(e.resumen || e.adelanto || '', 220);
    var abrir = function () { abrirEntregaLado(e); };
    var c = charlaDeEntrega(e.id), resp = c ? Math.max(1, c.n || 1) : 0, abierto = !!(hiloLado && hiloLado.entrega && hiloLado.entrega.id === e.id);
    var espera = c && esperaDe(c), nuevoC = c && !espera && hiloSinLeer(c);
    var listo = function (ev) {
      ev.currentTarget.disabled = true;
      api.post('/api/entregas/' + e.id + '/revisada', {}).then(function () {
        e.estado = 'revisada'; if (App.Actividad) App.Actividad.ya(); repintar(actual);
      }).catch(function (err) { App.fallo(err); repintar(actual); });
    };
    var origen = ORIGEN_ENTREGA[e.origen] || '';
    var linea = espera ? h('span.canal-rs.rojo', h('i'), 'Te espera', h('small', ' · ' + (resp === 1 ? '1 respuesta' : resp + ' respuestas')))
      : nuevoC ? h('span.canal-rs.azul', h('i'), 'Te respondió', h('small', ' · ' + (resp === 1 ? '1 respuesta' : resp + ' respuestas')))
      : c ? h('span.canal-rs', h('b', resp === 1 ? '1 respuesta' : resp + ' respuestas'), h('small', ' · última ' + horaCanal(c.ts)))
      : abierta ? h('span.canal-rs.azul', h('i'), 'Nuevo', h('small', ' · tocá para abrirlo')) : h('span.canal-rs.gris', 'Ya lo viste');
    return h('div.canal-msg.canal-entrega' + (abierta || nuevoC ? '.sin-leer' : '') + (espera ? '.espera' : '') + (abierto ? '.abierto' : ''), { 'data-entrega': e.id },
      App.retratoImg(ag, 'retrato canal-cara', 64),
      h('div.canal-col',
        h('div.canal-cab', h('b', ag.nombre), origen ? h('span.canal-rol', origen + ' «' + (e.titulo || '') + '»') : (ag.rol && ag.id !== sec.id ? h('span.canal-rol', ag.rol) : null),
          h('span.canal-hora', horaCanal(new Date(e.creada).getTime() / 1000))),
        h('button.entrega-tarjeta', { type: 'button', onclick: abrir, title: 'Abrir «' + (e.titulo || 'la entrega') + '»' },
          h('span.entrega-tarjeta-ico', App.icono(arch ? 'carpeta' : 'bandeja')),
          h('span.entrega-tarjeta-txt', h('b', e.titulo || 'Entrega'), princ ? h('span', princ) : null,
            arch ? h('small', arch === 1 ? '1 archivo' : arch + ' archivos') : null)),
        abierta ? h('div.canal-acciones', h('button.chip', { type: 'button', onclick: listo }, 'Listo')) : null,
        h('button.canal-hilo', { type: 'button', onclick: abrir }, linea)));
  }
  /* el buen día de hoy: un mensaje de la secretaría con sus botones («Arrancar con esto» abre un hilo nuevo con ella) */
  function msgBuenDia(sec, e) {
    var c = bloqueBuenDia(sec, e, function (t) { nuevoHiloCanal(sec.id, t); return true; });
    var hijos = Array.prototype.slice.call(c.children), cuerpo = hijos[2], pieB = hijos[3];
    if (cuerpo) { cuerpo.classList.remove('msg'); cuerpo.classList.remove('a'); cuerpo.classList.add('canal-buen-dia'); }
    return h('div.canal-msg' + (e.estado === 'sin_revisar' ? '.sin-leer' : ''), App.retratoImg(sec, 'retrato canal-cara', 64),
      h('div.canal-col', h('div.canal-cab', h('b', sec.nombre), h('span.canal-hora', horaCanal(new Date(e.creada).getTime() / 1000))), cuerpo, pieB));
  }
  /* todo lo del canal, por cuándo pasó: las charlas (por cuándo empezaron), las entregas y el buen día */
  function cosasCanal(a, todas) {
    var es = entregasHablar(a.id), vistas = {};
    es.forEach(function (e) { vistas[e.id] = true; });
    var out = todas.filter(function (s) { return !(entregaDe(s) && vistas[entregaDe(s)]); }).map(function (s) { return { t: inicioDe(s), s: s }; });
    es.forEach(function (e) { out.push({ t: new Date(e.creada).getTime() / 1000, e: e }); });
    var bd = buenDiaDeHoy(a.id); if (bd) out.push({ t: new Date(bd.creada).getTime() / 1000, bd: bd });
    return out.sort(function (x, y) { return x.t - y.t; });
  }
  /* la primera vez: la secretaría explica el cambio, con «Entendido» */
  function bienvenidaCanal(sec) {
    try { if (localStorage.getItem(CANAL_VISTO) === '1') return null; } catch (e) { return null; }
    var caja = h('div.canal-msg.canal-intro', App.retratoImg(sec, 'retrato canal-cara', 64),
      h('div.canal-col', h('div.canal-cab', h('b', sec.nombre), h('span.canal-hora', 'Ahora')),
        h('div.canal-tarjeta', h('b', 'Hablar ahora es un canal, como un grupo'),
          h('p', 'Lo que te escribe cualquiera del equipo aparece acá, en orden. Cada cosa tiene su hilo abajo: tocalo para seguir esa charla.'),
          h('p', 'Escribí sin @ y te contesto yo; con @ le hablás a otro. Tus charlas de antes están arriba, cada una por su primer mensaje.'),
          h('div.buen-dia-chips',
            h('button.chip', { type: 'button', onclick: function () { try { localStorage.setItem(CANAL_VISTO, '1'); } catch (e) {} caja.remove(); } }, 'Entendido')))));
    return caja;
  }
  function itemsCanal(a) {
    var c = hablarCtl && hablarCtl.id === a.id && hablarCtl.redactar.isConnected ? hablarCtl : null;
    return [
      { texto: 'Buscar en los hilos', icono: 'buscar', accion: function () { verLado('buscar'); } },
      { texto: 'Ajustes de Hablar', icono: 'deslizadores', nota: 'Ajustes › Secretaría', accion: function () { if (App.Ajustes) App.Ajustes.abrir('secretaria'); } },
      c ? { texto: 'Modelo y esfuerzo', icono: 'deslizadores', accion: function () { c.selector.abrirEn(c.redactar); } } : null
    ].filter(Boolean);
  }
  function genteCanal(sec) {
    var ag = ((App.E.oficina && App.E.oficina.agentes) || []).filter(function (x) { return x.id !== sec.id; }).map(function (x) { return x.nombre; });
    var todos = [sec.nombre].concat(ag);
    return todos.length > 4 ? todos.slice(0, 3).join(', ') + ' y ' + (todos.length - 3) + ' más, y vos' : todos.join(', ') + ' y vos';
  }
  /* ---------- Equipo › una persona: sus hilos ---------- */
  function hilosDePersona(id) {
    var todas = todosLosHilos(id);
    if (!todas) return null;
    var hay = {};
    var mias = todas.filter(function (s) { hay[s.session] = true; return s.agente === id; });
    Object.keys(canalLocal).forEach(function (sid) { if (!hay[sid] && canalLocal[sid].agente === id) mias.unshift(canalLocal[sid]); });
    return mias;
  }
  /* escribirle a alguien desde su lista: un hilo nuevo, que se abre al costado mientras contesta */
  function empezarHilo(agId, texto) {
    var sid = App.uuid(), ahora = Date.now() / 1000;
    canalLocal[sid] = { session: sid, agente: agId, inicio: ahora, ts: ahora, abre: texto, abreDe: 'u', de: 'u', n: 1, titulo: texto };
    tocada[sid] = ahora;
    hiloLado = { agente: agId, sid: sid, msgs: [{ r: 'u', t: texto }], esperando: true, error: '', desde: '' };
    verLado('hilo');
    mandar(agId, texto, function () {
      if (hiloLado && hiloLado.sid === sid) { hiloLado.esperando = false; traerHilo(); }
      var ya = function () { repintar(agId); };
      if (App.Nav.cargarCharlas) App.Nav.cargarCharlas().then(ya, ya); else ya();
    }, sid);
    repintar(agId);
    return sid;
  }
  function pintarPersona(a, cuerpo, pie, compu) {
    var der = App.dom.derecho;
    var foto = h('button.agente-foto-btn', { type: 'button', title: 'Detalles de ' + a.nombre, 'aria-label': 'Detalles de ' + a.nombre,
      onclick: function () { abrirDetalles(); } }, App.retratoImg(a, 'retrato', 120));
    var nueva = h('button.btn.chico.icono.nueva-charla-btn', { type: 'button', title: 'Un hilo nuevo con ' + a.nombre, 'aria-label': 'Un hilo nuevo con ' + a.nombre,
      onclick: function () { if (hiloLado) cerrarHilo(); txt.focus(); } }, App.icono('mas'));
    var cab = App.cabPanel({ clase: 'agente-cab.persona-cab', icono: foto, titulo: a.nombre, sub: compu ? subAgente(a) : (a.rol || ''),
      acciones: [compu ? nueva : null, botonDetalles(a, compu)] });
    var lista = h('div.persona-hilos');
    cuerpo.classList.add('persona-cuerpo');
    cuerpo.appendChild(lista);
    function render() {
      if (!lista.isConnected && lista.parentNode) return;
      App.vaciar(lista);
      var mias = hilosDePersona(a.id);
      if (!mias) { lista.appendChild(App.cargando('Trayendo sus hilos…')); return; }
      if (!mias.length) { lista.appendChild(h('div.ayuda.hilos-vacio', 'Todavía no charlaron. Escribile abajo y empieza el primer hilo.')); return; }
      var esperan = mias.filter(esperaDe), nuevos = mias.filter(function (x) { return !esperaDe(x) && hiloSinLeer(x); });
      var resto = mias.filter(function (x) { return !esperaDe(x) && !hiloSinLeer(x); });
      var fila = function (x) { var f = filaHilo(x, null, true); if (f) lista.appendChild(f); };
      if (esperan.length) { lista.appendChild(h('div.hilos-cab.rojo', 'Te esperan · ' + esperan.length)); esperan.forEach(fila); }
      if (nuevos.length) { lista.appendChild(h('div.hilos-cab.azul', 'Sin leer · ' + nuevos.length)); nuevos.forEach(fila); }
      if (resto.length) {
        if (esperan.length || nuevos.length) lista.appendChild(h('div.hilos-cab', 'El resto'));
        resto.slice(0, hilosListaN).forEach(fila);
        if (resto.length > hilosListaN) lista.appendChild(h('div.tema-mas', h('button.btn.chico.fantasma', { type: 'button', onclick: function () {
          hilosListaN += HILOS_LISTA; render();
        } }, 'Ver más')));
      }
    }
    repintarChat = { id: a.id, fn: render };
    var txt = h('textarea.campo', { rows: 1, maxlength: 20000, placeholder: 'Escribile a ' + a.nombre + (compu ? '… (empieza un hilo nuevo)' : '…'), 'aria-label': 'Escribirle a ' + a.nombre });
    var enviar = h('button.btn.primario.icono.redactar-accion', { type: 'button', title: 'Enviar', 'aria-label': 'Enviar',
      onmousedown: function (e) { e.preventDefault(); }, onclick: function () { mandarP(); } }, App.icono('flechaArriba'));
    function ajustarAlto() { txt.style.height = 'auto'; txt.style.height = Math.min(160, txt.scrollHeight + 2) + 'px'; }
    function mandarP() {
      var t = txt.value.trim(); if (!t) return;
      txt.value = ''; delete borradores['persona:' + a.id]; ajustarAlto();
      empezarHilo(a.id, t);
    }
    txt.addEventListener('input', function () { borradores['persona:' + a.id] = txt.value; ajustarAlto(); });
    if (borradores['persona:' + a.id]) { txt.value = borradores['persona:' + a.id]; setTimeout(ajustarAlto, 0); }
    txt.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !App.tactil()) { e.preventDefault(); mandarP(); } });
    pie.classList.add('pie-chat');
    pie.appendChild(h('div.redactar.pildora.redactar-hablar', h('div.redactar-caja', txt, h('div.redactar-barra', h('span.redactar-hueco'), enviar))));
    hilosVista = 'canal';
    der.classList.remove('hablar-hilos');
    App.add(App.vaciar(der), cab, cuerpo, pie);
    render();
    if (compu && App.Nav && App.Nav.enSeccion()) {
      der.setAttribute('data-charla-compu', '');
      if (conColumna()) { der.classList.add('con-relacionado'); ponerColumnas(a); } else der.classList.remove('con-relacionado');
      return;
    }
    der.classList.remove('con-relacionado');
    if (ladoMovil) ponerColumnas(a);
  }
  function pintarPanelCanal(a, cuerpo, pie, compu) {
    var der = App.dom.derecho;
    var lupa = h('button.btn.fantasma.icono.hablar-lupa', { type: 'button', title: 'Buscar en los hilos', 'aria-label': 'Buscar en los hilos',
      onclick: function () { verLado(lado === 'buscar' ? 'detalles' : 'buscar'); } }, App.icono('buscar'));
    var cab = App.cabPanel({ clase: 'agente-cab.hablar-cab.canal-cab', titulo: '# oficina', sub: genteCanal(a), sinVolver: true,
      acciones: [lupa], mas: function () { return itemsCanal(a); } });
    if (hiloPedido) {
      var hp = hiloPedido; hiloPedido = null;
      setTimeout(function () { if (actual === a.id && enHablar(a)) abrirHiloLado(hp.agente, hp.sid, hp.volver); }, 0);
    }
    hilosVista = 'canal';
    der.classList.add('hablar-hilos'); der.classList.add('hablar-canal');
    App.add(App.vaciar(der), cab, cuerpo, pie);
    if (compu && App.Nav && App.Nav.enSeccion()) {
      der.setAttribute('data-charla-compu', '');
      if (conColumna()) { der.classList.add('con-relacionado'); ponerColumnas(a); } else der.classList.remove('con-relacionado');
      pintarCanal(a, cuerpo, pie);
      return;
    }
    der.classList.remove('con-relacionado');
    pintarCanal(a, cuerpo, pie);
    if (ladoMovil) ponerColumnas(a);
  }
  function pintarCanal(a, cuerpo, pie) {
    cuerpo.classList.add('canal-cuerpo');
    var lista = h('div.canal'), pildora = h('button.canal-pildora.oculto', { type: 'button' });
    App.add(cuerpo, pildora, lista);
    canalDom = { cuerpo: cuerpo, lista: lista, pildora: pildora, id: a.id };
    var primera = true;
    function render() {
      if (!lista.isConnected && !primera) return;
      var abajo = primera || cuerpo.scrollHeight - cuerpo.scrollTop - cuerpo.clientHeight < 80, arriba = cuerpo.scrollTop;
      App.vaciar(lista);
      var charlas = charlasCanal(a.id);
      if (!charlas) { lista.appendChild(App.cargando('Trayendo el canal…')); return; }
      var todas = cosasCanal(a, charlas);
      if (todas.length > canalN) {
        lista.appendChild(h('div.tema-mas', h('button.btn.chico.fantasma', { type: 'button', onclick: function () { canalN += CANAL_N; render(); } },
          'Ver lo anterior · ' + (todas.length - canalN))));
      }
      var dia = '';
      todas.slice(-canalN).forEach(function (x) {
        var d = diaCanal(x.t);
        if (d !== dia) { dia = d; lista.appendChild(h('div.canal-dia', h('span', d))); }
        var el = x.s ? msgCanal(x.s, a) : x.e ? msgEntrega(x.e, a) : msgBuenDia(a, x.bd);
        if (el) lista.appendChild(el);
      });
      var bv = bienvenidaCanal(a);
      if (bv) { if (dia !== 'Hoy') lista.appendChild(h('div.canal-dia', h('span', 'Hoy'))); lista.appendChild(bv); }
      if (!todas.length && !bv) lista.appendChild(h('div.ayuda.canal-vacio', 'Todavía no hay nada en el canal. Escribí abajo: sin @ te contesta ' + a.nombre + '; con @ elegís a quién.'));
      if (abajo) cuerpo.scrollTop = cuerpo.scrollHeight; else cuerpo.scrollTop = arriba;
      primera = false;
      setTimeout(pildoraCanal, 0);
    }
    repintarChat = { id: a.id, fn: render };
    cuerpo.addEventListener('scroll', pildoraCanal, { passive: true });
    render();
    setTimeout(function () { if (cuerpo.isConnected) cuerpo.scrollTop = cuerpo.scrollHeight; }, 0);
    pie.classList.add('pie-chat');
    pie.appendChild(redactarCanal(a, render));
    refrescarEsperas();
  }
  /* «↑ 2 nuevos · 1 te espera»: lo rojo o azul que quedó arriba, fuera de la vista; tocándola, va al primero */
  function pildoraCanal() {
    var d = canalDom; if (!d || !d.cuerpo.isConnected) return;
    var tope = d.cuerpo.getBoundingClientRect().top, rojos = 0, azules = 0, primero = null;
    Array.prototype.forEach.call(d.lista.querySelectorAll('.canal-msg.espera, .canal-msg.sin-leer'), function (el) {
      if (el.getBoundingClientRect().bottom > tope + 8) return;
      if (!primero) primero = el;
      if (el.classList.contains('espera')) rojos++; else azules++;
    });
    var p = d.pildora;
    if (!primero) { p.classList.add('oculto'); return; }
    App.vaciar(p).appendChild(document.createTextNode('↑ ' + [azules ? (azules === 1 ? '1 nuevo' : azules + ' nuevos') : '', rojos ? (rojos === 1 ? '1 te espera' : rojos + ' te esperan') : ''].filter(Boolean).join(' · ')));
    p.classList.toggle('rojo', !!rojos);
    p.onclick = function () { primero.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    p.classList.remove('oculto');
  }
  /* el campo del canal: cada mensaje arranca un hilo nuevo, con la secretaría o, con «@Nombre», con esa persona */
  function sinTildes(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function destinoCanal(sec, texto) {
    var m = /^@(\S+)\s+([\s\S]+)$/.exec(texto.trim());
    if (!m) return { ag: sec, texto: texto.trim() };
    var q = sinTildes(m[1]);
    var ag = ((App.E.oficina && App.E.oficina.agentes) || []).filter(function (x) { return sinTildes(x.nombre) === q || sinTildes(x.id) === q; })[0]
      || ((App.E.oficina && App.E.oficina.agentes) || []).filter(function (x) { return sinTildes(x.nombre).indexOf(q) === 0; })[0];
    return ag ? { ag: ag, texto: m[2].trim() } : { ag: sec, texto: texto.trim() };
  }
  /* un hilo nuevo en el canal con `agId` (sin @, la secretaría), empezado por vos con `texto` */
  function nuevoHiloCanal(agId, texto) {
    var sid = App.uuid(), ahora = Date.now() / 1000;
    canalLocal[sid] = { session: sid, agente: agId, inicio: ahora, ts: ahora, abre: texto, abreDe: 'u', de: 'u', n: 1, titulo: texto };
    tocada[sid] = ahora;
    mandar(agId, texto, function () {
      var ya = function () { var x = App.agente(actual); if (x && enHablar(x)) repintar(x.id); };
      if (App.Nav.cargarCharlas) App.Nav.cargarCharlas().then(ya, ya); else ya();
    }, sid);
    var x = App.agente(actual); if (x && enHablar(x)) repintar(x.id);
    if (canalDom) canalDom.cuerpo.scrollTop = canalDom.cuerpo.scrollHeight;
    return sid;
  }
  function redactarCanal(sec, render) {
    var txt = h('textarea.campo', { rows: 1, maxlength: 60000, placeholder: esCompu() ? 'Escribí en el canal… (con @ le hablás a alguien; si no, te contesta ' + sec.nombre + ')' : 'Escribí… (@ para elegir)',
      'aria-label': 'Escribir en el canal' });
    var enviar = h('button.btn.primario.icono.redactar-accion', { type: 'button', title: 'Enviar', 'aria-label': 'Enviar',
      onmousedown: function (e) { e.preventDefault(); }, onclick: function () { mandarCanal(); } }, App.icono('flechaArriba'));
    var menu = h('div.arroba.oculto', { role: 'listbox' }), sel = 0, opciones = [];
    function ajustarAlto() { txt.style.height = 'auto'; txt.style.height = Math.min(180, txt.scrollHeight + 2) + 'px'; }
    if (borradores['canal']) { txt.value = borradores['canal']; setTimeout(ajustarAlto, 0); }
    function mandarCanal() {
      var t = txt.value.trim(); if (!t) return;
      var d = destinoCanal(sec, t); if (!d.texto) return;
      txt.value = ''; borradores['canal'] = ''; ajustarAlto(); cerrarMenu();
      nuevoHiloCanal(d.ag.id, d.texto);
    }
    /* «@»: el equipo, para elegir a quién le hablás; queda «@Nombre » escrito y seguís */
    function partes() { var m = /^@(\S*)$/.exec(txt.value); return m ? sinTildes(m[1]) : null; }
    function cerrarMenu() { menu.classList.add('oculto'); opciones = []; }
    function elegir(ag) { txt.value = '@' + ag.nombre + ' '; cerrarMenu(); txt.focus(); ajustarAlto(); }
    function pintarMenu() {
      var q = partes();
      if (q === null) return cerrarMenu();
      opciones = ((App.E.oficina && App.E.oficina.agentes) || []).filter(function (x) {
        return !q || sinTildes(x.nombre).indexOf(q) === 0 || sinTildes(x.id).indexOf(q) === 0 || sinTildes(x.rol).indexOf(q) >= 0;
      }).slice(0, 7);
      if (!opciones.length) return cerrarMenu();
      sel = Math.min(sel, opciones.length - 1);
      App.add(App.vaciar(menu), h('div.arroba-cab', 'Elegí a quién le hablás (sin @ te contesta ' + sec.nombre + ')'), opciones.map(function (x, i) {
        return h('button.arroba-op' + (i === sel ? '.sel' : ''), { type: 'button', role: 'option',
          onmousedown: function (e) { e.preventDefault(); }, onclick: function () { elegir(x); } }, App.persona(x, { tam: 48 }));
      }));
      menu.classList.remove('oculto');
    }
    txt.addEventListener('input', function () { borradores['canal'] = txt.value; sel = 0; pintarMenu(); ajustarAlto(); });
    txt.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== txt) cerrarMenu(); }, 150); });
    txt.addEventListener('keydown', function (e) {
      if (opciones.length && !menu.classList.contains('oculto')) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : opciones.length - 1)) % opciones.length; pintarMenu(); return; }
        if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); elegir(opciones[sel]); return; }
        if (e.key === 'Escape') { e.preventDefault(); cerrarMenu(); return; }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !App.tactil()) { e.preventDefault(); mandarCanal(); }
    });
    var caja = h('div.redactar.pildora.redactar-hablar.con-arroba.canal-redactar', menu,
      h('div.redactar-caja', txt, h('div.redactar-barra', h('span.redactar-hueco'), enviar)));
    if (esCompu()) setTimeout(function () { if (txt.isConnected && !hiloLado) txt.focus(); }, 0);
    return caja;
  }
  /* ---------- el buen día en Hablar (lienzo «Hablar: Clara te escribe con acciones embebidas», paso 1) ----------
     Con «Buen día también en Hablar» prendido (Ajustes › Secretaría), el resumen de la mañana de hoy se ve en la charla como un
     mensaje suyo, con botones. NO es un mensaje de la charla: no se guarda en el historial, el modelo no lo lee y no cuenta
     para el corte de temas. Sale de la entrega, que sigue en Hecho como siempre: «Listo» la marca revisada. Se pone en el
     orden del tiempo (antes de los temas que siguieron) y se busca de nuevo cada 2 minutos, cuando la charla se pinta. */
  var buenDia = { dia: '', e: null, t: 0, trayendo: false };
  function buenDiaPrendido() {
    var c = App.E && App.E.oficina && App.E.oficina.secretaria;
    return !!(c && c.enHablar && c.resumen && c.activa !== false);
  }
  function buenDiaDeHoy(id) {
    var hoy = new Date().toDateString();
    if (!buenDia.trayendo && (buenDia.dia !== hoy || Date.now() - buenDia.t > 120000)) {
      buenDia.trayendo = true;
      api.get('/api/entregas', { origen: 'secretaria', limite: 20 }).then(function (r) {
        var e = (r.entregas || []).filter(function (x) { return App.Propuestas.esResumen(x) && new Date(x.creada).toDateString() === hoy; })[0] || null;
        var antes = buenDia.dia === hoy ? buenDia.e : null;
        var cambio = (antes && antes.id) !== (e && e.id) || !!(antes && e && antes.estado !== e.estado);
        buenDia = { dia: hoy, e: e, t: Date.now(), trayendo: false };
        if (cambio) repintar(id);
      }).catch(function () { buenDia.trayendo = false; buenDia.t = Date.now(); });
    }
    return buenDia.dia === hoy ? buenDia.e : null;
  }
  /* si cambió el ajuste o se marcó vista una entrega (en Hecho, en el celu), se vuelve a buscar y se repinta la charla abierta.
     Con espera: el ajuste nuevo llega a App.E cuando se recarga la oficina */
  if (App.on) App.on('escritura', function (d) {
    if (!d || !/^\/api\/(secretaria$|entregas\/\d+\/revisada)/.test(d.ruta || '')) return;
    buenDia.t = 0;
    setTimeout(function () { if (actual && pestana === 'chat') repintar(actual); }, 800);
  });
  /* `pedir(texto)`: lo manda a la charla como si lo hubieras escrito (los botones de «Empezá por») */
  function bloqueBuenDia(a, e, pedir) {
    var ts = new Date(e.creada).getTime() / 1000, abierta = e.estado === 'sin_revisar';
    var caja = h('div.tema-previo.buen-dia', separadorTema(ts, 'Buen día'), quienHabla(a));
    var b = h('div.msg.a.buen-dia-msg', h('div.buen-dia-tit', 'Buen día.'));
    var r = App.Propuestas.parsear(e.adelanto || '');
    function md(t) { return App.htmlSeguro(h('div.buen-dia-txt'), App.markdown(t)); }
    function listo() {
      if (e.estado !== 'sin_revisar') return Promise.resolve();
      return api.post('/api/entregas/' + e.id + '/revisada', {}).then(function () {
        e.estado = 'revisada';
        if (App.Actividad) App.Actividad.ya();
      });
    }
    if (!r) b.appendChild(md(e.adelanto || e.resumen || ''));
    else {
      if (r.resumen.length) b.appendChild(md(r.resumen.join(' ')));
      var sec = function (k) { return r.secciones.filter(function (x) { return x.clave === k; })[0]; };
      var emp = sec('empezar'), dia = sec('dia');
      (emp ? emp.items : []).forEach(function (it) {
        var fila = h('div.buen-dia-item', md(it));
        if (abierta) fila.appendChild(h('div.buen-dia-chips', h('button.chip', { type: 'button', onclick: function () {
          var plano = String(it).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
          if (pedir('Arranquemos por esto del buen día: ' + plano)) listo().catch(function () {});
        } }, 'Arrancar con esto')));
        b.appendChild(fila);
      });
      if (dia && dia.items.length) {
        b.appendChild(h('details.buen-dia-dia', h('summary', 'Tu día · ' + dia.items.length + (dia.items.length === 1 ? ' cosa' : ' cosas')),
          App.htmlSeguro(h('div.buen-dia-txt'), App.markdown(dia.items.map(function (x) { return '- ' + x; }).join('\n')))));
      }
    }
    caja.appendChild(b);
    var pie = h('div.buen-dia-chips.buen-dia-pie', h('button.chip', { type: 'button', onclick: function () { App.Nav.ir('#/hecho/' + e.id); } }, 'Ver completo'));
    if (abierta) pie.appendChild(h('button.chip', { type: 'button', onclick: function (ev) {
      ev.currentTarget.disabled = true;
      listo().then(function () { repintar(a.id); }).catch(function (err) { App.aviso(err.message || 'No pude marcarlo.', true); repintar(a.id); });
    } }, 'Listo'));
    else pie.appendChild(h('span.buen-dia-nota', 'Ya lo viste'));
    caja.appendChild(pie);
    return caja;
  }
  /* ---------------- Entregas de los agentes (Ajustes › Secretaría, paso 3) ----------------
     Lo que termina cada agente (una tarea, un encargo, un reporte) se ve en Hablar en su lugar en el tiempo, como mensaje
     de quien lo hizo con una tarjeta: título, el principio y «también en Hecho», con «Abrir» y «Listo» (y «Responder en el
     hilo» si salió de una charla). Sigue en Hecho como siempre. Las de una charla ya se ven en su charla, y el buen día
     tiene su propio bloque: esas no van. Se ven las sin revisar y las de los últimos 3 días */
  var entregasH = { lista: null, t: 0, trayendo: false };
  function entregasPrendido() { var c = App.E && App.E.oficina && App.E.oficina.secretaria; return !!(c && c.entregas); }
  function entregasHablar(id) {
    if (!entregasH.trayendo && Date.now() - entregasH.t > 60000) {
      entregasH.trayendo = true;
      api.get('/api/entregas', { limite: 40 }).then(function (r) {
        var corte = Date.now() - 3 * 86400000;
        var l = (r.entregas || []).filter(function (e) {
          if (e.origen === 'chat' || !App.agente(e.agente) || (App.Propuestas.esResumen && App.Propuestas.esResumen(e))) return false;
          return e.estado === 'sin_revisar' || new Date(e.creada).getTime() > corte;
        });
        var firma = function (x) { return (x || []).map(function (e) { return e.id + e.estado; }).join(','); };
        var cambio = firma(l) !== firma(entregasH.lista);
        entregasH = { lista: l, t: Date.now(), trayendo: false };
        if (cambio) repintar(id);
      }).catch(function () { entregasH.trayendo = false; entregasH.t = Date.now(); });
    }
    return (entregasH.lista || []).slice().sort(function (x, y) { return new Date(x.creada) - new Date(y.creada); });
  }
  if (App.on) App.on('escritura', function (d) { if (d && /^\/api\/entregas\//.test(d.ruta || '')) entregasH.t = 0; });
  function bloqueEntrega(e) {
    var ag = App.agente(e.agente), ts = new Date(e.creada).getTime() / 1000, abierta = e.estado === 'sin_revisar';
    var arch = (e.archivos || []).length, princ = String(e.resumen || e.adelanto || '').replace(/[#*_>`]/g, '').replace(/\s+/g, ' ').trim();
    if (princ.length > 160) princ = princ.slice(0, 158).trim() + '…';
    var listo = function (ev) {
      ev.currentTarget.disabled = true;
      api.post('/api/entregas/' + e.id + '/revisada', {}).then(function () {
        e.estado = 'revisada'; if (App.Actividad) App.Actividad.ya(); repintar(actual);
      }).catch(function (err) { App.fallo(err); repintar(actual); });
    };
    var abrir = function () { App.Nav.ir('#/hecho/' + e.id); };
    return h('div.entrega-hablar' + (abierta ? '.sin-leer' : ''), { 'data-entrega': e.id },
      h('div.msg-quien', App.retratoImg(ag, 'retrato', 48), h('span', ag.nombre), ag.rol ? h('span.msg-quien-rol', ag.rol) : null, h('span.msg-quien-hora', cuandoTema(ts))),
      h('div.msg.a', 'Terminé «' + (e.titulo || 'lo que me pediste') + '».'),
      h('button.entrega-tarjeta', { type: 'button', onclick: abrir, title: 'Abrir «' + (e.titulo || 'la entrega') + '»' },
        h('span.entrega-tarjeta-ico', App.icono(arch ? 'carpeta' : 'bandeja')),
        h('span.entrega-tarjeta-txt', h('b', e.titulo || 'Entrega'), princ ? h('span', princ) : null,
          h('small', (arch ? (arch === 1 ? '1 archivo' : arch + ' archivos') + ' · ' : '') + 'también en Hecho'))),
      h('div.buen-dia-chips',
        h('button.chip', { type: 'button', onclick: abrir }, 'Abrir'),
        abierta ? h('button.chip', { type: 'button', onclick: listo }, 'Listo') : h('span.buen-dia-nota', 'Ya lo viste'),
        hilosPrendido() ? h('button.enlace.entrega-hilo', { type: 'button', onclick: function () { abrirEntregaLado(e); } }, 'Responder en el hilo ›') : null));
  }

  /* ---------------- Juntar varias cosas (Ajustes › Secretaría, paso 4) ----------------
     Lo que te empezó a esperar mientras no mirabas Hablar llega en UNA tanda de la secretaría al final del canal: «Mientras
     no estabas se juntaron 3 cosas:», cada una con la cara chica de quien pregunta, sus botones, «Ahora no» e «Ir al hilo».
     Lo resuelto sale de la tanda (queda en su hilo). Con una sola cosa no hay tanda: alcanza con el rojo de su hilo. Los
     avisos del celu esperan a que termine la reunión del calendario (push.ts) */
  var TANDA_CLAVE = 'hq-hablar-visto', tandaDesde = null;
  function tandaPrendida() { var c = App.E && App.E.oficina && App.E.oficina.secretaria; return !!(c && c.tanda); }
  function marcaTanda() {
    if (tandaDesde === null) {
      try { tandaDesde = Number(localStorage.getItem(TANDA_CLAVE)) || 0; } catch (e) { tandaDesde = 0; }
    }
    try { localStorage.setItem(TANDA_CLAVE, String(Math.floor(Date.now() / 1000))); } catch (e) {}
    return tandaDesde;
  }
  /* las cosas de la tanda: [{s, x, t}] (la charla, la tarjeta o propuesta, y desde cuándo espera) */
  function cosasTanda(id) {
    if (!tandaPrendida()) return [];
    var desde = marcaTanda(), todas = todosLosHilos(id) || [], out = [];
    todas.forEach(function (s) {
      var e = esperaDe(s); if (!e) return;
      e.cosas.forEach(function (x) {
        var o = x.t || x.a; if (!o) return;
        var t = Date.parse(o.creado || o.creada || '') / 1000 || 0;
        if (t > desde) out.push({ s: s, x: x, t: t });
      });
    });
    return out.length >= 2 ? out.sort(function (p, q) { return p.t - q.t; }) : [];
  }
  function bloqueTanda(cosas) {
    var sec = App.secretaria && App.secretaria(); if (!sec) return null;
    var op = { alCambiar: alHacerAlgo };
    var n = cosas.length, t = cosas[cosas.length - 1].t;
    return h('div.tanda', separadorTema(t, ''), quienHabla(sec),
      h('div.msg.a', 'Mientras no estabas se ' + (n === 1 ? 'juntó una cosa:' : 'juntaron ' + n + ' cosas:')),
      h('div.tanda-items', cosas.map(function (c) {
        var ag = App.agente(c.s.agente), el = null;
        try { el = c.x.t ? App.Tarjetas.de(c.x.t, op) : App.Tarjetas.accion(c.x.a, op); } catch (err) { el = null; }
        return h('div.tanda-item',
          h('div.tanda-quien', App.retratoImg(ag, 'retrato', 40), h('b', ag.nombre), ag.rol && ag.id !== sec.id ? h('span', ag.rol) : null),
          el,
          h('div.hilo-espera-pie', botonAhoraNo(c.x),
            hilosPrendido() ? h('button.enlace.hilo-espera-mas', { type: 'button', onclick: function () { abrirHiloLado(c.s.agente, c.s.session); } }, 'Ir al hilo ›') : null));
      })));
  }

  /* el título de la charla abierta es un botón: abre el menú con «Nueva charla» y las últimas charlas
     (bocetos/nueva-charla.html, B). Igual en la compu y en el celular. */
  function tituloMenu(a) {
    return h('button.charla-tit.charla-menu', { type: 'button', 'aria-haspopup': 'menu',
      title: 'Empezar una charla nueva con ' + a.nombre + ' o volver a otra',
      /* sin sacarle el foco al campo: en el celular, al perderlo la cabecera vuelve a crecer y el título se corre bajo el dedo */
      onmousedown: function (e) { e.preventDefault(); },
      onclick: function (e) { App.Nav.menuCharlas(e.currentTarget, a.id); } },
      h('span.charla-tit-txt', App.Nav.tituloCharla ? App.Nav.tituloCharla(a.id) : 'Nueva charla'),
      /* te respondió en otra charla: el punto azul junto al título (en el menú, esa charla dice «te respondió») */
      h('span.punto-nuevo.charla-menu-punto' + (otraSinLeer(a.id) ? '' : '.oculto'), { title: 'Te respondió en otra charla' }), App.icono('abajo'));
  }
  function otraSinLeer(id) {
    var nl = App.Avisos && App.Avisos.charlaSinLeer ? App.Avisos.charlaSinLeer(id) : null;
    return !!(nl && nl.sid !== sesiones[id]);
  }
  function chipContexto(a) {
    return App.ChipContexto.chip(a.id, function () {
      var s = sesiones[a.id];
      return s ? Object.assign({ agent: a.id, session: s }, eleccionDe(s)) : null;
    });
  }
  /* «Directora de operaciones · Dirección»: la única línea bajo el nombre (si coordina, va en el rol). El color del
     departamento es un dato: va en el punto */
  function subAgente(a) {
    var d = App.depto(a.departamento);
    var coord = (a.permisos || []).indexOf('coordinador') >= 0;
    var rol = (a.rol || '') + (coord ? (a.rol ? ' · ' : '') + 'Coordinador/a' : '');
    return [rol, d && rol ? ' · ' : null, d ? h('span.cab-dep', h('span.punto', { style: { background: d.color } }), d.nombre) : null];
  }
  /* Una sola cabecera para la charla y la ficha (App.cabPanel): la cara, el nombre y una línea; lo demás en «⋯». Debajo,
     en la charla, el título de la charla abierta (tocándolo, «Nueva charla» y las otras) y lo que lleva de contexto. */
  function pintar() {
    var a = App.agente(actual); if (!a) { cerrar(); return; }
    var cuerpo = h('div.der-cuerpo'), pie = h('div.der-pie');
    var der = App.dom.derecho;
    der.removeAttribute('data-lado'); der.removeAttribute('data-visor'); der.removeAttribute('data-visor-angosto'); der.removeAttribute('data-visor-grande'); der.classList.remove('lado-movil');
    der.removeAttribute('data-charla-compu'); der.classList.remove('hablar-canal');
    if (pestana === 'chat') {
      var compu = esCompu();
      hiloValido(a);
      /* la foto: abre sus detalles (en la compu, la columna al costado; en el celular, encima de la charla, como en una app
         de mensajes). Editarlo se hace desde arriba de Detalles: la cara y «Editar perfil», como en Slack */
      var foto = h('button.agente-foto-btn', { type: 'button', title: 'Detalles de ' + a.nombre + ': charlas, tareas, archivos, notas, perfil y permisos',
        'aria-label': 'Detalles de ' + a.nombre, onclick: function () { abrirDetalles(); } }, App.retratoImg(a, 'retrato', 120));
      /* Una sola cabecera (bocetos/charla-agente-descargada.html, A). Compu: la cara, el nombre y su rol; a la derecha la
         charla abierta (tocándola, las otras), «+» para una nueva y «Detalles». Celular: «‹ Equipo» arriba con «Detalles» y
         «⋯», y al medio la cara con el nombre; abajo, la charla abierta con su menú y el rol. «Nueva charla» se ve una sola vez (el «+»; en el
         celular, en el menú de la charla). */
      var movil = !compu;
      var nuevaBtn = movil ? null : h('button.btn.chico.icono.nueva-charla-btn', { type: 'button', title: 'Nueva charla con ' + a.nombre + ' (esta queda guardada)',
        'aria-label': 'Nueva charla', onclick: function () { nueva(a.id); } }, App.icono('mas'));
      /* celular (bocetos de la cabecera, A): arriba «‹», la cara, el nombre con el rol debajo y los botones; abajo, la
         charla abierta a todo lo ancho (tocándola, las otras) con lo que lleva de contexto al lado */
      /* en «Hablar» (la charla de la secretaría; lienzo, «Hablar, rehecho»): arriba solo «Hablar», la lupa para buscar en
         las charlas viejas y el «⋯» (tema nuevo, modelo, voz y lo de siempre). Sin cara, sin elegir charla y sin ✕: es un
         lugar de la barra, no una ventana */
      var hilo = hiloDe(a);
      if (vistaHilos) { pintarPersona(a, cuerpo, pie, compu); return; }
      if (!hilo && enHablar(a) && canalPrendido()) { pintarPanelCanal(a, cuerpo, pie, compu); return; }
      var cab = hilo
        ? App.cabPanel({ clase: 'agente-cab.hilo-cab', titulo: hilo.titulo || ('Con ' + a.nombre), sub: 'Con ' + a.nombre + (a.rol ? ' · ' + a.rol : ''),
          volver: { texto: 'Hablar', accion: volverAHablar, titulo: 'Volver a Hablar' }, mas: function () { return itemsCharla(a); } })
        : enHablar(a)
        ? App.cabPanel({ clase: 'agente-cab.hablar-cab', titulo: 'Hablar', sinVolver: true,
          acciones: [hilosPrendido() && !hilosEnColumna() ? pestanasHilos() : null, h('button.btn.fantasma.icono.hablar-lupa', { type: 'button', title: 'Buscar en las charlas', 'aria-label': 'Buscar en las charlas',
            onclick: function () { verLado('charlas'); } }, App.icono('buscar'))],
          mas: function () { return itemsHablar(a); } })
        : App.cabPanel({ clase: 'agente-cab', icono: foto, titulo: a.nombre,
          sub: movil ? (a.rol || '') : subAgente(a), estado: movil ? null : chipContexto(a),
          acciones: movil ? [botonDetalles(a, false)] : [tituloMenu(a), nuevaBtn, botonDetalles(a, true)],
          mas: function () { return itemsCharla(a); } });
      if (movil && !enHablar(a) && !hilo) cab.appendChild(h('div.agente-charla-fila', tituloMenu(a), chipContexto(a)));
      if (enHablar(a) && hilosPrendido() && hiloPedido) {
        /* un hilo pedido por ruta (el aviso, la isla): se abre al costado o encima, ya con Hablar pintado */
        var hp = hiloPedido; hiloPedido = null;
        setTimeout(function () { if (actual === a.id && enHablar(a)) abrirHiloLado(hp.agente, hp.sid, hp.volver); }, 0);
      }
      if (!enHablar(a) || !hilosPrendido() || hilosEnColumna()) hilosVista = 'canal';
      der.classList.toggle('hablar-hilos', enHablar(a) && hilosPrendido());
      App.add(App.vaciar(der), cab, cuerpo, pie);
      if (compu && App.Nav && App.Nav.enSeccion()) {
        /* compu: al costado, la columna de detalles (charlas, tareas, archivos, notas) o su ficha, si está abierta */
        der.setAttribute('data-charla-compu', '');
        if (conColumna()) { der.classList.add('con-relacionado'); ponerColumnas(a); } else der.classList.remove('con-relacionado');
        pintarChat(a, cuerpo, pie);
        return;
      }
      der.classList.remove('con-relacionado');
      pintarChat(a, cuerpo, pie);
      if (ladoMovil) ponerColumnas(a);
      return;
    }
    /* la ficha con pestañas (celular): charlar a la vista; la reunión y la tarea nueva en «⋯» */
    App.add(App.vaciar(der),
      App.cabPanel({ clase: 'agente-cab', icono: a, titulo: a.nombre, sub: subAgente(a),
        acciones: [h('button.btn.chico.primario', { title: 'Ir a la charla con ' + a.nombre, onclick: function () { irPestana('chat'); } }, 'Charlar')],
        mas: [App.Reunion ? { texto: 'Llamar a reunión', icono: 'reunion', accion: function () { App.Reunion.nueva([a.id]); } } : null,
          { texto: 'Nueva tarea', icono: 'reloj', accion: function () { nuevaTarea(a.id, {}); } }].filter(Boolean) }),
      vistaFicha(), cuerpo, pie);
    der.classList.remove('con-relacionado');
    if (pestana === 'perfil') pintarPerfil(a, cuerpo, pie);
    else if (pestana === 'permisos') pintarPermisos(a, cuerpo, pie);
    else if (pestana === 'habilidades') pintarHabilidades(a, cuerpo, pie);
    else if (pestana === 'tareas') pintarTareas(a, cuerpo, pie);
    else if (pestana === 'archivos') pintarArchivos(a, cuerpo, pie);
    else pintarNotas(a, cuerpo, pie);
  }

  /* las seis partes de la ficha no entran en un control partido: un botón con la que se ve abre la lista (App.menu, en el
     celular una hoja de acciones) */
  var ICONO_FICHA = { perfil: 'personas', permisos: 'escudo', habilidades: 'chispa', notas: 'libro', tareas: 'reloj', archivos: 'carpeta' };
  function vistaFicha() {
    var actualP = FICHA.filter(function (p) { return p[0] === pestana; })[0] || FICHA[0];
    return h('div.ficha-vista', h('button.btn.ficha-vista-btn', { type: 'button', 'aria-haspopup': 'menu', title: 'Ver otra parte de la ficha', onclick: function (ev) {
      App.menu(ev.currentTarget, FICHA.map(function (p) { return { texto: p[1], icono: ICONO_FICHA[p[0]], nota: p[0] === pestana ? '✓' : null, accion: function () { irPestana(p[0]); } }; }));
    } }, h('span', actualP[1]), App.icono('abajo')));
  }

  /* «@» en la charla de la secretaría: escribir «@to…» al principio muestra el equipo; elegir a alguien abre su charla con
     lo que sigue ya escrito (para hablarle directo sin pasar por ella). */
  function arroba(sec, txt, redactar) {
    var menu = h('div.arroba.oculto', { role: 'listbox' }), sel = 0, opciones = [];
    redactar.classList.add('con-arroba');
    redactar.insertBefore(menu, redactar.firstChild);
    function sinTildes(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
    function partes() { var m = /^@(\S*)(?:\s([\s\S]*))?$/.exec(txt.value); return m ? { q: sinTildes(m[1]), resto: m[2] || '' } : null; }
    function elegir(ag) {
      var p = partes() || { resto: '' };
      txt.value = ''; borradores[sec.id] = ''; txt.dispatchEvent(new Event('input'));
      cerrar(); txt.blur();
      App.Agente.preguntar(ag.id, p.resto.trim());
    }
    function cerrar() { menu.classList.add('oculto'); opciones = []; }
    function pintar() {
      var p = partes();
      if (!p) return cerrar();
      opciones = ((App.E.oficina && App.E.oficina.agentes) || []).filter(function (x) {
        return x.id !== sec.id && (!p.q || sinTildes(x.nombre).indexOf(p.q) === 0 || sinTildes(x.id).indexOf(p.q) === 0 || sinTildes(x.rol).indexOf(p.q) >= 0);
      }).slice(0, 6);
      if (!opciones.length) return cerrar();
      sel = Math.min(sel, opciones.length - 1);
      App.add(App.vaciar(menu), h('div.arroba-cab', 'Hablarle directo a…'), opciones.map(function (x, i) {
        return h('button.arroba-op' + (i === sel ? '.sel' : ''), { type: 'button', role: 'option',
          onmousedown: function (e) { e.preventDefault(); }, onclick: function () { elegir(x); } }, App.persona(x, { tam: 48 }));
      }));
      menu.classList.remove('oculto');
    }
    txt.addEventListener('input', function () { sel = 0; pintar(); });
    txt.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== txt) cerrar(); }, 150); });
    txt.addEventListener('keydown', function (e) {
      if (!opciones.length || menu.classList.contains('oculto')) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : opciones.length - 1)) % opciones.length; pintar(); }
      else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); elegir(opciones[sel]); }
      else if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
    }, true);
  }

  /* con la charla de la secretaría vacía, el campo muestra pedidos de ejemplo escribiéndose solos, para que se vea qué se
     le puede pedir. Se corta al tocar el campo, al escribir o cuando la charla ya tiene algo (y sin animaciones, nada) */
  var EJEMPLOS = ['Contratá a alguien que lleve mis gastos', 'Todos los lunes, resumime los mails de proveedores',
    'Pasale a Tomás el presupuesto de Seba', 'Armá un flujo para cargar las facturas', '@tomas ¿cómo venimos con diciembre?'];
  function ejemplos(txt, lista, invitacion) {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var i = 0, j = 0, borrando = false, reloj = null;
    function vacia() { return ![].some.call(lista.children, function (c) { return !c.classList.contains('chat-intro'); }); }
    function quieto() { return !txt.isConnected || document.activeElement === txt || txt.value || !vacia(); }
    function paso() {
      if (quieto()) { txt.placeholder = invitacion; if (txt.isConnected && vacia()) reloj = setTimeout(paso, 1500); return; }
      var ej = EJEMPLOS[i % EJEMPLOS.length], espera = 55;
      if (!borrando) { j++; if (j >= ej.length) { borrando = true; espera = 1800; } }
      else { j -= 2; if (j <= 0) { j = 0; borrando = false; i++; espera = 500; } else espera = 20; }
      txt.placeholder = ej.slice(0, j) + (j ? '' : '…');
      reloj = setTimeout(paso, espera);
    }
    reloj = setTimeout(paso, 1200);
    txt.addEventListener('focus', function () { txt.placeholder = invitacion; });
  }

  /* ---------------- conversación ---------------- */
  function pintarChat(a, cuerpo, pie) {
    var lista = h('div.chat'), sug = h('div.sugerencias');
    /* la flecha «ir al final»: aparece cuando subiste a leer algo y la charla sigue abajo */
    var bajar = h('button.bajar-chat', { type: 'button', title: 'Ir al final', 'aria-label': 'Ir al final de la charla',
      onmousedown: function (e) { e.preventDefault(); },
      onclick: function () { cuerpo.scrollTo({ top: cuerpo.scrollHeight, behavior: 'smooth' }); } }, App.icono('flechaAbajo'));
    function revisarBajar() { bajar.classList.toggle('ver', cuerpo.scrollHeight - cuerpo.scrollTop - cuerpo.clientHeight > 160); }
    cuerpo.addEventListener('scroll', revisarBajar, { passive: true });
    App.add(cuerpo, lista, sug, h('div.bajar-fila', bajar));
    /* a la secretaría se le piden cosas (docs/plan-secretaria-creadora.md), y se le puede pegar cómo trabajás */
    var esSecretaria = !!(App.secretaria && App.secretaria() && App.secretaria().id === a.id);
    var hablar = enHablar(a), hilo = hiloDe(a), conQuien = hablar || !!hilo;   // conQuien: cada respuesta dice quién habla
    var invitacion = hilo ? 'Contestale a ' + a.nombre + '…' : esSecretaria ? 'Pedile algo a la oficina…' : 'Escribile a ' + a.nombre + '…';
    var txt = h('textarea.campo', { rows: 1, placeholder: invitacion, maxlength: esSecretaria ? 60000 : 20000 });
    /* un solo botón grande (como WhatsApp): con la caja vacía graba un audio; con algo escrito o adjunto, envía */
    /* onmousedown sin default: tocarlo no le saca el foco al campo. Si no, en el celular el primer toque solo baja el
       teclado, la pantalla se acomoda, el botón se corre bajo el dedo y el «click» se pierde (había que tocar dos veces) */
    var enviar = h('button.btn.primario.icono.redactar-accion', { title: 'Enviar (Enter · Mayús+Enter para otra línea)', onmousedown: function (e) { e.preventDefault(); }, onclick: function () { if (modoMic()) grabar(); else mandar(); } });
    var parar = h('button.btn.peligro.icono.redactar-parar.oculto', { onmousedown: function (e) { e.preventDefault(); }, onclick: function () { detener(a.id); } }, App.icono('parar'));
    var adj = App.Adjuntos({ alCambiar: function () { accion(); } });
    adj.zona(cuerpo); adj.zona(pie, txt);
    /* Enter manda; en el celular no (el teclado no tiene Shift+Enter): ahí Enter es un renglón nuevo y se manda con el botón */
    txt.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !App.tactil()) { e.preventDefault(); mandar(); } });
    function ajustarAlto() { txt.style.height = 'auto'; txt.style.height = Math.min(160, txt.scrollHeight + 2) + 'px'; }
    txt.addEventListener('input', function () { borradores[a.id] = txt.value; ajustarAlto(); accion(); });
    if (borradores[a.id]) { txt.value = borradores[a.id]; setTimeout(ajustarAlto, 0); }
    /* lo que se compartió desde otra app del celular (compartir.js): queda listo para revisar y mandar */
    if (compartido && compartido.id === a.id) {
      var comp = compartido; compartido = null;
      if (comp.archivos && comp.archivos.length) adj.agregar(comp.archivos);
      if (comp.texto) { txt.value = comp.texto; borradores[a.id] = comp.texto; setTimeout(ajustarAlto, 0); }
    }
    var claveEleccion = function () { return sesiones[a.id] || 'nueva:' + a.id; };
    var selector = App.SelectorCharla({ modelo: a.modelo, esfuerzo: a.esfuerzo, valor: eleccionDe(claveEleccion()),
      alCambiar: function (v) { guardarEleccion(claveEleccion(), v); } });
    var puedeGrabar = App.Grabadora.puede();
    function modoMic() { return puedeGrabar && !txt.value.trim() && !adj.hay(); }
    var ultimoModo = null;
    function accion() {
      var mic = modoMic();
      if (mic === ultimoModo) return;
      ultimoModo = mic;
      App.vaciar(enviar).appendChild(mic ? App.Grabadora.icono() : App.icono('flechaArriba'));
      enviar.classList.toggle('es-mic', mic);
      enviar.setAttribute('aria-label', mic ? 'Grabar un audio para ' + a.nombre : 'Enviar');
      if (mic) enviar.title = 'Grabar un audio para ' + a.nombre; else if (enviar.title.indexOf('Grabar') === 0) enviar.title = 'Enviar (Enter · Mayús+Enter para otra línea)';
    }
    adj.boton.classList.add('fantasma');
    /* la píldora con el clip y el texto; al costado, Detener (si está trabajando) y el botón grande */
    /* el número de lo que te espera en esta charla va junto al campo (bocetos/charla-con-todo.html) */
    var esperan = botonEsperan(a.id);
    /* siempre dos filas, como en Claude: arriba el texto; abajo el clip, el modelo de la charla, lo que te espera, Detener y el botón
       grande (micrófono con la caja vacía, enviar con algo escrito). El campo no se mueve, así que no pierde el foco al escribir */
    /* tocar el clip o el modelo no le saca el foco al campo (si no, en el celular el teclado baja, la barra de abajo reaparece, todo se
       corre bajo el dedo y el toque se pierde) */
    /* «+» en vez del clip: queda lugar para un submenú (foto, archivo, lo que venga) */
    App.add(App.vaciar(adj.boton), App.icono('mas'));
    [adj.boton, selector].forEach(function (b) { b.addEventListener('mousedown', function (e) { e.preventDefault(); }); });
    /* con la secretaría: «Conversar» (conversacion.js), si hay micrófono y la voz hablada está lista (Ajustes › Voz) */
    var conversar = esSecretaria && puedeGrabar && App.Conversacion ? App.Conversacion.boton(a) : null;
    if (conversar) conversar.addEventListener('mousedown', function (e) { e.preventDefault(); });
    var barra = h('div.redactar-barra', adj.boton, selector, h('span.redactar-hueco'), esperan, conversar, parar, enviar);
    var redactar = h('div.redactar.pildora' + (hablar || hilo ? '.redactar-hablar' : ''), h('div.redactar-caja', txt, barra));
    /* en «Hablar» el modelo y la voz no se ven en el campo (+, el texto y el micrófono): los abre el «⋯» de arriba */
    hablarCtl = hablar ? { id: a.id, selector: selector, conversar: conversar, redactar: redactar } : null;
    if (esSecretaria) { arroba(a, txt, redactar); ejemplos(txt, lista, invitacion); }
    accion();
    /* grabar: la franja reemplaza al campo; al mandar, se transcribe en la compu y sale como «(nota de voz) …» */
    function grabar() {
      var franja, g = App.Grabadora.crear({ alTiempo: function (sg) { franja.tiempo(sg); }, alTope: terminar });
      function volver() { franja.el.replaceWith(redactar); }
      function terminar() {
        var wav = g.terminar();
        if (!wav) { volver(); App.aviso('El audio quedó vacío.', true); return; }
        franja.transcribiendo();
        App.Grabadora.transcribir(wav).then(function (t) {
          volver();
          txt.value = App.Grabadora.MARCA + t;
          mandar();
        }).catch(function (e) { volver(); App.aviso(e.message, true); });
      }
      franja = App.Grabadora.franja({ para: 'Para ' + a.nombre, grabacion: g, alCancelar: function () { g.cancelar(); volver(); }, alMandar: terminar });
      g.empezar().then(function () { redactar.replaceWith(franja.el); }).catch(function (e) { App.aviso(e.message, true); });
    }
    /* si estás conversando por voz con ella, «Detener» va en la barra en lugar del botón de ondas (conversacion.js) */
    if (App.Conversacion) App.Conversacion.montar(a, redactar);
    App.add(pie, adj.lista, adj.error, adj.input, redactar);
    pie.classList.add('pie-chat');

    var conservar = 0;   // «Ver lo anterior»: lo que había abajo queda donde estaba
    /* Hablar en hilos: si quedó algo nuevo o que te espera más arriba de lo que ves, una pastilla chica arriba (como la de
       Slack): «↑ 5 nuevos · 2 te esperan». Tocarla sube al primero (primero lo que te espera). Baja sola a medida que lo ves
       o lo hacés, y no está cuando no queda nada arriba. Sin cruz */
    var pastillaFila = null;
    function deArriba() {
      if (!pastillaFila || !pastillaFila.isConnected) return [];
      var tope = cuerpo.getBoundingClientRect().top + 8;
      return Array.prototype.filter.call(lista.querySelectorAll('.hilo-item.espera:not(.en-tanda), .hilo-item.sin-leer'), function (el) { return el.getBoundingClientRect().top < tope; });
    }
    function revisarPastilla() {
      if (!pastillaFila || !pastillaFila.isConnected) return;
      var xs = deArriba(), e = xs.filter(function (x) { return x.classList.contains('espera'); }).length, n = xs.length - e;
      var p = pastillaFila.firstChild;
      p.classList.toggle('oculto', !xs.length);
      if (!xs.length) return;
      App.add(App.vaciar(p), h('b', '↑ ' + (n ? n + (n === 1 ? ' nuevo' : ' nuevos') : e + (e === 1 ? ' te espera' : ' te esperan'))),
        n && e ? h('span', '· ' + e + (e === 1 ? ' te espera' : ' te esperan')) : null);
      p.setAttribute('aria-label', 'Ir a lo primero que quedó arriba');
    }
    function ponerPastilla() {
      pastillaFila = h('div.hilos-pastilla-fila', h('button.hilos-pastilla.oculto', { type: 'button', onclick: function () {
        var xs = deArriba(), t = xs.filter(function (x) { return x.classList.contains('espera'); })[0] || xs[0];
        if (t) t.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } }));
      cuerpo.insertBefore(pastillaFila, cuerpo.firstChild);
      revisarPastilla();
    }
    cuerpo.addEventListener('scroll', function () { revisarPastilla(); }, { passive: true });
    function render() {
      if (pastillaFila) { pastillaFila.remove(); pastillaFila = null; }
      App.vaciar(lista); App.vaciar(sug);
      /* Hablar en hilos: en la pestaña «Hilos», la lista de todos (sin el campo); en el canal, los anteriores plegados */
      var hilos = hablar && hilosPrendido();
      pie.classList.toggle('oculto', hilos && hilosVista === 'hilos');
      if (hilos && hilosVista === 'hilos') { sug.classList.remove('al-centro'); pintarListaHilos(a, lista); cuerpo.scrollTop = 0; return; }
      if (trayendoSes[a.id] && trayendoSes[a.id] === sesiones[a.id]) { lista.appendChild(App.cargando('Trayendo la charla…')); return; }
      var msgs = chats[a.id] || [];
      var pv = hablar ? (hilos ? (hilosEnColumna() ? { lista: [], mas: false } : hilosDelCanal(a.id)) : previas(a.id)) : { lista: [], mas: false };
      if (pv.mas) lista.appendChild(h('div.tema-mas', h('button.btn.chico.fantasma', { type: 'button', onclick: function () {
        if (hilos) hilosCanalN[a.id] = (hilosCanalN[a.id] || HILOS_CANAL) + 10;
        else previasN[a.id] = (previasN[a.id] || PREVIAS) + 3;
        conservar = cuerpo.scrollHeight - cuerpo.scrollTop;
        render();
      } }, 'Ver lo anterior')));
      /* el buen día de hoy, en su lugar en el tiempo: antes del primer tema que se movió después */
      var bd = hablar && buenDiaPrendido() ? buenDiaDeHoy(a.id) : null, bdTs = bd ? new Date(bd.creada).getTime() / 1000 : 0, bdPuesto = false;
      var ponerBuenDia = function () { if (bd && !bdPuesto) { bdPuesto = true; lista.appendChild(bloqueBuenDia(a, bd, pedirDesdeAviso)); } };
      /* paso 3: las entregas de los agentes, cada una en su lugar en el tiempo; paso 4: lo de la tanda no se repite en su fila */
      var ents = hablar && entregasPrendido() ? entregasHablar(a.id) : [], ie = 0;
      var tanda = hablar ? cosasTanda(a.id) : [], enTanda = {};
      tanda.forEach(function (c) { enTanda[c.s.session] = true; });
      var ponerEntregas = function (hasta) {
        while (ie < ents.length && (hasta === undefined || new Date(ents[ie].creada).getTime() / 1000 <= hasta)) lista.appendChild(bloqueEntrega(ents[ie++]));
      };
      pv.lista.forEach(function (s) {
        if (bd && (s.ts || 0) > bdTs) ponerBuenDia();
        ponerEntregas(s.ts || 0);
        var f = hilos ? filaHilo(s, null, !!enTanda[s.session]) : bloquePrevia(a, s); if (!f) return;
        if (enTanda[s.session]) f.classList.add('en-tanda');   // sus botones están en la tanda de abajo: la pastilla no lo cuenta
        lista.appendChild(f);
      });
      if (bd && msgs.length && (ultimoMovimiento(a.id) || 0) > bdTs) ponerBuenDia();
      ponerEntregas(msgs.length ? (ultimoMovimiento(a.id) || 0) : undefined);
      if (hablar && msgs.length) {
        var tit = temaTitulo[sesiones[a.id]] || (App.Nav.tituloCharla ? App.Nav.tituloCharla(a.id) : '');
        if (!tit || tit === 'Nueva charla') { var pri = msgs.filter(function (m) { return m.r === 'u'; })[0]; tit = pri ? App.Adjuntos.separar(pri.t).texto : ''; }
        lista.appendChild(separadorTema(ultimoMovimiento(a.id) || Date.now() / 1000, tit));
      }
      /* con el buen día en la charla, no está vacía: sin la presentación ni los botones de arranque (se mezclaban con los suyos) */
      sug.classList.toggle('al-centro', !msgs.length && !pv.lista.length && !bd);
      if (!msgs.length && !pv.lista.length && !bd) {
        var esSec = App.secretaria && App.secretaria() && App.secretaria().id === a.id;
        /* la cara y el nombre ya están en la cabecera: acá no se repiten. La secretaría dice qué se le puede pedir
           (docs/plan-secretaria-creadora.md) */
        if (esSec) lista.appendChild(h('div.chat-intro', h('div.chat-intro-sec', 'Pedime lo que necesites: contratar a alguien, crear un departamento, programar una tarea o arrancar un flujo. Te lo propongo y nada se crea hasta que lo apruebes.')));
        (a.chips || []).forEach(function (c) { sug.appendChild(h('button.chip', { onclick: function () { txt.value = c; mandar(); } }, c)); });
      }
      var org = renglonOrigen(a);
      if (org) lista.appendChild(org);
      if (hilo) lista.appendChild(renglonHilo(a, hilo, msgs[0] && msgs[0].r === 'u' ? msgs[0].t : ''));
      var previo = null;
      msgs.forEach(function (m, i) {
        if (hilo && i === 0 && m.r === 'u') return;   // el pedido de la secretaría: va plegado en el renglón de arriba
        if (conQuien && m.r !== 'u' && previo !== 'a') lista.appendChild(quienHabla(a));
        previo = m.r === 'u' ? 'u' : 'a';
        if (m.r === 'u') {
          lista.appendChild(burbujaTuya(m));
        }
        else {
          var plegados = m.pasos ? App.ChatRico.pasosPlegados(m.pasos) : null;
          if (plegados) lista.appendChild(plegados);
          var burbuja = App.htmlSeguro(h('div.msg.a' + (m.e ? '.e' : '')), App.markdown(m.t));
          burbuja.dataset.texto = m.t || '';
          var arch = m.pasos ? App.ChatRico.tarjetasArchivos(m.pasos) : null;
          if (arch) burbuja.appendChild(arch);
          lista.appendChild(burbuja);
          if (m.consultas && m.consultas.length) lista.appendChild(bloqueConsultas(m.consultas));
          if (m.tarjetas && m.tarjetas.length) App.add(lista, tarjetasEl(m.tarjetas, a.id, true));
        }
      });
      ponerBuenDia();
      ponerEntregas();
      if (tanda.length) App.add(lista, bloqueTanda(tanda));
      if ((sueltas[a.id] || []).length) App.add(lista, tarjetasEl(sueltas[a.id], a.id, true));
      pintarEsperas(a.id);
      /* las opciones para elegir de una respuesta (```opciones) y lo que mande una página: van a esta charla */
      lista.dataset.agente = a.id; lista.dataset.sesion = sesiones[a.id] || '';
      App.ChatRico.marcarOpciones(lista);
      /* cada 3 s mira las tarjetas vivas, pero repinta la charla entera solo si cambiaron (si no, parpadeaba). Si no hay
         vivas pero la charla se va a leer pronto para la memoria, cada 20 s: así «Para recordar» aparece sin volver a entrar */
      var armarSondeo = function () {
        clearTimeout(sondeoTj);
        var cada = juezPensando[a.id] ? 2000 : hayVivas(a.id) ? 3000 : pedidosVivos(a.id) ? 10000 : porLeerMemoria[a.id] ? 20000 : 0;
        if (!cada) return;
        sondeoTj = setTimeout(function () {
          if (!lista.isConnected || actual !== a.id) return;
          cargarTarjetas(a.id).then(function (cambio) { if (cambio) repintar(a.id); else armarSondeo(); });
        }, cada);
      };
      armarSondeo();
      refrescarVivo = null;
      var mira = ajena(a.id);
      if (mira) {
        mirar(a.id, sesiones[a.id]);
        var tAct = (App.E.actividad || {})[a.id] || {};
        lista.appendChild(h('div.ayuda.mirando-corrida', h('span.giro'),
          (tAct.origen === 'chat' ? a.nombre + ' está respondiendo esta charla' : a.nombre + ' está trabajando en esto') + ': lo ves en vivo. Podés escribir cuando termine.'));
      }
      if (corriendoAca(a.id) || mira) {
        var vivoEl = lista.appendChild(App.ChatRico.burbujaVivo(vivos[a.id], a.nombre));
        /* lo que el agente pide permiso para hacer, justo debajo de lo que está haciendo (lo llena permisos.js) */
        if (sesiones[a.id]) {
          var perms = permisosDe(a.id);
          lista.appendChild(h('div.permisos-charla', { 'data-agente': a.id, 'data-sid': sesiones[a.id] }, perms.map(App.Permisos.tarjeta)));
          if (perms.length) App.Permisos.repintar();   // que dejen de flotar: ya están acá
        }
        refrescarVivo = { id: a.id, fn: function () {
          if (!vivoEl.isConnected) return;
          var abajo = cuerpo.scrollHeight - cuerpo.scrollTop - cuerpo.clientHeight < 80;
          /* en el lugar: solo cambia lo nuevo (rearmarla entera hacía parpadear la charla mientras pensaba) */
          if (!App.ChatRico.actualizarVivo(vivoEl, vivos[a.id])) {
            var nuevo = App.ChatRico.burbujaVivo(vivos[a.id], a.nombre);
            vivoEl.replaceWith(nuevo); vivoEl = nuevo;
          }
          if (abajo) cuerpo.scrollTop = cuerpo.scrollHeight;
          revisarBajar();
        } };
      }
      if ((colas[a.id] || []).length) lista.appendChild(bloqueCola(a));
      cuerpo.scrollTop = cuerpo.scrollHeight;
      if (hilos || (hablar && tandaPrendida())) refrescarEsperas();
      if (hilos) ponerPastilla();
      /* con el agente trabajando se puede seguir escribiendo (queda en cola) y aparece «Detener» */
      var ocup = !!enCurso[a.id], otra = ocup && !corriendoAca(a.id);   // otra: está respondiendo en otra charla
      if (!modoMic()) enviar.title = mira ? 'Podés escribir cuando ' + a.nombre + ' termine' : otra ? a.nombre + ' está respondiendo otra charla: esto sale cuando termine' : ocup ? 'Dejar en cola (Enter): sale cuando ' + a.nombre + ' termine' : 'Enviar (Enter · Mayús+Enter para otra línea)';
      txt.placeholder = mira ? 'Esperá a que termine…' : otra ? a.nombre + ' está respondiendo otra charla: dejalo en cola…' : ocup ? 'Dejalo en cola…' : invitacion;
      parar.classList.toggle('oculto', !ocup || otra);   // «Detener» solo en la charla que está respondiendo
      parar.disabled = !!cancelando[a.id];
      parar.title = cancelando[a.id] ? 'Deteniendo…' : 'Detener lo que está haciendo ' + a.nombre;
      var sinCharla = !!enCurso[a.id] || mira || !sesiones[a.id] || !msgs.some(function (m) { return m.r === 'u'; });
      /* «Sacar tareas» ya no es un botón fijo: los agentes proponen tareas en la charla (proponer_tarea, delegar). Queda
         como sugerencia debajo de la última respuesta, para el repaso del final, cuando la charla ya tiene sustancia
         (3 idas y vueltas) y no hay nada en curso ni en cola. */
      var idas = msgs.filter(function (m) { return m.r === 'u'; }).length;
      if (!sinCharla && idas >= 3 && !(colas[a.id] || []).length) {
        sug.appendChild(h('button.chip.sug-tareas', { title: 'Repasar la charla y convertir lo pendiente en tareas (para ' + a.nombre + ' o para otros)',
          onclick: function () { App.ChatTareas.abrir(a, sesiones[a.id]); } }, App.icono('reloj'), '¿Sacamos tareas de esta charla?'));
      }
      /* qué se puede hacer después (las propone el agente al cerrar su respuesta): hasta 3, solo debajo de la última y con todo quieto */
      var sg = siguientes[a.id], ultimo = msgs[msgs.length - 1];
      if (!sinCharla && sg && sg.n === msgs.length && ultimo && ultimo.r === 'a' && !ultimo.e && !(colas[a.id] || []).length) {
        var tareasChip = sug.querySelector('.sug-tareas');
        sg.op.forEach(function (o) {
          sug.insertBefore(h('button.chip.sug-sigue', { title: 'Pedírselo a ' + a.nombre, onclick: function () {
            if (txt.value.trim() || adj.hay()) { App.aviso('Tenés algo escrito sin mandar: mandalo o borralo primero.'); return; }
            txt.value = o; mandar();
          } }, o), tareasChip);
        });
        if (tareasChip && sg.op.length >= 2) tareasChip.remove();   // hasta tres a la vez: no se amontonan
      }
      var pend = pendAca(a.id);
      if (pend) lista.appendChild(bloqueTema(pend));   // lo que espera saber su tema: sigue abajo de todo
      /* al final, con la sugerencia ya puesta: si no, queda cortada debajo del borde */
      cuerpo.scrollTop = conservar ? cuerpo.scrollHeight - conservar : cuerpo.scrollHeight;
      conservar = 0;
      revisarBajar();
    }

    /* lo que manda un botón de un aviso (el buen día): como si lo hubieras escrito. false si había algo escrito sin mandar */
    function pedirDesdeAviso(t) {
      if (txt.value.trim() || adj.hay()) { App.aviso('Tenés algo escrito sin mandar: mandalo o borralo primero.'); return false; }
      txt.value = t; mandar();
      return true;
    }
    var leyendo = false;
    function mandar() {
      var t = txt.value.trim();
      if ((!t && !adj.hay()) || leyendo) return;
      if (trayendoSes[a.id] && trayendoSes[a.id] === sesiones[a.id]) { App.aviso('Un segundo: estoy trayendo la charla.'); return; }
      if (ajena(a.id)) { App.aviso(a.nombre + ' todavía está trabajando en esto: escribí cuando termine.'); return; }
      /* después de una pausa se pregunta si lo nuevo sigue con el tema. El mensaje sale del campo enseguida y se ve abajo,
         con «Viendo si es otro tema…», hasta que se sabe a qué charla va; lo que escribas mientras tanto va detrás, a la
         misma. En «Hablar», si es otro, sesión nueva y la charla de antes queda arriba; en las demás se propone (bloqueTema).
         El hilo de un encargo es uno solo: ahí no se pregunta */
      var ult = !hilo && !temaPend[a.id] && !enCurso[a.id] && !(colas[a.id] || []).length && (chats[a.id] || []).length ? ultimoMovimiento(a.id) : null;
      var pausa = ult ? Date.now() / 1000 - ult : 0;
      if (sinPreguntar[sesiones[a.id]]) { delete sinPreguntar[sesiones[a.id]]; ult = null; }
      var preguntar = !!(ult && pausa >= PAUSA_TEMA && t);
      var id = a.id, nombres = adj.nombres(), eleccion = selector.valor();
      leyendo = true;
      adj.leer().then(function (archivos) {
        txt.value = ''; txt.style.height = '';
        delete borradores[id];
        adj.vaciar(); accion();
        var m = { t: t, nombres: nombres, archivos: archivos, eleccion: eleccion, guardar: adj.guardarEnBiblioteca };
        var ya = pendAca(id);
        if (ya) { ya.msgs.push(m); repintar(id); return; }
        if (!preguntar) { salir(m); return; }
        var p = temaPend[id] = { de: sesiones[id], nueva: App.uuid(), msgs: [m], pregunta: false, titulo: '', hablar: hablar };
        repintar(id);
        api.post('/api/charlas/tema', { agent: id, session: p.de, nueva: p.nueva, texto: t, hablar: hablar })
          .then(function (r) { return r && r.sigue === false ? { nuevo: true, titulo: r.titulo || '' } : { nuevo: false }; },
            function () { return { nuevo: hablar && pausa > VIEJA }; })   // si falla: en Hablar decide el tiempo; en las demás, sigue
          .then(function (d) {
            if (temaPend[id] !== p) return;
            if (d.nuevo && !hablar) { p.pregunta = true; p.titulo = d.titulo; repintar(id); return; }
            resolverTema(id, d.nuevo);
          });
      }).catch(function (e) {
        adj.error.textContent = e.message;
      }).then(function () { leyendo = false; });
    }
    /* lo que espera saber su tema, abajo de todo: mientras se ve, «Viendo si es otro tema…»; si es otro (fuera de Hablar),
       la pregunta con «Nueva charla» y «Seguir acá» */
    function bloqueTema(p) {
      var caja = h('div.tema-espera', p.msgs.map(burbujaEspera));
      if (!p.pregunta) caja.appendChild(h('div.tema-viendo', 'Viendo si es otro tema…'));
      else caja.appendChild(h('div.tema-pregunta', { role: 'note' },
        h('p', p.titulo ? ['Parece otro tema: ', h('b', p.titulo), '. ¿Empezamos una charla nueva?'] : 'Parece otro tema. ¿Empezamos una charla nueva?'),
        h('div.tema-pregunta-acc',
          h('button.btn.chico.primario', { type: 'button', onclick: function () { resolverTema(a.id, true); } }, App.icono('mas'), 'Nueva charla'),
          h('button.btn.chico', { type: 'button', onclick: function () { resolverTema(a.id, false); } }, 'Seguir acá'))));
      return caja;
    }
    /* ya se sabe a qué charla va lo que esperaba: a una nueva (con el título del tema) o a la de antes */
    function resolverTema(id, nuevo) {
      var p = temaPend[id]; if (!p) return;
      delete temaPend[id];
      /* si mientras se veía el tema cambiaste de charla (Hablar), va a la que tenés abierta */
      if (sesiones[id] === p.de) {
        if (nuevo) {
          temaNuevo(id, p.nueva);
          if (p.titulo) {
            temaTitulo[p.nueva] = p.titulo;
            if (!p.hablar) api.post('/api/charlas/tema', { agent: id, poner: true, nueva: p.nueva, titulo: p.titulo }).catch(function () {});
          }
          if (!p.hablar && actual === id && App.modoDerecho() === 'agente') { pestana = 'chat'; pintar(); }   // título y charla nuevos
        } else tocada[p.de] = Date.now() / 1000;
      }
      p.msgs.forEach(salir);
    }
    /* el mensaje que espera saber su tema: como uno tuyo, más tenue */
    function burbujaEspera(m) {
      return h('div.msg.u.en-espera', m.t || 'Te paso estos archivos.', m.nombres.length ? App.Adjuntos.chips(m.nombres) : null);
    }
    function salir(m) {
      var id = a.id;
      if (!sesiones[id]) {
        sesiones[id] = App.uuid();
        guardarEleccion(sesiones[id], eleccionDe('nueva:' + id)); guardarEleccion('nueva:' + id, null);
      }
      m.sesion = sesiones[id];
      tocada[m.sesion] = Date.now() / 1000;
      alMandarCorreccion(id, m.t);
      // el agente está ocupado: queda en la cola y sale solo cuando termine
      if (enCurso[id]) { (colas[id] = colas[id] || []).push(m); repintar(id); }
      else enviarMensaje(id, m);
    }

    repintarChat = { id: a.id, fn: function () { if (lista.isConnected) render(); } };
    if (App.Nav && App.Nav.precargarCharlas) App.Nav.precargarCharlas(a.id);   // sus otras charlas, por detrás
    if (chats[a.id]) { render(); ponerAlDia(a.id); }   // se ve lo que había y, si cambió algo mientras tanto, se repinta
    else {
      lista.appendChild(App.cargando('Trayendo la charla…'));
      api.get('/api/historial', { agent: a.id }).then(function (r) {
        if (r.session) sesiones[a.id] = r.session;
        chats[a.id] = (r.msgs || []).map(function (m) { return { r: m.r, t: m.t, e: !!m.e }; }); anotarSiguientes(a.id, r);
        fijarCtx(a.id, r.session, r.contexto);
        if (App.Nav) App.Nav.pintarLista();    // ya se sabe qué charla es: se marca en la lista
        if (actual === a.id) repintarLado('charlas');   // y en Detalles (si no, queda «Nueva charla» aunque estés en la última)
        return cargarConsultas(a.id).then(function () { if (actual === a.id && pestana === 'chat') render(); });
      }).catch(function () { chats[a.id] = []; render(); });
    }
    /* en el celular no: el foco solo no abre el teclado y el campo queda tomado sin que lo hayas tocado */
    if (!App.tactil()) setTimeout(function () { txt.focus(); }, 60);
  }

  /* la charla de una corrida (una tarea, un paso de flujo, un encargo): arriba, de dónde viene, y el camino de vuelta a
     su corrida o su tarea, así no hay que buscarla */
  function renglonOrigen(a) {
    var o = App.Nav.origenCharla ? App.Nav.origenCharla(a.id, function () { repintar(a.id); }) : null;
    if (!o) return null;
    var flujo = o.tipo === 'flujo', tarea = !o.tipo;
    var ir = flujo && o.corrida && App.Flujos ? { texto: 'Ver la corrida', fn: function () { App.Flujos.verCorrida(o.corrida); } }
      : tarea && o.existe ? { texto: 'Ver la tarea', fn: function () { verTarea(o.id); } } : null;
    return h('div.charla-origen', App.icono(flujo ? 'flujo' : 'reloj'),
      h('span.charla-origen-txt', (flujo ? 'Paso de flujo · ' : tarea ? 'Tarea · ' : '') + o.nombre),
      ir ? h('button.enlace', { type: 'button', onclick: ir.fn }, ir.texto) : null);
  }
  function ocupado(id, si) {
    if (si) { enCurso[id] = true; App.E.ocupados[id] = true; } else { delete enCurso[id]; delete App.E.ocupados[id]; }
    App.Oficina.ocupado(id, si);
    if (App.Actividad) App.Actividad.repintar();
    App.marcarEstados();
  }

  /* ---------------- perfil ---------------- */
  function pintarPerfil(a, cuerpo, pie) {
    var cont = h('div.cuerpo-panel'), pieZona = h('div');
    cuerpo.appendChild(cont); pie.appendChild(pieZona);
    /* lo último que se vio se muestra al instante; si al llegar lo nuevo cambió, se rearma, salvo que ya estés escribiendo */
    var k = 'agente-perfil:' + a.id, previo = App.recordar.ver(k), tocado = false;
    cont.addEventListener('input', function () { tocado = true; });
    cont.addEventListener('change', function () { tocado = true; });
    function mostrar(r) {
      var datos = Object.assign({}, r.agente, { prompt: r.prompt, description: r.description || (r.agente && r.agente.description) });
      var ed = App.EditorAgente(datos, { editar: true });
      ed.el.classList.add('editor-angosto');   // la columna del costado es angosta: el retrato arriba, más chico
      var err = h('div.error-txt');
      App.add(App.vaciar(cont), ed.el, App.Hechos ? App.Hechos.seccionAgente(a) : null, App.Secretaria ? App.Secretaria.seccion(a) : null, err);
      /* se guarda solo, como los menús: al salir de un campo de texto o al tocar un control (deslizador, departamento,
         apariencia, temas). Solo si algo cambió y está completo; si falta algo, se dice y se espera. Sin repintar (no se
         pierde el foco): la cabecera toma el nombre nuevo. */
      var url = '/api/agentes/' + encodeURIComponent(a.id);
      function valorSinId() { var v = ed.valor(); delete v.id; return v; }
      var ultimo = JSON.stringify(valorSinId()), reloj = null, cola = Promise.resolve();
      function revisar(campo) { clearTimeout(reloj); reloj = setTimeout(function () { guardarSiCambio(campo); }, 350); }
      function guardarSiCambio(campo) {
        var v = valorSinId(), js = JSON.stringify(v);
        if (js === ultimo) return;
        var m = ed.validar(); if (m) { err.textContent = m + ' No se guardó.'; return; }
        err.textContent = '';
        var antes = JSON.parse(ultimo); ultimo = js;
        cola = cola.then(function () {
          return App.guardando(function () {
            return api.patch(url, v).then(function (r2) {
              ultimo = js;
              App.actualizar(r2.oficina);
              App.recordar.poner(k, Object.assign({}, r, { agente: Object.assign({}, r.agente, v), prompt: v.prompt, description: v.description }));
              document.querySelectorAll('.agente-cab .cab-tit').forEach(function (t) { if (actual === a.id) { t.textContent = v.nombre; t.title = v.nombre; } });
              App.guardado(textoCambio(antes, v), function () {
                App.guardando(function () {
                  return api.patch(url, antes).then(function (r3) {
                    App.actualizar(r3.oficina);
                    if (actual === a.id && viendo('perfil') && cont.isConnected) { tocado = false; return api.get(url).then(function (r4) { App.recordar.poner(k, r4); mostrar(r4); }); }
                  });
                });
              });
            });
          }, { campo: campo || null, alFallar: function () { ultimo = JSON.stringify(antes); } });
        });
      }
      ed.el.addEventListener('change', function (e) { revisar(/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range' ? e.target : null); });
      /* los menús de elegir (departamento) se abren fuera del editor: se escucha en todo el documento mientras se ve */
      document.addEventListener('click', function alTocar() {
        if (!ed.el.isConnected) { document.removeEventListener('click', alTocar, true); return; }
        revisar(null);
      }, true);
      ed.el.addEventListener('keyup', function (e) { if (e.key === 'Enter') revisar(null); });
      /* despedirlo es lo destructivo: va en «⋯», en rojo */
      App.add(App.vaciar(pieZona), App.acciones(null, null, { mas: [{ texto: 'Despedir a ' + a.nombre, icono: 'papelera', peligro: true, accion: function () { despedir(a); } }] }));
    }
    /* qué cambió, para la tostada: «Nombre guardado.», «Instrucciones guardadas.»… o «Perfil guardado.» si fue más de una cosa */
    function textoCambio(antes, v) {
      var NOMBRES = { nombre: 'Nombre guardado', rol: 'Rol guardado', departamento: 'Departamento guardado', description: 'Descripción guardada',
        prompt: 'Instrucciones guardadas', modelo: 'Modelo guardado', esfuerzo: 'Esfuerzo guardado', sabeDe: '«Sabe de» guardado',
        chips: 'Pedidos sugeridos guardados', avatar: 'Apariencia guardada' };
      var cambios = Object.keys(NOMBRES).filter(function (c) { return JSON.stringify(antes[c]) !== JSON.stringify(v[c]); });
      return (cambios.length === 1 ? NOMBRES[cambios[0]] : 'Perfil guardado') + '.';
    }
    if (previo) mostrar(previo); else cont.appendChild(App.cargando('Trayendo el perfil…'));
    api.get('/api/agentes/' + encodeURIComponent(a.id)).then(function (r) {
      var cambio = App.recordar.poner(k, r);
      if (actual !== a.id || !viendo('perfil') || !cont.isConnected) return;
      if (!previo || (cambio && !tocado)) mostrar(r);
    }).catch(function (e) { if (!previo) App.vaciar(cont).appendChild(App.avisoCaja('error', e.message)); });
  }


  /* «En la oficina»: permisos que se prenden y apagan (coordinador/a). Cada uno conserva los demás permisos y se guarda al
     tocarlo, con «Deshacer». Leer WhatsApp e Instagram están en «Conectores de la oficina» (pintarPermisos). */
  function seccionOficina(a) {
    var id = a.id;
    function fila(permiso, titulo, sub, siTxt, noTxt) {
      var sw = App.interruptor(((App.agente(id) || a).permisos || []).indexOf(permiso) >= 0, function (si) {
        var ag = App.agente(id) || a, antes = (ag.permisos || []).slice();
        function poner(lista) { return api.patch('/api/agentes/' + encodeURIComponent(id), { permisos: lista }).then(function (r) { App.actualizar(r.oficina); }); }
        App.guardando(function () {
          return poner(antes.filter(function (x) { return x !== permiso; }).concat(si ? [permiso] : [])).then(function () {
            sw.poner(si);
            App.guardado(si ? siTxt : noTxt, function () { App.guardando(function () { return poner(antes).then(function () { sw.poner(antes.indexOf(permiso) >= 0); }); }); });
          });
        }, { alFallar: function () { sw.poner(!si); } });
      }, titulo);
      return [titulo, sw, { ayuda: sub }];
    }
    /* una caja agrupada, como Ajustes: cada permiso con su ayuda y el interruptor a la derecha */
    return App.seccion('En la oficina', App.grupoForm([
      fila('coordinador', 'Coordinador/a', 'Ve el trabajo de todos y reparte encargos', a.nombre + ' coordina la oficina.', a.nombre + ' ya no coordina.')]));
  }

  /* Quien atiende la secretaría ya lee los chats de su fuente WhatsApp sin el permiso: en vez de un «No» (que parece «no
     puede»), la fila dice que lee por la secretaría, cuántos chats y desde dónde se eligen. Si además tiene el permiso (de
     antes), queda el control normal para poder sacárselo. Devuelve la bajada, o null. */
  function whatsAppPorSecretaria(a) {
    var sec = (App.E.oficina || {}).secretaria;
    if (!sec || sec.agente !== a.id || ((App.agente(a.id) || a).permisos || []).indexOf('whatsapp') >= 0) return null;
    var f = (sec.fuentes || []).filter(function (x) { return x && x.id === 'whatsapp'; })[0];
    if (!f) return null;
    var n = (f.chats || []).length;
    return 'Lee por la secretaría · ' + (f.todos ? 'todos los chats que se leen' : n === 0 ? 'ningún chat todavía' : n === 1 ? '1 chat' : n + ' chats');
  }

  function despedir(a) {
    App.confirmar('¿Despedir a ' + a.nombre + '?', 'Deja de estar en la oficina. Su archivo de agente se archiva (no se borra) y sus notas quedan en la carpeta de conocimiento.', 'Despedir', true).then(function (si) {
      if (!si) return;
      api.del('/api/agentes/' + encodeURIComponent(a.id)).then(function (r) {
        App.cerrarDerecho();
        App.actualizar(r.oficina);
        App.aviso(a.nombre + ' ya no está en la oficina.');
      }).catch(App.fallo);
    });
  }

  /* ---------------- permisos (docs/plan-creador-flujos.md §12, docs/plan-ui-presentacion.md §3 y §4) ----------------
     Lo que puede hacer, agrupado por cuánto te consulta: «En la oficina» (coordinador/a), «Sin preguntarte» (dónde
     escribe, qué comandos corre, qué hace solo), «Te consulta antes» y los conectores, por origen: los de la oficina
     (WhatsApp, Instagram) y los de tu cuenta de Claude. Lo que sabe hacer (skills y
     MCP) está en «Habilidades». Todo se guarda al cambiarlo (PATCH + «Guardado · Deshacer»). Las reglas crudas
     («Bash(git pull:*)») solo van en el title. */
  var sondeoPermisos = null;

  /* un guardado a la vez: cada uno arma su cuerpo con lo último que quedó guardado. `repintar` se llama si hay que volver atrás. */
  function guardador(id, repintar) {
    var cola = Promise.resolve(), url = '/api/agentes/' + encodeURIComponent(id);
    return function (armar, texto, previo) {
      cola = cola.then(function () {
        return App.guardando(function () {
          var cuerpoPatch = armar(); if (!cuerpoPatch) return null;
          return api.patch(url, cuerpoPatch).then(function (r) {
            App.actualizar(r.oficina);
            App.guardado(texto, previo ? function () {
              App.guardando(function () { return api.patch(url, previo).then(function (r2) { App.actualizar(r2.oficina); repintar(); }); });
            } : null);
          });
        }, { alFallar: repintar });
      });
    };
  }
  function copia(x) { return JSON.parse(JSON.stringify(x)); }
  function grupoPerm(titulo, contenido) { return h('div.perm-grupo', h('div.perm-grupo-tit', titulo), contenido); }

  function pintarPermisos(a, cuerpo) {
    var id = a.id, cont = h('div.perm');
    cuerpo.appendChild(cont);
    function vigente() { return actual === id && viendo('permisos') && cont.isConnected; }
    function ag() { return App.agente(id) || a; }
    var lim = ag().limites || {};
    var solo = (lim.solo || []).slice(), proponer = (lim.proponer || []).slice();
    var reglas = (ag().reglas || []).slice();
    var catalogo = null, carpetaEnt = '';
    var global = ((App.E.estado && App.E.estado.conectores_agentes) || 'por_agente') === 'todos';
    var zonaReglas = h('div'), zonaConectores = h('div');
    var guardar = guardador(id, function () { if (vigente()) pintar(); });

    function nombreServ(n) { return App.Ajustes.nombreServidor(n); }

    /* permisos que le diste con «Siempre» al responder un pedido (permisos.js): acá solo se quitan */
    function quitarReglas(crudas, texto) {
      var previo = { reglas: copia(ag().reglas || reglas) };
      reglas = reglas.filter(function (r) { return crudas.indexOf(r) < 0; });
      guardar(function () { return { reglas: reglas.slice() }; }, texto, previo);
    }
    function chipsDeReglas(tipos, vacio, fijos) {
      var grupos = App.humano.reglas(reglas).filter(function (g) { return tipos.indexOf(g.tipo) >= 0; });
      var items = grupos.map(function (g) { return g.texto; });
      function grupoDe(t) { return grupos.filter(function (g) { return g.texto === t; })[0]; }
      if (!items.length && !(fijos && fijos.length)) return h('div.ayuda', vacio);
      return App.chipsEditables(items, { agregar: false, fijos: fijos,
        titulo: function (t) { var g = grupoDe(t); return g ? g.reglas.join(' · ') : t; },
        alCambiar: function (lista, c) {
          if (!c || c.quitado === undefined) return;
          var g = grupoDe(c.quitado); if (!g) return;
          quitarReglas(g.reglas, 'Permiso quitado.');
          pintarReglas();
        } });
    }
    function pintarReglas() {
      App.vaciar(zonaReglas);
      var hay = App.humano.reglas(reglas).some(function (g) { return g.tipo === 'conector' || g.tipo === 'otro'; });
      App.add(zonaReglas,
        grupoPerm('Escribe en', chipsDeReglas(['escribir'], '', [
          { texto: 'Sus notas', title: 'conocimiento/agentes/' + id + '.md', icono: 'candado', accion: function () { irPestana('notas'); } },
          { texto: 'Sus entregas', title: carpetaEnt || ('archivos/entregables/' + id + '/'), icono: 'candado', accion: function () { irPestana('archivos'); } }])),
        grupoPerm('Corre', chipsDeReglas(['correr'], 'Ninguno: te pide permiso y con «Siempre» queda acá.')),
        hay ? grupoPerm('Otros que guardaste con «Siempre»', chipsDeReglas(['conector', 'otro'], '')) : null);
    }

    /* conectores de la oficina: WhatsApp e Instagram (por ahora solo leen; cada uno es un permiso del agente, `permisos`,
       con No · Leer) y los MCP agregados (conectores-mcp.ts: como los de Claude, `conectores`, con No · Leer · Actuar) */
    function cambiarPermiso(permiso, si, texto) {
      var antes = copia(ag().permisos || []);
      guardar(function () { return { permisos: (ag().permisos || []).filter(function (x) { return x !== permiso; }).concat(si ? [permiso] : []) }; },
        texto, { permisos: antes });
    }

    /* «todos» es una línea; por agente, un renglón por servidor con No · Leer · Actuar (los de Claude y los MCP agregados) */
    function nivelActual(s) {
      var o = (ag().conectores || []).filter(function (c) { return c.servidor === s.nombre; })[0] || { leer: [], actuar: [] };
      var tiene = function (tipo) { return App.Ajustes.delTipo(s, tipo).filter(function (n) { return (o[tipo] || []).indexOf(n) >= 0; }).length; };
      if (s._viejo) return (o.actuar || []).length ? 'actuar' : (o.leer || []).length ? 'leer' : 'no';
      return tiene('actuar') ? 'actuar' : tiene('leer') ? 'leer' : 'no';
    }
    function cambiarConector(s, nivel) {
      var previo = { conectores: copia(ag().conectores || []) };
      var t = { leer: nivel !== 'no', actuar: nivel === 'actuar' };
      var porServ = {}; porServ[s.nombre] = t;
      guardar(function () { return { conectores: App.Ajustes.nuevosConectores(ag(), catalogo.servidores, porServ) }; },
        tituloServ(s) + ': ' + (nivel === 'no' ? 'sin acceso' : nivel === 'leer' ? 'solo leer' : 'leer y actuar') + '.', previo);
    }
    function tituloServ(s) { return s.titulo || nombreServ(s.nombre); }
    var esMCP = function (s) { return s.origen === 'mcp' || /^ofi_/.test(s.nombre); };
    /* un renglón de un conector con herramientas (de Claude o MCP agregado) */
    function filaConector(s) {
      var hayLeer = s._viejo || App.Ajustes.delTipo(s, 'leer').length, hayActuar = s._viejo || App.Ajustes.delTipo(s, 'actuar').length;
      var control = null, sub = null;
      if (!s.disponible) sub = s._viejo ? 'Ya no aparece en tus conectores' : esMCP(s) ? 'No anda · revisalo en Ajustes › Conectores' : 'No disponible · conectalo en claude.ai';
      else {
        var ops = [{ valor: 'no', titulo: 'No' }];
        if (hayLeer) ops.push({ valor: 'leer', titulo: 'Leer' });
        if (hayActuar) ops.push({ valor: 'actuar', titulo: 'Actuar', sub: hayLeer ? 'Leer y actuar. Actuar siempre pide tu aprobación' : 'Actuar siempre pide tu aprobación' });
        control = App.elegir({ forma: 'segmento', etiqueta: tituloServ(s), opciones: ops, valor: nivelActual(s), alCambiar: function (v) { cambiarConector(s, v); } });
      }
      return App.fila({ marca: 'enchufe', titulo: tituloServ(s), sub: sub, principal: control });
    }
    /* los conectores con herramientas que se le ofrecen: los que habilita la oficina y los asignados que ya no aparecen */
    function conectoresOfrecidos() {
      var iaOf = (App.E.oficina && App.E.oficina.ia) || {};
      var habilitado = function (n) { return !iaOf.conectores || iaOf.conectores.some(function (x) { return normServ(x) === normServ(n); }); };
      var todosServs = (catalogo && catalogo.servidores) || [], asig = ag().conectores || [];
      // los que la oficina no habilita no se ofrecen (Ajustes › Skills y MCP)
      var servs = todosServs.filter(function (s) { return habilitado(s.nombre); });
      // servidores asignados que ya no aparecen en el catálogo: se muestran apagados y se conservan
      var extra = asig.filter(function (c) { return habilitado(c.servidor) && !todosServs.some(function (s) { return s.nombre === c.servidor; }); })
        .map(function (c) { return { nombre: c.servidor, disponible: false, herramientas: [], _viejo: c }; });
      return { lista: servs.concat(extra), fuera: todosServs.length - servs.length };
    }

    var TIT_CLAUDE = 'Conectores de tu cuenta de Claude';
    function pintarConectores() {
      App.vaciar(zonaConectores);
      var tieneP = function (p) { return (ag().permisos || []).indexOf(p) >= 0; };
      var nombre = ag().nombre;
      function filaPropio(permiso, titulo, icono, sub, extra) {
        var ctl = extra || App.elegir({ forma: 'segmento', etiqueta: titulo, opciones: [{ valor: 'no', titulo: 'No' }, { valor: 'leer', titulo: 'Leer' }],
          valor: tieneP(permiso) ? 'leer' : 'no', alCambiar: function (v) {
            cambiarPermiso(permiso, v === 'leer', v === 'leer' ? nombre + ' puede leer ' + titulo + '.' : nombre + ' ya no lee ' + titulo + '.');
          } });
        return App.fila({ marca: icono, titulo: titulo, sub: sub, principal: ctl });
      }
      var porSec = whatsAppPorSecretaria(a);
      var propios = [
        filaPropio('whatsapp', 'WhatsApp', 'charla', porSec || 'Los chats que elegiste',
          porSec ? h('button.btn.chico.fantasma', { type: 'button', onclick: function () { App.Ajustes.abrir('secretaria'); } }, 'Elegir chats') : null),
        filaPropio('instagram', 'Instagram', 'camara', 'Cuentas públicas, por Apify')];
      var of = conectoresOfrecidos();
      if (!global) of.lista.filter(esMCP).forEach(function (s) { propios.push(filaConector(s)); });
      var ir = h('button.btn.chico.fantasma', { type: 'button', onclick: function () { App.Ajustes.abrir('conectores'); } }, 'Ajustes');
      App.add(zonaConectores, App.seccion('Conectores de la oficina', [App.caja(propios),
        h('div.ayuda', 'Andan con cualquier motor. Se conectan en Ajustes › Conectores; ahí también se agregan servidores MCP.')], { accion: ir }));

      var todosBtn = h('button.btn.chico.fantasma', { onclick: function () { App.Ajustes.abrir('conectores'); } }, 'Todos');
      if (global) {
        App.add(zonaConectores, App.seccion('Los demás conectores', App.caja(App.fila({ marca: 'enchufe', titulo: 'Usa todos los conectados',
          sub: 'Los de tu cuenta de Claude y los MCP agregados: está elegido para toda la oficina' })), { accion: todosBtn }));
        return;
      }
      App.add(zonaConectores, App.notaSoloClaude('Los conectores de claude.ai son de tu cuenta de Claude: lo que elijas vale cuando vuelvas a Claude Code.'));
      if (!catalogo) { zonaConectores.appendChild(App.seccion(TIT_CLAUDE, App.cargando('Trayendo tus conectores…'))); return; }
      var deClaude = of.lista.filter(function (s) { return !esMCP(s); });
      var fuera = of.fuera;
      App.add(zonaConectores, App.seccion(TIT_CLAUDE, [
        catalogo.detectando ? App.avisoCaja('info', 'Mirando tus conectores de claude.ai… puede tardar un minuto.', { giro: true }) : null,
        deClaude.length ? App.caja(deClaude.map(filaConector)) : catalogo.detectando ? null : h('div.ayuda', fuera ? 'La oficina no habilita ningún conector de Claude.' : 'No hay conectores detectados. Conectalos en claude.ai y actualizá la lista en Ajustes › Conectores.'),
        of.lista.length ? h('div.ayuda', 'Actuar (mandar, publicar, crear) siempre queda como propuesta que aprobás vos.') : null,
        fuera ? h('div.ayuda', (fuera === 1 ? 'Hay 1 conector que la oficina no habilita. ' : 'Hay ' + fuera + ' conectores que la oficina no habilita. '),
          h('button.enlace', { type: 'button', onclick: function () { App.Ajustes.abrir('habilitados'); } }, 'Cambiarlo')) : null],
        { accion: todosBtn }));
    }

    function cargarCatalogo() {
      clearTimeout(sondeoPermisos);
      api.get('/api/conectores').then(function (r) {
        if (!vigente()) return;
        catalogo = r; App.Ajustes.recordarTitulos(r.servidores); pintarConectores();
        if (r.detectando) sondeoPermisos = setTimeout(function () { if (vigente()) cargarCatalogo(); }, 2000);
      }).catch(function () { if (vigente()) { catalogo = { servidores: [] }; pintarConectores(); } });
    }

    function guardarLimites() {
      var l = ag().limites || {};
      guardar(function () { return { limites: { solo: solo.slice(), proponer: proponer.slice() } }; }, 'Guardado.',
        { limites: { solo: copia(l.solo || []), proponer: copia(l.proponer || []) } });
    }
    var chipsSolo = App.chipsEditables(solo, { placeholder: 'Algo que puede hacer sin preguntarte', max: 12, largo: 300, alCambiar: guardarLimites });
    /* mandar mails, publicar y gastar siempre quedan como propuesta: se ven fijos */
    var siempre = 'Siempre queda como propuesta que aprobás vos';
    var chipsProponer = App.chipsEditables(proponer, { placeholder: 'Algo que te tiene que consultar antes', max: 12, largo: 300, alCambiar: guardarLimites,
      fijos: [{ texto: 'Mandar mails', icono: 'mail', title: siempre }, { texto: 'Publicar', icono: 'enviar', title: siempre }, { texto: 'Gastar', icono: 'escudo', title: siempre }] });

    App.add(cont,
      seccionOficina(a),
      App.Secretos ? App.Secretos.seccionAgente(a) : null,
      App.seccion('Sin preguntarte', [zonaReglas, grupoPerm('Hace', chipsSolo)]),
      App.seccion('Te consulta antes', chipsProponer),
      zonaConectores);
    pintarReglas(); pintarConectores();
    if (!global) cargarCatalogo();
    api.get('/api/biblioteca/entregables', { agente: id }).then(function (r) {
      if (vigente() && r.carpeta) { carpetaEnt = String(r.carpeta); pintarReglas(); }
    }).catch(function () {});
  }

  function normServ(n) { var t = String(n || '').trim().toLowerCase(); return t.indexOf('claude.ai ') === 0 ? t.slice(10).trim() : t; }

  /* ---------------- habilidades ----------------
     Lo que sabe hacer: sus skills propias (skills-propias.js, con las que te propone arriba) y qué skills y servidores MCP de
     Claude Code recibe: hereda lo que habilita la oficina o elige dentro de eso (PATCH skills/mcp; null = hereda). */
  function pintarHabilidades(a, cuerpo) {
    var id = a.id, cont = h('div.perm');
    App.add(cuerpo, App.notaSoloClaude('Con OpenCode usa sus skills propias; las skills y MCP de tu Claude Code, no.'));
    cuerpo.appendChild(cont);
    function vigente() { return actual === id && viendo('habilidades') && cont.isConnected; }
    function ag() { return App.agente(id) || a; }
    var zonaHab = h('div'), abiertos = {}, cat = null;
    var guardar = guardador(id, function () { if (vigente()) pintar(); });
    function nombreServ(n) { return App.Ajustes.nombreServidor(n); }

    function pintarHabilitados() {
      App.vaciar(zonaHab);
      var iaOf = (App.E.oficina && App.E.oficina.ia) || {};
      function fila(clave, titulo, catalogoTipo, sub, nombreOp) {
        var deOficina = iaOf[clave];
        var base = deOficina ? deOficina.slice() : (catalogoTipo || []).slice();
        var ops = App.Ajustes.opcionesNombres(base);
        if (nombreOp) ops.forEach(nombreOp);
        var v = ag()[clave];
        var resumen = v ? (v.length ? (v.length === 1 ? '1 elegido' : v.length + ' elegidos') : 'Ninguno')
          : deOficina ? (deOficina.length === 1 ? 'El de la oficina' : 'Los ' + deOficina.length + ' de la oficina') : 'Todos los instalados';
        var boton = h('button.btn.chico', { 'aria-expanded': String(!!abiertos[clave]), onclick: function () { abiertos[clave] = !abiertos[clave]; pintarHabilitados(); } },
          resumen, h('span.abre-chev' + (abiertos[clave] ? '.girado' : ''), App.icono('abajo')));
        var renglon = App.fila({ titulo: titulo, sub: sub, principal: boton });
        if (!abiertos[clave]) return renglon;
        var el = App.Ajustes.selector({ etiqueta: titulo, opciones: ops, valor: v,
          vacio: deOficina ? 'La oficina no habilita ninguno.' : 'No hay nada instalado en tu Claude Code.',
          todo: { titulo: 'Hereda de la oficina', sub: deOficina ? 'Usa los ' + deOficina.length + ' que habilita la oficina' : 'Usa todos los que habilita la oficina' },
          algunas: { titulo: 'Solo los que elijas', sub: 'Dentro de lo que habilita la oficina' },
          alCambiar: function (nv) {
            var antes = ag()[clave];
            var previo = {}; previo[clave] = antes === undefined ? null : copia(antes);
            guardar(function () { var c = {}; c[clave] = nv; return c; },
              titulo + ': ' + (nv ? (nv.length ? 'solo ' + nv.length + ' de la lista' : 'nada') : 'hereda de la oficina') + '.', previo);
          } });
        return [renglon, h('div.ficha-abierto', el)];
      }
      App.add(zonaHab, App.seccion('De Claude Code', [
        App.caja([].concat(fila('skills', 'Skills', cat.skills, 'Menos skills, menos tokens'),
          fila('mcp', 'Servidores MCP', cat.mcp, null, function (o) { o.titulo = nombreServ(o.sub.replace(/^plugin:[^:]+:/, '')); }))),
        h('div.ayuda', 'Lo que la oficina no habilita no aparece. ',
          h('button.enlace', { type: 'button', onclick: function () { App.Ajustes.abrir('habilitados'); } }, 'Cambiarlo'))]));
    }
    App.add(cont, App.SkillsPropias ? App.SkillsPropias.seccion(ag()) : null, zonaHab);
    zonaHab.appendChild(App.seccion('De Claude Code', App.cargando('Trayendo lo que tenés en Claude Code…')));
    api.get('/api/skills').then(function (r) { if (vigente()) { cat = r; pintarHabilitados(); } })
      .catch(function () { if (vigente()) { cat = { skills: [], mcp: [] }; pintarHabilitados(); } });
  }

  /* ---------------- memoria (la pestaña «Memoria»: memoria-agente.js) ---------------- */
  function pintarNotas(a, cuerpo) {
    if (App.MemoriaAgente) App.MemoriaAgente.pintar(a, cuerpo, function () { return actual === a.id; });
  }

  /* ---------------- archivos que guardó (su carpeta de entregables) ---------------- */
  function pintarArchivos(a, cuerpo, pie) {
    var ent = h('div'), pieZona = h('div');
    cuerpo.appendChild(h('div.cuerpo-panel', App.seccion('Archivos que guardó', ent)));
    pie.appendChild(pieZona);
    var k = 'agente-archivos:' + a.id, previo = App.recordar.ver(k);
    function mostrar(r) {
      App.vaciar(ent); App.vaciar(pieZona);
      if (r.carpeta) App.add(pieZona, App.acciones(null, h('button.btn', { title: r.carpeta, onclick: function () {
        if (App.nativo.disco && App.E.carpeta) App.nativo.revelar(App.E.carpeta.replace(/\/$/, '') + '/' + r.carpeta);
        else App.Nav.ir('#/archivos/carpeta/' + r.carpeta.split('/').map(encodeURIComponent).join('/'));
      } }, App.icono('carpeta'), App.nativo.disco ? 'Mostrar ' + App.nativo.enExplorador : 'Ver la carpeta')));
      if (!r.entregables || !r.entregables.length) { ent.appendChild(App.vacio('carpeta', 'Todavía no guardó archivos', 'Cuando ' + a.nombre + ' guarde trabajos, aparecen acá (' + r.carpeta + ').')); return; }
      ent.appendChild(App.caja(r.entregables.map(function (x) {
        return App.fila({ marca: 'parte', titulo: x.nombre, sub: App.tam(x.tam || 0), mas: App.menuEntregable(a.id, x),
          alTocar: function () { api.get('/api/biblioteca/entregable', { agente: a.id, ruta: x.ruta }).then(App.abrirContenido).catch(App.fallo); } });
      })));
    }
    if (previo) mostrar(previo); else ent.appendChild(App.cargando('Trayendo sus archivos…'));
    api.get('/api/biblioteca/entregables', { agente: a.id }).then(function (r) {
      if (App.recordar.poner(k, r) && ent.isConnected) mostrar(r);
    }).catch(function () { if (!previo) App.vaciar(ent).appendChild(App.avisoCaja('error', 'No pude leer sus archivos.')); });
  }

  /* ---------------- tareas programadas ---------------- */
  var DIAS = [[1, 'L', 'Lunes'], [2, 'M', 'Martes'], [3, 'X', 'Miércoles'], [4, 'J', 'Jueves'], [5, 'V', 'Viernes'], [6, 'S', 'Sábado'], [7, 'D', 'Domingo']];
  var DIAS_CORTO = ['', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
  var sondeoTareas = null;

  function zonaSistema() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }
  function textoDias(dias) {
    var d = (dias || []).slice().sort().join(',');
    if (d === '1,2,3,4,5') return 'Lun a vie';
    if (d === '1,2,3,4,5,6,7') return 'Todos los días';
    if (d === '6,7') return 'Fines de semana';
    return (dias || []).slice().sort().map(function (n) { return DIAS_CORTO[n]; }).join(', ');
  }
  /* fecha corta en la zona de la tarea (si no se puede, en la del sistema) */
  function fechaCorta(iso, zona, conDia) {
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d)) return '';
    var op = { day: 'numeric', month: 'short' };
    if (conDia) op.weekday = 'short';
    if (zona) op.timeZone = zona;
    var dia; try { dia = d.toLocaleDateString('es', op); } catch (e) { delete op.timeZone; dia = d.toLocaleDateString('es', op); }
    return dia + ', ' + App.hora(d, zona);
  }
  var CUANDO_CORREN = 'Corren mientras Oficina está abierta (aunque cierres la ventana). Si la app estuvo cerrada, una que se repite se pone al día al abrirla, hasta 12 horas después de su hora; una de una sola vez se hace igual, aunque sea tarde.';
  /* estado en una insignia, y qué es lo que hay que hacer: reintentar, ver el pedido de permiso o nada */
  function estadoTarea(t, activa, hecha) {
    var u = t.ultima;
    if (t.corriendo) return { ins: App.estado('trabajando'), texto: 'Trabajando ahora' };
    if (u && u.estado === 'esperando_permiso') return { ins: App.estado('te_espera'), verPedido: true, texto: 'Frenó: necesita tu permiso para seguir' };
    if (hecha) return { ins: App.estado('listo') };
    if (!activa) return { ins: App.estado('en_pausa') };
    /* la que espera algo: mientras no pasa, «Esperando» (sus revisiones no son corridas de la tarea) */
    if (t.tipo === 'espera' && !(t.espera || {}).ocurrio) return { ins: App.estado('por_empezar', { texto: 'Esperando' }) };
    if (u && u.estado === 'error') return { ins: App.estado('fallo'), reintentar: true, texto: 'La última vez falló' + (u.error ? ': ' + u.error : '.') };
    if (!u) return { ins: App.estado('por_empezar') };
    return { ins: App.estado('listo') };
  }
  /* la que espera: en qué quedó */
  function estadoEspera(t, activa, hecha) {
    var e = t.espera || {}, a = App.agente(t.agente);
    if (hecha) return 'Pasó y se hizo el ' + fechaCorta(t.hecha, t.zona, false) + '. Su entrega está en Entregas.';
    if (t.corriendo) return 'Pasó: haciéndola ahora…';
    if (e.vencio) return 'Dejó de esperar el ' + App.textoDiaCorto(e.hasta) + ': no pasó.';
    if (e.ocurrio) return 'Pasó: se hace en cuanto se pueda';
    if (!activa) return 'No espera mientras esté en pausa';
    var veces = App.textoVeces(e);
    return (e.repite ? 'Espera cada vez que pase' + (veces ? ' (' + veces + ')' : '') + '. La vigila ' : 'Esperando. La vigila ')
      + App.textoVigia(t.vigilaAhora || e.vigila, e.cada, a ? a.nombre : null) + (e.hasta ? ', hasta el ' + App.textoDiaCorto(e.hasta) : '') + '.';
  }
  /* una sola vez: en qué quedó */
  function estadoUnica(t, activa, hecha) {
    if (hecha) return 'Hecha el ' + fechaCorta(t.hecha, t.zona, false) + '. Su entrega está en Entregas.';
    if (t.corriendo) return 'Haciéndola ahora…';
    if (!activa) return 'No se hace mientras esté en pausa';
    if (t.proxima) return 'Pendiente: se hace ese día a esa hora';
    if (t.ultima && t.ultima.estado === 'error' && !t.ultima.manual) return 'Falló. Reintentala, o cambiale la fecha.';
    return 'Ya es la hora: se hace en cuanto se pueda';
  }
  /* lo que se dice de una tarea, igual en la fila de la ficha y en su hoja (desde la Bandeja) */
  function datosTarea(t) {
    var sis = zonaSistema();
    var activa = t.activa !== false;
    var espera = t.tipo === 'espera', e = t.espera || {};
    var unica = t.tipo === 'unica' || espera, hecha = unica && !!t.hecha;
    var zonaTxt = t.zona && t.zona !== sis ? ' (' + t.zona + ')' : '';
    var cuando = espera ? 'Cuando pase: ' + (e.que || '')
      : unica ? 'Una sola vez · ' + (t.cuando ? fechaCorta(t.cuando, t.zona, true) : (t.fecha + ' ' + App.hora(t.hora))) + zonaTxt
      : t.cadaHoras ? textoDias(t.dias) + ' · ' + App.textoPorHoras(t) + zonaTxt
      : (t.diasMes ? App.textoDiasMes(t.diasMes, t.meses).replace(/^el/, 'El') : textoDias(t.dias)) + ' · ' + App.hora(t.hora) + zonaTxt;
    /* modelo o esfuerzo propios de la tarea (pisan los del agente) */
    var modelo = t.ia && (t.ia.modelo || t.ia.esfuerzo) ? [t.ia.modelo ? App.tituloModelo(t.ia.modelo) : '', t.ia.esfuerzo ? App.tituloEsfuerzo(t.ia.esfuerzo) : ''].filter(Boolean).join(' · ') : '';
    var proxima = espera ? estadoEspera(t, activa, hecha)
      : unica ? estadoUnica(t, activa, hecha)
      : (activa ? (t.proxima ? 'Próxima: ' + fechaCorta(t.proxima, t.zona, true) : 'Sin próxima corrida') : 'No corre mientras esté en pausa');
    var ultima = t.ultima && !hecha ? 'Última: ' + fechaCorta(t.ultima.inicio, t.zona, false) + (t.ultima.manual ? (unica ? ' (a mano)' : ' (prueba)') : '') : null;
    return { activa: activa, unica: unica, hecha: hecha, cuando: cuando, modelo: modelo, proxima: proxima, ultima: ultima, est: estadoTarea(t, activa, hecha) };
  }
  /* el botón que importa ahora: ver el pedido de permiso, reintentar, probar o hacer ahora */
  function botonPrincipal(t, d, alCorrer, grande, antesDeIr) {
    var cls = grande ? 'button.btn' : 'button.btn.chico';
    if (d.est.verPedido) return h(cls + '.primario', { onclick: function () { App.Nav.ir('#/bandeja/permisos'); } }, 'Ver pedido');
    if (t.corriendo) return h(cls + '.primario', { onclick: function () { verCorriendo(t.id, antesDeIr); } }, 'Mirar en vivo');
    var texto = d.unica ? (d.hecha ? 'Hacer de nuevo' : d.est.reintentar ? 'Reintentar' : 'Hacer ahora') : (d.est.reintentar ? 'Reintentar' : 'Probar ahora');
    return h(cls + (grande ? '.primario' : ''), { disabled: !!t.corriendo, onclick: function (ev) {
      var btn = ev.currentTarget; btn.disabled = true;
      api.post('/api/tareas/' + encodeURIComponent(t.id) + '/correr').then(function () {
        App.aviso('Probando «' + t.nombre + '»…');
        if (alCorrer) alCorrer();
        if (App.Actividad) setTimeout(App.Actividad.ya, 300);
      }).catch(function (e) { App.fallo(e); btn.disabled = false; });
    } }, texto);
  }
  /* Las corridas de una tarea, cada una un renglón que abre su charla (App.Tareas.renglonCorrida).
     alAbrirChat: antes de saltar al chat de una corrida. op: {pie: un nodo para el final (p. ej. «Ver menos»)} */
  function cargarHistorial(a, t, caja, alAbrirChat, op) {
    op = op || {};
    App.vaciar(caja).appendChild(App.cargando('Trayendo las corridas…'));
    api.get('/api/tareas/' + encodeURIComponent(t.id) + '/ejecuciones').then(function (r) {
      App.vaciar(caja);
      var es = r.ejecuciones || [];
      if (!es.length) { caja.appendChild(h('div.ayuda', 'Todavía no se ejecutó.')); return; }
      var lista = h('div.corr-lista');
      es.forEach(function (e) { lista.appendChild(App.Tareas.renglonCorrida(a.id, e, { tid: t.id, antes: alAbrirChat, unica: t.tipo === 'unica' })); });
      caja.appendChild(lista);
      if (op.pie) caja.appendChild(op.pie);
    }).catch(function (e) { App.vaciar(caja).appendChild(h('div.ayuda', e.message)); });
  }
  var tareaFoco = null;   // la tarea a destacar al abrir la pestaña Tareas (se llegó tocándola en otro lado)
  function pintarTareas(a, cuerpo, pie) {
    var cont = h('div.cuerpo-panel');
    cuerpo.appendChild(cont);
    var id = a.id;
    var foco = tareaFoco; tareaFoco = null;
    function vigente() { return actual === id && viendo('tareas') && cont.isConnected; }
    /* lo último que se vio se pinta al instante; al llegar lo nuevo (o en cada sondeo) se repinta solo si cambió */
    var kT = 'agente-tareas:' + id, previoT = App.recordar.ver(kT);
    function cargar() {
      clearTimeout(sondeoTareas);
      api.get('/api/tareas').then(function (r) {
        if (!vigente()) return;
        var mias = (r.tareas || []).filter(function (t) { return t.agente === id; });
        if (App.recordar.poner(kT, mias) || !cont.firstChild) listar(mias);
        // mientras una corre, se vuelve a mirar cada 3 s
        if (mias.some(function (t) { return t.corriendo; })) sondeoTareas = setTimeout(function () { if (vigente()) cargar(); }, 3000);
      }).catch(function (e) { if (vigente() && !previoT) App.vaciar(cont).appendChild(App.avisoCaja('error', e.message)); });
    }
    var verAyuda = false;
    function listar(ts) {
      App.vaciar(cont);
      if (!ts.length) {
        cont.appendChild(App.vacio('reloj', 'Todavía no hay tareas', 'Programá algo que ' + a.nombre + ' haga solo: un informe cada mañana (se repite) o un encargo de una sola vez, con su entrega.',
          [h('button.btn', { onclick: function () { hojaTarea(a, null, cargar); } }, 'Nueva tarea')]));
        return;
      }
      // las de una sola vez ya hechas van al final
      var ordenadas = ts.slice().sort(function (x, y) { return (x.hecha ? 1 : 0) - (y.hecha ? 1 : 0); });
      /* la explicación de cuándo corren, detrás de un «?»: no tapa la lista */
      var ayuda = h('div.ayuda' + (verAyuda ? '' : '.oculto'), CUANDO_CORREN);
      var q = h('button.btn.fantasma.icono.chico.ayuda-q', { title: 'Cuándo corren las tareas', 'aria-label': 'Cuándo corren las tareas', 'aria-expanded': String(verAyuda), onclick: function () {
        verAyuda = !verAyuda; ayuda.classList.toggle('oculto', !verAyuda); q.setAttribute('aria-expanded', String(verAyuda));
      } }, '?');
      var filas = ordenadas.map(fila);
      cont.appendChild(App.seccion('Tareas programadas', [ayuda, App.caja(filas)], { cuenta: String(ts.length), accion: q }));
      if (foco) {
        var el = cont.querySelector('.tarea-item[data-tarea="' + (window.CSS && CSS.escape ? CSS.escape(foco) : foco) + '"]');
        if (el) { el.classList.add('foco'); setTimeout(function () { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 50); }
        foco = null;
      }
    }

    function fila(t) {
      var d = datosTarea(t), activa = d.activa, hecha = d.hecha;
      /* sus últimas 3 corridas a la vista, cada una abre su charla; «Ver las N» despliega todas en su lugar */
      var recientes = t.recientes || [], historial = h('div.tarea-historial.oculto'), abiertoHist = false;
      var corridas = h('div.tarea-historial.tarea-corridas' + (recientes.length ? '' : '.oculto'));
      if (recientes.length) {
        var lista3 = h('div.corr-lista');
        recientes.forEach(function (e) { lista3.appendChild(App.Tareas.renglonCorrida(a.id, e, { tid: t.id, unica: t.tipo === 'unica' })); });
        corridas.appendChild(lista3);
        if ((t.corridas || 0) > recientes.length) corridas.appendChild(h('button.corr-todas', { type: 'button', onclick: verHistorial }, 'Ver las ' + t.corridas));
      }
      function verHistorial() {
        abiertoHist = !abiertoHist;
        historial.classList.toggle('oculto', !abiertoHist);
        corridas.classList.toggle('oculto', abiertoHist || !recientes.length);
        if (abiertoHist) cargarHistorial(a, t, historial, null, { pie: h('button.corr-todas', { type: 'button', onclick: verHistorial }, 'Ver menos') });
      }
      function editar() { hojaTarea(a, t, cargar); }
      /* tocarla abre la tarea sola en su hoja (lo que le pide, lo último que entregó, sus corridas); editar, en «⋯».
         una sola línea: cuándo corre y la próxima; a la derecha una sola cosa: el botón si hay algo para hacer (ver el
         pedido, reintentar, mirarla en vivo) o, si no, la insignia. «Probar ahora» y lo demás, en «⋯» */
      var urge = d.est.verPedido || d.est.reintentar || t.corriendo;
      var correr = urge ? null : botonPrincipal(t, d, cargar);
      var filaT = App.fila({
        marca: 'reloj', titulo: t.nombre, alTocar: function () { verTarea(t.id); }, estado: urge ? null : d.est.ins, principal: urge ? botonPrincipal(t, d, cargar) : null,
        sub: d.cuando + (d.proxima ? ' · ' + d.proxima : ''), title: [d.cuando, d.modelo, d.proxima, d.ultima].filter(Boolean).join(' · '),
        notaMas: [d.modelo, d.ultima].filter(Boolean).join(' · ') || null,
        mas: [
          { texto: 'Editar', icono: 'lapiz', accion: editar },
          correr ? { texto: correr.textContent, icono: 'enviar', accion: function () { correr.click(); } } : null,
          hecha ? null : { texto: activa ? 'Pausar' : 'Reanudar', accion: function () {
            api.patch('/api/tareas/' + encodeURIComponent(t.id), { activa: !activa }).then(function () {
              App.guardado(activa ? 'Tarea en pausa.' : 'Tarea reanudada.', function () {
                api.patch('/api/tareas/' + encodeURIComponent(t.id), { activa: activa }).then(cargar).catch(App.fallo);
              });
              cargar();
            }).catch(App.fallo);
          } },
          t.corridas > 0 ? { texto: 'Todas las corridas', icono: 'reloj', nota: String(t.corridas), accion: verHistorial } : null,
          '-',
          { texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () {
            App.confirmar('¿Borrar «' + t.nombre + '»?', 'Deja de correr y se borra su historial de ejecuciones. Las conversaciones que ya generó quedan en el chat de ' + a.nombre + '.', 'Borrar', true).then(function (si) {
              if (!si) return;
              api.del('/api/tareas/' + encodeURIComponent(t.id)).then(function () { App.aviso('Tarea borrada.'); cargar(); }).catch(App.fallo);
            });
          } }].filter(Boolean)
      });
      return h('div.tarea-item', { 'data-tarea': t.id }, filaT,
        t.archivos && t.archivos.length ? h('div.tarea-archivos', App.Adjuntos.chips(t.archivos)) : null, corridas, historial);
    }

    if (previoT) listar(previoT); else cont.appendChild(App.cargando('Trayendo las tareas…'));
    cargar();
    App.add(pie, App.acciones(null, h('button.btn.primario', { onclick: function () { hojaTarea(a, null, cargar); } }, 'Nueva tarea')));
  }

  /* Una tarea sola, en una hoja (bocetos/ficha-tarea.html, propuesta B). Es lo que abre tocar una tarea desde la Bandeja
     o Hoy: quién la hace y cuándo, cómo salió la última y cuándo es la próxima, lo que le pide y lo último que entregó.
     Se actúa sin dejar la Bandeja; cerrar la hoja vuelve ahí. Desde la hoja se va a la ficha de su agente, con la tarea
     destacada. */
  var DIAS_PLURAL = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];
  function listaY(xs) { return xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1]; }
  /* «los lunes y jueves a las 08:00» */
  function fraseCuando(t) {
    if (t.tipo === 'espera') return 'cuando pase lo que espera';
    if (t.tipo === 'unica') return 'una sola vez';
    var hora = t.cadaHoras ? ', ' + App.textoPorHoras(t) : ' a las ' + App.hora(t.hora);
    if (t.diasMes) return App.textoDiasMes(t.diasMes, t.meses) + hora;
    var dias = (t.dias || []).slice().sort(), d = dias.join(',');
    if (d === '1,2,3,4,5,6,7') return 'todos los días' + hora;
    if (d === '1,2,3,4,5') return 'de lunes a viernes' + hora;
    if (d === '6,7') return 'los fines de semana' + hora;
    return 'los ' + listaY(dias.map(function (n) { return DIAS_PLURAL[n]; })) + hora;
  }
  /* partes de una fecha en la zona de la tarea (si la zona no sirve, en la del sistema) */
  function enZona(iso, zona, op, fn) {
    var d = new Date(iso); if (isNaN(d)) return '';
    if (zona) op.timeZone = zona;
    try { return d[fn]('es', op); } catch (e) { delete op.timeZone; return d[fn]('es', op); }
  }
  function diaMes(iso, zona) { return enZona(iso, zona, { day: 'numeric', month: 'short' }, 'toLocaleDateString'); }
  function horaDe(iso, zona) { return App.hora(iso, zona); }
  /* «Hoy», «Mañana» o «lun 30» */
  function diaRelativo(iso, zona) {
    function clave(x) { return enZona(x, zona, { year: 'numeric', month: '2-digit', day: '2-digit' }, 'toLocaleDateString'); }
    var k = clave(iso);
    if (k === clave(new Date())) return 'Hoy';
    if (k === clave(new Date(Date.now() + 864e5))) return 'Mañana';
    var s = enZona(iso, zona, { weekday: 'short', day: 'numeric' }, 'toLocaleDateString');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /* ---------------- la tarea en el panel: su ficha (modo «tarea») y su formulario (modo «tarea-editor») ----------------
     Son páginas, como el editor de flujos (bocetos/ficha-tarea-y-flujo.html): tocar una tarea abre su ficha; «Editar» y
     «Nueva tarea», el formulario. La ficha vuelve a donde se llegó (Trabajo, la charla de un agente, Hoy…); el
     formulario vuelve a la ficha (o, si era una nueva, a donde se llegó). Rutas: #/trabajo/tareas/<id>[/editar] y
     #/trabajo/tareas/nueva (nav.js). */
  var tareaPanel = { id: null, editando: false };   // lo que muestra el panel (lo lee la ruta)
  var vueltaTarea = null;                             // {ruta, texto}: adónde vuelve la ficha
  var sucioTarea = null;                              // el formulario abierto: () → ¿tiene cambios sin guardar?
  function enPaginaTarea() { var m = App.modoDerecho && App.modoDerecho(); return m === 'tarea' || m === 'tarea-editor'; }
  /* se anota de dónde se llegó, una vez (moverse entre la ficha y el formulario no lo pisa) */
  function anotarVuelta() {
    if (enPaginaTarea()) return;
    var m = App.modoDerecho && App.modoDerecho(), ruta = location.hash || '';
    if (!ruta || /^#\/trabajo\/tareas\//.test(ruta)) { vueltaTarea = { ruta: '#/trabajo', texto: 'Trabajo' }; return; }
    var ag = m === 'agente' && actual ? App.agente(actual) : null;
    var texto = ag ? ag.nombre : { parte: 'Hoy', reunion: 'Reunión', entregables: 'Revisar', permisos: 'Permisos', flujos: 'Trabajo', 'flujos-editor': 'Trabajo' }[m]
      || (/^#\/trabajo/.test(ruta) ? 'Trabajo' : /^#\/bandeja/.test(ruta) ? 'Bandeja' : 'Volver');
    vueltaTarea = { ruta: ruta, texto: texto };
  }
  function volverDeTarea() { App.Nav.ir(vueltaTarea ? vueltaTarea.ruta : '#/trabajo'); }
  function textoVuelta() { return vueltaTarea ? vueltaTarea.texto : 'Trabajo'; }
  /* la página en el panel (la charla de un agente, si estaba abierta, se suelta como al ir a cualquier otro lado) */
  function paginaTarea(op, modo) {
    if (App.modoDerecho && App.modoDerecho() === 'agente') alCerrar();
    if (!op.volver) op.volver = { texto: textoVuelta(), titulo: 'Volver a ' + textoVuelta(), accion: volverDeTarea };
    var hj = App.hojaEnPanel(op, modo);
    hj.el.classList.add('hoja-tarea');
    return hj;
  }

  function verTarea(tid) {
    if (!tid) return;
    anotarVuelta();
    api.get('/api/tareas/' + encodeURIComponent(tid)).then(function (r) {
      var t = r.tarea, a = t && App.agente(t.agente);
      if (!a) { App.aviso('Esa tarea ya no está.', true); return; }
      var sondeo = null, verTodas = false;
      tareaPanel = { id: t.id, editando: false }; sucioTarea = null;
      var hj = paginaTarea({ titulo: t.nombre, icono: 'reloj' }, 'tarea');
      hj.el.classList.add('hoja-ver-tarea');
      function abierta() { return hj.el.isConnected; }
      function recargar() {
        api.get('/api/tareas/' + encodeURIComponent(tid)).then(function (r2) { if (abierta() && r2.tarea) { t = r2.tarea; pintarHoja(); } })
          .catch(function () { /* se queda con lo que mostraba */ });
      }
      /* un texto recortado que se abre con «Ver todo» (el botón se va si el texto entra entero) */
      function plegable(el, boton) {
        boton.addEventListener('click', function () {
          var ab = el.classList.toggle('abierto');
          boton.textContent = ab ? 'Ver menos' : 'Ver todo';
        });
        requestAnimationFrame(function () { if (el.scrollHeight <= el.clientHeight + 2) { boton.remove(); el.classList.add('entero'); } });
      }
      var costoVez = '';   // lo que cuesta cada vez (promedio de las corridas): va al pie del «⋯»

      /* Con las piezas y «menos por pantalla»: quién la hace y cuándo (una fila que lleva a su ficha), la última vez y la
         próxima (una caja con dos filas), el aviso si espera tu permiso, lo que le pide, lo último que entregó y sus
         corridas. El modelo y lo que cuesta van al pie del «⋯». */
      function pintarHoja() {
        clearTimeout(sondeo);
        var d = datosTarea(t), u = t.ultima;
        var zonaTarea = t.zona || null;
        hj.titulo(t.nombre);
        function verFicha() { tareaFoco = t.id; abrir(a.id, 'tareas'); }

        var otraZona = t.zona && t.zona !== zonaSistema() ? ' (hora de ' + t.zona.split('/').pop().replace(/_/g, ' ') + ')' : '';
        var fraseQuien = fraseCuando(t);
        var quien = App.caja(App.fila({ marca: a, titulo: a.nombre, sub: 'La hace ' + fraseQuien + otraZona, alTocar: verFicha,
          title: 'Ver la ficha de ' + a.nombre + ', con esta tarea' }));

        /* la última vez y la próxima: dos filas, con la insignia de cómo salió */
        var ultSub, ultEst = null, manual = u && u.manual ? (d.unica ? ' · a mano' : ' · prueba') : '';
        if (t.corriendo) { ultSub = 'Ahora'; ultEst = App.estado('trabajando'); }
        else if (u && u.estado === 'esperando_permiso') { ultSub = diaMes(u.inicio, zonaTarea); ultEst = App.estado('te_espera'); }
        else if (d.hecha) { ultSub = diaMes(t.hecha, zonaTarea); ultEst = App.estado('listo'); }
        else if (u && u.estado === 'error') { ultSub = diaMes(u.inicio, zonaTarea) + manual; ultEst = App.estado('fallo'); }
        else if (u) { ultSub = diaMes(u.inicio, zonaTarea) + manual; ultEst = App.estado('listo'); }
        else ultSub = 'No corrió nunca';
        var proxTit = 'Próxima', proxSub, proxEst = null;
        if (t.tipo === 'espera') {
          var es = t.espera || {};
          proxTit = 'Espera';
          proxSub = es.que || '';
          if (es.vencio) proxEst = App.estado('en_pausa');
        } else if (d.unica) {
          proxTit = d.hecha ? 'Era' : 'Cuándo';
          proxSub = t.cuando ? diaRelativo(t.cuando, zonaTarea) + ' ' + horaDe(t.cuando, zonaTarea) : (t.fecha + ' ' + App.hora(t.hora));
          if (!d.hecha && !d.activa) proxEst = App.estado('en_pausa');
        } else if (!d.activa) { proxSub = 'No corre'; proxEst = App.estado('en_pausa'); }
        else proxSub = t.proxima ? diaRelativo(t.proxima, zonaTarea) + ' ' + horaDe(t.proxima, zonaTarea) : 'Sin fecha';
        var resumen = App.caja([App.fila({ titulo: 'Última vez', sub: ultSub, estado: ultEst }), App.fila({ titulo: proxTit, sub: proxSub, estado: proxEst })]);

        /* el pedido de permiso, a la vista (un error se ve en «La última vez», con su texto) */
        var aviso = d.est.verPedido ? App.avisoCaja('aviso', d.est.texto) : null;

        /* lo que le pide */
        var consigna = null;
        if (t.consigna || (t.archivos && t.archivos.length)) {
          var cTxt = h('p.vt-consigna-txt', t.consigna || ''), cMas = h('button.vt-mas', { type: 'button' }, 'Ver todo');
          consigna = App.seccion('Lo que le pide', App.caja(h('div.vt-bloque', t.consigna ? [cTxt, cMas] : null,
            t.archivos && t.archivos.length ? h('div.tarea-archivos', App.Adjuntos.chips(t.archivos)) : null)));
          if (t.consigna) plegable(cTxt, cMas);
        }

        var entrega = h('div', App.cargando('Trayendo lo último que entregó…'));
        var corridas = h('div');
        App.add(App.vaciar(hj.cuerpo), h('div.ver-tarea.cuerpo-panel', quien, resumen, aviso, consigna, entrega, corridas));

        api.get('/api/tareas/' + encodeURIComponent(t.id) + '/ejecuciones').then(function (r3) {
          if (!abierta()) return;
          var es = r3.ejecuciones || [];
          var costos = es.map(function (e) { return e.costo; }).filter(function (c) { return typeof c === 'number' && c > 0; });
          if (costos.length) costoVez = '≈ US$ ' + (costos.reduce(function (x, y) { return x + y; }, 0) / costos.length).toFixed(2) + ' por vez';
          pintarEntrega(entrega, es[0]);
          pintarCorridas(corridas, es);
        }).catch(function (e) { if (abierta()) App.vaciar(entrega).appendChild(App.avisoCaja('error', e.message)); });

        var activa = d.activa;
        var mas = App.botonMas(function () {
          return [
            d.hecha ? null : { texto: activa ? 'Pausar' : 'Reanudar', accion: function () {
              api.patch('/api/tareas/' + encodeURIComponent(t.id), { activa: !activa }).then(function () {
                App.guardado(activa ? 'Tarea en pausa.' : 'Tarea reanudada.', function () {
                  api.patch('/api/tareas/' + encodeURIComponent(t.id), { activa: activa }).then(recargar).catch(App.fallo);
                });
                recargar();
              }).catch(App.fallo);
            } },
            { texto: 'Ver en la ficha de ' + a.nombre, icono: 'personas', accion: verFicha },
            '-',
            { texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () {
              App.confirmar('¿Borrar «' + t.nombre + '»?', 'Deja de correr y se borra su historial de ejecuciones. Las conversaciones que ya generó quedan en el chat de ' + a.nombre + '.', 'Borrar', true).then(function (si) {
                if (!si) return;
                api.del('/api/tareas/' + encodeURIComponent(t.id)).then(function () { App.aviso('Tarea borrada.'); volverDeTarea(); }).catch(App.fallo);
              });
            } }].filter(Boolean);
        }, { nota: function () { return ['Modelo: ' + (d.modelo || App.tituloModelo(a.modelo)), costoVez].filter(Boolean).join(' · '); } });
        App.add(App.vaciar(hj.pie), App.acciones([mas], [
          h('button.btn', { onclick: function () { hojaTarea(a, t); } }, App.icono('lapiz'), 'Editar'),
          botonPrincipal(t, d, recargar, true)]));
        if (t.corriendo) sondeo = setTimeout(function () { if (abierta()) recargar(); }, 3000);
      }

      /* lo último que entregó: el comienzo de la respuesta, ya formateado; si sigue, frenó o falló, un aviso en caja */
      function pintarEntrega(caja, e) {
        App.vaciar(caja);
        if (!e) {
          App.add(caja, App.seccion('Lo último que entregó', h('div.ayuda', 'Todavía no corrió. ' + (t.tipo === 'unica' ? '«Hacer ahora» la hace' : '«Probar ahora» la hace una vez') + ' para ver qué entrega.')));
          return;
        }
        function irChat(texto) {
          return e.sid ? h('button.btn.chico', { type: 'button', onclick: function () { App.Agente.abrirSesion(a.id, e.sid); } }, texto) : null;
        }
        if (e.estado === 'corriendo') { caja.appendChild(App.avisoCaja('info', 'Está trabajando en esto ahora. La respuesta aparece acá cuando termine.', { giro: true, acciones: [irChat('Mirar en vivo')].filter(Boolean) })); return; }
        if (e.estado === 'esperando_permiso') {
          caja.appendChild(App.avisoCaja('aviso', 'Frenó: necesita tu permiso para seguir.', { acciones: [h('button.btn.chico', { type: 'button', onclick: function () { App.Nav.ir('#/bandeja/permisos'); } }, 'Ver pedido')] }));
          return;
        }
        var cuando = fechaCorta(e.inicio, t.zona, false) + (e.manual ? (t.tipo === 'unica' ? ' · a mano' : ' · prueba') : '');
        if (e.estado === 'error') { caja.appendChild(App.seccion('La última vez', App.avisoCaja('error', e.error || 'Falló.', { acciones: [irChat('Abrir en el chat')].filter(Boolean) }), { cuenta: cuando })); return; }
        var cuerpo = App.htmlSeguro(h('div.md-doc.vt-entrega-txt'), App.markdown(e.resultado || '(sin respuesta)'));
        var plegar = h('button.vt-mas', { type: 'button' }, 'Ver todo');
        caja.appendChild(App.seccion('Lo último que entregó', App.caja(h('div.vt-bloque', cuerpo, plegar)), { cuenta: cuando, accion: irChat('Abrir en el chat') }));
        plegable(cuerpo, plegar);
      }

      /* las corridas: las tres últimas en una caja (cada una abre su charla) y «Ver todas» despliega el resto */
      function pintarCorridas(caja, es) {
        App.vaciar(caja);
        if (!es.length) return;
        var filas = es.map(function (e) { return App.Tareas.renglonCorrida(a.id, e, { tid: t.id, unica: t.tipo === 'unica' }); });
        var lista = App.caja(filas.slice(0, verTodas ? filas.length : 3));
        var ver = es.length > 3 ? h('button.btn.fantasma.chico', { type: 'button', 'aria-expanded': String(verTodas), onclick: function () {
          verTodas = !verTodas; pintarCorridas(caja, es);
        } }, verTodas ? 'Ver menos' : 'Ver todas') : null;
        caja.appendChild(App.seccion('Corridas', lista, { cuenta: String(es.length) + (es.length >= 20 ? ' o más' : ''), accion: ver }));
      }
      pintarHoja();
    }).catch(App.fallo);
  }

  /* compartir desde otra app (compartir.js): charla nueva con los archivos y el texto ya puestos, sin mandar */
  var compartido = null;
  function compartir(id, c) {
    if (!App.agente(id)) return;
    compartido = { id: id, texto: c.texto || '', archivos: c.archivos || [] };
    nueva(id);
  }

  /* charla nueva con el agente: sesión nueva y vacía (la anterior queda en la lista de charlas) */
  function nueva(id) {
    if (!App.agente(id)) return;
    guardarSesion(id);
    sesiones[id] = App.uuid(); chats[id] = []; delete siguientes[id]; delete borradores[id]; soltarCola(id);
    miradaEn[id] = Date.now();   // empezaste otra: al volver, sigue esta (si no pasó nada en otra)
    App.ChipContexto.fijar(id, null);
    ladoMovil = false;
    sesionFija = sesiones[id];
    if (actual === id && App.modoDerecho() === 'agente') { pestana = 'chat'; pintar(); App.abrirDerecho('agente'); }
    else abrir(id, 'chat');
  }

  /* Charlas ya vistas, por sesión: al volver a una se ve al instante lo que había (mensajes con sus consultas y tarjetas,
     sugerencias y contexto) y se pone al día por detrás, repintando solo si cambió algo. Las últimas MAX_SES. */
  var porSesion = {}, MAX_SES = 30;
  function guardarSesion(id) {
    var sid = sesiones[id];
    if (!sid || !chats[id] || !chats[id].length) return;
    var k = id + '|' + sid;
    delete porSesion[k];   // al final: la más reciente
    porSesion[k] = { msgs: chats[id], sig: siguientes[id], sueltas: sueltas[id], firma: firmasTarjetas[id], cargada: cargadas[id], ctx: (porSesion[k] || {}).ctx || ctxSes[k] };
    var ks = Object.keys(porSesion); if (ks.length > MAX_SES) ks.slice(0, ks.length - MAX_SES).forEach(function (x) { delete porSesion[x]; });
  }
  /* Precarga: las charlas que se ven en la lista (Detalles, el menú del título) se traen por detrás, de a una, así al
     tocarlas ya están. Quedan como «parcial» (sin consultas ni tarjetas: se suman al abrirla) */
  var precargando = {}, colaPre = [], corriendoPre = false;
  function precargar(id, sids) {
    (sids || []).slice(0, 6).forEach(function (sid) {
      var k = id + '|' + sid;
      if (!sid || sid === sesiones[id] || porSesion[k] || precargando[k]) return;
      precargando[k] = true; colaPre.push({ id: id, sid: sid, k: k });
    });
    siguientePre();
  }
  function siguientePre() {
    if (corriendoPre || !colaPre.length) return;
    var x = colaPre.shift(); corriendoPre = true;
    api.get('/api/historial', { agent: x.id, session: x.sid }).then(function (r) {
      if (porSesion[x.k] || sesiones[x.id] === x.sid) return;
      var msgs = msgsDe(r);
      var op = (r.sugerencias || []).filter(function (t) { return typeof t === 'string' && t.trim(); }).slice(0, 3);
      porSesion[x.k] = { msgs: msgs, sig: op.length && msgs.length ? { n: msgs.length, op: op } : null, sueltas: [], parcial: true };
      if (r.contexto) ctxSes[x.k] = r.contexto;
      var ks = Object.keys(porSesion); if (ks.length > MAX_SES) ks.slice(0, ks.length - MAX_SES).forEach(function (y) { delete porSesion[y]; });
    }).catch(function () { /* se trae al abrirla */ }).then(function () {
      delete precargando[x.k]; corriendoPre = false;
      setTimeout(siguientePre, 50);
    });
  }
  var trayendoSes = {};   // agente -> la charla que se está trayendo (todavía sin mensajes a la vista)
  var ctxSes = {};   // agente|sesión -> el contexto que vino del historial
  function fijarCtx(id, sid, c) { if (sid) ctxSes[id + '|' + sid] = c; App.ChipContexto.fijar(id, c); }
  /* abre la conversación de una ejecución en la pestaña de chat (se puede seguir escribiendo en esa sesión) */
  function abrirSesion(a, sid, despues) {
    vistaHilos = false;
    guardarSesion(a.id);
    miradaEn[a.id] = Date.now();
    var nl = App.Avisos && App.Avisos.charlaSinLeer ? App.Avisos.charlaSinLeer(a.id) : null;
    if (nl && nl.sid === sid) App.Avisos.vistoAgente(a.id);   // es la que te respondió: ya la viste
    var g = porSesion[a.id + '|' + sid];
    /* con el agente respondiendo, lo guardado puede estar a medias: se trae de nuevo */
    if (g && !enCurso[a.id]) {
      var id = a.id;
      sesiones[id] = sid; soltarCola(id);
      chats[id] = g.msgs; sueltas[id] = g.sueltas || [];
      if (g.sig) siguientes[id] = g.sig; else delete siguientes[id];
      firmasTarjetas[id] = g.firma; cargadas[id] = g.cargada;
      App.ChipContexto.fijar(id, ctxSes[id + '|' + sid] || null);
      pestana = 'chat';
      ladoMovil = false;
      pintar();
      if (App.Nav) App.Nav.pintarLista();
      if (despues) despues();
      ponerAlDia(id);
      /* precargada: le faltan las consultas y las tarjetas */
      if (g.parcial) { delete g.parcial; cargarConsultas(id).then(function () { if (sesiones[id] === sid) repintar(id); }); }
      else cargarTarjetas(id).then(function (cambio) { if (cambio && sesiones[id] === sid) repintar(id); });
      return;
    }
    /* una que todavía no se vio: se pasa a ella enseguida con «Trayendo la charla…» (no queda la anterior a la vista
       mientras llega), los mensajes se ven apenas llegan y las consultas y tarjetas se suman después */
    var id = a.id;
    sesiones[id] = sid; soltarCola(id);
    chats[id] = []; delete siguientes[id]; sueltas[id] = []; trayendoSes[id] = sid;
    App.ChipContexto.fijar(id, ctxSes[id + '|' + sid] || null);
    pestana = 'chat';
    ladoMovil = false;   // celular: abrir una charla la muestra, no deja los detalles encima
    pintar();
    if (App.Nav) App.Nav.pintarLista();
    api.get('/api/historial', { agent: id, session: sid }).then(function (r) {
      if (trayendoSes[id] === sid) delete trayendoSes[id];
      if (sesiones[id] !== sid) return;
      chats[id] = msgsDe(r); anotarSiguientes(id, r);
      fijarCtx(id, sid, r.contexto);
      repintar(id);
      return cargarConsultas(id).then(function () {
        if (sesiones[id] !== sid) return;
        repintar(id);
        if (despues) despues();
      });
    }).catch(function (e) {
      if (trayendoSes[id] === sid) { delete trayendoSes[id]; repintar(id); }
      App.fallo(e);
    });
  }

  /* manda `texto` en una charla concreta (p. ej. la opción que elegiste de una pregunta, desde la Bandeja): la abre si hace
     falta y, si el agente está respondiendo, lo deja en la cola */
  /* `alResponder(texto)` (opcional): cuando contesta, con el texto de la respuesta ('' si falló) */
  function enviarEn(id, sid, texto, alResponder) {
    var a = App.agente(id); if (!a) return;
    var m = { t: texto, nombres: [], archivos: [], eleccion: eleccionDe(sid), sesion: sid, alResponder: alResponder };
    function ya() { if (enCurso[id]) { (colas[id] = colas[id] || []).push(m); repintar(id); } else enviarMensaje(id, m); }
    if (actual === id && sesiones[id] === sid && App.modoDerecho() === 'agente') { pestana = 'chat'; ya(); return; }
    actual = id; sesionFija = sid; pestana = 'chat'; App.Oficina.elegir(id); App.abrirDerecho('agente'); App.marcarEstados();
    abrirSesion(a, sid, ya);
  }

  /* el modo conversación (conversacion.js): manda `texto` en la charla abierta de `id` (o en una nueva, si no hay), como si lo
     hubieras escrito; `alResponder(respuesta)` cuando contesta. `vivo(id)`: lo que va escribiendo y haciendo ahora. */
  function conversar(id, texto, alResponder) {
    if (!App.agente(id)) return;
    if (!sesiones[id]) {
      sesiones[id] = App.uuid();
      guardarEleccion(sesiones[id], eleccionDe('nueva:' + id)); guardarEleccion('nueva:' + id, null);
    }
    var sid = sesiones[id];
    var m = { t: texto, nombres: [], archivos: [], eleccion: eleccionDe(sid), sesion: sid, alResponder: alResponder, voz: true };
    if (enCurso[id]) { (colas[id] = colas[id] || []).push(m); repintar(id); }
    else enviarMensaje(id, m);
  }
  /* manda `texto` sin abrir el panel, como si lo hubieras escrito (p. ej. «Contestar» en el reporte de la secretaría): en la
     charla `sid` si viene (la del reporte), si no en la abierta de `id` (o en una nueva). Devuelve la sesión, para abrirla
     después; `alResponder(respuesta)` al terminar */
  function mandar(id, texto, alResponder, sidDado, op) {
    if (!App.agente(id)) return null;
    if (sidDado) {
      var md = { t: texto, nombres: [], archivos: [], eleccion: eleccionDe(sidDado), sesion: sidDado, alResponder: alResponder };
      if (op && op.entrega) md.entrega = op.entrega;
      if (enCurso[id]) { (colas[id] = colas[id] || []).push(md); repintar(id); } else enviarMensaje(id, md);
      return sidDado;
    }
    if (!sesiones[id]) {
      sesiones[id] = App.uuid();
      guardarEleccion(sesiones[id], eleccionDe('nueva:' + id)); guardarEleccion('nueva:' + id, null);
    }
    var sid = sesiones[id];
    var m = { t: texto, nombres: [], archivos: [], eleccion: eleccionDe(sid), sesion: sid, alResponder: alResponder };
    if (enCurso[id]) { (colas[id] = colas[id] || []).push(m); repintar(id); }
    else enviarMensaje(id, m);
    return sid;
  }
  function vivo(id) { return vivos[id] || []; }
  /* la llamada con GPT-Live (conversacion.js): la charla donde van sus pedidos (la abierta o una nueva, como `conversar`) y lo
     elegido en ella. El pedido lo manda la oficina (POST /api/voz/llamada/pedido); acá se ve en vivo como una corrida ajena. */
  function sesionVoz(id) {
    if (!sesiones[id]) {
      sesiones[id] = App.uuid();
      guardarEleccion(sesiones[id], eleccionDe('nueva:' + id)); guardarEleccion('nueva:' + id, null);
    }
    return { sesion: sesiones[id], eleccion: eleccionDe(sesiones[id]) };
  }

  /* una charla nueva con `texto` (el micrófono flotante de la secretaría): no la abre; `alResponder(sid, respuesta)` cuando contesta.
     Si el agente está respondiendo otra cosa, espera a que termine. */
  function hablarNueva(id, texto, alResponder) {
    var a = App.agente(id); if (!a) return null;
    var sid = App.uuid();
    function intentar() {
      if (!App.agente(id)) return;
      if (enCurso[id]) { setTimeout(intentar, 1000); return; }
      var viendo = actual === id && App.modoDerecho() === 'agente';
      guardarSesion(id);
      sesiones[id] = sid; soltarCola(id); chats[id] = []; delete siguientes[id]; sueltas[id] = [];
      if (viendo) { sesionFija = sid; pestana = 'chat'; pintar(); }
      enviarMensaje(id, { t: texto, nombres: [], archivos: [], eleccion: {}, sesion: sid, alResponder: function (r) { if (alResponder) alResponder(sid, r); } });
    }
    intentar();
    return sid;
  }

  /* hoja para crear (t = null) o editar una tarea. `a` puede ser null al crear: arriba se elige para quién es. */
  /* `pre` (solo al crear): {nombre, consigna, origen, unica, fecha, hora} precargados, p. ej. desde un pendiente de reunión.
     Con `fecha` (una hora libre de la agenda de Trabajo) viene como «Una sola vez» en esa fecha y hora, y si se pasa a «Se
     repite», con ese día de la semana elegido. */
  /* `padre` (opcional): la hoja desde donde se edita (la vista de la tarea); en el celular, una pantalla de adentro suya */
  /* editar una tarea que espera algo: nombre, qué hace, qué espera, quién lo vigila (y cada cuánto) y hasta cuándo.
     Cambiar lo que espera o la fecha la pone a esperar de nuevo. */
  /* el formulario de una tarea, en su página: «‹» y «Cancelar» vuelven a la ficha (una nueva, a donde se llegó),
     preguntando antes si hay cambios sin guardar; al guardar va a la ficha de la tarea. Devuelve la página con
     .terminar(id) para después de guardar */
  function paginaFormTarea(t, titulo) {
    anotarVuelta();
    tareaPanel = { id: t ? t.id : null, editando: true };
    var sucio = false, hj = null;
    function atras() { if (t) verTarea(t.id); else volverDeTarea(); }
    function salir(fn) {
      if (!sucio) { fn(); return; }
      App.confirmar('Descartar los cambios', 'Tenés cambios sin guardar en esta tarea.', 'Descartar').then(function (si) { if (si) { sucio = false; fn(); } });
    }
    hj = paginaTarea({ titulo: titulo, icono: 'reloj', volver: t ? { texto: t.nombre, titulo: 'Volver a la tarea', accion: function () { salir(atras); } }
      : { texto: textoVuelta(), titulo: 'Volver a ' + textoVuelta(), accion: function () { salir(atras); } } }, 'tarea-editor');
    hj.el.classList.add('hoja-form-tarea');
    function marcar(ev) {
      var x = ev.target;
      if (ev.type === 'click' && !(x.closest && x.closest('.elegir, .seg, .chips, .interruptor, [role="switch"], [aria-pressed], .adjuntos-quitar'))) return;
      sucio = true;
    }
    ['input', 'change', 'click'].forEach(function (tipo) { hj.cuerpo.addEventListener(tipo, marcar, true); });
    sucioTarea = function () { return sucio && hj.el.isConnected; };
    hj.descartar = function () { sucio = false; };
    hj.cerrar = function () { salir(atras); };            // «Cancelar»
    hj.terminar = function (id) { sucio = false; if (id) verTarea(id); else atras(); };
    return hj;
  }

  function hojaEspera(a, t, alGuardar) {
    var e = t.espera || {};
    var hj = paginaFormTarea(t, 'Editar tarea');
    var nombre = h('input.campo', { value: t.nombre, maxlength: 80 });
    var que = h('textarea.campo', { rows: 2, maxlength: 500 }); que.value = e.que || '';
    var consigna = h('textarea.campo', { rows: 4, maxlength: 4000 }); consigna.value = t.consigna || '';
    var haySec = !!(App.E.oficina && App.E.oficina.secretaria && App.E.oficina.secretaria.activa !== false);
    var cadas = [15, 60, 240, 1440];
    if (e.cada && cadas.indexOf(e.cada) < 0) cadas.push(e.cada);
    var cada = App.elegir({ forma: 'chips', etiqueta: 'Cada cuánto', valor: e.cada || 60, opciones: cadas.map(function (n) { return { valor: n, titulo: App.textoCada(n) }; }) });
    var filaCada = h('div', cada);
    var vigila = App.elegir({ forma: 'segmento', etiqueta: 'Quién lo vigila', valor: e.vigila === 'secretaria' && haySec ? 'secretaria' : 'agente',
      opciones: (haySec ? [{ valor: 'secretaria', titulo: 'La secretaría' }] : []).concat([{ valor: 'agente', titulo: a.nombre }]),
      alCambiar: function (v) { filaCada.hidden = v !== 'agente'; } });
    filaCada.hidden = vigila.valor() !== 'agente';
    var hasta = h('input.campo', { type: 'date', value: e.hasta || '', 'aria-label': 'Espera hasta' });
    var ayudaHasta = h('div.ayuda');
    var repite = App.elegir({ forma: 'segmento', etiqueta: 'Cuántas veces', valor: !!e.repite,
      opciones: [{ valor: false, titulo: 'La primera vez' }, { valor: true, titulo: 'Cada vez que pase' }],
      alCambiar: function (v) { ponerAyudaHasta(v); } });
    function ponerAyudaHasta(r) {
      ayudaHasta.textContent = r ? 'Opcional: dejalo vacío para que siga esperando siempre.' : 'Si para ese día no pasó, deja de esperar y te avisa.';
    }
    ponerAyudaHasta(!!e.repite);
    var err = h('div.error-campo');
    var estado = e.vencio ? 'Dejó de esperar el ' + App.textoDiaCorto(e.hasta) + '. Cambiale la fecha para que vuelva a esperar.'
      : t.hecha ? 'Ya pasó y se hizo. Si le cambiás lo que espera o la fecha, vuelve a esperar.'
      : e.ocurrio ? 'Ya pasó: arranca en cuanto se pueda.' : null;
    App.add(hj.cuerpo,
      estado ? App.avisoCaja('info', estado) : null,
      App.grupoForm([
        ['Nombre', nombre, { ancho: true }],
        [h('span.gf-tit', 'Cuando pase'), [h('div.ayuda', 'Lo que tiene que pasar para que arranque: de quién, por dónde, qué dice.'), que], { ancho: true }],
        ['Se hace', repite, { ancho: true }],
        [h('span.gf-tit', 'Qué hace entonces'), consigna, { ancho: true }]]),
      App.seccion('Quién lo vigila', App.grupoForm([
        ['Lo mira', vigila, { ancho: true }],
        [h('span.gf-tit', 'Revisa'), filaCada, { ancho: true }],
        [h('span.gf-tit', 'Espera hasta'), [hasta, ayudaHasta], { ancho: true }]])),
      err);
    var guardar = h('button.btn.primario', { onclick: function () {
      var cuerpo = { nombre: nombre.value.trim(), consigna: consigna.value.trim(), espera: { que: que.value.trim(), vigila: vigila.valor(), repite: !!repite.valor(), hasta: hasta.value || (repite.valor() ? null : '') } };
      if (!cuerpo.nombre) { err.textContent = 'Poné un nombre.'; return; }
      if (!cuerpo.espera.que) { err.textContent = 'Contá qué tiene que pasar.'; return; }
      if (!cuerpo.consigna) { err.textContent = 'Escribí qué hace entonces.'; return; }
      if (cuerpo.espera.hasta !== null && !/^\d{4}-\d\d-\d\d$/.test(cuerpo.espera.hasta)) { err.textContent = 'Elegí hasta cuándo espera.'; return; }
      if (cuerpo.espera.vigila === 'agente') cuerpo.espera.cada = Number(cada.valor()) || 60;
      guardar.disabled = true; err.textContent = '';
      api.patch('/api/tareas/' + encodeURIComponent(t.id), cuerpo).then(function () {
        hj.terminar(t.id); App.aviso('Cambios guardados.'); if (alGuardar) alGuardar();
      }).catch(function (x) { err.textContent = x.message; guardar.disabled = false; });
    } }, 'Guardar');
    App.add(hj.pie, App.acciones(null, [App.boton.cancelar(hj), guardar]));
  }

  function hojaTarea(a, t, alGuardar, pre) {
    if (t && t.tipo === 'espera') { hojaEspera(a || App.agente(t.agente), t, alGuardar); return; }
    pre = pre || {};
    var agentes = (App.E.oficina && App.E.oficina.agentes) || [];
    if (!a && t) a = App.agente(t.agente);
    var elegido = a || (agentes.length === 1 ? agentes[0] : null);
    function nom() { return elegido ? elegido.nombre : 'el agente'; }
    function tituloHoja() { return t ? 'Editar tarea' : (elegido ? 'Nueva tarea de ' + elegido.nombre : 'Nueva tarea'); }
    var hj = paginaFormTarea(t, tituloHoja());
    var nombre = h('input.campo', { value: t ? t.nombre : (pre.nombre || ''), maxlength: 80, placeholder: 'Por ejemplo: Informe de la mañana', autofocus: true });
    var consigna = h('textarea.campo', { rows: 4, maxlength: 4000 });
    consigna.value = t ? t.consigna : (pre.consigna || '');
    var unica = t ? t.tipo === 'unica' : !!(pre.unica || pre.fecha);
    var hecha = !!(t && t.hecha);
    var ahora = !t && !pre.fecha;   // al crear una de una sola vez, por defecto «Ahora» (salvo que venga con fecha)

    function hoyISO() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
    /* día ISO (1 = lunes … 7 = domingo) de una fecha AAAA-MM-DD */
    function diaISO(f) { var p = f.split('-'); var d = new Date(+p[0], +p[1] - 1, +p[2]).getDay(); return d === 0 ? 7 : d; }

    var agenteEl = a ? null : App.elegir({ etiqueta: 'Para quién', valor: elegido ? elegido.id : null,
      opciones: agentes.map(function (x) { return { valor: x.id, titulo: x.nombre, retrato: x }; }),
      alCambiar: function (id) { elegido = App.agente(id); hj.titulo(tituloHoja()); pintarTipo(); armarSelectorIA(); } });
    if (agenteEl) agenteEl.classList.add('chips-caras');
    /* modelo, esfuerzo y ahorro de sus corridas (el mismo selector de las charlas): por defecto, los del agente.
       Sirve para darle más potencia (o gastar menos) a una tarea puntual sin tocar la ficha del agente. */
    var iaElegida = (t && t.ia) || {}, selectorIA = null, cajaIA = h('div');
    function armarSelectorIA() {
      if (selectorIA) iaElegida = selectorIA.valor();
      selectorIA = App.SelectorCharla({ modelo: elegido ? elegido.modelo : null, esfuerzo: elegido ? elegido.esfuerzo : null, valor: iaElegida,
        titulo: 'Modelo, esfuerzo y ahorro de esta tarea' });
      App.add(App.vaciar(cajaIA), selectorIA);
    }
    armarSelectorIA();
    /* «Cuándo» (tipo, días o fecha y hora) va junto y a la vista, en una caja agrupada; archivos y modelo quedan en
       «Más opciones», que se despliega en el lugar */
    var tipoEl = App.elegir({ forma: 'segmento', etiqueta: 'Tipo', valor: unica, opciones: [{ valor: false, titulo: 'Se repite' }, { valor: true, titulo: 'Una vez' }],
      alCambiar: function (v) { unica = v; pintarTipo(); } });
    var cuandoEl = t ? null : App.elegir({ forma: 'segmento', etiqueta: 'Cuándo se hace', valor: ahora, opciones: [{ valor: true, titulo: 'Ahora' }, { valor: false, titulo: 'En una fecha' }],
      alCambiar: function (v) { ahora = v; pintarTipo(); } });
    var diasEl = App.elegir({ multiple: true, forma: 'chips', etiqueta: 'Días', valor: (t ? t.dias : pre.fecha ? [diaISO(pre.fecha)] : [1, 2, 3, 4, 5]),
      opciones: DIAS.map(function (d) { return { valor: d[0], titulo: d[1], sub: d[2] }; }), alCambiar: function () { pintarTipo(); } });
    diasEl.classList.add('ft-dias');
    /* se repite cada semana (días de la semana) o cada mes (días del mes: el 1 y el 15, por ejemplo) */
    /* «Trimestral»: días del mes y en qué meses (arranca con el trimestre del mes de hoy; se pueden tocar los meses,
       así también sirve para semestral o anual) */
    var frec = t && t.diasMes && t.diasMes.length ? (t.meses && t.meses.length ? 'meses' : 'mes') : t && t.cadaHoras ? 'horas' : 'semana';
    var porMes = frec === 'mes' || frec === 'meses';
    /* «Por horas»: cada cuántas horas (solo las que entran justo en el día, así las horas quedan siempre las mismas) y,
       si se elige, el rango del día en que corre (por defecto de 8 a 22, para que no corra de noche) */
    var cadaEl = App.elegir({ forma: 'chips', etiqueta: 'Cada cuántas horas', valor: t && t.cadaHoras ? t.cadaHoras : 2,
      opciones: [1, 2, 3, 4, 6, 8, 12].map(function (n) { return { valor: n, titulo: n + ' h' }; }), alCambiar: function () { pintarTipo(); } });
    cadaEl.classList.add('ft-cada');
    var conRango = !(t && t.cadaHoras && !t.horaFin);
    var rangoEl = App.elegir({ forma: 'segmento', etiqueta: 'Horario', valor: conRango, opciones: [{ valor: true, titulo: 'Solo un rango' }, { valor: false, titulo: 'Todo el día' }],
      alCambiar: function (v) { conRango = v; hora.value = v ? '08:00' : '00:00'; pintarTipo(); } });
    var horaFin = App.campoHora({ valor: t && t.horaFin ? t.horaFin : '22:00', etiqueta: 'Hasta', 'class': 'ft-valor', alCambiar: function () { pintarTipo(); } });
    var rangoA = h('span.ft-rango-a', 'a');
    var mesHoy = new Date().getMonth() + 1, base = ((mesHoy - 1) % 3) + 1;
    var mesesEl = App.elegir({ multiple: true, forma: 'chips', etiqueta: 'Meses', valor: (t && t.meses ? t.meses : [base, base + 3, base + 6, base + 9]),
      opciones: App.MESES_CORTO.slice(1).map(function (m, i) { return { valor: i + 1, titulo: m }; }) });
    mesesEl.classList.add('ft-meses');
    var repiteEl = App.elegir({ forma: 'segmento', etiqueta: 'Se repite', valor: frec,
      opciones: [{ valor: 'horas', titulo: 'Por horas' }, { valor: 'semana', titulo: 'Semanal' }, { valor: 'mes', titulo: 'Mensual' }, { valor: 'meses', titulo: 'Trimestral' }],
      alCambiar: function (v) {
        /* al pasar a «Por horas» arranca a las 8 (de 8 a 22); al volver a una vez por día queda la hora que tenía */
        if (v === 'horas' && frec !== 'horas' && !(t && t.cadaHoras)) hora.value = conRango ? '08:00' : '00:00';
        frec = v; porMes = v === 'mes' || v === 'meses'; pintarTipo();
      } });
    var diasMesEl = App.elegir({ multiple: true, forma: 'chips', etiqueta: 'Días del mes',
      valor: (t && t.diasMes ? t.diasMes : pre.fecha ? [+pre.fecha.split('-')[2]] : [1]),
      opciones: Array.from({ length: 31 }, function (_, i) { return { valor: i + 1, titulo: String(i + 1) }; }) });
    diasMesEl.classList.add('ft-dias-mes');
    var hora = App.campoHora({ valor: t ? t.hora : (pre.hora || '08:00'), etiqueta: 'Hora', 'class': 'ft-valor', alCambiar: function () { pintarTipo(); } });
    var fecha = h('input.campo.ft-valor', { type: 'date', value: t && t.fecha ? t.fecha : (pre.fecha || hoyISO()), 'aria-label': 'Fecha' });
    var zona = h('input.campo.ft-zona', { value: t ? t.zona : zonaSistema(), placeholder: 'America/Argentina/Buenos_Aires', list: 'hq-zonas', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Zona horaria' });
    var lista = h('datalist', { id: 'hq-zonas' });
    try { (Intl.supportedValuesOf('timeZone') || []).forEach(function (z) { lista.appendChild(h('option', { value: z })); }); } catch (e) { /* sin lista: se escribe a mano */ }
    var zonaAbierta = !!(t && t.zona && t.zona !== zonaSistema());
    var activa = App.interruptor(t ? t.activa !== false : true, null, 'Activa');
    var err = h('div.error-txt');
    var ayudaTipo = h('span'), ayudaConsigna = h('div.ayuda.antes'), ayudaArchivos = h('div.ayuda.antes');
    /* archivos: los que ya lleva la tarea (se pueden sacar) y los nuevos. Si se suelta uno sobre la hoja, «Más opciones»
       se abre para que se vea */
    var adj = App.Adjuntos({ texto: 'Adjuntar archivos', error: err, alCambiar: function () { abrirMas(true); } });
    adj.zona(hj.cuerpo, consigna);
    var quitados = [], guardados = h('div');
    function pintarGuardados() {
      var quedan = ((t && t.archivos) || []).filter(function (r) { return quitados.indexOf(r) < 0; });
      App.vaciar(guardados);
      if (quedan.length) guardados.appendChild(App.Adjuntos.chips(quedan, function (r) { quitados.push(r); pintarGuardados(); }));
    }
    pintarGuardados();

    var zonaLink = h('span.ft-zona-link', ' Hora de ' + (zonaSistema() || 'tu compu') + ' · ',
      h('button.enlace', { type: 'button', onclick: function () { zonaAbierta = true; pintarTipo(); zona.focus(); } }, 'Otra zona horaria'));
    var notaHecha = h('span', 'Esta tarea ya se hizo. Si le cambiás la fecha o la hora, se vuelve a hacer (y deja otra entrega).');
    /* las filas de «Cuándo»: [etiqueta, control]; las que no corresponden al tipo elegido se esconden */
    var F = { tipo: ['Tipo', tipoEl], cuando: cuandoEl ? ['Se hace', cuandoEl] : null, repite: ['Frecuencia', repiteEl], cada: ['Cada', cadaEl], rango: ['Horario', rangoEl], dias: ['Días', diasEl], diasMes: ['Días', diasMesEl], meses: ['Meses', mesesEl], fecha: ['Fecha', fecha], hora: [h('span.ft-hora-etq', 'Hora'), h('span.ft-rango', hora, rangoA, horaFin)],
      zona: ['Zona horaria', [zona, lista]], activa: t ? ['Activa', activa] : null };
    var claves = Object.keys(F).filter(function (k) { return F[k]; });
    var cajaCuando = App.grupoForm(claves.map(function (k) { return F[k]; }), [ayudaTipo, zonaLink, ' ', notaHecha]);
    cajaCuando.classList.add('ft-cuando');
    var filas = {};
    cajaCuando.querySelectorAll('.gf-fila').forEach(function (el, i) { filas[claves[i]] = el; });
    /* una tarea nueva arranca activa; el interruptor para crearla en pausa queda en «Más opciones» */
    var filaActiva = t ? filas.activa : App.grupoForm([['Activa', activa]], 'Apagada, la tarea queda guardada pero no corre hasta que la prendas.');

    /* «Más opciones»: archivos, modelo y esfuerzo (y crearla en pausa). Arranca abierta si la tarea ya lleva algo de eso */
    var masAbierto = false;
    var masCuerpo = h('div.ft-mas-cuerpo',
      App.grupoForm([
        [h('span.gf-tit', 'Archivos'), [ayudaArchivos, guardados, h('div', adj.boton, adj.input), adj.lista], { ancho: true }],
        ['Modelo y esfuerzo', cajaIA, { ancho: true, ayuda: 'Por defecto, los del agente. Cambialos si esta tarea necesita más potencia (o menos gasto); vale solo para ella.' }]]),
      t ? null : filaActiva);
    var masFila = h('button.ft-mas-fila', { type: 'button', onclick: function () { abrirMas(!masAbierto); } },
      h('span.ft-mas-tit', 'Más opciones'), h('span.ft-mas-sub', 'Archivos, modelo y esfuerzo'), App.icono('flecha'));
    function abrirMas(si) {
      masAbierto = !!si;
      masFila.setAttribute('aria-expanded', masAbierto ? 'true' : 'false');
      masCuerpo.hidden = !masAbierto;
    }
    abrirMas(!!(t && (((t.archivos || []).length) || (t.ia && Object.keys(t.ia).length))));

    function ver(el, si) { if (el) el.classList.toggle('oculto', !si); }
    function pintarTipo() {
      var unaYa = unica && !t && ahora;
      var porHoras = !unica && frec === 'horas';
      ver(filas.cada, porHoras); ver(filas.rango, porHoras); ver(rangoA, porHoras && conRango); ver(horaFin, porHoras && conRango);
      filas.hora.querySelector('.ft-hora-etq').textContent = porHoras ? (conRango ? 'De' : 'Desde') : 'Hora';
      ver(filas.repite, !unica); ver(filas.dias, !unica && !porMes); ver(filas.diasMes, !unica && porMes); ver(filas.meses, !unica && frec === 'meses'); ver(filas.cuando, unica); ver(filas.fecha, unica && !unaYa);
      ver(filas.hora, !unaYa); ver(zonaLink, !unaYa && !zonaAbierta); ver(filas.zona, !unaYa && zonaAbierta);
      ver(filaActiva, !unaYa && !hecha); ver(notaHecha, unica && hecha);
      ayudaTipo.textContent = porHoras ? textoPorHorasAyuda() : unica ? (unaYa ? 'Se hace ahora, una vez, y la tarea queda hecha.' : 'Se hace una vez y la tarea queda hecha.') : frec === 'meses' ? 'Corre esos días solo en los meses marcados (para cada tres meses, uno sí y dos no). Podés marcar otros meses: dos para semestral, uno para anual. Si un mes no tiene ese día, corre el último.'
        : porMes ? 'Corre esos días de cada mes, a la hora que elijas. Si un mes no tiene ese día (29, 30 o 31), corre el último día del mes.'
        : 'Corre los días y a la hora que elijas, todas las semanas.';
      consigna.placeholder = unica ? 'Lo que ' + nom() + ' tiene que hacer y entregar, como si se lo escribieras en el chat.'
        : 'Lo que ' + nom() + ' tiene que hacer cada vez, como si se lo escribieras en el chat.';
      ayudaConsigna.textContent = unica
        ? 'Se hace en una conversación nueva y con sus permisos de siempre. Deja una entrega para revisar.'
        : porHoras ? 'Se le pide al agente en una conversación nueva cada vez, con sus permisos de siempre. Deja una entrega solo cuando encontró algo nuevo.'
        : 'Se le pide al agente en una conversación nueva cada vez, con sus permisos de siempre. Cada vez deja una entrega.';
      ayudaArchivos.textContent = 'Lo que ' + nom() + ' tiene que mirar cada vez que haga la tarea (fotos, documentos…).';
    }

    /* «Corre a las 08:00, 10:00 … y 22:00, de lunes a viernes: 8 veces por día.» */
    function textoPorHorasAyuda() {
      var hs = App.horasPorHoras(hora.value, cadaEl.valor(), conRango ? horaFin.value : null);
      if (conRango && hora.value >= horaFin.value) return 'La hora de fin tiene que ser después de la de inicio.';
      var lista = hs.map(App.hora), n = hs.length;
      var cuando = n > 8 ? lista.slice(0, 3).join(', ') + ' … y ' + lista[n - 1] : n > 1 ? lista.slice(0, -1).join(', ') + ' y ' + lista[n - 1] : lista.join('');
      var dias = textoDias(diasEl.valor().map(Number)).toLowerCase();
      dias = dias === 'lun a vie' ? 'de lunes a viernes' : dias === 'todos los días' || dias === 'fines de semana' ? dias : 'los ' + dias;
      return 'Corre a las ' + cuando + ', ' + dias + ': ' + n + (n === 1 ? ' vez' : ' veces') + ' por día. Solo deja una entrega cuando encontró algo.';
    }

    /* salió de una charla: con quién, y un botón para volver a ella */
    var filaCharla = t && t.charla && t.origen && t.origen.chat ? App.avisoCaja('info', ['Salió de una charla con ', h('b', t.charla.nombre), '.'], { icono: 'charla',
      acciones: [h('button.btn.chico', { type: 'button', onclick: function () { hj.descartar(); App.Agente.abrirSesion(t.charla.agente, t.origen.chat); } }, 'Ver la charla')] }) : null;
    /* una tarea nueva también se le puede pedir a la secretaría (docs/plan-secretaria-creadora.md) */
    if (!t && App.pistaSecretaria) App.add(hj.cuerpo, App.pistaSecretaria('Decile qué querés que se haga y cuándo.', hj.descartar));
    /* un solo sistema (App.grupoForm): qué y para quién en una caja, cuándo en otra; archivos y modelo en «Más opciones» */
    App.add(hj.cuerpo,
      filaCharla,
      App.grupoForm([
        agenteEl ? ['Para quién', agenteEl, { ancho: true }] : null,
        ['Nombre', nombre, { ancho: true }],
        [h('span.gf-tit', 'Consigna'), [ayudaConsigna, consigna], { ancho: true }]].filter(Boolean)),
      App.seccion('Cuándo', cajaCuando),
      h('div.ft-mas', masFila, masCuerpo),
      err);
    var guardar = h('button.btn.primario', { onclick: function () {
      if (!elegido) { err.textContent = 'Elegí para quién es la tarea.'; return; }
      var d = diasEl.valor().map(Number).sort(function (x, y) { return x - y; });
      var cuerpo = { nombre: nombre.value.trim(), consigna: consigna.value.trim(), zona: (zonaAbierta ? zona.value.trim() : '') || (t ? t.zona : '') || zonaSistema() };
      if (!cuerpo.nombre) { err.textContent = 'Poné un nombre.'; return; }
      if (!cuerpo.consigna) { err.textContent = 'Escribí la consigna.'; return; }
      if (unica && !t && ahora) {
        cuerpo.tipo = 'unica'; cuerpo.ahora = true;
      } else {
        cuerpo.hora = hora.value;
        if (!/^\d\d:\d\d$/.test(cuerpo.hora)) { err.textContent = 'Elegí la hora.'; return; }
        if (!hecha) cuerpo.activa = activa.valor();
        if (unica) {
          cuerpo.tipo = 'unica'; cuerpo.fecha = fecha.value;
          if (!/^\d{4}-\d\d-\d\d$/.test(cuerpo.fecha)) { err.textContent = 'Elegí la fecha.'; return; }
        } else {
          cuerpo.tipo = 'repetida';
          if (porMes) {
            var dm = diasMesEl.valor().map(Number).sort(function (x, y) { return x - y; });
            if (!dm.length) { err.textContent = 'Elegí al menos un día del mes.'; return; }
            cuerpo.diasMes = dm;
            if (frec === 'meses') {
              var ms = mesesEl.valor().map(Number).sort(function (x, y) { return x - y; });
              if (!ms.length) { err.textContent = 'Elegí al menos un mes.'; return; }
              cuerpo.meses = ms;
            } else if (t && t.meses) cuerpo.meses = null;
          } else {
            cuerpo.dias = d;
            if (!d.length) { err.textContent = 'Elegí al menos un día.'; return; }
            if (frec === 'horas') {
              cuerpo.cadaHoras = cadaEl.valor();
              cuerpo.horaFin = conRango ? horaFin.value : null;
              if (conRango && cuerpo.hora >= cuerpo.horaFin) { err.textContent = 'La hora de fin tiene que ser después de la de inicio.'; return; }
              if (!t && !conRango) delete cuerpo.horaFin;
            } else if (t && t.cadaHoras) cuerpo.cadaHoras = null;
          }
        }
      }
      guardar.disabled = true; err.textContent = '';
      if (t && quitados.length) cuerpo.quitarArchivos = quitados;
      var ia = selectorIA.valor();
      if (Object.keys(ia).length) cuerpo.ia = ia;
      else if (t && t.ia) cuerpo.ia = null;
      var leidos = [];
      var p = adj.leer().then(function (archivos) {
        leidos = archivos;
        if (archivos.length) cuerpo.archivos = archivos;
        return t ? api.patch('/api/tareas/' + encodeURIComponent(t.id), cuerpo)
          : api.post('/api/tareas', Object.assign({ agente: elegido.id }, pre.origen ? { origen: pre.origen } : {}, cuerpo));
      }).then(function (r) { adj.guardarEnBiblioteca(leidos); return r; });
      p.then(function (r) {
        hj.terminar((r && r.tarea && r.tarea.id) || (t && t.id));
        App.aviso(t ? 'Cambios guardados.' : (cuerpo.ahora ? elegido.nombre + ' se puso a trabajar en eso.' : 'Tarea creada.'));
        if (cuerpo.ahora && App.Actividad) setTimeout(App.Actividad.ya, 300);
        if (alGuardar) alGuardar();
      }).catch(function (e) { err.textContent = e.message; guardar.disabled = false; });
    } }, t ? 'Guardar' : 'Crear tarea');
    App.add(hj.pie, App.acciones(null, [App.boton.cancelar(hj), guardar]));
    pintarTipo();
  }

  function cerrar() { if (App.modoDerecho() === 'agente') App.cerrarDerecho(); else alCerrar(); }
  function alCerrar() { actual = null; App.Oficina.elegir(null); App.marcarEstados(); }

  /* abre la hoja de «Nueva tarea» (de un agente, o sin agente: arriba se elige) con datos precargados (desde un pendiente de reunión) */
  function nuevaTarea(id, pre, alGuardar) {
    var a = id ? App.agente(id) : null;
    if (id && !a) return;
    hojaTarea(a, null, alGuardar, pre);
  }
  /* abre la hoja de «Editar tarea» desde fuera de la ficha (el panel global de Tareas) */
  function editarTarea(t, alGuardar) {
    var a = App.agente(t.agente); if (!a) return;
    hojaTarea(a, t, alGuardar);
  }

  App.Agente = { abrir: abrir, abrirVisor: abrirVisor, mandar: mandar,
    /* «Limpiar charlas viejas» borró estas sesiones: la que estaba abierta de algún agente pasa a una charla nueva */
    alBorrarCharlas: function (sids) {
      Object.keys(sesiones).forEach(function (id) { if (sids.indexOf(sesiones[id]) >= 0 && !enCurso[id]) nueva(id); });
    },
    /* llegó o se respondió un pedido de permiso (permisos.js): el número junto al campo y su lista */
    alCambiarPermisos: function () { if (actual) { actualizarAvisos(actual); llenarEsperan(actual); } }, cerrar: cerrar, alCerrar: alCerrar, actual: function () { return actual; }, nuevaTarea: nuevaTarea, editarTarea: editarTarea,
    /* abre una conversación concreta del agente (p. ej. la de una entrega) en su pestaña de chat */
    /* el hilo de un encargo, desde su tarjeta plegada en Hablar: info {titulo, de, creado} */
    abrirHilo: function (id, sid, info) {
      var a = App.agente(id); if (!a) return;
      hiloVivo = Object.assign({ id: id, sid: sid }, info || {});
      actual = id; sesionFija = sid; pestana = 'chat'; App.Oficina.elegir(id); App.abrirDerecho('agente'); abrirSesion(a, sid); App.marcarEstados();
    },
    hiloAbierto: function (id) { return !!(hiloVivo && hiloVivo.id === id); },
    /* Hablar en hilos: si está prendido; abrir un hilo en Hablar (la ruta #/hablar/hilo/…, nav.js); el hilo abierto al
       costado (avisos.js no lo deja como sin leer); y avisar que cambió lo que tiene algo nuevo */
    hilosPrendidos: hilosPrendido,
    hilosEnLista: function () { return hilosPrendido() && !canalPrendido(); },
    canalPrendido: canalPrendido,
    pintarHilosLista: pintarHilosLista,
    abrirHiloEnHablar: function (agente, sid, volver) {
      var a = App.agente(actual);
      if (a && enHablar(a) && App.modoDerecho() === 'agente') { setTimeout(function () { abrirHiloLado(agente, sid, volver); }, 0); return; }
      hiloPedido = { agente: agente, sid: sid, volver: volver || null };
    },
    hiloAlLado: function () { return hiloLado ? { agente: hiloLado.agente, sid: hiloLado.sid } : null; },
    alCambiarNuevos: alCambiarNuevos,
    /* Equipo › una persona: sus hilos (#/equipo/<id>/hilos) */
    abrirHilos: function (id) {
      var a = App.agente(id); if (!a) return;
      if (actual !== id) { lado = 'detalles'; ladoFiltro = ''; visor = null; hiloLado = null; hiloDom = null; }
      hiloVivo = null; actual = id; sesionFija = null; pestana = 'chat'; vistaHilos = true; ladoMovil = false;
      App.Oficina.elegir(id); App.abrirDerecho('agente'); pintar(); App.marcarEstados();
      if (App.Nav.cargarCharlas) App.Nav.cargarCharlas().then(function () { if (actual === id && vistaHilos) repintar(id); });
    },
    vistaHilos: function () { return vistaHilos; },
    abrirSesion: function (id, sid) {
      var a = App.agente(id); if (!a) return;
      hiloVivo = null;
      actual = id; sesionFija = sid; pestana = 'chat'; App.Oficina.elegir(id); App.abrirDerecho('agente'); abrirSesion(a, sid); App.marcarEstados();
    },
    /* abre la charla de `id` con `texto` ya escrito en el campo, sin mandarlo («Preguntarle a Clara» desde el menú de una fila) */
    preguntar: function (id, texto) { if (!App.agente(id)) return; borradores[id] = texto; abrir(id, 'chat'); },
    nueva: nueva, compartir: compartir, enviarEn: enviarEn, hablarNueva: hablarNueva, conversar: conversar, vivo: vivo, sesionVoz: sesionVoz, precargar: precargar,
    ocupado: function (id) { return !!enCurso[id]; },
    sesion: function (id) { return sesiones[id] || null; },
    sesionFija: function () { return sesionFija; },
    pestana: function () { return actual ? pestana : 'chat'; },
    lado: function () { return pestana === 'chat' ? lado : pestana; }, verLado: verLado, repintarLado: repintarLado, PESTANAS: PESTANAS,
    verTarea: verTarea, verCorriendo: verCorriendo,
    /* la tarea que muestra el panel ({id, editando}), para la ruta; editarla por id (#/trabajo/tareas/<id>/editar) */
    tareaEnPanel: function () { return tareaPanel; },
    editarTareaId: function (tid) {
      api.get('/api/tareas/' + encodeURIComponent(tid)).then(function (r) {
        if (!r.tarea || !App.agente(r.tarea.agente)) { App.aviso('Esa tarea ya no está.', true); return; }
        hojaTarea(App.agente(r.tarea.agente), r.tarea);
      }).catch(App.fallo);
    },
    tareaConCambios: function () { return !!(sucioTarea && sucioTarea()); },
    descartarTarea: function () { sucioTarea = null; },
    /* elegiste una charla (en la columna de detalles o en el menú del título) y `ruta` es la suya: en la compu la columna
       vuelve a «Detalles» y se navega como siempre. En el celular la charla nueva toma el lugar de la que estaba abierta:
       primero se sacan del historial los pasos de Detalles y sus listas, y después se reemplaza la entrada de la charla,
       así un solo Atrás vuelve a la lista de personas (antes hacían falta tres) */
    elegirCharla: function (ruta) {
      if (esCompu()) { verLado('detalles'); App.Nav.ir(ruta); return; }
      /* desde un menú (el del título): primero se va su entrada del historial (base.js la saca con un Atrás que nadie más
         escucha), y recién ahí se sigue */
      var t0 = Date.now();
      (function mirar() {
        var st = history.state;
        if (st && st.emergente && Date.now() - t0 < 1500) { setTimeout(mirar, 30); return; }
        sacarLadoYReemplazar(ruta);
      })();
    } };
  /* celular (ver elegirCharla): saca del historial los pasos de Detalles y sus listas y pone la charla en lugar de la abierta */
  function sacarLadoYReemplazar(ruta) {
    var st = history.state, n = st && st.lado ? (st.n || 0) : 0;
    if (ladoMovil) cerrarLadoMovil(true);
    function reemplazar() {
      if (location.hash !== ruta) history.replaceState(history.state && !history.state.lado ? history.state : null, '', ruta);
      App.Nav.aplicar(true);
    }
    if (n <= 0) { reemplazar(); return; }
    var hecho = false;
    function seguir() { if (hecho) return; hecho = true; window.removeEventListener('popstate', seguir); reemplazar(); }
    window.addEventListener('popstate', seguir);
    setTimeout(seguir, 1500);   // por si el navegador no avisa
    history.go(-n);
  }
})();
