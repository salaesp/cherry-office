/* Actividad en vivo: sondea /api/actividad (cada 1 s si alguien trabaja, cada 4 s si no) y la reparte a la oficina
   (pose, pantalla y cartel de tarea), a la barra lateral (rol -> qué está haciendo) y a los trabajos de fondo (trabajos.js). */
window.App = window.App || {};
App.Actividad = (function () {
  'use strict';
  var timer = null, version = -1, errores = 0, datos = { agentes: {} };
  var VERBO = { pensando: 'Pensando', leyendo: 'Leyendo', escribiendo: 'Escribiendo', buscando: 'Buscando',
    consultando: 'Consultando a', trabajando: 'Trabajando' };

  function ciclo() {
    clearTimeout(timer);
    App.api.get('/api/actividad').then(function (r) {
      errores = 0;
      /* `version` solo sube con la actividad de los agentes; los contadores (entregas sin revisar, lo que te espera, avisos,
         permisos) bajan también por lo que hace la persona (aprobar una tarjeta, revisar), así que entran en la firma */
      var firma = [r.version, r.entregasSinRevisar | 0, r.teEsperan | 0, (r.avisos || []).length, (r.permisos || []).length, r.creadorVersion | 0].join('|');
      if (firma !== version) { version = firma; aplicar(r); }
      /* los trabajos de fondo (trabajos.js) se miran siempre: su avance no sube `version` */
      if (App.Trabajos) App.Trabajos.aplicar(r.trabajos || []);
    }).catch(function () { errores++; }).then(function () {
      var hay = Object.keys(datos.agentes || {}).length > 0 || Object.keys(App.E.ocupados || {}).length > 0;
      if (hay) pintarLateral();   // el «cuánto lleva» avanza aunque no cambie nada más
      if (!hay && App.Trabajos && App.Trabajos.hay()) hay = true;   // con un trabajo de fondo corriendo, también cada 1 s
      /* con la app en segundo plano (otra pestaña, el celular bloqueado) no se pregunta: al volver se pide enseguida */
      if (document.hidden) { timer = null; dormida = true; return; }
      timer = setTimeout(ciclo, errores ? 5000 : hay ? 1000 : 4000);
    });
  }
  var dormida = false;
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && dormida) { dormida = false; ciclo(); }
  });

  function aplicar(r) {
    datos = r;
    App.E.actividad = r.agentes || {};
    anotarDesde(App.E.actividad);
    if (App.Oficina) App.Oficina.actividad(App.E.actividad);
    pintarLateral();
    if (App.marcarEstados) App.marcarEstados();
    if (App.emit) App.emit('actividad', r);
  }

  /* desde cuándo trabaja cada agente, en el reloj local (el backend manda `seg` y solo avisa cuando algo cambia) */
  var desde = {};
  function anotarDesde(ags) {
    var ahora = Date.now(), nuevo = {};
    Object.keys(ags).forEach(function (id) {
      var t = ags[id], clave = (t.origen || '') + '\u001f' + (t.tarea || '');
      var prev = desde[id];
      nuevo[id] = prev && prev.clave === clave ? prev : { clave: clave, ms: ahora - (t.seg || 0) * 1000 };
    });
    desde = nuevo;
  }
  function cuanto(id) {
    var d = desde[id]; if (!d) return '';
    var s = Math.max(0, Math.floor((Date.now() - d.ms) / 1000));
    return s < 60 ? s + ' s' : s < 3600 ? Math.floor(s / 60) + ' min' : Math.floor(s / 3600) + ' h';
  }

  /* De dónde viene el trabajo: ícono y texto del primer renglón. `tarea` ya trae el texto armado por el backend
     («Respondiéndote», «Consulta de Ana», «Reunión: …», el nombre de la tarea…). */
  function origenDe(t) {
    var tarea = t.tarea || '';
    switch (t.origen) {
      case 'chat': return { icono: 'charla', texto: 'Charla con vos' };
      case 'consulta': return { icono: 'bombilla', texto: tarea || 'Consulta' };
      case 'reunion': return { icono: 'personas', texto: tarea ? tarea.replace(/^Reunión: /, 'Reunión · ') : 'Reunión' };
      case 'biblioteca': return { icono: 'libro', texto: 'Biblioteca' + (tarea ? ' · ' + tarea.replace(/^Leyendo /, '') : '') };
      case 'creador': return { icono: 'chispa', texto: tarea || 'Armando la oficina' };
      case 'flujo': return { icono: 'flujo', texto: 'Flujo' + (tarea ? ' · ' + tarea : '') };
      case 'parte': return { icono: 'parte', texto: 'Parte del día' };
      case 'encargo': return { icono: 'bandeja', texto: 'Encargo' + (tarea ? ' · ' + tarea : '') };
      case 'tarea': return { icono: 'reloj', texto: 'Tarea' + (tarea ? ' · ' + tarea : '') };
      default: return { icono: 'reloj', texto: tarea || 'Trabajando' };
    }
  }

  /* En la fila del equipo, mientras trabaja: la bajada (una sola línea) dice el paso y cuánto lleva, y a la derecha va
     «Trabajando» (nav.js ladoPersona); de dónde viene el trabajo («Charla con vos», el nombre de la tarea…) va en el
     title. Recién mandado un mensaje, antes de que llegue la actividad, ya dice «Respondiéndote…». Al terminar vuelve a
     lo que decía (lo último de la charla, que nav.js deja en data-sub, o el rol). */
  function pintarLateral() {
    var eq = App.dom && App.dom.equipo; if (!eq) return;
    eq.querySelectorAll('.persona[data-id]').forEach(function (el) {
      var id = el.getAttribute('data-id'), rol = el.querySelector('.persona-rol'), a = App.agente(id);
      if (!rol || !a) return;
      var t = (App.E.actividad || {})[id], esperando = !t && !!(App.E.ocupados || {})[id];
      if (!t && !esperando) {
        if (rol.classList.contains('persona-paso')) {
          rol.classList.remove('persona-paso', 'esperando');
          rol.textContent = el.dataset.sub || a.rol || '';
          el.removeAttribute('title');
        }
      } else {
        var o = t ? origenDe(t) : { icono: 'charla', texto: 'Charla con vos' };
        var paso = t ? (VERBO[t.estado] || 'Trabajando') + (t.objetivo ? ' ' + t.objetivo : '…') : 'Respondiéndote…';
        var seg = t ? cuanto(id) : '';
        rol.classList.add('persona-paso'); rol.classList.toggle('esperando', !t);
        App.add(App.vaciar(rol), App.h('span.paso-txt', paso), seg ? App.h('span.paso-seg', seg) : null);
        el.title = o.texto + ' · ' + paso + (seg ? ' · hace ' + seg : '');
      }
      if (App.Nav && App.Nav.ladoPersona) App.Nav.ladoPersona(el);
    });
  }

  return {
    iniciar: function () { if (!timer) ciclo(); },
    ya: function () { ciclo(); },                     // pedir ya (p. ej. al mandar un mensaje)
    repintar: pintarLateral,
    datos: function () { return datos; }
  };
})();

/* Que la oficina sepa que la estás usando (a la vista y con algo tocado en los últimos 3 minutos), en la compu o en el celular:
   mientras tanto el celular no suena, porque lo ves acá (push.ts, presencia). Se avisa como mucho cada 30 s. */
(function () {
  'use strict';
  var tocado = 0, avisado = 0;
  function avisar() {
    var ahora = Date.now();
    if (document.hidden || ahora - tocado > 180000 || ahora - avisado < 30000) return;
    avisado = ahora;
    App.api.post('/api/push/presencia').catch(function () { avisado = 0; });
  }
  function toque() { tocado = Date.now(); avisar(); }
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, toque, { passive: true, capture: true }); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) toque(); });
  setInterval(avisar, 30000);
})();
