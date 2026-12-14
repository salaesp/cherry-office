/* Secretaría (docs/plan-secretaria.md): Ajustes › Secretaría. Se contrata en un paso (tiene su despacho al lado del tuyo, ya
   configurada con los chats elegidos de WhatsApp y, si están conectados, Gmail y el calendario) y se configura todo acá:
   qué chats revisa (de la lista completa: elegir uno acá lo elige también en Ajustes › Conectores › WhatsApp), cada cuánto, Gmail y
   Calendario (prenderlos le asigna el conector), la franja horaria y «Revisar ahora». Cada fuente es un renglón con su
   resumen que se abre de a uno; los chats elegidos son chips; el historial de revisiones y reportes va en una hoja aparte
   («Historial») y en la pantalla queda solo como una tira de puntos. En la ficha del agente queda un
   resumen con «Configurar». Revisar y avisar van separados: cada fuente se revisa con su intervalo (sin dejar nada en la
   bandeja, salvo lo urgente) y el reporte junta todo a las horas que elegís. Su memoria privada (bloque «Memoria») está en
   secretaria-memoria.js. API: GET/PUT /api/secretaria, POST /api/secretaria/contratar, /revisar y /reportar. */
(function () {
  var h = App.h;
  var api = function () { return App.api; };

  var ESTADO_REV = { corriendo: 'Revisando…', ok: 'Lista', fallida: 'Falló', incierta: 'Se cortó' };

  /* ---------------- Ajustes › Secretaría ---------------- */
  function pintar(crear) {
    var vivo = true, reloj = null, datos = null;
    var A = App.Ajustes;
    var hj = crear({ titulo: 'Secretaría', ancho: 720, alCerrar: function () { vivo = false; clearTimeout(reloj); } });
    var caja = A.bloques([App.cargando('Mirando la secretaría…')], 'sec');
    App.add(hj.cuerpo, caja);
    A.pieListo(hj);

    function cargar() {
      return api().get('/api/secretaria').then(function (r) { if (vivo) { datos = r; dibujar(); } })
        .catch(function (e) { if (vivo) App.vaciar(caja).appendChild(App.avisoCaja('error', e.message)); });
    }
    /* `campo`: el campo de texto que se guardó al salir de él (la línea «Guardando…» va debajo) */
    function guardar(cambios, texto, campo) {
      return App.guardando(function () {
        return api().put('/api/secretaria', cambios).then(function (r) {
          datos = r; dibujar();
          if (texto) App.guardado(texto);
          if (App.recargarOficina) App.recargarOficina();
        });
      }, { campo: campo || null, alFallar: function () { if (vivo) dibujar(); } });
    }
    function dibujar() {
      clearTimeout(reloj);
      App.vaciar(caja);
      if (!datos.config || !datos.agente) dibujarContratar();
      else dibujarConfig(datos.config);
      if (datos.corriendo || datos.reporteCorriendo) reloj = setTimeout(function () { if (vivo) cargar(); }, 3000);
    }
    function fuente(id) { return (datos.fuentes || []).filter(function (f) { return f.id === id; })[0]; }
    var ICONO_FUENTE = { whatsapp: 'charla', gmail: 'mail', calendario: 'calendario', drive: 'carpeta' };
    var TONO_FUENTE = { whatsapp: 'ok', gmail: 'error', calendario: 'info', drive: 'aviso' };

    /* ---- sin secretaría: contratar en un paso ---- */
    function dibujarContratar() {
      var nombre = h('input.campo', { placeholder: 'Por ejemplo, Alex', 'aria-label': 'Nombre' });
      var gm = fuente('gmail'), cal = fuente('calendario'), dr = fuente('drive');
      var wa = datos.whatsapp && datos.whatsapp !== 'apagado';
      var elegidos = (datos.chatsWhatsApp || []).filter(function (c) { return c.elegido; }).length;
      var oc = App.esOpenCode();
      function item(id, ok, titulo, sub) {
        return App.fila({ marca: ICONO_FUENTE[id], tono: ok ? TONO_FUENTE[id] : null, titulo: titulo, sub: sub, estado: ok ? null : App.estado('Sin conectar') });
      }
      var err = h('div.error-txt');
      var btn = h('button.btn.primario', { type: 'button', onclick: function () {
        btn.disabled = true; err.textContent = '';
        api().post('/api/secretaria/contratar', { nombre: nombre.value }).then(function (r) {
          datos = r; dibujar();
          App.guardado((r.agente ? r.agente.nombre : 'La secretaría') + ' ya está en la secretaría, al lado de tu despacho.');
          if (App.recargarOficina) App.recargarOficina();
        }).catch(function (e) { err.textContent = e.message; btn.disabled = false; });
      } }, 'Contratar');
      App.add(caja,
        A.lista('Va a revisar', [
          item('whatsapp', wa, 'WhatsApp', wa ? (elegidos ? elegidos + (elegidos === 1 ? ' chat elegido' : ' chats elegidos') + ' (después elegís cuáles)' : 'Los chats que elijas') : 'Cuando lo conectes en Ajustes › Conectores › WhatsApp'),
          item('gmail', gm && gm.disponible && !oc, 'Gmail', oc ? 'Solo con Claude Code (es un conector de claude.ai)' : gm && gm.disponible ? 'Los mails importantes' : 'Si lo conectás en claude.ai'),
          item('calendario', cal && cal.disponible && !oc, 'Calendario y Google Tasks', oc ? 'Solo con Claude Code (es un conector de claude.ai)' : cal && cal.disponible ? 'Tu agenda y tus tareas; puede proponerte eventos' : 'Si lo conectás en claude.ai'),
          item('drive', dr && dr.disponible && !oc, 'Google Drive', oc ? 'Solo con Claude Code (es un conector de claude.ai)' : dr && dr.disponible ? 'Lo que te comparten y lo nuevo que se sube' : 'Si lo conectás en claude.ai')],
          'Alguien en la secretaría, al lado de tu despacho, que está al tanto de lo que te llega y te deja un reporte en la bandeja, con sugerencias que vos aprobás: por ejemplo, si tu mamá te avisa que tiene turno con el médico, te propone agendarlo.'),
        h('div.aj-grupo', App.grupoForm([['Nombre', nombre]], 'Tiene su escritorio al lado de tu despacho. Solo lee: nunca manda mensajes ni hace nada sin que lo apruebes.'),
          App.acciones([], btn), err),
        App.SecretariaMemoria ? App.SecretariaMemoria.bloque(false, hj) : null);
    }

    /* ---- con secretaría ----
       Arriba quién atiende (con «Revisar ahora» a la vista y lo demás en «⋯»), si revisa sola y el próximo reporte (tocarlo
       abre el historial); las fuentes como filas que se abren de a una; el reporte en una caja; la memoria al final. */
    var abierta = 'whatsapp', chipsTodos = false, chatsGuardados = null;
    var CADAS = [[15, 'minutos', '15 min'], [30, 'minutos', '30 min'], [1, 'horas', '1 h'], [4, 'horas', '4 h'], [12, 'horas', '12 h']];
    var NOMBRES_FUENTE = { whatsapp: 'WhatsApp', gmail: 'Gmail', calendario: 'Calendario y Google Tasks', drive: 'Google Drive' };
    function textoCada(c) { return c.unidad === 'minutos' ? c.valor + ' min' : c.valor + ' h'; }
    /* cada cuánto: control partido con los valores de siempre (y el guardado, si es otro) */
    function selectorCada(cada, alCambiar) {
      var ops = CADAS.map(function (x) { return { valor: x[0] + ' ' + x[1], titulo: x[2] }; });
      var actual = cada.valor + ' ' + cada.unidad;
      if (!ops.some(function (o) { return o.valor === actual; })) ops.push({ valor: actual, titulo: textoCada(cada) });
      return App.elegir({ forma: 'segmento', etiqueta: 'Cada cuánto revisa', valor: actual, opciones: ops,
        alCambiar: function (v) { var p = v.split(' '); alCambiar({ valor: Number(p[0]), unidad: p[1] }); } });
    }
    function alternar(id) { abierta = abierta === id ? null : id; dibujar(); }

    /* cómo avisa cada fuente (bocetos/secretaria/avisos-por-fuente.html): al momento, en el reporte o sin aviso */
    var TOPES = [3, 5, 10, 0];
    var TIPOS_REGLA = [
      { tipo: 'urgente', corto: 'Urgente', titulo: 'Qué es urgente', ayuda: 'Te lo avisa en el momento (el no molestar se respeta igual).', vacia: 'Sin reglas: decide ella qué es urgente.' },
      { tipo: 'callar', corto: 'No avisar', titulo: 'De qué no avisarte', ayuda: 'No te llega ni en el reporte; lo guarda en su memoria si sirve.', vacia: 'Sin reglas: te cuenta todo lo que le parece útil.' },
      { tipo: 'puede', corto: 'Sin preguntar', titulo: 'Qué puede hacer sin preguntarte', ayuda: 'Lo tiene en cuenta el juez de la oficina al decidir si te pregunta.', vacia: 'Sin reglas: lo decide el juez de la oficina.' }];
    var AVISOS = [{ valor: 'momento', titulo: 'Al momento' }, { valor: 'reporte', titulo: 'En el reporte' }, { valor: 'nada', titulo: 'Sin aviso' }];
    var AYUDA_AVISO = { momento: 'lo urgente te llega enseguida; lo demás, en el reporte', reporte: 'nada te interrumpe: todo espera al reporte',
      nada: 'nada te interrumpe, y un reporte que solo trae esto no suena en el celular' };
    function selectorAviso(fc, alCambiar) {
      return App.elegir({ forma: 'segmento', etiqueta: 'Cómo te avisa', valor: (fc && fc.aviso) || 'momento', opciones: AVISOS, alCambiar: alCambiar });
    }
    function textoAviso(fc) {
      var a = (fc && fc.aviso) || 'momento';
      if (a === 'reporte') return 'en el reporte';
      if (a === 'nada') return 'sin aviso';
      var n = fc && fc.interrumpen ? fc.interrumpen.length : 0;
      return n ? 'urgentes de ' + n : 'al momento';
    }
    /* lo que marcaste «No era urgente» desde un aviso: chips con × para quitarlo */
    function parAprendido(fc, guardarCambio) {
      var ap = (fc && fc.aprendido) || [];
      if (!ap.length) return null;
      return par('Aprendido', h('div.chips-ed', ap.map(function (a, i) {
        return h('span.chip.chip-quitar', { title: a.texto }, h('span.chip-txt', a.texto),
          h('button.chip-x', { type: 'button', title: 'Quitar «' + a.texto + '»', onclick: function () {
            guardarCambio({ aprendido: ap.filter(function (_x, j) { return j !== i; }) }, 'Quitado de lo aprendido.');
          } }, '×'));
      })), 'lo que marcaste «No era urgente» en un aviso');
    }
    /* lo de adentro de una fuente abierta: renglones «etiqueta | control» dentro de la misma caja */
    function par(etq, control, nota) { return h('div.aj-par', h('span.aj-par-etq', etq), h('div.aj-par-ctl', control, nota ? h('span.ayuda', nota) : null)); }

    function dibujarConfig(cfg) {
      var ag = datos.agente;
      var err = h('div.error-txt');
      var ocupada = !!(datos.corriendo || datos.reporteCorriendo);
      var ahora = A.boton('Revisar ahora', function () {
        ahora.disabled = true; err.textContent = '';
        api().post('/api/secretaria/revisar', {}).then(function (r) { App.guardado(r.motivo || ag.nombre + ' está revisando.'); return cargar(); })
          .catch(function (e) { err.textContent = e.message; ahora.disabled = false; });
      }, true);
      var armar = function () {
        err.textContent = '';
        api().post('/api/secretaria/reportar', {}).then(function (r) { App.guardado(r.motivo || ag.nombre + ' está armando el reporte.'); return cargar(); })
          .catch(function (e) { err.textContent = e.message; });
      };
      var cerrarSec = function () {
        App.confirmar('¿Cerrar la secretaría?', ag.nombre + ' deja de revisar (sigue en la oficina; si querés, despedilo desde su ficha). Los reportes que ya dejó quedan en la bandeja, y su memoria también (podés borrarla desde «Memoria»).', 'Cerrar', true).then(function (si) {
          if (si) guardar({ agente: null }, 'La oficina ya no tiene secretaría.');
        });
      };
      var agFicha = App.agente ? App.agente(ag.id) : null;
      var quien = App.fila({ marca: agFicha || 'personas', titulo: ag.nombre, sub: 'Atiende la secretaría',
        estado: datos.corriendo ? App.estado('trabajando', { texto: 'Revisando' }) : datos.reporteCorriendo ? App.estado('trabajando', { texto: 'Armando el reporte' }) : null,
        principal: ocupada ? null : ahora,
        mas: [{ texto: 'Charlar', icono: 'charla', accion: function () { if (App.Agente) App.Agente.abrir(ag.id, 'chat'); } },
          ocupada ? null : { texto: 'Armar el reporte ahora', icono: 'bandeja', nota: 'con lo que ya revisó', accion: armar },
          { texto: 'Historial', icono: 'reloj', accion: verHistorial },
          '-', { texto: 'Cerrar la secretaría', icono: 'cerrar', peligro: true, accion: cerrarSec }].filter(Boolean) });
      var sola = App.fila({ titulo: 'Revisa sola', sub: cfg.activa ? 'Revisa cada fuente con su intervalo' : 'En pausa: revisa cuando se lo pedís',
        principal: App.interruptor(cfg.activa, function (si) { guardar({ activa: si }, si ? 'La secretaría vuelve a revisar.' : 'La secretaría queda en pausa.'); }, 'Revisa sola') });
      App.add(caja, h('div.aj-grupo', App.caja([quien, sola, filaProximo()]), err));

      /* una secretaría armada antes de que existiera su despacho: ofrecer pasarla, y sacarle el permiso que ya no usa */
      if (ag.departamento !== 'recepcion' || (ag.permisos || []).indexOf('whatsapp') >= 0) {
        var acomodar = A.boton('Pasar a la secretaría', function () {
          acomodar.disabled = true;
          var cambios = { departamento: 'recepcion' };
          if ((ag.permisos || []).indexOf('whatsapp') >= 0) cambios.permisos = ag.permisos.filter(function (x) { return x !== 'whatsapp'; });
          api().patch('/api/agentes/' + encodeURIComponent(ag.id), cambios).then(function (r) {
            if (r.oficina && App.actualizar) App.actualizar(r.oficina);
            App.guardado(ag.nombre + ' ya está en la secretaría, al lado de tu despacho.');
            return cargar();
          }).catch(function (e) { App.fallo(e); acomodar.disabled = false; });
        });
        var por = [];
        if (ag.departamento !== 'recepcion') por.push('se sienta en la secretaría, al lado de tu despacho');
        if ((ag.permisos || []).indexOf('whatsapp') >= 0) por.push('le saca el permiso de leer WhatsApp, que ya no hace falta');
        App.add(caja, App.avisoCaja('info', 'Acomodar a ' + ag.nombre + ': con esto ' + por.join(' y ') + '.', { acciones: [acomodar] }));
      }

      /* qué revisa */
      var fuentesEl = [].concat(bloqueWhatsApp(cfg));
      (datos.fuentes || []).filter(function (f) { return f.tipo === 'conector'; }).forEach(function (f) { fuentesEl = fuentesEl.concat(bloqueConector(cfg, f)); });
      App.add(caja, A.lista('Qué revisa', fuentesEl, 'Cada fuente se revisa con su intervalo y te avisa como le digas en «Te avisa»; el reporte junta lo demás a las horas que elijas.'));

      /* reporte y horario */
      App.add(caja, A.grupo('Reporte', [renglonHoras(cfg), renglonFranja(cfg),
        App.ajuste('Dejarlo aunque no haya novedades', null, App.interruptor(cfg.reporteVacio, function (si) {
          guardar({ reporteVacio: si }, si ? 'Te deja el reporte aunque no haya novedades.' : 'Sin novedades, no te deja reporte.');
        }, 'Dejar el reporte aunque no haya novedades')),
        App.ajuste('Propuestas para aprobar', cfg.propuestas === 'reporte' ? 'No te avisan sueltas: las ves en el reporte' : 'Cada una te avisa cuando llega',
          App.elegir({ forma: 'segmento', etiqueta: 'Propuestas para aprobar', valor: cfg.propuestas || 'momento',
            opciones: [{ valor: 'momento', titulo: 'Al momento' }, { valor: 'reporte', titulo: 'Con el reporte' }],
            alCambiar: function (v) { guardar({ propuestas: v }, v === 'reporte' ? 'Las propuestas te llegan con el reporte.' : 'Cada propuesta te avisa cuando llega.'); } }))]));

      /* lo que hace por su cuenta (docs/plan-proactiva.md): resumen de la mañana, aviso de antes, forma de escribir, tope y reglas */
      /* el buen día también como mensaje suyo en Hablar (lienzo «Hablar: Clara te escribe…», paso 1): apagado de entrada; sin
         resumen de la mañana no hay qué mostrar, así que no aparece */
      var quien = (datos.agente && datos.agente.nombre) || 'la secretaría';
      var enHablar = cfg.resumen ? App.ajuste('Buen día también en Hablar', cfg.enHablar ? 'Te lo escribe ' + quien + ' en la charla, con botones; sigue también en Hecho' : 'Solo en Hecho',
        App.interruptor(!!cfg.enHablar, function (si) { guardar({ enHablar: si }, si ? 'El buen día te llega también en Hablar.' : 'El buen día queda solo en Hecho.'); }, 'Buen día también en Hablar')) : null;
      App.add(caja, A.grupo('Por su cuenta', [renglonResumen(cfg), enHablar,
        App.ajuste('Aviso antes de cada evento', cfg.antes !== false ? 'Una hora antes, lo que conviene llevar o saber' : 'Sin aviso',
          App.interruptor(cfg.antes !== false, function (si) { guardar({ antes: si }, si ? 'Te avisa una hora antes de cada evento con gente o con lugar.' : 'Ya no te avisa antes de los eventos.'); }, 'Aviso antes de cada evento')),
        App.ajuste('Tu forma de escribir', cfg.estilo !== false ? 'Las respuestas que te deja salen escritas como escribís vos' : 'Las respuestas salen neutras',
          App.interruptor(cfg.estilo !== false, function (si) { guardar({ estilo: si }, si ? 'Va a escribir como escribís vos.' : 'Va a escribir neutro.'); }, 'Escribir como vos')),
        cfg.estilo !== false ? renglonEstiloDe(cfg) : null,
        App.ajuste('Preguntas por día', 'Las que suenan en el celular; las demás esperan a la tanda',
          App.elegir({ forma: 'segmento', etiqueta: 'Preguntas por día', valor: String(TOPES.indexOf(cfg.tope) >= 0 ? cfg.tope : cfg.tope === undefined ? 5 : cfg.tope),
            opciones: TOPES.concat(TOPES.indexOf(cfg.tope) < 0 && cfg.tope !== undefined ? [cfg.tope] : []).map(function (n) { return { valor: String(n), titulo: n === 0 ? 'Sin tope' : String(n) }; }),
            alCambiar: function (v) { var n = Number(v); guardar({ tope: n }, n === 0 ? 'Todas sus preguntas suenan en el celular.' : 'Hasta ' + n + ' preguntas por día suenan en el celular.'); } })),
        filaReglas(cfg)].filter(Boolean)));

      /* Hablar en hilos (lienzo «Hablar: Clara te escribe…», paso 2): apagado de entrada. Es otra forma de ver las mismas
         charlas: apagarlo deja Hablar como estaba */
      App.add(caja, A.grupo('Hablar', [
        /* Hablar como canal (lienzo «Hablar como Slack: todas las interacciones»): pisa a «Hablar en hilos» */
        App.ajuste('Hablar como canal', cfg.canal ? 'Un canal de toda la oficina, como un grupo de Slack: cada cosa es un mensaje y su charla cuelga debajo como hilo' : 'Hablar es la charla con ' + (App.secretaria() ? App.secretaria().nombre : 'la secretaría'),
          App.interruptor(!!cfg.canal, function (si) { guardar({ canal: si }, si ? 'Hablar es ahora un canal con hilos.' : 'Hablar vuelve a como estaba.'); }, 'Hablar como canal')),
        cfg.canal ? null : App.ajuste('Hablar en hilos', cfg.hilos ? 'Cada tema, y cada charla con alguien del equipo, es un hilo: los anteriores quedan plegados en Hablar' : 'Hablar como hasta ahora: los temas anteriores, enteros arriba',
          App.interruptor(!!cfg.hilos, function (si) { guardar({ hilos: si }, si ? 'Hablar muestra las charlas como hilos.' : 'Hablar vuelve a como estaba.'); }, 'Hablar en hilos')),
        /* pasos 3 a 5: cada uno se apaga solo y deja esa parte como estaba */
        App.ajuste('Entregas de los agentes', cfg.entregas ? 'Lo que termina cada uno llega a Hablar como tarjeta, con su cara y sus botones (y sigue en Hecho)' : 'Lo que terminan los agentes está solo en Hecho',
          App.interruptor(!!cfg.entregas, function (si) { guardar({ entregas: si }, si ? 'Las entregas llegan también a Hablar.' : 'Las entregas quedan solo en Hecho.'); }, 'Entregas de los agentes')),
        App.ajuste('Juntar varias cosas en un mensaje', cfg.tanda ? 'Lo que se junta mientras no mirás llega en una sola tanda, y los avisos del celu esperan a que termine tu reunión del calendario' : 'Cada cosa llega por su lado, cuando aparece',
          App.interruptor(!!cfg.tanda, function (si) { guardar({ tanda: si }, si ? 'Lo que se junte llega en una tanda.' : 'Cada cosa llega por su lado.'); }, 'Juntar varias cosas en un mensaje')),
        App.ajuste('Pendiente solo con lo que espera', cfg.soloEspera ? 'Lo que es solo para leer queda en su hilo de Hablar, sin renglón en Pendiente' : 'Pendiente muestra también lo que es para leer',
          App.interruptor(!!cfg.soloEspera, function (si) { guardar({ soloEspera: si }, si ? 'Pendiente queda solo con lo que espera.' : 'Pendiente vuelve a mostrar lo para leer.'); }, 'Pendiente solo con lo que espera'))].filter(Boolean)));

      /* memoria privada de la secretaría (secretaria-memoria.js) */
      if (App.SecretariaMemoria) App.add(caja, App.SecretariaMemoria.bloque(true, hj));
    }

    /* Próximo reporte, cuántas revisiones esperan y cómo salió la última; tocarla abre el historial */
    function filaProximo() {
      var prox = datos.proximoReporte ? new Date(datos.proximoReporte * 1000) : null;
      var proxTxt = prox ? (prox.toDateString() === new Date().toDateString() ? 'hoy' : 'mañana') + ' ' + App.hora(prox) : '';
      var partes = [];
      if (datos.sinReportar) partes.push(datos.sinReportar + (datos.sinReportar === 1 ? ' revisión esperando' : ' revisiones esperando'));
      var u = (datos.revisiones || [])[0];
      if (u) partes.push('última revisión ' + App.hace(u.creada) + ': ' + (u.estado !== 'ok' ? (ESTADO_REV[u.estado] || u.estado).toLowerCase() : u.vacia ? 'sin novedades' : u.urgente ? 'avisó algo urgente' : 'para el próximo reporte'));
      return App.fila({ titulo: proxTxt ? 'Próximo reporte ' + proxTxt : 'Sin reporte programado', sub: partes.join(' · ') || 'Todavía no revisó nada',
        estado: u && u.estado !== 'ok' && u.estado !== 'corriendo' ? App.estado('fallo') : null, alTocar: verHistorial, etiqueta: 'Historial de la secretaría' });
    }

    /* Los últimos reportes y revisiones: una pantalla de adentro de Ajustes en el celular, una hoja encima en la compu */
    function verHistorial() {
      var hj2 = App.empujar(hj, { titulo: 'Historial de la secretaría', ancho: 560 });
      var verEntrega = function (id) { return id ? A.boton('Ver', function () { hj2.cerrar(); if (App.Entregables && App.Entregables.abrir) App.Entregables.abrir(id); }) : null; };
      var ESTADO_REP = { corriendo: 'Armándolo…', ok: 'Listo', fallida: 'Falló', incierta: 'Se cortó', salteado: 'Sin nada nuevo: no te dejó nada' };
      var reps = (datos.reportes || []).map(function (r) {
        return App.fila({ cmp: true, titulo: App.hace(r.creada) + ' · ' + (ESTADO_REP[r.estado] || r.estado),
          sub: [r.estado === 'ok' && r.vacio ? 'sin novedades' : null, r.manual ? 'a pedido' : null, r.error || null].filter(Boolean).join(' · ') || null,
          principal: verEntrega(r.estado === 'ok' && !r.vacio ? r.entrega : null) });
      });
      var revs = (datos.revisiones || []).map(function (r) {
        var que = r.estado !== 'ok' ? null : r.vacia ? 'sin novedades' : r.urgente ? 'avisó algo urgente' : r.reporte ? 'ya en un reporte' : 'para el próximo reporte';
        return App.fila({ cmp: true, titulo: App.hace(r.creada) + ' · ' + (r.fuentes || []).map(function (f) { return NOMBRES_FUENTE[f] || f; }).join(', '),
          sub: [ESTADO_REV[r.estado] || r.estado, que, r.manual ? 'a pedido' : null, r.error || null].filter(Boolean).join(' · '),
          principal: verEntrega(r.urgente ? r.entrega : null) });
      });
      App.add(hj2.cuerpo, A.bloques([
        reps.length ? A.lista('Reportes', reps) : App.seccion('Reportes', h('div.ayuda', 'Todavía no dejó ninguno.')),
        revs.length ? A.lista('Revisiones', revs) : App.seccion('Revisiones', h('div.ayuda', 'Todavía no revisó nada.'))]));
      App.add(hj2.pie, App.boton.listo(hj2));
    }

    /* WhatsApp: una fila con el resumen; abierta, qué chats (chips) y cada cuánto. Sin WhatsApp conectado, la fila de
       conexión de siempre, con «Conectar». */
    function bloqueWhatsApp(cfg) {
      var fWa = (cfg.fuentes || []).filter(function (f) { return f.id === 'whatsapp'; })[0];
      var estadoWa = fuente('whatsapp') || {};
      var vinculado = datos.whatsapp && datos.whatsapp !== 'apagado';
      var marcados = (fWa && fWa.chats) || chatsGuardados || [];
      var todos = datos.chatsWhatsApp || [];
      var todosWa = !!(fWa && fWa.todos);
      var cada = (fWa && fWa.cada) || { valor: 1, unidad: 'horas' };
      function guardarWa(cambio, texto, campo) {
        var fuentes = (cfg.fuentes || []).filter(function (f) { return f.id !== 'whatsapp'; });
        fuentes.unshift(Object.assign({ id: 'whatsapp', cada: { valor: 1, unidad: 'horas' }, chats: marcados }, fWa || {}, cambio));
        return guardar({ fuentes: fuentes }, texto, campo);
      }
      if (!vinculado) {
        return [A.conexion({ icono: 'charla', tono: 'ok', titulo: 'WhatsApp', sub: 'Conectalo para que revise tus chats', estado: 'sin',
          principal: A.boton('Conectar', function () { App.Ajustes.abrir('whatsapp'); }) })];
      }
      var n = todosWa ? null : marcados.length;
      var sub = (todosWa ? 'Todos los chats que se leen' : n ? n + (n === 1 ? ' chat' : ' chats') : 'Ningún chat todavía') + ' · cada ' + textoCada(cada) + ' · ' + textoAviso(fWa);
      var problema = fWa && estadoWa.problema && (marcados.length || todosWa) ? estadoWa.problema : null;
      var on = App.interruptor(!!fWa, function (si) {
        if (si) guardarWa({}, 'Revisa WhatsApp.');
        else {
          chatsGuardados = marcados;
          guardar({ fuentes: (cfg.fuentes || []).filter(function (f) { return f.id !== 'whatsapp'; }) }, 'Ya no revisa WhatsApp.');
        }
      }, 'Revisar WhatsApp');
      var abre = !!fWa;
      var fila = App.fila({ marca: 'charla', tono: 'ok', titulo: 'WhatsApp', sub: problema || (abre ? sub : 'No lo revisa'), clase: abre && abierta === 'whatsapp' ? 'aj-abre.abierta' : abre ? 'aj-abre' : null,
        estado: problema ? App.estado('fallo') : null, principal: on, alTocar: abre ? function () { alternar('whatsapp'); } : null, flecha: abre });
      if (!abre || abierta !== 'whatsapp') return [fila];

      var cuerpo = [par('Todos', App.interruptor(todosWa, function (si) {
        guardarWa({ todos: si }, si ? 'Revisa todos los chats que se leen.' : 'Revisa solo los chats que elijas.');
      }, 'Revisar todos los chats que se leen'), datos.whatsappLeerTodos ? 'todos los que se leen, también los que entran solos' : 'todos los elegidos en Ajustes › Conectores › WhatsApp')];
      if (!todosWa) {
        var porJid = {}; todos.forEach(function (c) { porJid[c.jid] = c; });
        var suyos = marcados.map(function (j) { return porJid[j] || { jid: j, nombre: j.split('@')[0] }; });
        var visibles = chipsTodos ? suyos : suyos.slice(0, 6);
        var chips = visibles.map(function (c) {
          return h('span.chip.chip-quitar', { title: c.grupo ? 'Grupo' : (c.numero || '') }, c.nombre,
            h('button.chip-x', { type: 'button', title: 'Dejar de revisar ' + c.nombre, onclick: function () {
              guardarWa({ chats: marcados.filter(function (j) { return j !== c.jid; }) }, 'Ya no revisa ' + c.nombre + '.');
            } }, '×'));
        });
        if (suyos.length > visibles.length) chips.push(h('button.chip.fijo', { type: 'button', onclick: function () { chipsTodos = true; dibujar(); } }, '+' + (suyos.length - visibles.length) + ' más'));
        var agregar = h('button.chip.agregar', { type: 'button', onclick: function () {
          var otros = todos.filter(function (c) { return marcados.indexOf(c.jid) < 0; });
          if (!otros.length) { App.aviso('No hay más chats para elegir.'); return; }
          App.menu(agregar, otros.slice(0, 300).map(function (c) {
            return { texto: c.nombre, nota: c.grupo ? 'grupo' : c.numero || '', icono: c.grupo ? 'personas' : 'charla', accion: function () {
              guardarWa({ chats: marcados.concat([c.jid]) }, 'Revisa también ' + c.nombre + ' (desde ahora).');
            } };
          }));
        } }, App.icono('mas'), 'Agregar');
        chips.push(agregar);
        cuerpo.push(par('Chats', h('div.chips-ed', chips), suyos.length ? null : 'Tocá «Agregar» y buscá a quién (por ejemplo, «mamá»)'));
      }
      cuerpo.push(par('Cada', selectorCada(cada, function (c) { guardarWa({ cada: c }, 'Revisa WhatsApp cada ' + textoCada(c) + '.'); }), 'sin mensajes nuevos no gasta'));
      var aviso = (fWa && fWa.aviso) || 'momento';
      cuerpo.push(par('Te avisa', selectorAviso(fWa, function (v) {
        guardarWa({ aviso: v === 'momento' ? null : v }, 'WhatsApp: ' + AYUDA_AVISO[v] + '.');
      }), AYUDA_AVISO[aviso]));
      if (aviso === 'momento') cuerpo.push(parInterrumpen(fWa, todosWa, marcados, todos, guardarWa));
      var ind = h('textarea.campo', { rows: 2, 'aria-label': 'Indicación', placeholder: 'Opcional. Por ejemplo: urgente es plata para hoy o algo de salud; nunca los horarios de la obra.' });
      ind.value = (fWa && fWa.indicacion) || '';
      ind.addEventListener('change', function () { guardarWa({ indicacion: ind.value.trim() || null }, 'Indicación guardada.', ind); });
      cuerpo.push(par('Indicación', ind));
      var apr = parAprendido(fWa, guardarWa);
      if (apr) cuerpo.push(apr);
      return [fila, h('div.aj-abierto', cuerpo)];
    }

    /* Quién puede interrumpirte: chips de los chats que revisa. Sin ninguno, cualquiera puede mandarte un urgente. */
    function parInterrumpen(fWa, todosWa, marcados, todos, guardarWa) {
      var lista = (fWa && fWa.interrumpen) || [];
      var porJid = {}; todos.forEach(function (c) { porJid[c.jid] = c; });
      var nombre = function (j) { return (porJid[j] && porJid[j].nombre) || j.split('@')[0]; };
      var chips = lista.map(function (j) {
        return h('span.chip.chip-quitar', h('span.chip-txt', nombre(j)),
          h('button.chip-x', { type: 'button', title: 'Que ' + nombre(j) + ' no te interrumpa', onclick: function () {
            guardarWa({ interrumpen: lista.filter(function (x) { return x !== j; }) }, nombre(j) + ' ya no te interrumpe.');
          } }, '×'));
      });
      var agregar = h('button.chip.agregar', { type: 'button', onclick: function () {
        var revisa = todosWa ? todos.filter(function (c) { return c.elegido; }) : marcados.map(function (j) { return porJid[j] || { jid: j, nombre: j.split('@')[0] }; });
        var otros = revisa.filter(function (c) { return lista.indexOf(c.jid) < 0; });
        if (!otros.length) { App.aviso('No hay más chats para elegir: primero sumalos a los que revisa.'); return; }
        App.menu(agregar, otros.slice(0, 300).map(function (c) {
          return { texto: c.nombre, nota: c.grupo ? 'grupo' : c.numero || '', icono: c.grupo ? 'personas' : 'charla', accion: function () {
            guardarWa({ interrumpen: lista.concat([c.jid]) }, c.nombre + ' puede mandarte un urgente.');
          } };
        }));
      } }, App.icono('mas'), 'Agregar');
      chips.push(agregar);
      return par('Interrumpen', h('div.chips-ed', chips), lista.length
        ? 'de los otros chats nada te interrumpe: va al reporte aunque parezca urgente'
        : 'cualquier chat puede mandarte un urgente; elegí quiénes y del resto nada te interrumpe');
    }

    /* segundos → { valor, unidad } para textoCada */
    function horasDe(seg) { return seg % 3600 === 0 ? { valor: seg / 3600, unidad: 'horas' } : { valor: Math.round(seg / 60), unidad: 'minutos' }; }
    /* Una fuente de conector: prenderla (le asigna el conector a quien atiende), cada cuánto y una indicación */
    function bloqueConector(cfg, f) {
      var fc = (cfg.fuentes || []).filter(function (x) { return x.id === f.id; })[0];
      var cada = (fc && fc.cada) || { valor: f.id === 'calendario' ? 12 : 4, unidad: 'horas' };
      var guardarFuente = function (cambio, texto, campo) {
        var resto = (cfg.fuentes || []).filter(function (x) { return x.id !== f.id; });
        if (cambio) {
          // lo que no cambia (cómo avisa, lo aprendido) se queda como estaba
          var nueva = Object.assign({ id: f.id, cada: cada }, fc || {}, cambio);
          if (nueva.indicacion && String(nueva.indicacion).trim()) nueva.indicacion = String(nueva.indicacion).trim(); else delete nueva.indicacion;
          resto.push(nueva);
        }
        return guardar({ fuentes: resto }, texto, campo);
      };
      var on = App.interruptor(!!fc, function (si) { guardarFuente(si ? {} : null, si ? 'Revisa también ' + f.nombre + '.' : 'Ya no revisa ' + f.nombre + '.'); }, 'Revisar ' + f.nombre, !fc && !f.disponible);
      var sub = !f.disponible ? 'Conectalo en claude.ai y actualizá la lista en Ajustes › Conectores'
        : !fc ? 'No lo revisa'
        : 'cada ' + textoCada(cada) + ' · ' + textoAviso(fc) + (fc.indicacion ? ' · «' + fc.indicacion + '»' : f.id === 'calendario' ? ' · tu agenda de 7 días y tus tareas' : f.id === 'drive' ? ' · lo que te comparten y lo nuevo' : '');
      var problema = fc && f.problema ? f.problema : null;
      var abre = !!fc && f.disponible;
      var fila = App.fila({ marca: ICONO_FUENTE[f.id] || 'enchufe', tono: f.disponible ? TONO_FUENTE[f.id] : null, titulo: f.nombre, sub: problema || sub,
        clase: abre && abierta === f.id ? 'aj-abre.abierta' : abre ? 'aj-abre' : null,
        estado: problema ? App.estado('fallo') : !f.disponible ? App.estado('Sin conectar') : null, principal: !fc && !f.disponible ? null : on,
        alTocar: abre ? function () { alternar(f.id); } : null, flecha: abre });
      if (!abre || abierta !== f.id) return [fila];
      var ind = h('textarea.campo', { rows: 2, 'aria-label': 'Indicación', placeholder: f.id === 'gmail' ? 'Opcional. Por ejemplo: solo mails del banco, del colegio y de personas.' : f.id === 'drive' ? 'Opcional. Por ejemplo: solo la carpeta Facturas y lo que me comparte el estudio.' : 'Opcional. Por ejemplo: avisame también lo de la semana que viene.' });
      ind.value = fc.indicacion || '';
      ind.addEventListener('change', function () { guardarFuente({ indicacion: ind.value }, 'Indicación guardada.', ind); });
      var aviso = fc.aviso || 'momento';
      return [fila, h('div.aj-abierto',
        par('Cada', selectorCada(cada, function (c) { guardarFuente({ cada: c }, 'Revisa ' + f.nombre + ' cada ' + textoCada(c) + '.'); }),
          f.espaciada ? 'como vino sin novedades varias veces, ahora cada ' + textoCada(horasDe(f.espaciada)) + ' hasta que haya algo'
            : f.id === 'gmail' ? 'usa Claude aunque no haya mails nuevos; si viene vacío varias veces, revisa más espaciado' : null),
        par('Te avisa', selectorAviso(fc, function (v) { guardarFuente({ aviso: v === 'momento' ? null : v }, f.nombre + ': ' + AYUDA_AVISO[v] + '.'); }), AYUDA_AVISO[aviso]),
        par('Indicación', ind),
        parAprendido(fc, guardarFuente))];
    }

    /* A qué horas deja el reporte: chips con × y «+» que pide la hora */
    function renglonHoras(cfg) {
      var horas = ((cfg.reporte && cfg.reporte.horas) || ['09:00', '19:00']).slice();
      var guardarHoras = function (nuevas, texto) { return guardar({ reporte: { horas: nuevas } }, texto); };
      horas.sort();
      var chips = horas.map(function (hm) {
        return h('span.chip.chip-quitar', App.hora(hm), horas.length > 1 ? h('button.chip-x', { type: 'button', title: 'Sacar las ' + App.hora(hm), onclick: function () {
          guardarHoras(horas.filter(function (x) { return x !== hm; }), 'Ya no te deja el reporte a las ' + App.hora(hm) + '.');
        } }, '×') : null);
      });
      if (horas.length < 8) {
        var mas = h('button.chip.agregar', { type: 'button', title: 'Agregar una hora', onclick: function () {
          var hora = App.campoHora({ valor: '13:00', etiqueta: 'Hora del reporte' });
          var agregar = function () {
            var v = hora.value;
            e.cerrar();
            if (!v || horas.indexOf(v) >= 0) return;
            guardarHoras(horas.concat([v]).sort(), 'También te deja el reporte a las ' + App.hora(v) + '.');
          };
          var e = App.emergente(mas, h('div.aj-emergente-hora', {
            onkeydown: function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); agregar(); } } },
            hora, h('button.btn.chico.primario', { type: 'button', onclick: agregar }, 'Agregar')));
          setTimeout(function () { hora.focus(); }, 0);
        } }, App.icono('mas'));
        chips.push(mas);
      }
      return App.ajuste('A las', null, h('div.chips-ed', chips));
    }

    /* Franja para revisar: desde, hasta y un interruptor */
    function renglonFranja(cfg) {
      var desde = App.campoHora({ valor: (cfg.franja && cfg.franja.desde) || '08:00', etiqueta: 'Desde', desactivado: !cfg.franja });
      var hasta = App.campoHora({ valor: (cfg.franja && cfg.franja.hasta) || '22:00', etiqueta: 'Hasta', desactivado: !cfg.franja });
      var prendida = !!cfg.franja;
      var poner = function () {
        guardar({ franja: prendida ? { desde: desde.value, hasta: hasta.value } : null },
          prendida ? 'Revisa solo entre las ' + App.hora(desde.value) + ' y las ' + App.hora(hasta.value) + '.' : 'Revisa a cualquier hora.');
      };
      desde.addEventListener('change', poner); hasta.addEventListener('change', poner);
      return App.ajuste('Revisar solo entre', prendida ? 'Lo de afuera lo ve en la primera vuelta del día' : 'A cualquier hora',
        h('div.aj-franja', desde, h('span.tenue', '–'), hasta, App.interruptor(prendida, function (si) { prendida = si; poner(); }, 'Revisar solo en un horario')));
    }

    /* Resumen de la mañana: a qué hora (o apagado) */
    function renglonResumen(cfg) {
      var prendido = !!cfg.resumen;
      var hora = App.campoHora({ valor: cfg.resumen || '08:30', etiqueta: 'Hora del resumen', desactivado: !prendido });
      var poner = function () {
        guardar({ resumen: prendido ? hora.value : null }, prendido ? 'Te deja el resumen de la mañana a las ' + App.hora(hora.value) + '.' : 'Ya no te deja el resumen de la mañana.');
      };
      hora.addEventListener('change', poner);
      var prox = datos.proximoResumen ? new Date(datos.proximoResumen * 1000) : null;
      var sub = prendido ? 'Tu día, qué te debés y por dónde empezar' + (prox ? ' · el próximo, ' + (prox.toDateString() === new Date().toDateString() ? 'hoy' : 'mañana') : '') : 'Apagado';
      return App.ajuste('Resumen de la mañana', sub,
        h('div.aj-franja', hora, App.interruptor(prendido, function (si) { prendido = si; poner(); }, 'Resumen de la mañana')));
    }

    /* De dónde aprende cómo escribís: tus mails enviados, tus mensajes de WhatsApp o los dos (para ninguno, se apaga «Tu
       forma de escribir»). Lo que ya aprendió queda en su ficha de la memoria. */
    function renglonEstiloDe(cfg) {
      var de = cfg.estiloDe || ['gmail', 'whatsapp'];
      var valor = de.length === 2 ? 'los-dos' : de[0];
      var LISTA = { gmail: ['gmail'], whatsapp: ['whatsapp'], 'los-dos': ['gmail', 'whatsapp'] };
      var TEXTO = { gmail: 'de tus mails enviados', whatsapp: 'de tus mensajes de WhatsApp', 'los-dos': 'de tus mails enviados y tus mensajes de WhatsApp' };
      return App.ajuste('Aprende a escribir como vos de', 'Lo que vos mandaste; lo que ya aprendió queda en su memoria',
        App.elegir({ forma: 'segmento', etiqueta: 'Aprende a escribir como vos de', valor: valor,
          opciones: [{ valor: 'gmail', titulo: 'Mails' }, { valor: 'whatsapp', titulo: 'WhatsApp' }, { valor: 'los-dos', titulo: 'Los dos' }],
          alCambiar: function (v) { guardar({ estiloDe: LISTA[v] }, 'Aprende a escribir como vos ' + TEXTO[v] + '.'); } }));
    }

    /* «Tus reglas»: lo que es urgente, de qué no avisarte y qué puede hacer sin preguntarte, en tus palabras */
    function filaReglas(cfg) {
      var n = (cfg.reglas || []).length;
      /* un renglón como los de arriba (App.ajuste, dentro de la misma caja), con «Ver»/«Agregar» que abre la hoja */
      return App.ajuste('Tus reglas', n ? n + (n === 1 ? ' regla' : ' reglas') + ': qué es urgente, de qué no avisarte, qué puede hacer sola' : 'Qué es urgente, de qué no avisarte, qué puede hacer sola',
        h('button.btn.chico', { type: 'button', 'aria-label': 'Tus reglas', onclick: function () { verReglas(); } }, n ? 'Ver' : 'Agregar'));
    }
    function verReglas() {
      var hj2 = App.empujar(hj, { titulo: 'Tus reglas', ancho: 560 });
      var pintarReglas = function () {
        var cfg = datos.config || {};
        var reglas = (cfg.reglas || []).slice();
        var guardarReglas = function (nuevas, texto) {
          return guardar({ reglas: nuevas }, texto).then(function () { if (hj2.cuerpo.isConnected) pintarReglas(); });
        };
        var grupos = TIPOS_REGLA.map(function (t) {
          var filas = reglas.map(function (r, i) { return { r: r, i: i }; }).filter(function (x) { return x.r.tipo === t.tipo; }).map(function (x) {
            return App.fila({ cmp: true, titulo: x.r.texto, principal: h('button.chip-x', { type: 'button', title: 'Sacar esta regla', onclick: function () {
              guardarReglas(reglas.filter(function (_r, j) { return j !== x.i; }), 'Regla quitada.');
            } }, '×') });
          });
          return filas.length ? A.lista(t.titulo, filas, t.ayuda) : App.seccion(t.titulo, h('div.ayuda', t.vacia));
        });
        var texto = h('input.campo', { type: 'text', maxlength: 300, 'aria-label': 'Nueva regla', placeholder: 'Por ejemplo: lo del colegio de Tomi siempre es urgente' });
        var tipo = 'urgente';
        var elegirTipo = App.elegir({ forma: 'segmento', etiqueta: 'Tipo de regla', valor: tipo,
          opciones: TIPOS_REGLA.map(function (t) { return { valor: t.tipo, titulo: t.corto }; }), alCambiar: function (v) { tipo = v; } });
        var agregar = function () {
          var v = texto.value.trim();
          if (!v) { texto.focus(); return; }
          guardarReglas(reglas.concat([{ tipo: tipo, texto: v }]), 'Regla agregada.');
        };
        texto.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); agregar(); } });
        var nueva = App.seccion('Agregar una regla', h('div.sec-regla-nueva', texto, h('div.sec-regla-fila', elegirTipo,
          h('button.btn.chico.primario', { type: 'button', onclick: agregar, disabled: reglas.length >= 30 }, 'Agregar'))));
        App.vaciar(hj2.cuerpo);
        App.add(hj2.cuerpo, A.bloques(grupos.concat([nueva, h('div.ayuda', 'Mandar, pagar y borrar siempre te lo pregunta, aunque haya una regla.')])));
      };
      pintarReglas();
      App.add(hj2.pie, App.boton.listo(hj2));
    }

    cargar();
  }

  /* ---------------- ficha del agente: un resumen ---------------- */
  function seccion(a) {
    var caja = h('div');
    api().get('/api/secretaria').then(function (r) {
      if (!r.config || r.config.agente !== a.id) return;
      var fuentes = r.config.fuentes.map(function (f) { return { whatsapp: 'WhatsApp', gmail: 'los mails', calendario: 'el calendario' }[f.id] || f.id; }).join(', ');
      caja.appendChild(App.seccion('Secretaría', App.caja(App.fila({ marca: 'bandeja', titulo: 'Atiende la secretaría', sub: 'Revisa ' + fuentes + ' y te deja reportes en la bandeja.', sub2: true,
        principal: h('button.btn.chico', { type: 'button', onclick: function () { App.Ajustes.abrir('secretaria'); } }, 'Configurar') }))));
    }).catch(function () {});
    return caja;
  }

  App.Secretaria = { pintar: pintar, seccion: seccion };
})();
