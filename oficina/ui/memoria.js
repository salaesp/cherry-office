/* Piezas de la memoria de la oficina (docs/plan-memoria.md), para la pantalla Memoria (conocimiento.js) y para
   Bandeja › Para la memoria (para-la-memoria.js): los temas (fila y tema abierto), el bibliotecario («Cómo se ordena»),
   su propuesta de la primera vez y los choques que decide la persona, y «Preguntale al bibliotecario».
   Un tema se abre en el panel con `detalle(op)` ({titulo, sub, icono, estado, cuerpo, pie}); sin él, se abre el archivo. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var TOPE_POR_DEFECTO = 6000, TOPE_OFICINA = 1500, TOPE_NOTAS = 1000;
  var FRECUENCIAS = [
    { valor: 'diaria', titulo: 'Diaria', sub: 'Todos los días' },
    { valor: 'semanal', titulo: 'Semanal', sub: 'Una vez por semana' },
    { valor: 'manual', titulo: 'Cuando lo pida', sub: 'Solo cuando lo pida' }];
  var BIBLIOTECARIO = { id: 'bibliotecario', avatar: { semilla: 'bibliotecario', pxPelo: 'rodete', colorPelo: '#9a9a9a', pxArriba: 'traje', colorTorso: '#5b4a3a' } };
  var reloj = null;
  var recientes = [];                 // las últimas 5 preguntas: solo en la pantalla, no en el backend
  var elec = {};                      // qué cambios de la propuesta van (sobrevive a abrir uno y volver)

  function nf(n) { return Number(n || 0).toLocaleString('es-AR'); }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function diaCorto(s) { var p = String(s || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] : ''; }
  /* lo que la persona tiene para hacer: choques por decidir y la propuesta sin revisar (insignia del menú) */
  function contar(st) { return st ? (st.choques || 0) + (st.propuesta ? 1 : 0) : 0; }

  function abrirArchivo(ruta) {
    if (App.ChatRico && ruta) App.ChatRico.abrirArchivo(String(ruta).split('#')[0]);
  }

  /* ---- el bibliotecario: qué está haciendo (insignia) y cuándo ordenó por última vez (bajada) ---- */
  function estadoDe(st) {
    var u = st.ultima;
    if (st.corriendo) return App.estado('trabajando', { texto: 'Ordenando' });
    if (st.propuesta) return App.estado('te_espera', { title: 'Te preparó una propuesta para revisar' });
    if (u && u.estado === 'error') return App.estado('fallo', { title: u.error || 'No pudo ordenar la memoria' });
    if (st.choques) return App.estado('te_espera', { title: 'Hay ' + plural(st.choques, 'cosa', 'cosas') + ' para que decidas' });
    return App.estado('listo', { texto: 'Todo al día' });
  }
  function ultimaVez(st) {
    var u = st.ultima;
    if (!u) return 'Todavía no ordenó nada';
    if (u.estado === 'error') return 'Última vez ' + App.hace(u.fin) + ' · no pudo';
    var n = u.resultado && u.resultado.temas ? u.resultado.temas.length : 0;
    return 'Última vez ' + App.hace(u.fin) + ' · ' + (n ? 'ordenó ' + plural(n, 'tema', 'temas') : 'no había nada para ordenar');
  }
  /* la última limpieza: cuándo y qué pasó */
  function ultimaLimpieza(li) {
    if (!li) return 'Todavía no limpió nada';
    var cuando = li.fin ? App.hace(li.fin) : App.hace(li.inicio);
    if (li.estado === 'propuesta') return plural(li.cuantos || 0, 'renglón', 'renglones') + ' para revisar · ' + cuando;
    if (li.estado === 'error') return 'Última vez ' + cuando + ' · no pudo';
    if (li.estado === 'descartada') return 'Última vez ' + cuando + ' · no sacaste nada';
    var q = li.resultado ? li.resultado.quitados || 0 : 0;
    return 'Última vez ' + cuando + ' · ' + (q ? 'sacó ' + plural(q, 'renglón', 'renglones') : 'no había nada para sacar');
  }
  /* cuánto se lee siempre: la etiqueta (con el número) y la barra (su ancho es un dato: va inline) */
  function uso(st) {
    var t = st.tokens || {}, tope = st.topeTokens > 0 ? st.topeTokens : TOPE_POR_DEFECTO;
    var pasa = (t.total || 0) > tope;
    var detalle = 'oficina.md ' + nf(t.oficina) + ' · índice ' + nf(t.indice) + ' · decisiones ' + nf(t.decisiones) + ' · notas más largas ' + nf(t.notasMax);
    var etq = h('div', { title: detalle }, h('div.ajuste-tit', 'Lo que se lee siempre'), h('div.ajuste-ayuda', '≈ ' + nf(t.total) + ' de ' + nf(tope) + ' tokens'));
    var barra = h('div.memoria-barra' + (pasa ? '.pasa' : ''), { role: 'progressbar', 'aria-label': 'Lo que se lee siempre', 'aria-valuenow': String(t.total || 0), 'aria-valuemax': String(tope) },
      h('i', { style: { width: Math.min(100, Math.round(100 * (t.total || 0) / tope)) + '%' } }));
    var avisos = [];
    if ((t.oficina || 0) > TOPE_OFICINA) avisos.push('oficina.md pasa su tope (' + nf(TOPE_OFICINA) + ' tokens): conviene achicarla a mano.');
    if ((t.notasMax || 0) > TOPE_NOTAS) avisos.push('Las notas de algún agente pasan su tope (' + nf(TOPE_NOTAS) + ' tokens).');
    return { etq: etq, barra: barra, avisos: avisos };
  }

  /* ---- un tema abierto: el archivo partido como lo escribe el backend (memoria-estructura.ts: parsearTema) ----
     `# título` (va en la cabecera), `> resumen`, comentarios `<!-- … -->`, el cuerpo, `## Sin decidir` y
     `## Aportes sin consolidar` (renglones `- AAAA-MM-DD · Autor: hecho`). */
  function partesTema(texto) {
    var ls = String(texto || '').replace(/\r\n?/g, '\n').split('\n'), i = 0;
    var t = { resumen: '', cuerpo: [], sinDecidir: [], pendientes: [] }, zona = 'cuerpo';
    while (i < ls.length && !ls[i].trim()) i++;
    if (i < ls.length && /^#\s+/.test(ls[i])) i++;
    if (i < ls.length && /^> /.test(ls[i])) t.resumen = ls[i++].slice(2).trim();
    for (; i < ls.length; i++) {
      var l = ls[i];
      if (/^<!--.*-->\s*$/.test(l.trim())) continue;
      if (l.trim() === '## Sin decidir') { zona = 'sin'; continue; }
      if (l.trim() === '## Aportes sin consolidar') { zona = 'pend'; continue; }
      if (zona === 'cuerpo') t.cuerpo.push(l);
      else if (/^- /.test(l)) (zona === 'sin' ? t.sinDecidir : t.pendientes).push(l.slice(2).trim());
    }
    t.cuerpo = t.cuerpo.join('\n').trim();
    return t;
  }
  /* quién anotó: un agente de la oficina (con su cara) o alguien de afuera (un Claude conectado, la persona) */
  function quienAnoto(autor) {
    var k = String(autor || '').trim().toLowerCase();
    return App.agente(k) || (/de afuera/i.test(autor) ? 'enlace' : 'personas');
  }
  function diaLindo(f) {
    var d = new Date(f + 'T12:00:00');
    return isNaN(d) ? f : d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
  }
  /* un aporte: quién y cuándo arriba (como una fila) y el hecho entero abajo, para leer */
  function aporte(linea) {
    var m = /^(\d{4}-\d{2}-\d{2}) · ([^:]*): ([\s\S]*)$/.exec(linea);
    var autor = m ? m[2].trim() : '', hecho = m ? m[3] : linea;
    return h('div.memoria-aporte',
      m ? App.fila({ cmp: true, marca: quienAnoto(autor), titulo: autor.replace(/\s*\(de afuera\)\s*$/i, '') || 'Sin firma',
        sub: diaLindo(m[1]) + (/de afuera/i.test(autor) ? ' · desde afuera de la oficina' : '') }) : null,
      App.htmlSeguro(h('div.md-doc.lectura.memoria-aporte-txt'), App.markdown(hecho)));
  }
  function pintarTema(t) {
    var partes = [];
    if (t.resumen) partes.push(App.seccion('Resumen', h('p.lectura.biblio-resumen', t.resumen)));
    if (t.cuerpo) partes.push(App.seccion('Lo que se sabe', App.htmlSeguro(h('div.md-doc.lectura.memoria-tema-doc'), App.markdown(t.cuerpo))));
    if (t.sinDecidir.length) partes.push(App.seccion('Sin decidir', App.caja(t.sinDecidir.map(aporte)), { cuenta: String(t.sinDecidir.length) }));
    if (t.pendientes.length) {
      partes.push(App.seccion('Aportes sin ordenar', App.caja(t.pendientes.map(aporte)), { cuenta: String(t.pendientes.length),
        ayuda: 'El bibliotecario los suma al tema la próxima vez que ordene la memoria.' }));
    }
    if (!partes.length) partes.push(App.vacio('libro', 'Este tema todavía está vacío'));
    return partes;
  }

  /* ---- la propuesta de la primera vez (va en Bandeja › Para la memoria) ----
     `listo()` se llama después de aplicar o descartar; `ver(op)` abre un cambio para leerlo ({titulo, sub, icono, cuerpo}). */
  function propuesta(cont, p, listo, abrirCambio) {
    function refrescar() { if (listo) listo(); }
    function detalle(d) { if (abrirCambio) abrirCambio(d); }
    var zonaProp = cont;
    /* un interruptor por cambio para elegir qué se aplica; cada uno se abre para leerlo */
    function marcado(k, etq) {
      if (elec[k] === undefined) elec[k] = true;
      return App.interruptor(elec[k], function (si) { elec[k] = si; }, etq);
    }
    function difs(a, b, ta, tb) { return h('div.difs', h('div', h('div.rot', ta || 'Hoy'), a || '—'), h('div', h('div.rot', tb || 'Queda'), b || '—')); }
    function ver(titulo, cuerpo) { return function () { detalle({ titulo: titulo, sub: 'Propuesta del bibliotecario', icono: 'chispa', cuerpo: cuerpo }); }; }
    var secciones = [];
    if (p.temas.length) {
      secciones.push(App.seccion('Temas', App.caja(p.temas.map(function (t) {
        return App.fila({ marca: 'libro', titulo: t.titulo, sub: (t.nuevo ? 'Nuevo' : 'Se actualiza') + (t.resumen ? ' · ' + t.resumen : '') + (t.fusionar && t.fusionar.length ? ' · absorbe ' + t.fusionar.join(', ') : ''),
          principal: marcado('t:' + t.slug, 'Aplicar «' + t.titulo + '»'),
          alTocar: ver(t.titulo, [t.resumen ? h('p.ayuda', t.resumen) : null, h('div.texto-largo', t.cuerpo)]) });
      })), { cuenta: String(p.temas.length) }));
    }
    if (p.noVigentes.length) {
      secciones.push(App.seccion('Decisiones que dejarían de estar vigentes', App.caja(p.noVigentes.map(function (d) {
        return App.fila({ marca: 'regla', titulo: d.linea, sub: (d.motivo ? d.motivo + ' · ' : '') + 'sigue en el histórico del mes', principal: marcado('n:' + d.n, 'Aplicar') });
      })), { cuenta: String(p.noVigentes.length) }));
    }
    if (p.agentes.length) {
      secciones.push(App.seccion('Notas de cada agente', App.caja(p.agentes.map(function (a) {
        var resto = a.historial && a.historial.length ? 'Lo demás pasa al historial (' + plural(a.historial.length, 'línea', 'líneas') + '): se puede buscar.' : 'Lo que no quede se guarda en el historial.';
        return App.fila({ marca: App.agente(a.id) || 'personas', titulo: a.nombre, sub: resto, principal: marcado('a:' + a.id, 'Aplicar las notas de ' + a.nombre),
          alTocar: ver('Notas de ' + a.nombre, [difs(a.antes, a.estado), h('p.ayuda', resto)]) });
      })), { cuenta: String(p.agentes.length) }));
    }
    if (p.oficina) {
      var saca = p.oficina.aTemas && p.oficina.aTemas.length ? 'Lo que saca pasa a los temas: ' + p.oficina.aTemas.join(', ') + '. La versión de hoy queda en el respaldo.' : null;
      secciones.push(App.seccion('Memoria común', App.caja(App.fila({ marca: 'edificio', titulo: 'oficina.md', sub: saca || 'Cómo queda la memoria común',
        principal: marcado('o', 'Aplicar la memoria común'),
        alTocar: ver('Memoria común (oficina.md)', [difs(p.oficina.antes, p.oficina.texto), saca ? h('p.ayuda', saca) : null]) }))));
    }
    if (!secciones.length) secciones.push(App.vacio('ok', 'No encontró nada para cambiar'));
    function lista(xs, pre, k) { return xs.map(function (x) { return String(x[k]); }).filter(function (v) { return elec[pre + v] !== false; }); }
    App.add(zonaProp,
      App.avisoCaja('aviso', [h('b', 'Primera vez: el bibliotecario propone cómo ordenar la memoria. Nada cambia sin tu OK.'), p.resumen ? h('div', p.resumen) : null,
        p.choques && p.choques.length ? h('div', 'Además hay ' + plural(p.choques.length, 'cosa', 'cosas') + ' que no pudo decidir: te las muestra al aplicar, para que elijas vos.') : null]),
      secciones,
      App.acciones(null, [
        h('button.btn', { type: 'button', onclick: function () {
          api.post('/api/memoria/propuesta', { aplicar: false }).then(function () { elec = {}; App.aviso('Propuesta descartada. No se cambió nada.'); refrescar(); }).catch(App.fallo);
        } }, 'Descartar'),
        h('button.btn.primario', { type: 'button', onclick: function () {
          api.post('/api/memoria/propuesta', {
            aplicar: true, temas: lista(p.temas, 't:', 'slug'), noVigentes: lista(p.noVigentes, 'n:', 'n').map(Number), agentes: lista(p.agentes, 'a:', 'id'),
            oficina: !!p.oficina && elec.o !== false,
          }).then(function (r) {
            elec = {};
            var res = r.consolidacion.resultado || {}, salt = (res.salteados || []).length;
            App.aviso('Listo: se aplicó lo marcado.' + (salt ? ' ' + plural(salt, 'cosa se salteó', 'cosas se saltearon') + ' porque cambiaron mientras tanto.' : ''));
            refrescar();
          }).catch(App.fallo);
        } }, 'Aplicar lo marcado')]));
  }


  /* ---- la limpieza: lo que el bibliotecario sacaría, agrupado por tema, con un interruptor por renglón (va en
     Bandeja › Para la memoria). `listo(msg)` se llama después de sacar o descartar. ---- */
  function limpieza(cont, li, listo) {
    var elec = {};
    li.quitar.forEach(function (q) { elec[q.n] = true; });
    var temas = [], por = {};
    li.quitar.forEach(function (q) { if (!por[q.slug]) { por[q.slug] = { titulo: q.titulo, xs: [] }; temas.push(q.slug); } por[q.slug].xs.push(q); });
    var boton = h('button.btn.primario', { type: 'button' });
    function contar() {
      var n = li.quitar.filter(function (q) { return elec[q.n]; }).length;
      boton.textContent = n ? 'Sacar ' + (n === 1 ? 'uno' : 'los ' + n) : 'No sacar nada';
    }
    boton.onclick = function () {
      var elegidos = li.quitar.filter(function (q) { return elec[q.n]; }).map(function (q) { return q.n; });
      api.post('/api/memoria/limpieza', { aplicar: elegidos.length > 0, quitar: elegidos }).then(function (r) {
        var res = (r.limpieza && r.limpieza.resultado) || {}, salt = (res.salteados || []).length;
        if (listo) listo(elegidos.length ? 'Listo: ' + (res.quitados === 1 ? 'salió un renglón' : 'salieron ' + (res.quitados || 0) + ' renglones') + ' de la memoria.' + (salt ? ' ' + plural(salt, 'no se sacó porque', 'no se sacaron porque') + ' cambió mientras tanto.' : '') : 'No se sacó nada.');
      }).catch(App.fallo);
    };
    contar();
    var parcial = li.totalTemas && li.temas < li.totalTemas ? 'Revisó ' + li.temas + ' de ' + li.totalTemas + ' temas: los demás, la próxima vez que limpies.' : null;
    App.add(cont,
      h('p.afuera-intro', 'El bibliotecario revisó la memoria y esto le parece que sobra. Apagá lo que quieras conservar. Lo que salga queda guardado aparte, no se pierde.'),
      li.resumen ? h('p.ayuda', li.resumen) : null, parcial ? h('p.ayuda', parcial) : null,
      temas.map(function (slug) {
        var g = por[slug];
        /* como un aporte del tema: arriba por qué sobra (con el interruptor), abajo el renglón entero para leerlo */
        return App.seccion(g.titulo, App.caja(g.xs.map(function (q) {
          var txt = q.linea.replace(/^[-*]\s+/, '');
          return h('div.memoria-aporte',
            App.fila({ cmp: true, marca: 'papelera', titulo: q.motivo || 'Sobra', sub: q.zona === 'aporte' ? 'Aporte sin ordenar' : null,
              principal: App.interruptor(true, function (si) { elec[q.n] = si; contar(); }, 'Sacar: ' + txt) }),
            App.htmlSeguro(h('div.md-doc.lectura.memoria-aporte-txt'), App.markdown(txt)));
        })), { cuenta: String(g.xs.length) });
      }),
      App.acciones(null, [
        h('button.btn', { type: 'button', onclick: function () {
          api.post('/api/memoria/limpieza', { aplicar: false }).then(function () { if (listo) listo('No se sacó nada.'); }).catch(App.fallo);
        } }, 'Descartar todo'),
        boton]));
  }

  /* ---- un choque: dos cosas que se contradicen; la persona elige (va en Bandeja › Para la memoria) ---- */
  function choque(c, listo) {
    function refrescar() { if (listo) listo(); }
    var comoDecision = false;
    var campo = h('textarea.campo', { rows: 2, placeholder: 'Escribí cómo tiene que quedar', maxlength: 600, 'aria-label': 'Cómo tiene que quedar' });
    var cajaTexto = h('div.memoria-escribir.oculto', campo,
      App.acciones(null, [h('button.btn.chico.primario', { type: 'button', onclick: function () {
        if (!campo.value.trim()) { App.aviso('Escribí cómo tiene que quedar.', true); return; }
        resolver({ eleccion: 'texto', texto: campo.value.trim() });
      } }, 'Guardar')]));
    function resolver(cuerpo) {
      if (c.tema !== '') cuerpo.comoDecision = comoDecision;
      api.post('/api/memoria/choques/' + encodeURIComponent(c.id), cuerpo).then(function () { App.aviso('Listo, queda registrado.'); refrescar(); }).catch(App.fallo);
    }
    return h('div.caja.memoria-choque',
      h('div.memoria-choque-tit', c.temaTitulo),
      h('div.difs', h('div', h('div.rot', 'Hoy dice'), c.actual), h('div', h('div.rot', 'Nuevo'), c.nuevo)),
      c.fuentes && c.fuentes.length ? h('div.ayuda', 'Sale de: ' + c.fuentes.join(', ')) : null,
      c.tema !== '' ? h('div.memoria-choque-op', h('span', 'Registrarlo como decisión'), App.interruptor(false, function (si) { comoDecision = si; }, 'Registrarlo como decisión')) : null,
      cajaTexto,
      App.acciones([h('button.btn.chico.fantasma', { type: 'button', onclick: function () { cajaTexto.classList.toggle('oculto'); if (!cajaTexto.classList.contains('oculto')) campo.focus(); } }, 'Escribirlo yo')], [
        h('button.btn.chico', { type: 'button', onclick: function () { resolver({ eleccion: 'actual' }); } }, 'Queda lo de hoy'),
        h('button.btn.chico.primario', { type: 'button', onclick: function () { resolver({ eleccion: 'nuevo' }); } }, 'Vale lo nuevo')]));
  }

  /* ---- el bibliotecario: su estado, «Ordenar ahora» y cada cuánto ordena (Memoria › ⋯ › Cómo se ordena) ---- */
  function ajustes(cont) {
    var zonaCab = h('div.memoria-zona'), raiz = h('div.memoria', zonaCab);
    App.add(App.vaciar(cont), raiz);
    zonaCab.appendChild(App.cargando('Mirando la memoria…'));
    function refrescar() {
      if (!document.body.contains(raiz)) return;
      api.get('/api/memoria').then(function (st) {
        if (App.Oficina && App.Oficina.bibliotecario) App.Oficina.bibliotecario(st);
        pintarCab(st);
        /* si estaba revisando con esta pantalla abierta y terminó con algo para sacar, la lista se abre acá mismo */
        var hayLista = !!(st.limpieza && st.limpieza.estado === 'propuesta');
        if (limpiandoAntes && !st.limpiando && hayLista) verLimpieza();
        limpiandoAntes = !!st.limpiando;
        clearTimeout(reloj);
        if (st.corriendo || st.limpiando) reloj = setTimeout(refrescar, 3000);
      }).catch(function (e) { App.add(App.vaciar(zonaCab), App.avisoCaja('error', e.message)); });
    }
    /* el bibliotecario: su fila con el estado, «Consolidar ahora» y los ajustes en una caja agrupada */
    function pintarCab(st) {
      var cons = h('button.btn.chico', { type: 'button', disabled: st.corriendo || st.propuesta || st.version < 2, onclick: function () {
        api.post('/api/memoria/consolidar').then(function () { App.aviso('El bibliotecario se puso a ordenar la memoria.'); refrescar(); }).catch(App.fallo);
      } }, App.icono('chispa'), 'Consolidar ahora');
      var cada = App.elegir({ forma: 'segmento', opciones: FRECUENCIAS, valor: st.consolidar, etiqueta: 'Cada cuánto ordena', alCambiar: function (v) {
        api.put('/api/memoria/config', { consolidar: v }).then(function () {
          App.guardado('Va a ordenar ' + FRECUENCIAS.filter(function (f) { return f.valor === v; })[0].sub.toLowerCase() + '.');
        }).catch(function (e) { App.fallo(e); refrescar(); });
      } });
      var porTope = App.interruptor(st.topeTokens > 0, function (si) {
        api.put('/api/memoria/config', { topeTokens: si ? (st.topeTokens > 0 ? st.topeTokens : TOPE_POR_DEFECTO) : 0 }).then(refrescar).catch(function (e) { App.fallo(e); refrescar(); });
      }, 'Ordenar también cuando la memoria pase el tope');
      var u = uso(st), error = st.ultima && st.ultima.estado === 'error' && !st.corriendo && !st.propuesta;
      var li = st.limpieza, esperaLi = li && li.estado === 'propuesta';
      var limpiar = esperaLi
        ? h('button.btn.chico.primario', { type: 'button', onclick: verLimpieza }, 'Revisar')
        : h('button.btn.chico', { type: 'button', disabled: st.limpiando || st.version < 2, onclick: function () {
          api.post('/api/memoria/limpiar').then(function () { App.aviso('El bibliotecario se puso a revisar qué sobra en la memoria. Cuando termine, te muestra la lista acá.'); refrescar(); }).catch(App.fallo);
        } }, App.icono('papelera'), 'Limpiar la memoria');
      App.add(App.vaciar(zonaCab),
        App.seccion('El bibliotecario', App.caja(App.fila({ marca: BIBLIOTECARIO, titulo: st.propuesta ? 'Te preparó una propuesta: está en la Bandeja'
          : st.choques ? 'Hay ' + plural(st.choques, 'cosa', 'cosas') + ' para que decidas en la Bandeja' : st.corriendo ? 'Está ordenando la memoria' : 'Ordena la memoria de la oficina',
        sub: ultimaVez(st), estado: estadoDe(st) })), { accion: cons }),
        error ? App.avisoCaja('error', 'Algo salió mal la última vez: ' + (st.ultima.error || 'no pude ordenar la memoria.')) : null,
        App.grupoForm([
          ['Cada cuánto ordena', cada],
          [h('div', h('div.ajuste-tit', 'Ordenar también cuando pase el tope'), h('div.ajuste-ayuda', 'Si lo que se lee siempre pasa el límite de tokens')), porTope],
          [u.etq, u.barra]]),
        u.avisos.map(function (a) { return App.avisoCaja('aviso', a); }),
        App.seccion('Limpieza', App.caja(App.fila({ marca: 'papelera',
          titulo: st.limpiando ? 'Está revisando qué sobra' : esperaLi ? 'Te preparó qué sacar' : 'Sacar lo que no sirve',
          sub: st.limpiando ? 'Lee todos los temas' : ultimaLimpieza(li),
          estado: st.limpiando ? App.estado('trabajando', { texto: 'Revisando' }) : null, alTocar: esperaLi ? verLimpieza : null })),
          { accion: limpiar, ayuda: 'Revisa todos los temas y propone sacar lo que no le sirve a nadie: hechos de una vez, cómo está armada la oficina, datos de una consulta. Nada se saca sin tu OK, y lo que sale queda guardado aparte.' }),
        li && li.estado === 'error' && !st.limpiando ? App.avisoCaja('error', 'La última limpieza no pudo terminar: ' + (li.error || 'algo salió mal.')) : null);
    }

    /* la lista de qué sacar, en una hoja encima (la misma que en Bandeja › Para la memoria) */
    var limpiandoAntes = false, abierta = false;
    function verLimpieza() {
      if (abierta) return;
      api.get('/api/memoria/limpieza').then(function (r) {
        if (!r.limpieza || abierta) return;
        abierta = true;
        var hc = App.hoja({ titulo: 'Qué sacaría de la memoria', ancho: 640, alCerrar: function () { abierta = false; } });
        limpieza(hc.cuerpo, r.limpieza, function (msg) {
          hc.cerrar();
          if (msg) App.aviso(msg);
          if (App.Parte && App.Parte.recargar) App.Parte.recargar();
          refrescar();
        });
      }).catch(App.fallo);
    }

    refrescar();
  }

  /* ---- los temas ---- */
  function metaTema(t) {
    return plural(t.aportes, 'aporte', 'aportes') + (t.sinConsolidar ? ' · ' + t.sinConsolidar + ' sin ordenar' : '') + (t.consolidado ? ' · ordenado el ' + diaCorto(t.consolidado) : t.sinConsolidar ? '' : ' · sin ordenar');
  }
  /* una fila de tema; `detalle(op)` abre el tema en el panel (sin él, el archivo) */
  function filaTema(t, detalle) {
    var meta = metaTema(t);
    return App.fila({ marca: 'libro', titulo: t.titulo, sub: t.resumen || meta, title: meta, alTocar: function () { abrirTema(t, detalle); } });
  }
  function abrirTema(t, detalle) {
    var meta = metaTema(t), op = { detalle: detalle };
    var ruta = 'conocimiento/temas/' + t.slug + '.md';
    if (!op.detalle) { abrirArchivo(ruta); return; }
    var cuerpo = h('div.memoria-tema', App.cargando('Abriendo el tema…'));
    detalle({ titulo: t.titulo, sub: meta, icono: 'libro',
      estado: t.choques ? App.estado('te_espera', { texto: plural(t.choques, 'para decidir', 'para decidir') }) : null,
      cuerpo: cuerpo,
      pie: App.acciones(null, [h('button.btn', { type: 'button', onclick: function () { abrirArchivo(ruta); } }, App.icono('abrir'), 'Abrir el archivo')]) });
    api.get('/api/memoria/temas/' + encodeURIComponent(t.slug)).then(function (r) {
      App.add(App.vaciar(cuerpo), pintarTema(partesTema(r.texto)));
    }).catch(function (e) { App.vaciar(cuerpo).appendChild(App.avisoCaja('error', e.message)); });
  }


  /* ---- «Preguntale al bibliotecario»: solo lectura, con citas ---- */
  function preguntale() {
    var campo = h('input.campo', { placeholder: 'Preguntale al bibliotecario', maxlength: 1000, 'aria-label': 'Preguntale al bibliotecario' });
    var salida = h('div.memoria-respuestas');
    var enviar = h('button.btn.primario', { type: 'button', onclick: preguntar }, App.icono('enviar'), 'Preguntar');
    var ocupado = false;
    function citada(r) {
      var nodos = [];
      String(r.respuesta).split(/(\[\d+\])/).forEach(function (parte) {
        var m = /^\[(\d+)\]$/.exec(parte);
        var c = m && (r.citas || []).filter(function (x) { return x.n === Number(m[1]); })[0];
        nodos.push(c ? h('button.memoria-cita', { type: 'button', title: c.titulo + ' · ' + c.ruta, onclick: function () { abrirArchivo(c.ruta); } }, '[' + c.n + ']') : parte);
      });
      return nodos;
    }
    function pintarRespuestas() {
      App.vaciar(salida);
      recientes.forEach(function (r) {
        salida.appendChild(h('div.memoria-resp',
          h('div.memoria-preg', r.pregunta),
          h('div.lectura.memoria-resp-txt', citada(r)),
          r.citas && r.citas.length ? App.caja(r.citas.map(function (c) {
            return App.fila({ cmp: true, marca: 'libro', titulo: '[' + c.n + '] ' + c.titulo, sub: c.fecha || null, title: c.ruta, alTocar: function () { abrirArchivo(c.ruta); } });
          })) : null));
      });
    }
    function preguntar() {
      var q = campo.value.trim();
      if (!q || ocupado) return;
      ocupado = true;
      enviar.disabled = true;
      salida.insertBefore(App.cargando('Buscando en la memoria…'), salida.firstChild);
      api.post('/api/memoria/preguntar', { pregunta: q }).then(function (r) {
        recientes.unshift({ pregunta: q, respuesta: r.respuesta, citas: r.citas || [] });
        recientes = recientes.slice(0, 5);
        campo.value = '';
      }).catch(App.fallo).then(function () { ocupado = false; enviar.disabled = false; pintarRespuestas(); });
    }
    campo.addEventListener('keydown', function (e) { if (e.key === 'Enter') preguntar(); });
    pintarRespuestas();
    return App.seccion('Preguntale al bibliotecario', [
      h('div.memoria-pregunta-fila', campo, enviar),
      h('div.ayuda', 'Contesta con lo que está escrito en la oficina. No anota ni cambia nada.'),
      salida]);
  }


  App.Memoria = { contar: contar, propuesta: propuesta, limpieza: limpieza, choque: choque, ajustes: ajustes, filaTema: filaTema, abrirTema: abrirTema, preguntale: preguntale };
})();
