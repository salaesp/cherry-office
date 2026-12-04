/* Ajustes › Conectores › WhatsApp (docs/plan-secretaria.md, fase S1): conectar por QR, elegir qué chats se leen y borrar la conexión.
   La conexión es de toda la app (hay un solo WhatsApp). Qué agente lee estos chats se decide en su ficha
   (Permisos › Conectores de la oficina). API: GET /api/whatsapp, GET /api/whatsapp/qr, POST /api/whatsapp/vincular,
   POST /api/whatsapp/desvincular, PUT /api/whatsapp/ajustes (transcripción: modelo e idioma), POST /api/whatsapp/chats,
   PUT /api/whatsapp/chats/:jid (en un grupo, `solo`: a quiénes se lee). «Leer todos los chats individuales» (`leerTodos` en
   PUT /api/whatsapp/ajustes): para un negocio que no tiene agendados a quienes le escriben; cada chat individual nuevo se
   elige solo (`auto`) desde su primer mensaje. Conectado: una sola lista con los chats que se leen; el buscador encuentra
   también los demás (con «Leer») y agrega números que no están, y «Elegir más chats» despliega el resto. */
(function () {
  var h = App.h;
  var api = function () { return App.api; };

  var RIESGOS = [
    ['Va contra las reglas de WhatsApp.', 'La oficina se conecta como un dispositivo vinculado no oficial. Aunque solo lee (nunca le escribe a nadie ni marca como leído; si prendés «Tu chat con la oficina», escribe solo en tu propio chat), WhatsApp puede bloquear el número, y se pierde entero. Conviene probar primero con un número que no sea el principal.'],
    ['Lo que te escriben otras personas pasa por Claude.', 'Solo se guardan los chats que elijas, desde el momento en que los elegís (o, si después prendés «Leer todos los chats individuales», los de cualquiera que te escriba). De los demás se ve el nombre y cuándo escribieron, nunca el texto.'],
    ['La sesión vale como tu cuenta.', 'Se guarda en tu compu, cifrada con el llavero del sistema cuando se puede. «Borrar la conexión» la borra junto con todos los mensajes.'],
    ['En un grupo, lee a todos.', 'Si elegís un grupo, cualquiera que escriba ahí le está escribiendo a tus agentes. Los agentes lo toman como información, no como órdenes. Después podés elegir que solo se lea a algunas personas del grupo.']
  ];

  function pintar(crear) {
    var vivo = true, reloj = null, datos = null, mc = null;   // mc: «Tu chat con la oficina» (GET /api/mi-chat)
    var A = App.Ajustes;
    var hj = crear({ titulo: 'WhatsApp', ancho: 720, alCerrar: function () { vivo = false; clearTimeout(reloj); } });
    var cont = A.bloques(), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);
    App.add(cont, App.cargando('Mirando la conexión con WhatsApp…'));

    function cargar() {
      return Promise.all([api().get('/api/whatsapp'), api().get('/api/mi-chat').catch(function () { return null; })]).then(function (rs) {
        var r = rs[0];
        if (!vivo) return;
        datos = r; mc = rs[1]; err.textContent = '';
        /* si estás escribiendo (el buscador, un campo), no se redibuja: se espera a la próxima vuelta */
        var foco = document.activeElement;
        var escribiendo = foco && cont.contains(foco) && /^(INPUT|TEXTAREA)$/.test(foco.tagName);
        if (!escribiendo || !foco.value) {
          redibujar();
          if (escribiendo && foco.classList.contains('wa-buscar')) { var nb = cont.querySelector('.wa-buscar'); if (nb) nb.focus({ preventScroll: true }); }
        }
        clearTimeout(reloj);
        // mientras vincula o sincroniza, se vuelve a preguntar seguido
        var tr = r.transcriptor && r.transcriptor.estado;
        var trayendo = (r.chats || []).some(function (c) { return c.anteriores && c.anteriores.estado === 'trayendo' || c.memoria && c.memoria.estado === 'leyendo'; });
        var espera = r.estado === 'esperando_qr' || r.estado === 'conectando' || trayendo ? 2500 : r.sincronizando || tr === 'cargando' || tr === 'trabajando' ? 4000 : 0;
        if (espera) reloj = setTimeout(function () { if (vivo) cargar(); }, espera);
      }).catch(function (e) { if (vivo) err.textContent = e.message; });
    }

    /* redibuja sin que la pantalla salte arriba (cambiar un ajuste de más abajo no tiene que perder el lugar) */
    function redibujar() {
      var el = cont, ys = [];
      while (el && el !== document.body) { if (el.scrollHeight > el.clientHeight) ys.push([el, el.scrollTop]); el = el.parentElement; }
      dibujar();
      ys.forEach(function (x) { x[0].scrollTop = x[1]; });
    }

    var vistaQR = null;   // {el, img}: mientras se espera el QR no se redibuja, solo se refresca la imagen
    function dibujar() {
      var e = datos.estado;
      if (e === 'esperando_qr' && vistaQR && cont.contains(vistaQR.el)) return refrescarQR();
      vistaQR = null;
      App.vaciar(cont);
      if (e === 'apagado') return dibujarInicio();
      if (e === 'revocado' || e === 'caido') return dibujarProblema(e);
      if (e === 'esperando_qr') return dibujarQR();
      if (e === 'conectando' && !datos.numero) return dibujarAbriendo();
      dibujarConectado();
    }
    /* conectar (POST /api/whatsapp/vincular): muestra el código para escanear */
    function conectar(b) {
      if (b) b.disabled = true;
      api().post('/api/whatsapp/vincular', { aceptoRiesgo: true }).then(cargar).catch(function (e2) { err.textContent = e2.message; if (b) b.disabled = false; });
    }
    var borrarItem = function () { return { texto: 'Borrar la conexión', icono: 'papelera', peligro: true, nota: 'cierra la sesión y borra los mensajes', accion: function () { desvincular(false); } }; };

    /* ---- antes de conectar: qué hace y qué riesgos tiene ---- */
    function dibujarInicio() {
      var b = A.boton('Conectar', function () { conectar(b); }, true);
      b.disabled = true;
      var entiendo = App.interruptor(false, function (si) { b.disabled = !si; }, 'Entiendo los riesgos');
      App.add(cont,
        h('div.aj-grupo', App.caja(A.conexion({ icono: 'charla', tono: 'ok', titulo: 'WhatsApp', sub: 'La oficina solo lee: no manda mensajes ni marca nada como leído', estado: 'sin', principal: b })),
          h('div.ayuda', 'Conectá tu WhatsApp para que los agentes que elijas puedan leer algunos chats: por ejemplo, que la secretaría vea que tu mamá tiene turno con el médico y te sugiera agendarlo.')),
        A.grupo('Antes de conectar', RIESGOS.map(function (r) { return App.ajuste(r[0], r[1], null); }).concat([App.ajuste('Entiendo los riesgos', null, entiendo)]),
          'Para conectar, prendé «Entiendo los riesgos».'));
    }

    function dibujarProblema(e) {
      var texto = e === 'revocado'
        ? 'WhatsApp cerró la sesión de la oficina (pasa si la cerrás desde el teléfono o si WhatsApp la da de baja). Para seguir leyendo, volvé a escanear el código.'
        : 'La conexión con WhatsApp se cayó varias veces seguidas y dejó de intentar. Podés probar de nuevo.';
      var b = A.boton('Conectar', function () { conectar(b); }, true);
      App.add(cont, h('div.aj-grupo',
        App.caja(A.conexion({ icono: 'charla', tono: 'ok', titulo: datos.numero || 'WhatsApp', sub: e === 'revocado' ? 'WhatsApp cerró la sesión' : 'Dejó de intentar', estado: 'error',
          textoEstado: e === 'revocado' ? 'Sesión cerrada' : 'Se cayó', principal: b, mas: [borrarItem()] })),
        h('div.ayuda', texto)));
    }

    /* Vinculando, antes del QR. Si WhatsApp corta antes de mandarlo, se dice por qué y «Cancelar» deja empezar de cero. */
    function dibujarAbriendo() {
      App.add(cont, h('div.aj-grupo',
        App.caja(A.conexion({ icono: 'charla', tono: 'ok', titulo: 'WhatsApp', sub: datos.motivo ? 'Reintentando…' : 'Abriendo la sesión…', estado: 'conectando',
          principal: A.boton('Cancelar', function () { desvincular(true); }) })),
        datos.motivo ? h('div.ayuda', datos.motivo + '. La oficina sigue probando sola.') : null));
    }

    /* ---- QR ---- */
    function dibujarQR() {
      var img = h('img.aj-qr-img', { alt: '', width: 280, height: 280 });
      var el = h('div.aj-qr', img,
          h('ol.aj-pasos',
            h('li', 'Abrí WhatsApp en el teléfono.'),
            h('li', 'Tocá Ajustes (o los tres puntos) › Dispositivos vinculados.'),
            h('li', 'Tocá «Vincular un dispositivo» y escaneá este código.'),
            h('li.tenue', 'El código cambia cada tanto: si no te lo toma, esperá a que se actualice.')));
      vistaQR = { el: el, img: img };
      App.add(cont,
        App.caja(A.conexion({ icono: 'charla', tono: 'ok', titulo: 'WhatsApp', sub: 'Escaneá el código con el teléfono', estado: 'conectando',
          principal: A.boton('Cancelar', function () { desvincular(true); }) })),
        el);
      refrescarQR();
    }
    function refrescarQR() {
      var v = vistaQR;
      api().get('/api/whatsapp/qr').then(function (r) {
        if (vivo && v && v.img.getAttribute('src') !== r.qr) { v.img.src = r.qr; v.img.alt = 'Código QR para vincular WhatsApp'; }
      }).catch(function () {});
    }

    /* ---- conectado ----
       Arriba la conexión (el número, el estado y «⋯» con Actualizar y Borrar); qué se lee; una sola lista con los chats
       que se leen y un buscador que también encuentra los demás chats y agrega números; «Elegir más chats» despliega el
       resto; las notas de voz en una caja. */
    var buscarTxt = '', verMas = false;
    function dibujarConectado() {
      var conectado = datos.estado === 'conectado';
      var sub = [datos.numero ? null : 'En línea'];
      if (datos.sincronizando) sub.push('trayendo tus chats' + (datos.sincronizando.progreso != null ? ' (' + datos.sincronizando.progreso + ' %)' : ''));
      else if (datos.telefonoVisto) sub.push('teléfono visto ' + App.hace(datos.telefonoVisto));
      if (datos.retencionDias) sub.push('guarda ' + datos.retencionDias + ' días');
      sub = sub.filter(Boolean).join(' · ');
      var autos = datos.chats.filter(function (c) { return c.elegido && c.auto; });
      var elegidos = datos.chats.filter(function (c) { return c.elegido; });
      App.add(cont,
        App.caja(A.conexion({ icono: 'charla', tono: 'ok', titulo: datos.numero || 'WhatsApp', sub: sub.charAt(0).toUpperCase() + sub.slice(1),
          estado: conectado ? 'conectado' : 'conectando', textoEstado: conectado ? null : 'Reconectando',
          mas: [{ texto: 'Actualizar', icono: 'recargar', accion: function () { cargar(); } }, '-', borrarItem()] })),
        datos.cifrado ? null : App.avisoCaja('aviso', 'En esta compu la sesión se guarda sin cifrar.'),
        lineaDesconectado(conectado),
        lineaTelefono(),
        tuChat(),
        A.grupo('Qué se lee', [App.ajuste('Leer todos los chats individuales', 'Para un negocio al que le escriben números que no tenés agendados', leerTodos(autos))],
          datos.leerTodos ? 'Cada chat individual se empieza a leer solo con el primer mensaje: todo lo que te escriban pasa por Claude. Los grupos se eligen a mano.' : 'Se leen solo los chats que elijas abajo. Los grupos siempre se eligen a mano.'),
        App.seccion('Chats', listaChats(), { cuenta: elegidos.length ? String(elegidos.length) : '' }),
        notasDeVoz());
    }

    /* «Tu chat con la oficina» (#45): apagado por defecto. Prendido, la oficina escribe SOLO en tu chat «Mensaje a mí mismo»:
       te avisa lo que elijas y, si querés, te contesta ahí mismo quien atiende (Secretaría o el coordinador). */
    function tuChat() {
      if (!mc) return null;
      var guardar = function (cambio, msg, deshacer) {
        return api().put('/api/mi-chat', cambio).then(function (r) {
          mc = r; redibujar(); if (msg) App.guardado(msg);
        }).catch(function (e) { App.fallo(e); if (deshacer) deshacer(); });
      };
      var sw = App.interruptor(!!mc.activo, function (si) {
        guardar({ activo: si }, si ? 'Listo: la oficina ya puede escribirte en tu chat.' : 'Apagado: WhatsApp vuelve a ser solo lectura.', function () { sw.poner(!si); });
      }, 'Usar mi chat de WhatsApp');
      var principal = A.grupo('Tu chat con la oficina',
        [App.ajuste('Usar mi chat de WhatsApp', 'Solo en «Mensaje a mí mismo». Nunca le escribe a nadie más.', sw)],
        mc.activo ? null : 'Apagado: WhatsApp sigue en solo lectura, como hoy.');
      if (!mc.activo) return principal;

      var quien = mc.contesta ? mc.contesta.nombre : null;
      var swC = App.interruptor(!!mc.contestar, function (si) {
        guardar({ contestar: si }, null, function () { swC.poner(!si); });
      }, 'Contestarme ahí mismo');
      var charla = A.grupo(quien ? 'Hablar con ' + quien : 'Hablar con la oficina',
        [App.ajuste('Contestarme ahí mismo', quien ? 'Le escribís (o le mandás un audio) en tu chat y ' + quien + ' te responde ahí.' : 'Hace falta un agente de Secretaría o un coordinador.', swC)],
        mc.contestar ? 'También podés contestar un aviso: «aprobar», «descartar» o lo que haga falta.' : null);

      var av = mc.avisos || {};
      function swAviso(clave, etiqueta) {
        var s = App.interruptor(!!av[clave], function (si) {
          var a = {}; a[clave] = si;
          guardar({ avisos: a }, null, function () { s.poner(!si); });
        }, etiqueta);
        return s;
      }
      var hora = App.campoHora({ valor: mc.resumen || '19:00', etiqueta: 'Hora del resumen',
        alCambiar: function (v) { guardar({ resumen: v }, 'El resumen llega a las ' + App.hora(v) + '.'); } });
      var swR = App.interruptor(!!mc.resumen, function (si) {
        guardar({ resumen: si ? (hora.value || '19:00') : null }, null, function () { swR.poner(!si); });
      }, 'Resumen del día');
      var avisos = A.grupo('Qué te avisa', [
        App.ajuste('Lo que te espera', 'Aprobaciones y preguntas de tus agentes', swAviso('espera', 'Lo que te espera')),
        App.ajuste('Entregas listas', null, swAviso('entregas', 'Entregas listas')),
        App.ajuste('Respuestas y tareas terminadas', null, swAviso('respuestas', 'Respuestas y tareas terminadas')),
        App.ajuste('Resumen del día', mc.resumen ? null : 'Una vez por día: qué se hizo y qué falta', mc.resumen ? h('span.wa-resumen', hora, swR) : swR)
      ], 'Llegan como mensajes tuyos, así que probablemente el teléfono no suene: para enterarte al toque, dejá prendidos también los avisos al teléfono.');

      var bp = A.boton('Mandar un mensaje de prueba', function () {
        bp.disabled = true;
        api().post('/api/mi-chat/prueba', {}).then(function () { App.guardado('Listo: fijate en tu chat «Mensaje a mí mismo».'); })
          .catch(function (e) { App.fallo(e); }).then(function () { bp.disabled = false; });
      });
      return [principal, charla, avisos, h('div.wa-prueba', bp)];
    }

    /* WhatsApp desvincula un dispositivo si el teléfono no se conecta en 14 días. La captura no lo sabe directo: toma como indicio
       la última actividad propia que vio (un mensaje tuyo en cualquier chat). Por eso es una estimación, y solo se avisa cerca del límite.
       Es una advertencia (todavía no pasó nada): aviso, no error. */
    /* Sin conexión con la sesión vinculada: desde cuándo y por qué (la captura reintenta sola). */
    function lineaDesconectado(conectado) {
      if (conectado || !datos.desconectadoDesde) return null;
      return App.avisoCaja('aviso', 'Desconectado ' + App.hace(datos.desconectadoDesde) + (datos.motivo ? ': ' + datos.motivo : '') + '. La oficina sigue probando sola.');
    }

    function lineaTelefono() {
      if (!datos.telefonoVisto) return null;
      var dias = (Date.now() / 1000 - datos.telefonoVisto) / 86400;
      if (dias < 12) return null;
      return App.avisoCaja('aviso', 'El teléfono no se conecta desde ' + App.hace(datos.telefonoVisto) + ' (estimado). Si pasan 14 días, WhatsApp cierra la sesión de la oficina: abrí WhatsApp en el teléfono.');
    }

    /* «Leer todos los chats individuales»: para un negocio (WhatsApp Business o no) al que le escriben números que no tiene
       agendados. Cada chat individual se elige solo con el primer mensaje que llega; los grupos se siguen eligiendo a mano.
       Dos opciones: un interruptor. */
    function leerTodos(autos) {
      var sw;
      var poner = function (si) {
        api().put('/api/whatsapp/ajustes', { leerTodos: si }).then(function (r) {
          datos = r; redibujar();
          App.guardado(si ? 'Desde ahora se lee cualquier chat individual que te escriba.' : 'Ya no se leen todos los chats: quedan los que elegiste.');
        }).catch(function (e) { err.textContent = e.message; sw.poner(!si); });
      };
      sw = App.interruptor(!!datos.leerTodos, function (si) {
        if (si) return poner(true);
        if (!autos.length) return poner(false);
        App.confirmar('¿Dejar de leer todos los chats?', 'Se dejan de leer los ' + autos.length + ' chats que entraron solos y se borran sus mensajes. Los que elegiste o editaste se quedan.', 'Dejar de leer', true)
          .then(function (ok) { if (ok) poner(false); else sw.poner(true); });
      }, 'Leer todos los chats individuales');
      return sw;
    }

    function inicial(nombre) { var m = /[\p{L}\p{N}]/u.exec(String(nombre || '')); return m ? m[0].toUpperCase() : '#'; }
    function marcaChat(c) {
      var n = 0; String(c.jid || c.nombre || '').split('').forEach(function (ch) { n = (n * 31 + ch.charCodeAt(0)) % 997; });
      return h('span.wa-ini.t' + (n % 5), c.grupo ? App.icono('personas') : inicial(c.nombre));
    }
    function cuandoCorto(t) { return t ? App.hace(t).replace(/^hace /, '') : ''; }
    function conCuando(sub, c) { return [sub, cuandoCorto(c.ultimo)].filter(Boolean).join(' · '); }

    /* Un chat que se lee: nombre, nota o resumen y cuándo escribió; «⋯» (editar, dejar de leer). Tocarlo lo edita. */
    function filaElegido(c) {
      var cuantos = c.solo ? c.solo.length : 0;
      var sub = c.nota ? '«' + c.nota + '»'
        : c.grupo ? 'grupo' + (cuantos ? ' · se lee a ' + cuantos + (cuantos === 1 ? ' persona' : ' personas') + (c.participantes ? ' de ' + c.participantes : '') : c.participantes ? ' · ' + c.participantes + ' participantes' : '')
        : c.numero || '';
      // desde cuándo hay mensajes guardados (sin nada, en otro color: conviene traer); el número o la nota quedan en Editar
      var grupo = c.grupo ? sub.replace(/^«.*»$/, 'grupo' + (c.participantes ? ' · ' + c.participantes + ' participantes' : '')) : null;
      var resto = [c.auto ? 'entró solo' : null, grupo, c.ultimo ? 'último ' + App.hace(c.ultimo) : null].filter(Boolean).join(' · ');
      var subEl = lineaAnteriores(c) || h('span', c.guardadoDesde ? h('span.wa-desde', desdeTexto(c.guardadoDesde)) : h('span.wa-vacio', 'Sin mensajes todavía'), resto ? ' · ' + resto : null);
      return App.fila({ marca: marcaChat(c), titulo: c.nombre, sub: subEl, alTocar: function () { editar(c); }, principal: botonSemana(c),
        mas: [{ texto: 'Editar', icono: 'lapiz', nota: c.grupo ? 'nombre, nota y a quiénes se lee' : 'nombre y nota', accion: function () { editar(c); } },
          { texto: 'Traer anteriores', icono: 'recargar', nota: 'de 1 día a 1 mes', accion: function () { hojaAnteriores(c); } },
          '-', { texto: 'Dejar de leer', icono: 'papelera', peligro: true, accion: function () { quitar(c); } }] });
    }

    /* «Desde ayer, 17:02» / «Desde el mié 18 nov»: el mensaje guardado más viejo del chat. */
    function desdeTexto(ts) {
      var d = new Date(ts * 1000), hoy = new Date(); hoy.setHours(0, 0, 0, 0);
      var hora = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
      if (d >= hoy) return 'Desde hoy, ' + hora;
      if (d >= new Date(hoy.getTime() - 86400000)) return 'Desde ayer, ' + hora;
      return 'Desde el ' + fechaCorta(ts).replace(',', '');
    }
    /* «Semana»: trae los últimos 7 días de una. Solo con WhatsApp conectado, si hay menos de una semana guardada y no está trayendo. */
    function botonSemana(c) {
      if (datos.estado !== 'conectado' || (c.anteriores && c.anteriores.estado === 'trayendo')) return null;
      if (c.guardadoDesde && c.guardadoDesde <= Date.now() / 1000 - 7 * 86400) return null;
      var b = h('button.btn.chico.wa-semana', { type: 'button', title: 'Traer los mensajes de la última semana', onclick: function () {
        b.disabled = true;
        pedirAnteriores(c, 7).then(cargar).catch(function (e) { b.disabled = false; App.fallo(e); });
      } }, App.icono('reloj'), 'Semana');
      return b;
    }

    /* «Traer anteriores» en la fila: cuántos van mientras trae; al terminar, cuántos llegaron (un rato) o por qué no.
       Después se leen para la memoria (aprendizajes-charla.ts): cómo va y cuántas cosas propuso para «Para la memoria». */
    function lineaAnteriores(c) {
      var m = lineaMemoria(c), a = lineaTraer(c, !!m);
      if (!a || !m) return a || m;
      return h('span', a, ' · ', m);
    }
    function lineaMemoria(c) {
      var m = c.memoria;
      if (!m) return null;
      var titulo = { title: 'Lo que salga de estos mensajes espera en la Bandeja › Para la memoria hasta que lo apruebes' };
      if (m.estado === 'leyendo') return h('span.wa-trayendo', titulo, h('span.wa-giro'), 'Leyendo para la memoria…');
      if (m.estado === 'fallo') return h('span.wa-anteriores-mal', titulo, 'No pude leerlos para la memoria (reintento)');
      return h('span.wa-anteriores-ok', titulo, (m.propuestos || 'nada') + ' para la memoria');
    }
    function lineaTraer(c, corto) {
      var a = c.anteriores;
      if (!a) return null;
      if (corto && a.estado !== 'trayendo') return a.estado === 'fallo' ? null : h('span.wa-anteriores-ok', '✓ ' + App.plural(a.n, 'anterior', 'anteriores'));
      if (a.estado === 'trayendo') return h('span.wa-trayendo', h('span.wa-giro'), 'Trayendo anteriores… ' + App.plural(a.n, 'mensaje', 'mensajes'));
      if (a.estado === 'fallo') return h('span.wa-anteriores-mal', a.error || 'No llegaron los anteriores.');
      if (!a.n) return h('span.wa-anteriores-ok', '✓ No había más' + (c.guardadoDesde ? ': hay desde ' + fechaCorta(c.guardadoDesde) : ''));
      return h('span.wa-anteriores-ok', '✓ ' + App.plural(a.n, 'anterior', 'anteriores') + (a.desde ? ', desde ' + fechaCorta(a.desde) : ''));
    }
    function fechaCorta(ts, conHora) {
      var d = new Date(ts * 1000);
      var f = d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
      return conHora ? f + ', ' + d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : f;
    }

    /* «Traer mensajes anteriores»: un deslizador de Nada (si `conNada`) a 1 mes. Abajo, desde cuándo, en palabras. */
    var NOMBRE_DIAS = { 1: '1 día', 3: '3 días', 7: '1 semana', 14: '2 semanas', 30: '1 mes' };
    function deslizadorAnteriores(c, conNada, valor) {
      var dias = datos.diasAnteriores || [1, 3, 7, 14, 30];
      var tope = datos.topeAnteriores || 500;
      var ya = c.guardadoDesde ? ' Ya hay desde ' + fechaCorta(c.guardadoDesde, true) + ': se piden los de antes.' : '';
      var ops = dias.map(function (d) {
        var desde = Date.now() / 1000 - d * 86400;
        return { valor: d, titulo: NOMBRE_DIAS[d] || d + ' días', sub: 'desde ' + (d === 1 ? 'ayer a esta hora' : fechaCorta(desde)) + '.' + ya + ' Se piden al teléfono, hasta ' + tope + ' mensajes.' };
      });
      if (conNada) ops.unshift({ valor: 0, titulo: 'Nada', sub: 'se lee desde ahora.' });
      return App.elegir({ forma: 'deslizador', etiqueta: 'Traer mensajes anteriores', valor: valor, opciones: ops });
    }
    function pedirAnteriores(c, dias) {
      return api().post(ruta(c) + '/anteriores', { dias: dias });
    }

    /* Un chat que todavía no se lee: «+» lo empieza a leer de una, con el nombre de la agenda; el lápiz abre la hoja para
       ponerle otro nombre o una nota antes. */
    function filaChat(c) {
      var sub = c.grupo ? 'grupo' + (c.participantes ? ' · ' + c.participantes + ' participantes' : '') : c.sinNumero ? 'número desconocido todavía' : (c.numero || '');
      var acciones = c.sinNumero ? null : h('span.wa-acciones',
        h('button.btn.icono.fantasma.chico', { type: 'button', title: 'Ponerle nombre y nota antes', 'aria-label': 'Leer «' + c.nombre + '» con nombre y nota', onclick: function () { elegir(c); } }, App.icono('lapiz')),
        h('button.btn.icono.chico', { type: 'button', title: 'Empezar a leer', 'aria-label': 'Leer «' + c.nombre + '»', onclick: function (ev) { elegirYa(c, ev.currentTarget); } }, App.icono('mas')));
      return App.fila({ marca: marcaChat(c), titulo: c.nombre, sub: conCuando(sub, c), principal: acciones });
    }

    /* La lista: sin buscar, los chats que se leen y «Elegir más chats» (despliega los demás); buscando, de todos, y si
       parece un número que no está, «Agregar». */
    function listaChats() {
      var zona = h('div.aj-bloques.aj-wa-chats');
      var buscar = h('input.campo.wa-buscar', { type: 'search', placeholder: 'Buscar en tus chats o escribir un número…', value: buscarTxt, 'aria-label': 'Buscar chats' });
      buscar.addEventListener('input', function () { buscarTxt = buscar.value; llenar(); });
      function coincide(c, q) { return [c.nombre, c.agenda, c.pista, c.numero].some(function (x) { return x && String(x).toLowerCase().indexOf(q) >= 0; }); }
      function filas(lista, tope, fila) { return lista.slice(0, tope).map(fila); }
      function resto(lista, tope) { return lista.length > tope ? h('div.ayuda', 'Y ' + (lista.length - tope) + ' más: buscá para encontrarlos.') : null; }
      function llenar() {
        App.vaciar(zona);
        var q = buscarTxt.trim().toLowerCase();
        var elegidos = datos.chats.filter(function (c) { return c.elegido && !c.auto; }).concat(datos.chats.filter(function (c) { return c.elegido && c.auto; }));
        var otros = datos.chats.filter(function (c) { return !c.elegido; });
        if (!q) {
          var mas = App.fila({ marca: verMas ? 'cerrar' : 'mas', titulo: verMas ? 'Ocultar los demás chats' : 'Elegir más chats' + (otros.length ? ' (' + otros.length + ')' : ''),
            flecha: false, alTocar: function () { verMas = !verMas; llenar(); } });
          var vacia = elegidos.length ? null : App.fila({ titulo: datos.leerTodos ? 'Todavía no entró ninguno' : 'Todavía no se lee ningún chat',
            sub: datos.leerTodos ? 'Aparecen acá a medida que te escriben' : 'Elegí cuáles abajo o buscá uno' });
          App.add(zona, h('div.aj-grupo', App.caja([].concat(vacia || [], filas(elegidos, 40, filaElegido), [mas])), resto(elegidos, 40)));
          if (verMas) {
            App.add(zona, otros.length
              ? App.seccion('Tus otros chats', [App.caja(filas(otros, 60, filaChat)), resto(otros, 60)])
              : h('div.ayuda', datos.sincronizando ? 'Trayendo tus chats…' : 'No hay más chats. Aparecen a medida que WhatsApp los manda.'));
          }
          return;
        }
        var ve = elegidos.filter(function (c) { return coincide(c, q); }), vr = otros.filter(function (c) { return coincide(c, q); });
        if (ve.length) App.add(zona, App.caja(ve.map(filaElegido)));
        if (vr.length) App.add(zona, App.seccion(ve.length ? 'Otros chats' : 'Tus otros chats', [App.caja(filas(vr, 40, filaChat)), resto(vr, 40)]));
        var digitos = q.replace(/[^\d]/g, '');
        if (digitos.length >= 6 && !/[a-z]/i.test(q) && !datos.chats.some(function (c) { return String(c.numero || '').replace(/[^\d]/g, '') === digitos; })) {
          App.add(zona, App.caja(App.fila({ marca: 'mas', titulo: 'Agregar ' + buscarTxt.trim(), sub: 'No está en tus chats: con el código de país',
            principal: A.boton('Agregar', function () { agregarNumero(buscarTxt.trim()); }), alTocar: function () { agregarNumero(buscarTxt.trim()); } })));
        } else if (!ve.length && !vr.length) App.add(zona, h('div.ayuda', 'Nada con «' + buscarTxt.trim() + '». Para alguien que no aparece, escribí su número con el código de país.'));
      }
      llenar();
      return [buscar, zona];
    }

    /* Agregar por número a alguien que todavía no aparece en la lista */
    function agregarNumero(numero) {
      var hj2 = App.empujar(hj, { titulo: 'Leer un número', ancho: 420 });
      var num = h('input.campo', { value: numero, inputmode: 'tel', placeholder: '+54 9 11 5555-1234' });
      var nom = h('input.campo', { placeholder: 'Nombre (p. ej. Mamá)' });
      var err2 = h('div.error-txt');
      var ok = h('button.btn.primario', { onclick: function () {
        ok.disabled = true; err2.textContent = '';
        api().post('/api/whatsapp/chats', { numero: num.value, nombre: nom.value }).then(function (r) {
          App.guardado('Se lee ' + r.chat.nombre + ' desde ahora.');
          buscarTxt = ''; hj2.cerrar(); return cargar();
        }).catch(function (e) { err2.textContent = e.message; ok.disabled = false; });
      } }, 'Empezar a leer');
      App.add(hj2.cuerpo, App.grupoForm([['Número', num], ['Nombre', nom]], 'El número va con el código de país. El nombre es el que ven los agentes.'), err2);
      App.add(hj2.pie, App.boton.cancelar(hj2), App.boton.principal(ok));
      setTimeout(function () { nom.focus(); }, 0);
    }

    /* transcribir las notas de voz en esta compu (Whisper, sin mandar el audio a ningún lado) */
    function notasDeVoz() {
      var t = datos.transcriptor || { estado: 'apagado' };
      var guardar = function (cambio, aviso) {
        api().put('/api/whatsapp/ajustes', cambio).then(function (r) { datos = r; redibujar(); App.guardado(aviso); })
          .catch(function (e) { err.textContent = e.message; redibujar(); });
      };
      var sinMotor = datos.transcribir && t.estado === 'sin_motor';
      var estado = !datos.transcribir ? 'El audio no sale de tu compu; así los agentes entienden los audios'
        : t.estado === 'cargando' ? (t.progreso != null && t.progreso < 100 ? 'Bajando el modelo (' + t.progreso + ' %)…' : 'Preparando la transcripción…')
        : t.estado === 'trabajando' ? 'Transcribiendo…'
        : t.estado === 'listo' ? 'Lista para transcribir · el audio no sale de tu compu'
        : sinMotor ? 'No está disponible en esta instalación'
        : 'Se prende sola cuando llega una nota de voz';
      var filas = [App.ajuste('Transcribirlas en tu compu', estado, App.interruptor(datos.transcribir, function (si) {
        guardar({ transcribir: si }, si ? 'Las notas de voz nuevas se van a transcribir.' : 'Ya no se transcriben las notas de voz.');
      }, 'Transcribir las notas de voz'))];
      var bloque = [A.grupo('Notas de voz', filas)];
      if (sinMotor) bloque.push(App.avisoCaja('error', 'No se pueden transcribir en esta instalación' + (t.error ? ': ' + t.error : '.')));
      if (!datos.transcribir) return bloque;
      var modelos = datos.modelos || [], idiomas = datos.idiomas || [];
      if (modelos.length) {
        var DESC = { rapido: 'más liviano, se equivoca más', normal: 'lo habitual', mejor: 'entiende mejor, tarda más y usa más memoria' };
        filas.push(App.ajuste('Modelo', null, App.elegir({ forma: 'deslizador', etiqueta: 'Modelo de transcripción', valor: datos.modelo,
          opciones: modelos.map(function (m) { return { valor: m.id, titulo: m.nombre, sub: (DESC[m.id] ? DESC[m.id] + '. ' : '') + 'Baja unos ' + m.mb + ' MB la primera vez.' }; }),
          alCambiar: function (v) { if (v !== datos.modelo) guardar({ modelo: v }, 'Modelo cambiado: se usa desde la próxima nota de voz.'); } })));
      }
      var hayAuto = idiomas.some(function (i) { return i.id === 'auto'; });
      if (hayAuto && idiomas.length === 2) {
        var fijo = idiomas.filter(function (i) { return i.id !== 'auto'; })[0];
        filas.push(App.ajuste('Detectar el idioma', datos.idioma === 'auto' ? 'Adivina el de cada audio (se puede equivocar en los muy cortos)' : 'Apagado: todo en ' + fijo.nombre.toLowerCase(),
          App.interruptor(datos.idioma === 'auto', function (si) {
            guardar({ idioma: si ? 'auto' : fijo.id }, 'Idioma cambiado: se usa desde la próxima nota de voz.');
          }, 'Detectar el idioma de los audios')));
      } else if (idiomas.length) {
        var cambiarIdioma = function (v) { if (v !== datos.idioma) guardar({ idioma: v }, 'Idioma cambiado: se usa desde la próxima nota de voz.'); };
        var ops = idiomas.map(function (i) { return { valor: i.id, titulo: i.nombre }; });
        /* de 3 a 5, control partido; más, una lista que se despliega */
        var ctl = ops.length <= 5 ? App.elegir({ forma: 'segmento', etiqueta: 'Idioma de los audios', valor: datos.idioma, opciones: ops, alCambiar: cambiarIdioma })
          : A.desplegable({ etiqueta: 'Idioma de los audios', valor: datos.idioma, opciones: ops, alCambiar: cambiarIdioma });
        filas.push(App.ajuste('Idioma', null, ctl));
      }
      bloque[0] = A.grupo('Notas de voz', filas);
      return bloque;
    }

    /* ---- elegir / editar / quitar ---- */
    /* En un grupo elegido: «Leer a todos» (interruptor) o, apagado, solo a algunos integrantes (lista con buscador y un
       interruptor por persona). `valor()` da null (todos) o la lista. */
    function selectorPersonas(c) {
      var lista = c.miembros || [];
      var marcados = {};
      lista.forEach(function (m) { if (c.solo && m.seleccionado) marcados[m.jid] = true; });
      var todos = !c.solo;
      var sw = App.interruptor(todos, function (si) { todos = si; zona.hidden = si; }, 'Leer a todos');
      var buscar = h('input.campo', { type: 'search', placeholder: 'Buscar por nombre o número', 'aria-label': 'Buscar integrantes' });
      var caja = h('div.caja.aj-lista-alta');
      var cuenta = h('div.ayuda');
      var zona = h('div.aj-grupo', buscar, caja, cuenta);
      function cantidad() { return Object.keys(marcados).filter(function (k) { return marcados[k]; }).length; }
      function llenar() {
        App.vaciar(caja);
        var q = buscar.value.trim().toLowerCase();
        var vistos = lista.filter(function (m) { return !q || [m.nombre, m.numero].some(function (x) { return x && String(x).toLowerCase().indexOf(q) >= 0; }); });
        if (!lista.length) caja.appendChild(App.fila({ titulo: 'Todavía no llegó la lista de integrantes', sub: 'Se completa cuando WhatsApp la manda' }));
        vistos.forEach(function (m) {
          caja.appendChild(App.fila({ cmp: true, titulo: m.nombre, sub: m.numero && m.numero !== m.nombre ? m.numero : null,
            principal: App.interruptor(!!marcados[m.jid], function (si) { marcados[m.jid] = si; resumen(); }, 'Leer a ' + m.nombre) }));
        });
        if (lista.length && !vistos.length) caja.appendChild(App.fila({ titulo: 'Nadie con «' + buscar.value + '»' }));
      }
      function resumen() {
        var n = cantidad();
        cuenta.textContent = n ? 'Se leen los mensajes de ' + n + (n === 1 ? ' persona' : ' personas') + ' y los tuyos. Los ya guardados de los demás se borran al guardar.' : 'Elegí al menos una persona.';
      }
      buscar.addEventListener('input', llenar);
      llenar(); resumen(); zona.hidden = todos;
      var el = h('div.aj-bloques', App.Ajustes.grupo('A quiénes se lee', [App.ajuste('Leer a todos', 'Apagado, elegís a algunas personas del grupo', sw)]), zona);
      return {
        el: el,
        valor: function () {
          if (todos) return null;
          var l = Object.keys(marcados).filter(function (k) { return marcados[k]; });
          if (!l.length) throw new Error('Elegí al menos un integrante, o leé a todos.');
          return l;
        }
      };
    }

    function hojaChat(titulo, c, boton, alGuardar) {
      var hj2 = App.empujar(hj, { titulo: titulo, ancho: 440 });
      var personas = c.grupo && c.elegido ? selectorPersonas(c) : null;
      var nom = h('input.campo', { value: c.nombreElegido || c.agenda || '', placeholder: c.pista || 'Mamá' });
      var nota = h('textarea.campo', { rows: 3, placeholder: 'Opcional. Por ejemplo: es mi mamá, tiene turnos médicos seguido y me avisa por acá.' });
      nota.value = c.nota || '';
      // traer anteriores: solo con WhatsApp conectado; arranca en «Nada» para que guardar siga siendo lo de siempre
      var anteriores = datos.estado === 'conectado' ? deslizadorAnteriores(c, true, 0) : null;
      var err2 = h('div.error-txt');
      var ok = h('button.btn.primario', { onclick: function () {
        ok.disabled = true; err2.textContent = '';
        var solo;
        try { solo = personas ? personas.valor() : undefined; } catch (e0) { err2.textContent = e0.message; ok.disabled = false; return; }
        var dias = anteriores ? anteriores.valor() : 0;
        alGuardar(nom.value, nota.value, solo).then(function () {
          hj2.cerrar();
          // el chat ya quedó guardado: si traer los anteriores falla, se avisa sin deshacer lo otro
          return (dias ? pedirAnteriores(c, dias).catch(App.fallo) : null);
        }, function (e) { err2.textContent = e.message; ok.disabled = false; throw e; }).then(cargar, function () {});
      } }, boton);
      App.add(hj2.cuerpo, h('div.aj-bloques',
        h('div', h('label.etiqueta-campo', 'Nombre'), nom, h('div.ayuda', 'Es el que ven los agentes.')),
        h('div', h('label.etiqueta-campo', 'Nota para los agentes'), nota),
        c.grupo && !c.elegido ? App.avisoCaja('info', 'Es un grupo: se leen los mensajes de todos los que escriban ahí. Después de elegirlo, podés quedarte solo con algunas personas.') : null,
        personas ? personas.el : null,
        anteriores ? h('div', h('label.etiqueta-campo', 'Traer mensajes anteriores'), anteriores) : null,
        err2));
      App.add(hj2.pie, App.boton.cancelar(hj2), App.boton.principal(ok));
    }
    function ruta(c) { return '/api/whatsapp/chats/' + encodeURIComponent(c.jid); }
    function elegir(c) {
      hojaChat('Leer «' + c.nombre + '»', c, 'Empezar a leer', function (n, nota) {
        return api().put(ruta(c), { elegido: true, nombre: n, nota: nota }).then(function (r) { App.guardado('Se lee ' + r.chat.nombre + ' desde ahora.'); });
      });
    }
    /* Leer de una, sin preguntar: el nombre es el de la agenda (o la pista o el número); después se edita desde la fila. */
    function elegirYa(c, boton) {
      if (boton) boton.disabled = true;
      var nombre = c.agenda || c.pista || c.numero || String(c.nombre || '').replace(/^~/, '');
      api().put(ruta(c), { elegido: true, nombre: nombre }).then(function (r) { App.guardado('Se lee ' + r.chat.nombre + ' desde ahora.'); return cargar(); })
        .catch(function (e) { if (boton) boton.disabled = false; App.fallo(e); });
    }
    function editar(c) {
      hojaChat('Editar «' + c.nombre + '»', c, 'Guardar', function (n, nota, solo) {
        var cuerpo = { nombre: n, nota: nota };
        if (solo !== undefined) cuerpo.solo = solo;
        return api().put(ruta(c), cuerpo);
      });
    }
    /* «⋯» › Traer anteriores, en un chat que ya se lee: solo el deslizador (sin «Nada»). */
    function hojaAnteriores(c) {
      var hj2 = App.empujar(hj, { titulo: 'Traer anteriores de «' + c.nombre + '»', ancho: 440 });
      var err2 = h('div.error-txt');
      if (datos.estado !== 'conectado') {
        App.add(hj2.cuerpo, App.avisoCaja('aviso', 'WhatsApp no está conectado ahora: cuando vuelva, se pueden traer.'));
        App.add(hj2.pie, App.boton.cancelar(hj2));
        return;
      }
      var desl = deslizadorAnteriores(c, false, 1);
      var ok = h('button.btn.primario', { onclick: function () {
        ok.disabled = true; err2.textContent = '';
        pedirAnteriores(c, desl.valor()).then(function () { hj2.cerrar(); cargar(); }).catch(function (e) { err2.textContent = e.message; ok.disabled = false; });
      } }, 'Traer');
      App.add(hj2.cuerpo, h('div.aj-bloques', desl, err2));
      App.add(hj2.pie, App.boton.cancelar(hj2), App.boton.principal(ok));
    }
    function quitar(c) {
      var extra = datos.leerTodos && !c.grupo ? ' Aunque esté prendido «Leer todos», no se vuelve a leer solo.' : '';
      App.confirmar('¿Dejar de leer «' + c.nombre + '»?', 'Se borran los mensajes guardados de este chat. Si lo volvés a elegir, se lee desde ese momento.' + extra, 'Dejar de leer', true).then(function (si) {
        if (!si) return;
        api().put(ruta(c), { elegido: false }).then(function () { App.guardado('Ya no se lee ' + c.nombre + '.'); return cargar(); }).catch(App.fallo);
      });
    }

    /* ---- borrar la conexión (no se puede deshacer: cierra la sesión y borra todo) ---- */
    function desvincular(sinPreguntar) {
      var hacer = function () {
        App.vaciar(cont).appendChild(App.cargando(sinPreguntar ? 'Cancelando…' : 'Borrando la conexión…'));
        api().post('/api/whatsapp/desvincular').then(function () { if (!sinPreguntar) App.guardado('Se borró la conexión con WhatsApp y todo lo guardado.'); return cargar(); })
          .catch(function (e) { err.textContent = e.message; cargar(); });
      };
      if (sinPreguntar) return hacer();
      App.confirmar('¿Borrar la conexión con WhatsApp?', 'Se cierra la sesión (el dispositivo desaparece de tu teléfono) y se borran la lista de chats y todos los mensajes guardados. Los agentes dejan de poder leerlos. No se puede deshacer.', 'Borrar', true).then(function (si) { if (si) hacer(); });
    }

    cargar();
  }

  App.WhatsApp = { pintar: pintar };
})();
