/* Tarjetas de lo que hizo un agente en una charla (docs/plan-recados.md, U2 y U3): pasarle trabajo a un colega (con unos
   segundos para deshacer, o como propuesta), preguntarle algo a la persona con opciones, o proponer una acción (evento,
   mail). Se ven debajo de la respuesta en la charla y, lo que espera a la persona, en Bandeja › Hoy («Te esperan»).
   Y los cambios en la oficina que propone un agente en su charla (proponer_tarea; la secretaría, todo lo del Creador;
   docs/plan-secretaria-creadora.md). También las skills que propone guardar (proponer_skill) y lo que les pidió a sus
   colegas (pedir; de solo lectura).
   Usa POST /api/charlas/tarjetas/<id>; elegir una opción manda «Elijo: …» en esa charla (App.Agente.enviarEn). */
window.App = window.App || {};
App.Tarjetas = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };
  var reloj = null;

  function nombre(id) { var a = App.agente && App.agente(id); return a ? a.nombre : id; }

  /* la cuenta regresiva de las delegaciones que esperan (una sola para toda la pantalla) */
  function tictac() {
    var hay = false;
    [].forEach.call(document.querySelectorAll('[data-empieza]'), function (el) {
      var s = Math.max(0, Math.round(+el.getAttribute('data-empieza') - Date.now() / 1000));
      el.textContent = s > 0 ? 'Empieza en ' + s + ' s' : 'Empezando…';
      hay = true;
    });
    if (!hay) { clearInterval(reloj); reloj = null; }
  }
  function vigilarReloj() { if (!reloj) reloj = setInterval(tictac, 1000); setTimeout(tictac, 0); }

  /* PIEZA: la tarjeta de la charla (.tj), una sola forma para todo lo que un agente deja en una charla.
     App.Tarjetas.caja(op) → div.tj.<clase>: arriba el ícono de tipo (24, radio 6, con el color del tipo), el título (13/600)
     y la insignia de estado a la derecha; el cuerpo (13) sin borde propio (un evento, un mail o un comando van adentro
     tal cual); abajo los botones a la derecha: rechazar primero y sin relleno, la acción principal al final y rellena.
     op: {clase: tipo y estado ('deleg', 'accion.hecha'…: da el color del ícono), icono, titulo: texto o nodo,
          estado?: clave o palabra de App.estado ('te_espera', 'Trabajando'…) o un nodo propio, cuerpo: nodos,
          botones?: [botones .btn.chico]} */
  function tarjeta(op) {
    var est = op.estado === null || op.estado === undefined || op.estado === '' ? null
      : op.estado.nodeType ? h('span.tj-est', op.estado) : App.estado(op.estado);
    return h('div.tj.' + op.clase,
      h('div.tj-cab', h('span.tj-ico', App.icono(op.icono)), h('span.tj-cab-txt', op.titulo), est),
      h('div.tj-cuerpo', op.cuerpo),
      op.botones && op.botones.length ? h('div.tj-pie', op.botones) : null);
  }
  function caja(clase, icono, cab, estado, cuerpo, botones) {
    return tarjeta({ clase: clase, icono: icono, titulo: cab, estado: estado, cuerpo: cuerpo, botones: botones });
  }
  function boton(texto, clase, accion) {
    return h('button.btn.chico' + (clase ? '.' + clase : ''), { onclick: function (ev) {
      var b = ev.currentTarget; b.disabled = true;
      Promise.resolve(accion()).catch(function () {}).then(function () { b.disabled = false; });
    } }, texto);
  }
  function enlaceCharla(t) {
    return h('button.tj-ver', { onclick: function () { App.Agente.abrirSesion(t.agente, t.session); } }, 'Ver la charla con ' + nombre(t.agente));
  }
  function decidir(t, accion, opcion, alCambiar, extra) {
    var cuerpo = { accion: accion };
    if (opcion !== undefined) cuerpo.opcion = opcion;
    if (extra) Object.keys(extra).forEach(function (k) { cuerpo[k] = extra[k]; });
    return App.api.post('/api/charlas/tarjetas/' + t.id, cuerpo).then(function (r) {
      if (r.mensaje && App.Agente && App.Agente.enviarEn) App.Agente.enviarEn(r.mensaje.agente, r.mensaje.session, r.mensaje.texto);
      if (alCambiar) alCambiar(r.tarjeta);
      if (App.Actividad) setTimeout(App.Actividad.ya, 200);
    }).catch(function (e) { App.aviso(e.message, true); });
  }

  /* lo que el agente le compartió al colega o al flujo de WhatsApp: exactamente esos mensajes, con un candado */
  function compartido(t) {
    if (!t.compartido || !t.compartido.length) return null;
    var n = t.compartido.length;
    return h('details.tj-compartido', h('summary', App.icono('candado'), 'Compartió ' + (n === 1 ? '1 mensaje' : n + ' mensajes') + ' de WhatsApp'),
      t.compartido.map(function (c) {
        var f = new Date(c.ts * 1000);
        var cuando = String(f.getDate()).padStart(2, '0') + '/' + String(f.getMonth() + 1).padStart(2, '0') + ' ' + App.hora(f);
        return h('div.tj-cita', h('small', c.de + (c.chat && c.chat !== c.de ? ' en «' + c.chat + '»' : '') + ' · ' + cuando), h('div', c.texto));
      }),
      h('div.tj-nota', 'Le llegó solo esto, no el chat.'));
  }
  function fecha(cuando) { return cuando.fecha.split('-').reverse().join('/') + ' a las ' + App.hora(cuando.hora); }

  /* el juez (modo activo): mientras mira una propuesta, y cuando la dejó pasar sin preguntarte */
  function notaJuez(mira, dejo) {
    if (dejo) return h('div.tj-nota', 'Lo dejó pasar el juez: no hacía falta preguntarte.');
    if (mira) return h('div.tj-nota', 'El juez lo está mirando…');
    return null;
  }

  var EST_DELEG = { propuesta: 'te_espera', esperando: '', corriendo: 'trabajando', programada: 'Programado', hecha: 'listo', fallida: 'fallo', cancelada: 'cancelada' };
  /* `op`: {enBandeja, alCambiar} */
  /* en la charla, un encargo que ya arrancó se pliega a un renglón: la cara de quien lo hace, qué es y cómo va; tocarlo
     abre su hilo (la charla del colega con ese encargo). Lo que espera algo de vos sigue con la tarjeta entera. */
  var PLEGADA = { corriendo: 'Trabajando…', hecha: 'Listo', fallida: 'No pudo', cancelada: 'No se lo pasó' };
  function plegada(t) {
    var a = (App.agente && App.agente(t.para)) || { id: t.para, nombre: t.para };
    var abrir = function () {
      if (t.hilo) App.Agente.abrirHilo(t.para, t.hilo, { titulo: t.nombre, de: t.agente, creado: t.creado });
    };
    var linea = t.tePregunta ? nombre(t.para) + ' te hace una pregunta'
      : (t.estado === 'hecha' && t.soloConfirmar && !t.entrega ? 'Confirmó que lo hizo' : PLEGADA[t.estado])
      + (t.estado === 'fallida' && t.error ? ' · ' + t.error : '') + ' · ' + nombre(t.para);
    var cara = a.avatar ? App.retratoImg(a, 'retrato-mini', 48) : h('span.tj-ico', App.icono('flecha'));
    var txt = h('span.tj-pl-txt', h('span.tj-pl-nom', t.nombre), h('span.tj-pl-est', t.tePregunta ? h('i.tj-pl-punto') : t.estado === 'corriendo' ? h('span.giro') : null, linea));
    /* listo y con entrega: lo que entregó se lee ahí mismo, debajo del renglón (sin ir al hilo ni a la Bandeja) */
    if (t.estado === 'hecha' && t.entrega && !t.tePregunta) return enLinea(t, cara, txt, abrir);
    var ent = t.entrega ? h('button.btn.chico', { type: 'button',
      onclick: function (ev) { ev.stopPropagation(); App.Entregables.abrir(t.entrega); } }, 'Ver') : null;
    return h('div.tj-plegada.' + t.estado + (t.tePregunta ? '.te-pregunta' : ''), { role: t.hilo ? 'button' : null, tabindex: t.hilo ? '0' : null, title: t.hilo ? 'Abrir el hilo con ' + nombre(t.para) : '',
      onclick: abrir, onkeydown: function (ev) { if (ev.key === 'Enter') abrir(); } },
      cara, txt, ent, t.hilo ? App.icono('derecha') : null);
  }

  /* el texto de cada entrega ya traída (no cambia una vez entregada) y qué tarjetas se abrieron enteras: la charla se
     redibuja seguido y no tiene que volver a pedirla ni cerrarse sola */
  var textos = {}, enteras = {};
  function traerEntrega(id) {
    if (!textos[id]) textos[id] = App.api.get('/api/entregas/' + id).then(function (r) { return r.entrega || {}; })
      .catch(function (e) { delete textos[id]; throw e; });
    return textos[id];
  }
  /* opción B de los bocetos: siempre se ve el principio del texto; «Leer todo» lo despliega y recién ahí aparecen «Abrir
     entera» y «Charla con …». Si el texto entra entero, los enlaces van directo. */
  function enLinea(t, cara, txt, abrirHilo) {
    var doc = h('div.tj-ent-doc', App.cargando('Trayendo lo que entregó…'));
    var caja = h('div.tj-ent' + (enteras[t.id] ? '.entera' : ''));
    var etiqueta = h('span', enteras[t.id] ? 'Mostrar menos' : 'Leer todo');
    var seguir = h('button.enlace.tj-ent-seguir', { type: 'button', hidden: true, onclick: function () {
      enteras[t.id] = !enteras[t.id];
      caja.classList.toggle('entera', !!enteras[t.id]);
      etiqueta.textContent = enteras[t.id] ? 'Mostrar menos' : 'Leer todo';
    } }, etiqueta, App.icono('abajo'));
    var enlaces = h('span.tj-ent-enlaces',
      h('button.enlace', { type: 'button', onclick: function () { App.Entregables.abrir(t.entrega); } }, 'Abrir entera'),
      t.hilo ? h('button.enlace', { type: 'button', onclick: abrirHilo }, 'Charla con ' + nombre(t.para)) : null);
    App.add(caja, doc, h('div.tj-ent-pie', seguir, h('span.tj-ent-esp'), enlaces));
    traerEntrega(t.entrega).then(function (e) {
      var md = App.htmlSeguro(h('div.md-doc.lectura'), App.markdown(e.texto || (e.archivos && e.archivos.length ? 'Dejó ' + (e.archivos.length === 1 ? 'un archivo' : e.archivos.length + ' archivos') + '.' : '(sin texto)')));
      App.add(App.vaciar(doc), md);
      /* ¿entra en el vistazo? sin «Leer todo» y con los enlaces a la vista */
      var medir = function (n) {
        if (!doc.isConnected) { if (n < 20) requestAnimationFrame(function () { medir(n + 1); }); return; }
        var corta = !caja.classList.contains('entera') && doc.scrollHeight <= doc.clientHeight + 2;
        caja.classList.toggle('corta', corta);
        seguir.hidden = corta;
      };
      requestAnimationFrame(function () { medir(0); });
    }).catch(function () {
      caja.classList.add('corta');
      App.add(App.vaciar(doc), h('div.tj-nota', 'No se pudo traer lo que entregó.'));
    });
    return h('div.tj-plegada.hecha.con-ent', h('div.tj-pl-fila', cara, txt), caja);
  }
  function delegacion(t, op) {
    op = op || {};
    if (!op.enBandeja && PLEGADA[t.estado] && (t.hilo || t.estado === 'cancelada')) return plegada(t);
    var para = nombre(t.para), de = nombre(t.agente);
    var cab = op.enBandeja ? de + ' te propone pasárselo a ' + para
      : t.estado === 'propuesta' ? '¿Se lo paso a ' + para + '?' : t.estado === 'cancelada' ? 'No se lo pasó a ' + para : 'Le pasó a ' + para;
    var estado = t.estado === 'esperando' ? h('span', { 'data-empieza': t.empieza || 0 }, 'Empieza en…') : EST_DELEG[t.estado] || t.estado;
    var cuerpo = [h('div.tj-tit', t.nombre), h('details.tj-consigna', h('summary', 'Consigna'), h('div', t.consigna))];
    if (t.estado === 'programada' && t.cuando) cuerpo.push(h('div.tj-nota', 'Para el ' + t.cuando.fecha.split('-').reverse().join('/') + ' a las ' + App.hora(t.cuando.hora) + '.'));
    if (t.estado === 'fallida' && t.error) cuerpo.push(h('div.tj-nota.error', t.error));
    /* «solo confirmar»: dijo que lo hizo y no hubo nada más para contar, así que no hay entrega que ver */
    if (t.estado === 'hecha' && t.soloConfirmar && !t.entrega) cuerpo.push(h('div.tj-nota', '✓ ' + para + ' confirmó que lo hizo.'));
    cuerpo.push(notaJuez(t.juezMira, t.auto && t.estado !== 'propuesta'));
    var cmp = compartido(t); if (cmp) cuerpo.push(cmp);
    var bs = [];
    if (op.enBandeja) bs.push(enlaceCharla(t));
    if (t.estado === 'propuesta') bs.push(boton('Descartar', 'fantasma', function () { return decidir(t, 'descartar', undefined, op.alCambiar); }), boton('Pasárselo', 'primario', function () { return decidir(t, 'confirmar', undefined, op.alCambiar); }));
    if (t.estado === 'esperando') bs.push(boton('Deshacer', '', function () { return decidir(t, 'cancelar', undefined, op.alCambiar); }), boton('Empezar ya', 'primario', function () { return decidir(t, 'ya', undefined, op.alCambiar); }));
    if (t.estado === 'programada') bs.push(boton('Cancelar', 'fantasma', function () { return decidir(t, 'cancelar', undefined, op.alCambiar); }));
    if (t.entrega) bs.push(boton('Ver lo que entregó', t.estado === 'hecha' ? 'primario' : '', function () { App.Entregables.abrir(t.entrega); }));
    if (t.estado === 'esperando') vigilarReloj();
    return caja('deleg' + (t.estado === 'cancelada' ? '.apagada' : ''), 'flecha', cab, estado, cuerpo, bs);
  }

  function pregunta(t, op) {
    op = op || {};
    var abierta = t.estado === 'abierta', deTarea = !!t.tarea;
    /* ya contestada con una opción: queda «Elegiste …» en gris, sin la lista (bocetos: Chips) */
    var elegida = !abierta && typeof t.elegida === 'number' && t.opciones && t.opciones[t.elegida];
    /* opciones cortas y sin detalle: chips redondos en fila, como respuestas rápidas */
    var chips = (t.opciones || []).length && (t.opciones || []).every(function (o) { return !o.detalle && String(o.texto || '').length <= 32; });
    var ops = elegida ? [] : (t.opciones || []).map(function (o, i) {
      return h('button.tj-opcion' + (t.elegida === i ? '.sel' : ''), { disabled: !abierta, onclick: function (ev) { ev.currentTarget.disabled = true; decidir(t, 'responder', i, op.alCambiar); } },
        h('b', o.texto), o.detalle ? h('small', o.detalle) : null);
    });
    /* la que dejó una tarea puede traer varios puntos (uno por renglón) y se contesta escribiendo en la charla de la corrida */
    /* en la Bandeja se contesta ahí mismo, como cualquier otra cosa (App.Contestar): le llega en su charla */
    var contestar = op.enBandeja && abierta ? App.Contestar.boton({ clave: 'pregunta:' + t.id, agente: t.agente, sid: t.session,
      etiqueta: ops.length ? 'Contestar con tus palabras' : 'Contestar', primario: !ops.length,
      alResponder: function () { if (op.alCambiar) op.alCambiar(); } }) : null;
    var nota = !abierta || op.enBandeja ? (ops.length && abierta ? 'Tocá una opción o contestale con tus palabras.' : null)
      : 'Tocá una opción o contestale con tus palabras.';
    var estado = abierta ? 'te_espera' : t.estado === 'vencida' ? 'Sin respuesta' : t.estado === 'descartada' ? 'descartada' : 'Respondida';
    var ver = op.enBandeja ? enlaceCharla(t) : null;
    /* sin ganas de contestar: «Descartar» la saca de la Bandeja (el agente no recibe nada) */
    var descartar = abierta ? boton('Descartar', 'fantasma', function () { return decidir(t, 'descartar', undefined, op.alCambiar); }) : null;
    var pie = [ver, descartar].filter(Boolean);
    return caja('preg' + (abierta ? '' : '.apagada'), 'bombilla', op.enBandeja ? nombre(t.agente) + ' te pregunta' : 'Te pregunta', estado,
      [h('div.tj-tit' + (deTarea ? '.renglones' : ''), t.texto), ops.length ? h('div.tj-opciones' + (chips ? '.chips' : ''), ops) : null,
       elegida ? h('div.tj-elegiste', App.icono('ok'), h('span', 'Elegiste «' + elegida.texto + '»')) : null, nota ? h('div.tj-nota', nota) : null, contestar],
      pie.length ? pie : null);
  }

  var EST_ACCION = { pendiente: 'te_espera', aprobada: 'Aprobada', ejecutando: 'trabajando', hecha: 'listo', ejecutada: 'listo', descartada: 'descartada', fallida: 'fallo', error: 'fallo', deshaciendo: 'trabajando', deshecha: 'Deshecha' };
  var ICONO_TIPO = { evento: 'calendario', mail: 'mail', planilla: 'planilla' };
  /* después de aprobar: se mira cada 2,5 s hasta que deja de ejecutarse (hasta 5 min) y se repinta con el resultado */
  var vigiladas = {};
  function vigilarAccion(ac, alCambiar) {
    if (vigiladas[ac.id]) return;
    var vueltas = 0;
    vigiladas[ac.id] = true;
    (function mirar() {
      setTimeout(function () {
        App.api.get('/api/acciones', { id: String(ac.id) }).then(function (r) {
          var a = r.accion;
          if (a && (a.estado === 'ejecutando' || a.estado === 'deshaciendo') && ++vueltas < 120) { mirar(); return; }
          delete vigiladas[ac.id];
          if (App.Actividad) App.Actividad.ya();
          if (alCambiar) alCambiar();
        }).catch(function () { if (++vueltas < 120) mirar(); else delete vigiladas[ac.id]; });
      }, 2500);
    })();
  }
  /* «Deshacer» de una acción hecha (la aprobaste vos o la dejó pasar el juez): lo revierte el mismo agente con sus
     herramientas (POST /api/acciones/:id/deshacer); después se mira hasta que termina */
  function deshacerAccion(ac, alCambiar) {
    return App.confirmar('¿Deshacer «' + (ac.resumen || 'la acción') + '»?',
      'El agente que la hizo la revierte: borra lo que creó o lo vuelve a como estaba. Si no se puede, te avisa.', 'Deshacer').then(function (si) {
      if (!si) return;
      return App.api.post('/api/acciones/' + ac.id + '/deshacer').then(function () {
        App.guardado('Deshaciendo…');
        vigilarAccion(ac, alCambiar);
        if (App.Actividad) App.Actividad.ya();
        if (alCambiar) alCambiar();
      }).catch(App.fallo);
    });
  }
  /* una propuesta de acción (mail, evento, planilla…): se aprueba, se corrige o se descarta ahí mismo, sin ir a la bandeja.
     `op.corregir(ac)`: en la charla, deja el campo listo para decir qué cambiar (agente.js) */
  function accion(ac, op) {
    op = op || {};
    var P = App.Propuestas, t = P ? P.tipo(ac) : 'otro', pendiente = ac.estado === 'pendiente';
    var despues = function () { if (App.Actividad) App.Actividad.ya(); if (op.alCambiar) op.alCambiar(); };
    var bs = [];
    if (op.enBandeja && ac.sid) bs.push(enlaceCharla({ agente: ac.agente, session: ac.sid }));
    else if (ac.entrega) bs.push(h('button.tj-ver', { onclick: function () { App.Entregables.abrir(ac.entrega); } }, pendiente ? 'Abrir en la bandeja' : 'Ver en la bandeja'));
    if (pendiente && ac.entrega) {
      bs.push(boton('Descartar', 'fantasma', function () {
        return App.api.post('/api/entregas/' + ac.entrega + '/descartar-accion').then(function (r) { despues(); App.Propuestas.porQue(r && r.accion); }).catch(App.fallo);
      }));
      if (op.corregir && !ac.mail) bs.push(boton('Corregir', '', function () { op.corregir(ac); }));   // un mail escrito se cambia ahí mismo («Cambiar»)
      var aprobar = function (como) {
        return (P ? P.ejecutar(ac.entrega, ac, como) : App.api.post('/api/entregas/' + ac.entrega + '/ejecutar')).then(function () {
          vigilarAccion(ac, op.alCambiar);
          despues();
        }).catch(App.fallo);
      };
      if (ac.mail) bs.push(boton('Guardar borrador', '', function () { return aprobar('borrador'); }));
      bs.push(boton(P ? P.textoAprobar(ac) : 'Aprobar y ejecutar', 'primario', function () { return aprobar('mandar'); }));
    }
    if (ac.estado === 'hecha') bs.push(boton('Deshacer', 'fantasma', function () { return deshacerAccion(ac, op.alCambiar); }));
    if (ac.estado === 'ejecutando' || ac.estado === 'deshaciendo') vigilarAccion(ac, op.alCambiar);
    var estado = EST_ACCION[ac.estado] || ac.estado;
    var res = (ac.estado === 'hecha' || ac.estado === 'error') && ac.resultado ? String(ac.resultado).replace(/[*_`#>]/g, '').trim() : '';
    if (res.length > 280) res = res.slice(0, 279) + '…';
    var noDeshecha = ac.estado === 'hecha' && ac.noDeshecha ? 'No se pudo deshacer: ' + ac.noDeshecha : '';
    /* el título es lo que propone («Reunión con el proveedor»); el evento, el mail o la planilla son el cuerpo, sin borde
       propio (P.tarjeta compacta) */
    return caja('accion' + (ac.estado === 'descartada' || ac.estado === 'deshecha' ? '.apagada' : '') + (ac.estado === 'hecha' ? '.hecha' : ''), ICONO_TIPO[t] || 'flecha',
      (op.enBandeja ? nombre(ac.agente) + ' propone: ' : '') + (ac.resumen || 'Propuesta'), estado,
      [P ? P.tarjeta(ac, { compacto: true }) : null, notaJuez(ac.juezMira, ac.auto),
        res ? h('div.tj-resultado' + (ac.estado === 'error' ? '.error' : ''), App.icono(ac.estado === 'error' ? 'alerta' : 'ok'), h('span', res)) : null,
        noDeshecha ? h('div.tj-resultado.error', App.icono('alerta'), h('span', noDeshecha)) : null], bs);
  }

  /* un flujo que arrancó el agente: propuesta, ventana para deshacer o programado, después sigue la corrida (en qué paso
     va) y, cuando te espera, se aprueba, se piden cambios o se da por hecho el paso tuyo ahí mismo */
  var EST_FLUJO = { propuesta: 'te_espera', esperando: '', programada: 'Programado', en_curso: 'trabajando', te_espera: 'te_espera', hecha: 'listo', trabada: 'fallo', cancelada: 'cancelada', fallida: 'fallo', cortada: 'cortada' };
  /* quién hace un paso de una cadena («vos» si es de la persona) */
  function quienPaso(id) { return id === 'persona' ? 'vos' : nombre(id); }
  function flujo(t, op) {
    op = op || {};
    var de = nombre(t.agente), fl = t.flujoNombre || t.flujo;
    var cab = op.enBandeja ? (t.estado === 'propuesta' ? de + ' te propone arrancar ' + fl : 'Flujo ' + fl + ' · lo arrancó ' + de)
      : t.estado === 'propuesta' ? '¿Arranco ' + fl + '?' : t.estado === 'cancelada' && !t.corrida ? 'No arrancó ' + fl : 'Flujo ' + fl;
    /* una cadena de una vez no es un flujo de la oficina: se presenta como lo que es */
    if (t.cadena) cab = op.enBandeja ? (t.estado === 'propuesta' ? de + ' te propone una cadena' : 'Cadena · la armó ' + de)
      : t.estado === 'propuesta' ? '¿Arranco esta cadena?' : t.estado === 'cancelada' && !t.corrida ? 'No arrancó la cadena' : 'Cadena de una vez';
    var estado = t.estado === 'esperando' ? h('span', { 'data-empieza': t.empieza || 0 }, 'Empieza en…') : EST_FLUJO[t.estado] || t.estado;
    var cuerpo = [h('div.tj-tit', t.nombre)];
    if (t.por_que && (t.estado === 'propuesta' || t.estado === 'esperando')) cuerpo.push(h('div.tj-nota', t.por_que));
    /* los pasos, con el actual marcado */
    if (t.pasos && t.pasos.length) {
      cuerpo.push(h('div.tj-pasos', t.pasos.map(function (p, i) {
        var cortada = t.estado === 'cortada';
        var cls = typeof t.paso !== 'number' ? '' : i < t.paso || t.estado === 'hecha' || (cortada && i === t.paso) ? '.hecho' : cortada ? '.salteado' : i === t.paso ? '.actual' : '';
        /* en una cadena no hay un flujo conocido detrás: cada paso dice quién lo hace */
        var q = t.cadena && t.quienes && t.quienes[i] ? ' · ' + quienPaso(t.quienes[i]) : '';
        return h('span.tj-paso' + cls, p + q);
      })));
    }
    /* el proyecto en el que corre: en la propuesta se puede cambiar o sacar (va con «Arrancarlo»); después, se abre */
    var eleccion = null;   // lo que eligió la persona acá: {proyecto} | {nuevo} | {sinProyecto: true}; null = como vino
    var lineaProy = h('div.tj-nota.tj-proy');
    function pintarProy() {
      App.vaciar(lineaProy);
      var enlace = function (texto, fn) { return h('button.enlace', { type: 'button', onclick: fn }, texto); };
      var slug = eleccion ? eleccion.proyecto : t.proyecto, nuevo = eleccion ? eleccion.nuevo : (t.proyectoNuevo || {}).titulo;
      var titulo = eleccion ? eleccion.titulo : t.proyectoTitulo;
      if (t.estado !== 'propuesta') {
        if (!t.proyecto) { lineaProy.hidden = true; return; }
        App.add(lineaProy, 'Proyecto: ', enlace('«' + (t.proyectoTitulo || t.proyecto) + '»', function () { App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(t.proyecto)); }));
        return;
      }
      var elegir = function () {
        if (!App.Proyectos || !App.Proyectos.elegirDestino) return;
        App.Proyectos.elegirDestino({ proyecto: slug, nuevo: nuevo, principal: ['Elegir', 'Elegir'], ayuda: 'Se crea cuando arranca.' },
          function (d, tit) { eleccion = d.nuevo ? { nuevo: d.nuevo } : { proyecto: d.proyecto, titulo: tit }; pintarProy(); });
      };
      if (slug) App.add(lineaProy, 'Va al proyecto «' + (titulo || slug) + '». ');
      else if (nuevo) App.add(lineaProy, 'Arma el proyecto «' + nuevo + '». ');
      if (slug || nuevo) App.add(lineaProy, enlace('Cambiar', elegir), ' · ', enlace('Sin proyecto', function () { eleccion = { sinProyecto: true }; pintarProy(); }));
      else App.add(lineaProy, enlace('Llevar a un proyecto…', elegir));
    }
    pintarProy();
    cuerpo.push(lineaProy);
    var conProyecto = function () { return !eleccion ? undefined : eleccion.sinProyecto ? { sinProyecto: true } : eleccion.nuevo ? { nuevo: eleccion.nuevo } : { proyecto: eleccion.proyecto }; };
    if (t.estado === 'te_espera') cuerpo.push(h('div.tj-nota', t.espera === 'aprobacion' ? (nombre(t.quien) + ' terminó «' + t.pasoNombre + '»: falta tu aprobación.') : 'Te toca: ' + t.pasoNombre + '.'));
    else if (t.estado === 'en_curso' && t.pasoNombre) cuerpo.push(h('div.tj-nota', 'Ahora: ' + t.pasoNombre + (t.quien ? ' (' + nombre(t.quien) + ')' : '') + '.'));
    if (t.estado === 'programada' && t.cuando) cuerpo.push(h('div.tj-nota', 'Para el ' + fecha(t.cuando) + '.'));
    if ((t.estado === 'trabada' || t.estado === 'fallida') && t.error) cuerpo.push(h('div.tj-nota.error', t.error));
    if (t.estado === 'cortada') cuerpo.push(h('div.tj-nota', (t.quien ? quienPaso(t.quien) : 'Alguien') + ' cortó en «' + (t.pasoNombre || '') + '»' + (t.motivo ? ': ' + t.motivo : '.')));
    var datos = t.datos && typeof t.datos === 'object' ? Object.keys(t.datos) : [];
    cuerpo.push(h('details.tj-consigna', h('summary', 'Con qué arranca'), h('div', (t.contexto || '') + (datos.length ? '\n\n' + datos.map(function (k) { return k + ': ' + t.datos[k]; }).join('\n') : ''))));
    var cmp = compartido(t); if (cmp) cuerpo.push(cmp);
    /* pedir cambios o contar cómo te fue: una nota que se abre ahí mismo */
    var nota = null;
    var conNota = function (accion, etiqueta, ph, obligatoria) {
      return boton(etiqueta, '', function () {
        if (!nota) {
          nota = h('textarea.campo', { rows: 2, placeholder: ph });
          cuerpoEl.appendChild(nota); nota.focus(); return;
        }
        if (obligatoria && !nota.value.trim()) { nota.focus(); return; }
        return decidir(t, accion, undefined, op.alCambiar, { nota: nota.value });
      });
    };
    var bs = [];
    if (op.enBandeja) bs.push(enlaceCharla(t));
    else if (t.corrida && App.Flujos && App.Flujos.verCorrida) bs.push(h('button.tj-ver', { onclick: function () { App.Flujos.verCorrida(t.corrida); } }, 'Ver la corrida'));
    if (t.estado === 'propuesta') bs.push(boton('Descartar', 'fantasma', function () { return decidir(t, 'descartar', undefined, op.alCambiar); }), boton('Arrancarlo', 'primario', function () { return decidir(t, 'confirmar', undefined, op.alCambiar, conProyecto()); }));
    if (t.estado === 'esperando') bs.push(boton('Deshacer', '', function () { return decidir(t, 'cancelar', undefined, op.alCambiar); }), boton('Empezar ya', 'primario', function () { return decidir(t, 'ya', undefined, op.alCambiar); }));
    if (t.estado === 'programada') bs.push(boton('Cancelar', 'fantasma', function () { return decidir(t, 'cancelar', undefined, op.alCambiar); }), boton('Arrancar ya', '', function () { return decidir(t, 'ya', undefined, op.alCambiar); }));
    if (t.estado === 'te_espera' && t.espera === 'aprobacion') {
      if (t.entrega) bs.push(boton('Ver lo que entregó', '', function () { App.Entregables.abrir(t.entrega); }));
      bs.push(conNota('cambios', 'Pedir cambios', 'Qué querés que cambie', true), boton('Aprobar', 'primario', function () { return decidir(t, 'aprobar', undefined, op.alCambiar); }));
    }
    if (t.estado === 'te_espera' && t.espera === 'persona') bs.push(conNota('hecho', 'Hecho, con una nota', 'Lo que quieras contar (opcional)', false), boton('Hecho', 'primario', function () { return decidir(t, 'hecho', undefined, op.alCambiar); }));
    if (t.estado === 'esperando') vigilarReloj();
    var el = caja('flujo' + (t.estado === 'cancelada' || t.estado === 'fallida' ? '.apagada' : ''), 'flujo', cab, estado, cuerpo, bs);
    var cuerpoEl = el.querySelector('.tj-cuerpo');
    return el;
  }

  /* ---- proyectos (charla-proyectos.ts): el agente se dio cuenta de que la charla es de un proyecto, o de que es uno nuevo.
     Lo que trae para anotar y los hitos se pueden sacar tocándolos; «Sumar»/«Crear» y «No es de ahí». ---- */
  function proyecto(t, op) {
    op = op || {};
    var de = nombre(t.agente), crear = t.modo === 'crear', soloHitos = t.modo === 'hitos', abierta = t.estado === 'propuesta';
    var nuevo = t.nuevo || {}, titulo = crear ? (nuevo.titulo || t.nombre) : (t.proyectoTitulo || t.nombre);
    var cab = soloHitos ? (op.enBandeja ? de + ' propone hitos para «' + titulo + '»' : abierta ? '¿Sumamos estos hitos a «' + titulo + '»?'
        : t.estado === 'hecha' ? 'Hitos sumados a «' + titulo + '»' : 'No se sumaron los hitos')
      : op.enBandeja ? (crear ? de + ' propone un proyecto' : de + ' propone sumar una charla a «' + titulo + '»')
      : abierta ? (crear ? '¿Lo armamos como proyecto?' : 'Esto parece de «' + titulo + '»')
      : t.estado === 'hecha' ? (crear ? 'Se armó el proyecto «' + titulo + '»' : 'Sumada a «' + titulo + '»')
      : t.caduca ? 'Ese proyecto ya no está' : crear ? 'No se armó como proyecto' : 'No era de «' + titulo + '»';
    var estado = abierta ? 'te_espera' : t.estado === 'hecha' ? 'listo' : 'descartada';
    var cuerpo = [];
    if (crear) {
      /* el nombre se cambia tocándolo (sin un botón más en la tarjeta) */
      cuerpo.push(abierta ? h('button.tj-tit.tj-renombrar', { type: 'button', title: 'Tocá para cambiarle el nombre', onclick: function () {
        App.preguntar('Nombre del proyecto', '', titulo).then(function (v) {
          if (!v || !v.trim()) return;
          t.nuevo = Object.assign({}, nuevo, { titulo: v.trim() }); t.nombre = v.trim();
          /* la misma tarjeta puede estar en la charla y en Bandeja a la vez */
          document.querySelectorAll('[data-tj-proyecto="' + t.id + '"]').forEach(function (viejo) { viejo.replaceWith(proyecto(t, op)); });
        });
      } }, titulo, App.icono('lapiz')) : h('div.tj-tit', titulo));
      if (nuevo.objetivo) cuerpo.push(h('div', nuevo.objetivo));
      if (abierta) cuerpo.push(h('div.tj-nota', 'Lo llevaría ' + (nuevo.responsable === 'persona' ? 'vos' : nombre(nuevo.responsable)) + '.'));
    }
    if (t.por_que && abierta) cuerpo.push(h('div.tj-nota', t.por_que));
    /* lo que se anotaría: cada cosa se saca o se vuelve a poner con un toque */
    var fuera = { notas: {}, hitos: {} };
    function items(clave, lista, texto) {
      if (!lista || !lista.length) return null;
      return h('div.tj-items', lista.map(function (x, i) {
        var b = h('button.tj-item', { type: 'button', disabled: !abierta, 'aria-pressed': 'true', title: abierta ? 'Tocá para sacarlo' : null, onclick: function () {
          fuera[clave][i] = !fuera[clave][i];
          b.classList.toggle('fuera', !!fuera[clave][i]); b.setAttribute('aria-pressed', fuera[clave][i] ? 'false' : 'true');
        } }, App.icono(clave === 'hitos' ? 'bandera' : 'lapiz'), h('span', texto(x)));
        return b;
      }));
    }
    var notas = items('notas', t.notas, function (x) { return x; });
    var hitos = items('hitos', t.hitos, function (x) { return 'Hito: ' + x.texto + (x.fecha ? ' (' + x.fecha.split('-').reverse().join('/') + ')' : ''); });
    /* resuelta, lo anotado ya está en el proyecto: no se repite acá */
    if ((notas || hitos) && abierta) cuerpo.push(h('div.tj-nota', crear ? 'Con esto:' : 'Se anota:'), notas, hitos);
    else if (!crear && !soloHitos && abierta) cuerpo.push(h('div.tj-nota', 'La charla queda vinculada al proyecto.'));
    function quedan(clave, lista) { return (lista || []).map(function (_, i) { return i; }).filter(function (i) { return !fuera[clave][i]; }); }
    var bs = [];
    if (op.enBandeja) bs.push(enlaceCharla(t));
    if (abierta) {
      bs.push(boton(crear || soloHitos ? 'No hace falta' : 'No es de ahí', 'fantasma', function () { return decidir(t, 'descartar', undefined, op.alCambiar); }));
      bs.push(boton(crear ? 'Crear proyecto' : soloHitos ? 'Sumar hitos' : 'Sumar', 'primario', function () {
        var extra = { notas: quedan('notas', t.notas), hitos: quedan('hitos', t.hitos) };
        if (crear) extra.nuevo = { titulo: t.nuevo && t.nuevo.titulo || titulo };
        return decidir(t, crear ? 'crear' : 'sumar', undefined, op.alCambiar, extra);
      }));
    }
    if (t.estado === 'hecha' && t.proyecto) bs.push(boton('Ver el proyecto', '', function () { App.Nav.ir('#/trabajo/proyectos/' + encodeURIComponent(t.proyecto)); }));
    var el = caja('proy' + (abierta || t.estado === 'hecha' ? '' : '.apagada'), 'bandera', cab, estado, cuerpo, bs);
    el.setAttribute('data-tj-proyecto', String(t.id));
    return el;
  }

  /* PIEZA: la propuesta de skill (backend rutas-skills.ts, `proponer_skill`): el agente sugiere guardar algo que se repite
     como skill suya. Mientras espera: «Descartar», «Revisar» (el editor, con «Qué cambia» si mejora una que ya tiene) y
     «Aceptar» tal cual. Decidida, queda en la charla con cómo terminó. También llega como aviso a la Bandeja. */
  function skill(x, op) {
    op = op || {};
    var vivo = x.estado === 'pendiente', a = App.agente && App.agente(x.agente);
    var cab = vivo ? (x.cambio ? '¿Mejoro la skill «' + x.nombre + '»?' : '¿Guardo esto como skill?')
      : x.estado === 'aceptada' ? (x.cambio ? 'Skill mejorada' : 'Skill guardada') : 'Skill descartada';
    var cuerpo = [h('div.tj-tit', x.nombre), x.descripcion ? h('div', x.descripcion) : null, x.motivo && vivo ? h('div.tj-nota', x.motivo) : null,
      vivo ? h('div.tj-nota', 'No existe hasta que la aceptes.') : x.estado === 'aceptada' ? h('div.tj-nota', nombre(x.agente) + ' la usa cuando le piden algo parecido.') : null];
    var bs = [];
    var despues = function () { if (op.alCambiar) op.alCambiar(); };
    if (vivo && a && App.SkillsPropias) {
      bs.push(boton('Descartar', 'fantasma', function () {
        return App.api.del('/api/agentes/' + encodeURIComponent(x.agente) + '/propuestas-skill/' + encodeURIComponent(x.id))
          .then(function () { App.aviso('Propuesta descartada.'); despues(); }).catch(App.fallo);
      }));
      bs.push(boton('Revisar', '', function () { App.SkillsPropias.revisar(x.agente, x.id, despues); }));
      bs.push(boton(x.cambio ? 'Aceptar el cambio' : 'Aceptar', 'primario', function () { return App.SkillsPropias.aceptar(x.agente, x.id).then(despues); }));
    }
    return caja('skill' + (x.estado === 'descartada' ? '.apagada' : ''), 'libro', cab, vivo ? 'te_espera' : x.estado === 'aceptada' ? 'listo' : 'Descartada', cuerpo, bs);
  }

  /* PIEZA: lo que el agente le pidió a un colega (backend dependencias.ts, `pedir` y `quedo_esperando`). De solo lectura:
     a quién, qué, cómo va y, si entregó, «Ver lo que entregó». Si quedó esperando para armar la versión completa, lo dice. */
  var EST_PEDIDO = { corriendo: 'trabajando', entregado: 'listo', fallido: 'fallo', cancelado: 'cancelada' };
  function pedido(x) {
    var para = nombre(x.a), e = x.espera;
    var cab = x.estado === 'corriendo' ? 'Le pidió a ' + para : x.estado === 'entregado' ? para + ' entregó lo que le pidió'
      : x.estado === 'fallido' ? para + ' no pudo con el pedido' : 'Pedido a ' + para + ' cancelado';
    var lineas = String(x.que || '').split('\n'), tit = lineas[0];
    var cuerpo = [h('div.tj-tit', tit)];
    var resto = lineas.slice(1).join('\n').trim();
    if (resto || x.contexto) cuerpo.push(h('details.tj-consigna', h('summary', 'Qué le pidió'), h('div', (resto ? resto : '') + (resto && x.contexto ? '\n\n' : '') + (x.contexto ? 'Para qué: ' + x.contexto : ''))));
    if (e) {
      var nota = e.estado === 'esperando' ? (e.vencida ? 'Ya pasaron los ' + e.plazoDias + ' días que iba a esperar.' : 'Entregó una versión parcial: cuando ' + para + ' entregue, ' + nombre(x.de) + ' arma la completa.')
        : e.estado === 'lista' || e.estado === 'relanzada' ? 'Llegó: ' + nombre(x.de) + ' está armando la versión completa.'
        : e.estado === 'hecha' ? nombre(x.de) + ' ya armó la versión completa.'
        : e.estado === 'cancelada' ? 'Dejó de esperarlo' + (e.motivo ? ': ' + e.motivo : '.') : e.estado === 'fallida' ? 'No pudo armar la versión completa.' : '';
      if (nota) cuerpo.push(h('div.tj-nota' + (e.vencida && e.estado === 'esperando' ? '.error' : ''), nota));
    }
    if (x.estado === 'fallido' && x.error) cuerpo.push(h('div.tj-nota.error', x.error));
    var bs = [];
    if (e && e.entregaNueva && App.Entregables) bs.push(boton('Ver la versión completa', '', function () { App.Entregables.abrir(e.entregaNueva); }));
    if (x.entrega && App.Entregables) bs.push(boton('Ver lo que entregó', e && e.entregaNueva ? '' : 'primario', function () { App.Entregables.abrir(x.entrega); }));
    return caja('pedido' + (x.estado === 'cancelado' ? '.apagada' : ''), 'flecha', cab, EST_PEDIDO[x.estado] || x.estado, cuerpo, bs);
  }

  function de(t, op) { return t.tipo === 'pregunta' ? pregunta(t, op) : t.tipo === 'flujo' ? flujo(t, op) : t.tipo === 'proyecto' ? proyecto(t, op) : delegacion(t, op); }

  /* ---- cambios en la oficina que propuso la secretaría (docs/plan-secretaria-creadora.md) ----
     Son tarjetas del Creador: hasta 3 y sin nada en borrador se ven enteras (datos clave y la cita); si son más o a alguna le
     falta algo, un resumen con «Abrir en el Creador». Se aprueban con POST /api/creador/aplicar y se descartan con DELETE
     /api/creador/tarjetas/<id>. `op`: {enBandeja, agente, session, alCambiar} */
  var PENDIENTE = { lista: true, borrador: true, error: true };
  var MAX_ENTERAS = 3;
  function resumenDe(t, todas) {
    if (App.Creador && App.Creador.resumenTarjeta) return App.Creador.resumenTarjeta(t, todas);
    var d = t.datos || {};
    return { titulo: d.nombre || d.texto || t.id, tipo: t.tipo, icono: 'chispa', accion: t.accion, estado: t.estado, campos: [] };
  }
  /* abre Propuestas llevando hasta esas tarjetas (las marca un momento): `ts` = las de esta tarjeta de la charla */
  function abrirCreador(ts) {
    var ids = (ts || []).map(function (t) { return t.id; });
    if (App.Creador && App.Creador.enfocar) App.Creador.enfocar(ids);
    App.Nav.ir('#/equipo/creador');
  }
  /* el Creador (Propuestas) es de la compu: en la app del celular su ruta cae en la Bandeja, así que no se ofrece */
  function hayCreador() { return !App.movil; }
  /* un cambio que quita algo que hoy está (las listas se reemplazan enteras): se avisa en rojo antes de aprobar */
  var CAMPO_TXT = { limites: 'Límites', 'limites.solo': 'Hace solo', 'limites.proponer': 'Propone y espera', conectores: 'Conectores', pasos: 'Pasos', chips: 'Atajos',
    sabeDe: 'Sabe de', leer: 'Puede leer', actuar: 'Puede hacer', dias: 'Días', permisos: 'Coordinación' };
  function quitaEl(t, titulo) {
    if (!t.quita || !t.quita.length || t.estado === 'creada') return null;
    var partes = t.quita.map(function (q) { return (CAMPO_TXT[q.campo] || q.campo) + ': ' + q.quita.map(function (x) { return '«' + x + '»'; }).join(', '); });
    return h('div.tj-nota.error', (titulo ? titulo + ' — ' : '') + 'Ojo, se quita lo que hoy tiene. ' + partes.join(' · '));
  }
  function recorte(s) { s = String(s == null ? '' : s); return s.length > 220 ? s.slice(0, 219) + '…' : s; }
  function aplicar(ts, op) {
    var quitar = ts.filter(function (t) { return t.accion === 'quitar'; });
    var conf = quitar.length ? App.confirmar(quitar.length === 1 ? '¿Quitar algo de la oficina?' : '¿Quitar ' + quitar.length + ' cosas de la oficina?',
      'Se va a quitar: ' + quitar.map(function (t) { return resumenDe(t, ts).titulo; }).join(', ') + '.', 'Quitar y aprobar', true) : Promise.resolve(true);
    return conf.then(function (si) {
      if (!si) return;
      var cuerpo = { ids: ts.map(function (t) { return t.id; }) };
      if (quitar.length) cuerpo.confirmarQuitar = true;
      return App.api.post('/api/creador/aplicar', cuerpo).then(function (r) {
        var res = r.resultados || [], ok = res.filter(function (x) { return x.ok; }).length, mal = res.filter(function (x) { return !x.ok; });
        if (App.recargarOficina) App.recargarOficina().catch(function () {});
        if (ok) App.aviso(ok === 1 ? 'Listo: se creó 1 cosa.' : 'Listo: se crearon ' + ok + ' cosas.');
        if (mal.length) App.aviso(mal[0].error || 'No se pudo crear.', true);
      }).catch(function (e) { App.aviso(e.message, true); }).then(function () {
        if (op.alCambiar) op.alCambiar();
        if (App.Actividad) setTimeout(App.Actividad.ya, 200);
      });
    });
  }
  function descartarTodas(ts, op) {
    return Promise.all(ts.map(function (t) { return App.api.del('/api/creador/tarjetas/' + encodeURIComponent(t.id)); }))
      .catch(function (e) { App.aviso(e.message, true); })
      .then(function () { if (op.alCambiar) op.alCambiar(); if (App.Actividad) setTimeout(App.Actividad.ya, 200); });
  }
  /* «Agente nuevo · Revisa Cloudflare»: el tipo con la acción y el primer dato clave, en una línea */
  function lineaCambio(r) {
    var primero = r.campos[0], dato = '';
    if (primero && primero.lastChild && primero.childNodes.length > 1) dato = primero.lastChild.textContent;
    else if (primero) dato = primero.textContent;
    dato = String(dato || '').replace(/\s+/g, ' ').trim();
    if (dato.length > 90) dato = dato.slice(0, 89) + '…';
    return [r.tipo + ' · ' + String(r.accion || '').toLowerCase(), dato].filter(Boolean).join(' · ');
  }
  /* `op.viva` (la propuesta que espera en una charla, agente.js propuestaViva): con su versión, una franja con lo que
     cambió en la última respuesta y «Ver detalle» (`op.verDetalle`); hasta 3 se ven con sus datos, como las ya aprobadas. `op.entero`: el detalle, con cada
     cambio entero aunque sean muchos; `op.marcar` = ids de los que cambiaron en la última respuesta, marcados. */
  function cambios(lista, op) {
    op = op || {};
    var vivas = (lista || []).filter(function (t) { return t.estado !== 'descartada'; });
    if (!vivas.length) return null;
    var pend = vivas.filter(function (t) { return PENDIENTE[t.estado]; });
    var listas = vivas.filter(function (t) { return t.estado === 'lista'; });
    var borr = vivas.filter(function (t) { return t.estado === 'borrador'; });
    /* la que espera se ve con sus datos (no solo el nombre): lo que hay que mirar para aprobar está ahí mismo */
    var compacto = op.entero ? false : op.viva ? vivas.length > MAX_ENTERAS : vivas.length > MAX_ENTERAS || borr.length > 0;
    var marcar = op.marcar || [];
    /* los demás agentes solo proponen tareas programadas: la cabecera lo dice así */
    var soloTareas = vivas.every(function (t) { return t.tipo === 'tarea'; });
    var cab = soloTareas
      ? (op.enBandeja ? nombre(op.agente) + (vivas.length === 1 ? ' te propone una tarea programada' : ' te propone tareas programadas')
        : vivas.length === 1 ? 'Propone una tarea programada' : 'Propone ' + vivas.length + ' tareas programadas')
      : op.enBandeja ? nombre(op.agente) + ' te propone cambios en la oficina'
      : vivas.length === 1 ? 'Propone un cambio en la oficina' : 'Propone ' + vivas.length + ' cambios en la oficina';
    var estado = !pend.length ? (vivas.every(function (t) { return t.estado === 'creada'; }) ? 'listo' : '')
      : borr.length ? (borr.length === 1 ? '1 con dudas' : borr.length + ' con dudas') : 'Te espera';
    var cuerpo = [];
    var v = op.viva;
    if (v && (v.nuevos.length || v.cambiados.length)) {
      var nom = function (xs) { return xs.map(function (t) { return resumenDe(t, vivas).titulo; }).join(', '); };
      cuerpo.push(h('div.tj-viva-cambio', App.icono('chispa'), h('span', [v.nuevos.length ? 'Se sumó: ' + nom(v.nuevos) : '', v.cambiados.length ? 'Cambió: ' + nom(v.cambiados) : ''].filter(Boolean).join(' · '))));
    }
    if (compacto) {
      cuerpo.push(h('ul.tj-cambios', vivas.map(function (t) {
        var r = resumenDe(t, vivas);
        return h('li', h('span.tj-cambio-tipo', r.tipo), h('span.tj-cambio-tit', r.titulo),
          h('span.tj-cambio-est.' + t.estado, t.estado === 'lista' ? r.accion : r.estado));
      })));
      borr.forEach(function (t) {
        (t.faltantes || []).slice(0, 2).forEach(function (f) { cuerpo.push(h('div.tj-nota', 'Falta: ' + (f.pregunta || f.campo || String(f)))); });
      });
      vivas.forEach(function (t) { var q = quitaEl(t, resumenDe(t, vivas).titulo); if (q) cuerpo.push(q); });
    } else {
      /* cada cambio es un renglón (nombre y una línea que lo resume); el detalle se abre al tocarlo. Un «modificar» viene
         abierto, para ver antes de aprobar si se pierde algo; los avisos (se quita algo, error) se ven siempre */
      vivas.forEach(function (t) {
        var r = resumenDe(t, vivas);
        var dif = r.dif && r.dif.length ? h('div.tj-dif', h('b', 'Qué cambia'), r.dif.map(function (x) {
          return h('div.tj-dif-fila', h('span.tj-dif-etq', x.etq), h('span.tj-dif-antes', recorte(x.antes)), h('span.tj-dif-flecha', '→'), h('span.tj-dif-ahora', recorte(x.ahora)));
        })) : null;
        var det = dif || r.campos.length || t.origen ? h('div.tj-cambio-det', dif || (r.campos.length ? h('div.tj-cambio-campos', r.campos) : null),
          t.origen ? h('blockquote.tb-origen', t.origen) : null) : null;
        var fila = h('summary.tj-cambio-fila', h('span.tj-cambio-ico', App.icono(r.icono)),
          h('span.tj-cambio-txt', h('b', r.titulo), h('span', lineaCambio(r))),
          t.estado !== 'lista' ? h('span.tj-cambio-est.' + t.estado, r.estado) : null,
          det ? App.icono('flecha') : null);
        var marca = marcar.indexOf(t.id) >= 0 ? '.tj-cambio-marcado' : '';
        /* lo que espera se ve abierto (uno o dos cambios); lo ya resuelto, plegado */
        var abierto = dif || marca || (PENDIENTE[t.estado] && vivas.length <= 2);
        cuerpo.push(det ? h('details.tj-cambio' + marca, abierto ? { open: true } : {}, fila, det) : h('div.tj-cambio.sin-det' + marca, fila),
          t.estado === 'borrador' ? (t.faltantes || []).slice(0, 2).map(function (f) { return h('div.tj-nota', 'Falta: ' + (f.pregunta || f.campo || String(f))); }) : null,
          quitaEl(t), t.estado === 'error' && t.error ? h('div.tj-nota.error', t.error) : null);
      });
    }
    var bs = [];
    if (op.enBandeja && op.session) bs.push(enlaceCharla({ agente: op.agente, session: op.session }));
    if (v) {
      if (pend.length) bs.push(boton('Descartar', 'fantasma', function () { return descartarTodas(pend, op); }));
      if (op.verDetalle) bs.push(boton('Ver detalle', '', op.verDetalle));
      if (listas.length) bs.push(boton(listas.length === 1 ? 'Aprobar' : 'Aprobar las ' + listas.length, 'primario', function () { return aplicar(listas, op); }));
      else if (borr.length && hayCreador()) bs.push(boton('Revisarlas en Propuestas', '', function () { abrirCreador(vivas); }));
      var el = caja('cambio.tj-viva', 'chispa', cab, estado, cuerpo, bs);
      if (v.version > 1) el.querySelector('.tj-cab').appendChild(h('span.tj-version', { title: 'La armaron ' + v.version + ' respuestas: siempre queda debajo de la última que la cambió' }, 'v' + v.version));
      return el;
    }
    /* a Propuestas se llega con un enlace chico; con dudas o muchas, revisarlas allá es lo principal */
    /* el principal va al final: con dudas o muchas, revisarlas en Propuestas; si no, aprobar */
    if (!(pend.length && compacto) && hayCreador()) bs.push(h('button.tj-ver', { type: 'button', onclick: function () { abrirCreador(vivas); } }, 'Propuestas ›'));
    if (pend.length && !compacto) bs.push(boton('Descartar', 'fantasma', function () { return descartarTodas(pend, op); }));
    if (listas.length) {
      var txt = !compacto ? (listas.length === 1 ? 'Aprobar' : 'Aprobar las ' + listas.length) : listas.length === 1 ? 'Aprobar la lista' : 'Aprobar las ' + listas.length + ' listas';
      bs.push(boton(txt, compacto ? '' : 'primario', function () { return aplicar(listas, op); }));
    }
    if (pend.length && compacto && hayCreador()) bs.push(boton('Revisarlas en Propuestas', 'primario', function () { abrirCreador(vivas); }));
    return caja('cambio' + (pend.length ? '' : '.apagada'), 'chispa', cab, estado, cuerpo, bs);
  }

  /* ¿la tarjeta (como la arma la charla: {t}, {a} o {c}) espera algo de la persona? Mientras espere,
     cuenta en el botón con número junto al campo de la charla (agente.js) */
  var ESPERA_T = { pregunta: { abierta: 1 }, flujo: { propuesta: 1, esperando: 1, te_espera: 1 }, delegacion: { propuesta: 1, esperando: 1 }, proyecto: { propuesta: 1 } };
  function esperaTuya(x) {
    if (x.sk) return x.sk.estado === 'pendiente';
    if (x.pd) return false;
    if (x.ap) return x.ap.some(function (t) { return t.estado === 'pendiente'; });
    if (x.c) return x.c.some(function (t) { return PENDIENTE[t.estado]; });
    if (x.a) return x.a.estado === 'pendiente';
    if (x.t) return !!(ESPERA_T[ESPERA_T[x.t.tipo] ? x.t.tipo : 'delegacion'] || {})[x.t.estado];
    return false;
  }
  /* una línea para nombrarla (el resumen fijo y la marca en el historial) */
  function titulo(x) {
    if (x.sk) return 'Skill «' + x.sk.nombre + '»';
    if (x.pd) return 'Pedido a ' + nombre(x.pd.a);
    if (x.ap) return 'Para recordar';
    if (x.c) {
      var vivas = x.c.filter(function (t) { return PENDIENTE[t.estado]; });
      var r = vivas.length ? resumenDe(vivas[0], x.c) : null;
      return r ? r.titulo + (vivas.length > 1 ? ' y ' + (vivas.length - 1) + ' más' : '') : 'Propuesta';
    }
    if (x.a) return x.a.resumen || 'Propuesta';
    if (x.t.tipo === 'proyecto') return x.t.modo === 'crear' ? 'Proyecto nuevo: ' + (x.t.nombre || '') : 'Sumar a «' + (x.t.proyectoTitulo || x.t.nombre) + '»';
    return x.t.tipo === 'pregunta' ? x.t.texto : x.t.nombre || x.t.flujoNombre || 'Propuesta';
  }
  /* cuántas propuestas cuenta (un grupo de cambios de la oficina cuenta cada uno) */
  function cuantas(x) {
    if (x.ap) return x.ap.filter(function (t) { return t.estado === 'pendiente'; }).length;
    if (x.c) return x.c.filter(function (t) { return PENDIENTE[t.estado]; }).length;
    return esperaTuya(x) ? 1 : 0;
  }
  /* «Para recordar» (backend aprendizajes-charla.ts): lo que se propone sumar a la memoria de la oficina después de una
     charla. Se dispara solo cuando la charla queda quieta; la persona decide. Cada hecho en su renglón con «×» para sacarlo;
     abajo «No hace falta» (descarta los que quedan) y «Sumar a la memoria». Lo resuelto queda tachado o con su marca.
     Cada renglón dice adónde va: un tema, un proyecto en curso o uno nuevo (`proyectoNuevo`: se crea al sumar). Cambiar el
     destino de uno se hace en «Para la memoria» (para-la-memoria.js), no acá. */
  function aprendizajes(lista, op) {
    op = op || {};
    var pend = lista.filter(function (x) { return x.estado === 'pendiente'; });
    var post = function (url, cuerpo) { return App.api.post(url, cuerpo || {}).then(function (r) { if (r && r.error) App.aviso(r.error, true); if (op.alCambiar) op.alCambiar(); }).catch(App.fallo); };
    var lote = function (accion) {
      var ids = pend.map(function (x) { return x.id; });
      return ids.length === 1 ? post('/api/aprendizajes/' + ids[0] + '/' + accion) : post('/api/aprendizajes/lote', { accion: accion, ids: ids });
    };
    var filas = lista.map(function (x) {
      var vivo = x.estado === 'pendiente';
      return h('div.tj-ap' + (vivo ? '' : '.' + x.estado),
        h('div.tj-ap-txt', h('span', x.hecho), h('span.tj-nota', x.proyecto ? 'Para el proyecto «' + (x.proyectoTitulo || x.proyecto) + '»' : x.proyectoNuevo && vivo ? 'Para un proyecto nuevo: «' + x.proyectoNuevo + '»' : x.tema ? x.tema : 'Sin tema: al diario del día')),
        vivo ? h('button.btn.fantasma.icono.chico', { type: 'button', title: 'No recordar esto', onclick: function () { return post('/api/aprendizajes/' + x.id + '/descartar'); } }, App.icono('cerrar'))
          : h('span.tj-nota', x.estado === 'sumada' ? (x.proyecto ? 'En el proyecto' : 'En la memoria') : 'Descartado'));
    });
    var bs = pend.length ? [boton('No hace falta', 'fantasma', function () { return lote('descartar'); }),
      boton(pend.length === 1 ? (pend[0].proyecto ? 'Sumar al proyecto' : pend[0].proyectoNuevo ? 'Crear proyecto y sumar' : 'Sumar a la memoria') : 'Sumar las ' + pend.length, 'primario', function () { return lote('sumar'); })] : [];
    var cuerpo = [pend.length ? h('div.tj-nota', pend.some(function (x) { return x.proyectoNuevo; }) ? 'De esta charla: lo de un proyecto va a su bitácora (el proyecto nuevo se crea al sumar); lo demás, a la memoria. Para cambiar adónde va cada cosa: Bandeja › Para la memoria.'
      : pend.some(function (x) { return x.proyecto; }) ? 'De esta charla: lo de un proyecto va a su bitácora; lo demás, a la memoria. Nada entra hasta que lo sumás.'
      : 'De esta charla, para que toda la oficina lo sepa. Nada entra hasta que lo sumás.') : null].concat(filas);
    return caja('ap' + (pend.length ? '' : '.apagada'), 'libro', 'Para recordar', pend.length ? 'te_espera' : 'listo', cuerpo, bs);
  }

  /* «Aprobar todo» (la lista de lo que te espera en la charla, agente.js): lo que haría el botón principal de cada tarjeta,
     como pasos {n, texto, hacer}. Un mail se guarda como borrador (nunca se manda sin mirarlo). Quedan afuera lo que
     necesita algo tuyo: preguntas, un paso de flujo que hacés vos, cambios de la oficina con dudas; y lo que ya arranca solo. */
  function pasosAprobar(x, op) {
    op = op || {};
    var hecho = function () { if (App.Actividad) setTimeout(App.Actividad.ya, 200); };
    if (x.sk) return x.sk.estado === 'pendiente' && App.SkillsPropias ? [{ n: 1, texto: 'Se guarda la skill «' + x.sk.nombre + '»',
      hacer: function () { return App.SkillsPropias.aceptar(x.sk.agente, x.sk.id); } }] : [];
    if (x.ap) {
      var ids = x.ap.filter(function (a) { return a.estado === 'pendiente'; }).map(function (a) { return a.id; });
      if (!ids.length) return [];
      return [{ n: ids.length, texto: ids.length === 1 ? 'Se suma 1 cosa a la memoria' : 'Se suman ' + ids.length + ' cosas a la memoria', hacer: function () {
        return (ids.length === 1 ? App.api.post('/api/aprendizajes/' + ids[0] + '/sumar', {}) : App.api.post('/api/aprendizajes/lote', { accion: 'sumar', ids: ids }))
          .then(function (r) { if (r && r.error) throw new Error(r.error); hecho(); });
      } }];
    }
    if (x.c) {
      var listas = x.c.filter(function (t) { return t.estado === 'lista'; });
      if (!listas.length) return [];
      return [{ n: listas.length, texto: listas.length === 1 ? 'Se hace el cambio en la oficina: ' + resumenDe(listas[0], x.c).titulo : 'Se hacen ' + listas.length + ' cambios en la oficina',
        hacer: function () { return aplicar(listas, {}); } }];
    }
    if (x.a) {
      var ac = x.a, P = App.Propuestas;
      if (ac.estado !== 'pendiente' || !ac.entrega) return [];
      return [{ n: 1, texto: ac.mail ? 'Se guarda como borrador: ' + (ac.resumen || 'el mail') : (ac.resumen || 'Se hace la propuesta'), hacer: function () {
        var como = ac.mail ? 'borrador' : 'mandar';
        return (P ? P.ejecutar(ac.entrega, ac, como) : App.api.post('/api/entregas/' + ac.entrega + '/ejecutar')).then(function () { vigilarAccion(ac, op.alCambiar); hecho(); });
      } }];
    }
    var t = x.t;
    if (!t) return [];
    /* decidir() avisa el error y sigue: acá hace falta saber si falló, así que se llama a la API directo */
    var post = function (accion, extra) {
      var cuerpo = { accion: accion };
      if (extra) Object.keys(extra).forEach(function (k) { cuerpo[k] = extra[k]; });
      return App.api.post('/api/charlas/tarjetas/' + t.id, cuerpo).then(function (r) {
        if (r && r.mensaje && App.Agente && App.Agente.enviarEn) App.Agente.enviarEn(r.mensaje.agente, r.mensaje.session, r.mensaje.texto);
        hecho();
      });
    };
    if (t.tipo === 'pregunta') return [];
    if (t.tipo === 'flujo') {
      var fl = t.cadena ? 'la cadena' : t.flujoNombre || t.flujo;
      if (t.estado === 'propuesta') return [{ n: 1, texto: 'Arranca ' + fl, hacer: function () { return post('confirmar'); } }];
      if (t.estado === 'te_espera' && t.espera === 'aprobacion') return [{ n: 1, texto: 'Se aprueba «' + t.pasoNombre + '» de ' + fl, hacer: function () { return post('aprobar'); } }];
      return [];
    }
    if (t.tipo === 'proyecto' && t.estado === 'propuesta') {
      var crear = t.modo === 'crear', soloHitos = t.modo === 'hitos';
      var tit = crear ? ((t.nuevo || {}).titulo || t.nombre) : (t.proyectoTitulo || t.nombre);
      var todos = function (l) { return (l || []).map(function (_, i) { return i; }); };
      return [{ n: 1, texto: crear ? 'Se crea el proyecto «' + tit + '»' : soloHitos ? 'Se suman los hitos a «' + tit + '»' : 'La charla se suma a «' + tit + '»', hacer: function () {
        var extra = { notas: todos(t.notas), hitos: todos(t.hitos) };
        if (crear) extra.nuevo = { titulo: tit };
        return post(crear ? 'crear' : 'sumar', extra);
      } }];
    }
    if (t.tipo === 'proyecto' || t.tipo === 'flujo') return [];
    /* lo demás es un pase a un colega (como en de()) */
    return t.estado === 'propuesta' ? [{ n: 1, texto: 'Se lo pasa a ' + nombre(t.para) + ': ' + t.nombre, hacer: function () { return post('confirmar'); } }] : [];
  }

  /* ¿este cambio en la oficina todavía espera a la persona? */
  function pendienteCambio(t) { return !!PENDIENTE[t.estado]; }
  function clave(x) {
    if (x.sk) return 'sk:' + x.sk.id;
    if (x.pd) return 'pd:' + x.pd.id;
    if (x.ap) return 'ap:' + x.turno;
    if (x.c) return 'c:' + x.c.map(function (t) { return t.id; }).join(',');
    return x.a ? 'a:' + (x.a.id || x.a.resumen) : 't:' + x.t.id;
  }

  return { caja: tarjeta, pregunta: pregunta, accion: accion, deshacerAccion: deshacerAccion, flujo: flujo, proyecto: proyecto, skill: skill, pedido: pedido, de: de, cambios: cambios, aprendizajes: aprendizajes,
    esperaTuya: esperaTuya, titulo: titulo, pasosAprobar: pasosAprobar, clave: clave, cuantas: cuantas, pendienteCambio: pendienteCambio };
})();
