/* Skills propias de cada agente (backend/src/skills-propias.ts): instrucciones que el agente lee cuando le piden algo
   parecido, guardadas en la carpeta de la oficina. Acá: la sección de la ficha (Permisos), el editor, las propuestas que
   hace el agente (proponer_skill: llegan como aviso «te necesita» y como tarjeta en la charla, tarjetas.js) y «Convertir en
   skill» desde el menú «⋯» de una charla. */
App.SkillsPropias = (function () {
  'use strict';
  var h = App.h, api = App.api;
  var leyendo = {};   // sesión -> true mientras se lee esa charla

  /* las secciones abiertas en la ficha vuelven a pedir la lista cuando algo cambia desde otro lado (aviso, charla) */
  var oyentes = [];
  function refrescarFicha(id) { oyentes.slice().forEach(function (f) { f(id); }); }

  function url(id, resto) { return '/api/agentes/' + encodeURIComponent(id) + '/' + (resto || 'skills'); }
  function slug(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
  }

  /* Sección «Skills propias» de la ficha. Se pinta sola y se repinta después de cada cambio. */
  function seccion(a) {
    var zona = h('div');
    function pintar(r) {
      App.vaciar(zona);
      var skills = r.skills || [], propuestas = r.propuestas || [];
      var filas = [];
      propuestas.forEach(function (p) {
        filas.push(App.fila({
          marca: 'chispa', tono: 'info', clase: 'skill-propuesta',
          titulo: (p.cambio ? 'Propone mejorar «' : 'Propone «') + p.nombre + '»',
          sub: p.motivo || p.descripcion,
          principal: h('button.btn.chico.primario', { onclick: function () { editor(a, p, { propuesta: p, actual: actualDe(r, p), alGuardar: pintar }); } }, 'Revisar'),
          mas: [{ texto: 'Descartar', icono: 'cerrar', peligro: true, accion: function () { descartar(a, p).then(function (r2) { if (r2) pintar(r2); }); } }],
          alTocar: function () { editor(a, p, { propuesta: p, actual: actualDe(r, p), alGuardar: pintar }); },
        }));
      });
      /* tocar la fila la abre para editarla; borrarla, en «⋯» */
      skills.forEach(function (s) {
        filas.push(App.fila({
          marca: 'libro', titulo: s.nombre, sub: s.descripcion,
          mas: [{ texto: 'Editar', icono: 'lapiz', accion: function () { editor(a, s, { existente: true, alGuardar: pintar }); } }, '-',
            { texto: 'Borrar', icono: 'papelera', peligro: true, accion: function () { borrar(a, s).then(function (r2) { if (r2) pintar(r2); }); } }],
          alTocar: function () { editor(a, s, { existente: true, alGuardar: pintar }); },
        }));
      });
      var nuevaB = h('button.btn.chico', { onclick: function () { editor(a, null, { alGuardar: pintar }); } }, App.icono('mas'), 'Nueva skill');
      App.add(zona, App.seccion('Skills propias',
        filas.length ? App.caja(filas) : App.vacio('libro', 'Todavía no tiene skills propias', 'Lo que ' + a.nombre + ' aprenda a hacer y valga la pena repetir aparece acá.'),
        { cuenta: skills.length ? String(skills.length) : null, accion: nuevaB,
          ayuda: 'Lo que ' + a.nombre + ' lee cuando le piden algo parecido. También salen de una charla con «Convertir en skill», en el menú «⋯» de la charla.' }));
    }
    function oyente(id) {
      if (!zona.isConnected) { oyentes.splice(oyentes.indexOf(oyente), 1); return; }
      if (id === a.id) api.get(url(a.id)).then(pintar).catch(function () {});
    }
    oyentes.push(oyente);
    zona.appendChild(App.seccion('Skills propias', App.cargando('Trayendo sus skills…')));
    api.get(url(a.id)).then(pintar).catch(function (e) { App.vaciar(zona).appendChild(App.seccion('Skills propias', App.avisoCaja('error', e.message))); });
    return zona;
  }

  function borrar(a, s) {
    return App.confirmar('Borrar «' + s.nombre + '»', a.nombre + ' deja de tener esta skill. No se puede deshacer.', 'Borrar', true).then(function (ok) {
      if (!ok) return null;
      return api.del(url(a.id, 'skills/' + encodeURIComponent(s.nombre))).then(function (r) { App.aviso('Skill borrada.'); return r; }).catch(function (e) { App.fallo(e); return null; });
    });
  }
  function descartar(a, p) {
    return api.del(url(a.id, 'propuestas-skill/' + encodeURIComponent(p.id))).then(function (r) { App.aviso('Propuesta descartada.'); return r; }).catch(function (e) { App.fallo(e); return null; });
  }

  /* La skill que una propuesta de cambio reescribe (del listado de la ficha). */
  function actualDe(r, p) {
    return p && p.cambio ? ((r && r.skills) || []).filter(function (x) { return x.nombre === p.nombre; })[0] || null : null;
  }

  /* ---------- Comparar la skill de hoy con la propuesta ----------
     Como un PR pero para leer sin saber de código: en rojo lo que sale, en verde lo que entra, y lo que queda igual
     plegado. Una línea retocada se muestra como «antes / ahora» con las palabras que cambian marcadas. */

  /* Diferencia mínima (LCS) entre dos listas: [{t:'=',a,b} | {t:'-',a} | {t:'+',b}] */
  function diferencia(A, B) {
    var ini = 0, finA = A.length, finB = B.length;
    while (ini < finA && ini < finB && A[ini] === B[ini]) ini++;
    while (finA > ini && finB > ini && A[finA - 1] === B[finB - 1]) { finA--; finB--; }
    var n = finA - ini, m = finB - ini, i, j, ops = [];
    for (i = 0; i < ini; i++) ops.push({ t: '=', a: A[i], b: B[i] });
    var L = new Array(n + 1);
    for (i = 0; i <= n; i++) L[i] = new Uint32Array(m + 1);
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--)
      L[i][j] = A[ini + i] === B[ini + j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    i = 0; j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[ini + i] === B[ini + j]) { ops.push({ t: '=', a: A[ini + i], b: B[ini + j] }); i++; j++; }
      else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { ops.push({ t: '+', b: B[ini + j] }); j++; }
      else { ops.push({ t: '-', a: A[ini + i] }); i++; }
    }
    for (i = finA; i < A.length; i++) ops.push({ t: '=', a: A[i], b: B[i - finA + finB] });
    return ops;
  }
  function lineas(t) { t = String(t || '').replace(/\r\n?/g, '\n').replace(/\s+$/, ''); return t ? t.split('\n') : []; }
  function palabras(t) { return String(t || '').split(/(\s+)/).filter(function (x) { return x !== ''; }); }

  /* Las dos versiones de una línea retocada, con las palabras que salen y entran marcadas; null si casi no se parecen */
  function retoque(antes, ahora) {
    var ops = diferencia(palabras(antes), palabras(ahora)), igual = 0, total = 0;
    ops.forEach(function (o) { var x = o.t === '+' ? o.b : o.a; if (/\S/.test(x)) { total++; if (o.t === '=') igual++; } });
    if (!total || igual / total < 0.4) return null;
    // cada lado como tramos {txt, marca}; un espacio entre dos palabras marcadas se marca también, así una frase
    // cambiada se ve de corrido y no como palabras sueltas
    var izq = [], der = [];
    ops.forEach(function (o) {
      if (o.t !== '+') izq.push({ txt: o.a, marca: o.t === '-' });
      if (o.t !== '-') der.push({ txt: o.b, marca: o.t === '+' });
    });
    function lado(ts, etiqueta) {
      ts.forEach(function (t, i) { if (!t.marca && !/\S/.test(t.txt) && ts[i - 1] && ts[i - 1].marca && ts[i + 1] && ts[i + 1].marca) t.unir = true; });
      var el = h('span.dif-txt'), marca = null;
      ts.forEach(function (t) {
        if (t.marca || t.unir) { if (!marca) { marca = h(etiqueta); el.appendChild(marca); } marca.appendChild(document.createTextNode(t.txt)); }
        else { marca = null; el.appendChild(document.createTextNode(t.txt)); }
      });
      return el;
    }
    return [lado(izq, 'del'), lado(der, 'ins')];
  }

  function fila(tipo, contenido) {
    return h('div.dif-fila.' + tipo, h('span.dif-marca', { 'aria-label': tipo === 'sale' ? 'sale' : tipo === 'entra' ? 'entra' : '' }, tipo === 'sale' ? '−' : tipo === 'entra' ? '+' : ''),
      typeof contenido === 'string' ? h('span.dif-txt', contenido || ' ') : contenido);
  }

  /* Bloque de diferencias de un texto. Devuelve {el, entran, salen, cambian} (sin contar renglones vacíos). */
  function bloqueDif(antes, ahora) {
    var ops = diferencia(lineas(antes), lineas(ahora));
    var cuenta = { entran: 0, salen: 0, cambian: 0 }, el = h('div.dif');
    var lleno = function (x) { return /\S/.test(x); };
    var i = 0, filas = [];
    while (i < ops.length) {
      if (ops[i].t === '=') { filas.push({ igual: ops[i].a }); i++; continue; }
      var sal = [], ent = [];
      while (i < ops.length && ops[i].t !== '=') { if (ops[i].t === '-') sal.push(ops[i].a); else ent.push(ops[i].b); i++; }
      var k = 0, par;
      for (; k < Math.min(sal.length, ent.length); k++) {
        if (lleno(sal[k]) && lleno(ent[k]) && (par = retoque(sal[k], ent[k]))) {
          cuenta.cambian++;
          filas.push({ el: fila('sale', par[0]) }, { el: fila('entra', par[1]) });
        } else break;
      }
      sal.slice(k).forEach(function (x) { if (lleno(x)) cuenta.salen++; filas.push({ el: fila('sale', x) }); });
      ent.slice(k).forEach(function (x) { if (lleno(x)) cuenta.entran++; filas.push({ el: fila('entra', x) }); });
    }
    // lo que queda igual: se ve una línea alrededor de cada cambio y el resto se pliega
    var cerca = filas.map(function (f, n) { return !f.el && !!((filas[n - 1] && filas[n - 1].el) || (filas[n + 1] && filas[n + 1].el)); });
    var n = 0;
    while (n < filas.length) {
      if (filas[n].el) { el.appendChild(filas[n].el); n++; continue; }
      if (cerca[n]) { el.appendChild(fila('igual', filas[n].igual)); n++; continue; }
      var desde = n;
      while (n < filas.length && !filas[n].el && !cerca[n]) n++;
      var tramo = filas.slice(desde, n).map(function (f) { return fila('igual', f.igual); });
      if (tramo.length === 1) { el.appendChild(tramo[0]); continue; }
      (function (tramo) {
        var b = h('button.dif-plegado', { type: 'button' }, tramo.length + ' líneas iguales · ver');
        b.addEventListener('click', function () { tramo.forEach(function (f) { el.insertBefore(f, b); }); b.remove(); });
        el.appendChild(b);
      })(tramo);
    }
    cuenta.el = el;
    return cuenta;
  }

  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }

  /* Toda la comparación: resumen arriba, después «Cuándo usarla» (si cambió) e «Instrucciones». */
  function comparacion(antes, ahora) {
    var descCambia = String(antes.descripcion || '').trim() !== String(ahora.descripcion || '').trim();
    var ins = bloqueDif(antes.contenido, ahora.contenido);
    var partes = [];
    if (descCambia) partes.push('cambia cuándo usarla');
    if (ins.entran) partes.push('agrega ' + plural(ins.entran, 'línea', 'líneas'));
    if (ins.salen) partes.push('saca ' + plural(ins.salen, 'línea', 'líneas'));
    if (ins.cambian) partes.push('retoca ' + plural(ins.cambian, 'línea', 'líneas'));
    if (!partes.length) return h('div.dif-resumen', 'No cambia nada: queda igual a la que ya tiene.');
    var texto = partes.join(', ');
    var desc = null;
    if (descCambia) {
      var par = retoque(antes.descripcion, ahora.descripcion);
      desc = h('div.dif-seccion', h('div.etiqueta-campo', 'Cuándo usarla'),
        h('div.dif', par ? [fila('sale', par[0]), fila('entra', par[1])] : [fila('sale', antes.descripcion || ''), fila('entra', ahora.descripcion || '')]));
    }
    return [
      h('div.dif-resumen', h('b', texto.charAt(0).toUpperCase() + texto.slice(1) + '.'),
        h('span.dif-leyenda', h('span.dif-chip.sale', '− sale'), h('span.dif-chip.entra', '+ entra'))),
      desc,
      ins.entran || ins.salen || ins.cambian ? h('div.dif-seccion', h('div.etiqueta-campo', 'Instrucciones'), ins.el)
        : h('div.dif-seccion', h('div.etiqueta-campo', 'Instrucciones'), h('div.ayuda', 'Quedan iguales.'))
    ];
  }

  /* Editor de una skill. `s`: {nombre, descripcion, contenido} o null (nueva).
     op: {existente?: true (se edita, el nombre queda), propuesta?: la propuesta que se revisa, deCharla?: true, alGuardar?(listado)} */
  function editor(a, s, op) {
    op = op || {};
    s = s || { nombre: '', descripcion: '', contenido: '' };
    var titulo = op.existente ? 'Skill «' + s.nombre + '»' : op.propuesta ? 'Propuesta de ' + a.nombre : 'Nueva skill de ' + a.nombre;
    var hj = App.hoja({ titulo: titulo, ancho: 680, clave: 'skill-propia' });
    var nombre = h('input.campo', { value: s.nombre, maxlength: 64, placeholder: 'por-ejemplo-resumen-de-mails', spellcheck: 'false', disabled: !!op.existente, autofocus: !op.existente });
    nombre.addEventListener('blur', function () { if (!op.existente) nombre.value = slug(nombre.value); });
    var desc = h('textarea.campo', { rows: 2, maxlength: 1024, placeholder: 'Usala cuando te pidan…' });
    desc.value = s.descripcion || '';
    var cont = h('textarea.campo.skill-contenido', { rows: 16, maxlength: 40000, spellcheck: 'true', placeholder: '# Cómo hacerlo\n\n1. …\n2. …' });
    cont.value = s.contenido || '';
    var err = h('div.error-txt');
    var p = op.propuesta;
    // una propuesta que mejora una skill que ya tiene: primero se ve qué entra y qué sale; «Texto completo» la edita
    var actual = p && p.cambio ? op.actual : null;
    var campos = h('div', App.grupoForm([
      ['Nombre', nombre, { ancho: true, ayuda: op.existente ? null : 'En minúsculas, con guiones. No se puede cambiar después.' }],
      ['Cuándo usarla', desc, { ancho: true, ayuda: a.nombre + ' ve esta frase en una lista y por ella decide si la abre: decí qué hace y cuándo.' }],
      ['Instrucciones', cont, { ancho: true, ayuda: 'Lo que tiene que saber o hacer, en markdown. Escribilas para alguien que no vio la charla.' }]]));
    var cambios = actual ? h('div.skill-cambios') : null;
    function pintarCambios() { App.vaciar(cambios); App.add(cambios, comparacion(actual, { descripcion: desc.value, contenido: cont.value })); }
    var vista = actual ? App.elegir({ forma: 'segmento', etiqueta: 'Cómo verla', valor: 'cambios',
      opciones: [{ valor: 'cambios', titulo: 'Qué cambia' }, { valor: 'todo', titulo: 'Texto completo' }],
      alCambiar: function (v) { if (v === 'cambios') pintarCambios(); cambios.hidden = v !== 'cambios'; campos.hidden = v === 'cambios'; } }) : null;
    if (actual) { pintarCambios(); campos.hidden = true; }
    App.add(hj.cuerpo,
      p ? App.avisoCaja('info', [h('b', a.nombre + (p.cambio ? ' propone mejorar una skill que ya tiene.' : ' propone guardar esta skill.')), p.motivo ? h('div', p.motivo) : null,
        h('div', actual ? 'Mirá qué entra y qué sale. Si querés corregir algo, tocá «Texto completo»: recién al aceptarla la va a tener.'
          : 'Revisala y corregila si hace falta: recién al guardarla la va a tener.')], { icono: 'chispa' }) : null,
      op.deCharla ? App.avisoCaja('info', 'Borrador armado con la charla. Revisalo: recién al guardarlo ' + a.nombre + ' lo va a tener.', { icono: 'chispa' }) : null,
      vista ? h('div.skill-vista', vista) : null,
      cambios, campos, err);
    /* una propuesta se decide como una tarjeta: «Descartar» sin relleno y «Aceptar» a la derecha; si no, «Guardar» */
    var guardar = h('button.btn.primario', { onclick: enviar }, p ? (p.cambio ? 'Aceptar el cambio' : 'Aceptar') : 'Guardar');
    App.add(hj.pie, App.acciones([App.boton.cancelar(hj)], [
      p ? h('button.btn.fantasma', { onclick: function () { descartar(a, p).then(function (r) { if (r) { hj.cerrar(); if (op.alGuardar) op.alGuardar(r); } }); } }, 'Descartar') : null,
      App.boton.principal(guardar, { abajo: true })].filter(Boolean)));

    function enviar() {
      err.textContent = '';
      var cuerpo = { nombre: slug(nombre.value), descripcion: desc.value, contenido: cont.value };
      if (!op.existente && !cuerpo.nombre) { err.textContent = 'Poné un nombre.'; return; }
      guardar.disabled = true;
      var pedido;
      if (op.existente) pedido = api.put(url(a.id, 'skills/' + encodeURIComponent(s.nombre)), cuerpo);
      else { if (p) cuerpo.propuesta = p.id; pedido = api.post(url(a.id), cuerpo); }
      pedido.then(function (r) {
        hj.cerrar();
        App.aviso(op.existente ? 'Skill guardada.' : a.nombre + ' ya tiene la skill «' + cuerpo.nombre + '». La usa desde el próximo mensaje.');
        if (op.alGuardar) op.alGuardar(r);
        refrescarFicha(a.id);
      }).catch(function (e) { err.textContent = e.message; guardar.disabled = false; });
    }
    return hj;
  }

  /* Desde un aviso o la tarjeta de la charla: abre la propuesta para revisarla. `alDecidir`: al aceptarla o descartarla */
  function revisar(agenteId, pid, alDecidir) {
    var a = App.agente(agenteId);
    if (!a) return;
    api.get(url(a.id)).then(function (r) {
      var p = (r.propuestas || []).filter(function (x) { return x.id === pid; })[0];
      if (!p) { App.aviso('Esa propuesta ya no está.'); if (alDecidir) alDecidir(); return; }
      editor(a, p, { propuesta: p, actual: actualDe(r, p), alGuardar: function () { refrescarFicha(a.id); if (alDecidir) alDecidir(); } });
    }).catch(App.fallo);
  }

  /* «Aceptar» desde la tarjeta de la charla: la guarda tal como la propuso, sin abrir el editor */
  function aceptar(agenteId, pid) {
    var a = App.agente(agenteId);
    if (!a) return Promise.resolve();
    return api.get(url(a.id)).then(function (r) {
      var p = (r.propuestas || []).filter(function (x) { return x.id === pid; })[0];
      if (!p) { App.aviso('Esa propuesta ya no está.'); return; }
      return api.post(url(a.id), { nombre: p.nombre, descripcion: p.descripcion, contenido: p.contenido, propuesta: p.id }).then(function () {
        App.aviso(a.nombre + (p.cambio ? ' ya tiene la skill «' + p.nombre + '» mejorada.' : ' ya tiene la skill «' + p.nombre + '».') + ' La usa desde el próximo mensaje.');
        refrescarFicha(a.id);
      });
    }).catch(App.fallo);
  }

  /* «Convertir en skill»: lee la charla (POST /api/chat/skill) y abre el editor con el borrador */
  function desdeCharla(a, sid) {
    if (!sid) { App.aviso('Charlá primero con ' + a.nombre + ': después se puede guardar lo que sirve como skill.'); return; }
    if (leyendo[sid]) return;
    var cerrada = false;
    var hj = App.hoja({ titulo: 'Convertir en skill', ancho: 420, alCerrar: function () { cerrada = true; } });
    leyendo[sid] = true;
    hj.cuerpo.appendChild(App.cargando('Leyendo la charla con ' + a.nombre + '…'));
    App.add(hj.pie, App.boton.cancelar(hj));
    api.post('/api/chat/skill', { agent: a.id, session: sid }).then(function (r) {
      if (cerrada) return;
      if (!r.borrador) {
        App.vaciar(hj.cuerpo).appendChild(App.vacio('chispa', 'No encontré nada para guardar', r.motivo || 'En esta charla no hay un procedimiento que valga la pena repetir.'));
        App.vaciar(hj.pie).appendChild(App.boton.listo(hj));
        return;
      }
      hj.cerrar();
      var b = r.borrador;
      /* mejora una que ya tiene: se edita esa (el nombre queda) */
      editor(a, b, b.existente ? { existente: true, deCharla: true } : { deCharla: true });
    }).catch(function (e) {
      if (!cerrada) App.vaciar(hj.cuerpo).appendChild(App.avisoCaja('error', e.message));
    }).then(function () { delete leyendo[sid]; });
  }

  return { seccion: seccion, editor: editor, revisar: revisar, aceptar: aceptar, desdeCharla: desdeCharla };
})();
