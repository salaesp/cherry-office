/* Modo medición (backend/src/medicion.ts): mientras no usás Claude en otro lado, la oficina compara cuánto sube tu uso del
   plan con lo que gastan los agentes, y de ahí saca cuántos puntos es cada dólar. Una sola hoja que cambia según el estado:
   empezar → midiendo (o «Claude usado afuera») → resultado. Se abre desde el medidor de uso («Medir») y desde la Live
   Update de Android (#/medicion). */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var NIVEL = { potente: 'Potente', equilibrado: 'Equilibrado', rapido: 'Rápido' };
  var ultimo = null;   // lo último que se supo de /api/medicion

  function coma(n, d) { return n.toFixed(d === undefined ? 2 : d).replace('.', ','); }
  function pct(n) { return (n >= 10 ? n.toFixed(0) : n.toFixed(1)).replace('.', ','); }
  function usd(n) { return 'US$ ' + n.toFixed(2).replace('.', ','); }
  function minutos(ms) { return Math.max(0, Math.round(ms / 60000)); }
  function fila(titulo, valor, suave) {
    return h('div.fila.sin-marca', h('div.fila-txt', h('div.fila-tit', titulo)), h('div.fila-der', h(suave ? 'span.med-valor.suave' : 'b.med-valor', valor)));
  }

  /* La tasa a lo largo de la medición: se mueve mucho al principio y se queda quieta a medida que sube el %. */
  function grafico(serie, enUso) {
    var ps = (serie || []).filter(function (x) { return typeof x.tasa === 'number'; });
    if (ps.length < 2) return null;
    var W = 320, H = 88, t0 = ps[0].t, t1 = ps[ps.length - 1].t || t0 + 1;
    var vs = ps.map(function (x) { return x.tasa; }).concat([enUso]);
    var lo = Math.min.apply(null, vs) * 0.9, hi = Math.max.apply(null, vs) * 1.1 || 1;
    var X = function (t) { return 10 + (t - t0) / Math.max(1, t1 - t0) * (W - 20); };
    var Y = function (v) { return H - 8 - (v - lo) / Math.max(1e-9, hi - lo) * (H - 16); };
    var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('class', 'med-grafico');
    svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Cómo fue cambiando la tasa medida');
    var ref = document.createElementNS(ns, 'line');
    [['x1', 0], ['x2', W], ['y1', Y(enUso)], ['y2', Y(enUso)]].forEach(function (a) { ref.setAttribute(a[0], a[1]); });
    ref.setAttribute('class', 'med-ref');
    var pl = document.createElementNS(ns, 'polyline');
    pl.setAttribute('points', ps.map(function (x) { return X(x.t).toFixed(1) + ',' + Y(x.tasa).toFixed(1); }).join(' '));
    pl.setAttribute('class', 'med-linea');
    svg.appendChild(ref); svg.appendChild(pl);
    return h('div.med-graf', svg, h('span.med-graf-ref', coma(enUso) + ' de hoy'));
  }

  /* ---------- la hoja ---------- */
  function abrir() {
    var hj = App.hoja({ titulo: 'Medir el gasto', ancho: 480 });
    var cont = h('div.hoja-bloques', App.cargando('Trayendo…'));
    App.add(hj.cuerpo, cont);
    var vuelta = null, cerrada = false, pedido = 0;
    var cerrarOrig = hj.cerrar;
    hj.cerrar = function () { cerrada = true; clearTimeout(vuelta); cerrarOrig(); };
    /* las hojas también se cierran con el velo o el gesto: se deja de pedir cuando la hoja ya no está */
    function viva() { return !cerrada && document.body.contains(hj.el); }

    function traer() {
      var n = ++pedido;
      clearTimeout(vuelta);
      return api.get('/api/medicion').then(function (r) { if (n === pedido && viva()) pintar(r); }).catch(function (e) {
        if (n === pedido && viva()) { App.vaciar(cont).appendChild(App.avisoCaja('error', e.message)); App.vaciar(hj.pie).appendChild(App.boton.listo(hj)); }
      });
    }
    function hacer(ruta, cuerpo) {
      return api.post(ruta, cuerpo || {}).then(function (r) { if (viva()) pintar(r); return r; }).catch(function (e) { App.aviso(e.message, true); });
    }

    function pintar(r) {
      ultimo = r;
      var m = r.medicion;
      clearTimeout(vuelta);
      App.vaciar(hj.pie);
      if (m && m.estado === 'midiendo') {
        if (m.afuera) afuera(m); else midiendo(m, r);
        vuelta = setTimeout(function () { if (viva()) traer(); }, 15000);
      } else if (m && m.estado === 'lista') resultado(m, r);
      else empezar(r);
      if (App.Uso) App.Uso.repintar();
    }

    /* 1 · Empezar */
    function empezar(r) {
      hj.titulo('Medir el gasto');
      var mins = 60, modo = 'general';
      var actual = r.tasas && r.tasas.general;
      App.add(App.vaciar(cont),
        h('p.med-intro', 'Mientras mide, la oficina compara cuánto sube tu uso de Claude con lo que gastan los agentes. Así los puntos de cada agente salen de tu plan y no de una estimación.'),
        App.avisoCaja('aviso', 'No uses Claude en otro lado mientras mide: claude.ai, Claude Code en la compu o el celular. Todo suma en el mismo plan y la medición saldría de más.'),
        App.elegir({ forma: 'segmento', etiqueta: 'Cuánto tiempo', valor: mins, ancho: true,
          opciones: [{ valor: 30, titulo: '30 min' }, { valor: 60, titulo: '1 hora' }, { valor: 0, titulo: 'Hasta que pare' }],
          alCambiar: function (v) { mins = v; } }),
        App.seccion('Qué medir', App.elegir({ forma: 'lista', valor: modo, alCambiar: function (v) { modo = v; },
          opciones: [
            { valor: 'general', titulo: 'Lo que vaya corriendo', sub: 'Una tasa para todo. Lo más simple.' },
            { valor: 'nivel', titulo: 'Un nivel por vez', sub: 'Si todo corre en un mismo nivel (Potente, Equilibrado o Rápido), la tasa se guarda solo para ese nivel.' }] })),
        h('div.ayuda', 'Necesita que el uso de las 5 horas suba al menos 1 %' + (actual ? ': unos ' + usd(1 / actual.cinco_horas) + ' de trabajo de los agentes' : '') + '. Si no hay nada corriendo, pedile algo a un agente mientras tanto.'),
        r.tasas && r.tasas.niveles ? h('div.ayuda', 'Ya medidas: ' + Object.keys(r.tasas.niveles).map(function (k) { return (NIVEL[k] || k) + ' ' + coma(r.tasas.niveles[k].cinco_horas); }).join(' · ') + '.') : null);
      var ir = h('button.btn.primario', { type: 'button', onclick: function () { ir.disabled = true; hacer('/api/medicion', { minutos: mins, modo: modo }).then(function () { ir.disabled = false; }); } }, 'Empezar a medir');
      App.add(hj.pie, App.acciones([], [App.boton.cancelar(hj), App.boton.principal(ir, { abajo: true })]));
    }

    /* 2 · Midiendo */
    function midiendo(m) {
      hj.titulo('Midiendo');
      var t = m.tasa || {}, ahora = Date.now(), lleva = ahora - m.inicio, total = m.fin > 0 ? m.fin - m.inicio : 0;
      var nombres = Object.keys(m.agentes || {}).sort(function (a, b) { return m.agentes[b] - m.agentes[a]; }).slice(0, 3).map(function (id) {
        try { var a = App.agente(id); return a ? a.nombre : id; } catch (e) { return id; }
      });
      App.add(App.vaciar(cont),
        typeof t.cinco_horas === 'number'
          ? h('div', h('div.uso-total', h('b', '≈ ' + coma(t.cinco_horas)), h('span', 'puntos por dólar')),
            h('div.ayuda', 'De las 5 horas, por ahora. Hoy ' + (m.nivel ? 'para ' + NIVEL[m.nivel] + ' ' : '') + 'usás ' + coma(m.enUso.cinco_horas) + '.'))
          : h('div', h('div.uso-total', h('b', 'Todavía nada')), h('div.ayuda', 'El uso de las 5 horas tiene que subir al menos 1 % para sacar una cuenta.')),
        h('div.med-tiempo',
          h('div.med-tiempo-txt', h('span', 'Lleva ' + minutos(lleva) + (total ? ' de ' + minutos(total) + ' min' : ' min')),
            total ? h('span.suave', 'Termina ' + App.hora(new Date(m.fin))) : h('span.suave', 'Hasta que la pares')),
          total ? h('div.uso-barra', h('i.of', { style: { width: Math.min(100, lleva / total * 100) + '%' } })) : null),
        App.caja([
          fila('Subió el uso de 5 horas', '+' + pct(m.subio.cinco_horas) + ' %'),
          fila('Subió el de la semana', '+' + pct(m.subio.semana) + ' %'),
          fila('Gastó la oficina', usd(m.usd || 0)),
          fila('Trabajos', (m.corridas || 0) + (nombres.length ? ' · ' + nombres.join(', ') : ''), true)]),
        (function () {
          var g = grafico(m.serie, m.enUso.cinco_horas);
          return g ? App.seccion('Cómo viene', [g, h('div.ayuda', 'Al principio salta mucho; se va quedando quieta a medida que sube el %.')]) : null;
        })());
      App.add(hj.pie, App.acciones([], [
        App.boton.cancelar(hj, 'Cancelar', function () { hacer('/api/medicion/cancelar').then(function () { hj.cerrar(); }); }),
        App.boton.principal(h('button.btn.primario', { type: 'button', onclick: function () { hacer('/api/medicion/terminar'); } }, 'Terminar'))]));
    }

    /* 5 · Claude usado afuera */
    function afuera(m) {
      hj.titulo('Midiendo');
      var antes = m.tasa && m.tasa.cinco_horas, con = m.conAfuera && m.conAfuera.cinco_horas;
      App.add(App.vaciar(cont),
        App.avisoCaja('aviso', [h('b', 'Parece que usaste Claude afuera'), h('div', 'El uso de las 5 horas subió mucho más de lo que gastó la oficina: alguien más está usando tu plan.')]),
        App.caja([
          fila('Hasta ahí, la tasa iba en', typeof antes === 'number' ? '≈ ' + coma(antes) : 'sin dato'),
          fila('Con lo de afuera, saltaría a', typeof con === 'number' ? '≈ ' + coma(con) : 'sin dato', true)]),
        h('div.ayuda', 'Cerrá lo otro que estés usando con Claude y elegí cómo seguir.'));
      App.add(hj.pie, h('div.med-pie',
        h('button.btn.primario', { type: 'button', onclick: function () { hacer('/api/medicion/afuera', { accion: 'antes' }); } }, 'Quedarme con lo de antes y terminar'),
        h('button.btn', { type: 'button', onclick: function () { hacer('/api/medicion/afuera', { accion: 'reiniciar' }); } }, 'Empezar de nuevo'),
        h('button.btn.fantasma', { type: 'button', onclick: function () { hacer('/api/medicion/afuera', { accion: 'seguir' }); } }, 'Seguir igual (no fue Claude)')));
    }

    /* 4 · Resultado */
    function resultado(m, r) {
      hj.titulo('Resultado');
      var t = m.tasa || {}, nueva = t.cinco_horas, ref = m.enUso;
      var dur = minutos((m.terminada || Date.now()) - m.inicio);
      var resumen = dur + ' min · ' + usd(m.usd || 0) + ' de la oficina · 5 horas +' + pct(m.subio.cinco_horas) + ' %';
      if (typeof nueva !== 'number') {
        App.add(App.vaciar(cont), h('div.ayuda', resumen),
          App.avisoCaja('info', m.nota === 'reinicio' ? 'La ventana de 5 horas se reinició antes de que el uso subiera lo suficiente.' : 'El uso no subió lo suficiente (al menos 1 %) para sacar una tasa. Probá de nuevo con más trabajo de los agentes.'));
        App.add(hj.pie, App.acciones([], [h('button.btn', { type: 'button', onclick: function () { hacer('/api/medicion/descartar'); } }, 'Medir de nuevo'),
          App.boton.listo(hj, 'Listo', function () { hacer('/api/medicion/descartar').then(function () { hj.cerrar(); }); })]));
        return;
      }
      var cambia = h('div', App.cargando('Calculando…'));
      App.add(App.vaciar(cont),
        h('div.ayuda', resumen + (m.nota === 'tiempo' ? ' · terminó sola' : m.nota === 'reinicio' ? ' · cortó el reinicio de la ventana' : '')),
        h('div.med-comparar',
          h('div.med-tarjeta', h('span', 'Hoy' + (m.nivel ? ' (' + NIVEL[m.nivel] + ')' : '')), h('b.suave', coma(ref.cinco_horas)), h('span.suave', 'puntos de 5 horas por dólar')),
          h('div.med-tarjeta.nueva', h('span', 'Medida ahora'), h('b', coma(nueva)), h('span.suave', 'puntos de 5 horas por dólar'))),
        App.seccion('Qué cambia', cambia),
        App.seccion('Corrió en', h('div.med-nivel', m.nivel
          ? [h('span.insignia', NIVEL[m.nivel]), h('span', 'Todo en un solo nivel: se guarda para ' + NIVEL[m.nivel] + '. Los otros niveles siguen con su tasa.')]
          : h('span', m.modo === 'nivel' ? 'Corrió en varios niveles: se guarda como la tasa general.' : 'Se guarda como la tasa general (los niveles que ya mediste aparte siguen con la suya).'))));
      /* cómo cambian los puntos de esta semana con la tasa nueva: solo lo del nivel medido, o lo que usa la general */
      api.get('/api/costos?desde=' + Math.floor(Date.now() / 1000 - 7 * 86400)).then(function (c) {
        var ps = c.puntos && c.puntos.semana || {}, mods = ps.modelos || {}, niveles = (r.tasas && r.tasas.niveles) || {};
        var factor = t.semana / ref.semana, antes = ps.total || 0, despues = 0;
        Object.keys(mods).forEach(function (k) { despues += mods[k] * ((m.nivel ? k === m.nivel : !niveles[k]) ? factor : 1); });
        App.vaciar(cambia).appendChild(App.caja([
          fila('Toda la oficina esta semana', '≈ ' + Math.round(antes) + ' → ' + Math.round(despues) + ' pts'),
          fila('Semana, por dólar', coma(ref.semana, 3) + ' → ' + coma(t.semana, 3)),
          t.semanaDirecta ? null : h('div.ayuda.med-nota', 'La de la semana subió poco: sale de la de 5 horas, con la misma relación de antes.')].filter(Boolean)));
      }).catch(function () { App.vaciar(cambia); });
      var usar = h('button.btn.primario', { type: 'button', onclick: function () {
        usar.disabled = true;
        hacer('/api/medicion/usar').then(function (x) { if (x) { App.aviso('Listo: los puntos ya se cuentan con la tasa nueva.'); hj.cerrar(); if (App.Uso) App.Uso.refrescar(true); } else usar.disabled = false; });
      } }, 'Usar ' + coma(nueva) + (m.nivel ? ' para ' + NIVEL[m.nivel] : ''));
      App.add(hj.pie, App.acciones([], [
        App.boton.cancelar(hj, 'Descartar', function () { hacer('/api/medicion/descartar').then(function () { hj.cerrar(); }); }),
        App.boton.principal(usar, { abajo: true })]));
    }

    traer();
    return hj;
  }

  /* ¿hay una medición corriendo? (para el texto del botón del medidor). Se consulta de vez en cuando, sin bloquear. */
  function enCurso() { return !!(ultimo && ultimo.medicion && ultimo.medicion.estado === 'midiendo'); }
  function mirar() { api.get('/api/medicion').then(function (r) { ultimo = r; }).catch(function () {}); }
  setTimeout(mirar, 4000);

  App.Medicion = { abrir: abrir, enCurso: enCurso };
})();
