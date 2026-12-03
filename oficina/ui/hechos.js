/* Ajustes › Agentes › Lo que hicieron (issue #48, bocetos/lo-que-hicieron.html): lo que los agentes EJECUTARON, con o sin
   tarjeta. Decisiones muestra lo que se propuso; esto, lo que se terminó haciendo. De entrada solo lo de afuera (comandos,
   llamadas con secretos, conectores que actúan); las lecturas y los archivos, y solo lo que falló, desde el «⋯».
   Se guarda 30 días. Nunca trae valores de secretos: solo cuál se usó.
   API: GET /api/hechos?agente=&dias=1|7|30&ver=afuera|todo|errores, GET /api/hechos/resumen?agente= → {hoy, fallaron}. */
window.App = window.App || {};
App.Hechos = (function () {
  'use strict';
  var h = function () { return App.h.apply(null, arguments); };

  var PERMISO = {
    aprobada: 'lo aprobaste', comandos: 'permiso de comandos', secreto: 'con un secreto', conector: 'puede leerlo',
    escritura: 'permiso de escritura', oficina: 'dentro de la oficina', mcp: 'MCP habilitado', web: 'puede leer la web'
  };
  var PERMISO_LARGO = {
    aprobada: 'Lo aprobaste en la tarjeta', comandos: 'Permiso de comandos (lo tiene de antes)', secreto: 'Usa un secreto que tiene asignado',
    conector: 'Puede leer ese conector (permitido de antes)', escritura: 'Permiso de escritura en sus carpetas', oficina: 'Herramienta de la oficina',
    mcp: 'Un MCP habilitado en Skills y MCP', web: 'Puede leer páginas web'
  };
  var ORIGEN = { tarea: 'tarea programada', reunion: 'en una reunión', consulta: 'consulta de un colega', accion: null, chat: null };

  function nombre(id) { var a = App.agente && App.agente(id); return a ? a.nombre : id; }
  function hora(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  function dia(iso) {
    var d = new Date(iso); if (isNaN(d)) return '';
    var hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    var x = new Date(d); x.setHours(0, 0, 0, 0);
    var n = Math.round((hoy - x) / 86400000);
    if (n === 0) return 'Hoy';
    if (n === 1) return 'Ayer';
    var t = d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function permiso(x) {
    var o = ORIGEN[x.origen];
    return (o ? o + ', ' : '') + (PERMISO[x.permiso] || x.permiso);
  }
  /* la bajada: quién · a qué hora · con qué permiso (o por qué falló, en rojo) */
  function sub(x, conNombre) {
    var base = (conNombre ? nombre(x.agente) + ' · ' : '') + hora(x.creado) + ' · ';
    // en el celular no entra el motivo: queda en el detalle
    if (x.estado === 'error') return h('span.hechos-mal', base + 'falló' + (x.motivo && !App.angosto() ? ': ' + x.motivo : ''));
    return base + permiso(x);
  }

  /* El detalle de una fila: el resultado, los datos de a uno y lo técnico plegado. «Ver en la charla» es lo principal. */
  function detalle(padre, x) {
    var hj = App.empujar(padre, { titulo: 'Lo que hicieron', ancho: 480 });
    var estado = x.estado === 'error' ? App.estado('fallo', { texto: 'Falló' + (x.motivo ? ': ' + x.motivo : '') })
      : x.estado === 'ok' ? App.estado('listo', { texto: 'Hecho' })
      : x.estado === 'en_curso' ? App.estado('trabajando', { texto: 'En curso' }) : App.estado('Sin resultado');
    var dato = function (k, v) { return v ? h('div.hechos-dato', h('div.hechos-k', k), h('div.hechos-v', v)) : null; };
    var a = App.agente && App.agente(x.agente);
    App.add(hj.cuerpo, h('div.hechos-det',
      h('div.hechos-det-tit', x.titulo),
      h('div.hechos-det-sub', nombre(x.agente) + ' · ' + dia(x.creado).toLowerCase() + ' ' + hora(x.creado)),
      h('div.hechos-det-estado', estado),
      dato('Con qué permiso', (ORIGEN[x.origen] ? 'En una ' + ORIGEN[x.origen] + '. ' : '') + (PERMISO_LARGO[x.permiso] || x.permiso)),
      dato('Secreto que usó', x.secreto ? x.secreto.replace('.', ' › ') : null),
      x.detalle || x.herramienta ? h('details.hechos-tec', h('summary', 'Lo técnico'),
        h('pre.hechos-code', x.herramienta + (x.detalle ? '\n' + x.detalle : ''))) : null));
    var botones = [];
    if (x.sid && a && App.Agente && App.Agente.abrirSesion) botones.push(h('button.btn.primario', { type: 'button', onclick: function () {
      hj.cerrar(); if (padre && padre.cerrar && !padre.enVentana) padre.cerrar();
      if (App.Ajustes && App.Ajustes.cerrar) App.Ajustes.cerrar();
      App.Agente.abrirSesion(x.agente, x.sid);
    } }, 'Ver en la charla'));
    if (x.accion && App.Ajustes && App.Ajustes.abrir) botones.push(h('button.btn', { type: 'button', onclick: function () { hj.cerrar(); App.Ajustes.abrir('decisiones'); } }, 'Ver la decisión'));
    if (botones.length) App.add(hj.pie, App.acciones(botones[1] || null, botones[0]));
    else if (!hj.enVentana && App.boton && App.boton.listo) App.add(hj.pie, App.boton.listo(hj));
  }

  /* La pantalla. op: {agente?} para abrirla ya filtrada (desde la ficha). */
  function pintar(crear, op) {
    op = op || {};
    var vivo = true, A = App.Ajustes;
    var hj = crear({ titulo: op.agente ? 'Lo que hizo ' + nombre(op.agente) : 'Lo que hicieron', ancho: 720, alCerrar: function () { vivo = false; } });
    var filtro = { agente: op.agente || '', dias: '1', ver: 'afuera' };
    var cont = A.bloques(), lista = h('div'), err = h('div.error-txt');
    App.add(hj.cuerpo, cont, err);
    A.pieListo(hj);

    var agentes = ((App.E.oficina && App.E.oficina.agentes) || []);
    var elegirAgente = op.agente ? null : A.desplegable({ etiqueta: 'Agente', valor: '',
      opciones: [{ valor: '', titulo: 'Todos' }].concat(agentes.map(function (a) { return { valor: a.id, titulo: a.nombre }; })),
      alCambiar: function (v) { filtro.agente = v; cargar(); } });
    var periodo = App.elegir({ forma: 'segmento', etiqueta: 'Período', valor: '1',
      opciones: [{ valor: '1', titulo: 'Hoy' }, { valor: '7', titulo: '7 días' }, { valor: '30', titulo: '30 días' }],
      alCambiar: function (v) { filtro.dias = v; cargar(); } });
    var VER = [{ valor: 'afuera', texto: 'Lo que sale de la oficina' }, { valor: 'todo', texto: 'También lecturas y archivos' }, '-', { valor: 'errores', texto: 'Solo lo que falló' }];
    var mas = App.botonMas(function () {
      return [{ titulo: 'Mostrar' }].concat(VER.map(function (v) {
        return v === '-' ? v : { texto: v.texto, icono: filtro.ver === v.valor ? 'ok' : null, accion: function () { if (filtro.ver !== v.valor) { filtro.ver = v.valor; cargar(); } } };
      }));
    });
    App.add(cont, h('div.hechos-filtros', elegirAgente, periodo, h('span.hechos-esp'), mas), lista);

    function cargar() {
      App.vaciar(lista).appendChild(App.cargando('Trayendo lo que hicieron…'));
      var q = { dias: filtro.dias, ver: filtro.ver };
      if (filtro.agente) q.agente = filtro.agente;
      return App.api.get('/api/hechos', q).then(function (r) {
        if (!vivo) return;
        err.textContent = '';
        dibujar(r.hechos || []);
      }).catch(function (e) { if (vivo) { App.vaciar(lista); err.textContent = e.message || String(e); } });
    }

    function dibujar(xs) {
      App.vaciar(lista);
      if (!xs.length) {
        var cuando = filtro.dias === '1' ? 'hoy' : 'en estos ' + filtro.dias + ' días';
        lista.appendChild(App.vacio('ok', filtro.ver === 'errores' ? 'No falló nada ' + cuando : 'Nada ' + cuando,
          filtro.ver === 'afuera' ? 'Acá aparece lo que los agentes hacen afuera de la oficina: comandos, llamadas con secretos y acciones de conectores.' : ''));
        return;
      }
      var grupos = [], porDia = {};
      xs.forEach(function (x) { var d = dia(x.creado); if (!porDia[d]) { porDia[d] = []; grupos.push(d); } porDia[d].push(x); });
      grupos.forEach(function (d, i) {
        var filas = porDia[d].map(function (x) {
          var a = App.agente && App.agente(x.agente);
          return App.fila({ marca: a || 'personas', titulo: x.titulo, sub: sub(x, !filtro.agente), alTocar: function () { detalle(hj, x); } });
        });
        lista.appendChild(A.lista(d, filas, i === grupos.length - 1 ? 'Se guarda 30 días. Los valores de los secretos nunca se anotan: solo cuál se usó.' : null, { cuenta: String(porDia[d].length) }));
      });
    }
    cargar();
  }

  /* abrir la pantalla fuera de Ajustes (desde la ficha), en su propia hoja */
  function abrir(op) { pintar(function (o) { return App.hoja(o); }, op); }

  /* «23 hoy · 1 falló»: el texto del resumen, o '' si no hicieron nada */
  function textoResumen(r, vacio) {
    return r.hoy ? r.hoy + ' hoy' + (r.fallaron ? ' · ' + App.plural(r.fallaron, 'falló', 'fallaron') : '') : (vacio || '');
  }
  /* La nota de la fila de Ajustes › Agentes: un nodo que se completa solo cuando llega el resumen. */
  function nota() {
    var el = h('span');
    App.api.get('/api/hechos/resumen').then(function (r) { el.textContent = textoResumen(r); }).catch(function () {});
    return el;
  }

  /* La fila de la ficha del agente: abre la misma pantalla ya filtrada por él. */
  function seccionAgente(a) {
    var principal = h('small.aj-sub-nota');
    var fila = App.fila({ marca: 'ok', titulo: 'Lo que hizo', principal: principal, flecha: true, alTocar: function () { abrir({ agente: a.id }); } });
    App.api.get('/api/hechos/resumen', { agente: a.id }).then(function (r) {
      principal.textContent = textoResumen(r, 'Nada hoy');
    }).catch(function () {});
    return App.caja([fila]);
  }

  return { pintar: pintar, abrir: abrir, nota: nota, seccionAgente: seccionAgente };
})();
