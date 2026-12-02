/* Memoria (Archivos › Memoria): lo que la oficina sabe, para buscar y leer. Nada para aprobar acá: lo que espera una
   decisión (choques y propuesta del bibliotecario, documentos que contradicen, respuestas que no coinciden o vencidas,
   sugerencias para el «Sabe de») está en Bandeja › Para la memoria (para-la-memoria.js), y «Sabe de» en la ficha de cada agente.
   Arriba el buscador; sin nada escrito, lo que entró hace poco, los temas y las preguntas frecuentes (las que salen de las
   consultas entre agentes, con su historial). «⋯»: cómo se ordena (el bibliotecario), preguntarle y agregar una pregunta.
   Un tema, la lista entera de temas o de preguntas se abren en el mismo panel, con «‹ Memoria». */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var TIPOS = { oficina: 'Memoria común', decision: 'Decisión', notas: 'Notas', acta: 'Acta', ficha: 'Documento', entregable: 'Entrega', pregunta: 'Pregunta frecuente', tema: 'Tema', diario: 'Diario' };
  var ICONOS = { oficina: 'edificio', decision: 'regla', notas: 'lapiz', acta: 'reunion', ficha: 'libro', entregable: 'bandeja', pregunta: 'charla', tema: 'libro', diario: 'calendario' };
  var VENCE = [['', 'No vence'], ['30', '30 días'], ['60', '60 días'], ['90', '90 días'], ['180', '6 meses'], ['365', '1 año']];

  /* lo que espera una decisión se avisa en la Bandeja: acá ya no hay insignia (queda por compatibilidad) */
  function vigilarEstado() {}

  /* «…el [curso] cuesta…» -> texto con <mark> en lo que coincide */
  function fragmento(t) {
    var el = h('span.con-frag'), partes = String(t || '').replace(/\s+/g, ' ').split(/(\[[^\]]*\])/);
    partes.forEach(function (p) {
      if (/^\[[^\]]*\]$/.test(p)) el.appendChild(h('mark', p.slice(1, -1)));
      else if (p) el.appendChild(document.createTextNode(p));
    });
    return el;
  }
  function plano(t) { return String(t || '').replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim(); }
  function cuando(iso) { return App.hace(iso) || ''; }
  function error(e) { return App.avisoCaja('error', e.message || String(e)); }
  /* una ruta o referencia cruda → abrir el archivo (si apunta a un archivo de la oficina), o null */
  function abridor(ruta) {
    if (!ruta || !/\.[A-Za-z0-9]{1,6}$/.test(String(ruta).split('#')[0]) || !App.ChatRico) return null;
    return function () { App.ChatRico.abrirArchivo(String(ruta).split('#')[0]); };
  }
  /* buscador con lupa (como el de la Biblioteca y Entregas) */
  function buscador(inp) { return h('div.biblio-buscar', App.icono('buscar'), inp); }
  /* botón que abre un menú para elegir una opción de muchas (agentes, vencimiento): muestra la elegida */
  function selector(opciones, valor, etiqueta, alCambiar) {
    var b = h('button.chip.con-selector', { type: 'button', 'aria-haspopup': 'menu', 'aria-label': etiqueta });
    function pintar() {
      var o = opciones.filter(function (x) { return x.valor === valor; })[0] || opciones[0];
      App.add(App.vaciar(b), o.retrato ? App.retratoImg(o.retrato, 'retrato-mini', 48) : null, h('span', o.titulo), App.icono('abajo'));
    }
    b.addEventListener('click', function () {
      App.menu(b, [{ titulo: etiqueta }].concat(opciones.map(function (o) {
        return { texto: o.titulo, retrato: o.retrato, icono: !o.retrato && o.valor === valor ? 'ok' : null, nota: o.retrato && o.valor === valor ? '✓' : null,
          accion: function () { valor = o.valor; pintar(); if (alCambiar) alCambiar(valor); } };
      })));
    });
    b.valor = function () { return valor; };
    pintar();
    return b;
  }

  /* ---------------- formulario de una pregunta (alta o edición) ---------------- */
  function formPregunta(p, listo) {
    var nueva = !p;
    p = p || {};
    var hj = App.hoja({ titulo: nueva ? 'Agregar pregunta frecuente' : 'Editar pregunta frecuente', ancho: 520, clase: 'con-form' });
    var ags = App.E.oficina.agentes || [];
    var ag = nueva ? selector(ags.map(function (a) { return { valor: a.id, titulo: a.nombre, retrato: a }; }), p.agente || (ags[0] || {}).id, 'Quién responde')
      : h('div.con-quien', App.agente(p.agente) ? App.retratoImg(App.agente(p.agente), 'retrato-mini', 48) : null, h('span', p.agenteNombre || App.humano.quien(p.agente)));
    var preg = h('input.campo', { value: p.pregunta || '', maxlength: 4000, placeholder: 'Ej.: ¿Cuánto cuesta el curso Glow?', 'aria-label': 'Pregunta' });
    var resp = h('textarea.campo', { rows: 6, maxlength: 12000, 'aria-label': 'Respuesta' }); resp.value = p.respuesta || '';
    var tema = h('input.campo', { value: p.tema || '', maxlength: 60, placeholder: 'Ej.: precios del curso', 'aria-label': 'Tema' });
    var vence = selector(VENCE.map(function (v) { return { valor: v[0], titulo: v[1] }; }), String(p.venceDias || ''), 'Vence');
    var err = h('div');
    function etq(t, ayuda) { return ayuda ? h('div', h('div.ajuste-tit', t), h('div.ajuste-ayuda', ayuda)) : t; }
    App.add(hj.cuerpo,
      App.grupoForm([[etq('Quién responde', nueva ? 'A quién le preguntarían esto' : null), ag], ['Tema', tema],
        [etq('Vence', 'Para temas que cambian rápido (precios, fechas)'), vence]]),
      App.grupoForm([['Pregunta', preg], ['Respuesta', resp]], nueva ? null : 'Si cambiás la pregunta o la respuesta, la versión anterior queda en el historial.'),
      err);
    var guardar = h('button.btn.primario', { type: 'button', onclick: function () {
      var cuerpo = { pregunta: preg.value.trim(), respuesta: resp.value.trim(), tema: tema.value.trim(), venceDias: vence.valor() ? Number(vence.valor()) : null };
      App.vaciar(err);
      if (!cuerpo.pregunta || !cuerpo.respuesta) { err.appendChild(App.avisoCaja('error', 'Faltan la pregunta y la respuesta.')); return; }
      guardar.disabled = true;
      var pedido = nueva ? api.post('/api/conocimiento/preguntas', Object.assign({ agente: ag.valor() }, cuerpo)) : api.patch('/api/conocimiento/preguntas/' + p.id, cuerpo);
      pedido.then(function () { hj.cerrar(); App.guardado('Guardado.'); listo(); vigilarEstado(); })
        .catch(function (e) { err.appendChild(error(e)); guardar.disabled = false; });
    } }, 'Guardar');
    App.add(hj.pie, App.boton.cancelar(hj), App.boton.principal(guardar, { abajo: true }));
  }

  var EST_VERSION = { vigente: 'listo', reemplazada: 'reemplazada', borrada: 'fallo', pendiente: 'te_espera', descartada: 'descartada' };
  var PALABRA_VERSION = { vigente: 'Vigente', borrada: 'Borrada', pendiente: 'Pendiente' };
  function historial(p) {
    var hj = App.hoja({ titulo: 'Historial de la pregunta', ancho: 680, sinPie: true });
    var cont = h('div.con-historial', App.cargando('Trayendo el historial…'));
    hj.cuerpo.appendChild(cont);
    api.get('/api/conocimiento/preguntas/' + p.id + '/historial').then(function (r) {
      App.vaciar(cont);
      (r.versiones || []).forEach(function (v) {
        cont.appendChild(h('div.caja.con-bloque',
          h('div.con-bloque-cab', h('span.con-bloque-tit', v.pregunta), App.estado(EST_VERSION[v.estado] || v.estado, { texto: PALABRA_VERSION[v.estado] })),
          h('div.ayuda', (v.origen === 'manual' ? 'Editada a mano' : v.agenteNombre) + ' · ' + App.fecha(v.creada)),
          h('div.con-texto', v.respuesta)));
      });
    }).catch(function (e) { App.vaciar(cont).appendChild(error(e)); });
  }

  /* una pregunta frecuente: la fila (la respuesta en la bajada) y, al tocarla, la hoja con todo y sus acciones */
  function confirmarPregunta(p, refrescar) {
    return api.post('/api/conocimiento/preguntas/' + p.id + '/confirmar').then(function () { App.aviso('Confirmada.'); refrescar(); vigilarEstado(); }).catch(App.fallo);
  }
  function itemsPregunta(p, refrescar, hj) {
    return [
      p.versiones > 1 ? { texto: 'Historial', icono: 'reloj', nota: p.versiones + ' versiones', accion: function () { historial(p); } } : null,
      { texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () {
        App.confirmar('¿Borrar esta pregunta?', 'Deja de aparecer en las búsquedas de los agentes. Su historial queda guardado.', 'Borrar', true).then(function (si) {
          if (si) api.del('/api/conocimiento/preguntas/' + p.id).then(function () { if (hj) hj.cerrar(); refrescar(); vigilarEstado(); }).catch(App.fallo);
        });
      } }
    ].filter(Boolean);
  }
  function verPregunta(p, refrescar) {
    var hj = App.hoja({ titulo: 'Pregunta frecuente', ancho: 520 });
    var meta = [p.agenteNombre, p.deNombre ? 'le preguntó ' + p.deNombre : null, 'confirmada ' + cuando(p.confirmada)].filter(Boolean).join(' · ');
    App.add(hj.cuerpo, h('div.con-ver',
      h('div.con-ver-tit', p.pregunta),
      h('div.con-ver-sub', h('span', meta), p.vencida ? App.estado('vencida', { texto: 'Vencida' }) : null),
      h('div.lectura.con-texto', p.respuesta),
      p.tema ? h('div.chips-fila', h('span.chip.fijo', p.tema)) : null));
    App.add(hj.pie, App.acciones([App.boton.cancelar(hj, 'Cerrar')], [
      h('button.btn', { type: 'button', onclick: function () { hj.cerrar(); formPregunta(p, refrescar); } }, App.icono('lapiz'), 'Editar'),
      App.boton.principal(h('button.btn.primario', { type: 'button', onclick: function () { confirmarPregunta(p, refrescar).then(function () { hj.cerrar(); }); } }, 'Sigue valiendo'))],
    { mas: itemsPregunta(p, refrescar, hj) }));
  }
  function filaPregunta(p, refrescar, conBoton) {
    return App.fila({ marca: App.agente(p.agente) || 'charla', titulo: p.pregunta, sub: p.agenteNombre + ' · ' + plano(p.respuesta), title: p.respuesta,
      estado: !conBoton && p.vencida ? App.estado('vencida', { texto: 'Vencida' }) : null,
      principal: conBoton ? h('button.btn.chico', { type: 'button', onclick: function () { confirmarPregunta(p, refrescar); } }, 'Sigue valiendo') : null,
      mas: conBoton ? [{ texto: 'Ver y editar', icono: 'lapiz', accion: function () { verPregunta(p, refrescar); } }].concat(itemsPregunta(p, refrescar)) : null,
      alTocar: function () { verPregunta(p, refrescar); } });
  }

  /* ---------------- las vistas ---------------- */
  function pintarBuscar(cuerpo, estado, inicio, abrirTema) {
    var inp = h('input.campo', { type: 'search', value: estado.q || '', placeholder: '¿Qué querés saber? Ej.: precio del curso', 'aria-label': 'Buscar en lo que sabe la oficina' });
    var res = h('div.con-zona');
    App.add(cuerpo, buscador(inp), res);
    function buscar() {
      var q = inp.value.trim(); estado.q = q;
      if (!q) { inicio(App.vaciar(res)); return; }
      App.vaciar(res).appendChild(App.cargando('Buscando…'));
      api.get('/api/conocimiento/buscar', { q: q }).then(function (r) {
        if (inp.value.trim() !== q) return;
        App.vaciar(res);
        if (!r.resultados.length) { res.appendChild(App.vacio('buscar', 'No encontré nada escrito sobre eso', 'Probá con otra palabra.')); return; }
        res.appendChild(App.caja(r.resultados.map(function (x) {
          /* un tema se abre como en la lista (en el panel, partido en resumen y aportes); lo demás, el archivo */
          var slugTema = x.tipo === 'tema' && /^conocimiento\/temas\/([^/#]+)\.md/.exec(x.ruta || '');
          var abrir = x.tipo === 'pregunta' ? null : slugTema && abrirTema ? function () { abrirTema(slugTema[1], String(x.titulo || '').split(' · ')[0]); } : abridor(x.ruta);
          var mas = [abrir ? { texto: 'Abrir', icono: 'abrir', accion: abrir } : null,
            x.obsoleto ? { texto: 'Quitar la marca de desactualizado', icono: 'ok', accion: function () { api.del('/api/conocimiento/obsoleto?ref=' + encodeURIComponent(x.ref)).then(buscar).catch(App.fallo); } }
              : { texto: 'Está desactualizado', icono: 'alerta', accion: function () {
                App.preguntar('Marcar como desactualizado', 'Por qué ya no vale').then(function (motivo) {
                  if (motivo === null) return;
                  api.post('/api/conocimiento/obsoleto', { ref: x.ref, motivo: motivo }).then(function () { App.aviso('Marcado como desactualizado.'); buscar(); }).catch(App.fallo);
                });
              } }];
          var nota = [TIPOS[x.tipo] || x.tipo, x.autorNombre, x.fecha, x.historico ? 'histórico' : null].filter(Boolean).join(' · ')
            + (x.obsoleto ? ' · desactualizado' + (x.obsoleto.motivo ? ': ' + x.obsoleto.motivo : '') + ' (marcado por ' + x.obsoleto.por + ', ' + x.obsoleto.fecha + ')' : '');
          return App.fila({ marca: ICONOS[x.tipo] || 'libro', titulo: x.titulo || App.humano.ruta(x.ruta).corta, sub: fragmento(x.fragmento), sub2: true, title: plano(x.fragmento),
            estado: x.obsoleto ? App.estado('desactualizado', { texto: 'Desactualizado', title: x.obsoleto.motivo || '' }) : x.vencida ? App.estado('vencida', { texto: 'Vencida' }) : null,
            mas: mas.filter(Boolean), notaMas: nota, alTocar: abrir, clase: x.obsoleto ? 'con-obsoleto' : null });
        })));
      }).catch(function (e) { App.vaciar(res).appendChild(error(e)); });
    }
    var demorado = App.debounce(buscar, 350);
    inp.addEventListener('input', demorado);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') buscar(); });
    buscar();
  }

  function pintarPreguntas(cuerpo, estado) {
    var ags = App.E.oficina.agentes || [];
    var filtro = h('input.campo', { type: 'search', value: estado.filtro || '', placeholder: 'Filtrar por palabra', 'aria-label': 'Filtrar las preguntas' });
    var ag = selector([{ valor: '', titulo: 'De todos' }].concat(ags.map(function (a) { return { valor: a.id, titulo: a.nombre, retrato: a }; })), estado.agente || '', 'Quién responde', function () { cargar(); });
    var lista = h('div.con-zona');
    App.add(cuerpo, buscador(filtro), h('div.biblio-filtros', ag, h('button.btn.chico', { type: 'button', onclick: function () { formPregunta(null, cargar); } }, App.icono('mas'), 'Agregar')), lista);
    function cargar() {
      estado.agente = ag.valor(); estado.filtro = filtro.value.trim();
      App.vaciar(lista).appendChild(App.cargando('Trayendo las preguntas…'));
      api.get('/api/conocimiento/preguntas', { agente: estado.agente, q: estado.filtro }).then(function (r) {
        App.vaciar(lista);
        if (!r.preguntas.length) {
          lista.appendChild(estado.agente || estado.filtro ? App.vacio('charla', 'No hay preguntas con ese filtro', 'Probá con otra palabra o con otro agente.')
            : App.vacio('charla', 'Todavía no hay preguntas frecuentes', 'Se arman solas cuando un agente le consulta algo a un colega, y también las podés agregar a mano.',
              [h('button.btn', { type: 'button', onclick: function () { formPregunta(null, cargar); } }, App.icono('mas'), 'Agregar una')]));
          return;
        }
        lista.appendChild(App.caja(r.preguntas.map(function (p) { return filaPregunta(p, cargar); })));
      }).catch(function (e) { App.vaciar(lista).appendChild(error(e)); });
    }
    filtro.addEventListener('input', App.debounce(cargar, 300));
    cargar();
  }

  /* ---------------- la pantalla ---------------- */
  /* `busqueda` (opcional): texto con el que abre el buscador (lo usa ⌘K). También se puede dejar en
     App.Conocimiento.busquedaPendiente antes de navegar a #/archivos/memoria. */
  function abrir(busqueda) {
    if (App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    App.abrirDerecho('conocimiento');
    var der = App.dom.derecho;
    var pend = (typeof busqueda === 'string' && busqueda) || (App.Conocimiento && App.Conocimiento.busquedaPendiente) || '';
    if (App.Conocimiento) App.Conocimiento.busquedaPendiente = '';
    var estado = pend ? { q: pend } : {};
    var raiz = h('div.hoja-panel.con'), enDetalle = false;
    function vivo() { return App.modoDerecho() === 'conocimiento' && der.contains(raiz); }
    function pantalla(cab, cuerpo, pie) {
      App.add(App.vaciar(raiz), cab, h('div.der-cuerpo', h('div.cuerpo-panel', cuerpo)), pie ? h('div.der-pie', pie) : null);
      if (raiz.parentNode !== der) App.add(App.vaciar(der), raiz);
      raiz.querySelector('.der-cuerpo').scrollTop = 0;
    }
    /* algo abierto en el panel (un tema, todos los temas, todas las preguntas), con «‹ Memoria» */
    function detalle(op) {
      if (!vivo()) return;
      if (!enDetalle) App.subvista(volver);
      enDetalle = true;
      pantalla(App.cabPanel({ icono: op.icono || 'libro', titulo: op.titulo, sub: op.sub, estado: op.estado, mas: op.mas,
        volver: { texto: 'Memoria', accion: function () { App.salirSubvista(volver); } } }), op.cuerpo, op.pie);
    }
    function volver() { enDetalle = false; pintarInicio(); }

    function hoja(titulo, llenar) {
      var hj = App.hoja({ titulo: titulo, ancho: 640 });
      llenar(hj.cuerpo);
      App.add(hj.pie, App.acciones([], [App.boton.listo(hj)]));
    }
    function pintarInicio() {
      var cuerpo = h('div.con-cuerpo');
      pantalla(App.cabPanel({ icono: 'bombilla', titulo: 'Memoria', mas: [
        { texto: 'Cómo se ordena', icono: 'chispa', nota: 'el bibliotecario', accion: function () { hoja('Cómo se ordena la memoria', function (c) { App.Memoria.ajustes(c); }); } },
        { texto: 'Preguntale al bibliotecario', icono: 'charla', accion: function () { hoja('Preguntale al bibliotecario', function (c) { App.add(c, App.Memoria.preguntale()); }); } },
        { texto: 'Agregar una pregunta frecuente', icono: 'mas', accion: function () { formPregunta(null, function () { if (!enDetalle) pintarInicio(); }); } }] }), cuerpo);
      pintarBuscar(cuerpo, estado, inicio, function (slug, titulo) {
        api.get('/api/memoria/temas/' + encodeURIComponent(slug)).then(function (r) { App.Memoria.abrirTema(r.tema, detalle); })
          .catch(function () { App.ChatRico.abrirArchivo('conocimiento/temas/' + slug + '.md'); });
      });
      var f = cuerpo.querySelector('input'); if (f && !App.tactil()) setTimeout(function () { f.focus(); }, 30);
    }

    /* sin nada escrito: lo que entró hace poco, los temas y las preguntas frecuentes */
    function inicio(cont) {
      cont.appendChild(App.cargando('Trayendo la memoria…'));
      Promise.all([
        api.get('/api/memoria/recientes').then(function (r) { return r.recientes || []; }).catch(function () { return []; }),
        api.get('/api/memoria/temas').then(function (r) { return r.temas || []; }).catch(function () { return []; }),
        api.get('/api/conocimiento/preguntas').then(function (r) { return r.preguntas || []; }).catch(function () { return []; })
      ]).then(function (rs) {
        if (!vivo() || enDetalle) return;
        var rec = rs[0], temas = rs[1], pregs = rs[2];
        App.vaciar(cont);
        if (!rec.length && !temas.length && !pregs.length) {
          cont.appendChild(App.vacio('bombilla', 'Todavía no hay nada en la memoria',
            'Se llena con lo que aprobás en la Bandeja › Para la memoria (de las charlas, la secretaría, WhatsApp y los Claude de afuera), con lo que anotan los agentes y con las respuestas entre colegas.'));
          return;
        }
        var porSlug = {}; temas.forEach(function (t) { porSlug[t.slug] = t; });
        if (rec.length) {
          cont.appendChild(App.seccion('Entró hace poco', App.caja(rec.slice(0, 5).map(function (x) {
            var t = porSlug[x.slug];
            return App.fila({ marca: App.agente(String(x.autor).toLowerCase()) || 'chispa', titulo: x.hecho, title: x.hecho,
              sub: [x.titulo, x.autor ? 'de ' + x.autor.replace(/\s*\(de afuera\)\s*$/i, '') : null, diaLindo(x.fecha)].filter(Boolean).join(' · '),
              alTocar: t ? function () { App.Memoria.abrirTema(t, detalle); } : null });
          }))));
        }
        var cinco = temas.slice().sort(function (a, b) { return String(b.ultimo || '').localeCompare(String(a.ultimo || '')); });
        cont.appendChild(App.seccion('Temas', temas.length ? App.caja(cinco.slice(0, 5).map(function (t) { return App.Memoria.filaTema(t, detalle); }))
          : App.vacio('libro', 'Todavía no hay temas', 'Aparecen cuando entra algo a la memoria o cuando el bibliotecario la ordena.'),
          { cuenta: temas.length ? String(temas.length) : '', accion: temas.length > 5 ? h('button.enlace', { type: 'button', onclick: todosLosTemas }, 'Ver todos') : null }));
        cont.appendChild(App.seccion('Preguntas frecuentes', pregs.length ? App.caja(pregs.slice(0, 5).map(function (p) { return filaPregunta(p, pintarInicio); }))
          : App.vacio('charla', 'Todavía no hay preguntas frecuentes', 'Se arman solas cuando un agente le consulta algo a un colega.'),
          { cuenta: pregs.length ? String(pregs.length) : '', accion: pregs.length ? h('button.enlace', { type: 'button', onclick: todasLasPreguntas }, pregs.length > 5 ? 'Ver todas' : 'Filtrar') : null }));
      });
    }
    function todosLosTemas() {
      var cuerpo = h('div.con-zona', App.cargando('Trayendo los temas…'));
      detalle({ titulo: 'Temas', icono: 'libro', cuerpo: cuerpo });
      api.get('/api/memoria/temas').then(function (r) {
        App.vaciar(cuerpo).appendChild(App.caja((r.temas || []).map(function (t) { return App.Memoria.filaTema(t, detalle); })));
      }).catch(function (e) { App.vaciar(cuerpo).appendChild(error(e)); });
    }
    function todasLasPreguntas() {
      var cuerpo = h('div.con-cuerpo');
      detalle({ titulo: 'Preguntas frecuentes', icono: 'charla', cuerpo: cuerpo });
      pintarPreguntas(cuerpo, {});
    }
    function diaLindo(f) {
      var d = new Date(f + 'T12:00:00');
      return isNaN(d) ? f : d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
    }
    pintarInicio();
  }

  App.Conocimiento = { abrir: abrir, vigilarEstado: vigilarEstado, busquedaPendiente: '', verPregunta: verPregunta, formPregunta: formPregunta, filaPregunta: filaPregunta };
})();
