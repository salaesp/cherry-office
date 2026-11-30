/* Conocimiento compartido: buscar en lo que ya se sabe en la oficina, las preguntas frecuentes que salen de las
   consultas entre agentes (con su historial), lo que hay para revisar (contradicciones, respuestas vencidas,
   sugerencias para el «sabe de» y fragmentos marcados como desactualizados) y quién sabe de qué.
   Las cuatro vistas son un control partido arriba; cada lista es una caja con filas. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var TIPOS = { oficina: 'Memoria común', decision: 'Decisión', notas: 'Notas', acta: 'Acta', ficha: 'Documento', entregable: 'Entrega', pregunta: 'Pregunta frecuente', tema: 'Tema', diario: 'Diario' };
  var ICONOS = { oficina: 'edificio', decision: 'regla', notas: 'lapiz', acta: 'reunion', ficha: 'libro', entregable: 'bandeja', pregunta: 'charla', tema: 'libro', diario: 'calendario' };
  var VENCE = [['', 'No vence'], ['30', '30 días'], ['60', '60 días'], ['90', '90 días'], ['180', '6 meses'], ['365', '1 año']];
  var VISTAS = [['buscar', 'Buscar'], ['preguntas', 'Preguntas'], ['revisar', 'Sugerencias'], ['quien', 'Quién sabe']];
  var reloj = null;

  /* lo que cuenta como «Sugerencias»: el mismo criterio en la insignia lateral y en la pestaña */
  function contar(st) { return (st.pendientes || 0) + (st.vencidas || 0) + (st.sugerencias || 0) + (st.obsoletos || 0); }

  /* insignia de la barra lateral: cuántas cosas esperan a la persona */
  function vigilarEstado() {
    clearTimeout(reloj);
    api.get('/api/conocimiento/estado').then(function (st) {
      var b = App.dom && App.dom.navCon;
      var n = contar(st);
      if (b) {
        b.className = 'insignia' + (n ? ' aviso' : ' oculto');
        b.textContent = n ? n + (n === 1 ? ' sugerencia' : ' sugerencias') : '';
        b.title = n ? 'Para revisar en Conocimiento › Sugerencias' : '';
      }
      reloj = setTimeout(vigilarEstado, 30000);
    }).catch(function () { reloj = setTimeout(vigilarEstado, 60000); });
  }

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
  function pintarBuscar(cuerpo, estado) {
    var inp = h('input.campo', { type: 'search', value: estado.q || '', placeholder: '¿Qué querés saber? Ej.: precio del curso', 'data-foco': '1', 'aria-label': 'Buscar en lo que sabe la oficina' });
    var res = h('div.con-zona');
    App.add(cuerpo, buscador(inp), res);
    function buscar() {
      var q = inp.value.trim(); estado.q = q;
      if (!q) {
        App.vaciar(res).appendChild(App.vacio('buscar', 'Buscá en lo que sabe la oficina',
          'La memoria común, las decisiones, las notas de cada agente, las actas, las fichas de la biblioteca, las entregas y las respuestas entre colegas. Lo más nuevo aparece primero.'));
        return;
      }
      App.vaciar(res).appendChild(App.cargando('Buscando…'));
      api.get('/api/conocimiento/buscar', { q: q }).then(function (r) {
        if (inp.value.trim() !== q) return;
        App.vaciar(res);
        if (!r.resultados.length) { res.appendChild(App.vacio('buscar', 'No encontré nada escrito sobre eso', 'Probá con otra palabra.')); return; }
        res.appendChild(App.caja(r.resultados.map(function (x) {
          var abrir = x.tipo === 'pregunta' ? null : abridor(x.ruta);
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

  function pintarRevisar(cuerpo, alCambiar) {
    var cont = h('div.con-zona', App.cargando('Trayendo lo que hay para revisar…'));
    cuerpo.appendChild(cont);
    function refrescar() { alCambiar(); cargar(); vigilarEstado(); }
    function cargar() {
      Promise.all([
        api.get('/api/conocimiento/preguntas', { estado: 'pendiente' }),
        api.get('/api/conocimiento/preguntas', { vencidas: '1' }),
        api.get('/api/conocimiento/sugerencias'),
        api.get('/api/conocimiento/obsoletos')
      ]).then(function (rs) {
        var pend = rs[0].preguntas, venc = rs[1].preguntas, sug = rs[2].sugerencias, obs = rs[3].obsoletos;
        App.vaciar(cont);
        if (!pend.length && !venc.length && !sug.length && !obs.length) {
          cont.appendChild(App.vacio('ok', 'Todo al día', 'Acá aparecen las respuestas que no coinciden, las vencidas y lo que los agentes sugieren sumar o sacar de lo que saben.'));
          return;
        }
        /* dos respuestas distintas a lo mismo: las dos a la vista; la nueva es la principal y «Valen las dos» va en «⋯» */
        if (pend.length) {
          cont.appendChild(App.seccion('Respuestas que no coinciden', pend.map(function (p) {
            var c = p.contradice || {};
            function resolver(q) { api.post('/api/conocimiento/preguntas/' + p.id + '/resolver', { quedarse: q }).then(refrescar).catch(App.fallo); }
            return h('div.caja.con-bloque',
              h('div.con-bloque-tit', p.pregunta),
              h('div.difs',
                h('div', h('div.rot', 'Antes · ' + (c.agenteNombre || '')), c.respuesta || '(ya no está)'),
                h('div', h('div.rot', 'Ahora · ' + p.agenteNombre + ' · ' + App.fecha(p.creada)), p.respuesta)),
              App.acciones(null, [
                h('button.btn.chico', { type: 'button', onclick: function () { resolver('anterior'); } }, 'Vale la anterior'),
                h('button.btn.chico.primario', { type: 'button', onclick: function () { resolver('nueva'); } }, 'Vale la nueva')],
              { mas: [{ texto: 'Valen las dos', icono: 'ok', accion: function () { resolver('ambas'); } }] }));
          }), { cuenta: String(pend.length), ayuda: 'Dos agentes contestaron distinto a lo mismo. Elegí cuál vale.' }));
        }
        if (venc.length) {
          cont.appendChild(App.seccion('Respuestas vencidas', App.caja(venc.map(function (p) { return filaPregunta(p, refrescar, true); })), { cuenta: String(venc.length), ayuda: '¿Siguen valiendo?' }));
        }
        if (sug.length) {
          cont.appendChild(App.seccion('Sugerencias para «Sabe de»', App.caja(sug.map(function (s) {
            var agregar = s.tipo === 'agregar';
            function decidir(aceptar) {
              api.post('/api/conocimiento/sugerencias', { agente: s.agente, tema: s.tema, tipo: s.tipo, aceptar: aceptar }).then(function (r) {
                if (aceptar && r.oficina) App.actualizar(r.oficina);
                refrescar();
              }).catch(App.fallo);
            }
            return App.fila({
              marca: App.agente(s.agente) || 'bombilla',
              titulo: (agregar ? 'Sumar «' : 'Sacar «') + s.tema + '»',
              sub: agregar ? 'A lo que sabe ' + s.agenteNombre + ' · respondió ' + s.veces + ' preguntas sobre esto' : 'De lo que sabe ' + s.agenteNombre + ' · hace meses que nadie le pregunta por esto',
              principal: h('button.btn.chico', { type: 'button', onclick: function () { decidir(true); } }, agregar ? 'Sumar' : 'Sacar'),
              mas: [{ texto: 'Ahora no', icono: 'cerrar', accion: function () { decidir(false); } }]
            });
          })), { cuenta: String(sug.length) }));
        }
        if (obs.length) {
          cont.appendChild(App.seccion('Marcado como desactualizado', App.caja(obs.map(function (o) {
            var r = App.humano.ruta(o.ref), abrir = abridor(o.ref);
            return App.fila({ marca: 'alerta', titulo: o.titulo || r.corta, sub: (o.motivo ? 'Motivo: ' + o.motivo + ' · ' : '') + (o.por ? App.humano.quien(o.por) : 'Vos') + ' · ' + App.hace(o.ts),
              title: plano(o.fragmento),
              principal: h('button.btn.chico', { type: 'button', onclick: function () { api.del('/api/conocimiento/obsoleto?ref=' + encodeURIComponent(o.hash)).then(refrescar).catch(App.fallo); } }, 'Sigue valiendo'),
              mas: abrir ? [{ texto: 'Abrir', icono: 'abrir', accion: abrir }] : null, notaMas: plano(o.fragmento) });
          })), { cuenta: String(obs.length) }));
        }
      }).catch(function (e) { App.vaciar(cont).appendChild(error(e)); });
    }
    cargar();
  }

  function pintarQuien(cuerpo) {
    var inp = h('input.campo', { type: 'search', placeholder: '¿Quién sabe de…? Ej.: presupuesto de anuncios', 'data-foco': '1', 'aria-label': 'Quién sabe de' });
    var res = h('div.con-zona'), tabla = h('div.con-zona', App.cargando('Trayendo al equipo…'));
    App.add(cuerpo, buscador(inp), res, tabla);
    function perfil(id) { return function () { App.Agente.abrir(id, 'perfil'); }; }
    function buscar() {
      var t = inp.value.trim();
      if (!t) { App.vaciar(res); return; }
      api.get('/api/conocimiento/quien-sabe', { tema: t }).then(function (r) {
        if (inp.value.trim() !== t) return;
        App.vaciar(res);
        if (!r.expertos.length) { res.appendChild(App.avisoCaja('info', 'Nadie tiene ese tema marcado ni respondió sobre eso todavía.')); return; }
        res.appendChild(App.seccion('Saben de «' + t + '»', App.caja(r.expertos.map(function (e, i) {
          return App.fila({ marca: App.agente(e.id) || 'personas', titulo: e.nombre + ' · ' + e.rol, sub: e.motivos.join(' · ') + (e.ejemplo ? ' · por ejemplo: «' + e.ejemplo + '»' : ''),
            title: e.ejemplo ? 'Por ejemplo: «' + e.ejemplo + '»' : null, estado: i === 0 ? App.estado('listo', { texto: 'Mejor opción' }) : null,
            alTocar: App.agente(e.id) ? perfil(e.id) : null });
        }))));
      }).catch(App.fallo);
    }
    inp.addEventListener('input', App.debounce(buscar, 300));
    api.get('/api/conocimiento/preguntas').then(function (r) {
      var cuenta = {};
      (r.preguntas || []).forEach(function (p) { cuenta[p.agente] = (cuenta[p.agente] || 0) + 1; });
      App.vaciar(tabla);
      var ags = App.E.oficina.agentes || [];
      if (!ags.length) { tabla.appendChild(App.vacio('personas', 'Todavía no hay agentes')); return; }
      tabla.appendChild(App.seccion('Lo que sabe cada uno', [App.caja(ags.map(function (a) {
        var temas = a.sabeDe || [], n = cuenta[a.id] || 0;
        return App.fila({ marca: a, titulo: a.nombre + ' · ' + a.rol,
          sub: (temas.length ? temas.join(', ') : 'Sin temas marcados') + (n ? ' · ' + n + (n === 1 ? ' respuesta guardada' : ' respuestas guardadas') : ''),
          alTocar: perfil(a.id), etiqueta: 'Editar lo que sabe ' + a.nombre });
      })), h('div.ayuda', 'Tocá a alguien para editar lo que sabe («Sabe de») en su perfil, o aceptá las sugerencias en «Sugerencias».')]));
    }).catch(function (e) { App.vaciar(tabla).appendChild(error(e)); });
  }

  /* `busqueda` (opcional): texto con el que abre la vista Buscar (lo usa ⌘K). También se puede dejar en
     App.Conocimiento.busquedaPendiente antes de navegar a #/archivos/conocimiento. */
  function abrir(pestanaInicial, busqueda) {
    if (App.Agente && App.Agente.alCerrar) App.Agente.alCerrar();
    App.abrirDerecho('conocimiento');
    var der = App.dom.derecho;
    var pend = busqueda || (App.Conocimiento && App.Conocimiento.busquedaPendiente) || '';
    if (App.Conocimiento) App.Conocimiento.busquedaPendiente = '';
    var pestana = pestanaInicial || 'buscar';
    var estado = pend ? { q: pend } : {};
    var nRevisar = 0;
    function opciones() { return VISTAS.map(function (v) { return { valor: v[0], titulo: v[1] + (v[0] === 'revisar' && nRevisar ? ' (' + nRevisar + ')' : '') }; }); }
    var seg = App.elegir({ forma: 'segmento', etiqueta: 'Qué mirar', valor: pestana, opciones: opciones(), alCambiar: function (v) { pestana = v; pintar(); } });
    seg.classList.add('con-seg');
    var cuerpo = h('div.con-cuerpo');
    App.add(App.vaciar(der), App.cabPanel({ icono: 'bombilla', titulo: 'Conocimiento' }), h('div.der-cuerpo', h('div.cuerpo-panel', seg, cuerpo)));
    function contarRevisar() {
      api.get('/api/conocimiento/estado').then(function (st) {
        nRevisar = contar(st);
        var b = seg.querySelectorAll('.seg-op')[2];
        if (b) b.textContent = opciones()[2].titulo;
      }).catch(function () {});
    }
    function pintar() {
      App.vaciar(cuerpo);
      if (pestana === 'buscar') pintarBuscar(cuerpo, estado);
      else if (pestana === 'preguntas') pintarPreguntas(cuerpo, estado);
      else if (pestana === 'revisar') pintarRevisar(cuerpo, contarRevisar);
      else pintarQuien(cuerpo);
      contarRevisar();
      var f = cuerpo.querySelector('[data-foco]'); if (f && !App.tactil()) setTimeout(function () { f.focus(); }, 30);
    }
    pintar();
  }

  App.Conocimiento = { abrir: abrir, vigilarEstado: vigilarEstado, busquedaPendiente: '' };
})();
