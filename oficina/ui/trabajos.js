/* Trabajos de fondo que no son de un agente: traer anteriores de WhatsApp, leerlos para la memoria, transcribir notas de
   voz, instalar OpenCode, armar una mudanza, exportar o importar la oficina (vienen del backend en /api/actividad,
   trabajos.ts), subir archivos a la biblioteca y bajar una versión nueva de la app de escritorio (los pone la página).
   Se muestran como filas en «Trabajando ahora» (Hoy y la Bandeja, parte.js), con una barra fina si se sabe cuánto
   falta, y una tostada al terminar, solo si se lo vio corriendo en esta página. */
window.App = window.App || {};
App.Trabajos = (function () {
  'use strict';
  var h = App.h;
  var servidor = [], locales = {}, vistos = {}, firma = '';
  var ICONO = { whatsapp: 'charla', voz: 'charla', memoria: 'bombilla', motor: 'bajar', mudanza: 'capas', oficina: 'edificio', biblioteca: 'subir', escritorio: 'bajar' };
  var TONO = { whatsapp: 'ok', voz: 'ok', memoria: 'ok' };

  function todos() {
    return servidor.concat(Object.keys(locales).map(function (k) { return locales[k]; }));
  }
  function corre(t) { return t.estado === 'activo' || t.estado === 'pausa'; }
  function activos() { return todos().filter(corre); }

  /* qué abre tocar la fila o el botón de la tostada */
  function abrir(t) {
    if (typeof t.alTocar === 'function') return t.alTocar();
    var a = t.abrir || '';
    if (a.indexOf('ajustes:') === 0 && App.Ajustes) App.Ajustes.abrir(a.slice('ajustes:'.length));
    else if (a === 'memoria' && App.ParaLaMemoria) App.ParaLaMemoria.abrir();
    else if (a === 'proyectos' && App.Proyectos) { App.Nav.ir('#/trabajo/proyectos'); if (App.ProyectosBuscar) App.ProyectosBuscar.revisarSiHay(); }
  }
  function puedeAbrir(t) { return typeof t.alTocar === 'function' || !!t.abrir; }

  function avisar(t) {
    var acc = t.accion || (puedeAbrir(t) ? { texto: 'Ver', fn: function () { abrir(t); } } : null);
    App.aviso(t.fin, t.estado === 'fallo', acc);
  }

  /* compara con lo que había: lo que estaba corriendo y terminó avisa; y si cambió algo, se repinta */
  function revisar() {
    var ahora = {};
    todos().forEach(function (t) {
      var antes = vistos[t.id];
      if (!corre(t) && t.fin && (antes === 'activo' || antes === 'pausa')) avisar(t);
      ahora[t.id] = t.estado;
    });
    vistos = ahora;
    Object.keys(locales).forEach(function (k) { if (!corre(locales[k])) delete locales[k]; });
    var f = JSON.stringify(activos().map(function (t) { return [t.id, t.estado, t.titulo, t.sub, t.pct, t.sigue]; }));
    if (f !== firma) { firma = f; if (App.emit) App.emit('trabajos', activos()); }
  }

  function hora(ms) {
    return new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  }

  /* la fila: como las de los agentes, con el porcentaje a la derecha y la barra abajo */
  function fila(t) {
    var pct = typeof t.pct === 'number' ? Math.round(t.pct * 100) : null;
    var sub = t.sub || '';
    if (t.estado === 'pausa' && t.sigue) sub = (sub ? sub + ' · ' : '') + 'sigue a las ' + hora(t.sigue);
    var estado = t.estado === 'pausa' ? App.estado('en_pausa') : pct !== null ? h('span.trabajo-pct', pct + ' %') : App.estado('trabajando');
    var el = App.fila({ marca: ICONO[t.tipo] || 'reloj', tono: TONO[t.tipo] || 'info', titulo: t.titulo, sub: sub || null, title: t.titulo + (sub ? ' · ' + sub : ''),
      estado: estado, alTocar: puedeAbrir(t) ? function () { abrir(t); } : null, clase: 'trabajo' });
    if (pct !== null && t.estado === 'activo') {
      var i = h('i'); i.style.width = Math.max(2, pct) + '%';
      el.appendChild(h('div.trabajo-barra', { 'aria-hidden': 'true' }, i));
      el.classList.add('con-barra');
    }
    return el;
  }

  /* ---------------- la app de escritorio (main.ts la llama con el estado de actualizaciones.ts) ---------------- */
  function escritorio(e) {
    if (!e) return;
    if (e.tipo === 'bajando') {
      poner('escritorio', { tipo: 'escritorio', titulo: 'Bajando la versión ' + e.version, sub: 'De la app de escritorio', pct: (e.pct || 0) / 100 });
    } else if (e.tipo === 'lista') {
      /* la app ya pregunta si reiniciar con su propio cartel: la tostada solo avisa */
      terminar('escritorio', { fin: 'Versión ' + e.version + ' lista para instalar' });
    } else if (locales.escritorio) {
      quitar('escritorio');
    }
  }

  /* ---------------- lo que pone la página ---------------- */
  function poner(id, t) {
    var x = {}; Object.keys(t).forEach(function (k) { x[k] = t[k]; });
    x.id = id; x.estado = x.estado || 'activo';
    locales[id] = x;
    revisar();
  }
  function terminar(id, op) {
    var t = locales[id]; if (!t) return;
    op = op || {};
    t.estado = op.fallo ? 'fallo' : 'listo';
    t.fin = op.fin; t.accion = op.accion || null;
    if (op.alTocar !== undefined) t.alTocar = op.alTocar;
    revisar();
  }
  function quitar(id) { delete locales[id]; revisar(); }

  return {
    /* desde actividad.js, en cada vuelta */
    aplicar: function (lista) { servidor = Array.isArray(lista) ? lista : []; revisar(); },
    activos: activos,
    hay: function () { return activos().length > 0; },
    fila: fila,
    /* para quien lo muestra a su manera (la Bandeja, en una frase): abrirlo, si se puede */
    abrir: function (t) { if (puedeAbrir(t)) abrir(t); },
    puedeAbrir: puedeAbrir,
    poner: poner,
    terminar: terminar,
    quitar: quitar,
    escritorio: escritorio,
    /* el último dato del servidor de un trabajo (p. ej. para poner el % en el botón que lo pidió) */
    de: function (id) { return todos().filter(function (t) { return t.id === id; })[0] || null; }
  };
})();
