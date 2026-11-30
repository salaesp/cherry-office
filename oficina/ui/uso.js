/* Medidor del uso del plan de Claude (ventana de 5 horas y semanal): un chip en la barra de herramientas que se abre
   en un popover con las barras, cuándo se reinicia cada ventana y a qué ritmo venís. Los datos salen de /api/uso-claude. */
(function () {
  'use strict';
  var h = App.h, api = App.api;
  var CADA_MS = 120000;
  var VENTANAS = [
    { clave: 'cinco_horas', corto: '5 horas', nombre: 'Últimas 5 horas', largo: 5 * 3600 },
    { clave: 'semana', corto: 'semana', nombre: 'Semana', largo: 7 * 86400 },
    { clave: 'semana_opus', corto: null, nombre: 'Semana, solo Opus', largo: 7 * 86400 },
  ];
  var MOTIVOS = {
    sin_sesion: 'No encontré tu cuenta de Claude en esta compu. Abrí «claude» en la terminal e iniciá sesión.',
    vencido: 'Tu sesión de Claude venció. Se renueva sola la próxima vez que trabaje un agente (o al abrir «claude» en la terminal).',
    error: 'Tu cuenta de Claude no respondió. Pruebo de nuevo en un rato.',
  };
  var uso = null, chip = null, txt = null;
  var gasto = {};   // US$ que gastó esta oficina en cada ventana (de /api/costos)
  var tasas = null; // puntos del plan por dólar, por ventana (de /api/costos): una estimación medida con Opus
  var ORIGEN = {
    chat: 'Chats', tarea: 'Tareas', reunion: 'Reuniones', sintesis: 'Actas de reuniones', flujo: 'Flujos', consulta: 'Consultas entre agentes',
    memoria: 'Memoria', 'memoria-preguntar': 'Preguntas a la memoria', biblioteca: 'Biblioteca', creador: 'Creador', borrador: 'Borradores',
    'borrador-flujo': 'Borradores de flujos', 'chat-tareas': 'Chats de tareas', 'chat-skill': 'Skills propias', cambios: 'Cambios',
  };
  function usd(n) { return 'US$ ' + (n >= 10 ? n.toFixed(0) : n.toFixed(2)).replace('.', ','); }
  /* los dólares de la oficina en puntos del plan (estimado); null si no hay tasa para esa ventana */
  function puntosDe(clave, dolares) { return tasas && tasas[clave] > 0 && typeof dolares === 'number' ? dolares * tasas[clave] : null; }
  /* «≈ 12 puntos», «≈ 1 punto», «menos de 1 punto»: nunca un número que parezca más exacto de lo que es */
  function txtPuntos(p) {
    if (p < 0.5) return 'menos de 1 punto';
    var n = Math.round(p);
    return '≈ ' + n + (n === 1 ? ' punto' : ' puntos');
  }
  function num1(p) { return p < 0.05 ? '< 0,1' : (p < 10 ? p.toFixed(1) : String(Math.round(p))).replace('.', ','); }
  /* desde cuándo corre una ventana (epoch en segundos): el reinicio menos su largo; sin reinicio, hace `largo` */
  function desdeDe(w, v) {
    var t = v && Date.parse(v.reinicia);
    return (t && !isNaN(t) ? t / 1000 - w.largo : Date.now() / 1000 - w.largo);
  }

  function pct(v) { return v && typeof v.pct === 'number' ? Math.round(v.pct) : null; }
  function clase(v) { return !v ? '' : v.estado === 'limite' ? 'limite' : v.estado === 'cerca' ? 'cerca' : ''; }

  /* «en 2 h 13 min» si falta menos de un día; si no, «el jueves 14:00» */
  function cuando(iso) {
    var t = Date.parse(iso); if (isNaN(t)) return '';
    var s = Math.max(0, (t - Date.now()) / 1000);
    var min = Math.max(1, Math.round(s / 60));
    if (min < 60) return 'en ' + min + ' min';
    if (min < 1440) return 'en ' + Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');
    var d = new Date(t);
    return 'el ' + d.toLocaleDateString('es', { weekday: 'long' }) + ' ' + App.hora(d);
  }

  /* A este ritmo: con lo usado desde que empezó la ventana, ¿se termina antes del reinicio? */
  function ritmo(v, largo) {
    var p = v && v.pct, t = v && Date.parse(v.reinicia);
    if (typeof p !== 'number' || !t || isNaN(t)) return null;
    var resta = (t - Date.now()) / 1000, paso = largo - resta;
    if (p >= 100) return { txt: 'Llegaste al tope. Se libera ' + cuando(v.reinicia) + '.', mal: true };
    if (paso < largo * 0.05 || p <= 0) return null;
    var porSeg = p / paso, alFinal = p + porSeg * resta;
    if (alFinal < 100) return { txt: 'Si seguís a este ritmo, llegás al reinicio con ~' + Math.round(alFinal) + '% usado.' };
    return { txt: 'Si seguís a este ritmo, se termina ' + cuando(new Date(Date.now() + (100 - p) / porSeg * 1000).toISOString()) + ', antes del reinicio.', mal: true };
  }

  function pintarChip() {
    if (!txt) return;
    // con OpenCode no se usa tu plan de Claude: el medidor no dice nada útil
    chip.hidden = !!(App.esOpenCode && App.esOpenCode());
    if (chip.hidden) return;
    App.vaciar(txt);
    chip.classList.remove('cerca', 'limite');
    var partes = VENTANAS.filter(function (w) { return w.corto && uso && pct(uso[w.clave]) !== null; });
    if (!partes.length) { txt.appendChild(h('span.uso-nada', '—')); chip.title = 'Uso de Claude'; return; }
    var peor = '';
    partes.forEach(function (w, i) {
      var v = uso[w.clave], c = clase(v);
      if (c === 'limite' || (c === 'cerca' && peor !== 'limite')) peor = c;
      if (i) txt.appendChild(h('span.uso-sep.btn-txt', '·'));
      txt.appendChild(h('span.uso-val' + (c ? '.' + c : '') + (i ? '.btn-txt' : ''), h('span.btn-txt', w.corto + ' '), pct(v) + '%'));
    });
    if (peor) chip.classList.add(peor);
    chip.title = 'Uso de Claude: ' + partes.map(function (w) { return w.nombre.toLowerCase() + ' ' + pct(uso[w.clave]) + '%'; }).join(', ');
  }

  function contenido() {
    var filas = [], hayPuntos = false;
    VENTANAS.forEach(function (w) {
      var v = uso && uso[w.clave], p = pct(v);
      if (p === null) return;
      var r = ritmo(v, w.largo), c = clase(v);
      var g = gasto[w.clave], pts = puntosDe(w.clave, g);
      // la barra con dos tramos: lo que ya estaba usado y, dentro de lo usado, la parte estimada de esta oficina
      var ofi = pts !== null && g > 0 ? Math.min(Math.min(100, p), pts) : 0;
      if (pts !== null && g > 0) hayPuntos = true;
      var barra = h('div.uso-barra' + (c ? '.' + c : ''), h('i', { style: { width: Math.max(0, Math.min(100, p) - ofi) + '%' } }));
      if (ofi > 0) barra.appendChild(h('i.of', { style: { width: ofi + '%' } }));
      var nota = typeof g !== 'number' ? null
        : g <= 0 ? h('div.uso-nota', 'De esta oficina: nada todavía')
        : pts !== null ? h('div.uso-nota.of', 'Esta oficina: ', h('b', txtPuntos(pts)), ' · ' + usd(g))
        : h('div.uso-nota', 'De esta oficina: ≈ ' + usd(g));
      filas.push(h('div.uso-fila',
        h('div.uso-cab', h('span', w.nombre), h('b' + (c ? '.' + c : ''), p + '%')),
        barra,
        v.reinicia ? h('div.uso-nota', 'Vuelve a cero ' + cuando(v.reinicia)) : null,
        nota,
        r ? h('div.uso-nota' + (r.mal ? '.mal' : ''), r.txt) : null));
    });
    var pie = [];
    if (hayPuntos) pie.push('Los puntos de la oficina son una estimación a partir de lo que gasta, no un dato de tu cuenta. El resto de la barra incluye todo lo demás que uses con Claude.');
    if (uso && uso.fuente === 'corridas') pie.push('Según lo último que informó Claude en el trabajo de un agente (' + App.hace(uso.actualizado) + ').');
    else if (uso && uso.actualizado) pie.push('Actualizado ' + App.hace(uso.actualizado) + '.');
    if (uso && uso.motivo && (!filas.length || uso.fuente === 'corridas')) pie.unshift(MOTIVOS[uso.motivo] || MOTIVOS.error);
    var recargar = h('button.btn.chico.icono', { title: 'Actualizar', onclick: function () { refrescar(true); } }, App.icono('recargar'));
    return h('div',
      h('div.uso-tit', h('b', 'Uso de Claude'), recargar),
      filas.length ? filas : h('div.uso-nota', uso ? '' : App.cargando('Trayendo tu uso…')),
      filas.length ? h('button.btn.chico.uso-desglose', { onclick: desglose }, 'En qué gasta la oficina') : null,
      pie.length ? h('div.uso-pie', pie.join(' ')) : null);
  }

  /* Hoja con lo que gastó esta oficina: por agente y por tipo de trabajo, en la semana o en el mes. */
  function desglose() {
    if (cierre) cierre.cerrar();
    var hj = App.hoja({ titulo: 'En qué gasta la oficina', ancho: 480 });
    var cont = h('div'), rango = 7;
    App.add(hj.cuerpo, cont);
    function nombre(id) { var a = null; try { a = App.agente(id); } catch (e) { /* sin oficina cargada */ } return a ? a.nombre : id; }
    /* puntos de la SEMANA que equivalen esos dólares: en 7 días, los de esa semana; en 30, por semana en promedio */
    function ptsSemana(d) { var p = puntosDe('semana', d); return p === null ? null : p / (rango / 7); }
    function lista(obj, nom) {
      var ks = Object.keys(obj).sort(function (a, b) { return obj[b] - obj[a]; });
      if (!ks.length) return h('div.uso-nota', 'Nada todavía.');
      var max = obj[ks[0]] || 1;
      return h('div', ks.map(function (k) {
        var p = ptsSemana(obj[k]);
        return h('div.uso-fila',
          h('div.uso-cab', h('span', nom(k), h('em.uso-usd', usd(obj[k]))), h('b', p !== null ? (p < 0.05 ? '' : '≈ ') + num1(p) : '≈ ' + usd(obj[k]))),
          h('div.uso-barra.of', h('i', { style: { width: Math.max(3, obj[k] / max * 100) + '%' } })));
      }));
    }
    function cargar() {
      App.vaciar(cont).appendChild(App.cargando('Sumando…'));
      api.get('/api/costos?desde=' + Math.floor(Date.now() / 1000 - rango * 86400)).then(function (r) {
        if (r.tasas) tasas = r.tasas;
        var tp = ptsSemana(r.total || 0);
        var tabs = h('div.uso-tabs', [[7, 'Últimos 7 días'], [30, 'Últimos 30 días']].map(function (o) {
          return h('button.btn.chico' + (o[0] === rango ? '.primario' : ''), { onclick: function () { rango = o[0]; cargar(); } }, o[1]);
        }));
        App.vaciar(cont);
        App.add(cont, tabs,
          tp !== null
            ? h('div.uso-total', h('b', (tp < 0.05 ? '' : '≈ ') + num1(tp) + (Math.abs(tp - 1) < 0.05 ? ' punto' : ' puntos')), h('span', rango === 7 ? ' de tu semana · ' + usd(r.total || 0) : ' de tu semana, por semana en promedio · ' + usd(r.total || 0) + ' en total'))
            : h('div.uso-total', h('b', '≈ ' + usd(r.total || 0)), h('span', ' en total')),
          App.seccion('Por agente', lista(r.agentes || {}, nombre)),
          App.seccion('Por tipo de trabajo', lista(r.origenes || {}, function (k) { return ORIGEN[k] || k; })),
          h('div.uso-pie', tp !== null
            ? 'Es una estimación: los dólares que informa Claude por cada trabajo (a precio de API) por la tasa medida para tu plan (≈ ' + String(tasas.semana).replace('.', ',') + ' puntos de la semana por dólar). Cuenta solo esta oficina.'
            : 'Es lo que informa Claude por cada trabajo, a precio de API. Con un plan de suscripción es una estimación: sirve para comparar, no es lo que se descuenta de tu plan. Cuenta solo esta oficina.'));
      }).catch(function (e) { App.vaciar(cont).appendChild(h('div.error-txt', e.message)); });
    }
    cargar();
  }

  var cierre = null;
  function abrir() {
    cierre = App.emergente(chip, contenido(), 'uso-pop');
    refrescar();
  }

  function repintarPop() {
    var el = document.querySelector('.emergente.uso-pop');
    if (el) App.vaciar(el).appendChild(contenido());
  }

  function refrescar(forzar) {
    return api.get('/api/uso-claude' + (forzar ? '?forzar=1' : '')).then(function (r) {
      uso = r; pintarChip(); repintarPop();
      return Promise.all(VENTANAS.filter(function (w) { return w.corto && pct(uso[w.clave]) !== null; }).map(function (w) {
        return api.get('/api/costos?desde=' + Math.floor(desdeDe(w, uso[w.clave]))).then(function (c) { gasto[w.clave] = c.total || 0; if (c.tasas) tasas = c.tasas; }, function () {});
      }));
    }).then(repintarPop).catch(function () {});
  }

  /* El chip para la barra de herramientas. Se pide de nuevo cada 2 min con la ventana visible y al volver a ella. */
  function boton() {
    if (!chip) {
      txt = h('span.uso-txt');
      chip = h('button.btn.uso', { title: 'Uso de Claude', 'data-globo': 'uso', onclick: abrir }, App.icono('medidor'), txt);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) refrescar(); });
      window.addEventListener('focus', function () { refrescar(); });
      setInterval(function () { if (!document.hidden) refrescar(); }, CADA_MS);
    }
    pintarChip();
    refrescar();
    return chip;
  }
  App.Uso = { boton: boton, refrescar: refrescar, abrir: function () { if (chip) abrir(); }, repintar: function () { pintarChip(); } };
})();
