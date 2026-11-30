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
  var ORIGEN = {
    chat: 'Chats', tarea: 'Tareas', reunion: 'Reuniones', sintesis: 'Actas de reuniones', flujo: 'Flujos', consulta: 'Consultas entre agentes',
    memoria: 'Memoria', 'memoria-preguntar': 'Preguntas a la memoria', biblioteca: 'Biblioteca', creador: 'Creador', borrador: 'Borradores',
    'borrador-flujo': 'Borradores de flujos', 'chat-tareas': 'Chats de tareas', 'chat-skill': 'Skills propias', cambios: 'Cambios',
  };
  function usd(n) { return 'US$ ' + (n >= 10 ? n.toFixed(0) : n.toFixed(2)).replace('.', ','); }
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
    var filas = [];
    VENTANAS.forEach(function (w) {
      var v = uso && uso[w.clave], p = pct(v);
      if (p === null) return;
      var r = ritmo(v, w.largo), c = clase(v);
      filas.push(h('div.uso-fila',
        h('div.uso-cab', h('span', w.nombre), h('b' + (c ? '.' + c : ''), p + '%')),
        h('div.uso-barra' + (c ? '.' + c : ''), h('i', { style: { width: Math.min(100, p) + '%' } })),
        v.reinicia ? h('div.uso-nota', 'Vuelve a cero ' + cuando(v.reinicia)) : null,
        typeof gasto[w.clave] === 'number' ? h('div.uso-nota', 'De esta oficina: ' + (gasto[w.clave] > 0 ? '≈ ' + usd(gasto[w.clave]) : 'nada todavía')) : null,
        r ? h('div.uso-nota' + (r.mal ? '.mal' : ''), r.txt) : null));
    });
    var pie = [];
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

  /* Hoja con lo que gastó esta oficina: por agente y por tipo de trabajo, en la semana o en el mes. El período se elige
     arriba (control partido, armado una vez) y lo de abajo se vuelve a pedir. */
  function desglose() {
    if (cierre) cierre.cerrar();
    var hj = App.hoja({ titulo: 'En qué gasta la oficina', ancho: 520 });
    var rango = 7, pedido = 0, cont = h('div.hoja-bloques');
    var periodo = App.elegir({ forma: 'segmento', etiqueta: 'Período', valor: rango, ancho: true,
      opciones: [{ valor: 7, titulo: 'Últimos 7 días' }, { valor: 30, titulo: 'Últimos 30 días' }],
      alCambiar: function (v) { rango = v; cargar(); } });
    App.add(hj.cuerpo, h('div.hoja-bloques', periodo, cont));
    App.add(hj.pie, App.boton.listo(hj));
    function agente(id) { try { return App.agente(id) || null; } catch (e) { return null; } }   // sin oficina cargada
    /* una caja con una fila por agente o por tipo, de mayor a menor; en la bajada, una barra con su parte del mayor y el monto */
    function cajaDe(obj, fila) {
      var ks = Object.keys(obj).sort(function (a, b) { return obj[b] - obj[a]; });
      if (!ks.length) return h('div.ayuda', 'Nada todavía.');
      var max = obj[ks[0]] || 1;
      return App.caja(ks.map(function (k) {
        return fila(k, h('span.uso-parte', h('span.uso-barra', h('i', { style: { width: Math.max(3, obj[k] / max * 100) + '%' } })), '≈ ' + usd(obj[k])));
      }));
    }
    function cargar() {
      var n = ++pedido;
      App.vaciar(cont).appendChild(App.cargando('Sumando…'));
      api.get('/api/costos?desde=' + Math.floor(Date.now() / 1000 - rango * 86400)).then(function (r) {
        if (n !== pedido) return;
        App.add(App.vaciar(cont),
          h('div.uso-total', h('b', '≈ ' + usd(r.total || 0)), h('span', 'en total')),
          App.seccion('Por agente', cajaDe(r.agentes || {}, function (id, sub) {
            var a = agente(id);
            return App.fila({ marca: a || 'personas', titulo: a ? a.nombre : id, sub: sub });
          })),
          App.seccion('Por tipo de trabajo', cajaDe(r.origenes || {}, function (k, sub) { return App.fila({ titulo: ORIGEN[k] || k, sub: sub }); })),
          h('div.ayuda', 'Es lo que informa Claude por cada trabajo, a precio de API. Con un plan de suscripción es una estimación: sirve para comparar, no es lo que se descuenta de tu plan. Cuenta solo esta oficina.'));
      }).catch(function (e) { if (n === pedido) App.vaciar(cont).appendChild(App.avisoCaja('error', e.message)); });
    }
    cargar();
  }

  /* en el celular es una hoja de acciones con la misma forma que los demás menús (la clase «menu» le pone el «Cancelar»
     aparte); en la compu, el globo de siempre pegado al chip */
  var cierre = null;
  function abrir() {
    cierre = App.emergente(chip, contenido(), App.angosto() ? 'menu.uso-pop' : 'uso-pop');
    refrescar();
  }

  /* se cambia solo el contenido (el «Cancelar» del celular queda) */
  function repintarPop() {
    var el = document.querySelector('.emergente.uso-pop');
    if (el && el.firstChild) el.replaceChild(contenido(), el.firstChild);
  }

  function refrescar(forzar) {
    return api.get('/api/uso-claude' + (forzar ? '?forzar=1' : '')).then(function (r) {
      uso = r; pintarChip(); repintarPop();
      return Promise.all(VENTANAS.filter(function (w) { return w.corto && pct(uso[w.clave]) !== null; }).map(function (w) {
        return api.get('/api/costos?desde=' + Math.floor(desdeDe(w, uso[w.clave]))).then(function (c) { gasto[w.clave] = c.total || 0; }, function () {});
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
  App.Uso = { boton: boton, refrescar: refrescar, abrir: function () { if (chip) abrir(); }, repintar: function () { pintarChip(); },
    /* para el «Más» del celular (ahí el chip no entra en la barra): con OpenCode no va */
    hay: function () { return !(App.esOpenCode && App.esOpenCode()); } };
})();
